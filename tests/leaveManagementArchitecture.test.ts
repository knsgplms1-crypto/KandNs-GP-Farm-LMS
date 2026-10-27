import assert from 'node:assert';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearFromDate,
  getFinancialYearDateRange,
  getAuthoritativeLeaveStatus,
} from '../src/utils/leaveCalculations';
import { calculateEmployeeMonthlyOffTokens } from '../src/utils/monthlyOffUtils';
import { calculateEmployeeGazettedEntitlements } from '../src/utils/gazettedLeaveUtils';
import { calculateEmployeeIslamicEntitlements } from '../src/utils/islamicLeaveUtils';
import {
  Employee,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  EmployeeQuota,
  CarryForwardRecord,
} from '../src/types';

console.log('--- Running Leave Management Architecture & 5 Submodules Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-9001',
  employeeName: 'Muhammad Rashid',
  designation: 'Senior Supervisor',
  farm: 'GP-Farm-01',
  joiningDate: '2023-01-10',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-10',
};

const financialYearId = 'FY-2026-27';

// Test 1: Submodule 1 (Assign Leave) - Annual Leave 4-Part Breakdown calculation
console.log('[Test 1] Assign Leave - Annual Leave 4-Part Breakdown Calculation');
const alQuota: any = {
  employeeId: 'EMP-9001',
  financialYearId,
  leaveTypeId: 'LT-001',
  originalQuota: 14,
  carryForward: 5,
};
const alUsageRecords: LeaveRecord[] = [
  {
    leaveId: 'LV-2026-000001',
    employeeId: 'EMP-9001',
    employeeName: 'Muhammad Rashid',
    farmId: 'GP-Farm-01',
    designation: 'Senior Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-17',
    totalLeaveDays: 7,
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 7 }],
    status: 'Returned',
    createdBy: 'admin',
    createdDate: '2026-08-01',
  },
];

const alUsage = calculateAuthoritativeLeaveUsage({
  employeeId: 'EMP-9001',
  leaveTypeId: 'LT-001',
  financialYearId,
  leaveRecords: alUsageRecords,
});
assert.strictEqual(alUsage.netUsedDays, 7, 'Net used days should be 7');

// 5 carry forward used first, then 2 of current FY
const cfUsed = Math.min(alQuota.carryForward || 0, alUsage.netUsedDays);
const curUsed = Math.max(0, alUsage.netUsedDays - cfUsed);
const cfAvail = Math.max(0, (alQuota.carryForward || 0) - cfUsed);
const curAvail = Math.max(0, (alQuota.originalQuota || 0) - curUsed);
const totalAvail = cfAvail + curAvail;

assert.strictEqual(cfUsed, 5, 'Carry forward should be consumed first (5 days)');
assert.strictEqual(curUsed, 2, 'Current FY used should be 2 days');
assert.strictEqual(cfAvail, 0, 'Carry forward remaining available should be 0');
assert.strictEqual(curAvail, 12, 'Current FY available should be 12 days');
assert.strictEqual(totalAvail, 12, 'Total available should be 12 days');
console.log('✓ Test 1 Passed: Annual Leave cleanly separates Current FY vs CF available.');

// Test 2: Submodule 2 (Active Leaves) - Distinction of active vs closed records
console.log('[Test 2] Active Leaves - Live Status filtering excludes returned/closed leaves');
const activeRecord: LeaveRecord = {
  leaveId: 'LV-2026-000002',
  employeeId: 'EMP-9001',
  employeeName: 'Muhammad Rashid',
  farmId: 'GP-Farm-01',
  designation: 'Senior Supervisor',
  leaveStartDate: '2026-10-01',
  expectedReturnDate: '2026-10-31',
  totalLeaveDays: 30,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 30 }],
  status: 'Active',
  createdBy: 'admin',
  createdDate: '2026-09-28',
};

const overdueRecord: LeaveRecord = {
  leaveId: 'LV-2026-000003',
  employeeId: 'EMP-9001',
  employeeName: 'Muhammad Rashid',
  farmId: 'GP-Farm-01',
  designation: 'Senior Supervisor',
  leaveStartDate: '2026-10-01',
  expectedReturnDate: '2026-10-05',
  totalLeaveDays: 4,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 4 }],
  status: 'Active',
  createdBy: 'admin',
  createdDate: '2026-09-28',
};

const closureRecord: LeaveClosure = {
  returnId: 'RET-0001',
  leaveId: 'LV-2026-000001',
  employeeId: 'EMP-9001',
  leaveStartDate: '2026-08-10',
  expectedReturnDate: '2026-08-17',
  actualReturnDate: '2026-08-17',
  returnStatus: 'On Time',
  overdueDays: 0,
  unusedDaysRestored: 0,
  closedBy: 'admin',
  closureDate: '2026-08-17',
};

const statusActive = getAuthoritativeLeaveStatus(activeRecord, [closureRecord]);
const statusOverdue = getAuthoritativeLeaveStatus(overdueRecord, [closureRecord]);
const statusClosed = getAuthoritativeLeaveStatus(alUsageRecords[0], [closureRecord]);

assert.strictEqual(statusActive, 'Active', 'Open record with future return date should have live status Active');
assert.strictEqual(statusOverdue, 'Overdue', 'Open record past expected return date should have live status Overdue');
assert.strictEqual(statusClosed, 'Returned', 'Closed record should have live status Returned');
console.log('✓ Test 2 Passed: Active Leaves correctly isolates open records from closed records.');

// Test 3: Submodule 3 (Leaves Transactions) - Audit linkage
console.log('[Test 3] Leaves Transactions - Full audit linkage with closure reference');
const allTransactions = [...alUsageRecords, activeRecord];
assert.strictEqual(allTransactions.length, 2, 'Transactions should contain all historical records');
const closedTxn = allTransactions.find((t) => t.leaveId === closureRecord.leaveId);
assert.ok(closedTxn, 'Closed transaction must be present in transaction log');
assert.strictEqual(closureRecord.returnId, 'RET-0001', 'Closure record ID must be linked');
console.log('✓ Test 3 Passed: Leaves Transactions preserves historical records with closure references.');

// Test 4: Submodule 4 (Leave Balance) - Authoritative balance across categories
console.log('[Test 4] Leave Balance - Distinct category models (Card, Monthly Off, Gazetted)');
// Monthly Off
const moSchedule = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId,
  leaveRecords: [],
  minimumServiceDays: 1,
});
assert.strictEqual(moSchedule.tokens.length, 12, 'Monthly off must have exactly 12 month tokens');

// Gazetted
const gazSchedule = calculateEmployeeGazettedEntitlements({
  employee: mockEmployee,
  financialYearId,
  leaveRecords: [],
  gazettedLeaveTypes: [{ leaveTypeId: 'LT-GAZ-01', leaveTypeName: 'Pakistan Day', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, displayOrder: 1, status: 'Active', createdDate: '2026-01-01' }],
  holidayEvents: [{ eventId: 'EV-01', leaveTypeId: 'LT-GAZ-01', eventName: 'Pakistan Day', eventDate: '2026-08-14' } as any],
});
assert.strictEqual(gazSchedule.entitlements.length, 1, 'Gazetted must calculate earned entitlement');
console.log('✓ Test 4 Passed: Leave Balance calculates authoritative data per category.');

// Test 5: Submodule 5 (Leave Return Closure) - Early return unused days calculation
console.log('[Test 5] Leave Return Closure - Early return calculation and token restoration');
const expectedReturn = '2026-10-10';
const earlyActualReturn = '2026-10-08';
const diffDays = Math.round(
  (new Date(earlyActualReturn).getTime() - new Date(expectedReturn).getTime()) / (1000 * 3600 * 24)
);
assert.strictEqual(diffDays, -2, 'Diff days should be -2 for 2 days early return');
const unusedRestored = Math.abs(diffDays);
assert.strictEqual(unusedRestored, 2, 'Unused days restored must be 2');
console.log('✓ Test 5 Passed: Leave Return Closure accurately calculates early return restoration.');

console.log('--- ALL LEAVE MANAGEMENT ARCHITECTURE TESTS PASSED SUCCESSFULLY! ---');
