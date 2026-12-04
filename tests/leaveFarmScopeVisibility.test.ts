import fs from 'node:fs';
import path from 'node:path';
import {
  buildEmployeeCurrentFarmMap,
  getEmployeeCurrentFarmId,
  isRecordVisibleByCurrentEmployeeFarm,
} from '../src/utils/farmQueryHelpers';
import { getAuthoritativeLeaveStatus } from '../src/utils/leaveCalculations';
import { Employee, LeaveClosure, LeaveRecord, UserProfile } from '../src/types';

function makePmUser(): UserProfile {
  return {
    userId: 'pm-1',
    uid: 'pm-1',
    fullName: 'Production Manager',
    email: 'pm@farm.local',
    loginId: 'PM01',
    designation: 'Production Manager',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: '',
    assignedFarmIds: [],
    permissions: {},
    accountStatus: 'Active',
    createdBy: 'System',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
  };
}

function makeFarmUser(userId: string, assignedFarmIds: string[]): UserProfile {
  return {
    userId,
    uid: userId,
    fullName: `User ${assignedFarmIds.join('+')}`,
    email: `${userId}@farm.local`,
    loginId: userId.toUpperCase(),
    designation: 'Farm Supervisor',
    role: 'General User',
    farmScope: 'SELECTED',
    assignedFarmId: assignedFarmIds[0] || '',
    assignedFarmIds,
    permissions: {
      modules: { leaves: true },
      subModules: {
        leaves: {
          active_leaves: { view: true, close: true, edit: false, delete: false },
          leave_transactions: { view: true, close: true, delete: false },
          leave_closure: { close: true },
        },
      },
      actions: {
        leaves: { view: true, close: true },
      },
    } as any,
    accountStatus: 'Active',
    createdBy: 'pm-1',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
  };
}

/**
 * Mirrors ActiveLeavesTable (Leave Without Closure) visibility + status + closure exclusion + farm dropdown filter
 */
function evaluateLeaveWithoutClosureVisibility(params: {
  leaveRecords: LeaveRecord[];
  allClosures: LeaveClosure[];
  employees: Employee[];
  userProfile: UserProfile;
  selectedFarmId: string;
  farmDropdownFilter?: string;
}): LeaveRecord[] {
  const { leaveRecords, allClosures, employees, userProfile, selectedFarmId, farmDropdownFilter = 'ALL' } = params;
  const empFarmMap = buildEmployeeCurrentFarmMap(employees);
  const closureMap = new Map<string, LeaveClosure>();
  for (const c of allClosures) {
    if (c.leaveId) closureMap.set(c.leaveId, c);
  }

  return leaveRecords.filter((r) => {
    const liveStatus = getAuthoritativeLeaveStatus(r, allClosures);
    if (
      liveStatus === 'Returned' ||
      liveStatus === 'Closed' ||
      liveStatus === 'Cancelled' ||
      liveStatus === 'Rejected'
    ) {
      return false;
    }
    if (closureMap.has(r.leaveId)) {
      return false;
    }

    const ownerFarm = getEmployeeCurrentFarmId(r.employeeId, empFarmMap);
    if (!isRecordVisibleByCurrentEmployeeFarm(r, empFarmMap, userProfile, selectedFarmId)) {
      return false;
    }
    if (farmDropdownFilter !== 'ALL' && ownerFarm.toLowerCase() !== farmDropdownFilter.toLowerCase()) {
      return false;
    }
    return true;
  });
}

/**
 * Mirrors LeavesTransactionsTable (Leave Transactions) visibility + farm dropdown filter
 */
function evaluateLeaveTransactionsVisibility(params: {
  leaveRecords: LeaveRecord[];
  employees: Employee[];
  userProfile: UserProfile;
  selectedFarmId: string;
  farmDropdownFilter?: string;
}): LeaveRecord[] {
  const { leaveRecords, employees, userProfile, selectedFarmId, farmDropdownFilter = 'ALL' } = params;
  const empFarmMap = buildEmployeeCurrentFarmMap(employees);

  return leaveRecords.filter((rec) => {
    const ownerFarm = getEmployeeCurrentFarmId(rec.employeeId, empFarmMap);
    if (!isRecordVisibleByCurrentEmployeeFarm(rec, empFarmMap, userProfile, selectedFarmId)) {
      return false;
    }
    if (farmDropdownFilter !== 'ALL' && ownerFarm.toLowerCase() !== farmDropdownFilter.toLowerCase()) {
      return false;
    }
    return true;
  });
}

function runLeaveFarmScopeVisibilityTests() {
  console.log('=== LEAVE WITHOUT CLOSURE & LEAVE TRANSACTIONS FARM SCOPE VISIBILITY TEST SUITE ===');
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName}${detail ? ` (${detail})` : ''}`);
      failed++;
    }
  }

  const rootDir = path.resolve(process.cwd());

  const userFarm32 = makeFarmUser('gu-32', ['32']);
  const userFarm45 = makeFarmUser('gu-45', ['45']);
  const userFarm50 = makeFarmUser('gu-50', ['50']);
  const userMulti45_50 = makeFarmUser('gu-45-50', ['45', '50']);
  const pmUser = makePmUser();

  const today = new Date();
  const isoOffset = (days: number) => {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().split('T')[0];
  };

  // Records originally created while EMP-T1 was at Farm 32
  const lvActiveOld: LeaveRecord = {
    leaveId: 'LV-2026-000101',
    employeeId: 'EMP-T1',
    employeeName: 'Tariq Mahmood',
    farmId: '32', // Historical Farm ID must remain untouched
    designation: 'Supervisor',
    leaveStartDate: isoOffset(-2),
    leaveEndDate: isoOffset(3),
    expectedReturnDate: isoOffset(4),
    totalLeaveDays: 6,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Farm 32 User',
    createdDate: '2026-01-10T08:00:00.000Z',
  };

  const lvScheduledOld: LeaveRecord = {
    leaveId: 'LV-2026-000102',
    employeeId: 'EMP-T1',
    employeeName: 'Tariq Mahmood',
    farmId: '32',
    designation: 'Supervisor',
    leaveStartDate: isoOffset(5),
    leaveEndDate: isoOffset(8),
    expectedReturnDate: isoOffset(9),
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    status: 'Scheduled',
    createdBy: 'Farm 32 User',
    createdDate: '2026-01-12T08:00:00.000Z',
  };

  const lvOverdueOld: LeaveRecord = {
    leaveId: 'LV-2026-000103',
    employeeId: 'EMP-T1',
    employeeName: 'Tariq Mahmood',
    farmId: '32',
    designation: 'Supervisor',
    leaveStartDate: isoOffset(-12),
    leaveEndDate: isoOffset(-8),
    expectedReturnDate: isoOffset(-7),
    totalLeaveDays: 5,
    selectedLeaveTypes: [],
    status: 'Active', // Live status evaluates to Overdue because expectedReturnDate < today and no closure
    createdBy: 'Farm 32 User',
    createdDate: '2026-01-05T08:00:00.000Z',
  };

  const lvClosedOld: LeaveRecord = {
    leaveId: 'LV-2026-000090',
    employeeId: 'EMP-T1',
    employeeName: 'Tariq Mahmood',
    farmId: '32',
    designation: 'Supervisor',
    leaveStartDate: '2025-11-01',
    leaveEndDate: '2025-11-03',
    expectedReturnDate: '2025-11-04',
    actualReturnDate: '2025-11-04',
    totalLeaveDays: 3,
    selectedLeaveTypes: [],
    status: 'Returned',
    createdBy: 'Farm 32 User',
    createdDate: '2025-10-28T08:00:00.000Z',
  };

  const closureForOld: LeaveClosure = {
    returnId: 'RET-2025-001',
    leaveId: 'LV-2026-000090',
    employeeId: 'EMP-T1',
    farmId: '32',
    leaveStartDate: '2025-11-01',
    expectedReturnDate: '2025-11-04',
    actualReturnDate: '2025-11-04',
    returnStatus: 'On Time',
    overdueDays: 0,
    unusedDaysRestored: 0,
    closedBy: 'Farm 32 User',
    closureDate: '2025-11-04T09:00:00.000Z',
  };

  // Unrelated employee on Farm 50 (with a historical record also created on Farm 50)
  const lvFarm50: LeaveRecord = {
    leaveId: 'LV-2026-000201',
    employeeId: 'EMP-50',
    employeeName: 'Bilal Ahmad',
    farmId: '50',
    designation: 'Attendant',
    leaveStartDate: isoOffset(-1),
    leaveEndDate: isoOffset(2),
    expectedReturnDate: isoOffset(3),
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Farm 50 User',
    createdDate: '2026-02-01T08:00:00.000Z',
  };

  // Unclosed historical record for EMP-T1 created AFTER transfer to Farm 45
  const lvNewAtFarm45: LeaveRecord = {
    leaveId: 'LV-2026-000301',
    employeeId: 'EMP-T1',
    employeeName: 'Tariq Mahmood',
    farmId: '45',
    designation: 'Supervisor',
    leaveStartDate: isoOffset(12),
    leaveEndDate: isoOffset(14),
    expectedReturnDate: isoOffset(15),
    totalLeaveDays: 3,
    selectedLeaveTypes: [],
    status: 'Scheduled',
    createdBy: 'Farm 45 User',
    createdDate: '2026-03-01T08:00:00.000Z',
  };

  // ---------------------------------------------------------------------------
  // TEST 1: Same Farm Visibility (Before Transfer: EMP-T1 at Farm 32)
  // ---------------------------------------------------------------------------
  const employeesBeforeTransfer: Employee[] = [
    {
      employeeId: 'EMP-T1',
      employeeName: 'Tariq Mahmood',
      designation: 'Supervisor',
      farm: '32',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      createdDate: '2023-01-01',
    },
    {
      employeeId: 'EMP-50',
      employeeName: 'Bilal Ahmad',
      designation: 'Attendant',
      farm: '50',
      joiningDate: '2023-01-01',
      employeeStatus: 'Active',
      createdDate: '2023-01-01',
    },
  ];
  const initialRecords = [lvActiveOld, lvScheduledOld, lvOverdueOld, lvClosedOld, lvFarm50];

  const t1LwcFarm32 = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: initialRecords,
    allClosures: [closureForOld],
    employees: employeesBeforeTransfer,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t1TxnFarm32 = evaluateLeaveTransactionsVisibility({
    leaveRecords: initialRecords,
    employees: employeesBeforeTransfer,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  assert(
    t1LwcFarm32.map((r) => r.leaveId).join(',') === 'LV-2026-000101,LV-2026-000102,LV-2026-000103',
    'Test 1A (Same Farm - Leave Without Closure): Farm 32 user sees EMP-T1 unclosed records only (excludes closed & Farm 50)'
  );
  assert(
    t1TxnFarm32.map((r) => r.leaveId).join(',') === 'LV-2026-000101,LV-2026-000102,LV-2026-000103,LV-2026-000090',
    'Test 1B (Same Farm - Leave Transactions): Farm 32 user sees all EMP-T1 transactions only'
  );

  // ---------------------------------------------------------------------------
  // TEST 2: Transfer to Another Farm (Farm 32 -> Farm 45) -> Hidden from Farm 32 User
  // ---------------------------------------------------------------------------
  const employeesAfterTransferTo45: Employee[] = [
    { ...employeesBeforeTransfer[0], farm: '45' },
    employeesBeforeTransfer[1],
  ];
  const recordsAfterTransfer = [...initialRecords, lvNewAtFarm45];

  // Note: Even if Farm 32 client ONLY has Farm 32 employees loaded, OR even if ALL employees are loaded in memory,
  // Farm 32 User MUST NOT see any record for EMP-T1!
  const farm32OnlyEmployees = employeesAfterTransferTo45.filter((e) => e.farm === '32');
  const t2LwcFarm32ScopedEmps = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: recordsAfterTransfer,
    allClosures: [closureForOld],
    employees: farm32OnlyEmployees,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t2LwcFarm32AllEmps = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: recordsAfterTransfer,
    allClosures: [closureForOld],
    employees: employeesAfterTransferTo45,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t2TxnFarm32ScopedEmps = evaluateLeaveTransactionsVisibility({
    leaveRecords: recordsAfterTransfer,
    employees: farm32OnlyEmployees,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t2TxnFarm32AllEmps = evaluateLeaveTransactionsVisibility({
    leaveRecords: recordsAfterTransfer,
    employees: employeesAfterTransferTo45,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  assert(
    t2LwcFarm32ScopedEmps.length === 0 && t2LwcFarm32AllEmps.length === 0,
    'Test 2A (Transfer Out - Leave Without Closure): Farm 32 user sees ZERO records of transferred-out EMP-T1 (even with historical farmId=32)'
  );
  assert(
    t2TxnFarm32ScopedEmps.length === 0 && t2TxnFarm32AllEmps.length === 0,
    'Test 2B (Transfer Out - Leave Transactions): Farm 32 user sees ZERO transactions of transferred-out EMP-T1 (even with historical farmId=32)'
  );

  // ---------------------------------------------------------------------------
  // TEST 3: Historical Transaction Visibility (Farm 45 User sees historical Farm 32 txns + new Farm 45 txns)
  // ---------------------------------------------------------------------------
  const t3TxnFarm45 = evaluateLeaveTransactionsVisibility({
    leaveRecords: recordsAfterTransfer,
    employees: employeesAfterTransferTo45.filter((e) => e.farm === '45'),
    userProfile: userFarm45,
    selectedFarmId: '45',
  });
  assert(
    t3TxnFarm45.map((r) => r.leaveId).join(',') ===
      'LV-2026-000101,LV-2026-000102,LV-2026-000103,LV-2026-000090,LV-2026-000301',
    'Test 3 (Historical Leave Transactions): Farm 45 user sees ALL historical Farm 32 + new Farm 45 transactions for EMP-T1'
  );

  // ---------------------------------------------------------------------------
  // TEST 4: Historical Leave Without Closure Visibility (Farm 45 User)
  // ---------------------------------------------------------------------------
  const t4LwcFarm45 = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: recordsAfterTransfer,
    allClosures: [closureForOld],
    employees: employeesAfterTransferTo45.filter((e) => e.farm === '45'),
    userProfile: userFarm45,
    selectedFarmId: '45',
  });
  assert(
    t4LwcFarm45.map((r) => r.leaveId).join(',') ===
      'LV-2026-000101,LV-2026-000102,LV-2026-000103,LV-2026-000301',
    'Test 4 (Historical Leave Without Closure): Farm 45 user sees ALL unclosed leaves assigned at Farm 32 and Farm 45'
  );

  // ---------------------------------------------------------------------------
  // TEST 5: Leave Status Verification (Active, Scheduled, Overdue)
  // ---------------------------------------------------------------------------
  const statusesSeenByFarm45 = t4LwcFarm45.map((r) => getAuthoritativeLeaveStatus(r, [closureForOld]));
  assert(
    statusesSeenByFarm45.includes('Active') &&
      statusesSeenByFarm45.includes('Scheduled') &&
      statusesSeenByFarm45.includes('Overdue'),
    'Test 5 (Leave Statuses): Active, Scheduled, and Overdue historical unclosed records remain visible to Farm 45 user'
  );

  // ---------------------------------------------------------------------------
  // TEST 6: Multiple Farm Scope (Farm 45 + Farm 50 User)
  // ---------------------------------------------------------------------------
  // Add an employee still on Farm 32 to confirm exclusion of unauthorized Farm 32
  const empOnFarm32: Employee = {
    employeeId: 'EMP-32-STAY',
    employeeName: 'Stay At 32',
    designation: 'Worker',
    farm: '32',
    joiningDate: '2024-01-01',
    employeeStatus: 'Active',
    createdDate: '2024-01-01',
  };
  const lvStay32: LeaveRecord = {
    leaveId: 'LV-2026-000401',
    employeeId: 'EMP-32-STAY',
    employeeName: 'Stay At 32',
    farmId: '32',
    designation: 'Worker',
    leaveStartDate: isoOffset(-1),
    leaveEndDate: isoOffset(2),
    expectedReturnDate: isoOffset(3),
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Farm 32 User',
    createdDate: '2026-02-15T08:00:00.000Z',
  };
  const allEmployeesWithStay = [...employeesAfterTransferTo45, empOnFarm32];
  const allRecordsWithStay = [...recordsAfterTransfer, lvStay32];

  const t6LwcMultiAll = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: allRecordsWithStay,
    allClosures: [closureForOld],
    employees: allEmployeesWithStay,
    userProfile: userMulti45_50,
    selectedFarmId: 'ALL_ASSIGNED',
  });
  const t6TxnMultiAll = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: allEmployeesWithStay,
    userProfile: userMulti45_50,
    selectedFarmId: 'ALL_ASSIGNED',
  });
  assert(
    t6LwcMultiAll.some((r) => r.employeeId === 'EMP-T1') &&
      t6LwcMultiAll.some((r) => r.employeeId === 'EMP-50') &&
      !t6LwcMultiAll.some((r) => r.employeeId === 'EMP-32-STAY'),
    'Test 6A (Multi-Farm ALL_ASSIGNED - Leave Without Closure): sees Farm 45 + Farm 50 employees, excludes Farm 32'
  );
  assert(
    t6TxnMultiAll.some((r) => r.employeeId === 'EMP-T1') &&
      t6TxnMultiAll.some((r) => r.employeeId === 'EMP-50') &&
      !t6TxnMultiAll.some((r) => r.employeeId === 'EMP-32-STAY'),
    'Test 6B (Multi-Farm ALL_ASSIGNED - Leave Transactions): sees Farm 45 + Farm 50 employees, excludes Farm 32'
  );

  const t6DropdownFarm50Only = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: allEmployeesWithStay,
    userProfile: userMulti45_50,
    selectedFarmId: 'ALL_ASSIGNED',
    farmDropdownFilter: '50',
  });
  assert(
    t6DropdownFarm50Only.length === 1 && t6DropdownFarm50Only[0].employeeId === 'EMP-50',
    'Test 6C (Multi-Farm Dropdown Filter): selecting Farm 50 filters strictly by Employee current Farm ID'
  );

  // ---------------------------------------------------------------------------
  // TEST 7: Unrelated Farm (Farm 50-only User must NOT see EMP-T1 now at Farm 45)
  // ---------------------------------------------------------------------------
  const t7LwcFarm50 = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: allRecordsWithStay,
    allClosures: [closureForOld],
    employees: allEmployeesWithStay,
    userProfile: userFarm50,
    selectedFarmId: '50',
  });
  const t7TxnFarm50 = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: allEmployeesWithStay,
    userProfile: userFarm50,
    selectedFarmId: '50',
  });
  assert(
    t7LwcFarm50.every((r) => r.employeeId === 'EMP-50') &&
      !t7LwcFarm50.some((r) => r.employeeId === 'EMP-T1' || r.employeeId === 'EMP-32-STAY'),
    'Test 7A (Unrelated Farm - Leave Without Closure): Farm 50 user blocked from Farm 45 & Farm 32 employees'
  );
  assert(
    t7TxnFarm50.every((r) => r.employeeId === 'EMP-50') &&
      !t7TxnFarm50.some((r) => r.employeeId === 'EMP-T1' || r.employeeId === 'EMP-32-STAY'),
    'Test 7B (Unrelated Farm - Leave Transactions): Farm 50 user blocked from Farm 45 & Farm 32 employees'
  );

  // ---------------------------------------------------------------------------
  // TEST 8: Transfer Back (Farm 45 -> Farm 32)
  // ---------------------------------------------------------------------------
  const employeesTransferredBackTo32: Employee[] = [
    { ...employeesBeforeTransfer[0], farm: '32' },
    employeesBeforeTransfer[1],
    empOnFarm32,
  ];
  const t8LwcFarm32AfterBack = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: allRecordsWithStay,
    allClosures: [closureForOld],
    employees: employeesTransferredBackTo32,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t8TxnFarm32AfterBack = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: employeesTransferredBackTo32,
    userProfile: userFarm32,
    selectedFarmId: '32',
  });
  const t8LwcFarm45AfterBack = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: allRecordsWithStay,
    allClosures: [closureForOld],
    employees: employeesTransferredBackTo32,
    userProfile: userFarm45,
    selectedFarmId: '45',
  });
  const t8TxnFarm45AfterBack = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: employeesTransferredBackTo32,
    userProfile: userFarm45,
    selectedFarmId: '45',
  });
  assert(
    t8LwcFarm32AfterBack.some((r) => r.leaveId === 'LV-2026-000301') &&
      t8LwcFarm32AfterBack.some((r) => r.leaveId === 'LV-2026-000101') &&
      t8LwcFarm45AfterBack.length === 0,
    'Test 8A (Transfer Back - Leave Without Closure): visibility returns to Farm 32 user (including Farm 45 leaves) and hides from Farm 45 user'
  );
  assert(
    t8TxnFarm32AfterBack.some((r) => r.leaveId === 'LV-2026-000301') &&
      t8TxnFarm32AfterBack.some((r) => r.leaveId === 'LV-2026-000090') &&
      t8TxnFarm45AfterBack.length === 0,
    'Test 8B (Transfer Back - Leave Transactions): visibility returns to Farm 32 user and hides from Farm 45 user'
  );

  // ---------------------------------------------------------------------------
  // TEST 9: Existing Closure Records Excluded from Leave Without Closure
  // ---------------------------------------------------------------------------
  assert(
    !t4LwcFarm45.some((r) => r.leaveId === 'LV-2026-000090') &&
      t3TxnFarm45.some((r) => r.leaveId === 'LV-2026-000090'),
    'Test 9 (Existing Closure Exclusion): closed record excluded from Leave Without Closure but visible in Leave Transactions for Farm 45 user'
  );

  // ---------------------------------------------------------------------------
  // TEST 10: Production Manager Full Access Preserved
  // ---------------------------------------------------------------------------
  const t10LwcPm = evaluateLeaveWithoutClosureVisibility({
    leaveRecords: allRecordsWithStay,
    allClosures: [closureForOld],
    employees: allEmployeesWithStay,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
  });
  const t10TxnPm = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: allEmployeesWithStay,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
  });
  const t10PmFilterFarm32 = evaluateLeaveTransactionsVisibility({
    leaveRecords: allRecordsWithStay,
    employees: allEmployeesWithStay,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
    farmDropdownFilter: '32',
  });
  assert(
    t10LwcPm.length === 6 && t10TxnPm.length === 7,
    'Test 10A (Production Manager): retains full access to all eligible records across all farms'
  );
  assert(
    t10PmFilterFarm32.length === 1 && t10PmFilterFarm32[0].employeeId === 'EMP-32-STAY',
    'Test 10B (Production Manager Farm Filter): selecting Farm 32 excludes EMP-T1 currently transferred to Farm 45'
  );

  // ---------------------------------------------------------------------------
  // TEST 11: Non-Mutating Historical Farm IDs + Static Security & Query Audit
  // ---------------------------------------------------------------------------
  assert(
    lvActiveOld.farmId === '32' &&
      lvScheduledOld.farmId === '32' &&
      lvOverdueOld.farmId === '32' &&
      lvClosedOld.farmId === '32',
    'Test 11A (Data Integrity): historical leave records keep original farmId without mutation'
  );

  const leaveMgmtSrc = fs.readFileSync(path.join(rootDir, 'src/components/LeaveManagement.tsx'), 'utf8');
  const activeLeavesSrc = fs.readFileSync(path.join(rootDir, 'src/components/leave/ActiveLeavesTable.tsx'), 'utf8');
  const leaveTxnsSrc = fs.readFileSync(path.join(rootDir, 'src/components/leave/LeavesTransactionsTable.tsx'), 'utf8');
  const farmQueryUtilsSrc = fs.readFileSync(path.join(rootDir, 'src/utils/farmQueryUtils.ts'), 'utf8');
  const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');

  assert(
    leaveMgmtSrc.includes('currentEmployeeFarmOnly: true') &&
      !leaveMgmtSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, r.farmId)'),
    'Test 11B (LeaveManagement Retrieval): uses currentEmployeeFarmOnly and does not authorize via historical r.farmId'
  );
  assert(
    activeLeavesSrc.includes('isRecordVisibleByCurrentEmployeeFarm') &&
      !activeLeavesSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, r.farmId)') &&
      !activeLeavesSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId)'),
    'Test 11C (ActiveLeavesTable): enforces current Employee Farm ID for visibility & row actions'
  );
  assert(
    leaveTxnsSrc.includes('isRecordVisibleByCurrentEmployeeFarm') &&
      !leaveTxnsSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId)'),
    'Test 11D (LeavesTransactionsTable): enforces current Employee Farm ID for visibility & row actions'
  );
  assert(
    farmQueryUtilsSrc.includes('options?.currentEmployeeFarmOnly') &&
      rulesSrc.includes('function uAuthoritativeEmpFarmAllowed(u, data)') &&
      rulesSrc.includes("p.modules.get('leaves', false) == true"),
    'Test 11E (Firestore Query & Security Rules): enforces current Employee Farm ID in query retrieval and document get rules'
  );

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runLeaveFarmScopeVisibilityTests();
