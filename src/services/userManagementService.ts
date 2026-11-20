import { initializeApp, deleteApp } from 'firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  updateProfile,
  deleteUser,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { Farm, SystemRole, UserPermissionsMap, UserProfile } from '../types';
import {
  CANONICAL_MODULE_REGISTRY,
  VALID_SYSTEM_ROLES,
  buildCanonicalGeneralUserV3Permissions,
  buildProvisionedUserProfile,
  canDeactivateOrDeleteUser,
  isProductionManager,
  sanitizePermissionsForPersistence,
} from '../utils/permissionUtils';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ============================================================================
// Canonical V3 Permission Draft Manipulation Helpers (Shared by Add & Edit)
// ============================================================================

function clonePermissions(raw?: UserPermissionsMap | null): UserPermissionsMap {
  return sanitizePermissionsForPersistence(raw || buildCanonicalGeneralUserV3Permissions('all_off'), 'General User');
}

function recomputeModuleRollup(
  draft: UserPermissionsMap,
  moduleId: string
): UserPermissionsMap {
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
  if (!modDef || modDef.moduleId === 'user_management') return draft;

  const modules = { ...(draft.modules || {}) };
  const subModules = { ...(draft.subModules || {}) };
  const actions = { ...(draft.actions || {}) };

  const modActs: Record<string, boolean> = { ...(actions[moduleId] || {}) };

  if (modDef.subModules && modDef.subModules.length > 0) {
    const modSubs = { ...(subModules[moduleId] || {}) };
    for (const act of modDef.availableActions) {
      const declaringSubs = modDef.subModules.filter((s) => s.actions.includes(act.key));
      if (declaringSubs.length > 0) {
        modActs[act.key] = declaringSubs.some((s) => modSubs[s.key]?.[act.key] === true);
      } else {
        modActs[act.key] = modActs[act.key] === true;
      }
    }
    subModules[moduleId] = modSubs;
  }

  actions[moduleId] = modActs;
  modules[moduleId] = Object.values(modActs).some((v) => v === true);

  return { modules, subModules, actions };
}

export function toggleModulePermission(
  current: UserPermissionsMap | null | undefined,
  moduleId: string,
  enable: boolean
): UserPermissionsMap {
  if (moduleId === 'user_management') {
    return clonePermissions(current);
  }
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
  if (!modDef) return clonePermissions(current);

  const next = clonePermissions(current);
  next.modules = { ...(next.modules || {}), [moduleId]: enable };
  next.actions = { ...(next.actions || {}), [moduleId]: {} };

  for (const act of modDef.availableActions) {
    next.actions[moduleId][act.key] = enable;
  }

  if (modDef.subModules && modDef.subModules.length > 0) {
    next.subModules = { ...(next.subModules || {}), [moduleId]: {} };
    for (const sub of modDef.subModules) {
      next.subModules[moduleId][sub.key] = {};
      for (const sAct of sub.actions) {
        next.subModules[moduleId][sub.key][sAct] = enable;
      }
    }
  }

  return next;
}

export function toggleSubModulePermission(
  current: UserPermissionsMap | null | undefined,
  moduleId: string,
  subKey: string,
  enable: boolean
): UserPermissionsMap {
  if (moduleId === 'user_management') {
    return clonePermissions(current);
  }
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
  const subDef = modDef?.subModules?.find((s) => s.key === subKey);
  if (!modDef || !subDef) return clonePermissions(current);

  const next = clonePermissions(current);
  const modSubs = { ...(next.subModules?.[moduleId] || {}) };
  const subActs: Record<string, boolean> = {};
  for (const sAct of subDef.actions) {
    subActs[sAct] = enable;
  }
  modSubs[subKey] = subActs;
  next.subModules = { ...(next.subModules || {}), [moduleId]: modSubs };

  return recomputeModuleRollup(next, moduleId);
}

export function toggleSubModuleActionPermission(
  current: UserPermissionsMap | null | undefined,
  moduleId: string,
  subKey: string,
  actionKey: string,
  enable: boolean
): UserPermissionsMap {
  if (moduleId === 'user_management') {
    return clonePermissions(current);
  }
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
  const subDef = modDef?.subModules?.find((s) => s.key === subKey);
  if (!modDef || !subDef || !subDef.actions.includes(actionKey)) {
    return clonePermissions(current);
  }

  const next = clonePermissions(current);
  const modSubs = { ...(next.subModules?.[moduleId] || {}) };
  const subActs = { ...(modSubs[subKey] || {}), [actionKey]: enable };
  modSubs[subKey] = subActs;
  next.subModules = { ...(next.subModules || {}), [moduleId]: modSubs };

  return recomputeModuleRollup(next, moduleId);
}

export function toggleModuleActionPermission(
  current: UserPermissionsMap | null | undefined,
  moduleId: string,
  actionKey: string,
  enable: boolean
): UserPermissionsMap {
  if (moduleId === 'user_management') {
    return clonePermissions(current);
  }
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === moduleId);
  if (!modDef) return clonePermissions(current);

  const next = clonePermissions(current);
  if (modDef.subModules && modDef.subModules.length > 0) {
    const modSubs = { ...(next.subModules?.[moduleId] || {}) };
    for (const sub of modDef.subModules) {
      if (sub.actions.includes(actionKey)) {
        modSubs[sub.key] = { ...(modSubs[sub.key] || {}), [actionKey]: enable };
      }
    }
    next.subModules = { ...(next.subModules || {}), [moduleId]: modSubs };
    return recomputeModuleRollup(next, moduleId);
  }

  const modActs = { ...(next.actions?.[moduleId] || {}), [actionKey]: enable };
  next.actions = { ...(next.actions || {}), [moduleId]: modActs };
  next.modules = {
    ...(next.modules || {}),
    [moduleId]: Object.values(modActs).some((v) => v === true),
  };

  return next;
}

// ============================================================================
// Error Mapping
// ============================================================================

export function mapUserManagementError(err: any): string {
  if (!err) return 'An unexpected error occurred while managing user accounts.';
  const code = String(err.code || '').toLowerCase();
  const message = String(err.message || err);

  if (code.includes('email-already-in-use')) {
    return 'This email address is already registered in Firebase Authentication.';
  }
  if (code.includes('invalid-email')) {
    return 'Please enter a valid email address format (e.g. user@knspoultry.com).';
  }
  if (code.includes('weak-password')) {
    return 'Password is too weak. Please choose a password with at least 6 characters.';
  }
  if (code.includes('operation-not-allowed')) {
    return 'Email/Password sign-in is disabled in Firebase Authentication settings.';
  }
  if (code.includes('network-request-failed')) {
    return 'Network error while contacting Firebase Authentication. Please check your connection and try again.';
  }
  if (code.includes('permission-denied')) {
    return 'Permission denied by Firestore Security Rules. Verify you are signed in as an active Production Manager and that all required fields (including Farm Scope for General Users) are valid.';
  }
  if (code.includes('unavailable')) {
    return 'Firestore service is temporarily unavailable. Please retry in a moment.';
  }

  return message || 'Operation failed.';
}

// ============================================================================
// Input Validation & Scope Normalization
// ============================================================================

export function resolveValidAssignedFarms(
  requestedFarmIds: string[],
  availableFarms: Farm[]
): string[] {
  const canonicalByLower = new Map<string, string>();
  for (const farm of availableFarms) {
    const cleanId = String(farm.farmId || '').trim();
    if (cleanId) {
      canonicalByLower.set(cleanId.toLowerCase(), cleanId);
    }
  }

  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const raw of requestedFarmIds || []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const canonical = canonicalByLower.size > 0 ? canonicalByLower.get(lower) : clean;
    if (!canonical) {
      throw new Error(`Assigned farm "${clean}" does not match any existing farm record.`);
    }
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(canonical);
    }
  }
  return resolved;
}

export interface CreateSystemUserInput {
  fullName: string;
  email: string;
  loginId?: string;
  password: string;
  confirmPassword: string;
  recoveryEmail?: string;
  role: SystemRole;
  assignedFarmIds: string[];
  accountStatus: 'Active' | 'Inactive';
  permissions?: UserPermissionsMap;
}

export interface UpdateSystemUserInput {
  targetUser: UserProfile;
  fullName: string;
  email: string;
  loginId?: string;
  recoveryEmail?: string;
  role: SystemRole;
  assignedFarmIds: string[];
  accountStatus: 'Active' | 'Inactive';
  permissions?: UserPermissionsMap;
}

export interface SystemUserAdapter {
  getCallerUid: () => string | null | Promise<string | null>;
  fetchUserById: (uid: string) => Promise<UserProfile | null>;
  fetchAllUsers: () => Promise<UserProfile[]>;
  fetchAllFarms: () => Promise<Farm[]>;
  createAuthUser: (email: string, password: string, fullName: string) => Promise<{
    uid: string;
    rollbackAuthUser: () => Promise<void>;
    cleanup: () => Promise<void>;
  }>;
  writeUserProfile: (uid: string, profile: UserProfile & Record<string, any>) => Promise<void>;
  verifyUserProfileExists: (uid: string) => Promise<UserProfile | null>;
  updateUserProfileDoc: (docId: string, updates: Record<string, any>) => Promise<void>;
  deleteUserProfileDoc: (docId: string) => Promise<void>;
}

const defaultFirebaseAdapter: SystemUserAdapter = {
  getCallerUid: async () => {
    const { auth } = await import('../firebase');
    return auth.currentUser?.uid || null;
  },
  fetchUserById: async (uid: string) => {
    const { db } = await import('../firebase');
    const snap = await getDoc(doc(db, 'Users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as UserProfile;
    return { ...data, docId: snap.id, userId: data.userId || data.uid || snap.id };
  },
  fetchAllUsers: async () => {
    const { db } = await import('../firebase');
    const snap = await getDocs(collection(db, 'Users'));
    return snap.docs.map((d) => {
      const data = d.data() as UserProfile;
      const resolvedId = data.userId || data.uid || d.id;
      return {
        ...data,
        docId: d.id,
        userId: resolvedId,
        uid: data.uid || resolvedId,
      };
    });
  },
  fetchAllFarms: async () => {
    const { db } = await import('../firebase');
    const snap = await getDocs(collection(db, 'Farms'));
    return snap.docs.map((d) => ({
      ...(d.data() as Farm),
      farmId: d.data().farmId || d.id,
    }));
  },
  createAuthUser: async (cleanEmail: string, password: string, cleanFullName: string) => {
    const { firebaseAppConfig } = await import('../firebase');
    const secondaryAppName = `UserEnroll_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const secondaryApp = initializeApp(firebaseAppConfig, secondaryAppName);
    const secondaryAuth = initializeAuth(secondaryApp, { persistence: inMemoryPersistence });
    let createdUser: any = null;

    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
      createdUser = cred.user;
      try {
        await updateProfile(cred.user, { displayName: cleanFullName });
      } catch (profileErr) {
        console.warn('[USER MANAGEMENT] Non-fatal notice updating displayName on new user:', profileErr);
      }

      return {
        uid: cred.user.uid,
        rollbackAuthUser: async () => {
          if (createdUser) {
            await deleteUser(createdUser);
            createdUser = null;
          }
        },
        cleanup: async () => {
          try {
            await signOut(secondaryAuth);
          } catch {
            // ignore secondary signOut cleanup errors
          }
          try {
            await deleteApp(secondaryApp);
          } catch {
            // ignore secondary deleteApp cleanup errors
          }
        },
      };
    } catch (err) {
      try {
        await signOut(secondaryAuth);
      } catch {
        // ignore
      }
      try {
        await deleteApp(secondaryApp);
      } catch {
        // ignore
      }
      throw err;
    }
  },
  writeUserProfile: async (uid: string, profile: UserProfile & Record<string, any>) => {
    const { db } = await import('../firebase');
    await setDoc(doc(db, 'Users', uid), profile);
  },
  verifyUserProfileExists: async (uid: string) => {
    const { db } = await import('../firebase');
    const snap = await getDoc(doc(db, 'Users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as UserProfile;
    return { ...data, docId: snap.id, userId: data.userId || data.uid || snap.id };
  },
  updateUserProfileDoc: async (docId: string, updates: Record<string, any>) => {
    const { db } = await import('../firebase');
    await updateDoc(doc(db, 'Users', docId), updates);
  },
  deleteUserProfileDoc: async (docId: string) => {
    const { db } = await import('../firebase');
    await deleteDoc(doc(db, 'Users', docId));
  },
};

function assertValidCallerProfile(callerProfile: UserProfile | null): UserProfile {
  if (!callerProfile || !isProductionManager(callerProfile)) {
    throw new Error('Unauthorized: Only an active Production Manager can perform system user administration.');
  }
  return callerProfile;
}

function assertUniqueEmailAndLoginId(
  existingUsers: UserProfile[],
  cleanEmail: string,
  cleanLoginId: string,
  ignoreUserId?: string
): void {
  for (const existing of existingUsers) {
    const existingIds = [existing.docId, existing.userId, existing.uid].filter(Boolean);
    if (ignoreUserId && existingIds.includes(ignoreUserId)) {
      continue;
    }

    const existingEmail = String(existing.email || '').trim().toLowerCase();
    const existingLoginId = String(existing.loginId || existingEmail).trim().toLowerCase();

    if (existingEmail && existingEmail === cleanEmail) {
      throw new Error(`An account with email "${cleanEmail}" already exists in the system directory.`);
    }
    if (cleanLoginId && (existingLoginId === cleanLoginId || existingEmail === cleanLoginId)) {
      throw new Error(`The User / Login ID "${cleanLoginId}" is already assigned to another user.`);
    }
  }
}

// ============================================================================
// 1. Create System User Account (Zero Cloud Run Dependency + Auth Rollback)
// ============================================================================

export async function createSystemUserAccount(
  input: CreateSystemUserInput,
  adapter: SystemUserAdapter = defaultFirebaseAdapter
): Promise<{ user: UserProfile }> {
  // Step 1: Validate required fields
  const cleanFullName = String(input.fullName || '').trim();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanLoginId = String(input.loginId || cleanEmail).trim().toLowerCase() || cleanEmail;
  const cleanRecovery = String(input.recoveryEmail || cleanEmail).trim().toLowerCase();
  const password = String(input.password || '');
  const confirmPassword = String(input.confirmPassword || '');
  const accountStatus: 'Active' | 'Inactive' = input.accountStatus === 'Inactive' ? 'Inactive' : 'Active';

  if (cleanFullName.length < 2) {
    throw new Error('Full Name is required (minimum 2 characters).');
  }
  if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
    throw new Error('Please provide a valid Email address.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  if (password !== confirmPassword) {
    throw new Error('Password and Confirm Password do not match.');
  }
  if (cleanRecovery && !EMAIL_REGEX.test(cleanRecovery)) {
    throw new Error('Recovery Email format is invalid.');
  }

  // Step 2: Validate System Role
  if (!VALID_SYSTEM_ROLES.has(input.role)) {
    throw new Error(`Invalid System Role "${String(input.role)}".`);
  }

  // Step 3: Verify caller authority
  const callerUid = await adapter.getCallerUid();
  if (!callerUid) {
    throw new Error('Authentication session expired. Please sign in again as Production Manager.');
  }
  const callerProfile = assertValidCallerProfile(await adapter.fetchUserById(callerUid));

  // Step 4: Validate Email & User/Login ID Uniqueness
  const [existingUsers, existingFarms] = await Promise.all([
    adapter.fetchAllUsers(),
    adapter.fetchAllFarms(),
  ]);
  assertUniqueEmailAndLoginId(existingUsers, cleanEmail, cleanLoginId);

  // Step 5: Validate Assigned Farm Scope
  let normalizedFarmIds: string[] = [];
  if (input.role === 'General User') {
    normalizedFarmIds = resolveValidAssignedFarms(input.assignedFarmIds, existingFarms);
    if (normalizedFarmIds.length === 0) {
      throw new Error('Please assign at least one valid Farm Scope for General User accounts.');
    }
  }

  // Step 6: Validate & Normalize Requested Module/Submodule/Action Permissions
  const sanitizedPermissions = sanitizePermissionsForPersistence(input.permissions, input.role);

  // Step 7: Create Firebase Authentication account via isolated secondary Firebase App
  let authHandle: Awaited<ReturnType<SystemUserAdapter['createAuthUser']>> | null = null;
  try {
    authHandle = await adapter.createAuthUser(cleanEmail, password, cleanFullName);
  } catch (authErr: any) {
    throw new Error(mapUserManagementError(authErr));
  }

  const now = new Date().toISOString();
  const actorName = callerProfile.fullName || callerProfile.email || 'Production Manager';

  try {
    // Step 8: Build & Persist Complete Authorized User Profile in Firestore
    const profilePayload = {
      ...buildProvisionedUserProfile({
        uid: authHandle.uid,
        fullName: cleanFullName,
        email: cleanEmail,
        loginId: cleanLoginId,
        recoveryEmail: cleanRecovery,
        role: input.role,
        farmScope: input.role === 'Production Manager' ? 'ALL' : 'SELECTED',
        assignedFarmIds: normalizedFarmIds,
        accountStatus,
        permissions: sanitizedPermissions,
        actorName,
        createdBy: actorName,
        createdDate: now,
      }),
      permissionVersion: 3,
      permissionUpdatedAt: now,
      permissionUpdatedBy: actorName,
    };

    await adapter.writeUserProfile(authHandle.uid, profilePayload);

    // Step 9: Verify Persisted Record
    const verified = await adapter.verifyUserProfileExists(authHandle.uid);
    if (!verified || verified.userId !== authHandle.uid || verified.role !== input.role) {
      throw new Error('User record verification failed after Firestore write.');
    }

    return { user: verified };
  } catch (persistErr: any) {
    // Step 10: Safe Auth Rollback if Firestore write or verification fails
    let rollbackNote = '';
    try {
      await authHandle.rollbackAuthUser();
    } catch (rbErr: any) {
      rollbackNote = ` Additionally, Auth account rollback reported: ${mapUserManagementError(rbErr)}`;
    }
    throw new Error(`${mapUserManagementError(persistErr)}${rollbackNote}`);
  } finally {
    await authHandle.cleanup();
  }
}

// ============================================================================
// 2. Update System User Profile, Farm Scope & Permissions (Atomic & Safeguarded)
// ============================================================================

export async function updateSystemUserAccount(
  input: UpdateSystemUserInput,
  adapter: SystemUserAdapter = defaultFirebaseAdapter
): Promise<{ updates: Record<string, any> }> {
  const { targetUser } = input;
  const targetDocId = targetUser.docId || targetUser.userId || targetUser.uid || '';
  if (!targetDocId) {
    throw new Error('Invalid user record: missing document identifier.');
  }

  const cleanFullName = String(input.fullName || '').trim();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanLoginId = String(input.loginId || targetUser.loginId || cleanEmail).trim().toLowerCase() || cleanEmail;
  const cleanRecovery = String(input.recoveryEmail || cleanEmail).trim().toLowerCase();

  if (cleanFullName.length < 2) {
    throw new Error('Full Name is required (minimum 2 characters).');
  }
  if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
    throw new Error('Please provide a valid Email address.');
  }
  if (cleanRecovery && !EMAIL_REGEX.test(cleanRecovery)) {
    throw new Error('Recovery Email format is invalid.');
  }
  if (!VALID_SYSTEM_ROLES.has(input.role)) {
    throw new Error(`Invalid System Role "${String(input.role)}".`);
  }

  const callerUid = await adapter.getCallerUid();
  if (!callerUid) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  const callerProfile = assertValidCallerProfile(await adapter.fetchUserById(callerUid));

  const targetUid = targetUser.userId || targetUser.uid || targetDocId;
  const isSelf = targetUid === callerUid || targetDocId === callerUid;

  // Enforce Self-Modification Safeguard: Admin cannot alter own role, status, farm scope, or permissions
  if (isSelf) {
    if (input.role !== targetUser.role) {
      throw new Error('Security Safeguard: You cannot modify your own System Role.');
    }
    const existingStatus = targetUser.accountStatus || targetUser.status || 'Active';
    if (input.accountStatus !== existingStatus) {
      throw new Error('Security Safeguard: You cannot change your own Account Status.');
    }
  }

  const [existingUsers, existingFarms] = await Promise.all([
    adapter.fetchAllUsers(),
    adapter.fetchAllFarms(),
  ]);

  assertUniqueEmailAndLoginId(existingUsers, cleanEmail, cleanLoginId, targetUid);

  // Enforce Last Active Production Manager Safeguard on Demotion or Deactivation
  const wasActivePm =
    targetUser.role === 'Production Manager' &&
    (targetUser.accountStatus || targetUser.status || 'Active') === 'Active';
  const willStayActivePm = input.role === 'Production Manager' && input.accountStatus === 'Active';

  if (wasActivePm && !willStayActivePm) {
    const activePmCount = existingUsers.filter(
      (u) => u.role === 'Production Manager' && (u.accountStatus || u.status || 'Active') === 'Active'
    ).length;
    if (activePmCount <= 1) {
      throw new Error(
        'Security Safeguard: Cannot demote or deactivate the last remaining active Production Manager.'
      );
    }
  }

  const now = new Date().toISOString();
  const actorName = callerProfile.fullName || callerProfile.email || 'Production Manager';

  if (isSelf) {
    // Only allow safe non-privilege profile fields on own account
    const selfUpdates: Record<string, any> = {
      fullName: cleanFullName,
      name: cleanFullName,
      email: cleanEmail,
      loginId: cleanLoginId,
      recoveryEmail: cleanRecovery,
      lastUpdated: now,
    };
    await adapter.updateUserProfileDoc(targetDocId, selfUpdates);
    return { updates: selfUpdates };
  }

  let normalizedFarmIds: string[] = [];
  if (input.role === 'General User') {
    normalizedFarmIds = resolveValidAssignedFarms(input.assignedFarmIds, existingFarms);
    if (normalizedFarmIds.length === 0) {
      throw new Error('Please assign at least one valid Farm Scope for General User accounts.');
    }
  }

  const sanitizedPermissions = sanitizePermissionsForPersistence(input.permissions, input.role);
  const accountStatus: 'Active' | 'Inactive' = input.accountStatus === 'Inactive' ? 'Inactive' : 'Active';

  const updates: Record<string, any> = {
    fullName: cleanFullName,
    name: cleanFullName,
    email: cleanEmail,
    loginId: cleanLoginId,
    recoveryEmail: cleanRecovery,
    role: input.role,
    designation: input.role,
    farmScope: input.role === 'Production Manager' ? 'ALL' : 'SELECTED',
    assignedFarmIds: normalizedFarmIds,
    assignedFarmId: input.role === 'Production Manager' ? '' : (normalizedFarmIds[0] || ''),
    farmId: input.role === 'Production Manager' ? '' : (normalizedFarmIds[0] || ''),
    farmName: input.role === 'Production Manager' ? 'Company-wide (All Farms)' : normalizedFarmIds.join(', '),
    accountStatus,
    status: accountStatus,
    permissions: sanitizedPermissions,
    permissionVersion: 3,
    permissionUpdatedAt: now,
    permissionUpdatedBy: actorName,
    lastUpdated: now,
  };

  try {
    await adapter.updateUserProfileDoc(targetDocId, updates);
    return { updates };
  } catch (err: any) {
    throw new Error(mapUserManagementError(err));
  }
}

// ============================================================================
// 3. Toggle Status & Delete User (Safeguarded, Zero Cloud Run)
// ============================================================================

export async function toggleSystemUserAccountStatus(
  targetUser: UserProfile,
  adapter: SystemUserAdapter = defaultFirebaseAdapter
): Promise<'Active' | 'Inactive'> {
  const callerUid = await adapter.getCallerUid();
  if (!callerUid) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  const callerProfile = assertValidCallerProfile(await adapter.fetchUserById(callerUid));
  const existingUsers = await adapter.fetchAllUsers();

  const currentStatus = targetUser.accountStatus || targetUser.status || 'Active';
  const nextStatus: 'Active' | 'Inactive' = currentStatus === 'Active' ? 'Inactive' : 'Active';

  if (nextStatus === 'Inactive') {
    const check = canDeactivateOrDeleteUser(callerProfile, targetUser, existingUsers);
    if (!check.allowed) {
      throw new Error(check.reason || 'Cannot deactivate this account.');
    }
  }

  const targetDocId = targetUser.docId || targetUser.userId || targetUser.uid || '';
  await adapter.updateUserProfileDoc(targetDocId, {
    accountStatus: nextStatus,
    status: nextStatus,
    lastUpdated: new Date().toISOString(),
  });

  return nextStatus;
}

export async function deleteSystemUserAccount(
  targetUser: UserProfile,
  adapter: SystemUserAdapter = defaultFirebaseAdapter
): Promise<void> {
  const callerUid = await adapter.getCallerUid();
  if (!callerUid) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  const callerProfile = assertValidCallerProfile(await adapter.fetchUserById(callerUid));
  const existingUsers = await adapter.fetchAllUsers();

  const check = canDeactivateOrDeleteUser(callerProfile, targetUser, existingUsers);
  if (!check.allowed) {
    throw new Error(check.reason || 'Cannot delete this account.');
  }

  const targetDocId = targetUser.docId || targetUser.userId || targetUser.uid || '';
  await adapter.deleteUserProfileDoc(targetDocId);
}
