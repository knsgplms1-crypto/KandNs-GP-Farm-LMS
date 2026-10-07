import React, { useState } from 'react';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  QuotaAdjustment,
  Farm,
} from '../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import {
  TrendingUp,
  History,
  AlertTriangle,
  CheckCircle2,
  X,
  Search,
  Plus,
  Minus,
  Calendar,
  Building2,
  User,
  Layers,
  ArrowRight,
  Filter,
} from 'lucide-react';
import { selectOnFocus } from '../../utils/formUtils';

interface QuotaAdjustmentTabProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  quotas: EmployeeQuota[];
  adjustments: QuotaAdjustment[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
}

export const QuotaAdjustmentTab: React.FC<QuotaAdjustmentTabProps> = ({
  employees,
  farms,
  leaveTypes,
  financialYears,
  selectedFYId,
  quotas,
  adjustments,
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
}) => {
  const currentFY = financialYears.find((f) => f.id === selectedFYId) || financialYears.find((f) => f.status === 'Current');

  // Form state
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedLtId, setSelectedLtId] = useState('');
  const [adjType, setAdjType] = useState<'add' | 'deduct'>('add');
  const [adjAmount, setAdjAmount] = useState<number | string>('1');
  const [adjReason, setAdjReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // History Filter
  const [historySearch, setHistorySearch] = useState('');
  const [historyLtFilter, setHistoryLtFilter] = useState('ALL');

  const selectedEmployee = employees.find((e) => e.employeeId === selectedEmpId);
  const selectedLt = leaveTypes.find((lt) => lt.leaveTypeId === selectedLtId);

  // Target Quota record
  const targetQuota = quotas.find(
    (q) => q.employeeId === selectedEmpId && q.financialYearId === selectedFYId && q.leaveTypeId === selectedLtId
  );

  const prevRevised = targetQuota ? targetQuota.revisedQuota : (selectedLt?.maximumQuota ?? selectedLt?.totalQuota ?? 0);
  const currentUsed = targetQuota ? targetQuota.used : 0;
  const currentCarryForward = targetQuota ? targetQuota.carryForward : 0;

  const adjQuantityNum = adjType === 'add' ? Number(adjAmount || 0) : -Number(adjAmount || 0);
  const newRevisedQuota = Math.max(0, prevRevised + adjQuantityNum);
  const newRemaining = Math.max(0, newRevisedQuota + currentCarryForward - currentUsed);

  // Submit Adjustment
  const handleApplyAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotification(null);

    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }

    if (currentFY?.status === 'Closed') {
      setNotification({ type: 'error', text: 'This Financial Year is Closed. Historical quotas cannot be modified.' });
      return;
    }

    if (!selectedEmployee) {
      setNotification({ type: 'error', text: 'Please select an employee.' });
      return;
    }

    if (!selectedLt) {
      setNotification({ type: 'error', text: 'Please select a leave type.' });
      return;
    }

    if (selectedLt.quotaType === 'Unlimited') {
      setNotification({ type: 'error', text: 'Adjustments are not applicable to Unlimited leave types (e.g. LWP).' });
      return;
    }

    if (selectedLt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || selectedLt.accrualType === 'MonthlyRecurring') {
      setNotification({
        type: 'error',
        text: 'Manual quota adjustment is prohibited for Monthly Off. Monthly Off entitlements are automatically accrued based on service tenure.',
      });
      return;
    }

    const qty = Number(adjAmount);
    if (isNaN(qty) || qty <= 0) {
      setNotification({ type: 'error', text: 'Adjustment quantity must be a positive number greater than 0.' });
      return;
    }

    if (!adjReason.trim()) {
      setNotification({ type: 'error', text: 'Please specify a clear reason for this quota adjustment.' });
      return;
    }

    // Integrity Check: Revised Quota cannot be less than Used Leave
    if (newRevisedQuota < currentUsed) {
      setNotification({
        type: 'error',
        text: `Invalid Adjustment: New revised quota (${newRevisedQuota}) cannot be less than already used leave days (${currentUsed}d).`,
      });
      return;
    }

    if (selectedLt.leaveTypeName === 'AL') {
      const maxAllowedNewAL = Math.max(0, 37 - currentCarryForward);
      if (newRevisedQuota > maxAllowedNewAL) {
        setNotification({
          type: 'error',
          text: `AL quota cannot exceed 37 days in total. This employee already has ${currentCarryForward} Carry Forward days, so only ${maxAllowedNewAL} additional AL days can be assigned.`,
        });
        return;
      }
      if (newRevisedQuota + currentCarryForward > 37) {
        setNotification({
          type: 'error',
          text: `AL: Total effective AL quota (New Assigned Quota: ${newRevisedQuota} + Carry Forward AL: ${currentCarryForward}) cannot exceed 37 days.`,
        });
        return;
      }
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const adjustmentId = `ADJ-${Date.now()}`;
      const quotaDocId = `${selectedEmployee.employeeId}_${selectedFYId}_${selectedLt.leaveTypeId}`;
      const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);

      const batch = writeBatch(db);

      // 1. Immutable QuotaAdjustments Log
      const adjRef = doc(db, 'QuotaAdjustments', adjustmentId);
      const adjData: QuotaAdjustment = {
        adjustmentId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        financialYearId: selectedFYId,
        financialYearName: currentFY?.yearName || selectedFYId,
        leaveTypeId: selectedLt.leaveTypeId,
        leaveTypeName: selectedLt.leaveTypeName,
        previousQuota: prevRevised,
        adjustmentQuantity: adjQuantityNum,
        newQuota: newRevisedQuota,
        reason: adjReason.trim(),
        adjustmentDate: now,
        changedBy: userName,
        createdDate: now,
      };
      batch.set(adjRef, adjData);

      // 2. Update EmployeeQuotas record
      const currentAdjTotal = (targetQuota ? targetQuota.adjustments : 0) + adjQuantityNum;
      const originalQuota = targetQuota ? targetQuota.originalQuota : prevRevised;

      const updatedQuotaData: EmployeeQuota = {
        id: quotaDocId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        financialYearId: selectedFYId,
        financialYearName: currentFY?.yearName || selectedFYId,
        leaveTypeId: selectedLt.leaveTypeId,
        leaveTypeName: selectedLt.leaveTypeName,
        category: selectedLt.category,
        quotaType: selectedLt.quotaType,
        originalQuota,
        adjustments: currentAdjTotal,
        revisedQuota: newRevisedQuota,
        carryForward: currentCarryForward,
        used: currentUsed,
        remaining: newRemaining,
        createdDate: targetQuota ? targetQuota.createdDate : now,
        createdBy: targetQuota ? targetQuota.createdBy : userName,
        lastUpdated: now,
        lastUpdatedBy: userName,
      };
      batch.set(quotaRef, updatedQuotaData, { merge: true });

      // 3. Keep live LeaveBalances synchronized if Current FY
      if (currentFY?.status === 'Current') {
        const balRef = doc(db, 'LeaveBalances', `${selectedEmployee.employeeId}_${selectedLt.leaveTypeId}`);
        batch.set(
          balRef,
          {
            employeeId: selectedEmployee.employeeId,
            leaveTypeId: selectedLt.leaveTypeId,
            totalQuota: newRevisedQuota + currentCarryForward,
            used: currentUsed,
            remaining: newRemaining,
          },
          { merge: true }
        );
      }

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Quota adjustment of ${adjQuantityNum > 0 ? `+${adjQuantityNum}` : adjQuantityNum} days successfully applied to ${selectedLt.leaveTypeName} for ${selectedEmployee.employeeName}. Revised Quota: ${newRevisedQuota}d.`,
      });

      // Reset form
      setAdjAmount('1');
      setAdjReason('');
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to record quota adjustment: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Filtered adjustments
  const filteredAdjustments = adjustments
    .filter((a) => a.financialYearId === selectedFYId)
    .filter((a) => {
      if (!isPM && userFarmId && a.farmId !== userFarmId) return false;
      if (historyLtFilter !== 'ALL' && a.leaveTypeId !== historyLtFilter) return false;
      if (historySearch.trim()) {
        const term = historySearch.toLowerCase().trim();
        const matchEmpId = a.employeeId.toLowerCase().includes(term);
        const matchEmpName = a.employeeName.toLowerCase().includes(term);
        const matchReason = (a.reason || '').toLowerCase().includes(term);
        if (!matchEmpId && !matchEmpName && !matchReason) return false;
      }
      return true;
    });

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-purple-600" />
            Quota Adjustment & Historical Audit
          </h2>
          <p className="text-xs text-slate-500">
            Apply auditable quota adjustments (+ or −) with permanent change logs for FY{' '}
            <strong className="text-purple-700">{currentFY?.yearName || selectedFYId}</strong>.
          </p>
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

      {/* Main Grid: Adjustment Form on Left, History Audit on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Apply Adjustment Form */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-purple-600" />
              New Quota Adjustment
            </h3>
            <p className="text-[11px] text-slate-500">
              Changes will be recorded with timestamp, reason, and author identity.
            </p>
          </div>

          <form onSubmit={handleApplyAdjustment} className="space-y-4 text-xs">
            {/* Select Employee */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Select Employee <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedEmpId}
                onChange={(e) => {
                  setSelectedEmpId(e.target.value);
                  setSelectedLtId('');
                }}
                className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 cursor-pointer"
              >
                <option value="">-- Choose Employee --</option>
                {employees
                  .filter((e) => isPM || !userFarmId || e.farm === userFarmId)
                  .map((e) => (
                    <option key={e.employeeId} value={e.employeeId}>
                      {e.employeeId} — {e.employeeName} ({e.designation})
                    </option>
                  ))}
              </select>
            </div>

            {/* Select Leave Type */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Select Leave Type <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedLtId}
                onChange={(e) => setSelectedLtId(e.target.value)}
                disabled={!selectedEmpId}
                className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 disabled:bg-slate-100 disabled:text-slate-400 cursor-pointer"
              >
                <option value="">-- Choose Leave Type --</option>
                {leaveTypes
                  .filter(
                    (lt) =>
                      lt.status === 'Active' &&
                      lt.quotaType !== 'Unlimited' &&
                      lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID &&
                      lt.accrualType !== 'MonthlyRecurring'
                  )
                  .map((lt) => (
                    <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                      {lt.leaveTypeName} ({lt.category})
                    </option>
                  ))}
              </select>
            </div>

            {/* Current Metrics Preview */}
            {selectedEmployee && selectedLt && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 animate-fadeIn">
                <div className="flex justify-between">
                  <span className="text-slate-500">Current Revised Quota:</span>
                  <span className="font-mono font-bold text-slate-900">{prevRevised} days</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Carry Forward:</span>
                  <span className="font-mono font-bold text-teal-600">+{currentCarryForward} days</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Leave Days Used:</span>
                  <span className="font-mono font-bold text-amber-600">{currentUsed} days</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200">
                  <span className="text-slate-700 font-semibold">Current Available:</span>
                  <span className="font-mono font-bold text-emerald-600">
                    {Math.max(0, prevRevised + currentCarryForward - currentUsed)} days
                  </span>
                </div>
              </div>
            )}

            {/* Adjustment Type & Quantity */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Action
                </label>
                <div className="flex rounded-xl border border-slate-300 overflow-hidden p-0.5 bg-slate-100">
                  <button
                    type="button"
                    onClick={() => setAdjType('add')}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center justify-center gap-1 ${
                      adjType === 'add'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add (+)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjType('deduct')}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition cursor-pointer flex items-center justify-center gap-1 ${
                      adjType === 'deduct'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Minus className="w-3 h-3" />
                    <span>Deduct (−)</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Days <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min={1}
                  value={adjAmount}
                  onFocus={selectOnFocus}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                  placeholder="e.g. 2"
                />
              </div>
            </div>

            {/* Impact Preview */}
            {selectedEmployee && selectedLt && (
              <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl space-y-1 text-purple-950 animate-fadeIn">
                <span className="text-[10px] font-bold uppercase tracking-wider text-purple-700 block">
                  Projected New Balance
                </span>
                <div className="flex items-center justify-between text-xs">
                  <span>
                    New Revised Quota: <strong className="font-mono">{newRevisedQuota}d</strong>{' '}
                    <span className="text-[11px] text-purple-600">
                      ({prevRevised} {adjType === 'add' ? `+ ${adjAmount}` : `− ${adjAmount}`})
                    </span>
                  </span>
                  <span>
                    Available: <strong className="font-mono text-emerald-700">{newRemaining}d</strong>
                  </span>
                </div>
              </div>
            )}

            {/* Reason */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason / Justification <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={2}
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="e.g. Approved by Director for service tenure, joining date alignment, etc."
                className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
              />
            </div>

            <button
              type="submit"
              disabled={saving || isGuest || currentFY?.status === 'Closed' || !selectedEmpId || !selectedLtId}
              className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <TrendingUp className="w-4 h-4" />
              <span>{saving ? 'Recording Adjustment...' : 'Apply Quota Adjustment'}</span>
            </button>
          </form>
        </div>

        {/* Right Col: Adjustment History Audit Log */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <History className="w-4 h-4 text-slate-600" />
                Adjustment History ({filteredAdjustments.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Permanent chronological record of all quota adjustments in {currentFY?.yearName}.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative">
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Filter adjustments..."
                  className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                />
              </div>

              <select
                value={historyLtFilter}
                onChange={(e) => setHistoryLtFilter(e.target.value)}
                className="py-1.5 px-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
              >
                <option value="ALL">All Types</option>
                {leaveTypes.map((lt) => (
                  <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                    {lt.leaveTypeName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto border border-slate-100 rounded-xl">
            {filteredAdjustments.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400 space-y-1">
                <History className="w-8 h-8 text-slate-300 mx-auto" />
                <p>No quota adjustments recorded for this criteria.</p>
              </div>
            ) : (
              filteredAdjustments.map((adj) => {
                const isPositive = adj.adjustmentQuantity > 0;
                return (
                  <div key={adj.adjustmentId} className="p-3.5 hover:bg-slate-50/70 transition space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-blue-600">{adj.employeeId}</span>
                        <span className="font-semibold text-slate-900">{adj.employeeName}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          {adj.leaveTypeName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 font-mono">
                        <span className="text-slate-400">{adj.previousQuota}d</span>
                        <ArrowRight className="w-3 h-3 text-slate-400" />
                        <span
                          className={`font-bold px-2 py-0.5 rounded text-xs ${
                            isPositive
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {isPositive ? `+${adj.adjustmentQuantity}` : adj.adjustmentQuantity}d
                        </span>
                        <ArrowRight className="w-3 h-3 text-slate-400" />
                        <span className="font-bold text-purple-700">{adj.newQuota}d</span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-slate-500 gap-1">
                      <p className="text-slate-700 italic">
                        "{adj.reason}"
                      </p>
                      <div className="flex items-center gap-2 text-slate-400 shrink-0">
                        <span>By: <strong className="text-slate-600">{adj.changedBy}</strong></span>
                        <span>•</span>
                        <span>{new Date(adj.adjustmentDate).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
