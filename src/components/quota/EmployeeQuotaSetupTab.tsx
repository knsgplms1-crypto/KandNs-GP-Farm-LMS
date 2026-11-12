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
  CarryForwardRecord,
  Farm,
  Designation,
  LeaveRecord,
} from '../../types';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearDateRange,
  getFinancialYearFromDate,
} from '../../utils/leaveCalculations';
import { getPreviousFinancialYearId } from '../../utils/monthlyOffUtils';
import { parseDateToISO } from '../../utils/dateUtils';
import { removeUndefinedFields } from '../../utils/formUtils';
import { commitChunkedOperations } from '../../utils/firestoreUtils';
import { ResetQuotaModal } from './ResetQuotaModal';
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
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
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
  carryForwardRecords?: CarryForwardRecord[];
  leaveRecords?: LeaveRecord[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
  onUpdateEmployeeQuota?: (setup: EmployeeQuotaSetup, updatedQuotas: EmployeeQuota[]) => void;
  onResetEmployeeQuota?: (empId: string, fyId: string, resetQuotas: EmployeeQuota[], resetSetup: EmployeeQuotaSetup) => void;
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
  carryForwardRecords = [],
  leaveRecords = [],
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
  onUpdateEmployeeQuota,
  onResetEmployeeQuota,
  preselectedEmpId,
  initialFilterMode,
  initialStep,
  onClose,
}) => {
  // Wizard active state: false = main Employee Quota Setup table view; true = dedicated wizard page
  const [isWizardActive, setIsWizardActive] = useState<boolean>(Boolean(preselectedEmpId));

  // Reset Quota Modal State
  const [resetModalOpen, setResetModalOpen] = useState<boolean>(false);
  const [resetTargetEmployee, setResetTargetEmployee] = useState<Employee | null>(null);

  // Selected Financial Year & Selected Employee
  const [wizardFYId, setWizardFYId] = useState<string>(selectedFYId || financialYears[0]?.id || 'FY-2026-27');
  const [selectedEmpId, setSelectedEmpId] = useState<string>(preselectedEmpId || '');
  const [empSearch, setEmpSearch] = useState<string>('');
  const [farmFilter, setFarmFilter] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [setupStatusFilter, setSetupStatusFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Card Leave Quotas ONLY for AL, CL, SL
  const [basicQuotas, setBasicQuotas] = useState<Record<string, number>>({});
  const [editingBasicQuotas, setEditingBasicQuotas] = useState<Record<string, string>>({});

  // State flags
  const [existingSetupFound, setExistingSetupFound] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Modal Warning Dialog State for Mandatory Quota Setup Validations
  const [validationWarning, setValidationWarning] = useState<{
    title: string;
    message: string;
  } | null>(null);

  // Sync FY from props
  useEffect(() => {
    if (selectedFYId) {
      setWizardFYId(selectedFYId);
    }
  }, [selectedFYId]);

  // Sync preselected employee
  useEffect(() => {
    if (preselectedEmpId) {
      handleStartQuotaSetup(preselectedEmpId);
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

  // Helper for Validation 2: Authoritative AL closing/outstanding balance calculation for previous FY
  const getPreviousFYALBalance = (empId: string, prevFYId: string): number => {
    const normEmpId = empId.trim().toLowerCase();

    // Find AL leave type
    const alLt = leaveTypes.find((lt) => {
      const code = (lt.leaveCode || '').toUpperCase();
      const name = (lt.leaveTypeName || '').toUpperCase();
      return code === 'AL' || name.includes('ANNUAL') || name === 'AL' || lt.leaveTypeId === 'LT-001';
    });

    const alTypeId = alLt?.leaveTypeId || 'LT-001';

    // 1. Check EmployeeQuotas ledger
    const matchedQuota = (quotas || []).find(
      (q) =>
        (q.employeeId || '').trim().toLowerCase() === normEmpId &&
        q.financialYearId === prevFYId &&
        (q.leaveTypeId === alTypeId ||
          (alLt?.leaveCode && q.leaveTypeId === alLt.leaveCode) ||
          q.leaveTypeName?.toUpperCase().includes('ANNUAL'))
    );

    if (matchedQuota) {
      const revQuota = matchedQuota.revisedQuota ?? matchedQuota.originalQuota ?? 0;
      const carryForward = matchedQuota.carryForward ?? 0;
      const encashed = matchedQuota.encashed ?? 0;

      const usage = calculateAuthoritativeLeaveUsage({
        employeeId: empId,
        leaveTypeId: alTypeId,
        financialYearId: prevFYId,
        leaveRecords: leaveRecords || [],
      });

      return revQuota + carryForward - usage.netUsedDays - encashed;
    }

    // 2. Check EmployeeQuotaSetups master document
    const matchedSetup = (quotaSetups || []).find(
      (s) =>
        (s.employeeId || '').trim().toLowerCase() === normEmpId &&
        s.financialYearId === prevFYId &&
        s.isCompleted
    );

    if (matchedSetup && matchedSetup.basicQuotas) {
      const alQuota =
        matchedSetup.basicQuotas[alTypeId] ??
        matchedSetup.basicQuotas['LT-001'] ??
        matchedSetup.basicQuotas['AL'] ??
        0;

      const matchedCF = (carryForwardRecords || []).find(
        (r) =>
          (r.employeeId || '').trim().toLowerCase() === normEmpId &&
          r.newFinancialYearId === prevFYId &&
          (r.leaveTypeId === alTypeId || r.leaveTypeName?.toUpperCase().includes('ANNUAL') || r.leaveTypeId === 'AL') &&
          r.status === 'Completed'
      );
      const cfVal = Number(matchedCF?.actualCarryForward ?? matchedCF?.eligibleCarryForward ?? 0);

      const usage = calculateAuthoritativeLeaveUsage({
        employeeId: empId,
        leaveTypeId: alTypeId,
        financialYearId: prevFYId,
        leaveRecords: leaveRecords || [],
      });

      return alQuota + cfVal - usage.netUsedDays;
    }

    // 3. Established zero-balance convention when no previous FY record exists
    return 0;
  };

  // Helper for Validation 3: Date of Joining vs Selected Financial Year
  const checkValidation3JoiningDate = (joiningDateStr: string, selectedFYId: string): boolean => {
    if (!joiningDateStr) return false;
    const joiningIso = parseDateToISO(joiningDateStr);
    if (!joiningIso) return false;

    const selectedFYRange = getFinancialYearDateRange(selectedFYId);
    const joiningFYId = getFinancialYearFromDate(joiningIso);
    const joiningFYRange = getFinancialYearDateRange(joiningFYId);

    // 1. Block if selected FY is strictly earlier than employee's joining FY
    if (selectedFYRange.startDate < joiningFYRange.startDate) {
      return false;
    }

    // 2. Block if joining date is before 1 July of selected FY starting year (e.g. 30-Jun-2025 < 2025-07-01 for FY-2025-26)
    if (joiningIso < selectedFYRange.startDate && selectedFYRange.startDate.startsWith(joiningIso.slice(0, 4))) {
      return false;
    }

    // 3. Block if joining date is before selected FY start date for selectedFY == joiningFY
    if (joiningIso < selectedFYRange.startDate && selectedFYId === joiningFYId) {
      return false;
    }

    return true;
  };

  // Action: Row-level Quota Setup Entry Point — performs 3 mandatory validations before opening wizard
  const handleStartQuotaSetup = (empId: string) => {
    setStepError(null);
    setValidationWarning(null);

    const emp = employees.find((e) => e.employeeId === empId);
    if (!emp) {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: 'Quota setup cannot be performed because the selected employee record could not be found.',
      });
      return;
    }

    // =========================================================================
    // VALIDATION 1 — EMPLOYEE PAYROLL STATUS
    // =========================================================================
    const payrollStatus = (emp.payrollStatus || '').trim().toLowerCase();
    if (payrollStatus === 'daily wager' || payrollStatus === 'dailywager') {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager.",
      });
      return; // Stop immediately. Do not proceed to Validation 2 or 3.
    }

    // =========================================================================
    // VALIDATION 2 — PREVIOUS FINANCIAL YEAR ANNUAL LEAVE BALANCE
    // =========================================================================
    let prevFYALBalance = 0;
    try {
      const prevFYId = getPreviousFinancialYearId(wizardFYId);
      prevFYALBalance = getPreviousFYALBalance(emp.employeeId, prevFYId);
    } catch (err) {
      console.error('Error calculating previous FY AL balance:', err);
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed due to an error retrieving the previous financial year's Annual Leave balance.",
      });
      return; // Stop immediately.
    }

    if (prevFYALBalance > 0) {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed for this employee because an outstanding Annual Leave (AL) balance exists in the previous financial year. Please clear the previous financial year's Annual Leave balance before proceeding.",
      });
      return; // Stop immediately. Do not proceed to Validation 3.
    }

    // =========================================================================
    // VALIDATION 3 — DATE OF JOINING VS. SELECTED FINANCIAL YEAR
    // =========================================================================
    if (!emp.joiningDate || !emp.joiningDate.trim()) {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
      });
      return; // Stop immediately.
    }

    const joiningIso = parseDateToISO(emp.joiningDate);
    if (!joiningIso) {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
      });
      return; // Stop immediately.
    }

    const isValidJoiningDate = checkValidation3JoiningDate(emp.joiningDate, wizardFYId);
    if (!isValidJoiningDate) {
      setValidationWarning({
        title: 'Quota Setup Not Allowed',
        message: "Quota setup cannot be performed because the selected financial year starts before the employee's Date of Joining. Quota setup is only allowed from the employee's joining financial year onwards.",
      });
      return; // Stop immediately.
    }

    // All three validations passed! Initialize employee setup data and open wizard.
    setSelectedEmpId(empId);
    loadEmployeeSetupData(empId, wizardFYId);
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
    if (onClose) {
      onClose();
    }
  };

  // Quota Input Validation
  const validateQuotaInputs = () => {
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

  // Total entitlement days calculation (AL, CL, SL only)
  const totalConfiguredDays = useMemo(() => {
    let sum = 0;
    cardLeaveTypes.forEach((lt) => {
      const q = basicQuotas[lt.leaveTypeId];
      if (typeof q === 'number' && !isNaN(q)) sum += q;
    });
    return sum;
  }, [basicQuotas, cardLeaveTypes]);

  // Single-Step Confirmation & Save with real async processing feedback
  const handleConfirmAndAssignQuota = async () => {
    if (!selectedEmployee) return;
    if (saving) return; // Prevent duplicate submissions

    if (!validateQuotaInputs()) return;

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
      const savedQuotas: EmployeeQuota[] = [];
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
          createdDate: existingQ?.createdDate || now,
          createdBy: existingQ?.createdBy || (userName || 'Production Manager'),
          lastUpdated: now,
          lastUpdatedBy: userName || 'Production Manager',
        };

        savedQuotas.push(qData);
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

      // Targeted parent state update (avoids full 9-collection reload)
      if (onUpdateEmployeeQuota) {
        onUpdateEmployeeQuota(setupData, savedQuotas);
      } else {
        await onRefreshData();
      }

      // Mark existing setup as found so the UI reflects "Existing Configuration Loaded"
      setExistingSetupFound(true);

      // Preserve the current Employee Quota Setup screen after successful assignment as mandated.
      // Do not reset the wizard or clear selected employee unexpectedly.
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

  // Helper to calculate authoritative Annual Leave carry-forward display
  const getAnnualCarryForwardDisplay = (
    empId: string,
    hasSetup: boolean
  ): { text: string; numVal: number } => {
    if (!hasSetup) {
      return { text: '—', numVal: -1 };
    }

    // 1. Check EmployeeQuotas ledger for AL in target FY
    const matchedQuota = quotas.find(
      (q) =>
        q.employeeId === empId &&
        q.financialYearId === wizardFYId &&
        ((alLeaveType ? q.leaveTypeId === alLeaveType.leaveTypeId : false) ||
          (alLeaveType?.leaveCode ? q.leaveTypeId === alLeaveType.leaveCode : false) ||
          q.leaveTypeName?.toUpperCase().includes('ANNUAL'))
    );

    if (matchedQuota && matchedQuota.carryForward !== undefined && matchedQuota.carryForward !== null) {
      const val = Number(matchedQuota.carryForward);
      return { text: String(val), numVal: val };
    }

    // 2. Check CarryForwardRecords authoritative source for AL
    const matchedCF = (carryForwardRecords || []).find(
      (r) =>
        r.employeeId === empId &&
        r.newFinancialYearId === wizardFYId &&
        ((alLeaveType && r.leaveTypeId === alLeaveType.leaveTypeId) ||
          r.leaveTypeName?.toUpperCase().includes('ANNUAL') ||
          r.leaveTypeId === 'AL') &&
        r.status === 'Completed'
    );

    if (matchedCF) {
      const val = Number(matchedCF.actualCarryForward ?? matchedCF.eligibleCarryForward ?? 0);
      return { text: String(val), numVal: val };
    }

    // 3. Setup completed with no carry-forward days -> 0
    return { text: '0', numVal: 0 };
  };

  type SortColumn =
    | 'employeeId'
    | 'employeeName'
    | 'farm'
    | 'designation'
    | 'quotaStatus'
    | 'annualCarryForward'
    | 'al'
    | 'cl'
    | 'sl';

  type SortDirection = 'asc' | 'desc';

  // DEFAULT SORTING: Employee ID Ascending
  const [sortColumn, setSortColumn] = useState<SortColumn>('employeeId');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  // Base list of active staff for PM / Farm view
  const baseEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if ((emp.employmentStatus as string) === 'Inactive') return false;
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      return true;
    });
  }, [employees, isPM, userFarmId]);

  // Enriched staff objects with status, carry-forward, and quotas
  const enrichedEmployees = useMemo(() => {
    return baseEmployees.map((emp) => {
      const hasSetup = quotaSetups.some(
        (s) => s.employeeId === emp.employeeId && s.financialYearId === wizardFYId && s.isCompleted
      );
      const annualCF = getAnnualCarryForwardDisplay(emp.employeeId, hasSetup);
      const alQuotaDisplay = getQuotaDisplay(emp.employeeId, alLeaveType);
      const clQuotaDisplay = getQuotaDisplay(emp.employeeId, clLeaveType);
      const slQuotaDisplay = getQuotaDisplay(emp.employeeId, slLeaveType);

      const alNum = typeof alQuotaDisplay === 'number' ? alQuotaDisplay : -1;
      const clNum = typeof clQuotaDisplay === 'number' ? clQuotaDisplay : -1;
      const slNum = typeof slQuotaDisplay === 'number' ? slQuotaDisplay : -1;

      return {
        emp,
        hasSetup,
        quotaStatusText: hasSetup ? 'Configured' : 'Pending Setup',
        annualCFText: annualCF.text,
        annualCFNum: annualCF.numVal,
        alQuotaDisplay,
        alNum,
        clQuotaDisplay,
        clNum,
        slQuotaDisplay,
        slNum,
      };
    });
  }, [baseEmployees, quotaSetups, wizardFYId, alLeaveType, clLeaveType, slLeaveType, quotas, carryForwardRecords]);

  // Filtered employee list (preserves all top page-level filters)
  const filteredEmployeesEnriched = useMemo(() => {
    return enrichedEmployees.filter((item) => {
      const { emp, hasSetup } = item;

      // Existing Top Page-Level Filters (Preserved)
      if (farmFilter !== 'ALL' && emp.farm !== farmFilter) return false;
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
  }, [enrichedEmployees, farmFilter, setupStatusFilter, empSearch]);

  // Sorted employee list
  const sortedEmployeesEnriched = useMemo(() => {
    const list = [...filteredEmployeesEnriched];
    const dirMultiplier = sortDirection === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      switch (sortColumn) {
        case 'employeeId': {
          // Numerical sorting for Employee ID (1, 2, 3, ... 9, 10, 11)
          const strA = (a.emp.employeeId || '').trim();
          const strB = (b.emp.employeeId || '').trim();

          const numA = parseInt(strA.replace(/\D/g, ''), 10);
          const numB = parseInt(strB.replace(/\D/g, ''), 10);

          if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
            return (numA - numB) * dirMultiplier;
          }
          return strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' }) * dirMultiplier;
        }

        case 'employeeName':
          return (
            a.emp.employeeName.localeCompare(b.emp.employeeName, undefined, { sensitivity: 'base' }) * dirMultiplier
          );

        case 'farm':
          return (a.emp.farm || '').localeCompare(b.emp.farm || '', undefined, { sensitivity: 'base' }) * dirMultiplier;

        case 'designation':
          return (
            (a.emp.designation || '').localeCompare(b.emp.designation || '', undefined, { sensitivity: 'base' }) *
            dirMultiplier
          );

        case 'quotaStatus': {
          const valA = a.hasSetup ? 1 : 0;
          const valB = b.hasSetup ? 1 : 0;
          if (valA !== valB) {
            return (valA - valB) * dirMultiplier;
          }
          const numA = parseInt(a.emp.employeeId.replace(/\D/g, ''), 10);
          const numB = parseInt(b.emp.employeeId.replace(/\D/g, ''), 10);
          if (!isNaN(numA) && !isNaN(numB)) return (numA - numB) * dirMultiplier;
          return a.emp.employeeId.localeCompare(b.emp.employeeId, undefined, { numeric: true }) * dirMultiplier;
        }

        case 'annualCarryForward': {
          if (a.annualCFNum !== b.annualCFNum) {
            return (a.annualCFNum - b.annualCFNum) * dirMultiplier;
          }
          const numA = parseInt(a.emp.employeeId.replace(/\D/g, ''), 10);
          const numB = parseInt(b.emp.employeeId.replace(/\D/g, ''), 10);
          if (!isNaN(numA) && !isNaN(numB)) return (numA - numB) * dirMultiplier;
          return a.emp.employeeId.localeCompare(b.emp.employeeId, undefined, { numeric: true }) * dirMultiplier;
        }

        case 'al': {
          if (a.alNum !== b.alNum) {
            return (a.alNum - b.alNum) * dirMultiplier;
          }
          return a.emp.employeeId.localeCompare(b.emp.employeeId, undefined, { numeric: true }) * dirMultiplier;
        }

        case 'cl': {
          if (a.clNum !== b.clNum) {
            return (a.clNum - b.clNum) * dirMultiplier;
          }
          return a.emp.employeeId.localeCompare(b.emp.employeeId, undefined, { numeric: true }) * dirMultiplier;
        }

        case 'sl': {
          if (a.slNum !== b.slNum) {
            return (a.slNum - b.slNum) * dirMultiplier;
          }
          return a.emp.employeeId.localeCompare(b.emp.employeeId, undefined, { numeric: true }) * dirMultiplier;
        }

        default:
          return 0;
      }
    });

    return list;
  }, [filteredEmployeesEnriched, sortColumn, sortDirection]);

  // Reset pagination when filter or sort changes
  useEffect(() => {
    setCurrentPage(1);
  }, [wizardFYId, farmFilter, setupStatusFilter, empSearch, sortColumn, sortDirection]);

  const pageSize = 50;
  const totalCount = sortedEmployeesEnriched.length;
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const clampedPage = Math.min(currentPage, totalPages);

  const paginatedEmployees = useMemo(() => {
    const start = (clampedPage - 1) * pageSize;
    return sortedEmployeesEnriched.slice(start, start + pageSize);
  }, [sortedEmployeesEnriched, clampedPage, pageSize]);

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
                  Manage and configure Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL) quotas for employees. Select an employee and click &quot;Quota Setup&quot; to open the setup wizard.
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
                <div className="flex items-center gap-2">
                  <label className="text-xs font-bold text-slate-700">
                    Employees List <span className="text-slate-400 font-normal">({totalCount} found)</span>
                  </label>
                </div>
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
                    {/* Header Row 1: Titles with Sorting */}
                    <tr>
                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('employeeId')}
                          className="flex items-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase"
                          title="Sort by Employee ID"
                        >
                          <span>Employee ID</span>
                          {sortColumn === 'employeeId' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('employeeName')}
                          className="flex items-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase"
                          title="Sort by Employee Name"
                        >
                          <span>Name</span>
                          {sortColumn === 'employeeName' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('farm')}
                          className="flex items-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase"
                          title="Sort by Farm"
                        >
                          <span>Farm</span>
                          {sortColumn === 'farm' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('designation')}
                          className="flex items-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase"
                          title="Sort by Designation"
                        >
                          <span>Designation</span>
                          {sortColumn === 'designation' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => handleSort('quotaStatus')}
                          className="flex items-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase"
                          title="Sort by Quota Status"
                        >
                          <span>Quota Status</span>
                          {sortColumn === 'quotaStatus' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      {/* NEW COLUMN: Annual Carry Forward (Immediately after Quota Status) */}
                      <th className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleSort('annualCarryForward')}
                          className="flex items-center justify-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase mx-auto"
                          title="Sort by Annual Carry Forward"
                        >
                          <span>Annual Carry Forward</span>
                          {sortColumn === 'annualCarryForward' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleSort('al')}
                          className="flex items-center justify-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase mx-auto"
                          title="Sort by Annual Leave Quota"
                        >
                          <span>AL</span>
                          {sortColumn === 'al' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleSort('cl')}
                          className="flex items-center justify-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase mx-auto"
                          title="Sort by Casual Leave Quota"
                        >
                          <span>CL</span>
                          {sortColumn === 'cl' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleSort('sl')}
                          className="flex items-center justify-center gap-1.5 hover:text-blue-600 transition cursor-pointer font-bold uppercase mx-auto"
                          title="Sort by Sick Leave Quota"
                        >
                          <span>SL</span>
                          {sortColumn === 'sl' ? (
                            sortDirection === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </th>

                      <th className="py-2.5 px-3 text-center">Actions</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {paginatedEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-slate-400 text-xs">
                          No employees found matching the selected filters.
                        </td>
                      </tr>
                    ) : (
                      paginatedEmployees.map((item) => {
                        const { emp, hasSetup, annualCFText, alQuotaDisplay, clQuotaDisplay, slQuotaDisplay } = item;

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
                            {/* NEW COLUMN: Annual Carry Forward (Immediately after Quota Status) */}
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {annualCFText === '—' ? (
                                <span className="text-slate-400 font-normal">—</span>
                              ) : (
                                <span className={Number(annualCFText) > 0 ? 'text-blue-700 font-bold' : 'text-slate-700'}>
                                  {annualCFText}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {alQuotaDisplay}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {clQuotaDisplay}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700">
                              {slQuotaDisplay}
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
          VIEW B: DEDICATED EMPLOYEE QUOTA SETUP WIZARD PAGE (Single-Step Workflow)
          ========================================================================= */}
      {isWizardActive && selectedEmployee && (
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
                LMS Quota &gt; <strong className="text-slate-800">{selectedEmployee.employeeName}</strong>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <span className="px-3 py-1 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold border border-blue-200 font-mono">
                FY: {wizardFYId}
              </span>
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

          {/* Single-Step Quota Assignment Content */}
          <div className="space-y-6">
            {/* Target Employee Profile Card (Compact, Clean & Responsive) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 leading-tight">Target Employee Profile</h3>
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50/70 border border-slate-100 rounded-xl p-3">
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

            {/* Quota Configuration Cards for AL, CL, SL (White Section Background, Light Blue Card Backgrounds, White Textboxes) */}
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
                {cardLeaveTypes.map((lt, idx) => {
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
                    ? 'bg-blue-100 text-blue-800 border-blue-300'
                    : isCL
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-amber-100 text-amber-800 border-amber-300';

                  return (
                    <div
                      key={`${lt.leaveTypeId}-${idx}`}
                      className="bg-blue-50/75 border border-blue-200/90 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col justify-between hover:border-blue-300 transition"
                    >
                      <div className="space-y-4">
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
                            <span className="text-[10px] font-mono text-slate-500 mt-0.5 block">
                              {lt.leaveTypeId}
                            </span>
                          </div>
                        </div>

                        {/* Policy Limit Details (Pure White Background Box) */}
                        <div className="px-3.5 py-2.5 bg-white border border-blue-100 rounded-xl text-xs text-slate-700 flex items-center justify-between shadow-2xs">
                          <span className="text-slate-600 font-medium">Max Quota Policy:</span>
                          <span className="font-bold text-slate-900 font-mono">
                            {lt.maximumQuota !== undefined && lt.maximumQuota !== null
                              ? `${lt.maximumQuota} days`
                              : '0 days'}
                          </span>
                        </div>
                      </div>

                      {/* Input Field Section */}
                      <div className="mt-5 pt-4 border-t border-blue-200/60">
                        <label className="block text-xs font-bold text-slate-800 mb-2">
                          Assigned Days Quota <span className="text-rose-500">*</span>
                        </label>
                        <div className="flex items-center gap-2.5">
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
                            className="w-full sm:w-36 px-4 py-2.5 bg-white border border-blue-200 focus:border-blue-600 rounded-xl text-sm font-bold text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/20 box-border shadow-2xs transition"
                            placeholder="0"
                          />
                          <span className="text-xs font-semibold text-slate-600">days</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Action Controls */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Cancel Button */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancelWizard}
                disabled={saving}
                className="flex items-center justify-center gap-1.5 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 hover:text-slate-900 rounded-xl text-xs font-semibold shadow-2xs transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Back to Employee List</span>
              </button>
            </div>

            {/* Confirm & Assign Quota Button */}
            <div className="flex items-center gap-2 justify-end">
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
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Quota Modal */}
      {resetModalOpen && resetTargetEmployee && (
        <ResetQuotaModal
          isOpen={resetModalOpen}
          onClose={() => {
            setResetModalOpen(false);
            setResetTargetEmployee(null);
          }}
          employee={resetTargetEmployee}
          financialYearId={wizardFYId}
          financialYears={financialYears}
          quotas={quotas}
          quotaSetups={quotaSetups}
          leaveTypes={leaveTypes}
          userName={userName}
          onSuccess={() => {
            setExistingSetupFound(false);
            const zeroBq: Record<string, number> = {};
            cardLeaveTypes.forEach((lt) => {
              zeroBq[lt.leaveTypeId] = 0;
            });
            setBasicQuotas(zeroBq);
            setEditingBasicQuotas({});
            setNotification({
              type: 'success',
              text: `Quota successfully reset to 0 for ${resetTargetEmployee.employeeName} (${resetTargetEmployee.employeeId}) in ${wizardFYId}.`,
            });
          }}
          onResetSuccess={(empId, fyId, resetQuotas, resetSetup) => {
            if (onResetEmployeeQuota) {
              onResetEmployeeQuota(empId, fyId, resetQuotas, resetSetup);
            }
          }}
        />
      )}
      {/* Warning Card Dialog Box for Mandatory Quota Setup Validations */}
      {validationWarning && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-amber-200 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 border border-amber-200">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 leading-tight">
                  {validationWarning.title}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed pt-1">
                  {validationWarning.message}
                </p>
              </div>
            </div>
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setValidationWarning(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
