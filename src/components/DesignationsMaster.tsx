import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Designation, Employee } from '../types';
import { hasPermission } from '../utils/permissionUtils';
import { queryByActiveFarmScope } from '../utils/farmQueryUtils';
import {
  Layers,
  Shield,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Plus,
  Edit2,
  Trash2,
  Users,
  X,
  Lock,
  Power,
  Info,
} from 'lucide-react';

export const DesignationsMaster: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const canManageDesignations = hasPermission(userProfile, 'designations', 'manage');
  const canViewDesignations = hasPermission(userProfile, 'designations', 'view') || canManageDesignations;
  const isPM = canManageDesignations;

  const [designations, setDesignations] = useState<Designation[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Inactive'>('ALL');
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // Add Designation Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addStatus, setAddStatus] = useState<'Active' | 'Inactive'>('Active');
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Edit Designation Modal State
  const [editingDesignation, setEditingDesignation] = useState<Designation | null>(null);
  const [editName, setEditName] = useState('');
  const [editStatus, setEditStatus] = useState<'Active' | 'Inactive'>('Active');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  // Delete Designation Modal State
  const [deletingDesignation, setDeletingDesignation] = useState<Designation | null>(null);
  const [inUseEmployees, setInUseEmployees] = useState<Employee[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load Designations and Employees from Firestore
  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Fetch Designations
      const dSnap = await getDocs(collection(db, 'Designations'));
      const list = dSnap.docs.map((d) => d.data() as Designation);
      list.sort((a, b) => a.designationName.localeCompare(b.designationName));
      setDesignations(list);

      // 2. Fetch Employees scoped to active farm context to calculate real-time usage counts
      const empList = userProfile
        ? await queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId).catch(() => [])
        : [];
      setEmployees(empList);
    } catch (err: any) {
      console.error('Failed to load designations data:', err);
      setNotification({
        type: 'error',
        text: 'Failed to load designations: ' + (err?.message || ''),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile, selectedFarmId, farmContextVersion]);

  // Helper to get count of employees assigned to a designation
  const getAssignedEmployeeCount = (desigName: string) => {
    const clean = desigName.trim().toLowerCase();
    return employees.filter((e) => (e.designation || '').trim().toLowerCase() === clean).length;
  };

  // Helper to get sample employee names assigned to a designation
  const getAssignedEmployees = (desigName: string) => {
    const clean = desigName.trim().toLowerCase();
    return employees.filter((e) => (e.designation || '').trim().toLowerCase() === clean);
  };

  // 1. Handle Add Designation
  const handleOpenAddModal = () => {
    setAddName('');
    setAddStatus('Active');
    setAddError(null);
    setIsAddModalOpen(true);
  };

  const handleCreateDesignation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) return;

    const trimmedName = addName.trim();
    if (!trimmedName) {
      setAddError('Designation Name is required.');
      return;
    }

    // Duplicate check (case-insensitive)
    const duplicate = designations.find(
      (d) => d.designationName.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      setAddError(`A designation with the name "${duplicate.designationName}" already exists.`);
      return;
    }

    setIsSubmittingAdd(true);
    setAddError(null);

    try {
      // Generate Next Designation ID (e.g., DESIG-029)
      let maxNum = 0;
      designations.forEach((d) => {
        const match = d.designationId.match(/DESIG-(\d+)/i);
        if (match) {
          const n = parseInt(match[1], 10);
          if (!isNaN(n) && n > maxNum) maxNum = n;
        }
      });
      const nextId = `DESIG-${String(maxNum + 1).padStart(3, '0')}`;
      const now = new Date().toISOString();

      const newDesig: Designation = {
        designationId: nextId,
        designationName: trimmedName,
        status: addStatus,
        createdBy: userProfile?.name || 'Production Manager',
        createdDate: now,
        lastUpdated: now,
      };

      await setDoc(doc(db, 'Designations', nextId), newDesig);

      setNotification({
        type: 'success',
        text: `Designation "${trimmedName}" (${nextId}) added successfully.`,
      });
      setIsAddModalOpen(false);
      await loadData();
    } catch (err: any) {
      console.error('Error creating designation:', err);
      setAddError('Failed to create designation: ' + (err?.message || ''));
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // 2. Handle Edit Designation
  const handleOpenEditModal = (desig: Designation) => {
    setEditingDesignation(desig);
    setEditName(desig.designationName);
    setEditStatus(desig.status);
    setEditError(null);
  };

  const handleUpdateDesignation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM || !editingDesignation) return;

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError('Designation Name is required.');
      return;
    }

    // Duplicate check excluding self
    const duplicate = designations.find(
      (d) =>
        d.designationId !== editingDesignation.designationId &&
        d.designationName.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      setEditError(`Another designation with the name "${duplicate.designationName}" already exists.`);
      return;
    }

    setIsSubmittingEdit(true);
    setEditError(null);

    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'Designations', editingDesignation.designationId), {
        designationName: trimmedName,
        status: editStatus,
        lastUpdated: now,
      });

      setNotification({
        type: 'success',
        text: `Designation "${trimmedName}" updated successfully.`,
      });
      setEditingDesignation(null);
      await loadData();
    } catch (err: any) {
      console.error('Error updating designation:', err);
      setEditError('Failed to update designation: ' + (err?.message || ''));
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  // 3. Handle Delete Designation
  const handleOpenDeleteModal = (desig: Designation) => {
    const assigned = getAssignedEmployees(desig.designationName);
    setInUseEmployees(assigned);
    setDeletingDesignation(desig);
  };

  const handleConfirmDelete = async () => {
    if (!isPM || !deletingDesignation) return;

    // Strict safety check: double verify in-use count before deleting
    const assigned = getAssignedEmployees(deletingDesignation.designationName);
    if (assigned.length > 0) {
      setInUseEmployees(assigned);
      setNotification({
        type: 'warning',
        text: `Cannot delete "${deletingDesignation.designationName}": Currently assigned to ${assigned.length} employee(s). Set to Inactive instead.`,
      });
      return;
    }

    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'Designations', deletingDesignation.designationId));
      setNotification({
        type: 'success',
        text: `Designation "${deletingDesignation.designationName}" was permanently deleted.`,
      });
      setDeletingDesignation(null);
      await loadData();
    } catch (err: any) {
      console.error('Error deleting designation:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete designation: ' + (err?.message || ''),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // 4. Handle Quick Active/Inactive Toggle
  const handleToggleStatus = async (desig: Designation) => {
    if (!isPM) return;
    const newStatus: 'Active' | 'Inactive' = desig.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'Designations', desig.designationId), {
        status: newStatus,
        lastUpdated: new Date().toISOString(),
      });
      setNotification({
        type: 'success',
        text: `Designation "${desig.designationName}" status set to ${newStatus}.`,
      });
      await loadData();
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: 'Failed to update designation status: ' + (err?.message || ''),
      });
    }
  };

  // Filtered designations
  const filteredDesignations = designations.filter((d) => {
    const matchSearch =
      d.designationName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      d.designationId.toLowerCase().includes(searchQuery.toLowerCase());
    const matchStatus = statusFilter === 'ALL' || d.status === statusFilter;
    return matchSearch && matchStatus;
  });

  // Summary counts
  const totalCount = designations.length;
  const activeCount = designations.filter((d) => d.status === 'Active').length;
  const inactiveCount = designations.filter((d) => d.status === 'Inactive').length;
  const totalStaffCount = employees.length;

  if (!canViewDesignations) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          You do not have permission to view or manage Designations.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            Designations Master
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure company-wide designations for Grand Parent poultry farm personnel. Add, edit, delete, or toggle active/inactive status.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {canManageDesignations && (
            <button
              onClick={handleOpenAddModal}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Designation</span>
            </button>
          )}
          <button
            onClick={loadData}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
            title="Refresh designations and employee usage"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Global Notifications */}
      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 shadow-sm ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : notification.type === 'warning'
              ? 'bg-amber-50 text-amber-800 border border-amber-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="font-medium">{notification.text}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-sm">
          <span className="text-[11px] font-semibold text-slate-500 uppercase block">Total Designations</span>
          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">{totalCount}</span>
        </div>
        <div className="p-4 bg-white border border-emerald-100 rounded-2xl shadow-sm">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase block">Active Designations</span>
          <span className="text-xl font-bold font-mono text-emerald-600 mt-1 block">{activeCount}</span>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-sm">
          <span className="text-[11px] font-semibold text-slate-500 uppercase block">Inactive Designations</span>
          <span className="text-xl font-bold font-mono text-slate-600 mt-1 block">{inactiveCount}</span>
        </div>
        <div className="p-4 bg-white border border-blue-100 rounded-2xl shadow-sm">
          <span className="text-[11px] font-semibold text-blue-700 uppercase block">Total Employees</span>
          <span className="text-xl font-bold font-mono text-blue-600 mt-1 block">{totalStaffCount}</span>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white border border-slate-200 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm">
        <div className="relative w-full sm:max-w-md">
          <input
            type="text"
            data-search-box="true"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by designation name or ID (e.g., DESIG-001)..."
            className="w-full pl-3.5 pr-3.5 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
          />
        </div>

        <div className="flex items-center gap-1.5 w-full sm:w-auto self-end">
          {(['ALL', 'Active', 'Inactive'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                statusFilter === status
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
            >
              {status === 'ALL' ? 'All Status' : status}
            </button>
          ))}
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">Designation ID</th>
                <th className="px-4 py-3 font-semibold">Designation Name</th>
                <th className="px-4 py-3 font-semibold">Assigned Staff</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                {canManageDesignations && <th className="px-4 py-3 font-semibold text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                    Loading designations...
                  </td>
                </tr>
              ) : filteredDesignations.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                    No designations found matching the criteria.
                  </td>
                </tr>
              ) : (
                filteredDesignations.map((d, index) => {
                  const assignedCount = getAssignedEmployeeCount(d.designationName);
                  const isAssigned = assignedCount > 0;

                  return (
                    <tr key={d.designationId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 text-slate-400 font-mono text-[11px]">
                        {index + 1}
                      </td>
                      <td className="px-4 py-3 font-mono font-bold text-blue-600">
                        {d.designationId}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {d.designationName}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium border ${
                            isAssigned
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          <Users className="w-3 h-3" />
                          <span>{assignedCount} {assignedCount === 1 ? 'Employee' : 'Employees'}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {canManageDesignations ? (
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(d)}
                            title={`Click to set status to ${d.status === 'Active' ? 'Inactive' : 'Active'}`}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold border transition cursor-pointer ${
                              d.status === 'Active'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            <span>{d.status}</span>
                          </button>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold border ${
                              d.status === 'Active'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-slate-100 border-slate-200 text-slate-500'
                            }`}
                          >
                            <span>{d.status}</span>
                          </span>
                        )}
                      </td>
                      {canManageDesignations && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Edit Action */}
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(d)}
                              title="Edit Designation Name & Status"
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200 transition cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete Action */}
                            <button
                              type="button"
                              onClick={() => handleOpenDeleteModal(d)}
                              title={
                                isAssigned
                                  ? 'Designation is in use by employees (inactivate instead)'
                                  : 'Delete Designation'
                              }
                              className={`p-1.5 rounded-lg border transition cursor-pointer ${
                                isAssigned
                                  ? 'bg-slate-50 hover:bg-amber-50 text-slate-400 hover:text-amber-700 border-slate-200'
                                  : 'bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-600 border-slate-200'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: ADD DESIGNATION                                                  */}
      {/* ========================================================================= */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Add New Designation</h3>
                  <p className="text-[11px] text-slate-500">Create a permanent standardized designation record.</p>
                </div>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {addError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleCreateDesignation} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Designation Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={addName}
                  onChange={(e) => setAddName(e.target.value)}
                  placeholder="e.g., Senior Farm Supervisor"
                  required
                  autoFocus
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={addStatus}
                  onChange={(e) => setAddStatus(e.target.value as 'Active' | 'Inactive')}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="Active">Active (Available for assignment to employees)</option>
                  <option value="Inactive">Inactive (Hidden from new assignments)</option>
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Active designations will immediately be selectable when creating or editing employees.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  disabled={isSubmittingAdd}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdd}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingAdd ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Save Designation</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: EDIT DESIGNATION                                                 */}
      {/* ========================================================================= */}
      {editingDesignation && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                  <Edit2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Edit Designation</h3>
                  <p className="text-[11px] text-slate-500 font-mono">
                    ID: {editingDesignation.designationId}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setEditingDesignation(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleUpdateDesignation} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Designation Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Designation Name"
                  required
                  autoFocus
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'Active' | 'Inactive')}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Inactive designations remain preserved in existing employee records but are disabled for new assignments.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingDesignation(null)}
                  disabled={isSubmittingEdit}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingEdit ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Update Designation</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: DELETE CONFIRMATION OR IN-USE INTEGRITY WARNING                  */}
      {/* ========================================================================= */}
      {deletingDesignation && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4 animate-fadeIn">
            {inUseEmployees.length > 0 ? (
              // CASE A: BLOCKED DUE TO ACTIVE USAGE (PROTECT INTEGRITY)
              <>
                <div className="flex items-center gap-3 pb-3 border-b border-amber-100">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Cannot Delete Designation</h3>
                    <p className="text-[11px] text-amber-700 font-semibold">
                      Protected by Data Integrity Rule
                    </p>
                  </div>
                </div>

                <div className="space-y-3 text-xs text-slate-600">
                  <p>
                    The designation <strong className="text-slate-900">"{deletingDesignation.designationName}"</strong> is currently assigned to{' '}
                    <strong className="text-blue-600">{inUseEmployees.length} employee(s)</strong>.
                  </p>
                  <p>
                    To maintain historical employee service records, leave ledgers, and transfer records, active designations cannot be deleted.
                  </p>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 max-h-32 overflow-y-auto space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Sample Assigned Employees:</span>
                    {inUseEmployees.slice(0, 5).map((e) => (
                      <div key={e.employeeId} className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-800">{e.employeeName}</span>
                        <span className="font-mono text-slate-500">{e.employeeId} ({e.farm})</span>
                      </div>
                    ))}
                    {inUseEmployees.length > 5 && (
                      <span className="text-[10px] text-slate-400 italic block">
                        + {inUseEmployees.length - 5} more employees
                      </span>
                    )}
                  </div>

                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-[11px] flex items-start gap-2">
                    <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Recommendation:</strong> Toggle this designation to <strong>Inactive</strong> instead. Inactive designations cannot be selected for new staff, but preserve all existing employee histories.
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setDeletingDesignation(null)}
                    className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await handleToggleStatus(deletingDesignation);
                      setDeletingDesignation(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition cursor-pointer"
                  >
                    Set to Inactive Instead
                  </button>
                </div>
              </>
            ) : (
              // CASE B: ZERO EMPLOYEES ASSIGNED (SAFE TO PERMANENTLY DELETE)
              <>
                <div className="flex items-center gap-3 pb-3 border-b border-rose-100">
                  <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Confirm Deletion</h3>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {deletingDesignation.designationId} · {deletingDesignation.designationName}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-600">
                  <p>
                    Are you sure you want to permanently delete the designation{' '}
                    <strong className="text-slate-900">"{deletingDesignation.designationName}"</strong>?
                  </p>
                  <p className="text-emerald-600 font-medium">
                    ✓ Verified: Zero active employees are currently assigned to this designation.
                  </p>
                  <p className="text-[11px] text-slate-400">
                    This action will permanently remove the designation from the database.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setDeletingDesignation(null)}
                    disabled={isDeleting}
                    className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    disabled={isDeleting}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-50 cursor-pointer"
                  >
                    {isDeleting ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Deleting...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Permanently Delete</span>
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
