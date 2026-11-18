import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  QueryDocumentSnapshot,
  DocumentData,
  Firestore,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Employee, Farm, UserProfile } from '../types';
import { getEffectiveFarmScopeIds, isInActiveFarmScope } from './permissionUtils';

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
function buildFarmQueryTokens(farmIds: string[]): string[] {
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
 * Resolves the actual Firestore document ID for an employee record, handling both
 * standard docId === employeeId and legacy auto-generated document IDs.
 */
export async function resolveEmployeeDocId(
  dbInstance: Firestore,
  employeeId: string,
  knownDocId?: string
): Promise<string> {
  if (knownDocId && knownDocId.trim()) {
    return knownDocId.trim();
  }
  const cleanEmpId = (employeeId || '').trim();
  if (!cleanEmpId) return '';
  try {
    const directSnap = await getDoc(doc(dbInstance, 'Employees', cleanEmpId));
    if (directSnap.exists()) {
      return directSnap.id;
    }
    const q = query(
      collection(dbInstance, 'Employees'),
      where('employeeId', '==', cleanEmpId),
      limit(1)
    );
    const qSnap = await getDocs(q);
    if (!qSnap.empty) {
      return qSnap.docs[0].id;
    }
  } catch {
    // Fall back to employeeId if lookup encounters transient issues
  }
  return cleanEmpId;
}

/**
 * Fetches documents from a farm-scoped Firestore collection using single-field `where(farmField, '==', ...)`
 * or `where(farmField, 'in', ...)` queries whenever the user is scoped to specific farms or has selected a single active farm.
 * Falls back to full-collection scan ONLY when the user has Company-Wide ('ALL') active scope.
 */
export async function queryByActiveFarmScope<T = DocumentData>(
  collectionName: string,
  farmField: string,
  userProfile: UserProfile | null | undefined,
  selectedFarmId?: string | null
): Promise<T[]> {
  if (!userProfile) return [];

  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);

  if (effectiveScope === 'ALL') {
    const snap = await getDocs(collection(db, collectionName));
    return snap.docs.map((d) => ({ ...d.data(), docId: d.id } as unknown as T));
  }

  if (effectiveScope.length === 0) {
    return [];
  }

  const tokens = buildFarmQueryTokens(effectiveScope);
  if (tokens.length === 0) return [];

  let snapshots;
  if (tokens.length === 1) {
    snapshots = [
      await getDocs(query(collection(db, collectionName), where(farmField, '==', tokens[0]))),
    ];
  } else {
    const chunks: string[][] = [];
    for (let i = 0; i < tokens.length; i += 5) {
      chunks.push(tokens.slice(i, i + 5));
    }

    snapshots = await Promise.all(
      chunks.map((chunk) =>
        chunk.length === 1
          ? getDocs(query(collection(db, collectionName), where(farmField, '==', chunk[0])))
          : getDocs(query(collection(db, collectionName), where(farmField, 'in', chunk)))
      )
    );
  }

  const byId = new Map<string, T>();
  for (const snap of snapshots) {
    snap.forEach((docSnap: QueryDocumentSnapshot<DocumentData>) => {
      const data = { ...docSnap.data(), docId: docSnap.id } as unknown as T & Record<string, any>;
      const recordFarm = data?.[farmField] || data?.farmId || data?.farm || '';
      if (isInActiveFarmScope(userProfile, selectedFarmId, recordFarm)) {
        byId.set(docSnap.id, data);
      }
    });
  }

  return Array.from(byId.values());
}

/**
 * Fetches documents from a farm-scoped collection AND merges historical records
 * (e.g., pre-transfer LeaveRecords, EmployeeQuotas, AttendanceRecords) for employees
 * who are currently assigned to the active farm scope.
 */
export async function queryByFarmScopeWithTransfers<T = DocumentData>(
  collectionName: string,
  farmField: string,
  userProfile: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  scopedEmployees: Array<Pick<Employee, 'employeeId' | 'farm'> & { transferDate?: string; lastTransferDate?: string }>
): Promise<T[]> {
  if (!userProfile) return [];

  const farmScopedRecords = await queryByActiveFarmScope<T>(
    collectionName,
    farmField,
    userProfile,
    selectedFarmId
  );

  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  if (effectiveScope === 'ALL' || !Array.isArray(scopedEmployees) || scopedEmployees.length === 0) {
    return farmScopedRecords;
  }

  const byId = new Map<string, T & Record<string, any>>();
  for (const rec of farmScopedRecords as Array<T & Record<string, any>>) {
    const key = rec.docId || rec.id || rec.leaveId || rec.adjustmentId || rec.transferId || JSON.stringify(rec);
    byId.set(key, rec);
  }

  // Build unique list of active-farm employeeIds to recover historical pre-transfer records
  const empIds = new Set<string>();
  for (const emp of scopedEmployees) {
    const eid = (emp.employeeId || '').trim();
    if (eid) empIds.add(eid);
  }
  if (empIds.size === 0) {
    return Array.from(byId.values());
  }

  const empIdArray = Array.from(empIds);
  const chunks: string[][] = [];
  for (let i = 0; i < empIdArray.length; i += 5) {
    chunks.push(empIdArray.slice(i, i + 5));
  }

  const empSnaps = await Promise.all(
    chunks.map((chunk) =>
      chunk.length === 1
        ? getDocs(query(collection(db, collectionName), where('employeeId', '==', chunk[0])))
        : getDocs(query(collection(db, collectionName), where('employeeId', 'in', chunk)))
    )
  );

  const empIdsLower = new Set(empIdArray.map((id) => id.toLowerCase()));
  for (const snap of empSnaps) {
    snap.forEach((docSnap: QueryDocumentSnapshot<DocumentData>) => {
      if (byId.has(docSnap.id)) return;
      const data = { ...docSnap.data(), docId: docSnap.id } as unknown as T & Record<string, any>;
      const recEmpId = String(data?.employeeId || '').trim().toLowerCase();
      if (recEmpId && empIdsLower.has(recEmpId)) {
        byId.set(docSnap.id, data);
      }
    });
  }

  return Array.from(byId.values());
}
