import { getAdminInstances, getAdminConfigSummary } from './firebaseAdmin';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import {
  hasPermission,
  canAccessFarm,
  sanitizePermissionsForPersistence,
  migrateUserAuthorizationRecord,
  needsPermissionMigration,
} from '../src/utils/permissionUtils';
import { calculateTotalService, calculateCalendarDuration } from '../src/utils/serviceCalculator';
import { SystemRole, UserProfile } from '../src/types';
import * as XLSX from 'xlsx';
import fs from 'fs';
import path from 'path';

export interface AdminCaller {
  uid: string;
  email: string;
  fullName: string;
  role: string;
  token: string;
}

export function parseFirestoreValue(v: any): any {
  if (!v || typeof v !== 'object') return v;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.integerValue !== undefined) return parseInt(v.integerValue, 10);
  if (v.doubleValue !== undefined) return parseFloat(v.doubleValue);
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.nullValue !== undefined) return null;
  if (v.arrayValue !== undefined) {
    const values = Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
    return values.map(parseFirestoreValue);
  }
  if (v.mapValue !== undefined) {
    return parseFirestoreFields(v.mapValue.fields);
  }
  return v;
}

export function parseFirestoreFields(fields: any) {
  if (!fields) return {};
  const obj: any = {};
  for (const [key, val] of Object.entries(fields)) {
    obj[key] = parseFirestoreValue(val);
  }
  return obj;
}

export function buildFirestoreValue(val: any): any {
  if (val === null) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: val.toString() };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map((v) => buildFirestoreValue(v)),
      },
    };
  }
  if (typeof val === 'object') {
    return {
      mapValue: {
        fields: buildFirestoreFields(val),
      },
    };
  }
  return { stringValue: String(val) };
}

export function buildFirestoreFields(obj: Record<string, any>) {
  const fields: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    fields[key] = buildFirestoreValue(val);
  }
  return fields;
}

export async function getFirestoreUserDoc(uid: string, token: string) {
  const { db } = getAdminInstances();
  if (db) {
    try {
      const snap = await db.collection('Users').doc(uid).get();
      if (snap.exists) {
        return snap.data();
      }
      return null;
    } catch (e) {
      console.warn('[FIRESTORE ADMIN GET] Fallback to REST API:', e);
    }
  }

  // Fallback to Firestore REST API with token
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Firestore REST read error: ${res.status}`);
  }
  const data = await res.json();
  return parseFirestoreFields(data.fields);
}

export async function patchFirestoreUserDoc(uid: string, data: Record<string, any>, token: string) {
  const { db } = getAdminInstances();
  if (db) {
    try {
      await db.collection('Users').doc(uid).set(data, { merge: true });
      return { success: true };
    } catch (e) {
      console.warn('[FIRESTORE ADMIN PATCH] Fallback to REST API:', e);
    }
  }

  const updateMask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}?${updateMask}`;
  const fields = buildFirestoreFields(data);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Firestore REST update error: ${res.status}`);
  }
  return res.json();
}

export async function deleteFirestoreUserDoc(uid: string, token: string) {
  const { db } = getAdminInstances();
  if (db) {
    try {
      await db.collection('Users').doc(uid).delete();
      return true;
    } catch (e) {
      console.warn('[FIRESTORE ADMIN DELETE] Fallback to REST API:', e);
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.status === 200 || res.status === 404;
}

export interface AuthenticatedCaller {
  uid: string;
  email: string;
  fullName: string;
  role: SystemRole;
  userProfile: UserProfile;
  token: string;
}

function canonicalizeFarmTokenServer(raw: string): string {
  const clean = String(raw || '').trim();
  if (/^gp-[a-z0-9-]+$/i.test(clean)) {
    return clean.toUpperCase();
  }
  return clean;
}

function normalizeAssignedFarmIdsServer(rawIds: any, primaryId?: string, canonicalize = false): string[] {
  const list = Array.isArray(rawIds) ? rawIds : [];
  const candidates = [...list, ...(primaryId ? [primaryId] : [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    const clean = String(c || '').trim();
    const upper = clean.toUpperCase();
    if (!clean || upper === 'ALL' || upper === 'ALL FARMS' || upper === 'ALL_FARMS' || upper === 'COMPANY-WIDE (ALL FARMS)') {
      continue;
    }
    const finalVal = canonicalize ? canonicalizeFarmTokenServer(clean) : clean;
    const key = finalVal.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(finalVal);
    }
  }
  return out;
}

function sanitizeRolePermissionsServer(perms: any, role: SystemRole) {
  return sanitizePermissionsForPersistence(perms, role);
}

/**
 * Validates requester Firebase ID token and returns their active UserProfile.
 */
export async function verifyAuthenticatedUser(authHeader: string | undefined): Promise<AuthenticatedCaller> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw { status: 401, message: 'Unauthorized: Missing or invalid Authorization header.' };
  }
  const token = authHeader.split('Bearer ')[1]?.trim();
  if (!token) {
    throw { status: 401, message: 'Unauthorized: Empty bearer token provided.' };
  }

  let uid = '';
  let email = '';

  const { auth: adminAuth } = getAdminInstances();

  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      uid = decoded.uid;
      email = decoded.email || '';
    } catch {
      // Fall through to Identity Toolkit REST verification
    }
  }

  if (!uid) {
    try {
      const restRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        }
      );
      const restData = await restRes.json();
      if (restData.users && restData.users[0]) {
        uid = restData.users[0].localId;
        email = restData.users[0].email || '';
      }
    } catch (err: any) {
      console.warn('Identity Toolkit verification error:', err);
    }
  }

  if (!uid) {
    throw { status: 401, message: 'Unauthorized: Invalid or expired authentication token. Please re-login.' };
  }

  const userData = await getFirestoreUserDoc(uid, token);
  if (!userData) {
    throw { status: 403, message: 'Forbidden: No authorized user profile found for this account.' };
  }

  const accountStatus = userData.accountStatus || userData.status || 'Active';
  if (accountStatus === 'Inactive') {
    throw { status: 403, message: 'Forbidden: Your account is currently inactive.' };
  }

  const rawRole = userData.role || userData.designation || 'Office Clerk';
  const isPM =
    rawRole === 'Production Manager' ||
    String(rawRole || '').toLowerCase().trim() === 'production manager' ||
    userData.createdBy === 'First Admin Self-Registration';

  const resolvedRole: SystemRole = isPM ? 'Production Manager' : (rawRole as SystemRole);
  const cleanFarmIds = normalizeAssignedFarmIdsServer(userData.assignedFarmIds, userData.assignedFarmId || userData.farmId);

  const userProfile: UserProfile = {
    userId: uid,
    uid,
    fullName: userData.fullName || userData.name || 'User',
    email: email || userData.email || '',
    loginId: userData.loginId || email || userData.email || '',
    role: resolvedRole,
    farmScope: userData.farmScope,
    assignedFarmId: userData.assignedFarmId || userData.farmId || '',
    assignedFarmIds: cleanFarmIds,
    farmId: userData.farmId || userData.assignedFarmId || '',
    farmName: userData.farmName || '',
    designation: userData.designation || resolvedRole,
    accountStatus: accountStatus as 'Active' | 'Inactive',
    status: accountStatus as 'Active' | 'Inactive',
    permissions: userData.permissions,
    permissionVersion: typeof userData.permissionVersion === 'number' ? userData.permissionVersion : 1,
    permissionUpdatedAt: userData.permissionUpdatedAt,
    permissionUpdatedBy: userData.permissionUpdatedBy,
    createdDate: userData.createdDate || new Date().toISOString(),
  };

  return {
    uid,
    email: userProfile.email,
    fullName: userProfile.fullName,
    role: resolvedRole,
    userProfile,
    token,
  };
}

/**
 * Validates requester token and verifies they hold the 'Production Manager' role.
 */
export async function verifyAdminCaller(authHeader: string | undefined): Promise<AdminCaller> {
  const authed = await verifyAuthenticatedUser(authHeader);

  if (authed.role !== 'Production Manager') {
    throw {
      status: 403,
      message: `Forbidden: Administrative operations require Production Manager privileges. Current role is "${authed.role || 'Undefined'}".`,
    };
  }

  return {
    uid: authed.uid,
    email: authed.email,
    fullName: authed.fullName,
    role: 'Production Manager',
    token: authed.token,
  };
}

export async function getActiveProductionManagersCountServer(token: string): Promise<number> {
  const { db } = getAdminInstances();
  if (db) {
    try {
      const snap = await db.collection('Users').get();
      let count = 0;
      snap.forEach((docSnap) => {
        const u = docSnap.data();
        const isPm = u.role === 'Production Manager' || u.designation === 'Production Manager';
        const isActive = (u.accountStatus || u.status || 'Active') === 'Active';
        if (isPm && isActive) count++;
      });
      return count;
    } catch (e) {
      console.warn('[ADMIN PM COUNT] Fallback to REST API:', e);
    }
  }

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return 1;
    const data = await res.json();
    const docs = data.documents || [];
    let count = 0;
    for (const d of docs) {
      const u = parseFirestoreFields(d.fields);
      const isPm = u.role === 'Production Manager' || u.designation === 'Production Manager';
      const isActive = (u.accountStatus || u.status || 'Active') === 'Active';
      if (isPm && isActive) count++;
    }
    return count;
  } catch {
    return 1;
  }
}

/**
 * Permanently deletes a user from Firebase Authentication AND Firestore.
 */
export async function handleDeleteUser(caller: AdminCaller, targetUid: string) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw { status: 400, message: 'Missing or invalid targetUid parameter.' };
  }

  // Self-protection: Prevent PM from deleting their own active session
  if (targetUid === caller.uid) {
    throw { status: 400, message: 'Forbidden: You cannot delete your own active Production Manager account.' };
  }

  // Last Active Production Manager Protection Safeguard
  const targetDoc = await getFirestoreUserDoc(targetUid, caller.token);
  if (targetDoc) {
    const isTargetPm =
      targetDoc.role === 'Production Manager' ||
      targetDoc.designation === 'Production Manager' ||
      String(targetDoc.role || '').toLowerCase().trim() === 'production manager';

    const isTargetActive = (targetDoc.accountStatus || targetDoc.status || 'Active') === 'Active';

    if (isTargetPm && isTargetActive) {
      const activePmCount = await getActiveProductionManagersCountServer(caller.token);
      if (activePmCount <= 1) {
        throw {
          status: 400,
          message:
            'Security Safeguard: Cannot delete the last remaining active Production Manager account. The system must always retain at least one active Production Manager.',
        };
      }
    }
  }

  const { auth: adminAuth } = getAdminInstances();
  if (!adminAuth) {
    throw {
      status: 503,
      message: 'Firebase Administrative service is required to delete accounts from Firebase Authentication. Deletion cancelled to prevent orphan records.',
      code: 'ADMIN_CREDENTIALS_REQUIRED',
    };
  }

  // 1. Delete account from Firebase Authentication first
  let authDeleted = false;
  try {
    await adminAuth.deleteUser(targetUid);
    authDeleted = true;
  } catch (authErr: any) {
    if (authErr?.code === 'auth/user-not-found') {
      // User was already deleted or never existed in Auth
      authDeleted = true;
    } else {
      console.error('[ADMIN DELETE] Firebase Auth deletion error:', authErr);
      throw {
        status: 500,
        message: `Failed to delete Firebase Authentication account: ${authErr.message || authErr.code}`,
        code: authErr.code,
      };
    }
  }

  // 2. Verify deletion in Firebase Authentication
  try {
    await adminAuth.getUser(targetUid);
    // If it did not throw, user still exists in Firebase Auth!
    throw {
      status: 500,
      message: 'Verification failed: Firebase Authentication account still exists after deletion attempt.',
    };
  } catch (verifyErr: any) {
    if (verifyErr?.code !== 'auth/user-not-found') {
      throw verifyErr;
    }
  }

  // 3. Delete Firestore Users document ONLY AFTER Authentication confirms deletion
  try {
    await deleteFirestoreUserDoc(targetUid, caller.token);
  } catch (fsErr: any) {
    console.error('[ADMIN DELETE] Firestore deletion error:', fsErr);
    throw {
      status: 500,
      message: `Firebase Auth deleted, but failed to delete Firestore profile: ${fsErr.message}`,
    };
  }

  // 4. Verify deletion in Firestore
  const checkDoc = await getFirestoreUserDoc(targetUid, caller.token);
  if (checkDoc) {
    throw {
      status: 500,
      message: 'Verification failed: Firestore Users profile still exists after deletion attempt.',
    };
  }

  return {
    success: true,
    message: 'User account deleted successfully.',
    targetUid,
    authDeleted: true,
    firestoreDeleted: true,
  };
}

/**
 * Changes a user's password in Firebase Authentication.
 * Requires Firebase Admin SDK (adminAuth) for administrative forced password updates.
 */
export async function handleChangePassword(caller: AdminCaller, targetUid: string, newPassword: string) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw { status: 400, message: 'Missing targetUid parameter.' };
  }
  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
    throw { status: 400, message: 'New password must be at least 6 characters long.' };
  }

  const { auth: adminAuth } = getAdminInstances();
  if (!adminAuth) {
    throw {
      status: 503,
      message: 'Direct administrative password change is currently unavailable because Firebase Admin SDK credentials are not configured on the server. Please use Password Reset Email instead.',
      code: 'ADMIN_CREDENTIALS_REQUIRED',
    };
  }

  // 1. Verify target user exists in Auth
  try {
    await adminAuth.getUser(targetUid);
  } catch (err: any) {
    if (err?.code === 'auth/user-not-found') {
      throw { status: 404, message: 'Target user does not exist in Firebase Authentication.' };
    }
    throw { status: 500, message: 'Failed to verify target user in Firebase Auth: ' + (err.message || String(err)) };
  }

  // 2. Direct password update in Firebase Auth via Admin SDK
  try {
    await adminAuth.updateUser(targetUid, { password: newPassword });
  } catch (authErr: any) {
    console.error('[ADMIN PASSWORD] Error updating password in Firebase Auth:', authErr);
    throw {
      status: 500,
      message: `Failed to update password in Firebase Authentication: ${authErr.message || authErr.code || String(authErr)}`,
      code: authErr.code,
    };
  }

  // 3. Record lastPasswordChange timestamp in Firestore (NEVER store password!)
  try {
    await patchFirestoreUserDoc(
      targetUid,
      {
        lastPasswordChange: new Date().toISOString(),
        passwordChangedBy: caller.fullName,
        lastUpdated: new Date().toISOString(),
      },
      caller.token
    );
  } catch (fsErr: any) {
    console.warn('[ADMIN PASSWORD] Notice: failed to stamp lastPasswordChange in Firestore:', fsErr);
  }

  return {
    success: true,
    message: 'Password changed successfully in Firebase Authentication.',
    targetUid,
    verifiedInAuth: true,
  };
}

/**
 * Changes a user's Login ID and email in Firebase Authentication and Firestore.
 */
export async function handleChangeLoginId(
  caller: AdminCaller | AuthenticatedCaller,
  targetUid: string | undefined,
  newLoginId: string,
  newEmail?: string
) {
  const finalUid = targetUid || caller.uid;
  if (!finalUid || typeof finalUid !== 'string') {
    throw { status: 400, message: 'Missing target user ID.' };
  }

  // 1. Authorization check:
  //    - Production Manager can change Login ID for own or managed accounts.
  //    - Non-PM users may ONLY change their OWN Login ID if granted user_settings.change_login_id permission.
  const isPM = caller.role === 'Production Manager';
  if (!isPM) {
    if (finalUid !== caller.uid) {
      throw {
        status: 403,
        message: 'Forbidden: Only the Production Manager can change another user account\'s Login ID.',
      };
    }
    const callerProfile = 'userProfile' in caller ? caller.userProfile : undefined;
    if (!callerProfile || !hasPermission(callerProfile, 'user_settings', 'change_login_id')) {
      throw {
        status: 403,
        message: `Forbidden: Your account does not have permission to change Login ID.`,
      };
    }
  }

  // 2. Validate input format
  const rawLoginId = (newLoginId || newEmail || '').trim();
  const rawEmail = (newEmail || (rawLoginId.includes('@') ? rawLoginId : '')).trim().toLowerCase();

  if (!rawLoginId) {
    throw { status: 400, message: 'New Login ID cannot be empty.' };
  }

  if (rawLoginId.length < 3) {
    throw { status: 400, message: 'New Login ID must be at least 3 characters long.' };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  let cleanEmail = '';

  if (emailRegex.test(rawLoginId)) {
    cleanEmail = rawLoginId.toLowerCase();
  } else if (rawEmail && emailRegex.test(rawEmail)) {
    cleanEmail = rawEmail.toLowerCase();
  } else {
    // If rawLoginId is a username, retain existing email or map to domain email
    const currentDoc = await getFirestoreUserDoc(finalUid, caller.token);
    if (currentDoc?.email && emailRegex.test(currentDoc.email)) {
      cleanEmail = currentDoc.email.toLowerCase();
    } else {
      cleanEmail = `${rawLoginId.toLowerCase().replace(/[^a-z0-9._-]/g, '')}@knsgp.com`;
    }
  }

  const cleanLoginId = rawLoginId;

  const { auth: adminAuth } = getAdminInstances();

  // 3. Uniqueness check against other accounts in Firebase Authentication and Firestore
  if (adminAuth) {
    try {
      const existingAuth = await adminAuth.getUserByEmail(cleanEmail);
      if (existingAuth && existingAuth.uid !== finalUid) {
        throw {
          status: 400,
          message: `The email address "${cleanEmail}" is already registered to another account (UID: ${existingAuth.uid}).`,
          code: 'auth/email-already-in-use',
        };
      }
    } catch (err: any) {
      if (err.status === 400) throw err;
      if (err?.code !== 'auth/user-not-found') {
        console.warn('[ADMIN LOGIN ID] Notice checking email uniqueness in Auth:', err);
      }
    }
  }

  // 4. Update email in Firebase Authentication
  if (adminAuth) {
    try {
      await adminAuth.updateUser(finalUid, {
        email: cleanEmail,
      });
    } catch (authErr: any) {
      console.error('[ADMIN LOGIN ID] Firebase Auth email update error:', authErr);
      if (authErr?.code === 'auth/email-already-exists') {
        throw {
          status: 400,
          message: `The email address "${cleanEmail}" is already registered in Firebase Authentication.`,
          code: authErr.code,
        };
      }
      throw {
        status: 500,
        message: `Failed to update Firebase Authentication email: ${authErr.message || authErr.code}`,
        code: authErr.code,
      };
    }

    // Verify in Firebase Authentication
    const verifyAuth = await adminAuth.getUser(finalUid);
    if (verifyAuth.email?.toLowerCase() !== cleanEmail.toLowerCase()) {
      throw {
        status: 500,
        message: 'Verification failed: Firebase Authentication email does not match updated value.',
      };
    }
  } else {
    // Fallback: Google Identity Toolkit REST API
    try {
      const restRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${firebaseConfig.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idToken: caller.token,
            email: cleanEmail,
            returnSecureToken: true,
          }),
        }
      );
      const restData = await restRes.json();
      if (!restRes.ok || restData.error) {
        const errMsg = restData.error?.message || 'Failed to update email in Firebase Authentication';
        if (errMsg.includes('EMAIL_EXISTS')) {
          throw {
            status: 400,
            message: `The email address "${cleanEmail}" is already registered in Firebase Authentication.`,
            code: 'auth/email-already-in-use',
          };
        }
        throw {
          status: 500,
          message: `Failed to update Firebase Authentication email: ${errMsg}`,
        };
      }
    } catch (restErr: any) {
      if (restErr.status) throw restErr;
      throw {
        status: 500,
        message: `Failed to update Firebase Authentication email: ${restErr.message || String(restErr)}`,
      };
    }
  }

  // 5. Update Firestore Users document ONLY AFTER Authentication confirms change
  try {
    await patchFirestoreUserDoc(
      finalUid,
      {
        email: cleanEmail,
        loginId: cleanLoginId,
        lastUpdated: new Date().toISOString(),
      },
      caller.token
    );
  } catch (fsErr: any) {
    console.error('[ADMIN LOGIN ID] Firestore update error:', fsErr);
    throw {
      status: 500,
      message: `Auth email updated, but failed to update Firestore profile: ${fsErr.message}`,
    };
  }

  // 6. Verify Firestore update
  const verifyDoc = await getFirestoreUserDoc(finalUid, caller.token);
  if (!verifyDoc || verifyDoc.email?.toLowerCase() !== cleanEmail.toLowerCase()) {
    throw {
      status: 500,
      message: 'Verification failed: Firestore Users document does not reflect the new email.',
    };
  }

  return {
    success: true,
    message: 'Login ID changed successfully.',
    targetUid: finalUid,
    email: cleanEmail,
    loginId: cleanLoginId,
    verifiedInAuth: true,
    verifiedInFirestore: true,
  };
}

/**
 * Updates full user profile in Firestore and synchronizes with Firebase Auth.
 */
export async function handleUpdateUser(caller: AdminCaller, targetUid: string, data: any) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw { status: 400, message: 'Missing targetUid parameter.' };
  }

  // Self-protection: Prevent demoting, deactivating, or altering own farmScope / permissions
  if (targetUid === caller.uid) {
    if (data.role && data.role !== 'Production Manager') {
      throw { status: 400, message: 'Forbidden: You cannot change your own Production Manager role.' };
    }
    if (data.accountStatus === 'Inactive') {
      throw { status: 400, message: 'Forbidden: You cannot deactivate your own active Production Manager account.' };
    }
    if (data.farmScope === 'SELECTED' || data.permissions !== undefined) {
      throw { status: 403, message: 'Forbidden: Self-modification of authorization scope or permission matrix is blocked.' };
    }
  }

  // Last Active Production Manager Protection Safeguard for deactivation / demotion
  const currentDoc = await getFirestoreUserDoc(targetUid, caller.token);
  if (currentDoc) {
    const isTargetPm =
      currentDoc.role === 'Production Manager' ||
      currentDoc.designation === 'Production Manager' ||
      String(currentDoc.role || '').toLowerCase().trim() === 'production manager';

    const isTargetActive = (currentDoc.accountStatus || currentDoc.status || 'Active') === 'Active';

    const isDeactivating = data.accountStatus === 'Inactive';
    const isDemoting = data.role && data.role !== 'Production Manager';

    if (isTargetPm && isTargetActive && (isDeactivating || isDemoting)) {
      const activePmCount = await getActiveProductionManagersCountServer(caller.token);
      if (activePmCount <= 1) {
        throw {
          status: 400,
          message:
            'Security Safeguard: Cannot deactivate or demote the last remaining active Production Manager account. The system must always retain at least one active Production Manager.',
        };
      }
    }
  }
  const { fullName, email, recoveryEmail, role, accountStatus, loginId, assignedFarmId, farmScope } = data;
  const cleanEmail = email ? String(email).trim().toLowerCase() : '';
  const cleanRecovery = recoveryEmail !== undefined ? String(recoveryEmail).trim().toLowerCase() : undefined;

  const currentEmail = currentDoc?.email ? String(currentDoc.email).trim().toLowerCase() : '';
  const emailChanged = Boolean(cleanEmail && currentEmail && cleanEmail !== currentEmail);

  const effectiveRole: SystemRole = (role || currentDoc?.role || 'Farm Manager') as SystemRole;
  const cleanFarmIds = normalizeAssignedFarmIdsServer(
    data.assignedFarmIds !== undefined ? data.assignedFarmIds : currentDoc?.assignedFarmIds,
    assignedFarmId !== undefined ? assignedFarmId : currentDoc?.assignedFarmId,
    true
  );

  if (effectiveRole !== 'Production Manager' && effectiveRole !== 'Administrator') {
    if (
      (assignedFarmId !== undefined || data.assignedFarmIds !== undefined || role !== undefined) &&
      cleanFarmIds.length === 0
    ) {
      throw { status: 400, message: `Please assign at least one farm for role "${effectiveRole}".` };
    }
  }
  if (effectiveRole === 'Administrator' && farmScope === 'SELECTED' && cleanFarmIds.length === 0) {
    throw { status: 400, message: 'Please select at least one farm when Administrator farm scope is set to Selected Farms.' };
  }

  const { auth: adminAuth } = getAdminInstances();

  // If email changed, updating Firebase Authentication is MANDATORY!
  if (emailChanged) {
    if (!adminAuth) {
      throw {
        status: 503,
        message: 'Firebase Administrative service is required to update Login ID / Email in Firebase Authentication.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      };
    }

    // Check if new email is in use
    try {
      const existing = await adminAuth.getUserByEmail(cleanEmail);
      if (existing.uid !== targetUid) {
        throw {
          status: 400,
          message: `The email address "${cleanEmail}" is already registered to another account (UID: ${existing.uid}).`,
        };
      }
    } catch (err: any) {
      if (err.status === 400) throw err;
    }

    // Update email and displayName in Auth
    try {
      await adminAuth.updateUser(targetUid, {
        email: cleanEmail,
        displayName: fullName ? fullName.trim() : undefined,
        disabled: accountStatus ? accountStatus === 'Inactive' : undefined,
      });
    } catch (authErr: any) {
      throw {
        status: 500,
        message: `Failed to update Firebase Authentication account: ${authErr.message || authErr.code}`,
        code: authErr.code,
      };
    }

    // Verify in Auth
    const verifyAuth = await adminAuth.getUser(targetUid);
    if (verifyAuth.email?.toLowerCase() !== cleanEmail) {
      throw {
        status: 500,
        message: 'Verification failed: Firebase Authentication email does not match updated value.',
      };
    }
  } else if (adminAuth && (fullName || accountStatus)) {
    // Sync displayName and disabled status to Auth if adminAuth is available
    try {
      const authUpdates: any = {};
      if (fullName) authUpdates.displayName = fullName.trim();
      if (accountStatus) authUpdates.disabled = accountStatus === 'Inactive';
      await adminAuth.updateUser(targetUid, authUpdates);
    } catch (authErr: any) {
      console.warn('[ADMIN UPDATE] Notice updating Auth displayName/status:', authErr);
    }
  }

  // Update Firestore document
  const now = new Date().toISOString();
  const updateData: Record<string, any> = {
    lastUpdated: now,
  };
  if (fullName) {
    updateData.fullName = fullName.trim();
    updateData.name = fullName.trim();
  }
  if (cleanEmail) updateData.email = cleanEmail;
  if (cleanRecovery !== undefined) updateData.recoveryEmail = cleanRecovery;
  if (role) {
    updateData.role = role;
    if (data.designation !== undefined) {
      updateData.designation = data.designation;
    } else if (!currentDoc?.role || currentDoc.role !== role) {
      updateData.designation = role;
    }
  }
  if (accountStatus) {
    updateData.accountStatus = accountStatus;
    updateData.status = accountStatus;
  }
  if (loginId || cleanEmail) updateData.loginId = loginId ? loginId.trim() : cleanEmail;

  const isFarmPayloadProvided =
    farmScope !== undefined ||
    assignedFarmId !== undefined ||
    data.assignedFarmIds !== undefined ||
    data.farmName !== undefined ||
    role !== undefined;

  if (isFarmPayloadProvided) {
    if (effectiveRole === 'Production Manager') {
      updateData.farmScope = 'ALL';
      updateData.assignedFarmId = '';
      updateData.assignedFarmIds = [];
      updateData.farmId = '';
      updateData.farmName = 'Company-wide (All Farms)';
    } else if (effectiveRole === 'Administrator') {
      const isSelected =
        farmScope === 'SELECTED' ||
        (farmScope !== 'ALL' && cleanFarmIds.length > 0);
      if (isSelected) {
        updateData.farmScope = 'SELECTED';
        updateData.assignedFarmId = cleanFarmIds[0];
        updateData.assignedFarmIds = cleanFarmIds;
        updateData.farmId = cleanFarmIds[0];
        updateData.farmName = data.farmName !== undefined ? data.farmName : cleanFarmIds.join(', ');
      } else {
        updateData.farmScope = 'ALL';
        updateData.assignedFarmId = 'ALL';
        updateData.assignedFarmIds = [];
        updateData.farmId = 'ALL';
        updateData.farmName = 'Company-wide (All Farms)';
      }
    } else {
      updateData.farmScope = 'SELECTED';
      updateData.assignedFarmId = cleanFarmIds[0] || '';
      updateData.assignedFarmIds = cleanFarmIds;
      updateData.farmId = cleanFarmIds[0] || '';
      updateData.farmName = data.farmName !== undefined ? data.farmName : cleanFarmIds.join(', ');
    }
  }

  if (data.permissions !== undefined) {
    updateData.permissions = sanitizeRolePermissionsServer(data.permissions, effectiveRole);
    updateData.permissionVersion = 2;
    updateData.permissionUpdatedAt = now;
    updateData.permissionUpdatedBy = caller.fullName || 'Production Manager';
  }

  await patchFirestoreUserDoc(targetUid, updateData, caller.token);

  // Verify update
  const verifyDoc = await getFirestoreUserDoc(targetUid, caller.token);

  return {
    success: true,
    message: emailChanged ? 'Login ID changed successfully.' : 'User updated successfully.',
    user: verifyDoc,
    emailChanged,
  };
}

/**
 * Enrolls a new user with Firebase Authentication and Firestore profile.
 */
export async function handleCreateUser(caller: AdminCaller, data: any) {
  const { fullName, email, password, role, assignedFarmId, assignedFarmIds, farmScope, recoveryEmail, accountStatus, permissions } = data;

  if (!fullName || typeof fullName !== 'string' || !fullName.trim()) {
    throw { status: 400, message: 'Full name is required.' };
  }
  const cleanEmail = (email || '').trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!cleanEmail || !emailRegex.test(cleanEmail)) {
    throw { status: 400, message: 'A valid email address is required.' };
  }
  if (!password || typeof password !== 'string' || password.length < 6) {
    throw { status: 400, message: 'Password must be at least 6 characters long.' };
  }

  const resolvedRole: SystemRole = (role || 'Farm Manager') as SystemRole;
  const isEnrollingPm = resolvedRole === 'Production Manager';
  const isEnrollingAdmin = resolvedRole === 'Administrator';
  const cleanFarmIds = normalizeAssignedFarmIdsServer(assignedFarmIds, assignedFarmId, true);
  const isAdminSelected =
    isEnrollingAdmin &&
    (farmScope === 'SELECTED' || (farmScope !== 'ALL' && cleanFarmIds.length > 0));

  if (!isEnrollingPm && !isEnrollingAdmin && cleanFarmIds.length === 0) {
    throw { status: 400, message: `Please assign at least one farm for role "${resolvedRole}".` };
  }
  if (isAdminSelected && cleanFarmIds.length === 0) {
    throw { status: 400, message: 'Please select at least one farm when Administrator farm scope is set to Selected Farms.' };
  }

  const { auth: adminAuth } = getAdminInstances();
  if (!adminAuth) {
    throw {
      status: 503,
      message: 'Firebase Administrative service is required to enroll users in Firebase Authentication.',
      code: 'ADMIN_CREDENTIALS_REQUIRED',
    };
  }

  // 1. Check if email already in use in Auth
  try {
    const existing = await adminAuth.getUserByEmail(cleanEmail);
    if (existing) {
      throw { status: 400, message: 'This email is already in use in Firebase Authentication.' };
    }
  } catch (err: any) {
    if (err.status === 400) throw err;
  }

  // 2. Create user in Firebase Authentication
  let authUser: any;
  try {
    authUser = await adminAuth.createUser({
      email: cleanEmail,
      password,
      displayName: fullName.trim(),
      disabled: accountStatus === 'Inactive',
    });
  } catch (err: any) {
    throw {
      status: 500,
      message: 'Failed to create user in Firebase Authentication: ' + err.message,
      code: err.code,
    };
  }

  const uid = authUser.uid;

  // 3. Create Firestore Users record with exact UID
  const now = new Date().toISOString();
  const cleanRecovery = (recoveryEmail || '').trim().toLowerCase();

  let targetFarmScope: 'ALL' | 'SELECTED' = 'SELECTED';
  let targetAssignedFarmId = '';
  let targetAssignedFarmIds: string[] = [];
  let targetFarmName = '';

  if (isEnrollingPm) {
    targetFarmScope = 'ALL';
    targetAssignedFarmId = '';
    targetAssignedFarmIds = [];
    targetFarmName = 'Company-wide (All Farms)';
  } else if (isEnrollingAdmin && !isAdminSelected) {
    targetFarmScope = 'ALL';
    targetAssignedFarmId = 'ALL';
    targetAssignedFarmIds = [];
    targetFarmName = 'Company-wide (All Farms)';
  } else {
    targetFarmScope = 'SELECTED';
    targetAssignedFarmId = cleanFarmIds[0];
    targetAssignedFarmIds = cleanFarmIds;
    targetFarmName = data.farmName || cleanFarmIds.join(', ');
  }

  const newUserDoc: Record<string, any> = {
    userId: uid,
    uid: uid,
    fullName: fullName.trim(),
    name: fullName.trim(),
    email: cleanEmail,
    loginId: cleanEmail,
    recoveryEmail: isEnrollingPm ? cleanRecovery : (cleanRecovery || ''),
    role: resolvedRole,
    designation: resolvedRole,
    farmScope: targetFarmScope,
    assignedFarmId: targetAssignedFarmId,
    assignedFarmIds: targetAssignedFarmIds,
    farmId: targetAssignedFarmId,
    farmName: targetFarmName,
    accountStatus: accountStatus || 'Active',
    status: accountStatus || 'Active',
    permissions: sanitizeRolePermissionsServer(permissions, resolvedRole),
    permissionVersion: 2,
    permissionUpdatedAt: now,
    permissionUpdatedBy: caller.fullName || 'Production Manager',
    createdBy: caller.fullName || 'Production Manager',
    createdDate: now,
    createdAt: now,
    lastUpdated: now,
  };

  try {
    await patchFirestoreUserDoc(uid, newUserDoc, caller.token);
  } catch (fsErr: any) {
    // Rollback Auth user if Firestore fails
    try { await adminAuth.deleteUser(uid); } catch {}
    throw { status: 500, message: 'Failed to create Firestore profile: ' + fsErr.message };
  }

  // 4. Verify Firestore document exists
  const verifyDoc = await getFirestoreUserDoc(uid, caller.token);
  if (!verifyDoc) {
    try { await adminAuth.deleteUser(uid); } catch {}
    throw { status: 500, message: 'Verification failed: Firestore Users profile could not be verified after creation.' };
  }

  return {
    success: true,
    message: 'User created successfully.',
    user: verifyDoc,
    uid,
  };
}

/**
 * Reconciles Firebase Authentication users with Firestore Users collection.
 */
export async function handleReconcileUsers(caller: AdminCaller, action: 'check' | 'fix' = 'check') {
  const { auth: adminAuth } = getAdminInstances();
  if (!adminAuth) {
    throw {
      status: 503,
      message: 'Firebase Administrative service is temporarily unavailable.',
      code: 'ADMIN_UNAVAILABLE',
    };
  }

  // 1. Fetch all Firebase Auth users
  const listUsersResult = await adminAuth.listUsers(1000);
  const authUsers = listUsersResult.users;

  // 2. Fetch all Firestore Users
  const fsUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users`;
  const fsRes = await fetch(fsUrl, {
    headers: { Authorization: `Bearer ${caller.token}` },
  });
  const fsData = await fsRes.json();
  const docs = fsData.documents || [];
  const firestoreUsers = docs.map((d: any) => {
    const parts = d.name.split('/');
    const uid = parts[parts.length - 1];
    return { uid, ...parseFirestoreFields(d.fields) };
  });

  const authMap = new Map<string, any>(authUsers.map(u => [u.uid, u]));
  const fsMap = new Map<string, any>(firestoreUsers.map((u: any) => [u.uid, u]));

  const orphanedAuthUsers: any[] = [];
  const orphanedFsDocs: any[] = [];
  const emailMismatches: any[] = [];
  const matchedUsers: any[] = [];

  for (const authUser of authUsers) {
    const fsUser = fsMap.get(authUser.uid);
    if (!fsUser) {
      orphanedAuthUsers.push({
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
      });
    } else {
      const authEmail = (authUser.email || '').toLowerCase().trim();
      const fsEmail = (fsUser.email || '').toLowerCase().trim();
      if (authEmail && fsEmail && authEmail !== fsEmail) {
        emailMismatches.push({
          uid: authUser.uid,
          authEmail,
          fsEmail,
          fullName: fsUser.fullName,
        });
      } else {
        matchedUsers.push({
          uid: authUser.uid,
          email: authEmail,
          fullName: fsUser.fullName,
          role: fsUser.role,
        });
      }
    }
  }

  for (const fsUser of firestoreUsers) {
    if (!authMap.has(fsUser.uid)) {
      orphanedFsDocs.push(fsUser);
    }
  }

  let fixesApplied = 0;
  if (action === 'fix') {
    // Synchronize email mismatches by updating Firestore with authoritative Auth email
    for (const mismatch of emailMismatches) {
      try {
        await patchFirestoreUserDoc(
          mismatch.uid,
          {
            email: mismatch.authEmail,
            lastUpdated: new Date().toISOString(),
          },
          caller.token
        );
        fixesApplied++;
      } catch (e) {
        console.warn('Error fixing email mismatch for', mismatch.uid, e);
      }
    }
  }

  return {
    success: true,
    action,
    fixesApplied,
    summary: {
      totalAuthUsers: authUsers.length,
      totalFirestoreDocs: firestoreUsers.length,
      perfectMatchesCount: matchedUsers.length,
      orphanedAuthUsersCount: orphanedAuthUsers.length,
      orphanedFsDocsCount: orphanedFsDocs.length,
      mismatchedEmailsCount: emailMismatches.length,
    },
    details: {
      orphanedAuthUsers,
      orphanedFsDocs,
      emailMismatches,
    },
  };
}

/**
 * Returns diagnostic status of the backend server and Firebase Admin configuration.
 */
export function getAdminStatus() {
  const config = getAdminConfigSummary();
  return {
    success: true,
    environment: 'Express Server',
    backendOnline: true,
    firebaseConfig: {
      projectId: config.projectId,
      firestoreDatabaseId: config.firestoreDatabaseId,
    },
    firebaseAdmin: {
      isConfigured: config.isConfigured,
      status: config.status,
      hasServiceAccountJson: config.hasServiceAccountJson,
      hasIndividualKeys: config.hasIndividualKeys,
    },
    message: config.isConfigured
      ? 'Firebase Administrative services are active.'
      : 'Firebase Administrative services are in standard mode.',
  };
}

/**
 * Public Search & Verification Handler:
 * Receives ONLY the user's search query (Employee ID), performs isolated lookup,
 * and returns strictly public fields without exposing internal application data.
 */
export async function handlePublicSearch(queryVal: string) {
  const cleanQuery = String(queryVal || '').trim();
  if (!cleanQuery) {
    return { success: false, error: 'Please enter an Employee ID to search.' };
  }

  const { db } = getAdminInstances();
  let empData: any = null;

  // 1. Try via Admin SDK if initialized
  if (db) {
    try {
      const docRef = db.collection('Employees').doc(cleanQuery);
      const snap = await docRef.get();
      if (snap.exists) {
        empData = snap.data();
      } else {
        const qSnap = await db.collection('Employees').where('employeeId', '==', cleanQuery).limit(1).get();
        if (!qSnap.empty) {
          empData = qSnap.docs[0].data();
        } else if (!cleanQuery.toUpperCase().startsWith('EMP-')) {
          const prefSnap = await db.collection('Employees').doc(`EMP-${cleanQuery}`).get();
          if (prefSnap.exists) {
            empData = prefSnap.data();
          }
        }
      }
    } catch (e) {
      console.warn('[PUBLIC SEARCH] Admin DB query notice:', e);
    }
  }

  // 2. Fallback to Firestore REST API (using deployed security rule: allow get: if true)
  if (!empData) {
    const candidateIds = [cleanQuery, cleanQuery.toUpperCase()];
    if (!cleanQuery.toUpperCase().startsWith('EMP-')) {
      candidateIds.push(`EMP-${cleanQuery}`);
      candidateIds.push(`EMP-${cleanQuery.toUpperCase()}`);
    }

    for (const targetId of candidateIds) {
      try {
        const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Employees/${encodeURIComponent(targetId)}`;
        const restRes = await fetch(url);
        if (restRes.ok) {
          const json: any = await restRes.json();
          empData = parseFirestoreFields(json.fields);
          break;
        }
      } catch (restErr) {
        console.warn('[PUBLIC SEARCH] REST error:', restErr);
      }
    }
  }

  if (!empData) {
    return {
      success: true,
      found: false,
      message: `No employee record found matching "${cleanQuery}".`,
    };
  }

  // Return strictly isolated public verification fields
  // Never expose sensitive fields (DOB, salary, CNIC, phone, address, full bio, internal notes)
  return {
    success: true,
    found: true,
    result: {
      employeeId: empData.employeeId || cleanQuery,
      employeeName: empData.employeeName || '—',
      designation: empData.designation || '—',
      farm: empData.farm || empData.farmId || '—',
      status: empData.employeeStatus || empData.status || 'Active',
      employmentStatus: empData.employmentStatus || 'Active',
    },
  };
}

export interface ExportCaller {
  uid: string;
  email: string;
  fullName: string;
  role: SystemRole;
  assignedFarmId: string;
  assignedFarmIds: string[];
  userProfile: UserProfile;
  token: string;
}

export async function getAllEmployeesServer(token: string): Promise<any[]> {
  const { db } = getAdminInstances();
  if (db) {
    try {
      const snap = await db.collection('Employees').get();
      const list: any[] = [];
      snap.forEach((docSnap) => {
        list.push({ employeeId: docSnap.id, ...docSnap.data() });
      });
      return list;
    } catch (e) {
      console.warn('[FIRESTORE ADMIN EMPLOYEES] Fallback to REST API:', e);
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Employees?pageSize=1000`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Failed to fetch employees from Firestore: ${res.status}`);
  const data = await res.json();
  const docs = data.documents || [];
  return docs.map((d: any) => {
    const parts = d.name.split('/');
    const docId = parts[parts.length - 1];
    return { employeeId: docId, ...parseFirestoreFields(d.fields) };
  });
}

export async function getAllFarmsServer(token: string): Promise<any[]> {
  const { db } = getAdminInstances();
  if (db) {
    try {
      const snap = await db.collection('Farms').get();
      const list: any[] = [];
      snap.forEach((docSnap) => {
        list.push({ farmId: docSnap.id, ...docSnap.data() });
      });
      return list;
    } catch (e) {
      console.warn('[FIRESTORE ADMIN FARMS] Fallback to REST API:', e);
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Farms?pageSize=1000`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return [];
  const data = await res.json();
  const docs = data.documents || [];
  return docs.map((d: any) => {
    const parts = d.name.split('/');
    const docId = parts[parts.length - 1];
    return { farmId: docId, ...parseFirestoreFields(d.fields) };
  });
}

export async function verifyExportCaller(authHeader: string | undefined): Promise<ExportCaller> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw { status: 401, message: 'Unauthorized: Missing or invalid Authorization header.' };
  }
  const token = authHeader.split('Bearer ')[1]?.trim();
  if (!token) {
    throw { status: 401, message: 'Unauthorized: Empty bearer token provided.' };
  }

  let uid = '';
  let email = '';

  const { auth: adminAuth } = getAdminInstances();

  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      uid = decoded.uid;
      email = decoded.email || '';
    } catch {
      // Fall through to Identity Toolkit REST verification
    }
  }

  if (!uid) {
    try {
      const restRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        }
      );
      const restData = await restRes.json();
      if (restData.users && restData.users[0]) {
        uid = restData.users[0].localId;
        email = restData.users[0].email || '';
      }
    } catch (err: any) {
      console.warn('Identity Toolkit verification error:', err);
    }
  }

  if (!uid) {
    throw { status: 401, message: 'Unauthorized: Invalid or expired authentication token. Please re-login.' };
  }

  const userData = await getFirestoreUserDoc(uid, token);
  if (!userData) {
    throw { status: 403, message: 'Forbidden: No authorized user profile found for this account.' };
  }

  const accountStatus = userData.accountStatus || userData.status || 'Active';
  if (accountStatus === 'Inactive') {
    throw { status: 403, message: 'Forbidden: Your account is currently inactive.' };
  }

  const cleanExportFarmIds = normalizeAssignedFarmIdsServer(
    userData.assignedFarmIds,
    userData.assignedFarmId || userData.farmId
  );

  const userProfile: UserProfile = {
    userId: uid,
    uid,
    fullName: userData.fullName || userData.name || 'User',
    email: email || userData.email || '',
    loginId: userData.loginId || email || userData.email || '',
    role: (userData.role || userData.designation || 'Office Clerk') as SystemRole,
    farmScope: userData.farmScope,
    assignedFarmId: userData.assignedFarmId || userData.farmId || '',
    assignedFarmIds: cleanExportFarmIds,
    farmId: userData.farmId || userData.assignedFarmId || '',
    accountStatus: accountStatus as 'Active' | 'Inactive',
    status: accountStatus as 'Active' | 'Inactive',
    permissions: userData.permissions,
    permissionVersion: typeof userData.permissionVersion === 'number' ? userData.permissionVersion : 1,
    createdDate: userData.createdDate || new Date().toISOString(),
  };

  const allowed = hasPermission(userProfile, 'employees', 'export');
  if (!allowed) {
    throw { status: 403, message: 'Forbidden: You do not have permission to export employee data.' };
  }

  return {
    uid,
    email: userProfile.email,
    fullName: userProfile.fullName,
    role: userProfile.role,
    assignedFarmId: userProfile.assignedFarmId,
    assignedFarmIds: userProfile.assignedFarmIds || [],
    userProfile,
    token,
  };
}

export const EXPORTABLE_FIELDS_SEQUENCE: Array<{ key: string; header: string }> = [
  { key: 'employeeStatus', header: 'Employee Status' },
  { key: 'dutyStatus', header: 'Duty Status' },
  { key: 'employeeId', header: 'Employee ID' },
  { key: 'employeeName', header: 'Employee Name' },
  { key: 'fatherName', header: 'Father Name' },
  { key: 'designation', header: 'Designation' },
  { key: 'farm', header: 'Farm' },
  { key: 'joiningDate', header: 'Date' },
  { key: 'dateOfBirth', header: 'Date of Birth' },
  { key: 'onSiteAttendanceDate', header: 'On-site Attendance Date' },
  { key: 'cnicNumber', header: 'CNIC Number' },
  { key: 'cnicExpiryDate', header: 'CNIC Expiry' },
  { key: 'location', header: 'Location' },
  { key: 'mobileNumber', header: 'Mobile Number' },
  { key: 'alRemainingBalance', header: 'AL Remaining Balance' },
  { key: 'clRemainingBalance', header: 'CL Remaining Balance' },
  { key: 'slRemainingBalance', header: 'SL Remaining Balance' },
];

export async function handleExportEmployees(
  caller: ExportCaller,
  filters: any = {},
  selectedColumns: string[] = []
) {
  // 1. Fetch all employees, farms, quotas, and leave data
  const [allEmps, allFarms] = await Promise.all([
    getAllEmployeesServer(caller.token),
    getAllFarmsServer(caller.token),
  ]);

  const farmMap = new Map<string, string>();
  allFarms.forEach((f) => {
    if (f.farmId && f.farmName) {
      farmMap.set(f.farmId.toLowerCase(), `${f.farmName} (${f.farmId})`);
    }
  });

  // 2. Strict Farm Scope Enforcement
  const authorizedEmps = allEmps.filter((emp) => canAccessFarm(caller.userProfile, emp.farm));

  // 3. Check requested farm filter validity
  const reqFarm = (filters.farm || 'ALL').trim();
  if (reqFarm !== 'ALL') {
    if (!canAccessFarm(caller.userProfile, reqFarm)) {
      throw {
        status: 403,
        message: `Forbidden: You are not authorized to access or export records for Farm "${reqFarm}".`,
      };
    }
  }

  // 4. Apply filters
  const filtered = authorizedEmps.filter((emp) => {
    if (reqFarm !== 'ALL' && (emp.farm || '').toLowerCase() !== reqFarm.toLowerCase()) {
      return false;
    }

    const reqDesig = (filters.designation || 'ALL').trim();
    if (reqDesig !== 'ALL' && (emp.designation || '').toLowerCase() !== reqDesig.toLowerCase()) {
      return false;
    }

    const reqEmpStatus = (filters.employmentStatus || 'ALL').trim();
    if (reqEmpStatus !== 'ALL' && (emp.employmentStatus || 'Active').toLowerCase() !== reqEmpStatus.toLowerCase()) {
      return false;
    }

    const reqDutyStatus = (filters.employeeStatus || 'ALL').trim();
    if (reqDutyStatus !== 'ALL' && (emp.employeeStatus || '').toLowerCase() !== reqDutyStatus.toLowerCase()) {
      return false;
    }

    const reqId = (filters.employeeId || '').trim().toLowerCase();
    if (reqId && !(emp.employeeId || '').toLowerCase().includes(reqId)) {
      return false;
    }

    const reqName = (filters.employeeName || '').trim().toLowerCase();
    if (reqName && !(emp.employeeName || '').toLowerCase().includes(reqName)) {
      return false;
    }

    return true;
  });

  if (filtered.length === 0) {
    throw {
      status: 400,
      message: 'No employee records match the specified export filters.',
    };
  }

  const activeColumns = EXPORTABLE_FIELDS_SEQUENCE;
  const headers = activeColumns.map((col) => col.header);

  const cleanVal = (val: string | null | undefined): string => {
    if (!val || val === 'Not Available' || val === '—' || val === 'N/A' || val === 'NULL' || val === 'UNDEFINED') {
      return '';
    }
    return String(val).trim();
  };

  const rows = filtered.map((emp) => {
    return activeColumns.map((col) => {
      switch (col.key) {
        case 'employeeStatus':
          return cleanVal(emp.employeeStatus || emp.employmentStatus) || 'Active';
        case 'dutyStatus':
          return cleanVal(emp.dutyStatus) || 'Present on Duty';
        case 'employeeId':
          return cleanVal(emp.employeeId);
        case 'employeeName':
          return cleanVal(emp.employeeName);
        case 'fatherName':
          return cleanVal(emp.fatherName);
        case 'designation':
          return cleanVal(emp.designation);
        case 'farm':
          return cleanVal(farmMap.get((emp.farm || '').toLowerCase())) || cleanVal(emp.farm);
        case 'joiningDate':
          return cleanVal(emp.joiningDate ? String(emp.joiningDate).split('T')[0] : '');
        case 'dateOfBirth':
          return cleanVal(emp.dateOfBirth ? String(emp.dateOfBirth).split('T')[0] : '');
        case 'onSiteAttendanceDate':
        case 'lastTransferDate':
          return cleanVal(emp.onSiteAttendanceDate || emp.lastTransferDate || emp.transferDate ? String(emp.onSiteAttendanceDate || emp.lastTransferDate || emp.transferDate).split('T')[0] : '');
        case 'cnicNumber':
          return cleanVal(emp.cnicNumber);
        case 'cnicExpiryDate':
          return cleanVal(emp.cnicExpiryDate ? String(emp.cnicExpiryDate).split('T')[0] : '');
        case 'location':
          return cleanVal(emp.location);
        case 'mobileNumber':
          return cleanVal(emp.mobileNumber);
        case 'alRemainingBalance':
        case 'clRemainingBalance':
        case 'slRemainingBalance':
          return '';
        default:
          return (emp as any)[col.key] || '';
      }
    });
  });

  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  worksheet['!cols'] = activeColumns.map((col) => ({
    wch: Math.max(col.header.length + 4, 16),
  }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'All Employees');

  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `All_Employees_Export_${dateStr}.xlsx`;

  return {
    success: true,
    buffer,
    filename,
    recordCount: filtered.length,
  };
}

/**
 * Safely reconciles a signed-in user's legacy Firestore Users profile (stored under a pre-Auth doc ID)
 * to their authoritative Firebase Auth UID document `Users/{uid}` without permitting client-side role escalation.
 */
export async function handleReconcileSelf(authHeader: string | undefined) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw { status: 401, message: 'Unauthorized: Missing or invalid Authorization header.' };
  }
  const token = authHeader.split('Bearer ')[1]?.trim();
  if (!token) {
    throw { status: 401, message: 'Unauthorized: Empty bearer token provided.' };
  }

  let uid = '';
  let email = '';

  const { auth: adminAuth, db } = getAdminInstances();

  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      uid = decoded.uid;
      email = decoded.email || '';
    } catch {
      // Fall through to Identity Toolkit REST verification
    }
  }

  if (!uid) {
    try {
      const restRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: token }),
        }
      );
      const restData = await restRes.json();
      if (restData.users && restData.users[0]) {
        uid = restData.users[0].localId;
        email = restData.users[0].email || '';
      }
    } catch (err: any) {
      console.warn('[RECONCILE SELF] Identity Toolkit verification error:', err);
    }
  }

  if (!uid) {
    throw { status: 401, message: 'Unauthorized: Invalid or expired authentication token.' };
  }

  if (!db) {
    throw {
      status: 503,
      code: 'ADMIN_CREDENTIALS_REQUIRED',
      message: 'Firebase Administrative database service is unavailable for self-reconciliation.',
    };
  }

  const uidRef = db.collection('Users').doc(uid);
  const existingUidSnap = await uidRef.get();
  if (existingUidSnap.exists) {
    return { success: true, alreadyExists: true, uid };
  }

  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw { status: 404, code: 'PROFILE_NOT_FOUND', message: 'Authenticated account has no email for reconciliation.' };
  }

  let matchedDoc: any = null;
  const emailQuery = await db.collection('Users').where('email', '==', cleanEmail).limit(1).get();
  if (!emailQuery.empty) {
    matchedDoc = emailQuery.docs[0];
  } else {
    const recQuery = await db.collection('Users').where('recoveryEmail', '==', cleanEmail).limit(1).get();
    if (!recQuery.empty) {
      matchedDoc = recQuery.docs[0];
    } else {
      const allSnap = await db.collection('Users').get();
      matchedDoc =
        allSnap.docs.find((d) => {
          const data = d.data() || {};
          return (
            String(data.email || '').trim().toLowerCase() === cleanEmail ||
            String(data.recoveryEmail || '').trim().toLowerCase() === cleanEmail
          );
        }) || null;
    }
  }

  if (!matchedDoc) {
    if (cleanEmail === 'knsgplms1@gmail.com') {
      const defaultPmProfile = {
        userId: uid,
        uid,
        fullName: 'Production Manager (knsgplms1)',
        name: 'Production Manager (knsgplms1)',
        email: cleanEmail,
        recoveryEmail: cleanEmail,
        role: 'Production Manager',
        farmScope: 'ALL',
        assignedFarmId: '',
        assignedFarmIds: [],
        farmId: '',
        farmName: 'Company-wide (All Farms)',
        designation: 'Production Manager',
        accountStatus: 'Active',
        status: 'Active',
        permissionVersion: 2,
        createdBy: 'Bootstrap Admin Self-Registration',
        createdDate: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
      };
      await uidRef.set(defaultPmProfile);
      return { success: true, bootstrapped: true, uid };
    }
    throw { status: 404, code: 'PROFILE_NOT_FOUND', message: 'No matching user profile found for this email.' };
  }

  const oldId = matchedDoc.id;
  const oldData = matchedDoc.data() || {};
  const isPmRole =
    oldData.role === 'Production Manager' ||
    String(oldData.role || '').toLowerCase().trim() === 'production manager';

  const cleanMigratedFarmIds = normalizeAssignedFarmIdsServer(
    oldData.assignedFarmIds,
    oldData.assignedFarmId || oldData.farmId
  );

  const migratedProfile = {
    ...oldData,
    userId: uid,
    uid,
    fullName: oldData.fullName || oldData.name || 'User',
    name: oldData.name || oldData.fullName || 'User',
    email: oldData.email || cleanEmail,
    recoveryEmail: oldData.recoveryEmail || (isPmRole ? cleanEmail : ''),
    role: isPmRole ? 'Production Manager' : (oldData.role || 'Office Clerk'),
    assignedFarmId: isPmRole ? '' : (oldData.assignedFarmId || oldData.farmId || cleanMigratedFarmIds[0] || ''),
    assignedFarmIds: isPmRole ? [] : cleanMigratedFarmIds,
    farmId: isPmRole ? '' : (oldData.farmId || oldData.assignedFarmId || cleanMigratedFarmIds[0] || ''),
    farmName: isPmRole ? 'Company-wide (All Farms)' : (oldData.farmName || ''),
    designation: isPmRole ? 'Production Manager' : (oldData.designation || oldData.role || ''),
    accountStatus: oldData.accountStatus || oldData.status || 'Active',
    status: oldData.status || oldData.accountStatus || 'Active',
    createdBy: oldData.createdBy || 'Production Manager',
    createdDate: oldData.createdDate || oldData.createdAt || new Date().toISOString(),
    createdAt: oldData.createdAt || oldData.createdDate || new Date().toISOString(),
    lastUpdated: new Date().toISOString(),
  };

  await uidRef.set(migratedProfile);
  if (oldId !== uid) {
    await db.collection('Users').doc(oldId).delete();
  }

  return {
    success: true,
    reconciled: true,
    uid,
    oldId,
  };
}

/**
 * Atomically updates a user's v2 granular permissions and/or farm scope.
 * Exclusively callable by an active Production Manager. Works via Admin SDK or caller REST token.
 */
export async function handleUpdatePermissions(caller: AdminCaller, body: any) {
  const targetUid = String(body?.targetUid || '').trim();
  if (!targetUid) {
    throw { status: 400, message: 'Missing targetUid parameter.' };
  }

  if (targetUid === caller.uid) {
    throw {
      status: 403,
      message: 'Forbidden: Self-modification of your own permission matrix or farm scope is blocked.',
    };
  }

  const currentDoc = await getFirestoreUserDoc(targetUid, caller.token);
  if (!currentDoc) {
    throw { status: 404, message: 'Target user document does not exist.' };
  }

  const targetRole = (currentDoc.role || currentDoc.designation || 'Office Clerk') as SystemRole;
  if (targetRole === 'Production Manager') {
    throw {
      status: 403,
      message: 'Production Manager accounts always hold full authority and cannot be restricted.',
    };
  }

  const now = new Date().toISOString();
  const patchData: Record<string, any> = {
    permissionVersion: 2,
    permissionUpdatedAt: now,
    permissionUpdatedBy: caller.fullName || 'Production Manager',
    lastUpdated: now,
  };

  if (body.permissions !== undefined) {
    patchData.permissions = sanitizeRolePermissionsServer(body.permissions, targetRole);
  }

  const hasFarmChange =
    body.farmScope !== undefined ||
    body.assignedFarmIds !== undefined ||
    body.assignedFarmId !== undefined;

  if (hasFarmChange) {
    const cleanFarmIds = normalizeAssignedFarmIdsServer(
      body.assignedFarmIds !== undefined ? body.assignedFarmIds : currentDoc.assignedFarmIds,
      body.assignedFarmId !== undefined ? body.assignedFarmId : currentDoc.assignedFarmId,
      true
    );

    if (targetRole === 'Administrator') {
      const requestedScope = body.farmScope === 'SELECTED' || (body.farmScope !== 'ALL' && cleanFarmIds.length > 0)
        ? 'SELECTED'
        : 'ALL';
      if (requestedScope === 'SELECTED') {
        if (cleanFarmIds.length === 0) {
          throw { status: 400, message: 'Please select at least one farm when Administrator farm scope is set to Selected Farms.' };
        }
        patchData.farmScope = 'SELECTED';
        patchData.assignedFarmId = cleanFarmIds[0];
        patchData.assignedFarmIds = cleanFarmIds;
        patchData.farmId = cleanFarmIds[0];
        patchData.farmName = body.farmName !== undefined ? body.farmName : cleanFarmIds.join(', ');
      } else {
        patchData.farmScope = 'ALL';
        patchData.assignedFarmId = 'ALL';
        patchData.assignedFarmIds = [];
        patchData.farmId = 'ALL';
        patchData.farmName = 'Company-wide (All Farms)';
      }
    } else {
      if (cleanFarmIds.length === 0) {
        throw { status: 400, message: `Please assign at least one farm for role "${targetRole}".` };
      }
      patchData.farmScope = 'SELECTED';
      patchData.assignedFarmId = cleanFarmIds[0];
      patchData.assignedFarmIds = cleanFarmIds;
      patchData.farmId = cleanFarmIds[0];
      patchData.farmName = body.farmName !== undefined ? body.farmName : cleanFarmIds.join(', ');
    }
  }

  await patchFirestoreUserDoc(targetUid, patchData, caller.token);
  const updatedDoc = await getFirestoreUserDoc(targetUid, caller.token);

  return {
    success: true,
    message: 'User permissions and farm scope updated successfully.',
    targetUid,
    user: updatedDoc,
  };
}

/**
 * Fetches all Users documents via Admin SDK or REST API (PM caller token).
 */
async function getAllUsersDocsServer(token: string): Promise<Array<{ docId: string; data: Record<string, any> }>> {
  const { db } = getAdminInstances();
  if (db) {
    try {
      const snap = await db.collection('Users').get();
      return snap.docs.map((d) => ({ docId: d.id, data: d.data() || {} }));
    } catch (e) {
      console.warn('[ADMIN USERS FETCH] Fallback to REST API:', e);
    }
  }

  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users?pageSize=1000`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw { status: res.status || 500, message: err.error?.message || `Failed to read Users collection: ${res.status}` };
  }
  const json = await res.json();
  const docs = json.documents || [];
  return docs.map((d: any) => {
    const parts = String(d.name || '').split('/');
    const docId = parts[parts.length - 1];
    return { docId, data: parseFirestoreFields(d.fields) };
  });
}

/**
 * Idempotent, non-destructive migration of all existing Users documents to v2 strict Default Deny schema.
 * Always writes a pre-migration JSON snapshot to backups/ before mutating any Users records.
 */
export async function handleMigrateUserPermissions(
  caller: AdminCaller,
  options: { dryRun?: boolean; createBackup?: boolean } = {}
) {
  const dryRun = options.dryRun === true;
  const createBackup = options.createBackup !== false;
  const allDocs = await getAllUsersDocsServer(caller.token);

  let backupFile = '';
  if (!dryRun && createBackup) {
    const backupsDir = path.join(process.cwd(), 'backups');
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupFile = `backups/user-permissions-pre-migration-${stamp}.json`;
    const snapshotPayload = {
      exportedAt: new Date().toISOString(),
      exportedBy: caller.fullName,
      exporterEmail: caller.email,
      totalUsers: allDocs.length,
      users: allDocs.map(({ docId, data }) => ({ docId, ...data })),
    };
    fs.writeFileSync(path.join(process.cwd(), backupFile), JSON.stringify(snapshotPayload, null, 2), 'utf-8');
  }

  let migratedCount = 0;
  let alreadyV2Count = 0;
  const results: Array<{
    docId: string;
    email: string;
    role: string;
    status: 'migrated' | 'would_migrate' | 'already_v2';
    farmScope: string;
  }> = [];

  for (const { docId, data } of allDocs) {
    const profileInput: UserProfile = {
      ...(data as any),
      docId,
      userId: data.userId || docId,
      fullName: data.fullName || data.name || 'User',
      email: data.email || '',
      role: (data.role || data.designation || 'Office Clerk') as SystemRole,
      assignedFarmId: data.assignedFarmId || data.farmId || '',
      accountStatus: data.accountStatus || data.status || 'Active',
      createdDate: data.createdDate || data.createdAt || new Date().toISOString(),
    };

    const requiresMigration = needsPermissionMigration(profileInput);
    const migrated = migrateUserAuthorizationRecord(profileInput, caller.fullName || 'PM Migration v2');

    if (!requiresMigration) {
      alreadyV2Count++;
      results.push({
        docId,
        email: migrated.email,
        role: migrated.role,
        status: 'already_v2',
        farmScope: migrated.farmScope || 'SELECTED',
      });
      continue;
    }

    if (!dryRun) {
      await patchFirestoreUserDoc(
        docId,
        {
          role: migrated.role,
          farmScope: migrated.farmScope,
          assignedFarmId: migrated.assignedFarmId,
          assignedFarmIds: migrated.assignedFarmIds || [],
          farmId: migrated.farmId,
          farmName: migrated.farmName || '',
          permissions: migrated.permissions,
          permissionVersion: 2,
          permissionUpdatedAt: migrated.permissionUpdatedAt,
          permissionUpdatedBy: migrated.permissionUpdatedBy,
          lastUpdated: migrated.lastUpdated,
        },
        caller.token
      );
    }

    migratedCount++;
    results.push({
      docId,
      email: migrated.email,
      role: migrated.role,
      status: dryRun ? 'would_migrate' : 'migrated',
      farmScope: migrated.farmScope || 'SELECTED',
    });
  }

  return {
    success: true,
    dryRun,
    totalUsers: allDocs.length,
    migratedCount,
    alreadyV2Count,
    backupFile: backupFile || undefined,
    results,
  };
}

/**
 * Safely checks employee & user references for a target farm without exposing full Users directory
 * to non-Production Manager accounts.
 */
export async function handleCheckFarmDependencies(caller: AuthenticatedCaller, farmId: string) {
  if (!hasPermission(caller.userProfile, 'farms', 'delete')) {
    throw { status: 403, message: 'Forbidden: Missing farms.delete permission.' };
  }

  const cleanFarmId = String(farmId || '').trim();
  if (!cleanFarmId) {
    throw { status: 400, message: 'Missing farmId parameter.' };
  }

  const { db } = getAdminInstances();
  let employeeCount = 0;
  let userCount = 0;

  if (db) {
    const [empSnap, u1, u2, u3] = await Promise.all([
      db.collection('Employees').where('farm', '==', cleanFarmId).limit(1).get(),
      db.collection('Users').where('assignedFarmId', '==', cleanFarmId).limit(1).get(),
      db.collection('Users').where('farmId', '==', cleanFarmId).limit(1).get(),
      db.collection('Users').where('assignedFarmIds', 'array-contains', cleanFarmId).limit(1).get(),
    ]);
    employeeCount = empSnap.size;
    userCount = u1.size + u2.size + u3.size;
  } else {
    const runQuery = async (collectionId: string, fieldPath: string, op: string, value: string) => {
      const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents:runQuery`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${caller.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId }],
            where: {
              fieldFilter: {
                field: { fieldPath },
                op,
                value: { stringValue: value },
              },
            },
            limit: 1,
          },
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw {
          status: res.status || 500,
          message: errBody?.error?.message || `Firestore dependency query failed (${res.status})`,
        };
      }
      const rows = await res.json();
      return Array.isArray(rows) ? rows.filter((r: any) => Boolean(r.document)).length : 0;
    };

    const [empHit, uHit1, uHit2, uHit3] = await Promise.all([
      runQuery('Employees', 'farm', 'EQUAL', cleanFarmId),
      runQuery('Users', 'assignedFarmId', 'EQUAL', cleanFarmId),
      runQuery('Users', 'farmId', 'EQUAL', cleanFarmId),
      runQuery('Users', 'assignedFarmIds', 'ARRAY_CONTAINS', cleanFarmId),
    ]);
    employeeCount = empHit;
    userCount = uHit1 + uHit2 + uHit3;
  }

  return {
    success: true,
    farmId: cleanFarmId,
    hasEmployeeDependencies: employeeCount > 0,
    hasUserDependencies: userCount > 0,
  };
}


