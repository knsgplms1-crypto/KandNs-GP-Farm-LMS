import assert from 'assert';
import {
  calculateEmployeeGazettedEntitlements,
  extractConsumedGazettedTokens,
  validateGazettedEntitlementsSelection,
  getGazettedEntitlementToken,
  getCarriedForwardGazettedToken,
  isCarriedForwardGazettedToken,
  getPreviousFinancialYearId,
} from '../src/utils/gazettedLeaveUtils';
import {
  calculateEmployeeMonthlyOffTokens,
  validateMonthlyOffTokensSelection,
  extractConsumedMonthlyOffTokens,
  CANONICAL_MONTH_MAPPINGS,
} from '../src/utils/monthlyOffUtils';
import {
  calculateEmployeeIslamicEntitlements,
  resolveCanonicalIslamicLeaveType,
} from '../src/utils/islamicLeaveUtils';
import {
  calculateAuthoritativeLeaveUsage,
  calculateAuthoritativeLeaveBalance,
  reconcileEmployeeQuotasList,
} from '../src/utils/leaveCalculations';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  CarryForwardRecord,
  EmployeeQuota,
} from '../src/types';

console.log('--- Running Gazetted Leave Carry Forward Regression Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ali',
  designation: 'Farm Supervisor',
  farm: 'FARM-01',
  joiningDate: '2024-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2024-01-01',
  gazettedEligible: true,
};

const may1LeaveType: LeaveType = {
  leaveTypeId: 'LT-019',
  leaveTypeName: '1 May (Labor Day)',
  category: 'Gazetted Leaves',
  quotaType: 'Standard',
  maximumQuota: 1,
  allowCarryForward: true,
  maximumCarryForward: 1,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2024-01-01',
};

const annualLeaveType: LeaveType = {
  leaveTypeId: 'LT-001',
  leaveTypeName: 'Annual Leave',
  category: 'Card Leaves',
  quotaType: 'Standard',
  maximumQuota: 14,
  allowCarryForward: true,
  maximumCarryForward: 10,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2024-01-01',
};

// =========================================================================
// TEST 1: One current-year gazetted entitlement without carry-forward
// =========================================================================
console.log('\n[Scenario 1] One current-year gazetted entitlement without carry-forward');
{
  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    referenceDate: '2026-08-01',
    carryForwardRecords: [],
    employeeQuotas: [],
  });

  assert.strictEqual(schedule.entitlements.length, 1, 'Should have exactly 1 entitlement');
  assert.strictEqual(schedule.entitlements[0].isCarriedForward, false, 'Should be current-year');
  assert.strictEqual(schedule.entitlements[0].token, 'FY-2026-27_LT-019');
  assert.strictEqual(schedule.entitlements[0].state, 'EARNED_AVAILABLE');
  assert.strictEqual(schedule.totalAvailable, 1);
  assert.strictEqual(schedule.totalEarned, 1);
  assert.strictEqual(schedule.totalConsumed, 0);

  // Consume it
  const record: LeaveRecord = {
    leaveId: 'LV-2026-000001',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    status: 'Scheduled',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const scheduleAfter = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [record],
    referenceDate: '2026-08-01',
  });

  assert.strictEqual(scheduleAfter.entitlements[0].state, 'CONSUMED');
  assert.strictEqual(scheduleAfter.totalAvailable, 0);
  assert.strictEqual(scheduleAfter.totalConsumed, 1);
  console.log('✓ Scenario 1 Passed: Exactly 1 current-year entitlement without carry-forward, consumes cleanly.');
}

// =========================================================================
// TEST 2: One carried-forward entitlement without a current-year entitlement
// =========================================================================
console.log('\n[Scenario 2] One carried-forward entitlement without a current-year entitlement');
{
  // Employee joined after holiday event date in current FY (e.g. joined 2026-06-01, holiday was 2026-05-01)
  // or current year holiday not entitled in setup, but employee has valid CF record from FY-2025-26
  const lateJoiningEmployee: Employee = {
    ...mockEmployee,
    joiningDate: '2026-06-01',
  };

  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: lateJoiningEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    configuredHolidayIds: [], // Current year not entitled in quota setup
    referenceDate: '2026-08-01',
  });

  const cfEnt = schedule.entitlements.find((e) => e.isCarriedForward);
  const curEnt = schedule.entitlements.find((e) => !e.isCarriedForward);

  assert.ok(cfEnt, 'Carried forward entitlement must exist');
  assert.ok(curEnt, 'Current year entitlement entry exists');
  assert.strictEqual(curEnt.state, 'LOCKED', 'Current-year must be locked');
  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD', 'Carried-forward must remain available');
  assert.strictEqual(schedule.totalAvailable, 1, 'Total available must be exactly 1 (CF only)');

  // Verify only CF can be validated
  const valCur = validateGazettedEntitlementsSelection({
    requestedTokens: [curEnt.token],
    schedule,
    requestedDays: 1,
  });
  assert.strictEqual(valCur.valid, false, 'Selecting locked current-year must fail');

  const valCF = validateGazettedEntitlementsSelection({
    requestedTokens: [cfEnt.token],
    schedule,
    requestedDays: 1,
  });
  assert.strictEqual(valCF.valid, true, 'Selecting available CF must succeed');
  console.log('✓ Scenario 2 Passed: CF entitlement available without current-year entitlement.');
}

// =========================================================================
// TEST 3: One carried-forward and one current-year entitlement available together
// =========================================================================
console.log('\n[Scenario 3] One carried-forward and one current-year entitlement available together');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  assert.strictEqual(schedule.entitlements.length, 2, 'Should have exactly 2 distinct entitlements');
  assert.strictEqual(schedule.totalAvailable, 2, 'Total available should be 2');

  const cfEnt = schedule.entitlements.find((e) => e.isCarriedForward)!;
  const curEnt = schedule.entitlements.find((e) => !e.isCarriedForward)!;

  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD');
  assert.strictEqual(curEnt.state, 'EARNED_AVAILABLE');
  assert.strictEqual(cfEnt.sourceFinancialYearId, 'FY-2025-26');
  assert.strictEqual(curEnt.sourceFinancialYearId, 'FY-2026-27');
  assert.strictEqual(cfEnt.token, 'CF_FY-2025-26_FY-2026-27_LT-019');
  assert.strictEqual(curEnt.token, 'FY-2026-27_LT-019');
  console.log('✓ Scenario 3 Passed: Both entitlements available together with separate distinct identities.');
}

// =========================================================================
// TEST 4: Current-year entitlement consumed while carry-forward remains available
// =========================================================================
console.log('\n[Scenario 4] Current-year entitlement consumed while carry-forward remains available');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const record: LeaveRecord = {
    leaveId: 'LV-2026-000002',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [record],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  const curEnt = schedule.entitlements.find((e) => !e.isCarriedForward)!;
  const cfEnt = schedule.entitlements.find((e) => e.isCarriedForward)!;

  assert.strictEqual(curEnt.state, 'CONSUMED', 'Current-year should be CONSUMED');
  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD', 'Carried-forward should remain available');
  assert.strictEqual(schedule.totalAvailable, 1);
  console.log('✓ Scenario 4 Passed: Current-year token consumed, CF token remains available.');
}

// =========================================================================
// TEST 5: Carry-forward entitlement consumed while current-year remains available
// =========================================================================
console.log('\n[Scenario 5] Carry-forward entitlement consumed while the current-year entitlement remains available');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const record: LeaveRecord = {
    leaveId: 'LV-2026-000003',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['CF_FY-2025-26_FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [record],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  const curEnt = schedule.entitlements.find((e) => !e.isCarriedForward)!;
  const cfEnt = schedule.entitlements.find((e) => e.isCarriedForward)!;

  assert.strictEqual(cfEnt.state, 'CONSUMED', 'CF should be CONSUMED');
  assert.strictEqual(curEnt.state, 'EARNED_AVAILABLE', 'Current year remains available');
  assert.strictEqual(schedule.totalAvailable, 1);
  console.log('✓ Scenario 5 Passed: CF token consumed, current-year remains available.');
}

// =========================================================================
// TEST 6: Both entitlements consumed without exceeding the available balance
// =========================================================================
console.log('\n[Scenario 6] Both entitlements consumed without exceeding the available balance');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  const cfToken = 'CF_FY-2025-26_FY-2026-27_LT-019';
  const curToken = 'FY-2026-27_LT-019';

  // Selecting both (2 days) is valid
  const valBoth = validateGazettedEntitlementsSelection({
    requestedTokens: [cfToken, curToken],
    schedule,
    requestedDays: 2,
  });
  assert.strictEqual(valBoth.valid, true, 'Selecting both available tokens for 2 days must succeed');

  // Requesting 3 days when only 2 exist must fail
  const valExceed = validateGazettedEntitlementsSelection({
    requestedTokens: [cfToken, curToken],
    schedule,
    requestedDays: 3,
  });
  assert.strictEqual(valExceed.valid, false, 'Requesting more days than selected tokens must fail');

  // Once both are consumed:
  const doubleRecord: LeaveRecord = {
    leaveId: 'LV-2026-000003b',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-12',
    totalLeaveDays: 2,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 2,
        consumedEntitlements: [cfToken, curToken],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const scheduleBothConsumed = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [doubleRecord],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  assert.strictEqual(scheduleBothConsumed.totalConsumed, 2);
  assert.strictEqual(scheduleBothConsumed.totalAvailable, 0);
  console.log('✓ Scenario 6 Passed: Both entitlements consumed up to balance limit of 2 days, exceeding fails.');
}

// =========================================================================
// TEST 7: Duplicate consumption prevention
// =========================================================================
console.log('\n[Scenario 7] Duplicate consumption prevention');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  // Attempt to select the same token twice for 2 days
  const valDup = validateGazettedEntitlementsSelection({
    requestedTokens: ['FY-2026-27_LT-019', 'FY-2026-27_LT-019'],
    schedule,
    requestedDays: 2,
  });
  assert.strictEqual(valDup.valid, false, 'Duplicate token selection must be rejected');
  assert.ok(valDup.errorMessage?.includes('Duplicate'), 'Error message must mention duplicate');
  console.log('✓ Scenario 7 Passed: Duplicate token selection strictly rejected.');
}

// =========================================================================
// TEST 8: Cancellation and restoration of the correct entitlement
// =========================================================================
console.log('\n[Scenario 8] Cancellation and restoration of the correct entitlement');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const activeRecord: LeaveRecord = {
    leaveId: 'LV-2026-000004a',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['CF_FY-2025-26_FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  // When active, CF is consumed
  const schedActive = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [activeRecord],
    carryForwardRecords: [cfRecord],
  });
  assert.strictEqual(schedActive.totalAvailable, 1);
  assert.strictEqual(schedActive.entitlements.find((e) => e.isCarriedForward)?.state, 'CONSUMED');

  // Cancel record: status becomes 'Cancelled'
  const cancelledRecord: LeaveRecord = {
    ...activeRecord,
    status: 'Cancelled' as any,
  };

  const schedCancelled = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [cancelledRecord],
    carryForwardRecords: [cfRecord],
  });
  assert.strictEqual(schedCancelled.totalAvailable, 2, 'Cancelled record restores CF token');
  assert.strictEqual(schedCancelled.entitlements.find((e) => e.isCarriedForward)?.state, 'CARRIED_FORWARD');
  console.log('✓ Scenario 8 Passed: Cancellation cleanly restores the consumed CF entitlement.');
}

// =========================================================================
// TEST 9: Early return, closure, and extension behavior
// =========================================================================
console.log('\n[Scenario 9] Early return, closure, and extension behavior');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const baseRecord: LeaveRecord = {
    leaveId: 'LV-2026-000006',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['CF_FY-2025-26_FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const extension: LeaveExtension = {
    extensionId: 'EXT-001',
    leaveId: 'LV-2026-000006',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    extensionStartDate: '2026-08-11',
    extensionLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    extensionDays: 1,
    totalExtensionDays: 1,
    previousExpectedReturnDate: '2026-08-11',
    newExpectedReturnDate: '2026-08-12',
    createdBy: 'PM',
    createdDate: '2026-08-11',
  };

  const scheduleExtended = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [baseRecord],
    extensions: [extension],
    carryForwardRecords: [cfRecord],
  });
  assert.strictEqual(scheduleExtended.totalConsumed, 2);
  assert.strictEqual(scheduleExtended.totalAvailable, 0);

  // Early return closure restoring extension day
  const closure: LeaveClosure = {
    returnId: 'RET-001',
    leaveId: 'LV-2026-000006',
    employeeId: 'EMP-001',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-12',
    actualReturnDate: '2026-08-11',
    returnStatus: 'Early',
    overdueDays: 0,
    unusedDaysRestored: 1,
    restoredEntitlements: ['FY-2026-27_LT-019'],
    closedBy: 'PM',
    closureDate: '2026-08-11',
  };

  const scheduleRestored = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [baseRecord],
    extensions: [extension],
    closures: [closure],
    carryForwardRecords: [cfRecord],
  });

  const curEnt = scheduleRestored.entitlements.find((e) => !e.isCarriedForward)!;
  const cfEnt = scheduleRestored.entitlements.find((e) => e.isCarriedForward)!;

  assert.strictEqual(curEnt.state, 'EARNED_AVAILABLE', 'Current FY token restored to available');
  assert.strictEqual(cfEnt.state, 'CONSUMED', 'CF token remains consumed');
  assert.strictEqual(scheduleRestored.totalAvailable, 1);
  console.log('✓ Scenario 9 Passed: Extension and Early Return closure accurately preserve and restore tokens.');
}

// =========================================================================
// TEST 10: Agreement between authoritative balances and Leave Balance Report
// =========================================================================
console.log('\n[Scenario 10] Agreement between authoritative balances and Leave Balance Report');
{
  const quota: EmployeeQuota = {
    id: 'EMP-001_FY-2026-27_LT-019',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026 27',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    category: 'Gazetted Leaves',
    quotaType: 'Standard',
    originalQuota: 1,
    adjustments: 0,
    revisedQuota: 1,
    carryForward: 1,
    used: 1,
    remaining: 1,
    createdDate: '2026-07-01',
    createdBy: 'PM',
  };

  const record: LeaveRecord = {
    leaveId: 'LV-2026-000007',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['CF_FY-2025-26_FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  // 1. Authoritative calculation
  const authBal = calculateAuthoritativeLeaveBalance({
    employeeId: 'EMP-001',
    leaveTypeId: 'LT-019',
    financialYearId: 'FY-2026-27',
    quota,
    leaveType: may1LeaveType,
    employee: mockEmployee,
    leaveRecords: [record],
  });

  // 2. Reconcile quotas list
  const reconciledQuotas = reconcileEmployeeQuotasList({
    quotas: [quota],
    employees: [mockEmployee],
    leaveTypes: [may1LeaveType],
    financialYears: [{ id: 'FY-2026-27', yearName: 'FY 2026-27', startDate: '2026-07-01', endDate: '2027-06-30', status: 'Current', createdBy: '', createdDate: '' }],
    leaveRecords: [record],
    selectedFYId: 'FY-2026-27',
  });

  // 3. Simulated Leave Balance Report calculation
  const reportGazSchedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    leaveRecords: [record],
    leaveTypes: [may1LeaveType],
    employeeQuotas: [quota],
  });
  const reportEnt = reportGazSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-019' && !e.isCarriedForward);
  const reportEarned = reportEnt && (reportEnt.state === 'EARNED_AVAILABLE' || reportEnt.state === 'CONSUMED') ? 1 : 0;
  const reportCF = quota.carryForward ?? 0;
  const reportTotalEffective = reportEarned + reportCF;
  const reportUsage = calculateAuthoritativeLeaveUsage({
    employeeId: 'EMP-001',
    leaveTypeId: 'LT-019',
    financialYearId: 'FY-2026-27',
    leaveRecords: [record],
  });
  const reportRemaining = Math.max(0, reportTotalEffective - reportUsage.netUsedDays);

  assert.strictEqual(authBal.originalQuota, 1);
  assert.strictEqual(authBal.carryForward, 1);
  assert.strictEqual(authBal.totalEffectiveQuota, 2);
  assert.strictEqual(authBal.usedDays, 1);
  assert.strictEqual(authBal.remainingDays, 1);

  assert.strictEqual(reconciledQuotas[0].originalQuota, 1);
  assert.strictEqual(reconciledQuotas[0].carryForward, 1);
  assert.strictEqual(reconciledQuotas[0].used, 1);
  assert.strictEqual(reconciledQuotas[0].remaining, 1);

  assert.strictEqual(reportEarned, 1);
  assert.strictEqual(reportCF, 1);
  assert.strictEqual(reportTotalEffective, 2);
  assert.strictEqual(reportRemaining, 1);

  console.log('✓ Scenario 10 Passed: Authoritative Balance, Quota List, and Leave Balance Report agree on originalQuota (1), carryForward (1), used (1), and remaining (1).');
}

// =========================================================================
// TEST 11: Compatibility with existing token formats
// =========================================================================
console.log('\n[Scenario 11] Compatibility with existing token formats');
{
  const legacyRecord: LeaveRecord = {
    leaveId: 'LV-2026-000008',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const consumedTokensMap = extractConsumedGazettedTokens({
    employeeId: 'EMP-001',
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypeIds: new Set(['LT-019']),
    leaveRecords: [legacyRecord],
  });

  assert.strictEqual(consumedTokensMap.get('FY-2026-27_LT-019'), 'LV-2026-000008');

  // Record without consumedEntitlements array
  const legacyRecordNoTokens: LeaveRecord = {
    leaveId: 'LV-2026-000009',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const consumedNoTokensMap = extractConsumedGazettedTokens({
    employeeId: 'EMP-001',
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypeIds: new Set(['LT-019']),
    leaveRecords: [legacyRecordNoTokens],
  });

  assert.strictEqual(consumedNoTokensMap.get('FY-2026-27_LT-019'), 'LV-2026-000009');
  console.log('✓ Scenario 11 Passed: Historical records with old token format and missing consumedEntitlements remain fully functional.');
}

// =========================================================================
// TEST 12: Regression tests for other leave types
// =========================================================================
console.log('\n[Scenario 12] Regression tests for other leave types');
{
  const alQuota: EmployeeQuota = {
    id: 'EMP-001_FY-2026-27_LT-001',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026 27',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves',
    quotaType: 'Standard',
    originalQuota: 14,
    adjustments: 0,
    revisedQuota: 14,
    carryForward: 10,
    used: 4,
    remaining: 20,
    createdDate: '2026-07-01',
    createdBy: 'PM',
  };

  const alRecord: LeaveRecord = {
    leaveId: 'LV-2026-000010',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-14',
    totalLeaveDays: 4,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-001',
        leaveTypeName: 'Annual Leave',
        days: 4,
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const alBal = calculateAuthoritativeLeaveBalance({
    employeeId: 'EMP-001',
    leaveTypeId: 'LT-001',
    financialYearId: 'FY-2026-27',
    quota: alQuota,
    leaveType: annualLeaveType,
    employee: mockEmployee,
    leaveRecords: [alRecord],
  });

  assert.strictEqual(alBal.originalQuota, 14);
  assert.strictEqual(alBal.carryForward, 10);
  assert.strictEqual(alBal.totalEffectiveQuota, 24);
  assert.strictEqual(alBal.usedDays, 4);
  assert.strictEqual(alBal.remainingDays, 20);
  console.log('✓ Scenario 12 Passed: Other leave types (Card Leaves, Annual, etc.) continue to work according to their rules.');
}

// =========================================================================
// TEST 13: Separate Gazetted Pools (CF vs Current FY) and Independent Consumption
// =========================================================================
console.log('\n[Scenario 13] Separate Gazetted Pools (CF vs Current FY) and Independent Consumption');
{
  const cfRecord: CarryForwardRecord = {
    id: 'EMP-001_LT-019_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-019',
    leaveTypeName: '1 May (Labor Day)',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    closingBalance: 1,
    carryForwardAllowed: true,
    maximumCarryForward: 1,
    eligibleCarryForward: 1,
    actualCarryForward: 1,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    referenceDate: '2026-08-01',
  });

  const cfPool = schedule.entitlements.filter((e) => e.isCarriedForward);
  const currentFyPool = schedule.entitlements.filter((e) => !e.isCarriedForward);

  assert.strictEqual(cfPool.length, 1, 'CF Pool must have 1 entitlement');
  assert.strictEqual(currentFyPool.length, 1, 'Current FY Pool must have 1 entitlement');
  assert.strictEqual(cfPool[0].token, 'CF_FY-2025-26_FY-2026-27_LT-019');
  assert.strictEqual(currentFyPool[0].token, 'FY-2026-27_LT-019');

  // Consume ONLY CF pool token in a leave record
  const cfConsumeRecord: LeaveRecord = {
    leaveId: 'LV-2026-000013',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['CF_FY-2025-26_FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const scheduleAfterCFConsumed = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    carryForwardRecords: [cfRecord],
    leaveRecords: [cfConsumeRecord],
    referenceDate: '2026-08-01',
  });

  const cfAfter = scheduleAfterCFConsumed.entitlements.find((e) => e.isCarriedForward);
  const curAfter = scheduleAfterCFConsumed.entitlements.find((e) => !e.isCarriedForward);

  assert.strictEqual(cfAfter?.state, 'CONSUMED', 'CF token must be marked CONSUMED');
  assert.strictEqual(curAfter?.state, 'EARNED_AVAILABLE', 'Current FY token must remain EARNED_AVAILABLE');
  assert.strictEqual(scheduleAfterCFConsumed.totalAvailable, 1, 'Current FY token must still be available');
  console.log('✓ Scenario 13 Passed: Separate Gazetted pools operate independently with clean token identities.');
}

// =========================================================================
// TEST 14: Monthly Off Month-by-Month Tokens & Strictly No Carry-Forward
// =========================================================================
console.log('\n[Scenario 14] Monthly Off Month-by-Month Tokens & Strictly No Carry-Forward');
{
  const moSchedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  assert.strictEqual(moSchedule.tokens.length, 12, 'Must generate exactly 12 month tokens for FY');
  assert.strictEqual(moSchedule.tokens[0].token, '2026-07', 'First month must be July of start year');
  assert.strictEqual(moSchedule.tokens[11].token, '2027-06', 'Last month must be June of next year');
  assert.strictEqual(moSchedule.totalEarned, 12, 'Total earned must be 12');
  assert.strictEqual(moSchedule.totalAvailable, 12, 'All 12 must be initially available');

  // Verify token validation prevents selecting the same month twice
  const duplicateVal = validateMonthlyOffTokensSelection({
    requestedTokens: ['2026-07', '2026-07'],
    schedule: moSchedule,
    requestedDays: 2,
  });
  assert.strictEqual(duplicateVal.valid, false, 'Selecting duplicate token must fail');

  // Consume 2026-07
  const moRecord: LeaveRecord = {
    leaveId: 'LV-2026-000014',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-07-15',
    expectedReturnDate: '2026-07-16',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Monthly Off',
        days: 1,
        consumedEntitlements: ['2026-07'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-07-01',
  };

  const moScheduleAfter = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    leaveRecords: [moRecord],
    minimumServiceDays: 1,
  });

  assert.strictEqual(moScheduleAfter.totalConsumed, 1);
  assert.strictEqual(moScheduleAfter.totalAvailable, 11);
  assert.strictEqual(moScheduleAfter.tokens[0].state, 'CONSUMED');
  assert.strictEqual(moScheduleAfter.tokens[1].state, 'EARNED_AVAILABLE');
  console.log('✓ Scenario 14 Passed: Monthly Off generates 12 month tokens, enforces strictly no carry-forward, and prevents duplicates.');
}

// =========================================================================
// TEST 15: Islamic Holidays Canonical Resolution & Absence of Synthetic IDs
// =========================================================================
console.log('\n[Scenario 15] Islamic Holidays Canonical Resolution & Absence of Synthetic IDs');
{
  const canonicalEidType: LeaveType = {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 3,
    status: 'Active',
    createdDate: '2024-01-01',
    displayOrder: 1,
  };

  // 1. Valid resolution when present
  const resolved = resolveCanonicalIslamicLeaveType('EID_UL_FITR', 'Eid-ul-Fitr', [canonicalEidType]);
  assert.ok(resolved, 'Must resolve canonical leave type');
  assert.strictEqual(resolved?.leaveTypeId, 'LT-ISL-EID_UL_FITR');

  // 2. Returns null when absent (does not invent synthetic ID)
  const unresolved = resolveCanonicalIslamicLeaveType('MUHARRAM', 'Muharram (Ashura)', [canonicalEidType]);
  assert.strictEqual(unresolved, null, 'Must return null when canonical leave type is missing');

  // 3. calculateEmployeeIslamicEntitlements tracks usage cleanly
  const eidRec: LeaveRecord = {
    leaveId: 'LV-2026-000015',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2027-03-10',
    expectedReturnDate: '2027-03-13',
    totalLeaveDays: 3,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: 'Eid-ul-Fitr',
        days: 3,
        consumedEntitlements: ['ISL-FY-2026-27_EID_UL_FITR'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2027-03-01',
  };

  const islSchedule = calculateEmployeeIslamicEntitlements({
    employeeId: 'EMP-001',
    financialYearId: 'FY-2026-27',
    eventsList: [
      {
        eventId: 'FY-2026-27_EID_UL_FITR',
        financialYearId: 'FY-2026-27',
        holidayKey: 'EID_UL_FITR',
        eventName: 'Eid-ul-Fitr',
        category: 'Islamic Holidays',
        eventDates: ['2027-03-10', '2027-03-11', '2027-03-12'],
        declaredDays: 3,
        startDate: '2027-03-10',
        endDate: '2027-03-12',
        status: 'Active',
        createdDate: '2026-07-01',
      },
    ],
    leaveRecords: [eidRec],
    leaveTypes: [canonicalEidType],
  });

  const eufEvent = islSchedule.events.find((e) => e.holidayKey === 'EID_UL_FITR');
  assert.strictEqual(eufEvent?.declaredDays, 3);
  assert.strictEqual(eufEvent?.usedDays, 3);
  assert.strictEqual(eufEvent?.remainingDays, 0);
  console.log('✓ Scenario 15 Passed: Canonical Islamic leave resolution works accurately without synthetic fallbacks.');
}

// =========================================================================
// TEST 16: Token Lifecycle Integrity on Early Return / Closure (LIFO restoration)
// =========================================================================
console.log('\n[Scenario 16] Token Lifecycle Integrity on Early Return / Closure (LIFO restoration)');
{
  const may1AndAug14: LeaveType[] = [
    may1LeaveType,
    {
      leaveTypeId: 'LT-020',
      leaveTypeName: '14 August (Independence Day)',
      category: 'Gazetted Leaves',
      quotaType: 'Standard',
      maximumQuota: 1,
      allowCarryForward: false,
      minimumServiceDays: 1,
      status: 'Active',
      displayOrder: 2,
      createdDate: '2024-01-01',
    },
  ];

  // A 2-day combined leave consuming 14 August and 1 May
  const originalRecord: LeaveRecord = {
    leaveId: 'LV-2026-000016',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-12',
    totalLeaveDays: 2,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-020',
        leaveTypeName: '14 August (Independence Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-020'],
      },
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  // Early return: employee returned 1 day early -> unusedDaysRestored = 1 (LIFO restores LT-019)
  const closureDoc: LeaveClosure = {
    returnId: 'RET-2026-001',
    leaveId: 'LV-2026-000016',
    employeeId: 'EMP-001',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-12',
    actualReturnDate: '2026-08-11',
    returnStatus: 'Early',
    overdueDays: 0,
    unusedDaysRestored: 1,
    restoredEntitlements: ['FY-2026-27_LT-019'],
    closedBy: 'Staff',
    closureDate: '2026-08-11',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: may1AndAug14,
    leaveRecords: [originalRecord],
    closures: [closureDoc],
    referenceDate: '2026-08-15',
  });

  const lt019 = schedule.entitlements.find((e) => e.leaveTypeId === 'LT-019');
  const lt020 = schedule.entitlements.find((e) => e.leaveTypeId === 'LT-020');

  assert.strictEqual(lt020?.state, 'CONSUMED', 'LT-020 was served and remains CONSUMED');
  assert.strictEqual(lt019?.state, 'EARNED_AVAILABLE', 'LT-019 was restored via LIFO and is now EARNED_AVAILABLE');
  assert.strictEqual(schedule.totalAvailable, 1, 'Exactly 1 token restored to available pool');
  console.log('✓ Scenario 16 Passed: Early return restores trimmed token via LIFO cleanly into available pool.');
}

// =========================================================================
// TEST 17: Token Lifecycle Integrity on Extension and Orphan Prevention
// =========================================================================
console.log('\n[Scenario 17] Token Lifecycle Integrity on Extension and Orphan Prevention');
{
  const extRecord: LeaveExtension = {
    extensionId: 'EXT-2026-001',
    leaveId: 'LV-2026-000017',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    extensionStartDate: '2026-08-12',
    extensionDays: 1,
    totalExtensionDays: 1,
    previousExpectedReturnDate: '2026-08-12',
    newExpectedReturnDate: '2026-08-13',
    extensionLeaveTypes: [
      {
        leaveTypeId: 'LT-019',
        leaveTypeName: '1 May (Labor Day)',
        days: 1,
        consumedEntitlements: ['FY-2026-27_LT-019'],
      },
    ],
    createdBy: 'PM',
    createdDate: '2026-08-12',
  };

  const baseRecord: LeaveRecord = {
    leaveId: 'LV-2026-000017',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-12',
    totalLeaveDays: 2,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-001',
        leaveTypeName: 'Annual Leave',
        days: 2,
      },
    ],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-08-01',
  };

  const schedule = calculateEmployeeGazettedEntitlements({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    gazettedLeaveTypes: [may1LeaveType],
    leaveRecords: [baseRecord],
    extensions: [extRecord],
    referenceDate: '2026-08-15',
  });

  const may1Ent = schedule.entitlements.find((e) => e.leaveTypeId === 'LT-019');
  assert.strictEqual(may1Ent?.state, 'CONSUMED', 'Token consumed in extension must be tracked as CONSUMED');
  assert.strictEqual(may1Ent?.consumedInLeaveId, 'LV-2026-000017 (ext)');
  assert.strictEqual(schedule.totalConsumed, 1);
  assert.strictEqual(schedule.totalAvailable, 0);
  console.log('✓ Scenario 17 Passed: Extension token consumption accurately tracked without orphan days.');
}

console.log('\n--- ALL 17 REGRESSION SCENARIOS PASSED SUCCESSFULLY! ---');
