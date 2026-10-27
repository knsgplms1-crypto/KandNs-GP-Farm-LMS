import assert from 'assert';
import { getMonthlyOffDisplayName } from '../src/utils/monthlyOffUtils';

console.log('--- Running Monthly Off Display Name Unit Tests ---');

// Test 1: January to December via consumedEntitlements tokens
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-01'] }), 'Jan Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-02'] }), 'Feb Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-03'] }), 'Mar Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-04'] }), 'Apr Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-05'] }), 'May Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-06'] }), 'Jun Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-07'] }), 'Jul Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-08'] }), 'Aug Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-09'] }), 'Sep Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-10'] }), 'Oct Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-11'] }), 'Nov Off');
assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-12'] }), 'Dec Off');
console.log('✓ Test 1 Passed: All 12 months correctly resolved from tokens.');

// Test 2: Canonical Leave Type IDs (LT-MO-JAN, LT-MO-JUL, etc.)
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO-JAN' }), 'Jan Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO-FEB' }), 'Feb Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO-MAR' }), 'Mar Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO-JUL' }), 'Jul Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO-DEC' }), 'Dec Off');
console.log('✓ Test 2 Passed: Canonical Leave Type IDs correctly resolved.');

// Test 3: Leave Start Dates
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO' }, '2026-01-10'), 'Jan Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO' }, '2026-03-22'), 'Mar Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeId: 'LT-MO' }, '2026-10-05'), 'Oct Off');
console.log('✓ Test 3 Passed: Leave start dates correctly determine the month.');

// Test 4: Legacy leave type names ("July Off", "January Off")
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeName: 'July Off' }), 'Jul Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeName: 'January Off' }), 'Jan Off');
assert.strictEqual(getMonthlyOffDisplayName({ leaveTypeName: 'December Off' }), 'Dec Off');
console.log('✓ Test 4 Passed: Legacy full month names correctly mapped to short format.');

// Test 5: Cross-month attendance leave resolution using resolveDateAttendanceStatus
import { resolveDateAttendanceStatus } from '../src/utils/attendanceUtils';
const emp = {
  employeeId: 'EMP-001',
  employeeName: 'Test Employee',
  designation: 'Manager',
  farm: 'FARM-01',
  joiningDate: '2025-01-01',
  employeeStatus: 'Active' as const,
  dutyStatus: 'Present / On Duty' as const,
  createdDate: '2025-01-01',
};
const leaveRecords = [
  {
    leaveId: 'LV-001',
    employeeId: 'EMP-001',
    employeeName: 'Test Employee',
    farmId: 'FARM-01',
    designation: 'Manager',
    leaveStartDate: '2026-01-15',
    expectedReturnDate: '2026-01-16',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-MO-JAN',
        leaveTypeName: 'January Off',
        days: 1,
        consumedEntitlements: ['2026-01'],
      },
    ],
    status: 'Active' as const,
    createdBy: 'Admin',
    createdDate: '2026-01-01',
  },
];
const resolvedJan15 = resolveDateAttendanceStatus({
  dateStr: '2026-01-15',
  employee: emp,
  leaveRecords,
  leaveTypes: [],
});
assert.strictEqual(resolvedJan15.displayCode, 'MO');
assert.strictEqual(resolvedJan15.leaveTypeName, 'Jan Off');
console.log('✓ Test 5 Passed: Historical January Monthly Off retains "Jan Off" regardless of attendance creation month.');

console.log('--- ALL MONTHLY OFF DISPLAY NAME TESTS PASSED! ---');
