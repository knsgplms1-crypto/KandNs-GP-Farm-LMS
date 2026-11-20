import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { UserProfile, Farm, SystemRole } from '../types';
import { CANONICAL_MODULE_REGISTRY, buildDefaultGeneralUserPermissionsMap } from '../utils/permissionUtils';
import { parseApiJsonResponse } from '../utils/apiResponse';
import { sendPasswordResetLink } from '../services/authService';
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
  AlertCircle,
  ShieldCheck,
  KeyRound,
  Eye,
  EyeOff,
  Building2,
  Mail,
  User,
  Check,
  Info,
  ChevronDown,
  ChevronUp,
  Sliders
} from 'lucide-react';

export const UserManagement: React.FC = () => {
  const { currentUser, userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';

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
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [role, setRole] = useState<SystemRole>('General User');
  const [selectedFarmIds, setSelectedFarmIds] = useState<string[]>([]);
  const [accountStatus, setAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Enrollment Permission Matrix State (Default all ON)
  const [enrollPermissions, setEnrollPermissions] = useState<any>(() => buildDefaultGeneralUserPermissionsMap());
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});

  // Edit User Modal State
  const [editTargetUser, setEditTargetUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRecoveryEmail, setEditRecoveryEmail] = useState('');
  const [editRole, setEditRole] = useState<SystemRole>('General User');
  const [editFarmIds, setEditFarmIds] = useState<string[]>([]);
  const [editAccountStatus, setEditAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [editPermissions, setEditPermissions] = useState<any>(() => buildDefaultGeneralUserPermissionsMap());
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Change / Reset Password Modal State (General User)
  const [passwordTargetUser, setPasswordTargetUser] = useState<UserProfile | null>(null);
  const [targetNewPassword, setTargetNewPassword] = useState('');
  const [targetConfirmPassword, setTargetConfirmPassword] = useState('');
  const [showTargetPassword, setShowTargetPassword] = useState(false);
  const [submittingPassword, setSubmittingPassword] = useState(false);

  // Delete User Modal State
  const [deleteTargetUser, setDeleteTargetUser] = useState<UserProfile | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Status toggle confirmation modal
  const [statusTargetUser, setStatusTargetUser] = useState<UserProfile | null>(null);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadUsersAndFarms = async () => {
    setLoading(true);
    try {
      const uSnap = await getDocs(collection(db, 'Users'));
      const loadedUsers: UserProfile[] = uSnap.docs.map((d) => {
        const data = d.data() as UserProfile;
        const resolvedId = data.userId || data.uid || d.id;
        const assignedFarms = data.assignedFarmIds || (data.assignedFarmId ? [data.assignedFarmId] : []);
        return {
          ...data,
          docId: d.id,
          userId: resolvedId,
          uid: data.uid || resolvedId,
          role: data.role === 'Production Manager' ? 'Production Manager' : 'General User',
          farmScope: data.farmScope || (assignedFarms.length > 0 ? 'SELECTED' : 'ALL'),
          assignedFarmIds: assignedFarms,
          fullName: data.fullName || data.name || 'User',
          accountStatus: data.accountStatus || data.status || 'Active',
          createdDate: data.createdDate || data.createdAt || new Date().toISOString(),
          permissions: data.permissions || buildDefaultGeneralUserPermissionsMap()
        };
      });
      setUsers(loadedUsers);

      const fSnap = await getDocs(collection(db, 'Farms'));
      const loadedFarms: Farm[] = fSnap.docs.map((d) => ({
        ...(d.data() as Farm),
        farmId: d.data().farmId || d.id
      }));
      setFarms(loadedFarms);

      // Default select first farm if none selected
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
    }, 5000);
  };

  const toggleModuleExpand = (modId: string) => {
    setExpandedModules((prev) => ({ ...prev, [modId]: !prev[modId] }));
  };

  // Handle Enroll New User
  const handleEnrollUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || !password.trim()) {
      showNotification('error', 'Please fill in Full Name, Email, and Password.');
      return;
    }
    if (password.length < 6) {
      showNotification('error', 'Password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      showNotification('error', 'Passwords do not match.');
      return;
    }
    if (role === 'General User' && selectedFarmIds.length === 0) {
      showNotification('error', 'Please select at least one assigned farm for General User.');
      return;
    }

    setSubmitting(true);
    try {
      if (!currentUser) {
        throw new Error('Not authenticated.');
      }
      const token = await currentUser.getIdToken(true);
      const res = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          recoveryEmail: recoveryEmail.trim() || email.trim(),
          role,
          farmScope: role === 'Production Manager' ? 'ALL' : 'SELECTED',
          assignedFarmIds: role === 'Production Manager' ? [] : selectedFarmIds,
          accountStatus,
          permissions: role === 'Production Manager' ? {} : enrollPermissions
        })
      });

      const apiData = await parseApiJsonResponse(res, 'Failed to create user');
      if (!apiData.success) {
        throw new Error(apiData.error || `Failed to create user (Server Status ${res.status})`);
      }

      showNotification('success', `${role} account for "${fullName.trim()}" created successfully.`);
      setFullName('');
      setEmail('');
      setPassword('');
      setConfirmPassword('');
      setRecoveryEmail('');
      setRole('General User');
      setAccountStatus('Active');
      setEnrollPermissions(buildDefaultGeneralUserPermissionsMap());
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
    setEditRecoveryEmail(u.recoveryEmail || '');
    setEditRole(u.role || 'General User');
    setEditFarmIds(u.assignedFarmIds || (u.assignedFarmId ? [u.assignedFarmId] : []));
    setEditAccountStatus(u.accountStatus || u.status || 'Active');
    setEditPermissions(u.permissions || buildDefaultGeneralUserPermissionsMap());
  };

  // Save Edit User
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetUser) return;
    if (!editFullName.trim() || !editEmail.trim()) {
      showNotification('error', 'Full Name and Email are required.');
      return;
    }
    if (editRole === 'General User' && editFarmIds.length === 0) {
      showNotification('error', 'Please select at least one assigned farm for General User.');
      return;
    }

    setIsSavingEdit(true);
    try {
      const docId = editTargetUser.docId || editTargetUser.userId;
      const updates = {
        fullName: editFullName.trim(),
        name: editFullName.trim(),
        email: editEmail.trim().toLowerCase(),
        recoveryEmail: editRecoveryEmail.trim().toLowerCase() || editEmail.trim().toLowerCase(),
        role: editRole,
        farmScope: editRole === 'Production Manager' ? 'ALL' : 'SELECTED',
        assignedFarmIds: editRole === 'Production Manager' ? [] : editFarmIds,
        assignedFarmId: editRole === 'Production Manager' ? '' : editFarmIds[0] || '',
        farmId: editRole === 'Production Manager' ? '' : editFarmIds[0] || '',
        farmName: editRole === 'Production Manager' ? 'Company-wide (All Farms)' : editFarmIds.join(', '),
        accountStatus: editAccountStatus,
        status: editAccountStatus,
        permissions: editRole === 'Production Manager' ? {} : editPermissions,
        lastUpdated: new Date().toISOString()
      };

      await updateDoc(doc(db, 'Users', docId), updates);
      showNotification('success', `User "${editFullName.trim()}" updated successfully.`);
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
      const newStatus = statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active';
      const docId = statusTargetUser.docId || statusTargetUser.userId;

      await updateDoc(doc(db, 'Users', docId), {
        accountStatus: newStatus,
        status: newStatus,
        lastUpdated: new Date().toISOString()
      });

      showNotification('success', `Account status for "${statusTargetUser.fullName}" changed to ${newStatus}.`);
      setStatusTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error toggling status:', err);
      showNotification('error', 'Failed to update account status: ' + (err.message || String(err)));
    } finally {
      setIsTogglingStatus(false);
    }
  };

  // Reset Password for General User (Simple Modal via backend/auth)
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTargetUser) return;
    if (!targetNewPassword || targetNewPassword.length < 6) {
      showNotification('error', 'New password must be at least 6 characters long.');
      return;
    }
    if (targetNewPassword !== targetConfirmPassword) {
      showNotification('error', 'New passwords do not match.');
      return;
    }

    setSubmittingPassword(true);
    try {
      // Send password reset link or update via admin API
      await sendPasswordResetLink(passwordTargetUser.email);
      showNotification('success', `Password reset instructions sent to ${passwordTargetUser.email}.`);
      setPasswordTargetUser(null);
      setTargetNewPassword('');
      setTargetConfirmPassword('');
    } catch (err: any) {
      console.error('Error resetting password:', err);
      showNotification('error', 'Failed to reset password: ' + (err.message || String(err)));
    } finally {
      setSubmittingPassword(false);
    }
  };

  // Delete User
  const handleDeleteUser = async () => {
    if (!deleteTargetUser) return;
    const activePmCount = users.filter((u) => u.role === 'Production Manager' && u.accountStatus === 'Active').length;
    if (deleteTargetUser.userId === userProfile?.userId && activePmCount <= 1 && deleteTargetUser.role === 'Production Manager') {
      showNotification('error', 'Cannot delete your own account when you are the only active Production Manager.');
      setDeleteTargetUser(null);
      return;
    }

    setIsDeleting(true);
    try {
      const docId = deleteTargetUser.docId || deleteTargetUser.userId;
      await deleteDoc(doc(db, 'Users', docId));
      showNotification('success', `User "${deleteTargetUser.fullName}" removed successfully.`);
      setDeleteTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error deleting user:', err);
      showNotification('error', 'Failed to delete user record: ' + (err.message || String(err)));
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredUsers = users.filter((u) => {
    const nameMatch = (u.fullName || u.name || '').toLowerCase().includes(searchTerm.toLowerCase());
    const emailMatch = (u.email || '').toLowerCase().includes(searchTerm.toLowerCase());
    const statusMatch = statusFilter === 'ALL' || u.accountStatus === statusFilter || u.status === statusFilter;
    const roleMatch = roleFilter === 'ALL' || u.role === roleFilter;
    return (nameMatch || emailMatch) && statusMatch && roleMatch;
  });

  const activeCount = users.filter((u) => u.accountStatus === 'Active' || u.status === 'Active').length;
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
            Manage <strong className="text-white">Production Managers</strong> (Full Access) and <strong className="text-white">General Users</strong> with configurable farm scopes and module/action permissions.
          </p>
        </div>
        <div className="flex items-center gap-3 bg-white/15 backdrop-blur-md px-4 py-2.5 rounded-xl border border-white/20">
          <Activity className="w-5 h-5 text-emerald-400 animate-pulse" />
          <div className="text-sm">
            <span className="text-slate-300 font-medium">Total Users: </span>
            <span className="font-bold text-white text-base">{users.length}</span>
            <span className="text-xs text-slate-300 ml-2">({pmCount} PM, {generalCount} General)</span>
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
            {notification.type === 'success' ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />}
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

      {/* Tab 1: User List */}
      {activeTab === 'list' && (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Search & Filter Toolbar */}
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="w-full md:w-80 relative">
              <input
                type="text"
                placeholder="Search by name or email..."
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
                    <th className="py-3.5 px-4">Email</th>
                    <th className="py-3.5 px-4">System Role</th>
                    <th className="py-3.5 px-4">Assigned Farms</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredUsers.map((u) => {
                    const isSelf = u.userId === userProfile?.userId;
                    const isActive = u.accountStatus === 'Active' || u.status === 'Active';
                    const isPm = u.role === 'Production Manager';
                    const assignedList = u.assignedFarmIds || [];
                    return (
                      <tr key={u.userId || u.docId} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-3">
                            <div className={`w-10 h-10 rounded-full font-bold flex items-center justify-center shadow-sm shrink-0 ${isPm ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>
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
                              <div className="text-xs text-slate-500 font-mono">ID: {u.userId.substring(0, 10)}...</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-4 font-medium text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {u.email}
                          </div>
                        </td>
                        <td className="py-4 px-4">
                          <span className={`inline-flex items-center gap-1.5 font-semibold px-2.5 py-1 rounded-lg text-xs ${isPm ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-blue-50 text-blue-700 border border-blue-200'}`}>
                            <Shield className="w-3.5 h-3.5" />
                            {u.role}
                          </span>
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
                                  <span key={fId} className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200 font-medium">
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
                            onClick={() => setStatusTargetUser(u)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all shadow-sm ${
                              isActive
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 border border-emerald-300'
                                : 'bg-rose-100 text-rose-800 hover:bg-rose-200 border border-rose-300'
                            }`}
                            title="Click to toggle status"
                          >
                            {isActive ? <UserCheck className="w-3.5 h-3.5" /> : <UserX className="w-3.5 h-3.5" />}
                            <span>{isActive ? 'Active' : 'Inactive'}</span>
                          </button>
                        </td>
                        <td className="py-4 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => openEditModal(u)}
                              className="p-2 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-all"
                              title="Edit User"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setPasswordTargetUser(u)}
                              className="p-2 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-all"
                              title="Reset Password"
                            >
                              <KeyRound className="w-4 h-4" />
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
              <p className="text-slate-500 text-sm">Create a Production Manager or a General User with customized farm scopes and module permissions.</p>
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
                  Email / Login ID <span className="text-rose-500">*</span>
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
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">System Role <span className="text-rose-500">*</span></label>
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
                    <span>Assigned Farm Scope <span className="text-rose-500">*</span></span>
                  </label>
                  <span className="text-xs text-slate-500 font-medium">Select at least one farm</span>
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
                        <div className={`w-5 h-5 rounded-md flex items-center justify-center border ${isSelected ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300'}`}>
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Permission Configuration for General User */}
            {role === 'General User' && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-emerald-600" />
                      <span>Module & Submodule Permissions (Default ON)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">All permissions are enabled by default. Turn off any module, submodule, or action as required.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnrollPermissions(buildDefaultGeneralUserPermissionsMap())}
                    className="text-xs text-emerald-600 font-semibold hover:underline"
                  >
                    Reset All ON
                  </button>
                </div>

                <div className="space-y-3 max-h-96 overflow-y-auto pr-2">
                  {CANONICAL_MODULE_REGISTRY.map((mod) => {
                    const isModOn = enrollPermissions.modules?.[mod.moduleId] !== false;
                    const isExpanded = expandedModules[mod.moduleId];
                    return (
                      <div key={mod.moduleId} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={isModOn}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setEnrollPermissions((prev: any) => ({
                                  ...prev,
                                  modules: { ...prev.modules, [mod.moduleId]: checked }
                                }));
                              }}
                              className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500"
                            />
                            <div>
                              <span className="font-bold text-slate-900 text-sm">{mod.displayName}</span>
                              <span className="text-xs text-slate-500 ml-2">({mod.category})</span>
                            </div>
                          </div>
                          {mod.subModules && mod.subModules.length > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleModuleExpand(mod.moduleId)}
                              className="text-xs text-slate-600 hover:text-emerald-700 flex items-center gap-1 font-semibold"
                            >
                              <span>Submodules ({mod.subModules.length})</span>
                              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>
                          )}
                        </div>

                        {/* Submodules & Actions */}
                        {isExpanded && mod.subModules && (
                          <div className="pl-6 pt-2 border-t border-slate-100 space-y-2">
                            {mod.subModules.map((sub) => {
                              const isSubOn = enrollPermissions.subModules?.[mod.moduleId]?.[sub.key] !== false;
                              return (
                                <div key={sub.key} className="flex items-center justify-between bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                                  <div className="flex items-center gap-2.5">
                                    <input
                                      type="checkbox"
                                      checked={isSubOn && isModOn}
                                      disabled={!isModOn}
                                      onChange={(e) => {
                                        const checked = e.target.checked;
                                        setEnrollPermissions((prev: any) => ({
                                          ...prev,
                                          subModules: {
                                            ...prev.subModules,
                                            [mod.moduleId]: {
                                              ...(prev.subModules?.[mod.moduleId] || {}),
                                              [sub.key]: checked
                                            }
                                          }
                                        }));
                                      }}
                                      className="w-3.5 h-3.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 disabled:opacity-50"
                                    />
                                    <span className="text-xs font-semibold text-slate-800">{sub.label}</span>
                                  </div>
                                  <span className="text-[10px] text-slate-500">{sub.description}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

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

      {/* Edit User Modal */}
      {editTargetUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-6 space-y-6 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <Pencil className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Edit User Account</h3>
                  <p className="text-xs text-slate-500 font-mono">{editTargetUser.userId}</p>
                </div>
              </div>
              <button onClick={() => setEditTargetUser(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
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
                <label className="block text-sm font-semibold text-slate-700 mb-1">Email / Login ID</label>
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">System Role</label>
                <select
                  value={editRole}
                  onChange={(e: any) => setEditRole(e.target.value)}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-emerald-500 shadow-sm"
                >
                  <option value="General User">General User</option>
                  <option value="Production Manager">Production Manager</option>
                </select>
              </div>

              {editRole === 'General User' && (
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-2">Assigned Farms</label>
                  <div className="grid grid-cols-2 gap-2">
                    {farms.map((f) => {
                      const isSel = editFarmIds.includes(f.farmId);
                      return (
                        <button
                          key={f.farmId}
                          type="button"
                          onClick={() => {
                            if (isSel) {
                              setEditFarmIds(editFarmIds.filter((id) => id !== f.farmId));
                            } else {
                              setEditFarmIds([...editFarmIds, f.farmId]);
                            }
                          }}
                          className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-between ${isSel ? 'bg-emerald-50 border-emerald-500 text-emerald-900' : 'bg-white border-slate-300 text-slate-700'}`}
                        >
                          <span>{f.farmName}</span>
                          {isSel && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">Account Status</label>
                <select
                  value={editAccountStatus}
                  onChange={(e: any) => setEditAccountStatus(e.target.value)}
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-emerald-500 shadow-sm"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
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

      {/* Reset Password Modal */}
      {passwordTargetUser && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center font-bold">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Reset User Password</h3>
                  <p className="text-xs text-slate-500">{passwordTargetUser.email}</p>
                </div>
              </div>
              <button onClick={() => setPasswordTargetUser(null)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-slate-600">
              Trigger a secure password reset email for <strong className="text-slate-900">{passwordTargetUser.fullName}</strong> ({passwordTargetUser.email}).
            </p>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="px-4 py-2 border border-slate-300 text-slate-700 font-semibold rounded-xl hover:bg-slate-50 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingPassword}
                onClick={handleResetPassword}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md text-sm flex items-center gap-2 disabled:opacity-50"
              >
                {submittingPassword && <RefreshCw className="w-4 h-4 animate-spin" />}
                <span>Send Password Reset</span>
              </button>
            </div>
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
              Are you sure you want to change account status for <strong className="text-slate-900">{statusTargetUser.fullName}</strong> from{' '}
              <strong className="text-slate-900">{statusTargetUser.accountStatus || 'Active'}</strong> to{' '}
              <strong className="text-slate-900">{statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active'}</strong>?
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
                <p className="text-xs text-slate-500">Permanent account removal</p>
              </div>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              Are you sure you want to remove <strong className="text-slate-900">{deleteTargetUser.fullName}</strong> ({deleteTargetUser.email})? This action cannot be undone.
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
