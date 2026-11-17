import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where, getDoc } from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, signOut, initializeAuth, inMemoryPersistence, deleteUser } from 'firebase/auth';
import { db, auth, firebaseAppConfig } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { UserProfile, Farm, SystemRole, UserPermissionsMap } from '../types';
import {
  CANONICAL_MODULE_REGISTRY,
  getDefaultRolePermissions,
  buildEmptyFullPermissionMatrix,
  buildProductionManagerFullMatrix,
  resolveEffectivePermissions,
  resolveFullPermissionMatrix,
  sanitizePermissionsForPersistence,
  hasPermission,
  canAccessFarm,
  getUserAssignedFarmIds,
  hasAllFarmsAccess,
  getActiveProductionManagersCount,
  canDeactivateOrDeleteUser,
  needsPermissionMigration,
  FullPermissionMatrix,
} from '../utils/permissionUtils';
import { sendPasswordResetLink } from '../services/authService';
import { resolveCanonicalFarmList } from '../utils/farmQueryUtils';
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
  ShieldAlert,
  KeyRound,
  Eye,
  EyeOff,
  Server,
  Sliders,
  RotateCcw,
  Check,
  Info,
  Building2,
  Layers,
} from 'lucide-react';

export const UserManagement: React.FC = () => {
  const { currentUser, userProfile, executeUserSystemReset } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'list' | 'enroll' | 'health'>('list');

  // Backend status state for System Health Check
  const [backendStatus, setBackendStatus] = useState<any>(null);
  const [checkingBackend, setCheckingBackend] = useState(false);

  // Reconciliation State
  const [reconcileResult, setReconcileResult] = useState<any>(null);
  const [isReconciling, setIsReconciling] = useState(false);

  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [isResetting, setIsResetting] = useState(false);
  const [repairingHealth, setRepairingHealth] = useState(false);

  // Enrollment Form State
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [role, setRole] = useState<SystemRole>('Farm Manager');
  const [farmScope, setFarmScope] = useState<'ALL' | 'SELECTED'>('SELECTED');
  const [assignedFarmId, setAssignedFarmId] = useState('');
  const [assignedFarmIds, setAssignedFarmIds] = useState<string[]>([]);
  const [accountStatus, setAccountStatus] = useState<'Active' | 'Inactive'>('Active');
  const [submitting, setSubmitting] = useState(false);

  // Status toggle confirmation modal
  const [statusTargetUser, setStatusTargetUser] = useState<UserProfile | null>(null);

  // Edit User Profile Modal State
  const [editTargetUser, setEditTargetUser] = useState<UserProfile | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editLoginId, setEditLoginId] = useState('');
  const [editRole, setEditRole] = useState<SystemRole>('Farm Manager');
  const [editFarmScope, setEditFarmScope] = useState<'ALL' | 'SELECTED'>('SELECTED');
  const [editRecoveryEmail, setEditRecoveryEmail] = useState('');
  const [editAssignedFarmId, setEditAssignedFarmId] = useState('');
  const [editAssignedFarmIds, setEditAssignedFarmIds] = useState<string[]>([]);
  const [editAccountStatus, setEditAccountStatus] = useState<'Active' | 'Inactive'>('Active');

  // Interactive Granular Permission Matrix Modal State
  const [permissionTargetUser, setPermissionTargetUser] = useState<UserProfile | null>(null);
  const [permissionCategoryFilter, setPermissionCategoryFilter] = useState<string>('ALL');
  const [draftFullMatrix, setDraftFullMatrix] = useState<FullPermissionMatrix>(() => buildEmptyFullPermissionMatrix());
  const [draftFarmScope, setDraftFarmScope] = useState<'ALL' | 'SELECTED'>('SELECTED');
  const [draftAssignedFarmIds, setDraftAssignedFarmIds] = useState<string[]>([]);
  const [isSavingPermissions, setIsSavingPermissions] = useState(false);

  // v2 Permission Migration State
  const [migrationLoading, setMigrationLoading] = useState(false);
  const [migrationResult, setMigrationResult] = useState<any>(null);

  // Change Password Modal State
  const [passwordTargetUser, setPasswordTargetUser] = useState<UserProfile | null>(null);
  const [targetNewPassword, setTargetNewPassword] = useState('');
  const [targetConfirmPassword, setTargetConfirmPassword] = useState('');
  const [showTargetPassword, setShowTargetPassword] = useState(false);
  const [submittingPassword, setSubmittingPassword] = useState(false);

  // Quick PM Recovery Email State
  const [pmRecoveryInput, setPmRecoveryInput] = useState('');
  const [isEditingPmRecovery, setIsEditingPmRecovery] = useState(false);
  const [isUpdatingPmRecovery, setIsUpdatingPmRecovery] = useState(false);

  // Delete User Modal State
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
            docId: d.id,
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

  const checkBackendStatus = async () => {
    setCheckingBackend(true);
    try {
      const res = await fetch('/api/admin/status');
      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      const data = await res.json();
      setBackendStatus(data);
    } catch (err: any) {
      console.warn('Backend status check notice:', err);
      setBackendStatus({
        backendOnline: false,
        error: err.message || 'Cannot connect to /api/admin/status endpoint',
      });
    } finally {
      setCheckingBackend(false);
    }
  };

  useEffect(() => {
    loadUsersAndFarms();
    checkBackendStatus();
  }, [userProfile]);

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
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (res.status === 503 || data?.code === 'ADMIN_CREDENTIALS_REQUIRED') {
          throw new Error('Firebase Admin SDK credentials are not configured on the backend server. Server-side Auth reconciliation is unavailable.');
        }
        throw new Error(data.error || `Reconciliation request failed with status ${res.status}`);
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

  // Open Edit Modal
  const handleOpenEdit = (user: UserProfile) => {
    const cleanFarmIds = getUserAssignedFarmIds(user);
    const hasAll = user.role === 'Production Manager' || (user.role === 'Administrator' && hasAllFarmsAccess(user));

    setEditTargetUser(user);
    setEditFullName(user.fullName || (user as any).name || '');
    setEditEmail(user.email || '');
    setEditLoginId(user.loginId || user.email || '');
    setEditRole(user.role);
    setEditFarmScope(hasAll ? 'ALL' : 'SELECTED');
    setEditRecoveryEmail(user.recoveryEmail || '');
    setEditAssignedFarmId(cleanFarmIds[0] || '');
    setEditAssignedFarmIds(cleanFarmIds);
    setEditAccountStatus(user.accountStatus || (user as any).status || 'Active');
  };

  // Open Granular Permission Matrix Modal
  const handleOpenPermissionsMatrix = (user: UserProfile) => {
    setPermissionTargetUser(user);
    const full = resolveFullPermissionMatrix(user);
    setDraftFullMatrix(JSON.parse(JSON.stringify(full)));
    const cleanFarmIds = getUserAssignedFarmIds(user);
    const hasAll = user.role === 'Production Manager' || (user.role === 'Administrator' && hasAllFarmsAccess(user));
    setDraftFarmScope(hasAll ? 'ALL' : 'SELECTED');
    setDraftAssignedFarmIds(cleanFarmIds);
  };

  // Open Change Password Modal
  const handleOpenPassword = (user: UserProfile) => {
    setPasswordTargetUser(user);
    setTargetNewPassword('');
    setTargetConfirmPassword('');
    setShowTargetPassword(false);
  };

  // 1. ENROLL USER HANDLER (Supports creating another Production Manager, Farm Manager, or Office Clerk)
  const handleEnrollUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) return;
    setNotification(null);

    if (!fullName.trim() || !email.trim() || !password) {
      setNotification({ type: 'error', text: 'Full Name, Email/Login ID, and Password are required.' });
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

    const effectiveScope: 'ALL' | 'SELECTED' =
      role === 'Production Manager' ? 'ALL' : role === 'Administrator' ? farmScope : 'SELECTED';
    const normalizedSelectedFarms = resolveCanonicalFarmList(
      [...assignedFarmIds, assignedFarmId],
      farms
    );

    if (effectiveScope === 'SELECTED' && normalizedSelectedFarms.length === 0) {
      setNotification({
        type: 'error',
        text: role === 'Administrator'
          ? 'Please select at least one farm for Selected Farms scope, or switch to All Farms.'
          : 'Please assign at least one farm for this role.',
      });
      return;
    }

    setSubmitting(true);
    let secondaryApp: any = null;
    let createdAuthUser: any = null;

    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      let serverCreated = false;

      const isEnrollingPm = role === 'Production Manager';
      const targetAssignedFarm =
        effectiveScope === 'ALL'
          ? (role === 'Administrator' ? 'ALL' : '')
          : normalizedSelectedFarms[0];
      const targetAssignedFarmIds = effectiveScope === 'ALL' ? [] : normalizedSelectedFarms;
      const targetFarmName =
        effectiveScope === 'ALL'
          ? 'Company-wide (All Farms)'
          : normalizedSelectedFarms
              .map((id) => farms.find((f) => f.farmId === id)?.farmName || id)
              .join(', ');
      const defaultPermissions = sanitizePermissionsForPersistence(
        getDefaultRolePermissions(role),
        role
      );

      if (backendStatus?.firebaseAdmin?.isConfigured && token) {
        try {
          const createRes = await fetch('/api/admin/create-user', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              fullName: fullName.trim(),
              email: cleanEmail,
              password,
              role,
              farmScope: effectiveScope,
              assignedFarmId: targetAssignedFarm,
              assignedFarmIds: targetAssignedFarmIds,
              farmName: targetFarmName,
              recoveryEmail: recoveryEmail.trim().toLowerCase(),
              accountStatus,
              permissions: defaultPermissions,
            }),
          });

          const createData = await createRes.json().catch(() => ({}));
          if (createRes.ok && createData.success) {
            serverCreated = true;
          } else {
            const errMsg = createData.error || '';
            if (errMsg.includes('already in use') || errMsg.includes('already registered')) {
              throw new Error(`The email address "${cleanEmail}" is already registered in Firebase Authentication.`);
            }
            serverCreated = false;
          }
        } catch (srvErr: any) {
          if (srvErr.message?.includes('already registered') || srvErr.message?.includes('already in use')) {
            throw srvErr;
          }
          serverCreated = false;
        }
      }

      // Client-side fallback via in-memory secondary Firebase Auth instance
      if (!serverCreated) {
        const q = query(collection(db, 'Users'), where('email', '==', cleanEmail));
        const snap = await getDocs(q);
        if (!snap.empty) {
          throw new Error(`An account with email "${cleanEmail}" is already registered in the system.`);
        }

        secondaryApp = initializeApp(firebaseAppConfig, 'SecondaryEnrollApp_' + Date.now());
        const secondaryAuth = initializeAuth(secondaryApp, {
          persistence: inMemoryPersistence,
        });

        const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
        createdAuthUser = cred.user;

        const uid = cred.user.uid;
        if (!uid) {
          throw new Error('Failed to obtain a valid Firebase Authentication UID from created credentials.');
        }

        const now = new Date().toISOString();
        const cleanRecovery = recoveryEmail.trim().toLowerCase();

        const newUserDoc = {
          userId: uid,
          uid: uid,
          fullName: fullName.trim(),
          name: fullName.trim(),
          email: cleanEmail,
          loginId: cleanEmail,
          recoveryEmail: isEnrollingPm ? cleanRecovery : (cleanRecovery || ''),
          role: role,
          designation: role,
          farmScope: effectiveScope,
          assignedFarmId: targetAssignedFarm,
          assignedFarmIds: targetAssignedFarmIds,
          farmId: targetAssignedFarm,
          farmName: targetFarmName,
          accountStatus,
          status: accountStatus,
          permissions: defaultPermissions,
          permissionVersion: 2,
          permissionUpdatedAt: now,
          permissionUpdatedBy: userProfile?.fullName || 'Production Manager',
          createdBy: userProfile?.fullName || 'Production Manager',
          createdDate: now,
          createdAt: now,
          lastUpdated: now,
        };

        try {
          await setDoc(doc(db, 'Users', uid), newUserDoc);
        } catch (fsErr: any) {
          try { await deleteUser(cred.user); } catch {}
          throw new Error('Failed to write user record to Firestore: ' + (fsErr.message || String(fsErr)));
        }

        const verifyDoc = await getDoc(doc(db, 'Users', uid));
        if (!verifyDoc.exists()) {
          try { await deleteUser(cred.user); } catch {}
          throw new Error('Verification failed: Created Firestore document could not be retrieved.');
        }

        try {
          await signOut(secondaryAuth);
        } catch {}
      }

      await loadUsersAndFarms();
      setNotification({
        type: 'success',
        text: `User "${fullName.trim()}" enrolled successfully with role "${role}".`,
      });

      // Reset enrollment form
      setFullName('');
      setEmail('');
      setPassword('');
      setRecoveryEmail('');
      setRole('Farm Manager');
      setFarmScope('SELECTED');
      setAssignedFarmId('');
      setAssignedFarmIds([]);
      setActiveTab('list');
    } catch (err: any) {
      console.error('User enrollment error:', err);
      let msg = err.message || String(err);
      const errCode = String(err?.code || '').toLowerCase();
      if (errCode.includes('email-already-in-use')) {
        msg = 'This email is already in use in Firebase Authentication. Please use a different email or delete the existing account first.';
      }
      setNotification({ type: 'error', text: 'Failed to create user: ' + msg });
    } finally {
      setSubmitting(false);
    }
  };

  // 2. USER DELETION HANDLER (Includes Last Active Production Manager Safeguard)
  const handleDeleteUser = async () => {
    if (!deleteTargetUser || !isPM) return;
    const targetUid = deleteTargetUser.userId || deleteTargetUser.uid || deleteTargetUser.docId;
    const targetDocId = deleteTargetUser.docId || targetUid;
    if (!targetUid || !targetDocId) return;

    // Last Active Production Manager Protection
    const checkResult = canDeactivateOrDeleteUser(userProfile!, deleteTargetUser, users);
    if (!checkResult.allowed) {
      setNotification({
        type: 'error',
        text: checkResult.reason || 'Operation blocked by security safeguard.',
      });
      setDeleteTargetUser(null);
      return;
    }

    setSubmitting(true);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      let deletedOnServer = false;

      if (backendStatus?.firebaseAdmin?.isConfigured && token) {
        try {
          const res = await fetch('/api/admin/delete-user', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ targetUid }),
          });

          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success && data.authDeleted && data.firestoreDeleted) {
            deletedOnServer = true;
          }
        } catch (srvErr) {
          console.warn('[DELETE USER] Backend delete error, falling back to direct Firestore removal:', srvErr);
        }
      }

      if (!deletedOnServer) {
        await deleteDoc(doc(db, 'Users', targetDocId));
      }

      const updatedUsersSnap = await getDocs(collection(db, 'Users'));
      const userStillPresent = updatedUsersSnap.docs.some((d) => d.id === targetDocId);
      if (userStillPresent) {
        throw new Error('Verification failed: User profile still exists in Firestore after deletion.');
      }

      setDeleteTargetUser(null);
      await loadUsersAndFarms();
      setNotification({
        type: 'success',
        text: `User account "${deleteTargetUser.fullName}" deleted successfully.`,
      });
    } catch (err: any) {
      console.error('Error deleting user account:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete user: ' + (err.message || String(err)),
      });
    } finally {
      setSubmitting(false);
    }
  };

  // 3. CHANGE USER PASSWORD HANDLER
  const handleChangeUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTargetUser || !isPM) return;

    if (targetNewPassword.length < 6) {
      setNotification({
        type: 'error',
        text: 'New password must be at least 6 characters long.',
      });
      return;
    }

    if (targetNewPassword !== targetConfirmPassword) {
      setNotification({
        type: 'error',
        text: 'New password and confirmation password do not match.',
      });
      return;
    }

    setSubmittingPassword(true);
    try {
      const targetUid = passwordTargetUser.userId || passwordTargetUser.uid;
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';

      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid,
          newPassword: targetNewPassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Failed to update password (HTTP ${res.status})`);
      }

      setNotification({
        type: 'success',
        text: data.message || `Password for ${passwordTargetUser.fullName} changed successfully in Firebase Authentication.`,
      });

      setPasswordTargetUser(null);
      setTargetNewPassword('');
      setTargetConfirmPassword('');
    } catch (err: any) {
      console.error('Error changing user password:', err);
      setNotification({
        type: 'error',
        text: 'Failed to change password: ' + (err.message || String(err)),
      });
    } finally {
      setSubmittingPassword(false);
    }
  };

  // Dispatch Password Reset Email directly
  const handleSendResetEmail = async () => {
    if (!passwordTargetUser || !isPM) return;
    setSubmittingPassword(true);
    try {
      const email = passwordTargetUser.email || passwordTargetUser.loginId || '';
      const result = await sendPasswordResetLink(email);
      setNotification({
        type: 'success',
        text: `Password reset email sent to ${result.targetEmail}. The user can follow the link in the email to set a new password.`,
      });
      setPasswordTargetUser(null);
      setTargetNewPassword('');
      setTargetConfirmPassword('');
    } catch (err: any) {
      console.error('Error sending password reset email:', err);
      setNotification({
        type: 'error',
        text: 'Failed to send password reset email: ' + (err.message || String(err)),
      });
    } finally {
      setSubmittingPassword(false);
    }
  };

  // 4. UPDATE USER PROFILE HANDLER
  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTargetUser || !isPM) return;
    const targetUid = editTargetUser.userId || editTargetUser.uid || editTargetUser.docId;
    const targetDocId = editTargetUser.docId || targetUid;
    if (!targetUid || !targetDocId) return;

    if (!editFullName.trim()) {
      setNotification({ type: 'error', text: 'Full Name is required.' });
      return;
    }

    const cleanEmail = editEmail.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setNotification({ type: 'error', text: 'Please enter a valid Email / Login ID format.' });
      return;
    }

    if (editRole === 'Production Manager' && editRecoveryEmail.trim() && !emailRegex.test(editRecoveryEmail.trim())) {
      setNotification({ type: 'error', text: 'Please enter a valid Recovery Email Address format.' });
      return;
    }

    const effectiveEditScope: 'ALL' | 'SELECTED' =
      editRole === 'Production Manager' ? 'ALL' : editRole === 'Administrator' ? editFarmScope : 'SELECTED';
    const normalizedEditFarms = resolveCanonicalFarmList(
      [...editAssignedFarmIds, editAssignedFarmId],
      farms
    );

    if (effectiveEditScope === 'SELECTED' && normalizedEditFarms.length === 0) {
      setNotification({
        type: 'error',
        text: editRole === 'Administrator'
          ? 'Please select at least one farm for Selected Farms scope, or choose All Farms.'
          : 'Please select at least one assigned farm.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const emailChanged = cleanEmail !== editTargetUser.email?.toLowerCase();
      let updatedOnServer = false;

      const targetAssignedFarm =
        effectiveEditScope === 'ALL'
          ? (editRole === 'Administrator' ? 'ALL' : '')
          : normalizedEditFarms[0];
      const targetAssignedFarmIds = effectiveEditScope === 'ALL' ? [] : normalizedEditFarms;
      const targetFarmName =
        effectiveEditScope === 'ALL'
          ? 'Company-wide (All Farms)'
          : normalizedEditFarms
              .map((id) => farms.find((f) => f.farmId === id)?.farmName || id)
              .join(', ');

      if (backendStatus?.firebaseAdmin?.isConfigured && token) {
        try {
          const res = await fetch('/api/admin/update-user', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              targetUid,
              fullName: editFullName.trim(),
              email: cleanEmail,
              role: editRole,
              farmScope: effectiveEditScope,
              recoveryEmail: editRecoveryEmail.trim().toLowerCase(),
              assignedFarmId: targetAssignedFarm,
              assignedFarmIds: targetAssignedFarmIds,
              farmName: targetFarmName,
              accountStatus: editAccountStatus,
              loginId: editLoginId.trim() || cleanEmail,
            }),
          });

          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            updatedOnServer = true;
          }
        } catch (srvErr) {
          console.warn('[UPDATE USER] Backend update notice, falling back to direct Firestore update:', srvErr);
        }
      }

      if (!updatedOnServer) {
        const updateData: Record<string, any> = {
          fullName: editFullName.trim(),
          name: editFullName.trim(),
          email: cleanEmail,
          role: editRole,
          designation: editRole === editTargetUser.role ? (editTargetUser.designation || editRole) : editRole,
          farmScope: effectiveEditScope,
          recoveryEmail: editRecoveryEmail.trim().toLowerCase(),
          assignedFarmId: targetAssignedFarm,
          assignedFarmIds: targetAssignedFarmIds,
          farmId: targetAssignedFarm,
          farmName: targetFarmName,
          accountStatus: editAccountStatus,
          status: editAccountStatus,
          loginId: editLoginId.trim() || cleanEmail,
          lastUpdated: new Date().toISOString(),
        };
        await updateDoc(doc(db, 'Users', targetDocId), updateData);
      }

      setNotification({
        type: 'success',
        text: emailChanged
          ? 'Login ID and profile updated successfully.'
          : 'User profile updated successfully.',
      });

      setEditTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error updating user profile:', err);
      setNotification({
        type: 'error',
        text: 'Failed to update user: ' + (err.message || String(err)),
      });
    } finally {
      setSubmitting(false);
    }
  };

  // 5. SAVE GRANULAR PERMISSIONS MATRIX HANDLER (Atomic API + Direct Firestore Fallback)
  const handleSavePermissionsMatrix = async () => {
    if (!permissionTargetUser || !isPM) return;
    const targetDocId =
      permissionTargetUser.docId || permissionTargetUser.userId || permissionTargetUser.uid;
    if (!targetDocId) return;

    const currentUid = userProfile?.userId || userProfile?.uid;
    if (targetDocId === currentUid) {
      setNotification({
        type: 'error',
        text: 'Security Safeguard: Self-modification of your own permission matrix or farm scope is blocked.',
      });
      return;
    }

    if (permissionTargetUser.role === 'Production Manager') {
      setNotification({
        type: 'error',
        text: 'Production Manager accounts always hold full system authority and cannot be restricted.',
      });
      return;
    }

    const effectiveScope: 'ALL' | 'SELECTED' =
      permissionTargetUser.role === 'Administrator' ? draftFarmScope : 'SELECTED';
    const cleanFarmIds = resolveCanonicalFarmList(draftAssignedFarmIds, farms);

    if (effectiveScope === 'SELECTED' && cleanFarmIds.length === 0) {
      setNotification({
        type: 'error',
        text: 'Please assign at least one farm when Farm Scope is set to Selected Farms Only.',
      });
      return;
    }

    setIsSavingPermissions(true);
    setNotification(null);

    try {
      const rawPermsPayload: UserPermissionsMap = {};
      for (const mod of CANONICAL_MODULE_REGISTRY) {
        if (mod.subModules) {
          rawPermsPayload[mod.moduleId] = {
            actions: { ...(draftFullMatrix.actions[mod.moduleId] || {}) },
            subModules: { ...(draftFullMatrix.subModules[mod.moduleId] || {}) },
          };
        } else {
          rawPermsPayload[mod.moduleId] = {
            actions: { ...(draftFullMatrix.actions[mod.moduleId] || {}) },
          };
        }
      }

      const sanitizedPermissions = sanitizePermissionsForPersistence(
        rawPermsPayload,
        permissionTargetUser.role
      );

      const targetAssignedFarmId = effectiveScope === 'ALL' ? 'ALL' : cleanFarmIds[0];
      const targetAssignedFarmIds = effectiveScope === 'ALL' ? [] : cleanFarmIds;
      const targetFarmName =
        effectiveScope === 'ALL'
          ? 'Company-wide (All Farms)'
          : cleanFarmIds
              .map((id) => farms.find((f) => f.farmId === id)?.farmName || id)
              .join(', ');

      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      let savedViaServer = false;

      if (token) {
        try {
          const res = await fetch('/api/admin/update-permissions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              targetUid: targetDocId,
              permissions: sanitizedPermissions,
              farmScope: effectiveScope,
              assignedFarmId: targetAssignedFarmId,
              assignedFarmIds: targetAssignedFarmIds,
              farmName: targetFarmName,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            savedViaServer = true;
          } else if (res.status >= 400 && res.status < 500) {
            throw new Error(data.error || `Permission update rejected (HTTP ${res.status})`);
          }
        } catch (srvErr: any) {
          if (srvErr?.message?.includes('rejected') || srvErr?.message?.includes('Self-modification')) {
            throw srvErr;
          }
          console.warn('[PERMISSION MATRIX] Server API fallback to Firestore:', srvErr);
        }
      }

      if (!savedViaServer) {
        const now = new Date().toISOString();
        await updateDoc(doc(db, 'Users', targetDocId), {
          permissions: sanitizedPermissions,
          farmScope: effectiveScope,
          assignedFarmId: targetAssignedFarmId,
          assignedFarmIds: targetAssignedFarmIds,
          farmId: targetAssignedFarmId,
          farmName: targetFarmName,
          permissionVersion: 2,
          permissionUpdatedAt: now,
          permissionUpdatedBy: userProfile?.fullName || 'Production Manager',
          lastUpdated: now,
        });
      }

      setNotification({
        type: 'success',
        text: `Granular v2 Permission Matrix & Farm Scope saved for ${permissionTargetUser.fullName}.`,
      });

      setPermissionTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      console.error('Error saving permissions matrix:', err);
      setNotification({
        type: 'error',
        text: 'Failed to save permissions matrix: ' + (err.message || String(err)),
      });
    } finally {
      setIsSavingPermissions(false);
    }
  };

  // Reset Draft Permissions to Strict Default Deny (or Full Access for PM)
  const handleResetDraftPermissionsToRoleBaseline = () => {
    if (!permissionTargetUser) return;
    if (permissionTargetUser.role === 'Production Manager') {
      setDraftFullMatrix(buildProductionManagerFullMatrix());
    } else {
      setDraftFullMatrix(buildEmptyFullPermissionMatrix());
    }
  };

  const handleToggleModuleGrantAll = (moduleId: string, grant: boolean) => {
    if (!permissionTargetUser) return;
    if (moduleId === 'user_management' && permissionTargetUser.role !== 'Production Manager') return;
    const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
    if (!modDef) return;

    setDraftFullMatrix((prev) => {
      const next: FullPermissionMatrix = JSON.parse(JSON.stringify(prev));
      if (!next.actions[moduleId]) next.actions[moduleId] = {};
      for (const act of modDef.availableActions) {
        next.actions[moduleId][act.key] = grant;
      }
      if (modDef.subModules) {
        if (!next.subModules[moduleId]) next.subModules[moduleId] = {};
        for (const sub of modDef.subModules) {
          if (!next.subModules[moduleId][sub.key]) next.subModules[moduleId][sub.key] = {};
          for (const sAct of sub.actions) {
            next.subModules[moduleId][sub.key][sAct] = grant;
          }
        }
      }
      return next;
    });
  };

  const handleRunPermissionMigration = async (dryRun: boolean) => {
    if (!isPM) return;
    setMigrationLoading(true);
    setNotification(null);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const res = await fetch('/api/admin/migrate-permissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ dryRun, createBackup: !dryRun }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Migration failed (HTTP ${res.status})`);
      }
      setMigrationResult(data);
      if (!dryRun) {
        setNotification({
          type: 'success',
          text: `Migration complete: ${data.migratedCount} user(s) upgraded to v2 Default Deny schema.${data.backupFile ? ` Backup saved: ${data.backupFile}` : ''}`,
        });
        await loadUsersAndFarms();
      }
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: 'Permission migration failed: ' + (err.message || String(err)),
      });
    } finally {
      setMigrationLoading(false);
    }
  };

  // Quick PM Account Recovery Email Save Handler
  const handleSavePmRecoveryEmail = async () => {
    if (!userProfile?.userId && !userProfile?.uid) return;
    const uid = userProfile.userId || userProfile.uid!;
    const cleanRecovery = pmRecoveryInput.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanRecovery)) {
      setNotification({
        type: 'error',
        text: 'Please enter a valid Recovery Email Address format (e.g. manager.recovery@gmail.com).',
      });
      return;
    }

    setIsUpdatingPmRecovery(true);
    try {
      await updateDoc(doc(db, 'Users', uid), {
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

  // System Reset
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

  // Toggle User Activation / Inactivation
  const handleToggleUserStatus = async () => {
    if (!statusTargetUser || !isPM) return;
    const targetUid = statusTargetUser.userId || statusTargetUser.uid || statusTargetUser.docId;
    const targetDocId = statusTargetUser.docId || targetUid;
    if (!targetUid || !targetDocId) return;

    // Check Last Active PM Guard
    const checkResult = canDeactivateOrDeleteUser(userProfile!, statusTargetUser, users);
    if (!checkResult.allowed) {
      setNotification({
        type: 'error',
        text: checkResult.reason || 'Operation blocked by security safeguard.',
      });
      setStatusTargetUser(null);
      return;
    }

    const newStatus = statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active';

    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const res = await fetch('/api/admin/update-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid,
          accountStatus: newStatus,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        // Fallback to direct Firestore update
        await updateDoc(doc(db, 'Users', targetDocId), {
          accountStatus: newStatus,
          status: newStatus,
          lastUpdated: new Date().toISOString(),
        });
      }

      setNotification({
        type: 'success',
        text: `User ${statusTargetUser.fullName} account status updated to ${newStatus}.`,
      });
      setStatusTargetUser(null);
      await loadUsersAndFarms();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update user status: ' + (err.message || String(err)) });
    }
  };

  if (!isPM) {
    return (
      <div className="p-6 bg-white border border-slate-200 rounded-2xl max-w-xl mx-auto space-y-5 shadow-sm my-6 text-center">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          User Management is restricted exclusively to authorized Production Managers.
        </p>
      </div>
    );
  }

  const activePmCount = getActiveProductionManagersCount(users);

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <UserCog className="w-5 h-5 text-blue-600" />
            User & Permission Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage system users, assign roles, configure dynamic action permissions, and audit authentication health. Active Production Managers: <span className="font-bold text-blue-600">{activePmCount}</span>.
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
            onClick={() => {
              setActiveTab('health');
              checkBackendStatus();
            }}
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
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 shadow-sm ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span className="font-medium">{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUBMODULE 1: AUTHORIZED USERS DIRECTORY */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          {/* Recovery Email Banner */}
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

          {/* User Directory Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3.5 font-semibold">User Name</th>
                    <th className="px-4 py-3.5 font-semibold">Email / Login ID</th>
                    <th className="px-4 py-3.5 font-semibold">System Role</th>
                    <th className="px-4 py-3.5 font-semibold">Assigned Farm(s)</th>
                    <th className="px-4 py-3.5 font-semibold">Permissions Profile</th>
                    <th className="px-4 py-3.5 font-semibold">Status</th>
                    <th className="px-4 py-3.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u, idx) => {
                    const isCustomized = Boolean(u.permissions && Object.keys(u.permissions).length > 0);
                    const isCurrentSession = (u.userId || u.uid) === (userProfile?.userId || userProfile?.uid);

                    return (
                      <tr key={u.userId || u.uid || u.email || `user-row-${idx}`} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {u.fullName}
                          {isCurrentSession && (
                            <span className="ml-2 text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                              (You)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600">{u.email}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              u.role === 'Production Manager'
                                ? 'bg-purple-50 border-purple-200 text-purple-700'
                                : u.role === 'Administrator'
                                ? 'bg-amber-50 border-amber-200 text-amber-700'
                                : u.role === 'Farm Manager'
                                ? 'bg-blue-50 border-blue-200 text-blue-700'
                                : 'bg-slate-100 border-slate-200 text-slate-700'
                            }`}
                          >
                            {u.role}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {hasAllFarmsAccess(u) ? (
                            <span className="font-semibold text-slate-800">Company-wide (All Farms)</span>
                          ) : (() => {
                            const userFarms = getUserAssignedFarmIds(u);
                            if (userFarms.length === 0) {
                              return <span className="text-rose-600 font-medium">Unassigned</span>;
                            }
                            return (
                              <span className="font-medium">
                                {userFarms
                                  .map((fid) => {
                                    const match = farms.find((f) => f.farmId.toLowerCase() === fid.toLowerCase());
                                    return match ? `${match.farmName} (${fid})` : fid;
                                  })
                                  .join(', ')}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => handleOpenPermissionsMatrix(u)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:border-slate-300 text-slate-700 transition cursor-pointer"
                          >
                            <Sliders className="w-3 h-3 text-blue-600" />
                            <span>
                              {u.role === 'Production Manager'
                                ? 'Full Authority (PM)'
                                : isCustomized
                                ? `Explicit Grants${u.permissionVersion === 2 ? ' (v2)' : ' (v1)'}`
                                : 'Default Deny (0 Grants)'}
                            </span>
                          </button>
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
                          <div className="flex items-center justify-end gap-1.5">
                            {/* 1. Permissions Matrix */}
                            <button
                              onClick={() => handleOpenPermissionsMatrix(u)}
                              title="Configure Granular Action Permissions"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-purple-200 text-purple-700 bg-purple-50 hover:bg-purple-100 transition cursor-pointer"
                            >
                              <Sliders className="w-3.5 h-3.5 text-purple-600" />
                              <span>Permissions</span>
                            </button>

                            {/* 2. Edit Profile */}
                            <button
                              onClick={() => handleOpenEdit(u)}
                              title="Edit Profile Metadata & Role"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 bg-slate-50 hover:bg-slate-100 hover:text-blue-600 transition cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5 text-slate-500" />
                              <span>Edit</span>
                            </button>

                            {/* 3. Change Password */}
                            <button
                              onClick={() => handleOpenPassword(u)}
                              title="Change User Password"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
                              <span>Password</span>
                            </button>

                            {/* 4. Active/Inactive Toggle */}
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

                            {/* 5. Delete User */}
                            <button
                              onClick={() => setDeleteTargetUser(u)}
                              title="Delete User Account"
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100 hover:border-rose-300 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUBMODULE 2: ENROLL USER */}
      {activeTab === 'enroll' && (
        <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-600" />
            Enroll Authorized System User
          </h2>
          <p className="text-xs text-slate-500">
            Creates an authoritative Firebase Authentication account and synchronizes their authorized Firestore profile. You can enroll peer Production Managers or staff.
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
                className="w-full px-3 py-2 pr-10 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                System Role <span className="text-rose-500">*</span>
              </label>
              <select
                value={role}
                onChange={(e) => {
                  const newRole = e.target.value as SystemRole;
                  setRole(newRole);
                  if (newRole === 'Production Manager' || newRole === 'Administrator') {
                    setFarmScope('ALL');
                    setAssignedFarmId('');
                    setAssignedFarmIds([]);
                  } else {
                    setFarmScope('SELECTED');
                  }
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
              >
                <option value="Production Manager">Production Manager (Master Admin / Company-wide)</option>
                <option value="Administrator">Administrator (Master Operational Administrator)</option>
                <option value="Farm Manager">Farm Manager (Operational Manager)</option>
                <option value="Office Clerk">Office Clerk (Data Entry Staff)</option>
              </select>
            </div>

            {role === 'Production Manager' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Recovery Email Address <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  placeholder="manager.recovery@gmail.com"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            )}

            {role !== 'Production Manager' && (
              <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                {role === 'Administrator' && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Administrator Farm Access Scope <span className="text-rose-500">*</span>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFarmScope('ALL');
                          setAssignedFarmId('');
                          setAssignedFarmIds([]);
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                          farmScope === 'ALL'
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        All Farms (Company-Wide)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFarmScope('SELECTED')}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                          farmScope === 'SELECTED'
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        Selected Farms Only
                      </button>
                    </div>
                  </div>
                )}

                {(role !== 'Administrator' || farmScope === 'SELECTED') && (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Assigned Farm(s) <span className="text-rose-500">*</span>
                      <span className="ml-1 text-[11px] font-normal text-slate-500">
                        (Select one or more farms)
                      </span>
                    </label>
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                      {farms.map((f, fIdx) => {
                        const checked = assignedFarmIds.includes(f.farmId);
                        return (
                          <label
                            key={f.farmId || `farm-opt-${fIdx}`}
                            className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer transition ${
                              checked
                                ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = checked
                                    ? assignedFarmIds.filter((id) => id !== f.farmId)
                                    : [...assignedFarmIds, f.farmId];
                                  setAssignedFarmIds(next);
                                  setAssignedFarmId(next[0] || '');
                                }}
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                              <span>{f.farmName} ({f.farmId})</span>
                            </div>
                            <span className="text-[10px] text-slate-400">{f.farmStatus}</span>
                          </label>
                        );
                      })}
                      {farms.length === 0 && (
                        <p className="text-xs text-slate-400 italic py-2">No farms found.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {role !== 'Production Manager' && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-start gap-2">
                <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Default Deny Security Policy:</strong> Newly enrolled {role} accounts begin with <strong>all module and submodule permissions disabled</strong>. After creating the user, open their <strong>Permissions Matrix</strong> to grant exact permissions.
                </span>
              </div>
            )}

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center justify-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                <span>{submitting ? 'Creating User Account...' : 'Confirm & Enroll User'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBMODULE 3: SYSTEM HEALTH CHECK & V2 AUTHORIZATION MIGRATION */}
      {activeTab === 'health' && (
        <div className="max-w-2xl mx-auto space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-blue-600" />
                System Health & Authentication Diagnostics
              </h2>
              <button
                onClick={checkBackendStatus}
                disabled={checkingBackend}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingBackend ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-2">
              <p><strong>Total Active Production Managers:</strong> <span className="font-mono font-bold text-blue-600">{activePmCount}</span></p>
              <p><strong>Total Registered Users:</strong> <span className="font-mono font-bold">{users.length}</span></p>
              <p><strong>Users Pending v2 Authorization Normalization:</strong> <span className="font-mono font-bold text-amber-700">{users.filter((u) => needsPermissionMigration(u)).length}</span></p>
              <p><strong>Backend Status:</strong> {backendStatus?.backendOnline ? 'Online' : 'Standard Mode'}</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-purple-600" />
                  Non-Destructive v2 Permission & Farm Scope Migration
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Normalizes legacy user documents into strict Default Deny v2 submodule schemas and Farm Scope fields while preserving all UIDs, Auth credentials, and business data. Always saves a pre-migration JSON snapshot to <code className="font-mono">backups/</code>.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={migrationLoading}
                onClick={() => handleRunPermissionMigration(true)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-semibold border border-slate-300 cursor-pointer disabled:opacity-50"
              >
                {migrationLoading ? 'Running...' : 'Preview Migration (Dry Run)'}
              </button>
              <button
                type="button"
                disabled={migrationLoading}
                onClick={() => handleRunPermissionMigration(false)}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
              >
                {migrationLoading ? 'Migrating...' : 'Create Backup & Migrate Users to v2'}
              </button>
            </div>

            {migrationResult && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-2">
                <div className="flex flex-wrap gap-4 font-semibold">
                  <span>Total Users: <strong className="font-mono">{migrationResult.totalUsers}</strong></span>
                  <span className="text-purple-700">{migrationResult.dryRun ? 'Would Migrate' : 'Migrated'}: <strong className="font-mono">{migrationResult.migratedCount}</strong></span>
                  <span className="text-emerald-700">Already v2: <strong className="font-mono">{migrationResult.alreadyV2Count}</strong></span>
                </div>
                {migrationResult.backupFile && (
                  <p className="text-[11px] text-slate-600">
                    Snapshot Backup File: <code className="font-mono bg-white px-1.5 py-0.5 border border-slate-200 rounded">{migrationResult.backupFile}</code>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* INTERACTIVE GRANULAR PERMISSION MATRIX & FARM SCOPE MODAL                 */}
      {/* ========================================================================= */}
      {permissionTargetUser && (() => {
        const currentUid = userProfile?.userId || userProfile?.uid;
        const targetUid = permissionTargetUser.docId || permissionTargetUser.userId || permissionTargetUser.uid;
        const isSelfTarget = Boolean(currentUid && targetUid && currentUid === targetUid);
        const isTargetPm = permissionTargetUser.role === 'Production Manager';
        const isMatrixLocked = isSelfTarget || isTargetPm;

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 max-h-[92vh] flex flex-col">
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-purple-100 text-purple-700">
                    <Sliders className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">Granular Permission Matrix &amp; Farm Scope</h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                        {permissionTargetUser.role}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      User: <strong className="text-slate-800">{permissionTargetUser.fullName}</strong> ({permissionTargetUser.email}) — Default Deny Policy Active
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setPermissionTargetUser(null)}
                  className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {isSelfTarget && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex items-center gap-2 font-semibold shrink-0">
                  <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Self-Modification Safeguard: You cannot edit your own permissions or farm scope. Ask another Production Manager if administrative changes are required.
                  </span>
                </div>
              )}

              {!isSelfTarget && isTargetPm && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 flex items-center gap-2 font-semibold shrink-0">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    Production Manager accounts always hold full company-wide authority and cannot be restricted.
                  </span>
                </div>
              )}

              {/* Category Filter Tabs */}
              <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-100 text-xs shrink-0">
                {['ALL', 'Operations', 'Administration', 'Reports', 'System', 'Future Modules'].map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setPermissionCategoryFilter(cat)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      permissionCategoryFilter === cat
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}

                {!isMatrixLocked && (
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleResetDraftPermissionsToRoleBaseline}
                      className="flex items-center gap-1 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs font-semibold transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Clear All (Default Deny)</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Matrix Scrollable Body */}
              <div className="overflow-y-auto flex-1 space-y-4 pr-1">
                {/* Inline Farm Scope & Multi-Farm Assignment Panel */}
                {!isTargetPm && (
                  <div className="p-4 bg-blue-50/50 border border-blue-200 rounded-xl space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-blue-600" />
                          Farm Scope &amp; Multi-Farm Assignment (Evaluated Independently From Module Grants)
                        </h4>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Setting All Farms does NOT implicitly grant any module permissions. Module permissions must still be explicitly granted below.
                        </p>
                      </div>
                    </div>

                    {permissionTargetUser.role === 'Administrator' && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isMatrixLocked}
                          onClick={() => {
                            setDraftFarmScope('ALL');
                            setDraftAssignedFarmIds([]);
                          }}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                            draftFarmScope === 'ALL'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          All Farms (Company-Wide)
                        </button>
                        <button
                          type="button"
                          disabled={isMatrixLocked}
                          onClick={() => setDraftFarmScope('SELECTED')}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                            draftFarmScope === 'SELECTED'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          Selected Farms Only
                        </button>
                      </div>
                    )}

                    {(permissionTargetUser.role !== 'Administrator' || draftFarmScope === 'SELECTED') && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {farms.map((f) => {
                          const checked = draftAssignedFarmIds.some(
                            (id) => id.toLowerCase() === f.farmId.toLowerCase()
                          );
                          return (
                            <label
                              key={f.farmId}
                              className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer transition ${
                                checked
                                  ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  disabled={isMatrixLocked}
                                  checked={checked}
                                  onChange={() => {
                                    setDraftAssignedFarmIds((prev) =>
                                      checked
                                        ? prev.filter((id) => id.toLowerCase() !== f.farmId.toLowerCase())
                                        : [...prev, f.farmId]
                                    );
                                  }}
                                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                />
                                <span>{f.farmName} ({f.farmId})</span>
                              </div>
                              <span className="text-[10px] text-slate-400">{f.farmStatus}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {CANONICAL_MODULE_REGISTRY.filter(
                  (mod) => permissionCategoryFilter === 'ALL' || mod.category === permissionCategoryFilter
                ).map((mod) => {
                  const isLockedUserMgmt =
                    mod.moduleId === 'user_management' && !isTargetPm;
                  const modActionsDraft = draftFullMatrix.actions[mod.moduleId] || {};
                  const modSubsDraft = draftFullMatrix.subModules[mod.moduleId] || {};

                  return (
                    <div key={mod.moduleId} className="p-4 bg-slate-50/70 border border-slate-200 rounded-xl space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                            <Layers className="w-4 h-4 text-purple-600" />
                            {mod.displayName}
                          </h4>
                          <p className="text-[11px] text-slate-500 mt-0.5">{mod.description}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {!isMatrixLocked && !isLockedUserMgmt && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleModuleGrantAll(mod.moduleId, true)}
                                className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                              >
                                Grant All
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleModuleGrantAll(mod.moduleId, false)}
                                className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                              >
                                Revoke All
                              </button>
                            </>
                          )}
                          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider bg-white px-2 py-0.5 rounded border border-slate-200">
                            {mod.category}
                          </span>
                        </div>
                      </div>

                      {isLockedUserMgmt && (
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800 flex items-center gap-2 font-medium">
                          <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            User Management is strictly restricted exclusively to Production Manager and cannot be granted to {permissionTargetUser.role}.
                          </span>
                        </div>
                      )}

                      {mod.subModules && mod.subModules.length > 0 ? (
                        <div className="space-y-3 pt-2 border-t border-slate-200/70">
                          {mod.subModules.map((sub) => {
                            const subDraft = modSubsDraft[sub.key] || {};
                            return (
                              <div key={sub.key} className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div>
                                    <span className="text-xs font-bold text-slate-900">{sub.label}</span>
                                    {sub.description && (
                                      <p className="text-[10px] text-slate-500">{sub.description}</p>
                                    )}
                                  </div>
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {mod.moduleId}.{sub.key}
                                  </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                  {sub.actions.map((actKey) => {
                                    const actMeta = mod.availableActions.find((a) => a.key === actKey);
                                    const isGranted = isTargetPm
                                      ? true
                                      : isLockedUserMgmt
                                      ? false
                                      : Boolean(subDraft[actKey]);

                                    return (
                                      <div
                                        key={`${sub.key}-${actKey}`}
                                        onClick={() => {
                                          if (isMatrixLocked || isLockedUserMgmt) return;
                                          setDraftFullMatrix((prev) => {
                                            const next: FullPermissionMatrix = JSON.parse(JSON.stringify(prev));
                                            if (!next.subModules[mod.moduleId]) next.subModules[mod.moduleId] = {};
                                            if (!next.subModules[mod.moduleId][sub.key]) {
                                              next.subModules[mod.moduleId][sub.key] = {};
                                            }
                                            next.subModules[mod.moduleId][sub.key][actKey] = !isGranted;

                                            // Recompute module-level action rollup
                                            if (!next.actions[mod.moduleId]) next.actions[mod.moduleId] = {};
                                            const declaringSubs = mod.subModules!.filter((s) =>
                                              s.actions.includes(actKey)
                                            );
                                            next.actions[mod.moduleId][actKey] = declaringSubs.some(
                                              (s) => next.subModules[mod.moduleId]?.[s.key]?.[actKey] === true
                                            );
                                            return next;
                                          });
                                        }}
                                        className={`p-2.5 rounded-xl border transition flex items-center justify-between ${
                                          isMatrixLocked || isLockedUserMgmt
                                            ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                                            : isGranted
                                            ? 'bg-purple-50/80 border-purple-200 text-purple-950 cursor-pointer'
                                            : 'bg-slate-50/60 border-slate-200 text-slate-600 hover:border-slate-300 cursor-pointer'
                                        }`}
                                      >
                                        <div className="space-y-0.5 pr-2">
                                          <span className="text-xs font-bold block">{actMeta?.label || actKey}</span>
                                          <span className="text-[10px] text-slate-500 block leading-tight">
                                            {actMeta?.description || `${sub.label}: ${actKey}`}
                                          </span>
                                        </div>
                                        <div
                                          className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                                            isGranted
                                              ? 'bg-purple-600 border-purple-600 text-white'
                                              : 'bg-slate-100 border-slate-300 text-transparent'
                                          }`}
                                        >
                                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200/60">
                          {mod.availableActions.map((act) => {
                            const isGranted = isTargetPm
                              ? true
                              : isLockedUserMgmt
                              ? false
                              : Boolean(modActionsDraft[act.key]);

                            return (
                              <div
                                key={act.key}
                                onClick={() => {
                                  if (isMatrixLocked || isLockedUserMgmt) return;
                                  setDraftFullMatrix((prev) => {
                                    const next: FullPermissionMatrix = JSON.parse(JSON.stringify(prev));
                                    if (!next.actions[mod.moduleId]) next.actions[mod.moduleId] = {};
                                    next.actions[mod.moduleId][act.key] = !isGranted;
                                    return next;
                                  });
                                }}
                                className={`p-2.5 rounded-xl border transition flex items-center justify-between ${
                                  isMatrixLocked || isLockedUserMgmt
                                    ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                                    : isGranted
                                    ? 'bg-purple-50/80 border-purple-200 text-purple-950 cursor-pointer'
                                    : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 cursor-pointer'
                                }`}
                              >
                                <div className="space-y-0.5 pr-2">
                                  <span className="text-xs font-bold block">{act.label}</span>
                                  <span className="text-[10px] text-slate-500 block leading-tight">
                                    {act.description}
                                  </span>
                                </div>

                                <div
                                  className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                                    isGranted
                                      ? 'bg-purple-600 border-purple-600 text-white'
                                      : 'bg-slate-100 border-slate-300 text-transparent'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-between pt-3 border-t border-slate-200 shrink-0">
                <span className="text-xs text-slate-500">
                  Explicit permission grants saved directly to <span className="font-mono">Users/{targetUid}</span> (v2).
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setPermissionTargetUser(null)}
                    className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Close
                  </button>
                  {!isMatrixLocked && (
                    <button
                      type="button"
                      disabled={isSavingPermissions}
                      onClick={handleSavePermissionsMatrix}
                      className="px-5 py-2 bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>{isSavingPermissions ? 'Saving Matrix...' : 'Save Permission Matrix'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* OTHER MODALS: EDIT PROFILE / CHANGE PASSWORD / DELETE / TOGGLE STATUS      */}
      {/* ========================================================================= */}
      {/* EDIT PROFILE MODAL */}
      {editTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Pencil className="w-4 h-4 text-blue-600" />
                Edit User Profile & Role
              </h3>
              <button onClick={() => setEditTargetUser(null)} className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateUser} className="space-y-4">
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
                  Email / Login ID <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  System Role <span className="text-rose-500">*</span>
                </label>
                {(() => {
                  const isEditingSelf =
                    (editTargetUser.docId || editTargetUser.userId || editTargetUser.uid) ===
                    (userProfile?.userId || userProfile?.uid);
                  return (
                    <select
                      disabled={isEditingSelf}
                      value={editRole}
                      onChange={(e) => {
                        const nextRole = e.target.value as SystemRole;
                        setEditRole(nextRole);
                        if (nextRole === 'Production Manager') {
                          setEditFarmScope('ALL');
                          setEditAssignedFarmId('');
                          setEditAssignedFarmIds([]);
                        } else if (nextRole === 'Administrator') {
                          if (editAssignedFarmIds.length === 0) {
                            setEditFarmScope('ALL');
                          }
                        } else {
                          setEditFarmScope('SELECTED');
                        }
                      }}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed"
                    >
                      <option value="Production Manager">Production Manager</option>
                      <option value="Administrator">Administrator</option>
                      <option value="Farm Manager">Farm Manager</option>
                      <option value="Office Clerk">Office Clerk</option>
                    </select>
                  );
                })()}
              </div>

              {editRole === 'Production Manager' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Recovery Email Address
                  </label>
                  <input
                    type="email"
                    value={editRecoveryEmail}
                    onChange={(e) => setEditRecoveryEmail(e.target.value)}
                    placeholder="manager.recovery@gmail.com"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              )}

              {editRole !== 'Production Manager' && (
                <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  {editRole === 'Administrator' && (
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Administrator Farm Access Scope <span className="text-rose-500">*</span>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditFarmScope('ALL');
                            setEditAssignedFarmId('');
                            setEditAssignedFarmIds([]);
                          }}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                            editFarmScope === 'ALL'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          All Farms (Company-Wide)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditFarmScope('SELECTED')}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                            editFarmScope === 'SELECTED'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          Selected Farms Only
                        </button>
                      </div>
                    </div>
                  )}

                  {(editRole !== 'Administrator' || editFarmScope === 'SELECTED') && (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Assigned Farm(s) <span className="text-rose-500">*</span>
                        <span className="ml-1 text-[11px] font-normal text-slate-500">
                          (Select one or more farms)
                        </span>
                      </label>
                      <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                        {farms.map((f, fIdx) => {
                          const checked = editAssignedFarmIds.includes(f.farmId);
                          return (
                            <label
                              key={f.farmId || `farm-edit-opt-${fIdx}`}
                              className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer transition ${
                                checked
                                  ? 'bg-blue-50 border-blue-300 text-blue-900 font-semibold'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = checked
                                      ? editAssignedFarmIds.filter((id) => id !== f.farmId)
                                      : [...editAssignedFarmIds, f.farmId];
                                    setEditAssignedFarmIds(next);
                                    setEditAssignedFarmId(next[0] || '');
                                  }}
                                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                />
                                <span>{f.farmName} ({f.farmId})</span>
                              </div>
                              <span className="text-[10px] text-slate-400">{f.farmStatus}</span>
                            </label>
                          );
                        })}
                        {farms.length === 0 && (
                          <p className="text-xs text-slate-400 italic py-2">No farms found.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Account Status</label>
                <select
                  disabled={
                    (editTargetUser.docId || editTargetUser.userId || editTargetUser.uid) ===
                    (userProfile?.userId || userProfile?.uid)
                  }
                  value={editAccountStatus}
                  onChange={(e) => setEditAccountStatus(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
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

      {/* DELETE USER CONFIRMATION MODAL WITH LAST ACTIVE PM SAFEGUARD */}
      {deleteTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-rose-100 text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Confirm User Deletion</h3>
                <p className="text-xs text-rose-600 font-medium">Safe User Deletion Flow</p>
              </div>
            </div>

            {/* Check Last Active PM Guard */}
            {(() => {
              const guard = canDeactivateOrDeleteUser(userProfile!, deleteTargetUser, users);
              if (!guard.allowed) {
                return (
                  <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
                    <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                      SECURITY SAFEGUARD ACTIVE
                    </p>
                    <p className="text-xs text-amber-800 leading-relaxed font-semibold">
                      {guard.reason}
                    </p>
                  </div>
                );
              }

              return (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-2">
                  <p className="font-semibold">
                    Are you sure you want to delete this user? The user account will be removed, but all business records will remain completely intact.
                  </p>
                  <div className="pt-2 border-t border-rose-200 text-[11px] text-slate-700 space-y-1">
                    <p><strong className="text-slate-900">User:</strong> {deleteTargetUser.fullName}</p>
                    <p><strong className="text-slate-900">Email:</strong> <span className="font-mono">{deleteTargetUser.email}</span></p>
                    <p><strong className="text-slate-900">Role:</strong> {deleteTargetUser.role}</p>
                  </div>
                </div>
              );
            })()}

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
                disabled={submitting || !canDeactivateOrDeleteUser(userProfile!, deleteTargetUser, users).allowed}
                onClick={handleDeleteUser}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{submitting ? 'Deleting Access...' : 'Confirm Delete User'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STATUS CHANGE MODAL WITH LAST ACTIVE PM SAFEGUARD */}
      {statusTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Confirm User Status Change
            </h3>

            {/* Check Last Active PM Guard */}
            {(() => {
              const guard = canDeactivateOrDeleteUser(userProfile!, statusTargetUser, users);
              if (statusTargetUser.accountStatus === 'Active' && !guard.allowed) {
                return (
                  <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
                    <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                      SECURITY SAFEGUARD ACTIVE
                    </p>
                    <p className="text-xs text-amber-800 leading-relaxed font-semibold">
                      {guard.reason}
                    </p>
                  </div>
                );
              }

              return (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Are you sure you want to change the account status of{' '}
                  <strong className="text-slate-900">{statusTargetUser.fullName}</strong> ({statusTargetUser.email}) from{' '}
                  <span className="font-semibold text-amber-600">{statusTargetUser.accountStatus}</span> to{' '}
                  <span className="font-semibold text-emerald-600">
                    {statusTargetUser.accountStatus === 'Active' ? 'Inactive' : 'Active'}
                  </span>
                  ?
                </p>
              );
            })()}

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
                disabled={
                  statusTargetUser.accountStatus === 'Active' &&
                  !canDeactivateOrDeleteUser(userProfile!, statusTargetUser, users).allowed
                }
                onClick={handleToggleUserStatus}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                Confirm Status Change
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CHANGE USER PASSWORD MODAL */}
      {passwordTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-indigo-50 text-indigo-600">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Change User Password</h3>
                  <p className="text-[11px] text-slate-500">Firebase Authentication Credentials</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTargetUser(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
              <p><strong className="text-slate-800">Target User:</strong> {passwordTargetUser.fullName}</p>
              <p><strong className="text-slate-800">Email:</strong> <span className="font-mono">{passwordTargetUser.email}</span></p>
              <p><strong className="text-slate-800">Role:</strong> {passwordTargetUser.role}</p>
            </div>

            <form onSubmit={handleChangeUserPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  New Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showTargetPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={targetNewPassword}
                    onChange={(e) => setTargetNewPassword(e.target.value)}
                    placeholder="Enter new password (min 6 chars)"
                    className="w-full px-3 py-2 pr-10 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTargetPassword(!showTargetPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showTargetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirm New Password <span className="text-rose-500">*</span>
                </label>
                <input
                  type={showTargetPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={targetConfirmPassword}
                  onChange={(e) => setTargetConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  className="w-full px-3 py-2 pr-10 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-3">
                <button
                  type="button"
                  disabled={submittingPassword}
                  onClick={handleSendResetEmail}
                  className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors text-center"
                >
                  Send Password Reset Email Instead
                </button>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setPasswordTargetUser(null)}
                    className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingPassword}
                    className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer flex items-center gap-1.5"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{submittingPassword ? 'Updating Password...' : 'Update Password'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SYSTEM RESET MODAL */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600" />
                Reset User Account System
              </h3>
              <button onClick={() => setShowResetModal(false)} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
              <p className="text-xs font-bold text-rose-950 uppercase tracking-wide flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                WARNING: RESET USER ACCOUNTS
              </p>
              <p className="text-xs text-rose-900 leading-relaxed font-semibold">
                This will reset user login accounts and place the portal into First Admin mode. Employee, farm, leave, and quota business records will NOT be deleted.
              </p>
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
