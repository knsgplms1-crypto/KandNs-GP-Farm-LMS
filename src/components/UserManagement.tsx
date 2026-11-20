import React, { useState, useEffect, useMemo } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { UserProfile, Farm, SystemRole, UserPermissionsMap } from '../types';
import {
  buildCanonicalGeneralUserV3Permissions,
  hydrateUserPermissionsForEditor,
  summarizeV3Permissions,
} from '../utils/permissionUtils';
import {
  createSystemUserAccount,
  deleteSystemUserAccount,
  toggleSystemUserAccountStatus,
  updateSystemUserAccount,
} from '../services/userManagementService';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';
import {
  UserCog,
  UserPlus,
  Shield,
  CheckCircle2,
  AlertTriangle,
  X,
  Lock,
  Pencil,
  Trash2,
  UserCheck,
  UserX,
  Activity,
  RefreshCw,
  ShieldCheck,
  Eye,
  EyeOff,
  Building2,
  Mail,
  User,
  Check,
  Info,
} from 'lucide-react';

export const UserManagement: React.FC = () => {
  const { currentUser, userProfile } = useAuth();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'list' | 'enroll'>('list');

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Active' | 'Inactive'>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'Production Manager' | 'General User'>('ALL');

  // Enrollment Form State
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [role, setRole] = useState<SystemRole>('General User');
  const [selectedFarmIds, setSelectedFarmIds] = useState<string[]>([]);
  const [accountStatus, setAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Enrollment Permission Matrix State (Canonical v3, Default ON except user_management)
  const [enrollPermissions, setEnrollPermissions] = useState<UserPermissionsMap>(() =>
    buildCanonicalGeneralUserV3Permissions('all_on')
  );

  // Edit User Modal State (Includes Full Profile, Farm Scope & Permission Editing)
  const [editTargetUser, setEditTargetUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editLoginId, setEditLoginId] = useState('');
  const [editRecoveryEmail, setEditRecoveryEmail] = useState('');
  const [editRole, setEditRole] = useState<SystemRole>('General User');
  const [editFarmIds, setEditFarmIds] = useState<string[]>([]);
  const [editAccountStatus, setEditAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [editPermissions, setEditPermissions] = useState<UserPermissionsMap>(() =>
    buildCanonicalGeneralUserV3Permissions('all_off')
  );
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Delete User Modal State
  const [deleteTargetUser, setDeleteTargetUser] = useState<UserProfile | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Status toggle confirmation modal
  const [statusTargetUser, setStatusTargetUser] = useState<UserProfile | null>(null);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const activeCallerUid = userProfile?.userId || userProfile?.uid || currentUser?.uid || '';

  const loadUsersAndFarms = async () => {
    setLoading(true);
    try {
      const [uSnap, fSnap] = await Promise.all([
        getDocs(collection(db, 'Users')),
        getDocs(collection(db, 'Farms')),
      ]);

      const loadedUsers: UserProfile[] = uSnap.docs.map((d) => {
        const data = d.data() as UserProfile;
        const resolvedId = data.userId || data.uid || d.id;
        const assignedFarms = Array.isArray(data.assignedFarmIds)
          ? data.assignedFarmIds
          : data.assignedFarmId
          ? [data.assignedFarmId]
          : [];
        return {
          ...data,
          docId: d.id,
          userId: resolvedId,
          uid: data.uid || resolvedId,
          role: data.role === 'Production Manager' ? 'Production Manager' : 'General User',
          farmScope: data.role === 'Production Manager' ? 'ALL' : data.farmScope || 'SELECTED',
          assignedFarmIds: data.role === 'Production Manager' ? [] : assignedFarms,
          fullName: data.fullName || data.name || 'User',
          accountStatus: data.accountStatus || data.status || 'Active',
          createdDate: data.createdDate || data.createdAt || new Date().toISOString(),
          permissions: data.permissions,
        };
      });
      setUsers(loadedUsers);

      const loadedFarms: Farm[] = fSnap.docs.map((d) => ({
        ...(d.data() as Farm),
        farmId: d.data().farmId || d.id,
      }));
      setFarms(loadedFarms);

      if (loadedFarms.length > 0 && selectedFarmIds.length === 0) {
        setSelectedFarmIds([loadedFarms[0].farmId]);
      }
    } catch (err: any) {
      console.error('Error loading users & farms:', err);
      showNotification('error', 'Failed to load system users and farms: ' + (err.message || String(err)));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsersAndFarms();
  }, []);

  const showNotification = (type: 'success' | 'error', text: string) => {
    setNotification({ type, text });
    setTimeout(() => {
      setNotification(null);
    }, 6000);
  };

  // Handle Enroll New User (Pure Firebase Auth Secondary App + Firestore Sequence)
  const handleEnrollUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const result = await createSystemUserAccount({
        fullName,
        email,
        loginId: loginId.trim() || email.trim(),
        password,
        confirmPassword,
        recoveryEmail: recoveryEmail.trim() || email.trim(),
        role,
        assignedFarmIds: role === 'Production Manager' ? [] : selectedFarmIds,
        accountStatus,
        permissions: role === 'Production Manager' ? {} : enrollPermissions,
      });

      showNotification(
        'success',
        `${result.user.role} account for "${result.user.fullName}" created and verified successfully.`
      );
      setFullName('');
      setEmail('');
      setLoginId('');
      setPassword('');
      setConfirmPassword('');
      setRecoveryEmail('');
      setRole('General User');
      setAccountStatus('Active');
      setEnrollPermissions(buildCanonicalGeneralUserV3Permissions('all_on'));
      if (farms.length > 0) {
        setSelectedFarmIds([farms[0].farmId]);
      } else {
        setSelectedFarmIds([]);
      }
      setActiveTab('list');
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error enrolling user:', err);
      showNotification('error', 'Failed to create user account: ' + (err.message || String(err)));
    } finally {
      setSubmitting(false);
    }
  };

  // Open Edit User Modal
  const openEditModal = (u: UserProfile) => {
    setEditTargetUser(u);
    setEditFullName(u.fullName || u.name || '');
    setEditEmail(u.email || '');
    setEditLoginId(u.loginId || u.email || '');
    setEditRecoveryEmail(u.recoveryEmail || '');
    setEditRole(u.role || 'General User');
    setEditFarmIds(u.assignedFarmIds || (u.assignedFarmId ? [u.assignedFarmId] : []));
    setEditAccountStatus(u.accountStatus || u.status || 'Active');
    setEditPermissions(hydrateUserPermissionsForEditor(u));
  };

  const isEditingSelf = Boolean(
    editTargetUser &&
      activeCallerUid &&
      (editTargetUser.userId === activeCallerUid ||
        editTargetUser.uid === activeCallerUid ||
        editTargetUser.docId === activeCallerUid)
  );

  // Save Edit User (Profile, Farm Scope & Granular Permissions)
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetUser) return;

    setIsSavingEdit(true);
    try {
      await updateSystemUserAccount({
        targetUser: editTargetUser,
        fullName: editFullName,
        email: editEmail,
        loginId: editLoginId,
        recoveryEmail: editRecoveryEmail,
        role: editRole,
        assignedFarmIds: editRole === 'Production Manager' ? [] : editFarmIds,
        accountStatus: editAccountStatus,
        permissions: editRole === 'Production Manager' ? {} : editPermissions,
      });

      showNotification('success', `User "${editFullName.trim()}" and permissions updated successfully.`);
      setEditTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error updating user:', err);
      showNotification('error', 'Failed to update user: ' + (err.message || String(err)));
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Toggle Account Status
  const handleToggleStatus = async () => {
    if (!statusTargetUser) return;
    setIsTogglingStatus(true);
    try {
      const nextStatus = await toggleSystemUserAccountStatus(statusTargetUser);
      showNotification(
        'success',
        `Account status for "${statusTargetUser.fullName}" changed to ${nextStatus}.`
      );
      setStatusTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error toggling status:', err);
      showNotification('error', 'Failed to update account status: ' + (err.message || String(err)));
    } finally {
      setIsTogglingStatus(false);
    }
  };

  // Delete User
  const handleDeleteUser = async () => {
    if (!deleteTargetUser) return;
    setIsDeleting(true);
    try {
      await deleteSystemUserAccount(deleteTargetUser);
      showNotification('success', `User "${deleteTargetUser.fullName}" removed from directory.`);
      setDeleteTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error deleting user:', err);
      showNotification('error', 'Failed to delete user record: ' + (err.message || String(err)));
    } finally {
      setIsDeleting(false);
    }
  };

  const enrollSummary = useMemo(
    () => summarizeV3Permissions(enrollPermissions, role),
    [enrollPermissions, role]
  );

  const editSummary = useMemo(
    () => summarizeV3Permissions(editPermissions, editRole),
    [editPermissions, editRole]
  );

  const filteredUsers = users.filter((u) => {
    const q = searchTerm.toLowerCase();
    const nameMatch = (u.fullName || u.name || '').toLowerCase().includes(q);
    const emailMatch = (u.email || '').toLowerCase().includes(q);
    const loginMatch = (u.loginId || '').toLowerCase().includes(q);
    const statusMatch = statusFilter === 'ALL' || u.accountStatus === statusFilter || u.status === statusFilter;
    const roleMatch = roleFilter === 'ALL' || u.role === roleFilter;
    return (nameMatch || emailMatch || loginMatch) && statusMatch && roleMatch;
  });

  const pmCount = users.filter((u) => u.role === 'Production Manager').length;
  const generalCount = users.filter((u) => u.role === 'General User').length;

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-emerald-800 via-teal-800 to-slate-900 rounded-2xl p-6 text-white shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold tracking-wide uppercase mb-1">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <span>Centralized Authorization Architecture</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">System User Management</h1>
          <p className="text-slate-300 text-sm mt-1 max-w-2xl">
            Manage <strong className="text-white">Production Managers</strong> (Full Access) and{' '}
            <strong className="text-white">General Users</strong> with configurable farm scopes and module, submodule, and action permissions.
          </p>
        </div>
        <div className="flex items-center gap-3 bg-white/15 backdrop-blur-md px-4 py-2.5 rounded-xl border border-white/20">
          <Activity className="w-5 h-5 text-emerald-400 animate-pulse" />
          <div className="text-sm">
            <span className="text-slate-300 font-medium">Total Users: </span>
            <span className="font-bold text-white text-base">{users.length}</span>
            <span className="text-xs text-slate-300 ml-2">
              ({pmCount} PM, {generalCount} General)
            </span>
          </div>
        </div>
      </div>

      {/* Notification Toast */}
      {notification && (
        <div
          className={`p-4 rounded-xl flex items-center justify-between shadow-lg transition-all animate-fadeIn ${
            notification.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-3">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="font-medium text-sm">{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-600 p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-5 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-2 ${
              activeTab === 'list'
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <UserCog className="w-4 h-4" />
            <span>User Directory ({users.length})</span>
          </button>
          <button
            onClick={() => setActiveTab('enroll')}
            className={`px-5 py-2.5 rounded-xl font-semibold text-sm transition-all flex items-center gap-2 ${
              activeTab === 'enroll'
                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            <span>Add New User</span>
          </button>
        </div>
        <button
          onClick={loadUsersAndFarms}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl shadow-sm transition-all disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* Tab 1: User Directory */}
      {activeTab === 'list' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Search & Filter Toolbar */}
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="w-full md:w-80 relative">
              <input
                type="text"
                placeholder="Search by name, email, or Login ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
              />
              <User className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
            </div>
            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 uppercase">Role:</span>
                <select
                  value={roleFilter}
                  onChange={(e: any) => setRoleFilter(e.target.value)}
                  className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-medium text-slate-700 shadow-sm"
                >
                  <option value="ALL">All Roles</option>
                  <option value="Production Manager">Production Manager</option>
                  <option value="General User">General User</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 uppercase">Status:</span>
                <select
                  value={statusFilter}
                  onChange={(e: any) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-medium text-slate-700 shadow-sm"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>
          </div>

          {/* User Table */}
          {loading ? (
            <div className="py-20 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-8 h-8 text-emerald-600 animate-spin" />
              <p className="font-medium text-sm">Loading users...</p>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-20 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
              <Info className="w-8 h-8 text-slate-400" />
              <p className="font-medium text-base">No users match your search criteria.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100/70 border-b border-slate-200 text-xs font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3.5 px-4">User Name</th>
                    <th className="py-3.5 px-4">Email / Login ID</th>
                    <th className="py-3.5 px-4">System Role & Permissions</th>
                    <th className="py-3.5 px-4">Assigned Farms</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredUsers.map((u) => {
                    const isSelf = Boolean(
                      activeCallerUid &&
                        (u.userId === activeCallerUid ||
                          u.uid === activeCallerUid ||
                          u.docId === activeCallerUid)
                    );
                    const isActive = u.accountStatus === 'Active' || u.status === 'Active';
                    const isPm = u.role === 'Production Manager';
                    const assignedList = u.assignedFarmIds || [];
                    const permStats = summarizeV3Permissions(
                      isPm ? undefined : hydrateUserPermissionsForEditor(u),
                      u.role
                    );
                    return (
                      <tr key={u.userId || u.docId} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-10 h-10 rounded-full font-bold flex items-center justify-center shadow-sm shrink-0 ${
                                isPm ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {(u.fullName || u.name || 'U')[0].toUpperCase()}
                            </div>
                            <div>
                              <div className="font-bold text-slate-900 flex items-center gap-2">
                                {u.fullName || u.name}
                                {isSelf && (
                                  <span className="bg-emerald-100 text-emerald-800 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase tracking-wide">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 font-mono">
                                UID: {u.userId.substring(0, 10)}...
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-4 font-medium text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{u.email}</span>
                          </div>
                          {u.loginId && u.loginId.toLowerCase() !== (u.email || '').toLowerCase() && (
                            <div className="text-xs text-slate-500 mt-0.5 font-mono">
                              Login ID: {u.loginId}
                            </div>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1.5 font-semibold px-2.5 py-1 rounded-lg text-xs ${
                                isPm
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-blue-50 text-blue-700 border border-blue-200'
                              }`}
                            >
                              <Shield className="w-3.5 h-3.5" />
                              {u.role}
                            </span>
                            <span className="text-[11px] text-slate-500 font-medium pl-0.5">
                              {isPm
                                ? 'All modules & actions'
                                : `${permStats.enabledModules}/${permStats.totalModules} modules • ${permStats.enabledActions}/${permStats.totalActions} actions`}
                            </span>
                          </div>
                        </td>
                        <td className="py-4 px-4">
                          {isPm ? (
                            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                              All Farms (Company-Wide)
                            </span>
                          ) : assignedList.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {assignedList.map((fId) => {
                                const farmObj = farms.find((f) => f.farmId === fId);
                                return (
                                  <span
                                    key={fId}
                                    className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200 font-medium"
                                  >
                                    {farmObj ? farmObj.farmName : fId}
                                  </span>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="text-xs text-rose-500 font-medium">No farms assigned</span>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          <button
                            onClick={() => !isSelf && setStatusTargetUser(u)}
                            disabled={isSelf}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all shadow-sm disabled:opacity-60 disabled:cursor-not-allowed ${
                              isActive
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 border border-emerald-300'
                                : 'bg-rose-100 text-rose-800 hover:bg-rose-200 border border-rose-300'
                            }`}
                            title={isSelf ? 'Cannot deactivate your own account' : 'Click to toggle status'}
                          >
                            {isActive ? (
                              <UserCheck className="w-3.5 h-3.5" />
                            ) : (
                              <UserX className="w-3.5 h-3.5" />
                            )}
                            <span>{isActive ? 'Active' : 'Inactive'}</span>
                          </button>
                        </td>
                        <td className="py-4 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => openEditModal(u)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-200 rounded-lg transition-all"
                              title="Edit User & Permissions"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            {!isSelf && (
                              <button
                                onClick={() => setDeleteTargetUser(u)}
                                className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                                title="Delete User"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Add New User */}
      {activeTab === 'enroll' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 md:p-8 max-w-4xl mx-auto">
          <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-200">
            <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
              <UserPlus className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900">Enroll New System User</h2>
              <p className="text-slate-500 text-sm">
                Create a Production Manager or a General User directly via Firebase Authentication & Firestore with customized farm scopes and permissions.
              </p>
            </div>
          </div>

          <form onSubmit={handleEnrollUser} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Ali Ahmed"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Email Address <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  placeholder="e.g. user@knspoultry.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Login ID <span className="text-xs font-normal text-slate-500">(optional, defaults to email)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. ali.ahmed or user@knspoultry.com"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Recovery Email <span className="text-xs font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  type="email"
                  placeholder="Defaults to primary email"
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    placeholder="Min 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-4 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Confirm Password <span className="text-rose-500">*</span>
                </label>
                <input
                  type="password"
                  required
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm font-medium text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  System Role <span className="text-rose-500">*</span>
                </label>
                <select
                  value={role}
                  onChange={(e: any) => setRole(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
                >
                  <option value="General User">General User (Configurable Farm Scope & Permissions)</option>
                  <option value="Production Manager">Production Manager (Full Company-Wide Access)</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Account Status</label>
                <select
                  value={accountStatus}
                  onChange={(e: any) => setAccountStatus(e.target.value)}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            {/* Farm Scope Selection for General User */}
            {role === 'General User' && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    <span>
                      Assigned Farm Scope <span className="text-rose-500">*</span>
                    </span>
                  </label>
                  <span className="text-xs text-slate-500 font-medium">
                    {selectedFarmIds.length} selected (min 1 required)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                  {farms.map((f) => {
                    const isSelected = selectedFarmIds.includes(f.farmId);
                    return (
                      <button
                        key={f.farmId}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setSelectedFarmIds(selectedFarmIds.filter((id) => id !== f.farmId));
                          } else {
                            setSelectedFarmIds([...selectedFarmIds, f.farmId]);
                          }
                        }}
                        className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-900 shadow-sm'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-sm">{f.farmName}</div>
                          <div className="text-xs text-slate-500">{f.farmLocation}</div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                            isSelected ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Canonical V3 Permission Configuration */}
            <PermissionMatrixEditor
              role={role}
              permissions={enrollPermissions}
              onChange={setEnrollPermissions}
              assignedFarmCount={role === 'Production Manager' ? farms.length : selectedFarmIds.length}
              title="Module, Submodule & Action Permissions (Default ON)"
              subtitle="All allowed modules, submodules, and actions are enabled by default. User Management remains locked to Production Managers."
              maxHeightClass="max-h-96"
            />

            {/* Pre-Create Summary */}
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
              <div className="font-bold">Account Configuration Review</div>
              <div className="flex flex-wrap items-center gap-4 font-medium">
                <span>
                  Role: <strong>{role}</strong>
                </span>
                <span>
                  Farm Scope:{' '}
                  <strong>
                    {role === 'Production Manager'
                      ? 'Company-wide (All Farms)'
                      : `${selectedFarmIds.length} farm(s)`}
                  </strong>
                </span>
                <span>
                  Permissions:{' '}
                  <strong>
                    {enrollSummary.enabledModules}/{enrollSummary.totalModules} modules,{' '}
                    {enrollSummary.enabledActions}/{enrollSummary.totalActions} actions
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className="px-5 py-2.5 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 transition-all text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md shadow-emerald-600/20 transition-all text-sm flex items-center gap-2 disabled:opacity-50"
              >
                {submitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                <span>{submitting ? 'Creating User...' : 'Create User Account'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit User & Permissions Modal */}
      {editTargetUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full p-6 space-y-5 my-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <Pencil className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Edit User Account & Permissions</h3>
                  <p className="text-xs text-slate-500 font-mono">UID: {editTargetUser.userId}</p>
                </div>
              </div>
              <button onClick={() => setEditTargetUser(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            {isEditingSelf && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium rounded-xl px-4 py-3 flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Self-Modification Safeguard: You can update your profile name and contact details, but cannot modify your own System Role, Account Status, Farm Scope, or Permissions.
                </span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-5 max-h-[75vh] overflow-y-auto pr-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Login ID</label>
                  <input
                    type="text"
                    value={editLoginId}
                    onChange={(e) => setEditLoginId(e.target.value)}
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Recovery Email</label>
                  <input
                    type="email"
                    value={editRecoveryEmail}
                    onChange={(e) => setEditRecoveryEmail(e.target.value)}
                    placeholder="Optional recovery email"
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">System Role</label>
                  <select
                    value={editRole}
                    disabled={isEditingSelf}
                    onChange={(e: any) => setEditRole(e.target.value)}
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-emerald-500 shadow-sm disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="General User">General User</option>
                    <option value="Production Manager">Production Manager</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Account Status</label>
                  <select
                    value={editAccountStatus}
                    disabled={isEditingSelf}
                    onChange={(e: any) => setEditAccountStatus(e.target.value)}
                    className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              {editRole === 'General User' && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-bold text-slate-800 flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-600" />
                      <span>Assigned Farm Scope</span>
                    </label>
                    <span className="text-xs text-slate-500 font-medium">
                      {editFarmIds.length} farm(s) assigned
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {farms.map((f) => {
                      const isSel = editFarmIds.includes(f.farmId);
                      return (
                        <button
                          key={f.farmId}
                          type="button"
                          disabled={isEditingSelf}
                          onClick={() => {
                            if (isSel) {
                              setEditFarmIds(editFarmIds.filter((id) => id !== f.farmId));
                            } else {
                              setEditFarmIds([...editFarmIds, f.farmId]);
                            }
                          }}
                          className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-between transition-all disabled:opacity-60 ${
                            isSel
                              ? 'bg-emerald-50 border-emerald-500 text-emerald-900'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <div className="text-left">
                            <div>{f.farmName}</div>
                            <div className="text-[10px] font-normal text-slate-500">{f.farmLocation}</div>
                          </div>
                          {isSel && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Full Edit User Permissions Section */}
              <PermissionMatrixEditor
                role={editRole}
                permissions={editPermissions}
                onChange={setEditPermissions}
                locked={isEditingSelf}
                lockReason={
                  isEditingSelf
                    ? 'Security Safeguard: You cannot alter your own permissions.'
                    : undefined
                }
                assignedFarmCount={editRole === 'Production Manager' ? farms.length : editFarmIds.length}
                title="Edit User Permissions"
                subtitle="Add or remove modules, enable or disable submodules, and update individual action permissions."
                maxHeightClass="max-h-80"
              />

              {/* Summary Review Before Saving */}
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
                <div className="font-bold">Review Before Saving</div>
                <div className="flex flex-wrap items-center gap-4 font-medium">
                  <span>
                    Role: <strong>{editRole}</strong>
                  </span>
                  <span>
                    Status: <strong>{editAccountStatus}</strong>
                  </span>
                  <span>
                    Farm Scope:{' '}
                    <strong>
                      {editRole === 'Production Manager'
                        ? 'All Farms'
                        : `${editFarmIds.length} farm(s)`}
                    </strong>
                  </span>
                  <span>
                    Authorized:{' '}
                    <strong>
                      {editSummary.enabledModules}/{editSummary.totalModules} modules,{' '}
                      {editSummary.enabledSubModules}/{editSummary.totalSubModules} submodules,{' '}
                      {editSummary.enabledActions}/{editSummary.totalActions} actions
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditTargetUser(null)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-md text-sm flex items-center gap-2 disabled:opacity-50"
                >
                  {isSavingEdit && <RefreshCw className="w-4 h-4 animate-spin" />}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Status Toggle Modal */}
      {statusTargetUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Confirm Status Toggle</h3>
                <p className="text-xs text-slate-500">Change account status for {statusTargetUser.fullName}</p>
              </div>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Are you sure you want to change account status for{' '}
              <strong className="text-slate-900">{statusTargetUser.fullName}</strong> from{' '}
              <strong className="text-slate-900">{statusTargetUser.accountStatus || 'Active'}</strong> to{' '}
              <strong className="text-slate-900">
                {statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active'}
              </strong>
              ?
            </p>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStatusTargetUser(null)}
                className="px-4 py-2 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isTogglingStatus}
                onClick={handleToggleStatus}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shadow-md text-sm flex items-center gap-2 disabled:opacity-50"
              >
                {isTogglingStatus && <RefreshCw className="w-4 h-4 animate-spin" />}
                <span>Confirm Change</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Modal */}
      {deleteTargetUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-800 flex items-center justify-center font-bold shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Delete User Account</h3>
                <p className="text-xs text-slate-500">Permanent directory account removal</p>
              </div>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Are you sure you want to remove{' '}
              <strong className="text-slate-900">{deleteTargetUser.fullName}</strong> ({deleteTargetUser.email})?
              This action cannot be undone.
            </p>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTargetUser(null)}
                className="px-4 py-2 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleDeleteUser}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-md text-sm flex items-center gap-2 disabled:opacity-50"
              >
                {isDeleting && <RefreshCw className="w-4 h-4 animate-spin" />}
                <span>Delete Account</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
