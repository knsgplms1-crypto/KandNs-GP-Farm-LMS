import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  collection,
  doc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { hasPermission, canAccessFarm, hasAllFarmsAccess } from '../../utils/permissionUtils';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  CarryForwardRecord,
  Farm,
} from '../../types';
import { withExponentialBackoff, commitChunkedOperations } from '../../utils/firestoreUtils';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  X,
  Sparkles,
  RefreshCw,
  Clock,
  History,
  Check,
  ChevronDown,
  User,
  AlertCircle,
} from 'lucide-react';
import { removeUndefinedFields } from '../../utils/formUtils';

interface CarryForwardTabProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  quotas: EmployeeQuota[];
  carryForwardRecords: CarryForwardRecord[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
  onUpdateCarryForward?: (newRecords: CarryForwardRecord[], updatedQuotas: EmployeeQuota[]) => void;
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
 * Determine whether an employee has at least one Leave Type with an actual pending carry-forward record.
 * An employee is included if at least one eligible Leave Type has a valid outstanding balance that has not yet
 * been fully processed (Completed).
 */
export const hasEmployeePendingCarryForward = ({
  employee,
  sourceFYId,
  targetFYId,
  eligibleLeaveTypes,
  carryForwardRecords,
  quotas,
}: CheckPendingCarryForwardParams): boolean => {
  if (!sourceFYId || !targetFYId || !employee) return false;

  return eligibleLeaveTypes.some((lt) => {
    const recId = `${employee.employeeId}_${lt.leaveTypeId}_${sourceFYId}_${targetFYId}`;

    // 1. If an existing record is already Completed, this leave type is fully processed
    const isAlreadyProcessed = carryForwardRecords.some(
      (r) =>
        (r.id === recId ||
          (r.employeeId === employee.employeeId &&
            r.leaveTypeId === lt.leaveTypeId &&
            r.newFinancialYearId === targetFYId &&
            r.previousFinancialYearId === sourceFYId)) &&
        r.status === 'Completed'
    );
    if (isAlreadyProcessed) return false;

    // 2. Check if an explicit Pending record exists with outstanding days
    const explicitPending = carryForwardRecords.find(
      (r) =>
        (r.id === recId ||
          (r.employeeId === employee.employeeId &&
            r.leaveTypeId === lt.leaveTypeId &&
            r.newFinancialYearId === targetFYId &&
            r.previousFinancialYearId === sourceFYId)) &&
        r.status === 'Pending'
    );
    if (
      explicitPending &&
      ((explicitPending.eligibleCarryForward || 0) > 0 ||
        (explicitPending.actualCarryForward || 0) > 0 ||
        (explicitPending.closingBalance || 0) > 0)
    ) {
      return true;
    }

    // 3. Check authoritative source FY quota closing balance and limit
    const sourceQuota = quotas.find(
      (q) =>
        q.employeeId === employee.employeeId &&
        q.financialYearId === sourceFYId &&
        q.leaveTypeId === lt.leaveTypeId
    );

    let closingBalance = 0;
    if (sourceQuota) {
      closingBalance = Math.max(
        0,
        (sourceQuota.revisedQuota || 0) +
          (sourceQuota.carryForward || 0) -
          (sourceQuota.used || 0)
      );
    }

    const maxLimit = lt.maximumCarryForward ?? (lt.leaveTypeName === 'AL' ? 10 : 0);
    const eligibleAmount = Math.min(closingBalance, maxLimit);

    return eligibleAmount > 0;
  });
};

export const CarryForwardTab: React.FC<CarryForwardTabProps> = ({
  employees,
  farms,
  leaveTypes,
  financialYears,
  selectedFYId,
  quotas,
  carryForwardRecords,
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
  onUpdateCarryForward,
}) => {
  const { userProfile } = useAuth();
  const canProcessCarryForward = userProfile ? hasPermission(userProfile, 'quotas', 'carry_forward') : !isGuest;
  const effectiveAllFarms = userProfile ? hasAllFarmsAccess(userProfile) : isPM;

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

  // Available employees scoped by permissions and filtered strictly to those with pending carry forward
  const availableEmployees = useMemo(() => {
    return employees
      .filter((emp) => {
        if ((emp.employmentStatus as string) === 'Inactive') return false;
        if (userProfile ? !canAccessFarm(userProfile, emp.farm) : (!isPM && userFarmId && emp.farm !== userFarmId)) {
          return false;
        }
        return hasEmployeePendingCarryForward({
          employee: emp,
          sourceFYId,
          targetFYId,
          eligibleLeaveTypes,
          carryForwardRecords,
          quotas,
        });
      })
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }, [employees, userProfile, isPM, userFarmId, sourceFYId, targetFYId, eligibleLeaveTypes, carryForwardRecords, quotas]);

  const scopedCarryForwardRecords = useMemo(() => {
    if (effectiveAllFarms) return carryForwardRecords;
    const accessibleIds = new Set(employees.filter((e) => !userProfile || canAccessFarm(userProfile, e.farm)).map((e) => e.employeeId));
    return carryForwardRecords.filter(
      (r) => (userProfile ? canAccessFarm(userProfile, r.farmId) : !userFarmId || r.farmId === userFarmId) || accessibleIds.has(r.employeeId)
    );
  }, [carryForwardRecords, effectiveAllFarms, employees, userProfile, userFarmId]);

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
    setSelectedRecordIds([]);
    setCarryForwardAmounts({});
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
  const [editingCarryForwardAmounts, setEditingCarryForwardAmounts] = useState<Record<string, string>>({});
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

      // Actual closing balance = revisedQuota + carryForward - used
      let closingBalance = 0;
      if (sourceQuota) {
        closingBalance = Math.max(0, (sourceQuota.revisedQuota || 0) + (sourceQuota.carryForward || 0) - (sourceQuota.used || 0));
      }

      const maxLimit = lt.maximumCarryForward ?? (lt.leaveTypeName === 'AL' ? 10 : 0);
      const eligibleAmount = Math.min(closingBalance, maxLimit);

      list.push({
        id: recId,
        employee: selectedEmployee,
        leaveType: lt,
        closingBalance,
        maxLimit,
        eligibleAmount,
        isAlreadyProcessed: !!existing,
        existingRecord: existing,
      });
    });

    return list;
  }, [selectedEmployee, eligibleLeaveTypes, sourceFYId, targetFYId, quotas, carryForwardRecords]);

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

  // Confirmation & Save
  const handleConfirmAndProcess = async () => {
    if (itemsToProcess.length === 0) return;
    if (!canProcessCarryForward || (userProfile && itemsToProcess.some((item) => !canAccessFarm(userProfile, item.employee.farm)))) {
      setNotification({
        type: 'error',
        text: 'Permission Denied: You do not have carry-forward privileges for one or more selected employees.',
      });
      return;
    }
    setSaving(true);
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const operations: Array<(b: any) => void> = [];

      const processedCFDocs: CarryForwardRecord[] = [];
      const processedTargetQuotas: EmployeeQuota[] = [];

      for (const item of itemsToProcess) {
        const carryAmount = Math.max(0, carryForwardAmounts[item.id] ?? item.eligibleAmount);
        const nonCarriedExpired = Math.max(0, item.closingBalance - carryAmount);

        // 1. Create or update CarryForwardRecord
        const cfDoc: CarryForwardRecord = {
          id: item.id,
          employeeId: item.employee.employeeId,
          employeeName: item.employee.employeeName,
          farmId: item.employee.farm,
          designation: item.employee.designation,
          leaveTypeId: item.leaveType.leaveTypeId,
          leaveTypeName: item.leaveType.leaveTypeName,
          previousFinancialYearId: sourceFYId,
          newFinancialYearId: targetFYId,
          closingBalance: item.closingBalance,
          carryForwardAllowed: true,
          maximumCarryForward: item.maxLimit,
          eligibleCarryForward: item.eligibleAmount,
          actualCarryForward: carryAmount,
          nonCarriedExpired,
          processingDate: now,
          processedBy: userName || 'Production Manager',
          status: 'Completed',
          remarks: `Carried forward ${carryAmount} days from ${sourceFYId} to ${targetFYId}`,
        };

        processedCFDocs.push(cfDoc);
        operations.push((b) =>
          b.set(doc(db, 'CarryForwardRecords', item.id), removeUndefinedFields(cfDoc), { merge: true })
        );

        // 2. Apply carry-forward amount to Target Financial Year in EmployeeQuotas
        const targetQuotaDocId = `${item.employee.employeeId}_${targetFYId}_${item.leaveType.leaveTypeId}`;
        const existingTargetQuota = quotas.find((q) => q.id === targetQuotaDocId);

        const originalQuota = existingTargetQuota?.originalQuota || 0;
        const adjustments = existingTargetQuota?.adjustments || 0;
        const revisedQuota = originalQuota + adjustments;
        const used = existingTargetQuota?.used || 0;
        const newCarryForward = carryAmount;
        const remaining = Math.max(0, revisedQuota + newCarryForward - used);

        const targetQuotaData: EmployeeQuota = {
          id: targetQuotaDocId,
          employeeId: item.employee.employeeId,
          employeeName: item.employee.employeeName,
          farmId: item.employee.farm,
          designation: item.employee.designation,
          financialYearId: targetFYId,
          financialYearName: targetFYId,
          leaveTypeId: item.leaveType.leaveTypeId,
          leaveTypeName: item.leaveType.leaveTypeName,
          category: item.leaveType.category,
          quotaType: item.leaveType.quotaType,
          originalQuota,
          adjustments,
          revisedQuota,
          carryForward: newCarryForward,
          used,
          remaining,
          createdDate: existingTargetQuota?.createdDate || now,
          createdBy: existingTargetQuota?.createdBy || (userName || 'Production Manager'),
          lastUpdated: now,
          lastUpdatedBy: userName || 'Production Manager',
        };

        processedTargetQuotas.push(targetQuotaData);
        operations.push((b) =>
          b.set(doc(db, 'EmployeeQuotas', targetQuotaDocId), removeUndefinedFields(targetQuotaData), { merge: true })
        );
      }

      await commitChunkedOperations(db, operations, 20, 200);

      setNotification({
        type: 'success',
        text: `Successfully processed ${itemsToProcess.length} carry-forward record(s) totaling ${totalCarriedDays} days from ${sourceFYId} to ${targetFYId}!`,
      });

      setSelectedRecordIds([]);
      setWizardStep(1);

      if (onUpdateCarryForward) {
        onUpdateCarryForward(processedCFDocs, processedTargetQuotas);
      } else {
        await onRefreshData();
      }
    } catch (err: any) {
      console.error('Failed to process carry forward:', err);
      setNotification({ type: 'error', text: 'Failed to process carry forward: ' + (err.message || '') });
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
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* VIEW 1: WIZARD MODE */}
      {activeView === 'wizard' && (
        <div className="space-y-6">
          {/* Wizard Header Progress */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-800">Wizard Step {wizardStep} of 3:</span>
              <span className="text-slate-500">
                {wizardStep === 1
                  ? 'Select Financial Years & Eligible Employees'
                  : wizardStep === 2
                  ? 'Review & Adjust Carry-Forward Amounts'
                  : 'Final Summary & Confirmation'}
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
              <span className="text-slate-300">→</span>
              <span className={`px-2 py-0.5 rounded-lg ${wizardStep === 3 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                3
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
                          {matchingEmployees.length === 0 ? (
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
              {!selectedEmployee ? (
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
                      disabled={hasFYError || selectedRecordIds.length === 0}
                      className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition disabled:opacity-40 cursor-pointer"
                    >
                      <span>Review Amounts</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 2: REVIEW & ADJUST AMOUNTS */}
          {wizardStep === 2 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Step 2: Review and Adjust Carry-Forward Quantities
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Confirm or adjust the number of days to carry forward for each employee into {targetFYId}.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 sticky top-0 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Employee</th>
                      <th className="py-2.5 px-3">Leave Type</th>
                      <th className="py-2.5 px-3 text-center">Closing Balance</th>
                      <th className="py-2.5 px-3 text-center">Max Eligible</th>
                      <th className="py-2.5 px-3 text-center">Amount to Carry Forward</th>
                      <th className="py-2.5 px-3 text-center">Expired (Non-Carried)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemsToProcess.map((item) => {
                      const currentVal = editingCarryForwardAmounts[item.id] !== undefined 
                        ? editingCarryForwardAmounts[item.id] 
                        : (carryForwardAmounts[item.id] !== undefined ? String(carryForwardAmounts[item.id]) : String(item.eligibleAmount));
                      const amount = carryForwardAmounts[item.id] ?? item.eligibleAmount;
                      const expired = Math.max(0, item.closingBalance - amount);
                      return (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{item.employee.employeeName}</div>
                            <span className="font-mono text-[10px] text-slate-400">{item.employee.employeeId}</span>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">{item.leaveType.leaveTypeName}</td>
                          <td className="py-2.5 px-3 text-center font-bold text-slate-700">{item.closingBalance}d</td>
                          <td className="py-2.5 px-3 text-center text-slate-500">{item.eligibleAmount}d</td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={currentVal}
                              onChange={(e) => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                let cleaned = raw;
                                if (raw.length > 1 && raw.startsWith('0')) {
                                  cleaned = raw.replace(/^0+/, '');
                                }
                                setEditingCarryForwardAmounts((prev) => ({ ...prev, [item.id]: cleaned }));

                                const parsed = parseInt(cleaned, 10) || 0;
                                const clamped = Math.max(0, Math.min(item.eligibleAmount, parsed));
                                setCarryForwardAmounts((prev) => ({ ...prev, [item.id]: clamped }));
                              }}
                              onBlur={() => {
                                setEditingCarryForwardAmounts((prev) => {
                                  const copy = { ...prev };
                                  delete copy[item.id];
                                  return copy;
                                });
                              }}
                              className="w-20 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-center text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-center font-semibold text-amber-700">
                            {expired}d
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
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
                  onClick={() => setWizardStep(3)}
                  className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
                >
                  <span>Proceed to Summary</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: SUMMARY & CONFIRMATION */}
          {wizardStep === 3 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Step 3: Final Confirmation & Commit</span>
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

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Confirming will record official CarryForwardRecords and credit {totalCarriedDays} days to the {targetFYId} balance ledger.
                </span>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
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
