import React, { useState, useEffect } from 'react';
import { doc, getDoc, getDocs, query, collection, where, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { CombinedLeaveTransaction, LeaveBalance, LeaveClosure, LeaveRecord, LeaveType, EmployeeQuota, LeaveExtension } from '../../types';
import { getFinancialYearFromDate, syncAuthoritativeFirestoreLeaveData } from '../../utils/leaveCalculations';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import { formatDate } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';
import { CheckSquare, Search, AlertCircle, CheckCircle2, RotateCcw, Clock, User } from 'lucide-react';

interface LeaveClosureModuleProps {
  leaveRecords: LeaveRecord[];
  allClosures?: LeaveClosure[];
  isPM: boolean;
  userFarmId: string;
  onSuccess: (msg: string) => void;
  preselectedLeaveId?: string;
}

export const LeaveClosureModule: React.FC<LeaveClosureModuleProps> = ({
  leaveRecords,
  allClosures = [],
  isPM,
  userFarmId,
  onSuccess,
  preselectedLeaveId,
}) => {
  const { userProfile } = useAuth();
  const [searchId, setSearchId] = useState(preselectedLeaveId || '');
  const [targetRecord, setTargetRecord] = useState<LeaveRecord | null>(null);
  const [actualReturnDate, setActualReturnDate] = useState(new Date().toISOString().split('T')[0]);
  const [closureRemarks, setClosureRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedLeaveId) {
      setSearchId(preselectedLeaveId);
      handleSearch(preselectedLeaveId);
    }
  }, [preselectedLeaveId]);

  const handleSearch = async (overrideId?: string) => {
    const idToSearch = (overrideId || searchId).trim();
    setTargetRecord(null);
    setError(null);
    if (!idToSearch) return;

    try {
      const recDoc = await getDoc(doc(db, 'LeaveRecords', idToSearch));
      if (!recDoc.exists()) {
        setError(`Leave record "${idToSearch}" not found.`);
        return;
      }
      const rec = recDoc.data() as LeaveRecord;

      if (!isPM && userFarmId && rec.farmId !== userFarmId) {
        setError(`Access denied. Record belongs to farm ${rec.farmId}.`);
        return;
      }

      if (rec.status === 'Returned') {
        setError(`Leave ${rec.leaveId} is already returned and closed.`);
        return;
      }

      setTargetRecord(rec);
    } catch (err: any) {
      console.error('Error fetching record for closure:', err);
      setError('Error finding leave record: ' + (err.message || ''));
    }
  };

  // Calculate return status & days
  let returnStatus: 'On Time' | 'Early' | 'Late' = 'On Time';
  let overdueDays = 0;
  let unusedDaysRestored = 0;

  if (targetRecord && actualReturnDate) {
    const expDate = new Date(targetRecord.expectedReturnDate);
    const actDate = new Date(actualReturnDate);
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
  }

  const handleConfirmClosure = async () => {
    if (!targetRecord || !actualReturnDate) return;
    setError(null);
    setSubmitting(true);

    try {
      const now = new Date().toISOString();
      const returnId = `RET-${Date.now()}`;
      const batch = writeBatch(db);

      // 1. Calculate any restored Monthly Off and Gazetted Leave tokens (LIFO)
      const restoredEntitlementsList: string[] = [];
      if (unusedDaysRestored > 0 && targetRecord.selectedLeaveTypes?.length > 0) {
        let countToRestore = unusedDaysRestored;
        for (let i = targetRecord.selectedLeaveTypes.length - 1; i >= 0 && countToRestore > 0; i--) {
          const slt = targetRecord.selectedLeaveTypes[i];
          const restoreAmount = Math.min(slt.days, countToRestore);
          if (Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements.length > 0) {
            const tokens = slt.consumedEntitlements.slice(-restoreAmount);
            restoredEntitlementsList.push(...tokens);
          }
          countToRestore -= restoreAmount;
        }
      }

      // 1b. LeaveClosure doc
      const closureRef = doc(db, 'LeaveClosures', returnId);
      const closureData: any = {
        returnId,
        leaveId: targetRecord.leaveId,
        employeeId: targetRecord.employeeId,
        leaveStartDate: targetRecord.leaveStartDate,
        expectedReturnDate: targetRecord.expectedReturnDate,
        actualReturnDate,
        returnStatus,
        overdueDays,
        unusedDaysRestored,
        closedBy: userProfile?.fullName || 'Authorized Staff',
        closureDate: now,
        remarks: closureRemarks || '',
      };
      if (restoredEntitlementsList.length > 0) {
        closureData.restoredEntitlements = restoredEntitlementsList;
      }
      batch.set(closureRef, removeUndefinedFields(closureData));

      // 2. Update LeaveRecord
      const leaveRef = doc(db, 'LeaveRecords', targetRecord.leaveId);
      batch.update(
        leaveRef,
        removeUndefinedFields({
          status: 'Returned',
          actualReturnDate,
        })
      );

      // 3. Update Employee status
      const empRef = doc(db, 'Employees', targetRecord.employeeId);
      batch.update(
        empRef,
        removeUndefinedFields({
          employeeStatus: 'Present/Active',
          lastUpdated: now,
        })
      );

      // 4. Dynamically synchronize authoritative leave balances and quotas
      const fyId = getFinancialYearFromDate(targetRecord.leaveStartDate);

      // Fetch active leave types from Firestore
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const activeLeaveTypes = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .filter((lt) => lt.status === 'Active');

      const empRecordsSnap = await getDocs(
        query(collection(db, 'LeaveRecords'), where('employeeId', '==', targetRecord.employeeId))
      );
      const empExtensionsSnap = await getDocs(
        query(collection(db, 'LeaveExtensions'), where('employeeId', '==', targetRecord.employeeId))
      );
      const empClosuresSnap = await getDocs(
        query(collection(db, 'LeaveClosures'), where('employeeId', '==', targetRecord.employeeId))
      );

      const updatedRecord: LeaveRecord = {
        ...targetRecord,
        status: 'Returned',
        actualReturnDate,
      };

      const freshRecords = empRecordsSnap.docs
        .map((d) => d.data() as LeaveRecord)
        .map((r) => r.leaveId === targetRecord.leaveId ? updatedRecord : r);

      const freshClosures = [
        ...empClosuresSnap.docs.map((d) => d.data() as LeaveClosure),
        closureData,
      ];

      const qSnap = await getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', targetRecord.employeeId),
          where('financialYearId', '==', fyId)
        )
      );
      const employeeQuotas = qSnap.docs.map((d) => d.data() as EmployeeQuota);

      const balSnap = await getDocs(
        query(collection(db, 'LeaveBalances'), where('employeeId', '==', targetRecord.employeeId))
      );
      const employeeBalancesSnap = balSnap.docs.map((d) => d.data() as LeaveBalance);

      const holidaySnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      const holidayEvents = holidaySnap.docs.map((d) => d.data()) as any;

      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: targetRecord.employeeId,
        financialYearId: fyId,
        leaveRecords: freshRecords,
        extensions: empExtensionsSnap.docs.map((d) => d.data() as LeaveExtension),
        closures: freshClosures,
        leaveTypes: activeLeaveTypes,
        holidayEvents,
        quotas: employeeQuotas,
        userName: userProfile?.fullName || 'Staff',
        balances: employeeBalancesSnap,
      });

      // 5. Update LeavesTransactions
      const txnRef = doc(db, 'LeavesTransactions', targetRecord.leaveId);
      batch.set(
        txnRef,
        removeUndefinedFields({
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
        }),
        { merge: true }
      );

      await withExponentialBackoff(() => batch.commit());

      onSuccess(
        `Leave ${targetRecord.leaveId} closed successfully! Return Status: ${returnStatus}. Employee marked Present/Active.`
      );
      setTargetRecord(null);
      setSearchId('');
      setClosureRemarks('');
    } catch (err: any) {
      console.error('Error closing leave:', err);
      setError('Failed to close leave: ' + (err.message || ''));
    } finally {
      setSubmitting(false);
    }
  };

  // Open active leaves list for quick selection
  const openActiveLeaves = leaveRecords.filter(
    (r) => r.status !== 'Returned' && (r.status as string) !== 'Cancelled' && (isPM || !userFarmId || r.farmId === userFarmId)
  );

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-emerald-600" />
            Process Leave Closure / Employee Duty Return
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Record employee resumption of duty. System automatically calculates On Time, Early (restores unused quota), or Late (logs overdue days).
          </p>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Search / Select Bar */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              value={searchId}
              onChange={(e) => setSearchId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearch();
              }}
              placeholder="Enter Leave ID (e.g. LV-2026-000001)..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono"
            />
          </div>
          <button
            type="button"
            onClick={() => handleSearch()}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
          >
            Find Record
          </button>
        </div>

        {/* Quick select from open leaves */}
        {openActiveLeaves.length > 0 && !targetRecord && (
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
              Or Select From Currently Active Leaves ({openActiveLeaves.length}):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
              {openActiveLeaves.map((r) => (
                <button
                  key={r.leaveId}
                  type="button"
                  onClick={() => {
                    setSearchId(r.leaveId);
                    handleSearch(r.leaveId);
                  }}
                  className="p-2.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 bg-slate-50 text-left transition flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <span className="font-bold text-slate-900 text-xs block">{r.employeeName}</span>
                    <span className="text-[10px] text-slate-500 font-mono">{r.leaveId} · {r.farmId}</span>
                  </div>
                  <span className="text-[10px] font-mono font-bold text-emerald-700 bg-white px-2 py-0.5 rounded border border-slate-200">
                    Exp: {formatDate(r.expectedReturnDate)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Target Record Card & Form */}
        {targetRecord && (
          <div className="space-y-5 pt-4 border-t border-slate-200">
            {/* Record Summary */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block text-[10px]">Leave ID</span>
                <span className="font-mono font-bold text-blue-600">{targetRecord.leaveId}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Employee</span>
                <span className="font-bold text-slate-900">{targetRecord.employeeName} ({targetRecord.employeeId})</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Farm / Location</span>
                <span className="text-slate-800">{targetRecord.farmId}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px]">Expected Return</span>
                <span className="font-mono font-bold text-emerald-700">{formatDate(targetRecord.expectedReturnDate)}</span>
              </div>
            </div>

            {/* Input Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Actual Return Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  value={actualReturnDate}
                  onChange={(e) => setActualReturnDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              {/* Status Outcome Indicator */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-500 block">Calculated Outcome:</span>
                  <span
                    className={`text-xs font-bold ${
                      returnStatus === 'On Time'
                        ? 'text-emerald-700'
                        : returnStatus === 'Early'
                        ? 'text-blue-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {returnStatus} Return
                  </span>
                </div>

                <div className="text-right">
                  {returnStatus === 'Early' && (
                    <span className="text-[11px] font-bold text-emerald-700 font-mono">
                      +{unusedDaysRestored}d Restored to Quota
                    </span>
                  )}
                  {returnStatus === 'Late' && (
                    <span className="text-[11px] font-bold text-rose-700 font-mono">
                      +{overdueDays}d Overdue Logged
                    </span>
                  )}
                  {returnStatus === 'On Time' && (
                    <span className="text-[11px] font-bold text-emerald-700">0d Discrepancy</span>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Closure Remarks (Optional)
              </label>
              <input
                type="text"
                value={closureRemarks}
                onChange={(e) => setClosureRemarks(e.target.value)}
                placeholder="Duty resumed on time, remarks..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            {/* Buttons */}
            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setTargetRecord(null)}
                disabled={submitting}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || !actualReturnDate}
                onClick={handleConfirmClosure}
                className="flex items-center gap-1.5 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? 'Closing Leave...' : 'Confirm Return & Close Leave'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
