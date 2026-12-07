import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  calculateEmployeeIslamicSchedule,
  getIslamicHolidayCardState,
  validateIslamicCustomAssignmentInput,
  getPreviousAndCurrentHijriYears,
} from '../src/utils/islamicLeaveUtils';
import { calculateAuthoritativeLeaveUsage } from '../src/utils/leaveCalculations';
import { Employee, IslamicHolidayEvent, LeaveRecord, LeaveType } from '../src/types';

console.log('=== RUNNING STEP 5 ISLAMIC HOLIDAYS CUSTOM ASSIGNMENT ACCEPTANCE TESTS ===\n');

const { prevHijriNum, prevHijriYear, curHijriNum, curHijriYear } = getPreviousAndCurrentHijriYears();

const mockLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    leaveCode: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 26,
    totalQuota: 26,
    minimumServiceDays: 365,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2025-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-MUHARRAM',
    leaveTypeName: 'Muharram (Ashura)',
    leaveCode: 'MUHARRAM',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 2,
    totalQuota: 2,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2025-01-01',
    maxAllowedPerRequest: 2,
  },
  {
    leaveTypeId: 'LT-ISL-RABI_UL_AWWAL',
    leaveTypeName: '12 Rabi-ul-Awwal',
    leaveCode: 'RABI_UL_AWWAL',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    totalQuota: 1,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 2,
    createdDate: '2025-01-01',
    maxAllowedPerRequest: 1,
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EID_UL_FITR',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 3,
    totalQuota: 3,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 3,
    createdDate: '2025-01-01',
    maxAllowedPerRequest: 3,
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_ADHA',
    leaveTypeName: 'Eid-ul-Adha',
    leaveCode: 'EID_UL_ADHA',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 3,
    totalQuota: 3,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 4,
    createdDate: '2025-01-01',
    maxAllowedPerRequest: 3,
  },
];

const mockEmployee: Employee = {
  employeeId: 'EMP-101',
  employeeName: 'Tariq Mahmood',
  designation: 'Farm Supervisor',
  farm: 'Farm-01',
  joiningDate: '2022-01-01',
  employeeStatus: 'Active',
  createdDate: '2022-01-01',
};

const baseEvents: IslamicHolidayEvent[] = [
  {
    eventId: `${prevHijriNum}_MUHARRAM`,
    financialYearId: 'FY-2025-26',
    hijriYear: prevHijriYear,
    holidayKey: 'MUHARRAM',
    eventName: 'Muharram (Ashura)',
    category: 'Islamic Holidays',
    declaredDays: 2,
    approvedDays: 2,
    eventDates: ['2025-07-05', '2025-07-06'],
    startDate: '2025-07-05',
    endDate: '2025-07-06',
    status: 'Active',
    createdDate: '2025-06-01',
  },
  {
    eventId: `${prevHijriNum}_EID_UL_FITR`,
    financialYearId: 'FY-2025-26',
    hijriYear: prevHijriYear,
    holidayKey: 'EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    declaredDays: 5,
    approvedDays: 5,
    eventDates: ['2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23', '2026-03-24'],
    startDate: '2026-03-20',
    endDate: '2026-03-24',
    status: 'Active',
    createdDate: '2025-06-01',
  },
  {
    eventId: `${curHijriNum}_MUHARRAM`,
    financialYearId: 'FY-2026-27',
    hijriYear: curHijriYear,
    holidayKey: 'MUHARRAM',
    eventName: 'Muharram (Ashura)',
    category: 'Islamic Holidays',
    declaredDays: 2,
    approvedDays: 2,
    eventDates: ['2026-07-24', '2026-07-25'],
    startDate: '2026-07-24',
    endDate: '2026-07-25',
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: `${curHijriNum}_RABI_UL_AWWAL`,
    financialYearId: 'FY-2026-27',
    hijriYear: curHijriYear,
    holidayKey: 'RABI_UL_AWWAL',
    eventName: '12 Rabi-ul-Awwal',
    category: 'Islamic Holidays',
    declaredDays: 1,
    approvedDays: 1,
    eventDates: ['2026-08-25'],
    startDate: '2026-08-25',
    endDate: '2026-08-25',
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: `${curHijriNum}_EID_UL_FITR`,
    financialYearId: 'FY-2026-27',
    hijriYear: curHijriYear,
    holidayKey: 'EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    declaredDays: 5,
    approvedDays: 5,
    eventDates: ['2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13', '2027-03-14'],
    startDate: '2027-03-10',
    endDate: '2027-03-14',
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: `${curHijriNum}_EID_UL_ADHA`,
    financialYearId: 'FY-2026-27',
    hijriYear: curHijriYear,
    holidayKey: 'EID_UL_ADHA',
    eventName: 'Eid-ul-Adha',
    category: 'Islamic Holidays',
    declaredDays: 3,
    approvedDays: 3,
    eventDates: ['2027-05-17', '2027-05-18', '2027-05-19'],
    startDate: '2027-05-17',
    endDate: '2027-05-19',
    status: 'Active',
    createdDate: '2026-06-01',
  },
];

const islTypes = mockLeaveTypes.filter((lt) => lt.category === 'Islamic Holidays');

// ============================================================================
// TEST 1: Partial Assignment (Approved Days = 5 -> Assign 2 -> 2 assigned, 3 available)
// ============================================================================
console.log('--- TEST 1: Partial Assignment ---');
const tx1Record: LeaveRecord = {
  leaveId: 'LV-2026-000001',
  employeeId: mockEmployee.employeeId,
  employeeName: mockEmployee.employeeName,
  farmId: 'Farm-01',
  designation: 'Farm Supervisor',
  leaveStartDate: '2027-03-10',
  expectedReturnDate: '2027-03-12',
  totalLeaveDays: 2,
  status: 'Returned',
  createdBy: 'Manager',
  createdDate: '2027-03-10',
  selectedLeaveTypes: [
    {
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: `Eid-ul-Fitr (${curHijriYear})`,
      category: 'Islamic Holidays',
      days: 2,
      deductedDays: 2,
      eventId: `${curHijriNum}_EID_UL_FITR`,
      hijriYear: curHijriYear,
      holidayKey: 'EID_UL_FITR',
      consumedEntitlements: [`${curHijriNum}_EID_UL_FITR`, 'LT-ISL-EID_UL_FITR'],
    },
  ],
};

{
  const sched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [tx1Record],
  });
  const eid = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eid.entitledDays, 5);
  assert.strictEqual(eid.usedDays, 2);
  assert.strictEqual(eid.remainingDays, 3);
  assert.strictEqual(eid.maxAllowedPerRequest, 5);

  const cardState = getIslamicHolidayCardState({
    totalApprovedDays: eid.entitledDays,
    previouslyAssignedDays: eid.usedDays,
    isForfeited: false,
    isEligible: true,
  });
  assert.strictEqual(cardState.status, 'Partially Assigned');
  assert.strictEqual(cardState.previouslyAssignedDays, 2);
  assert.strictEqual(cardState.remainingAvailableDays, 3);
  assert.strictEqual(cardState.isSelectable, true);
  assert.strictEqual(cardState.isBlocked, false);
  console.log('✓ TEST 1 PASSED: 2 of 5 assigned -> Partially Assigned (3 available, selectable)\n');
}

// ============================================================================
// TEST 2: Repeated Assignment (2 + 2 -> 4 assigned, 1 available, still selectable)
// ============================================================================
console.log('--- TEST 2: Repeated Assignment ---');
const tx2Record: LeaveRecord = {
  leaveId: 'LV-2026-000002',
  employeeId: mockEmployee.employeeId,
  employeeName: mockEmployee.employeeName,
  farmId: 'Farm-01',
  designation: 'Farm Supervisor',
  leaveStartDate: '2027-03-15',
  expectedReturnDate: '2027-03-17',
  totalLeaveDays: 2,
  status: 'Returned',
  createdBy: 'Manager',
  createdDate: '2027-03-15',
  selectedLeaveTypes: [
    {
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: `Eid-ul-Fitr (${curHijriYear})`,
      category: 'Islamic Holidays',
      days: 2,
      deductedDays: 2,
      eventId: `${curHijriNum}_EID_UL_FITR`,
      hijriYear: curHijriYear,
      holidayKey: 'EID_UL_FITR',
      consumedEntitlements: [`${curHijriNum}_EID_UL_FITR`, 'LT-ISL-EID_UL_FITR'],
    },
  ],
};

{
  const sched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [tx1Record, tx2Record],
  });
  const eid = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eid.usedDays, 4);
  assert.strictEqual(eid.remainingDays, 1);

  const cardState = getIslamicHolidayCardState({
    totalApprovedDays: eid.entitledDays,
    previouslyAssignedDays: eid.usedDays,
    isForfeited: false,
    isEligible: true,
  });
  assert.strictEqual(cardState.status, 'Partially Assigned');
  assert.strictEqual(cardState.previouslyAssignedDays, 4);
  assert.strictEqual(cardState.remainingAvailableDays, 1);
  assert.strictEqual(cardState.isSelectable, true);
  assert.strictEqual(cardState.isBlocked, false);
  console.log('✓ TEST 2 PASSED: Repeated +2 -> Assigned Days 4, Available Days 1, Partially Assigned\n');
}

// ============================================================================
// TEST 3: Complete Assignment (4 + 1 -> 5 assigned, 0 available, Assigned & Blocked)
// ============================================================================
console.log('--- TEST 3: Complete Assignment & Blocking ---');
const tx3Record: LeaveRecord = {
  leaveId: 'LV-2026-000003',
  employeeId: mockEmployee.employeeId,
  employeeName: mockEmployee.employeeName,
  farmId: 'Farm-01',
  designation: 'Farm Supervisor',
  leaveStartDate: '2027-03-20',
  expectedReturnDate: '2027-03-21',
  totalLeaveDays: 1,
  status: 'Active',
  createdBy: 'Manager',
  createdDate: '2027-03-20',
  selectedLeaveTypes: [
    {
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: `Eid-ul-Fitr (${curHijriYear})`,
      category: 'Islamic Holidays',
      days: 1,
      deductedDays: 1,
      eventId: `${curHijriNum}_EID_UL_FITR`,
      hijriYear: curHijriYear,
      holidayKey: 'EID_UL_FITR',
      consumedEntitlements: [`${curHijriNum}_EID_UL_FITR`, 'LT-ISL-EID_UL_FITR'],
    },
  ],
};

{
  const sched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [tx1Record, tx2Record, tx3Record],
  });
  const eid = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eid.usedDays, 5);
  assert.strictEqual(eid.remainingDays, 0);
  assert.strictEqual(eid.state, 'CONSUMED');

  const cardState = getIslamicHolidayCardState({
    totalApprovedDays: eid.entitledDays,
    previouslyAssignedDays: eid.usedDays,
    isForfeited: false,
    isEligible: true,
  });
  assert.strictEqual(cardState.status, 'Assigned');
  assert.strictEqual(cardState.remainingAvailableDays, 0);
  assert.strictEqual(cardState.isSelectable, false);
  assert.strictEqual(cardState.isBlocked, true);
  console.log('✓ TEST 3 PASSED: 5 of 5 assigned -> Assigned & Blocked\n');
}

// ============================================================================
// TEST 4: Maximum Limit & Numeric Input Validation
// ============================================================================
console.log('--- TEST 4: Maximum Limit & Input Validation ---');
{
  assert.strictEqual(validateIslamicCustomAssignmentInput('6', 5, 5, 'Eid-ul-Fitr').valid, false, '6 > 5 must fail');
  assert.strictEqual(validateIslamicCustomAssignmentInput('3', 2, 5, 'Eid-ul-Fitr').valid, false, '3 > 2 remaining must fail');
  assert.strictEqual(validateIslamicCustomAssignmentInput('-1', 5, 5, 'Eid-ul-Fitr').valid, false, 'Negative must fail');
  assert.strictEqual(validateIslamicCustomAssignmentInput('1.5', 5, 5, 'Eid-ul-Fitr').valid, false, 'Decimal must fail');
  assert.strictEqual(validateIslamicCustomAssignmentInput('abc', 5, 5, 'Eid-ul-Fitr').valid, false, 'Text must fail');

  const blankRes = validateIslamicCustomAssignmentInput('', 5, 5, 'Eid-ul-Fitr');
  assert.strictEqual(blankRes.valid, true);
  assert.strictEqual(blankRes.quantity, 0, 'Blank clears selection without creating assignment');

  const zeroRes = validateIslamicCustomAssignmentInput('0', 5, 5, 'Eid-ul-Fitr');
  assert.strictEqual(zeroRes.valid, true);
  assert.strictEqual(zeroRes.quantity, 0, '0 clears selection without creating assignment');

  for (let d = 1; d <= 5; d++) {
    const validRes = validateIslamicCustomAssignmentInput(String(d), 5, 5, 'Eid-ul-Fitr');
    assert.strictEqual(validRes.valid, true);
    assert.strictEqual(validRes.quantity, d);
  }
  console.log('✓ TEST 4 PASSED: Rejects > limit, negatives, decimals, text; allows valid whole integers\n');
}

// ============================================================================
// TEST 5: Multiple Holiday Assignment in One Transaction
// ============================================================================
console.log('--- TEST 5: Multiple Holiday Assignment in One Transaction ---');
{
  const selections = [
    { token: `${curHijriNum}_MUHARRAM`, approved: 2, input: '1' },
    { token: `${curHijriNum}_RABI_UL_AWWAL`, approved: 1, input: '1' },
    { token: `${curHijriNum}_EID_UL_FITR`, approved: 5, input: '2' },
    { token: `${curHijriNum}_EID_UL_ADHA`, approved: 3, input: '0' },
  ];

  const positiveAllocations = selections
    .map((s) => ({ ...s, qty: validateIslamicCustomAssignmentInput(s.input, s.approved, s.approved).quantity }))
    .filter((s) => s.qty > 0);

  assert.strictEqual(positiveAllocations.length, 3, 'Only 3 holidays with positive custom quantities create allocations');
  const multiTxnRecord: LeaveRecord = {
    leaveId: 'LV-2026-000010',
    employeeId: mockEmployee.employeeId,
    employeeName: mockEmployee.employeeName,
    farmId: 'Farm-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2027-04-01',
    expectedReturnDate: '2027-04-05',
    totalLeaveDays: 4,
    status: 'Active',
    createdBy: 'Manager',
    createdDate: '2027-04-01',
    selectedLeaveTypes: positiveAllocations.map((a) => ({
      leaveTypeId: `LT-ISL-${a.token.split('_').slice(1).join('_')}`,
      leaveTypeName: a.token,
      category: 'Islamic Holidays',
      days: a.qty,
      deductedDays: a.qty,
      eventId: a.token,
      hijriYear: curHijriYear,
      holidayKey: a.token.split('_').slice(1).join('_'),
      consumedEntitlements: [a.token],
    })),
  };

  const sched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [multiTxnRecord],
  });

  const muh = sched.currentFyEntitlements.find((e) => e.holidayKey === 'MUHARRAM')!;
  const rabi = sched.currentFyEntitlements.find((e) => e.holidayKey === 'RABI_UL_AWWAL')!;
  const fitr = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  const adha = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_ADHA')!;

  assert.strictEqual(muh.usedDays, 1);
  assert.strictEqual(muh.remainingDays, 1);
  assert.strictEqual(rabi.usedDays, 1);
  assert.strictEqual(rabi.remainingDays, 0);
  assert.strictEqual(fitr.usedDays, 2);
  assert.strictEqual(fitr.remainingDays, 3);
  assert.strictEqual(adha.usedDays, 0);
  assert.strictEqual(adha.remainingDays, 3);
  console.log('✓ TEST 5 PASSED: Multi-holiday custom quantities persisted & tracked accurately\n');
}

// ============================================================================
// TEST 6: Transaction Deletion & Exact Balance Recovery
// ============================================================================
console.log('--- TEST 6: Transaction Deletion & Balance Recovery ---');
{
  // After deleting tx2Record (2 days), only tx1Record (2 days) remains
  const afterDeleteTx2 = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [tx1Record],
  });
  const eidAfter1 = afterDeleteTx2.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eidAfter1.usedDays, 2, 'Only tx2 (2d) reversed, tx1 (2d) remains');
  assert.strictEqual(eidAfter1.remainingDays, 3, 'Available Days restored from 1 to 3');

  const stateAfter1 = getIslamicHolidayCardState({
    totalApprovedDays: eidAfter1.entitledDays,
    previouslyAssignedDays: eidAfter1.usedDays,
    isForfeited: false,
    isEligible: true,
  });
  assert.strictEqual(stateAfter1.status, 'Partially Assigned');
  assert.strictEqual(stateAfter1.isSelectable, true);

  // Also test Cancelled status filtering (e.g. cancelled/deleted record)
  const cancelledTx2: LeaveRecord = { ...tx2Record, status: 'Cancelled' as LeaveRecord['status'] };
  const afterCancel = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [tx1Record, cancelledTx2],
  });
  const eidAfterCancel = afterCancel.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eidAfterCancel.usedDays, 2);
  assert.strictEqual(eidAfterCancel.remainingDays, 3);
  console.log('✓ TEST 6 PASSED: Deletion reverses only deleted transaction days and restores card state\n');
}

// ============================================================================
// TEST 7: Dynamic Configuration (Admin changes Approved Days 3 -> 2 or 3 -> 5)
// ============================================================================
console.log('--- TEST 7: Dynamic Configuration Precedence ---');
{
  // LeaveType still has maxAllowedPerRequest = 3, but Admin updates IslamicHolidayEvents.approvedDays -> 2
  const reducedEvents = baseEvents.map((e) =>
    e.eventId === `${curHijriNum}_EID_UL_FITR`
      ? { ...e, approvedDays: 2, declaredDays: 2, eventDates: ['2027-03-10', '2027-03-11'] }
      : e
  );
  const schedReduced = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: reducedEvents,
    leaveRecords: [tx1Record], // 2 days already assigned
  });
  const eidReduced = schedReduced.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eidReduced.entitledDays, 2, 'Authoritative Approved Days must reflect 2');
  assert.strictEqual(eidReduced.maxAllowedPerRequest, 2, 'LeaveTypes.maxAllowedPerRequest (3) must NOT override event Approved Days (2)');
  assert.strictEqual(eidReduced.remainingDays, 0, '2 assigned against 2 approved -> 0 remaining');

  const reducedState = getIslamicHolidayCardState({
    totalApprovedDays: eidReduced.entitledDays,
    previouslyAssignedDays: eidReduced.usedDays,
    isForfeited: false,
    isEligible: true,
  });
  assert.strictEqual(reducedState.status, 'Assigned');
  assert.strictEqual(reducedState.isBlocked, true);

  // Fresh employee against reduced event (0 assigned, 2 approved): 3 must be rejected
  assert.strictEqual(validateIslamicCustomAssignmentInput('3', 2, 2, 'Eid-ul-Fitr').valid, false);
  assert.strictEqual(validateIslamicCustomAssignmentInput('2', 2, 2, 'Eid-ul-Fitr').valid, true);

  // Admin increases Approved Days to 5 while LeaveType still has maxAllowedPerRequest = 3
  const schedExpanded = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents, // approvedDays: 5
    leaveRecords: [],
  });
  const eidExpanded = schedExpanded.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(eidExpanded.maxAllowedPerRequest, 5, 'Expanded Approved Days (5) must override LeaveType maxAllowedPerRequest (3)');
  console.log('✓ TEST 7 PASSED: Dynamic IslamicHolidayEvents Approved Days always takes precedence\n');
}

// ============================================================================
// TEST 8: Both Hijri Year Sections Isolated
// ============================================================================
console.log('--- TEST 8: Both Hijri Year Sections Isolation ---');
{
  // Assign 3 days in Previous Hijri Year Eid-ul-Fitr (of 5), and 1 day in Current Hijri Year Eid-ul-Fitr (of 5)
  const prevYearRec: LeaveRecord = {
    leaveId: 'LV-2026-000020',
    employeeId: mockEmployee.employeeId,
    employeeName: mockEmployee.employeeName,
    farmId: 'Farm-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2026-03-20',
    expectedReturnDate: '2026-03-23',
    totalLeaveDays: 3,
    status: 'Returned',
    createdBy: 'Manager',
    createdDate: '2026-03-20',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: `Eid-ul-Fitr (${prevHijriYear})`,
        category: 'Islamic Holidays',
        days: 3,
        deductedDays: 3,
        eventId: `${prevHijriNum}_EID_UL_FITR`,
        hijriYear: prevHijriYear,
        holidayKey: 'EID_UL_FITR',
        isCarriedForward: true,
        sourceFinancialYearId: 'FY-2025-26',
        consumedEntitlements: [`${prevHijriNum}_EID_UL_FITR`],
      },
    ],
  };

  const curYearRec: LeaveRecord = {
    leaveId: 'LV-2026-000021',
    employeeId: mockEmployee.employeeId,
    employeeName: mockEmployee.employeeName,
    farmId: 'Farm-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2027-03-10',
    expectedReturnDate: '2027-03-11',
    totalLeaveDays: 1,
    status: 'Active',
    createdBy: 'Manager',
    createdDate: '2027-03-10',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: `Eid-ul-Fitr (${curHijriYear})`,
        category: 'Islamic Holidays',
        days: 1,
        deductedDays: 1,
        eventId: `${curHijriNum}_EID_UL_FITR`,
        hijriYear: curHijriYear,
        holidayKey: 'EID_UL_FITR',
        isCarriedForward: false,
        consumedEntitlements: [`${curHijriNum}_EID_UL_FITR`],
      },
    ],
  };

  const sched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [prevYearRec, curYearRec],
  });

  const prevFitr = sched.cfEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  const curFitr = sched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;

  assert.strictEqual(prevFitr.usedDays, 3, 'Previous Hijri Year must count only its own 3 days');
  assert.strictEqual(prevFitr.remainingDays, 2);
  assert.strictEqual(curFitr.usedDays, 1, 'Current Hijri Year must count only its own 1 day');
  assert.strictEqual(curFitr.remainingDays, 4);
  console.log('✓ TEST 8 PASSED: Previous Hijri Year & Current Hijri Year balances strictly isolated\n');
}

// ============================================================================
// TEST 9: Existing Card Labels & Step 5 Custom Controls Verification
// ============================================================================
console.log('--- TEST 9: Existing Card Labels & Custom Controls Verification ---');
{
  const wizardPath = path.join(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
  const wizardSrc = fs.readFileSync(wizardPath, 'utf-8');

  for (const requiredLabel of [
    'Islamic Holiday Name',
    'Hijri Year',
    'Approved Date',
    'Approved Days',
    'Assigned Days:',
    'Available Days:',
    'Assigned Days',
    'Partially Assigned',
    'Selected ({assignedDays}d)',
    'handleIslamicAssignInputChange',
    'islInputValues',
    'islInputErrors',
  ]) {
    assert.ok(wizardSrc.includes(requiredLabel), `AssignLeaveWizard.tsx must include "${requiredLabel}"`);
  }

  assert.ok(
    !wizardSrc.includes('>\n                            Custom Assign Days\n'),
    'Step 5 Islamic Holiday cards must not retain the old "Custom Assign Days" label'
  );
  assert.ok(
    !wizardSrc.includes('aria-label={`Custom Assign Days for'),
    'Step 5 Islamic Holiday card input aria-label must be updated to Assigned Days'
  );
  assert.ok(!wizardSrc.includes('isAlreadyAssigned'), 'Blanket isAlreadyAssigned block must be removed for partial Islamic re-assignment');
  console.log('✓ TEST 9 PASSED: All existing labels preserved and input label updated to Assigned Days\n');
}

// ============================================================================
// TEST 10: Combined Leave Workflow Integration (Card Leaves + Islamic Holidays)
// ============================================================================
console.log('--- TEST 10: Combined Leave Workflow Integration ---');
{
  const combinedRecord: LeaveRecord = {
    leaveId: 'LV-2026-000030',
    employeeId: mockEmployee.employeeId,
    employeeName: mockEmployee.employeeName,
    farmId: 'Farm-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2027-03-10',
    expectedReturnDate: '2027-03-14',
    totalLeaveDays: 4,
    status: 'Active',
    createdBy: 'Manager',
    createdDate: '2027-03-10',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-001',
        leaveTypeName: 'Annual Leave',
        category: 'Card Leaves',
        days: 2,
        deductedDays: 2,
      },
      {
        leaveTypeId: 'LT-ISL-EID_UL_FITR',
        leaveTypeName: `Eid-ul-Fitr (${curHijriYear})`,
        category: 'Islamic Holidays',
        days: 2,
        deductedDays: 2,
        eventId: `${curHijriNum}_EID_UL_FITR`,
        hijriYear: curHijriYear,
        holidayKey: 'EID_UL_FITR',
        consumedEntitlements: [`${curHijriNum}_EID_UL_FITR`],
      },
    ],
  };

  const alUsage = calculateAuthoritativeLeaveUsage({
    employeeId: mockEmployee.employeeId,
    leaveTypeId: 'LT-001',
    financialYearId: 'FY-2026-27',
    leaveRecords: [combinedRecord],
  });
  assert.strictEqual(alUsage.netUsedDays, 2, 'Annual Leave usage must deduct exactly 2 days');

  const islSched = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: 'FY-2026-27',
    islamicLeaveTypes: islTypes,
    holidayEvents: baseEvents,
    leaveRecords: [combinedRecord],
  });
  const fitr = islSched.currentFyEntitlements.find((e) => e.holidayKey === 'EID_UL_FITR')!;
  assert.strictEqual(fitr.usedDays, 2, 'Eid-ul-Fitr must record exact custom 2 days (not AL days, not full 5)');
  assert.strictEqual(fitr.remainingDays, 3, 'Eid-ul-Fitr must have 3 days remaining');
  console.log('✓ TEST 10 PASSED: Combined leave keeps AL & Custom Islamic Holiday deductions accurate & isolated\n');
}

console.log('================================================================');
console.log('ALL 10 STEP 5 ISLAMIC HOLIDAYS CUSTOM ASSIGNMENT TESTS PASSED!');
console.log('================================================================\n');
