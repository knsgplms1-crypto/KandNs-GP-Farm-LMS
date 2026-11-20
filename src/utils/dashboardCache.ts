import { Employee, LeaveClosure, LeaveRecord, UserProfile } from '../types';
import { getEffectiveFarmScopeIds, getUserAssignedFarmIds, hasAllFarmsAccess } from './permissionUtils';

export interface DashboardOperationalData {
  employees: Employee[];
  leaveRecords: LeaveRecord[];
  closures: LeaveClosure[];
  failedSections: {
    employees: boolean;
    leaves: boolean;
    closures: boolean;
  };
  errorMessages: string[];
}

interface DashboardCacheEntry {
  data: DashboardOperationalData;
  timestamp: number;
  invalidationVersion: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes safety TTL; mutations invalidate immediately

const dashboardDataCache = new Map<string, DashboardCacheEntry>();
const inFlightDashboardFetches = new Map<string, Promise<DashboardOperationalData>>();

let invalidationVersion = 0;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeValue(v);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Builds a deterministic authorization & permission signature so cache entries
 * never bleed across role, permissionVersion, or granular permission updates.
 */
export function buildDashboardPermissionSignature(userProfile: UserProfile | null | undefined): string {
  if (!userProfile) return 'none';
  return JSON.stringify(
    canonicalizeValue({
      role: userProfile.role || '',
      permissionVersion: userProfile.permissionVersion ?? 1,
      status: userProfile.accountStatus || userProfile.status || 'Active',
      permissions: userProfile.permissions || null,
    })
  );
}

/**
 * Builds a strict in-memory cache key scoped by user UID, role, assigned farms,
 * active selected farm scope, permission signature, and invalidation version.
 */
export function buildDashboardCacheKey(
  userProfile: UserProfile | null | undefined,
  selectedFarmId?: string | null,
  versionOverride?: number
): string {
  if (!userProfile) return 'anon';

  const uid = (userProfile.userId || userProfile.uid || '').trim();
  const role = (userProfile.role || '').trim();
  const assignedKey = hasAllFarmsAccess(userProfile)
    ? 'ALL'
    : getUserAssignedFarmIds(userProfile)
        .map((id) => id.trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join(',') || 'NONE';

  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const effectiveKey =
    effectiveScope === 'ALL'
      ? 'ALL'
      : effectiveScope
          .map((id) => id.trim().toLowerCase())
          .filter(Boolean)
          .sort()
          .join(',') || 'NONE';

  const permSig = buildDashboardPermissionSignature(userProfile);
  const ver = versionOverride ?? invalidationVersion;

  return `${uid}::${role}::${assignedKey}::${effectiveKey}::v${ver}::${permSig}`;
}

export function getDashboardCacheInvalidationVersion(): number {
  return invalidationVersion;
}

/**
 * Invalidates all cached Dashboard datasets immediately after any relevant write
 * (leave assignment/edit/delete/closure, employee add/edit/delete/import/transfer,
 * farm update, or backup restore). Next Dashboard mount or focus re-fetches once.
 */
export function invalidateDashboardCache(_reason?: string): number {
  invalidationVersion += 1;
  dashboardDataCache.clear();
  return invalidationVersion;
}

/**
 * Completely clears in-memory Dashboard cache and in-flight tracking on logout
 * or account switching so no previous user's data can ever leak.
 */
export function clearDashboardCache(): void {
  invalidationVersion += 1;
  dashboardDataCache.clear();
  inFlightDashboardFetches.clear();
}

export function hasValidDashboardCacheEntry(
  cacheKey: string,
  ttlMs: number = DEFAULT_CACHE_TTL_MS
): boolean {
  const entry = dashboardDataCache.get(cacheKey);
  if (!entry) return false;
  if (entry.invalidationVersion !== invalidationVersion) return false;
  if (Date.now() - entry.timestamp >= ttlMs) return false;
  return true;
}

export function getCachedDashboardData(
  cacheKey: string,
  ttlMs: number = DEFAULT_CACHE_TTL_MS
): DashboardOperationalData | null {
  const entry = dashboardDataCache.get(cacheKey);
  if (!entry) return null;
  if (entry.invalidationVersion !== invalidationVersion || Date.now() - entry.timestamp >= ttlMs) {
    dashboardDataCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

/**
 * Returns cached Dashboard data when fresh, deduplicates concurrent in-flight
 * fetches for the same cacheKey, and caches successful results in memory only.
 */
export async function getOrFetchDashboardData(
  cacheKey: string,
  fetcher: () => Promise<DashboardOperationalData>,
  options?: {
    ttlMs?: number;
    bypassCache?: boolean;
    shouldCache?: (data: DashboardOperationalData) => boolean;
  }
): Promise<DashboardOperationalData> {
  const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const shouldCache =
    options?.shouldCache ??
    ((data: DashboardOperationalData) =>
      !data.failedSections.employees && !data.failedSections.leaves && !data.failedSections.closures);

  if (!options?.bypassCache) {
    const cached = getCachedDashboardData(cacheKey, ttlMs);
    if (cached) {
      return cached;
    }
  }

  const existingInFlight = inFlightDashboardFetches.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const fetchVersion = invalidationVersion;
  const activePromise = fetcher()
    .then((data) => {
      if (invalidationVersion === fetchVersion && shouldCache(data)) {
        dashboardDataCache.set(cacheKey, {
          data,
          timestamp: Date.now(),
          invalidationVersion: fetchVersion,
        });
      }
      return data;
    })
    .finally(() => {
      if (inFlightDashboardFetches.get(cacheKey) === activePromise) {
        inFlightDashboardFetches.delete(cacheKey);
      }
    });

  inFlightDashboardFetches.set(cacheKey, activePromise);
  return activePromise;
}

export function getDashboardCacheDiagnostics(): {
  entryCount: number;
  inFlightCount: number;
  invalidationVersion: number;
} {
  return {
    entryCount: dashboardDataCache.size,
    inFlightCount: inFlightDashboardFetches.size,
    invalidationVersion,
  };
}
