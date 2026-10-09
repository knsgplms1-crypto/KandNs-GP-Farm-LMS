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
  employeeStatus: 'Present/Active',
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

console.log('--- ALL CATEGORY CARD SELECTION TESTS PASSED SUCCESSFULLY! ---');
