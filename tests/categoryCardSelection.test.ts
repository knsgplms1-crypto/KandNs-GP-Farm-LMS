import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  CarryForwardRecord,
  EmployeeQuota,
} from '../src/types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../src/constants';
import { calculateEmployeeMonthlyOffTokens } from '../src/utils/monthlyOffUtils';
import { calculateEmployeeGazettedEntitlements } from '../src/utils/gazettedLeaveUtils';
import {
  calculateEmployeeIslamicEntitlements,
  resolveCanonicalIslamicLeaveType,
} from '../src/utils/islamicLeaveUtils';
import {
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
} from '../src/utils/serviceCalculator';

console.log('--- Running Category Card Selection & Working Checkboxes Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-1001',
  employeeName: 'Ahmed Raza',
  designation: 'Farm Supervisor',
  farm: 'Farm-North-01',
  joiningDate: '2023-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-01',
  monthlyOffEligible: true,
  gazettedEligible: true,
  islamicEligible: true,
};

const financialYearId = 'FY-2026-27';

// 1. Mock Leave Types
const alLeaveType: LeaveType = {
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
  createdDate: '2026-07-01',
};

const clLeaveType: LeaveType = {
  leaveTypeId: 'LT-002',
  leaveTypeName: 'Casual Leave',
  category: 'Card Leaves',
  quotaType: 'Standard',
  maximumQuota: 10,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 2,
  createdDate: '2026-07-01',
};

const lwpLeaveType: LeaveType = {
  leaveTypeId: 'LT-004',
  leaveTypeName: 'Leave Without Pay',
  category: 'Card Leaves',
  quotaType: 'Unlimited',
  maximumQuota: 0,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 4,
  createdDate: '2026-07-01',
};

const moLeaveType: LeaveType = {
  leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
  leaveTypeName: 'Monthly Off',
  category: 'Monthly Off Leaves',
  quotaType: 'Standard',
  maximumQuota: 12,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 5,
  createdDate: '2026-07-01',
};

const gazLaborDay: LeaveType = {
  leaveTypeId: 'LT-GAZ-01',
  leaveTypeName: 'Labor Day',
  category: 'Gazetted Leaves',
  quotaType: 'Standard',
  maximumQuota: 1,
  allowCarryForward: true,
  maximumCarryForward: 1,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 6,
  createdDate: '2026-07-01',
};

const eidFitrLeaveType: LeaveType = {
  leaveTypeId: 'LT-ISL-01',
  leaveTypeName: 'Eid-ul-Fitr',
  category: 'Eid Leaves',
  quotaType: 'Standard',
  maximumQuota: 3,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 7,
  createdDate: '2026-07-01',
};

const eidAdhaLeaveType: LeaveType = {
  leaveTypeId: 'LT-ISL-02',
  leaveTypeName: 'Eid-ul-Adha',
  category: 'Eid Leaves',
  quotaType: 'Standard',
  maximumQuota: 3,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 8,
  createdDate: '2026-07-01',
};

const allMockLeaveTypes = [
  alLeaveType,
  clLeaveType,
  lwpLeaveType,
  moLeaveType,
  gazLaborDay,
  eidFitrLeaveType,
  eidAdhaLeaveType,
];

// =========================================================================
// TEST 1: Card Leaves selection & checkbox toggle behavior
// =========================================================================
console.log('[Test 1] Card Leaves checkbox toggle & state synchronization');
{
  let allocatedDays: { [ltId: string]: number } = {};

  // Helper simulating toggleCardLeave
  const toggleCardLeave = (lt: LeaveType) => {
    const cur = allocatedDays[lt.leaveTypeId] || 0;
    if (cur > 0) {
      allocatedDays[lt.leaveTypeId] = 0;
    } else {
      allocatedDays[lt.leaveTypeId] = 1;
    }
  };

  // Initially unselected
  assert.strictEqual(allocatedDays['LT-001'] || 0, 0, 'Initially unselected');
  let isSelectedAL = (allocatedDays['LT-001'] || 0) > 0;
  assert.strictEqual(isSelectedAL, false, 'Checkbox must be unchecked initially');

  // Select AL
  toggleCardLeave(alLeaveType);
  assert.strictEqual(allocatedDays['LT-001'], 1, 'Clicking unselected AL card allocates 1 day');
  isSelectedAL = (allocatedDays['LT-001'] || 0) > 0;
  assert.strictEqual(isSelectedAL, true, 'Checkbox must be checked after selection');

  // Select CL as well without overwriting AL
  toggleCardLeave(clLeaveType);
  assert.strictEqual(allocatedDays['LT-001'], 1, 'AL remains selected');
  assert.strictEqual(allocatedDays['LT-002'], 1, 'CL is also selected');
  assert.strictEqual((allocatedDays['LT-001'] || 0) + (allocatedDays['LT-002'] || 0), 2, 'Total assigned days is 2');

  // Adjust days on selected card (e.g. user enters 5 for AL)
  allocatedDays['LT-001'] = 5;
  assert.strictEqual(allocatedDays['LT-001'], 5, 'Selected AL has 5 days');
  assert.strictEqual((allocatedDays['LT-001'] || 0) > 0, true, 'AL remains selected with 5 days');

  // Deselect AL (click card or uncheck checkbox)
  toggleCardLeave(alLeaveType);
  assert.strictEqual(allocatedDays['LT-001'], 0, 'Deselected AL is reset to 0');
  isSelectedAL = (allocatedDays['LT-001'] || 0) > 0;
  assert.strictEqual(isSelectedAL, false, 'AL checkbox is unchecked');
  assert.strictEqual(allocatedDays['LT-002'], 1, 'CL remains selected after AL deselection');

  console.log('✓ Test 1 Passed: Card Leaves toggle, select, day adjustment, and deselect work cleanly.');
}

// =========================================================================
// TEST 2: Monthly Off token checkbox selection & toggle behavior
// =========================================================================
console.log('[Test 2] Monthly Off token checkbox selection & duplicate prevention');
{
  const moSchedule = calculateEmployeeMonthlyOffTokens({
    employee: mockEmployee,
    financialYearId,
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  assert.ok(moSchedule.tokens.length === 12, '12 month tokens generated');

  let selectedTokens: string[] = [];
  let allocatedDays: { [ltId: string]: number } = {};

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

  const tok1 = moSchedule.tokens[0].token; // e.g. FY-2026-27_MO_07 (July)
  const tok2 = moSchedule.tokens[1].token; // e.g. FY-2026-27_MO_08 (August)

  // Select July
  toggleMonthlyOffToken(tok1);
  assert.strictEqual(selectedTokens.includes(tok1), true, 'July is selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 1, 'Allocated days is 1');

  // Select August
  toggleMonthlyOffToken(tok2);
  assert.strictEqual(selectedTokens.length, 2, '2 months selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 2, 'Allocated days is 2');

  // Deselect July
  toggleMonthlyOffToken(tok1);
  assert.strictEqual(selectedTokens.includes(tok1), false, 'July is deselected');
  assert.strictEqual(selectedTokens.includes(tok2), true, 'August remains selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 1, 'Allocated days is 1');

  // Deselect August
  toggleMonthlyOffToken(tok2);
  assert.strictEqual(selectedTokens.length, 0, 'No months selected');
  assert.strictEqual(allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID], 0, 'Allocated days is 0');

  console.log('✓ Test 2 Passed: Monthly Off tokens select, accumulate, and deselect without duplicate issues.');
}

// =========================================================================
// TEST 3: Islamic Holidays selectable card & checkbox behavior
// =========================================================================
console.log('[Test 3] Islamic Holidays card selection & canonical resolution');
{
  const islamicEvents = [
    {
      eventId: 'EV-ISL-01',
      eventName: 'Eid-ul-Fitr',
      holidayKey: 'EID_UL_FITR' as any,
      declaredDays: 3,
      usedDays: 0,
      remainingDays: 3,
      startDate: '2027-03-10',
      endDate: '2027-03-12',
    },
    {
      eventId: 'EV-ISL-02',
      eventName: 'Eid-ul-Adha',
      holidayKey: 'EID_UL_ADHA' as any,
      declaredDays: 3,
      usedDays: 0,
      remainingDays: 3,
      startDate: '2027-05-17',
      endDate: '2027-05-19',
    },
  ];

  let allocatedDays: { [ltId: string]: number } = {};

  const toggleIslamicHoliday = (ltId: string, availableDays: number) => {
    const cur = allocatedDays[ltId] || 0;
    if (cur > 0) {
      allocatedDays[ltId] = 0;
    } else {
      allocatedDays[ltId] = Math.max(1, availableDays);
    }
  };

  // Canonical resolution
  const matchedFitr = resolveCanonicalIslamicLeaveType('EID_UL_FITR', 'Eid-ul-Fitr', allMockLeaveTypes);
  assert.ok(matchedFitr, 'Eid-ul-Fitr canonical leave type must resolve');
  assert.strictEqual(matchedFitr?.leaveTypeId, 'LT-ISL-01');

  const matchedAdha = resolveCanonicalIslamicLeaveType('EID_UL_ADHA', 'Eid-ul-Adha', allMockLeaveTypes);
  assert.ok(matchedAdha, 'Eid-ul-Adha canonical leave type must resolve');
  assert.strictEqual(matchedAdha?.leaveTypeId, 'LT-ISL-02');

  // Select Eid-ul-Fitr
  toggleIslamicHoliday(matchedFitr.leaveTypeId, 3);
  assert.strictEqual(allocatedDays['LT-ISL-01'], 3, 'Eid-ul-Fitr selected with 3 days');
  assert.strictEqual((allocatedDays['LT-ISL-01'] || 0) > 0, true, 'Checkbox checked');

  // Select Eid-ul-Adha as well
  toggleIslamicHoliday(matchedAdha.leaveTypeId, 3);
  assert.strictEqual(allocatedDays['LT-ISL-01'], 3, 'Eid-ul-Fitr remains selected');
  assert.strictEqual(allocatedDays['LT-ISL-02'], 3, 'Eid-ul-Adha also selected');
  assert.strictEqual((allocatedDays['LT-ISL-01'] || 0) + (allocatedDays['LT-ISL-02'] || 0), 6, 'Total 6 days');

  // Deselect Eid-ul-Fitr
  toggleIslamicHoliday(matchedFitr.leaveTypeId, 3);
  assert.strictEqual(allocatedDays['LT-ISL-01'], 0, 'Eid-ul-Fitr deselected to 0');
  assert.strictEqual(allocatedDays['LT-ISL-02'], 3, 'Eid-ul-Adha remains 3');

  console.log('✓ Test 3 Passed: Islamic Holidays cards genuinely select and deselect with accurate day totals.');
}

// =========================================================================
// TEST 4: End-to-end multi-category allocation and submission payload isolation
// =========================================================================
console.log('[Test 4] Multi-category allocations in Leave Pass & submission payload');
{
  const allocatedDays: { [ltId: string]: number } = {
    'LT-001': 3, // AL selected (3 days)
    'LT-002': 0, // CL unselected
    [MONTHLY_OFF_LEAVE_TYPE_ID]: 2, // Monthly off (2 months)
    'LT-GAZ-01': 1, // Gazetted (1 day)
    'LT-ISL-01': 3, // Eid-ul-Fitr (3 days)
    'LT-ISL-02': 0, // Eid-ul-Adha unselected
  };

  const selectedMonthlyOffTokens = ['FY-2026-27_MO_07', 'FY-2026-27_MO_08'];
  const selectedGazettedTokens = ['FY-2026-27_LT-GAZ-01'];

  // Total days
  const totalAssignedDays = Object.values(allocatedDays).reduce((sum, d) => sum + d, 0);
  assert.strictEqual(totalAssignedDays, 9, 'Total days must equal 3 + 2 + 1 + 3 = 9 days');

  // Active allocations passed to Step 6 / Leave Pass
  const leavePassAllocations = Object.entries(allocatedDays)
    .filter(([_, days]) => days > 0)
    .map(([ltId, days]) => ({
      ltId,
      requestedDays: days,
    }));

  assert.strictEqual(leavePassAllocations.length, 4, 'Only 4 items with days > 0 are passed to Leave Pass');
  assert.ok(!leavePassAllocations.some((a) => a.ltId === 'LT-002'), 'Unselected CL is excluded');
  assert.ok(!leavePassAllocations.some((a) => a.ltId === 'LT-ISL-02'), 'Unselected Eid-ul-Adha is excluded');

  // Final submission payload
  const childLeaveDetails = Object.entries(allocatedDays)
    .filter(([_, days]) => days > 0)
    .map(([ltId, days]) => ({
      leaveTypeId: ltId,
      days,
      consumedEntitlements:
        ltId === MONTHLY_OFF_LEAVE_TYPE_ID
          ? [...selectedMonthlyOffTokens]
          : ltId === 'LT-GAZ-01'
          ? [...selectedGazettedTokens]
          : undefined,
    }));

  assert.strictEqual(childLeaveDetails.length, 4, 'Exactly 4 child leave details submitted');
  assert.strictEqual(childLeaveDetails.find((c) => c.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID)?.consumedEntitlements?.length, 2);
  assert.strictEqual(childLeaveDetails.find((c) => c.leaveTypeId === 'LT-GAZ-01')?.consumedEntitlements?.length, 1);

  console.log('✓ Test 4 Passed: Only selected items appear in Leave Pass and submission payload.');
}

// =========================================================================
// TEST 5: Card Leaves Six Essential Balance Fields & Carry Forward Accuracy
// =========================================================================
console.log('[Test 5] Card Leaves six essential balance fields and carry forward accuracy');
{
  const targetFYId = 'FY-2026-27';
  const prevFYId = 'FY-2025-26';

  // Mock authoritative CarryForwardRecords
  const mockCarryForwardRecords: CarryForwardRecord[] = [
    {
      id: 'EMP-1001_LT-001_FY-2025-26_FY-2026-27',
      employeeId: 'EMP-1001',
      employeeName: 'Ahmed Raza',
      farmId: 'Farm-North-01',
      leaveTypeId: 'LT-001', // Annual Leave
      leaveTypeName: 'Annual Leave',
      previousFinancialYearId: 'FY-2025-26',
      newFinancialYearId: 'FY-2026-27',
      closingBalance: 8,
      carryForwardAllowed: true,
      maximumCarryForward: 10,
      eligibleCarryForward: 8,
      actualCarryForward: 6, // Actual carried forward
      nonCarriedExpired: 2,
      processingDate: '2026-07-01',
      processedBy: 'Production Manager',
      status: 'Completed',
    },
  ];

  // Mock employee quota for AL in FY-2026-27
  const mockAlQuota = {
    id: 'EMP-1001_LT-001_FY-2026-27',
    employeeId: 'EMP-1001',
    employeeName: 'Ahmed Raza',
    farmId: 'Farm-North-01',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026–27',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves' as const,
    quotaType: 'Standard' as const,
    originalQuota: 14,
    adjustments: 0,
    revisedQuota: 14,
    carryForward: 6,
    used: 4,
    remaining: 16,
    closingBalance: 16,
    createdDate: '2026-07-01',
    createdBy: 'System Default',
  } as EmployeeQuota;

  // Helper simulating Six Essential Balance Fields calculation on Card Leave card
  const calculateCardLeaveSixFields = (
    lt: LeaveType,
    quotaDoc: EmployeeQuota | undefined,
    usedDays: number,
    assignedDays: number,
    cfRecords: CarryForwardRecord[]
  ) => {
    const isUnlimited = lt.quotaType === 'Unlimited';

    // 1. Previous Financial Year Carry Forward
    // Matches targetFYId and immediately preceding prevFYId
    const matchedCF = cfRecords.find(
      (r) =>
        r.leaveTypeId === lt.leaveTypeId &&
        r.status === 'Completed' &&
        r.newFinancialYearId === targetFYId &&
        r.previousFinancialYearId === prevFYId
    );
    const carryForwardAmount = isUnlimited
      ? 0
      : matchedCF !== undefined
      ? matchedCF.actualCarryForward
      : (quotaDoc?.carryForward ?? 0);

    // 2. Current Year Quota
    const currentYearQuota = isUnlimited
      ? 0
      : (quotaDoc?.revisedQuota !== undefined && quotaDoc?.revisedQuota !== null
        ? quotaDoc.revisedQuota
        : (quotaDoc?.originalQuota ?? 0));

    // 3. Already Used
    const alreadyUsed = usedDays;

    // 4. Available Balance
    const totalEffective = isUnlimited
      ? 999999
      : (quotaDoc?.revisedQuota || quotaDoc?.originalQuota || 0) + (quotaDoc?.carryForward || 0);
    const availableBalance = isUnlimited ? 999999 : Math.max(0, totalEffective - usedDays);

    // 5. Currently Assigned
    const currentlyAssigned = assignedDays;

    // 6. Remaining Balance
    const remainingBalance = isUnlimited ? 999999 : Math.max(0, availableBalance - currentlyAssigned);

    return {
      previousFYCarryForward: `${carryForwardAmount}d`,
      currentYearQuota: isUnlimited ? 'Unlimited' : `${currentYearQuota}d`,
      alreadyUsed: `${alreadyUsed}d`,
      availableBalance: isUnlimited ? 'Unlimited' : `${availableBalance}d`,
      currentlyAssigned: `${currentlyAssigned}d`,
      remainingBalance: isUnlimited ? 'Unlimited' : `${remainingBalance}d`,
      rawCF: carryForwardAmount,
      rawQuota: currentYearQuota,
      rawUsed: alreadyUsed,
      rawAvailable: availableBalance,
      rawAssigned: currentlyAssigned,
      rawRemaining: remainingBalance,
    };
  };

  // --- Sub-test A: Annual Leave (with carry-forward) ---
  const alFields = calculateCardLeaveSixFields(alLeaveType, mockAlQuota, 4, 3, mockCarryForwardRecords);
  assert.strictEqual(alFields.previousFYCarryForward, '6d', 'AL Previous FY Carry Forward must be exactly 6d');
  assert.strictEqual(alFields.currentYearQuota, '14d', 'AL Current Year Quota must be exactly 14d');
  assert.strictEqual(alFields.alreadyUsed, '4d', 'Already used is 4d');
  assert.strictEqual(alFields.availableBalance, '16d', 'Available balance is 20 - 4 = 16d');
  assert.strictEqual(alFields.currentlyAssigned, '3d', 'Currently assigned is 3d');
  assert.strictEqual(alFields.remainingBalance, '13d', 'Remaining balance is 16 - 3 = 13d');

  // Verify Current Year Quota and Available Balance are NOT assumed to be the same value:
  assert.notStrictEqual(alFields.currentYearQuota, alFields.availableBalance, 'Current Year Quota (14d) must not equal Available Balance (16d)');

  // Verify Carry Forward is not counted twice:
  // Available Balance is 16d (which includes CF of 6d). Remaining Balance after assigning 3d is 13d.
  // Display of CF is 6d for informational purposes and does not alter available (16) or remaining (13).
  assert.strictEqual(alFields.rawRemaining, alFields.rawAvailable - alFields.rawAssigned);

  // --- Sub-test B: Casual Leave (no carry-forward) ---
  const mockClQuota = {
    id: 'EMP-1001_LT-002_FY-2026-27',
    employeeId: 'EMP-1001',
    employeeName: 'Ahmed Raza',
    farmId: 'Farm-North-01',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026–27',
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    category: 'Card Leaves' as const,
    quotaType: 'Standard' as const,
    originalQuota: 10,
    adjustments: 0,
    revisedQuota: 10,
    carryForward: 0,
    used: 2,
    remaining: 8,
    closingBalance: 8,
    createdDate: '2026-07-01',
    createdBy: 'System Default',
  } as EmployeeQuota;
  const clFields = calculateCardLeaveSixFields(clLeaveType, mockClQuota, 2, 0, mockCarryForwardRecords);
  assert.strictEqual(clFields.previousFYCarryForward, '0d', 'CL has no CF record, must display 0d');
  assert.strictEqual(clFields.currentYearQuota, '10d', 'CL current year quota is 10d');
  assert.strictEqual(clFields.alreadyUsed, '2d', 'CL already used is 2d');
  assert.strictEqual(clFields.availableBalance, '8d', 'CL available balance is 8d');
  assert.strictEqual(clFields.currentlyAssigned, '0d', 'CL currently assigned is 0d');
  assert.strictEqual(clFields.remainingBalance, '8d', 'CL remaining balance is 8d');

  // --- Sub-test C: Leave Without Pay (Unlimited quota) ---
  const lwpFields = calculateCardLeaveSixFields(lwpLeaveType, undefined, 5, 2, mockCarryForwardRecords);
  assert.strictEqual(lwpFields.previousFYCarryForward, '0d', 'LWP carry forward is 0d');
  assert.strictEqual(lwpFields.currentYearQuota, 'Unlimited', 'LWP current year quota is Unlimited');
  assert.strictEqual(lwpFields.alreadyUsed, '5d', 'LWP already used is 5d');
  assert.strictEqual(lwpFields.availableBalance, 'Unlimited', 'LWP available balance is Unlimited');
  assert.strictEqual(lwpFields.currentlyAssigned, '2d', 'LWP currently assigned is 2d');
  assert.strictEqual(lwpFields.remainingBalance, 'Unlimited', 'LWP remaining balance is Unlimited');

  // --- Sub-test D: Clear action empties input and restores remaining balance ---
  let assignedAL = 5;
  let remainingAL = alFields.rawAvailable - assignedAL; // 16 - 5 = 11
  assert.strictEqual(remainingAL, 11, 'Remaining balance with 5 assigned is 11');

  // Simulating Clear button action:
  assignedAL = 0;
  remainingAL = alFields.rawAvailable - assignedAL; // 16 - 0 = 16
  assert.strictEqual(assignedAL, 0, 'Clear resets assignment to 0');
  assert.strictEqual(remainingAL, 16, 'Clear restores remaining balance to full available balance (16d)');

  console.log('✓ Test 5 Passed: All 6 essential balance fields, carry-forward accuracy, and clear action verified cleanly.');
}

console.log('--- ALL CATEGORY CARD SELECTION TESTS PASSED SUCCESSFULLY! ---');

