import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  getDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import {
  Employee,
  LeaveType,
  LeaveBalance,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  CombinedLeaveTransaction,
  ChildLeaveDetail,
  ReliefStatus,
  SanctionStatus,
  Farm,
} from '../types';
import {
  CalendarCheck,
  PlusCircle,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Search,
  Calendar,
  Layers,
  Sparkles,
  ArrowRight,
  ShieldAlert,
  Trash2,
  RotateCcw,
  CheckSquare,
  FileText,
  History,
  UserCheck,
  Eye,
  Filter,
  Download,
  Printer,
  X,
  Building2,
  User,
  Shield,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';

export const LeaveManagement: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = userProfile?.role === 'Guest';
  const userFarmId = userProfile?.assignedFarmId || '';

  // Copy Feedback State for Leave History
  const [historyCopiedId, setHistoryCopiedId] = useState<string | null>(null);

  // Copy Handler for Leave History
  const handleCopyHistoryLeaveId = (leaveId: string, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
    }
    const cleanId = String(leaveId).trim();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(cleanId).catch(() => {
        fallbackCopyHistory(cleanId);
      });
    } else {
      fallbackCopyHistory(cleanId);
    }
    setHistoryCopiedId(cleanId);
    setTimeout(() => {
      setHistoryCopiedId((prev) => (prev === cleanId ? null : prev));
    }, 2000);
  };

  const fallbackCopyHistory = (text: string) => {
    try {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.opacity = '0';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    } catch (err) {
      console.error('Fallback copy error:', err);
    }
  };

  const [activeTab, setActiveTab] = useState<
    'assign' | 'active_leaves' | 'history' | 'closure' | 'extend' | 'balance' | 'delete'
  >('assign');

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [combinedTransactions, setCombinedTransactions] = useState<CombinedLeaveTransaction[]>([]);
  const [allExtensions, setAllExtensions] = useState<LeaveExtension[]>([]);
  const [allBalances, setAllBalances] = useState<LeaveBalance[]>([]);
  const [loading, setLoading] = useState(true);

  // Notifications / Alerts
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // -------------------------------------------------------------
  // SUBMODULE 1: ASSIGN LEAVE STATE & WORKFLOW (4 Sequential Groups)
  // -------------------------------------------------------------
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [leaveStartDate, setLeaveStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [reliefStatus, setReliefStatus] = useState<ReliefStatus>('Relief Arranged');
  const [sanctionStatus, setSanctionStatus] = useState<SanctionStatus>('Sanctioned');

  // 4 Steps Allocations:
  // Step 1: Card Leaves (AL, CL, SL, LWP)
  // Step 2: Monthly Off Leaves (Jan Off - Dec Off)
  // Step 3: Gazetted Leaves (10 Gazetted holidays)
  // Step 4: Eid Leaves (8 Eid days)
  const [allocatedDays, setAllocatedDays] = useState<{ [ltId: string]: number }>({});

  // Early repeat alert / same month multiple leave alert state
  const [pendingWarningAlert, setPendingWarningAlert] = useState<string | null>(null);

  // -------------------------------------------------------------
  // SUBMODULE 2: EXTEND LEAVE STATE
  // -------------------------------------------------------------
  const [extendSearchLeaveId, setExtendSearchLeaveId] = useState('');
  const [targetExtendRecord, setTargetExtendRecord] = useState<LeaveRecord | null>(null);
  const [extendDaysAllocated, setExtendDaysAllocated] = useState<{ [ltId: string]: number }>({});
  const [extendRemarks, setExtendRemarks] = useState('');

  // -------------------------------------------------------------
  // SUBMODULE 3: LEAVE CLOSURE / RETURN STATE
  // -------------------------------------------------------------
  const [closureSearchLeaveId, setClosureSearchLeaveId] = useState('');
  const [targetClosureRecord, setTargetClosureRecord] = useState<LeaveRecord | null>(null);
  const [actualReturnDate, setActualReturnDate] = useState(new Date().toISOString().split('T')[0]);
  const [closureRemarks, setClosureRemarks] = useState('');

  // -------------------------------------------------------------
  // SUBMODULE 4: DELETE LEAVE STATE
  // -------------------------------------------------------------
  const [deleteSearchLeaveId, setDeleteSearchLeaveId] = useState('');
  const [targetDeleteRecord, setTargetDeleteRecord] = useState<LeaveRecord | null>(null);
  const [targetDeleteExtensions, setTargetDeleteExtensions] = useState<LeaveExtension[]>([]);

  // -------------------------------------------------------------
  // SUBMODULE 5: LIVE BALANCE VIEW
  // -------------------------------------------------------------
  const [balanceSearchEmpId, setBalanceSearchEmpId] = useState('');
  const [balanceEmpData, setBalanceEmpData] = useState<Employee | null>(null);
  const [liveBalancesList, setLiveBalancesList] = useState<LeaveBalance[]>([]);

  // -------------------------------------------------------------
  // ACTIVE LEAVES & HISTORY FILTERS & DETAILS
  // -------------------------------------------------------------
  const [activeSearchTerm, setActiveSearchTerm] = useState('');
  const [activeFarmFilter, setActiveFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [selectedDetailsRecord, setSelectedDetailsRecord] = useState<LeaveRecord | null>(null);

  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [historyFarmFilter, setHistoryFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState('ALL');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');

  // Load Data
  const loadMasterData = async () => {
    setLoading(true);
    try {
      // 1. Farms
      const fSnap = await getDocs(collection(db, 'Farms'));
      setFarms(fSnap.docs.map((d) => d.data() as Farm));

      // 2. Leave Types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(ltList.filter((lt) => lt.status === 'Active'));

      // 3. Employees (Restricted to assigned farm if not PM)
      const empSnap = await getDocs(collection(db, 'Employees'));
      let empList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM && userFarmId) {
        empList = empList.filter((e) => e.farm === userFarmId);
      }
      setEmployees(empList);

      // 4. Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      let recList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM && userFarmId) {
        recList = recList.filter((r) => r.farmId === userFarmId);
      }
      recList.sort((a, b) => (b.createdDate || '').localeCompare(a.createdDate || ''));
      setLeaveRecords(recList);

      // Fetch all extensions and balances for breakdown calculations
      const extSnap = await getDocs(collection(db, 'LeaveExtensions'));
      setAllExtensions(extSnap.docs.map((d) => d.data() as LeaveExtension));

      const balSnap = await getDocs(collection(db, 'LeaveBalances'));
      setAllBalances(balSnap.docs.map((d) => d.data() as LeaveBalance));

      // 5. Build Unified Combined Leave Transactions (One Combined Leave = One Leave ID)
      const txnSnap = await getDocs(collection(db, 'LeavesTransactions'));
      const storedTxnMap = new Map<string, CombinedLeaveTransaction>();
      txnSnap.docs.forEach((d) => {
        const t = d.data() as CombinedLeaveTransaction;
        storedTxnMap.set(t.leaveId, t);
      });

      // Synchronize / build combined transactions from all LeaveRecords
      const combinedList: CombinedLeaveTransaction[] = recList.map((rec) => {
        const stored = storedTxnMap.get(rec.leaveId);

        // Map child breakdown
        const childTypes: ChildLeaveDetail[] = rec.selectedLeaveTypes?.map((slt) => {
          return {
            leaveTypeId: slt.leaveTypeId,
            leaveTypeName: slt.leaveTypeName,
            days: slt.days,
            previousBalance: slt.previousBalance ?? (stored?.leaveTypes?.find((c) => c.leaveTypeId === slt.leaveTypeId)?.previousBalance ?? '—'),
            deductedDays: slt.deductedDays ?? slt.days,
            remainingBalance: slt.remainingBalance ?? (stored?.leaveTypes?.find((c) => c.leaveTypeId === slt.leaveTypeId)?.remainingBalance ?? '—'),
          };
        }) || [];

        const dateOnly = rec.createdDate ? rec.createdDate.split('T')[0] : rec.leaveStartDate;
        const timeOnly = rec.transactionTime || (stored ? stored.transactionTime : (rec.createdDate && rec.createdDate.includes('T') ? new Date(rec.createdDate).toLocaleTimeString('en-US', { hour12: true }) : ''));

        return {
          leaveId: rec.leaveId,
          employeeId: rec.employeeId,
          employeeName: rec.employeeName,
          farm: rec.farmId,
          designation: rec.designation,
          leaveStartDate: rec.leaveStartDate,
          leaveEndDate: rec.expectedReturnDate,
          expectedReturnDate: rec.expectedReturnDate,
          actualReturnDate: rec.actualReturnDate || stored?.actualReturnDate,
          totalLeaveDays: rec.totalLeaveDays,
          leaveTypes: childTypes,
          relief: rec.relief || stored?.relief || 'Relief Arranged',
          sanctioned: rec.sanctioned || stored?.sanctioned || 'Sanctioned',
          status: rec.status,
          assignedBy: rec.createdBy || stored?.assignedBy || 'Authorized Staff',
          transactionDate: dateOnly,
          transactionTime: timeOnly,
          createdDate: rec.createdDate,
          remarks: rec.remarks,
          extensionDetails: stored?.extensionDetails,
          returnDetails: stored?.returnDetails,
        };
      });

      setCombinedTransactions(combinedList);
    } catch (err: any) {
      console.error('Error loading leave data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMasterData();
  }, [userProfile]);

  // Load balances whenever selected employee changes in Assign Leave
  useEffect(() => {
    setAllocatedDays({});
    if (!selectedEmpId) {
      setSelectedEmployee(null);
      setEmployeeBalances({});
      return;
    }

    const emp = employees.find((e) => e.employeeId === selectedEmpId);
    setSelectedEmployee(emp || null);

    if (emp) {
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', emp.employeeId))).then((snap) => {
        const map: { [ltId: string]: LeaveBalance } = {};
        snap.docs.forEach((d) => {
          const bal = d.data() as LeaveBalance;
          map[bal.leaveTypeId] = bal;
        });
        setEmployeeBalances(map);
      });
    }
  }, [selectedEmpId, employees]);

  // Calculate Total Days across all steps
  const totalAssignedDays = Object.values(allocatedDays).reduce((sum, d) => sum + (d || 0), 0);

  // Automatically calculate expected return date (Calendar days, inclusive)
  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);

  // Helper to generate consecutive unique Combined Leave IDs e.g. LV-2026-000125
  const generateNextLeaveId = (existingRecords: LeaveRecord[]): string => {
    const currentYear = new Date().getFullYear();
    const prefix = `LV-${currentYear}-`;
    let maxSeq = 0;

    existingRecords.forEach((rec) => {
      if (rec.leaveId && rec.leaveId.startsWith(prefix)) {
        const numPart = parseInt(rec.leaveId.replace(prefix, ''), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    });

    const nextSeq = maxSeq + 1;
    return `${prefix}${String(nextSeq).padStart(6, '0')}`;
  };

  // Validation function for Assign Leave
  const validateAssignLeave = async (): Promise<{ ok: boolean; message?: string; isWarning?: boolean }> => {
    if (!selectedEmployee) {
      return { ok: false, message: 'Please select an employee.' };
    }
    if (totalAssignedDays <= 0) {
      return { ok: false, message: 'Please allocate at least 1 leave day across the leave types.' };
    }
    if (!leaveStartDate) {
      return { ok: false, message: 'Please select a leave start date.' };
    }

    // 1. Check live balance, maxAllowedPerRequest, and allowCombinedLeave for each selected leave type
    const activeAllocatedTypes = Object.entries(allocatedDays).filter(([_, days]) => days > 0);
    const isCombinedLeave = activeAllocatedTypes.length > 1;

    for (const [ltId, days] of activeAllocatedTypes) {
      const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);

      // Check allowCombinedLeave
      if (isCombinedLeave && lt && lt.allowCombinedLeave === false) {
        return {
          ok: false,
          message: `Combined Leave is not allowed for ${lt.leaveTypeName}.`,
        };
      }

      // Check maxAllowedPerRequest
      if (lt && lt.quotaType !== 'Unlimited' && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
        return {
          ok: false,
          message: `Maximum allowed days per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days (requested: ${days}).`,
        };
      }

      // Check live balance
      if (lt?.quotaType === 'Unlimited') continue;
      const bal = employeeBalances[ltId];
      const remaining = bal ? bal.remaining : 0;

      if (days > remaining) {
        return {
          ok: false,
          message: `Insufficient leave balance for ${lt?.leaveTypeName || ltId}. Available: ${remaining}, Requested: ${days}.`,
        };
      }
    }

    // 2. Check Overlapping Leave (BLOCK)
    const recSnap = await getDocs(
      query(collection(db, 'LeaveRecords'), where('employeeId', '==', selectedEmployee.employeeId))
    );
    const existingRecords = recSnap.docs.map((d) => d.data() as LeaveRecord);

    const newStart = new Date(leaveStartDate).getTime();
    const newEnd = new Date(expectedReturnDate).getTime();

    for (const rec of existingRecords) {
      if (rec.status === 'Returned') continue;
      const recStart = new Date(rec.leaveStartDate).getTime();
      const recEnd = new Date(rec.expectedReturnDate).getTime();

      // Check overlap
      if (newStart <= recEnd && newEnd >= recStart) {
        return {
          ok: false,
          message: `Leave dates overlap with an existing leave record (${rec.leaveId}: ${rec.leaveStartDate} to ${rec.expectedReturnDate}).`,
        };
      }
    }

    // 3. Early Repeat Leave within previous 30 days (SHOW ALLOW/REJECT ALERT)
    const thirtyDaysAgo = new Date(newStart);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyDaysAgoTime = thirtyDaysAgo.getTime();

    const recentLeave = existingRecords.find((rec) => {
      const recEnd = new Date(rec.expectedReturnDate).getTime();
      return recEnd >= thirtyDaysAgoTime && recEnd < newStart;
    });

    if (recentLeave && !pendingWarningAlert) {
      return {
        ok: true,
        isWarning: true,
        message: 'Early Repeat Leave: This employee has taken leave within the previous 30 days.',
      };
    }

    // 4. Same Month Multiple Leave (SHOW ALLOW/REJECT ALERT)
    const currentLeaveMonth = leaveStartDate.substring(0, 7);
    const sameMonthLeave = existingRecords.find((rec) => rec.leaveStartDate.startsWith(currentLeaveMonth));

    if (sameMonthLeave && !pendingWarningAlert) {
      return {
        ok: true,
        isWarning: true,
        message: 'Same Month Multiple Leave: This employee already has a leave record in this month.',
      };
    }

    return { ok: true };
  };

  // Execute Save Leave: ONE Combined Leave = ONE Leave ID (Requirement 2 & 13)
  const handleConfirmAssignLeave = async () => {
    setNotification(null);
    const validation = await validateAssignLeave();

    if (!validation.ok) {
      setNotification({ type: 'error', text: validation.message || 'Validation failed.' });
      return;
    }

    if (validation.isWarning && !pendingWarningAlert) {
      setPendingWarningAlert(validation.message || 'Warning: Potential leave policy alert.');
      return;
    }

    if (!selectedEmployee) return;

    try {
      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const nowTimeStr = new Date().toLocaleTimeString('en-US', { hour12: true });

      // Fetch fresh existing records to generate exact sequential Leave ID e.g. LV-2026-000125
      const latestRecSnap = await getDocs(collection(db, 'LeaveRecords'));
      const freshExisting = latestRecSnap.docs.map((d) => d.data() as LeaveRecord);
      const leaveId = generateNextLeaveId(freshExisting);

      const isFuture = leaveStartDate > todayStr;
      const leaveStatus = isFuture ? 'Scheduled' : 'Active';

      const childLeaveDetails: ChildLeaveDetail[] = [];
      const selectedList = Object.entries(allocatedDays)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const bal = employeeBalances[ltId];
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const prevTotal = bal ? bal.totalQuota : (lt?.totalQuota || 0);
          const prevRemaining = isUnlimited ? 'Unlimited' : (bal ? bal.remaining : (lt?.totalQuota || 0));
          const prevUsed = bal ? bal.used : 0;
          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited ? 'Unlimited' : prevTotal - newUsed;

          childLeaveDetails.push({
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: prevRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
          });

          return {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: prevRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
          };
        });

      const batch = writeBatch(db);

      // 1. Create ONE Combined LeaveRecord
      const leaveRef = doc(db, 'LeaveRecords', leaveId);
      const newRecord: LeaveRecord = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: selectedList,
        relief: reliefStatus,
        sanctioned: sanctionStatus,
        status: leaveStatus,
        remarks: remarks || '',
        createdBy: userProfile?.fullName || 'Authorized Staff',
        createdDate: now,
        transactionTime: nowTimeStr,
      };
      batch.set(leaveRef, newRecord);

      // 2. Create ONE Combined Leave Transaction in LeavesTransactions collection
      const combinedTxnRef = doc(db, 'LeavesTransactions', leaveId);
      const combinedTxnData: CombinedLeaveTransaction = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farm: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate: expectedReturnDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        leaveTypes: childLeaveDetails,
        relief: reliefStatus,
        sanctioned: sanctionStatus,
        status: leaveStatus,
        assignedBy: userProfile?.fullName || 'Authorized Staff',
        transactionDate: todayStr,
        transactionTime: nowTimeStr,
        createdDate: now,
        remarks: remarks || '',
      };
      batch.set(combinedTxnRef, combinedTxnData);

      // 3. Deduct Quotas for each leave type
      for (const [ltId, days] of Object.entries(allocatedDays)) {
        if (days > 0) {
          const bal = employeeBalances[ltId];
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const balRef = doc(db, 'LeaveBalances', `${selectedEmployee.employeeId}_${ltId}`);

          const prevUsed = bal ? bal.used : 0;
          const prevTotal = bal ? bal.totalQuota : (lt?.totalQuota || 0);

          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited ? 999999 : prevTotal - newUsed;

          batch.set(
            balRef,
            {
              employeeId: selectedEmployee.employeeId,
              leaveTypeId: ltId,
              totalQuota: isUnlimited ? 999999 : prevTotal,
              used: newUsed,
              remaining: newRemaining,
            },
            { merge: true }
          );
        }
      }

      // 4. Update Employee status if leave starts today or earlier
      if (!isFuture) {
        const empRef = doc(db, 'Employees', selectedEmployee.employeeId);
        batch.update(empRef, {
          employeeStatus: 'On Leave',
          lastUpdated: now,
        });
      }

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Combined Leave successfully assigned! Leave ID: ${leaveId}. Total Days: ${totalAssignedDays}d. Status: ${leaveStatus}.`,
      });

      // Reset
      setAllocatedDays({});
      setRemarks('');
      setPendingWarningAlert(null);
      await loadMasterData();
    } catch (err: any) {
      console.error('Error assigning leave:', err);
      setNotification({ type: 'error', text: 'Failed to assign leave: ' + (err.message || '') });
    }
  };

  // -------------------------------------------------------------
  // SUBMODULE 2: EXTEND LEAVE LOGIC
  // -------------------------------------------------------------
  const handleSearchExtendLeave = async () => {
    setTargetExtendRecord(null);
    setNotification(null);
    if (!extendSearchLeaveId.trim()) return;

    try {
      const recDoc = await getDoc(doc(db, 'LeaveRecords', extendSearchLeaveId.trim()));
      if (!recDoc.exists()) {
        setNotification({ type: 'error', text: `Leave record ${extendSearchLeaveId} not found.` });
        return;
      }
      const record = recDoc.data() as LeaveRecord;

      if (!isPM && record.farmId !== userFarmId) {
        setNotification({ type: 'error', text: 'Access denied for this farm.' });
        return;
      }

      if (record.status === 'Returned') {
        setNotification({ type: 'error', text: 'This leave is already returned and closed. Cannot extend.' });
        return;
      }

      setTargetExtendRecord(record);

      // Load balances for this employee
      const balSnap = await getDocs(
        query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))
      );
      const map: { [ltId: string]: LeaveBalance } = {};
      balSnap.docs.forEach((d) => {
        const bal = d.data() as LeaveBalance;
        map[bal.leaveTypeId] = bal;
      });
      setEmployeeBalances(map);
      setExtendDaysAllocated({});
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Error fetching leave record: ' + (err.message || '') });
    }
  };

  const totalExtensionDays = Object.values(extendDaysAllocated).reduce((sum, d) => sum + (d || 0), 0);
  const newExpectedReturnDate = targetExtendRecord
    ? calculateExpectedReturn(targetExtendRecord.expectedReturnDate, totalExtensionDays)
    : '';

  const handleConfirmExtendLeave = async () => {
    if (!targetExtendRecord || totalExtensionDays <= 0) {
      setNotification({ type: 'error', text: 'Please allocate at least 1 day for extension.' });
      return;
    }

    try {
      // Balance check
      for (const [ltId, days] of Object.entries(extendDaysAllocated)) {
        if (days > 0) {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const bal = employeeBalances[ltId];
          const remaining = bal ? bal.remaining : 0;
          if (lt?.quotaType !== 'Unlimited' && days > remaining) {
            setNotification({
              type: 'error',
              text: `Insufficient leave balance for ${lt?.leaveTypeName}. Remaining: ${remaining}, Requested: ${days}.`,
            });
            return;
          }
        }
      }

      const now = new Date().toISOString();
      const extensionId = `EXT-${Date.now()}`;
      const batch = writeBatch(db);

      const extensionLeaveTypesList = Object.entries(extendDaysAllocated)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          return {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
          };
        });

      // 1. Create LeaveExtensions doc
      const extRef = doc(db, 'LeaveExtensions', extensionId);
      const extData: LeaveExtension = {
        extensionId,
        leaveId: targetExtendRecord.leaveId,
        employeeId: targetExtendRecord.employeeId,
        employeeName: targetExtendRecord.employeeName,
        extensionStartDate: targetExtendRecord.expectedReturnDate,
        extensionLeaveTypes: extensionLeaveTypesList,
        extensionDays: totalExtensionDays,
        totalExtensionDays: totalExtensionDays,
        previousExpectedReturnDate: targetExtendRecord.expectedReturnDate,
        newExpectedReturnDate,
        extensionRemarks: extendRemarks || '',
        createdBy: userProfile?.fullName || 'Staff',
        createdDate: now,
      };
      batch.set(extRef, extData);

      // 2. Update LeaveRecord expectedReturnDate and totalLeaveDays
      const leaveRef = doc(db, 'LeaveRecords', targetExtendRecord.leaveId);
      batch.update(leaveRef, {
        expectedReturnDate: newExpectedReturnDate,
        totalLeaveDays: targetExtendRecord.totalLeaveDays + totalExtensionDays,
      });

      // 3. Deduct Quotas
      for (const [ltId, days] of Object.entries(extendDaysAllocated)) {
        if (days > 0) {
          const bal = employeeBalances[ltId];
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const balRef = doc(db, 'LeaveBalances', `${targetExtendRecord.employeeId}_${ltId}`);

          const prevUsed = bal ? bal.used : 0;
          const prevTotal = bal ? bal.totalQuota : (lt?.totalQuota || 0);

          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited ? 999999 : prevTotal - newUsed;

          batch.set(
            balRef,
            {
              employeeId: targetExtendRecord.employeeId,
              leaveTypeId: ltId,
              totalQuota: isUnlimited ? 999999 : prevTotal,
              used: newUsed,
              remaining: newRemaining,
            },
            { merge: true }
          );
        }
      }

      // 4. Update Combined Leave Transaction document
      const txnRef = doc(db, 'LeavesTransactions', targetExtendRecord.leaveId);
      const txnDoc = await getDoc(txnRef);
      const currentExt = (txnDoc.exists() ? (txnDoc.data() as CombinedLeaveTransaction).extensionDetails : []) || [];
      currentExt.push({
        extensionId,
        extensionDays: totalExtensionDays,
        newEndDate: newExpectedReturnDate,
        remarks: extendRemarks,
        extendedDate: now,
      });

      batch.set(
        txnRef,
        {
          leaveEndDate: newExpectedReturnDate,
          expectedReturnDate: newExpectedReturnDate,
          totalLeaveDays: targetExtendRecord.totalLeaveDays + totalExtensionDays,
          status: 'Extended',
          extensionDetails: currentExt,
        },
        { merge: true }
      );

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Leave ${targetExtendRecord.leaveId} extended by ${totalExtensionDays} days. New Expected Return: ${newExpectedReturnDate}.`,
      });

      setTargetExtendRecord(null);
      setExtendSearchLeaveId('');
      setExtendDaysAllocated({});
      setExtendRemarks('');
      await loadMasterData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to extend leave: ' + (err.message || '') });
    }
  };

  // -------------------------------------------------------------
  // SUBMODULE 3: LEAVE CLOSURE / RETURN LOGIC
  // -------------------------------------------------------------
  const handleSearchClosureLeave = async () => {
    setTargetClosureRecord(null);
    setNotification(null);
    if (!closureSearchLeaveId.trim()) return;

    try {
      const recDoc = await getDoc(doc(db, 'LeaveRecords', closureSearchLeaveId.trim()));
      if (!recDoc.exists()) {
        setNotification({ type: 'error', text: `Leave record ${closureSearchLeaveId} not found.` });
        return;
      }
      const record = recDoc.data() as LeaveRecord;

      if (!isPM && record.farmId !== userFarmId) {
        setNotification({ type: 'error', text: 'Access denied for this farm.' });
        return;
      }

      if (record.status === 'Returned') {
        setNotification({ type: 'error', text: 'This leave record has already been closed and returned.' });
        return;
      }

      setTargetClosureRecord(record);
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Error fetching leave record: ' + (err.message || '') });
    }
  };

  const handleConfirmLeaveClosure = async () => {
    if (!targetClosureRecord || !actualReturnDate) return;

    try {
      const expDate = new Date(targetClosureRecord.expectedReturnDate);
      const actDate = new Date(actualReturnDate);

      let returnStatus: 'On Time' | 'Early' | 'Late' = 'On Time';
      let overdueDays = 0;
      let unusedDaysRestored = 0;

      const diffTime = actDate.getTime() - expDate.getTime();
      const diffDays = Math.round(diffTime / (1000 * 3600 * 24));

      if (diffDays > 0) {
        returnStatus = 'Late';
        overdueDays = diffDays;
      } else if (diffDays < 0) {
        returnStatus = 'Early';
        unusedDaysRestored = Math.abs(diffDays);
      } else {
        returnStatus = 'On Time';
      }

      const now = new Date().toISOString();
      const returnId = `RET-${Date.now()}`;
      const batch = writeBatch(db);

      // 1. LeaveClosures document
      const closureRef = doc(db, 'LeaveClosures', returnId);
      const closureData: LeaveClosure = {
        returnId,
        leaveId: targetClosureRecord.leaveId,
        employeeId: targetClosureRecord.employeeId,
        leaveStartDate: targetClosureRecord.leaveStartDate,
        expectedReturnDate: targetClosureRecord.expectedReturnDate,
        actualReturnDate,
        returnStatus,
        overdueDays,
        unusedDaysRestored,
        closedBy: userProfile?.fullName || 'Staff',
        closureDate: now,
        remarks: closureRemarks || '',
      };
      batch.set(closureRef, closureData);

      // 2. Update LeaveRecord status to Returned & set actualReturnDate
      const leaveRef = doc(db, 'LeaveRecords', targetClosureRecord.leaveId);
      batch.update(leaveRef, {
        status: 'Returned',
        actualReturnDate,
      });

      // 3. Update Employee Status back to Present/Active
      const empRef = doc(db, 'Employees', targetClosureRecord.employeeId);
      batch.update(empRef, {
        employeeStatus: 'Present/Active',
        lastUpdated: now,
      });

      // 4. Restore unused days if Early
      if (unusedDaysRestored > 0 && targetClosureRecord.selectedLeaveTypes.length > 0) {
        let daysToRestore = unusedDaysRestored;
        for (let i = targetClosureRecord.selectedLeaveTypes.length - 1; i >= 0 && daysToRestore > 0; i--) {
          const slt = targetClosureRecord.selectedLeaveTypes[i];
          const restoreAmount = Math.min(slt.days, daysToRestore);

          const balRef = doc(db, 'LeaveBalances', `${targetClosureRecord.employeeId}_${slt.leaveTypeId}`);
          const balDoc = await getDoc(balRef);
          if (balDoc.exists()) {
            const b = balDoc.data() as LeaveBalance;
            const newUsed = Math.max(0, b.used - restoreAmount);
            const newRem = b.totalQuota >= 999999 ? 999999 : b.totalQuota - newUsed;
            batch.update(balRef, {
              used: newUsed,
              remaining: newRem,
            });
          }
          daysToRestore -= restoreAmount;
        }
      }

      // 5. Update Combined Leave Transaction with return metadata
      const txnRef = doc(db, 'LeavesTransactions', targetClosureRecord.leaveId);
      batch.set(
        txnRef,
        {
          status: 'Returned',
          actualReturnDate,
          returnDetails: {
            returnId,
            actualReturnDate,
            returnStatus,
            restoredDays: unusedDaysRestored,
            overdueDays,
            remarks: closureRemarks,
            closedDate: now,
          },
        },
        { merge: true }
      );

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Leave closed successfully! Status: ${returnStatus}. Employee marked Present/Active. Restored: ${unusedDaysRestored}d, Overdue: ${overdueDays}d.`,
      });

      setTargetClosureRecord(null);
      setClosureSearchLeaveId('');
      await loadMasterData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to close leave: ' + (err.message || '') });
    }
  };

  // -------------------------------------------------------------
  // SUBMODULE 4: DELETE LEAVE (Safely marks Cancelled & restores quota for original + ALL extensions)
  // -------------------------------------------------------------
  const selectRecordForDelete = async (record: LeaveRecord) => {
    setTargetDeleteRecord(record);
    setDeleteSearchLeaveId(record.leaveId);
    setNotification(null);
    try {
      const extSnap = await getDocs(
        query(collection(db, 'LeaveExtensions'), where('leaveId', '==', record.leaveId))
      );
      setTargetDeleteExtensions(extSnap.docs.map((d) => d.data() as LeaveExtension));
    } catch (err) {
      console.warn('Error fetching extensions for delete preview:', err);
      setTargetDeleteExtensions([]);
    }
  };

  const handleSearchDeleteLeave = async () => {
    setTargetDeleteRecord(null);
    setTargetDeleteExtensions([]);
    setNotification(null);
    if (!deleteSearchLeaveId.trim()) return;

    try {
      const cleanId = deleteSearchLeaveId.trim();
      const recDoc = await getDoc(doc(db, 'LeaveRecords', cleanId));
      if (!recDoc.exists()) {
        setNotification({ type: 'error', text: `Leave record ${cleanId} not found.` });
        return;
      }
      const record = recDoc.data() as LeaveRecord;

      if (!isPM && record.farmId !== userFarmId) {
        setNotification({ type: 'error', text: 'Access denied for this farm.' });
        return;
      }

      await selectRecordForDelete(record);
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Error fetching leave record: ' + (err.message || '') });
    }
  };

  const handleConfirmDeleteLeave = async () => {
    if (!targetDeleteRecord) return;

    try {
      const cleanLeaveId = targetDeleteRecord.leaveId;

      // 1. Idempotency Check: Verify record exists in Firestore before proceeding
      const recRef = doc(db, 'LeaveRecords', cleanLeaveId);
      const recCheck = await getDoc(recRef);
      if (!recCheck.exists()) {
        setNotification({
          type: 'warning',
          text: `Leave record ${cleanLeaveId} was already deleted or does not exist.`,
        });
        setTargetDeleteRecord(null);
        setTargetDeleteExtensions([]);
        setDeleteSearchLeaveId('');
        await loadMasterData();
        return;
      }

      // 2. Fetch all linked extensions for this leave ID
      const extSnap = await getDocs(
        query(collection(db, 'LeaveExtensions'), where('leaveId', '==', cleanLeaveId))
      );
      const extDocs = extSnap.docs.map((d) => d.data() as LeaveExtension);

      // 3. Fetch all linked closures for this leave ID
      const clsSnap = await getDocs(
        query(collection(db, 'LeaveClosures'), where('leaveId', '==', cleanLeaveId))
      );

      // 4. Calculate total deductions per leaveTypeId (Original + ALL Extensions)
      const restorationMap: Record<string, { leaveTypeId: string; leaveTypeName: string; totalDays: number }> = {};

      // Add main leave allocations
      if (targetDeleteRecord.selectedLeaveTypes) {
        for (const slt of targetDeleteRecord.selectedLeaveTypes) {
          if (slt.days > 0) {
            restorationMap[slt.leaveTypeId] = {
              leaveTypeId: slt.leaveTypeId,
              leaveTypeName: slt.leaveTypeName || slt.leaveTypeId,
              totalDays: (restorationMap[slt.leaveTypeId]?.totalDays || 0) + slt.days,
            };
          }
        }
      }

      // Add all extension allocations dynamically
      for (const ext of extDocs) {
        const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
        for (const elt of list) {
          if (elt.days > 0) {
            restorationMap[elt.leaveTypeId] = {
              leaveTypeId: elt.leaveTypeId,
              leaveTypeName: elt.leaveTypeName || elt.leaveTypeId,
              totalDays: (restorationMap[elt.leaveTypeId]?.totalDays || 0) + elt.days,
            };
          }
        }
      }

      const batch = writeBatch(db);

      // 5. Restore leave balance buckets
      for (const item of Object.values(restorationMap)) {
        if (item.totalDays <= 0) continue;

        const balRef = doc(db, 'LeaveBalances', `${targetDeleteRecord.employeeId}_${item.leaveTypeId}`);
        const balDoc = await getDoc(balRef);
        if (balDoc.exists()) {
          const b = balDoc.data() as LeaveBalance;
          const lt = leaveTypes.find((l) => l.leaveTypeId === item.leaveTypeId);
          const isUnlimited = lt?.quotaType === 'Unlimited' || b.totalQuota >= 999999;
          const newUsed = Math.max(0, b.used - item.totalDays);
          const newRem = isUnlimited ? 999999 : Math.max(0, b.totalQuota - newUsed);

          batch.update(balRef, {
            used: newUsed,
            remaining: newRem,
          });
        }
      }

      // 6. Delete linked LeaveExtensions documents
      for (const extDoc of extSnap.docs) {
        batch.delete(extDoc.ref);
      }

      // 7. Delete linked LeaveClosures documents
      for (const clsDoc of clsSnap.docs) {
        batch.delete(clsDoc.ref);
      }

      // 8. Check if employee status should be restored to Present/Active
      const currentRecStatus = targetDeleteRecord.status as string;
      if (
        currentRecStatus === 'Active' ||
        currentRecStatus === 'Overdue' ||
        currentRecStatus === 'Extended' ||
        currentRecStatus === 'Scheduled'
      ) {
        const otherActiveRecords = leaveRecords.filter(
          (r) =>
            r.employeeId === targetDeleteRecord.employeeId &&
            r.leaveId !== targetDeleteRecord.leaveId &&
            ((r.status as string) === 'Active' || (r.status as string) === 'Overdue' || (r.status as string) === 'Extended')
        );

        if (otherActiveRecords.length === 0) {
          const empRef = doc(db, 'Employees', targetDeleteRecord.employeeId);
          batch.update(empRef, {
            employeeStatus: 'Present/Active',
            lastUpdated: new Date().toISOString(),
          });
        }
      }

      // 9. Delete the main LeaveRecord document
      batch.delete(recRef);

      // 10. Update Combined Leave Transaction to Cancelled for audit log
      const txnRef = doc(db, 'LeavesTransactions', cleanLeaveId);
      batch.set(
        txnRef,
        {
          status: 'Cancelled',
          sanctioned: 'Cancelled',
          remarks: `Cancelled & Quota Restored (including ${extDocs.length} extension(s)) by ${
            userProfile?.fullName || 'Staff'
          } on ${new Date().toISOString().split('T')[0]}`,
        },
        { merge: true }
      );

      // 11. Commit atomic batch transaction
      await batch.commit();

      const totalRestoredDays = Object.values(restorationMap).reduce((acc, v) => acc + v.totalDays, 0);

      setNotification({
        type: 'success',
        text: `Leave record ${cleanLeaveId} and ${extDocs.length} extension(s) deleted successfully. Restored ${totalRestoredDays} total days across ${Object.keys(restorationMap).length} leave balance bucket(s).`,
      });

      setTargetDeleteRecord(null);
      setTargetDeleteExtensions([]);
      setDeleteSearchLeaveId('');
      await loadMasterData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to delete leave: ' + (err.message || '') });
    }
  };

  // Group leave types for the 4 assignment steps
  const cardLeaves = leaveTypes.filter((lt) => lt.category === 'Card Leaves');
  const monthlyOffLeaves = leaveTypes.filter((lt) => lt.category === 'Monthly Off Leaves');
  const gazettedLeaves = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
  const eidLeaves = leaveTypes.filter((lt) => lt.category === 'Eid Leaves');

  // Filtered Active Leaves
  const activeLeavesList = leaveRecords.filter((r) => {
    if (r.status === 'Returned') return false;
    if (activeFarmFilter !== 'ALL' && r.farmId !== activeFarmFilter) return false;
    if (activeSearchTerm.trim()) {
      const q = activeSearchTerm.toLowerCase();
      return (
        r.leaveId?.toLowerCase().includes(q) ||
        r.employeeId?.toLowerCase().includes(q) ||
        r.employeeName?.toLowerCase().includes(q) ||
        r.designation?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Filtered Leave History
  const historyLeavesList = leaveRecords.filter((r) => {
    if (historyFarmFilter !== 'ALL' && r.farmId !== historyFarmFilter) return false;
    if (historyStatusFilter !== 'ALL' && r.status !== historyStatusFilter) return false;
    if (historySearchTerm.trim()) {
      const q = historySearchTerm.toLowerCase();
      const match =
        r.leaveId?.toLowerCase().includes(q) ||
        r.employeeId?.toLowerCase().includes(q) ||
        r.employeeName?.toLowerCase().includes(q) ||
        r.designation?.toLowerCase().includes(q);
      if (!match) return false;
    }
    if (historyDateFrom && r.leaveStartDate < historyDateFrom) return false;
    if (historyDateTo && r.leaveStartDate > historyDateTo) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Module Title & Navigation Structure */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-blue-600" />
            Leave Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Assign combined employee leaves, manage active rosters, inspect leave history, and process leave returns.
          </p>
        </div>

        {/* Standardized Sub-Module Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'assign', label: 'Assign Leave', icon: PlusCircle },
            { id: 'active_leaves', label: 'Active Leaves', icon: Clock },
            { id: 'history', label: 'Leave History', icon: History },
            { id: 'closure', label: 'Return', icon: CheckSquare },
            { id: 'extend', label: 'Extend', icon: RotateCcw },
            { id: 'balance', label: 'Balance', icon: Layers },
            { id: 'delete', label: 'Delete Leave', icon: Trash2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id as any);
                  setNotification(null);
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer border ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-50 border-slate-300 hover:border-slate-400'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Notifications */}
      {notification && (
        <div
          className={`p-4 rounded-xl text-xs sm:text-sm flex items-start justify-between gap-3 shadow-sm ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : notification.type === 'warning'
              ? 'bg-amber-50 border border-amber-200 text-amber-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Policy Alert Modal */}
      {pendingWarningAlert && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-amber-900">Policy Warning Alert</p>
              <p className="text-xs text-amber-800 mt-1">{pendingWarningAlert}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                Authorized override required. Do you wish to allow or reject this leave application?
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => setPendingWarningAlert(null)}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Reject / Cancel
            </button>
            <button
              onClick={() => handleConfirmAssignLeave()}
              className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-xs font-semibold text-white shadow-sm cursor-pointer"
            >
              Allow & Confirm
            </button>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* SUBMODULE 1: ASSIGN LEAVE (ONE COMBINED LEAVE = ONE LEAVE ID) */}
      {/* ============================================================= */}
      {activeTab === 'assign' && (
        <div className="space-y-6">
          {/* Top Panel: Employee Selection & Common Dates */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4 shadow-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Select Employee <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedEmpId}
                onChange={(e) => setSelectedEmpId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="">-- Choose Employee ID / Name --</option>
                {employees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.employeeId} - {emp.employeeName} ({emp.designation})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Leave Start Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={leaveStartDate}
                onChange={(e) => setLeaveStartDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <p className="text-[10px] text-slate-400 mt-1">Past, Today, or Future dates allowed.</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Relief Arrangement</label>
              <select
                value={reliefStatus}
                onChange={(e) => setReliefStatus(e.target.value as ReliefStatus)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Relief Arranged">Relief Arranged</option>
                <option value="Relief Required">Relief Required</option>
                <option value="Relief Not Required">Relief Not Required</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Expected Return Date</label>
              <div className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-emerald-700">
                {expectedReturnDate} ({totalAssignedDays} calendar days)
              </div>
              <p className="text-[10px] text-slate-400 mt-1">Calculated automatically (calendar days).</p>
            </div>
          </div>

          {/* Selected Employee Quick Bio Summary */}
          {selectedEmployee && (
            <div className="p-3 bg-white border border-slate-200 rounded-xl flex flex-wrap items-center justify-between text-xs gap-3 shadow-sm">
              <div>
                <span className="text-slate-500">Employee: </span>
                <span className="font-bold text-slate-900">{selectedEmployee.employeeName}</span> (ID:{' '}
                <span className="font-mono text-blue-600 font-semibold">{selectedEmployee.employeeId}</span>)
              </div>
              <div>
                <span className="text-slate-500">Designation: </span>
                <span className="text-slate-800">{selectedEmployee.designation}</span>
              </div>
              <div>
                <span className="text-slate-500">Farm: </span>
                <span className="text-slate-800">{selectedEmployee.farm}</span>
              </div>
              <div>
                <span className="text-slate-500">Status: </span>
                <span className="font-semibold text-emerald-600">{selectedEmployee.employeeStatus}</span>
              </div>
            </div>
          )}

          {/* 4 Combined Leave Assignment Groups */}
          <div className="space-y-4">
            {/* STEP 1: CARD LEAVES */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold text-xs">
                    1
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">Card Leaves</h3>
                </div>
                <span className="text-xs text-slate-500">Standard Card Entitlements</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {cardLeaves.map((lt) => {
                  const balObj = employeeBalances[lt.leaveTypeId];
                  const isUnlimited = lt.quotaType === 'Unlimited';
                  const existingRemaining = isUnlimited ? 999999 : (balObj ? balObj.remaining : 0);
                  const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
                  const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
                  const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, existingRemaining - assignedNumber));

                  return (
                    <div key={lt.leaveTypeId} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-slate-900 text-xs">{lt.leaveTypeName}</span>
                        {isUnlimited ? (
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            Unlimited (WP)
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500">
                            Total: {balObj ? balObj.totalQuota : lt.totalQuota}
                          </span>
                        )}
                      </div>

                      {/* 1. READ-ONLY / DISABLED EXISTING BALANCE */}
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-slate-500 whitespace-nowrap">Existing Bal:</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={!selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : (balObj ? `${balObj.remaining}` : '0')}
                          className="w-full px-2 py-0.5 bg-slate-200/70 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-700 text-right cursor-not-allowed select-none"
                        />
                      </div>

                      {/* 2. ONLY ACTIVE / EDITABLE ASSIGN LEAVE INPUT */}
                      <div className="flex items-center gap-2 pt-1 border-t border-slate-200">
                        <label className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">Assign Leave:</label>
                        <input
                          type="number"
                          min={0}
                          max={isUnlimited ? 365 : existingRemaining}
                          value={currentAlloc === 0 ? '' : currentAlloc}
                          placeholder="0"
                          disabled={!selectedEmployee || (!isUnlimited && existingRemaining <= 0)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                              return;
                            }
                            let val = parseInt(raw, 10);
                            if (isNaN(val) || val < 0) val = 0;
                            if (!isUnlimited && val > existingRemaining) {
                              val = existingRemaining;
                            }
                            setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: val });
                          }}
                          className="w-full px-2 py-0.5 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-40 disabled:bg-slate-100"
                        />
                      </div>

                      {/* 3. AUTOMATIC BALANCE CALCULATION & USED */}
                      <div className="flex justify-between items-center text-[10px] text-slate-600 pt-0.5">
                        <span>Used: {balObj ? balObj.used : 0}</span>
                        <span className="font-semibold text-slate-700">
                          Remaining:{' '}
                          <strong className={isUnlimited ? 'text-emerald-700 font-mono' : remainingAfterAlloc !== '—' && Number(remainingAfterAlloc) > 0 ? 'text-emerald-700 font-mono' : 'text-slate-500 font-mono'}>
                            {remainingAfterAlloc}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* STEP 2: MONTHLY OFF LEAVES */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold text-xs">
                    2
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">Monthly Off Leaves</h3>
                </div>
                <span className="text-xs text-slate-500">Monthly Off Rosters (MO)</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {monthlyOffLeaves.map((lt) => {
                  const balObj = employeeBalances[lt.leaveTypeId];
                  const existingRemaining = balObj ? balObj.remaining : 0;
                  const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
                  const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
                  const remainingAfterAlloc = !selectedEmployee ? '—' : Math.max(0, existingRemaining - assignedNumber);

                  return (
                    <div key={lt.leaveTypeId} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold text-slate-900">{lt.leaveTypeName}</span>
                      </div>

                      {/* 1. READ-ONLY / DISABLED EXISTING BALANCE */}
                      <div className="flex items-center gap-1.5">
                        <label className="text-[10px] text-slate-500 whitespace-nowrap">Bal:</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={!selectedEmployee ? '—' : (balObj ? `${balObj.remaining}` : '0')}
                          className="w-full px-1.5 py-0.5 bg-slate-200/70 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-700 text-right cursor-not-allowed select-none"
                        />
                      </div>

                      {/* 2. ONLY ACTIVE / EDITABLE ASSIGN LEAVE INPUT */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200">
                        <label className="text-[10px] font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
                        <input
                          type="number"
                          min={0}
                          max={existingRemaining}
                          value={currentAlloc === 0 ? '' : currentAlloc}
                          placeholder="0"
                          disabled={!selectedEmployee || existingRemaining <= 0}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                              return;
                            }
                            let val = parseInt(raw, 10);
                            if (isNaN(val) || val < 0) val = 0;
                            if (val > existingRemaining) {
                              val = existingRemaining;
                            }
                            setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: val });
                          }}
                          className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-40 disabled:bg-slate-100"
                        />
                      </div>

                      {/* 3. AUTOMATIC BALANCE CALCULATION & USED */}
                      <div className="flex justify-between items-center text-[10px] text-slate-600">
                        <span>Used: {balObj ? balObj.used : 0}</span>
                        <span className="font-semibold text-slate-700">
                          Rem: <strong className={remainingAfterAlloc !== '—' && Number(remainingAfterAlloc) > 0 ? 'text-emerald-700 font-mono' : 'text-slate-500 font-mono'}>{remainingAfterAlloc}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* STEP 3: GAZETTED LEAVES */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold text-xs">
                    3
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">Gazetted Leaves</h3>
                </div>
                <span className="text-xs text-slate-500">Gazetted / Public Holidays (GL)</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {gazettedLeaves.map((lt) => {
                  const balObj = employeeBalances[lt.leaveTypeId];
                  const isUnlimited = lt.quotaType === 'Unlimited';
                  const existingRemaining = isUnlimited ? 999999 : (balObj ? balObj.remaining : 0);
                  const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
                  const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
                  const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, existingRemaining - assignedNumber));

                  return (
                    <div key={lt.leaveTypeId} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold text-slate-900 truncate">{lt.leaveTypeName}</span>
                      </div>

                      {/* 1. READ-ONLY / DISABLED EXISTING BALANCE */}
                      <div className="flex items-center gap-1.5">
                        <label className="text-[10px] text-slate-500 whitespace-nowrap">Bal:</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={!selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : (balObj ? `${balObj.remaining}` : '0')}
                          className="w-full px-1.5 py-0.5 bg-slate-200/70 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-700 text-right cursor-not-allowed select-none"
                        />
                      </div>

                      {/* 2. ONLY ACTIVE / EDITABLE ASSIGN LEAVE INPUT */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200">
                        <label className="text-[10px] font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
                        <input
                          type="number"
                          min={0}
                          max={isUnlimited ? 365 : existingRemaining}
                          value={currentAlloc === 0 ? '' : currentAlloc}
                          placeholder="0"
                          disabled={!selectedEmployee || (!isUnlimited && existingRemaining <= 0)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                              return;
                            }
                            let val = parseInt(raw, 10);
                            if (isNaN(val) || val < 0) val = 0;
                            if (!isUnlimited && val > existingRemaining) {
                              val = existingRemaining;
                            }
                            setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: val });
                          }}
                          className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-40 disabled:bg-slate-100"
                        />
                      </div>

                      {/* 3. AUTOMATIC BALANCE CALCULATION & USED */}
                      <div className="flex justify-between items-center text-[10px] text-slate-600">
                        <span>Used: {balObj ? balObj.used : 0}</span>
                        <span className="font-semibold text-slate-700">
                          Rem: <strong className={isUnlimited ? 'text-emerald-700 font-mono' : remainingAfterAlloc !== '—' && Number(remainingAfterAlloc) > 0 ? 'text-emerald-700 font-mono' : 'text-slate-500 font-mono'}>{remainingAfterAlloc}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* STEP 4: EID LEAVES */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold text-xs">
                    4
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">Eid Leaves</h3>
                </div>
                <span className="text-xs text-slate-500">Religious Eid Entitlements</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {eidLeaves.map((lt) => {
                  const balObj = employeeBalances[lt.leaveTypeId];
                  const existingRemaining = balObj ? balObj.remaining : 0;
                  const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
                  const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
                  const remainingAfterAlloc = !selectedEmployee ? '—' : Math.max(0, existingRemaining - assignedNumber);

                  return (
                    <div key={lt.leaveTypeId} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold text-slate-900 truncate">{lt.leaveTypeName}</span>
                      </div>

                      {/* 1. READ-ONLY / DISABLED EXISTING BALANCE */}
                      <div className="flex items-center gap-1.5">
                        <label className="text-[10px] text-slate-500 whitespace-nowrap">Bal:</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={!selectedEmployee ? '—' : (balObj ? `${balObj.remaining}` : '0')}
                          className="w-full px-1.5 py-0.5 bg-slate-200/70 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-700 text-right cursor-not-allowed select-none"
                        />
                      </div>

                      {/* 2. ONLY ACTIVE / EDITABLE ASSIGN LEAVE INPUT */}
                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200">
                        <label className="text-[10px] font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
                        <input
                          type="number"
                          min={0}
                          max={existingRemaining}
                          value={currentAlloc === 0 ? '' : currentAlloc}
                          placeholder="0"
                          disabled={!selectedEmployee || existingRemaining <= 0}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                              return;
                            }
                            let val = parseInt(raw, 10);
                            if (isNaN(val) || val < 0) val = 0;
                            if (val > existingRemaining) {
                              val = existingRemaining;
                            }
                            setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: val });
                          }}
                          className="w-full px-1.5 py-0.5 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-40 disabled:bg-slate-100"
                        />
                      </div>

                      {/* 3. AUTOMATIC BALANCE CALCULATION & USED */}
                      <div className="flex justify-between items-center text-[10px] text-slate-600">
                        <span>Used: {balObj ? balObj.used : 0}</span>
                        <span className="font-semibold text-slate-700">
                          Rem: <strong className={remainingAfterAlloc !== '—' && Number(remainingAfterAlloc) > 0 ? 'text-emerald-700 font-mono' : 'text-slate-500 font-mono'}>{remainingAfterAlloc}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Remarks & Submission Summary Footer */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col md:flex-row items-center justify-between gap-4 shadow-sm">
            <div className="w-full md:w-1/2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Leave Remarks (Optional)</label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Reason, destination address or emergency contact note..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-4 w-full md:w-auto justify-end">
              <div className="text-right">
                <span className="text-xs text-slate-500 block">Total Combined Leave Days</span>
                <span className="text-xl font-mono font-bold text-blue-600">{totalAssignedDays} Days</span>
              </div>

              <button
                type="button"
                disabled={!selectedEmployee || totalAssignedDays <= 0}
                onClick={handleConfirmAssignLeave}
                className="px-6 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
              >
                Review & Confirm Leave
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* SUBMODULE 2: ACTIVE LEAVES */}
      {/* ============================================================= */}
      {activeTab === 'active_leaves' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-600" />
                  Active & Scheduled Leaves
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                    {activeLeavesList.length} Active
                  </span>
                </h2>
                <p className="text-xs text-slate-500">
                  Employees currently on leave or scheduled for future dates. Perform one-click Extension or Duty Return.
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Active</span>
                </button>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / ID</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={activeSearchTerm}
                    onChange={(e) => setActiveSearchTerm(e.target.value)}
                    placeholder="Search by ID, Name..."
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
                <select
                  value={activeFarmFilter}
                  disabled={!isPM}
                  onChange={(e) => setActiveFarmFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
                >
                  {isPM && <option value="ALL">All GP Farms</option>}
                  {farms.map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Active Leaves Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider">
                      <th className="px-3.5 py-3 font-semibold">Leave ID</th>
                      <th className="px-3 py-3 font-semibold">Employee</th>
                      <th className="px-3 py-3 font-semibold">Farm</th>
                      <th className="px-3 py-3 font-semibold">Start Date</th>
                      <th className="px-3 py-3 font-semibold">Expected Return</th>
                      <th className="px-3 py-3 font-semibold text-right">Days</th>
                      <th className="px-3 py-3 font-semibold">Status</th>
                      <th className="px-3 py-3 font-semibold">Allocated Breakdown</th>
                      <th className="px-3.5 py-3 font-semibold text-right">Quick Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    {activeLeavesList.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-10 text-center text-slate-400">
                          No active or scheduled leaves currently registered.
                        </td>
                      </tr>
                    ) : (
                      activeLeavesList.map((rec) => (
                        <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                                {rec.leaveId}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => handleCopyHistoryLeaveId(rec.leaveId, e)}
                                title={`Copy Leave ID ${rec.leaveId}`}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                                  historyCopiedId === rec.leaveId
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200'
                                }`}
                              >
                                {historyCopiedId === rec.leaveId ? (
                                  <>
                                    <Check className="w-3 h-3 text-white" />
                                    <span className="text-[10px]">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span className="text-[10px]">Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{rec.employeeName}</div>
                            <div className="text-[10px] text-slate-400 font-mono">{rec.employeeId} · {rec.designation}</div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{rec.farmId}</td>
                          <td className="px-3 py-2.5 font-mono whitespace-nowrap">{rec.leaveStartDate}</td>
                          <td className="px-3 py-2.5 font-mono font-bold text-emerald-700 whitespace-nowrap">
                            {rec.expectedReturnDate}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                            {rec.totalLeaveDays} d
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                rec.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-blue-50 text-blue-700 border border-blue-200'
                              }`}
                            >
                              {rec.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 min-w-[220px]">
                            {(() => {
                              const linkedExts = allExtensions.filter((e) => e.leaveId === rec.leaveId);
                              const extAllocations: { leaveTypeName: string; days: number }[] = [];
                              for (const ext of linkedExts) {
                                const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
                                for (const elt of list) {
                                  if (elt.days > 0) {
                                    extAllocations.push({
                                      leaveTypeName: elt.leaveTypeName || elt.leaveTypeId,
                                      days: elt.days,
                                    });
                                  }
                                }
                              }

                              return (
                                <div className="space-y-1 text-xs">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Assigned:</span>
                                    {rec.selectedLeaveTypes?.map((s, idx) => (
                                      <span key={idx} className="px-1.5 py-0.5 bg-blue-50/80 border border-blue-200 rounded text-[10px] text-blue-900 font-semibold">
                                        {s.leaveTypeName}: {s.days}d
                                      </span>
                                    ))}
                                  </div>
                                  {extAllocations.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">Extended:</span>
                                      {extAllocations.map((elt, idx) => (
                                        <span key={idx} className="px-1.5 py-0.5 bg-amber-50 border border-amber-200 rounded text-[10px] text-amber-900 font-semibold">
                                          {elt.leaveTypeName}: +{elt.days}d
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setExtendSearchLeaveId(rec.leaveId);
                                setActiveTab('extend');
                              }}
                              className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold transition cursor-pointer"
                            >
                              Extend
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setClosureSearchLeaveId(rec.leaveId);
                                setActiveTab('closure');
                              }}
                              className="px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold transition cursor-pointer"
                            >
                              Return
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedDetailsRecord(rec)}
                              className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition cursor-pointer"
                              title="View Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* SUBMODULE 3: LEAVE HISTORY */}
      {/* ============================================================= */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <History className="w-4 h-4 text-blue-600" />
                  Leave History & Archival Records
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                    {historyLeavesList.length} total
                  </span>
                </h2>
                <p className="text-xs text-slate-500">
                  Historical archive of all past and completed leave applications across all GP farms.
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print History</span>
                </button>
              </div>
            </div>

            {/* History Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / ID</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearchTerm}
                    onChange={(e) => setHistorySearchTerm(e.target.value)}
                    placeholder="Search by ID, Name, Leave ID..."
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
                <select
                  value={historyFarmFilter}
                  disabled={!isPM}
                  onChange={(e) => setHistoryFarmFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
                >
                  {isPM && <option value="ALL">All GP Farms</option>}
                  {farms.map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Returned">Returned / Closed</option>
                  <option value="Active">Active</option>
                  <option value="Scheduled">Scheduled</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={historyDateFrom}
                  onChange={(e) => setHistoryDateFrom(e.target.value)}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>

            {/* History Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider">
                      <th className="px-3.5 py-3 font-semibold">Leave ID</th>
                      <th className="px-3 py-3 font-semibold">Employee</th>
                      <th className="px-3 py-3 font-semibold">Farm</th>
                      <th className="px-3 py-3 font-semibold">Duration</th>
                      <th className="px-3 py-3 font-semibold text-right">Total Days</th>
                      <th className="px-3 py-3 font-semibold">Status</th>
                      <th className="px-3 py-3 font-semibold">Assigned By</th>
                      <th className="px-3.5 py-3 font-semibold text-center">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    {historyLeavesList.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-slate-400">
                          No leave history records found.
                        </td>
                      </tr>
                    ) : (
                      historyLeavesList.map((rec) => (
                        <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                                {rec.leaveId}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => handleCopyHistoryLeaveId(rec.leaveId, e)}
                                title={`Copy Leave ID ${rec.leaveId}`}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                                  historyCopiedId === rec.leaveId
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200'
                                }`}
                              >
                                {historyCopiedId === rec.leaveId ? (
                                  <>
                                    <Check className="w-3 h-3 text-white" />
                                    <span className="text-[10px]">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span className="text-[10px]">Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className="font-bold text-slate-900">{rec.employeeName}</span> ({rec.employeeId})
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{rec.farmId}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {rec.leaveStartDate} → {rec.expectedReturnDate}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                            {rec.totalLeaveDays} d
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                                rec.status === 'Returned'
                                  ? 'bg-slate-100 text-slate-700 border border-slate-300'
                                  : rec.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-blue-50 text-blue-700 border border-blue-200'
                              }`}
                            >
                              {rec.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 text-[11px] whitespace-nowrap">
                            {rec.createdBy || 'Staff'}
                          </td>
                          <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedDetailsRecord(rec)}
                              className="p-1 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-600 transition cursor-pointer"
                              title="View Record Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* TOOLS: LEAVE CLOSURE / RETURN */}
      {/* ============================================================= */}
      {activeTab === 'closure' && (
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-emerald-600" />
              Process Leave Closure / Employee Return
            </h2>
            <p className="text-xs text-slate-500">
              One return record per Leave ID. System calculates On Time, Early (restores unused quota), or Late (logs overdue days without extra deduction).
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                value={closureSearchLeaveId}
                onChange={(e) => setClosureSearchLeaveId(e.target.value)}
                placeholder="Enter Leave ID (e.g. LV-2026-000125)..."
                className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleSearchClosureLeave}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer transition shadow-sm"
              >
                Search Leave ID
              </button>
            </div>

            {targetClosureRecord && (
              <div className="space-y-4 pt-4 border-t border-slate-200">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-slate-500">Leave ID:</span>
                    <p className="font-mono font-bold text-blue-600">{targetClosureRecord.leaveId}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Employee:</span>
                    <p className="font-semibold text-slate-900">{targetClosureRecord.employeeName} ({targetClosureRecord.employeeId})</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Farm:</span>
                    <p className="text-slate-800">{targetClosureRecord.farmId}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Start Date:</span>
                    <p className="text-slate-800">{targetClosureRecord.leaveStartDate}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Expected Return:</span>
                    <p className="text-emerald-600 font-bold">{targetClosureRecord.expectedReturnDate}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Total Leave Days:</span>
                    <p className="text-slate-800">{targetClosureRecord.totalLeaveDays} Days</p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Actual Return Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={actualReturnDate}
                    onChange={(e) => setActualReturnDate(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Closure Remarks</label>
                  <input
                    type="text"
                    value={closureRemarks}
                    onChange={(e) => setClosureRemarks(e.target.value)}
                    placeholder="Duty resumed successfully, remarks..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setTargetClosureRecord(null)}
                    className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmLeaveClosure}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer transition"
                  >
                    Confirm Return & Close Leave
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* TOOLS: EXTEND LEAVE */}
      {/* ============================================================= */}
      {activeTab === 'extend' && (
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              Extend Leave Record
            </h2>
            <p className="text-xs text-slate-500">
              Multiple extensions allowed. Revalidates leave quota balance and recalculates Expected Return Date.
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                value={extendSearchLeaveId}
                onChange={(e) => setExtendSearchLeaveId(e.target.value)}
                placeholder="Enter Leave ID to Extend (e.g. LV-2026-000125)..."
                className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleSearchExtendLeave}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer transition shadow-sm"
              >
                Find Leave ID
              </button>
            </div>

            {targetExtendRecord && (
              <div className="space-y-4 pt-4 border-t border-slate-200">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-slate-500">Leave ID:</span>
                    <p className="font-mono font-bold text-blue-600">{targetExtendRecord.leaveId}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Employee:</span>
                    <p className="font-semibold text-slate-900">{targetExtendRecord.employeeName}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Current Expected Return:</span>
                    <p className="text-amber-600 font-bold">{targetExtendRecord.expectedReturnDate}</p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Allocate Extension Leave Types & Check Live Balance
                  </h4>
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50 p-2">
                    {leaveTypes.map((lt) => {
                      const bal = employeeBalances[lt.leaveTypeId];
                      const days = extendDaysAllocated[lt.leaveTypeId] || 0;
                      const isUnlimited = lt.quotaType === 'Unlimited';
                      const remaining = bal ? bal.remaining : 0;

                      return (
                        <div key={lt.leaveTypeId} className="p-2 flex items-center justify-between text-xs">
                          <div>
                            <span className="font-semibold text-slate-900">{lt.leaveTypeName}</span>
                            <span className="text-[10px] text-slate-500 ml-2">Rem: {isUnlimited ? '∞' : remaining}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="text-[10px] text-slate-500">Ext Days:</label>
                            <input
                              type="number"
                              min={0}
                              max={isUnlimited ? 365 : remaining}
                              value={days === 0 ? '' : days}
                              placeholder="0"
                              onChange={(e) => {
                                const val = Math.max(0, parseInt(e.target.value) || 0);
                                setExtendDaysAllocated({ ...extendDaysAllocated, [lt.leaveTypeId]: val });
                              }}
                              className="w-16 px-2 py-0.5 bg-white border border-slate-300 rounded-lg text-xs text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <span>Extension Days: <strong className="text-amber-600 font-mono">+{totalExtensionDays} Days</strong></span>
                  <span>New Expected Return: <strong className="text-emerald-600 font-mono">{newExpectedReturnDate}</strong></span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Extension Remarks</label>
                  <input
                    type="text"
                    value={extendRemarks}
                    onChange={(e) => setExtendRemarks(e.target.value)}
                    placeholder="Medical extension, family emergency, travel delay..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setTargetExtendRecord(null)}
                    className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={totalExtensionDays <= 0}
                    onClick={handleConfirmExtendLeave}
                    className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer transition"
                  >
                    Confirm Leave Extension
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* TOOLS: LIVE LEAVE BALANCE LOOKUP */}
      {/* ============================================================= */}
      {activeTab === 'balance' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600" />
              Live Employee Leave Balance Query
            </h2>

            <div className="max-w-md">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Select Employee</label>
              <select
                value={balanceSearchEmpId}
                onChange={async (e) => {
                  const empId = e.target.value;
                  setBalanceSearchEmpId(empId);
                  const emp = employees.find((x) => x.employeeId === empId);
                  setBalanceEmpData(emp || null);
                  if (empId) {
                    const snap = await getDocs(
                      query(collection(db, 'LeaveBalances'), where('employeeId', '==', empId))
                    );
                    setLiveBalancesList(snap.docs.map((d) => d.data() as LeaveBalance));
                  } else {
                    setLiveBalancesList([]);
                  }
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="">-- Choose Employee --</option>
                {employees.map((emp) => (
                  <option key={emp.employeeId} value={emp.employeeId}>
                    {emp.employeeId} - {emp.employeeName} ({emp.farm})
                  </option>
                ))}
              </select>
            </div>

            {balanceEmpData && (
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <span className="text-slate-900 font-bold">{balanceEmpData.employeeName}</span> ({balanceEmpData.employeeId})
                  </div>
                  <div className="text-slate-700">Farm: {balanceEmpData.farm}</div>
                  <div>Status: <span className="font-semibold text-emerald-600">{balanceEmpData.employeeStatus}</span></div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {leaveTypes.map((lt) => {
                    const bal = liveBalancesList.find((b) => b.leaveTypeId === lt.leaveTypeId);
                    const isUnlimited = lt.quotaType === 'Unlimited';
                    return (
                      <div key={lt.leaveTypeId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-bold text-slate-900">{lt.leaveTypeName}</span>
                          <span className="text-[10px] text-slate-500">{lt.category}</span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] pt-1 border-t border-slate-100">
                          <span className="text-slate-500">Total: {isUnlimited ? '∞' : bal?.totalQuota ?? lt.totalQuota}</span>
                          <span className="text-amber-600 font-medium">Used: {bal?.used ?? 0}</span>
                          <span className="font-bold text-emerald-600">Rem: {isUnlimited ? '∞' : bal?.remaining ?? lt.totalQuota}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* TOOLS: DELETE LEAVE (SAFE DELETION & QUOTA RESTORATION) */}
      {/* ============================================================= */}
      {activeTab === 'delete' && (
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
            <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Delete Leave Record</h2>
                <p className="text-xs text-slate-500">
                  Search, inspect, and permanently delete a leave record. System automatically restores deducted leave days back to the employee's balance.
                </p>
              </div>
            </div>

            {/* Direct Leave ID Search */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={deleteSearchLeaveId}
                  onChange={(e) => setDeleteSearchLeaveId(e.target.value)}
                  placeholder="Enter Leave ID (e.g. LV-2026-000125) or select from directory below..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={handleSearchDeleteLeave}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer transition shadow-sm flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Leave ID</span>
              </button>
            </div>

            {/* Selected Target Record Details */}
            {targetDeleteRecord && (() => {
              // Calculate breakdown for preview UI
              const restorationMap: Record<string, { leaveTypeId: string; leaveTypeName: string; totalDays: number }> = {};
              if (targetDeleteRecord.selectedLeaveTypes) {
                for (const slt of targetDeleteRecord.selectedLeaveTypes) {
                  if (slt.days > 0) {
                    restorationMap[slt.leaveTypeId] = {
                      leaveTypeId: slt.leaveTypeId,
                      leaveTypeName: slt.leaveTypeName || slt.leaveTypeId,
                      totalDays: (restorationMap[slt.leaveTypeId]?.totalDays || 0) + slt.days,
                    };
                  }
                }
              }
              for (const ext of targetDeleteExtensions) {
                const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
                for (const elt of list) {
                  if (elt.days > 0) {
                    restorationMap[elt.leaveTypeId] = {
                      leaveTypeId: elt.leaveTypeId,
                      leaveTypeName: elt.leaveTypeName || elt.leaveTypeId,
                      totalDays: (restorationMap[elt.leaveTypeId]?.totalDays || 0) + elt.days,
                    };
                  }
                }
              }

              const restoredItems = Object.values(restorationMap);
              const totalDaysSum = restoredItems.reduce((acc, x) => acc + x.totalDays, 0);

              return (
                <div className="p-5 bg-rose-50/60 border border-rose-200 rounded-2xl space-y-4 animate-fadeIn">
                  <div className="flex items-center justify-between pb-3 border-b border-rose-200">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-rose-700 bg-rose-100 px-2.5 py-1 rounded-lg border border-rose-200">
                        {targetDeleteRecord.leaveId}
                      </span>
                      <span className="text-xs font-bold text-slate-900">{targetDeleteRecord.employeeName}</span>
                      <span className="text-[11px] text-slate-500">({targetDeleteRecord.employeeId})</span>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                        targetDeleteRecord.status === 'Active'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : targetDeleteRecord.status === 'Overdue'
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}
                    >
                      {targetDeleteRecord.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Assigned Farm:</span>
                      <span className="font-semibold text-slate-800">{targetDeleteRecord.farmId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Designation:</span>
                      <span className="font-semibold text-slate-800">{targetDeleteRecord.designation}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Start Date:</span>
                      <span className="font-mono text-slate-800">{targetDeleteRecord.leaveStartDate}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Expected Return:</span>
                      <span className="font-mono text-emerald-700 font-bold">{targetDeleteRecord.expectedReturnDate}</span>
                    </div>
                  </div>

                  {/* Original Allocations */}
                  <div>
                    <span className="text-xs font-bold text-slate-800 block mb-1">Original Leave Allocations:</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {targetDeleteRecord.selectedLeaveTypes?.map((slt, idx) => (
                        <div key={idx} className="p-2 bg-white border border-slate-200 rounded-xl flex justify-between items-center text-xs">
                          <span className="font-medium text-slate-800">{slt.leaveTypeName}</span>
                          <span className="font-mono font-bold text-blue-700">{slt.days} Days</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Extension Allocations (if any exist) */}
                  {targetDeleteExtensions.length > 0 && (
                    <div className="space-y-2">
                      <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                        <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                        Linked Extensions ({targetDeleteExtensions.length}):
                      </span>
                      <div className="space-y-1.5">
                        {targetDeleteExtensions.map((ext, idx) => (
                          <div key={ext.extensionId || idx} className="p-2.5 bg-amber-50/80 border border-amber-200 rounded-xl text-xs space-y-1">
                            <div className="flex justify-between items-center font-semibold text-amber-900">
                              <span>Extension #{idx + 1} ({ext.extensionId})</span>
                              <span className="font-mono font-bold text-amber-700">+{ext.totalExtensionDays} Days</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-700 pt-1 border-t border-amber-200/60">
                              {(ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || []).map((elt: any, eIdx: number) => (
                                <span key={eIdx} className="bg-white px-2 py-0.5 rounded border border-amber-200 font-medium">
                                  {elt.leaveTypeName}: +{elt.days}d
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Combined Quota Restoration Summary */}
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <span className="text-xs font-bold text-emerald-900 block">
                      Total Balance Restoration Breakdown ({totalDaysSum} Total Days to Restore):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {restoredItems.map((item, idx) => (
                        <div key={idx} className="p-2 bg-white border border-emerald-200 rounded-lg flex justify-between items-center text-xs">
                          <span className="font-semibold text-slate-800">{item.leaveTypeName}</span>
                          <span className="font-mono font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            +{item.totalDays} Days
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {targetDeleteRecord.remarks && (
                    <p className="text-xs text-slate-600 bg-white p-2.5 rounded-xl border border-rose-100 italic">
                      "{targetDeleteRecord.remarks}"
                    </p>
                  )}

                  <div className="p-3 bg-rose-100/70 border border-rose-200 rounded-xl text-xs text-rose-950 font-medium space-y-1">
                    <p className="font-bold flex items-center gap-1 text-rose-800">
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      Permanent Deletion & Quota Restoration Warning
                    </p>
                    <p>
                      Are you sure you want to permanently delete leave record <strong>{targetDeleteRecord.leaveId}</strong>
                      {targetDeleteExtensions.length > 0 ? ` and its ${targetDeleteExtensions.length} linked extension(s)` : ''}?
                      The system will automatically restore {totalDaysSum} deducted quota days back to {targetDeleteRecord.employeeName}'s balance buckets.
                    </p>
                  </div>

                  <div className="flex justify-end gap-3 pt-2 border-t border-rose-200">
                    <button
                      type="button"
                      onClick={() => {
                        setTargetDeleteRecord(null);
                        setTargetDeleteExtensions([]);
                      }}
                      className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel Selection
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteLeave}
                      className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Confirm Permanent Deletion</span>
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Quick Directory Table of Recent Leave Records */}
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Select from Active & Recent Leave Records ({leaveRecords.length})
              </h3>
              <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px] sticky top-0">
                    <tr>
                      <th className="px-3 py-2.5">Leave ID</th>
                      <th className="px-3 py-2.5">Employee</th>
                      <th className="px-3 py-2.5">Farm</th>
                      <th className="px-3 py-2.5">Start Date</th>
                      <th className="px-3 py-2.5">Days</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {leaveRecords.map((rec) => (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        <td className="px-3 py-2 font-mono font-bold text-blue-600">{rec.leaveId}</td>
                        <td className="px-3 py-2 font-semibold text-slate-900">{rec.employeeName}</td>
                        <td className="px-3 py-2 text-slate-600">{rec.farmId}</td>
                        <td className="px-3 py-2 text-slate-600 font-mono">{rec.leaveStartDate}</td>
                        <td className="px-3 py-2 font-bold text-slate-800">{rec.totalLeaveDays}d</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            rec.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : rec.status === 'Overdue'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}>
                            {rec.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => selectRecordForDelete(rec)}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg font-semibold text-[11px] cursor-pointer transition"
                          >
                            Select for Deletion
                          </button>
                        </td>
                      </tr>
                    ))}
                    {leaveRecords.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                          No leave records found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* DETAILS RECORD MODAL */}
      {/* ============================================================= */}
      {selectedDetailsRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl max-w-xl w-full border border-slate-200 overflow-hidden my-8">
            <div className="bg-slate-900 p-5 text-white flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-blue-300 font-bold">{selectedDetailsRecord.leaveId}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyHistoryLeaveId(selectedDetailsRecord.leaveId)}
                    title={`Copy Leave ID ${selectedDetailsRecord.leaveId}`}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold transition cursor-pointer ${
                      historyCopiedId === selectedDetailsRecord.leaveId
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700'
                    }`}
                  >
                    {historyCopiedId === selectedDetailsRecord.leaveId ? (
                      <>
                        <Check className="w-2.5 h-2.5 text-white" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-2.5 h-2.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <h3 className="text-base font-bold text-white mt-0.5">{selectedDetailsRecord.employeeName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetailsRecord(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <span className="text-slate-500 block text-[10px]">Employee ID:</span>
                  <span className="font-mono font-bold text-slate-900">{selectedDetailsRecord.employeeId}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Farm:</span>
                  <span className="font-semibold text-slate-800">{selectedDetailsRecord.farmId}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Designation:</span>
                  <span className="font-semibold text-slate-800">{selectedDetailsRecord.designation}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Start Date:</span>
                  <span className="font-mono text-slate-800">{selectedDetailsRecord.leaveStartDate}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Expected Return:</span>
                  <span className="font-mono text-emerald-700 font-bold">{selectedDetailsRecord.expectedReturnDate}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Total Days:</span>
                  <span className="font-mono font-bold text-blue-700">{selectedDetailsRecord.totalLeaveDays} Days</span>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-2">Leave Types Breakdown (Assigned & Extended)</h4>
                <LeaveBreakdownTable
                  selectedLeaveTypes={selectedDetailsRecord.selectedLeaveTypes}
                  extensions={allExtensions.filter((e) => e.leaveId === selectedDetailsRecord.leaveId)}
                  leaveTypes={leaveTypes}
                  employeeBalances={allBalances.filter((b) => b.employeeId === selectedDetailsRecord.employeeId)}
                />
              </div>

              {selectedDetailsRecord.remarks && (
                <div>
                  <span className="text-slate-500 block text-[10px]">Remarks:</span>
                  <p className="p-2 bg-slate-50 rounded-lg border border-slate-200 text-slate-700 italic">
                    "{selectedDetailsRecord.remarks}"
                  </p>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedDetailsRecord(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Floating Toast Notification for Leave History Copy */}
      {historyCopiedId && (
        <div className="fixed bottom-6 right-6 z-60 bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-semibold animate-bounce border border-slate-700">
          <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
            <Check className="w-3 h-3" />
          </div>
          <span>
            Leave ID <strong className="font-mono text-emerald-300">{historyCopiedId}</strong> Copied
          </span>
        </div>
      )}
    </div>
  );
};
