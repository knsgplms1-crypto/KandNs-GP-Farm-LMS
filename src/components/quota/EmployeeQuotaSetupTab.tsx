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
import {
  resolveMonthlyOffMetadata,
  getFinancialYearMonthToken,
  sortMonthlyOffLeaveTypes,
  isMonthlyOffCategory,
} from '../../utils/monthlyOffUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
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
  // Wizard current step: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(initialStep || 1);

  // Step 1: Selected Financial Year & Selected Employee
  const [wizardFYId, setWizardFYId] = useState<string>(selectedFYId || financialYears[0]?.id || 'FY-2026-27');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(preselectedEmpId || '');
  const [empSearch, setEmpSearch] = useState<string>('');
  const [farmFilter, setFarmFilter] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [setupStatusFilter, setSetupStatusFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Step 2: Basic Leave Quotas (CL, AL, SL, LWP, etc.)
  const [basicQuotas, setBasicQuotas] = useState<Record<string, number>>({});
  const [editingBasicQuotas, setEditingBasicQuotas] = useState<Record<string, string>>({});

  // Step 3: Monthly Off Selected Months
  const [selectedMonthlyOffMonths, setSelectedMonthlyOffMonths] = useState<string[]>([]);

  // Step 4: Gazetted Holidays Selected (LeaveType IDs)
  const [selectedGazettedIds, setSelectedGazettedIds] = useState<string[]>([]);

  // Step 5: Islamic Holidays Configuration (LeaveType ID -> { selected: boolean, days: number })
  const [islamicConfig, setIslamicConfig] = useState<Record<string, { selected: boolean; days: number }>>({});
  const [editingIslamicConfig, setEditingIslamicConfig] = useState<Record<string, string>>({});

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
      if (initialStep && initialStep > 1) {
        setCurrentStep(initialStep);
      }
    }
  }, [preselectedEmpId, initialStep]);

  // Selected Employee object
  const selectedEmployee = useMemo(() => {
    return employees.find((e) => e.employeeId === selectedEmpId) || null;
  }, [employees, selectedEmpId]);

  // Categorized Leave Types from Master
  const basicLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      const cat = (lt.category || '').toLowerCase();
      if (cat.includes('monthly') || cat.includes('gazetted') || cat.includes('islamic') || cat.includes('eid')) {
        return false;
      }
      return true;
    });
  }, [leaveTypes]);

  // Active individual Monthly Off Leave Types loaded dynamically from Leave Type Master
  const activeMonthlyOffLeaveTypes = useMemo(() => {
    const list = leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      if (lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID) return false;
      return isMonthlyOffCategory(lt.category) || resolveMonthlyOffMetadata(lt) !== null;
    });
    return sortMonthlyOffLeaveTypes(list);
  }, [leaveTypes]);

  const gazettedLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      const cat = (lt.category || '').toLowerCase();
      return cat.includes('gazetted') || lt.leaveTypeId.startsWith('LT-GZ-');
    });
  }, [leaveTypes]);

  const islamicLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      const cat = (lt.category || '').toLowerCase();
      return cat.includes('islamic') || cat.includes('eid') || lt.leaveTypeId.startsWith('LT-ISL-');
    });
  }, [leaveTypes]);

  // Dynamically compute the month options for the selected Financial Year based on active Monthly Off Leave Types
  const financialYearMonths = useMemo(() => {
    const range = getFinancialYearDateRange(wizardFYId);
    const startYear = parseInt(range.startDate.split('-')[0], 10);

    return activeMonthlyOffLeaveTypes.map((lt) => {
      const meta = resolveMonthlyOffMetadata(lt);
      const token = meta ? getFinancialYearMonthToken(meta, wizardFYId) : `${startYear}-07`;
      const yr = startYear + (meta ? meta.yearOffset : 0);
      return {
        id: token,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        name: meta ? meta.monthName : lt.leaveTypeName,
        fullLabel: meta ? `${meta.monthName} ${yr}` : `${lt.leaveTypeName} ${yr}`,
      };
    });
  }, [activeMonthlyOffLeaveTypes, wizardFYId]);

  // Load employee configuration helper
  const loadEmployeeSetupData = (empId: string, fyId: string) => {
    if (!empId || !fyId) {
      setExistingSetupFound(false);
      setBasicQuotas({});
      setEditingBasicQuotas({});
      setSelectedMonthlyOffMonths([]);
      setSelectedGazettedIds([]);
      setIslamicConfig({});
      setEditingIslamicConfig({});
      return;
    }

    const empObj = employees.find((e) => e.employeeId === empId);

    // Check if EmployeeQuotaSetup document exists in local list
    const existingSetup = quotaSetups.find(
      (s) => s.employeeId === empId && s.financialYearId === fyId
    );

    if (existingSetup && existingSetup.isCompleted) {
      setExistingSetupFound(true);
      setBasicQuotas(existingSetup.basicQuotas || {});
      setEditingBasicQuotas({});
      setSelectedMonthlyOffMonths(existingSetup.monthlyOffMonths || []);
      setSelectedGazettedIds(existingSetup.gazettedHolidayIds || []);
      setIslamicConfig(existingSetup.islamicHolidays || {});
      setEditingIslamicConfig({});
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
        const gzIds: string[] = [];
        const isl: Record<string, { selected: boolean; days: number }> = {};

        existingQuotas.forEach((q) => {
          if (q.leaveTypeId === 'LT-MO' || q.category === 'Monthly Off Leaves') {
            // Reconstruct monthly off selection
          } else if (q.category === 'Gazetted Leaves' || q.leaveTypeId.startsWith('LT-GZ-')) {
            if (q.revisedQuota > 0 || q.originalQuota > 0) {
              gzIds.push(q.leaveTypeId);
            }
          } else if (q.category === 'Islamic Holidays' || q.leaveTypeId.startsWith('LT-ISL-')) {
            const days = q.revisedQuota || q.originalQuota || 0;
            isl[q.leaveTypeId] = { selected: days > 0, days };
          } else {
            bq[q.leaveTypeId] = q.revisedQuota ?? q.originalQuota ?? 0;
          }
        });

        setBasicQuotas(bq);
        setEditingBasicQuotas({});
        setSelectedGazettedIds(gzIds);
        setIslamicConfig(isl);
        setEditingIslamicConfig({});
      } else {
        // Brand new setup - initialize all assigned quota fields to 0
        setExistingSetupFound(false);
        const initBq: Record<string, number> = {};
        basicLeaveTypes.forEach((lt) => {
          initBq[lt.leaveTypeId] = 0;
        });
        setBasicQuotas(initBq);
        setEditingBasicQuotas({});

        // Do not auto-populate monthly off; initialize to empty (0 assigned)
        setSelectedMonthlyOffMonths([]);

        // Do not auto-populate gazetted holidays; initialize to empty (0 assigned)
        setSelectedGazettedIds([]);

        // Do not auto-populate Islamic holidays; initialize each to unselected with 0 days
        const initIsl: Record<string, { selected: boolean; days: number }> = {};
        islamicLeaveTypes.forEach((isl) => {
          initIsl[isl.leaveTypeId] = {
            selected: false,
            days: 0,
          };
        });
        setIslamicConfig(initIsl);
        setEditingIslamicConfig({});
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
      setSelectedMonthlyOffMonths([]);
      setSelectedGazettedIds([]);
      setIslamicConfig({});
    }
  }, [selectedEmpId, wizardFYId, quotaSetups, quotas]);

  // Action: Row-level Quota Setup Entry Point
  const handleStartQuotaSetup = (empId: string) => {
    setSelectedEmpId(empId);
    loadEmployeeSetupData(empId, wizardFYId);
    setStepError(null);
    setCurrentStep(2);
  };

  // Action: Reset Quota Callback
  const handleResetSuccess = async () => {
    setExistingSetupFound(false);
    const zeroBq: Record<string, number> = {};
    basicLeaveTypes.forEach((lt) => {
      zeroBq[lt.leaveTypeId] = 0;
    });
    setBasicQuotas(zeroBq);
    setEditingBasicQuotas({});
    setSelectedMonthlyOffMonths([]);
    setSelectedGazettedIds([]);
    const zeroIsl: Record<string, { selected: boolean; days: number }> = {};
    islamicLeaveTypes.forEach((isl) => {
      zeroIsl[isl.leaveTypeId] = { selected: false, days: 0 };
    });
    setIslamicConfig(zeroIsl);
    setEditingIslamicConfig({});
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
    setStepError(null);
    return true;
  };

  // Step 2 Validation (Basic Leave Quotas)
  const validateStep2 = () => {
    for (const lt of basicLeaveTypes) {
      if (lt.quotaType === 'Standard') {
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
    }
    setStepError(null);
    return true;
  };

  // Step 3 Validation (Monthly Off)
  const validateStep3 = () => {
    setStepError(null);
    return true;
  };

  // Step 4 Validation (Gazetted Holidays)
  const validateStep4 = () => {
    setStepError(null);
    return true;
  };

  // Step 5 Validation (Islamic Holidays)
  const validateStep5 = () => {
    for (const lt of islamicLeaveTypes) {
      const cfg = islamicConfig[lt.leaveTypeId];
      if (cfg && cfg.selected) {
        if (!cfg.days || cfg.days < 1) {
          setStepError(`Please enter at least 1 day for selected holiday "${lt.leaveTypeName}".`);
          return false;
        }
        const maxLimit = lt.maximumQuota || 5;
        if (cfg.days > maxLimit) {
          setStepError(
            `Assigned days for "${lt.leaveTypeName}" (${cfg.days} days) cannot exceed the policy limit of ${maxLimit} days.`
          );
          return false;
        }
      }
    }
    setStepError(null);
    return true;
  };

  const handleNext = () => {
    setStepError(null);
    if (currentStep === 1) {
      if (!validateStep1()) return;
    } else if (currentStep === 2) {
      if (!validateStep2()) return;
    } else if (currentStep === 3) {
      if (!validateStep3()) return;
    } else if (currentStep === 4) {
      if (!validateStep4()) return;
    } else if (currentStep === 5) {
      if (!validateStep5()) return;
    }
    setCurrentStep((prev) => Math.min(6, prev + 1));
  };

  const handleBack = () => {
    setStepError(null);
    if (currentStep === 2 && onClose) {
      onClose();
      return;
    }
    setCurrentStep((prev) => Math.max(1, prev - 1));
  };

  // Total entitlement days calculation
  const totalConfiguredDays = useMemo(() => {
    let sum = 0;
    // 1. Basic
    Object.values(basicQuotas).forEach((q) => {
      if (typeof q === 'number' && !isNaN(q)) sum += q;
    });
    // 2. Monthly Off
    sum += selectedMonthlyOffMonths.length;
    // 3. Gazetted
    sum += selectedGazettedIds.length;
    // 4. Islamic
    Object.values(islamicConfig).forEach((isl) => {
      if (isl.selected) sum += isl.days;
    });
    return sum;
  }, [basicQuotas, selectedMonthlyOffMonths, selectedGazettedIds, islamicConfig]);

  // Step 6: Final Confirmation & Save
  const handleConfirmAndAssignQuota = async () => {
    if (!selectedEmployee) return;
    setSaving(true);
    setStepError(null);

    try {
      const now = new Date().toISOString();
      const setupDocId = `${selectedEmployee.employeeId}_${wizardFYId}`;
      const operations: Array<(b: WriteBatch) => void> = [];

      // 1. Create or update EmployeeQuotaSetups master document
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
        monthlyOffMonths: selectedMonthlyOffMonths,
        gazettedHolidayIds: selectedGazettedIds,
        islamicHolidays: islamicConfig,
        totalEntitlementDays: totalConfiguredDays,
        createdDate: now,
        createdBy: userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };

      operations.push((b) =>
        b.set(doc(db, 'EmployeeQuotaSetups', setupDocId), removeUndefinedFields(setupData), { merge: true })
      );

      // 2. Synchronize each leave type into EmployeeQuotas ledger
      // A. Basic Leaves
      for (const lt of basicLeaveTypes) {
        const qDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${lt.leaveTypeId}`;
        const quotaAmount = lt.quotaType === 'Unlimited' ? 0 : (basicQuotas[lt.leaveTypeId] || 0);

        // Fetch usage if leave records exist
        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: wizardFYId,
          leaveRecords,
        });

        const existingQ = quotas.find((q) => q.id === qDocId);
        // Only write if there is a quota, or existing record, or unlimited
        if (quotaAmount === 0 && lt.quotaType !== 'Unlimited' && !existingQ && usage.netUsedDays === 0) {
          continue;
        }

        const carryForward = existingQ?.carryForward || 0;
        const adjustments = existingQ?.adjustments || 0;
        const revisedQuota = quotaAmount + adjustments;
        const remaining = lt.quotaType === 'Unlimited' ? 999999 : Math.max(0, revisedQuota + carryForward - usage.netUsedDays);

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

      // B. Individual Monthly Off Leave Types
      for (const lt of activeMonthlyOffLeaveTypes) {
        const meta = resolveMonthlyOffMetadata(lt);
        if (!meta) continue;
        const token = getFinancialYearMonthToken(meta, wizardFYId);
        const qDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${lt.leaveTypeId}`;
        const isSelected = selectedMonthlyOffMonths.includes(token);
        const originalQuota = isSelected ? 1 : 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: wizardFYId,
          leaveRecords,
        });

        const existingQ = quotas.find((q) => q.id === qDocId);
        const carryForward = existingQ?.carryForward || 0;
        const adjustments = existingQ?.adjustments || 0;
        const revisedQuota = originalQuota + adjustments;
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
          category: 'Monthly Off Leaves',
          quotaType: 'Standard',
          originalQuota,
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

      // Sync summary record for legacy LT-MO compatibility
      const moSummaryDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${MONTHLY_OFF_LEAVE_TYPE_ID}`;
      const totalMoSelected = selectedMonthlyOffMonths.length;
      const moUsage = calculateAuthoritativeLeaveUsage({
        employeeId: selectedEmployee.employeeId,
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        financialYearId: wizardFYId,
        leaveRecords,
      });
      const moSummaryData: EmployeeQuota = {
        id: moSummaryDocId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        financialYearId: wizardFYId,
        financialYearName: wizardFYId,
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: 'Monthly Off',
        category: 'Monthly Off Leaves',
        quotaType: 'Standard',
        originalQuota: totalMoSelected,
        adjustments: 0,
        revisedQuota: totalMoSelected,
        carryForward: 0,
        used: moUsage.netUsedDays,
        remaining: Math.max(0, totalMoSelected - moUsage.netUsedDays),
        createdDate: now,
        createdBy: userName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };
      operations.push((b) =>
        b.set(doc(db, 'EmployeeQuotas', moSummaryDocId), removeUndefinedFields(moSummaryData), { merge: true })
      );

      // C. Gazetted Holidays
      for (const lt of gazettedLeaveTypes) {
        const qDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${lt.leaveTypeId}`;
        const isSelected = selectedGazettedIds.includes(lt.leaveTypeId);
        const originalQuota = isSelected ? 1 : 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: wizardFYId,
          leaveRecords,
        });

        const existingQ = quotas.find((q) => q.id === qDocId);
        // Skip unselected gazetted holidays without any usage/history to save bandwidth
        if (!isSelected && !existingQ && usage.netUsedDays === 0) {
          continue;
        }

        const carryForward = existingQ?.carryForward || 0;
        const adjustments = existingQ?.adjustments || 0;
        const revisedQuota = originalQuota + adjustments;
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
          category: 'Gazetted Leaves',
          quotaType: 'Standard',
          originalQuota,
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

      // D. Islamic Holidays
      for (const lt of islamicLeaveTypes) {
        const qDocId = `${selectedEmployee.employeeId}_${wizardFYId}_${lt.leaveTypeId}`;
        const cfg = islamicConfig[lt.leaveTypeId];
        const isSelected = cfg ? cfg.selected : false;
        const originalQuota = isSelected ? (cfg.days || 1) : 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: wizardFYId,
          leaveRecords,
        });

        const existingQ = quotas.find((q) => q.id === qDocId);
        // Skip unselected islamic holidays without any usage/history
        if ((!isSelected || originalQuota === 0) && !existingQ && usage.netUsedDays === 0) {
          continue;
        }

        const carryForward = existingQ?.carryForward || 0;
        const adjustments = existingQ?.adjustments || 0;
        const revisedQuota = originalQuota + adjustments;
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
          category: 'Islamic Holidays',
          quotaType: 'Standard',
          originalQuota,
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

  // Filtered employees for Step 1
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
      {/* Step Progress Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-600" />
              Employee Quota Setup Wizard
            </h2>
            <p className="text-xs text-slate-500">
              Configure complete annual leave packages in advance for any Financial Year.
            </p>
          </div>
          <span className="px-3 py-1 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold border border-blue-200">
            Step {currentStep} of 6
          </span>
        </div>

        {/* 6 Step Indicators */}
        <div className="grid grid-cols-6 gap-2">
          {[
            { step: 1, title: '1. Financial Year', icon: Calendar },
            { step: 2, title: '2. Basic Quotas', icon: Layers },
            { step: 3, title: '3. Monthly Off', icon: Calendar },
            { step: 4, title: '4. Gazetted', icon: Sparkles },
            { step: 5, title: '5. Islamic', icon: Moon },
            { step: 6, title: '6. Summary', icon: CheckCircle2 },
          ].map((s) => {
            const IconComponent = s.icon;
            const isCurrent = currentStep === s.step;
            const isCompleted = currentStep > s.step;
            return (
              <button
                key={s.step}
                type="button"
                onClick={() => {
                  if (currentStep > s.step) setCurrentStep(s.step);
                }}
                disabled={currentStep < s.step}
                className={`py-2 px-2 rounded-xl text-center transition flex flex-col items-center gap-1 cursor-pointer disabled:cursor-not-allowed ${
                  isCurrent
                    ? 'bg-blue-600 text-white font-bold shadow-xs'
                    : isCompleted
                    ? 'bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold'
                    : 'bg-slate-50 text-slate-400'
                }`}
              >
                <IconComponent className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[10px] truncate max-w-full hidden sm:inline">{s.title}</span>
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

      {/* STEP 1: FINANCIAL YEAR & EMPLOYEE SELECTION */}
      {currentStep === 1 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span>Step 1: Select Financial Year & Employee</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose the target Financial Year and employee. Any past, current, or future Financial Year can be configured.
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
              <p className="text-[11px] text-slate-400 mt-1">
                The Financial Year is the boundary for quota entitlement. No current-date lock is imposed.
              </p>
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

          {/* Employee Selection Search Table */}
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

            <div className="border border-slate-200 rounded-xl overflow-hidden">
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
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition cursor-pointer whitespace-nowrap"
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
      )}

      {/* STEP 2: BASIC LEAVE QUOTA */}
      {currentStep === 2 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600" />
                <span>Step 2: Basic Leave Quota for {wizardFYId}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Enter annual entitlement for card-based leave types (Annual Leave, Card Leave, Sick Leave, LWP).
                Entitlements dynamically come from the Leave Types master.
              </p>
            </div>
            {selectedEmployee && (
              <div className="px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 font-semibold shrink-0">
                {selectedEmployee.employeeName} ({selectedEmployee.employeeId}) • {selectedEmployee.farm}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {basicLeaveTypes.map((lt) => {
              const isUnlimited = lt.quotaType === 'Unlimited';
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
                    Category: {lt.category} • Max Quota Policy:{' '}
                    {isUnlimited ? 'Unlimited' : `${lt.maximumQuota ?? 0} days`}
                  </p>

                  <div className="flex items-center gap-2 pt-1">
                    <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                      Assigned Days:
                    </label>
                    {isUnlimited ? (
                      <span className="px-3 py-1 bg-amber-50 text-amber-800 rounded-lg text-xs font-bold border border-amber-200">
                        Unlimited (LWP)
                      </span>
                    ) : (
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
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* STEP 3: MONTHLY OFF ENTITLEMENT */}
      {currentStep === 3 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                <span>Step 3: Monthly Off Entitlement ({wizardFYId})</span>
                {selectedEmployee && (
                  <span className="text-xs font-semibold text-blue-700 font-normal">
                    • {selectedEmployee.employeeName} ({selectedEmployee.employeeId})
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select which of the 12 months in this Financial Year have Monthly Off entitlement for this employee.
                Full forward configuration is enabled with no calendar-date restrictions.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setSelectedMonthlyOffMonths(financialYearMonths.map((m) => m.id))}
                className="px-3 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Select All (12 Mos)
              </button>
              <button
                type="button"
                onClick={() => setSelectedMonthlyOffMonths([])}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Clear All
              </button>
            </div>
          </div>

          <div className="p-3 bg-blue-50/50 border border-blue-200 rounded-xl text-xs text-blue-900 flex items-center justify-between">
            <span>
              Total Entitled Monthly Offs:{' '}
              <strong className="text-blue-900 font-extrabold">{selectedMonthlyOffMonths.length} Days</strong> ({selectedMonthlyOffMonths.length} of {financialYearMonths.length} Active Monthly Leave Types)
            </span>
            <span className="text-[11px] text-blue-700">1 day per entitled month</span>
          </div>

          {financialYearMonths.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center italic">
              No active Monthly Off Leave Types found in Leave Type Master. Please activate Monthly Off Leave Types in Leave Types Master.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {financialYearMonths.map((m) => {
                const isSelected = selectedMonthlyOffMonths.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        setSelectedMonthlyOffMonths((prev) => prev.filter((id) => id !== m.id));
                      } else {
                        setSelectedMonthlyOffMonths((prev) => [...prev, m.id]);
                      }
                    }}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-center justify-between ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">{m.leaveTypeName || m.name}</div>
                      <div className={`text-[10px] font-mono ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                        {m.fullLabel} ({m.id})
                      </div>
                    </div>
                    {isSelected ? (
                      <Check className="w-4 h-4 text-white" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-slate-300" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* STEP 4: GAZETTED HOLIDAYS */}
      {currentStep === 4 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span>Step 4: Gazetted Holidays ({wizardFYId})</span>
                {selectedEmployee && (
                  <span className="text-xs font-semibold text-emerald-700 font-normal">
                    • {selectedEmployee.employeeName} ({selectedEmployee.employeeId})
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select which Gazetted Holidays apply to this employee. Loaded dynamically from Leave Types master.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setSelectedGazettedIds(gazettedLeaveTypes.map((g) => g.leaveTypeId))}
                className="px-3 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedGazettedIds([])}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition cursor-pointer"
              >
                Clear All
              </button>
            </div>
          </div>

          <div className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between">
            <span>
              Entitled Gazetted Holidays:{' '}
              <strong className="text-emerald-900 font-extrabold">{selectedGazettedIds.length} Days</strong> ({selectedGazettedIds.length} holidays selected)
            </span>
            <span className="text-[11px] text-emerald-700">1 day per holiday</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {gazettedLeaveTypes.map((gt) => {
              const isSelected = selectedGazettedIds.includes(gt.leaveTypeId);
              return (
                <button
                  key={gt.leaveTypeId}
                  type="button"
                  onClick={() => {
                    if (isSelected) {
                      setSelectedGazettedIds((prev) => prev.filter((id) => id !== gt.leaveTypeId));
                    } else {
                      setSelectedGazettedIds((prev) => [...prev, gt.leaveTypeId]);
                    }
                  }}
                  className={`p-3.5 rounded-xl border text-left transition cursor-pointer flex items-center justify-between ${
                    isSelected
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <div className="font-bold text-xs">{gt.leaveTypeName}</div>
                    <div className={`text-[10px] font-mono ${isSelected ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {gt.leaveTypeId} • 1 Day Entitlement
                    </div>
                  </div>
                  {isSelected ? (
                    <Check className="w-4 h-4 text-white" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border border-slate-300" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* STEP 5: ISLAMIC HOLIDAYS */}
      {currentStep === 5 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Moon className="w-4 h-4 text-purple-600" />
                <span>Step 5: Islamic Holidays ({wizardFYId})</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Select which Islamic Holidays apply to this employee and configure the days entitled. Flexible holidays
                like Eid-ul-Fitr and Eid-ul-Adha can have variable days according to Leave Type rules.
              </p>
            </div>
            {selectedEmployee && (
              <div className="px-3 py-1.5 bg-purple-50 border border-purple-200 rounded-xl text-xs text-purple-900 font-semibold shrink-0">
                {selectedEmployee.employeeName} ({selectedEmployee.employeeId})
              </div>
            )}
          </div>

          <div className="space-y-3">
            {islamicLeaveTypes.map((isl) => {
              const cfg = islamicConfig[isl.leaveTypeId] || { selected: false, days: isl.maximumQuota || 1 };
              const isFlexible = (isl.maximumQuota || 1) > 1;

              return (
                <div
                  key={isl.leaveTypeId}
                  className={`p-4 rounded-xl border transition ${
                    cfg.selected
                      ? 'bg-purple-50/50 border-purple-200'
                      : 'bg-white border-slate-200 opacity-80'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={cfg.selected}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIslamicConfig((prev) => ({
                            ...prev,
                            [isl.leaveTypeId]: {
                              selected: checked,
                              days: cfg.days || isl.maximumQuota || 1,
                            },
                          }));
                        }}
                        className="w-4 h-4 text-purple-600 rounded cursor-pointer"
                      />
                      <div>
                        <div className="font-bold text-xs text-slate-900">{isl.leaveTypeName}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {isl.leaveTypeId} • Maximum Allowed: {isl.maximumQuota || 1} day(s)
                        </div>
                      </div>
                    </div>

                    {cfg.selected && (
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-slate-700">Entitled Days:</label>
                        {isFlexible ? (
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editingIslamicConfig[isl.leaveTypeId] !== undefined ? editingIslamicConfig[isl.leaveTypeId] : (cfg.days !== undefined ? String(cfg.days) : '')}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/[^0-9]/g, '');
                              let cleaned = raw;
                              if (raw.length > 1 && raw.startsWith('0')) {
                                cleaned = raw.replace(/^0+/, '');
                              }
                              setEditingIslamicConfig((prev) => ({ ...prev, [isl.leaveTypeId]: cleaned }));

                              const parsed = parseInt(cleaned, 10) || 0;
                              const maxQ = isl.maximumQuota || 5;
                              const clamped = Math.max(1, Math.min(maxQ, parsed));
                              setIslamicConfig((prev) => ({
                                ...prev,
                                [isl.leaveTypeId]: { ...cfg, days: clamped },
                              }));
                            }}
                            onBlur={() => {
                              setEditingIslamicConfig((prev) => {
                                const copy = { ...prev };
                                delete copy[isl.leaveTypeId];
                                return copy;
                              });
                            }}
                            className="w-20 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-purple-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 font-mono"
                          />
                        ) : (
                          <span className="px-3 py-1 bg-white text-purple-800 rounded-lg text-xs font-bold border border-purple-200">
                            1 Day
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* STEP 6: FINAL SUMMARY */}
      {currentStep === 6 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-6">
          <div className="border-b border-slate-100 pb-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-blue-600" />
              <span>Step 6: Review & Final Confirmation</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Review all configured quotas and entitlements before committing to the database. You can go back to make changes anytime.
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

          {/* Entitlement Breakdown Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
            <div className="bg-slate-50 p-3 border-b border-slate-200 font-bold text-slate-800">
              Entitlement Package Summary
            </div>
            <div className="divide-y divide-slate-100">
              {/* Basic Quotas */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">Basic Card Leaves:</span>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                    {basicLeaveTypes.map((lt) => {
                      const days = basicQuotas[lt.leaveTypeId] ?? 0;
                      return (
                        <span key={lt.leaveTypeId} className="px-2 py-0.5 bg-slate-100 rounded text-slate-700">
                          {lt.leaveTypeName}: <strong>{lt.quotaType === 'Unlimited' ? 'Unlimited' : `${days}d`}</strong>
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Monthly Off */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">Monthly Off Leaves:</span>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {selectedMonthlyOffMonths.length} month(s) selected: {selectedMonthlyOffMonths.join(', ') || 'None'}
                  </div>
                </div>
                <span className="font-bold text-blue-700 shrink-0">{selectedMonthlyOffMonths.length} Days</span>
              </div>

              {/* Gazetted */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">Gazetted Holidays:</span>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {selectedGazettedIds.length} holiday(s) selected
                  </div>
                </div>
                <span className="font-bold text-emerald-700 shrink-0">{selectedGazettedIds.length} Days</span>
              </div>

              {/* Islamic */}
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">Islamic Holidays:</span>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                    {islamicLeaveTypes.map((isl) => {
                      const cfg = islamicConfig[isl.leaveTypeId];
                      if (!cfg || !cfg.selected) return null;
                      return (
                        <span key={isl.leaveTypeId} className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded border border-purple-200">
                          {isl.leaveTypeName}: <strong>{cfg.days}d</strong>
                        </span>
                      );
                    })}
                  </div>
                </div>
                <span className="font-bold text-purple-700 shrink-0">
                  {Object.values(islamicConfig).reduce((s, c) => (c.selected ? s + c.days : s), 0)} Days
                </span>
              </div>
            </div>

            <div className="p-3.5 bg-blue-50/70 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="font-extrabold text-blue-900 text-sm">Total Configured Entitlements:</span>
              <strong className="text-blue-900 text-base">{totalConfiguredDays} Days</strong>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Buttons: Back & Next / Confirm - Active for Setup Workflow (Steps 2 to 6) */}
      {currentStep > 1 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex items-center justify-between">
          <button
            type="button"
            onClick={handleBack}
            disabled={saving}
            className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{currentStep === 2 ? 'Back to Employee List' : 'Back'}</span>
          </button>

          {currentStep < 6 ? (
            <button
              type="button"
              onClick={handleNext}
              className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <span>Next Step</span>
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
      )}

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
