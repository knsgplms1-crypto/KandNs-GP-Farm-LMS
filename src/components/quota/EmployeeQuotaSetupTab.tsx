import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  getDocs,
  doc,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  Farm,
  Designation,
  LeaveRecord,
} from '../../types';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearDateRange,
} from '../../utils/leaveCalculations';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff, commitChunkedOperations } from '../../utils/firestoreUtils';
import { ResetQuotaModal } from './ResetQuotaModal';
import {
  Users,
  CheckCircle2,
  AlertTriangle,
  X,
  Calendar,
  Building2,
  Layers,
  Sparkles,
  Moon,
  ArrowRight,
  ArrowLeft,
  Save,
  Check,
  Edit2,
  RotateCcw,
} from 'lucide-react';

interface EmployeeQuotaSetupTabProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  leaveRecords?: LeaveRecord[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
  preselectedEmpId?: string;
  initialFilterMode?: string;
  initialStep?: number;
  onClose?: () => void;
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
  quotaSetups,
  leaveRecords = [],
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
  preselectedEmpId,
  initialFilterMode,
  initialStep,
  onClose,
}) => {
  // Wizard current step: 1 (Card Leave Quota Assignment) or 2 (Summary & Save)
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Step 1: Selected Financial Year & Selected Employee
  const [wizardFYId, setWizardFYId] = useState<string>(selectedFYId || financialYears[0]?.id || 'FY-2026-27');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(preselectedEmpId || '');
  const [empSearch, setEmpSearch] = useState<string>('');
  const [farmFilter, setFarmFilter] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [setupStatusFilter, setSetupStatusFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Step 1 Quotas: Basic Card Leave Quotas ONLY for AL, CL, SL
  const [basicQuotas, setBasicQuotas] = useState<Record<string, number>>({});
  const [editingBasicQuotas, setEditingBasicQuotas] = useState<Record<string, string>>({});

  // State flags
  const [existingSetupFound, setExistingSetupFound] = useState<boolean>(false);
  const [showResetModal, setShowResetModal] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Sync FY from props
  useEffect(() => {
    if (selectedFYId) {
      setWizardFYId(selectedFYId);
    }
  }, [selectedFYId]);

  // Sync preselected employee
  useEffect(() => {
    if (preselectedEmpId) {
      setSelectedEmpId(preselectedEmpId);
    }
  }, [preselectedEmpId]);

  // Selected Employee object
  const selectedEmployee = useMemo(() => {
    return employees.find((e) => e.employeeId === selectedEmpId) || null;
  }, [employees, selectedEmpId]);

  // Card Leave Types strictly for Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL)
  const cardLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      if (lt.quotaType === 'Unlimited') return false; // Exclude LWP
      const name = (lt.leaveTypeName || '').toUpperCase();
      const code = (lt.leaveCode || '').toUpperCase();
      const isAL = name.includes('ANNUAL') || code === 'AL' || name === 'AL';
      const isCL = name.includes('CASUAL') || code === 'CL' || name === 'CL';
      const isSL = name.includes('SICK') || code === 'SL' || name === 'SL';
      return isAL || isCL || isSL;
    });
  }, [leaveTypes]);

  // Load employee configuration helper
  const loadEmployeeSetupData = (empId: string, fyId: string) => {
    if (!empId || !fyId) {
      setExistingSetupFound(false);
      setBasicQuotas({});
      setEditingBasicQuotas({});
      return;
    }

    const empObj = employees.find((e) => e.employeeId === empId);

    // Check if EmployeeQuotaSetup document exists in local list
    const existingSetup = quotaSetups.find(
      (s) => s.employeeId === empId && s.financialYearId === fyId
    );

    if (existingSetup && existingSetup.isCompleted) {
      setExistingSetupFound(true);
      const bq: Record<string, number> = {};
      cardLeaveTypes.forEach((lt) => {
        if (existingSetup.basicQuotas && existingSetup.basicQuotas[lt.leaveTypeId] !== undefined) {
          bq[lt.leaveTypeId] = existingSetup.basicQuotas[lt.leaveTypeId];
        } else {
          bq[lt.leaveTypeId] = 0;
        }
      });
      setBasicQuotas(bq);
      setEditingBasicQuotas({});
      setNotification({
        type: 'info',
        text: `Loaded existing Quota Setup for ${empObj?.employeeName || empId} in ${fyId}. You can make adjustments and re-save.`,
      });
    } else {
      // Check if existing individual EmployeeQuotas exist in Firestore
      const existingQuotas = quotas.filter(
        (q) => q.employeeId === empId && q.financialYearId === fyId
      );

      if (existingQuotas.length > 0) {
        setExistingSetupFound(true);
        const bq: Record<string, number> = {};
        cardLeaveTypes.forEach((lt) => {
          const match = existingQuotas.find((q) => q.leaveTypeId === lt.leaveTypeId);
          bq[lt.leaveTypeId] = match ? (match.revisedQuota ?? match.originalQuota ?? 0) : 0;
        });
        setBasicQuotas(bq);
        setEditingBasicQuotas({});
      } else {
        // Brand new setup - initialize all assigned quota fields to 0
        setExistingSetupFound(false);
        const initBq: Record<string, number> = {};
        cardLeaveTypes.forEach((lt) => {
          initBq[lt.leaveTypeId] = 0;
        });
        setBasicQuotas(initBq);
        setEditingBasicQuotas({});
      }
    }
  };

  // Load employee configuration whenever (selectedEmpId, wizardFYId) changes
  useEffect(() => {
    if (selectedEmpId && wizardFYId) {
      loadEmployeeSetupData(selectedEmpId, wizardFYId);
    } else {
      setExistingSetupFound(false);
      setBasicQuotas({});
    }
  }, [selectedEmpId, wizardFYId, quotaSetups, quotas]);

  // Action: Row-level Quota Setup Entry Point
  const handleStartQuotaSetup = (empId: string) => {
    setSelectedEmpId(empId);
    loadEmployeeSetupData(empId, wizardFYId);
    setStepError(null);
  };

  // Action: Reset Quota Callback
  const handleResetSuccess = async () => {
    setExistingSetupFound(false);
    const zeroBq: Record<string, number> = {};
    cardLeaveTypes.forEach((lt) => {
      zeroBq[lt.leaveTypeId] = 0;
    });
    setBasicQuotas(zeroBq);
    setEditingBasicQuotas({});
    setNotification({
      type: 'success',
      text: `Assigned quota for ${selectedEmployee?.employeeName || selectedEmpId} in ${wizardFYId} has been successfully reset to 0.`,
    });
    await onRefreshData();
    setCurrentStep(1);
  };

  // Step 1 Validation
  const validateStep1 = () => {
    if (!wizardFYId) {
      setStepError('Please select a Financial Year.');
      return false;
    }
    if (!selectedEmpId || !selectedEmployee) {
      setStepError('Please select an employee to configure.');
      return false;
    }
    for (const lt of cardLeaveTypes) {
      const val = basicQuotas[lt.leaveTypeId];
      if (val === undefined || isNaN(val) || val < 0) {
        setStepError(`Please enter a valid non-negative quota for ${lt.leaveTypeName}.`);
        return false;
      }
      if (lt.maximumQuota !== undefined && lt.maximumQuota !== null && lt.maximumQuota > 0 && val > lt.maximumQuota) {
        setStepError(
          `Assigned quota for ${lt.leaveTypeName} (${val} days) cannot exceed the policy limit of ${lt.maximumQuota} days.`
        );
        return false;
      }
    }
    setStepError(null);
    return true;
  };

  const handleNext = () => {
    setStepError(null);
    if (currentStep === 1) {
      if (!validateStep1()) return;
      setCurrentStep(2);
    }
  };

  const handleBack = () => {
    setStepError(null);
    if (currentStep === 2) {
      setCurrentStep(1);
      return;
    }
    if (currentStep === 1 && onClose) {
      onClose();
    }
  };

  // Total entitlement days calculation (AL, CL, SL only)
  const totalConfiguredDays = useMemo(() => {
    let sum = 0;
    cardLeaveTypes.forEach((lt) => {
      const q = basicQuotas[lt.leaveTypeId];
      if (typeof q === 'number' && !isNaN(q)) sum += q;
    });
    return sum;
  }, [basicQuotas, cardLeaveTypes]);

  // Step 2: Final Confirmation & Save
  const handleConfirmAndAssignQuota = async () => {
    if (!selectedEmployee) return;
    if (saving) return; // Prevent duplicate submissions
    setSaving(true);
    setStepError(null);

    try {
      const now = new Date().toISOString();
      const setupDocId = `${selectedEmployee.employeeId}_${wizardFYId}`;
      const operations: Array<(b: WriteBatch) => void> = [];

      // 1. Create or update EmployeeQuotaSetups master document (ONLY AL, CL, SL)
      const setupData: EmployeeQuotaSetup = {
        id: setupDocId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        financialYearId: wizardFYId,
        isCompleted: true,
        status: 'Completed',
        basicQuotas,
        monthlyOffMonths: [],
        gazettedHolidayIds: [],
        islamicHolidays: {},
        totalEntitlementDays: totalConfiguredDays,
        createdDate: now,
        createdBy: userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };

      operations.push((b) =>
        b.set(doc(db, 'EmployeeQuotaSetups', setupDocId), removeUndefinedFields(setupData), { merge: true })
      );

      // 2. Synchronize AL, CL, SL into EmployeeQuotas ledger ONLY
      for (const lt of cardLeaveTypes) {
        const qDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${lt.leaveTypeId}`;
        const quotaAmount = basicQuotas[lt.leaveTypeId] || 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: wizardFYId,
          leaveRecords,
        });

        const existingQ = quotas.find((q) => q.id === qDocId);
        if (quotaAmount === 0 && !existingQ && usage.netUsedDays === 0) {
          continue;
        }

        const carryForward = existingQ?.carryForward || 0;
        const adjustments = existingQ?.adjustments || 0;
        const revisedQuota = quotaAmount + adjustments;
        const remaining = Math.max(0, revisedQuota + carryForward - usage.netUsedDays);

        const qData: EmployeeQuota = {
          id: qDocId,
          employeeId: selectedEmployee.employeeId,
          employeeName: selectedEmployee.employeeName,
          farmId: selectedEmployee.farm,
          designation: selectedEmployee.designation,
          financialYearId: wizardFYId,
          financialYearName: wizardFYId,
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: lt.category,
          quotaType: lt.quotaType,
          originalQuota: quotaAmount,
          adjustments,
          revisedQuota,
          carryForward,
          used: usage.netUsedDays,
          remaining,
          createdDate: now,
          createdBy: userName || 'Production Manager',
          lastUpdated: now,
          lastUpdatedBy: userName || 'Production Manager',
        };

        operations.push((b) =>
          b.set(doc(db, 'EmployeeQuotas', qDocId), removeUndefinedFields(qData), { merge: true })
        );
      }

      // Commit in paced chunks of 15 operations with 150ms backoff
      await commitChunkedOperations(db, operations, 15, 150);

      setNotification({
        type: 'success',
        text: `Quota Setup successfully saved and assigned for ${selectedEmployee.employeeName} (${selectedEmployee.employeeId}) in ${wizardFYId}!`,
      });

      await onRefreshData();
      setCurrentStep(1);
      setSelectedEmpId('');
      if (onClose) {
        onClose();
      }
    } catch (err: any) {
      console.error('Failed to save quota setup:', err);
      setStepError('Failed to save quota setup: ' + (err.message || ''));
    } finally {
      setSaving(false);
    }
  };

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [wizardFYId, farmFilter, setupStatusFilter, empSearch]);

  // Filtered employees for Step 1 selection table
  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if ((emp.employmentStatus as string) === 'Inactive') return false;
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      if (farmFilter !== 'ALL' && emp.farm !== farmFilter) return false;

      const hasSetup = quotaSetups.some(
        (s) => s.employeeId === emp.employeeId && s.financialYearId === wizardFYId && s.isCompleted
      );
      if (setupStatusFilter === 'CONFIGURED' && !hasSetup) return false;
      if (setupStatusFilter === 'PENDING' && !hasSetup ? false : setupStatusFilter === 'PENDING' && hasSetup) return false; // wait, if setupStatusFilter === 'PENDING' and hasSetup, exclude. If !hasSetup, keep.

      if (empSearch.trim()) {
        const q = empSearch.toLowerCase().trim();
        const matchName = emp.employeeName.toLowerCase().includes(q);
        const matchId = emp.employeeId.toLowerCase().includes(q);
        const matchDesig = (emp.designation || '').toLowerCase().includes(q);
        if (!matchName && !matchId && !matchDesig) return false;
      }
      return true;
    });
  }, [employees, farmFilter, empSearch, setupStatusFilter, isPM, userFarmId, quotaSetups, wizardFYId]);

  const pageSize = 50;
  const totalCount = filteredEmployees.length;
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const clampedPage = Math.min(currentPage, totalPages);

  const paginatedEmployees = useMemo(() => {
    const start = (clampedPage - 1) * pageSize;
    return filteredEmployees.slice(start, start + pageSize);
  }, [filteredEmployees, clampedPage, pageSize]);

  return (
    <div className="space-y-6">
      {/* 2-Step Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-600" />
              Employee Quota Setup Wizard
            </h2>
            <p className="text-xs text-slate-500">
              Configure Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL) quotas for Financial Year.
            </p>
          </div>
          <span className="px-3 py-1 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold border border-blue-200">
            Step {currentStep} of 2
          </span>
        </div>

        {/* 2 Step Indicators */}
        <div className="grid grid-cols-2 gap-2">
          {[
            { step: 1, title: '1. Card Leave Quota Assignment', icon: Layers },
            { step: 2, title: '2. Summary and Save', icon: CheckCircle2 },
          ].map((s) => {
            const IconComponent = s.icon;
            const isCurrent = currentStep === s.step;
            const isCompleted = currentStep > s.step;
            return (
              <button
                key={s.step}
                type="button"
                onClick={() => {
                  if (currentStep > s.step || (s.step === 1 && selectedEmpId)) setCurrentStep(s.step);
                }}
                disabled={currentStep < s.step && !selectedEmpId}
                className={`py-2 px-3 rounded-xl text-center transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${
                  isCurrent
                    ? 'bg-blue-600 text-white font-bold shadow-xs'
                    : isCompleted
                    ? 'bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold'
                    : 'bg-slate-50 text-slate-400'
                }`}
              >
                <IconComponent className="w-4 h-4 shrink-0" />
                <span className="text-xs">{s.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : notification.type === 'info'
              ? 'bg-blue-50 border border-blue-200 text-blue-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : notification.type === 'info' ? (
              <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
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

      {stepError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
          <span>{stepError}</span>
        </div>
      )}

      {/* STEP 1: FINANCIAL YEAR, EMPLOYEE SELECTION & CARD LEAVE QUOTA ASSIGNMENT */}
      {currentStep === 1 && (
        <div className="space-y-6">
          {/* Financial Year & Employee Selection Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                <span>Financial Year & Employee Selection</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose the target Financial Year and select an employee to configure Annual Leave, Casual Leave, and Sick Leave quotas.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Financial Year Selector */}
              <div className={isPM ? '' : 'md:col-span-2'}>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Select Financial Year <span className="text-rose-500">*</span>
                </label>
                <select
                  value={wizardFYId}
                  onChange={(e) => {
                    setWizardFYId(e.target.value);
                    onSelectFY(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                >
                  {financialYears.map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.yearName} ({fy.id}) • {fy.startDate} to {fy.endDate} {fy.status === 'Current' ? '[Current]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Farm Filter */}
              {isPM && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Filter Staff by Farm</label>
                  <select
                    value={farmFilter}
                    onChange={(e) => setFarmFilter(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
                  >
                    <option value="ALL">All Farms</option>
                    {farms.map((f) => (
                      <option key={f.farmId} value={f.farmId}>
                        {f.farmName} ({f.farmId})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Quota Setup Status Filter */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Quota Setup Status</label>
                <select
                  value={setupStatusFilter}
                  onChange={(e) => setSetupStatusFilter(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
                >
                  <option value="ALL">All Setup Statuses</option>
                  <option value="CONFIGURED">Configured Only</option>
                  <option value="PENDING">Pending Setup Only</option>
                </select>
              </div>
            </div>

            {/* Employee Selection Search Table (shown if no employee selected or to switch) */}
            <div className="space-y-3 pt-2">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <label className="text-xs font-bold text-slate-700">
                  Select Employee <span className="text-rose-500">*</span>
                </label>
                <div className="relative w-full sm:w-72">
                  <input
                    type="text"
                    data-search-box="true"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Search name, ID, designation..."
                    className="w-full pl-3 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 sticky top-0 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Employee ID</th>
                      <th className="py-2.5 px-3">Name</th>
                      <th className="py-2.5 px-3">Farm</th>
                      <th className="py-2.5 px-3">Designation</th>
                      <th className="py-2.5 px-3">Quota Status</th>
                      <th className="py-2.5 px-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400 text-xs">
                          No employees found matching the selected filters.
                        </td>
                      </tr>
                    ) : (
                      paginatedEmployees.map((emp) => {
                        const isSelected = selectedEmpId === emp.employeeId;
                        const hasSetup = quotaSetups.some(
                          (s) => s.employeeId === emp.employeeId && s.financialYearId === wizardFYId && s.isCompleted
                        );
                        return (
                          <tr
                            key={emp.employeeId}
                            onClick={() => {
                              setSelectedEmpId(emp.employeeId);
                              loadEmployeeSetupData(emp.employeeId, wizardFYId);
                            }}
                            className={`cursor-pointer transition ${
                              isSelected ? 'bg-blue-50/80 font-semibold' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 px-3 font-mono font-bold text-slate-900">{emp.employeeId}</td>
                            <td className="py-2 px-3 text-slate-800">{emp.employeeName}</td>
                            <td className="py-2 px-3 text-slate-600">{emp.farm}</td>
                            <td className="py-2 px-3 text-slate-600">{emp.designation}</td>
                            <td className="py-2 px-3">
                              {hasSetup ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Configured
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                  Pending Setup
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleStartQuotaSetup(emp.employeeId);
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer whitespace-nowrap"
                              >
                                <span>Quota Setup</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              {totalCount > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
                  <div className="font-mono font-semibold">
                    Showing {totalCount === 0 ? 0 : `${(clampedPage - 1) * pageSize + 1}–${Math.min(clampedPage * pageSize, totalCount)}`} of {totalCount} employees
                  </div>

                  {totalPages > 1 && (
                    <div className="flex items-center gap-1 flex-wrap justify-center">
                      <button
                        type="button"
                        disabled={clampedPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        Previous
                      </button>

                      {Array.from({ length: totalPages }, (_, i) => i + 1)
                        .filter((p) => p === 1 || p === totalPages || (p >= clampedPage - 2 && p <= clampedPage + 2))
                        .map((p, idx, arr) => {
                          const showEllipsisBefore = idx > 0 && arr[idx - 1] !== p - 1;
                          return (
                            <React.Fragment key={p}>
                              {showEllipsisBefore && <span className="px-1 text-slate-400">...</span>}
                              <button
                                type="button"
                                onClick={() => setCurrentPage(p)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                                  clampedPage === p
                                    ? 'bg-blue-600 text-white shadow-xs'
                                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {p}
                              </button>
                            </React.Fragment>
                          );
                        })}

                      <button
                        type="button"
                        disabled={clampedPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedEmployee && (
                <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-blue-900">
                      Selected: {selectedEmployee.employeeName} ({selectedEmployee.employeeId}) • {selectedEmployee.farm}
                    </div>
                    <div className="text-[11px] text-blue-700 mt-0.5">
                      Designation: {selectedEmployee.designation} | Joining Date: {selectedEmployee.joiningDate}
                      {existingSetupFound ? ' (Existing setup detected - will edit)' : ' (New setup will be created)'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                    {(existingSetupFound || quotas.some((q) => q.employeeId === selectedEmpId && q.financialYearId === wizardFYId)) && !isGuest && (
                      <button
                        type="button"
                        onClick={() => setShowResetModal(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Quota</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Step 1 Card Leave Quota Configuration (AL, CL, SL Only) */}
          {selectedEmployee && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
              <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-blue-600" />
                    <span>Card Leave Quota Assignment for {selectedEmployee.employeeName} ({wizardFYId})</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter quota values ONLY for Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL).
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {cardLeaveTypes.map((lt) => {
                  const currentVal = editingBasicQuotas[lt.leaveTypeId] !== undefined 
                    ? editingBasicQuotas[lt.leaveTypeId] 
                    : (basicQuotas[lt.leaveTypeId] !== undefined ? String(basicQuotas[lt.leaveTypeId]) : '0');

                  return (
                    <div
                      key={lt.leaveTypeId}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-bold text-xs text-slate-900">{lt.leaveTypeName}</span>
                          {lt.leaveCode && (
                            <span className="ml-1.5 text-[10px] font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">
                              {lt.leaveCode}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-slate-400">{lt.leaveTypeId}</span>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        Max Quota Policy: {lt.maximumQuota ?? 0} days
                      </p>

                      <div className="flex items-center gap-2 pt-1">
                        <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                          Assigned Days:
                        </label>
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
                            setEditingBasicQuotas((prev) => ({ ...prev, [lt.leaveTypeId]: cleaned }));

                            const parsed = parseInt(cleaned, 10) || 0;
                            setBasicQuotas((prev) => ({ ...prev, [lt.leaveTypeId]: parsed }));
                          }}
                          onBlur={() => {
                            setEditingBasicQuotas((prev) => {
                              const copy = { ...prev };
                              delete copy[lt.leaveTypeId];
                              return copy;
                            });
                          }}
                          className="w-24 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: SUMMARY AND SAVE */}
      {currentStep === 2 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-blue-600" />
              <span>Step 2: Summary and Save</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Review the selected employee and configured Annual Leave, Casual Leave, and Sick Leave quotas before saving.
            </p>
          </div>

          {/* Employee & Financial Year Info Card */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <span className="text-slate-500 block text-[11px]">Employee Name</span>
              <strong className="text-slate-900 text-sm">{selectedEmployee?.employeeName}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[11px]">Employee ID</span>
              <strong className="text-slate-900 font-mono">{selectedEmployee?.employeeId}</strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[11px]">Farm & Designation</span>
              <span className="text-slate-800 font-semibold">{selectedEmployee?.farm} • {selectedEmployee?.designation}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[11px]">Financial Year</span>
              <strong className="text-blue-700 font-mono text-sm">{wizardFYId}</strong>
            </div>
          </div>

          {/* Entitlement Summary Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
            <div className="bg-slate-50 p-3 border-b border-slate-200 font-bold text-slate-800">
              Configured Card Leave Quota Summary (AL, CL, SL)
            </div>
            <div className="divide-y divide-slate-100">
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">Card Leaves:</span>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-3">
                    {cardLeaveTypes.map((lt) => {
                      const days = basicQuotas[lt.leaveTypeId] ?? 0;
                      return (
                        <span key={lt.leaveTypeId} className="px-2.5 py-1 bg-slate-100 rounded text-slate-700 font-semibold">
                          {lt.leaveTypeName}: <strong className="text-slate-900 font-mono">{days} days</strong>
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-blue-50/70 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="font-extrabold text-blue-900 text-sm">Total Configured Quota Days:</span>
              <strong className="text-blue-900 text-base font-mono">{totalConfiguredDays} Days</strong>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Buttons: Back & Next / Confirm */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
        <button
          type="button"
          onClick={handleBack}
          disabled={saving}
          className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{currentStep === 1 ? 'Back to Dashboard' : 'Back'}</span>
        </button>

        {currentStep === 1 ? (
          <button
            type="button"
            onClick={handleNext}
            disabled={!selectedEmpId}
            className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition disabled:opacity-40 cursor-pointer"
          >
            <span>Review Summary</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleConfirmAndAssignQuota}
            disabled={saving}
            className="flex items-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{saving ? 'Saving Quota Setup...' : 'Confirm & Assign Quota'}</span>
          </button>
        )}
      </div>

      {/* Controlled Safe Reset Quota Modal */}
      {selectedEmployee && (
        <ResetQuotaModal
          isOpen={showResetModal}
          onClose={() => setShowResetModal(false)}
          employee={selectedEmployee}
          financialYearId={wizardFYId}
          financialYears={financialYears}
          quotas={quotas}
          quotaSetups={quotaSetups}
          leaveTypes={leaveTypes}
          userName={userName}
          onSuccess={handleResetSuccess}
        />
      )}
    </div>
  );
};
