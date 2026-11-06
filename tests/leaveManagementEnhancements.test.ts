import { Employee, LeaveRecord, LeaveClosure } from '../src/types';
import {
  isEmployeeActive,
  getAuthoritativeEmployeeCategory,
  getAuthoritativeDaysOnDuty,
  calculateOverdueDays,
  getUnclosedOverdueTransactions,
  calculateDashboardSummaryCounts,
} from '../src/utils/employeeStatusUtils';

function runTests() {
  console.log('=== RUNNING LEAVE MANAGEMENT ENHANCEMENTS TEST SUITE ===\n');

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

  // Sample Mock Employees
  const emp1: Employee = {
    employeeId: 'EMP-001',
    employeeName: 'Ahmed Khan',
    designation: 'Farm Worker',
    farm: 'GF-01',
    joiningDate: '2026-01-01',
    employeeStatus: 'Active',
    createdDate: '2026-01-01',
  };

  const emp2: Employee = {
    employeeId: 'EMP-002',
    employeeName: 'Tariq Mahmood',
    designation: 'Supervisor',
    farm: 'GF-01',
    joiningDate: '2026-02-01',
    employeeStatus: 'Active',
    createdDate: '2026-02-01',
  };

  const emp3: Employee = {
    employeeId: 'EMP-003',
    employeeName: 'Bilal Hassan',
    designation: 'Manager',
    farm: 'GF-02',
    joiningDate: '2026-03-01',
    employeeStatus: 'Active',
    createdDate: '2026-03-01',
  };

  const inactiveEmp: Employee = {
    employeeId: 'EMP-999',
    employeeName: 'Former Staff',
    designation: 'Helper',
    farm: 'GF-01',
    joiningDate: '2025-01-01',
    employeeStatus: 'Inactive',
    createdDate: '2025-01-01',
  };

  // -------------------------------------------------------------------------
  // TEST 1: Scheduled Leave becomes Active -> Days on Duty becomes 0 (Section 1.1)
  // -------------------------------------------------------------------------
  const activeLeave: LeaveRecord = {
    leaveId: 'LV-001',
    employeeId: 'EMP-001',
    employeeName: 'Ahmed Khan',
    farmId: 'GF-01',
    designation: 'Farm Worker',
    leaveStartDate: '2026-11-01',
    expectedReturnDate: '2026-11-10',
    totalLeaveDays: 9,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-10-25',
  };

  const categoryActive = getAuthoritativeEmployeeCategory(emp1, [activeLeave], [], '2026-11-05');
  const daysOnDutyActive = getAuthoritativeDaysOnDuty(emp1, [activeLeave], [], '2026-11-05');

  assert(categoryActive === 'On Leave', 'TEST 1A: Employee with active leave is categorized as On Leave');
  assert(daysOnDutyActive === 0, 'TEST 1B: Days on Duty is 0 when leave becomes Active (Section 1.1)');

  // Scheduled leave in future should NOT reset Days on Duty
  const scheduledLeave: LeaveRecord = {
    leaveId: 'LV-002',
    employeeId: 'EMP-001',
    employeeName: 'Ahmed Khan',
    farmId: 'GF-01',
    designation: 'Farm Worker',
    leaveStartDate: '2026-11-15',
    expectedReturnDate: '2026-11-20',
    totalLeaveDays: 5,
    selectedLeaveTypes: [],
    status: 'Scheduled',
    createdBy: 'Admin',
    createdDate: '2026-10-25',
  };

  const categoryScheduled = getAuthoritativeEmployeeCategory(emp1, [scheduledLeave], [], '2026-11-05');
  const daysOnDutyScheduled = getAuthoritativeDaysOnDuty(emp1, [scheduledLeave], [], '2026-11-05');

  assert(categoryScheduled === 'On Duty', 'TEST 1C: Scheduled leave does not categorize employee as On Leave before start date');
  assert(daysOnDutyScheduled > 0, 'TEST 1D: Scheduled leave in future does not reset Days on Duty');

  // -------------------------------------------------------------------------
  // TEST 2: Calculate Days on Duty after Return Closure (Section 1.2)
  // Actual Return Date: 18 Nov 2026, Current Date: 24 Nov 2026 -> 7 Days on Duty
  // -------------------------------------------------------------------------
  const closure1: LeaveClosure = {
    returnId: 'RET-001',
    leaveId: 'LV-003',
    employeeId: 'EMP-001',
    leaveStartDate: '2026-11-01',
    expectedReturnDate: '2026-11-18',
    actualReturnDate: '2026-11-18',
    returnStatus: 'On Time',
    overdueDays: 0,
    unusedDaysRestored: 0,
    closedBy: 'Admin',
    closureDate: '2026-11-18',
  };

  const daysOnDutyClosure = getAuthoritativeDaysOnDuty(emp1, [], [closure1], '2026-11-24');
  assert(daysOnDutyClosure === 7, 'TEST 2A: Days on Duty after Return Closure (18 Nov to 24 Nov inclusive = 7 Days)', `Got ${daysOnDutyClosure}`);

  // Future return date -> Days on duty remains 0
  const daysOnDutyFutureReturn = getAuthoritativeDaysOnDuty(emp1, [], [closure1], '2026-11-17');
  assert(daysOnDutyFutureReturn === 0, 'TEST 2B: Future return date keeps Days on Duty at 0');

  // -------------------------------------------------------------------------
  // TEST 3: Expected Return Date passes without Return Closure -> Overdue (Section 2.3)
  // -------------------------------------------------------------------------
  const overdueLeaveRec: LeaveRecord = {
    leaveId: 'LV-004',
    employeeId: 'EMP-002',
    employeeName: 'Tariq Mahmood',
    farmId: 'GF-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-10-18',
    expectedReturnDate: '2026-10-24',
    totalLeaveDays: 6,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-10-15',
  };

  const categoryOverdue = getAuthoritativeEmployeeCategory(emp2, [overdueLeaveRec], [], '2026-10-25');
  assert(categoryOverdue === 'Overdue', 'TEST 3: Employee becomes Overdue when expected return date passes without closure');

  // -------------------------------------------------------------------------
  // TEST 4 & 5: New Active Leave after an existing Overdue Leave (Section 3)
  // -------------------------------------------------------------------------
  const secondScheduledLeave: LeaveRecord = {
    leaveId: 'LV-005',
    employeeId: 'EMP-002',
    employeeName: 'Tariq Mahmood',
    farmId: 'GF-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-11-01',
    expectedReturnDate: '2026-11-05',
    totalLeaveDays: 4,
    selectedLeaveTypes: [],
    status: 'Scheduled',
    createdBy: 'Admin',
    createdDate: '2026-10-28',
  };

  // On 28 Oct: First leave is overdue. Second leave is scheduled (start date 1 Nov).
  const catWhileScheduled = getAuthoritativeEmployeeCategory(emp2, [overdueLeaveRec, secondScheduledLeave], [], '2026-10-28');
  assert(catWhileScheduled === 'Overdue', 'TEST 4: Merely scheduling second leave does not remove employee from Overdue');

  // On 1 Nov: Second leave becomes Active!
  const catWhenActive = getAuthoritativeEmployeeCategory(emp2, [overdueLeaveRec, secondScheduledLeave], [], '2026-11-01');
  assert(catWhenActive === 'On Leave', 'TEST 5: ONLY when second leave becomes Active, employee status changes from Overdue to On Leave');

  // -------------------------------------------------------------------------
  // TEST 6 & 7: Leave Without Closure Overview Table (Section 5)
  // -------------------------------------------------------------------------
  // Unclosed overdue leaves should be listed individually
  const unclosedItems = getUnclosedOverdueTransactions([overdueLeaveRec, secondScheduledLeave], [], [emp2], '2026-11-01');
  assert(unclosedItems.length === 1, 'TEST 6 & 7: Older overdue transaction is preserved in unclosed overview table even when new leave is active');
  assert(unclosedItems[0].record.leaveId === 'LV-004', 'TEST 7: Correct overdue transaction listed');

  // -------------------------------------------------------------------------
  // TEST 8 & 9: Overdue Days Calculation & RED styling (Section 4)
  // Expected Return: 24 Oct 2026, Current Date: 25 Oct 2026 -> 1 Overdue Day
  // -------------------------------------------------------------------------
  const ovDays1 = calculateOverdueDays('2026-10-24', '2026-10-25');
  assert(ovDays1 === 1, 'TEST 8A: Overdue days on 25 Oct for return date 24 Oct = 1 Day');

  const ovDays2 = calculateOverdueDays('2026-10-24', '2026-10-26');
  assert(ovDays2 === 2, 'TEST 8B: Overdue days on 26 Oct = 2 Days');

  const ovDays3 = calculateOverdueDays('2026-10-24', '2026-10-27');
  assert(ovDays3 === 3, 'TEST 8C: Overdue days on 27 Oct = 3 Days');

  // -------------------------------------------------------------------------
  // TEST 10, 11, 12, 13: Dashboard Summary Cards (Section 6)
  // Active Staff = On Duty + On Leave + Overdue
  // Unique employee counting, inactive employees excluded
  // -------------------------------------------------------------------------
  const activeLeaveForTest10: LeaveRecord = {
    ...activeLeave,
    leaveStartDate: '2026-10-20',
    expectedReturnDate: '2026-10-28',
  };

  const employeesList = [emp1, emp2, emp3, inactiveEmp];
  const allRecordsList = [activeLeaveForTest10, overdueLeaveRec]; // emp1 is On Leave, emp2 is Overdue on 2026-10-25, emp3 is On Duty, inactiveEmp ignored

  const summary = calculateDashboardSummaryCounts(employeesList, allRecordsList, [], '2026-10-25');

  assert(summary.activeStaff === 3, 'TEST 10A: Active Staff count excludes inactive employees (3 unique active staff)');
  assert(summary.onLeave === 1, 'TEST 10B: On Leave count = 1 (EMP-001 has active leave on 25 Oct)');
  assert(summary.onDuty === 1, 'TEST 10C: On Duty count = 1 (EMP-003 is On Duty)');
  assert(summary.overdue === 1, 'TEST 10D: Overdue count = 1 (EMP-002 is Overdue)');
  assert(summary.activeStaff === summary.onDuty + summary.onLeave + summary.overdue, 'TEST 10E: Active Staff formula holds (Active Staff = On Duty + On Leave + Overdue)');

  // -------------------------------------------------------------------------
  // TEST 14: Date Boundaries & Future Dates
  // -------------------------------------------------------------------------
  const futureReturn = getAuthoritativeDaysOnDuty(emp1, [], [{ ...closure1, actualReturnDate: '2026-12-01' }], '2026-11-20');
  assert(futureReturn === 0, 'TEST 14: Future actual return date gives 0 Days on Duty');

  // -------------------------------------------------------------------------
  // TEST 15 & 16: Return Closure followed by new Active Leave & Overdue without new Leave
  // -------------------------------------------------------------------------
  // Completed closure -> On Duty
  const catAfterClosure = getAuthoritativeEmployeeCategory(emp1, [], [closure1], '2026-11-19');
  assert(catAfterClosure === 'On Duty', 'TEST 15A: Employee is On Duty after return closure');

  // New leave becomes active -> On Leave
  const newActiveLeave: LeaveRecord = {
    leaveId: 'LV-006',
    employeeId: 'EMP-001',
    employeeName: 'Ahmed Khan',
    farmId: 'GF-01',
    designation: 'Farm Worker',
    leaveStartDate: '2026-11-20',
    expectedReturnDate: '2026-11-25',
    totalLeaveDays: 5,
    selectedLeaveTypes: [],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-11-18',
  };

  const catWithNewLeave = getAuthoritativeEmployeeCategory(emp1, [newActiveLeave], [closure1], '2026-11-20');
  assert(catWithNewLeave === 'On Leave', 'TEST 15B: Employee changes from On Duty to On Leave when new leave becomes active');

  // Overdue employee without new leave remains overdue
  const catOverdueAlone = getAuthoritativeEmployeeCategory(emp2, [overdueLeaveRec], [], '2026-11-20');
  assert(catOverdueAlone === 'Overdue', 'TEST 16: Overdue employee without new active leave remains Overdue');

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
