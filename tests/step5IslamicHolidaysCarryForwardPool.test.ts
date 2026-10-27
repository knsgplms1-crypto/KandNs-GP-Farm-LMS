import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  LeaveRecordStatus,
  CarryForwardRecord,
  EmployeeQuota,
} from '../src/types';
import { calculateEmployeeIslamicSchedule } from '../src/utils/islamicLeaveUtils';

console.log('--- Running Step 5 Islamic Holidays Carry Forward Pool Test Suite ---');

const testEmployee: Employee = {
  employeeId: 'EMP-ISL-001',
  employeeName: 'Zahid Khan',
  farm: 'GP Farm Central',
  designation: 'Assistant Manager',
  joiningDate: '2023-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-01',
  islamicEligible: true,
};

const islamicLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EUF',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 30,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_ADHA',
    leaveTypeName: 'Eid-ul-Adha',
    leaveCode: 'EUA',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 31,
    createdDate: '2026-01-01',
  },
];

const currentFYId = 'FY-2026-27';
const previousFYId = 'FY-2025-26';

// Scenario 1: Opening Balances of Pool 1 and Pool 2
console.log('\n[Test 1] Pool 1 and Pool 2 Independent Opening Balances');
{
  // Employee has 3 days carried forward from previous FY (FY-2025-26) in CarryForwardRecords
  const carryForwardRecords: CarryForwardRecord[] = [
    {
      id: `${testEmployee.employeeId}_LT-ISL-EID_UL_FITR_${previousFYId}_${currentFYId}`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      previousFinancialYearId: previousFYId,
      newFinancialYearId: currentFYId,
      closingBalance: 3,
      carryForwardAllowed: true,
      maximumCarryForward: 5,
      eligibleCarryForward: 3,
      actualCarryForward: 3,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  // Employee also has 5 days allocated for the Current FY in EmployeeQuotas
  const employeeQuotas: EmployeeQuota[] = [
    {
      id: `${testEmployee.employeeId}_${currentFYId}_LT-ISL-EID_UL_FITR`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      category: 'Islamic Holidays',
      financialYearId: currentFYId,
      financialYearName: 'FY 2026-27',
      originalQuota: 5,
      adjustments: 0,
      revisedQuota: 5,
      carryForward: 3,
      used: 0,
      remaining: 8,
      quotaType: 'Standard',
      createdDate: '2026-07-01',
      createdBy: 'Admin',
    },
  ];

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords,
    employeeQuotas,
    leaveRecords: [],
  });

  // Verify Pool 1: Carried-Forward Entitlements
  assert.strictEqual(schedule.cfEntitlements.length, 1, 'Pool 1 must have exactly 1 carried-forward entitlement');
  const cfEnt = schedule.cfEntitlements[0];
  assert.strictEqual(cfEnt.entitledDays, 3, 'Pool 1 opening balance must be 3 (from CF record)');
  assert.strictEqual(cfEnt.usedDays, 0, 'Pool 1 initial used days must be 0');
  assert.strictEqual(cfEnt.remainingDays, 3, 'Pool 1 initial available balance must be 3');
  assert.strictEqual(cfEnt.sourceFinancialYearId, previousFYId, 'Source FY must be FY-2025-26');
  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD');

  // Verify Pool 2: Current FY Entitlements
  const curEnt = schedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR');
  assert.ok(curEnt, 'Pool 2 must contain Eid-ul-Fitr');
  assert.strictEqual(curEnt.entitledDays, 5, 'Pool 2 opening balance must strictly be 5 (not including CF)');
  assert.strictEqual(curEnt.usedDays, 0, 'Pool 2 initial used days must be 0');
  assert.strictEqual(curEnt.remainingDays, 5, 'Pool 2 initial available balance must be 5');
  assert.strictEqual(curEnt.state, 'EARNED_AVAILABLE');

  console.log('✓ Test 1 Passed: Pool 1 opening balance (3d) and Pool 2 opening balance (5d) correctly separated.');
}

// Scenario 2: Consuming from Pool 1 deducts ONLY from Pool 1 and leaves Pool 2 unaffected
console.log('\n[Test 2] Consuming from Pool 1 deducts only Pool 1 and preserves Pool 2');
{
  const carryForwardRecords: CarryForwardRecord[] = [
    {
      id: `${testEmployee.employeeId}_LT-ISL-EID_UL_FITR_${previousFYId}_${currentFYId}`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      previousFinancialYearId: previousFYId,
      newFinancialYearId: currentFYId,
      closingBalance: 3,
      carryForwardAllowed: true,
      maximumCarryForward: 5,
      eligibleCarryForward: 3,
      actualCarryForward: 3,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const employeeQuotas: EmployeeQuota[] = [
    {
      id: `${testEmployee.employeeId}_${currentFYId}_LT-ISL-EID_UL_FITR`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      category: 'Islamic Holidays',
      financialYearId: currentFYId,
      financialYearName: 'FY 2026-27',
      originalQuota: 5,
      adjustments: 0,
      revisedQuota: 5,
      carryForward: 3,
      used: 1,
      remaining: 7,
      quotaType: 'Standard',
      createdDate: '2026-07-01',
      createdBy: 'Admin',
    },
  ];

  // Employee took 1 day of leave specifically from Pool 1 (CF token)
  const pastLeaveFromPool1: LeaveRecord[] = [
    {
      leaveId: 'LR-CF-001',
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveStartDate: '2026-08-01',
      expectedReturnDate: '2026-08-01',
      totalLeaveDays: 1,
      status: 'Active',
      selectedLeaveTypes: [
        {
          leaveTypeId: 'LT-ISL-EID_UL_FITR',
          leaveTypeName: 'Eid-ul-Fitr (Carried Forward from FY-2025-26)',
          days: 1,
          previousBalance: 3,
          deductedDays: 1,
          remainingBalance: 2,
          isCarriedForward: true,
          sourceFinancialYearId: previousFYId,
          consumedEntitlements: [`CF_${previousFYId}_${currentFYId}_LT-ISL-EID_UL_FITR`],
        } as any,
      ],
      createdBy: 'Admin',
      createdDate: '2026-08-01',
      transactionTime: '09:00 AM',
    },
  ];

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords,
    employeeQuotas,
    leaveRecords: pastLeaveFromPool1,
  });

  const cfEnt = schedule.cfEntitlements[0];
  assert.strictEqual(cfEnt.entitledDays, 3, 'Pool 1 opening balance remains 3');
  assert.strictEqual(cfEnt.usedDays, 1, 'Pool 1 used days must be exactly 1 (not all 3)');
  assert.strictEqual(cfEnt.remainingDays, 2, 'Pool 1 available balance must be 3 - 1 = 2');
  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD');

  // Pool 2 must be COMPLETELY untouched
  const curEnt = schedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;
  assert.strictEqual(curEnt.entitledDays, 5, 'Pool 2 opening balance remains 5');
  assert.strictEqual(curEnt.usedDays, 0, 'Pool 2 used days must remain 0');
  assert.strictEqual(curEnt.remainingDays, 5, 'Pool 2 available balance must remain 5');

  console.log('✓ Test 2 Passed: 1 day consumed from Pool 1 -> Pool 1 remaining is 2d, Pool 2 remaining is 5d.');
}

// Scenario 3: Consuming from Pool 2 deducts ONLY from Pool 2 and leaves Pool 1 unaffected
console.log('\n[Test 3] Consuming from Pool 2 deducts only Pool 2 and preserves Pool 1');
{
  const carryForwardRecords: CarryForwardRecord[] = [
    {
      id: `${testEmployee.employeeId}_LT-ISL-EID_UL_FITR_${previousFYId}_${currentFYId}`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      previousFinancialYearId: previousFYId,
      newFinancialYearId: currentFYId,
      closingBalance: 3,
      carryForwardAllowed: true,
      maximumCarryForward: 5,
      eligibleCarryForward: 3,
      actualCarryForward: 3,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  const employeeQuotas: EmployeeQuota[] = [
    {
      id: `${testEmployee.employeeId}_${currentFYId}_LT-ISL-EID_UL_FITR`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      category: 'Islamic Holidays',
      financialYearId: currentFYId,
      financialYearName: 'FY 2026-27',
      originalQuota: 5,
      adjustments: 0,
      revisedQuota: 5,
      carryForward: 3,
      used: 2,
      remaining: 6,
      quotaType: 'Standard',
      createdDate: '2026-07-01',
      createdBy: 'Admin',
    },
  ];

  // Employee took 2 days of leave from Current FY (Pool 2)
  const pastLeaveFromPool2: LeaveRecord[] = [
    {
      leaveId: 'LR-CUR-001',
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveStartDate: '2026-09-01',
      expectedReturnDate: '2026-09-02',
      totalLeaveDays: 2,
      status: 'Active',
      selectedLeaveTypes: [
        {
          leaveTypeId: 'LT-ISL-EID_UL_FITR',
          leaveTypeName: 'Eid-ul-Fitr',
          days: 2,
          previousBalance: 5,
          deductedDays: 2,
          remainingBalance: 3,
          isCarriedForward: false,
          consumedEntitlements: [`${currentFYId}_LT-ISL-EID_UL_FITR`],
        } as any,
      ],
      createdBy: 'Admin',
      createdDate: '2026-09-01',
      transactionTime: '09:00 AM',
    },
  ];

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords,
    employeeQuotas,
    leaveRecords: pastLeaveFromPool2,
  });

  // Pool 1 must be COMPLETELY unaffected
  const cfEnt = schedule.cfEntitlements[0];
  assert.strictEqual(cfEnt.entitledDays, 3, 'Pool 1 opening balance remains 3');
  assert.strictEqual(cfEnt.usedDays, 0, 'Pool 1 used days must remain 0');
  assert.strictEqual(cfEnt.remainingDays, 3, 'Pool 1 available balance must remain 3');
  assert.strictEqual(cfEnt.state, 'CARRIED_FORWARD');

  // Pool 2 reflects 2 days used -> 3 days remaining
  const curEnt = schedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;
  assert.strictEqual(curEnt.entitledDays, 5, 'Pool 2 opening balance remains 5');
  assert.strictEqual(curEnt.usedDays, 2, 'Pool 2 used days must be 2');
  assert.strictEqual(curEnt.remainingDays, 3, 'Pool 2 available balance must be 5 - 2 = 3');

  console.log('✓ Test 3 Passed: 2 days consumed from Pool 2 -> Pool 2 remaining is 3d, Pool 1 remaining is 3d.');
}

// Scenario 4: Fully Consuming Pool 1 preserves Card display with state 'CONSUMED' and remainingDays 0
console.log('\n[Test 4] Fully consumed Pool 1 displays with state CONSUMED and 0 available balance without vanishing');
{
  const carryForwardRecords: CarryForwardRecord[] = [
    {
      id: `${testEmployee.employeeId}_LT-ISL-EID_UL_FITR_${previousFYId}_${currentFYId}`,
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      previousFinancialYearId: previousFYId,
      newFinancialYearId: currentFYId,
      closingBalance: 2,
      carryForwardAllowed: true,
      maximumCarryForward: 5,
      eligibleCarryForward: 2,
      actualCarryForward: 2,
      nonCarriedExpired: 0,
      processingDate: '2026-07-01',
      processedBy: 'Admin',
      status: 'Completed',
    },
  ];

  // Employee consumed all 2 days of Pool 1
  const fullyConsumedCF: LeaveRecord[] = [
    {
      leaveId: 'LR-CF-002',
      employeeId: testEmployee.employeeId,
      employeeName: testEmployee.employeeName,
      farmId: testEmployee.farm,
      designation: testEmployee.designation,
      leaveStartDate: '2026-08-05',
      expectedReturnDate: '2026-08-06',
      totalLeaveDays: 2,
      status: 'Active',
      selectedLeaveTypes: [
        {
          leaveTypeId: 'LT-ISL-EID_UL_FITR',
          leaveTypeName: 'Eid-ul-Fitr (Carried Forward from FY-2025-26)',
          days: 2,
          previousBalance: 2,
          deductedDays: 2,
          remainingBalance: 0,
          isCarriedForward: true,
          consumedEntitlements: [`CF_${previousFYId}_${currentFYId}_LT-ISL-EID_UL_FITR`],
        } as any,
      ],
      createdBy: 'Admin',
      createdDate: '2026-08-05',
      transactionTime: '09:00 AM',
    },
  ];

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords,
    employeeQuotas: [],
    leaveRecords: fullyConsumedCF,
  });

  assert.strictEqual(schedule.cfEntitlements.length, 1, 'Pool 1 card must still be present in schedule');
  const cfEnt = schedule.cfEntitlements[0];
  assert.strictEqual(cfEnt.entitledDays, 2, 'Entitled days must be 2');
  assert.strictEqual(cfEnt.usedDays, 2, 'Used days must be 2');
  assert.strictEqual(cfEnt.remainingDays, 0, 'Remaining days must be 0');
  assert.strictEqual(cfEnt.state, 'CONSUMED', 'Card state must be CONSUMED');
  assert.strictEqual(cfEnt.lockReason, 'All carried-forward quota has been used');

  console.log('✓ Test 4 Passed: Fully consumed Pool 1 card is displayed with Available Balance: 0d and state: CONSUMED.');
}

// ============================================================================
// MASTER PROMPT REGRESSION TESTS: TESTS A THROUGH E
// ============================================================================

console.log('\n--- Running Master Prompt Regression Scenarios (Tests A through E) ---');

const masterCFRecords: CarryForwardRecord[] = [
  {
    id: `${testEmployee.employeeId}_LT-ISL-EID_UL_FITR_${previousFYId}_${currentFYId}`,
    employeeId: testEmployee.employeeId,
    employeeName: testEmployee.employeeName,
    farmId: testEmployee.farm,
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    previousFinancialYearId: previousFYId,
    newFinancialYearId: currentFYId,
    closingBalance: 3,
    carryForwardAllowed: true,
    maximumCarryForward: 5,
    eligibleCarryForward: 3,
    actualCarryForward: 3,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'Admin',
    status: 'Completed',
  },
];

const masterEmployeeQuotas: EmployeeQuota[] = [
  {
    id: `${testEmployee.employeeId}_${currentFYId}_LT-ISL-EID_UL_FITR`,
    employeeId: testEmployee.employeeId,
    employeeName: testEmployee.employeeName,
    farmId: testEmployee.farm,
    designation: testEmployee.designation,
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    financialYearId: currentFYId,
    financialYearName: 'FY 2026-27',
    originalQuota: 5,
    adjustments: 0,
    revisedQuota: 5,
    carryForward: 3,
    used: 0,
    remaining: 8,
    quotaType: 'Standard',
    createdDate: '2026-07-01',
    createdBy: 'Admin',
  },
];

// Test A — Pool 1 Assignment
console.log('\n[Test A] Pool 1 Assignment');
let leaveRecordA: LeaveRecord;
{
  leaveRecordA = {
    leaveId: 'LR-TEST-A-001',
    employeeId: testEmployee.employeeId,
    employeeName: testEmployee.employeeName,
    farmId: testEmployee.farm,
    designation: testEmployee.designation,
    leaveStartDate: '2026-08-10',
    expectedReturnDate: '2026-08-10',
    totalLeaveDays: 1,
    status: 'Active',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: 'Eid-ul-Fitr (Carried Forward from FY-2025-26)',
        days: 1,
        previousBalance: 3,
        deductedDays: 1,
        remainingBalance: 2,
        isCarriedForward: true,
        sourceFinancialYearId: previousFYId,
        consumedEntitlements: [`CF_${previousFYId}_${currentFYId}_LT-ISL-EID_UL_FITR`],
      } as any,
    ],
    createdBy: 'Admin',
    createdDate: '2026-08-10',
    transactionTime: '09:00 AM',
  };

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [leaveRecordA],
  });

  const pool1 = schedule.cfEntitlements[0];
  const pool2 = schedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.entitledDays, 3, 'Pool 1 initial entitlement must be 3');
  assert.strictEqual(pool1.usedDays, 1, 'Pool 1 used days must be 1');
  assert.strictEqual(pool1.remainingDays, 2, 'Pool 1 available balance must be deducted to 2');

  assert.strictEqual(pool2.entitledDays, 5, 'Pool 2 initial entitlement must remain 5');
  assert.strictEqual(pool2.usedDays, 0, 'Pool 2 used days must remain 0');
  assert.strictEqual(pool2.remainingDays, 5, 'Pool 2 available balance must remain unchanged at 5');

  console.log('✓ Test A Passed: Pool 1 deducted by 1 day (3 -> 2); Pool 2 remains strictly unchanged (5).');
}

// Test B — Pool 1 Deletion
console.log('\n[Test B] Pool 1 Deletion');
{
  // Simulating deletion of leaveRecordA (empty leaveRecords list)
  const scheduleAfterDeletion = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [], // Record deleted
  });

  const pool1 = scheduleAfterDeletion.cfEntitlements[0];
  const pool2 = scheduleAfterDeletion.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.usedDays, 0, 'Pool 1 used days must be restored to 0');
  assert.strictEqual(pool1.remainingDays, 3, 'Pool 1 balance must be restored to original 3');
  assert.strictEqual(pool2.usedDays, 0, 'Pool 2 used days must remain 0');
  assert.strictEqual(pool2.remainingDays, 5, 'Pool 2 balance must remain unchanged at 5');

  // Also simulate cancelled status deletion handling
  const cancelledRecordA = { ...leaveRecordA, status: 'Cancelled' as unknown as LeaveRecordStatus };
  const scheduleWithCancelled = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [cancelledRecordA],
  });
  assert.strictEqual(scheduleWithCancelled.cfEntitlements[0].remainingDays, 3, 'Cancelled record does not consume Pool 1');

  console.log('✓ Test B Passed: Deleting Pool 1 leave fully restores Pool 1 (2 -> 3); Pool 2 unchanged (5).');
}

// Test C — Pool 2 Assignment
console.log('\n[Test C] Pool 2 Assignment');
let leaveRecordC: LeaveRecord;
{
  leaveRecordC = {
    leaveId: 'LR-TEST-C-001',
    employeeId: testEmployee.employeeId,
    employeeName: testEmployee.employeeName,
    farmId: testEmployee.farm,
    designation: testEmployee.designation,
    leaveStartDate: '2026-09-15',
    expectedReturnDate: '2026-09-16',
    totalLeaveDays: 2,
    status: 'Active',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: 'Eid-ul-Fitr',
        days: 2,
        previousBalance: 5,
        deductedDays: 2,
        remainingBalance: 3,
        isCarriedForward: false,
        consumedEntitlements: [`${currentFYId}_LT-ISL-EID_UL_FITR`],
      } as any,
    ],
    createdBy: 'Admin',
    createdDate: '2026-09-15',
    transactionTime: '09:00 AM',
  };

  const schedule = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [leaveRecordC],
  });

  const pool1 = schedule.cfEntitlements[0];
  const pool2 = schedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.entitledDays, 3, 'Pool 1 initial entitlement must remain 3');
  assert.strictEqual(pool1.usedDays, 0, 'Pool 1 used days must remain 0');
  assert.strictEqual(pool1.remainingDays, 3, 'Pool 1 available balance must remain unchanged at 3');

  assert.strictEqual(pool2.entitledDays, 5, 'Pool 2 initial entitlement must be 5');
  assert.strictEqual(pool2.usedDays, 2, 'Pool 2 used days must be 2');
  assert.strictEqual(pool2.remainingDays, 3, 'Pool 2 available balance must be deducted to 3');

  console.log('✓ Test C Passed: Pool 2 deducted by 2 days (5 -> 3); Pool 1 remains strictly unchanged (3).');
}

// Test D — Pool 2 Deletion
console.log('\n[Test D] Pool 2 Deletion');
{
  const scheduleAfterDeletion = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [], // Record deleted
  });

  const pool1 = scheduleAfterDeletion.cfEntitlements[0];
  const pool2 = scheduleAfterDeletion.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.usedDays, 0, 'Pool 1 used days must remain 0');
  assert.strictEqual(pool1.remainingDays, 3, 'Pool 1 balance must remain unchanged at 3');
  assert.strictEqual(pool2.usedDays, 0, 'Pool 2 used days must be restored to 0');
  assert.strictEqual(pool2.remainingDays, 5, 'Pool 2 balance must be restored to original 5');

  console.log('✓ Test D Passed: Deleting Pool 2 leave fully restores Pool 2 (3 -> 5); Pool 1 unchanged (3).');
}

// Test E — Mixed Assignments and Independent Deletion
console.log('\n[Test E] Mixed Assignments and Independent Deletion');
{
  // 1. Both leaves active
  const mixedRecords = [leaveRecordA, leaveRecordC];

  const scheduleMixed = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: mixedRecords,
  });

  let pool1 = scheduleMixed.cfEntitlements[0];
  let pool2 = scheduleMixed.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.usedDays, 1, 'Pool 1 used days must be 1');
  assert.strictEqual(pool1.remainingDays, 2, 'Pool 1 remaining must be 2');
  assert.strictEqual(pool2.usedDays, 2, 'Pool 2 used days must be 2');
  assert.strictEqual(pool2.remainingDays, 3, 'Pool 2 remaining must be 3');

  console.log('  -> Both assigned: Pool 1 = 2d available, Pool 2 = 3d available.');

  // 2. Delete the Pool 1 leave (only leaveRecordC remains)
  const scheduleAfterDeletingA = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [leaveRecordC],
  });

  pool1 = scheduleAfterDeletingA.cfEntitlements[0];
  pool2 = scheduleAfterDeletingA.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.usedDays, 0, 'Pool 1 used days must be restored to 0');
  assert.strictEqual(pool1.remainingDays, 3, 'Pool 1 balance must be restored to 3');
  assert.strictEqual(pool2.usedDays, 2, 'Pool 2 used days must remain 2');
  assert.strictEqual(pool2.remainingDays, 3, 'Pool 2 balance must remain deducted at 3');

  console.log('  -> Pool 1 deleted: Pool 1 restored to 3d; Pool 2 still deducted at 3d.');

  // 3. Delete the Pool 2 leave (empty records)
  const scheduleAfterDeletingBoth = calculateEmployeeIslamicSchedule({
    employee: testEmployee,
    financialYearId: currentFYId,
    islamicLeaveTypes,
    carryForwardRecords: masterCFRecords,
    employeeQuotas: masterEmployeeQuotas,
    leaveRecords: [],
  });

  pool1 = scheduleAfterDeletingBoth.cfEntitlements[0];
  pool2 = scheduleAfterDeletingBoth.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR')!;

  assert.strictEqual(pool1.usedDays, 0, 'Pool 1 used days must be 0');
  assert.strictEqual(pool1.remainingDays, 3, 'Pool 1 balance must be original 3');
  assert.strictEqual(pool2.usedDays, 0, 'Pool 2 used days must be 0');
  assert.strictEqual(pool2.remainingDays, 5, 'Pool 2 balance must be original 5');

  console.log('  -> Pool 2 deleted: Both pools fully restored to original starting balances (3d and 5d).');
  console.log('✓ Test E Passed: Mixed assignments track independently, and sequential deletion restores exact respective balances without leakage.');
}

console.log('\n--- ALL STEP 5 ISLAMIC HOLIDAYS CARRY FORWARD POOL & REGRESSION TESTS PASSED! ---');
