import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  Firestore,
  DocumentReference,
} from 'firebase/firestore';
import {
  CarryForwardRecord,
  Employee,
  EmployeeQuota,
  EmployeeQuotaSetup,
  FinancialYear,
  LeaveClosure,
  LeaveExtension,
  LeaveRecord,
  LeaveType,
  UserProfile,
} from '../types';
import { parseDateToISO } from './dateUtils';
import { removeUndefinedFields } from './formUtils';
import { checkLeaveServiceEligibility, calculateEmployeeServiceDays } from './serviceCalculator';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearDateRange,
  getFinancialYearFromDate,
  isQuotaBasedLeaveType,
} from './leaveCalculations';
import { hasSubModulePermission, isInActiveFarmScope } from './permissionUtils';

export const SCENARIO_1_SUCCESS_MESSAGE =
  'Annual Carry Forward Successfully Applied. Existing Target Financial Year Quota Updated and Source Financial Year Balances Reset Successfully.';

export const SCENARIO_2_SUCCESS_MESSAGE =
  'Annual Carry Forward Successfully Applied. Target Financial Year Quota Automatically Created, Eligible Carry Forward Added, and Source Financial Year Balances Reset Successfully.';

export type CarryForwardScenario = 'existing_target' | 'auto_created_target';

export interface CarryForwardSelectionItem {
  leaveTypeId: string;
  carryAmount?: number; // Optional override from Step 2 (must be 0..eligibleAmount)
}

export interface CarryForwardItemSummary {
  leaveTypeId: string;
  leaveTypeName: string;
  sourceClosingBalance: number;
  maxCarryForwardLimit: number;
  eligibleCarryForwardDays: number;
  actualCarryForwardDays: number;
  nonCarriedExpiredDays: number;
  targetBaseAssignedDays: number;
  targetFinalAssignedDays: number;
}

export interface CarryForwardExecutionSummary {
  employeeId: string;
  employeeName: string;
  farmId: string;
  sourceFYId: string;
  targetFYId: string;
  scenario: CarryForwardScenario;
  targetQuotaNewlyCreated: boolean;
  totalCarriedDays: number;
  annualCarriedDays: number;
  finalAnnualAssignedDays: number;
  sourceQuotasResetCount: number;
  leaveTypeSummaries: CarryForwardItemSummary[];
}

export interface CarryForwardExecutionPlan {
  scenario: CarryForwardScenario;
  successMessage: string;
  carryForwardRecordsToWrite: CarryForwardRecord[];
  targetSetupToWrite: EmployeeQuotaSetup | null;
  targetQuotasToWrite: EmployeeQuota[];
  targetLeaveBalancesToWrite: Array<{
    docId: string;
    data: {
      id: string;
      employeeId: string;
      farmId: string;
      financialYearId: string;
      leaveTypeId: string;
      leaveTypeName: string;
      totalQuota: number;
      used: number;
      remaining: number;
      lastUpdated: string;
      lastUpdatedBy: string;
    };
  }>;
  sourceQuotasToReset: EmployeeQuota[];
  summary: CarryForwardExecutionSummary;
}

/**
 * Dynamically identifies whether a Leave Type represents Annual Leave without hardcoding day counts.
 */
export const isAnnualLeaveType = (lt?: Pick<LeaveType, 'leaveTypeId' | 'leaveTypeName' | 'leaveCode'> | null): boolean => {
  if (!lt) return false;
  const code = (lt.leaveCode || '').toUpperCase().trim();
  const name = (lt.leaveTypeName || '').toUpperCase().trim();
  return code === 'AL' || name === 'AL' || name.includes('ANNUAL') || lt.leaveTypeId === 'LT-001';
};

/**
 * Dynamically determines whether a Leave Type is eligible for fixed/card quota creation in Scenario 2.
 */
export const isRelevantTargetQuotaLeaveType = (lt: LeaveType): boolean => {
  if (!lt || lt.status !== 'Active') return false;
  if (lt.quotaType === 'Unlimited') return false;
  const code = (lt.leaveCode || '').toUpperCase().trim();
  const name = (lt.leaveTypeName || '').toLowerCase().trim();
  const cat = (lt.category || '').toLowerCase().trim();
  const id = (lt.leaveTypeId || '').trim();

  if (code === 'LWP' || name.includes('without pay') || name === 'lwp') return false;
  if (
    id === 'LT-MO' ||
    (id.startsWith('LT-MO-') && id !== 'LT-003') ||
    cat.includes('monthly') ||
    name.includes('monthly')
  ) {
    return false;
  }
  if (cat.includes('gazetted') || name.includes('gazetted') || id.startsWith('LT-GZ')) return false;
  if (cat.includes('islamic') || cat.includes('eid') || id.includes('ISL') || id.includes('EID')) return false;

  return isQuotaBasedLeaveType(lt) || lt.quotaType === 'Fixed Quota';
};

/**
 * Dynamically resolves the configured Maximum Quota Policy for a Leave Type.
 */
export const getConfiguredMaximumQuota = (lt: LeaveType): number | null => {
  if (typeof lt.maximumQuota === 'number' && !Number.isNaN(lt.maximumQuota) && Number.isFinite(lt.maximumQuota)) {
    return lt.maximumQuota;
  }
  if (typeof lt.totalQuota === 'number' && !Number.isNaN(lt.totalQuota) && Number.isFinite(lt.totalQuota)) {
    return lt.totalQuota;
  }
  return null;
};

/**
 * Calculates the authoritative Source Financial Year closing remaining balance for an employee & leave type.
 * Returns 0 if no quota exists or if the Source FY quota is already marked closed (`isClosed === true`).
 */
export const calculateSourceClosingBalance = ({
  sourceQuota,
  employeeId,
  sourceFYId,
  leaveRecords,
  extensions = [],
  closures = [],
  encashmentRecords = [],
}: {
  sourceQuota?: EmployeeQuota | null;
  employeeId: string;
  sourceFYId: string;
  leaveRecords?: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  encashmentRecords?: any[];
}): number => {
  if (!sourceQuota) return 0;
  if (sourceQuota.isClosed) return 0;
  if (sourceQuota.quotaType === 'Unlimited') return 0;

  const originalQ = Number(sourceQuota.originalQuota || 0);
  const adjustments = Number(sourceQuota.adjustments || 0);
  const revisedQ =
    sourceQuota.revisedQuota !== undefined && sourceQuota.revisedQuota !== null
      ? Number(sourceQuota.revisedQuota)
      : originalQ + adjustments;
  const carryForward = Number(sourceQuota.carryForward || 0);

  const used = Array.isArray(leaveRecords)
    ? calculateAuthoritativeLeaveUsage({
        employeeId,
        leaveTypeId: sourceQuota.leaveTypeId,
        financialYearId: sourceFYId,
        leaveRecords,
        extensions,
        closures,
      }).netUsedDays
    : Number(sourceQuota.used || 0);

  const isAL = isAnnualLeaveType(sourceQuota);
  let encashed = Number(sourceQuota.encashed || 0);
  if (isAL && Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
    const encRec = encashmentRecords.find(
      (r) =>
        (r.employeeId || '').trim().toLowerCase() === employeeId.trim().toLowerCase() &&
        (!r.financialYearId || r.financialYearId === sourceFYId) &&
        (!r.status || r.status === 'Encashed')
    );
    if (encRec) {
      encashed = Number(encRec.encashedDays || encRec.annualLeaveEncash || 0);
    }
  }

  return Math.max(0, revisedQ + carryForward - used - encashed);
};

/**
 * Dynamically calculates eligible carry forward days without hardcoded limits or leave-type fallbacks.
 */
export const calculateEligibleCarryForward = ({
  closingBalance,
  leaveType,
}: {
  closingBalance: number;
  leaveType?: LeaveType | null;
}): {
  allowed: boolean;
  maxLimit: number;
  eligibleAmount: number;
  configError?: string;
} => {
  if (!leaveType || leaveType.status !== 'Active' || !leaveType.allowCarryForward) {
    return {
      allowed: false,
      maxLimit: 0,
      eligibleAmount: 0,
      configError: leaveType
        ? `Carry forward is not enabled for Leave Type "${leaveType.leaveTypeName}".`
        : 'Leave Type configuration not found.',
    };
  }

  const rawMax = leaveType.maximumCarryForward;
  if (typeof rawMax !== 'number' || Number.isNaN(rawMax) || !Number.isFinite(rawMax) || rawMax <= 0) {
    return {
      allowed: false,
      maxLimit: 0,
      eligibleAmount: 0,
      configError: `Invalid Carry Forward policy for "${leaveType.leaveTypeName}": Allow Carry Forward is enabled, but Maximum Carry Forward Days is missing or zero.`,
    };
  }

  const maxLimit = rawMax;
  const safeClosing = Math.max(0, Number(closingBalance) || 0);
  const eligibleAmount = Math.min(safeClosing, maxLimit);

  return {
    allowed: true,
    maxLimit,
    eligibleAmount,
  };
};

/**
 * Validates employee joining date against target financial year (mirrors EmployeeQuotaSetupTab rules).
 */
export const isJoiningDateValidForFY = (joiningDateStr: string, fy: FinancialYear | string): boolean => {
  const joiningIso = parseDateToISO(joiningDateStr);
  if (!joiningIso) return false;

  const targetRange = getFinancialYearDateRange(fy);
  const joiningFYId = getFinancialYearFromDate(joiningIso);
  const joiningFYRange = getFinancialYearDateRange(joiningFYId);

  return targetRange.startDate >= joiningFYRange.startDate && targetRange.endDate >= joiningIso;
};

export interface CheckAnnualCarryForwardEligibilityParams {
  employee: Employee;
  sourceFYId: string;
  targetFYId: string;
  leaveTypes: LeaveType[];
  carryForwardRecords: CarryForwardRecord[];
  quotas: EmployeeQuota[];
  quotaSetups?: EmployeeQuotaSetup[];
  leaveRecords?: LeaveRecord[];
  encashmentRecords?: any[];
  currentDate?: Date | string | null;
}

export interface AnnualCarryForwardEligibilityResult {
  eligible: boolean;
  sourceALBalance: number;
  serviceDays: number;
  hasPreviousProcessing: boolean;
  failedConditions: string[];
}

/**
 * Validates employee eligibility for Annual Leave Carry Forward based on three mandatory conditions:
 * 1. Positive Source Annual Leave Balance (strictly > 0).
 * 2. Minimum Service of 365 Days (serviceDays >= 365 up to actual current date).
 * 3. No Previous Carry Forward Processing for the same Source & Target FY combination (status === 'Completed').
 */
export const checkAnnualLeaveCarryForwardEligibility = ({
  employee,
  sourceFYId,
  targetFYId,
  leaveTypes,
  carryForwardRecords,
  quotas,
  quotaSetups = [],
  leaveRecords,
  encashmentRecords = [],
  currentDate,
}: CheckAnnualCarryForwardEligibilityParams): AnnualCarryForwardEligibilityResult => {
  if (!employee || !sourceFYId || !targetFYId) {
    return {
      eligible: false,
      sourceALBalance: 0,
      serviceDays: 0,
      hasPreviousProcessing: false,
      failedConditions: ['Missing required employee or financial year identifiers.'],
    };
  }

  const failed: string[] = [];

  // Identify Annual Leave type
  const alLeaveType =
    leaveTypes.find(isAnnualLeaveType) ||
    leaveTypes.find((lt) => lt.leaveTypeId === 'LT-001' || (lt.leaveCode || '').toUpperCase() === 'AL');

  // Condition 1: Positive Source Annual Leave Balance
  const alLtId = alLeaveType?.leaveTypeId || 'LT-001';
  const sourceALQuota = quotas.find(
    (q) =>
      q.employeeId === employee.employeeId &&
      q.financialYearId === sourceFYId &&
      (alLeaveType ? q.leaveTypeId === alLeaveType.leaveTypeId : isAnnualLeaveType(q))
  );

  let sourceALBalance = 0;
  if (sourceALQuota) {
    sourceALBalance = calculateSourceClosingBalance({
      sourceQuota: sourceALQuota,
      employeeId: employee.employeeId,
      sourceFYId,
      leaveRecords,
      encashmentRecords,
    });
  } else {
    // Check if defined in quotaSetups basicQuotas
    const setup = quotaSetups.find(
      (s) => s.employeeId === employee.employeeId && s.financialYearId === sourceFYId
    );
    if (setup && setup.basicQuotas && setup.basicQuotas[alLtId] !== undefined) {
      const basicVal = Number(setup.basicQuotas[alLtId] || 0);
      const used = Array.isArray(leaveRecords)
        ? calculateAuthoritativeLeaveUsage({
            employeeId: employee.employeeId,
            leaveTypeId: alLtId,
            financialYearId: sourceFYId,
            leaveRecords,
          }).netUsedDays
        : 0;
      sourceALBalance = Math.max(0, basicVal - used);
    }
  }

  if (sourceALBalance <= 0) {
    failed.push('Source Annual Leave balance must be strictly greater than zero.');
  }

  // Condition 2: Minimum Service of 365 Days
  const serviceDays = calculateEmployeeServiceDays(employee.joiningDate, currentDate || new Date());
  if (serviceDays < 365) {
    failed.push(
      `Employee has ${serviceDays} calendar days of service, but a minimum of 365 days is required.`
    );
  }

  // Condition 3: No Previous Carry Forward Processing
  const hasPreviousProcessing = carryForwardRecords.some((r) => {
    if (r.employeeId !== employee.employeeId) return false;
    if (r.previousFinancialYearId !== sourceFYId) return false;
    if (r.newFinancialYearId !== targetFYId) return false;
    const isAL =
      (alLeaveType ? r.leaveTypeId === alLeaveType.leaveTypeId : false) ||
      r.leaveTypeId === 'LT-001' ||
      (r.leaveTypeName && (r.leaveTypeName === 'AL' || r.leaveTypeName.toUpperCase().includes('ANNUAL'))) ||
      r.id === `${employee.employeeId}_${alLtId}_${sourceFYId}_${targetFYId}`;
    return isAL && r.status === 'Completed';
  });

  if (hasPreviousProcessing) {
    failed.push(
      `Annual Leave Carry Forward has already been successfully processed for ${sourceFYId} → ${targetFYId}.`
    );
  }

  const eligible = sourceALBalance > 0 && serviceDays >= 365 && !hasPreviousProcessing;

  return {
    eligible,
    sourceALBalance,
    serviceDays,
    hasPreviousProcessing,
    failedConditions: failed,
  };
};

export const isEmployeeEligibleForAnnualLeaveCarryForward = (
  params: CheckAnnualCarryForwardEligibilityParams
): boolean => {
  return checkAnnualLeaveCarryForwardEligibility(params).eligible;
};

export interface BuildCarryForwardPlanParams {
  employee: Employee;
  sourceFY: FinancialYear | null | undefined;
  targetFY: FinancialYear | null | undefined;
  leaveTypes: LeaveType[];
  selectedItems: CarryForwardSelectionItem[];
  sourceQuotas: EmployeeQuota[];
  targetQuotas: EmployeeQuota[];
  sourceSetup?: EmployeeQuotaSetup | null;
  targetSetup?: EmployeeQuotaSetup | null;
  existingCFRecords: CarryForwardRecord[];
  leaveRecords?: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  encashmentRecords?: any[];
  userName?: string;
  userProfile?: UserProfile | null;
  selectedFarmId?: string | null;
  referenceDate?: string;
  nowIso?: string;
}

/**
 * Pure, deterministic planner and validator for Step 3 ("Confirm & Apply Carry Forward").
 * Performs all validations before computing Scenario 1 or Scenario 2 mutations and Source FY resets.
 * Throws a descriptive Error if any validation or duplicate check fails.
 */
export const buildCarryForwardExecutionPlan = ({
  employee,
  sourceFY,
  targetFY,
  leaveTypes,
  selectedItems,
  sourceQuotas,
  targetQuotas,
  sourceSetup = null,
  targetSetup = null,
  existingCFRecords,
  leaveRecords,
  extensions = [],
  closures = [],
  encashmentRecords = [],
  userName = 'Production Manager',
  userProfile = null,
  selectedFarmId = null,
  referenceDate,
  nowIso,
}: BuildCarryForwardPlanParams): CarryForwardExecutionPlan => {
  const now = nowIso || new Date().toISOString();
  const evaluationDate = referenceDate || now.split('T')[0];

  // 1. Permission & Employee existence checks
  if (!employee) {
    throw new Error('Selected employee record could not be found.');
  }

  if (userProfile) {
    if (
      !hasSubModulePermission(userProfile, 'quotas', 'carry_forward', 'carry_forward') ||
      !isInActiveFarmScope(userProfile, selectedFarmId, employee.farm)
    ) {
      throw new Error(
        `Permission Denied: You do not have carry-forward privileges for ${employee.employeeName} (${employee.employeeId}).`
      );
    }
  }

  if (!selectedItems || selectedItems.length === 0) {
    throw new Error('Please select at least one eligible leave balance record to carry forward.');
  }

  // 2. Employee Status & Payroll Status checks
  const empStatus = (employee.employeeStatus || employee.employmentStatus || 'Active').trim();
  if (empStatus === 'Inactive' || (employee.employmentStatus as string) === 'Inactive') {
    throw new Error(
      `Carry Forward Blocked: Employee ${employee.employeeName} (${employee.employeeId}) is currently Inactive.`
    );
  }

  const payrollStatus = (employee.payrollStatus || '').trim().toLowerCase();
  if (payrollStatus === 'daily wager' || payrollStatus === 'dailywager') {
    throw new Error(
      `Carry Forward Blocked: ${employee.employeeName} (${employee.employeeId}) has Payroll Status "Daily Wager", which is not eligible for annual leave quota or carry forward.`
    );
  }

  // 3. Financial Year Validity & Closing Checks
  if (!sourceFY) {
    throw new Error('Source Financial Year could not be found.');
  }
  if (!targetFY) {
    throw new Error('Target Financial Year could not be found.');
  }
  if (sourceFY.id === targetFY.id) {
    throw new Error('Source Financial Year and Target Financial Year cannot be the same.');
  }
  if (sourceFY.status !== 'Closed') {
    throw new Error(
      `Carry Forward Blocked: Source Financial Year ${sourceFY.yearName} (${sourceFY.id}) is "${sourceFY.status}" and must be Closed first.`
    );
  }

  const srcStart = parseDateToISO(sourceFY.startDate);
  const srcEnd = parseDateToISO(sourceFY.endDate);
  const tgtStart = parseDateToISO(targetFY.startDate);
  const tgtEnd = parseDateToISO(targetFY.endDate);
  if (!srcStart || !srcEnd || srcStart >= srcEnd) {
    throw new Error(`Invalid date range configured for Source Financial Year ${sourceFY.id}.`);
  }
  if (!tgtStart || !tgtEnd || tgtStart >= tgtEnd) {
    throw new Error(`Invalid date range configured for Target Financial Year ${targetFY.id}.`);
  }
  if (targetFY.status === 'Closed') {
    throw new Error(`Carry Forward Blocked: Target Financial Year ${targetFY.yearName} (${targetFY.id}) is already Closed.`);
  }
  if (tgtStart <= srcEnd) {
    throw new Error(
      `Invalid Financial Year Order: Target Financial Year ${targetFY.id} (${tgtStart}) must begin after Source Financial Year ${sourceFY.id} (${srcEnd}).`
    );
  }

  if (sourceFY.closedDate) {
    const parsedClosed = new Date(sourceFY.closedDate);
    const closedIso = parseDateToISO(sourceFY.closedDate);
    if (Number.isNaN(parsedClosed.getTime()) || !closedIso) {
      throw new Error(`Source Financial Year ${sourceFY.id} has an invalid closing date.`);
    }
    if (closedIso < srcStart) {
      throw new Error(
        `Source Financial Year ${sourceFY.id} closing date (${closedIso}) cannot be before its start date (${srcStart}).`
      );
    }
    if (closedIso > evaluationDate) {
      throw new Error(
        `Source Financial Year ${sourceFY.id} closing date (${closedIso}) has not yet elapsed as of ${evaluationDate}.`
      );
    }
  }

  // 4. Employee Joining Date Check
  if (!employee.joiningDate || !employee.joiningDate.trim()) {
    throw new Error(
      `Carry Forward Blocked: Date of Joining is missing for ${employee.employeeName} (${employee.employeeId}).`
    );
  }
  const joiningIso = parseDateToISO(employee.joiningDate);
  if (!joiningIso) {
    throw new Error(
      `Carry Forward Blocked: Date of Joining "${employee.joiningDate}" is invalid for ${employee.employeeName} (${employee.employeeId}).`
    );
  }
  if (joiningIso > srcEnd) {
    throw new Error(
      `Carry Forward Blocked: ${employee.employeeName} joined on ${joiningIso}, after Source Financial Year ${sourceFY.id} ended (${srcEnd}).`
    );
  }
  if (!isJoiningDateValidForFY(joiningIso, targetFY)) {
    throw new Error(
      `Carry Forward Blocked: Target Financial Year ${targetFY.id} starts before ${employee.employeeName}'s joining financial year.`
    );
  }

  // 5. Validate each selected carry-forward item, leave type config, service eligibility, duplicates, & source balance
  const cfRecordsToWrite: CarryForwardRecord[] = [];
  const carriedAmountByLtId: Record<string, number> = {};
  const itemMetaByLtId: Record<
    string,
    {
      lt: LeaveType;
      closingBalance: number;
      maxLimit: number;
      eligibleAmount: number;
      carryAmount: number;
      nonCarriedExpired: number;
    }
  > = {};

  const seenLtIds = new Set<string>();

  for (const sel of selectedItems) {
    if (seenLtIds.has(sel.leaveTypeId)) {
      throw new Error(`Duplicate Leave Type "${sel.leaveTypeId}" found in carry-forward selection.`);
    }
    seenLtIds.add(sel.leaveTypeId);

    const lt = leaveTypes.find((l) => l.leaveTypeId === sel.leaveTypeId);
    if (!lt) {
      throw new Error(`Leave Type "${sel.leaveTypeId}" could not be found in Leave Type Management.`);
    }
    if (lt.status !== 'Active') {
      throw new Error(`Leave Type "${lt.leaveTypeName}" is Inactive and cannot be carried forward.`);
    }

    // Check duplicate carry forward record
    const cfDocId = `${employee.employeeId}_${lt.leaveTypeId}_${sourceFY.id}_${targetFY.id}`;
    const alreadyCompleted = existingCFRecords.some(
      (r) =>
        r.status === 'Completed' &&
        (r.id === cfDocId ||
          (r.employeeId === employee.employeeId &&
            r.leaveTypeId === lt.leaveTypeId &&
            r.previousFinancialYearId === sourceFY.id &&
            r.newFinancialYearId === targetFY.id))
    );
    if (alreadyCompleted) {
      throw new Error(
        `Duplicate Carry Forward Blocked: Carry forward for ${employee.employeeName} (${lt.leaveTypeName}) from ${sourceFY.id} to ${targetFY.id} has already been completed.`
      );
    }

    // Check Source FY quota exists and is not already closed
    const sourceQuota = sourceQuotas.find(
      (q) =>
        q.employeeId === employee.employeeId &&
        q.financialYearId === sourceFY.id &&
        q.leaveTypeId === lt.leaveTypeId
    );
    if (!sourceQuota) {
      throw new Error(
        `Carry Forward Blocked: No Source Financial Year (${sourceFY.id}) quota/balance record found for ${employee.employeeName} (${lt.leaveTypeName}).`
      );
    }
    if (sourceQuota.isClosed) {
      throw new Error(
        `Carry Forward Blocked: Source Financial Year (${sourceFY.id}) balance for ${employee.employeeName} (${lt.leaveTypeName}) has already been closed and reset.`
      );
    }

    // Validate minimum service days
    const serviceCheck = checkLeaveServiceEligibility(employee, lt, evaluationDate);
    if (!serviceCheck.eligible) {
      throw new Error(`Service Eligibility Validation Failed: ${serviceCheck.reason}`);
    }

    const closingBalance = calculateSourceClosingBalance({
      sourceQuota,
      employeeId: employee.employeeId,
      sourceFYId: sourceFY.id,
      leaveRecords,
      extensions,
      closures,
      encashmentRecords,
    });

    const cfEval = calculateEligibleCarryForward({ closingBalance, leaveType: lt });
    if (!cfEval.allowed) {
      throw new Error(cfEval.configError || `Carry forward is not allowed for ${lt.leaveTypeName}.`);
    }

    if (closingBalance <= 0 || cfEval.eligibleAmount <= 0) {
      throw new Error(
        `Carry Forward Blocked: ${employee.employeeName} has zero eligible remaining balance (${closingBalance}d) for ${lt.leaveTypeName} in ${sourceFY.id}.`
      );
    }

    const requestedAmount =
      sel.carryAmount !== undefined ? Number(sel.carryAmount) : cfEval.eligibleAmount;
    if (Number.isNaN(requestedAmount) || !Number.isFinite(requestedAmount) || requestedAmount < 0) {
      throw new Error(`Invalid carry forward days specified for ${lt.leaveTypeName}.`);
    }
    if (requestedAmount > cfEval.eligibleAmount) {
      throw new Error(
        `Requested carry forward (${requestedAmount}d) for ${lt.leaveTypeName} exceeds maximum eligible limit (${cfEval.eligibleAmount}d).`
      );
    }

    const nonCarriedExpired = Math.max(0, closingBalance - requestedAmount);

    carriedAmountByLtId[lt.leaveTypeId] = requestedAmount;
    itemMetaByLtId[lt.leaveTypeId] = {
      lt,
      closingBalance,
      maxLimit: cfEval.maxLimit,
      eligibleAmount: cfEval.eligibleAmount,
      carryAmount: requestedAmount,
      nonCarriedExpired,
    };

    cfRecordsToWrite.push({
      id: cfDocId,
      employeeId: employee.employeeId,
      employeeName: employee.employeeName,
      farmId: employee.farm,
      designation: employee.designation,
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      previousFinancialYearId: sourceFY.id,
      newFinancialYearId: targetFY.id,
      closingBalance,
      carryForwardAllowed: true,
      maximumCarryForward: cfEval.maxLimit,
      eligibleCarryForward: cfEval.eligibleAmount,
      actualCarryForward: requestedAmount,
      nonCarriedExpired,
      processingDate: now,
      processedBy: userName || 'Production Manager',
      status: 'Completed',
      remarks: `Carried forward ${requestedAmount} days from ${sourceFY.id} to ${targetFY.id}`,
    });
  }

  // 6. Determine Scenario 1 (Target Quota Exists) vs Scenario 2 (Target Quota Does Not Exist)
  const existingTargetQuotasForEmp = targetQuotas.filter(
    (q) => q.employeeId === employee.employeeId && q.financialYearId === targetFY.id
  );
  const relevantQuotaLeaveTypes = leaveTypes.filter(isRelevantTargetQuotaLeaveType);

  const hasCompletedTargetSetup = Boolean(
    targetSetup &&
      targetSetup.employeeId === employee.employeeId &&
      targetSetup.financialYearId === targetFY.id &&
      targetSetup.isCompleted
  );
  const hasExistingRelevantTargetQuota = existingTargetQuotasForEmp.some((q) =>
    relevantQuotaLeaveTypes.some((lt) => lt.leaveTypeId === q.leaveTypeId)
  );

  const isTargetExisting = hasCompletedTargetSetup || hasExistingRelevantTargetQuota;
  const scenario: CarryForwardScenario = isTargetExisting ? 'existing_target' : 'auto_created_target';

  const targetQuotasToWrite: EmployeeQuota[] = [];
  const targetLeaveBalancesToWrite: CarryForwardExecutionPlan['targetLeaveBalancesToWrite'] = [];
  let targetSetupToWrite: EmployeeQuotaSetup | null = null;
  const leaveTypeSummaries: CarryForwardItemSummary[] = [];

  if (scenario === 'existing_target') {
    // SCENARIO 1: Preserve existing Target FY assigned days & adjustments, add eligible CF dynamically
    for (const sel of selectedItems) {
      const meta = itemMetaByLtId[sel.leaveTypeId];
      const lt = meta.lt;
      const targetQuotaDocId = `${employee.employeeId}_${targetFY.id}_${lt.leaveTypeId}`;
      const existingTQ = existingTargetQuotasForEmp.find(
        (q) => q.id === targetQuotaDocId || q.leaveTypeId === lt.leaveTypeId
      );

      // Base assigned days from existing quota, or setup.basicQuotas, or configured maximumQuota policy
      let baseOriginalQuota = 0;
      if (existingTQ) {
        baseOriginalQuota = Number(existingTQ.originalQuota ?? 0);
      } else if (targetSetup?.basicQuotas && targetSetup.basicQuotas[lt.leaveTypeId] !== undefined) {
        baseOriginalQuota = Number(targetSetup.basicQuotas[lt.leaveTypeId]);
      } else {
        const policyMax = getConfiguredMaximumQuota(lt);
        baseOriginalQuota = policyMax ?? 0;
      }

      const adjustments = existingTQ ? Number(existingTQ.adjustments || 0) : 0;
      const revisedQuota =
        existingTQ && existingTQ.revisedQuota !== undefined && existingTQ.revisedQuota !== null
          ? Number(existingTQ.revisedQuota)
          : baseOriginalQuota + adjustments;

      const existingCF = existingTQ ? Number(existingTQ.carryForward || 0) : 0;
      const newCarryForward = existingCF + meta.carryAmount;

      const used = Array.isArray(leaveRecords)
        ? calculateAuthoritativeLeaveUsage({
            employeeId: employee.employeeId,
            leaveTypeId: lt.leaveTypeId,
            financialYearId: targetFY.id,
            leaveRecords,
            extensions,
            closures,
          }).netUsedDays
        : existingTQ
        ? Number(existingTQ.used || 0)
        : 0;

      let encashed = existingTQ ? Number(existingTQ.encashed || 0) : 0;
      if (isAnnualLeaveType(lt) && Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
        const encRec = encashmentRecords.find(
          (r) =>
            (r.employeeId || '').trim().toLowerCase() === employee.employeeId.trim().toLowerCase() &&
            (!r.financialYearId || r.financialYearId === targetFY.id) &&
            (!r.status || r.status === 'Encashed')
        );
        if (encRec) {
          encashed = Number(encRec.encashedDays || encRec.annualLeaveEncash || 0);
        }
      }

      const remaining = Math.max(0, revisedQuota + newCarryForward - used - encashed);

      const updatedTQ: EmployeeQuota = {
        ...(existingTQ || {}),
        id: targetQuotaDocId,
        employeeId: employee.employeeId,
        employeeName: employee.employeeName,
        farmId: employee.farm,
        designation: employee.designation,
        financialYearId: targetFY.id,
        financialYearName: targetFY.yearName || targetFY.id,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        quotaType: lt.quotaType,
        originalQuota: baseOriginalQuota,
        adjustments,
        revisedQuota,
        carryForward: newCarryForward,
        used,
        ...(isAnnualLeaveType(lt) ? { encashed } : {}),
        remaining,
        createdDate: existingTQ?.createdDate || now,
        createdBy: existingTQ?.createdBy || userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };

      targetQuotasToWrite.push(updatedTQ);

      if (targetFY.status === 'Current') {
        const lbId = `${employee.employeeId}_${lt.leaveTypeId}`;
        targetLeaveBalancesToWrite.push({
          docId: lbId,
          data: {
            id: lbId,
            employeeId: employee.employeeId,
            farmId: employee.farm,
            financialYearId: targetFY.id,
            leaveTypeId: lt.leaveTypeId,
            leaveTypeName: lt.leaveTypeName,
            totalQuota: revisedQuota + newCarryForward,
            used,
            remaining,
            lastUpdated: now,
            lastUpdatedBy: userName || 'Production Manager',
          },
        });
      }

      leaveTypeSummaries.push({
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        sourceClosingBalance: meta.closingBalance,
        maxCarryForwardLimit: meta.maxLimit,
        eligibleCarryForwardDays: meta.eligibleAmount,
        actualCarryForwardDays: meta.carryAmount,
        nonCarriedExpiredDays: meta.nonCarriedExpired,
        targetBaseAssignedDays: revisedQuota + existingCF,
        targetFinalAssignedDays: revisedQuota + newCarryForward,
      });
    }
  } else {
    // SCENARIO 2: Automatically create Target FY quota using dynamic Maximum Quota Policy + eligible CF
    if (relevantQuotaLeaveTypes.length === 0) {
      throw new Error(
        'Cannot auto-create Target Financial Year quota: No active quota-based Leave Types are configured in Leave Type Management.'
      );
    }

    const basicQuotas: Record<string, number> = {};
    let totalEntitlementDays = 0;

    for (const lt of relevantQuotaLeaveTypes) {
      const policyMax = getConfiguredMaximumQuota(lt);
      if (policyMax === null || policyMax < 0) {
        throw new Error(
          `Cannot auto-create Target Financial Year quota: Leave Type "${lt.leaveTypeName}" is missing a valid Maximum Quota Policy.`
        );
      }
      basicQuotas[lt.leaveTypeId] = policyMax;
      totalEntitlementDays += policyMax;
    }

    const setupDocId = `${employee.employeeId}_${targetFY.id}`;
    targetSetupToWrite = {
      id: setupDocId,
      employeeId: employee.employeeId,
      employeeName: employee.employeeName,
      farmId: employee.farm,
      designation: employee.designation,
      financialYearId: targetFY.id,
      isCompleted: true,
      status: 'Completed',
      basicQuotas,
      monthlyOffMonths: [],
      gazettedHolidayIds: [],
      islamicHolidays: {},
      totalEntitlementDays,
      createdDate: targetSetup?.createdDate || now,
      createdBy: targetSetup?.createdBy || userName || 'Production Manager',
      lastUpdated: now,
      lastUpdatedBy: userName || 'Production Manager',
    };

    // Build full list of Target Leave Types to materialize:
    // all relevant quota-based leave types + any additional carried-forward leave types
    const ltsToMaterialize = [...relevantQuotaLeaveTypes];
    for (const sel of selectedItems) {
      if (!ltsToMaterialize.some((l) => l.leaveTypeId === sel.leaveTypeId)) {
        const extraLt = itemMetaByLtId[sel.leaveTypeId]?.lt;
        if (extraLt) ltsToMaterialize.push(extraLt);
      }
    }

    for (const lt of ltsToMaterialize) {
      const isBaseQuotaLt = relevantQuotaLeaveTypes.some((r) => r.leaveTypeId === lt.leaveTypeId);
      const originalQuota = isBaseQuotaLt ? basicQuotas[lt.leaveTypeId] : 0;
      const adjustments = 0;
      const revisedQuota = originalQuota;
      const carriedDays = carriedAmountByLtId[lt.leaveTypeId] ?? 0;

      const used = Array.isArray(leaveRecords)
        ? calculateAuthoritativeLeaveUsage({
            employeeId: employee.employeeId,
            leaveTypeId: lt.leaveTypeId,
            financialYearId: targetFY.id,
            leaveRecords,
            extensions,
            closures,
          }).netUsedDays
        : 0;

      let encashed = 0;
      if (isAnnualLeaveType(lt) && Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
        const encRec = encashmentRecords.find(
          (r) =>
            (r.employeeId || '').trim().toLowerCase() === employee.employeeId.trim().toLowerCase() &&
            (!r.financialYearId || r.financialYearId === targetFY.id) &&
            (!r.status || r.status === 'Encashed')
        );
        if (encRec) {
          encashed = Number(encRec.encashedDays || encRec.annualLeaveEncash || 0);
        }
      }

      const remaining = Math.max(0, revisedQuota + carriedDays - used - encashed);
      const targetQuotaDocId = `${employee.employeeId}_${targetFY.id}_${lt.leaveTypeId}`;

      const newTQ: EmployeeQuota = {
        id: targetQuotaDocId,
        employeeId: employee.employeeId,
        employeeName: employee.employeeName,
        farmId: employee.farm,
        designation: employee.designation,
        financialYearId: targetFY.id,
        financialYearName: targetFY.yearName || targetFY.id,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        quotaType: lt.quotaType,
        originalQuota,
        adjustments,
        revisedQuota,
        carryForward: carriedDays,
        used,
        ...(isAnnualLeaveType(lt) ? { encashed } : {}),
        remaining,
        createdDate: now,
        createdBy: userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };

      targetQuotasToWrite.push(newTQ);

      if (targetFY.status === 'Current') {
        const lbId = `${employee.employeeId}_${lt.leaveTypeId}`;
        targetLeaveBalancesToWrite.push({
          docId: lbId,
          data: {
            id: lbId,
            employeeId: employee.employeeId,
            farmId: employee.farm,
            financialYearId: targetFY.id,
            leaveTypeId: lt.leaveTypeId,
            leaveTypeName: lt.leaveTypeName,
            totalQuota: revisedQuota + carriedDays,
            used,
            remaining,
            lastUpdated: now,
            lastUpdatedBy: userName || 'Production Manager',
          },
        });
      }

      if (itemMetaByLtId[lt.leaveTypeId]) {
        const meta = itemMetaByLtId[lt.leaveTypeId];
        leaveTypeSummaries.push({
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          sourceClosingBalance: meta.closingBalance,
          maxCarryForwardLimit: meta.maxLimit,
          eligibleCarryForwardDays: meta.eligibleAmount,
          actualCarryForwardDays: meta.carryAmount,
          nonCarriedExpiredDays: meta.nonCarriedExpired,
          targetBaseAssignedDays: revisedQuota,
          targetFinalAssignedDays: revisedQuota + carriedDays,
        });
      }
    }
  }

  // 7. Reset ALL Source Financial Year Leave Type Remaining Balances to 0 (preserving historical audit data)
  const sourceQuotasToReset: EmployeeQuota[] = [];
  const handledSourceLtIds = new Set<string>();

  const existingSourceQuotasForEmp = sourceQuotas.filter(
    (q) => q.employeeId === employee.employeeId && q.financialYearId === sourceFY.id
  );

  for (const sq of existingSourceQuotasForEmp) {
    handledSourceLtIds.add(sq.leaveTypeId);
    const prevRemaining =
      sq.quotaType === 'Unlimited'
        ? 0
        : calculateSourceClosingBalance({
            sourceQuota: sq,
            employeeId: employee.employeeId,
            sourceFYId: sourceFY.id,
            leaveRecords,
            extensions,
            closures,
            encashmentRecords,
          });
    const carriedFromSq = carriedAmountByLtId[sq.leaveTypeId] ?? 0;
    const expiredAmount =
      sq.quotaType === 'Unlimited' ? 0 : Math.max(0, prevRemaining - carriedFromSq);

    sourceQuotasToReset.push({
      ...sq,
      closingBalance: sq.closingBalance !== undefined ? sq.closingBalance : prevRemaining,
      expiredAmount,
      remaining: 0,
      isClosed: true,
      lastUpdated: now,
      lastUpdatedBy: userName || 'Production Manager',
    });
  }

  // Also ensure any Source FY setup basicQuotas that weren't materialized in EmployeeQuotas are closed with remaining = 0
  if (sourceSetup && sourceSetup.employeeId === employee.employeeId && sourceSetup.financialYearId === sourceFY.id && sourceSetup.basicQuotas) {
    for (const [ltId, basicVal] of Object.entries(sourceSetup.basicQuotas)) {
      if (handledSourceLtIds.has(ltId)) continue;
      const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
      if (!lt) continue;
      handledSourceLtIds.add(ltId);

      const originalQ = Number(basicVal || 0);
      const used = Array.isArray(leaveRecords)
        ? calculateAuthoritativeLeaveUsage({
            employeeId: employee.employeeId,
            leaveTypeId: ltId,
            financialYearId: sourceFY.id,
            leaveRecords,
            extensions,
            closures,
          }).netUsedDays
        : 0;
      const prevRemaining = Math.max(0, originalQ - used);
      const carriedFromSq = carriedAmountByLtId[ltId] ?? 0;
      const expiredAmount = Math.max(0, prevRemaining - carriedFromSq);

      sourceQuotasToReset.push({
        id: `${employee.employeeId}_${sourceFY.id}_${ltId}`,
        employeeId: employee.employeeId,
        employeeName: employee.employeeName,
        farmId: employee.farm,
        designation: employee.designation,
        financialYearId: sourceFY.id,
        financialYearName: sourceFY.yearName || sourceFY.id,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        quotaType: lt.quotaType,
        originalQuota: originalQ,
        adjustments: 0,
        revisedQuota: originalQ,
        carryForward: 0,
        used,
        remaining: 0,
        closingBalance: prevRemaining,
        expiredAmount,
        isClosed: true,
        createdDate: sourceSetup.createdDate || now,
        createdBy: sourceSetup.createdBy || userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      });
    }
  }

  // Build summary metrics
  const totalCarriedDays = cfRecordsToWrite.reduce((sum, r) => sum + (r.actualCarryForward || 0), 0);
  const alSummary = leaveTypeSummaries.find((s) =>
    isAnnualLeaveType(leaveTypes.find((l) => l.leaveTypeId === s.leaveTypeId))
  );

  // If AL wasn't in carried items (e.g., future custom leave type was carried alone), read AL target quota
  let finalAnnualAssignedDays = alSummary?.targetFinalAssignedDays ?? 0;
  if (!alSummary) {
    const alLt = leaveTypes.find(isAnnualLeaveType);
    if (alLt) {
      const targetAlQ = targetQuotasToWrite.find((q) => q.leaveTypeId === alLt.leaveTypeId)
        || existingTargetQuotasForEmp.find((q) => q.leaveTypeId === alLt.leaveTypeId);
      if (targetAlQ) {
        finalAnnualAssignedDays = Number(targetAlQ.revisedQuota ?? targetAlQ.originalQuota ?? 0) + Number(targetAlQ.carryForward ?? 0);
      }
    }
  }

  const successMessage =
    scenario === 'existing_target' ? SCENARIO_1_SUCCESS_MESSAGE : SCENARIO_2_SUCCESS_MESSAGE;

  return {
    scenario,
    successMessage,
    carryForwardRecordsToWrite: cfRecordsToWrite,
    targetSetupToWrite,
    targetQuotasToWrite,
    targetLeaveBalancesToWrite,
    sourceQuotasToReset,
    summary: {
      employeeId: employee.employeeId,
      employeeName: employee.employeeName,
      farmId: employee.farm,
      sourceFYId: sourceFY.id,
      targetFYId: targetFY.id,
      scenario,
      targetQuotaNewlyCreated: scenario === 'auto_created_target',
      totalCarriedDays,
      annualCarriedDays: alSummary?.actualCarryForwardDays ?? totalCarriedDays,
      finalAnnualAssignedDays,
      sourceQuotasResetCount: sourceQuotasToReset.length,
      leaveTypeSummaries,
    },
  };
};

function handleFirestoreCarryForwardError(error: unknown, operation: string): Error {
  const errObj = error as { code?: string; message?: string };
  const errCode = errObj?.code || 'unknown';
  const errMsg = errObj?.message || String(error);
  console.error('Firestore Carry Forward Error:', {
    operation,
    code: errCode,
    message: errMsg,
  });
  if (errCode === 'permission-denied') {
    return new Error(
      `Permission Denied during ${operation}: You do not have sufficient Firestore permissions to update quotas or quota setup records.`
    );
  }
  return error instanceof Error ? error : new Error(errMsg);
}

export interface ExecuteCarryForwardTransactionParams {
  db: Firestore;
  employee: Employee;
  sourceFY: FinancialYear | null | undefined;
  targetFY: FinancialYear | null | undefined;
  leaveTypes: LeaveType[];
  selectedItems: CarryForwardSelectionItem[];
  leaveRecords?: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  encashmentRecords?: any[];
  userName?: string;
  userProfile?: UserProfile | null;
  selectedFarmId?: string | null;
  referenceDate?: string;
}

/**
 * Atomically executes Step 3 ("Confirm & Apply Carry Forward") inside a single Firestore `runTransaction`.
 * Discovers all existing Source/Target quotas and CarryForwardRecords for the employee, locks and reads
 * them atomically inside the transaction, validates & computes the execution plan, and commits all
 * target creations/updates, CarryForwardRecords, LeaveBalances, and Source FY balance resets together.
 * Any validation error or write failure rolls back the entire transaction with zero partial updates.
 */
export const executeCarryForwardStep3Transaction = async ({
  db,
  employee,
  sourceFY,
  targetFY,
  leaveTypes,
  selectedItems,
  leaveRecords,
  extensions = [],
  closures = [],
  encashmentRecords = [],
  userName = 'Production Manager',
  userProfile = null,
  selectedFarmId = null,
  referenceDate,
}: ExecuteCarryForwardTransactionParams): Promise<CarryForwardExecutionPlan> => {
  if (!employee) {
    throw new Error('Selected employee record could not be found.');
  }
  if (!sourceFY || !targetFY) {
    throw new Error('Both Source Financial Year and Target Financial Year are required.');
  }

  try {
    // Pre-discover existing EmployeeQuotas & CarryForwardRecords IDs for this employee so they can all be read inside runTransaction
    const [empQuotasSnap, empCFSnap] = await Promise.all([
      getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', employee.employeeId))),
      getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', employee.employeeId))),
    ]);

    const quotaRefMap = new Map<string, DocumentReference>();
    const cfRefMap = new Map<string, DocumentReference>();

    empQuotasSnap.docs.forEach((d) => {
      quotaRefMap.set(d.id, d.ref);
    });
    empCFSnap.docs.forEach((d) => {
      cfRefMap.set(d.id, d.ref);
    });

    // Also include deterministic references for active quota leave types and selected items
    const relevantLts = leaveTypes.filter(isRelevantTargetQuotaLeaveType);
    for (const lt of relevantLts) {
      const srcQId = `${employee.employeeId}_${sourceFY.id}_${lt.leaveTypeId}`;
      const tgtQId = `${employee.employeeId}_${targetFY.id}_${lt.leaveTypeId}`;
      if (!quotaRefMap.has(srcQId)) quotaRefMap.set(srcQId, doc(db, 'EmployeeQuotas', srcQId));
      if (!quotaRefMap.has(tgtQId)) quotaRefMap.set(tgtQId, doc(db, 'EmployeeQuotas', tgtQId));
    }
    for (const sel of selectedItems) {
      const srcQId = `${employee.employeeId}_${sourceFY.id}_${sel.leaveTypeId}`;
      const tgtQId = `${employee.employeeId}_${targetFY.id}_${sel.leaveTypeId}`;
      const cfId = `${employee.employeeId}_${sel.leaveTypeId}_${sourceFY.id}_${targetFY.id}`;
      if (!quotaRefMap.has(srcQId)) quotaRefMap.set(srcQId, doc(db, 'EmployeeQuotas', srcQId));
      if (!quotaRefMap.has(tgtQId)) quotaRefMap.set(tgtQId, doc(db, 'EmployeeQuotas', tgtQId));
      if (!cfRefMap.has(cfId)) cfRefMap.set(cfId, doc(db, 'CarryForwardRecords', cfId));
    }

    const sourceSetupRef = doc(db, 'EmployeeQuotaSetups', `${employee.employeeId}_${sourceFY.id}`);
    const targetSetupRef = doc(db, 'EmployeeQuotaSetups', `${employee.employeeId}_${targetFY.id}`);

    const quotaRefs = Array.from(quotaRefMap.values());
    const cfRefs = Array.from(cfRefMap.values());

    const plan = await runTransaction(db, async (transaction) => {
      // 1. ALL READS FIRST (Firestore transaction requirement)
      const [sourceSetupSnap, targetSetupSnap, quotaSnaps, cfSnaps] = await Promise.all([
        transaction.get(sourceSetupRef),
        transaction.get(targetSetupRef),
        Promise.all(quotaRefs.map((ref) => transaction.get(ref))),
        Promise.all(cfRefs.map((ref) => transaction.get(ref))),
      ]);

      const sourceSetup = sourceSetupSnap.exists() ? (sourceSetupSnap.data() as EmployeeQuotaSetup) : null;
      const targetSetup = targetSetupSnap.exists() ? (targetSetupSnap.data() as EmployeeQuotaSetup) : null;

      const allEmpQuotas: EmployeeQuota[] = quotaSnaps
        .filter((s) => s.exists())
        .map((s) => s.data() as EmployeeQuota);

      const sourceQuotas = allEmpQuotas.filter((q) => q.financialYearId === sourceFY.id);
      const targetQuotas = allEmpQuotas.filter((q) => q.financialYearId === targetFY.id);

      const existingCFRecords: CarryForwardRecord[] = cfSnaps
        .filter((s) => s.exists())
        .map((s) => s.data() as CarryForwardRecord);

      // 2. VALIDATE & BUILD PLAN
      const executionPlan = buildCarryForwardExecutionPlan({
        employee,
        sourceFY,
        targetFY,
        leaveTypes,
        selectedItems,
        sourceQuotas,
        targetQuotas,
        sourceSetup,
        targetSetup,
        existingCFRecords,
        leaveRecords,
        extensions,
        closures,
        encashmentRecords,
        userName,
        userProfile,
        selectedFarmId,
        referenceDate,
      });

      // Verify Firestore 500-write transaction limit safely
      const totalWrites =
        executionPlan.carryForwardRecordsToWrite.length +
        (executionPlan.targetSetupToWrite ? 1 : 0) +
        executionPlan.targetQuotasToWrite.length +
        executionPlan.targetLeaveBalancesToWrite.length +
        executionPlan.sourceQuotasToReset.length;

      if (totalWrites > 480) {
        throw new Error(
          `Atomic batch size (${totalWrites}) exceeds single transaction safety limit. Please contact administrator.`
        );
      }

      // 3. ALL WRITES ATOMICALLY
      if (executionPlan.targetSetupToWrite) {
        transaction.set(
          targetSetupRef,
          removeUndefinedFields(executionPlan.targetSetupToWrite),
          { merge: true }
        );
      }

      for (const tq of executionPlan.targetQuotasToWrite) {
        transaction.set(
          doc(db, 'EmployeeQuotas', tq.id),
          removeUndefinedFields(tq),
          { merge: true }
        );
      }

      for (const lb of executionPlan.targetLeaveBalancesToWrite) {
        transaction.set(
          doc(db, 'LeaveBalances', lb.docId),
          removeUndefinedFields(lb.data),
          { merge: true }
        );
      }

      for (const sq of executionPlan.sourceQuotasToReset) {
        transaction.set(
          doc(db, 'EmployeeQuotas', sq.id),
          removeUndefinedFields(sq),
          { merge: true }
        );
      }

      for (const cf of executionPlan.carryForwardRecordsToWrite) {
        transaction.set(
          doc(db, 'CarryForwardRecords', cf.id),
          removeUndefinedFields(cf),
          { merge: true }
        );
      }

      return executionPlan;
    });

    return plan;
  } catch (err) {
    throw handleFirestoreCarryForwardError(err, 'executeCarryForwardStep3Transaction');
  }
};
