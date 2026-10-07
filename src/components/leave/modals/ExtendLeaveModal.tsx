import React, { useState, useEffect } from 'react';
import { doc, getDoc, getDocs, query, collection, where, writeBatch } from 'firebase/firestore';
import { db } from '../../../firebase';
import { useAuth } from '../../../context/AuthContext';
import { CombinedLeaveTransaction, LeaveBalance, LeaveExtension, LeaveRecord, LeaveType, Employee } from '../../../types';
import { getFinancialYearFromDate, calculateEmployeeMonthlyOffTokens } from '../../../utils/leaveCalculations';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { checkLeaveServiceEligibility } from '../../../utils/serviceCalculator';
import { formatDate } from '../../../utils/dateUtils';
import { removeUndefinedFields } from '../../../utils/formUtils';
import { Clock, X, AlertCircle, Sparkles, CheckCircle2 } from 'lucide-react';

interface ExtendLeaveModalProps {
  record: LeaveRecord | CombinedLeaveTransaction | null;
  leaveTypes: LeaveType[];
  employees?: Employee[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const ExtendLeaveModal: React.FC<ExtendLeaveModalProps> = ({
  record,
  leaveTypes,
  employees,
  onClose,
  onSuccess,
}) => {
  const { userProfile } = useAuth();
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [employeeData, setEmployeeData] = useState<Employee | null>(null);
  const [extendAllocations, setExtendAllocations] = useState<{ [ltId: string]: number }>({});
  const [extendRemarks, setExtendRemarks] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!record) return;
    setExtendAllocations({});
    setExtendRemarks('');
    setError(null);

    // Fetch fresh employee balances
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

  const totalExtensionDays = Object.values(extendAllocations).reduce((sum, d) => sum + (d || 0), 0);

  const calculateReturn = (baseDateStr: string, days: number): string => {
    if (!baseDateStr || days <= 0) return baseDateStr;
    const d = new Date(baseDateStr);
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  };

  const newExpectedReturnDate = calculateReturn(record.expectedReturnDate, totalExtensionDays);

  const handleConfirmExtend = async () => {
    setError(null);
    if (totalExtensionDays <= 0) {
      setError('Please allocate at least 1 day for extension.');
      return;
    }

    // Check service eligibility and quota balances
    for (const [ltId, days] of Object.entries(extendAllocations)) {
      if (days > 0) {
        const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
        if (lt) {
          const emp = employeeData || employees?.find((e) => e.employeeId === record.employeeId);
          if (emp) {
            const serviceRes = checkLeaveServiceEligibility(emp, lt, record.expectedReturnDate);
            if (!serviceRes.eligible) {
              setError(
                `Eligibility Block: Employee is not eligible for extension on "${lt.leaveTypeName}". Minimum service required is ${serviceRes.requiredDays} days, but employee currently has ${serviceRes.currentServiceDays} day${serviceRes.currentServiceDays === 1 ? '' : 's'} (Joining Date: ${emp.joiningDate || 'N/A'}).`
              );
              return;
            }
          }
        }

        const bal = employeeBalances[ltId];
        const remaining = bal ? bal.remaining : 0;
        if (lt?.quotaType !== 'Unlimited' && days > remaining) {
          setError(`Insufficient quota for ${lt?.leaveTypeName || ltId}. Available: ${remaining}, Requested: ${days}.`);
          return;
        }
      }
    }

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const extensionId = `EXT-${Date.now()}`;
      const batch = writeBatch(db);

      const extensionLeaveTypesList = Object.entries(extendAllocations)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          let consumedTokens: string[] | undefined;
          if (ltId === MONTHLY_OFF_LEAVE_TYPE_ID) {
            const fyId = getFinancialYearFromDate(record.leaveStartDate);
            const moSchedule = calculateEmployeeMonthlyOffTokens({
              employee: { employeeId: record.employeeId, employeeName: record.employeeName },
              financialYearId: fyId,
              leaveRecords: [],
              minimumServiceDays: lt?.minimumServiceDays ?? 1,
            });
            consumedTokens = moSchedule.availableTokens.slice(0, days);
          }
          const extItem: any = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
          };
          if (consumedTokens && consumedTokens.length > 0) {
            extItem.consumedEntitlements = consumedTokens;
          }
          return extItem;
        });

      // 1. Create LeaveExtension doc
      const extRef = doc(db, 'LeaveExtensions', extensionId);
      const extData: LeaveExtension = {
        extensionId,
        leaveId: record.leaveId,
        employeeId: record.employeeId,
        employeeName: record.employeeName,
        extensionStartDate: record.expectedReturnDate,
        extensionLeaveTypes: extensionLeaveTypesList,
        extensionDays: totalExtensionDays,
        totalExtensionDays: totalExtensionDays,
        previousExpectedReturnDate: record.expectedReturnDate,
        newExpectedReturnDate,
        extensionRemarks: extendRemarks || '',
        createdBy: userProfile?.fullName || 'Staff',
        createdDate: now,
      };
      batch.set(extRef, removeUndefinedFields(extData));

      // 2. Update LeaveRecord
      const leaveRef = doc(db, 'LeaveRecords', record.leaveId);
      batch.update(
        leaveRef,
        removeUndefinedFields({
          expectedReturnDate: newExpectedReturnDate,
          totalLeaveDays: record.totalLeaveDays + totalExtensionDays,
        })
      );

      // 3. Deduct Quotas
      const fyId = getFinancialYearFromDate(record.leaveStartDate);

      for (const [ltId, days] of Object.entries(extendAllocations)) {
        if (days > 0) {
          const bal = employeeBalances[ltId];
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const balRef = doc(db, 'LeaveBalances', `${record.employeeId}_${ltId}`);

          const prevUsed = bal ? bal.used : 0;
          const prevTotal = bal ? bal.totalQuota : 0;
          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited ? 999999 : prevTotal - newUsed;

          batch.set(
            balRef,
            removeUndefinedFields({
              employeeId: record.employeeId,
              leaveTypeId: ltId,
              totalQuota: isUnlimited ? 999999 : prevTotal,
              used: newUsed,
              remaining: newRemaining,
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
              used: newUsed,
              remaining: newRemaining,
              lastUpdated: now,
              lastUpdatedBy: userProfile?.fullName || 'Staff',
            }),
            { merge: true }
          );
        }
      }

      // 4. Update Combined Leave Transaction
      const txnRef = doc(db, 'LeavesTransactions', record.leaveId);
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
        removeUndefinedFields({
          leaveEndDate: newExpectedReturnDate,
          expectedReturnDate: newExpectedReturnDate,
          totalLeaveDays: record.totalLeaveDays + totalExtensionDays,
          status: 'Extended',
          extensionDetails: currentExt,
        }),
        { merge: true }
      );

      await batch.commit();
      onSuccess(`Leave ${record.leaveId} extended successfully by ${totalExtensionDays} days! New return date: ${newExpectedReturnDate}.`);
      onClose();
    } catch (err: any) {
      console.error('Error extending leave:', err);
      setError('Failed to extend leave: ' + (err.message || ''));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden my-8">
        <div className="bg-amber-600 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-700 flex items-center justify-center font-bold text-white shadow-sm">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-amber-100 font-medium">Row Operation</span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-amber-900/60 text-amber-100 border border-amber-500/40">
                  {record.leaveId}
                </span>
              </div>
              <h3 className="text-base font-bold text-white mt-0.5">
                Extend Leave for {record.employeeName} ({record.employeeId})
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-amber-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Current Status Info */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block text-[10px]">Current Total Days</span>
              <span className="font-mono font-bold text-slate-800">{record.totalLeaveDays} Days</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">Current Return Date</span>
              <span className="font-mono font-bold text-slate-800">{formatDate(record.expectedReturnDate)}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">New Expected Return</span>
              <span className="font-mono font-bold text-emerald-700">{formatDate(newExpectedReturnDate)}</span>
            </div>
          </div>

          {/* Leave Type Allocation Inputs */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Select Extension Leave Types & Days
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
              {leaveTypes.map((lt) => {
                const bal = employeeBalances[lt.leaveTypeId];
                const isUnlimited = lt.quotaType === 'Unlimited';
                const remaining = isUnlimited ? 999999 : (bal ? bal.remaining : 0);
                const currentVal = extendAllocations[lt.leaveTypeId] || '';

                return (
                  <div key={lt.leaveTypeId} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-semibold text-slate-900 truncate">{lt.leaveTypeName}</span>
                      <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                        {isUnlimited ? 'Unlimited' : `Bal: ${remaining}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="text-[10px] font-medium text-slate-500">Days:</label>
                      <input
                        type="number"
                        min={0}
                        max={isUnlimited ? 365 : remaining}
                        value={currentVal}
                        placeholder="0"
                        disabled={!isUnlimited && remaining <= 0}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setExtendAllocations({ ...extendAllocations, [lt.leaveTypeId]: 0 });
                            return;
                          }
                          let val = parseInt(raw, 10);
                          if (isNaN(val) || val < 0) val = 0;
                          if (!isUnlimited && val > remaining) val = remaining;
                          setExtendAllocations({ ...extendAllocations, [lt.leaveTypeId]: val });
                        }}
                        className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs text-right font-mono font-bold text-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Remarks */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Extension Reason / Remarks (Optional)
            </label>
            <input
              type="text"
              value={extendRemarks}
              onChange={(e) => setExtendRemarks(e.target.value)}
              placeholder="e.g. Medical follow-up, family emergency extension..."
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs">
            <span className="text-slate-500 block">Total Extension</span>
            <span className="font-mono font-bold text-amber-700 text-sm">+{totalExtensionDays} Days</span>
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
              disabled={loading || totalExtensionDays <= 0}
              onClick={handleConfirmExtend}
              className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              {loading ? 'Extending...' : 'Confirm Extension'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
