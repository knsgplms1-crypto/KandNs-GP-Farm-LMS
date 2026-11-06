import { LeaveRecord, LeaveClosure } from '../src/types';

export function verifyEmployeeLeaveClosureStatus(
  employeeId: string,
  empLeaveRecords: LeaveRecord[],
  empClosures: LeaveClosure[]
): {
  allowed: boolean;
  title?: string;
  message?: string;
  unresolvedRecords: Array<{
    leaveId: string;
    leaveStartDate: string;
    leaveEndDate?: string;
    expectedReturnDate: string;
    status: string;
  }>;
} {
  const closedLeaveIds = new Set<string>();
  empClosures.forEach((c) => {
    if (c.leaveId) closedLeaveIds.add(c.leaveId);
  });

  const unresolved = empLeaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    const status = String(rec.status || '').trim();
    if (status === 'Cancelled' || status === 'Rejected') return false;
    if (closedLeaveIds.has(rec.leaveId) || status === 'Returned' || status === 'Closed') {
      return false;
    }
    return true;
  });

  if (unresolved.length > 0) {
    const isPlural = unresolved.length > 1;
    const title = 'Previous Leave Closure Pending!';
    const message = isPlural
      ? 'This employee has existing leave records without completed closures. Please complete all previous leave closures before assigning a new leave.'
      : 'This employee has an existing leave record without a completed closure. Please complete the previous leave closure before assigning a new leave.';

    const formattedRecords = unresolved.map((r) => ({
      leaveId: r.leaveId,
      leaveStartDate: r.leaveStartDate,
      leaveEndDate: r.leaveEndDate || r.expectedReturnDate,
      expectedReturnDate: r.expectedReturnDate,
      status: r.status,
    }));

    return {
      allowed: false,
      title,
      message,
      unresolvedRecords: formattedRecords,
    };
  }

  return {
    allowed: true,
    unresolvedRecords: [],
  };
}

function runTests() {
  console.log('=== RUNNING PENDING LEAVE CLOSURE VALIDATION TEST SUITE ===\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName} ${detail ? `(${detail})` : ''}`);
      failed++;
    }
  }

  const empId = 'EMP-100';

  // 1. Employee has no previous leave -> Allow Step 2
  const res1 = verifyEmployeeLeaveClosureStatus(empId, [], []);
  assert(res1.allowed === true, 'Scenario 1: Employee has no previous leave -> Allow Step 2');

  // 2. Previous leave is Active without closure -> Block Step 2
  const activeLeave: LeaveRecord = {
    leaveId: 'LV-001',
    employeeId: empId,
    employeeName: 'John Doe',
    farmId: 'GF-01',
    designation: 'Worker',
    leaveStartDate: '2026-11-01',
    expectedReturnDate: '2026-11-05',
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-10-30',
  };

  const res2 = verifyEmployeeLeaveClosureStatus(empId, [activeLeave], []);
  assert(res2.allowed === false, 'Scenario 2A: Previous leave is Active without closure -> Block Step 2');
  assert(res2.title === 'Previous Leave Closure Pending!', 'Scenario 2B: Title matches blocking specification');
  assert(
    res2.message ===
      'This employee has an existing leave record without a completed closure. Please complete the previous leave closure before assigning a new leave.',
    'Scenario 2C: Message matches blocking specification'
  );

  // 3. Previous leave is Scheduled without closure -> Block Step 2
  const scheduledLeave: LeaveRecord = {
    ...activeLeave,
    leaveId: 'LV-002',
    status: 'Scheduled',
  };
  const res3 = verifyEmployeeLeaveClosureStatus(empId, [scheduledLeave], []);
  assert(res3.allowed === false, 'Scenario 3: Previous leave is Scheduled without closure -> Block Step 2');

  // 4. Previous leave is Overdue without closure -> Block Step 2
  const overdueLeave: LeaveRecord = {
    ...activeLeave,
    leaveId: 'LV-003',
    status: 'Overdue',
  };
  const res4 = verifyEmployeeLeaveClosureStatus(empId, [overdueLeave], []);
  assert(res4.allowed === false, 'Scenario 4: Previous leave is Overdue without closure -> Block Step 2');

  // 5. Previous leave is successfully closed -> Allow Step 2
  const closureRec: LeaveClosure = {
    returnId: 'RET-001',
    leaveId: 'LV-001',
    employeeId: empId,
    leaveStartDate: '2026-11-01',
    expectedReturnDate: '2026-11-05',
    actualReturnDate: '2026-11-05',
    returnStatus: 'On Time',
    overdueDays: 0,
    unusedDaysRestored: 0,
    closedBy: 'Admin',
    closureDate: '2026-11-05',
  };
  const res5 = verifyEmployeeLeaveClosureStatus(empId, [activeLeave], [closureRec]);
  assert(res5.allowed === true, 'Scenario 5: Previous leave is successfully closed -> Allow Step 2');

  // 6. Multiple unresolved previous leaves -> Block Step 2
  const res6 = verifyEmployeeLeaveClosureStatus(empId, [activeLeave, overdueLeave], []);
  assert(res6.allowed === false, 'Scenario 6A: Multiple unresolved previous leaves -> Block Step 2');
  assert(res6.unresolvedRecords.length === 2, 'Scenario 6B: Lists all unresolved leave records');

  // 7. Closure is completed and Next Step is clicked again -> Allow Step 2 if no other pending closure exists
  const res7 = verifyEmployeeLeaveClosureStatus(empId, [activeLeave, overdueLeave], [
    closureRec,
    { ...closureRec, returnId: 'RET-002', leaveId: 'LV-003' },
  ]);
  assert(res7.allowed === true, 'Scenario 7: When all closures completed -> Allow Step 2');

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
