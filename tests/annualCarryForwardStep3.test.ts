import {
  buildCarryForwardExecutionPlan,
  calculateEligibleCarryForward,
  calculateSourceClosingBalance,
  SCENARIO_1_SUCCESS_MESSAGE,
  SCENARIO_2_SUCCESS_MESSAGE,
  checkAnnualLeaveCarryForwardEligibility,
  isEmployeeEligibleForAnnualLeaveCarryForward,
} from '../src/utils/carryForwardUtils';
import {
  reconcileEmployeeQuotasList,
  calculateAuthoritativeLeaveBalance,
} from '../src/utils/leaveCalculations';
import { hasEmployeePendingCarryForward } from '../src/components/quota/CarryForwardTab';
import { calculateEmployeeServiceDays } from '../src/utils/serviceCalculator';
import {
  CarryForwardRecord,
  Employee,
  EmployeeQuota,
  EmployeeQuotaSetup,
  FinancialYear,
  LeaveType,
  UserProfile,
} from '../src/types';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`✓ PASSED: ${testName}`);
    passed++;
  } else {
    console.error(`✗ FAILED: ${testName}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function assertThrows(fn: () => void, expectedFragment: string, testName: string) {
  try {
    fn();
    console.error(`✗ FAILED: ${testName} — Expected error containing "${expectedFragment}", but succeeded.`);
    failed++;
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (msg.toLowerCase().includes(expectedFragment.toLowerCase())) {
      console.log(`✓ PASSED: ${testName} (Blocked: ${msg})`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName} — Expected "${expectedFragment}", got "${msg}"`);
      failed++;
    }
  }
}

const sourceFY: FinancialYear = {
  id: 'FY-2025-26',
  yearName: 'FY 2025–26',
  startDate: '2025-07-01',
  endDate: '2026-06-30',
  status: 'Closed',
  closedDate: '2026-06-30T23:59:59.000Z',
  createdBy: 'System',
  createdDate: '2025-07-01T00:00:00.000Z',
};

const targetFY: FinancialYear = {
  id: 'FY-2026-27',
  yearName: 'FY 2026–27',
  startDate: '2026-07-01',
  endDate: '2027-06-30',
  status: 'Current',
  createdBy: 'System',
  createdDate: '2026-07-01T00:00:00.000Z',
};

const makeLeaveTypes = (overrides?: Partial<Record<string, Partial<LeaveType>>>): LeaveType[] => [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'AL',
    leaveCode: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 26,
    allowCarryForward: true,
    maximumCarryForward: 11,
    minimumServiceDays: 365,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2025-07-01',
    ...(overrides?.['LT-001'] || {}),
  },
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'CL',
    leaveCode: 'CL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 10,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 2,
    createdDate: '2025-07-01',
    ...(overrides?.['LT-002'] || {}),
  },
  {
    leaveTypeId: 'LT-003',
    leaveTypeName: 'SL',
    leaveCode: 'SL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 8,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 3,
    createdDate: '2025-07-01',
    ...(overrides?.['LT-003'] || {}),
  },
  {
    leaveTypeId: 'LT-004',
    leaveTypeName: 'LWP',
    leaveCode: 'LWP',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    maximumQuota: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    status: 'Active',
    displayOrder: 4,
    createdDate: '2025-07-01',
    ...(overrides?.['LT-004'] || {}),
  },
  {
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 12,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 30,
    status: 'Active',
    displayOrder: 5,
    createdDate: '2025-07-01',
  },
];

const baseEmployee: Employee = {
  employeeId: 'EMP-101',
  employeeName: 'Tariq Mahmood',
  designation: 'Supervisor',
  farm: 'FARM-1',
  joiningDate: '2023-01-15',
  payrollStatus: 'Permanent',
  employeeStatus: 'Active',
  employmentStatus: 'Active',
  createdDate: '2023-01-15',
};

const pmUser: UserProfile = {
  userId: 'uid-pm',
  fullName: 'Production Manager',
  email: 'pm@example.com',
  role: 'Production Manager',
  farmScope: 'ALL',
  assignedFarmId: 'ALL',
  accountStatus: 'Active',
  createdDate: '2025-01-01',
};

const makeSourceQuotas = (empId: string): EmployeeQuota[] => [
  {
    id: `${empId}_FY-2025-26_LT-001`,
    employeeId: empId,
    employeeName: baseEmployee.employeeName,
    farmId: 'FARM-1',
    designation: 'Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 26,
    adjustments: 0,
    revisedQuota: 26,
    carryForward: 0,
    used: 15,
    remaining: 11,
    createdDate: '2025-07-01',
    createdBy: 'PM',
  },
  {
    id: `${empId}_FY-2025-26_LT-002`,
    employeeId: empId,
    employeeName: baseEmployee.employeeName,
    farmId: 'FARM-1',
    designation: 'Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-002',
    leaveTypeName: 'CL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 10,
    adjustments: 0,
    revisedQuota: 10,
    carryForward: 0,
    used: 4,
    remaining: 6,
    createdDate: '2025-07-01',
    createdBy: 'PM',
  },
  {
    id: `${empId}_FY-2025-26_LT-003`,
    employeeId: empId,
    employeeName: baseEmployee.employeeName,
    farmId: 'FARM-1',
    designation: 'Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-003',
    leaveTypeName: 'SL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 8,
    adjustments: 0,
    revisedQuota: 8,
    carryForward: 0,
    used: 0,
    remaining: 8,
    createdDate: '2025-07-01',
    createdBy: 'PM',
  },
  {
    id: `${empId}_FY-2025-26_LT-004`,
    employeeId: empId,
    employeeName: baseEmployee.employeeName,
    farmId: 'FARM-1',
    designation: 'Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-004',
    leaveTypeName: 'LWP',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    originalQuota: 0,
    adjustments: 0,
    revisedQuota: 0,
    carryForward: 0,
    used: 2,
    remaining: 999999,
    createdDate: '2025-07-01',
    createdBy: 'PM',
  },
  {
    id: `${empId}_FY-2025-26_LT-MO`,
    employeeId: empId,
    employeeName: baseEmployee.employeeName,
    farmId: 'FARM-1',
    designation: 'Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    originalQuota: 12,
    adjustments: 0,
    revisedQuota: 12,
    carryForward: 0,
    used: 10,
    remaining: 2,
    createdDate: '2025-07-01',
    createdBy: 'PM',
  },
];

function runTests() {
  console.log('=== RUNNING ANNUAL CARRY FORWARD WIZARD STEP 3 TEST SUITE ===\n');

  const leaveTypes = makeLeaveTypes();
  const refDate = '2026-07-10';

  // -------------------------------------------------------------------------
  // TEST A — EXISTING TARGET QUOTA (SCENARIO 1)
  // -------------------------------------------------------------------------
  {
    const srcQuotas = makeSourceQuotas('EMP-101');
    const existingTargetSetup: EmployeeQuotaSetup = {
      id: 'EMP-101_FY-2026-27',
      employeeId: 'EMP-101',
      employeeName: 'Tariq Mahmood',
      farmId: 'FARM-1',
      designation: 'Supervisor',
      financialYearId: 'FY-2026-27',
      isCompleted: true,
      status: 'Completed',
      basicQuotas: { 'LT-001': 26, 'LT-002': 10, 'LT-003': 8 },
      monthlyOffMonths: [],
      gazettedHolidayIds: [],
      islamicHolidays: {},
      totalEntitlementDays: 44,
      createdDate: '2026-07-01',
      createdBy: 'PM',
      lastUpdated: '2026-07-01',
    };
    const existingTargetQuotas: EmployeeQuota[] = [
      {
        id: 'EMP-101_FY-2026-27_LT-001',
        employeeId: 'EMP-101',
        employeeName: 'Tariq Mahmood',
        farmId: 'FARM-1',
        designation: 'Supervisor',
        financialYearId: 'FY-2026-27',
        financialYearName: 'FY 2026–27',
        leaveTypeId: 'LT-001',
        leaveTypeName: 'AL',
        category: 'Card Leaves',
        quotaType: 'Fixed Quota',
        originalQuota: 26,
        adjustments: 2,
        revisedQuota: 28,
        carryForward: 0,
        used: 3,
        remaining: 25,
        createdDate: '2026-07-01',
        createdBy: 'PM',
      },
    ];

    const plan = buildCarryForwardExecutionPlan({
      employee: baseEmployee,
      sourceFY,
      targetFY,
      leaveTypes,
      selectedItems: [{ leaveTypeId: 'LT-001' }],
      sourceQuotas: srcQuotas,
      targetQuotas: existingTargetQuotas,
      targetSetup: existingTargetSetup,
      existingCFRecords: [],
      userProfile: pmUser,
      referenceDate: refDate,
    });

    assert(plan.scenario === 'existing_target', 'Test A: Detects Scenario 1 (existing_target)');
    assert(plan.successMessage === SCENARIO_1_SUCCESS_MESSAGE, 'Test A: Exact Scenario 1 success message');
    assert(plan.targetSetupToWrite === null, 'Test A: Preserves existing EmployeeQuotaSetup without overwriting');
    const updatedAL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-001');
    assert(
      Boolean(
        updatedAL &&
          updatedAL.originalQuota === 26 &&
          updatedAL.adjustments === 2 &&
          updatedAL.revisedQuota === 28 &&
          updatedAL.carryForward === 11 &&
          updatedAL.used === 3 &&
          updatedAL.remaining === 36
      ),
      'Test A: Preserves existing assigned days (26), adjustments (+2), used (3), adds CF (11) -> effective 39, remaining 36'
    );
    assert(
      plan.sourceQuotasToReset.length === 5 && plan.sourceQuotasToReset.every((q) => q.remaining === 0 && q.isClosed === true),
      'Test A: Resets ALL 5 Source FY quotas (AL, CL, SL, LWP, MO) to remaining=0 and isClosed=true'
    );
    const srcAL = plan.sourceQuotasToReset.find((q) => q.leaveTypeId === 'LT-001');
    assert(
      Boolean(srcAL && srcAL.used === 15 && srcAL.closingBalance === 11 && srcAL.expiredAmount === 0),
      'Test A: Preserves historical used=15 and sets closingBalance=11 on Source AL'
    );

    // Verify reconciliation preserves remaining=0 on closed Source FY quotas
    const reconciled = reconcileEmployeeQuotasList({
      quotas: plan.sourceQuotasToReset,
      employees: [baseEmployee],
      leaveTypes,
      financialYears: [sourceFY, targetFY],
      leaveRecords: [],
      selectedFYId: 'FY-2025-26',
    });
    assert(
      reconciled.every((q) => q.remaining === 0),
      'Test A: reconcileEmployeeQuotasList preserves remaining=0 on closed Source FY quotas'
    );

    const authBal = calculateAuthoritativeLeaveBalance({
      employeeId: 'EMP-101',
      leaveTypeId: 'LT-001',
      financialYearId: 'FY-2025-26',
      quota: srcAL,
      leaveType: leaveTypes[0],
      employee: baseEmployee,
      leaveRecords: [],
    });
    assert(authBal.remainingDays === 0, 'Test A: calculateAuthoritativeLeaveBalance returns 0 for closed Source FY quota');
  }

  // -------------------------------------------------------------------------
  // TEST B — TARGET QUOTA NOT CONFIGURED (SCENARIO 2)
  // -------------------------------------------------------------------------
  {
    const srcQuotas = makeSourceQuotas('EMP-101');
    const plan = buildCarryForwardExecutionPlan({
      employee: baseEmployee,
      sourceFY,
      targetFY,
      leaveTypes,
      selectedItems: [{ leaveTypeId: 'LT-001' }],
      sourceQuotas: srcQuotas,
      targetQuotas: [],
      targetSetup: null,
      existingCFRecords: [],
      userProfile: pmUser,
      referenceDate: refDate,
    });

    assert(plan.scenario === 'auto_created_target', 'Test B: Detects Scenario 2 (auto_created_target)');
    assert(plan.successMessage === SCENARIO_2_SUCCESS_MESSAGE, 'Test B: Exact Scenario 2 success message');
    assert(
      Boolean(
        plan.targetSetupToWrite &&
          plan.targetSetupToWrite.isCompleted === true &&
          plan.targetSetupToWrite.basicQuotas['LT-001'] === 26 &&
          plan.targetSetupToWrite.basicQuotas['LT-002'] === 10 &&
          plan.targetSetupToWrite.basicQuotas['LT-003'] === 8 &&
          plan.targetSetupToWrite.totalEntitlementDays === 44
      ),
      'Test B: Automatically creates Target EmployeeQuotaSetup from dynamic Maximum Quota Policies (26, 10, 8)'
    );

    const tgtAL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-001');
    const tgtCL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-002');
    const tgtSL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-003');
    const tgtLWP = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-004');

    assert(
      Boolean(tgtAL && tgtAL.originalQuota === 26 && tgtAL.carryForward === 11 && tgtAL.remaining === 37),
      'Test B: Target AL auto-created with 26 base + 11 CF = 37 effective/remaining'
    );
    assert(
      Boolean(tgtCL && tgtCL.originalQuota === 10 && tgtCL.carryForward === 0 && tgtCL.remaining === 10),
      'Test B: Target CL auto-created with 10 base + 0 CF = 10 remaining'
    );
    assert(
      Boolean(tgtSL && tgtSL.originalQuota === 8 && tgtSL.carryForward === 0 && tgtSL.remaining === 8),
      'Test B: Target SL auto-created with 8 base + 0 CF = 8 remaining'
    );
    assert(!tgtLWP, 'Test B: Unlimited LWP does not auto-create fixed quota doc in Target FY');
    assert(
      plan.summary.finalAnnualAssignedDays === 37 && plan.summary.targetQuotaNewlyCreated === true,
      'Test B: Summary reports finalAnnualAssignedDays=37 and targetQuotaNewlyCreated=true'
    );
    assert(
      plan.sourceQuotasToReset.every((q) => q.remaining === 0 && q.isClosed === true),
      'Test B: All Source FY quotas reset to 0 after Scenario 2 auto-creation'
    );
  }

  // -------------------------------------------------------------------------
  // TEST C — CARRY FORWARD DISABLED / MISSING / ZERO
  // -------------------------------------------------------------------------
  {
    const disabledEval = calculateEligibleCarryForward({ closingBalance: 10, leaveType: leaveTypes[1] });
    assert(disabledEval.allowed === false && disabledEval.eligibleAmount === 0, 'Test C1: allowCarryForward=false yields 0');

    const missingMaxAL: LeaveType = { ...leaveTypes[0], maximumCarryForward: undefined };
    const missingMaxEval = calculateEligibleCarryForward({ closingBalance: 15, leaveType: missingMaxAL });
    assert(
      missingMaxEval.allowed === false && missingMaxEval.eligibleAmount === 0 && Boolean(missingMaxEval.configError),
      'Test C2: Missing maximumCarryForward does NOT fall back to 10; returns 0 + configError'
    );

    const zeroMaxAL: LeaveType = { ...leaveTypes[0], maximumCarryForward: 0 };
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes: [zeroMaxAL, ...leaveTypes.slice(1)],
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'missing or zero',
      'Test C3: Attempting Step 3 with maximumCarryForward=0 is blocked with clear config error'
    );
  }

  // -------------------------------------------------------------------------
  // TEST D — FUTURE LEAVE TYPE CONFIGURATION COMPATIBILITY
  // -------------------------------------------------------------------------
  {
    const dynamicLeaveTypes: LeaveType[] = [
      ...makeLeaveTypes({
        'LT-002': { allowCarryForward: true, maximumCarryForward: 5 }, // Enable CF on CL dynamically!
      }),
      {
        leaveTypeId: 'LT-CUSTOM-01',
        leaveTypeName: 'Earned Privilege Leave',
        leaveCode: 'EPL',
        category: 'Custom',
        quotaType: 'Fixed Quota',
        maximumQuota: 12,
        allowCarryForward: true,
        maximumCarryForward: 6,
        minimumServiceDays: 1,
        status: 'Active',
        displayOrder: 99,
        createdDate: '2025-07-01',
      },
    ];
    const srcQuotas = [
      ...makeSourceQuotas('EMP-101'),
      {
        id: 'EMP-101_FY-2025-26_LT-CUSTOM-01',
        employeeId: 'EMP-101',
        employeeName: baseEmployee.employeeName,
        farmId: 'FARM-1',
        designation: 'Supervisor',
        financialYearId: 'FY-2025-26',
        financialYearName: 'FY 2025–26',
        leaveTypeId: 'LT-CUSTOM-01',
        leaveTypeName: 'Earned Privilege Leave',
        category: 'Custom' as const,
        quotaType: 'Fixed Quota' as const,
        originalQuota: 12,
        adjustments: 0,
        revisedQuota: 12,
        carryForward: 0,
        used: 8,
        remaining: 4,
        createdDate: '2025-07-01',
        createdBy: 'PM',
      },
    ];

    const plan = buildCarryForwardExecutionPlan({
      employee: baseEmployee,
      sourceFY,
      targetFY,
      leaveTypes: dynamicLeaveTypes,
      selectedItems: [
        { leaveTypeId: 'LT-001' },
        { leaveTypeId: 'LT-002' },
        { leaveTypeId: 'LT-CUSTOM-01' },
      ],
      sourceQuotas: srcQuotas,
      targetQuotas: [],
      existingCFRecords: [],
      userProfile: pmUser,
      referenceDate: refDate,
    });

    const tgtAL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-001');
    const tgtCL = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-002');
    const tgtCustom = plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-CUSTOM-01');

    assert(tgtAL?.carryForward === 11 && tgtAL?.remaining === 37, 'Test D: AL carries 11 -> 37');
    assert(tgtCL?.carryForward === 5 && tgtCL?.remaining === 15, 'Test D: Dynamically enabled CL carries min(6,5)=5 -> 15');
    assert(
      tgtCustom?.originalQuota === 12 && tgtCustom?.carryForward === 4 && tgtCustom?.remaining === 16,
      'Test D: Future Custom Fixed Quota Leave Type dynamically created (12) + carried (4) -> 16'
    );
    assert(plan.sourceQuotasToReset.every((q) => q.remaining === 0 && q.isClosed === true), 'Test D: All source balances reset to 0');
  }

  // -------------------------------------------------------------------------
  // TEST E — ACTUAL BALANCE RESTRICTION
  // -------------------------------------------------------------------------
  {
    const highLimitAL = makeLeaveTypes({ 'LT-001': { maximumCarryForward: 15 } });
    const srcQuotas = makeSourceQuotas('EMP-101');
    // Set AL to 26 original, 10 used, 10 encashed => 6 remaining!
    srcQuotas[0] = {
      ...srcQuotas[0],
      used: 10,
      encashed: 10,
      remaining: 6,
    };

    const closingBal = calculateSourceClosingBalance({
      sourceQuota: srcQuotas[0],
      employeeId: 'EMP-101',
      sourceFYId: 'FY-2025-26',
    });
    assert(closingBal === 6, 'Test E: Source closing balance accounts for encashed days (26 - 10 - 10 = 6)');

    const plan = buildCarryForwardExecutionPlan({
      employee: baseEmployee,
      sourceFY,
      targetFY,
      leaveTypes: highLimitAL,
      selectedItems: [{ leaveTypeId: 'LT-001' }],
      sourceQuotas: srcQuotas,
      targetQuotas: [],
      existingCFRecords: [],
      userProfile: pmUser,
      referenceDate: refDate,
    });
    assert(
      plan.carryForwardRecordsToWrite[0].actualCarryForward === 6 &&
        plan.targetQuotasToWrite.find((q) => q.leaveTypeId === 'LT-001')?.remaining === 32,
      'Test E: Carries only actual remaining (6) even when maximumCarryForward=15 -> 26+6=32'
    );

    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes: highLimitAL,
          selectedItems: [{ leaveTypeId: 'LT-001', carryAmount: 9 }],
          sourceQuotas: srcQuotas,
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'exceeds maximum eligible limit',
      'Test E: Blocks requested carryAmount exceeding eligible balance'
    );
  }

  // -------------------------------------------------------------------------
  // TEST F — DUPLICATE CARRY FORWARD PREVENTION
  // -------------------------------------------------------------------------
  {
    const completedRec: CarryForwardRecord = {
      id: 'EMP-101_LT-001_FY-2025-26_FY-2026-27',
      employeeId: 'EMP-101',
      employeeName: 'Tariq Mahmood',
      farmId: 'FARM-1',
      leaveTypeId: 'LT-001',
      leaveTypeName: 'AL',
      previousFinancialYearId: 'FY-2025-26',
      newFinancialYearId: 'FY-2026-27',
      closingBalance: 11,
      carryForwardAllowed: true,
      maximumCarryForward: 11,
      eligibleCarryForward: 11,
      actualCarryForward: 11,
      nonCarriedExpired: 0,
      processingDate: '2026-07-10T00:00:00.000Z',
      processedBy: 'PM',
      status: 'Completed',
    };

    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [completedRec],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'Duplicate Carry Forward Blocked',
      'Test F: Duplicate CarryForwardRecord with status=Completed blocks re-execution'
    );

    const stillPendingAfterDone = hasEmployeePendingCarryForward({
      employee: baseEmployee,
      sourceFYId: 'FY-2025-26',
      targetFYId: 'FY-2026-27',
      eligibleLeaveTypes: leaveTypes.filter((l) => l.allowCarryForward),
      carryForwardRecords: [completedRec],
      quotas: makeSourceQuotas('EMP-101'),
    });
    assert(stillPendingAfterDone === false, 'Test F: hasEmployeePendingCarryForward returns false after completion');

    const closedQuotas = makeSourceQuotas('EMP-101').map((q) => ({ ...q, remaining: 0, isClosed: true }));
    const pendingWhenClosed = hasEmployeePendingCarryForward({
      employee: baseEmployee,
      sourceFYId: 'FY-2025-26',
      targetFYId: 'FY-2026-27',
      eligibleLeaveTypes: leaveTypes.filter((l) => l.allowCarryForward),
      carryForwardRecords: [],
      quotas: closedQuotas,
    });
    assert(pendingWhenClosed === false, 'Test F: hasEmployeePendingCarryForward returns false when Source FY isClosed=true');
  }

  // -------------------------------------------------------------------------
  // TEST G — ATOMICITY & ROLLBACK SAFETY (ZERO PARTIAL MUTATION ON VALIDATION/FAIL)
  // -------------------------------------------------------------------------
  {
    // Verify that when a secondary item fails validation in a multi-item batch, the entire plan throws BEFORE producing partial outputs
    const invalidLTs = makeLeaveTypes({ 'LT-002': { allowCarryForward: true, maximumCarryForward: 0 } });
    let threw = false;
    let planResult: any = null;
    try {
      planResult = buildCarryForwardExecutionPlan({
        employee: baseEmployee,
        sourceFY,
        targetFY,
        leaveTypes: invalidLTs,
        selectedItems: [{ leaveTypeId: 'LT-001' }, { leaveTypeId: 'LT-002' }],
        sourceQuotas: makeSourceQuotas('EMP-101'),
        targetQuotas: [],
        existingCFRecords: [],
        userProfile: pmUser,
        referenceDate: refDate,
      });
    } catch {
      threw = true;
    }
    assert(
      threw && planResult === null,
      'Test G: Pre-commit validation aborts entire multi-item carry forward before any transaction writes'
    );
  }

  // -------------------------------------------------------------------------
  // TEST H — EMPLOYEE ELIGIBILITY & DATE VALIDATIONS
  // -------------------------------------------------------------------------
  {
    // 1. Inactive employee
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, employeeStatus: 'Inactive', employmentStatus: 'Inactive' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'Inactive',
      'Test H1: Inactive employee is blocked'
    );

    // 2. Daily Wager employee
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, payrollStatus: 'Daily Wager' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'Daily Wager',
      'Test H2: Daily Wager employee is blocked'
    );

    // 3. Missing joining date
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, joiningDate: '' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'Date of Joining is missing',
      'Test H3: Missing joining date is blocked'
    );

    // 4. Invalid joining date
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, joiningDate: 'not-a-date' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'invalid',
      'Test H4: Invalid joining date is blocked'
    );

    // 5. Joining date after Source FY ended
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, joiningDate: '2026-07-05' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'after Source Financial Year',
      'Test H5: Employee joining after Source FY ended is blocked'
    );

    // 6. Employee not meeting minimum service days (joined 2026-03-01 -> ~132 days as of 2026-07-10 < 365)
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, joiningDate: '2026-03-01' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'Service Eligibility Validation Failed',
      'Test H6: Employee below minimumServiceDays (365d) is blocked'
    );

    // 7. Unclosed Source FY
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY: { ...sourceFY, status: 'Current' },
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'must be Closed',
      'Test H7: Unclosed Source FY is blocked'
    );

    // 8. Future Source FY closing date
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY: { ...sourceFY, closedDate: '2026-08-01T00:00:00.000Z' },
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'has not yet elapsed',
      'Test H8: Future Source FY closing date is blocked'
    );

    // 9. Missing Source FY balance
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: [],
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: refDate,
        }),
      'No Source Financial Year',
      'Test H9: Missing Source FY quota/balance record is blocked'
    );

    // 10. Farm-restricted user without access to employee's farm
    const restrictedUser: UserProfile = {
      userId: 'uid-fm',
      fullName: 'Farm Manager 2',
      email: 'fm2@example.com',
      role: 'Farm Manager',
      farmScope: 'SELECTED',
      assignedFarmId: 'FARM-2',
      assignedFarmIds: ['FARM-2'],
      accountStatus: 'Active',
      createdDate: '2025-01-01',
    };
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: restrictedUser,
          referenceDate: refDate,
        }),
      'Permission Denied',
      'Test H10: User lacking farm permission for employee is blocked'
    );
  }

  // -------------------------------------------------------------------------
  // TEST I — PART 1: THREE MANDATORY ELIGIBILITY CONDITIONS (SCENARIOS 1-8)
  // -------------------------------------------------------------------------
  {
    console.log('\n--- PART 1: ELIGIBILITY VALIDATION TESTS ---');
    const evalDate = '2026-11-15'; // reference evaluation date

    // Scenario 1: Positive balance, 365+ service days, no previous processing -> Appears
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2023-01-15' }; // > 365 days
      const quotas = makeSourceQuotas('EMP-101'); // AL balance = 11 > 0
      const res = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(res.eligible === true, 'Test I1: Scenario 1 — Positive balance, 365+ service days, no previous processing -> Appears');
      assert(res.sourceALBalance === 11, 'Test I1: Correct Source AL balance (11)');
      assert(res.serviceDays > 365, 'Test I1: Service days > 365');
      assert(!res.hasPreviousProcessing, 'Test I1: No previous processing');
    }

    // Scenario 2: Zero Annual Leave balance -> Excluded
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2023-01-15' };
      const quotas = makeSourceQuotas('EMP-101');
      // Set AL quota remaining to 0
      quotas[0] = { ...quotas[0], used: 26, remaining: 0 };
      const res = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(res.eligible === false, 'Test I2: Scenario 2 — Zero Annual Leave balance -> Excluded');
      assert(res.failedConditions.some((c) => c.includes('strictly greater than zero')), 'Test I2: Failed condition recorded for zero balance');
    }

    // Scenario 3: Negative Annual Leave balance -> Excluded
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2023-01-15' };
      const quotas = makeSourceQuotas('EMP-101');
      // Set AL quota to used=30 with original=26 -> closing balance = 0 (or negative)
      quotas[0] = { ...quotas[0], used: 30, remaining: 0 };
      const res = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(res.eligible === false, 'Test I3: Scenario 3 — Negative/Zero balance -> Excluded');
    }

    // Scenario 4: Service below 365 days -> Excluded
    {
      // Joined on 2026-06-01 -> as of 2026-11-15 is ~168 days (< 365)
      const emp: Employee = { ...baseEmployee, joiningDate: '2026-06-01' };
      const quotas = makeSourceQuotas('EMP-101');
      const res = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(res.eligible === false, 'Test I4: Scenario 4 — Service below 365 days -> Excluded');
      assert(res.serviceDays < 365, `Test I4: Service days (${res.serviceDays}) strictly below 365`);
      assert(res.failedConditions.some((c) => c.includes('minimum of 365 days')), 'Test I4: Failed condition mentions 365 days');
    }

    // Scenario 5: Exactly 365 service days -> Appears if other conditions pass
    {
      // 2025-11-16 to 2026-11-15 inclusive is exactly 365 calendar days!
      const serviceDaysExact = calculateEmployeeServiceDays('2025-11-16', '2026-11-15');
      assert(serviceDaysExact === 365, `Test I5: Exact calendar calculation gives 365 days (got ${serviceDaysExact})`);

      const empExact: Employee = { ...baseEmployee, joiningDate: '2025-11-16' };
      const quotas = makeSourceQuotas('EMP-101');
      const resExact = checkAnnualLeaveCarryForwardEligibility({
        employee: empExact,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(resExact.eligible === true, 'Test I5: Scenario 5 — Exactly 365 service days -> Appears when other conditions pass');

      // 1 day less (2025-11-17) is 364 days -> must be excluded!
      const emp364: Employee = { ...baseEmployee, joiningDate: '2025-11-17' };
      const res364 = checkAnnualLeaveCarryForwardEligibility({
        employee: emp364,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(res364.eligible === false && res364.serviceDays === 364, 'Test I5: 364 service days is strictly excluded');
    }

    // Scenario 6: Previous successful Carry Forward exists -> Excluded
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2023-01-15' };
      const quotas = makeSourceQuotas('EMP-101');
      const completedCF: CarryForwardRecord = {
        id: 'EMP-101_LT-001_FY-2025-26_FY-2026-27',
        employeeId: 'EMP-101',
        employeeName: emp.employeeName,
        farmId: 'FARM-1',
        leaveTypeId: 'LT-001',
        leaveTypeName: 'AL',
        previousFinancialYearId: 'FY-2025-26',
        newFinancialYearId: 'FY-2026-27',
        closingBalance: 11,
        carryForwardAllowed: true,
        maximumCarryForward: 11,
        eligibleCarryForward: 11,
        actualCarryForward: 11,
        nonCarriedExpired: 0,
        processingDate: '2026-07-02T10:00:00.000Z',
        processedBy: 'PM',
        status: 'Completed',
      };
      const res = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [completedCF],
        quotas,
        currentDate: evalDate,
      });
      assert(res.eligible === false, 'Test I6: Scenario 6 — Previous successful Carry Forward exists -> Excluded');
      assert(res.hasPreviousProcessing === true, 'Test I6: hasPreviousProcessing is true');
      assert(res.failedConditions.some((c) => c.includes('already been successfully processed')), 'Test I6: Correct error recorded');
    }

    // Scenario 7: Previous failed or incomplete processing -> Appears (not excluded merely due to non-completed history)
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2023-01-15' };
      const quotas = makeSourceQuotas('EMP-101');
      const pendingCF: CarryForwardRecord = {
        id: 'EMP-101_LT-001_FY-2025-26_FY-2026-27',
        employeeId: 'EMP-101',
        employeeName: emp.employeeName,
        farmId: 'FARM-1',
        leaveTypeId: 'LT-001',
        leaveTypeName: 'AL',
        previousFinancialYearId: 'FY-2025-26',
        newFinancialYearId: 'FY-2026-27',
        closingBalance: 11,
        carryForwardAllowed: true,
        maximumCarryForward: 11,
        eligibleCarryForward: 11,
        actualCarryForward: 11,
        nonCarriedExpired: 0,
        processingDate: '2026-07-02T10:00:00.000Z',
        processedBy: 'PM',
        status: 'Pending', // NOT Completed!
      };
      const failedCF: CarryForwardRecord = {
        ...pendingCF,
        status: 'Failed' as any,
      };
      const resPending = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [pendingCF],
        quotas,
        currentDate: evalDate,
      });
      assert(resPending.eligible === true, 'Test I7: Scenario 7 — Incomplete/Pending record does NOT exclude employee');

      const resFailed = checkAnnualLeaveCarryForwardEligibility({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [failedCF],
        quotas,
        currentDate: evalDate,
      });
      assert(resFailed.eligible === true, 'Test I7: Scenario 7 — Failed record does NOT exclude employee');
    }

    // Scenario 8: All three conditions satisfied simultaneously (AND logic)
    {
      const emp: Employee = { ...baseEmployee, joiningDate: '2024-01-01' }; // 2+ years > 365d
      const quotas = makeSourceQuotas('EMP-101'); // Balance 11 > 0
      const isEligible = isEmployeeEligibleForAnnualLeaveCarryForward({
        employee: emp,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas,
        currentDate: evalDate,
      });
      assert(isEligible === true, 'Test I8: Scenario 8 — All three conditions satisfied simultaneously -> Selectable');
    }
  }

  // -------------------------------------------------------------------------
  // TEST J — AND LOGIC VALIDATION (FAILURE OF ANY SINGLE CONDITION DISQUALIFIES)
  // -------------------------------------------------------------------------
  {
    console.log('\n--- PART 1: STRICT AND LOGIC VALIDATION ---');
    const evalDate = '2026-11-15';
    const empValid: Employee = { ...baseEmployee, joiningDate: '2024-01-01' };
    const empUnder365: Employee = { ...baseEmployee, joiningDate: '2026-08-01' };
    const quotasPositive = makeSourceQuotas('EMP-101');
    const quotasZero = makeSourceQuotas('EMP-101').map((q) =>
      q.leaveTypeId === 'LT-001' ? { ...q, remaining: 0, used: 26 } : q
    );
    const completedRecord: CarryForwardRecord = {
      id: 'EMP-101_LT-001_FY-2025-26_FY-2026-27',
      employeeId: 'EMP-101',
      leaveTypeId: 'LT-001',
      previousFinancialYearId: 'FY-2025-26',
      newFinancialYearId: 'FY-2026-27',
      status: 'Completed',
    } as any;

    // Cond 1 pass, Cond 2 pass, Cond 3 fail -> false
    assert(
      !isEmployeeEligibleForAnnualLeaveCarryForward({
        employee: empValid,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [completedRecord],
        quotas: quotasPositive,
        currentDate: evalDate,
      }),
      'Test J1: Condition 3 failure disqualifies even when Cond 1 and Cond 2 pass'
    );

    // Cond 1 fail, Cond 2 pass, Cond 3 pass -> false
    assert(
      !isEmployeeEligibleForAnnualLeaveCarryForward({
        employee: empValid,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas: quotasZero,
        currentDate: evalDate,
      }),
      'Test J2: Condition 1 failure disqualifies even when Cond 2 and Cond 3 pass'
    );

    // Cond 1 pass, Cond 2 fail, Cond 3 pass -> false
    assert(
      !isEmployeeEligibleForAnnualLeaveCarryForward({
        employee: empUnder365,
        sourceFYId: 'FY-2025-26',
        targetFYId: 'FY-2026-27',
        leaveTypes,
        carryForwardRecords: [],
        quotas: quotasPositive,
        currentDate: evalDate,
      }),
      'Test J3: Condition 2 failure disqualifies even when Cond 1 and Cond 3 pass'
    );
  }

  // -------------------------------------------------------------------------
  // TEST K — BACKEND REVALIDATION & TRANSACTION ATOMICITY
  // -------------------------------------------------------------------------
  {
    console.log('\n--- PART 3: BACKEND REVALIDATION & TRANSACTION ATOMICITY ---');
    // Verify buildCarryForwardExecutionPlan rejects duplicate processing with authoritative exception
    const completedRecord: CarryForwardRecord = {
      id: 'EMP-101_LT-001_FY-2025-26_FY-2026-27',
      employeeId: 'EMP-101',
      employeeName: 'Tariq Mahmood',
      farmId: 'FARM-1',
      leaveTypeId: 'LT-001',
      leaveTypeName: 'AL',
      previousFinancialYearId: 'FY-2025-26',
      newFinancialYearId: 'FY-2026-27',
      closingBalance: 11,
      carryForwardAllowed: true,
      maximumCarryForward: 11,
      eligibleCarryForward: 11,
      actualCarryForward: 11,
      nonCarriedExpired: 0,
      processingDate: '2026-07-02T10:00:00.000Z',
      processedBy: 'PM',
      status: 'Completed',
    };

    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [completedRecord],
          userProfile: pmUser,
          referenceDate: '2026-11-15',
        }),
      'Duplicate Carry Forward Blocked',
      'Test K1: Backend transaction validator strictly blocks already-completed Annual Leave carry forward'
    );

    // Verify buildCarryForwardExecutionPlan rejects zero balance
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: baseEmployee,
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101').map((q) =>
            q.leaveTypeId === 'LT-001' ? { ...q, remaining: 0, used: 26 } : q
          ),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: '2026-11-15',
        }),
      'zero eligible remaining balance',
      'Test K2: Backend transaction validator strictly blocks zero balance'
    );

    // Verify buildCarryForwardExecutionPlan rejects service under 365 days
    assertThrows(
      () =>
        buildCarryForwardExecutionPlan({
          employee: { ...baseEmployee, joiningDate: '2026-03-01' },
          sourceFY,
          targetFY,
          leaveTypes,
          selectedItems: [{ leaveTypeId: 'LT-001' }],
          sourceQuotas: makeSourceQuotas('EMP-101'),
          targetQuotas: [],
          existingCFRecords: [],
          userProfile: pmUser,
          referenceDate: '2026-11-15',
        }),
      'Service Eligibility Validation Failed',
      'Test K3: Backend transaction validator strictly blocks service below 365 days'
    );
  }

  console.log(`\n=== RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
