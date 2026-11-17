import React, { useState, useMemo, useRef, useEffect } from 'react';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  hasSubModulePermission,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
} from '../../utils/permissionUtils';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  CarryForwardRecord,
  LeaveRecord,
  Farm,
} from '../../types';
import {
  calculateSourceClosingBalance,
  calculateEligibleCarryForward,
  executeCarryForwardStep3Transaction,
  isRelevantTargetQuotaLeaveType,
  getConfiguredMaximumQuota,
  isAnnualLeaveType,
  checkAnnualLeaveCarryForwardEligibility,
  isEmployeeEligibleForAnnualLeaveCarryForward,
  type CarryForwardExecutionSummary,
} from '../../utils/carryForwardUtils';
import { calculateEmployeeServiceDays } from '../../utils/serviceCalculator';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  X,
  Sparkles,
  History,
  Check,
  ChevronDown,
  User,
  AlertCircle,
} from 'lucide-react';

interface CarryForwardTabProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  quotas: EmployeeQuota[];
  quotaSetups?: EmployeeQuotaSetup[];
  carryForwardRecords: CarryForwardRecord[];
  leaveRecords?: LeaveRecord[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
  onUpdateCarryForward?: (
    newRecords: CarryForwardRecord[],
    updatedQuotas: EmployeeQuota[],
    updatedSetup?: EmployeeQuotaSetup | null
  ) => void;
}

export interface CheckPendingCarryForwardParams {
  employee: Employee;
  sourceFYId: string;
  targetFYId: string;
  eligibleLeaveTypes: LeaveType[];
  carryForwardRecords: CarryForwardRecord[];
  quotas: EmployeeQuota[];
}

/**
 * Determine whether an employee has eligible Annual Leave pending carry-forward based on three mandatory conditions:
 * 1. Source Annual Leave Balance > 0.
 * 2. Minimum Service of 365 Days (serviceDays >= 365 up to actual current date).
 * 3. No Previous Carry Forward Processing for the selected Source and Target FY combination (status === 'Completed').
 */
export const hasEmployeePendingCarryForward = ({
  employee,
  sourceFYId,
  targetFYId,
  eligibleLeaveTypes,
  carryForwardRecords,
  quotas,
  quotaSetups = [],
  leaveRecords,
  currentDate,
}: CheckPendingCarryForwardParams & {
  quotaSetups?: EmployeeQuotaSetup[];
  leaveRecords?: LeaveRecord[];
  currentDate?: Date | string | null;
}): boolean => {
  return checkAnnualLeaveCarryForwardEligibility({
    employee,
    sourceFYId,
    targetFYId,
    leaveTypes: eligibleLeaveTypes,
    carryForwardRecords,
    quotas,
    quotaSetups,
    leaveRecords,
    currentDate,
  }).eligible;
};

export const CarryForwardTab: React.FC<CarryForwardTabProps> = ({
  employees,
  farms,
  leaveTypes,
  financialYears,
  selectedFYId,
  quotas,
  quotaSetups = [],
  carryForwardRecords,
  leaveRecords,
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
  onUpdateCarryForward,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const canProcessCarryForward = hasSubModulePermission(userProfile, 'quotas', 'carry_forward', 'carry_forward');
  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const effectiveAllFarms = effectiveScope === 'ALL';

  // Wizard steps: 1: Select FYs & Employees, 2: Review Amounts, 3: Summary & Confirm, 4: History View
  const [activeView, setActiveView] = useState<'wizard' | 'history'>(canProcessCarryForward ? 'wizard' : 'history');
  const [wizardStep, setWizardStep] = useState<number>(1);

  // Target FY and Source FY calculated chronologically and strictly per specifications
  const sortedFYs = useMemo(() => {
    return [...financialYears].sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [financialYears]);

  const computedTargetFY = useMemo(() => {
    return financialYears.find((f) => f.status === 'Current') || null;
  }, [financialYears]);

  const computedSourceFY = useMemo(() => {
    if (!computedTargetFY) return null;
    const targetIdx = sortedFYs.findIndex((f) => f.id === computedTargetFY.id);
    return targetIdx > 0 ? sortedFYs[targetIdx - 1] : null;
  }, [computedTargetFY, sortedFYs]);

  const isSourceFYClosed = computedSourceFY?.status === 'Closed';
  const hasFYError = !computedTargetFY || !computedSourceFY || !isSourceFYClosed;

  const fyErrorText = useMemo(() => {
    if (!computedTargetFY) {
      return "No active (Current) Financial Year found in the database. Please define a Current Financial Year under Financial Year Management first.";
    }
    if (!computedSourceFY) {
      return `No chronologically adjacent previous Financial Year found for target ${computedTargetFY.yearName} (${computedTargetFY.id}). Carry forward requires a chronologically adjacent previous year.`;
    }
    if (!isSourceFYClosed) {
      return `The immediately previous Financial Year ${computedSourceFY.yearName} (${computedSourceFY.id}) is not closed. It must be explicitly CLOSED/eligible under Financial Year Management before carrying forward closing balances.`;
    }
    return null;
  }, [computedTargetFY, computedSourceFY, isSourceFYClosed]);

  const [sourceFYId, setSourceFYId] = useState<string>('');
  const [targetFYId, setTargetFYId] = useState<string>('');

  React.useEffect(() => {
    if (computedSourceFY?.id) {
      setSourceFYId(computedSourceFY.id);
    }
    if (computedTargetFY?.id) {
      setTargetFYId(computedTargetFY.id);
    }
    setSelectedEmpId('');
    setSelectedRecordIds([]);
    setCarryForwardAmounts({});
  }, [computedSourceFY, computedTargetFY]);

  const [selectedEmpId, setSelectedEmpId] = useState<string>('');
  const [empSearchQuery, setEmpSearchQuery] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [lastAppliedSummary, setLastAppliedSummary] = useState<CarryForwardExecutionSummary | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Selected employee object
  const selectedEmployee = useMemo(() => {
    return employees.find((e) => e.employeeId === selectedEmpId) || null;
  }, [employees, selectedEmpId]);

  // Leave types eligible for carry forward from Leave Types master
  const eligibleLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => lt.status === 'Active' && lt.allowCarryForward);
  }, [leaveTypes]);

  // Available employees scoped by permissions and filtered strictly to those satisfying all three mandatory eligibility conditions:
  // 1. Positive Source Annual Leave Balance (strictly > 0).
  // 2. Minimum Service of 365 Days (serviceDays >= 365 up to actual current date).
  // 3. No Previous Carry Forward Processing for the selected Source and Target FY combination (status === 'Completed').
  useEffect(() => {
    setSelectedEmpId('');
    setSelectedRecordIds([]);
    setCarryForwardAmounts({});
    setWizardStep(1);
  }, [selectedFarmId]);

  const availableEmployees = useMemo(() => {
    return employees
      .filter((emp) => {
        if ((emp.employmentStatus as string) === 'Inactive' || emp.employeeStatus === 'Inactive') return false;
        const payroll = (emp.payrollStatus || '').trim().toLowerCase();
        if (payroll === 'daily wager' || payroll === 'dailywager') return false;
        if (
          userProfile
            ? !isInActiveFarmScope(userProfile, selectedFarmId, emp.farm)
            : !isPM && userFarmId && emp.farm !== userFarmId
        ) {
          return false;
        }
        return isEmployeeEligibleForAnnualLeaveCarryForward({
          employee: emp,
          sourceFYId,
          targetFYId,
          leaveTypes,
          carryForwardRecords,
          quotas,
          quotaSetups,
          leaveRecords,
        });
      })
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }, [
    employees,
    userProfile,
    selectedFarmId,
    isPM,
    userFarmId,
    sourceFYId,
    targetFYId,
    leaveTypes,
    carryForwardRecords,
    quotas,
    quotaSetups,
    leaveRecords,
  ]);

  const scopedCarryForwardRecords = useMemo(() => {
    if (effectiveAllFarms) return carryForwardRecords;
    const accessibleIds = new Set(
      employees
        .filter((e) => !userProfile || isInActiveFarmScope(userProfile, selectedFarmId, e.farm))
        .map((e) => e.employeeId)
    );
    return carryForwardRecords.filter(
      (r) =>
        (userProfile
          ? isInActiveFarmScope(userProfile, selectedFarmId, r.farmId)
          : !userFarmId || r.farmId === userFarmId) || accessibleIds.has(r.employeeId)
    );
  }, [carryForwardRecords, effectiveAllFarms, employees, userProfile, selectedFarmId, userFarmId]);

  // Dynamically filter matching employees by complete or partial ID or Name (case-insensitive)
  const matchingEmployees = useMemo(() => {
    const q = empSearchQuery.toLowerCase().trim();
    if (!q) return availableEmployees;
    return availableEmployees.filter((emp) => {
      const matchName = (emp.employeeName || '').toLowerCase().includes(q);
      const matchId = (emp.employeeId || '').toLowerCase().includes(q);
      return matchName || matchId;
    });
  }, [availableEmployees, empSearchQuery]);

  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmpId(emp.employeeId);
    setEmpSearchQuery('');
    setIsDropdownOpen(false);

    // Auto-select pending eligible records for this employee
    const pendingIds: string[] = [];
    const amounts: Record<string, number> = {};
    eligibleLeaveTypes.forEach((lt) => {
      const recId = `${emp.employeeId}_${lt.leaveTypeId}_${sourceFYId}_${targetFYId}`;
      const existing = carryForwardRecords.find((r) => r.id === recId && r.status === 'Completed');
      if (existing) return;

      const sourceQuota = quotas.find(
        (q) => q.employeeId === emp.employeeId && q.financialYearId === sourceFYId && q.leaveTypeId === lt.leaveTypeId
      );

      const closingBalance = calculateSourceClosingBalance({
        sourceQuota,
        employeeId: emp.employeeId,
        sourceFYId,
        leaveRecords,
      });

      const cfEval = calculateEligibleCarryForward({
        closingBalance,
        leaveType: lt,
      });

      if (cfEval.allowed && cfEval.eligibleAmount > 0) {
        pendingIds.push(recId);
        amounts[recId] = cfEval.eligibleAmount;
      }
    });

    setSelectedRecordIds(pendingIds);
    setCarryForwardAmounts(amounts);
  };

  const handleClearEmployee = () => {
    setSelectedEmpId('');
    setEmpSearchQuery('');
    setIsDropdownOpen(false);
    setSelectedRecordIds([]);
    setCarryForwardAmounts({});
  };

  // Selected items to carry forward: map recordId -> actual carry forward amount
  const [carryForwardAmounts, setCarryForwardAmounts] = useState<Record<string, number>>({});
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);

  // Compute actual closing balances from source Financial Year ONLY for selected employee
  const candidateItems = useMemo(() => {
    if (!selectedEmployee) return [];

    const list: {
      id: string; // ${employeeId}_${leaveTypeId}_${sourceFYId}_${targetFYId}
      employee: Employee;
      leaveType: LeaveType;
      closingBalance: number;
      maxLimit: number;
      eligibleAmount: number;
      configError?: string;
      isAlreadyProcessed: boolean;
      existingRecord?: CarryForwardRecord;
    }[] = [];

    eligibleLeaveTypes.forEach((lt) => {
      const recId = `${selectedEmployee.employeeId}_${lt.leaveTypeId}_${sourceFYId}_${targetFYId}`;
      const existing = carryForwardRecords.find((r) => r.id === recId && r.status === 'Completed');

      // Find source FY quota
      const sourceQuota = quotas.find(
        (q) => q.employeeId === selectedEmployee.employeeId && q.financialYearId === sourceFYId && q.leaveTypeId === lt.leaveTypeId
      );

      const closingBalance = calculateSourceClosingBalance({
        sourceQuota,
        employeeId: selectedEmployee.employeeId,
        sourceFYId,
        leaveRecords,
      });

      const cfEval = calculateEligibleCarryForward({
        closingBalance,
        leaveType: lt,
      });

      list.push({
        id: recId,
        employee: selectedEmployee,
        leaveType: lt,
        closingBalance,
        maxLimit: cfEval.maxLimit,
        eligibleAmount: cfEval.eligibleAmount,
        configError: cfEval.configError,
        isAlreadyProcessed: !!existing,
        existingRecord: existing,
      });
    });

    return list;
  }, [selectedEmployee, eligibleLeaveTypes, sourceFYId, targetFYId, quotas, carryForwardRecords, leaveRecords]);

  // Initial selection of records that have eligible amount > 0 and not already processed
  const pendingEligibleItems = useMemo(() => {
    return candidateItems.filter((item) => item.eligibleAmount > 0 && !item.isAlreadyProcessed);
  }, [candidateItems]);

  const handleSelectAllPending = () => {
    const ids = pendingEligibleItems.map((i) => i.id);
    setSelectedRecordIds(ids);
    const amounts: Record<string, number> = {};
    pendingEligibleItems.forEach((i) => {
      amounts[i.id] = i.eligibleAmount;
    });
    setCarryForwardAmounts(amounts);
  };

  const handleDeselectAll = () => {
    setSelectedRecordIds([]);
  };

  const toggleSelectRecord = (item: (typeof candidateItems)[0]) => {
    if (selectedRecordIds.includes(item.id)) {
      setSelectedRecordIds((prev) => prev.filter((id) => id !== item.id));
    } else {
      setSelectedRecordIds((prev) => [...prev, item.id]);
      if (carryForwardAmounts[item.id] === undefined) {
        setCarryForwardAmounts((prev) => ({ ...prev, [item.id]: item.eligibleAmount }));
      }
    }
  };

  // Selected items to carry forward
  const itemsToProcess = useMemo(() => {
    return candidateItems.filter((i) => selectedRecordIds.includes(i.id));
  }, [candidateItems, selectedRecordIds]);

  const totalCarriedDays = useMemo(() => {
    return itemsToProcess.reduce((sum, i) => sum + (carryForwardAmounts[i.id] ?? i.eligibleAmount), 0);
  }, [itemsToProcess, carryForwardAmounts]);

  // Preview Target FY scenario for Step 3 summary display
  const step3TargetPreview = useMemo(() => {
    if (!selectedEmployee || !targetFYId) return null;
    const empTargetSetup = quotaSetups.find(
      (s) => s.employeeId === selectedEmployee.employeeId && s.financialYearId === targetFYId && s.isCompleted
    );
    const empTargetQuotas = quotas.filter(
      (q) => q.employeeId === selectedEmployee.employeeId && q.financialYearId === targetFYId
    );
    const relevantLts = leaveTypes.filter(isRelevantTargetQuotaLeaveType);
    const hasExistingTargetQuota =
      Boolean(empTargetSetup) ||
      empTargetQuotas.some((q) => relevantLts.some((lt) => lt.leaveTypeId === q.leaveTypeId));

    const itemPreviews = itemsToProcess.map((item) => {
      const carryAmount = Math.max(0, carryForwardAmounts[item.id] ?? item.eligibleAmount);
      const existingTQ = empTargetQuotas.find((q) => q.leaveTypeId === item.leaveType.leaveTypeId);
      let currentTargetAssigned = 0;
      if (hasExistingTargetQuota) {
        const baseQ = existingTQ
          ? Number(existingTQ.revisedQuota ?? existingTQ.originalQuota ?? 0)
          : Number(empTargetSetup?.basicQuotas?.[item.leaveType.leaveTypeId] ?? getConfiguredMaximumQuota(item.leaveType) ?? 0);
        currentTargetAssigned = baseQ + Number(existingTQ?.carryForward || 0);
      } else {
        currentTargetAssigned = Number(getConfiguredMaximumQuota(item.leaveType) ?? 0);
      }
      return {
        ...item,
        carryAmount,
        currentTargetAssigned,
        finalTargetAssigned: currentTargetAssigned + carryAmount,
      };
    });

    return {
      hasExistingTargetQuota,
      itemPreviews,
      autoCreatedQuotaTypes: !hasExistingTargetQuota
        ? relevantLts.map((lt) => {
            const carried = itemsToProcess.find((i) => i.leaveType.leaveTypeId === lt.leaveTypeId);
            const carryAmt = carried ? Math.max(0, carryForwardAmounts[carried.id] ?? carried.eligibleAmount) : 0;
            const maxPolicy = Number(getConfiguredMaximumQuota(lt) ?? 0);
            return {
              leaveTypeId: lt.leaveTypeId,
              leaveTypeName: lt.leaveTypeName,
              maxPolicy,
              carryAmt,
              finalAssigned: maxPolicy + carryAmt,
              isAnnual: isAnnualLeaveType(lt),
            };
          })
        : [],
    };
  }, [selectedEmployee, targetFYId, quotaSetups, quotas, leaveTypes, itemsToProcess, carryForwardAmounts]);

  // Confirmation & Save (Atomic Firestore Transaction supporting Scenario 1 & Scenario 2 + Source FY Reset)
  const handleConfirmAndProcess = async () => {
    if (itemsToProcess.length === 0 || !selectedEmployee) return;
    if (
      !canProcessCarryForward ||
      (userProfile &&
        itemsToProcess.some((item) => !isInActiveFarmScope(userProfile, selectedFarmId, item.employee.farm)))
    ) {
      setNotification({
        type: 'error',
        text: 'Permission Denied: You do not have carry-forward privileges for one or more selected employees.',
      });
      return;
    }

    // Pre-flight check: Revalidate employee eligibility prior to executing carry-forward
    const eligibility = checkAnnualLeaveCarryForwardEligibility({
      employee: selectedEmployee,
      sourceFYId,
      targetFYId,
      leaveTypes,
      quotas,
      carryForwardRecords,
      quotaSetups,
      leaveRecords,
    });
    if (!eligibility.eligible) {
      setNotification({
        type: 'error',
        text: `Carry Forward Blocked: ${eligibility.failedConditions.join(' ')}`,
      });
      return;
    }

    setSaving(true);
    setNotification(null);
    setLastAppliedSummary(null);

    try {
      const selectedItemsPayload = itemsToProcess.map((item) => ({
        leaveTypeId: item.leaveType.leaveTypeId,
        carryAmount: Math.max(0, carryForwardAmounts[item.id] ?? item.eligibleAmount),
      }));

      const plan = await executeCarryForwardStep3Transaction({
        db,
        employee: selectedEmployee,
        sourceFY: computedSourceFY,
        targetFY: computedTargetFY,
        leaveTypes,
        selectedItems: selectedItemsPayload,
        leaveRecords,
        userName: userName || 'Production Manager',
        userProfile,
        selectedFarmId,
      });

      setNotification({
        type: 'success',
        text: plan.successMessage,
      });
      setLastAppliedSummary(plan.summary);

      setSelectedRecordIds([]);
      setCarryForwardAmounts({});
      setSelectedEmpId('');
      setWizardStep(1);

      const allUpdatedQuotas = [...plan.targetQuotasToWrite, ...plan.sourceQuotasToReset];
      if (onUpdateCarryForward) {
        onUpdateCarryForward(plan.carryForwardRecordsToWrite, allUpdatedQuotas, plan.targetSetupToWrite);
      } else {
        await onRefreshData();
      }
    } catch (err: any) {
      console.error('Failed to process carry forward:', err);
      setNotification({
        type: 'error',
        text: err?.message || 'Failed to process carry forward. No changes were committed.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Controls & Navigation */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">Annual Carry Forward Wizard</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Explicitly carry forward eligible closing leave balances between source and target Financial Years.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canProcessCarryForward && (
            <button
              type="button"
              onClick={() => setActiveView('wizard')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeView === 'wizard' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Carry Forward Wizard
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveView('history')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeView === 'history' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Processed Records ({scopedCarryForwardRecords.filter((r) => r.newFinancialYearId === targetFYId).length})</span>
          </button>
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs space-y-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              {notification.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <span className="font-semibold leading-relaxed">{notification.text}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setNotification(null);
                setLastAppliedSummary(null);
              }}
              className="cursor-pointer text-slate-400 hover:text-slate-600 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {notification.type === 'success' && lastAppliedSummary && (
            <div className="pt-2.5 border-t border-emerald-200/80 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-[11px]">
              <div>
                <span className="text-emerald-700/80 block">Employee Name</span>
                <strong className="text-emerald-950 font-bold">
                  {lastAppliedSummary.employeeName} ({lastAppliedSummary.employeeId})
                </strong>
              </div>
              <div>
                <span className="text-emerald-700/80 block">Source Financial Year</span>
                <strong className="text-emerald-950 font-mono">{lastAppliedSummary.sourceFYId}</strong>
              </div>
              <div>
                <span className="text-emerald-700/80 block">Target Financial Year</span>
                <strong className="text-emerald-950 font-mono">{lastAppliedSummary.targetFYId}</strong>
              </div>
              <div>
                <span className="text-emerald-700/80 block">Eligible Carry Forward Days</span>
                <strong className="text-emerald-950 font-bold">+{lastAppliedSummary.totalCarriedDays} Days</strong>
              </div>
              <div>
                <span className="text-emerald-700/80 block">Final Annual Assigned Days</span>
                <strong className="text-emerald-950 font-bold">{lastAppliedSummary.finalAnnualAssignedDays} Days</strong>
              </div>
              <div>
                <span className="text-emerald-700/80 block">Target Quota Status</span>
                <strong className="text-emerald-950 font-bold">
                  {lastAppliedSummary.targetQuotaNewlyCreated
                    ? 'Newly Created Automatically'
                    : 'Already Existed (Updated)'}
                </strong>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 1: WIZARD MODE */}
      {activeView === 'wizard' && (
        <div className="space-y-6">
          {/* Wizard Header Progress */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-800">Wizard Step {wizardStep} of 2:</span>
              <span className="text-slate-500">
                {wizardStep === 1
                  ? 'Select Financial Years & Eligible Employees'
                  : 'Final Confirmation & Commit'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 font-bold">
              <span className={`px-2 py-0.5 rounded-lg ${wizardStep === 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                1
              </span>
              <span className="text-slate-300">→</span>
              <span className={`px-2 py-0.5 rounded-lg ${wizardStep === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                2
              </span>
            </div>
          </div>

          {/* STEP 1: SELECT YEARS & ELIGIBLE EMPLOYEES */}
          {wizardStep === 1 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
              {/* Year Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Source Financial Year (Closing Balances)
                  </label>
                  <div className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-500 flex items-center justify-between">
                    <span>{computedSourceFY ? `${computedSourceFY.yearName} (${computedSourceFY.id})` : 'None Found'}</span>
                    <span className={`text-[10px] uppercase font-bold px-2.5 py-0.5 rounded-lg border ${
                      isSourceFYClosed
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}>
                      {computedSourceFY ? computedSourceFY.status : 'Missing'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Target Financial Year (Receiving Quota)
                  </label>
                  <div className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-500 flex items-center justify-between">
                    <span>{computedTargetFY ? `${computedTargetFY.yearName} (${computedTargetFY.id})` : 'None Found'}</span>
                    <span className="text-[10px] uppercase font-bold text-emerald-600 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">
                      {computedTargetFY ? computedTargetFY.status : 'Missing'}
                    </span>
                  </div>
                </div>
              </div>

              {fyErrorText && (
                <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block mb-1">Carry Forward Blocked:</span>
                    <span>{fyErrorText}</span>
                  </div>
                </div>
              )}

              {/* Searchable Employee Dropdown */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="relative w-full sm:w-96" ref={dropdownRef}>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Select Employee <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <div
                      onClick={() => {
                        if (!hasFYError) setIsDropdownOpen((prev) => !prev);
                      }}
                      className={`w-full px-3.5 py-2.5 bg-slate-50 border rounded-xl text-xs flex items-center justify-between cursor-pointer transition ${
                        isDropdownOpen ? 'border-blue-500 ring-2 ring-blue-500/20 bg-white' : 'border-slate-200 hover:border-slate-300'
                      } ${hasFYError ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center gap-2 flex-1 min-w-0 pr-2">
                        <User className="w-4 h-4 text-slate-400 shrink-0" />
                        {selectedEmployee ? (
                          <div className="flex items-center gap-2 truncate">
                            <span className="font-bold text-slate-900 truncate">
                              {selectedEmployee.employeeName}
                            </span>
                            <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                              {selectedEmployee.employeeId}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 font-medium truncate">
                            Select employee...
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {selectedEmployee && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleClearEmployee();
                            }}
                            className="p-1 hover:bg-slate-200 text-slate-400 hover:text-slate-600 rounded-md transition cursor-pointer"
                            title="Clear selection"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 transition-transform ${
                            isDropdownOpen ? 'rotate-180 text-blue-600' : ''
                          }`}
                        />
                      </div>
                    </div>

                    {/* Dropdown Options */}
                    {isDropdownOpen && !hasFYError && (
                      <div className="absolute z-30 left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden animate-in fade-in slide-in-from-top-1 duration-150">
                        <div className="p-2.5 border-b border-slate-100 bg-slate-50">
                          <div className="relative">
                            <input
                              type="text"
                              autoFocus
                              data-search-box="true"
                              value={empSearchQuery}
                              onChange={(e) => setEmpSearchQuery(e.target.value)}
                              placeholder="Type Employee ID or Name..."
                              className="w-full pl-3 pr-8 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                              onClick={(e) => e.stopPropagation()}
                            />
                            {empSearchQuery && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEmpSearchQuery('');
                                }}
                                className="absolute right-2.5 top-2 p-0.5 text-slate-400 hover:text-slate-600 rounded"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="max-h-60 overflow-y-auto divide-y divide-slate-50">
                          {availableEmployees.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-600 space-y-1">
                              <AlertCircle className="w-4 h-4 text-amber-500 mx-auto mb-1" />
                              <div className="font-bold text-slate-800 text-xs">No Eligible Employees Found</div>
                              <p className="text-[11px] text-slate-500 leading-relaxed">
                                No employees are eligible for Annual Leave Carry Forward based on the selected Source Financial Year and eligibility criteria.
                              </p>
                            </div>
                          ) : matchingEmployees.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-500">
                              <AlertCircle className="w-4 h-4 text-amber-500 mx-auto mb-1" />
                              <span>
                                {empSearchQuery ? (
                                  <>No employees found matching &ldquo;{empSearchQuery}&rdquo;</>
                                ) : (
                                  'No employees with pending carry forward found.'
                                )}
                              </span>
                            </div>
                          ) : (
                            matchingEmployees.map((emp) => {
                              const isSelected = selectedEmpId === emp.employeeId;
                              return (
                                <button
                                  key={emp.employeeId}
                                  type="button"
                                  onClick={() => handleSelectEmployee(emp)}
                                  className={`w-full text-left px-3.5 py-2.5 hover:bg-blue-50/80 transition flex items-center justify-between gap-3 cursor-pointer ${
                                    isSelected ? 'bg-blue-50 font-semibold text-blue-900' : 'text-slate-700'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-slate-900">{emp.employeeName}</span>
                                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                        {emp.employeeId}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                                      {emp.farm} • {emp.designation}
                                    </div>
                                  </div>
                                  {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {selectedEmployee && (
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={handleSelectAllPending}
                      disabled={hasFYError || pendingEligibleItems.length === 0}
                      className="px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                    >
                      Select All Pending ({pendingEligibleItems.length})
                    </button>
                    <button
                      type="button"
                      onClick={handleDeselectAll}
                      disabled={hasFYError}
                      className="px-3 py-1.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-40"
                    >
                      Deselect All
                    </button>
                  </div>
                )}
              </div>

              {/* Candidate Items Content */}
              {availableEmployees.length === 0 && !hasFYError ? (
                <div className="p-10 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50 space-y-2">
                  <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-800">No Eligible Employees Found</h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    No employees are eligible for Annual Leave Carry Forward based on the selected Source Financial Year and eligibility criteria.
                  </p>
                </div>
              ) : !selectedEmployee ? (
                <div className="p-12 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50 space-y-2">
                  <User className="w-8 h-8 text-slate-400 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-700">No Employee Selected</h4>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Please select an employee to view carry forward records.
                  </p>
                </div>
              ) : (
                <>
                  <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-96 overflow-y-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 sticky top-0 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 w-8"></th>
                          <th className="py-2.5 px-3">Employee</th>
                          <th className="py-2.5 px-3">Leave Type</th>
                          <th className="py-2.5 px-3 text-center">{sourceFYId || 'Source FY'} Closing</th>
                          <th className="py-2.5 px-3 text-center">CF Limit</th>
                          <th className="py-2.5 px-3 text-center">Eligible Amount</th>
                          <th className="py-2.5 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {candidateItems.map((item) => {
                          const isSelected = selectedRecordIds.includes(item.id);
                          return (
                            <tr
                              key={item.id}
                              className={`transition ${
                                isSelected ? 'bg-blue-50/70 font-semibold' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={hasFYError || item.isAlreadyProcessed || item.eligibleAmount <= 0}
                                  onChange={() => toggleSelectRecord(item)}
                                  className="w-3.5 h-3.5 text-blue-600 rounded cursor-pointer disabled:opacity-40"
                                />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-slate-900">{item.employee.employeeName}</div>
                                <span className="font-mono text-[10px] text-slate-400">{item.employee.employeeId}</span>
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-800">{item.leaveType.leaveTypeName}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-slate-800">
                                {item.closingBalance} days
                              </td>
                              <td className="py-2.5 px-3 text-center text-slate-500">
                                Max {item.maxLimit}d
                              </td>
                              <td className="py-2.5 px-3 text-center font-extrabold text-blue-700">
                                {item.eligibleAmount} days
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                {item.isAlreadyProcessed ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                    Already Processed
                                  </span>
                                ) : item.configError && item.closingBalance > 0 ? (
                                  <span
                                    title={item.configError}
                                    className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200"
                                  >
                                    Invalid CF Limit
                                  </span>
                                ) : item.eligibleAmount > 0 ? (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    Eligible
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-50 text-slate-400">
                                    0 Balance
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}

                        {candidateItems.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-400">
                              No carry forward records found for this employee.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-slate-500">
                      Selected <strong className="text-slate-900">{selectedRecordIds.length}</strong> record(s) for carry forward.
                    </span>
                    <button
                      type="button"
                      onClick={() => setWizardStep(2)}
                      disabled={hasFYError || availableEmployees.length === 0 || selectedRecordIds.length === 0 || !selectedEmployee}
                      className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition disabled:opacity-40 cursor-pointer"
                    >
                      <span>Proceed to Confirmation</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 2: FINAL CONFIRMATION & COMMIT */}
          {wizardStep === 2 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Step 2: Final Confirmation & Commit</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review the complete carry-forward transfer before updating employee target year quotas.
                </p>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 block text-[11px]">Source Year</span>
                  <strong className="text-slate-900 text-sm font-mono">{sourceFYId}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">Target Year</span>
                  <strong className="text-blue-700 text-sm font-mono">{targetFYId}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">Staff Count</span>
                  <strong className="text-slate-900 text-sm">{itemsToProcess.length} records</strong>
                </div>
                <div>
                  <span className="text-slate-500 block text-[11px]">Total Days Carried</span>
                  <strong className="text-emerald-700 text-base">{totalCarriedDays} Days</strong>
                </div>
              </div>

              {/* Employee Summary Table */}
              {step3TargetPreview && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">Employee Carry-Forward &amp; Target Quota Summary</span>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                        step3TargetPreview.hasExistingTargetQuota
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {step3TargetPreview.hasExistingTargetQuota
                        ? `Target FY (${targetFYId}) Quota Already Configured — Will Add Carry Forward`
                        : `Target FY (${targetFYId}) Quota Not Configured — Will Auto-Create From Policy`}
                    </span>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3">Employee</th>
                          <th className="py-2.5 px-3">Leave Type</th>
                          <th className="py-2.5 px-3 text-center">{sourceFYId} Closing</th>
                          <th className="py-2.5 px-3 text-center">Eligible CF</th>
                          <th className="py-2.5 px-3 text-center">Applying CF</th>
                          <th className="py-2.5 px-3 text-center">{targetFYId} Base</th>
                          <th className="py-2.5 px-3 text-center">Final {targetFYId} Assigned</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {step3TargetPreview.itemPreviews.map((row) => (
                          <tr key={row.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-900">{row.employee.employeeName}</div>
                              <span className="font-mono text-[10px] text-slate-400">{row.employee.employeeId}</span>
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-800">{row.leaveType.leaveTypeName}</td>
                            <td className="py-2.5 px-3 text-center font-semibold text-slate-700">{row.closingBalance}d</td>
                            <td className="py-2.5 px-3 text-center text-slate-500">{row.eligibleAmount}d</td>
                            <td className="py-2.5 px-3 text-center font-bold text-emerald-700">+{row.carryAmount}d</td>
                            <td className="py-2.5 px-3 text-center text-slate-700">{row.currentTargetAssigned}d</td>
                            <td className="py-2.5 px-3 text-center font-extrabold text-blue-700">{row.finalTargetAssigned}d</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {!step3TargetPreview.hasExistingTargetQuota && step3TargetPreview.autoCreatedQuotaTypes.length > 0 && (
                    <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl text-xs text-blue-900 space-y-1.5">
                      <span className="font-bold block">
                        Automatic Target Financial Year ({targetFYId}) Quota Creation Preview:
                      </span>
                      <div className="flex flex-wrap gap-3 text-[11px]">
                        {step3TargetPreview.autoCreatedQuotaTypes.map((qt) => (
                          <div key={qt.leaveTypeId} className="bg-white border border-blue-200 rounded-lg px-2.5 py-1">
                            <span className="font-bold text-slate-800">{qt.leaveTypeName}:</span>{' '}
                            <span className="text-slate-600">{qt.maxPolicy}d policy</span>
                            {qt.carryAmt > 0 && <span className="text-emerald-700 font-semibold"> + {qt.carryAmt}d CF</span>}
                            {' = '}
                            <strong className="text-blue-700">{qt.finalAssigned}d</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Confirming will atomically record CarryForwardRecords, credit {totalCarriedDays} days to {targetFYId} (updating existing quota or auto-creating from policy), and reset all remaining {sourceFYId} balances to 0 while preserving historical leave records.
                </span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setWizardStep(1)}
                  className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>

                <button
                  type="button"
                  onClick={handleConfirmAndProcess}
                  disabled={saving}
                  className="flex items-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{saving ? 'Processing Carry Forward...' : 'Confirm & Apply Carry Forward'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: HISTORY VIEW */}
      {activeView === 'history' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs space-y-4 p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <History className="w-4 h-4 text-blue-600" />
                <span>Processed Carry-Forward Records in {targetFYId}</span>
              </h3>
              <p className="text-xs text-slate-500">
                Official audit log of executed carry-forward transactions.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-4">Leave Type</th>
                  <th className="py-2.5 px-4 text-center">Source FY</th>
                  <th className="py-2.5 px-4 text-center">Closing Balance</th>
                  <th className="py-2.5 px-4 text-center">Carried Days</th>
                  <th className="py-2.5 px-4 text-center">Expired Days</th>
                  <th className="py-2.5 px-4">Processed Date</th>
                  <th className="py-2.5 px-4">Processed By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scopedCarryForwardRecords
                  .filter((r) => r.newFinancialYearId === targetFYId && r.status === 'Completed')
                  .map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900">{rec.employeeName}</div>
                        <span className="font-mono text-[10px] text-slate-400">{rec.employeeId}</span>
                      </td>
                      <td className="py-2.5 px-4 font-semibold text-slate-800">{rec.leaveTypeName}</td>
                      <td className="py-2.5 px-4 text-center font-mono text-slate-600">{rec.previousFinancialYearId}</td>
                      <td className="py-2.5 px-4 text-center font-semibold text-slate-700">{rec.closingBalance}d</td>
                      <td className="py-2.5 px-4 text-center font-bold text-emerald-700">+{rec.actualCarryForward}d</td>
                      <td className="py-2.5 px-4 text-center text-slate-400">{rec.nonCarriedExpired}d</td>
                      <td className="py-2.5 px-4 text-slate-500">{rec.processingDate?.split('T')[0]}</td>
                      <td className="py-2.5 px-4 text-slate-600">{rec.processedBy}</td>
                    </tr>
                  ))}

                {scopedCarryForwardRecords.filter((r) => r.newFinancialYearId === targetFYId && r.status === 'Completed').length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No carry-forward records executed for {targetFYId} yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
