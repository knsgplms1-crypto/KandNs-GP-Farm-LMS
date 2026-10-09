import React, { useState, useEffect } from 'react';
import { doc, getDocs, query, collection, where, writeBatch, getDoc } from 'firebase/firestore';
import { db } from '../../../firebase';
import { useAuth } from '../../../context/AuthContext';
import { CombinedLeaveTransaction, LeaveBalance, LeaveRecord, LeaveType, ReliefStatus, SanctionStatus, Employee, EmployeeQuota, LeaveExtension, LeaveClosure } from '../../../types';
import { getFinancialYearFromDate, syncAuthoritativeFirestoreLeaveData } from '../../../utils/leaveCalculations';
import { checkLeaveServiceEligibility } from '../../../utils/serviceCalculator';
import { calculateEmployeeMonthlyOffTokens } from '../../../utils/monthlyOffUtils';
import { calculateEmployeeGazettedEntitlements, isGazettedCategory } from '../../../utils/gazettedLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { formatDate } from '../../../utils/dateUtils';
import { DateInput } from '../../common/DateInput';
import { removeUndefinedFields } from '../../../utils/formUtils';
import { withExponentialBackoff } from '../../../utils/firestoreUtils';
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
  const [editingAllocations, setEditingAllocations] = useState<Record<string, string>>({});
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

    const targetEmployee = employeeData || employees?.find((e) => e.employeeId === record.employeeId);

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
          if (targetEmployee) {
            const serviceRes = checkLeaveServiceEligibility(targetEmployee, lt, leaveStartDate);
            if (!serviceRes.eligible) {
              setError(
                `Eligibility Block: Employee is not eligible for "${lt.leaveTypeName}". Minimum service required is ${serviceRes.requiredDays} days, but employee currently has ${serviceRes.currentServiceDays} day${serviceRes.currentServiceDays === 1 ? '' : 's'} (Joining Date: ${formatDate(targetEmployee.joiningDate) || 'N/A'}).`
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
      const fyId = getFinancialYearFromDate(leaveStartDate);

      const empRecordsSnap = await getDocs(
        query(collection(db, 'LeaveRecords'), where('employeeId', '==', record.employeeId))
      );
      const empExtensionsSnap = await getDocs(
        query(collection(db, 'LeaveExtensions'), where('employeeId', '==', record.employeeId))
      );
      const empClosuresSnap = await getDocs(
        query(collection(db, 'LeaveClosures'), where('employeeId', '==', record.employeeId))
      );

      const existingRecordsList = empRecordsSnap.docs.map((d) => d.data() as LeaveRecord);
      const existingExtensionsList = empExtensionsSnap.docs.map((d) => d.data() as LeaveExtension);
      const existingClosuresList = empClosuresSnap.docs.map((d) => d.data() as LeaveClosure);

      const qSnap = await getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', record.employeeId),
          where('financialYearId', '==', fyId)
        )
      );
      const employeeQuotas = qSnap.docs.map((d) => d.data() as EmployeeQuota);

      const cfSnap = await getDocs(
        query(
          collection(db, 'CarryForwardRecords'),
          where('employeeId', '==', record.employeeId),
          where('newFinancialYearId', '==', fyId),
          where('status', '==', 'Completed')
        )
      );
      const employeeCFRecords = cfSnap.docs.map((d) => d.data() as any);

      // 1. Build updated selectedLeaveTypes with robust token preservation and orphan prevention
      const updatedList = Object.entries(allocations)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const existingItem = existingList.find((item) => item.leaveTypeId === ltId);
          let consumedTokens = existingItem?.consumedEntitlements ? [...existingItem.consumedEntitlements] : [];

          if (consumedTokens.length > days) {
            // Trim excess tokens via LIFO, releasing them back to the employee's available pool
            consumedTokens = consumedTokens.slice(0, days);
          } else if (consumedTokens.length < days) {
            const needed = days - consumedTokens.length;
            if (ltId === MONTHLY_OFF_LEAVE_TYPE_ID) {
              const moSchedule = calculateEmployeeMonthlyOffTokens({
                employee: { employeeId: record.employeeId, employeeName: record.employeeName },
                financialYearId: fyId,
                leaveRecords: existingRecordsList,
                extensions: existingExtensionsList,
                closures: existingClosuresList,
                minimumServiceDays: lt?.minimumServiceDays ?? 1,
                excludeLeaveId: record.leaveId,
              });
              const heldSet = new Set(consumedTokens);
              const extraTokens = moSchedule.availableTokens.filter((t) => !heldSet.has(t)).slice(0, needed);
              if (extraTokens.length < needed) {
                throw new Error(`Insufficient Monthly Off entitlement tokens available to increase allocation to ${days} day(s). Available: ${consumedTokens.length + extraTokens.length}.`);
              }
              consumedTokens.push(...extraTokens);
            } else if (lt && isGazettedCategory(lt)) {
              const gazSchedule = calculateEmployeeGazettedEntitlements({
                employee: { employeeId: record.employeeId, employeeName: record.employeeName, joiningDate: targetEmployee?.joiningDate },
                financialYearId: fyId,
                gazettedLeaveTypes: [lt],
                leaveRecords: existingRecordsList,
                extensions: existingExtensionsList,
                closures: existingClosuresList,
                carryForwardRecords: employeeCFRecords,
                employeeQuotas,
                excludeLeaveId: record.leaveId,
              });
              const heldSet = new Set(consumedTokens);
              const extraTokens = gazSchedule.availableTokens
                .filter((t) => t.includes(ltId) && !heldSet.has(t))
                .slice(0, needed);
              if (extraTokens.length < needed) {
                throw new Error(`Insufficient Gazetted Holiday entitlement tokens available for "${lt.leaveTypeName}". Requested: ${days}, Available: ${consumedTokens.length + extraTokens.length}.`);
              }
              consumedTokens.push(...extraTokens);
            }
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

      const editedRecord: LeaveRecord = {
        ...record,
        leaveStartDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: updatedList,
        remarks: remarks || '',
      } as any;

      const freshRecords = empRecordsSnap.docs
        .map((d) => d.data() as LeaveRecord)
        .map((r) => r.leaveId === record.leaveId ? editedRecord : r);

      const balSnap = await getDocs(
        query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))
      );
      const employeeBalancesSnap = balSnap.docs.map((d) => d.data() as LeaveBalance);

      const holidaySnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      const holidayEvents = holidaySnap.docs.map((d) => d.data()) as any;

      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: record.employeeId,
        financialYearId: fyId,
        leaveRecords: freshRecords,
        extensions: empExtensionsSnap.docs.map((d) => d.data() as LeaveExtension),
        closures: empClosuresSnap.docs.map((d) => d.data() as LeaveClosure),
        leaveTypes,
        holidayEvents,
        quotas: employeeQuotas,
        userName: userProfile?.fullName || 'Staff',
        balances: employeeBalancesSnap,
      });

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

      await withExponentialBackoff(() => batch.commit());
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
                        type="text"
                        inputMode="numeric"
                        value={editingAllocations[lt.leaveTypeId] !== undefined ? editingAllocations[lt.leaveTypeId] : (allocations[lt.leaveTypeId] !== undefined && allocations[lt.leaveTypeId] !== 0 ? String(allocations[lt.leaveTypeId]) : '')}
                        placeholder="0"
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9]/g, '');
                          let cleaned = raw;
                          if (raw.length > 1 && raw.startsWith('0')) {
                            cleaned = raw.replace(/^0+/, '');
                          }
                          setEditingAllocations({ ...editingAllocations, [lt.leaveTypeId]: cleaned });
                          
                          const parsed = parseInt(cleaned, 10) || 0;
                          const clamped = Math.min(availablePool, parsed);
                          setAllocations({ ...allocations, [lt.leaveTypeId]: clamped });
                        }}
                        onBlur={() => {
                          setEditingAllocations((prev) => {
                            const copy = { ...prev };
                            delete copy[lt.leaveTypeId];
                            return copy;
                          });
                          if (allocations[lt.leaveTypeId] === undefined) {
                            setAllocations({ ...allocations, [lt.leaveTypeId]: 0 });
                          }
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
