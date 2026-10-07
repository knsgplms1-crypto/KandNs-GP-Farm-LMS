import React, { useState, useEffect } from 'react';
import { doc, getDocs, query, collection, where, writeBatch, getDoc } from 'firebase/firestore';
import { db } from '../../../firebase';
import { useAuth } from '../../../context/AuthContext';
import { CombinedLeaveTransaction, LeaveBalance, LeaveRecord, LeaveType, ReliefStatus, SanctionStatus, Employee } from '../../../types';
import { getFinancialYearFromDate } from '../../../utils/leaveCalculations';
import { checkLeaveServiceEligibility } from '../../../utils/serviceCalculator';
import { formatDate } from '../../../utils/dateUtils';
import { DateInput } from '../../common/DateInput';
import { removeUndefinedFields } from '../../../utils/formUtils';
import { Edit3, X, AlertCircle, Save } from 'lucide-react';

interface EditLeaveModalProps {
  record: LeaveRecord | CombinedLeaveTransaction | null;
  leaveTypes: LeaveType[];
  employees?: Employee[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const EditLeaveModal: React.FC<EditLeaveModalProps> = ({
  record,
  leaveTypes,
  employees,
  onClose,
  onSuccess,
}) => {
  const { userProfile } = useAuth();
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [employeeData, setEmployeeData] = useState<Employee | null>(null);
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [reliefStatus, setReliefStatus] = useState<ReliefStatus>('Relief Arranged');
  const [sanctionStatus, setSanctionStatus] = useState<SanctionStatus>('Sanctioned');
  const [remarks, setRemarks] = useState('');
  const [allocations, setAllocations] = useState<{ [ltId: string]: number }>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!record) return;
    setLeaveStartDate(record.leaveStartDate || '');
    setReliefStatus((record.relief as ReliefStatus) || 'Relief Arranged');
    setSanctionStatus((record.sanctioned as SanctionStatus) || 'Sanctioned');
    setRemarks(record.remarks || '');
    setError(null);

    // Initial allocations map
    const initialAlloc: { [ltId: string]: number } = {};
    const existingList =
      'selectedLeaveTypes' in record && record.selectedLeaveTypes
        ? record.selectedLeaveTypes
        : 'leaveTypes' in record && record.leaveTypes
        ? record.leaveTypes
        : [];

    existingList.forEach((item) => {
      initialAlloc[item.leaveTypeId] = item.days || 0;
    });
    setAllocations(initialAlloc);

    // Fetch fresh balances
    getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))).then((snap) => {
      const map: { [ltId: string]: LeaveBalance } = {};
      snap.docs.forEach((d) => {
        const bal = d.data() as LeaveBalance;
        map[bal.leaveTypeId] = bal;
      });
      setEmployeeBalances(map);
    });

    // Resolve employee data for service eligibility checks
    const foundEmp = employees?.find((e) => e.employeeId === record.employeeId);
    if (foundEmp) {
      setEmployeeData(foundEmp);
    } else {
      getDoc(doc(db, 'Employees', record.employeeId)).then((snap) => {
        if (snap.exists()) {
          setEmployeeData(snap.data() as Employee);
        }
      }).catch(() => {});
    }
  }, [record, employees]);

  if (!record) return null;

  const totalAssignedDays = Object.values(allocations).reduce((sum, d) => sum + (d || 0), 0);

  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);

  const handleSaveEdit = async () => {
    setError(null);
    if (!leaveStartDate) {
      setError('Please select a leave start date.');
      return;
    }
    if (totalAssignedDays <= 0) {
      setError('Please allocate at least 1 leave day across leave types.');
      return;
    }

    // Determine original days for each leave type in this record
    const originalAlloc: { [ltId: string]: number } = {};
    const existingList =
      'selectedLeaveTypes' in record && record.selectedLeaveTypes
        ? record.selectedLeaveTypes
        : 'leaveTypes' in record && record.leaveTypes
        ? record.leaveTypes
        : [];
    existingList.forEach((item) => {
      originalAlloc[item.leaveTypeId] = item.days || 0;
    });

    // Check balances and Minimum Service Days for any positive delta
    for (const [ltId, newDays] of Object.entries(allocations)) {
      const oldDays = originalAlloc[ltId] || 0;
      const delta = newDays - oldDays;
      if (delta > 0) {
        const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
        if (lt) {
          // Verify service tenure eligibility if newly assigning or expanding leave type
          const emp = employeeData || employees?.find((e) => e.employeeId === record.employeeId);
          if (emp) {
            const serviceRes = checkLeaveServiceEligibility(emp, lt, leaveStartDate);
            if (!serviceRes.eligible) {
              setError(
                `Eligibility Block: Employee is not eligible for "${lt.leaveTypeName}". Minimum service required is ${serviceRes.requiredDays} days, but employee currently has ${serviceRes.currentServiceDays} day${serviceRes.currentServiceDays === 1 ? '' : 's'} (Joining Date: ${formatDate(emp.joiningDate) || 'N/A'}).`
              );
              return;
            }
          }
        }

        const bal = employeeBalances[ltId];
        const remaining = bal ? bal.remaining : 0;
        if (lt?.quotaType !== 'Unlimited' && delta > remaining) {
          setError(
            `Insufficient quota for ${lt?.leaveTypeName || ltId}. Extra needed: ${delta}, Available: ${remaining}.`
          );
          return;
        }
      }
    }

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      // 1. Build updated selectedLeaveTypes
      const updatedList = Object.entries(allocations)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const existingItem = existingList.find((item) => item.leaveTypeId === ltId);
          let consumedTokens = existingItem?.consumedEntitlements;
          if (consumedTokens && consumedTokens.length > days) {
            consumedTokens = consumedTokens.slice(0, days);
          }
          const itemObj: any = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
          };
          if (consumedTokens && consumedTokens.length > 0) {
            itemObj.consumedEntitlements = consumedTokens;
          }
          return itemObj;
        });

      // 2. Adjust LeaveBalances and EmployeeQuotas according to delta
      const fyId = getFinancialYearFromDate(leaveStartDate);
      const allTouchedLtIds = new Set([...Object.keys(allocations), ...Object.keys(originalAlloc)]);
      for (const ltId of allTouchedLtIds) {
        const oldDays = originalAlloc[ltId] || 0;
        const newDays = allocations[ltId] || 0;
        const delta = newDays - oldDays;

        if (delta !== 0) {
          const bal = employeeBalances[ltId];
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const balRef = doc(db, 'LeaveBalances', `${record.employeeId}_${ltId}`);

          const prevUsed = bal ? bal.used : 0;
          const prevTotal = bal ? bal.totalQuota : 0;
          const updatedUsed = Math.max(0, prevUsed + delta);
          const updatedRemaining = isUnlimited ? 999999 : Math.max(0, prevTotal - updatedUsed);

          batch.set(
            balRef,
            removeUndefinedFields({
              employeeId: record.employeeId,
              leaveTypeId: ltId,
              totalQuota: isUnlimited ? 999999 : prevTotal,
              used: updatedUsed,
              remaining: updatedRemaining,
            }),
            { merge: true }
          );

          // Also update EmployeeQuotas
          const quotaDocId = `${record.employeeId}_${fyId}_${ltId}`;
          const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
          batch.set(
            quotaRef,
            removeUndefinedFields({
              id: quotaDocId,
              employeeId: record.employeeId,
              financialYearId: fyId,
              leaveTypeId: ltId,
              used: updatedUsed,
              remaining: updatedRemaining,
              lastUpdated: now,
              lastUpdatedBy: userProfile?.fullName || 'Staff',
            }),
            { merge: true }
          );
        }
      }

      // 3. Update LeaveRecord
      const leaveRef = doc(db, 'LeaveRecords', record.leaveId);
      batch.update(
        leaveRef,
        removeUndefinedFields({
          leaveStartDate,
          expectedReturnDate,
          totalLeaveDays: totalAssignedDays,
          selectedLeaveTypes: updatedList,
          relief: reliefStatus,
          sanctioned: sanctionStatus,
          remarks: remarks || '',
          lastUpdated: now,
          lastUpdatedBy: userProfile?.fullName || 'Staff',
        })
      );

      // 4. Update LeavesTransactions
      const txnRef = doc(db, 'LeavesTransactions', record.leaveId);
      batch.set(
        txnRef,
        removeUndefinedFields({
          leaveStartDate,
          leaveEndDate: expectedReturnDate,
          expectedReturnDate,
          totalLeaveDays: totalAssignedDays,
          leaveTypes: updatedList.map((u) => ({
            leaveTypeId: u.leaveTypeId,
            leaveTypeName: u.leaveTypeName,
            days: u.days,
            previousBalance: '—',
            deductedDays: u.days,
            remainingBalance: '—',
          })),
          relief: reliefStatus,
          sanctioned: sanctionStatus,
          remarks: remarks || '',
        }),
        { merge: true }
      );

      await batch.commit();
      onSuccess(`Leave ${record.leaveId} updated successfully! New Total Days: ${totalAssignedDays}d.`);
      onClose();
    } catch (err: any) {
      console.error('Error updating leave:', err);
      setError('Failed to update leave: ' + (err.message || ''));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-8">
        {/* Header */}
        <div className="bg-blue-600 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-700 flex items-center justify-center font-bold text-white shadow-sm">
              <Edit3 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-blue-100 font-medium">Row Operation</span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-900/60 text-blue-100 border border-blue-400/40">
                  {record.leaveId}
                </span>
              </div>
              <h3 className="text-base font-bold text-white mt-0.5">
                Edit Leave Record · {record.employeeName} ({record.employeeId})
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-blue-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Basic Parameters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Start Date <span className="text-rose-500">*</span>
              </label>
              <DateInput
                required
                value={leaveStartDate}
                onChange={(e) => setLeaveStartDate(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Relief Status</label>
              <select
                value={reliefStatus}
                onChange={(e) => setReliefStatus(e.target.value as ReliefStatus)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Relief Arranged">Relief Arranged</option>
                <option value="Relief Required">Relief Required</option>
                <option value="Relief Not Required">Relief Not Required</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sanction Status</label>
              <select
                value={sanctionStatus}
                onChange={(e) => setSanctionStatus(e.target.value as SanctionStatus)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Sanctioned">Sanctioned</option>
                <option value="Pending">Pending</option>
                <option value="Rejected">Rejected</option>
              </select>
            </div>
          </div>

          {/* Leave Type Days Allocation */}
          <div>
            <div className="flex justify-between items-center mb-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Leave Allocations Breakdown
              </label>
              <span className="text-xs font-bold text-blue-600 font-mono">
                Total: {totalAssignedDays}d (Expected Return: {formatDate(expectedReturnDate)})
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
              {leaveTypes.map((lt) => {
                const bal = employeeBalances[lt.leaveTypeId];
                const isUnlimited = lt.quotaType === 'Unlimited';
                // Original allocated days in this transaction
                const originalInTxn =
                  'selectedLeaveTypes' in record && record.selectedLeaveTypes
                    ? record.selectedLeaveTypes.find((s) => s.leaveTypeId === lt.leaveTypeId)?.days || 0
                    : 'leaveTypes' in record && record.leaveTypes
                    ? record.leaveTypes.find((s) => s.leaveTypeId === lt.leaveTypeId)?.days || 0
                    : 0;

                const availablePool = isUnlimited ? 999999 : (bal ? bal.remaining : 0) + originalInTxn;
                const currentVal = allocations[lt.leaveTypeId] || '';

                return (
                  <div key={lt.leaveTypeId} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-slate-900 truncate">{lt.leaveTypeName}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {isUnlimited ? 'Unlimited' : `Max: ${availablePool}d`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <label className="text-[10px] font-medium text-slate-500">Days:</label>
                      <input
                        type="number"
                        min={0}
                        max={isUnlimited ? 365 : availablePool}
                        value={currentVal}
                        placeholder="0"
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setAllocations({ ...allocations, [lt.leaveTypeId]: 0 });
                            return;
                          }
                          let val = parseInt(raw, 10);
                          if (isNaN(val) || val < 0) val = 0;
                          if (!isUnlimited && val > availablePool) val = availablePool;
                          setAllocations({ ...allocations, [lt.leaveTypeId]: val });
                        }}
                        className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Remarks */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Update note or reason..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs">
            <span className="text-slate-500 block">Recalculated Duration</span>
            <span className="font-mono font-bold text-blue-600 text-sm">{totalAssignedDays} Days</span>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={loading || totalAssignedDays <= 0}
              onClick={handleSaveEdit}
              className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{loading ? 'Saving Changes...' : 'Save & Update Leave'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
