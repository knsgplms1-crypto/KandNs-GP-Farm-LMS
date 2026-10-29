import React, { useState, useEffect, useMemo } from 'react';
import {
  doc,
  WriteBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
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
} from '../../utils/leaveCalculations';
import { removeUndefinedFields } from '../../utils/formUtils';
import { commitChunkedOperations } from '../../utils/firestoreUtils';
import {
  Users,
  CheckCircle2,
  AlertTriangle,
  X,
  Calendar,
  Layers,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Briefcase,
  Building2,
  User,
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
  // Wizard active state: false = main Employee Quota Setup table view; true = dedicated wizard page
  const [isWizardActive, setIsWizardActive] = useState<boolean>(Boolean(preselectedEmpId));

  // Wizard current step: 1 (Card Leave Quota Assignment) or 2 (Summary & Save)
  const [currentStep, setCurrentStep] = useState<number>(initialStep || 1);

  // Selected Financial Year & Selected Employee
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
      setIsWizardActive(true);
      if (initialStep) {
        setCurrentStep(initialStep);
      }
    }
  }, [preselectedEmpId, initialStep]);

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

  // Specific AL, CL, SL leave type resolvers for table columns
  const alLeaveType = useMemo(() => {
    return leaveTypes.find((lt) => {
      const name = (lt.leaveTypeName || '').toUpperCase();
      const code = (lt.leaveCode || '').toUpperCase();
      return code === 'AL' || name.includes('ANNUAL') || name === 'AL';
    });
  }, [leaveTypes]);

  const clLeaveType = useMemo(() => {
    return leaveTypes.find((lt) => {
      const name = (lt.leaveTypeName || '').toUpperCase();
      const code = (lt.leaveCode || '').toUpperCase();
      return code === 'CL' || name.includes('CASUAL') || name === 'CL';
    });
  }, [leaveTypes]);

  const slLeaveType = useMemo(() => {
    return leaveTypes.find((lt) => {
      const name = (lt.leaveTypeName || '').toUpperCase();
      const code = (lt.leaveCode || '').toUpperCase();
      return code === 'SL' || name.includes('SICK') || name === 'SL';
    });
  }, [leaveTypes]);

  // Helper to resolve configured quota for AL, CL, and SL for a given employee and selected FY
  const getQuotaDisplay = (empId: string, lt: LeaveType | undefined): string | number => {
    if (!lt) return '—';

    // 1. Check EmployeeQuotaSetup master record
    const setup = quotaSetups.find(
      (s) => s.employeeId === empId && s.financialYearId === wizardFYId && s.isCompleted
    );

    if (setup && setup.basicQuotas) {
      let val: number | undefined = undefined;
      if (setup.basicQuotas[lt.leaveTypeId] !== undefined) {
        val = setup.basicQuotas[lt.leaveTypeId];
      } else if (lt.leaveCode && setup.basicQuotas[lt.leaveCode] !== undefined) {
        val = setup.basicQuotas[lt.leaveCode];
      } else if (lt.leaveTypeName && setup.basicQuotas[lt.leaveTypeName] !== undefined) {
        val = setup.basicQuotas[lt.leaveTypeName];
      }

      if (val !== undefined && val !== null) {
        return val;
      }
    }

    // 2. Check EmployeeQuotas ledger
    const matchingQuota = quotas.find(
      (q) =>
        q.employeeId === empId &&
        q.financialYearId === wizardFYId &&
        (q.leaveTypeId === lt.leaveTypeId ||
          (lt.leaveCode && q.leaveTypeId === lt.leaveCode) ||
          (lt.leaveTypeName && q.leaveTypeName?.toUpperCase() === lt.leaveTypeName.toUpperCase()))
    );

    if (matchingQuota) {
      const val = matchingQuota.originalQuota ?? matchingQuota.revisedQuota;
      if (val !== undefined && val !== null) {
        return val;
      }
    }

    return '—';
  };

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
      setEditingBasicQuotas({});
    }
  }, [selectedEmpId, wizardFYId, quotaSetups, quotas]);

  // Action: Row-level Quota Setup Entry Point — opens wizard on dedicated page
  const handleStartQuotaSetup = (empId: string) => {
    setSelectedEmpId(empId);
    loadEmployeeSetupData(empId, wizardFYId);
    setStepError(null);
    setCurrentStep(1);
    setIsWizardActive(true);
  };

  // Action: Cancel wizard and return directly to Employee Quota Setup table view
  const handleCancelWizard = () => {
    if (saving) return; // Prevent cancelling while quota assignment is in progress
    // Discard unsubmitted form changes
    setEditingBasicQuotas({});
    setStepError(null);
    setSelectedEmpId('');
    setIsWizardActive(false);
    setCurrentStep(1);
    if (onClose) {
      onClose();
    }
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
    if (currentStep === 1) {
      if (onClose) {
        onClose();
      } else {
        handleCancelWizard();
      }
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

  // Step 2: Final Confirmation & Save with real async processing feedback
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

      // Refresh master data via callback
      await onRefreshData();

      // Close wizard and return cleanly to the Employee Quota Setup table
      setIsWizardActive(false);
      setSelectedEmpId('');
      setCurrentStep(1);
      if (onClose) {
        onClose();
      }
    } catch (err: any) {
      console.error('Failed to save quota setup:', err);
      const errMsg = err?.message || 'An unexpected error occurred while assigning quota.';
      setStepError(`Failed to save quota setup: ${errMsg}`);
      setNotification({
        type: 'error',
        text: `Quota assignment failed: ${errMsg}. You can verify your settings and retry.`,
      });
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
      if (setupStatusFilter === 'PENDING' && hasSetup) return false;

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
      {/* =========================================================================
          VIEW A: MAIN EMPLOYEE QUOTA SETUP TABLE (When Wizard is NOT Active)
          ========================================================================= */}
      {!isWizardActive && (
        <div className="space-y-6">
          {/* Top Banner & Module Info */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  <span>Employee Quota Setup</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Manage and configure Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL) quotas for employees. Select an employee and click &quot;Quota Setup&quot; to open the dedicated setup wizard.
                </p>
              </div>
            </div>
          </div>

          {/* Feedback Notifications */}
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
              <button
                type="button"
                onClick={() => setNotification(null)}
                className="cursor-pointer text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Financial Year & Employee Filtering Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
            <div className="border-b border-slate-100 pb-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                <span>Financial Year &amp; Employee Filtering</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select target Financial Year and apply farm or status filters to locate employees.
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

            {/* Employee Search & Table */}
            <div className="space-y-3 pt-2">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <label className="text-xs font-bold text-slate-700">
                  Employees List <span className="text-slate-400 font-normal">({totalCount} found)</span>
                </label>
                <div className="relative w-full sm:w-72">
                  <input
                    type="text"
                    data-search-box="true"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Search name, ID, designation..."
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">Employee ID</th>
                      <th className="py-2.5 px-3">Name</th>
                      <th className="py-2.5 px-3">Farm</th>
                      <th className="py-2.5 px-3">Designation</th>
                      <th className="py-2.5 px-3">Quota Status</th>
                      <th className="py-2.5 px-3 text-center">AL</th>
                      <th className="py-2.5 px-3 text-center">CL</th>
                      <th className="py-2.5 px-3 text-center">SL</th>
                      <th className="py-2.5 px-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-400 text-xs">
                          No employees found matching the selected filters.
                        </td>
                      </tr>
                    ) : (
                      paginatedEmployees.map((emp) => {
                        const hasSetup = quotaSetups.some(
                          (s) => s.employeeId === emp.employeeId && s.financialYearId === wizardFYId && s.isCompleted
                        );
                        const alQuota = getQuotaDisplay(emp.employeeId, alLeaveType);
                        const clQuota = getQuotaDisplay(emp.employeeId, clLeaveType);
                        const slQuota = getQuotaDisplay(emp.employeeId, slLeaveType);

                        return (
                          <tr
                            key={emp.employeeId}
                            className="hover:bg-slate-50 transition"
                          >
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{emp.employeeId}</td>
                            <td className="py-2.5 px-3 text-slate-800 font-semibold">{emp.employeeName}</td>
                            <td className="py-2.5 px-3 text-slate-600">{emp.farm}</td>
                            <td className="py-2.5 px-3 text-slate-600">{emp.designation}</td>
                            <td className="py-2.5 px-3">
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
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {alQuota}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {clQuota}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {slQuota}
                            </td>
                            <td className="py-2.5 px-3 text-center">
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
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW B: DEDICATED EMPLOYEE QUOTA SETUP WIZARD PAGE (When Wizard is Active)
          ========================================================================= */}
      {isWizardActive && (
        <div className="space-y-6">
          {/* Dedicated Page Top Header Navigation Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={handleCancelWizard}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-50 border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold shadow-2xs transition cursor-pointer disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Employee Quota Setup</span>
              </button>
              <div className="h-4 w-px bg-slate-300 hidden sm:block" />
              <div className="text-xs text-slate-500">
                LMS Quota &gt; <strong className="text-slate-800">{selectedEmployee?.employeeName || selectedEmpId}</strong>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <span className="px-3 py-1 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold border border-blue-200 font-mono">
                FY: {wizardFYId}
              </span>
            </div>
          </div>

          {/* 2-Step Progress Indicator */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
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
            <div className="grid grid-cols-2 gap-3">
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
                      if (currentStep > s.step || (s.step === 1 && selectedEmpId)) {
                        setCurrentStep(s.step);
                      }
                    }}
                    disabled={currentStep < s.step && !selectedEmpId}
                    className={`py-2.5 px-4 rounded-xl text-center transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${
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

          {/* Feedback & Error Banners */}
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
              <button
                type="button"
                onClick={() => setNotification(null)}
                className="cursor-pointer text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {stepError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
              <span>{stepError}</span>
            </div>
          )}

          {/* =====================================================================
              STEP 1: CARD LEAVE QUOTA ASSIGNMENT (Redesigned UI)
              ===================================================================== */}
          {currentStep === 1 && selectedEmployee && (
            <div className="space-y-6">
              {/* Selected Employee Details Card (Clean, modern profile card) */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">Target Employee Profile</h3>
                      <p className="text-[11px] text-slate-500">Configuring card leave quota entitlements</p>
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-[10px] font-bold border self-start sm:self-auto ${
                      existingSetupFound
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    {existingSetupFound ? 'Existing Configuration Loaded' : 'New Setup Configuration'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">
                      Employee Name
                    </span>
                    <strong className="text-slate-900 text-xs mt-0.5 block">{selectedEmployee.employeeName}</strong>
                    <span className="text-slate-500 font-mono text-[11px]">{selectedEmployee.employeeId}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">
                      Farm Location
                    </span>
                    <span className="text-slate-800 font-semibold text-xs mt-0.5 block">{selectedEmployee.farm}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">
                      Designation
                    </span>
                    <span className="text-slate-800 font-semibold text-xs mt-0.5 block">
                      {selectedEmployee.designation || 'Not Assigned'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">
                      Financial Year
                    </span>
                    <strong className="text-blue-700 font-mono text-xs mt-0.5 block">{wizardFYId}</strong>
                  </div>
                </div>
              </div>

              {/* Redesigned Quota Configuration Cards for AL, CL, SL */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-blue-600" />
                    <span>Card Leave Quota Assignment for {selectedEmployee.employeeName}</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter assigned quota values for Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL).
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {cardLeaveTypes.map((lt) => {
                    const currentVal =
                      editingBasicQuotas[lt.leaveTypeId] !== undefined
                        ? editingBasicQuotas[lt.leaveTypeId]
                        : basicQuotas[lt.leaveTypeId] !== undefined
                        ? String(basicQuotas[lt.leaveTypeId])
                        : '0';

                    const isAL =
                      (lt.leaveCode || '').toUpperCase() === 'AL' ||
                      (lt.leaveTypeName || '').toUpperCase().includes('ANNUAL');
                    const isCL =
                      (lt.leaveCode || '').toUpperCase() === 'CL' ||
                      (lt.leaveTypeName || '').toUpperCase().includes('CASUAL');

                    const badgeColor = isAL
                      ? 'bg-blue-100 text-blue-800 border-blue-200'
                      : isCL
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border-amber-200';

                    return (
                      <div
                        key={lt.leaveTypeId}
                        className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between hover:border-slate-300 transition"
                      >
                        <div className="space-y-3">
                          {/* Card Header */}
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-bold text-slate-900">{lt.leaveTypeName}</h4>
                                {lt.leaveCode && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${badgeColor}`}
                                  >
                                    {lt.leaveCode}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] font-mono text-slate-400 mt-0.5 block">
                                {lt.leaveTypeId}
                              </span>
                            </div>
                          </div>

                          {/* Policy Limit Details */}
                          <div className="px-3 py-2 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-600 flex items-center justify-between">
                            <span className="text-slate-500">Max Quota Policy:</span>
                            <span className="font-semibold text-slate-800 font-mono">
                              {lt.maximumQuota !== undefined && lt.maximumQuota !== null
                                ? `${lt.maximumQuota} days`
                                : '0 days'}
                            </span>
                          </div>
                        </div>

                        {/* Input Field Section with strictly constrained width & box-sizing */}
                        <div className="mt-4 pt-3 border-t border-slate-100">
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">
                            Assigned Days Quota <span className="text-rose-500">*</span>
                          </label>
                          <div className="flex items-center gap-2">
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
                              className="w-full sm:w-32 px-3.5 py-2 bg-slate-50 focus:bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 box-border transition"
                              placeholder="0"
                            />
                            <span className="text-xs font-medium text-slate-500">days</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* =====================================================================
              STEP 2: SUMMARY AND SAVE (Redesigned UI)
              ===================================================================== */}
          {currentStep === 2 && selectedEmployee && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-6">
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
                <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-slate-500 block text-[11px] font-medium">Employee Name</span>
                    <strong className="text-slate-900 text-sm block">{selectedEmployee?.employeeName}</strong>
                    <span className="text-slate-500 font-mono text-[11px]">{selectedEmployee?.employeeId}</span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-500 block text-[11px] font-medium">Farm &amp; Designation</span>
                    <span className="text-slate-800 font-semibold text-xs block">{selectedEmployee?.farm}</span>
                    <span className="text-slate-600 text-[11px] block">{selectedEmployee?.designation}</span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-500 block text-[11px] font-medium">Joining Date</span>
                    <span className="text-slate-800 font-mono font-semibold text-xs block">
                      {selectedEmployee?.joiningDate || 'N/A'}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <span className="text-slate-500 block text-[11px] font-medium">Financial Year</span>
                    <strong className="text-blue-700 font-mono text-sm block">{wizardFYId}</strong>
                  </div>
                </div>

                {/* Entitlement Summary Breakdown */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white text-xs">
                  <div className="bg-slate-50/80 px-4 py-3 border-b border-slate-200 font-bold text-slate-800 flex items-center justify-between">
                    <span>Configured Card Leave Quota Summary (AL, CL, SL)</span>
                    <span className="text-[11px] font-normal text-slate-500">FY: {wizardFYId}</span>
                  </div>

                  <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {cardLeaveTypes.map((lt) => {
                      const days = basicQuotas[lt.leaveTypeId] ?? 0;
                      return (
                        <div
                          key={lt.leaveTypeId}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="font-bold text-slate-900 text-xs">{lt.leaveTypeName}</div>
                            <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                              {lt.leaveCode || lt.leaveTypeId} • Max: {lt.maximumQuota ?? 0}d
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="text-sm font-bold font-mono text-blue-700">{days}</span>
                            <span className="text-[11px] text-slate-500 ml-1">days</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="p-4 bg-blue-50/70 border-t border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-extrabold text-blue-900 text-sm">Total Configured Quota Days:</span>
                    <strong className="text-blue-900 text-base font-mono">{totalConfiguredDays} Days</strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* =====================================================================
              BOTTOM NAVIGATION CONTROLS (With Cancel Button alongside controls)
              ===================================================================== */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Cancel Button: Always at the bottom left */}
            <button
              type="button"
              onClick={handleCancelWizard}
              disabled={saving}
              className="flex items-center justify-center gap-1.5 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 rounded-xl text-xs font-semibold shadow-2xs transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>

            {/* Navigation Actions on the right */}
            <div className="flex items-center gap-2 justify-end flex-wrap sm:flex-nowrap">
              {/* Back Button */}
              <button
                type="button"
                onClick={handleBack}
                disabled={saving}
                className="flex items-center justify-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{currentStep === 1 ? 'Back to Dashboard' : 'Back'}</span>
              </button>

              {/* Next (Step 1) OR Confirm & Assign Quota (Step 2) */}
              {currentStep === 1 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={!selectedEmpId || saving}
                  className="flex items-center justify-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>Review Summary</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmAndAssignQuota}
                  disabled={saving}
                  className="flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  title="Confirm & Assign Quota"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>Assigning Quota...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Confirm and Assign Quota</span>
                    </>
                  )}
                  {/* Confirm & Assign Quota */}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
