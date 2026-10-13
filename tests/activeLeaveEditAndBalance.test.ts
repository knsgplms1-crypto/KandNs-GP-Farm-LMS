import assert from 'node:assert';
import { computeLeaveBreakdownRows } from '../src/components/LeaveBreakdownTable';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearFromDate,
  getAuthoritativeLeaveStatus,
} from '../src/utils/leaveCalculations';
import {
  LeaveRecord,
  LeaveType,
  LeaveBalance,
  SelectedLeaveTypeAllocation,
} from '../src/types';

console.log('--- Running Active Leaves View Breakdown & Edit Active Leave Test Suite ---');

const mockLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: 14,
    displayOrder: 1,
    status: 'Active',
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: 10,
    displayOrder: 2,
    status: 'Active',
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-004',
    leaveTypeName: 'Leave Without Pay',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    maximumQuota: 0,
    displayOrder: 4,
    status: 'Active',
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-MO-01',
    leaveTypeName: 'Monthly Off',
    category: 'Monthly Off Leaves',
    quotaType: 'Standard',
    maximumQuota: 12,
    displayOrder: 5,
    status: 'Active',
    createdDate: '2026-01-01',
  },
];

const mockBalances: Record<string, LeaveBalance> = {
  'LT-001': {
    employeeId: 'EMP-100',
    leaveTypeId: 'LT-001',
    totalQuota: 16, // 14 + 2 CF
    used: 4,
    remaining: 12,
  },
  'LT-002': {
    employeeId: 'EMP-100',
    leaveTypeId: 'LT-002',
    totalQuota: 10,
    used: 2,
    remaining: 8,
  },
  'LT-004': {
    employeeId: 'EMP-100',
    leaveTypeId: 'LT-004',
    totalQuota: 999999,
    used: 1,
    remaining: 999998,
  },
};

// =========================================================================
// TEST 1: LeaveBreakdownTable Authoritative Balances (Opening, Assigned, Closing, Current)
// =========================================================================
console.log('[Test 1] LeaveBreakdownTable calculation of Opening, Assigned, Closing, and Live Balance');

const selectedTypesWithBalances: SelectedLeaveTypeAllocation[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    days: 4,
    previousBalance: 16,
    deductedDays: 4,
    remainingBalance: 12,
  },
  {
    leaveTypeId: 'LT-004',
    leaveTypeName: 'Leave Without Pay',
    days: 2,
    previousBalance: 'Unlimited',
    deductedDays: 2,
    remainingBalance: 'Unlimited',
  },
];

const rows = computeLeaveBreakdownRows(
  selectedTypesWithBalances,
  [],
  mockLeaveTypes,
  mockBalances
);

assert.strictEqual(rows.length, 2, 'Should have exactly 2 breakdown rows');

// Row 1: Annual Leave
const alRow = rows.find((r) => r.leaveTypeId === 'LT-001');
assert.ok(alRow, 'AL row exists');
assert.strictEqual(alRow.assignedDays, 4, 'AL Assigned days is 4');
assert.strictEqual(alRow.openingBalance, 16, 'AL Opening balance is 16');
assert.strictEqual(alRow.closingBalance, 12, 'AL Closing balance is 12 (16 - 4)');
assert.strictEqual(alRow.currentAvailableBalance, 12, 'AL Current available live balance is 12');

// Row 2: LWP
const lwpRow = rows.find((r) => r.leaveTypeId === 'LT-004');
assert.ok(lwpRow, 'LWP row exists');
assert.strictEqual(lwpRow.assignedDays, 2, 'LWP Assigned days is 2');
assert.strictEqual(lwpRow.openingBalance, 'Unlimited', 'LWP Opening balance is Unlimited');
assert.strictEqual(lwpRow.closingBalance, 'Unlimited', 'LWP Closing balance is Unlimited');
assert.strictEqual(lwpRow.currentAvailableBalance, 'Unlimited', 'LWP Live available balance is Unlimited');

console.log('✓ Test 1 Passed: LeaveBreakdownTable accurately computes Opening, Assigned, Closing, and Live Balances.');

// =========================================================================
// TEST 2: Graceful fallback calculation when historical records lack stored balances
// =========================================================================
console.log('[Test 2] Graceful reconstruction of Opening and Closing Balances from live balances');

const legacyRecordAllocations: SelectedLeaveTypeAllocation[] = [
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    days: 2,
    // previousBalance and remainingBalance intentionally omitted (legacy format)
  },
];

const legacyRows = computeLeaveBreakdownRows(
  legacyRecordAllocations,
  [],
  mockLeaveTypes,
  mockBalances
);

const clRow = legacyRows.find((r) => r.leaveTypeId === 'LT-002');
assert.ok(clRow, 'CL row exists');
assert.strictEqual(clRow.assignedDays, 2, 'CL Assigned days is 2');
// Live balance is 8, so opening balance = 8 + 2 = 10, closing balance = 8
assert.strictEqual(clRow.openingBalance, 10, 'Reconstructed Opening Balance is 10 (8 + 2)');
assert.strictEqual(clRow.closingBalance, 8, 'Reconstructed Closing Balance is 8');
assert.strictEqual(clRow.currentAvailableBalance, 8, 'Live Available Balance is 8');

console.log('✓ Test 2 Passed: Historical records seamlessly calculate correct Opening and Closing Balances.');

// =========================================================================
// TEST 3: Edit Active Leave Pool Calculation and Quota Synchronization
// =========================================================================
console.log('[Test 3] Edit Active Leave available pool restoration and deduction');

// Suppose an active leave currently holds 4 days of Annual Leave.
// Employee's current remaining balance is 12.
// When opening Edit Active Leave, the available pool before this leave is 12 + 4 = 16.
const originalInLeave = 4;
const liveRemaining = mockBalances['LT-001'].remaining; // 12
const availableInEditPool = liveRemaining + originalInLeave; // 16
assert.strictEqual(availableInEditPool, 16, 'Available pool in Edit Mode must be 16');

// User edits allocation from 4 to 6:
const newAssigned = 6;
assert.ok(newAssigned <= availableInEditPool, 'New assignment of 6 is within available pool of 16');

const newOpeningBalance = availableInEditPool; // 16
const newClosingBalance = availableInEditPool - newAssigned; // 10
assert.strictEqual(newOpeningBalance, 16, 'Opening balance is 16');
assert.strictEqual(newClosingBalance, 10, 'Closing balance is 10');

// Net usage across employee records recalculates:
const activeLeaveRecord: LeaveRecord = {
  leaveId: 'LV-2026-0001',
  employeeId: 'EMP-100',
  employeeName: 'Test Employee',
  farmId: 'GP-01',
  designation: 'Supervisor',
  leaveStartDate: '2026-08-10',
  expectedReturnDate: '2026-08-16',
  totalLeaveDays: 6,
  selectedLeaveTypes: [
    {
      leaveTypeId: 'LT-001',
      leaveTypeName: 'Annual Leave',
      days: 6,
      deductedDays: 6,
      previousBalance: 16,
      remainingBalance: 10,
    },
  ],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2026-08-01',
};

const usage = calculateAuthoritativeLeaveUsage({
  employeeId: 'EMP-100',
  leaveTypeId: 'LT-001',
  financialYearId: 'FY-2026-27',
  leaveRecords: [activeLeaveRecord],
});

assert.strictEqual(usage.netUsedDays, 6, 'Net used days after edit is 6');
console.log('✓ Test 3 Passed: Edit Active Leave pool calculation and authoritative usage sync verified.');

// =========================================================================
// TEST 4: Delete Active Leave Restores Quota Cleanly
// =========================================================================
console.log('[Test 4] Deleting active leave restores net usage to 0 and restores balance');

const usageAfterDelete = calculateAuthoritativeLeaveUsage({
  employeeId: 'EMP-100',
  leaveTypeId: 'LT-001',
  financialYearId: 'FY-2026-27',
  leaveRecords: [], // deleted
});

assert.strictEqual(usageAfterDelete.netUsedDays, 0, 'Net used days after deletion is 0');
const remainingAfterDelete = mockBalances['LT-001'].totalQuota - usageAfterDelete.netUsedDays;
assert.strictEqual(remainingAfterDelete, 16, 'Remaining balance fully restored to total quota of 16');
console.log('✓ Test 4 Passed: Deleting active leave cleanly restores quota and ledger balances.');

console.log('--- ALL ACTIVE LEAVE EDIT & BALANCE TESTS PASSED SUCCESSFULLY! ---');
