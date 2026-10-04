import React, { useState, useEffect, useMemo } from 'react';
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
  CarryForwardRecord,
  Farm,
} from '../../types';
import {
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  X,
  Search,
  Filter,
  Sparkles,
  RefreshCw,
  Clock,
  Layers,
  Check,
  Users,
  ShieldAlert,
} from 'lucide-react';
import { getFinancialYearDateRange } from '../../utils/leaveCalculations';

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
}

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
}) => {
  // Source FY (Previous Year) and Target FY (New Year)
  const targetFY = financialYears.find((f) => f.id === selectedFYId) || financialYears.find((f) => f.status === 'Current');

  // Guess previous FY default
  const defaultPrevFY =
    financialYears.find((f) => f.status === 'Closed') ||
    financialYears.find((f) => f.id !== targetFY?.id) ||
    financialYears[0];

  const [sourceFYId, setSourceFYId] = useState<string>(defaultPrevFY?.id || 'FY-2025-26');
  const [targetFYIdState, setTargetFYIdState] = useState<string>(targetFY?.id || 'FY-2026-27');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Eligible' | 'Non-Eligible' | 'Already Carried Forward'>('ALL');
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  const [selectedEmpId, setSelectedEmpId] = useState<string>('');

  // Confirmation Modal States
  const [confirmSingleState, setConfirmSingleState] = useState<any | null>(null);
  const [confirmEmployeeState, setConfirmEmployeeState] = useState<boolean>(false);
  const [confirmBulkState, setConfirmBulkState] = useState<boolean>(false);

  useEffect(() => {
    setSelectedEmpId('');
  }, [sourceFYId, targetFYIdState, statusFilter]);

  // Leave types eligible for carry forward (e.g. AL where allowCarryForward === true)
  const cfEligibleLeaveTypes = leaveTypes.filter((lt) => lt.status === 'Active' && lt.allowCarryForward);

  // Compute eligible carry-forward records dynamically from actual quotas of source FY
  const eligibleItems = employees
    .filter((emp) => isPM || !userFarmId || emp.farm === userFarmId)
    .flatMap((emp) => {
      return cfEligibleLeaveTypes.map((lt) => {
        // Look up already existing CarryForwardRecord
        const recordId = `${emp.employeeId}_${lt.leaveTypeId}_${sourceFYId}_${targetFYIdState}`;
        const existingRecord = carryForwardRecords.find((r) => r.id === recordId);

        // Previous year quota record
        const prevQuota = quotas.find(
          (q) => q.employeeId === emp.employeeId && q.financialYearId === sourceFYId && q.leaveTypeId === lt.leaveTypeId
        );

        // Closing Balance = Previous Revised Quota + Previous Carry Forward - Previous Used
        const prevRevised = prevQuota ? prevQuota.revisedQuota : 0;
        const prevCF = prevQuota ? prevQuota.carryForward : 0;
        const prevUsed = prevQuota ? prevQuota.used : 0;
        const closingBalance = Math.max(0, prevRevised + prevCF - prevUsed);

        // Maximum carry forward limit configured for this leave type (e.g. 10 for AL)
        const maxLimit = lt.maximumCarryForward ?? (lt.leaveTypeName === 'AL' ? 10 : 0);
        const eligibleQuantity = Math.min(closingBalance, maxLimit);
        const nonCarriedExpired = Math.max(0, closingBalance - eligibleQuantity);

        const status = existingRecord ? existingRecord.status : (eligibleQuantity > 0 ? 'Pending' : 'Completed');
        const actualCF = existingRecord ? existingRecord.actualCarryForward : eligibleQuantity;

        return {
          id: recordId,
          employee: emp,
          leaveType: lt,
          closingBalance,
          maximumCarryForward: maxLimit,
          eligibleCarryForward: eligibleQuantity,
          actualCarryForward: actualCF,
          nonCarriedExpired,
          status,
          existingRecord,
          assignedQuota: prevQuota ? (prevQuota.originalQuota || 0) : 0,
          revisedQuota: prevRevised,
          used: prevUsed,
          prevCF: prevCF,
        };
      });
    });

  // Filtered items
  const filteredItems = eligibleItems.filter((item) => {
    if (statusFilter === 'Eligible' && (item.status !== 'Pending' || item.eligibleCarryForward <= 0)) return false;
    if (statusFilter === 'Already Carried Forward' && item.status !== 'Completed') return false;
    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase().trim();
      const matchId = item.employee.employeeId.toLowerCase().includes(term);
      const matchName = item.employee.employeeName.toLowerCase().includes(term);
      if (!matchId && !matchName) return false;
    }
    return true;
  });

  // Group eligibleItems by employee for Employee-First selection
  const eligibleEmployees = useMemo(() => {
    const map = new Map<string, { 
      employee: Employee; 
      items: typeof eligibleItems; 
      status: 'Eligible' | 'Non-Eligible' | 'Already Carried Forward';
      assignedQuotasCount: number;
    }>();

    employees
      .filter((emp) => isPM || !userFarmId || emp.farm === userFarmId)
      .forEach((emp) => {
        // Count actual previous year quotas assigned for this employee in selected sourceFYId
        const sourceQuotas = quotas.filter(
          (q) => q.employeeId === emp.employeeId && q.financialYearId === sourceFYId
        );

        const empItems = eligibleItems.filter((item) => item.employee.employeeId === emp.employeeId);

        const alreadyCarried = empItems.some((item) => item.existingRecord?.status === 'Completed');
        const hasEligible = empItems.some((item) => item.status === 'Pending' && item.eligibleCarryForward > 0);

        let finalStatus: 'Eligible' | 'Non-Eligible' | 'Already Carried Forward' = 'Non-Eligible';
        if (alreadyCarried) {
          finalStatus = 'Already Carried Forward';
        } else if (hasEligible) {
          finalStatus = 'Eligible';
        }

        map.set(emp.employeeId, {
          employee: emp,
          items: empItems,
          status: finalStatus,
          assignedQuotasCount: sourceQuotas.length,
        });
      });

    return Array.from(map.values());
  }, [employees, quotas, sourceFYId, eligibleItems, isPM, userFarmId]);

  const filteredEmployees = useMemo(() => {
    return eligibleEmployees.filter((item) => {
      // 1. Search Query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchId = item.employee.employeeId.toLowerCase().includes(query);
        const matchName = item.employee.employeeName.toLowerCase().includes(query);
        if (!matchId && !matchName) return false;
      }

      // 2. Status Filter
      if (statusFilter !== 'ALL') {
        if (item.status !== statusFilter) return false;
      }

      return true;
    });
  }, [eligibleEmployees, searchQuery, statusFilter]);

  const selectedEmpItems = useMemo(() => {
    if (!selectedEmpId) return [];
    return eligibleItems.filter((item) => item.employee.employeeId === selectedEmpId);
  }, [eligibleItems, selectedEmpId]);

  // Date and Time verification for Financial Year restriction
  const sourceFY = financialYears.find((f) => f.id === sourceFYId);
  const sourceFYEndDate = sourceFY?.endDate || getFinancialYearDateRange(sourceFYId).endDate;

  const getPakistanDateString = (): string => {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(now);
  };

  const hasSourceFYEnded = useMemo(() => {
    if (!sourceFYEndDate) return false;
    const todayStr = getPakistanDateString();
    return todayStr > sourceFYEndDate;
  }, [sourceFYEndDate]);

  // Handler triggers with validation
  const triggerSingleCF = (item: typeof eligibleItems[0]) => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }
    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }
    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }
    setConfirmSingleState(item);
  };

  const triggerEmployeeCF = () => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }
    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }
    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }
    setConfirmEmployeeState(true);
  };

  const triggerBulkCF = () => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }
    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }
    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }
    setConfirmBulkState(true);
  };

  // Confirm single carry forward transfer
  const handleConfirmSingleCF = async (item: typeof eligibleItems[0], customAmount?: number) => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }

    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }

    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }

    const amountToTransfer = customAmount !== undefined ? customAmount : item.eligibleCarryForward;
    if (amountToTransfer > item.eligibleCarryForward) {
      setNotification({
        type: 'error',
        text: `Cannot transfer more than eligible carry forward (${item.eligibleCarryForward}d).`,
      });
      return;
    }

    setSaving(true);
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      // 1. Create or Update CarryForwardRecord
      const cfRef = doc(db, 'CarryForwardRecords', item.id);
      const cfData: CarryForwardRecord = {
        id: item.id,
        employeeId: item.employee.employeeId,
        employeeName: item.employee.employeeName,
        farmId: item.employee.farm,
        designation: item.employee.designation,
        leaveTypeId: item.leaveType.leaveTypeId,
        leaveTypeName: item.leaveType.leaveTypeName,
        previousFinancialYearId: sourceFYId,
        newFinancialYearId: targetFYIdState,
        closingBalance: item.closingBalance,
        carryForwardAllowed: true,
        maximumCarryForward: item.maximumCarryForward,
        eligibleCarryForward: item.eligibleCarryForward,
        actualCarryForward: amountToTransfer,
        nonCarriedExpired: Math.max(0, item.closingBalance - amountToTransfer),
        processingDate: now,
        processedBy: userName,
        status: 'Completed',
      };
      batch.set(cfRef, cfData, { merge: true });

      // 2. Update EmployeeQuotas record in Target FY
      const targetQuotaDocId = `${item.employee.employeeId}_${targetFYIdState}_${item.leaveType.leaveTypeId}`;
      const targetQuotaRef = doc(db, 'EmployeeQuotas', targetQuotaDocId);

      // Look up target quota if it exists
      const targetQ = quotas.find(
        (q) => q.employeeId === item.employee.employeeId && q.financialYearId === targetFYIdState && q.leaveTypeId === item.leaveType.leaveTypeId
      );

      const targetOriginal = targetQ ? targetQ.originalQuota : 0;
      const targetAdjustments = targetQ ? targetQ.adjustments : 0;
      let targetRevised = targetOriginal + targetAdjustments;

      if (item.leaveType.leaveTypeName === 'AL') {
        const maxAllowedRevised = Math.max(0, 37 - amountToTransfer);
        if (targetRevised > maxAllowedRevised) {
          targetRevised = maxAllowedRevised;
        }
      }

      const targetUsed = targetQ ? targetQ.used : 0;
      const targetRemaining = targetRevised + amountToTransfer - targetUsed;

      const targetFYObj = financialYears.find((f) => f.id === targetFYIdState);

      const updatedTargetQuota: EmployeeQuota = {
        id: targetQuotaDocId,
        employeeId: item.employee.employeeId,
        employeeName: item.employee.employeeName,
        farmId: item.employee.farm,
        designation: item.employee.designation,
        financialYearId: targetFYIdState,
        financialYearName: targetFYObj?.yearName || targetFYIdState,
        leaveTypeId: item.leaveType.leaveTypeId,
        leaveTypeName: item.leaveType.leaveTypeName,
        category: item.leaveType.category,
        quotaType: item.leaveType.quotaType,
        originalQuota: targetOriginal,
        adjustments: targetAdjustments,
        revisedQuota: targetRevised,
        carryForward: amountToTransfer,
        used: targetUsed,
        remaining: targetRemaining,
        createdDate: targetQ ? targetQ.createdDate : now,
        createdBy: targetQ ? targetQ.createdBy : userName,
        lastUpdated: now,
        lastUpdatedBy: userName,
      };
      batch.set(targetQuotaRef, updatedTargetQuota, { merge: true });

      // 3. If Target FY is Current, also sync with LeaveBalances for live LMS integration
      if (targetFYObj?.status === 'Current') {
        const balRef = doc(db, 'LeaveBalances', `${item.employee.employeeId}_${item.leaveType.leaveTypeId}`);
        batch.set(
          balRef,
          {
            employeeId: item.employee.employeeId,
            leaveTypeId: item.leaveType.leaveTypeId,
            totalQuota: targetRevised + amountToTransfer,
            used: targetUsed,
            remaining: targetRemaining,
          },
          { merge: true }
        );
      }

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Carry forward of ${amountToTransfer}d successfully transferred for ${item.employee.employeeName} (${item.leaveType.leaveTypeName}) into ${targetFYObj?.yearName}.`,
      });
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to process carry forward: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Process all eligible items for the currently selected employee
  const handleProcessAllForSelectedEmployee = async () => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }

    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }

    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }

    const pendingItems = selectedEmpItems.filter(item => item.status === 'Pending' && item.eligibleCarryForward > 0);
    if (pendingItems.length === 0) return;

    setSaving(true);
    setNotification(null);
    try {
      const now = new Date().toISOString();
      const targetFYObj = financialYears.find((f) => f.id === targetFYIdState);
      const batch = writeBatch(db);

      for (const item of pendingItems) {
        const cfRef = doc(db, 'CarryForwardRecords', item.id);
        const cfData: CarryForwardRecord = {
          id: item.id,
          employeeId: item.employee.employeeId,
          employeeName: item.employee.employeeName,
          farmId: item.employee.farm,
          designation: item.employee.designation,
          leaveTypeId: item.leaveType.leaveTypeId,
          leaveTypeName: item.leaveType.leaveTypeName,
          previousFinancialYearId: sourceFYId,
          newFinancialYearId: targetFYIdState,
          closingBalance: item.closingBalance,
          carryForwardAllowed: true,
          maximumCarryForward: item.maximumCarryForward,
          eligibleCarryForward: item.eligibleCarryForward,
          actualCarryForward: item.eligibleCarryForward,
          nonCarriedExpired: item.nonCarriedExpired,
          processingDate: now,
          processedBy: userName,
          status: 'Completed',
        };
        batch.set(cfRef, cfData, { merge: true });

        const targetQuotaDocId = `${item.employee.employeeId}_${targetFYIdState}_${item.leaveType.leaveTypeId}`;
        const targetQuotaRef = doc(db, 'EmployeeQuotas', targetQuotaDocId);

        const targetQ = quotas.find(
          (q) => q.employeeId === item.employee.employeeId && q.financialYearId === targetFYIdState && q.leaveTypeId === item.leaveType.leaveTypeId
        );

        const targetOriginal = targetQ ? targetQ.originalQuota : 0;
        const targetAdjustments = targetQ ? targetQ.adjustments : 0;
        let targetRevised = targetOriginal + targetAdjustments;

        if (item.leaveType.leaveTypeName === 'AL') {
          const maxAllowedRevised = Math.max(0, 37 - item.eligibleCarryForward);
          if (targetRevised > maxAllowedRevised) {
            targetRevised = maxAllowedRevised;
          }
        }

        const targetUsed = targetQ ? targetQ.used : 0;
        const targetRemaining = targetRevised + item.eligibleCarryForward - targetUsed;

        batch.set(
          targetQuotaRef,
          {
            id: targetQuotaDocId,
            employeeId: item.employee.employeeId,
            employeeName: item.employee.employeeName,
            farmId: item.employee.farm,
            designation: item.employee.designation,
            financialYearId: targetFYIdState,
            financialYearName: targetFYObj?.yearName || targetFYIdState,
            leaveTypeId: item.leaveType.leaveTypeId,
            leaveTypeName: item.leaveType.leaveTypeName,
            category: item.leaveType.category,
            quotaType: item.leaveType.quotaType,
            originalQuota: targetOriginal,
            adjustments: targetAdjustments,
            revisedQuota: targetRevised,
            carryForward: item.eligibleCarryForward,
            used: targetUsed,
            remaining: targetRemaining,
            createdDate: targetQ ? targetQ.createdDate : now,
            createdBy: targetQ ? targetQ.createdBy : userName,
            lastUpdated: now,
            lastUpdatedBy: userName,
          },
          { merge: true }
        );

        if (targetFYObj?.status === 'Current') {
          const balRef = doc(db, 'LeaveBalances', `${item.employee.employeeId}_${item.leaveType.leaveTypeId}`);
          batch.set(
            balRef,
            {
              employeeId: item.employee.employeeId,
              leaveTypeId: item.leaveType.leaveTypeId,
              totalQuota: targetRevised + item.eligibleCarryForward,
              used: targetUsed,
              remaining: targetRemaining,
            },
            { merge: true }
          );
        }
      }

      await batch.commit();
      setNotification({
        type: 'success',
        text: `Successfully processed all eligible carry forwards for ${selectedEmpItems[0].employee.employeeName}.`,
      });
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Action failed: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Bulk process all pending carry forwards
  const handleBulkProcessAllPending = async () => {
    if (isGuest) return;

    if (!sourceFYEndDate || !/^\d{4}-\d{2}-\d{2}$/.test(sourceFYEndDate)) {
      setNotification({
        type: 'error',
        text: "Carry Forward cannot be processed because the selected Financial Year's end date could not be verified.",
      });
      return;
    }

    if (!hasSourceFYEnded) {
      setNotification({
        type: 'error',
        text: 'Carry Forward is not available yet. The selected Financial Year has not ended. Final Carry Forward can only be processed after the Financial Year ends. No changes have been made.',
      });
      return;
    }

    const pendingList = eligibleItems.filter((i) => i.status === 'Pending' && i.eligibleCarryForward > 0);

    if (pendingList.length === 0) {
      setNotification({ type: 'warning', text: 'No pending eligible carry forward records to process.' });
      return;
    }

    setSaving(true);
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const targetFYObj = financialYears.find((f) => f.id === targetFYIdState);
      let batch = writeBatch(db);
      let count = 0;

      for (const item of pendingList) {
        const cfRef = doc(db, 'CarryForwardRecords', item.id);
        const cfData: CarryForwardRecord = {
          id: item.id,
          employeeId: item.employee.employeeId,
          employeeName: item.employee.employeeName,
          farmId: item.employee.farm,
          designation: item.employee.designation,
          leaveTypeId: item.leaveType.leaveTypeId,
          leaveTypeName: item.leaveType.leaveTypeName,
          previousFinancialYearId: sourceFYId,
          newFinancialYearId: targetFYIdState,
          closingBalance: item.closingBalance,
          carryForwardAllowed: true,
          maximumCarryForward: item.maximumCarryForward,
          eligibleCarryForward: item.eligibleCarryForward,
          actualCarryForward: item.eligibleCarryForward,
          nonCarriedExpired: item.nonCarriedExpired,
          processingDate: now,
          processedBy: userName,
          status: 'Completed',
        };
        batch.set(cfRef, cfData, { merge: true });
        count++;

        // Update target quota
        const targetQuotaDocId = `${item.employee.employeeId}_${targetFYIdState}_${item.leaveType.leaveTypeId}`;
        const targetQuotaRef = doc(db, 'EmployeeQuotas', targetQuotaDocId);

        const targetQ = quotas.find(
          (q) => q.employeeId === item.employee.employeeId && q.financialYearId === targetFYIdState && q.leaveTypeId === item.leaveType.leaveTypeId
        );

        const targetOriginal = targetQ ? targetQ.originalQuota : 0;
        const targetAdjustments = targetQ ? targetQ.adjustments : 0;
        const targetRevised = targetOriginal + targetAdjustments;
        const targetUsed = targetQ ? targetQ.used : 0;
        const targetRemaining = targetRevised + item.eligibleCarryForward - targetUsed;

        batch.set(
          targetQuotaRef,
          {
            id: targetQuotaDocId,
            employeeId: item.employee.employeeId,
            employeeName: item.employee.employeeName,
            farmId: item.employee.farm,
            designation: item.employee.designation,
            financialYearId: targetFYIdState,
            financialYearName: targetFYObj?.yearName || targetFYIdState,
            leaveTypeId: item.leaveType.leaveTypeId,
            leaveTypeName: item.leaveType.leaveTypeName,
            category: item.leaveType.category,
            quotaType: item.leaveType.quotaType,
            originalQuota: targetOriginal,
            adjustments: targetAdjustments,
            revisedQuota: targetRevised,
            carryForward: item.eligibleCarryForward,
            used: targetUsed,
            remaining: targetRemaining,
            createdDate: targetQ ? targetQ.createdDate : now,
            createdBy: targetQ ? targetQ.createdBy : userName,
            lastUpdated: now,
            lastUpdatedBy: userName,
          },
          { merge: true }
        );
        count++;

        if (targetFYObj?.status === 'Current') {
          const balRef = doc(db, 'LeaveBalances', `${item.employee.employeeId}_${item.leaveType.leaveTypeId}`);
          batch.set(
            balRef,
            {
              employeeId: item.employee.employeeId,
              leaveTypeId: item.leaveType.leaveTypeId,
              totalQuota: targetRevised + item.eligibleCarryForward,
              used: targetUsed,
              remaining: targetRemaining,
            },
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

      if (count > 0) {
        await batch.commit();
      }

      setNotification({
        type: 'success',
        text: `Successfully processed ${pendingList.length} carry-forward records into ${targetFYObj?.yearName}.`,
      });
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Bulk carry forward failed: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  const pendingTotalCount = eligibleItems.filter((i) => i.status === 'Pending' && i.eligibleCarryForward > 0).length;

  return (
    <div className="space-y-6">
      {/* Header and Source/Target FY Control */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ArrowRight className="w-5 h-5 text-teal-600" />
              Annual Leave Carry Forward Management
            </h2>
            <p className="text-xs text-slate-500">
              Rule-driven carry-forward transfers from prior Financial Year with duplicate prevention.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {!isGuest && pendingTotalCount > 0 && (
              <button
                type="button"
                disabled={saving || !hasSourceFYEnded}
                onClick={triggerBulkCF}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Process All Pending ({pendingTotalCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Source -> Target FY Selectors */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Source (Previous) FY:
            </label>
            <select
              value={sourceFYId}
              onChange={(e) => setSourceFYId(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 cursor-pointer font-semibold"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target (New) FY:
            </label>
            <select
              value={targetFYIdState}
              onChange={(e) => setTargetFYIdState(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 cursor-pointer font-semibold"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Filter by Status:
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 cursor-pointer"
            >
              <option value="ALL">All Statuses</option>
              <option value="Eligible">Eligible</option>
              <option value="Non-Eligible">Non-Eligible</option>
              <option value="Already Carried Forward">Already Carried Forward</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Search Employee:
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID or Name..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* FY Restriction Warning Banner */}
      {!hasSourceFYEnded && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-amber-900 animate-fadeIn">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold">Final Carry Forward is not available yet.</p>
            <p className="text-amber-800">
              The selected Source Financial Year ({sourceFY?.yearName || sourceFYId}) ends on{' '}
              <strong className="font-semibold">{sourceFYEndDate}</strong>.
              Carry Forward can only be processed after the Financial Year has ended.
            </p>
          </div>
        </div>
      )}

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
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Rules Explainer Box */}
      <div className="p-4 bg-teal-50/60 border border-teal-200 rounded-2xl text-xs text-teal-950 space-y-1">
        <div className="font-bold flex items-center gap-1.5 text-teal-900">
          <Sparkles className="w-4 h-4 text-teal-600 shrink-0" />
          <span>Configured Carry Forward Rules</span>
        </div>
        <p className="text-[11px] text-teal-800 leading-relaxed">
          • Annual Leave (AL) allows carry-forward up to a maximum limit of{' '}
          <strong>10 days</strong>. If closing balance is 17d, 10d is eligible to carry forward, and 7d is expired/non-carried.
          <br />
          • Casual Leave (CL), Sick Leave (SL), Monthly Offs, Gazetted Holidays, and Eid Leaves expire at fiscal year end and do not carry forward.
          <br />
          • Duplicate Protection: Each (Employee + Leave Type + Previous FY + New FY) pair can only be transferred once.
        </p>
      </div>

      {/* Grouped Searchable Employee-First Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Panel: Eligible Employees List */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl flex flex-col shadow-sm h-[550px] overflow-hidden">
          <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Employees ({filteredEmployees.length})
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredEmployees.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No employees found for selected filters.
              </div>
            ) : (
              filteredEmployees.map((item) => {
                const isSelected = selectedEmpId === item.employee.employeeId;
                return (
                  <button
                    key={item.employee.employeeId}
                    type="button"
                    onClick={() => setSelectedEmpId(item.employee.employeeId)}
                    className={`w-full text-left p-4 transition flex items-center justify-between border-l-4 ${
                      isSelected
                        ? 'bg-teal-50/50 border-teal-600'
                        : 'border-transparent hover:bg-slate-50/50'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-blue-600 text-xs">
                          {item.employee.employeeId}
                        </span>
                        <span className="font-semibold text-slate-900 text-xs">
                          {item.employee.employeeName}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Farm {item.employee.farm} · {item.employee.designation}
                      </div>
                    </div>

                    <div>
                      {item.status === 'Already Carried Forward' && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Already Carried Forward
                        </span>
                      )}
                      {item.status === 'Eligible' && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                          Eligible
                        </span>
                      )}
                      {item.status === 'Non-Eligible' && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                          Non-Eligible
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Selected Employee Detailed Eligibility Report */}
        <div className="lg:col-span-8 flex flex-col">
          {selectedEmpId && selectedEmpItems.length > 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm flex flex-col h-full min-h-[550px]">
              <div className="bg-slate-50 px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-600">
                    Selected Employee Carry Forward Report
                  </span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <h3 className="text-sm font-bold text-slate-900">
                      {selectedEmpItems[0].employee.employeeName}
                    </h3>
                    <span className="font-mono text-xs text-blue-600 font-bold bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
                      {selectedEmpItems[0].employee.employeeId}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    Farm {selectedEmpItems[0].employee.farm} · {selectedEmpItems[0].employee.designation}
                  </div>
                </div>

                {/* Confirm all eligible for this employee */}
                {selectedEmpItems.some(item => item.status === 'Pending' && item.eligibleCarryForward > 0) && (
                  <button
                    type="button"
                    disabled={saving || isGuest || !hasSourceFYEnded}
                    onClick={triggerEmployeeCF}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed font-semibold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Confirm Carry Forward</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-3 font-bold">Leave Type</th>
                      <th className="px-3 py-3 text-right font-bold">Assigned Quota</th>
                      <th className="px-3 py-3 text-right font-bold">Used</th>
                      <th className="px-3 py-3 text-right font-bold">Closing Balance</th>
                      <th className="px-3 py-3 text-right font-bold">CF Limit</th>
                      <th className="px-3 py-3 text-right font-bold text-teal-700">Eligible Carry Fwd</th>
                      <th className="px-3 py-3 text-right font-bold text-slate-400">Non-Carried / Expired</th>
                      <th className="px-3 py-3 font-bold text-center">Status</th>
                      <th className="px-4 py-3 text-right font-bold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedEmpItems.map((item) => {
                      const isCompleted = item.status === 'Completed';
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/60 transition">
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-900">{item.leaveType.leaveTypeName}</span>
                            <span className="text-[10px] text-slate-400 block">{item.leaveType.category}</span>
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600">
                            {item.assignedQuota}d {item.prevCF > 0 && `(+${item.prevCF} CF)`}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600">
                            {item.used}d
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold text-slate-800">
                            {item.closingBalance}d
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-500">
                            {item.maximumCarryForward}d
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-black text-teal-700">
                            {item.eligibleCarryForward}d
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-400">
                            {item.nonCarriedExpired}d
                          </td>
                          <td className="px-3 py-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isCompleted
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {item.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {isCompleted ? (
                              <span className="text-[11px] text-emerald-600 font-semibold flex items-center justify-end gap-1">
                                <Check className="w-3.5 h-3.5" />
                                Transferred (+{item.actualCarryForward}d)
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={saving || isGuest || item.eligibleCarryForward <= 0 || !hasSourceFYEnded}
                                onClick={() => triggerSingleCF(item)}
                                className="px-3 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                Transfer ({item.eligibleCarryForward}d)
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* AL 37-Limit Information Panel */}
              {selectedEmpItems.some(item => item.leaveType.leaveTypeName === 'AL') && (() => {
                const alItem = selectedEmpItems.find(item => item.leaveType.leaveTypeName === 'AL');
                if (!alItem) return null;

                const targetQ = quotas.find(
                  (q) => q.employeeId === alItem.employee.employeeId && q.financialYearId === targetFYIdState && q.leaveTypeId === alItem.leaveType.leaveTypeId
                );

                const carryForwardAL = alItem.eligibleCarryForward;
                const alMaxQuota = 37;
                const maxNewAllowed = Math.max(0, alMaxQuota - carryForwardAL);
                const targetOriginal = targetQ ? targetQ.originalQuota : 0;
                const targetAdjustments = targetQ ? targetQ.adjustments : 0;
                const newAssigned = targetOriginal + targetAdjustments;
                const totalEffective = Math.min(37, newAssigned + carryForwardAL);

                return (
                  <div className="mx-5 my-4 p-4 bg-blue-50/70 border border-blue-100 rounded-xl text-xs space-y-2">
                    <div className="font-bold text-blue-900 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-blue-600" />
                      <span>Annual Leave (AL) 37-Day Entitlement Breakdown</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-slate-700 text-[11px] font-semibold mt-1">
                      <div className="bg-white p-2 rounded-lg border border-slate-100">
                        <span className="text-slate-400 block text-[9px] uppercase">AL Maximum Quota</span>
                        <span className="font-mono text-xs font-bold text-slate-900">{alMaxQuota} days</span>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-100">
                        <span className="text-slate-400 block text-[9px] uppercase">Carry Forward AL</span>
                        <span className="font-mono text-xs font-bold text-teal-700">+{carryForwardAL} days</span>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-100">
                        <span className="text-slate-400 block text-[9px] uppercase">Max New AL Allowed</span>
                        <span className="font-mono text-xs font-bold text-blue-700">{maxNewAllowed} days</span>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-100">
                        <span className="text-slate-400 block text-[9px] uppercase">New Assigned AL Quota</span>
                        <span className="font-mono text-xs font-bold text-slate-800">{newAssigned} days</span>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-blue-200 bg-blue-50">
                        <span className="text-blue-600 block text-[9px] uppercase">Total Effective AL</span>
                        <span className="font-mono text-xs font-black text-blue-900">{totalEffective} / 37 days</span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400 space-y-2 flex-1 flex flex-col justify-center items-center min-h-[550px] shadow-sm">
              <Users className="w-10 h-10 text-slate-300" />
              <h4 className="text-sm font-semibold text-slate-600">Select an Employee</h4>
              <p className="text-xs max-w-sm">
                Choose an employee from the left panel to review their complete Carry Forward Eligibility Report and confirm transfers.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 1. Single Carry Forward Confirmation Modal */}
      {confirmSingleState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden">
            <div className="bg-teal-600 p-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5" />
                <h3 className="text-sm font-bold">Confirm Carry Forward</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmSingleState(null)}
                className="text-white/80 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                You are about to carry forward{' '}
                <strong className="text-teal-700 font-bold">
                  {confirmSingleState.eligibleCarryForward} day(s)
                </strong>{' '}
                of <strong className="text-slate-950 font-bold">{confirmSingleState.leaveType.leaveTypeName}</strong> for{' '}
                <strong className="text-slate-950 font-bold">
                  {confirmSingleState.employee.employeeName} ({confirmSingleState.employee.employeeId})
                </strong>{' '}
                from <strong className="text-slate-950 font-bold">{sourceFY?.yearName || sourceFYId}</strong> to{' '}
                <strong className="text-slate-950 font-bold">
                  {financialYears.find((f) => f.id === targetFYIdState)?.yearName || targetFYIdState}
                </strong>.
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800">
                <strong>Warning:</strong> This will update the target Financial Year quota/balance records. This action cannot be easily undone.
              </div>
              <p className="text-slate-500 font-medium text-[11px]">Do you want to continue?</p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSingleState(null)}
                className="px-4 py-2 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const item = confirmSingleState;
                  setConfirmSingleState(null);
                  await handleConfirmSingleCF(item);
                }}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
              >
                Confirm Carry Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Employee Carry Forward Confirmation Modal */}
      {confirmEmployeeState && selectedEmpId && selectedEmpItems.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden">
            <div className="bg-teal-600 p-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5" />
                <h3 className="text-sm font-bold">Confirm Carry Forward</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmEmployeeState(false)}
                className="text-white/80 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                You are about to process all eligible carry forwards for{' '}
                <strong className="text-slate-950 font-bold">
                  {selectedEmpItems[0].employee.employeeName} ({selectedEmpItems[0].employee.employeeId})
                </strong>{' '}
                from <strong className="text-slate-950 font-bold">{sourceFY?.yearName || sourceFYId}</strong> to{' '}
                <strong className="text-slate-950 font-bold">
                  {financialYears.find((f) => f.id === targetFYIdState)?.yearName || targetFYIdState}
                </strong>.
              </p>
              <div className="border border-slate-200 rounded-xl overflow-hidden text-slate-700">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-1.5 font-bold">Leave Type</th>
                      <th className="px-3 py-1.5 font-bold text-right">Eligible</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedEmpItems
                      .filter((item) => item.status === 'Pending' && item.eligibleCarryForward > 0)
                      .map((item) => (
                        <tr key={item.id} className="border-b border-slate-100 last:border-0">
                          <td className="px-3 py-1.5 font-semibold text-slate-800">{item.leaveType.leaveTypeName}</td>
                          <td className="px-3 py-1.5 text-right font-bold text-teal-700">{item.eligibleCarryForward} day(s)</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800">
                <strong>Warning:</strong> This will update the target Financial Year quota/balance records. This action cannot be easily undone.
              </div>
              <p className="text-slate-500 font-medium text-[11px]">Do you want to continue?</p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmEmployeeState(false)}
                className="px-4 py-2 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmEmployeeState(false);
                  await handleProcessAllForSelectedEmployee();
                }}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
              >
                Confirm Carry Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Bulk Carry Forward Confirmation Modal */}
      {confirmBulkState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden">
            <div className="bg-teal-600 p-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5" />
                <h3 className="text-sm font-bold">Confirm Bulk Process</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmBulkState(false)}
                className="text-white/80 hover:text-white transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                You are about to process all pending carry forwards for{' '}
                <strong className="text-teal-700 font-bold">{pendingTotalCount} eligible items</strong> from{' '}
                <strong className="text-slate-950 font-bold">{sourceFY?.yearName || sourceFYId}</strong> to{' '}
                <strong className="text-slate-950 font-bold">
                  {financialYears.find((f) => f.id === targetFYIdState)?.yearName || targetFYIdState}
                </strong>.
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800">
                <strong>Warning:</strong> This action will update multiple employee records, quota entries, and leave balances in the target financial year. This is a batch action.
              </div>
              <p className="text-slate-500 font-medium text-[11px]">Do you want to continue?</p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmBulkState(false)}
                className="px-4 py-2 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmBulkState(false);
                  await handleBulkProcessAllPending();
                }}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
              >
                Confirm Process All
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
