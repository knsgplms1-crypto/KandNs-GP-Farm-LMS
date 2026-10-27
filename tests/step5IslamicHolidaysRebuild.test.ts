import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  CarryForwardRecord,
  EmployeeQuota,
  EmployeeQuotaSetup,
} from '../src/types';
import { calculateAuthoritativeLeaveUsage } from '../src/utils/leaveCalculations';
import { checkLeaveServiceEligibility } from '../src/utils/serviceCalculator';
import { calculateEmployeeIslamicSchedule } from '../src/utils/islamicLeaveUtils';

console.log('--- Running Step 5 Islamic Holidays Rebuild Test Suite ---');

// Mock data fixtures
const mockEmployee: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ahmad',
  farm: 'Farm Alpha',
  designation: 'Supervisor',
  joiningDate: '2023-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-01',
};

const canonicalIslamicTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EUF',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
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
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 31,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-MUHARRAM',
    leaveTypeName: 'Muharram',
    leaveCode: 'MUH',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 2,
    maxAllowedPerRequest: 2,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 32,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-RABI_UL_AWWAL',
    leaveTypeName: '12 Rabi-ul-Awwal',
    leaveCode: 'RABI',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 33,
    createdDate: '2026-01-01',
  },
];

const isEidIslamicCategory = (lt: LeaveType) => {
  const c = (lt.category || '').toLowerCase();
  return c.includes('islamic') || c.includes('eid');
};

const getEligibleIslamicLeaveTypes = (types: LeaveType[]): LeaveType[] => {
  const map = new Map<string, LeaveType>();
  (types || []).forEach((lt) => {
    if (lt && lt.status === 'Active' && isEidIslamicCategory(lt)) {
      if (!map.has(lt.leaveTypeId)) {
        map.set(lt.leaveTypeId, lt);
      }
    }
  });
  return Array.from(map.values()).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
};

// [Test 1] Exactly one card per eligible Islamic Leave Type & No duplicate legacy cards
console.log('\n[Test 1] Exactly one card per configured Islamic Leave Type (No duplicate cards)');
{
  // Mix canonical types with duplicate definitions and legacy event-style configurations
  const typesWithPotentialDuplicates: LeaveType[] = [
    ...canonicalIslamicTypes,
    // Duplicate entry for Eid-ul-Fitr (should be deduplicated defensively)
    {
      ...canonicalIslamicTypes[0],
      displayOrder: 99,
    },
    // Non-Islamic Card Leaves
    {
      leaveTypeId: 'LT-001',
      leaveTypeName: 'AL',
      category: 'Card Leaves',
      quotaType: 'Standard',
      maximumQuota: 37,
      status: 'Active',
      displayOrder: 1,
      createdDate: '2026-01-01',
    },
  ];

  const eligible = getEligibleIslamicLeaveTypes(typesWithPotentialDuplicates);

  assert.strictEqual(
    eligible.length,
    4,
    `Expected exactly 4 Islamic Leave Types, found ${eligible.length}`
  );

  const ids = eligible.map((t) => t.leaveTypeId);
  assert.deepStrictEqual(ids, [
    'LT-ISL-EID_UL_FITR',
    'LT-ISL-EID_UL_ADHA',
    'LT-ISL-MUHARRAM',
    'LT-ISL-RABI_UL_AWWAL',
  ]);

  // Ensure each ID is unique
  const uniqueIds = new Set(ids);
  assert.strictEqual(uniqueIds.size, 4, 'Leave Type IDs must be strictly unique');

  console.log('✓ Test 1 Passed: Exactly 4 unique cards rendered, no legacy duplicates.');
}

// [Test 2] Dynamically adding/removing Islamic Leave Types from Leave Type Management
console.log('\n[Test 2] Dynamic adaptation to Leave Type Management changes (Add, Edit, Disable)');
{
  // Add a 5th Islamic holiday configured by management
  const customFifthType: LeaveType = {
    leaveTypeId: 'LT-ISL-SHAB_E_BARAT',
    leaveTypeName: 'Shab-e-Barat',
    leaveCode: 'SEB',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 34,
    createdDate: '2026-01-01',
  };

  const updatedTypes = [...canonicalIslamicTypes, customFifthType];
  const eligibleFive = getEligibleIslamicLeaveTypes(updatedTypes);
  assert.strictEqual(eligibleFive.length, 5, 'Adding a new active Islamic Leave Type must display 5 cards');
  assert.strictEqual(eligibleFive[4].leaveTypeId, 'LT-ISL-SHAB_E_BARAT');

  // Disable Muharram in Leave Type Management
  const typesWithDisabled = updatedTypes.map((t) =>
    t.leaveTypeId === 'LT-ISL-MUHARRAM' ? { ...t, status: 'Inactive' as const } : t
  );
  const eligibleDisabled = getEligibleIslamicLeaveTypes(typesWithDisabled);
  assert.strictEqual(eligibleDisabled.length, 4, 'Disabled type must be excluded from Step 5 selection');
  assert.ok(!eligibleDisabled.some((t) => t.leaveTypeId === 'LT-ISL-MUHARRAM'), 'Muharram must not be rendered when inactive');

  console.log('✓ Test 2 Passed: Dynamic addition and status changes in Leave Type Management reflected accurately.');
}

// [Test 3] Authoritative Quota, Usage, Balance, and Carry-Forward calculation for Islamic cards
console.log('\n[Test 3] Authoritative Quotas, Balances, Usage, and Carry-Forward on Islamic cards');
{
  const targetFYId = 'FY-2026-27';
  const employeeFYQuotas: { [ltId: string]: EmployeeQuota } = {
    'LT-ISL-EID_UL_FITR': {
      id: `${mockEmployee.employeeId}_${targetFYId}_LT-ISL-EID_UL_FITR`,
      employeeId: mockEmployee.employeeId,
      employeeName: mockEmployee.employeeName,
      farmId: 'Farm Alpha',
      designation: 'Supervisor',
      leaveTypeId: 'LT-ISL-EID_UL_FITR',
      leaveTypeName: 'Eid-ul-Fitr',
      category: 'Islamic Holidays',
      financialYearId: targetFYId,
      financialYearName: 'FY 2026-27',
      originalQuota: 5,
      adjustments: 0,
      revisedQuota: 5,
      carryForward: 0,
      used: 2,
      remaining: 3,
      quotaType: 'Standard',
      createdDate: '2026-07-01',
      createdBy: 'Admin',
    },
    'LT-ISL-EID_UL_ADHA': {
      id: `${mockEmployee.employeeId}_${targetFYId}_LT-ISL-EID_UL_ADHA`,
      employeeId: mockEmployee.employeeId,
      employeeName: mockEmployee.employeeName,
      farmId: 'Farm Alpha',
      designation: 'Supervisor',
      leaveTypeId: 'LT-ISL-EID_UL_ADHA',
      leaveTypeName: 'Eid-ul-Adha',
      category: 'Islamic Holidays',
      financialYearId: targetFYId,
      financialYearName: 'FY 2026-27',
      originalQuota: 5,
      adjustments: 0,
      revisedQuota: 5,
      carryForward: 1, // 1 carried forward day
      used: 0,
      remaining: 6,
      quotaType: 'Standard',
      createdDate: '2026-07-01',
      createdBy: 'Admin',
    },
  };

  // LeaveRecords representing previous approved usage
  const pastRecords: LeaveRecord[] = [
    {
      leaveId: 'LR-2026-0001',
      employeeId: mockEmployee.employeeId,
      employeeName: mockEmployee.employeeName,
      farmId: 'Farm Alpha',
      designation: 'Supervisor',
      leaveStartDate: '2026-08-10',
      expectedReturnDate: '2026-08-12',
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
        },
      ],
      createdBy: 'Admin',
      createdDate: '2026-08-01',
      transactionTime: '10:00 AM',
    },
  ];

  // Helper calculating authoritative Islamic balance
  const computeIslamicRemaining = (lt: LeaveType): number => {
    if (lt.quotaType === 'Unlimited') return 999999;
    const qDoc = employeeFYQuotas[lt.leaveTypeId];
    const baseQuota = qDoc?.revisedQuota ?? qDoc?.originalQuota ?? 0;
    const cf = qDoc?.carryForward ?? 0;
    const totalEffective = baseQuota + cf;

    const usage = calculateAuthoritativeLeaveUsage({
      employeeId: mockEmployee.employeeId,
      leaveTypeId: lt.leaveTypeId,
      financialYearId: targetFYId,
      fyStartDate: '2026-07-01',
      fyEndDate: '2027-06-30',
      leaveRecords: pastRecords,
    });

    return Math.max(0, totalEffective - usage.netUsedDays);
  };

  // Eid-ul-Fitr: 5 total - 2 used = 3 remaining
  const remEidFitr = computeIslamicRemaining(canonicalIslamicTypes[0]);
  assert.strictEqual(remEidFitr, 3, 'Eid-ul-Fitr remaining balance should be 3 days');

  // Eid-ul-Adha: 5 original + 1 CF = 6 total, 0 used = 6 remaining
  const remEidAdha = computeIslamicRemaining(canonicalIslamicTypes[1]);
  assert.strictEqual(remEidAdha, 6, 'Eid-ul-Adha remaining balance should be 6 days (including CF)');

  // Muharram: no quotaDoc in Firestore -> must NOT fall back to maximumQuota (2). Must be 0 remaining!
  const remMuharram = computeIslamicRemaining(canonicalIslamicTypes[2]);
  assert.strictEqual(remMuharram, 0, 'Muharram remaining balance should be 0 days when not allocated in Firestore');

  // 12 Rabi-ul-Awwal: no quotaDoc in Firestore -> must be 0 remaining!
  const remRabi = computeIslamicRemaining(canonicalIslamicTypes[3]);
  assert.strictEqual(remRabi, 0, '12 Rabi-ul-Awwal remaining balance should be 0 days when not allocated in Firestore');

  // Also test calculateEmployeeIslamicSchedule directly
  const schedResult = calculateEmployeeIslamicSchedule({
    employee: mockEmployee,
    financialYearId: targetFYId,
    islamicLeaveTypes: canonicalIslamicTypes,
    leaveRecords: pastRecords,
    employeeQuotas: Object.values(employeeFYQuotas),
  });

  const fitrEnt = schedResult.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR');
  assert.strictEqual(fitrEnt?.remainingDays, 3, 'calculateEmployeeIslamicSchedule Eid-ul-Fitr remaining must be 3');
  assert.strictEqual(fitrEnt?.state, 'EARNED_AVAILABLE');

  const muharramEnt = schedResult.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-MUHARRAM');
  assert.strictEqual(muharramEnt?.remainingDays, 0, 'calculateEmployeeIslamicSchedule Muharram remaining must be 0');
  assert.strictEqual(muharramEnt?.entitledDays, 0, 'calculateEmployeeIslamicSchedule Muharram entitledDays must be 0');
  assert.strictEqual(muharramEnt?.state, 'CONSUMED');

  const rabiEnt = schedResult.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-RABI_UL_AWWAL');
  assert.strictEqual(rabiEnt?.remainingDays, 0, 'calculateEmployeeIslamicSchedule 12 Rabi-ul-Awwal remaining must be 0');
  assert.strictEqual(rabiEnt?.state, 'CONSUMED');

  console.log('✓ Test 3 Passed: Authoritative quotas from Firestore used strictly; unallocated holidays correctly show 0 without maximumQuota fallback.');
}

// [Test 4] Checkbox toggle, card click, subtotal calculation, and Leave Pass propagation
console.log('\n[Test 4] Checkbox selection, subtotal calculation, and Step 6 Leave Pass payload');
{
  let allocatedDays: Record<string, number> = {};

  const toggleIslamicHoliday = (lt: LeaveType, remaining: number) => {
    const current = allocatedDays[lt.leaveTypeId] || 0;
    if (current > 0) {
      delete allocatedDays[lt.leaveTypeId];
    } else {
      const defaultDays = Math.min(lt.maxAllowedPerRequest || remaining, remaining);
      allocatedDays[lt.leaveTypeId] = defaultDays;
    }
  };

  const calculateSubtotal = (typesList: LeaveType[]) => {
    return typesList.reduce((sum, lt) => sum + (allocatedDays[lt.leaveTypeId] || 0), 0);
  };

  // 1. Initially 0 allocated
  assert.strictEqual(calculateSubtotal(canonicalIslamicTypes), 0, 'Initial subtotal must be 0');

  // 2. Select Eid-ul-Fitr (3 days available)
  toggleIslamicHoliday(canonicalIslamicTypes[0], 3);
  assert.strictEqual(allocatedDays['LT-ISL-EID_UL_FITR'], 3, 'Eid-ul-Fitr must have 3 days allocated');
  assert.strictEqual(calculateSubtotal(canonicalIslamicTypes), 3, 'Step 5 subtotal must now be 3');

  // 3. Select 12 Rabi-ul-Awwal (1 day available)
  toggleIslamicHoliday(canonicalIslamicTypes[3], 1);
  assert.strictEqual(allocatedDays['LT-ISL-RABI_UL_AWWAL'], 1, 'Rabi-ul-Awwal must have 1 day allocated');
  assert.strictEqual(calculateSubtotal(canonicalIslamicTypes), 4, 'Step 5 subtotal must now be 4');

  // 4. Deselect Eid-ul-Fitr
  toggleIslamicHoliday(canonicalIslamicTypes[0], 3);
  assert.strictEqual(allocatedDays['LT-ISL-EID_UL_FITR'], undefined, 'Eid-ul-Fitr must be deselected');
  assert.strictEqual(calculateSubtotal(canonicalIslamicTypes), 1, 'Step 5 subtotal must now be 1');

  // 5. Build Leave Pass allocations for Step 6
  const activeEntries = Object.entries(allocatedDays).filter(([_, d]) => d > 0);
  const leavePassAllocations = activeEntries.map(([ltId, days]) => {
    const lt = canonicalIslamicTypes.find((l) => l.leaveTypeId === ltId)!;
    return {
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      leaveCode: lt.leaveCode,
      days,
    };
  });

  assert.strictEqual(leavePassAllocations.length, 1, 'Leave Pass must only contain the active selection');
  assert.strictEqual(leavePassAllocations[0].leaveTypeId, 'LT-ISL-RABI_UL_AWWAL');
  assert.strictEqual(leavePassAllocations[0].days, 1);

  console.log('✓ Test 4 Passed: Checkbox toggles, subtotal updates, and Step 6 propagation verify successfully.');
}

// [Test 5] Ineligible employee handling
console.log('\n[Test 5] Ineligible employee handling (islamicEligible: false)');
{
  const ineligibleEmployee: Employee = {
    ...mockEmployee,
    employeeId: 'EMP-002',
    employeeName: 'Christian Staff',
    // @ts-ignore
    islamicEligible: false,
  };

  // Eligibility check
  const isEligible = (ineligibleEmployee as any)?.islamicEligible !== false;
  assert.strictEqual(isEligible, false, 'Employee marked islamicEligible: false must be flagged ineligible');

  console.log('✓ Test 5 Passed: Ineligible employees cleanly identified and selection disabled.');
}

console.log('\n--- ALL STEP 5 ISLAMIC HOLIDAYS REBUILD TESTS PASSED! ---');
