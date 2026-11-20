import fs from 'node:fs';
import path from 'node:path';
import {
  buildDashboardCacheKey,
  buildDashboardPermissionSignature,
  clearDashboardCache,
  DashboardOperationalData,
  getDashboardCacheDiagnostics,
  getOrFetchDashboardData,
  hasValidDashboardCacheEntry,
  invalidateDashboardCache,
} from '../src/utils/dashboardCache';
import {
  chunkArray,
  collectOpenLeaveEmployeeIds,
  extractTransferredEmployeeIdsFromSources,
  FIRESTORE_IN_BATCH_LIMIT,
  isMissingIndexError,
  isTerminalLeaveStatus,
  mergeAndDeduplicateClosures,
} from '../src/utils/farmQueryHelpers';
import {
  calculateDashboardSummaryCounts,
  getUnclosedOverdueTransactions,
} from '../src/utils/employeeStatusUtils';
import { buildDefaultGeneralUserPermissionsMap } from '../src/utils/permissionUtils';
import { Employee, LeaveClosure, LeaveRecord, UserProfile } from '../src/types';

let passed = 0;
let failed = 0;

function assert(condition: unknown, label: string): void {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL: ${label}`);
  }
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  if (same) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL: ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
  }
}

function makePmUser(uid = 'pm-1'): UserProfile {
  return {
    userId: uid,
    uid,
    fullName: 'Production Manager',
    email: 'pm@farm.local',
    loginId: 'PM01',
    designation: 'Production Manager',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: '',
    assignedFarmIds: [],
    permissions: {},
    permissionVersion: 2,
    accountStatus: 'Active',
    createdBy: 'System',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
  };
}

function makeGeneralUser(overrides: Partial<UserProfile> = {}): UserProfile {
  const perms = buildDefaultGeneralUserPermissionsMap();
  if (!perms.modules) perms.modules = {};
  if (!perms.actions) perms.actions = {};
  if (!perms.actions.dashboard) perms.actions.dashboard = {};
  perms.modules.dashboard = true;
  perms.actions.dashboard.view = true;
  return {
    userId: 'gen-1',
    uid: 'gen-1',
    fullName: 'Farm User',
    email: 'user@farm.local',
    loginId: 'GEN01',
    designation: 'General User',
    role: 'General User',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    permissions: perms,
    permissionVersion: 2,
    accountStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeSamplePayload(tag: string): DashboardOperationalData {
  return {
    employees: [
      {
        employeeId: `EMP-${tag}`,
        employeeName: `Employee ${tag}`,
        fatherName: 'Father',
        farm: 'GP-01',
        designation: 'Supervisor',
        joiningDate: '2024-01-01',
        employeeStatus: 'Active',
        employmentStatus: 'Active',
        dutyStatus: 'Present on Duty',
        createdDate: '2024-01-01',
      },
    ],
    leaveRecords: [],
    closures: [],
    failedSections: { employees: false, leaves: false, closures: false },
    errorMessages: [],
  };
}

async function runTests() {
  clearDashboardCache();

  // 1. Cache Key Isolation Tests
  const pm1 = makePmUser('pm-1');
  const pm2 = makePmUser('pm-2');
  const genFarm1 = makeGeneralUser({ uid: 'u1', userId: 'u1', assignedFarmIds: ['GP-01'], assignedFarmId: 'GP-01' });
  const genFarm1And2 = makeGeneralUser({ uid: 'u1', userId: 'u1', assignedFarmIds: ['GP-01', 'GP-02'], assignedFarmId: 'GP-01' });
  const genReordered = makeGeneralUser({ uid: 'u1', userId: 'u1', assignedFarmIds: ['GP-02', 'GP-01'], assignedFarmId: 'GP-01' });

  const keyPm1All = buildDashboardCacheKey(pm1, 'ALL');
  const keyPm1Gp01 = buildDashboardCacheKey(pm1, 'GP-01');
  const keyPm2All = buildDashboardCacheKey(pm2, 'ALL');
  const keyGen1 = buildDashboardCacheKey(genFarm1, 'GP-01');
  const keyGen12All = buildDashboardCacheKey(genFarm1And2, 'ALL_ASSIGNED');
  const keyGenReorderedAll = buildDashboardCacheKey(genReordered, 'ALL_ASSIGNED');

  assert(keyPm1All !== keyPm1Gp01, 'PM ALL vs PM single-farm GP-01 produce distinct cache keys');
  assert(keyPm1All !== keyPm2All, 'Different user UIDs produce distinct cache keys');
  assert(keyGen1 !== keyPm1Gp01, 'General User vs PM on same farm produce distinct cache keys');
  assert(keyGen1 !== keyGen12All, 'Different assigned farm scopes produce distinct cache keys');
  assertEqual(keyGen12All, keyGenReorderedAll, 'Assigned farm order normalization produces deterministic cache key');

  const updatedPerms = buildDefaultGeneralUserPermissionsMap();
  if (!updatedPerms.modules) updatedPerms.modules = {};
  if (!updatedPerms.actions) updatedPerms.actions = {};
  updatedPerms.modules.dashboard = true;
  updatedPerms.actions.dashboard = { view: true };
  updatedPerms.modules.leaves = false;
  const genWithMorePerms = makeGeneralUser({ uid: 'u1', userId: 'u1', assignedFarmIds: ['GP-01'], permissions: updatedPerms });
  assert(
    buildDashboardPermissionSignature(genFarm1) !== buildDashboardPermissionSignature(genWithMorePerms),
    'Permission matrix change alters permission signature and cache key'
  );

  // 2. Cache Hit, In-Flight Deduplication & Invalidation Tests
  let fetchCount = 0;
  const firstResult = await getOrFetchDashboardData(keyGen1, async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return makeSamplePayload('A');
  });
  assertEqual(fetchCount, 1, 'Initial cold cache executes fetcher once');
  assertEqual(firstResult.employees[0].employeeId, 'EMP-A', 'Initial fetch returns expected payload');
  assert(hasValidDashboardCacheEntry(keyGen1), 'Successful fetch populates in-memory cache');

  // Repeated access without writes -> 0 fetches
  const secondResult = await getOrFetchDashboardData(keyGen1, async () => {
    fetchCount += 1;
    return makeSamplePayload('SHOULD_NOT_RUN');
  });
  assertEqual(fetchCount, 1, 'Subsequent read hits cache with zero extra fetches');
  assertEqual(secondResult.employees[0].employeeId, 'EMP-A', 'Cache hit preserves payload');

  // Concurrent calls -> in-flight deduplication executes fetcher once
  invalidateDashboardCache('test-concurrent');
  const keyAfterInv = buildDashboardCacheKey(genFarm1, 'GP-01');
  assert(keyAfterInv !== keyGen1, 'invalidateDashboardCache increments version in cache key');
  let concurrentFetches = 0;
  const [c1, c2, c3] = await Promise.all([
    getOrFetchDashboardData(keyAfterInv, async () => {
      concurrentFetches += 1;
      await new Promise((r) => setTimeout(r, 20));
      return makeSamplePayload('CONCURRENT');
    }),
    getOrFetchDashboardData(keyAfterInv, async () => {
      concurrentFetches += 1;
      return makeSamplePayload('DUP1');
    }),
    getOrFetchDashboardData(keyAfterInv, async () => {
      concurrentFetches += 1;
      return makeSamplePayload('DUP2');
    }),
  ]);
  assertEqual(concurrentFetches, 1, 'Concurrent Dashboard calls share single in-flight promise');
  assertEqual(c1.employees[0].employeeId, 'EMP-CONCURRENT', 'Concurrent caller 1 gets shared result');
  assertEqual(c2.employees[0].employeeId, 'EMP-CONCURRENT', 'Concurrent caller 2 gets shared result');
  assertEqual(c3.employees[0].employeeId, 'EMP-CONCURRENT', 'Concurrent caller 3 gets shared result');

  // Race-condition protection: write invalidation while older fetch is still in-flight
  const staleKey = buildDashboardCacheKey(genFarm1, 'GP-01');
  const stalePromise = getOrFetchDashboardData(staleKey, async () => {
    await new Promise((r) => setTimeout(r, 25));
    return makeSamplePayload('STALE');
  });
  invalidateDashboardCache('mid-flight-mutation');
  await stalePromise;
  assert(!hasValidDashboardCacheEntry(staleKey), 'In-flight fetch started before invalidation does not pollute cache after invalidation');

  // Transient failure is NOT cached
  const failKey = buildDashboardCacheKey(genFarm1, 'GP-01');
  await getOrFetchDashboardData(failKey, async () => ({
    employees: [],
    leaveRecords: [],
    closures: [],
    failedSections: { employees: true, leaves: false, closures: false },
    errorMessages: ['Cloud Firestore backend was temporarily unreachable.'],
  }));
  assert(!hasValidDashboardCacheEntry(failKey), 'Failed fetch is not persisted in cache');

  // clearDashboardCache on logout/account switch
  const diagBeforeClear = getDashboardCacheDiagnostics();
  assert(diagBeforeClear.invalidationVersion > 0, 'Diagnostics track invalidation version');
  clearDashboardCache();
  const diagAfterClear = getDashboardCacheDiagnostics();
  assertEqual(diagAfterClear.entryCount, 0, 'clearDashboardCache wipes all in-memory entries');
  assertEqual(diagAfterClear.inFlightCount, 0, 'clearDashboardCache wipes in-flight map');

  // 3. Batching, Transfer Detection & Closure Helper Tests
  assertEqual(chunkArray([]), [], 'Empty array produces zero query chunks');
  const sixtyFive = Array.from({ length: 65 }, (_, i) => `E-${i}`);
  const chunks = chunkArray(sixtyFive, FIRESTORE_IN_BATCH_LIMIT);
  assertEqual(chunks.length, 3, '65 items batch into 3 chunks of <=30 (30, 30, 5)');
  assertEqual(chunks[0].length, 30, 'First chunk size is 30');
  assertEqual(chunks[2].length, 5, 'Final chunk size is 5');

  const scopedEmps = [
    { employeeId: 'E-NON-TF-1', farm: 'GP-01' },
    { employeeId: 'E-NON-TF-2', farm: 'GP-01' },
    { employeeId: 'E-META-TF', farm: 'GP-01', transferDate: '2026-04-01' },
    { employeeId: 'E-HIST-ONLY-TF', farm: 'GP-01' }, // Missing transferDate field on Employee doc, present in FarmTransferHistory
  ];
  const transferredSet = extractTransferredEmployeeIdsFromSources(scopedEmps, [
    { employeeId: 'e-hist-only-tf' },
    { employeeId: 'E-OTHER-FARM' },
  ]);
  assert(!transferredSet.has('E-NON-TF-1'), 'Non-transferred employee excluded from historical employeeId query');
  assert(!transferredSet.has('E-NON-TF-2'), 'Second non-transferred employee excluded from historical employeeId query');
  assert(transferredSet.has('E-META-TF'), 'Employee with transferDate metadata included');
  assert(transferredSet.has('E-HIST-ONLY-TF'), 'Employee missing transferDate but present in FarmTransferHistory included');
  assert(!transferredSet.has('E-OTHER-FARM'), 'Out-of-scope transfer history record does not leak in');

  assert(isTerminalLeaveStatus('Returned'), 'Returned is terminal');
  assert(isTerminalLeaveStatus('Closed'), 'Closed is terminal');
  assert(isTerminalLeaveStatus('Cancelled'), 'Cancelled is terminal');
  assert(!isTerminalLeaveStatus('Active'), 'Active is open');
  assert(!isTerminalLeaveStatus('Overdue'), 'Overdue is open');
  assert(!isTerminalLeaveStatus('LegacyApproved'), 'Unexpected/legacy status is treated as open (not prematurely dropped)');
  assert(!isTerminalLeaveStatus(''), 'Empty status is treated as open (not prematurely dropped)');

  assert(isMissingIndexError({ code: 'failed-precondition', message: 'The query requires an index' }), 'Detects missing Firestore index error by code');
  assert(!isMissingIndexError({ code: 'permission-denied', message: 'Missing or insufficient permissions' }), 'Does not misclassify permission-denied as missing index');

  // Global Top-5 merge across multiple farms + deduplication
  const mkClosure = (id: string, leaveId: string, empId: string, date: string, farmId = 'GP-01'): LeaveClosure => ({
    returnId: id,
    leaveId,
    employeeId: empId,
    farmId,
    leaveStartDate: '2026-01-01',
    expectedReturnDate: '2026-01-10',
    actualReturnDate: date.slice(0, 10),
    returnStatus: 'On Time',
    overdueDays: 0,
    unusedDaysRestored: 0,
    closedBy: 'PM',
    closureDate: date,
  });

  const mergedClosures = mergeAndDeduplicateClosures([
    [
      mkClosure('RET-1', 'L-1', 'E1', '2026-10-01T10:00:00Z', 'GP-01'),
      mkClosure('RET-3', 'L-3', 'E3', '2026-10-03T10:00:00Z', 'GP-01'),
    ],
    [
      mkClosure('RET-3', 'L-3', 'E3', '2026-10-03T10:00:00Z', 'GP-01'), // duplicate
      mkClosure('RET-5', 'L-5', 'E5', '2026-10-05T10:00:00Z', 'GP-02'),
      mkClosure('RET-2', 'L-2', 'E2', '2026-10-02T10:00:00Z', 'GP-02'),
      mkClosure('RET-4', 'L-4', 'E4', '2026-10-04T10:00:00Z', 'GP-03'),
      mkClosure('RET-6', 'L-6', 'E6', '2026-10-06T10:00:00Z', 'GP-03'),
    ],
  ]);
  assertEqual(mergedClosures.length, 6, 'Deduplicates overlapping closure sources');
  assertEqual(
    mergedClosures.slice(0, 5).map((c) => c.returnId),
    ['RET-6', 'RET-5', 'RET-4', 'RET-3', 'RET-2'],
    'Global top 5 closures sorted descending across all farms'
  );

  // Open leaves missing closure detection
  const openLeaves: LeaveRecord[] = [
    {
      leaveId: 'L-OPEN-1',
      employeeId: 'E-OPEN-1',
      employeeName: 'Open One',
      farmId: 'GP-01',
      designation: 'Helper',
      leaveStartDate: '2026-10-01',
      expectedReturnDate: '2026-10-05',
      totalLeaveDays: 4,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'Active',
      createdBy: 'PM',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'L-6', // Already in mergedClosures
      employeeId: 'E6',
      employeeName: 'Already Covered',
      farmId: 'GP-03',
      designation: 'Helper',
      leaveStartDate: '2026-10-01',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 5,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'Active',
      createdBy: 'PM',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'L-LEGACY-OPEN',
      employeeId: 'E-LEGACY',
      employeeName: 'Legacy Status Open',
      farmId: 'GP-02',
      designation: 'Helper',
      leaveStartDate: '2026-09-01',
      expectedReturnDate: '2026-09-05',
      totalLeaveDays: 4,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'LegacyApproved' as any,
      createdBy: 'PM',
      createdDate: '2026-09-01',
    },
  ];
  const openEmpIds = collectOpenLeaveEmployeeIds(openLeaves, mergedClosures);
  assertEqual(openEmpIds, ['E-OPEN-1', 'E-LEGACY'], 'Identifies only open leaves lacking fetched closures (including unexpected/legacy statuses)');

  // 4. Dashboard KPI & Overdue Equivalence (Optimized Subset vs Full Historical Dataset)
  const testEmployees: Employee[] = [
    {
      employeeId: 'EMP-DUTY',
      employeeName: 'On Duty Staff',
      fatherName: 'F',
      farm: 'GP-01',
      designation: 'Worker',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      employmentStatus: 'Active',
      createdDate: '2023-01-01',
    },
    {
      employeeId: 'EMP-LEAVE',
      employeeName: 'On Leave Staff',
      fatherName: 'F',
      farm: 'GP-01',
      designation: 'Supervisor',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      employmentStatus: 'Active',
      createdDate: '2023-01-01',
    },
    {
      employeeId: 'EMP-OVERDUE',
      employeeName: 'Overdue Staff',
      fatherName: 'F',
      farm: 'GP-02',
      designation: 'Driver',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      employmentStatus: 'Active',
      createdDate: '2023-01-01',
    },
    {
      employeeId: 'EMP-STALE-STATUS',
      employeeName: 'Closed But Status Still Active',
      fatherName: 'F',
      farm: 'GP-01',
      designation: 'Worker',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      employmentStatus: 'Active',
      createdDate: '2023-01-01',
    },
  ];

  const historicalReturnedRecords: LeaveRecord[] = Array.from({ length: 50 }, (_, i) => ({
    leaveId: `L-HIST-${i}`,
    employeeId: 'EMP-DUTY',
    employeeName: 'On Duty Staff',
    farmId: 'GP-01',
    designation: 'Worker',
    leaveStartDate: '2025-01-01',
    expectedReturnDate: '2025-01-05',
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    relief: 'Relief Not Required',
    sanctioned: 'Sanctioned',
    status: (i % 5 === 0 ? 'Cancelled' : 'Returned') as any,
    createdBy: 'PM',
    createdDate: '2025-01-01',
  }));

  const activeOpenRecords: LeaveRecord[] = [
    {
      leaveId: 'L-CURR-LEAVE',
      employeeId: 'EMP-LEAVE',
      employeeName: 'On Leave Staff',
      farmId: 'GP-01',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-18',
      expectedReturnDate: '2026-10-25',
      totalLeaveDays: 7,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'Active',
      createdBy: 'PM',
      createdDate: '2026-10-18',
    },
    {
      leaveId: 'L-CURR-OVERDUE',
      employeeId: 'EMP-OVERDUE',
      employeeName: 'Overdue Staff',
      farmId: 'GP-02',
      designation: 'Driver',
      leaveStartDate: '2026-10-01',
      expectedReturnDate: '2026-10-10',
      totalLeaveDays: 9,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'Active',
      createdBy: 'PM',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'L-OPEN-WITH-OLD-CLOSURE',
      employeeId: 'EMP-STALE-STATUS',
      employeeName: 'Closed But Status Still Active',
      farmId: 'GP-01',
      designation: 'Worker',
      leaveStartDate: '2026-08-01',
      expectedReturnDate: '2026-08-05',
      totalLeaveDays: 4,
      selectedLeaveTypes: [],
      relief: 'Relief Not Required',
      sanctioned: 'Sanctioned',
      status: 'Active',
      createdBy: 'PM',
      createdDate: '2026-08-01',
    },
  ];

  const oldClosures = Array.from({ length: 40 }, (_, i) =>
    mkClosure(`RET-HIST-${i}`, `L-HIST-${i}`, 'EMP-DUTY', `2025-02-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z`)
  );
  const oldClosureForStaleOpen = mkClosure('RET-STALE-OPEN', 'L-OPEN-WITH-OLD-CLOSURE', 'EMP-STALE-STATUS', '2026-08-05T10:00:00Z');
  const recentTop5Closures = [
    mkClosure('RET-TOP-1', 'L-HIST-1', 'EMP-DUTY', '2026-10-19T10:00:00Z'),
    mkClosure('RET-TOP-2', 'L-HIST-2', 'EMP-DUTY', '2026-10-18T10:00:00Z'),
    mkClosure('RET-TOP-3', 'L-HIST-3', 'EMP-DUTY', '2026-10-17T10:00:00Z'),
    mkClosure('RET-TOP-4', 'L-HIST-4', 'EMP-DUTY', '2026-10-16T10:00:00Z'),
    mkClosure('RET-TOP-5', 'L-HIST-5', 'EMP-DUTY', '2026-10-15T10:00:00Z'),
  ];

  const fullRecords = [...historicalReturnedRecords, ...activeOpenRecords];
  const fullClosures = [...recentTop5Closures, oldClosureForStaleOpen, ...oldClosures];

  // Optimized closures = Top 5 + closures matching openLeaveRecords via collectOpenLeaveEmployeeIds
  const optimizedClosures = mergeAndDeduplicateClosures([
    recentTop5Closures,
    [oldClosureForStaleOpen],
  ]);

  const todayStr = '2026-10-20';
  const fullSummary = calculateDashboardSummaryCounts(testEmployees, fullRecords, fullClosures, todayStr);
  const optSummary = calculateDashboardSummaryCounts(testEmployees, activeOpenRecords, optimizedClosures, todayStr);
  assertEqual(optSummary, fullSummary, 'Optimized Dashboard summary counts match full historical dataset identically');
  assertEqual(optSummary, { activeStaff: 4, onDuty: 2, onLeave: 1, overdue: 1 }, 'Open record with old closure is correctly classified as On Duty');

  const fullOverdue = getUnclosedOverdueTransactions(fullRecords, fullClosures, testEmployees, todayStr);
  const optOverdue = getUnclosedOverdueTransactions(activeOpenRecords, optimizedClosures, testEmployees, todayStr);
  assertEqual(optOverdue, fullOverdue, 'Optimized overdue transactions list matches full historical dataset identically');

  // 5. Source Code Structural Guarantees
  const root = process.cwd();
  const cacheSrc = fs.readFileSync(path.join(root, 'src/utils/dashboardCache.ts'), 'utf8');
  assert(!cacheSrc.includes('localStorage') && !cacheSrc.includes('sessionStorage'), 'dashboardCache uses in-memory storage only (no localStorage/sessionStorage)');

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert(!appSrc.includes('farmContextVersion]'), 'App.tsx IslamicHolidayEvents startup check does not depend on farmContextVersion');
  assert(appSrc.includes('isVisible={currentModule === \'Dashboard\'}'), 'App.tsx passes isVisible to persistent Dashboard');

  const dashSrc = fs.readFileSync(path.join(root, 'src/components/Dashboard.tsx'), 'utf8');
  assert(!dashSrc.includes("collection(db, 'Farms')"), 'Dashboard.tsx reuses accessibleFarms from AuthContext instead of querying Farms');
  assert(dashSrc.includes('fetchDashboardOperationalDataOptimized'), 'Dashboard.tsx uses fetchDashboardOperationalDataOptimized');

  const writeFiles = [
    'src/components/leave/AssignLeaveWizard.tsx',
    'src/components/leave/modals/EditLeaveModal.tsx',
    'src/components/leave/modals/DeleteLeaveModal.tsx',
    'src/components/leave/LeaveReturnClosureSubmodule.tsx',
    'src/components/LeaveManagement.tsx',
    'src/components/EmployeeManagement.tsx',
    'src/components/EmployeeTransferModule.tsx',
    'src/components/FarmManagement.tsx',
    'src/components/BackupRestore.tsx',
  ];
  for (const relPath of writeFiles) {
    const content = fs.readFileSync(path.join(root, relPath), 'utf8');
    assert(content.includes('invalidateDashboardCache('), `${relPath} calls invalidateDashboardCache on write paths`);
  }

  console.log(`\nDashboard Read Optimization Suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test failure:', err);
  process.exit(1);
});
