import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { DesignationMonthlyOffConfig, Designation, Employee } from '../../types';
import { hasSubModulePermission } from '../../utils/permissionUtils';
import { queryByActiveFarmScope } from '../../utils/farmQueryUtils';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';
import {
  Sliders,
  Plus,
  Edit2,
  Trash2,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  Info,
  Building2,
  Check,
  Shield,
  Layers,
} from 'lucide-react';

export const MonthlyOffConfigurationSubmodule: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const canManage = hasSubModulePermission(
    userProfile,
    'leaves',
    'monthly_off_config',
    'manage_monthly_off'
  );

  // Master State
  const [configs, setConfigs] = useState<DesignationMonthlyOffConfig[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Inactive'>('ALL');

  // Notifications
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // Add Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addDesignationId, setAddDesignationId] = useState('');
  const [addMaxAllowance, setAddMaxAllowance] = useState('1');
  const [addStatus, setAddStatus] = useState<'Active' | 'Inactive'>('Active');
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Edit Modal State
  const [editingConfig, setEditingConfig] = useState<DesignationMonthlyOffConfig | null>(null);
  const [editMaxAllowance, setEditMaxAllowance] = useState('1');
  const [editStatus, setEditStatus] = useState<'Active' | 'Inactive'>('Active');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  // Delete Modal State
  const [deletingConfig, setDeletingConfig] = useState<DesignationMonthlyOffConfig | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load Configurations, Designations, and Employees from Firestore
  const loadData = async () => {
    setLoading(true);
    try {
      const [configSnap, desigSnap, empList] = await Promise.all([
        getDocs(collection(db, 'DesignationMonthlyOffConfigs')),
        getDocs(collection(db, 'Designations')),
        queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId).catch(() => []),
      ]);

      const configList = configSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ...data,
        } as DesignationMonthlyOffConfig;
      });
      configList.sort((a, b) => a.designationName.localeCompare(b.designationName));
      setConfigs(configList);

      const desigList = desigSnap.docs.map((d) => d.data() as Designation);
      desigList.sort((a, b) => a.designationName.localeCompare(b.designationName));
      setDesignations(desigList);

      setEmployees(empList);
    } catch (err: any) {
      console.error('Failed to load Designation Monthly Off Configurations:', err);
      setNotification({
        type: 'error',
        text: 'Failed to load configurations: ' + (err?.message || 'Unknown error'),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile, selectedFarmId, farmContextVersion]);

  // Filtered designations available for new configurations:
  // ONLY Active designations that do not already have an existing configuration
  const availableActiveDesignations = useMemo(() => {
    const configuredDesignationIds = new Set(
      configs.map((c) => (c.designationId || c.id).trim().toLowerCase())
    );
    const configuredNames = new Set(
      configs.map((c) => c.designationName.trim().toLowerCase())
    );

    return designations.filter((d) => {
      if (d.status !== 'Active') return false;
      const dIdClean = d.designationId.trim().toLowerCase();
      const dNameClean = d.designationName.trim().toLowerCase();
      return !configuredDesignationIds.has(dIdClean) && !configuredNames.has(dNameClean);
    });
  }, [designations, configs]);

  // Filtered configuration records for display
  const filteredConfigs = useMemo(() => {
    return configs.filter((c) => {
      const matchesSearch =
        c.designationName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.designationId.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus = statusFilter === 'ALL' || c.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [configs, searchQuery, statusFilter]);

  // Count employees assigned to a designation
  const getAssignedEmployeeCount = (desigName: string) => {
    const clean = desigName.trim().toLowerCase();
    return employees.filter(
      (e) => (e.designation || '').trim().toLowerCase() === clean
    ).length;
  };

  // Validation helper for allowance numeric input
  const validateAllowanceInput = (val: string): { valid: boolean; num?: number; error?: string } => {
    const trimmed = val.trim();
    if (!trimmed) {
      return { valid: false, error: 'Maximum Monthly Off allowance is required.' };
    }
    const num = Number(trimmed);
    if (isNaN(num)) {
      return { valid: false, error: 'Maximum Monthly Off allowance must be a valid number.' };
    }
    if (!Number.isInteger(num)) {
      return { valid: false, error: 'Maximum Monthly Off allowance must be a whole integer (decimals are not permitted).' };
    }
    if (num <= 0) {
      return { valid: false, error: 'Maximum Monthly Off allowance must be a positive integer (minimum 1).' };
    }
    if (num > 31) {
      return { valid: false, error: 'Maximum Monthly Off allowance cannot exceed 31 days per month.' };
    }
    return { valid: true, num };
  };

  // Handle Add Configuration
  const handleOpenAddModal = () => {
    if (!canManage) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to manage Monthly Off configurations.' });
      return;
    }
    setAddError(null);
    setAddMaxAllowance('1');
    setAddStatus('Active');
    if (availableActiveDesignations.length > 0) {
      setAddDesignationId(availableActiveDesignations[0].designationId);
    } else {
      setAddDesignationId('');
    }
    setIsAddModalOpen(true);
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      setAddError('Permission denied: you do not have permission to add Monthly Off configurations.');
      return;
    }
    setAddError(null);

    if (!addDesignationId) {
      setAddError('Please select an active designation.');
      return;
    }

    const valResult = validateAllowanceInput(addMaxAllowance);
    if (!valResult.valid || valResult.num === undefined) {
      setAddError(valResult.error || 'Invalid allowance input.');
      return;
    }

    const targetDesig = designations.find((d) => d.designationId === addDesignationId);
    if (!targetDesig) {
      setAddError('Selected designation is not found.');
      return;
    }

    // Check duplicate prevention
    const isDuplicate = configs.some(
      (c) =>
        c.designationId.toLowerCase().trim() === targetDesig.designationId.toLowerCase().trim() ||
        c.designationName.toLowerCase().trim() === targetDesig.designationName.toLowerCase().trim()
    );
    if (isDuplicate) {
      setAddError(`A configuration for designation "${targetDesig.designationName}" already exists.`);
      return;
    }

    setIsSubmittingAdd(true);
    try {
      const nowIso = new Date().toISOString();
      const docId = targetDesig.designationId;
      const newConfig: DesignationMonthlyOffConfig = {
        id: docId,
        designationId: targetDesig.designationId,
        designationName: targetDesig.designationName,
        maxMonthlyOffPerMonth: valResult.num,
        status: addStatus,
        createdBy: userProfile?.email || 'Authorized User',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await withExponentialBackoff(() =>
        setDoc(doc(db, 'DesignationMonthlyOffConfigs', docId), removeUndefinedFields(newConfig))
      );

      setNotification({
        type: 'success',
        text: `Configuration for "${targetDesig.designationName}" added successfully with ${valResult.num} Monthly Off(s) per month.`,
      });
      setIsAddModalOpen(false);
      loadData();
    } catch (err: any) {
      console.error('Error creating Designation Monthly Off Config:', err);
      setAddError('Failed to save configuration: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Handle Edit Configuration
  const handleOpenEditModal = (config: DesignationMonthlyOffConfig) => {
    if (!canManage) return;
    setEditingConfig(config);
    setEditMaxAllowance(String(config.maxMonthlyOffPerMonth));
    setEditStatus(config.status);
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      setEditError('Permission denied: you do not have permission to edit Monthly Off configurations.');
      return;
    }
    if (!editingConfig) return;
    setEditError(null);

    const valResult = validateAllowanceInput(editMaxAllowance);
    if (!valResult.valid || valResult.num === undefined) {
      setEditError(valResult.error || 'Invalid allowance input.');
      return;
    }

    setIsSubmittingEdit(true);
    try {
      const nowIso = new Date().toISOString();
      const updatedConfig: DesignationMonthlyOffConfig = {
        ...editingConfig,
        maxMonthlyOffPerMonth: valResult.num,
        status: editStatus,
        updatedAt: nowIso,
      };

      await withExponentialBackoff(() =>
        setDoc(doc(db, 'DesignationMonthlyOffConfigs', editingConfig.id), removeUndefinedFields(updatedConfig))
      );

      setNotification({
        type: 'success',
        text: `Configuration for "${editingConfig.designationName}" updated to ${valResult.num} Monthly Off(s) per month (${editStatus}).`,
      });
      setEditingConfig(null);
      loadData();
    } catch (err: any) {
      console.error('Error updating Designation Monthly Off Config:', err);
      setEditError('Failed to update configuration: ' + (err?.message || 'Unknown error'));
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  // Handle Delete Configuration
  const handleConfirmDelete = async () => {
    if (!canManage || !deletingConfig) return;
    setIsDeleting(true);
    try {
      await withExponentialBackoff(() =>
        deleteDoc(doc(db, 'DesignationMonthlyOffConfigs', deletingConfig.id))
      );

      setNotification({
        type: 'success',
        text: `Configuration for "${deletingConfig.designationName}" deleted. Employees with this designation will now revert to the default allowance of 1 Monthly Off per month. Historical records are preserved.`,
      });
      setDeletingConfig(null);
      loadData();
    } catch (err: any) {
      console.error('Error deleting Designation Monthly Off Config:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete configuration: ' + (err?.message || 'Unknown error'),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Submodule Header & Summary */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Monthly Off Configuration
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure maximum Monthly Off allowance per calendar month based on employee designation.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 transition cursor-pointer disabled:opacity-60"
            title="Refresh configurations"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={handleOpenAddModal}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Configuration</span>
            </button>
          )}
        </div>
      </div>

      {/* Default Rule Information Banner */}
      <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-4 flex items-start gap-3 shadow-2xs">
        <Info className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-900 space-y-1">
          <p className="font-bold">System Default Allowance Rule (Backward-Compatible)</p>
          <p className="text-amber-800 leading-relaxed">
            Non-configured designations and newly created designations automatically receive the system default allowance of{' '}
            <strong className="font-semibold text-amber-950">1 Monthly Off per calendar month</strong>. Deleting an existing configuration immediately reverts employees of that designation to the default allowance of 1, without modifying historical leave records or transactions.
          </p>
        </div>
      </div>

      {/* Notification Toast */}
      {notification && (
        <div
          className={`p-4 rounded-2xl flex items-center justify-between gap-3 text-xs shadow-xs border ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : notification.type === 'warning'
              ? 'bg-amber-50 text-amber-900 border-amber-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-semibold">{notification.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-xs font-bold underline opacity-70 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by designation name..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 bg-slate-50/50"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-xs text-slate-500 font-medium">Status:</span>
          <div className="inline-flex rounded-xl p-0.5 bg-slate-100 border border-slate-200 text-xs">
            {(['ALL', 'Active', 'Inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Configurations Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <th className="px-4 py-3.5">#</th>
                <th className="px-4 py-3.5">Designation Name</th>
                <th className="px-4 py-3.5 text-center">Max Monthly Off / Month</th>
                <th className="px-4 py-3.5 text-center">Active Staff Assigned</th>
                <th className="px-4 py-3.5 text-center">Status</th>
                <th className="px-4 py-3.5">Last Updated</th>
                <th className="px-4 py-3.5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                    <span>Loading designation configurations...</span>
                  </td>
                </tr>
              ) : filteredConfigs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                    <Sliders className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    <p className="font-semibold text-slate-700">No Designation Configurations Found</p>
                    <p className="text-[11px] text-slate-500 mt-1 max-w-md mx-auto">
                      {searchQuery || statusFilter !== 'ALL'
                        ? 'No configurations matched your current filter criteria.'
                        : 'No custom designations are configured yet. All designations currently use the default allowance of 1 Monthly Off per calendar month.'}
                    </p>
                    {canManage && availableActiveDesignations.length > 0 && (
                      <button
                        type="button"
                        onClick={handleOpenAddModal}
                        className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add First Configuration</span>
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredConfigs.map((cfg, idx) => {
                  const assignedCount = getAssignedEmployeeCount(cfg.designationName);
                  return (
                    <tr key={cfg.id} className="hover:bg-slate-50/70 transition">
                      <td className="px-4 py-3 text-slate-400 font-mono text-[11px]">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 text-xs">
                          {cfg.designationName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          ID: {cfg.designationId}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200 font-mono">
                          {cfg.maxMonthlyOffPerMonth} Day{cfg.maxMonthlyOffPerMonth === 1 ? '' : 's'} / Month
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex items-center gap-1 text-slate-700 font-semibold font-mono text-xs">
                          <Building2 className="w-3.5 h-3.5 text-slate-400" />
                          {assignedCount} Staff
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            cfg.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              cfg.status === 'Active' ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                          {cfg.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-500 text-[11px]">
                        <div>{new Date(cfg.updatedAt || cfg.createdAt).toLocaleDateString()}</div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[140px]" title={cfg.createdBy}>
                          by {cfg.createdBy}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          {canManage ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(cfg)}
                                className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                                title="Edit configuration"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingConfig(cfg)}
                                className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Delete configuration"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <span className="text-slate-400 text-[10px] italic">Read Only</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Summary */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-600">
          <span>
            Total Configured Designations: <strong className="font-mono text-blue-700">{configs.length}</strong>
          </span>
          <span className="text-[11px] text-slate-400">
            {availableActiveDesignations.length} active designation(s) available to configure
          </span>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* ADD CONFIGURATION MODAL */}
      {/* ========================================================================= */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900">Add Designation Configuration</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {addError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-800">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleSaveAdd} className="space-y-4 text-xs">
              {/* Designation Selector */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Designation <span className="text-rose-500">*</span>
                </label>
                {availableActiveDesignations.length === 0 ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs">
                    All active designations already have custom configurations or no active designations exist.
                  </div>
                ) : (
                  <select
                    value={addDesignationId}
                    onChange={(e) => setAddDesignationId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 bg-white"
                    required
                  >
                    {availableActiveDesignations.map((d) => (
                      <option key={d.designationId} value={d.designationId}>
                        {d.designationName} ({d.designationId})
                      </option>
                    ))}
                  </select>
                )}
                <p className="text-[10px] text-slate-400 mt-1">
                  Only active designations without an existing configuration are available.
                </p>
              </div>

              {/* Max Monthly Off Allowance */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Maximum Monthly Off per Month <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  step="1"
                  value={addMaxAllowance}
                  onChange={(e) => setAddMaxAllowance(e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono font-bold text-slate-900"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Must be a positive whole integer (e.g. 1, 2, 3, 4, 5). Zero, negative numbers, and decimals are rejected.
                </p>
              </div>

              {/* Status Selector */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Configuration Status <span className="text-rose-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAddStatus('Active')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      addStatus === 'Active'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${addStatus === 'Active' ? 'opacity-100' : 'opacity-0'}`} />
                    <span>Active</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddStatus('Inactive')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      addStatus === 'Inactive'
                        ? 'bg-slate-100 border-slate-400 text-slate-800'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${addStatus === 'Inactive' ? 'opacity-100' : 'opacity-0'}`} />
                    <span>Inactive</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  If Inactive, employees with this designation will use the default allowance of 1 Monthly Off.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  disabled={isSubmittingAdd}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdd || availableActiveDesignations.length === 0}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  {isSubmittingAdd ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Configuration</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT CONFIGURATION MODAL */}
      {/* ========================================================================= */}
      {editingConfig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit2 className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900">Edit Configuration</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingConfig(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-800">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
              {/* Designation Name (Read-Only) */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Designation Name
                </label>
                <input
                  type="text"
                  value={editingConfig.designationName}
                  disabled
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 text-slate-600 font-semibold cursor-not-allowed"
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Designation identity is permanent. To configure another designation, create a new configuration.
                </p>
              </div>

              {/* Max Monthly Off Allowance */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Maximum Monthly Off per Month <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  step="1"
                  value={editMaxAllowance}
                  onChange={(e) => setEditMaxAllowance(e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono font-bold text-slate-900"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Must be a positive whole integer. Zero, negative numbers, and decimals are rejected.
                </p>
              </div>

              {/* Status Selector */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Configuration Status <span className="text-rose-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditStatus('Active')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      editStatus === 'Active'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${editStatus === 'Active' ? 'opacity-100' : 'opacity-0'}`} />
                    <span>Active</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditStatus('Inactive')}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                      editStatus === 'Inactive'
                        ? 'bg-slate-100 border-slate-400 text-slate-800'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Check className={`w-3.5 h-3.5 ${editStatus === 'Inactive' ? 'opacity-100' : 'opacity-0'}`} />
                    <span>Inactive</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingConfig(null)}
                  disabled={isSubmittingEdit}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  {isSubmittingEdit ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <span>Update Configuration</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DELETE CONFIGURATION CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {deletingConfig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-5 animate-in fade-in zoom-in-95">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Configuration</h3>
                <p className="text-xs text-slate-500">
                  {deletingConfig.designationName}
                </p>
              </div>
            </div>

            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-xs text-amber-900">
              <div className="flex items-center gap-1.5 font-bold text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Default Allowance Reversion Notice</span>
              </div>
              <p className="text-amber-800 leading-relaxed">
                Deleting this configuration will immediately revert all employees with designation{' '}
                <strong className="font-semibold text-amber-950">"{deletingConfig.designationName}"</strong>{' '}
                to the default allowance of{' '}
                <strong className="font-semibold text-amber-950">1 Monthly Off per calendar month</strong>.
              </p>
              <p className="text-emerald-800 font-medium pt-1 border-t border-amber-200/60 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Historical leave records, transactions, and balances remain 100% preserved.</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeletingConfig(null)}
                disabled={isDeleting}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Delete Configuration</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
