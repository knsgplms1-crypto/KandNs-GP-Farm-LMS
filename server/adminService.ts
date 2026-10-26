import { getAdminInstances, getAdminConfigSummary } from './firebaseAdmin';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { hasPermission, canAccessFarm } from '../src/utils/permissionUtils';
import { calculateTotalService } from '../src/utils/serviceCalculator';
import { SystemRole, UserProfile } from '../src/types';
import * as XLSX from 'xlsx';

export interface AdminCaller {
  uid: string;
  email: string;
  fullName: string;
  role: string;
  token: string;
}

export function parseFirestoreFields(fields: any) {
  if (!fields) return {};
  const obj: any = {};
  for (const [key, val] of Object.entries(fields)) {
    const v: any = val;
    if (v.stringValue !== undefined) obj[key] = v.stringValue;
    else if (v.booleanValue !== undefined) obj[key] = v.booleanValue;
    else if (v.integerValue !== undefined) obj[key] = parseInt(v.integerValue, 10);
    else if (v.doubleValue !== undefined) obj[key] = parseFloat(v.doubleValue);
    else if (v.mapValue !== undefined) obj[key] = parseFirestoreFields(v.mapValue.fields);
    else obj[key] = v;
  }
  return obj;
}

export function buildFirestoreFields(obj: Record<string, any>) {
  const fields: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'string') fields[key] = { stringValue: val };
    else if (typeof val === 'boolean') fields[key] = { booleanValue: val };
    else if (typeof val === 'number') {
      if (Number.isInteger(val)) fields[key] = { integerValue: val.toString() };
      else fields[key] = { doubleValue: val };
    }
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

/**
 * Validates requester token and verifies they hold the 'Production Manager' role.
 */
export async function verifyAdminCaller(authHeader: string | undefined): Promise<AdminCaller> {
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

  // Try verifying with Firebase Admin SDK if active
  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      uid = decoded.uid;
      email = decoded.email || '';
    } catch {
      // Fall through to Identity Toolkit REST verification
    }
  }

  // If not resolved, verify via Google Identity Toolkit REST API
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

  // Verify requester's role in Firestore Users collection
  const userData = await getFirestoreUserDoc(uid, token);
  if (!userData) {
    throw { status: 403, message: 'Forbidden: No authorized user profile found for this account.' };
  }

  const role = userData.role || userData.designation;
  const isPM =
    role === 'Production Manager' ||
    String(role || '').toLowerCase().trim() === 'production manager' ||
    userData.createdBy === 'First Admin Self-Registration';

  if (!isPM) {
    throw {
      status: 403,
      message: `Forbidden: Administrative operations require Production Manager privileges. Current role is "${role || 'Undefined'}".`,
    };
  }

  return {
    uid,
    email: email || userData.email || '',
    fullName: userData.fullName || userData.name || 'Production Manager',
    role: 'Production Manager',
    token,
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
  caller: AdminCaller,
  targetUid: string | undefined,
  newLoginId: string,
  newEmail?: string
) {
  // 1. Authorization check: Only Production Manager can change Login ID
  if (caller.role !== 'Production Manager') {
    throw {
      status: 403,
      message: `Forbidden: Only the Production Manager is authorized to change Login ID. Current role is "${caller.role}".`,
    };
  }

  const finalUid = targetUid || caller.uid;
  if (!finalUid || typeof finalUid !== 'string') {
    throw { status: 400, message: 'Missing target user ID.' };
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

  // Self-protection: Prevent demoting or deactivating own PM account
  if (targetUid === caller.uid) {
    if (data.role && data.role !== 'Production Manager') {
      throw { status: 400, message: 'Forbidden: You cannot change your own Production Manager role.' };
    }
    if (data.accountStatus === 'Inactive') {
      throw { status: 400, message: 'Forbidden: You cannot deactivate your own active Production Manager account.' };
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
  const { fullName, email, recoveryEmail, role, accountStatus, loginId, assignedFarmId } = data;
  const cleanEmail = email ? String(email).trim().toLowerCase() : '';
  const cleanRecovery = recoveryEmail ? String(recoveryEmail).trim().toLowerCase() : '';

  const currentEmail = currentDoc?.email ? String(currentDoc.email).trim().toLowerCase() : '';
  const emailChanged = Boolean(cleanEmail && currentEmail && cleanEmail !== currentEmail);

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
  if (fullName) updateData.fullName = fullName.trim();
  if (cleanEmail) updateData.email = cleanEmail;
  if (cleanRecovery !== undefined) updateData.recoveryEmail = cleanRecovery;
  if (role) updateData.role = role;
  if (accountStatus) updateData.accountStatus = accountStatus;
  if (loginId || cleanEmail) updateData.loginId = loginId ? loginId.trim() : cleanEmail;
  if (assignedFarmId !== undefined) updateData.assignedFarmId = assignedFarmId;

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
  const { fullName, email, password, role, assignedFarmId, recoveryEmail, accountStatus } = data;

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
  const isEnrollingPm = role === 'Production Manager';
  const cleanRecovery = (recoveryEmail || '').trim().toLowerCase();

  const newUserDoc: Record<string, any> = {
    userId: uid,
    uid: uid,
    fullName: fullName.trim(),
    name: fullName.trim(),
    email: cleanEmail,
    loginId: cleanEmail,
    recoveryEmail: isEnrollingPm ? cleanRecovery : (cleanRecovery || ''),
    role: isEnrollingPm ? 'Production Manager' : (role || 'Farm Manager'),
    designation: isEnrollingPm ? 'Production Manager' : (role || 'Farm Manager'),
    assignedFarmId: isEnrollingPm ? '' : (assignedFarmId || ''),
    farmId: isEnrollingPm ? '' : (assignedFarmId || ''),
    accountStatus: accountStatus || 'Active',
    status: accountStatus || 'Active',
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

  const userProfile: UserProfile = {
    userId: uid,
    uid,
    fullName: userData.fullName || userData.name || 'User',
    email: email || userData.email || '',
    role: (userData.role || userData.designation || 'Office Clerk') as SystemRole,
    assignedFarmId: userData.assignedFarmId || userData.farmId || '',
    assignedFarmIds: userData.assignedFarmIds || [],
    accountStatus: accountStatus as 'Active' | 'Inactive',
    status: accountStatus as 'Active' | 'Inactive',
    permissions: userData.permissions,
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
  { key: 'employeeId', header: 'Employee ID' },
  { key: 'employeeName', header: 'Employee Name' },
  { key: 'fatherName', header: 'Father Name' },
  { key: 'designation', header: 'Designation' },
  { key: 'farm', header: 'Farm' },
  { key: 'joiningDate', header: 'Joining Date' },
  { key: 'dateOfBirth', header: 'Date of Birth' },
  { key: 'lastTransferDate', header: 'Last Transfer Date' },
  { key: 'cnicNumber', header: 'CNIC Number' },
  { key: 'cnicExpiryDate', header: 'CNIC Expiry Date' },
  { key: 'location', header: 'Location' },
  { key: 'mobileNumber', header: 'Mobile Number' },
  { key: 'employmentStatus', header: 'Employment Status' },
  { key: 'employeeStatus', header: 'Employee Status' },
  { key: 'createdDate', header: 'Created Date' },
  { key: 'totalService', header: 'Total Service' },
  { key: 'employeeAge', header: 'Employee Age' },
];

export function calculateCompletedYearsAge(dobStr?: string): string {
  if (!dobStr || typeof dobStr !== 'string' || !dobStr.trim()) return 'Not Available';
  const cleanStr = dobStr.trim();
  let birthY: number, birthM: number, birthD: number;
  if (cleanStr.includes('-')) {
    const parts = cleanStr.split('T')[0].split('-');
    if (parts.length !== 3) return 'Not Available';
    birthY = parseInt(parts[0], 10);
    birthM = parseInt(parts[1], 10) - 1;
    birthD = parseInt(parts[2], 10);
  } else if (cleanStr.includes('/')) {
    const parts = cleanStr.split('/');
    if (parts.length !== 3) return 'Not Available';
    birthD = parseInt(parts[0], 10);
    birthM = parseInt(parts[1], 10) - 1;
    birthY = parseInt(parts[2], 10);
  } else {
    return 'Not Available';
  }

  if (isNaN(birthY) || isNaN(birthM) || isNaN(birthD)) return 'Not Available';

  const now = new Date();
  let age = now.getFullYear() - birthY;
  const monthDiff = now.getMonth() - birthM;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birthD)) {
    age--;
  }
  if (age < 0) return 'Not Available';
  return `${age} Years`;
}

export function calculateCompletedYearsAgeNumber(dobStr?: string): number | null {
  if (!dobStr || typeof dobStr !== 'string' || !dobStr.trim()) return null;
  const ageText = calculateCompletedYearsAge(dobStr);
  if (ageText === 'Not Available') return null;
  const num = parseInt(ageText, 10);
  return isNaN(num) ? null : num;
}

export function calculateTotalServiceYearsNumber(joiningDateStr?: string): number | null {
  if (!joiningDateStr || typeof joiningDateStr !== 'string' || !joiningDateStr.trim()) return null;
  const cleanStr = joiningDateStr.trim();
  let startY: number, startM: number, startD: number;
  if (cleanStr.includes('-')) {
    const parts = cleanStr.split('T')[0].split('-');
    if (parts.length !== 3) return null;
    startY = parseInt(parts[0], 10);
    startM = parseInt(parts[1], 10) - 1;
    startD = parseInt(parts[2], 10);
  } else if (cleanStr.includes('/')) {
    const parts = cleanStr.split('/');
    if (parts.length !== 3) return null;
    startD = parseInt(parts[0], 10);
    startM = parseInt(parts[1], 10) - 1;
    startY = parseInt(parts[2], 10);
  } else {
    return null;
  }
  if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return null;

  const startDate = new Date(startY, startM, startD);
  const now = new Date();
  let years = now.getFullYear() - startY;
  const monthDiff = now.getMonth() - startM;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < startD)) {
    years--;
  }
  return years < 0 ? null : years;
}

export async function handleExportEmployees(
  caller: ExportCaller,
  filters: any = {},
  selectedColumns: string[] = []
) {
  if (!Array.isArray(selectedColumns) || selectedColumns.length === 0) {
    throw { status: 400, message: 'At least one column must be selected for export.' };
  }

  // 1. Fetch all employees and farms from Firestore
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
    // Farm filter
    if (reqFarm !== 'ALL' && (emp.farm || '').toLowerCase() !== reqFarm.toLowerCase()) {
      return false;
    }

    // Designation filter
    const reqDesig = (filters.designation || 'ALL').trim();
    if (reqDesig !== 'ALL' && (emp.designation || '').toLowerCase() !== reqDesig.toLowerCase()) {
      return false;
    }

    // Employment Status filter
    const reqEmpStatus = (filters.employmentStatus || 'ALL').trim();
    if (reqEmpStatus !== 'ALL' && (emp.employmentStatus || 'Active').toLowerCase() !== reqEmpStatus.toLowerCase()) {
      return false;
    }

    // Duty / Leave Status filter
    const reqDutyStatus = (filters.employeeStatus || 'ALL').trim();
    if (reqDutyStatus !== 'ALL' && (emp.employeeStatus || '').toLowerCase() !== reqDutyStatus.toLowerCase()) {
      return false;
    }

    // Employee ID filter
    const reqId = (filters.employeeId || '').trim().toLowerCase();
    if (reqId && !(emp.employeeId || '').toLowerCase().includes(reqId)) {
      return false;
    }

    // Employee Name filter
    const reqName = (filters.employeeName || '').trim().toLowerCase();
    if (reqName && !(emp.employeeName || '').toLowerCase().includes(reqName)) {
      return false;
    }

    // Employment Type filter
    const reqEmpType = (filters.employmentType || 'ALL').trim();
    if (reqEmpType !== 'ALL' && (emp.employmentType || '').toLowerCase() !== reqEmpType.toLowerCase()) {
      return false;
    }

    // Joining Date Range
    const joinFrom = filters.joiningDateFrom ? String(filters.joiningDateFrom).trim().split('T')[0] : '';
    const joinTo = filters.joiningDateTo ? String(filters.joiningDateTo).trim().split('T')[0] : '';
    const empJoin = emp.joiningDate ? String(emp.joiningDate).trim().split('T')[0] : '';
    if (joinFrom || joinTo) {
      if (!empJoin) return false;
      if (joinFrom && empJoin < joinFrom) return false;
      if (joinTo && empJoin > joinTo) return false;
    }

    // Date of Birth Range
    const dobFrom = filters.dobFrom ? String(filters.dobFrom).trim().split('T')[0] : '';
    const dobTo = filters.dobTo ? String(filters.dobTo).trim().split('T')[0] : '';
    const empDob = emp.dateOfBirth ? String(emp.dateOfBirth).trim().split('T')[0] : '';
    if (dobFrom || dobTo) {
      if (!empDob) return false;
      if (dobFrom && empDob < dobFrom) return false;
      if (dobTo && empDob > dobTo) return false;
    }

    // Age Range (Min / Max completed years)
    const ageMin = filters.ageMin !== undefined && filters.ageMin !== '' && filters.ageMin !== null ? parseInt(String(filters.ageMin), 10) : null;
    const ageMax = filters.ageMax !== undefined && filters.ageMax !== '' && filters.ageMax !== null ? parseInt(String(filters.ageMax), 10) : null;
    if (ageMin !== null || ageMax !== null) {
      const empAgeYears = calculateCompletedYearsAgeNumber(emp.dateOfBirth);
      if (empAgeYears === null) return false;
      if (ageMin !== null && empAgeYears < ageMin) return false;
      if (ageMax !== null && empAgeYears > ageMax) return false;
    }

    // Total Service Range (Min / Max years)
    const sMin = filters.serviceMinYears !== undefined && filters.serviceMinYears !== '' && filters.serviceMinYears !== null ? parseInt(String(filters.serviceMinYears), 10) : null;
    const sMax = filters.serviceMaxYears !== undefined && filters.serviceMaxYears !== '' && filters.serviceMaxYears !== null ? parseInt(String(filters.serviceMaxYears), 10) : null;
    if (sMin !== null || sMax !== null) {
      const empServiceYears = calculateTotalServiceYearsNumber(emp.joiningDate);
      if (empServiceYears === null) return false;
      if (sMin !== null && empServiceYears < sMin) return false;
      if (sMax !== null && empServiceYears > sMax) return false;
    }

    return true;
  });

  if (filtered.length === 0) {
    throw {
      status: 400,
      message: 'No employee records match the specified export filters.',
    };
  }

  // 5. Build Column Ordering according to EXPORTABLE_FIELDS_SEQUENCE
  const selectedSet = new Set(selectedColumns);
  const activeColumns = EXPORTABLE_FIELDS_SEQUENCE.filter((col) => selectedSet.has(col.key));

  if (activeColumns.length === 0) {
    throw { status: 400, message: 'At least one valid column must be selected for export.' };
  }

  // 6. Construct Headers and Data Rows
  const headers = activeColumns.map((col) => col.header);
  const rows = filtered.map((emp) => {
    return activeColumns.map((col) => {
      switch (col.key) {
        case 'employeeId':
          return emp.employeeId || '—';
        case 'employeeName':
          return emp.employeeName || '—';
        case 'fatherName':
          return emp.fatherName || '—';
        case 'designation':
          return emp.designation || '—';
        case 'farm':
          return farmMap.get((emp.farm || '').toLowerCase()) || emp.farm || '—';
        case 'joiningDate':
          return emp.joiningDate ? String(emp.joiningDate).split('T')[0] : '—';
        case 'dateOfBirth':
          return emp.dateOfBirth ? String(emp.dateOfBirth).split('T')[0] : '—';
        case 'lastTransferDate':
          return emp.lastTransferDate || emp.transferDate ? String(emp.lastTransferDate || emp.transferDate).split('T')[0] : '—';
        case 'cnicNumber':
          return emp.cnicNumber || '—';
        case 'cnicExpiryDate':
          return emp.cnicExpiryDate ? String(emp.cnicExpiryDate).split('T')[0] : '—';
        case 'location':
          return emp.location || '—';
        case 'mobileNumber':
          return emp.mobileNumber || '—';
        case 'employmentStatus':
          return emp.employmentStatus || 'Active';
        case 'employeeStatus':
          return emp.employeeStatus || 'Present/Active';
        case 'createdDate':
          return emp.createdDate ? String(emp.createdDate).split('T')[0] : '—';
        case 'totalService':
          return calculateTotalService(emp.joiningDate);
        case 'employeeAge':
          return calculateCompletedYearsAge(emp.dateOfBirth);
        default:
          return (emp as any)[col.key] || '—';
      }
    });
  });

  // 7. Create Excel Worksheet & Workbook
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);

  worksheet['!cols'] = activeColumns.map((col) => ({
    wch: Math.max(col.header.length + 4, 16),
  }));

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Employees');

  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
  const dateStr = new Date().toISOString().split('T')[0];
  const filename = `Employees_Export_${dateStr}.xlsx`;

  return {
    success: true,
    buffer,
    filename,
    recordCount: filtered.length,
  };
}

