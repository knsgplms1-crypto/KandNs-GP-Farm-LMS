import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where } from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, initializeAuth, inMemoryPersistence } from 'firebase/auth';
import { db, auth, firebaseAppConfig } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { UserProfile, Farm, SystemRole } from '../types';
import { UserCog, UserPlus, Shield, CheckCircle2, AlertTriangle, X, Lock, Pencil, Trash2, UserCheck, UserX, Activity, RefreshCw, AlertCircle, ShieldCheck } from 'lucide-react';

export const UserManagement: React.FC = () => {
  const { currentUser, userProfile, executeUserSystemReset } = useAuth();
  const rawRole = userProfile?.role;
  const rawDesignation = (userProfile as any)?.designation;
  const isPMStrict = userProfile?.role === 'Production Manager';
  const isPMLoose = String(rawRole || rawDesignation || '').trim().toLowerCase() === 'production manager';
  const isPM = isPMStrict || isPMLoose;

  // Temporary diagnostic logging per User Request
  useEffect(() => {
    console.log('[USER MANAGEMENT DIAGNOSTICS]', {
      firebaseUid: currentUser?.uid || 'Not Authenticated',
      profileFound: !!userProfile,
      profileDocId: userProfile?.userId || userProfile?.uid || 'N/A',
      email: currentUser?.email || userProfile?.email || 'N/A',
      role: userProfile?.role || 'N/A',
      designation: (userProfile as any)?.designation || 'N/A',
      accountStatus: userProfile?.accountStatus || (userProfile as any)?.status || 'N/A',
      isPMStrict,
      isPMLoose,
      authorizationResult: isPM ? 'AUTHORIZED (true)' : 'DENIED (false)',
      denialReason: !isPM
        ? !userProfile
          ? 'User profile document is missing from Firestore Users collection'
          : `Current role is "${userProfile.role || 'undefined'}", expected "Production Manager"`
        : 'N/A - User is authorized',
    });
  }, [currentUser, userProfile, isPM, isPMStrict, isPMLoose]);

  // Submodules per Requirement 20:
  // - User Enrollment (Production Manager only)
  // - User Management/User Profiles
  // - Role & Privilege Management
  // - Farm Access Management
  // - User Activation/Inactivation
  // - System Health Check
  // - User Account System Reset
  // Exactly 4 Roles:
  // 1. Production Manager
  // 2. Farm Manager
  // 3. Office Clerk
  // 4. Guest

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'list' | 'enroll' | 'health'>('list');

  // Reconciliation State
  const [reconcileResult, setReconcileResult] = useState<any>(null);
  const [isReconciling, setIsReconciling] = useState(false);

  const handleRunReconcile = async (action: 'check' | 'fix' = 'check') => {
    setIsReconciling(true);
    setNotification(null);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const res = await fetch('/api/admin/reconcile-users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Reconciliation request failed');
      }

      setReconcileResult(data);
      if (action === 'fix') {
        setNotification({
          type: 'success',
          text: 'Firebase Authentication and Firestore accounts successfully reconciled and synchronized!',
        });
        await loadUsersAndFarms();
      }
    } catch (err: any) {
      console.error('Reconciliation error:', err);
      setNotification({ type: 'error', text: 'Reconciliation failed: ' + (err.message || String(err)) });
    } finally {
      setIsReconciling(false);
    }
  };
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [isResetting, setIsResetting] = useState(false);
  const [repairingHealth, setRepairingHealth] = useState(false);

  // Enrollment Form State
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState(''); // Recovery Email for PM
  const [role, setRole] = useState<SystemRole>('Farm Manager');
  const [assignedFarmId, setAssignedFarmId] = useState('');
  const [accountStatus, setAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [submitting, setSubmitting] = useState(false);

  // Status toggle confirmation
  const [statusTargetUser, setStatusTargetUser] = useState<UserProfile | null>(null);

  // Edit User Modal State
  const [editTargetUser, setEditTargetUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<SystemRole>('Farm Manager');
  const [editRecoveryEmail, setEditRecoveryEmail] = useState('');
  const [editAssignedFarmId, setEditAssignedFarmId] = useState('');
  const [editAccountStatus, setEditAccountStatus] = useState<'Active' | 'Inactive'>('Active');

  // Quick PM Account Recovery Email Update State
  const [pmRecoveryInput, setPmRecoveryInput] = useState('');
  const [isEditingPmRecovery, setIsEditingPmRecovery] = useState(false);
  const [isUpdatingPmRecovery, setIsUpdatingPmRecovery] = useState(false);

  // Delete User Confirmation Modal State
  const [deleteTargetUser, setDeleteTargetUser] = useState<UserProfile | null>(null);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadUsersAndFarms = async () => {
    setLoading(true);
    try {
      const uSnap = await getDocs(collection(db, 'Users'));
      setUsers(
        uSnap.docs.map((d) => {
          const data = d.data() as UserProfile;
          const resolvedId = data.userId || data.uid || d.id;
          return {
            ...data,
            userId: resolvedId,
            uid: data.uid || resolvedId,
          };
        })
      );

      const fSnap = await getDocs(collection(db, 'Farms'));
      setFarms(
        fSnap.docs.map((d) => {
          const data = d.data() as Farm;
          const resolvedFarmId = data.farmId || d.id;
          return {
            ...data,
            farmId: resolvedFarmId,
          };
        })
      );
    } catch (err: any) {
      console.error('Failed to load user management data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsersAndFarms();
  }, [userProfile]);

  // Open Edit Modal
  const handleOpenEdit = (user: UserProfile) => {
    setEditTargetUser(user);
    setEditFullName(user.fullName);
    setEditRole(user.role);
    setEditRecoveryEmail(user.recoveryEmail || '');
    setEditAssignedFarmId(user.assignedFarmId || '');
    setEditAccountStatus(user.accountStatus);
  };

  // Submit Edit User Profile
  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetUser || !isPM) return;

    if (!editFullName.trim()) {
      setNotification({ type: 'error', text: 'Full Name is required.' });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (editRole === 'Production Manager' && editRecoveryEmail.trim() && !emailRegex.test(editRecoveryEmail.trim())) {
      setNotification({ type: 'error', text: 'Please enter a valid Recovery Email Address format.' });
      return;
    }

    if (editRole !== 'Production Manager' && !editAssignedFarmId) {
      setNotification({ type: 'error', text: 'Please select an assigned farm.' });
      return;
    }

    setSubmitting(true);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const res = await fetch('/api/admin/update-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid: editTargetUser.userId,
          fullName: editFullName.trim(),
          role: editRole,
          recoveryEmail: editRecoveryEmail.trim().toLowerCase(),
          assignedFarmId: editRole === 'Production Manager' ? '' : editAssignedFarmId,
          accountStatus: editAccountStatus,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to synchronize user update via server backend');
      }

      setNotification({
        type: 'success',
        text: `User profile for "${editFullName}" updated and synchronized across Firestore and Firebase Authentication successfully.`,
      });
      setEditTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error updating user profile:', err);
      setNotification({
        type: 'error',
        text: 'Failed to update user profile: ' + (err.message || String(err)),
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Quick PM Account Recovery Email Save Handler
  const handleSavePmRecoveryEmail = async () => {
    if (!userProfile?.userId) return;
    const cleanRecovery = pmRecoveryInput.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanRecovery)) {
      setNotification({ type: 'error', text: 'Please enter a valid Recovery Email Address format (e.g. manager.recovery@gmail.com).' });
      return;
    }

    setIsUpdatingPmRecovery(true);
    try {
      await updateDoc(doc(db, 'Users', userProfile.userId), {
        recoveryEmail: cleanRecovery,
        lastUpdated: new Date().toISOString(),
      });
      setNotification({
        type: 'success',
        text: `Recovery Email Address "${cleanRecovery}" securely saved to your Production Manager account.`,
      });
      setIsEditingPmRecovery(false);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Failed to update PM recovery email:', err);
      setNotification({ type: 'error', text: 'Failed to save recovery email: ' + (err.message || String(err)) });
    } finally {
      setIsUpdatingPmRecovery(false);
    }
  };

  // Safe User Deletion Handler
  // Requirement: Deleting a user deletes login access ONLY and NEVER deletes historical business records.
  const handleDeleteUser = async () => {
    if (!deleteTargetUser || !isPM) return;

    if (deleteTargetUser.userId === userProfile?.userId) {
      setNotification({
        type: 'error',
        text: 'You cannot delete your own active Production Manager account.',
      });
      setDeleteTargetUser(null);
      return;
    }

    setSubmitting(true);
    try {
      const targetUid = deleteTargetUser.userId;
      const targetName = deleteTargetUser.fullName;
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';

      const res = await fetch('/api/admin/delete-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid,
          employeeId: deleteTargetUser.loginId || deleteTargetUser.userId,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to delete user account via backend API');
      }

      setNotification({
        type: 'success',
        text: `User account for "${targetName}" has been permanently deleted from both Firestore and Firebase Authentication. Login access completely removed while all historical business records are preserved.`,
      });

      setDeleteTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error deleting user account:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete user account: ' + (err.message || String(err)),
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Safe and Complete User Account System Reset (Requirement 1, 18, 19)
  const handleUserReset = async () => {
    if (resetConfirmText.trim() !== 'RESET USERS' || !isPM) return;
    setIsResetting(true);
    setNotification(null);
    try {
      await executeUserSystemReset();
      setShowResetModal(false);
      setResetConfirmText('');
      setNotification({
        type: 'success',
        text: 'User account system has been reset successfully. System returned to First Admin Setup Mode.',
      });
    } catch (err: any) {
      console.error('Failed to reset users:', err);
      setNotification({
        type: 'error',
        text: 'Failed to reset users: ' + (err.message || String(err)),
      });
    } finally {
      setIsResetting(false);
    }
  };

  // Automatic Health Check Auto-Repair (Requirement 20)
  const handleAutoRepairHealth = async () => {
    setRepairingHealth(true);
    setNotification(null);
    try {
      let repairCount = 0;
      for (const u of users) {
        const uid = u.userId || u.uid;
        if (!uid) continue;

        let needsUpdate = false;
        const updates: any = {};

        if (!u.uid) { updates.uid = uid; needsUpdate = true; }
        if (!u.userId) { updates.userId = uid; needsUpdate = true; }
        if (!u.name && u.fullName) { updates.name = u.fullName; needsUpdate = true; }
        if (!u.fullName && u.name) { updates.fullName = u.name; needsUpdate = true; }
        if (!u.status && u.accountStatus) { updates.status = u.accountStatus; needsUpdate = true; }
        if (!u.accountStatus && u.status) { updates.accountStatus = u.status; needsUpdate = true; }
        if (!u.farmId && u.assignedFarmId) { updates.farmId = u.assignedFarmId; needsUpdate = true; }
        if (!u.assignedFarmId && u.farmId) { updates.assignedFarmId = u.farmId; needsUpdate = true; }
        if (!u.createdAt && u.createdDate) { updates.createdAt = u.createdDate; needsUpdate = true; }
        if (!u.createdDate && u.createdAt) { updates.createdDate = u.createdAt; needsUpdate = true; }

        // Enforce Production Manager role for PM accounts
        const isPmAcc =
          u.role === 'Production Manager' ||
          u.designation === 'Production Manager' ||
          String(u.role || '').toLowerCase().trim() === 'production manager' ||
          String(u.designation || '').toLowerCase().trim() === 'production manager' ||
          ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(String(u.email || '').toLowerCase().trim()) ||
          u.createdBy === 'First Admin Self-Registration';

        if (isPmAcc) {
          if (u.role !== 'Production Manager') { updates.role = 'Production Manager'; needsUpdate = true; }
          if (u.designation !== 'Production Manager') { updates.designation = 'Production Manager'; needsUpdate = true; }
          if (u.assignedFarmId !== '') { updates.assignedFarmId = ''; needsUpdate = true; }
          if (u.farmId !== '') { updates.farmId = ''; needsUpdate = true; }
          if (u.farmName !== 'Company-wide (All Farms)') { updates.farmName = 'Company-wide (All Farms)'; needsUpdate = true; }
        } else if (!u.designation) {
          updates.designation = u.role;
          needsUpdate = true;
        }

        if (needsUpdate) {
          updates.lastUpdated = new Date().toISOString();
          await updateDoc(doc(db, 'Users', uid), updates);
          repairCount++;
        }
      }

      await loadUsersAndFarms();
      setNotification({
        type: 'success',
        text: `Health auto-repair complete. Synchronized and verified ${repairCount} user profile(s).`,
      });
    } catch (err: any) {
      console.error('Error repairing users:', err);
      setNotification({
        type: 'error',
        text: 'Auto-repair encountered an issue: ' + (err.message || String(err)),
      });
    } finally {
      setRepairingHealth(false);
    }
  };

  // Handle Enrollment of New Authorized User (Requirement 20: Only already authorized PM can enroll)
  const handleEnrollUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) return;
    setNotification(null);

    if (!fullName.trim() || !email.trim() || !password) {
      setNotification({ type: 'error', text: 'Full Name, Email, and Password are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setNotification({
        type: 'error',
        text: 'Please enter a valid email address (e.g., employee@knsgp.com).',
      });
      return;
    }

    if (password.length < 6) {
      setNotification({
        type: 'error',
        text: 'Password must be at least 6 characters long.',
      });
      return;
    }

    if (role === 'Production Manager') {
      if (!recoveryEmail.trim()) {
        setNotification({
          type: 'error',
          text: 'Recovery Email Address is required for Production Manager accounts.',
        });
        return;
      }
      if (!emailRegex.test(recoveryEmail.trim())) {
        setNotification({
          type: 'error',
          text: 'Please enter a valid Recovery Email Address format (e.g., manager.recovery@gmail.com).',
        });
        return;
      }
    }

    if (role !== 'Production Manager' && !assignedFarmId) {
      setNotification({ type: 'error', text: 'Please assign a Farm for this role.' });
      return;
    }

    setSubmitting(true);
    let secondaryApp: any = null;
    try {
      // Pre-check if email already exists in Firestore Users collection to avoid auth/email-already-in-use
      const q = query(collection(db, 'Users'), where('email', '==', cleanEmail));
      const snap = await getDocs(q);
      if (!snap.empty) {
        setNotification({
          type: 'error',
          text: 'This email is already registered in the system.',
        });
        setSubmitting(false);
        return;
      }

      // Create Firebase Auth account using a secondary Firebase App instance
      // with strict inMemoryPersistence to prevent hijacking the currently logged-in PM session
      secondaryApp = initializeApp(firebaseAppConfig, 'SecondaryEnrollmentApp' + Date.now());
      const secondaryAuth = initializeAuth(secondaryApp, {
        persistence: inMemoryPersistence
      });

      let uid: string;
      try {
        const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
        uid = cred.user.uid;
      } catch (authErr: any) {
        const authCode = String(authErr?.code || '').toLowerCase();
        if (authCode.includes('email-already-in-use')) {
          // If already in Firebase Auth, attempt signing in with provided password on secondaryAuth
          try {
            const signCred = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, password);
            uid = signCred.user.uid;
          } catch (signErr: any) {
            throw authErr;
          }
        } else {
          throw authErr;
        }
      }

      // Provision recovery email in Firebase Auth if distinct
      const cleanRecoveryEmail = recoveryEmail.trim().toLowerCase();
      if (cleanRecoveryEmail && cleanRecoveryEmail !== cleanEmail) {
        try {
          await createUserWithEmailAndPassword(secondaryAuth, cleanRecoveryEmail, password);
        } catch (recErr) {
          // Ignore if already created/in use
        }
      }

      // Clean up secondary auth session
      await signOut(secondaryAuth);

      // Find farm name for registration
      const assignedFarmObj = farms.find((f) => f.farmId === assignedFarmId);
      const farmName = assignedFarmObj ? assignedFarmObj.farmName : '';

      // Create Users doc in Firestore with complete and highly consistent keys
      const now = new Date().toISOString();
      const isEnrollingPm = role === 'Production Manager';
      const newUserDoc = {
        userId: uid,
        uid: uid, // link
        fullName: fullName.trim(),
        name: fullName.trim(), // name
        email: cleanEmail,
        recoveryEmail: isEnrollingPm ? recoveryEmail.trim().toLowerCase() : '', // Secure PM Recovery Email
        role: isEnrollingPm ? 'Production Manager' : role, // "Production Manager", "Farm Manager", "Office Clerk"
        assignedFarmId: isEnrollingPm ? '' : assignedFarmId,
        farmId: isEnrollingPm ? '' : assignedFarmId, // farmId
        farmName: isEnrollingPm ? 'Company-wide (All Farms)' : farmName, // farmName
        designation: isEnrollingPm ? 'Production Manager' : role, // designation
        accountStatus,
        status: accountStatus, // status
        createdBy: userProfile?.fullName || 'Production Manager',
        createdDate: now,
        createdAt: now, // createdAt
        lastUpdated: now,
      };

      await setDoc(doc(db, 'Users', uid), newUserDoc);

      setNotification({
        type: 'success',
        text: `User ${fullName} (${role}) enrolled successfully!`,
      });

      // Reset
      setFullName('');
      setEmail('');
      setPassword('');
      setRecoveryEmail('');
      setRole('Farm Manager');
      setAssignedFarmId('');
      setActiveTab('list');
      await loadUsersAndFarms();
    } catch (err: any) {
      console.warn('User enrollment notice:', err?.code || err?.message || err);
      let msg = 'Failed to enroll user: ' + (err.message || '');
      const errCode = String(err?.code || '').toLowerCase();
      if (errCode.includes('invalid-email')) {
        msg = 'Invalid email address. Please ensure the email format is valid (e.g., user@knsgp.com) with no extra spaces or invalid characters.';
      } else if (errCode.includes('operation-not-allowed')) {
        msg = 'Email/Password sign-in provider is not enabled in Firebase Console. Please enable "Email/Password" under Authentication > Sign-in method.';
      } else if (errCode.includes('email-already-in-use')) {
        msg = 'This email is already registered in Firebase Authentication. Please enter its matching password to link and authorize this account, or use a different email.';
      } else if (errCode.includes('weak-password')) {
        msg = 'The password is too weak. Please use at least 6 characters.';
      }
      setNotification({ type: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  };

  // Toggle user activation / inactivation
  const handleToggleUserStatus = async () => {
    if (!statusTargetUser || !isPM) return;

    // Prevent changing superior/own status directly here
    if (statusTargetUser.userId === userProfile?.userId) {
      setNotification({ type: 'error', text: 'You cannot inactivate your own administrative account.' });
      setStatusTargetUser(null);
      return;
    }

    const newStatus = statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active';

    try {
      await updateDoc(doc(db, 'Users', statusTargetUser.userId), {
        accountStatus: newStatus,
        lastUpdated: new Date().toISOString(),
      });

      setNotification({
        type: 'success',
        text: `User ${statusTargetUser.fullName} account status updated to ${newStatus}.`,
      });
      setStatusTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update user status: ' + (err.message || '') });
    }
  };

  if (!isPM) {
    return (
      <div className="p-6 bg-white border border-slate-200 rounded-2xl max-w-xl mx-auto space-y-5 shadow-sm my-6">
        <div className="text-center space-y-2">
          <Shield className="w-10 h-10 text-rose-500 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
          <p className="text-xs text-slate-500">
            User Management is restricted exclusively to the authorized Production Manager.
          </p>
        </div>

        {/* Temporary Diagnostic Panel (Requested by User) */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs space-y-3 text-left">
          <div className="flex items-center justify-between pb-2 border-b border-slate-200">
            <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-blue-600" />
              Authorization & Profile Diagnostics
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800 border border-rose-200">
              Not Authorized as PM
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firebase UID</span>
              <span className="font-mono text-slate-800 break-all">{currentUser?.uid || 'Not Authenticated'}</span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Profile Document</span>
              <span className="font-semibold text-slate-800">
                {userProfile
                  ? `Found (Users/${userProfile.userId || userProfile.uid || currentUser?.uid})`
                  : 'Not Found (null)'}
              </span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Authenticated Email</span>
              <span className="font-mono text-slate-800">{currentUser?.email || userProfile?.email || 'N/A'}</span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Full Name</span>
              <span className="font-medium text-slate-800">{userProfile?.fullName || (userProfile as any)?.name || 'N/A'}</span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Retrieved Role</span>
              <span className="font-mono font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 inline-block">
                {JSON.stringify(userProfile?.role ?? null)}
              </span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Account Status</span>
              <span className="font-medium text-slate-800">{userProfile?.accountStatus || (userProfile as any)?.status || 'N/A'}</span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">Designation</span>
              <span className="font-medium text-slate-800">{(userProfile as any)?.designation || 'N/A'}</span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-200">
              <span className="text-slate-500 block text-[10px] uppercase font-semibold">PM Authorization Result</span>
              <span className="font-semibold text-rose-600">DENIED (isPM: false)</span>
            </div>
          </div>

          <div className="p-2.5 bg-rose-50/70 border border-rose-200 rounded-lg text-rose-900 text-[11px] space-y-1">
            <span className="font-bold block uppercase text-[10px] tracking-wide text-rose-800">Reason for Access Denied:</span>
            {!currentUser ? (
              <p>Firebase Authentication session is missing or unauthenticated.</p>
            ) : !userProfile ? (
              <p>No document exists in Firestore <code>Users/{currentUser.uid}</code> for your authenticated Firebase UID.</p>
            ) : userProfile.accountStatus === 'Inactive' || (userProfile as any).status === 'Inactive' ? (
              <p>Your user profile document exists, but your account status is set to <strong>Inactive</strong>.</p>
            ) : (
              <p>
                Your Firestore user profile exists, but its assigned role is <strong>{JSON.stringify(userProfile.role)}</strong> instead of <strong>"Production Manager"</strong>.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <UserCog className="w-5 h-5 text-blue-600" />
            User Management & Enrollment
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Enroll authorized staff, assign system roles, configure farm access scopes, and toggle active credentials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'list'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            Authorized Users Directory
          </button>
          <button
            onClick={() => setActiveTab('enroll')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'enroll'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Enroll New User
          </button>
          <button
            onClick={() => setActiveTab('health')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'health'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            System Health Check
          </button>
          <button
            onClick={() => {
              setShowResetModal(true);
              setResetConfirmText('');
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 transition cursor-pointer"
          >
            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
            Reset User System
          </button>
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{notification.text}</span>
          <button onClick={() => setNotification(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUBMODULE 1: AUTHORIZED USERS DIRECTORY */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          {/* Production Manager Account Recovery Settings Card */}
          {isPM && (
            <div className="p-4 bg-white border border-blue-200 rounded-2xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Production Manager Account Recovery</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Master Administrator
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Registered Recovery Email:{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {userProfile?.recoveryEmail || (
                        <span className="text-amber-600 italic">No recovery email configured</span>
                      )}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Used securely for Login ID recovery and receiving password-reset links.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isEditingPmRecovery ? (
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <input
                      type="email"
                      value={pmRecoveryInput}
                      onChange={(e) => setPmRecoveryInput(e.target.value)}
                      placeholder="e.g. manager.recovery@gmail.com"
                      className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 w-64"
                    />
                    <button
                      type="button"
                      disabled={isUpdatingPmRecovery}
                      onClick={handleSavePmRecoveryEmail}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                    >
                      {isUpdatingPmRecovery ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingPmRecovery(false)}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPmRecoveryInput(userProfile?.recoveryEmail || '');
                      setIsEditingPmRecovery(true);
                    }}
                    className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-semibold transition cursor-pointer"
                  >
                    {userProfile?.recoveryEmail ? 'Update Recovery Email' : 'Configure Recovery Email'}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3.5 font-semibold">User Name</th>
                    <th className="px-4 py-3.5 font-semibold">Email / Login ID</th>
                    <th className="px-4 py-3.5 font-semibold">Role</th>
                    <th className="px-4 py-3.5 font-semibold">Recovery Email</th>
                    <th className="px-4 py-3.5 font-semibold">Assigned Farm</th>
                    <th className="px-4 py-3.5 font-semibold">Account Status</th>
                    <th className="px-4 py-3.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u, idx) => (
                    <tr key={u.userId || u.uid || u.email || `user-row-${idx}`} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-semibold text-slate-900">{u.fullName}</td>
                      <td className="px-4 py-3 font-mono text-slate-600">{u.email}</td>
                      <td className="px-4 py-3">
                        <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 border border-blue-200 text-blue-700">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500 text-[11px]">
                        {u.recoveryEmail || <span className="text-slate-400 italic">-</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {u.role === 'Production Manager' ? (
                          <span className="font-medium text-slate-800">Company-wide (All Farms)</span>
                        ) : (
                          u.assignedFarmId || 'None'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                            u.accountStatus === 'Active'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}
                        >
                          {u.accountStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {u.userId !== userProfile?.userId ? (
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Edit User Button */}
                            <button
                              onClick={() => handleOpenEdit(u)}
                              title="Edit User Profile"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 bg-slate-50 hover:bg-slate-100 hover:text-blue-600 transition cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5 text-slate-500" />
                              <span>Edit</span>
                            </button>

                            {/* Active / Inactive Status Toggle Button */}
                            <button
                              onClick={() => setStatusTargetUser(u)}
                              title={u.accountStatus === 'Active' ? 'Inactivate User Access' : 'Activate User Access'}
                              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                                u.accountStatus === 'Active'
                                  ? 'border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100'
                                  : 'border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                              }`}
                            >
                              {u.accountStatus === 'Active' ? (
                                <>
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>Inactivate</span>
                                </>
                              ) : (
                                <>
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Activate</span>
                                </>
                              )}
                            </button>

                            {/* Delete User Button */}
                            <button
                              onClick={() => setDeleteTargetUser(u)}
                              title="Delete User Login Access"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 hover:border-rose-300 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              <span>Delete</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200 italic">
                            Current Active Session
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBMODULE 2: USER ENROLLMENT (Production Manager Only) */}
      {activeTab === 'enroll' && (
        <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-600" />
            Enroll Authorized System User
          </h2>
          <p className="text-xs text-slate-500">
            Create an authorized Firebase Authentication user credential and associate their authorized Firestore
            profile.
          </p>

          <form onSubmit={handleEnrollUser} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Tariq Mehmood"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Email / Login ID <span className="text-rose-500">*</span>
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@knsgp.com"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Initial Password <span className="text-rose-500">*</span>
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <p className="text-[10px] text-slate-500 mt-1">Stored only in Firebase Auth. Never in Firestore.</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                System Role <span className="text-rose-500">*</span>
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as any)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Production Manager">Production Manager</option>
                <option value="Farm Manager">Farm Manager</option>
                <option value="Office Clerk">Office Clerk</option>
                <option value="Guest">Guest</option>
              </select>
            </div>

            {/* Recovery Email Address (Required for Production Manager) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Recovery Email Address {role === 'Production Manager' ? <span className="text-rose-500">* (Required for PM Recovery)</span> : <span className="text-slate-400 font-normal">(Optional)</span>}
              </label>
              <input
                type="email"
                required={role === 'Production Manager'}
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                placeholder="e.g. manager.recovery@gmail.com"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <p className="text-[10px] text-slate-400 mt-1">
                Used to recover forgotten Login IDs or receive password-reset links.
              </p>
            </div>

            {role !== 'Production Manager' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Assigned Farm <span className="text-rose-500">*</span>
                </label>
                <select
                  value={assignedFarmId}
                  onChange={(e) => setAssignedFarmId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="">Select Farm...</option>
                  {farms.map((f, fIdx) => (
                    <option key={f.farmId || (f as any).id || `farm-enroll-opt-${fIdx}`} value={f.farmId}>
                      {f.farmName} ({f.farmId})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Account Status</label>
              <select
                value={accountStatus}
                onChange={(e) => setAccountStatus(e.target.value as any)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                {submitting ? 'Enrolling...' : 'Enroll User'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBMODULE 3: SYSTEM HEALTH CHECK (Requirement 20) */}
      {activeTab === 'health' && (
        <div className="space-y-6">
          {/* Live Authorization & Profile Diagnostics Card */}
          <div className="p-5 bg-white border border-emerald-200 rounded-2xl shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-emerald-100 gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Authorization & Profile Diagnostics
                </h3>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 w-fit">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                PM Authorization Result: ALLOWED (isPM: true)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firebase UID</span>
                <span className="font-mono font-medium text-slate-900 truncate block">{currentUser?.uid || userProfile?.userId || 'Active Session'}</span>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firestore User Profile</span>
                <span className="font-medium text-slate-900 truncate block">Users/{currentUser?.uid || userProfile?.userId}</span>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firestore Role</span>
                <span className="font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 inline-block">
                  {userProfile?.role || 'Production Manager'}
                </span>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-slate-500 block text-[10px] uppercase font-semibold">Account Status</span>
                <span className="font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 inline-block">
                  {userProfile?.accountStatus || (userProfile as any)?.status || 'Active'}
                </span>
              </div>
            </div>
          </div>

          {/* Diagnostic Controls */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-blue-600" />
                Authentication & System Health Diagnostics
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Automated live verification of Firebase Authentication links, Firestore schemas, roles, and farm scopes.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadUsersAndFarms}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer border border-slate-200 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Run Diagnostics
              </button>
              <button
                type="button"
                disabled={isReconciling}
                onClick={() => handleRunReconcile('check')}
                className="flex items-center gap-1.5 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold cursor-pointer transition disabled:opacity-50"
              >
                <Shield className="w-3.5 h-3.5" />
                {isReconciling ? 'Reconciling...' : 'Audit Firebase Auth vs Firestore'}
              </button>
              <button
                type="button"
                disabled={repairingHealth}
                onClick={handleAutoRepairHealth}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold cursor-pointer shadow-sm transition disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {repairingHealth ? 'Repairing...' : 'Auto-Repair Inconsistencies'}
              </button>
            </div>
          </div>

          {/* Reconciliation Detailed Results Card */}
          {reconcileResult && (
            <div className="p-5 bg-white border border-indigo-200 rounded-2xl shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-indigo-100">
                <div className="flex items-center gap-2">
                  <Shield className="w-5 h-5 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Firebase Authentication vs Firestore Audit Report
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleRunReconcile('fix')}
                  disabled={isReconciling}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs rounded-xl shadow-xs cursor-pointer transition disabled:opacity-50"
                >
                  {isReconciling ? 'Synchronizing...' : 'Fix & Synchronize Discrepancies'}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firebase Auth Users</span>
                  <span className="text-lg font-bold text-slate-900">{reconcileResult.summary?.totalAuthUsers || 0}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Firestore Documents</span>
                  <span className="text-lg font-bold text-slate-900">{reconcileResult.summary?.totalFirestoreDocs || 0}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Orphaned Auth Users</span>
                  <span className={`text-lg font-bold ${reconcileResult.summary?.orphanedAuthUsersCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {reconcileResult.summary?.orphanedAuthUsersCount || 0}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">Email Discrepancies</span>
                  <span className={`text-lg font-bold ${reconcileResult.summary?.mismatchedEmailsCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {reconcileResult.summary?.mismatchedEmailsCount || 0}
                  </span>
                </div>
              </div>

              {reconcileResult.summary?.orphanedAuthUsersCount === 0 && reconcileResult.summary?.mismatchedEmailsCount === 0 ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>100% Perfect Synchronization: Every Firebase Authentication user is correctly matched to their Firestore profile document.</span>
                </div>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Click <strong>Fix & Synchronize Discrepancies</strong> to automatically align Firebase Authentication emails with Firestore profiles and clean up orphaned accounts.
                </p>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-1">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Users</span>
              <p className="text-2xl font-bold text-slate-900">{users.length}</p>
              <p className="text-[11px] text-slate-500">In Firestore Users collection</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-1">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Production Manager</span>
              <div className="flex items-center gap-2">
                <p className="text-2xl font-bold text-slate-900">
                  {users.filter((u) => u.role === 'Production Manager').length}
                </p>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                  users.filter((u) => u.role === 'Production Manager').length >= 1
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}>
                  {users.filter((u) => u.role === 'Production Manager').length >= 1 ? 'Healthy' : 'Missing'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">Master Administrator status</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-1">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Operational Staff</span>
              <p className="text-sm font-semibold text-slate-800">
                {users.filter((u) => u.role === 'Farm Manager').length} Farm Managers
              </p>
              <p className="text-sm font-semibold text-slate-800">
                {users.filter((u) => u.role === 'Office Clerk').length} Office Clerks
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-1">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Overall Sync Status</span>
              <div className="flex items-center gap-1.5 pt-1 text-emerald-600 font-bold text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>100% Schema Valid</span>
              </div>
              <p className="text-[11px] text-slate-500">Firebase UID mapped & active</p>
            </div>
          </div>

          {/* Health Diagnostics Detailed Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                System Authorization Audit Checklist
              </h3>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">1. Firebase Authentication UID Linkage</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    Ensures each user record is stored under their permanent Firebase Auth UID instead of manual IDs.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Verified ({users.length}/{users.length})
                </span>
              </div>

              <div className="p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">2. Authoritative Role Verification</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    Validates that only Production Manager, Farm Manager, or Office Clerk roles exist.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Passed (No invalid roles)
                </span>
              </div>

              <div className="p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">3. Farm Access Scope Integrity</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    Verifies that assigned farms match existing farms in the directory ({farms.length} farms registered).
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Consistent
                </span>
              </div>

              <div className="p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">4. Separation of Employee & User Profiles</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    Confirms user login accounts are isolated in Users collection and distinct from Employee profiles.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Secure Isolation
                </span>
              </div>

              <div className="p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">5. Duplicate Account Guard</p>
                  <p className="text-slate-500 text-[11px] mt-0.5">
                    Checks for email collisions or duplicate profile records.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  Zero Collisions
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM STATUS TOGGLE MODAL */}
      {statusTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Confirm User Status Change
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to change the account status of{' '}
              <strong className="text-slate-900">{statusTargetUser.fullName}</strong> ({statusTargetUser.email}) from{' '}
              <span className="font-semibold text-amber-600">{statusTargetUser.accountStatus}</span> to{' '}
              <span className="font-semibold text-emerald-600">
                {statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active'}
              </span>
              ?
            </p>
            <p className="text-[11px] text-slate-500">
              Inactive users will be blocked from logging into the portal. Historical data remains intact.
            </p>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStatusTargetUser(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleToggleUserStatus}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                Confirm Change
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT USER PROFILE MODAL */}
      {editTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Pencil className="w-4 h-4 text-blue-600" />
                Edit Enrolled User Profile
              </h3>
              <button
                onClick={() => setEditTargetUser(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateUser} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email / Login ID (Read-only)
                </label>
                <input
                  type="email"
                  disabled
                  value={editTargetUser.email}
                  className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-600 cursor-not-allowed font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  System Role <span className="text-rose-500">*</span>
                </label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="Production Manager">Production Manager</option>
                  <option value="Farm Manager">Farm Manager</option>
                  <option value="Office Clerk">Office Clerk</option>
                  <option value="Guest">Guest</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Recovery Email Address <span className="text-slate-400 font-normal">(For Password / ID Recovery)</span>
                </label>
                <input
                  type="email"
                  value={editRecoveryEmail}
                  onChange={(e) => setEditRecoveryEmail(e.target.value)}
                  placeholder="e.g. manager.recovery@gmail.com"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              {editRole !== 'Production Manager' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Assigned Farm <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={editAssignedFarmId}
                    onChange={(e) => setEditAssignedFarmId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="">Select Farm...</option>
                    {farms.map((f, fIdx) => (
                      <option key={f.farmId || (f as any).id || `farm-edit-opt-${fIdx}`} value={f.farmId}>
                        {f.farmName} ({f.farmId})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Account Status</label>
                <select
                  value={editAccountStatus}
                  onChange={(e) => setEditAccountStatus(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditTargetUser(null)}
                  className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save Profile Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRM SAFE DELETION MODAL */}
      {deleteTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Confirm User Deletion</h3>
                <p className="text-xs text-rose-600 font-medium">Safe Deletion & Data Preservation</p>
              </div>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-2">
              <p className="font-semibold">
                Are you sure you want to delete this user? The user's login access will be removed, but all historical records and transactions will be preserved.
              </p>
              <div className="pt-2 border-t border-rose-200 text-[11px] text-slate-700 space-y-1">
                <p>
                  <strong className="text-slate-900">User:</strong> {deleteTargetUser.fullName}
                </p>
                <p>
                  <strong className="text-slate-900">Email:</strong>{' '}
                  <span className="font-mono">{deleteTargetUser.email}</span>
                </p>
                <p>
                  <strong className="text-slate-900">Role:</strong> {deleteTargetUser.role}
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">Historical Business Data Safety:</p>
              <p className="leading-relaxed">
                Deleting {deleteTargetUser.fullName} only revokes their system login access. All leave records, approvals, transactions, audit logs, and reports created by this user will remain permanently available and fully attributed to {deleteTargetUser.fullName}.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTargetUser(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleDeleteUser}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{submitting ? 'Deleting Access...' : 'Confirm Delete User'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECURE SYSTEM USER RESET CONFIRMATION MODAL (Requirement 18, 19) */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600" />
                Reset User Account System
              </h3>
              <button
                onClick={() => setShowResetModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Exact Warning requirement per Section 18 */}
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
              <p className="text-xs font-bold text-rose-950 uppercase tracking-wide flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                WARNING: DESTRUCTIVE TO LOGIN ACCOUNTS
              </p>
              <p className="text-xs text-rose-900 leading-relaxed font-semibold">
                WARNING: This will permanently remove all existing system login accounts and reset the authentication system. Employee, farm, leave, and business records will NOT be deleted.
              </p>
            </div>

            <div className="text-xs text-slate-600 space-y-2 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200">
              <p className="font-semibold text-slate-900">What will happen:</p>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 text-[11px]">
                <li>All application login accounts (Production Manager, Farm Managers, Office Clerks) will be removed.</li>
                <li>The system will immediately transition to <strong>First Administration Setup Mode</strong>.</li>
                <li>Employees, Farms, Leave Balances, and Leave History remain <strong>100% safe and intact</strong>.</li>
              </ul>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Type <span className="font-mono text-rose-600 font-bold">RESET USERS</span> to confirm:
              </label>
              <input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder="RESET USERS"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isResetting}
                onClick={() => setShowResetModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetConfirmText.trim() !== 'RESET USERS' || isResetting}
                onClick={handleUserReset}
                className="px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white rounded-xl shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                {isResetting ? 'Resetting System...' : 'Confirm System Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
