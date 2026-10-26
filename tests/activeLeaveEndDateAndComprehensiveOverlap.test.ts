import assert from 'node:assert';
import {
  getActiveOrLatestScheduledLeaveEndDate,
  checkComprehensiveLeaveOverlap,
} from '../src/utils/dateUtils';

console.log('--- Running Active Leave End Date & Comprehensive Overlap Test Suite ---');

// MOCK DATA SETUP
const employeeId = 'EMP-1001';

// Scenario 1: Employee with only an Active Leave
console.log('\n[Test 1] Employee with only an active leave');
{
  const activeRecord = {
    leaveId: 'LV-2026-000001',
    employeeId,
    leaveStartDate: '2026-10-20',
    leaveEndDate: '2026-10-27',
    expectedReturnDate: '2026-10-28',
    status: 'Active',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 8 }],
  };

  const activeEndDate = getActiveOrLatestScheduledLeaveEndDate({
    employeeId,
    records: [activeRecord],
    referenceDate: '2026-10-25',
  });

  assert.strictEqual(activeEndDate, '2026-10-27', 'Active Leave End Date must display the active leave end date (2026-10-27)');
  console.log('✓ Test 1 Passed: Active Leave End Date correctly displays active leave end date.');
}

// Scenario 2: Active leave followed by a future scheduled leave
console.log('\n[Test 2] Employee with active leave followed by future scheduled leave');
{
  const activeRecord = {
    leaveId: 'LV-2026-000001',
    employeeId,
    leaveStartDate: '2026-10-20',
    leaveEndDate: '2026-10-27',
    expectedReturnDate: '2026-10-28',
    status: 'Active',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 8 }],
  };

  const scheduledRecord = {
    leaveId: 'LV-2026-000002',
    employeeId,
    leaveStartDate: '2026-11-05',
    leaveEndDate: '2026-11-10',
    expectedReturnDate: '2026-11-11',
    status: 'Scheduled',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', leaveCode: 'CL', days: 6 }],
  };

  const activeEndDate = getActiveOrLatestScheduledLeaveEndDate({
    employeeId,
    records: [activeRecord, scheduledRecord],
    referenceDate: '2026-10-25',
  });

  assert.strictEqual(activeEndDate, '2026-11-10', 'Active Leave End Date must display the later scheduled leave end date (2026-11-10)');
  console.log('✓ Test 2 Passed: Active Leave End Date displays later scheduled leave end date.');
}

// Scenario 3: Multiple scheduled leaves
console.log('\n[Test 3] Employee with multiple scheduled leaves');
{
  const scheduledRecord1 = {
    leaveId: 'LV-2026-000002',
    employeeId,
    leaveStartDate: '2026-11-05',
    leaveEndDate: '2026-11-10',
    status: 'Scheduled',
  };

  const scheduledRecord2 = {
    leaveId: 'LV-2026-000003',
    employeeId,
    leaveStartDate: '2026-12-01',
    leaveEndDate: '2026-12-08',
    status: 'Scheduled',
  };

  const activeEndDate = getActiveOrLatestScheduledLeaveEndDate({
    employeeId,
    records: [scheduledRecord1, scheduledRecord2],
    referenceDate: '2026-10-25',
  });

  assert.strictEqual(activeEndDate, '2026-12-08', 'Active Leave End Date must pick the latest scheduled leave end date (2026-12-08)');
  console.log('✓ Test 3 Passed: Active Leave End Date picks latest scheduled leave assignment.');
}

// Scenario 4: Overlap with Active Leave
console.log('\n[Test 4] Overlap validation with Active Leave');
{
  const activeRecord = {
    leaveId: 'LV-2026-000001',
    employeeId,
    leaveStartDate: '2026-10-25',
    leaveEndDate: '2026-10-30',
    expectedReturnDate: '2026-10-31',
    status: 'Active',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 6 }],
  };

  const conflict = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-27',
    records: [activeRecord],
  });

  assert(conflict !== null, 'Overlap conflict must be detected when start date falls in active leave');
  assert.strictEqual(conflict?.leaveTypeDisplay, 'AL');
  assert.strictEqual(conflict?.actualStartDate, '2026-10-25');
  assert.strictEqual(conflict?.actualEndDate, '2026-10-30');
  assert(conflict?.errorMessage.includes('Selected Leave Start Date overlaps with an existing leave record'));
  assert(conflict?.errorMessage.includes('Leave Type: AL'));
  assert(conflict?.errorMessage.includes('Existing Period: 25-Oct-2026 to 30-Oct-2026'));

  console.log('✓ Test 4 Passed: Overlap with active leave detected with dynamic message format.');
}

// Scenario 5: Overlap with Completed / Closed / Historical Leave Record
console.log('\n[Test 5] Overlap validation with Historical / Closed Leave Record');
{
  const historicalRecord = {
    leaveId: 'LV-2026-000005',
    employeeId,
    leaveStartDate: '2026-10-10',
    leaveEndDate: '2026-10-15',
    expectedReturnDate: '2026-10-16',
    status: 'Returned',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 6 }],
  };

  const closureRecord = {
    returnId: 'RET-2026-000005',
    leaveId: 'LV-2026-000005',
    employeeId,
    leaveStartDate: '2026-10-10',
    expectedReturnDate: '2026-10-16',
    actualReturnDate: '2026-10-16',
  };

  const conflict = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-12',
    records: [historicalRecord],
    closures: [closureRecord],
  });

  assert(conflict !== null, 'Historical closed leave period must still block overlapping new leave start date');
  assert.strictEqual(conflict?.actualStartDate, '2026-10-10');
  assert.strictEqual(conflict?.actualEndDate, '2026-10-15');
  console.log('✓ Test 5 Passed: Completed / Closed historical leave period correctly blocks overlapping start date.');
}

// Scenario 6: Deduction / Unification across Assignment, Transaction, and Closure records
console.log('\n[Test 6] Assignment, transaction, and closure records unification (no double-counting)');
{
  const recordDoc = {
    leaveId: 'LV-2026-000007',
    employeeId,
    leaveStartDate: '2026-10-20',
    leaveEndDate: '2026-10-25',
    status: 'Active',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 6 }],
  };

  const transactionDoc = {
    leaveId: 'LV-2026-000007',
    employeeId,
    leaveStartDate: '2026-10-20',
    leaveEndDate: '2026-10-25',
    status: 'Active',
    leaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 6 }],
  };

  const conflict = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-22',
    records: [recordDoc],
    transactions: [transactionDoc],
  });

  assert(conflict !== null, 'Overlap conflict identified smoothly without duplicate errors');
  assert.strictEqual(conflict?.leaveTypeDisplay, 'AL');
  console.log('✓ Test 6 Passed: Assignment and transaction records unified by leaveId.');
}

// Scenario 7: Non-overlapping Start Date starting on previous leave return date
console.log('\n[Test 7] Non-overlapping Start Date on previous leave expected return date');
{
  const activeRecord = {
    leaveId: 'LV-2026-000001',
    employeeId,
    leaveStartDate: '2026-10-25',
    leaveEndDate: '2026-10-27',
    expectedReturnDate: '2026-10-28',
    status: 'Active',
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', days: 3 }],
  };

  const conflict = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-28',
    records: [activeRecord],
  });

  assert.strictEqual(conflict, null, 'Start date on expected return date (2026-10-28) must NOT overlap leave period ending on 2026-10-27');
  console.log('✓ Test 7 Passed: Non-overlapping Leave Start Date (2026-10-28) accepted.');
}

console.log('\n--- ALL ACTIVE LEAVE END DATE & COMPREHENSIVE OVERLAP TESTS PASSED! ---');
