import {
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { UserProfile } from '../types';

/**
 * Maps raw Firebase Auth or system errors into clear application-level messages.
 */
export function mapAuthErrorMessage(error: any): string {
  if (!error) return 'An unexpected authentication error occurred.';

  const errCode = String(error.code || error.message || error).toLowerCase();

  if (errCode.includes('user-not-found') || errCode.includes('invalid-credential') || errCode.includes('wrong-password')) {
    return 'Incorrect Email / Login ID or Password. Please check your credentials and try again.';
  }
  if (errCode.includes('user-disabled') || errCode.includes('account-disabled')) {
    return 'Your account is Inactive or Disabled. Please contact the Production Manager.';
  }
  if (errCode.includes('too-many-requests')) {
    return 'Access temporarily disabled due to multiple failed attempts. Please wait a few moments and try again.';
  }
  if (errCode.includes('requires-recent-login')) {
    return 'Security requirement: Changing your password requires recent authentication. Please re-enter your current password.';
  }
  if (errCode.includes('weak-password')) {
    return 'The password is too weak. Please use at least 6 characters.';
  }
  if (errCode.includes('email-already-in-use')) {
    return 'This email address is already registered to another account.';
  }
  if (errCode.includes('network-request-failed')) {
    return 'Network connection error. Please check your internet connection and try again.';
  }
  if (errCode.includes('operation-not-allowed')) {
    return 'Email/Password sign-in provider is not enabled in Firebase Console.';
  }

  return error.message || 'Authentication failed. Please verify your details and try again.';
}

/**
 * Checks if the system has been initialized with a Production Manager.
 * Initialization state is permanently recorded in WebsiteSystemSettings/main.
 */
export async function isSystemInitialized(): Promise<boolean> {
  try {
    // 1. Check system settings record
    const settingsDoc = await getDoc(doc(db, 'WebsiteSystemSettings', 'main'));
    if (settingsDoc.exists() && settingsDoc.data().isInitialized === true) {
      return true;
    }

    // 2. Check if any Production Manager profile exists in Users collection
    const usersRef = collection(db, 'Users');
    const q = query(usersRef, where('role', '==', 'Production Manager'), limit(1));
    const snapshot = await getDocs(q);

    if (!snapshot.empty) {
      // Mark system as initialized in WebsiteSystemSettings/main permanently if authenticated
      if (auth.currentUser) {
        try {
          await setDoc(
            doc(db, 'WebsiteSystemSettings', 'main'),
            { isInitialized: true, initializedAt: new Date().toISOString() },
            { merge: true }
          );
        } catch (e) {
          console.warn('Notice setting initial flag:', e);
        }
      }
      return true;
    }

    return false;
  } catch (err) {
    console.warn('Notice checking system initialization:', err);
    return false;
  }
}

/**
 * Resolves an application Login ID or Email to the registered Firebase Auth email.
 */
export async function resolveAuthEmailFromIdentifier(identifier: string): Promise<string> {
  const clean = identifier.trim();
  if (!clean) return '';

  if (clean.includes('@')) {
    return clean.toLowerCase();
  }

  // Lookup by loginId in Users collection
  const usersRef = collection(db, 'Users');
  const q = query(usersRef, where('loginId', '==', clean), limit(1));
  const snap = await getDocs(q);

  if (!snap.empty) {
    const data = snap.docs[0].data();
    if (data && data.email) {
      return String(data.email).trim().toLowerCase();
    }
  }

  // Targeted case-insensitive variant checks (never scans full Users directory)
  const lowerClean = clean.toLowerCase();
  if (lowerClean !== clean) {
    const qLower = query(usersRef, where('loginId', '==', lowerClean), limit(1));
    const snapLower = await getDocs(qLower);
    if (!snapLower.empty) {
      const data = snapLower.docs[0].data();
      if (data && data.email) {
        return String(data.email).trim().toLowerCase();
      }
    }
  }

  const upperClean = clean.toUpperCase();
  if (upperClean !== clean && upperClean !== lowerClean) {
    const qUpper = query(usersRef, where('loginId', '==', upperClean), limit(1));
    const snapUpper = await getDocs(qUpper);
    if (!snapUpper.empty) {
      const data = snapUpper.docs[0].data();
      if (data && data.email) {
        return String(data.email).trim().toLowerCase();
      }
    }
  }

  throw new Error(`The Login ID "${clean}" does not exist in the system.`);
}

/**
 * Centralized Sign In Handler.
 * Supports both Login ID and Auth Email for Production Manager and General User accounts.
 * Enforces role and account status verification.
 */
export async function signInWithLoginIdOrEmail(identifier: string, password: string) {
  const authEmail = await resolveAuthEmailFromIdentifier(identifier);

  const userCredential = await signInWithEmailAndPassword(auth, authEmail, password);
  const user = userCredential.user;

  // Verify account status and system role in Firestore Users collection
  const userDocRef = doc(db, 'Users', user.uid);
  const userDoc = await getDoc(userDocRef);

  if (userDoc.exists()) {
    const profile = userDoc.data() as UserProfile;
    const normalizedRole = String(profile.role || '').trim().toLowerCase();
    const isBootstrapPm = user.email?.toLowerCase() === 'knsgplms1@gmail.com';
    const isPm = profile.role === 'Production Manager' || normalizedRole === 'production manager' || isBootstrapPm;
    const isGeneral = profile.role === 'General User' || normalizedRole === 'general user';

    if (!isPm && !isGeneral) {
      await firebaseSignOut(auth);
      throw new Error(
        'Access Denied: Your account does not hold an authorized system role. Please contact your system administrator.'
      );
    }

    const status = profile.accountStatus || profile.status || 'Active';
    if (status === 'Inactive') {
      await firebaseSignOut(auth);
      throw new Error('Your account is Inactive. Please contact the Production Manager.');
    }
  }

  return userCredential;
}

/**
 * Centralized Sign Out Handler.
 */
export async function signOutUser(): Promise<void> {
  await firebaseSignOut(auth);
}

/**
 * Centralized Password Reset Handler.
 * Sends reset link via Firebase Authentication.
 */
export async function sendPasswordResetLink(identifier: string): Promise<{ success: boolean; targetEmail: string }> {
  let targetEmail = identifier.trim();

  if (!targetEmail.includes('@')) {
    targetEmail = await resolveAuthEmailFromIdentifier(targetEmail);
  } else {
    // Check if recoveryEmail is defined on profile matching this email
    try {
      const usersRef = collection(db, 'Users');
      const q = query(usersRef, where('recoveryEmail', '==', targetEmail.toLowerCase()), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        const data = snap.docs[0].data();
        targetEmail = data.email || targetEmail;
      }
    } catch {}
  }

  await sendPasswordResetEmail(auth, targetEmail);
  return { success: true, targetEmail };
}

/**
 * Centralized Password Change Handler for the current authenticated user.
 * Supports automatic re-authentication if Firebase requires recent login.
 * Passwords are NEVER written or stored in Firestore.
 */
export async function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('No authenticated user session found. Please re-login.');
  }

  if (!newPassword || newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }

  try {
    await updatePassword(user, newPassword);
  } catch (err: any) {
    if (err?.code === 'auth/requires-recent-login') {
      // Re-authenticate with current credentials and retry
      if (!currentPassword) {
        throw new Error('Changing your password requires recent authentication. Please enter your current password.');
      }
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      // Retry password update
      await updatePassword(user, newPassword);
    } else {
      throw new Error(mapAuthErrorMessage(err));
    }
  }

  // Stamp lastPasswordChange timestamp on Users profile in Firestore
  try {
    await updateDoc(doc(db, 'Users', user.uid), {
      lastPasswordChange: new Date().toISOString(),
      lastUpdated: new Date().toISOString(),
    });
  } catch (e) {
    console.warn('Notice recording password change timestamp:', e);
  }
}

/**
 * Subscribe to Auth State changes.
 */
export function subscribeToAuthState(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}
