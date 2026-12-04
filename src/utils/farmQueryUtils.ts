import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  QueryDocumentSnapshot,
  DocumentData,
  Firestore,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Employee, FarmTransferRecord, LeaveClosure, LeaveRecord, UserProfile } from '../types';
import {
  filterByActiveFarmScope,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
} from './permissionUtils';
import {
  FIRESTORE_IN_BATCH_LIMIT,
  TERMINAL_LEAVE_STATUSES,
  isTerminalLeaveStatus,
  isMissingIndexError,
  chunkArray,
  resolveCanonicalFarmId,
  resolveCanonicalFarmList,
  buildFarmQueryTokens,
  buildEmployeeCurrentFarmMap,
  getEmployeeCurrentFarmId,
  isRecordVisibleByCurrentEmployeeFarm,
  extractTransferredEmployeeIdsFromSources,
  mergeAndDeduplicateClosures,
  collectOpenLeaveEmployeeIds,
} from './farmQueryHelpers';

export {
  FIRESTORE_IN_BATCH_LIMIT,
  TERMINAL_LEAVE_STATUSES,
  isTerminalLeaveStatus,
  isMissingIndexError,
  chunkArray,
  resolveCanonicalFarmId,
  resolveCanonicalFarmList,
  buildEmployeeCurrentFarmMap,
  getEmployeeCurrentFarmId,
  isRecordVisibleByCurrentEmployeeFarm,
  extractTransferredEmployeeIdsFromSources,
  mergeAndDeduplicateClosures,
  collectOpenLeaveEmployeeIds,
};

// Session-level flags so missing optional composite indexes fail at most once per session
// and immediately fall back without repeated failed-precondition errors.
let leaveRecordsStatusIndexUnavailable = false;
let leaveClosuresFarmIndexUnavailable = false;
let leaveClosuresEmpIndexUnavailable = false;

export function resetDashboardQueryIndexFallbacksForTest(): void {
  leaveRecordsStatusIndexUnavailable = false;
  leaveClosuresFarmIndexUnavailable = false;
  leaveClosuresEmpIndexUnavailable = false;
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
 * Resolves the subset of `scopedEmployees` who have transfer history and therefore
 * may possess pre-transfer records under a previous `farmId`.
 * Safely falls back to employee transfer metadata if `FarmTransferHistory` is not readable
 * under the user's module permissions.
 */
export async function resolveTransferredEmployeeIds(
  scopedEmployees: Array<Pick<Employee, 'employeeId' | 'farm'> & { transferDate?: string; lastTransferDate?: string }>,
  activeFarmTokens: string[]
): Promise<Set<string>> {
  if (!Array.isArray(scopedEmployees) || scopedEmployees.length === 0) {
    return new Set<string>();
  }

  let transferRecords: Array<Pick<FarmTransferRecord, 'employeeId'>> = [];
  const cleanTokens = buildFarmQueryTokens(activeFarmTokens);

  if (cleanTokens.length > 0) {
    try {
      const tokenChunks = chunkArray(cleanTokens, FIRESTORE_IN_BATCH_LIMIT);
      const snaps = await Promise.all(
        tokenChunks.map((chunk) =>
          getDocs(
            chunk.length === 1
              ? query(collection(db, 'FarmTransferHistory'), where('newFarmId', '==', chunk[0]))
              : query(collection(db, 'FarmTransferHistory'), where('newFarmId', 'in', chunk))
          )
        )
      );
      transferRecords = snaps.flatMap((snap) =>
        snap.docs.map((d) => d.data() as FarmTransferRecord)
      );
    } catch {
      // User may not have FarmTransferHistory read permissions (e.g., Dashboard + Leaves only);
      // fall back cleanly to transferDate/lastTransferDate metadata on Employees.
      transferRecords = [];
    }
  }

  return extractTransferredEmployeeIdsFromSources(scopedEmployees, transferRecords);
}

/**
 * Fetches documents from a farm-scoped Firestore collection using single-field `where(farmField, '==', ...)`
 * or `where(farmField, 'in', ...)` queries (batches up to 30) whenever the user is scoped to specific farms
 * or has selected a single active farm.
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

  const chunks = chunkArray(tokens, FIRESTORE_IN_BATCH_LIMIT);
  if (chunks.length === 0) return [];

  const snapshots = await Promise.all(
    chunks.map((chunk) =>
      getDocs(
        chunk.length === 1
          ? query(collection(db, collectionName), where(farmField, '==', chunk[0]))
          : query(collection(db, collectionName), where(farmField, 'in', chunk))
      )
    )
  );

  const byId = new Map<string, T>();
  for (const snap of snapshots) {
    snap.forEach((docSnap: QueryDocumentSnapshot<DocumentData>) => {
      if (byId.has(docSnap.id)) return;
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
 * Fetches documents from a farm-scoped collection AND merges historical pre-transfer records
 * ONLY for employees in `scopedEmployees` who have transfer history, batching `in` queries
 * up to 30 and skipping empty/redundant queries.
 *
 * When `options.currentEmployeeFarmOnly` is true (authoritative Employee Current Farm ID mode):
 * - Production Manager (`effectiveScope === 'ALL'`) retains full-collection access.
 * - Farm-scoped General Users query ONLY by batched `employeeId` of `scopedEmployees` (employees
 *   whose current `farm` belongs to the active authorized Farm Scope), so transferred-out
 *   employees' historical records are never fetched from Firestore and transferred-in employees'
 *   full historical + new records are always retrieved regardless of `FarmTransferHistory`.
 */
export async function queryByFarmScopeWithTransfers<T = DocumentData>(
  collectionName: string,
  farmField: string,
  userProfile: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  scopedEmployees: Array<Pick<Employee, 'employeeId' | 'farm'> & { transferDate?: string; lastTransferDate?: string }>,
  options?: { transferredEmpIds?: Set<string>; currentEmployeeFarmOnly?: boolean }
): Promise<T[]> {
  if (!userProfile) return [];

  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);

  if (options?.currentEmployeeFarmOnly) {
    if (effectiveScope === 'ALL') {
      const snap = await getDocs(collection(db, collectionName));
      return snap.docs.map((d) => ({ ...d.data(), docId: d.id } as unknown as T));
    }

    if (effectiveScope.length === 0 || !Array.isArray(scopedEmployees) || scopedEmployees.length === 0) {
      return [];
    }

    const empFarmMap = buildEmployeeCurrentFarmMap(scopedEmployees);
    const activeScopedEmpIds: string[] = [];
    const empIdsLower = new Set<string>();
    for (const emp of scopedEmployees) {
      const eid = (emp?.employeeId || '').trim();
      const currentFarm = (emp?.farm || (emp as any)?.farmId || '').trim();
      if (!eid || !currentFarm || !isInActiveFarmScope(userProfile, selectedFarmId, currentFarm)) {
        continue;
      }
      const lower = eid.toLowerCase();
      if (!empIdsLower.has(lower)) {
        empIdsLower.add(lower);
        activeScopedEmpIds.push(eid);
      }
    }

    if (activeScopedEmpIds.length === 0) {
      return [];
    }

    const chunks = chunkArray(activeScopedEmpIds, FIRESTORE_IN_BATCH_LIMIT);
    const empSnaps = await Promise.all(
      chunks.map((chunk) =>
        getDocs(
          chunk.length === 1
            ? query(collection(db, collectionName), where('employeeId', '==', chunk[0]))
            : query(collection(db, collectionName), where('employeeId', 'in', chunk))
        )
      )
    );

    const byId = new Map<string, T & Record<string, any>>();
    for (const snap of empSnaps) {
      snap.forEach((docSnap: QueryDocumentSnapshot<DocumentData>) => {
        if (byId.has(docSnap.id)) return;
        const data = { ...docSnap.data(), docId: docSnap.id } as unknown as T & Record<string, any>;
        if (isRecordVisibleByCurrentEmployeeFarm(data as any, empFarmMap, userProfile, selectedFarmId)) {
          byId.set(docSnap.id, data);
        }
      });
    }

    return Array.from(byId.values());
  }

  const farmScopedRecords = await queryByActiveFarmScope<T>(
    collectionName,
    farmField,
    userProfile,
    selectedFarmId
  );

  if (effectiveScope === 'ALL' || !Array.isArray(scopedEmployees) || scopedEmployees.length === 0) {
    return farmScopedRecords;
  }

  const byId = new Map<string, T & Record<string, any>>();
  for (const rec of farmScopedRecords as Array<T & Record<string, any>>) {
    const key = rec.docId || rec.id || rec.leaveId || rec.adjustmentId || rec.transferId || JSON.stringify(rec);
    byId.set(key, rec);
  }

  const farmTokens = buildFarmQueryTokens(effectiveScope);
  const transferredEmpIds =
    options?.transferredEmpIds ?? (await resolveTransferredEmployeeIds(scopedEmployees, farmTokens));

  if (transferredEmpIds.size === 0) {
    return Array.from(byId.values());
  }

  const empIdArray = Array.from(transferredEmpIds);
  const chunks = chunkArray(empIdArray, FIRESTORE_IN_BATCH_LIMIT);
  if (chunks.length === 0) {
    return Array.from(byId.values());
  }

  const empSnaps = await Promise.all(
    chunks.map((chunk) =>
      getDocs(
        chunk.length === 1
          ? query(collection(db, collectionName), where('employeeId', '==', chunk[0]))
          : query(collection(db, collectionName), where('employeeId', 'in', chunk))
      )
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

export interface OptimizedDashboardFetchResult {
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

function recordSectionError(
  sectionErr: { employees: boolean; leaves: boolean; closures: boolean },
  errorMessages: string[],
  section: keyof typeof sectionErr,
  err: any
): void {
  sectionErr[section] = true;
  console.warn(`Dashboard ${section} fetch notice:`, err);
  if (err?.code === 'unavailable') {
    errorMessages.push('Cloud Firestore backend was temporarily unreachable.');
  } else if (err?.message) {
    errorMessages.push(`${section}: ${err.message}`);
  } else {
    errorMessages.push(`Unable to load ${section} metrics.`);
  }
}

/**
 * Dedicated Dashboard operational fetcher designed to minimize Firestore reads while
 * preserving exact KPI, Overdue Table, and Top-5 Recent Closures behavior across
 * both Production Managers ('ALL' scope) and General Users ('SELECTED'/multi-farm scope).
 *
 * Strategy:
 * 1. Fetch active-farm Employees (batched up to 30).
 * 2. Resolve transferred employees ONLY (never query employeeId for non-transferred staff).
 * 3. Fetch open LeaveRecords (`status not-in` terminal statuses where permitted/indexed) +
 *    top N recent LeaveClosures (`orderBy('closureDate', 'desc'), limit(N)`, falling back
 *    gracefully on `failed-precondition` missing-index errors).
 * 4. Fetch LeaveClosures by `employeeId` ONLY for open LeaveRecords not already covered
 *    by the top-N closure fetch (compliant with General User security rules).
 */
export async function fetchDashboardOperationalDataOptimized(params: {
  userProfile: UserProfile;
  selectedFarmId?: string | null;
  recentClosuresLimit?: number;
}): Promise<OptimizedDashboardFetchResult> {
  const { userProfile, selectedFarmId, recentClosuresLimit = 5 } = params;
  const sectionErr = { employees: false, leaves: false, closures: false };
  const errorMessages: string[] = [];

  // 1. Employees in active farm scope
  let eList: Employee[] = [];
  try {
    const rawEmps = await queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId);
    eList = filterByActiveFarmScope(rawEmps, userProfile, selectedFarmId, (e) => e.farm);
  } catch (err) {
    recordSectionError(sectionErr, errorMessages, 'employees', err);
  }

  const scopedEmpIdsLower = new Set(
    eList.map((e) => (e.employeeId || '').trim().toLowerCase()).filter(Boolean)
  );
  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const isAllScope = effectiveScope === 'ALL';
  const farmTokens = isAllScope ? [] : buildFarmQueryTokens(effectiveScope);

  if (!isAllScope && farmTokens.length === 0) {
    return {
      employees: eList,
      leaveRecords: [],
      closures: [],
      failedSections: sectionErr,
      errorMessages: Array.from(new Set(errorMessages)),
    };
  }

  // 2. Resolve transferred employees only when farm-scoped
  const transferredEmpIds =
    !isAllScope && eList.length > 0
      ? await resolveTransferredEmployeeIds(eList, farmTokens)
      : new Set<string>();

  // 3a. Fetch Open LeaveRecords
  const fetchOpenLeaveRecords = async (): Promise<LeaveRecord[]> => {
    const rawById = new Map<string, LeaveRecord>();

    const collectSnap = (snapDocs: QueryDocumentSnapshot<DocumentData>[]) => {
      for (const docSnap of snapDocs) {
        if (rawById.has(docSnap.id)) continue;
        rawById.set(docSnap.id, { ...docSnap.data(), docId: docSnap.id } as unknown as LeaveRecord);
      }
    };

    if (isAllScope) {
      const snap = await getDocs(
        query(collection(db, 'LeaveRecords'), where('status', 'not-in', [...TERMINAL_LEAVE_STATUSES]))
      );
      collectSnap(snap.docs);
    } else {
      let fetchedByFarm = false;
      if (!leaveRecordsStatusIndexUnavailable && farmTokens.length <= 5) {
        try {
          const snaps = await Promise.all(
            farmTokens.map((token) =>
              getDocs(
                query(
                  collection(db, 'LeaveRecords'),
                  where('farmId', '==', token),
                  where('status', 'not-in', [...TERMINAL_LEAVE_STATUSES])
                )
              )
            )
          );
          snaps.forEach((s) => collectSnap(s.docs));
          fetchedByFarm = true;
        } catch (err) {
          if (isMissingIndexError(err)) {
            leaveRecordsStatusIndexUnavailable = true;
          } else {
            throw err;
          }
        }
      }

      if (!fetchedByFarm) {
        const scopedRecs = await queryByActiveFarmScope<LeaveRecord>(
          'LeaveRecords',
          'farmId',
          userProfile,
          selectedFarmId
        );
        for (const rec of scopedRecs) {
          const key = (rec as any).docId || rec.leaveId || JSON.stringify(rec);
          if (!rawById.has(key)) rawById.set(key, rec);
        }
      }

      if (transferredEmpIds.size > 0) {
        const empChunks = chunkArray(Array.from(transferredEmpIds), FIRESTORE_IN_BATCH_LIMIT);
        const empSnaps = await Promise.all(
          empChunks.map((chunk) =>
            getDocs(
              chunk.length === 1
                ? query(collection(db, 'LeaveRecords'), where('employeeId', '==', chunk[0]))
                : query(collection(db, 'LeaveRecords'), where('employeeId', 'in', chunk))
            )
          )
        );
        empSnaps.forEach((s) => collectSnap(s.docs));
      }
    }

    return Array.from(rawById.values()).filter((r) => {
      if (isTerminalLeaveStatus(r.status)) return false;
      if (isInActiveFarmScope(userProfile, selectedFarmId, r.farmId)) return true;
      if (r.employeeId && scopedEmpIdsLower.has(r.employeeId.trim().toLowerCase())) return true;
      return false;
    });
  };

  // 3b. Fetch Top-N Recent LeaveClosures
  let usedFullFarmClosuresScan = false;
  const fetchTopRecentClosures = async (): Promise<LeaveClosure[]> => {
    const collected: LeaveClosure[] = [];
    const pushSnap = (snapDocs: QueryDocumentSnapshot<DocumentData>[]) => {
      for (const d of snapDocs) {
        collected.push({ ...d.data(), docId: d.id } as unknown as LeaveClosure);
      }
    };

    if (isAllScope) {
      const snap = await getDocs(
        query(collection(db, 'LeaveClosures'), orderBy('closureDate', 'desc'), limit(recentClosuresLimit))
      );
      if (!snap.empty) {
        pushSnap(snap.docs);
      } else {
        // Fallback in case legacy closure documents only carry actualReturnDate
        const fallbackSnap = await getDocs(
          query(collection(db, 'LeaveClosures'), orderBy('actualReturnDate', 'desc'), limit(recentClosuresLimit))
        );
        pushSnap(fallbackSnap.docs);
      }
      return mergeAndDeduplicateClosures([collected]);
    }

    let fetchedTopByFarm = false;
    if (!leaveClosuresFarmIndexUnavailable) {
      try {
        const farmChunks = chunkArray(farmTokens, FIRESTORE_IN_BATCH_LIMIT);
        const snaps = await Promise.all(
          farmChunks.map((chunk) =>
            getDocs(
              query(
                collection(db, 'LeaveClosures'),
                chunk.length === 1 ? where('farmId', '==', chunk[0]) : where('farmId', 'in', chunk),
                orderBy('closureDate', 'desc'),
                limit(recentClosuresLimit)
              )
            )
          )
        );
        snaps.forEach((s) => pushSnap(s.docs));
        fetchedTopByFarm = true;
      } catch (err) {
        if (isMissingIndexError(err)) {
          leaveClosuresFarmIndexUnavailable = true;
        } else {
          throw err;
        }
      }
    }

    if (!fetchedTopByFarm) {
      usedFullFarmClosuresScan = true;
      const farmClosures = await queryByActiveFarmScope<LeaveClosure>(
        'LeaveClosures',
        'farmId',
        userProfile,
        selectedFarmId
      );
      collected.push(...farmClosures);
    }

    if (transferredEmpIds.size > 0) {
      const empChunks = chunkArray(Array.from(transferredEmpIds), FIRESTORE_IN_BATCH_LIMIT);
      let fetchedEmpLimited = false;

      if (!leaveClosuresEmpIndexUnavailable) {
        try {
          const empSnaps = await Promise.all(
            empChunks.map((chunk) =>
              getDocs(
                query(
                  collection(db, 'LeaveClosures'),
                  chunk.length === 1 ? where('employeeId', '==', chunk[0]) : where('employeeId', 'in', chunk),
                  orderBy('closureDate', 'desc'),
                  limit(recentClosuresLimit)
                )
              )
            )
          );
          empSnaps.forEach((s) => pushSnap(s.docs));
          fetchedEmpLimited = true;
        } catch (err) {
          if (isMissingIndexError(err)) {
            leaveClosuresEmpIndexUnavailable = true;
          } else {
            throw err;
          }
        }
      }

      if (!fetchedEmpLimited) {
        const empSnaps = await Promise.all(
          empChunks.map((chunk) =>
            getDocs(
              chunk.length === 1
                ? query(collection(db, 'LeaveClosures'), where('employeeId', '==', chunk[0]))
                : query(collection(db, 'LeaveClosures'), where('employeeId', 'in', chunk))
            )
          )
        );
        empSnaps.forEach((s) => pushSnap(s.docs));
      }
    }

    return mergeAndDeduplicateClosures([collected]);
  };

  const [leavesRes, closuresRes] = await Promise.allSettled([
    fetchOpenLeaveRecords(),
    fetchTopRecentClosures(),
  ]);

  let rList: LeaveRecord[] = [];
  if (leavesRes.status === 'fulfilled') {
    rList = leavesRes.value;
  } else {
    recordSectionError(sectionErr, errorMessages, 'leaves', leavesRes.reason);
  }

  let cList: LeaveClosure[] = [];
  if (closuresRes.status === 'fulfilled') {
    cList = closuresRes.value;
  } else {
    recordSectionError(sectionErr, errorMessages, 'closures', closuresRes.reason);
  }

  // 4. Fetch closures matching any open LeaveRecords not already in top-N closures
  //    (skipped if unordered farm-wide closures fallback already loaded all closures for the farms)
  if (!sectionErr.leaves && !sectionErr.closures && rList.length > 0 && !usedFullFarmClosuresScan) {
    const openEmpIds = collectOpenLeaveEmployeeIds(rList, cList);
    if (openEmpIds.length > 0) {
      try {
        const openEmpChunks = chunkArray(openEmpIds, FIRESTORE_IN_BATCH_LIMIT);
        const extraSnaps = await Promise.all(
          openEmpChunks.map((chunk) =>
            getDocs(
              chunk.length === 1
                ? query(collection(db, 'LeaveClosures'), where('employeeId', '==', chunk[0]))
                : query(collection(db, 'LeaveClosures'), where('employeeId', 'in', chunk))
            )
          )
        );
        const extraClosures = extraSnaps.flatMap((s) =>
          s.docs.map((d) => ({ ...d.data(), docId: d.id } as unknown as LeaveClosure))
        );
        cList = mergeAndDeduplicateClosures([cList, extraClosures]);
      } catch (err) {
        recordSectionError(sectionErr, errorMessages, 'closures', err);
      }
    }
  }

  const scopedLeaveIds = new Set(rList.map((r) => r.leaveId).filter(Boolean));
  const filteredClosures = cList.filter((c) => {
    const directFarm = (c as any).farmId || (c as any).farm;
    if (directFarm && isInActiveFarmScope(userProfile, selectedFarmId, directFarm)) return true;
    if (c.leaveId && scopedLeaveIds.has(c.leaveId)) return true;
    if (c.employeeId && scopedEmpIdsLower.has(c.employeeId.trim().toLowerCase())) return true;
    return false;
  });

  return {
    employees: eList,
    leaveRecords: rList,
    closures: mergeAndDeduplicateClosures([filteredClosures]),
    failedSections: sectionErr,
    errorMessages: Array.from(new Set(errorMessages)),
  };
}
