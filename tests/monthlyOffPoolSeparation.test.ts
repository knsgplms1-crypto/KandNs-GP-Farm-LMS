import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  CarryForwardRecord,
  EmployeeQuota,
} from '../src/types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../src/constants';
import {
  calculateEmployeeMonthlyOffTokens,
  validateMonthlyOffTokensSelection,
  extractConsumedMonthlyOffTokens,
  MonthlyOffTokenInfo,
} from '../src/utils/monthlyOffUtils';

console.log('--- Running Monthly Off Two-Pool Separation Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-MO-001',
  employeeName: 'Muhammad Tariq',
  farm: 'Farm Bravo',
  designation: 'Farm Manager',
  joiningDate: '2022-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2022-01-01',
};

const financialYearId = 'FY-2026-27';
const prevFinancialYearId = 'FY-2025-26';

// -----------------------------------------------------------------------------
// TEST 1: Pool Separation - Carry Forward vs Current FY Tokens
// -----------------------------------------------------------------------------
console.log('\n[Test 1] Pool Separation - Carry Forward vs Current FY Tokens');
{
  // 2 Carry forward records from previous FY
  const cfRecords: CarryForwardRecord[] = [
    {
      id: 'CF-MO-01',
      employeeId: 'EMP-MO-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      previousFinancialYearId: prevFinancialYearId,
      newFinancialYearId: financialYearId,
      leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
      leaveTypeName: 'Monthly Off',
      closingBalance: 2,
      carryForwardAllowed: true,
      maximumCarryForward: 2,
      eligibleCarryForward: 2,
      actualCarryForward: 2,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const schedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const cfPool = schedule.tokens.filter((t) => t.isCarriedForward);
  const currentFyPool = schedule.tokens.filter((t) => !t.isCarriedForward);

  // Assertions on Pool separation
  assert.strictEqual(cfPool.length, 2, 'Carry Forward pool must contain exactly 2 entitlements');
  assert.strictEqual(currentFyPool.length, 12, 'Current FY pool must contain exactly 12 month entitlements');

  // Verify pool membership rules
  cfPool.forEach((t) => {
    assert.strictEqual(t.isCarriedForward, true, 'CF token must have isCarriedForward: true');
    assert.strictEqual(t.sourceFinancialYearId, prevFinancialYearId, 'CF token must preserve previous financial year');
    assert.strictEqual(t.targetFinancialYearId, financialYearId, 'CF token must target current financial year');
    assert.ok(t.token.startsWith(`CF_${prevFinancialYearId}_${financialYearId}`), 'CF token must have canonical CF_ prefix');
  });

  currentFyPool.forEach((t) => {
    assert.strictEqual(t.isCarriedForward, false, 'Current FY token must have isCarriedForward: false');
    assert.strictEqual(t.sourceFinancialYearId, financialYearId, 'Current FY token source FY must match current FY');
    assert.strictEqual(t.targetFinancialYearId, financialYearId, 'Current FY token target FY must match current FY');
  });

  // Verify total availability
  assert.strictEqual(schedule.totalAvailable, 14, 'Total available must be 2 CF + 12 Current FY = 14');
  assert.strictEqual(schedule.totalCarriedForward, 2, 'Total carried forward must be 2');

  console.log('✓ Test 1 Passed: Carry Forward and Current FY tokens strictly partitioned into separate pools.');
}

// -----------------------------------------------------------------------------
// TEST 2: Independent Checkbox Selection & Duplicate Prevention
// -----------------------------------------------------------------------------
console.log('\n[Test 2] Independent Checkbox Selection & Duplicate Prevention');
{
  const cfRecords: CarryForwardRecord[] = [
    {
      id: 'CF-MO-01',
      employeeId: 'EMP-MO-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      previousFinancialYearId: prevFinancialYearId,
      newFinancialYearId: financialYearId,
      leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
      leaveTypeName: 'Monthly Off',
      closingBalance: 1,
      carryForwardAllowed: true,
      maximumCarryForward: 1,
      eligibleCarryForward: 1,
      actualCarryForward: 1,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const schedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const cfToken = schedule.tokens.find((t) => t.isCarriedForward)!.token;
  const currentFyToken = schedule.tokens.find((t) => !t.isCarriedForward)!.token;

  let selectedTokens: string[] = [];
  let allocatedDays: Record<string, number> = {};

  const toggleMonthlyOffToken = (token: string) => {
    const set = new Set(selectedTokens);
    if (set.has(token)) {
      set.delete(token);
    } else {
      set.add(token);
    }
    selectedTokens = Array.from(set).sort();
    allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] = selectedTokens.length;
  };

  // 1. Select CF token
  toggleMonthlyOffToken(cfToken);
  assert.strictEqual(selectedTokens.includes(cfToken), true, 'CF token is selected');
  assert.strictEqual(selectedTokens.includes(currentFyToken), false, 'Current FY token is NOT auto-selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 1, 'Allocated days is 1');

  // 2. Select Current FY token (both pools selected simultaneously)
  toggleMonthlyOffToken(currentFyToken);
  assert.strictEqual(selectedTokens.includes(cfToken), true, 'CF token remains selected');
  assert.strictEqual(selectedTokens.includes(currentFyToken), true, 'Current FY token is selected');
  assert.strictEqual(selectedTokens.length, 2, 'Both tokens are selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 2, 'Allocated days is 2');

  // 3. Deselect CF token
  toggleMonthlyOffToken(cfToken);
  assert.strictEqual(selectedTokens.includes(cfToken), false, 'CF token is deselected');
  assert.strictEqual(selectedTokens.includes(currentFyToken), true, 'Current FY token remains selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 1, 'Allocated days is 1');

  // 4. Validate valid selection
  const valResult = validateMonthlyOffTokensSelection({
    requestedTokens: [currentFyToken],
    schedule,
    requestedDays: 1,
  });
  assert.strictEqual(valResult.valid, true, 'Single Current FY selection must be valid');

  console.log('✓ Test 2 Passed: Checkbox toggles operate independently across both pools.');
}

// -----------------------------------------------------------------------------
// TEST 3: Correct Entitlement Deduction & Pool Balance Isolation
// -----------------------------------------------------------------------------
console.log('\n[Test 3] Correct Entitlement Deduction & Pool Balance Isolation');
{
  const cfRecords: CarryForwardRecord[] = [
    {
      id: 'CF-MO-01',
      employeeId: 'EMP-MO-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      previousFinancialYearId: prevFinancialYearId,
      newFinancialYearId: financialYearId,
      leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
      leaveTypeName: 'Monthly Off',
      closingBalance: 1,
      carryForwardAllowed: true,
      maximumCarryForward: 1,
      eligibleCarryForward: 1,
      actualCarryForward: 1,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const initialSchedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const cfToken = initialSchedule.tokens.find((t) => t.isCarriedForward)!.token;

  // Simulate leave record consuming ONLY the Carry Forward token
  const cfLeaveRecord: LeaveRecord = {
    leaveId: 'LV-2026-CF-001',
    employeeId: 'EMP-MO-001',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Farm Manager',
    leaveStartDate: '2026-07-10',
    expectedReturnDate: '2026-07-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: 'Monthly Off',
        days: 1,
        consumedEntitlements: [cfToken],
      },
    ],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-07-01',
  };

  const scheduleAfterCFUsed = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [cfLeaveRecord],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const cfAfter = scheduleAfterCFUsed.tokens.find((t) => t.isCarriedForward)!;
  const currentFyAvailableAfter = scheduleAfterCFUsed.tokens.filter(
    (t) => !t.isCarriedForward && t.state === 'EARNED_AVAILABLE'
  );

  // Assert CF was consumed and Current FY was untouched
  assert.strictEqual(cfAfter.state, 'CONSUMED', 'CF token must be marked CONSUMED');
  assert.strictEqual(cfAfter.consumedInLeaveId, 'LV-2026-CF-001', 'CF token must record consuming leave ID');
  assert.strictEqual(currentFyAvailableAfter.length, 12, 'All 12 Current FY tokens must remain available');
  assert.strictEqual(scheduleAfterCFUsed.totalConsumed, 1, 'Total consumed is 1');
  assert.strictEqual(scheduleAfterCFUsed.totalAvailable, 12, 'Available count is 12 (12 current FY)');

  // Now simulate a second leave record consuming July 2026 from the Current FY pool
  const currentFyRecord: LeaveRecord = {
    leaveId: 'LV-2026-CURR-001',
    employeeId: 'EMP-MO-001',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Farm Manager',
    leaveStartDate: '2026-07-20',
    expectedReturnDate: '2026-07-21',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: 'Monthly Off',
        days: 1,
        consumedEntitlements: ['2026-07'],
      },
    ],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-07-15',
  };

  const scheduleAfterBothUsed = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [cfLeaveRecord, currentFyRecord],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const julyToken = scheduleAfterBothUsed.tokens.find((t) => t.token === '2026-07')!;
  const augustToken = scheduleAfterBothUsed.tokens.find((t) => t.token === '2026-08')!;

  assert.strictEqual(julyToken.state, 'CONSUMED', 'Current FY July token must be CONSUMED');
  assert.strictEqual(julyToken.consumedInLeaveId, 'LV-2026-CURR-001');
  assert.strictEqual(augustToken.state, 'EARNED_AVAILABLE', 'Current FY August token must remain EARNED_AVAILABLE');
  assert.strictEqual(scheduleAfterBothUsed.totalConsumed, 2, 'Total consumed is 2 (1 CF + 1 Current FY)');
  assert.strictEqual(scheduleAfterBothUsed.totalAvailable, 11, 'Available count is 11 (11 remaining current FY)');

  console.log('✓ Test 3 Passed: Consuming from CF pool and Current FY pool isolated with zero cross-leakage.');
}

// -----------------------------------------------------------------------------
// TEST 4: Double Deduction & Duplicate Consumption Prevention
// -----------------------------------------------------------------------------
console.log('\n[Test 4] Double Deduction & Duplicate Consumption Prevention');
{
  const cfRecords: CarryForwardRecord[] = [
    {
      id: 'CF-MO-01',
      employeeId: 'EMP-MO-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      previousFinancialYearId: prevFinancialYearId,
      newFinancialYearId: financialYearId,
      leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
      leaveTypeName: 'Monthly Off',
      closingBalance: 1,
      carryForwardAllowed: true,
      maximumCarryForward: 1,
      eligibleCarryForward: 1,
      actualCarryForward: 1,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const schedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const cfToken = schedule.tokens.find((t) => t.isCarriedForward)!.token;

  // Attempt duplicate selection of same CF token
  const dupValidation = validateMonthlyOffTokensSelection({
    requestedTokens: [cfToken, cfToken],
    schedule,
    requestedDays: 2,
  });

  assert.strictEqual(dupValidation.valid, false, 'Duplicate selection of same token must be rejected');
  assert.ok(dupValidation.errorMessage?.includes('Duplicate'), 'Error message must mention duplicate token');

  // Attempt to select already consumed token
  const consumedRecord: LeaveRecord = {
    leaveId: 'LV-2026-USED-001',
    employeeId: 'EMP-MO-001',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Farm Manager',
    leaveStartDate: '2026-07-10',
    expectedReturnDate: '2026-07-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: 'Monthly Off',
        days: 1,
        consumedEntitlements: [cfToken],
      },
    ],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-07-01',
  };

  const scheduleWithConsumed = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [consumedRecord],
    carryForwardRecords: cfRecords,
    minimumServiceDays: 1,
  });

  const consumedValidation = validateMonthlyOffTokensSelection({
    requestedTokens: [cfToken],
    schedule: scheduleWithConsumed,
    requestedDays: 1,
  });

  assert.strictEqual(consumedValidation.valid, false, 'Consuming already consumed token must be rejected');
  assert.ok(consumedValidation.errorMessage?.includes('already been consumed'), 'Error message must note already consumed');

  console.log('✓ Test 4 Passed: Duplicate token consumption and double deductions strictly prevented.');
}

console.log('\n--- ALL MONTHLY OFF TWO-POOL SEPARATION TESTS PASSED! ---');
