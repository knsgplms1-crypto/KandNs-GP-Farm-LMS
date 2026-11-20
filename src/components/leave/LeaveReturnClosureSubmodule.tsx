import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  hasSubModulePermission,
  hasAllFarmsAccess,
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../../utils/permissionUtils';
import { resolveEmployeeDocId } from '../../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../../utils/dashboardCache';
import {
  Employee,
  Farm,
  LeaveClosure,
  LeaveExtension,
  LeaveRecord,
  LeaveType,
} from '../../types';
import {
  getFinancialYearFromDate,
  syncAuthoritativeFirestoreLeaveData,
  getAuthoritativeLeaveStatus,
} from '../../utils/leaveCalculations';
import { getGazettedEntitlementToken, isGazettedCategory } from '../../utils/gazettedLeaveUtils';
import { formatDate } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';
import {
  CheckSquare,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Clock,
  User,
  Building2,
  Calendar,
  AlertTriangle,
  History,
  Check,
  X,
  FileCheck,
  ArrowLeft,
  Loader2,
} from 'lucide-react';

interface LeaveReturnClosureSubmoduleProps {
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures: LeaveClosure[];
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  isPM: boolean;
  userFarmId: string;
  onSuccess: (msg: string) => void;
  onCancel?: () => void;
  preselectedLeaveId?: string;
  sourceTab?: 'transactions' | 'active_leaves' | null;
}

export const LeaveReturnClosureSubmodule: React.FC<LeaveReturnClosureSubmoduleProps> = ({
  leaveRecords,
  allExtensions,
  allClosures,
  employees,
  farms,
  leaveTypes,
  isPM,
  userFarmId,
  onSuccess,
  onCancel,
  preselectedLeaveId,
  sourceTab,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const effectiveScope = userProfile ? getEffectiveFarmScopeIds(userProfile, selectedFarmId) : (isPM ? 'ALL' : (userFarmId ? [userFarmId] : []));
  const effectiveAllFarms = effectiveScope === 'ALL';
  const assignedFarmIds = effectiveScope === 'ALL' ? [] : effectiveScope;
  const defaultFarmFilter = effectiveAllFarms || assignedFarmIds.length !== 1 ? 'ALL' : assignedFarmIds[0];
  const accessibleFarms = useMemo(
    () => (userProfile ? filterByActiveFarmScope(getAccessibleFarms(userProfile, farms), userProfile, selectedFarmId, (f) => f.farmId) : farms),
    [userProfile, selectedFarmId, farms]
  );
  const canCloseLeaves =
    hasSubModulePermission(userProfile, 'leaves', 'leave_closure', 'close') ||
    hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'close') ||
    hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'close');

  // Search & filter for open eligible leaves
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(defaultFarmFilter);

  useEffect(() => {
    setFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);

  // Currently selected record for closure
  const [targetRecord, setTargetRecord] = useState<LeaveRecord | null>(null);
  const [actualReturnDate, setActualReturnDate] = useState<string>(
    new Date().toISOString().split('T')[0]
  );
  const [closureRemarks, setClosureRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preselectError, setPreselectError] = useState<string | null>(null);

  // Map of completed closures by leaveId
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c.leaveId) map.set(c.leaveId, c);
    });
    return map;
  }, [allClosures]);

  // If preselectedLeaveId is passed, select it immediately with strict eligibility & permission validation
  useEffect(() => {
    if (preselectedLeaveId) {
      setPreselectError(null);
      setError(null);
      const match = leaveRecords.find((r) => r.leaveId === preselectedLeaveId);
      if (!match) {
        setPreselectError(
          `Leave transaction "${preselectedLeaveId}" could not be loaded or was not found in authoritative records.`
        );
        setTargetRecord(null);
        return;
      }

      // Check permissions and farm access
      if (!canCloseLeaves) {
        setPreselectError('Access Denied: You do not have permission to process leave return closure.');
        setTargetRecord(null);
        return;
      }
      const ownerEmp = employees.find(
        (e) => (e.employeeId || '').trim().toLowerCase() === (match.employeeId || '').trim().toLowerCase()
      );
      const matchAccessible = userProfile
        ? isInActiveFarmScope(userProfile, selectedFarmId, match.farmId) ||
          Boolean(ownerEmp && isInActiveFarmScope(userProfile, selectedFarmId, ownerEmp.farm))
        : !(!isPM && userFarmId && match.farmId !== userFarmId && ownerEmp?.farm !== userFarmId);

      if (!matchAccessible) {
        setPreselectError(
          `Access Denied: You do not have permission to process leave return closure for Farm "${match.farmId}".`
        );
        setTargetRecord(null);
        return;
      }

      // Check closure eligibility
      const liveStatus = getAuthoritativeLeaveStatus(match, allClosures);
      const isAlreadyClosed =
        liveStatus === 'Returned' || liveStatus === 'Closed' || closureMap.has(match.leaveId);

      if (isAlreadyClosed) {
        setPreselectError(
          `Leave transaction "${match.leaveId}" has already been closed (${liveStatus}). It is not eligible for further return closure.`
        );
        setTargetRecord(null);
        return;
      }

      if (liveStatus === 'Cancelled') {
        setPreselectError(
          `Leave transaction "${match.leaveId}" has been Cancelled and is not eligible for return closure.`
        );
        setTargetRecord(null);
        return;
      }

      setTargetRecord(match);
      setActualReturnDate(new Date().toISOString().split('T')[0]);
    } else {
      setPreselectError(null);
    }
  }, [preselectedLeaveId, leaveRecords, allClosures, closureMap, userProfile, selectedFarmId, canCloseLeaves, isPM, userFarmId, employees]);

  // Open eligible leave records (Not yet Returned / Closed)
  const openEligibleLeaves = useMemo(() => {
    const empFarmMap = new Map<string, string>();
    employees.forEach((e) => {
      if (e.employeeId) empFarmMap.set(e.employeeId.trim().toLowerCase(), e.farm || '');
    });

    return leaveRecords.filter((rec) => {
      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
      // Only include records that have not been closed or cancelled
      if (liveStatus === 'Returned' || liveStatus === 'Closed' || liveStatus === 'Cancelled') {
        return false;
      }
      if (closureMap.has(rec.leaveId)) {
        return false;
      }

      // Farm scope (includes historical records of transferred employees currently assigned to active farm)
      const ownerFarm = empFarmMap.get((rec.employeeId || '').trim().toLowerCase()) || '';
      const inScope = userProfile
        ? isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId) ||
          Boolean(ownerFarm && isInActiveFarmScope(userProfile, selectedFarmId, ownerFarm))
        : !(!isPM && userFarmId && rec.farmId !== userFarmId && ownerFarm !== userFarmId);
      if (!inScope) {
        return false;
      }
      if (
        farmFilter !== 'ALL' &&
        rec.farmId !== farmFilter &&
        ownerFarm.toLowerCase() !== farmFilter.toLowerCase()
      ) {
        return false;
      }

      // Search term
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchId = rec.leaveId.toLowerCase().includes(q);
        const matchEmpId = rec.employeeId.toLowerCase().includes(q);
        const matchName = rec.employeeName.toLowerCase().includes(q);
        const matchDesig = rec.designation?.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchName && !matchDesig) {
          return false;
        }
      }

      return true;
    });
  }, [leaveRecords, allClosures, closureMap, userProfile, selectedFarmId, isPM, userFarmId, farmFilter, searchTerm]);

  const visibleCompletedClosures = useMemo(() => {
    const leaveMap = new Map(leaveRecords.map((r) => [r.leaveId, r]));
    return allClosures.filter((c) => {
      const resolvedFarm = c.farmId || leaveMap.get(c.leaveId)?.farmId;
      if (!resolvedFarm) {
        return leaveMap.has(c.leaveId) || hasAllFarmsAccess(userProfile);
      }
      return isInActiveFarmScope(userProfile, selectedFarmId, resolvedFarm);
    });
  }, [allClosures, leaveRecords, userProfile, selectedFarmId]);

  // Extensions for selected target record
  const targetExtensions = useMemo(() => {
    if (!targetRecord) return [];
    return allExtensions.filter((e) => e.leaveId === targetRecord.leaveId);
  }, [targetRecord, allExtensions]);

  // Total days including extensions for target record
  const targetTotalDays = useMemo(() => {
    if (!targetRecord) return 0;
    const extDays = targetExtensions.reduce(
      (sum, e) => sum + (e.extensionDays || e.totalExtensionDays || 0),
      0
    );
    return (targetRecord.totalLeaveDays || 0) + extDays;
  }, [targetRecord, targetExtensions]);

  // Expected return date considering extensions
  const effectiveExpectedReturn = useMemo(() => {
    if (!targetRecord) return '';
    if (targetExtensions.length > 0) {
      // Find latest extension's newExpectedReturnDate
      const latestExt = [...targetExtensions].sort((a, b) =>
        (b.newExpectedReturnDate || '').localeCompare(a.newExpectedReturnDate || '')
      )[0];
      if (latestExt?.newExpectedReturnDate) {
        return latestExt.newExpectedReturnDate;
      }
    }
    return targetRecord.expectedReturnDate;
  }, [targetRecord, targetExtensions]);

  // Scheduled end date (day before expected return)
  const scheduledEndDate = useMemo(() => {
    if (!effectiveExpectedReturn) return '';
    const d = new Date(effectiveExpectedReturn);
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  }, [effectiveExpectedReturn]);

  // Real-time Return Analysis
  const returnAnalysis = useMemo(() => {
    if (!targetRecord || !actualReturnDate || !effectiveExpectedReturn) {
      return {
        status: 'On Time' as 'On Time' | 'Early' | 'Late',
        displayStatus: 'On Time Return',
        diffDays: 0,
        unusedDaysRestored: 0,
        overdueDays: 0,
        actualUsedDays: targetTotalDays,
        isEarly: false,
      };
    }

    const dAct = new Date(actualReturnDate + 'T00:00:00Z');
    const dExp = new Date(effectiveExpectedReturn + 'T00:00:00Z');
    const diffTime = dAct.getTime() - dExp.getTime();
    const diffDays = Math.round(diffTime / (1000 * 3600 * 24));

    if (diffDays < 0) {
      const unused = Math.abs(diffDays);
      const actualUsed = Math.max(0, targetTotalDays - unused);
      return {
        status: 'Early' as const,
        displayStatus: 'Early Return',
        diffDays,
        unusedDaysRestored: unused,
        overdueDays: 0,
        actualUsedDays: actualUsed,
        isEarly: true,
      };
    } else if (diffDays > 0) {
      return {
        status: 'Late' as const,
        displayStatus: 'Late / Overdue Return',
        diffDays,
        unusedDaysRestored: 0,
        overdueDays: diffDays,
        actualUsedDays: targetTotalDays + diffDays,
        isEarly: false,
      };
    } else {
      return {
        status: 'On Time' as const,
        displayStatus: 'On Time Return',
        diffDays: 0,
        unusedDaysRestored: 0,
        overdueDays: 0,
        actualUsedDays: targetTotalDays,
        isEarly: false,
      };
    }
  }, [targetRecord, actualReturnDate, effectiveExpectedReturn, targetTotalDays]);

  // Confirm and commit closure
  const handleConfirmClosure = async () => {
    if (!targetRecord || !actualReturnDate || submitting) return;
    if (!canCloseLeaves) {
      setError('Permission denied: you do not have permission to process leave return closure.');
      return;
    }
    if (userProfile && !isInActiveFarmScope(userProfile, selectedFarmId, targetRecord.farmId)) {
      setError(`Access denied: you do not have farm-level access to close leave for Farm "${targetRecord.farmId}".`);
      return;
    }
    setError(null);
    setSubmitting(true);

    try {
      const now = new Date().toISOString();
      const returnId = `RET-${Date.now()}`;
      const targetFYId = getFinancialYearFromDate(targetRecord.leaveStartDate);

      // PERFORMANCE OPTIMIZATION:
      // Execute all authoritative database queries and dependency lookups in PARALLEL via Promise.all.
      // Replaces sequential network roundtrips with a single concurrent query batch.
      const matchedLocalEmp = employees.find((e) => e.employeeId === targetRecord.employeeId);
      const empDocId = await resolveEmployeeDocId(db, targetRecord.employeeId, matchedLocalEmp?.docId);
      const [
        checkDoc,
        empRecordsSnap,
        empExtensionsSnap,
        empClosuresSnap,
        ltSnap,
        qSnap,
        balSnap,
        holidaySnap,
        empDocSnap,
        setupDocSnap,
        cfSnap,
        encSnap,
      ] = await Promise.all([
        getDoc(doc(db, 'LeaveRecords', targetRecord.leaveId)),
        getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', targetRecord.employeeId))),
        getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', targetRecord.employeeId))),
        getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', targetRecord.employeeId))),
        getDocs(collection(db, 'LeaveTypes')),
        getDocs(
          query(
            collection(db, 'EmployeeQuotas'),
            where('employeeId', '==', targetRecord.employeeId),
            where('financialYearId', '==', targetFYId)
          )
        ),
        getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', targetRecord.employeeId))),
        getDocs(collection(db, 'GazettedHolidayEvents')),
        getDoc(doc(db, 'Employees', empDocId)),
        getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', targetRecord.employeeId))),
        getDocs(
          query(
            collection(db, 'CarryForwardRecords'),
            where('employeeId', '==', targetRecord.employeeId),
            where('newFinancialYearId', '==', targetFYId)
          )
        ),
        getDocs(query(collection(db, 'LeaveEncashments'), where('employeeId', '==', targetRecord.employeeId))),
      ]);

      // MANDATORY BACKEND AUTHORITATIVE VALIDATION BEFORE ANY WRITE
      if (!checkDoc.exists()) {
        throw new Error(`Authoritative leave record "${targetRecord.leaveId}" was not found in database.`);
      }

      const authRecord = checkDoc.data() as LeaveRecord;
      const currentStatus = String(authRecord.status || '');
      if (currentStatus === 'Returned' || currentStatus === 'Closed') {
        throw new Error('This leave record has already been closed.');
      }

      // Filter authoritative extensions for this record sorted latest first
      const empExtensions = empExtensionsSnap.docs.map((d) => d.data() as LeaveExtension);
      const extList = empExtensions
        .filter((e) => e.leaveId === targetRecord.leaveId)
        .sort((a, b) => (b.newExpectedReturnDate || b.createdDate || '').localeCompare(a.newExpectedReturnDate || a.createdDate || ''));

      let authExpectedReturn = authRecord.expectedReturnDate;
      if (extList.length > 0 && extList[0].newExpectedReturnDate) {
        authExpectedReturn = extList[0].newExpectedReturnDate;
      }

      // MANDATORY BACKEND EARLY RETURN REJECTION
      if (actualReturnDate < authExpectedReturn) {
        throw new Error(
          "EARLY RETURN NOT ALLOWED\n\nThe selected Actual Return to Duty Date is earlier than the Expected Return Date.\n\nEarly Return Closure is not permitted because it may cause incorrect Leave Balance calculations.\n\nPlease delete this existing leave transaction and recreate it with the correct dates to ensure accurate leave balance calculations."
        );
      }

      const batch = writeBatch(db);

      // 1. Calculate restored tokens via LIFO if Early Return (Fallback for historical compatibility)
      const restoredEntitlementsList: string[] = [];
      if (returnAnalysis.unusedDaysRestored > 0) {
        let countToRestore = returnAnalysis.unusedDaysRestored;

        // 1a. Trim from extensions first
        for (const ext of extList) {
          if (countToRestore <= 0) break;
          const eTypes = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
          for (let i = eTypes.length - 1; i >= 0 && countToRestore > 0; i--) {
            const elt = eTypes[i];
            const restoreAmount = Math.min(elt.days, countToRestore);
            if (Array.isArray(elt.consumedEntitlements) && elt.consumedEntitlements.length > 0) {
              const tokens = elt.consumedEntitlements.slice(-restoreAmount);
              restoredEntitlementsList.push(...tokens);
            }
            countToRestore -= restoreAmount;
          }
        }

        // 1b. Trim from base record selectedLeaveTypes
        if (countToRestore > 0 && targetRecord.selectedLeaveTypes?.length > 0) {
          for (let i = targetRecord.selectedLeaveTypes.length - 1; i >= 0 && countToRestore > 0; i--) {
            const slt = targetRecord.selectedLeaveTypes[i];
            const restoreAmount = Math.min(slt.days, countToRestore);
            if (Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements.length > 0) {
              const tokens = slt.consumedEntitlements.slice(-restoreAmount);
              restoredEntitlementsList.push(...tokens);
            } else if (slt.days > 0 && isGazettedCategory((slt as any).category || slt.leaveTypeName)) {
              const defaultToken = getGazettedEntitlementToken(targetFYId, slt.leaveTypeId);
              restoredEntitlementsList.push(defaultToken);
            }
            countToRestore -= restoreAmount;
          }
        }
      }

      // 2. Write LeaveClosure document
      const closureRef = doc(db, 'LeaveClosures', returnId);
      const closureData: any = {
        returnId,
        leaveId: targetRecord.leaveId,
        employeeId: targetRecord.employeeId,
        employeeName: targetRecord.employeeName,
        farmId: targetRecord.farmId,
        designation: targetRecord.designation,
        leaveStartDate: targetRecord.leaveStartDate,
        expectedReturnDate: effectiveExpectedReturn,
        actualReturnDate,
        returnStatus: returnAnalysis.status,
        overdueDays: returnAnalysis.overdueDays,
        unusedDaysRestored: returnAnalysis.unusedDaysRestored,
        actualUsedDays: returnAnalysis.actualUsedDays,
        assignedLeaveDays: targetTotalDays,
        closedBy: userProfile?.fullName || 'Authorized Staff',
        closureDate: now,
        remarks: closureRemarks || '',
      };
      if (restoredEntitlementsList.length > 0) {
        closureData.restoredEntitlements = restoredEntitlementsList;
      }
      batch.set(closureRef, removeUndefinedFields(closureData));

      // 3. Update LeaveRecord document status to Returned
      const leaveRef = doc(db, 'LeaveRecords', targetRecord.leaveId);
      batch.update(
        leaveRef,
        removeUndefinedFields({
          status: 'Returned',
          actualReturnDate,
          closureId: returnId,
          lastUpdated: now,
        })
      );

      // 4. Fetch dependencies and synchronize authoritative leave balance & quota ledgers
      const activeLeaveTypes = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .filter((lt) => lt.status === 'Active');

      const updatedRecord: LeaveRecord = {
        ...targetRecord,
        status: 'Returned' as const,
        actualReturnDate,
      };

      const freshRecords = empRecordsSnap.docs
        .map((d) => d.data() as LeaveRecord)
        .map((r) => (r.leaveId === targetRecord.leaveId ? updatedRecord : r));

      const freshClosures = [
        ...empClosuresSnap.docs.map((d) => d.data() as LeaveClosure),
        closureData,
      ];

      // Recalculate employee's effective duty status using all relevant leave transactions
      const remainingActiveLeaves = freshRecords.filter((r) => {
        const liveSt = getAuthoritativeLeaveStatus(r, freshClosures);
        return (
          liveSt !== 'Returned' &&
          liveSt !== 'Closed' &&
          liveSt !== 'Cancelled' &&
          liveSt !== 'Rejected' &&
          !freshClosures.some((c) => c.leaveId === r.leaveId)
        );
      });

      const effectiveDutyStatus = remainingActiveLeaves.length > 0 ? 'On Leave' : 'Present on Duty';

      const empRef = doc(db, 'Employees', empDocId);
      batch.update(
        empRef,
        removeUndefinedFields({
          dutyStatus: effectiveDutyStatus,
          lastUpdated: now,
        })
      );

      const employeeQuotasList = qSnap.docs.map((d) => d.data() as any);
      const employeeBalancesSnap = balSnap.docs.map((d) => d.data() as any);
      const holidayEvents = holidaySnap.docs.map((d) => d.data()) as any;
      const targetEmployeeObj =
        employees.find((e) => e.employeeId === targetRecord.employeeId) ||
        (empDocSnap.exists() ? (empDocSnap.data() as Employee) : undefined);
      const matchingSetupDoc =
        setupDocSnap.docs.find((d) => d.id === `${targetRecord.employeeId}_${targetFYId}`) ||
        setupDocSnap.docs.find((d) => d.data()?.financialYearId === targetFYId);
      const employeeQuotaSetup = matchingSetupDoc ? matchingSetupDoc.data() : null;
      const employeeCarryForwards = cfSnap.docs.map((d) => d.data() as any);
      const employeeEncashments = encSnap.docs.map((d) => d.data() as any);

      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: targetRecord.employeeId,
        employee: targetEmployeeObj,
        farmId: targetEmployeeObj?.farm || authRecord.farmId || targetRecord.farmId,
        financialYearId: targetFYId,
        leaveRecords: freshRecords,
        extensions: empExtensions,
        closures: freshClosures,
        leaveTypes: activeLeaveTypes,
        holidayEvents,
        quotas: employeeQuotasList,
        userName: userProfile?.fullName || 'Staff',
        quotaSetup: employeeQuotaSetup,
        balances: employeeBalancesSnap,
        carryForwardRecords: employeeCarryForwards,
        encashmentRecords: employeeEncashments,
      });

      // 6. Update LeavesTransactions document
      const txnRef = doc(db, 'LeavesTransactions', targetRecord.leaveId);
      batch.set(
        txnRef,
        removeUndefinedFields({
          status: 'Returned',
          actualReturnDate,
          returnDetails: {
            returnId,
            actualReturnDate,
            returnStatus: returnAnalysis.status,
            restoredDays: returnAnalysis.unusedDaysRestored,
            overdueDays: returnAnalysis.overdueDays,
            remarks: closureRemarks,
            closedDate: now,
          },
        }),
        { merge: true }
      );

      // 7. Commit atomic batch operations
      await withExponentialBackoff(() => batch.commit());
      invalidateDashboardCache('leave-return-closure');

      onSuccess(
        `Leave ${targetRecord.leaveId} closed successfully! Return Status: ${returnAnalysis.status}. Duty status restored to Present/Active.`
      );
      setTargetRecord(null);
      setClosureRemarks('');
    } catch (err: any) {
      console.error('Error during leave closure:', err);
      setError(err.message || 'Failed to process return closure.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Container */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-blue-600" />
                Leave Return Closure
              </h2>
              {targetRecord && (
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                  {targetRecord.leaveId}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Confirm employee return to duty, validate actual return dates, reconcile balances, and restore unused leave tokens.
            </p>
          </div>

          {sourceTab === 'transactions' && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer shrink-0"
              title="Return to Leaves Transactions"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Leaves Transactions</span>
            </button>
          )}
        </div>

        {/* Preselect Ineligibility / Load Error Alert */}
        {preselectError && (
          <div className="p-5 bg-rose-50 border-2 border-rose-200 rounded-2xl space-y-3 animate-in fade-in">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-rose-900">Return Closure Unavailable</h4>
                <p className="text-xs text-rose-700 mt-1">{preselectError}</p>
              </div>
            </div>
            {onCancel && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPreselectError(null);
                    onCancel();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-xs"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Return to {sourceTab === 'transactions' ? 'Leaves Transactions' : 'Previous Module'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2.5 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-semibold">{error}</span>
          </div>
        )}

        {/* ========================================================================= */}
        {/* ACTIVE CLOSURE WORKFLOW PANEL (When a record is selected) */}
        {/* ========================================================================= */}
        {targetRecord ? (
          <div className="bg-gradient-to-br from-blue-50/70 via-white to-slate-50/70 border-2 border-blue-300 rounded-3xl p-6 shadow-sm space-y-6 relative animate-in fade-in">
            <div className="flex items-start justify-between gap-3 border-b border-blue-200/60 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-blue-600 text-white rounded-2xl shadow-xs">
                  <CheckSquare className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-extrabold text-slate-900">
                      Process Return for {targetRecord.employeeName}
                    </h3>
                    <span className="font-mono text-xs font-bold bg-blue-100 text-blue-900 px-2 py-0.5 rounded-md border border-blue-200">
                      {targetRecord.leaveId}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {targetRecord.employeeId} · {targetRecord.designation} · Farm {targetRecord.farmId}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setTargetRecord(null);
                  if (onCancel) onCancel();
                }}
                disabled={submitting}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title="Cancel selection"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Submitting Progress Indicator Banner */}
            {submitting && (
              <div className="p-4 bg-blue-50 border-2 border-blue-300 rounded-2xl flex items-center gap-3 text-xs text-blue-900 font-bold shadow-xs">
                <Loader2 className="w-5 h-5 text-blue-600 animate-spin shrink-0" />
                <div>
                  <p className="text-sm font-extrabold text-blue-950">Processing Return Closure...</p>
                  <p className="text-xs font-normal text-blue-700 mt-0.5">
                    Synchronizing authoritative leave records, duty status, and employee quotas...
                  </p>
                </div>
              </div>
            )}

            {/* Leave Details Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white/90 border border-blue-200/80 rounded-2xl p-4 text-xs font-mono">
              <div>
                <span className="text-[10px] text-slate-400 font-sans block uppercase font-bold">Start Date</span>
                <strong className="text-slate-900 text-sm mt-0.5 block">{formatDate(targetRecord.leaveStartDate)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-sans block uppercase font-bold">Scheduled End</span>
                <strong className="text-slate-700 text-sm mt-0.5 block">{formatDate(scheduledEndDate)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-blue-700 font-sans block uppercase font-bold">Expected Return</span>
                <strong className="text-blue-900 text-sm mt-0.5 block">{formatDate(effectiveExpectedReturn)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-sans block uppercase font-bold">Assigned Duration</span>
                <strong className="text-slate-900 text-sm mt-0.5 block">
                  {targetTotalDays} Days {targetExtensions.length > 0 ? `(Inc. ${targetExtensions.length} Ext)` : ''}
                </strong>
              </div>
            </div>

            {/* Return Date Input & Real-Time Status Calculation */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="space-y-3 bg-white border border-slate-200 rounded-2xl p-4">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Actual Return to Duty Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  value={actualReturnDate}
                  onChange={(e) => setActualReturnDate(e.target.value)}
                  disabled={submitting}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
                />

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Closure Remarks / Notes (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={closureRemarks}
                    onChange={(e) => setClosureRemarks(e.target.value)}
                    disabled={submitting}
                    placeholder="Duty resumed on time, transport delay, medical clearance..."
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-none disabled:bg-slate-100 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Dynamic Return Calculation Feedback */}
              <div className="space-y-3 bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-2">
                    Return Calculation & Reconciliation
                  </span>

                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                      <span className="text-slate-600">Calculated Return Status:</span>
                      <span
                        className={`font-mono font-bold px-2.5 py-0.5 rounded-full text-xs border ${
                          returnAnalysis.status === 'On Time'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : returnAnalysis.status === 'Early'
                            ? 'bg-rose-50 text-rose-800 border-rose-300'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}
                      >
                        {returnAnalysis.displayStatus}
                      </span>
                    </div>

                    <div className="flex justify-between items-center py-1 border-b border-slate-100 font-mono">
                      <span className="text-slate-600 font-sans">Actual Leave Days Consumed:</span>
                      <strong className="text-slate-900">{returnAnalysis.actualUsedDays} Days</strong>
                    </div>

                    {returnAnalysis.status === 'Early' && (
                      <div className="p-4 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-2 text-rose-900">
                        <div className="flex items-center gap-2 font-black text-xs text-rose-700 tracking-wide uppercase">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span>EARLY RETURN NOT ALLOWED</span>
                        </div>

                        <div className="text-xs space-y-1.5 text-rose-900 leading-relaxed font-medium">
                          <p className="font-bold">
                            The selected Actual Return to Duty Date is earlier than the Expected Return Date.
                          </p>
                          <p>
                            Early Return Closure is not permitted because it may cause incorrect Leave Balance calculations.
                          </p>
                          <p>
                            Please delete this existing leave transaction and recreate it with the correct dates to ensure accurate leave balance calculations.
                          </p>
                        </div>

                        <div className="pt-2 border-t border-rose-200 text-xs font-mono font-bold text-rose-800">
                          Days Returned Early: <span className="text-rose-900 font-extrabold">{returnAnalysis.unusedDaysRestored} Day(s)</span>
                        </div>
                      </div>
                    )}

                    {returnAnalysis.status === 'Late' && (
                      <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 space-y-1">
                        <div className="flex items-center gap-1 font-bold">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                          <span>Overdue Reporting Notice</span>
                        </div>
                        <p>
                          Employee returned <strong>{returnAnalysis.overdueDays} day(s)</strong> past the expected date.
                          The closure record will flag this overdue duration in historical audit reports.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTargetRecord(null);
                      if (onCancel) onCancel();
                    }}
                    disabled={submitting}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    onClick={handleConfirmClosure}
                    disabled={submitting || !actualReturnDate || returnAnalysis.status === 'Early'}
                    className="flex items-center gap-2 px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Processing Return Closure...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Confirm & Complete Return Closure</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* ========================================================================= */}
        {/* OPEN LEAVES PENDING RETURN CLOSURE TABLE */}
        {/* ========================================================================= */}
        {!preselectError && (!sourceTab || !targetRecord) && (
          <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/80 border border-slate-200/80 p-3.5 rounded-2xl">
            <div className="flex-1 max-w-sm">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Filter Open Records
              </label>
              <div className="relative">
                <input
                  type="text"
                  data-search-box="true"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by Employee, Leave ID..."
                  className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Farm Scope
              </label>
              <select
                value={farmFilter}
                disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
                onChange={(e) => setFarmFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
              >
                {(effectiveAllFarms || accessibleFarms.length > 1) && (
                  <option value="ALL">{effectiveAllFarms ? 'All GP Farms' : 'All Assigned Farms'}</option>
                )}
                {accessibleFarms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold">
                    <th className="px-3.5 py-3">Leave ID</th>
                    <th className="px-3 py-3">Staff Details</th>
                    <th className="px-3 py-3">Farm</th>
                    <th className="px-3 py-3">Start Date</th>
                    <th className="px-3 py-3">Expected Return</th>
                    <th className="px-3 py-3 text-right">Duration</th>
                    <th className="px-3 py-3">Live Status</th>
                    <th className="px-3.5 py-3 text-right">Process Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {openEligibleLeaves.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400 italic">
                        No active or open leave records currently pending return closure.
                      </td>
                    </tr>
                  ) : (
                    openEligibleLeaves.map((rec) => {
                      const linkedExts = allExtensions.filter((e) => e.leaveId === rec.leaveId);
                      const extDays = linkedExts.reduce(
                        (sum, e) => sum + (e.extensionDays || e.totalExtensionDays || 0),
                        0
                      );
                      const totalDays = (rec.totalLeaveDays || 0) + extDays;
                      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);

                      return (
                        <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span className="font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                              {rec.leaveId}
                            </span>
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-bold text-slate-900">{rec.employeeName}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {rec.employeeId} · {rec.designation}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                            {rec.farmId}
                          </td>

                          <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                            {formatDate(rec.leaveStartDate)}
                          </td>

                          <td className="px-3 py-2.5 font-mono font-bold text-emerald-700 whitespace-nowrap">
                            {formatDate(rec.expectedReturnDate)}
                          </td>

                          <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                            <div>{totalDays}d</div>
                            {extDays > 0 && (
                              <span className="text-[10px] text-amber-700 font-normal">
                                (+{extDays}d ext)
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                liveStatus === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : liveStatus === 'Overdue'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-blue-50 text-blue-700 border-blue-200'
                              }`}
                            >
                              {liveStatus}
                            </span>
                          </td>

                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setTargetRecord(rec);
                                setActualReturnDate(new Date().toISOString().split('T')[0]);
                                setError(null);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer shadow-2xs"
                            >
                              <CheckSquare className="w-3.5 h-3.5" />
                              <span>Process Return</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        )}

        {/* ========================================================================= */}
        {/* RECENTLY COMPLETED RETURN CLOSURES */}
        {/* ========================================================================= */}
        {!preselectError && (!sourceTab || !targetRecord) && visibleCompletedClosures.length > 0 && (
          <div className="space-y-3 pt-4 border-t border-slate-200">
            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500" />
              Recent Completed Return Closures ({visibleCompletedClosures.length})
            </h4>

            <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/50">
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-600 uppercase text-[10px] font-bold sticky top-0">
                    <tr>
                      <th className="px-3.5 py-2">Return ID</th>
                      <th className="px-3 py-2">Leave ID</th>
                      <th className="px-3 py-2">Staff</th>
                      <th className="px-3 py-2">Actual Return</th>
                      <th className="px-3 py-2">Return Status</th>
                      <th className="px-3 py-2">Restored Days</th>
                      <th className="px-3.5 py-2 text-right">Closed On</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700 font-mono">
                    {visibleCompletedClosures.slice(0, 10).map((c) => (
                      <tr key={c.returnId} className="hover:bg-white/80 transition">
                        <td className="px-3.5 py-2 font-bold text-slate-900">{c.returnId}</td>
                        <td className="px-3 py-2 text-blue-600 font-bold">{c.leaveId}</td>
                        <td className="px-3 py-2 font-sans font-medium text-slate-900">
                          {(c as any).employeeName || c.employeeId}
                        </td>
                        <td className="px-3 py-2">{formatDate(c.actualReturnDate)}</td>
                        <td className="px-3 py-2 font-sans">
                          <span
                            className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                              c.returnStatus === 'On Time'
                                ? 'bg-emerald-100 text-emerald-800'
                                : c.returnStatus === 'Early'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {c.returnStatus}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-emerald-700">
                          {c.unusedDaysRestored ? `+${c.unusedDaysRestored}d` : '—'}
                        </td>
                        <td className="px-3.5 py-2 text-right text-[10px] text-slate-500">
                          {formatDate(c.closureDate || c.actualReturnDate)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
