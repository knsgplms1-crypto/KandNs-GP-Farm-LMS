import React, { useState } from 'react';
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
} from 'lucide-react';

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
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Pending' | 'Completed'>('ALL');
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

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
        const prevRevised = prevQuota ? prevQuota.revisedQuota : (lt.maximumQuota ?? lt.totalQuota ?? 37);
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
        };
      });
    });

  // Filtered items
  const filteredItems = eligibleItems.filter((item) => {
    if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase().trim();
      const matchId = item.employee.employeeId.toLowerCase().includes(term);
      const matchName = item.employee.employeeName.toLowerCase().includes(term);
      if (!matchId && !matchName) return false;
    }
    return true;
  });

  // Confirm single carry forward transfer
  const handleConfirmSingleCF = async (item: typeof eligibleItems[0], customAmount?: number) => {
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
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

      const standardNewQuota = item.leaveType.maximumQuota ?? item.leaveType.totalQuota ?? 37;
      const targetOriginal = targetQ ? targetQ.originalQuota : standardNewQuota;
      const targetAdjustments = targetQ ? targetQ.adjustments : 0;
      const targetRevised = targetOriginal + targetAdjustments;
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

  // Bulk process all pending carry forwards
  const handleBulkProcessAllPending = async () => {
    if (isGuest) return;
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

        const standardNewQuota = item.leaveType.maximumQuota ?? item.leaveType.totalQuota ?? 37;
        const targetOriginal = targetQ ? targetQ.originalQuota : standardNewQuota;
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
                disabled={saving}
                onClick={handleBulkProcessAllPending}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-60"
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
              <option value="Pending">Pending Confirmation</option>
              <option value="Completed">Completed / Processed</option>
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

      {/* Carry Forward Data Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700 uppercase tracking-wider">
          <span>Carry Forward Records ({filteredItems.length})</span>
          <span className="text-[11px] font-normal text-slate-500 lowercase">
            transfer from {sourceFYId} to {targetFYIdState}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
              <tr>
                <th className="px-4 py-3 font-bold">Employee</th>
                <th className="px-3 py-3 font-bold">Farm</th>
                <th className="px-3 py-3 font-bold">Leave Type</th>
                <th className="px-3 py-3 text-right font-bold">Closing Balance</th>
                <th className="px-3 py-3 text-right font-bold">Max Allowed</th>
                <th className="px-3 py-3 text-right font-bold">Eligible Carry Fwd</th>
                <th className="px-3 py-3 text-right font-bold">Non-Carried / Expired</th>
                <th className="px-3 py-3 font-bold text-center">Status</th>
                <th className="px-4 py-3 text-right font-bold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-xs text-slate-400">
                    No eligible carry forward records found for this criteria.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isCompleted = item.status === 'Completed';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60 transition">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-blue-600">{item.employee.employeeId}</span>
                          <span className="font-semibold text-slate-900">{item.employee.employeeName}</span>
                        </div>
                        <span className="text-[10px] text-slate-400">{item.employee.designation}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-600">Farm {item.employee.farm}</td>
                      <td className="px-3 py-3">
                        <span className="font-bold text-slate-900">{item.leaveType.leaveTypeName}</span>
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
                            disabled={saving || isGuest || item.eligibleCarryForward <= 0}
                            onClick={() => handleConfirmSingleCF(item)}
                            className="px-3 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-40"
                          >
                            Transfer ({item.eligibleCarryForward}d)
                          </button>
                        )}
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
  );
};
