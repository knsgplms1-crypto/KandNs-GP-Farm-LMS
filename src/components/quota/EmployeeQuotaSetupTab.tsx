import React, { useState, useEffect } from 'react';
import {
  collection,
  doc,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  Farm,
  Designation,
} from '../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import { calculateEmployeeMonthlyOffTokens } from '../../utils/leaveCalculations';
import { isGazettedCategory } from '../../utils/gazettedLeaveUtils';
import {
  Users,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  X,
  Coins,
  Sparkles,
  Layers,
  ChevronRight,
  RefreshCw,
  Building2,
  ShieldAlert,
  Calendar,
  History,
  Lock,
} from 'lucide-react';
import { selectOnFocus, removeUndefinedFields } from '../../utils/formUtils';

interface EmployeeQuotaSetupTabProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
  preselectedEmpId?: string;
  initialFilterMode?: string;
}

export const EmployeeQuotaSetupTab: React.FC<EmployeeQuotaSetupTabProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
  preselectedEmpId,
  initialFilterMode,
}) => {
  // Determine Financial Year classification dynamically
  const activeCurrentFY = financialYears.find((f) => f.status === 'Current') || financialYears[0];
  const targetFYObj = financialYears.find((f) => f.id === selectedFYId) || activeCurrentFY;

  const isTargetFYCurrent = targetFYObj?.id === activeCurrentFY?.id || targetFYObj?.status === 'Current';
  const isTargetFYPrevious =
    targetFYObj?.status === 'Closed' ||
    (targetFYObj && activeCurrentFY && targetFYObj.startDate < activeCurrentFY.startDate && !isTargetFYCurrent);
  const isTargetFYFuture =
    targetFYObj?.status === 'Upcoming' ||
    (targetFYObj && activeCurrentFY && targetFYObj.startDate > activeCurrentFY.startDate && !isTargetFYCurrent);

  // Filters
  const [searchEmp, setSearchEmp] = useState('');
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesig, setFilterDesig] = useState('ALL');
  const [filterRegType, setFilterRegType] = useState('ALL');
  const [quotaStatusFilter, setQuotaStatusFilter] = useState<'ALL' | 'with_quota' | 'without_quota' | 'complete_quota'>(
    (initialFilterMode as any) || 'ALL'
  );

  // Selected Employee for Quota Editing / Setup
  const [activeEmp, setActiveEmp] = useState<Employee | null>(null);
  const [quotaInputs, setQuotaInputs] = useState<{ [ltId: string]: number | string }>({});
  const [saving, setSaving] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const activeLeaveTypes = leaveTypes.filter((lt) => lt.status === 'Active');

  const selectEmployeeForSetup = (emp: Employee, overrideFYId?: string) => {
    setActiveEmp(emp);
    setNotification(null);
    setValidationErrors([]);

    const fyToUse = overrideFYId || selectedFYId;
    const existingForEmp = quotas.filter(
      (q) => q.employeeId === emp.employeeId && q.financialYearId === fyToUse
    );

    const inputs: { [ltId: string]: number | string } = {};
    activeLeaveTypes.forEach((lt) => {
      const existingQ = existingForEmp.find((q) => q.leaveTypeId === lt.leaveTypeId);
      if (existingQ) {
        inputs[lt.leaveTypeId] = lt.quotaType === 'Unlimited' ? 'Unlimited' : existingQ.originalQuota;
      } else {
        if (lt.quotaType === 'Unlimited') {
          inputs[lt.leaveTypeId] = 'Unlimited';
        } else {
          inputs[lt.leaveTypeId] = 0;
        }
      }
    });

    setQuotaInputs(inputs);
  };

  // Automatically select preselectedEmpId if passed
  useEffect(() => {
    if (preselectedEmpId) {
      const emp = employees.find((e) => e.employeeId === preselectedEmpId);
      if (emp) {
        selectEmployeeForSetup(emp);
      }
    }
  }, [preselectedEmpId, employees]);

  // Keep inputs in sync when selectedFYId changes or quotas list updates for the selected employee
  useEffect(() => {
    if (activeEmp) {
      selectEmployeeForSetup(activeEmp, selectedFYId);
    }
  }, [selectedFYId, quotas]);

  // Filtered employees
  const filteredEmployees = employees.filter((emp) => {
    if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
    if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
    if (filterDesig !== 'ALL' && emp.designation !== filterDesig) return false;
    if (filterRegType !== 'ALL' && emp.registrationType !== filterRegType) return false;

    if (searchEmp.trim()) {
      const term = searchEmp.toLowerCase().trim();
      const matchId = emp.employeeId.toLowerCase().includes(term);
      const matchName = emp.employeeName.toLowerCase().includes(term);
      if (!matchId && !matchName) return false;
    }

    const empQuotasInFY = quotas.filter(
      (q) => q.employeeId === emp.employeeId && q.financialYearId === selectedFYId
    );

    if (quotaStatusFilter === 'with_quota') {
      return empQuotasInFY.length > 0;
    }
    if (quotaStatusFilter === 'without_quota') {
      return empQuotasInFY.length === 0;
    }
    if (quotaStatusFilter === 'complete_quota') {
      return empQuotasInFY.length >= activeLeaveTypes.length;
    }

    return true;
  });

  const getFarmName = (farmId: string) => {
    const f = farms.find((farm) => farm.farmId === farmId);
    return f ? f.farmName : farmId;
  };

  // Validate and Save Single Employee Quotas
  const handleSaveQuotas = async () => {
    if (!activeEmp) return;
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }

    // Future FY Protection
    if (isTargetFYFuture) {
      setNotification({
        type: 'error',
        text: 'Future Financial Year employee quota setup is not available. Please select the Previous or Current Financial Year.',
      });
      return;
    }

    setValidationErrors([]);
    setNotification(null);

    const errors: string[] = [];

    // Validate each leave type
    for (const lt of activeLeaveTypes) {
      if (lt.quotaType === 'Unlimited' || lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring') continue;
      const rawVal = quotaInputs[lt.leaveTypeId];
      const valNum = Number(rawVal);

      if (rawVal === '' || isNaN(valNum) || valNum < 0) {
        errors.push(`${lt.leaveTypeName}: Quota must be a non-negative number.`);
        continue;
      }

      const maxLimit = isGazettedCategory(lt) ? 1 : (lt.maximumQuota ?? lt.totalQuota ?? 999);
      if (valNum > maxLimit) {
        errors.push(`${lt.leaveTypeName}: Quota cannot exceed configured maximum limit (${maxLimit} day${maxLimit === 1 ? '' : 's'}).`);
      }

      // Check existing used leave
      const existing = quotas.find(
        (q) => q.employeeId === activeEmp.employeeId && q.financialYearId === selectedFYId && q.leaveTypeId === lt.leaveTypeId
      );

      if (lt.leaveTypeName === 'AL') {
        const carryForward = existing ? (existing.carryForward || 0) : 0;
        const maxAllowedNewAL = Math.max(0, 37 - carryForward);
        if (valNum > maxAllowedNewAL) {
          errors.push(`AL quota cannot exceed 37 days in total. This employee already has ${carryForward} Carry Forward days, so only ${maxAllowedNewAL} additional AL days can be assigned.`);
        } else if (valNum + carryForward > 37) {
          errors.push(`AL: Total effective AL quota (New Assigned Quota: ${valNum} + Carry Forward AL: ${carryForward}) cannot exceed 37 days.`);
        }
      }

      if (existing && valNum < existing.used) {
        errors.push(`${lt.leaveTypeName}: Assigned quota (${valNum}) cannot be less than already used leave days (${existing.used}).`);
      }
    }

    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      for (const lt of activeLeaveTypes) {
        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
        const isUnlimited = !isMonthlyOff && lt.quotaType === 'Unlimited';
        const rawVal = quotaInputs[lt.leaveTypeId];
        const assignedQ = isUnlimited ? 999999 : Number(rawVal || 0);

        // Find existing record to preserve adjustments, carry forward, and used
        const existing = quotas.find(
          (q) => q.employeeId === activeEmp.employeeId && q.financialYearId === selectedFYId && q.leaveTypeId === lt.leaveTypeId
        );

        let adjustments = existing ? existing.adjustments : 0;
        let carryForward = existing ? existing.carryForward : 0;
        let used = existing ? existing.used : 0;
        let originalQuota = isUnlimited ? 0 : assignedQ;
        let revisedQuota = isUnlimited ? 999999 : assignedQ + adjustments;
        let remaining = isUnlimited ? 999999 : Math.max(0, revisedQuota + carryForward - used);

        if (isMonthlyOff) {
          const moSchedule = calculateEmployeeMonthlyOffTokens({
            employee: activeEmp,
            financialYearId: selectedFYId,
            leaveRecords: [],
            extensions: [],
            closures: [],
            minimumServiceDays: lt.minimumServiceDays ?? 1,
          });
          originalQuota = moSchedule.totalEarned;
          adjustments = 0;
          revisedQuota = moSchedule.totalEarned;
          remaining = Math.max(0, moSchedule.totalAvailable + carryForward - used);
        }

        // Unique deterministic ID: Employee + FY + LeaveType
        const quotaDocId = `${activeEmp.employeeId}_${selectedFYId}_${lt.leaveTypeId}`;
        const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);

        const quotaDocData: EmployeeQuota = {
          id: quotaDocId,
          employeeId: activeEmp.employeeId,
          employeeName: activeEmp.employeeName,
          farmId: activeEmp.farm,
          designation: activeEmp.designation,
          financialYearId: selectedFYId,
          financialYearName: targetFYObj?.yearName || selectedFYId,
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: lt.category,
          quotaType: lt.quotaType,
          originalQuota: isUnlimited ? 0 : assignedQ,
          adjustments,
          revisedQuota: isUnlimited ? 0 : revisedQuota,
          carryForward,
          used,
          remaining,
          createdDate: existing ? existing.createdDate : now,
          createdBy: existing ? existing.createdBy : userName,
          lastUpdated: now,
          lastUpdatedBy: userName,
        };

        batch.set(quotaRef, removeUndefinedFields(quotaDocData), { merge: true });

        // If Current Financial Year, also keep live LeaveBalances synchronized
        if (isTargetFYCurrent) {
          const balRef = doc(db, 'LeaveBalances', `${activeEmp.employeeId}_${lt.leaveTypeId}`);
          batch.set(
            balRef,
            removeUndefinedFields({
              employeeId: activeEmp.employeeId,
              leaveTypeId: lt.leaveTypeId,
              totalQuota: isUnlimited ? 999999 : (revisedQuota + carryForward),
              used,
              remaining,
            }),
            { merge: true }
          );
        }
      }

      await batch.commit();
      setNotification({
        type: 'success',
        text: `${isTargetFYPrevious ? 'Historical' : 'Live operational'} leave quotas successfully saved for ${activeEmp.employeeName} (${activeEmp.employeeId}) for ${targetFYObj?.yearName || selectedFYId}.`,
      });
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to save quota: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Batch Initialize Standard Quotas for all employees without quota in this FY
  const handleBatchInitialize = async () => {
    if (isGuest) return;
    if (isTargetFYFuture) {
      setNotification({
        type: 'error',
        text: 'Future Financial Year employee quota setup is not available. Please select the Previous or Current Financial Year.',
      });
      return;
    }

    setSaving(true);
    setNotification(null);

    try {
      const applicableEmployees = employees.filter((emp) => {
        if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
        // Check if employee has quota in this FY
        const hasQuota = quotas.some((q) => q.employeeId === emp.employeeId && q.financialYearId === selectedFYId);
        return !hasQuota;
      });

      if (applicableEmployees.length === 0) {
        setNotification({
          type: 'warning',
          text: `No uninitialized employees found in Financial Year ${targetFYObj?.yearName || selectedFYId}.`,
        });
        setBatchModalOpen(false);
        setSaving(false);
        return;
      }

      const now = new Date().toISOString();
      let batch = writeBatch(db);
      let count = 0;

      for (const emp of applicableEmployees) {
        for (const lt of activeLeaveTypes) {
          const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
          const isUnlimited = !isMonthlyOff && lt.quotaType === 'Unlimited';
          let defaultQ = isUnlimited ? 0 : (lt.maximumQuota ?? lt.totalQuota ?? 0);
          if (lt.leaveTypeName === 'AL') {
            defaultQ = Math.max(0, Math.min(defaultQ, 37));
          }
          if (isMonthlyOff) {
            const moSchedule = calculateEmployeeMonthlyOffTokens({
              employee: emp,
              financialYearId: selectedFYId,
              leaveRecords: [],
              extensions: [],
              closures: [],
              minimumServiceDays: lt.minimumServiceDays ?? 1,
            });
            defaultQ = moSchedule.totalEarned;
          }
          const quotaDocId = `${emp.employeeId}_${selectedFYId}_${lt.leaveTypeId}`;
          const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);

          const quotaDocData: EmployeeQuota = {
            id: quotaDocId,
            employeeId: emp.employeeId,
            employeeName: emp.employeeName,
            farmId: emp.farm,
            designation: emp.designation,
            financialYearId: selectedFYId,
            financialYearName: targetFYObj?.yearName || selectedFYId,
            leaveTypeId: lt.leaveTypeId,
            leaveTypeName: lt.leaveTypeName,
            category: lt.category,
            quotaType: lt.quotaType,
            originalQuota: defaultQ,
            adjustments: 0,
            revisedQuota: defaultQ,
            carryForward: 0,
            used: 0,
            remaining: isUnlimited ? 999999 : defaultQ,
            createdDate: now,
            createdBy: userName,
            lastUpdated: now,
            lastUpdatedBy: userName,
          };

          batch.set(quotaRef, removeUndefinedFields(quotaDocData), { merge: true });
          count++;

          if (isTargetFYCurrent) {
            const balRef = doc(db, 'LeaveBalances', `${emp.employeeId}_${lt.leaveTypeId}`);
            batch.set(
              balRef,
              removeUndefinedFields({
                employeeId: emp.employeeId,
                leaveTypeId: lt.leaveTypeId,
                totalQuota: isUnlimited ? 999999 : defaultQ,
                used: 0,
                remaining: isUnlimited ? 999999 : defaultQ,
              }),
              { merge: true }
            );
            count++;
          }

          if (count >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }
      }

      if (count > 0) {
        await batch.commit();
      }

      setNotification({
        type: 'success',
        text: `Successfully initialized standard quotas for ${applicableEmployees.length} employee(s) in ${targetFYObj?.yearName || selectedFYId}.`,
      });
      setBatchModalOpen(false);
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Batch initialization failed: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Financial Year Selector Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-5 h-5 text-blue-600" />
              Employee Quota Setup & Allocation
            </h2>
            <p className="text-xs text-slate-500">
              Configure employee annual leave entitlements by selecting both the Employee and Target Financial Year.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isGuest && !isTargetFYFuture && (
              <button
                type="button"
                onClick={() => setBatchModalOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Initialize Standard Quotas</span>
              </button>
            )}
          </div>
        </div>

        {/* PROMINENT FINANCIAL YEAR SELECTOR BAR */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="font-bold text-slate-800 text-xs">Target Financial Year:</span>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-xs cursor-pointer"
            >
              {financialYears.map((fy) => {
                const isCurr = fy.id === activeCurrentFY?.id || fy.status === 'Current';
                const isPrev =
                  fy.status === 'Closed' ||
                  (activeCurrentFY && fy.startDate < activeCurrentFY.startDate && !isCurr);
                const isFut =
                  fy.status === 'Upcoming' ||
                  (activeCurrentFY && fy.startDate > activeCurrentFY.startDate && !isCurr);

                const label = isCurr
                  ? `${fy.yearName || fy.id} — Current Financial Year`
                  : isPrev
                  ? `${fy.yearName || fy.id} — Previous Financial Year`
                  : `${fy.yearName || fy.id} — Future Financial Year (Blocked)`;

                return (
                  <option key={fy.id} value={fy.id} disabled={isFut}>
                    {label}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Operational Mode Badge */}
          <div className="flex items-center gap-2">
            {isTargetFYCurrent && (
              <span className="px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Live Operational Mode
              </span>
            )}
            {isTargetFYPrevious && (
              <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs">
                <History className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                Historical Data Entry Mode
              </span>
            )}
            {isTargetFYFuture && (
              <span className="px-3 py-1 bg-rose-100 text-rose-800 border border-rose-300 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                Future Financial Year — Setup Blocked
              </span>
            )}
          </div>
        </div>

        {/* Future FY Warning Banner if selected */}
        {isTargetFYFuture && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-center gap-2 font-semibold">
            <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              Future Financial Year employee quota setup is not available. Please select the Previous or Current Financial Year.
            </span>
          </div>
        )}

        {/* Directory Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {/* Search */}
          <div className="relative">
            <input
              type="text"
              value={searchEmp}
              onChange={(e) => setSearchEmp(e.target.value)}
              placeholder="Search ID or Name..."
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          {/* Farm Filter */}
          <div>
            <select
              value={filterFarm}
              onChange={(e) => setFilterFarm(e.target.value)}
              disabled={!isPM}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
            >
              {isPM && <option value="ALL">All Farms</option>}
              {farms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          {/* Designation */}
          <div>
            <select
              value={filterDesig}
              onChange={(e) => setFilterDesig(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Designations</option>
              {designations.map((d) => (
                <option key={d.designationId} value={d.designationName}>
                  {d.designationName}
                </option>
              ))}
            </select>
          </div>

          {/* Registration Type */}
          <div>
            <select
              value={filterRegType}
              onChange={(e) => setFilterRegType(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Reg Types</option>
              <option value="New Employee">New Employee</option>
              <option value="Already in Service">Already in Service</option>
            </select>
          </div>

          {/* Quota Status */}
          <div>
            <select
              value={quotaStatusFilter}
              onChange={(e) => setQuotaStatusFilter(e.target.value as any)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="with_quota">With Quota Setup</option>
              <option value="complete_quota">Complete Quota</option>
              <option value="without_quota">Without Quota (Missing)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Notification Banner */}
      {notification && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between text-xs animate-fadeIn ${
            notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
              : notification.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 font-semibold'
              : 'bg-amber-50 border-amber-200 text-amber-800 font-semibold'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
            {notification.type === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
            {notification.type === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Interface: Employee Directory on Left, Live Quota Configuration on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Employee Directory */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 text-xs">
            <span className="font-bold text-slate-800 uppercase tracking-wider">
              Employees ({filteredEmployees.length})
            </span>
            <span className="text-[11px] text-slate-400">Select to view or edit</span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto border border-slate-100 rounded-xl">
            {filteredEmployees.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No employees match the active filters.
              </div>
            ) : (
              filteredEmployees.map((emp) => {
                const isSelected = activeEmp?.employeeId === emp.employeeId;
                const empQuotas = quotas.filter(
                  (q) => q.employeeId === emp.employeeId && q.financialYearId === selectedFYId
                );
                const hasQuotas = empQuotas.length > 0;
                const isComplete = empQuotas.length >= activeLeaveTypes.length;

                return (
                  <div
                    key={emp.employeeId}
                    onClick={() => selectEmployeeForSetup(emp, selectedFYId)}
                    className={`p-3 transition cursor-pointer flex items-center justify-between text-xs ${
                      isSelected
                        ? 'bg-blue-50/80 border-l-4 border-blue-600'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-blue-600">{emp.employeeId}</span>
                        <span className="font-semibold text-slate-900">{emp.employeeName}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        <span>{emp.designation}</span> · <span>Farm {emp.farm}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          isComplete
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : hasQuotas
                            ? 'bg-blue-50 text-blue-700 border border-blue-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {isComplete ? 'Complete' : hasQuotas ? 'Partial' : 'No Quota'}
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Col: Quota Setup / Editing Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          {!activeEmp ? (
            <div className="p-12 text-center text-slate-400 space-y-2">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="text-sm font-semibold text-slate-600">No Employee Selected</h4>
              <p className="text-xs">
                Select an employee from the left panel to configure their leave quotas for{' '}
                <strong className="text-slate-700">{targetFYObj?.yearName || selectedFYId}</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4 animate-fadeIn">
              {/* Employee & Target Financial Year Summary Card */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-blue-600 text-sm">{activeEmp.employeeId}</span>
                    <span className="text-base font-bold text-slate-900">{activeEmp.employeeName}</span>
                  </div>
                  <div className="text-slate-600 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Designation: <strong>{activeEmp.designation}</strong></span>
                    <span>Farm: <strong>{getFarmName(activeEmp.farm)}</strong></span>
                    <span>Reg Type: <strong>{activeEmp.registrationType || 'Standard'}</strong></span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-semibold">
                    Target Financial Year
                  </span>
                  <span className="font-bold text-blue-700 text-sm">{targetFYObj?.yearName || selectedFYId}</span>
                  <span className="block text-[10px] font-semibold mt-0.5">
                    {isTargetFYCurrent && <span className="text-emerald-700">Live Operational Mode</span>}
                    {isTargetFYPrevious && <span className="text-amber-700">Historical Data Entry Mode</span>}
                    {isTargetFYFuture && <span className="text-rose-700 font-bold">Future FY (Blocked)</span>}
                  </span>
                </div>
              </div>

              {/* Validation Errors Box */}
              {validationErrors.length > 0 && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-800 animate-fadeIn">
                  <div className="flex items-center gap-1.5 font-bold text-rose-900">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Please correct the following errors:</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px] pt-1">
                    {validationErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Leave Types Quota Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <span>Leave Types & Quotas</span>
                  <span>Formula: Revised + Carry Forward − Used = Available</span>
                </div>

                <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                  {activeLeaveTypes.map((lt) => {
                    const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
                    const isUnlimited = !isMonthlyOff && lt.quotaType === 'Unlimited';
                    const maxAllowed = isMonthlyOff ? '1 Day / Month' : (isUnlimited ? 'Unlimited' : (lt.maximumQuota ?? lt.totalQuota ?? 0));
                    const existingQ = quotas.find(
                      (q) => q.employeeId === activeEmp.employeeId && q.financialYearId === selectedFYId && q.leaveTypeId === lt.leaveTypeId
                    );
                    const adjustments = existingQ ? existingQ.adjustments : 0;
                    const carryForward = existingQ ? existingQ.carryForward : 0;
                    const used = existingQ ? existingQ.used : 0;

                    let remaining: number | string = 0;
                    let inputVal: any;

                    if (isMonthlyOff) {
                      const moSchedule = calculateEmployeeMonthlyOffTokens({
                        employee: activeEmp,
                        financialYearId: selectedFYId,
                        leaveRecords: [],
                        extensions: [],
                        closures: [],
                        minimumServiceDays: lt.minimumServiceDays ?? 1,
                      });
                      inputVal = `${moSchedule.totalEarned}d Auto`;
                      remaining = Math.max(0, moSchedule.totalAvailable + carryForward - used);
                    } else {
                      inputVal = quotaInputs[lt.leaveTypeId] ?? (isUnlimited ? 'Unlimited' : maxAllowed);
                      const assignedNum = isUnlimited ? 0 : Number(inputVal || 0);
                      remaining = isUnlimited ? 'Unlimited' : Math.max(0, (assignedNum + adjustments + carryForward) - used);
                    }

                    return (
                      <div
                        key={lt.leaveTypeId}
                        className="p-3.5 hover:bg-slate-50/70 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{lt.leaveTypeName}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                              {lt.category}
                            </span>
                            {isMonthlyOff ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
                                Monthly Recurring (Auto-Earned)
                              </span>
                            ) : lt.allowCarryForward ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-50 text-teal-700 border border-teal-200">
                                Carry Forward Eligible (Max {lt.maximumCarryForward ?? 10}d)
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2">
                            <span>Rule Limit: <strong className="font-mono text-slate-700">{maxAllowed}</strong></span>
                            <span>•</span>
                            <span>Used: <strong className="font-mono text-amber-600">{used}d</strong></span>
                            {carryForward > 0 && (
                              <>
                                <span>•</span>
                                <span>Carry Forward: <strong className="font-mono text-teal-600">+{carryForward}d</strong></span>
                              </>
                            )}
                            {adjustments !== 0 && (
                              <>
                                <span>•</span>
                                <span>Adj: <strong className="font-mono text-purple-600">{adjustments > 0 ? `+${adjustments}` : adjustments}d</strong></span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Quota Input & Available Preview */}
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <span className="text-[10px] text-slate-400 block">{isMonthlyOff ? 'Accrued Quota:' : 'Original Quota:'}</span>
                            {isMonthlyOff ? (
                              <span className="px-2.5 py-1 inline-block bg-blue-50 border border-blue-200 rounded-lg text-xs font-mono font-bold text-blue-700">
                                {inputVal}
                              </span>
                            ) : (
                              <input
                                type="number"
                                disabled={isUnlimited || isGuest || isTargetFYFuture}
                                min={0}
                                max={isUnlimited ? undefined : (typeof maxAllowed === 'number' ? maxAllowed : undefined)}
                                value={isUnlimited ? 'Unlimited' : (inputVal === '' ? '' : inputVal)}
                                onFocus={selectOnFocus}
                                onChange={(e) => {
                                  setQuotaInputs({
                                    ...quotaInputs,
                                    [lt.leaveTypeId]: e.target.value === '' ? '' : Number(e.target.value),
                                  });
                                }}
                                className="w-20 px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-right focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                              />
                            )}
                          </div>

                          <div className="text-right min-w-[70px]">
                            <span className="text-[10px] text-slate-400 block">Available:</span>
                            <span className="font-mono font-bold text-emerald-700 text-sm">
                              {remaining}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <span className="text-[11px] text-slate-500">
                  Document ID: <code className="bg-slate-100 px-1 py-0.5 rounded font-mono text-slate-700">{activeEmp.employeeId}_{selectedFYId}</code>
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveEmp(null)}
                    className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 transition cursor-pointer"
                  >
                    Cancel
                  </button>

                  {!isGuest && !isTargetFYFuture && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveQuotas}
                      className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {saving ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Save Employee Quota</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* MODAL: BATCH INITIALIZE STANDARD QUOTAS */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-fadeIn">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Initialize Standard Quotas</h3>
                <p className="text-xs text-slate-500">
                  Bulk initialization for employees without quota in {targetFYObj?.yearName || selectedFYId}
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 space-y-2">
              <p className="font-semibold">
                This will automatically generate standard quota records for all eligible active employees in{' '}
                <strong>{targetFYObj?.yearName || selectedFYId}</strong> who do not have any quota setup yet.
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-blue-800">
                <li>Card Leaves: AL 37, CL 10, SL 8, LWP Unlimited</li>
                <li>Monthly Off Leaves: 1 day each (Jan Off to Dec Off)</li>
                <li>Gazetted Leaves: 1 day each (7 events)</li>
              </ul>
              <p className="text-[11px] text-slate-600">
                Existing quota records will NOT be overwritten or duplicated.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleBatchInitialize}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Initializing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Confirm & Initialize</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
