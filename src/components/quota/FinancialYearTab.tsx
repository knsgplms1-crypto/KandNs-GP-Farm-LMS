import React, { useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  where,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { hasAllFarmsAccess, hasSubModulePermission } from '../../utils/permissionUtils';
import { FinancialYear, EmployeeQuota, LeaveRecord } from '../../types';
import {
  Calendar,
  Plus,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  Trash2,
  Clock,
  Sparkles,
  Info,
} from 'lucide-react';
import { findOverlappingFinancialYear } from './quotaUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';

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
  onUpdateFinancialYears?: (updatedList: FinancialYear[], newSelectedFYId?: string) => void;
  onDeleteFinancialYear?: (deletedId: string) => void;
}

export const FinancialYearTab: React.FC<FinancialYearTabProps> = ({
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  leaveRecords,
  isPM,
  userName,
  onRefreshData,
  onUpdateFinancialYears,
  onDeleteFinancialYear,
}) => {
  const { userProfile } = useAuth();
  const canManageFY = hasSubModulePermission(userProfile, 'quotas', 'financial_years', 'manage_fy');
  const canDeleteGlobalFY = canManageFY && hasAllFarmsAccess(userProfile);
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form State
  const [formData, setFormData] = useState({
    id: 'FY-2027-28',
    yearName: 'FY 2027–28',
    startDate: '2027-07-01',
    endDate: '2028-06-30',
    status: 'Upcoming' as 'Current' | 'Upcoming' | 'Closed',
    notes: '',
  });

  // Delete State
  const [deletingFY, setDeletingFY] = useState<FinancialYear | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleOpenAdd = () => {
    // Generate next financial year defaults e.g. FY-2027-28
    const sorted = [...financialYears].sort((a, b) => b.startDate.localeCompare(a.startDate));
    const latest = sorted[0];
    let nextStartYear = 2027;
    if (latest && latest.endDate) {
      nextStartYear = parseInt(latest.endDate.split('-')[0], 10);
    }
    const nextEndYear = nextStartYear + 1;
    const nextStartYearStr = String(nextStartYear);
    const nextEndYearShort = String(nextEndYear).slice(-2);
    const nextId = `FY-${nextStartYearStr}-${nextEndYearShort}`;
    const nextName = `FY ${nextStartYearStr}–${nextEndYearShort}`;

    setFormData({
      id: nextId,
      yearName: nextName,
      startDate: `${nextStartYearStr}-07-01`,
      endDate: `${nextEndYear}-06-30`,
      status: 'Upcoming',
      notes: '',
    });
    setIsEditing(false);
    setModalError(null);
    setShowModal(true);
  };

  const handleOpenEdit = (fy: FinancialYear) => {
    setFormData({
      id: fy.id,
      yearName: fy.yearName,
      startDate: fy.startDate,
      endDate: fy.endDate,
      status: fy.status,
      notes: fy.notes || '',
    });
    setIsEditing(true);
    setModalError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageFY) {
      setModalError('Permission Denied: You do not have permission to configure Financial Years.');
      return;
    }

    const cleanName = formData.yearName.trim();
    const cleanId = formData.id.trim();

    if (!cleanName || !cleanId || !formData.startDate || !formData.endDate) {
      setModalError('Please fill in all required fields.');
      return;
    }

    if (formData.startDate >= formData.endDate) {
      setModalError('Start Date must be before End Date.');
      return;
    }

    // Overlap validation
    const overlap = findOverlappingFinancialYear(
      formData.startDate,
      formData.endDate,
      financialYears,
      isEditing ? cleanId : undefined
    );

    if (overlap) {
      setModalError(
        `Date range (${formData.startDate} to ${formData.endDate}) overlaps with existing Financial Year "${overlap.yearName}" (${overlap.startDate} to ${overlap.endDate}).`
      );
      return;
    }

    // Unique ID check
    if (!isEditing && financialYears.some((f) => f.id === cleanId)) {
      setModalError(`A Financial Year with ID "${cleanId}" already exists.`);
      return;
    }

    setSaving(true);
    setModalError(null);

    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      // If marked as Current, demote previous Current
      if (formData.status === 'Current') {
        financialYears
          .filter((f) => f.status === 'Current' && f.id !== cleanId)
          .forEach((prev) => {
            batch.update(doc(db, 'FinancialYears', prev.id), {
              status: prev.endDate < now.split('T')[0] ? 'Closed' : 'Upcoming',
              lastUpdated: now,
            });
          });
      }

      const fyDocData: FinancialYear = {
        id: cleanId,
        yearName: cleanName,
        startDate: formData.startDate,
        endDate: formData.endDate,
        status: formData.status,
        notes: formData.notes.trim(),
        createdBy: isEditing ? (financialYears.find((f) => f.id === cleanId)?.createdBy || userName) : userName,
        createdDate: isEditing ? (financialYears.find((f) => f.id === cleanId)?.createdDate || now) : now,
        lastUpdated: now,
      };

      batch.set(doc(db, 'FinancialYears', cleanId), fyDocData, { merge: true });
      await withExponentialBackoff(() => batch.commit());

      setNotification({
        type: 'success',
        text: `Financial Year "${cleanName}" (${cleanId}) saved successfully.`,
      });

      setShowModal(false);

      if (onUpdateFinancialYears) {
        let updatedFYList = [...financialYears];
        if (formData.status === 'Current') {
          updatedFYList = updatedFYList.map((f) => {
            if (f.status === 'Current' && f.id !== cleanId) {
              return {
                ...f,
                status: (f.endDate < now.split('T')[0] ? 'Closed' : 'Upcoming') as 'Closed' | 'Upcoming',
                lastUpdated: now,
              };
            }
            return f;
          });
        }
        const existingIdx = updatedFYList.findIndex((f) => f.id === cleanId);
        if (existingIdx >= 0) {
          updatedFYList[existingIdx] = fyDocData;
        } else {
          updatedFYList.push(fyDocData);
        }
        onUpdateFinancialYears(updatedFYList, formData.status === 'Current' ? cleanId : undefined);
      } else {
        await onRefreshData();
      }
    } catch (err: any) {
      console.error('Failed to save financial year:', err);
      setModalError('Failed to save financial year: ' + (err.message || ''));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canManageFY || !deletingFY) return;
    if (!hasAllFarmsAccess(userProfile)) {
      setNotification({
        type: 'error',
        text: 'Access denied: deleting a company-wide Financial Year requires Company-Wide (All Farms) scope.',
      });
      setDeletingFY(null);
      return;
    }
    setIsDeleting(true);

    try {
      // Check if leaves exist in this FY (check preloaded leaveRecords OR query Firestore directly for FY-only views)
      let hasLeaves = leaveRecords.some(
        (r) => r.leaveStartDate >= deletingFY.startDate && r.leaveStartDate <= deletingFY.endDate
      );
      if (!hasLeaves && leaveRecords.length === 0) {
        const leaveCheckSnap = await getDocs(
          query(collection(db, 'LeaveRecords'), where('leaveStartDate', '>=', deletingFY.startDate))
        );
        hasLeaves = leaveCheckSnap.docs.some((d) => {
          const dt = String(d.data()?.leaveStartDate || '');
          return dt >= deletingFY.startDate && dt <= deletingFY.endDate;
        });
      }
      if (hasLeaves) {
        setNotification({
          type: 'error',
          text: `Cannot delete "${deletingFY.yearName}" because existing leave records reference this period.`,
        });
        setDeletingFY(null);
        return;
      }

      await deleteDoc(doc(db, 'FinancialYears', deletingFY.id));
      setNotification({
        type: 'success',
        text: `Financial Year "${deletingFY.yearName}" deleted successfully.`,
      });
      const idToDelete = deletingFY.id;
      setDeletingFY(null);

      if (onDeleteFinancialYear) {
        onDeleteFinancialYear(idToDelete);
      } else {
        await onRefreshData();
      }
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to delete: ' + (err.message || '') });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">Financial Year Management</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure organization fiscal periods (1 July → 30 June). No employee quota setup takes place here.
          </p>
        </div>

        {canManageFY && (
          <button
            type="button"
            onClick={handleOpenAdd}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Add Financial Year</span>
          </button>
        )}
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Financial Years Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[700px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3 px-4">Financial Year Name</th>
                <th className="py-3 px-4">Identifier (ID)</th>
                <th className="py-3 px-4">Start Date</th>
                <th className="py-3 px-4">End Date</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4">Notes</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {financialYears.map((fy) => (
                <tr key={fy.id} className="hover:bg-slate-50/80 transition">
                  <td className="py-3 px-4 font-bold text-slate-900">{fy.yearName}</td>
                  <td className="py-3 px-4 font-mono font-semibold text-slate-700">{fy.id}</td>
                  <td className="py-3 px-4 text-slate-600">{fy.startDate}</td>
                  <td className="py-3 px-4 text-slate-600">{fy.endDate}</td>
                  <td className="py-3 px-4 text-center">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        fy.status === 'Current'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : fy.status === 'Closed'
                          ? 'bg-slate-100 text-slate-600 border border-slate-200'
                          : 'bg-blue-50 text-blue-700 border border-blue-200'
                      }`}
                    >
                      {fy.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-500 max-w-xs truncate">{fy.notes || '-'}</td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {canManageFY && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(fy)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Edit"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          {canDeleteGlobalFY ? (
                            <button
                              type="button"
                              onClick={() => setDeletingFY(fy)}
                              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="p-1.5 text-slate-300 rounded-lg cursor-not-allowed"
                              title="Deleting company-wide Financial Years requires Company-Wide (All Farms) access"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-blue-600" />
                <span>{isEditing ? 'Edit Financial Year' : 'Add Financial Year'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Financial Year Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.yearName}
                  onChange={(e) => setFormData({ ...formData, yearName: e.target.value })}
                  placeholder="e.g. FY 2027–28"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Identifier (ID) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  disabled={isEditing}
                  value={formData.id}
                  onChange={(e) => setFormData({ ...formData, id: e.target.value })}
                  placeholder="e.g. FY-2027-28"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono disabled:opacity-60"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Start Date (1 July) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={formData.startDate}
                    onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    End Date (30 June) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={formData.endDate}
                    onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="Upcoming">Upcoming</option>
                  <option value="Current">Current (Active)</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes / Description</label>
                <textarea
                  rows={2}
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Optional administrative notes..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : isEditing ? 'Update Year' : 'Create Year'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingFY && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2.5 bg-rose-50 rounded-xl">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Delete Financial Year</h3>
                <p className="text-xs text-slate-500">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Are you sure you want to delete <span className="font-bold text-slate-900">"{deletingFY.yearName}"</span> ({deletingFY.id})?
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingFY(null)}
                className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
