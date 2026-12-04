import { Employee, Farm, FarmTransferRecord, LeaveClosure, LeaveRecord, UserProfile } from '../types';
import { getEffectiveFarmScopeIds, isInActiveFarmScope } from './permissionUtils';

export const FIRESTORE_IN_BATCH_LIMIT = 30;

export const TERMINAL_LEAVE_STATUSES = [
  'Returned',
  'Closed',
  'Cancelled',
  'Rejected',
  'Deleted',
  'Voided',
] as const;

const TERMINAL_STATUS_SET = new Set<string>(TERMINAL_LEAVE_STATUSES);

export function isTerminalLeaveStatus(status?: string | null): boolean {
  const clean = String(status || '').trim();
  return clean.length > 0 && TERMINAL_STATUS_SET.has(clean);
}

export function isMissingIndexError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'failed-precondition' ||
    msg.includes('requires an index') ||
    msg.includes('failed-precondition')
  );
}

export function chunkArray<T>(items: T[], size: number = FIRESTORE_IN_BATCH_LIMIT): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const safeSize = Math.max(1, Math.min(FIRESTORE_IN_BATCH_LIMIT, size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Resolves a raw Farm ID to its canonical `Farms/{farmId}.farmId` representation
 * (case-insensitive match against loaded `Farms` list, falling back to canonical
 * uppercase for standard `GP-XX` IDs). Never expands farm scope or alters explicit ALL tokens.
 */
export function resolveCanonicalFarmId(
  rawFarmId?: string | null,
  farms?: Array<Pick<Farm, 'farmId'>>
): string {
  const clean = (rawFarmId || '').trim();
  if (!clean) return '';

  if (Array.isArray(farms) && farms.length > 0) {
    const cleanLower = clean.toLowerCase();
    const matched = farms.find((f) => (f?.farmId || '').trim().toLowerCase() === cleanLower);
    if (matched?.farmId) {
      return matched.farmId.trim();
    }
  }

  if (/^gp-[a-z0-9-]+$/i.test(clean)) {
    return clean.toUpperCase();
  }

  return clean;
}

/**
 * Deduplicates and canonicalizes an array of Farm IDs without expanding scope.
 */
export function resolveCanonicalFarmList(
  rawFarmIds?: string[],
  farms?: Array<Pick<Farm, 'farmId'>>
): string[] {
  if (!Array.isArray(rawFarmIds)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawFarmIds) {
    const resolved = resolveCanonicalFarmId(raw, farms);
    if (!resolved) continue;
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(resolved);
    }
  }
  return result;
}

/**
 * Builds query tokens directly from effective authorized farm scope IDs without
 * emitting unstored case variants that would fail Firestore's static query analyzer.
 */
export function buildFarmQueryTokens(farmIds: string[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const id of farmIds) {
    const clean = (id || '').trim();
    if (!clean) continue;
    const dedupKey = clean.toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      tokens.push(clean);
    }
  }
  return tokens;
}

/**
 * Builds a lookup map from normalized `employeeId` to the Employee's CURRENT authoritative Farm ID.
 */
export function buildEmployeeCurrentFarmMap(
  employees: Array<Pick<Employee, 'employeeId' | 'farm'> & { farmId?: string }>
): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(employees)) return map;
  for (const emp of employees) {
    const empId = (emp?.employeeId || '').trim().toLowerCase();
    if (!empId) continue;
    const currentFarm = (emp.farm || emp.farmId || '').trim();
    map.set(empId, currentFarm);
  }
  return map;
}

/**
 * Resolves the Employee's CURRENT authoritative Farm ID from `empFarmMap`.
 * Never falls back to historical transaction/leave `farmId`.
 */
export function getEmployeeCurrentFarmId(
  employeeId: string | null | undefined,
  empFarmMap: Map<string, string>
): string {
  const key = (employeeId || '').trim().toLowerCase();
  if (!key) return '';
  return (empFarmMap.get(key) || '').trim();
}

/**
 * Authoritative Farm Scope visibility check using ONLY the Employee's CURRENT Farm ID.
 * - Production Manager (`effectiveScope === 'ALL'`) retains full access.
 * - General Users see records ONLY when the owning Employee's current Farm ID is inside
 *   their active authorized Farm Scope (single-farm, multi-farm, or selected farm filter).
 * - Historical `record.farmId` is intentionally ignored for visibility decisions.
 */
export function isRecordVisibleByCurrentEmployeeFarm(
  record: Pick<LeaveRecord, 'employeeId'>,
  empFarmMap: Map<string, string>,
  userProfile: UserProfile | null | undefined,
  selectedFarmId?: string | null,
  legacyContext?: { isPM?: boolean; userFarmId?: string }
): boolean {
  if (userProfile) {
    const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
    if (effectiveScope === 'ALL') {
      return true;
    }
    if (effectiveScope.length === 0) {
      return false;
    }
    const ownerFarm = getEmployeeCurrentFarmId(record?.employeeId, empFarmMap);
    return Boolean(ownerFarm) && isInActiveFarmScope(userProfile, selectedFarmId, ownerFarm);
  }

  if (legacyContext?.isPM) {
    return true;
  }
  const cleanLegacyFarm = (legacyContext?.userFarmId || '').trim().toLowerCase();
  if (!cleanLegacyFarm) {
    return false;
  }
  const ownerFarm = getEmployeeCurrentFarmId(record?.employeeId, empFarmMap).toLowerCase();
  return Boolean(ownerFarm) && ownerFarm === cleanLegacyFarm;
}

/**
 * Pure helper to determine which active-farm employees have transferred at least once,
 * combining employee metadata (`transferDate` / `lastTransferDate`) and `FarmTransferHistory`
 * records so employees missing `transferDate` on their `Employees` doc are never skipped.
 */
export function extractTransferredEmployeeIdsFromSources(
  scopedEmployees: Array<Pick<Employee, 'employeeId' | 'farm'> & { transferDate?: string; lastTransferDate?: string }>,
  transferHistoryRecords: Array<Pick<FarmTransferRecord, 'employeeId'>> = []
): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(scopedEmployees) || scopedEmployees.length === 0) {
    return result;
  }

  const canonicalIdByLower = new Map<string, string>();
  for (const emp of scopedEmployees) {
    const eid = (emp?.employeeId || '').trim();
    if (!eid) continue;
    const lower = eid.toLowerCase();
    canonicalIdByLower.set(lower, eid);

    const hasTransferMeta = Boolean(
      (emp.transferDate || '').trim() || (emp.lastTransferDate || '').trim()
    );
    if (hasTransferMeta) {
      result.add(eid);
    }
  }

  for (const tf of transferHistoryRecords || []) {
    const tfEmpLower = String(tf?.employeeId || '').trim().toLowerCase();
    if (!tfEmpLower) continue;
    const canonicalEmpId = canonicalIdByLower.get(tfEmpLower);
    if (canonicalEmpId) {
      result.add(canonicalEmpId);
    }
  }

  return result;
}

/**
 * Pure helper to merge and deduplicate closure arrays and sort descending by
 * `closureDate || actualReturnDate` so top-N displays are globally consistent across farms.
 */
export function mergeAndDeduplicateClosures(closureLists: LeaveClosure[][]): LeaveClosure[] {
  const byId = new Map<string, LeaveClosure>();
  for (const list of closureLists) {
    for (const c of list || []) {
      if (!c) continue;
      const key = (c as any).docId || c.returnId || `${c.leaveId}_${c.employeeId}_${c.actualReturnDate}`;
      if (!byId.has(key)) {
        byId.set(key, c);
      }
    }
  }
  const merged = Array.from(byId.values());
  merged.sort(
    (a, b) =>
      new Date(b.closureDate || b.actualReturnDate || 0).getTime() -
      new Date(a.closureDate || a.actualReturnDate || 0).getTime()
  );
  return merged;
}

/**
 * Pure helper to find unique `employeeId`s of open `LeaveRecord`s whose `leaveId`
 * is not already present in the already-fetched `LeaveClosure` list.
 */
export function collectOpenLeaveEmployeeIds(
  openLeaveRecords: LeaveRecord[],
  fetchedClosures: LeaveClosure[]
): string[] {
  const closedLeaveIds = new Set<string>();
  for (const c of fetchedClosures || []) {
    if (!c) continue;
    if (c.leaveId) closedLeaveIds.add(c.leaveId);
    if ((c as any).recordId) closedLeaveIds.add((c as any).recordId);
  }

  const empIds = new Set<string>();
  for (const rec of openLeaveRecords || []) {
    if (!rec || isTerminalLeaveStatus(rec.status)) continue;
    if (rec.leaveId && closedLeaveIds.has(rec.leaveId)) continue;
    const eid = (rec.employeeId || '').trim();
    if (eid) empIds.add(eid);
  }

  return Array.from(empIds);
}
