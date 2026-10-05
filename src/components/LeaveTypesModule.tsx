import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { LeaveType, LeaveCategory } from '../types';
import { hasPermission } from '../utils/permissionUtils';
import { selectOnFocus } from '../utils/formUtils';
import { validateLeaveQuota, validateField } from '../utils/validation';
import {
  Layers,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  Shield,
  Clock,
  Trash2,
} from 'lucide-react';

export const LeaveTypesModule: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const canManageLeaveTypes = hasPermission(userProfile, 'leave_types', 'manage');

  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters & Search
  const [ltSearchQuery, setLtSearchQuery] = useState('');
  const [ltCategoryFilter, setLtCategoryFilter] = useState<'ALL' | LeaveCategory>('ALL');

  // Modal State
  const [showLtModal, setShowLtModal] = useState(false);
  const [isEditingModal, setIsEditingModal] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [savingLt, setSavingLt] = useState(false);

  // Delete Action State
  const [deletingLt, setDeletingLt] = useState<LeaveType | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [ltForm, setLtForm] = useState<{
    leaveTypeId: string;
    leaveTypeName: string;
    leaveCode: string;
    category: LeaveCategory;
    quotaType: 'Standard' | 'Unlimited';
    maximumQuota: number | string;
    maxAllowedPerRequest: number | string;
    allowCombinedLeave: boolean;
    allowCarryForward: boolean;
    maximumCarryForward: number | string;
    minimumServiceDays: number | string;
    expiryRule: string;
    displayOrder: number | string;
    status: 'Active' | 'Inactive';
    createdBy?: string;
    createdDate?: string;
  }>({
    leaveTypeId: '',
    leaveTypeName: '',
    leaveCode: '',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: '5',
    maxAllowedPerRequest: '5',
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: '0',
    minimumServiceDays: '1',
    expiryRule: 'None',
    displayOrder: '1',
    status: 'Active',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const rawList = ltSnap.docs.map((d) => ({
        id: d.id,
        ref: d.ref,
        data: d.data() as LeaveType,
      }));

      // In-line safe migration:
      // 1. Migrate Eid category to 'Islamic Holidays' if needed.
      // 2. Backfill missing minimumServiceDays: AL = 365, all others = 1.
      const migratedList: LeaveType[] = [];
      const pendingUpdates: Promise<any>[] = [];

      for (const item of rawList) {
        const lt = item.data;
        const rawCat = lt.category as string;
        const isEidRelated =
          rawCat === 'Eid Leaves' ||
          rawCat === 'Eid Leave' ||
          (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().includes('eid'));

        const needsCatMigration = rawCat === 'Eid Leaves' || rawCat === 'Eid Leave' || (isEidRelated && rawCat !== 'Islamic Holidays');
        const needsMinServiceBackfill = lt.minimumServiceDays === undefined || lt.minimumServiceDays === null || isNaN(lt.minimumServiceDays);

        const targetCat = needsCatMigration ? ('Islamic Holidays' as LeaveCategory) : lt.category;
        const targetMinService = needsMinServiceBackfill
          ? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1)
          : lt.minimumServiceDays!;

        const updatedLt: LeaveType = {
          ...lt,
          category: targetCat,
          minimumServiceDays: targetMinService,
        };
        migratedList.push(updatedLt);

        if (isPM && (needsCatMigration || needsMinServiceBackfill)) {
          const updatePayload: Record<string, any> = {
            lastUpdated: new Date().toISOString(),
            lastUpdatedBy: userProfile?.fullName || 'Production Manager',
          };
          if (needsCatMigration) {
            updatePayload.category = 'Islamic Holidays';
          }
          if (needsMinServiceBackfill) {
            updatePayload.minimumServiceDays = targetMinService;
          }
          pendingUpdates.push(
            updateDoc(item.ref, updatePayload).catch((e) =>
              console.warn('Non-blocking LeaveType backfill notice:', e)
            )
          );
        }
      }

      if (pendingUpdates.length > 0) {
        await Promise.all(pendingUpdates);
      }

      migratedList.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(migratedList);
    } catch (err: any) {
      console.error('Failed to load leave types:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile]);

  const generateNextLeaveTypeId = (currentTypes: LeaveType[]): string => {
    let maxNum = 0;
    currentTypes.forEach((lt) => {
      const match = lt.leaveTypeId?.match(/^LT-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    });
    const nextNum = maxNum + 1;
    return `LT-${String(nextNum).padStart(3, '0')}`;
  };

  const handleOpenAddLtModal = () => {
    const nextId = generateNextLeaveTypeId(leaveTypes);
    setLtForm({
      leaveTypeId: nextId,
      leaveTypeName: '',
      leaveCode: '',
      category: 'Card Leaves',
      quotaType: 'Standard',
      maximumQuota: 5,
      maxAllowedPerRequest: 5,
      allowCombinedLeave: true,
      allowCarryForward: false,
      maximumCarryForward: 0,
      minimumServiceDays: 1,
      expiryRule: 'None',
      displayOrder: leaveTypes.length + 1,
      status: 'Active',
    });
    setIsEditingModal(false);
    setModalError(null);
    setShowLtModal(true);
  };

  const handleOpenEditLtModal = (lt: LeaveType) => {
    const maxQ = lt.maximumQuota ?? lt.totalQuota ?? lt.defaultQuota ?? (lt.quotaType === 'Unlimited' ? 0 : 5);
    const initialCategory =
      lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave'
        ? 'Islamic Holidays'
        : lt.category;
    setLtForm({
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      leaveCode: lt.leaveCode || lt.leaveTypeName,
      category: initialCategory,
      quotaType: lt.quotaType,
      maximumQuota: lt.quotaType === 'Unlimited' ? 'Unlimited' : maxQ,
      maxAllowedPerRequest: lt.maxAllowedPerRequest ?? (lt.quotaType === 'Unlimited' ? 999999 : maxQ),
      allowCombinedLeave: lt.allowCombinedLeave !== false,
      allowCarryForward: !!lt.allowCarryForward,
      maximumCarryForward: lt.maximumCarryForward ?? (lt.leaveTypeName === 'AL' ? 10 : 0),
      minimumServiceDays: lt.minimumServiceDays ?? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1),
      expiryRule: lt.expiryRule || (lt.leaveTypeName === 'AL' ? 'Fiscal Year End' : 'None'),
      displayOrder: lt.displayOrder || 0,
      status: lt.status,
      createdBy: lt.createdBy,
      createdDate: lt.createdDate,
    });
    setIsEditingModal(true);
    setModalError(null);
    setShowLtModal(true);
  };

  const handleSaveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!isPM) {
      setModalError('Only the Production Manager can perform this action.');
      return;
    }

    const cleanName = ltForm.leaveTypeName.trim();
    const cleanCode = (ltForm.leaveCode || cleanName).trim();

    if (!cleanName) {
      setModalError('Leave Type Name is required.');
      return;
    }

    if (!cleanCode) {
      setModalError('Leave Code is required.');
      return;
    }

    // Duplicate name or code check
    const duplicate = leaveTypes.some((lt) => {
      if (isEditingModal && lt.leaveTypeId === ltForm.leaveTypeId) return false;
      return (
        lt.leaveTypeName.toLowerCase().trim() === cleanName.toLowerCase() ||
        (lt.leaveCode && lt.leaveCode.toLowerCase().trim() === cleanCode.toLowerCase())
      );
    });

    if (duplicate) {
      setModalError('A Leave Type with the same name or leave code already exists. Please enter a unique name and code.');
      return;
    }

    const maxQuotaNum = ltForm.quotaType === 'Unlimited' ? 0 : Number(ltForm.maximumQuota || 0);
    const maxReqNum = Number(ltForm.maxAllowedPerRequest || 0);
    const dispOrderNum = Number(ltForm.displayOrder || 0);

    if (ltForm.quotaType === 'Standard') {
      const maxQuotaRes = validateField(ltForm.maximumQuota, {
        required: true,
        type: 'integer',
        min: 0,
        label: 'Maximum Quota',
      });
      if (!maxQuotaRes.valid) {
        setModalError(maxQuotaRes.error!);
        return;
      }
    }

    const maxReqRes = validateField(ltForm.maxAllowedPerRequest, {
      required: true,
      type: 'integer',
      min: 0,
      label: 'Maximum Allowed Per Request'
    });
    if (!maxReqRes.valid) {
      setModalError(maxReqRes.error!);
      return;
    }

    const minServiceRes = validateField(ltForm.minimumServiceDays, {
      required: true,
      type: 'integer',
      min: 0,
      label: 'Minimum Service Days',
    });
    if (!minServiceRes.valid) {
      setModalError(minServiceRes.error!);
      return;
    }

    const dispOrderRes = validateField(ltForm.displayOrder, {
      required: true,
      type: 'integer',
      min: 0,
      label: 'Display Order'
    });
    if (!dispOrderRes.valid) {
      setModalError(dispOrderRes.error!);
      return;
    }

    setSavingLt(true);
    try {
      const nowIso = new Date().toISOString();
      const finalLtId = isEditingModal ? ltForm.leaveTypeId : generateNextLeaveTypeId(leaveTypes);

      const ltData: LeaveType = {
        leaveTypeId: finalLtId,
        leaveTypeName: cleanName,
        leaveCode: cleanCode,
        category: ltForm.category,
        quotaType: ltForm.quotaType,
        maximumQuota: maxQuotaNum,
        totalQuota: maxQuotaNum,
        maxAllowedPerRequest: maxReqNum,
        allowCombinedLeave: ltForm.allowCombinedLeave,
        allowCarryForward: ltForm.allowCarryForward,
        maximumCarryForward: ltForm.allowCarryForward ? Number(ltForm.maximumCarryForward || 0) : 0,
        minimumServiceDays: Math.max(0, parseInt(String(ltForm.minimumServiceDays), 10) || 0),
        expiryRule: ltForm.expiryRule || 'None',
        displayOrder: Number(ltForm.displayOrder) || (leaveTypes.length + 1),
        status: ltForm.status,
        createdBy: isEditingModal ? (ltForm.createdBy || userProfile?.fullName || 'Production Manager') : (userProfile?.fullName || 'Production Manager'),
        createdDate: isEditingModal ? (ltForm.createdDate || nowIso) : nowIso,
        lastUpdated: nowIso,
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      };

      await setDoc(doc(db, 'LeaveTypes', finalLtId), ltData, { merge: true });

      const successText = isEditingModal
        ? `Leave Type "${cleanName}" (${finalLtId}) updated successfully.`
        : `Leave Type "${cleanName}" (${finalLtId}) created successfully.`;

      setNotification({
        type: 'success',
        text: successText,
      });

      setShowLtModal(false);
      await loadData();
    } catch (err: any) {
      setModalError('Failed to save leave type: ' + (err.message || 'Unknown error'));
    } finally {
      setSavingLt(false);
    }
  };

  const handleToggleLeaveType = async (lt: LeaveType) => {
    if (!isPM) return;
    const newStatus = lt.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'LeaveTypes', lt.leaveTypeId), {
        status: newStatus,
        lastUpdated: new Date().toISOString(),
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      });
      const successMsg = newStatus === 'Active'
        ? `Leave Type "${lt.leaveTypeName}" activated successfully.`
        : `Leave Type "${lt.leaveTypeName}" set to Inactive successfully.`;
      setNotification({
        type: 'success',
        text: successMsg,
      });
      await loadData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update leave type: ' + (err.message || '') });
    }
  };

  // CHANGE 1 — Delete Action Handlers
  const handleOpenDeleteLtModal = (lt: LeaveType) => {
    setDeletingLt(lt);
  };

  const handleConfirmDeleteLt = async () => {
    if (!isPM || !deletingLt) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'LeaveTypes', deletingLt.leaveTypeId));
      setNotification({
        type: 'success',
        text: `Leave Type "${deletingLt.leaveTypeName}" (${deletingLt.leaveTypeId}) was deleted successfully.`,
      });
      setDeletingLt(null);
      await loadData();
    } catch (err: any) {
      console.error('Failed to delete leave type:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete leave type: ' + (err?.message || 'Error occurred.'),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Title Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            Dynamic Leave Type Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Central Single Source of Truth for Leave Type policies, maximum quotas (validation limits), request limits, combined leave, and carry-forward rules.
          </p>
        </div>

        {isPM && (
          <button
            type="button"
            onClick={handleOpenAddLtModal}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Leave Type</span>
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
          <button onClick={() => setNotification(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Category Filter Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            value={ltSearchQuery}
            onChange={(e) => setLtSearchQuery(e.target.value)}
            placeholder="Search name, code, or ID..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
          {(
            [
              { id: 'ALL', label: 'All Categories' },
              { id: 'Card Leaves', label: 'Card Leave' },
              { id: 'Monthly Off Leaves', label: 'Monthly Off' },
              { id: 'Gazetted Leaves', label: 'Gazetted Leave' },
              { id: 'Islamic Holidays', label: 'Islamic Holidays' },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setLtCategoryFilter(cat.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                ltCategoryFilter === cat.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Leave Types Table / List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-12 text-center">#</th>
                <th className="py-3 px-4">Leave Type</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Maximum Quota</th>
                <th className="py-3 px-4">Max / Request</th>
                <th className="py-3 px-4">Min Service Days</th>
                <th className="py-3 px-4 text-center">Combined Leave</th>
                <th className="py-3 px-4 text-center">Carry Forward</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {leaveTypes
                .filter((lt) => {
                  const matchesCat =
                    ltCategoryFilter === 'ALL' ||
                    lt.category === ltCategoryFilter ||
                    (ltCategoryFilter === 'Islamic Holidays' &&
                      (lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave'));
                  const q = ltSearchQuery.trim().toLowerCase();
                  const matchesQ =
                    !q ||
                    lt.leaveTypeName.toLowerCase().includes(q) ||
                    (lt.leaveCode && lt.leaveCode.toLowerCase().includes(q)) ||
                    lt.leaveTypeId.toLowerCase().includes(q);
                  return matchesCat && matchesQ;
                })
                .map((lt, idx) => {
                  const catLabel =
                    lt.category === 'Card Leaves'
                      ? 'Card Leave'
                      : lt.category === 'Monthly Off Leaves'
                      ? 'Monthly Off'
                      : lt.category === 'Gazetted Leaves'
                      ? 'Gazetted Leave'
                      : lt.category === 'Islamic Holidays' || lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave'
                      ? 'Islamic Holidays'
                      : lt.category;

                  const maxQ = lt.maximumQuota ?? lt.totalQuota ?? lt.defaultQuota ?? 0;

                  return (
                    <tr key={lt.leaveTypeId} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4 text-slate-400 font-mono text-[11px] text-center">
                        {lt.displayOrder || idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-baseline gap-2">
                          <span className="font-bold text-slate-900">{lt.leaveTypeName}</span>
                          {lt.leaveCode && (
                            <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                              {lt.leaveCode}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 block">{lt.leaveTypeId}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                          {catLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {lt.quotaType === 'Unlimited' ? (
                          <span className="font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-lg text-[10px] border border-purple-200">
                            Unlimited
                          </span>
                        ) : (
                          <div>
                            <span className="font-semibold text-slate-800">
                              {maxQ} Days
                            </span>
                            <span className="text-[10px] text-slate-400 block font-normal">Max allowed limit</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-medium">
                        {lt.quotaType === 'Unlimited'
                          ? 'Unlimited'
                          : `${lt.maxAllowedPerRequest ?? maxQ} Days`}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-medium">
                        <span className="font-mono font-semibold text-slate-800">
                          {lt.minimumServiceDays ?? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1)}
                        </span>{' '}
                        <span className="text-[10px] text-slate-400">Days</span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {lt.allowCombinedLeave !== false ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Allowed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                            Not Allowed
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {lt.allowCarryForward ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                            Yes ({lt.expiryRule || 'Fiscal Year End'})
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[10px]">No</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {isPM ? (
                          <button
                            type="button"
                            onClick={() => handleToggleLeaveType(lt)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                              lt.status === 'Active'
                                ? 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                : 'border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100'
                            }`}
                          >
                            {lt.status}
                          </button>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              lt.status === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {lt.status}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isPM && (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditLtModal(lt)}
                              className="p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                              title="Edit Leave Type Configuration"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenDeleteLtModal(lt)}
                              className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                              title="Delete Leave Type"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        <div className="p-4 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
          <span>
            Historical Protection: Leave Type IDs are permanent and immutable to safeguard existing Leave Balances and Leave Records.
          </span>
          <span className="font-mono text-[11px] font-semibold text-slate-700">
            Active Types: {leaveTypes.filter((l) => l.status === 'Active').length}
          </span>
        </div>
      </div>

      {/* ADD / EDIT LEAVE TYPE MODAL */}
      {showLtModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl p-6 shadow-xl space-y-5 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-100 text-blue-700 rounded-xl">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {isEditingModal ? `Edit Leave Type (${ltForm.leaveTypeId})` : 'Create New Leave Type'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isEditingModal
                      ? 'Update leave configuration, default quotas, and policy options.'
                      : 'Define a new dynamic Leave Type. Leave Type ID will be permanently assigned.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLtModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveLeaveType} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Leave Type ID (Immutable) */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Leave Type ID <span className="text-slate-400 text-[10px] lowercase">(permanent)</span>
                  </label>
                  <input
                    type="text"
                    disabled
                    value={ltForm.leaveTypeId}
                    className="w-full py-2 px-3 bg-slate-100 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-700 cursor-not-allowed"
                  />
                </div>

                {/* Status */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Status <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={ltForm.status}
                    onChange={(e) => setLtForm({ ...ltForm, status: e.target.value as any })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>

                {/* Leave Type Name */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Leave Type Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={ltForm.leaveTypeName}
                    onChange={(e) => setLtForm({ ...ltForm, leaveTypeName: e.target.value })}
                    placeholder="e.g. Special Leave"
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                {/* Leave Code */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Leave Code <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={ltForm.leaveCode}
                    onChange={(e) => setLtForm({ ...ltForm, leaveCode: e.target.value })}
                    placeholder="e.g. SPL"
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                {/* Category (Controlled Dropdown with 4 Choices) */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Leave Category <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={
                      ltForm.category === 'Eid Leaves' || (ltForm.category as string) === 'Eid Leave'
                        ? 'Islamic Holidays'
                        : ltForm.category
                    }
                    onChange={(e) => setLtForm({ ...ltForm, category: e.target.value as any })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                  >
                    <option value="Card Leaves">Card Leave</option>
                    <option value="Monthly Off Leaves">Monthly Off</option>
                    <option value="Gazetted Leaves">Gazetted Leave</option>
                    <option value="Islamic Holidays">Islamic Holidays</option>
                  </select>
                </div>

                {/* Quota Type */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Quota Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={ltForm.quotaType}
                    onChange={(e) =>
                      setLtForm({
                        ...ltForm,
                        quotaType: e.target.value as any,
                        maximumQuota: e.target.value === 'Unlimited' ? 'Unlimited' : (ltForm.maximumQuota === 'Unlimited' ? 5 : (ltForm.maximumQuota || 5)),
                      })
                    }
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="Standard">Standard</option>
                    <option value="Unlimited">Unlimited</option>
                  </select>
                </div>

                {/* Maximum Quota (Validation Limit Only) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Maximum Quota (Days) <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] text-blue-600 font-medium">Validation limit only</span>
                  </div>
                  <input
                    type="number"
                    disabled={ltForm.quotaType === 'Unlimited'}
                    min={0}
                    value={ltForm.quotaType === 'Unlimited' ? 'Unlimited' : ltForm.maximumQuota}
                    onFocus={selectOnFocus}
                    onChange={(e) => setLtForm({ ...ltForm, maximumQuota: e.target.value })}
                    placeholder="e.g. 37 for AL, 10 for CL, 8 for SL"
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Maximum limit allowed for employee assignment. Initial employee quota is always 0.
                  </p>
                </div>

                {/* Maximum Allowed Per Request */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Max Allowed Per Request <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={ltForm.maxAllowedPerRequest}
                    onFocus={selectOnFocus}
                    onChange={(e) => setLtForm({ ...ltForm, maxAllowedPerRequest: e.target.value })}
                    placeholder="e.g. 5"
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                {/* Minimum Service Days */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Minimum Service Days <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] text-blue-600 font-medium">Default: 1</span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    required
                    value={ltForm.minimumServiceDays}
                    onFocus={selectOnFocus}
                    onChange={(e) => setLtForm({ ...ltForm, minimumServiceDays: e.target.value })}
                    placeholder="e.g. 365 for AL, 1 for other types"
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    Employee service required (Joining Date → Current Date) before this leave can be assigned.
                  </p>
                </div>

                {/* Expiry Rule */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Expiry Rule
                  </label>
                  <select
                    value={ltForm.expiryRule}
                    onChange={(e) => setLtForm({ ...ltForm, expiryRule: e.target.value })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="None">None (Does Not Expire)</option>
                    <option value="Fiscal Year End">Fiscal Year End</option>
                    <option value="Calendar Year End">Calendar Year End</option>
                    <option value="Monthly End">Monthly End</option>
                  </select>
                </div>

                {/* Display Order */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    value={ltForm.displayOrder}
                    onFocus={selectOnFocus}
                    onChange={(e) => setLtForm({ ...ltForm, displayOrder: e.target.value })}
                    className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Policy Checkboxes */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={ltForm.allowCombinedLeave}
                    onChange={(e) => setLtForm({ ...ltForm, allowCombinedLeave: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Allow in Combined Leave Requests</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={ltForm.allowCarryForward}
                    onChange={(e) => setLtForm({ ...ltForm, allowCarryForward: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Allow Carry Forward to Next Fiscal Year</span>
                </label>

                {ltForm.allowCarryForward && (
                  <div className="pl-6 pt-1 animate-fadeIn">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Maximum Carry Forward (Days)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={ltForm.maximumCarryForward}
                      onFocus={selectOnFocus}
                      onChange={(e) => setLtForm({ ...ltForm, maximumCarryForward: e.target.value })}
                      placeholder="e.g. 10 for AL"
                      className="w-48 py-1.5 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono font-bold"
                    />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Leave balance up to this maximum quantity will be eligible to carry forward into the next Financial Year. (AL default: 10).
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowLtModal(false)}
                  className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={savingLt}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {savingLt ? 'Saving Configuration...' : isEditingModal ? 'Save Changes' : 'Create Leave Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CHANGE 1 — DELETE LEAVE TYPE CONFIRMATION MODAL */}
      {deletingLt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">Delete Leave Type</h3>
                <p className="text-xs text-slate-500">
                  Are you sure you want to permanently delete the leave type{' '}
                  <span className="font-semibold text-slate-800">
                    "{deletingLt.leaveTypeName}" ({deletingLt.leaveTypeId})
                  </span>
                  ? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 space-y-1">
              <div>
                <span className="font-semibold text-slate-700">Category:</span>{' '}
                {deletingLt.category === 'Eid Leaves' || (deletingLt.category as string) === 'Eid Leave'
                  ? 'Islamic Holidays'
                  : deletingLt.category}
              </div>
              <div>
                <span className="font-semibold text-slate-700">Quota Type:</span> {deletingLt.quotaType} (
                {deletingLt.quotaType === 'Unlimited' ? 'Unlimited' : `${deletingLt.maximumQuota} Days`})
              </div>
              <div>
                <span className="font-semibold text-slate-700">Status:</span> {deletingLt.status}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingLt(null)}
                className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDeleteLt}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete Leave Type'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
