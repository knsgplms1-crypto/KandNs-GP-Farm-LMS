import React, { useState } from 'react';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { FinancialYear, EmployeeQuota, LeaveRecord } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import {
  Calendar,
  Plus,
  CheckCircle2,
  AlertTriangle,
  X,
  Lock,
  Unlock,
  Trash2,
  Edit2,
  Shield,
  Layers,
  ArrowRight,
  History,
} from 'lucide-react';
import {
  getFinancialYearChronologicalStatus,
  findOverlappingFinancialYear,
} from './quotaUtils';

interface FinancialYearTabProps {
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  leaveRecords: LeaveRecord[];
  isPM: boolean;
  isGuest: boolean;
  userName: string;
  onRefreshData: () => Promise<void>;
}

export const FinancialYearTab: React.FC<FinancialYearTabProps> = ({
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  leaveRecords,
  isPM,
  isGuest,
  userName,
  onRefreshData,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [closingFY, setClosingFY] = useState<FinancialYear | null>(null);
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Form State for New Financial Year (Status is dynamically derived from dates)
  const [newYearForm, setNewYearForm] = useState({
    yearName: 'FY 2027–28',
    startDate: '2027-07-01',
    endDate: '2028-06-30',
    notes: '',
  });

  // Calculate chronological position live from form dates
  const calculatedChronoStatus = getFinancialYearChronologicalStatus({
    startDate: newYearForm.startDate,
    endDate: newYearForm.endDate,
  });

  // Create New Financial Year
  const handleCreateFY = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) {
      setNotification({ type: 'error', text: 'Only the Production Manager can create Financial Years.' });
      return;
    }

    const cleanName = newYearForm.yearName.trim();
    if (!cleanName || !newYearForm.startDate || !newYearForm.endDate) {
      setNotification({ type: 'error', text: 'Please fill in all required Financial Year fields.' });
      return;
    }

    if (newYearForm.startDate >= newYearForm.endDate) {
      setNotification({ type: 'error', text: 'Start Date must be before End Date.' });
      return;
    }

    // Overlap Protection Validation
    const overlappingFY = findOverlappingFinancialYear(
      newYearForm.startDate,
      newYearForm.endDate,
      financialYears
    );

    if (overlappingFY) {
      setNotification({
        type: 'error',
        text: `Proposed period (${newYearForm.startDate} to ${newYearForm.endDate}) overlaps with existing Financial Year "${overlappingFY.yearName}" (${overlappingFY.startDate} to ${overlappingFY.endDate}).`,
      });
      return;
    }

    // Generate consistent ID like FY-2027-28
    const startYear = newYearForm.startDate.split('-')[0];
    const endYearShort = newYearForm.endDate.split('-')[0].slice(-2);
    const fyId = `FY-${startYear}-${endYearShort}`;

    if (financialYears.some((f) => f.id === fyId || f.yearName.toLowerCase() === cleanName.toLowerCase())) {
      setNotification({ type: 'error', text: `A Financial Year with ID "${fyId}" or name "${cleanName}" already exists.` });
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const batch = writeBatch(db);

      // Administrative Lifecycle Status determined safely from chronological position
      let initialLifecycleStatus: 'Current' | 'Closed' | 'Upcoming' = 'Upcoming';

      if (calculatedChronoStatus === 'Current') {
        initialLifecycleStatus = 'Current';
        // Demote previous current active year safely: expired years become Closed, unstarted years become Upcoming
        const prevCurrentList = financialYears.filter((f) => f.status === 'Current');
        for (const prev of prevCurrentList) {
          const isExpired = prev.endDate < todayStr;
          batch.update(doc(db, 'FinancialYears', prev.id), {
            status: isExpired ? 'Closed' : 'Upcoming',
            lastUpdated: now,
          });
        }
      } else if (calculatedChronoStatus === 'Previous') {
        // Historical Financial Years are saved as administratively Closed
        initialLifecycleStatus = 'Closed';
      } else {
        initialLifecycleStatus = 'Upcoming';
      }

      const fyDocRef = doc(db, 'FinancialYears', fyId);
      const newFYData: FinancialYear = {
        id: fyId,
        yearName: cleanName,
        startDate: newYearForm.startDate,
        endDate: newYearForm.endDate,
        status: initialLifecycleStatus,
        notes: newYearForm.notes.trim() || 'Centralized Financial Year',
        createdBy: userName,
        createdDate: now,
        lastUpdated: now,
      };

      batch.set(fyDocRef, newFYData);
      await batch.commit();

      setNotification({
        type: 'success',
        text: `Financial Year "${cleanName}" (${fyId}) created successfully as ${calculatedChronoStatus} Financial Year (${initialLifecycleStatus}).`,
      });

      setShowAddModal(false);
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to create Financial Year: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Set Financial Year as Current (Single Active Current FY Constraint)
  const handleSetCurrent = async (targetFY: FinancialYear) => {
    if (!isPM) {
      setNotification({ type: 'error', text: 'Only Production Manager can change the Active Financial Year.' });
      return;
    }

    if (targetFY.status === 'Closed') {
      setNotification({ type: 'error', text: 'A Closed Financial Year cannot be marked as Current.' });
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const batch = writeBatch(db);

      // Demote previous Current active years safely: expired years become Closed, future years remain Upcoming
      const prevCurrentList = financialYears.filter((f) => f.status === 'Current' && f.id !== targetFY.id);
      for (const prev of prevCurrentList) {
        const isExpired = prev.endDate < todayStr;
        batch.update(doc(db, 'FinancialYears', prev.id), {
          status: isExpired ? 'Closed' : 'Upcoming',
          lastUpdated: now,
        });
      }

      // Set target to Current
      batch.update(doc(db, 'FinancialYears', targetFY.id), {
        status: 'Current',
        lastUpdated: now,
      });

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Financial Year "${targetFY.yearName}" is now the active Current year.`,
      });

      onSelectFY(targetFY.id);
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to set Current Financial Year: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Close Financial Year Workflow (Preserves closing balance & locks historical editing)
  const handleConfirmCloseFY = async () => {
    if (!closingFY || !isPM) return;

    setSaving(true);
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      // 1. Lock each quota record in this FY by storing closingBalance = remaining
      const fyQuotas = quotas.filter((q) => q.financialYearId === closingFY.id);
      for (const q of fyQuotas) {
        const qRef = doc(db, 'EmployeeQuotas', q.id);
        batch.update(qRef, {
          closingBalance: q.remaining,
          isClosed: true,
          lastUpdated: now,
        });
      }

      // 2. Mark Financial Year as Closed
      const fyRef = doc(db, 'FinancialYears', closingFY.id);
      batch.update(fyRef, {
        status: 'Closed',
        closedDate: now,
        closedBy: userName,
        lastUpdated: now,
      });

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Financial Year "${closingFY.yearName}" successfully Closed. All ${fyQuotas.length} quota records and closing balances are permanently preserved.`,
      });

      setClosingFY(null);
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to close Financial Year: ' + (err.message || '') });
    } finally {
      setSaving(false);
    }
  };

  // Delete Empty Financial Year Protection
  const handleDeleteFY = async (fy: FinancialYear) => {
    if (!isPM) return;

    // Check if contains related quotas or leave records
    const hasQuotas = quotas.some((q) => q.financialYearId === fy.id);
    const hasLeaves = leaveRecords.some((l) => l.leaveStartDate >= fy.startDate && l.leaveStartDate <= fy.endDate);

    if (hasQuotas || hasLeaves) {
      setNotification({
        type: 'error',
        text: `Cannot delete Financial Year "${fy.yearName}": it contains related quotas or leave history. Protection rule enforced.`,
      });
      return;
    }

    if (fy.status === 'Current') {
      setNotification({
        type: 'error',
        text: `Cannot delete active Current Financial Year. Switch active year first.`,
      });
      return;
    }

    try {
      await deleteDoc(doc(db, 'FinancialYears', fy.id));
      setNotification({
        type: 'success',
        text: `Financial Year "${fy.yearName}" deleted.`,
      });
      await onRefreshData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to delete Financial Year: ' + (err.message || '') });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600" />
            Financial Year Management
          </h2>
          <p className="text-xs text-slate-500">
            Centralized fiscal calendar (1 July to 30 June). Derived chronologically and managed administratively.
          </p>
        </div>

        {isPM && (
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Financial Year</span>
          </button>
        )}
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
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Rules Explainer */}
      <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-700 space-y-1">
        <span className="font-bold text-slate-900 block">Centralized Financial Year Governance:</span>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          • <strong>Chronological Position</strong> (Previous, Current, Upcoming) is derived automatically from Start & End Dates relative to today.
          <br />
          • Exactly <strong>ONE</strong> Financial Year can be administratively 'Current' at any time.
          <br />
          • Overlapping date ranges are automatically blocked to maintain fiscal integrity.
          <br />
          • When a year is <strong>Closed</strong>: quota history and final closing balances are permanently snapshot for carry-forward.
        </p>
      </div>

      {/* Financial Years List Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {financialYears.map((fy) => {
          const quotaCount = quotas.filter((q) => q.financialYearId === fy.id).length;
          const chronoPos = getFinancialYearChronologicalStatus(fy);
          const isCurrent = fy.status === 'Current';
          const isClosed = fy.status === 'Closed';

          return (
            <div
              key={fy.id}
              className={`bg-white border rounded-2xl p-5 shadow-sm space-y-4 transition ${
                isCurrent
                  ? 'border-emerald-300 ring-2 ring-emerald-500/20'
                  : isClosed
                  ? 'border-slate-200 bg-slate-50/50'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Chronological Tag */}
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase flex items-center gap-1 ${
                    chronoPos === 'Previous'
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : chronoPos === 'Current'
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                      : 'bg-blue-100 text-blue-900 border border-blue-200'
                  }`}
                >
                  {chronoPos === 'Previous' && <History className="w-3 h-3 text-amber-700" />}
                  {chronoPos === 'Current' && <CheckCircle2 className="w-3 h-3 text-emerald-700" />}
                  {chronoPos === 'Upcoming' && <Calendar className="w-3 h-3 text-blue-700" />}
                  <span>{chronoPos} FY</span>
                </span>

                {/* Administrative Lifecycle Tag */}
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    isCurrent
                      ? 'bg-emerald-600 text-white font-mono'
                      : isClosed
                      ? 'bg-slate-200 text-slate-700 border border-slate-300 font-mono'
                      : 'bg-slate-100 text-slate-600 border border-slate-200 font-mono'
                  }`}
                >
                  {isCurrent ? 'Active' : isClosed ? 'Closed' : 'Upcoming'}
                </span>
              </div>

              <div>
                <h3 className="text-lg font-bold text-slate-900">{fy.yearName}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {formatDate(fy.startDate)} to {formatDate(fy.endDate)}
                </p>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl text-xs space-y-1 border border-slate-100">
                <div className="flex justify-between">
                  <span className="text-slate-500">Employee Quota Records:</span>
                  <span className="font-mono font-bold text-slate-800">{quotaCount}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Created By:</span>
                  <span className="font-medium text-slate-700">{fy.createdBy || 'System'}</span>
                </div>
                {fy.notes && (
                  <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/60 italic">
                    {fy.notes}
                  </p>
                )}
              </div>

              {/* Actions */}
              {isPM && (
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  {!isCurrent && !isClosed && chronoPos !== 'Previous' && (
                    <button
                      type="button"
                      onClick={() => handleSetCurrent(fy)}
                      className="px-3 py-1 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg font-semibold border border-emerald-200 transition cursor-pointer"
                    >
                      Make Current
                    </button>
                  )}

                  {isCurrent && (
                    <button
                      type="button"
                      onClick={() => setClosingFY(fy)}
                      className="px-3 py-1 bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-lg font-semibold border border-amber-200 transition cursor-pointer flex items-center gap-1"
                    >
                      <Lock className="w-3 h-3" />
                      <span>Close Fiscal Year</span>
                    </button>
                  )}

                  {isClosed && (
                    <span className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      <span>Locked / Closed</span>
                    </span>
                  )}

                  {quotaCount === 0 && !isCurrent && (
                    <button
                      type="button"
                      onClick={() => handleDeleteFY(fy)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 transition cursor-pointer ml-auto"
                      title="Delete empty FY"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* MODAL: ADD FINANCIAL YEAR */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Add New Financial Year
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateFY} className="space-y-3 text-xs">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Year Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newYearForm.yearName}
                  onChange={(e) => setNewYearForm({ ...newYearForm, yearName: e.target.value })}
                  placeholder="e.g. FY 2027–28"
                  className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-bold"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Start Date <span className="text-rose-500">*</span>
                  </label>
                  <DateInput
                    value={newYearForm.startDate}
                    onChange={(e) => setNewYearForm({ ...newYearForm, startDate: e.target.value })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    End Date <span className="text-rose-500">*</span>
                  </label>
                  <DateInput
                    value={newYearForm.endDate}
                    onChange={(e) => setNewYearForm({ ...newYearForm, endDate: e.target.value })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    required
                  />
                </div>
              </div>

              {/* Automatic Chronological Position Preview Card */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-xs">
                <span className="font-semibold text-slate-700 block text-[11px] uppercase tracking-wider">
                  Automatic Chronological Position
                </span>
                {calculatedChronoStatus === 'Previous' && (
                  <div className="flex items-center gap-1.5 font-bold text-amber-800">
                    <History className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Previous Financial Year (Historical Period)</span>
                  </div>
                )}
                {calculatedChronoStatus === 'Current' && (
                  <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Current Financial Year (Active Operational Period)</span>
                  </div>
                )}
                {calculatedChronoStatus === 'Upcoming' && (
                  <div className="flex items-center gap-1.5 font-bold text-blue-800">
                    <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>Upcoming Financial Year (Future Period)</span>
                  </div>
                )}
                <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-200/60">
                  Classification is derived dynamically from Start & End Dates relative to current date.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes / Description
                </label>
                <textarea
                  rows={2}
                  value={newYearForm.notes}
                  onChange={(e) => setNewYearForm({ ...newYearForm, notes: e.target.value })}
                  placeholder="Optional notes..."
                  className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
                >
                  {saving ? 'Creating...' : 'Create Financial Year'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CLOSE FINANCIAL YEAR CONFIRMATION */}
      {closingFY && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-amber-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-fadeIn">
            <div className="flex items-center gap-3 pb-3 border-b border-amber-100">
              <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Close Financial Year</h3>
                <p className="text-xs text-slate-500">
                  {closingFY.yearName} ({formatDate(closingFY.startDate)} to {formatDate(closingFY.endDate)})
                </p>
              </div>
            </div>

            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-2">
              <p className="font-bold">
                Closing a Financial Year is an official administrative procedure:
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-900 font-medium">
                <li>Locks all quota allocations and snapshots final closing balances.</li>
                <li>Preserves all historical leave records, transactions, and audit logs.</li>
                <li>Calculates final closing balances eligible for next year's carry-forward.</li>
                <li>Normal editing and adjustment of this year's quotas will be locked.</li>
              </ul>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setClosingFY(null)}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmCloseFY}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-semibold shadow-sm transition cursor-pointer"
              >
                {saving ? 'Closing...' : 'Confirm & Close Financial Year'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
