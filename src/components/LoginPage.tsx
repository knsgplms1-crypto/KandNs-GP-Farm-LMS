import React, { useState, useEffect } from 'react';
import { initializeApp } from 'firebase/app';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  initializeAuth,
  inMemoryPersistence,
} from 'firebase/auth';
import { doc, setDoc, getDocs, collection, query, where, limit } from 'firebase/firestore';
import { auth, db, firebaseAppConfig } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  ShieldAlert,
  LogIn,
  UserPlus,
  CheckCircle2,
  AlertCircle,
  Building2,
  KeyRound,
  Mail,
  User,
  Eye,
  EyeOff,
  X,
  ShieldCheck,
  HelpCircle,
  ArrowLeft,
  Lock,
  RefreshCw,
} from 'lucide-react';

export const LoginPage: React.FC = () => {
  const {
    firstAdminNeeded,
    authError,
    setAuthError,
    refreshAuth,
    bootstrapMasterDataIfMissing,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'firstAdmin'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState(''); // Recovery Email for PM
  const [loading, setLoading] = useState(false);
  const [formMessage, setFormMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );

  // Recovery Modals State
  const [recoveryModal, setRecoveryModal] = useState<'forgotPassword' | 'forgotLoginId' | 'resetPassword' | null>(
    null
  );
  const [recoveryInput, setRecoveryInput] = useState(''); // Email / Login ID for forgot password, OR Recovery Email for forgot Login ID
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryResult, setRecoveryResult] = useState<{
    type: 'success' | 'error';
    text: string;
    loginIdFound?: string;
  } | null>(null);

  // In-App Password Reset State (from oobCode in URL)
  const [oobCode, setOobCode] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);

  // Check URL params on mount for Firebase password reset links
  useEffect(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const urlMode = urlParams.get('mode');
      const code = urlParams.get('oobCode');

      if (urlMode === 'resetPassword' && code) {
        setOobCode(code);
        setRecoveryModal('resetPassword');
      }
    } catch (e) {
      console.warn('URL parsing notice:', e);
    }
  }, []);

  // Auto-switch to firstAdmin registration mode if initial admin setup is required
  useEffect(() => {
    if (firstAdminNeeded) {
      setMode('firstAdmin');
    }
  }, [firstAdminNeeded]);

  // Mask email helper for secure UI feedback (e.g. s***d@knsgp.com)
  const maskEmail = (emailStr: string) => {
    if (!emailStr || !emailStr.includes('@')) return emailStr;
    const [userPart, domainPart] = emailStr.split('@');
    if (userPart.length <= 2) return `${userPart[0]}***@${domainPart}`;
    return `${userPart[0]}***${userPart[userPart.length - 1]}@${domainPart}`;
  };

  // Normal login handler
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMessage(null);
    setAuthError(null);

    const userInput = email.trim();
    if (!userInput || !password) {
      setFormMessage({ type: 'error', text: 'Please enter both your Email/Login ID and Password.' });
      return;
    }

    setLoading(true);
    try {
      let loginEmail = userInput.toLowerCase();

      // If it doesn't look like an email (no '@'), treat it as a Login ID and resolve the email
      if (!userInput.includes('@')) {
        const usersRef = collection(db, 'Users');
        const q = query(usersRef, where('loginId', '==', userInput), limit(1));
        const snapshot = await getDocs(q);

        if (snapshot.empty) {
          setFormMessage({
            type: 'error',
            text: `The Login ID "${userInput}" does not exist. Please check your credentials or log in with your email address.`,
          });
          setLoading(false);
          return;
        }

        const mappedUser = snapshot.docs[0].data();
        if (mappedUser && mappedUser.email) {
          loginEmail = mappedUser.email;
        } else {
          setFormMessage({
            type: 'error',
            text: 'Profile error: Linked email not found for this Login ID.',
          });
          setLoading(false);
          return;
        }
      }

      await signInWithEmailAndPassword(auth, loginEmail, password);
    } catch (err: any) {
      console.warn('Login authentication notice:', err?.code || err?.message || err);
      const errCode = String(err?.code || '').toLowerCase();
      const errStr = String(err?.message || err || '').toLowerCase();

      let msg = 'Incorrect Email/Login ID or Password. Please check your credentials and try again.';

      if (
        errCode.includes('operation-not-allowed') ||
        errStr.includes('operation-not-allowed')
      ) {
        msg =
          'Email/Password sign-in provider is not enabled in Firebase Console. Please enable "Email/Password" in Firebase Console > Authentication > Sign-in method.';
      } else if (
        errCode.includes('too-many-requests') ||
        errStr.includes('too-many-requests')
      ) {
        msg =
          'Access temporarily disabled due to multiple failed login attempts. Please wait a few moments and try again.';
      }

      setFormMessage({ type: 'error', text: msg });
    } finally {
      setLoading(false);
    }
  };

  // 1. Forgot Password Flow
  const handleTriggerForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryResult(null);

    const input = recoveryInput.trim();
    if (!input) {
      setRecoveryResult({
        type: 'error',
        text: 'Please enter your registered Recovery Email Address or Login Email / ID.',
      });
      return;
    }

    setRecoveryLoading(true);
    console.log('Password reset request started');

    try {
      const cleanInput = input.toLowerCase();
      const usersRef = collection(db, 'Users');

      // 1. Verify if the input matches any registered user in Firestore
      let snap = await getDocs(query(usersRef, where('recoveryEmail', '==', cleanInput), limit(1)));

      if (snap.empty) {
        snap = await getDocs(query(usersRef, where('email', '==', cleanInput), limit(1)));
      }

      if (snap.empty && !cleanInput.includes('@')) {
        snap = await getDocs(query(usersRef, where('loginId', '==', input), limit(1)));
      }

      let targetEmail = '';

      if (!snap.empty) {
        const userData = snap.docs[0].data();
        const registeredAuthEmail = userData.email ? String(userData.email).trim().toLowerCase() : '';
        const registeredRecoveryEmail = userData.recoveryEmail ? String(userData.recoveryEmail).trim().toLowerCase() : '';
        targetEmail = registeredRecoveryEmail || registeredAuthEmail;
      } else {
        // Scan all users in case of whitespace/case mismatch
        const allSnap = await getDocs(usersRef);
        let foundDoc: any = null;
        allSnap.forEach((d) => {
          const data = d.data();
          const eStr = String(data.email || '').trim().toLowerCase();
          const rStr = String(data.recoveryEmail || '').trim().toLowerCase();
          const lStr = String(data.loginId || '').trim().toLowerCase();
          if (eStr === cleanInput || rStr === cleanInput || (lStr && lStr === cleanInput)) {
            foundDoc = data;
          }
        });

        if (foundDoc) {
          targetEmail = foundDoc.recoveryEmail || foundDoc.email;
        } else if (cleanInput.includes('@')) {
          // Fallback to directly provided email
          targetEmail = cleanInput;
        }
      }

      // If still no valid target email and input is not an email format, show error
      if (!targetEmail) {
        console.error('Firebase password reset failed');
        console.error('Error code: auth/user-not-found');
        console.error('Error message: No registered user profile found in database matching input');

        setRecoveryResult({
          type: 'error',
          text: `No registered account found matching "${input}". Please verify your registered Recovery Email Address or Login ID.`,
        });
        setRecoveryLoading(false);
        return;
      }

      const maskedTarget = maskEmail(targetEmail);
      console.log(`Recovery email found: ${maskedTarget}`);

      // 2. Ensure target email exists in Firebase Authentication
      try {
        const secApp = initializeApp(firebaseAppConfig, 'ResetProvisionApp' + Date.now());
        const secAuth = initializeAuth(secApp, { persistence: inMemoryPersistence });
        try {
          await createUserWithEmailAndPassword(secAuth, targetEmail, 'ResetTempPass!' + Date.now());
          console.log(`Provisioned target recovery email in Firebase Auth: ${maskedTarget}`);
        } catch (provErr: any) {
          if (!provErr?.code?.includes('email-already-in-use')) {
            console.warn('Notice during recovery email auth check:', provErr?.code || provErr?.message);
          }
        }
      } catch (secErr) {
        console.warn('Secondary auth initialization notice:', secErr);
      }

      // 3. Dispatch real Firebase Authentication password reset email
      console.log('Calling Firebase password reset...');
      await sendPasswordResetEmail(auth, targetEmail);
      console.log('Firebase password reset request succeeded');

      // 4. Success: Display confirmation message ONLY after Firebase confirms request
      setRecoveryResult({
        type: 'success',
        text: `Password reset email sent. Please check your registered Recovery Email Address (${maskedTarget}) to securely reset your password.`,
      });
    } catch (err: any) {
      const errCode = String(err?.code || 'auth/unknown-error');
      const errMessage = String(err?.message || err || 'Unknown Firebase Auth Error');

      console.error('Firebase password reset failed');
      console.error(`Error code: ${errCode}`);
      console.error(`Error message: ${errMessage}`);

      let userMsg = 'Failed to send password reset email via Firebase Authentication.';
      if (errCode.includes('user-not-found')) {
        userMsg = 'Firebase Authentication error: User account was not found in Firebase Auth.';
      } else if (errCode.includes('too-many-requests')) {
        userMsg = 'Too many password reset requests. Please wait a few moments before trying again.';
      } else if (errCode.includes('invalid-email')) {
        userMsg = 'The registered email address is not in a valid format.';
      } else if (errCode.includes('operation-not-allowed')) {
        userMsg = 'Email/Password sign-in provider is disabled in Firebase Authentication. Please enable Email/Password in Firebase Console.';
      } else if (errCode.includes('network-request-failed')) {
        userMsg = 'Network error while reaching Firebase Authentication. Please check your connection.';
      } else if (errMessage) {
        userMsg = `Firebase Auth error (${errCode}): ${errMessage}`;
      }

      setRecoveryResult({
        type: 'error',
        text: userMsg,
      });
    } finally {
      setRecoveryLoading(false);
    }
  };

  // 2. Forgot Login ID Flow
  const handleTriggerForgotLoginId = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryResult(null);

    const input = recoveryInput.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!input || !emailRegex.test(input)) {
      setRecoveryResult({
        type: 'error',
        text: 'Please enter a valid registered Recovery Email Address format (e.g. manager.recovery@gmail.com).',
      });
      return;
    }

    setRecoveryLoading(true);
    try {
      const usersRef = collection(db, 'Users');

      // Query by recoveryEmail OR email for registered accounts
      let snap = await getDocs(query(usersRef, where('recoveryEmail', '==', input), limit(5)));
      if (snap.empty) {
        snap = await getDocs(query(usersRef, where('email', '==', input), limit(5)));
      }

      if (snap.empty) {
        setRecoveryResult({
          type: 'error',
          text: `No account found associated with the recovery email "${input}". Please ensure you entered the exact recovery email registered with your account.`,
        });
      } else {
        const found = snap.docs[0].data();
        const foundEmail = found.email || found.loginId || 'Unknown';
        const foundRole = found.role || 'Production Manager';

        setRecoveryResult({
          type: 'success',
          text: `Account Verification Successful! The Login Email / User ID associated with this recovery address is: ${foundEmail} (${foundRole}).`,
          loginIdFound: foundEmail,
        });
      }
    } catch (err: any) {
      console.error('Login ID recovery error:', err);
      setRecoveryResult({
        type: 'error',
        text: 'Failed to verify recovery email: ' + (err?.message || String(err)),
      });
    } finally {
      setRecoveryLoading(false);
    }
  };

  // 3. In-App Confirm Password Reset
  const handleConfirmNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oobCode) return;

    if (newPassword.length < 6) {
      setRecoveryResult({
        type: 'error',
        text: 'Password must be at least 6 characters long.',
      });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setRecoveryResult({
        type: 'error',
        text: 'Passwords do not match. Please re-enter identical passwords.',
      });
      return;
    }

    setRecoveryLoading(true);
    setRecoveryResult(null);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      setResetSuccess(true);
      setRecoveryResult({
        type: 'success',
        text: 'Password has been reset successfully! You can now log in using your new password.',
      });
    } catch (err: any) {
      console.error('Confirm reset password failure:', err);
      setRecoveryResult({
        type: 'error',
        text: 'Failed to reset password. The reset link may have expired. Please request a new link.',
      });
    } finally {
      setRecoveryLoading(false);
    }
  };

  // First-time Production Manager registration with required Recovery Email
  const handleFirstAdminRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMessage(null);
    setAuthError(null);

    if (!fullName.trim() || !email.trim() || !recoveryEmail.trim() || !password || !confirmPassword) {
      setFormMessage({ type: 'error', text: 'All fields including Recovery Email Address are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanRecovery = recoveryEmail.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(cleanEmail)) {
      setFormMessage({ type: 'error', text: 'Please enter a valid Login Email address (e.g. admin@knsgp.com).' });
      return;
    }

    if (!emailRegex.test(cleanRecovery)) {
      setFormMessage({
        type: 'error',
        text: 'Please enter a valid Recovery Email Address format (e.g. manager.recovery@gmail.com).',
      });
      return;
    }

    if (password.length < 6) {
      setFormMessage({ type: 'error', text: 'Password must be at least 6 characters.' });
      return;
    }

    if (password !== confirmPassword) {
      setFormMessage({ type: 'error', text: 'Passwords do not match.' });
      return;
    }

    setLoading(true);
    try {
      // Re-verify that NO Production Manager exists in Firestore
      const usersRef = collection(db, 'Users');
      const q = query(usersRef, where('role', '==', 'Production Manager'), limit(1));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        setFormMessage({
          type: 'error',
          text: 'An authorized Production Manager already exists. First-admin registration is closed.',
        });
        setMode('login');
        await refreshAuth();
        setLoading(false);
        return;
      }

      // Create Firebase Auth user or authenticate if existing account is claimed
      let uid: string;
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        uid = cred.user.uid;
      } catch (authErr: any) {
        const authCode = String(authErr?.code || '').toLowerCase();
        if (authCode.includes('email-already-in-use')) {
          const signCred = await signInWithEmailAndPassword(auth, cleanEmail, password);
          uid = signCred.user.uid;
        } else {
          throw authErr;
        }
      }

      // Create Users document strictly in Firestore with recoveryEmail
      const now = new Date().toISOString();
      await setDoc(doc(db, 'Users', uid), {
        userId: uid,
        uid: uid,
        fullName: fullName.trim(),
        name: fullName.trim(),
        email: cleanEmail,
        recoveryEmail: cleanRecovery, // Securely stored recovery email
        role: 'Production Manager',
        assignedFarmId: '', // PM has company-wide access
        farmId: '',
        farmName: 'Company-wide (All Farms)',
        designation: 'Production Manager',
        accountStatus: 'Active',
        status: 'Active',
        createdBy: 'First Admin Self-Registration',
        createdDate: now,
        createdAt: now,
        lastUpdated: now,
      });

      // Bootstrap initial authoritative master data
      await bootstrapMasterDataIfMissing();

      // Refresh auth state
      await refreshAuth();
      setFormMessage({
        type: 'success',
        text: 'Production Manager account successfully registered and activated! Logging you in...',
      });
    } catch (err: any) {
      console.error('Registration error:', err);
      const errCode = String(err?.code || '').toLowerCase();
      const errStr = String(err?.message || err || '').toLowerCase();

      let msg = 'Failed to register Production Manager.';
      if (
        errCode.includes('operation-not-allowed') ||
        errStr.includes('operation-not-allowed')
      ) {
        msg =
          'Email/Password sign-in provider is not enabled in Firebase Console. Please enable "Email/Password" in Firebase Console > Authentication > Sign-in method.';
      } else if (
        errCode.includes('email-already-in-use') ||
        errStr.includes('email-already-in-use')
      ) {
        msg =
          'This email already exists in Firebase Authentication. Please enter the correct password for this account to claim it as Production Manager, or use a different email.';
      } else if (errCode.includes('invalid-email') || errStr.includes('invalid-email')) {
        msg = 'Invalid email address format (e.g. admin@knsgp.com).';
      } else if (errCode.includes('weak-password') || errStr.includes('weak-password')) {
        msg = 'Password is too weak. Please use at least 6 characters.';
      } else if (err?.message && typeof err.message === 'string' && !err.message.includes('Firebase:')) {
        msg = 'Failed to register Production Manager: ' + err.message;
      }
      setFormMessage({ type: 'error', text: msg });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between text-slate-800 selection:bg-blue-600 selection:text-white relative">
      {/* Top Bismillah Header */}
      <header className="pt-8 pb-4 text-center px-4 relative z-10">
        <div className="inline-block py-2 px-6 rounded-full bg-white border border-slate-200 shadow-sm">
          <p className="text-2xl sm:text-3xl font-serif tracking-widest text-slate-800 select-none">
            بسم الله الرحمن الرحيم
          </p>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 flex items-center justify-center p-4 relative z-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
          {/* Header Banner */}
          <div className="bg-slate-900 px-6 py-6 border-b border-slate-800 text-center">
            <div className="w-12 h-12 bg-blue-600 rounded-xl mx-auto flex items-center justify-center shadow-sm mb-3 text-white">
              <Building2 className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white uppercase">
              K&N's GP Poultry Farm
            </h1>
            <p className="text-xs text-blue-200 tracking-wider font-medium mt-1 uppercase">
              Leave Management System
            </p>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            {/* Global Auth Error from profile verification */}
            {authError && (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-3 shadow-sm">
                <ShieldAlert className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-rose-900">Access Denied</p>
                  <p className="text-xs mt-1 leading-relaxed text-rose-700">{authError}</p>
                </div>
              </div>
            )}

            {/* Local Form Messages */}
            {formMessage && (
              <div
                className={`p-4 rounded-xl text-xs sm:text-sm flex flex-col gap-2 ${
                  formMessage.type === 'error'
                    ? 'bg-rose-50 border border-rose-200 text-rose-800 shadow-sm'
                    : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {formMessage.type === 'error' ? (
                    <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1">
                    <span className="font-semibold block">{formMessage.text}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Mode 1: First-Time Production Manager Registration */}
            {mode === 'firstAdmin' && firstAdminNeeded ? (
              <form onSubmit={handleFirstAdminRegister} className="space-y-4">
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl">
                  <p className="text-xs text-blue-800 leading-relaxed font-medium">
                    Initial System Setup: Register the authoritative Production Manager master administrator account.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Sajjad Ahmad"
                      className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                    Login Email / User ID <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@knsgp.com"
                      className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                  </div>
                </div>

                {/* Secure Recovery Email Address for PM */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                    Recovery Email Address <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <ShieldCheck className="w-4 h-4 absolute left-3 top-3 text-blue-600" />
                    <input
                      type="email"
                      required
                      value={recoveryEmail}
                      onChange={(e) => setRecoveryEmail(e.target.value)}
                      placeholder="manager.recovery@gmail.com"
                      className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Used exclusively to recover your Login ID or securely receive password-reset links.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                    Master Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                    Confirm Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 py-3 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  {loading ? 'Creating Account...' : 'Confirm & Register Production Manager'}
                </button>

                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="w-full text-center text-xs text-slate-500 hover:text-blue-600 transition py-1"
                >
                  ← Return to Standard Login
                </button>
              </form>
            ) : (
              /* Mode 2: Standard Login */
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Email / Login ID
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryModal('forgotLoginId');
                        setRecoveryInput('');
                        setRecoveryResult(null);
                      }}
                      className="text-xs text-blue-600 hover:text-blue-800 transition font-medium cursor-pointer"
                    >
                      Forgot Login ID?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Login ID or Email (e.g. pm_admin)"
                      className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryModal('forgotPassword');
                        setRecoveryInput(email.trim());
                        setRecoveryResult(null);
                      }}
                      className="text-xs text-blue-600 hover:text-blue-800 transition font-medium cursor-pointer"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-4 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-2 py-3 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {loading ? 'Authenticating...' : 'Sign In to Portal'}
                </button>

                {/* First-Time Setup button ONLY when firstAdminNeeded is true */}
                {firstAdminNeeded && (
                  <div className="pt-4 border-t border-slate-200 text-center">
                    <button
                      type="button"
                      onClick={() => setMode('firstAdmin')}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-700 underline underline-offset-4 decoration-blue-300 cursor-pointer transition"
                    >
                      Register as Production Manager
                    </button>
                    <p className="text-[11px] text-slate-500 mt-1">
                      (Available only for initial system administrator setup)
                    </p>
                  </div>
                )}
              </form>
            )}

            {/* Note on security */}
            <div className="text-center pt-2">
              <span className="text-[11px] text-slate-400">
                Secure internal employee access · Protected by K&N's GP Security
              </span>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="py-4 text-center px-4 relative z-10">
        <p className="text-xs text-slate-500 tracking-wide">
          Developed by: <span className="font-semibold text-slate-700">Sajjad Ahmad</span>
        </p>
      </footer>

      {/* ========================================================================= */}
      {/* RECOVERY MODALS: FORGOT PASSWORD / FORGOT LOGIN ID / RESET PASSWORD       */}
      {/* ========================================================================= */}
      {recoveryModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-fadeIn">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                  {recoveryModal === 'forgotPassword' ? (
                    <KeyRound className="w-4 h-4" />
                  ) : recoveryModal === 'forgotLoginId' ? (
                    <HelpCircle className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {recoveryModal === 'forgotPassword'
                      ? 'Forgot your password?'
                      : recoveryModal === 'forgotLoginId'
                      ? 'Forgot your Login ID?'
                      : 'Set New Password'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {recoveryModal === 'forgotPassword'
                      ? 'Enter your Login Email to receive a secure password-reset link.'
                      : recoveryModal === 'forgotLoginId'
                      ? 'Verify your registered Recovery Email Address to recover your Login ID.'
                      : 'Create a secure new password for your account.'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setRecoveryModal(null);
                  setRecoveryResult(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Notification messages */}
            {recoveryResult && (
              <div
                className={`p-3.5 rounded-xl text-xs flex items-start gap-2.5 ${
                  recoveryResult.type === 'success'
                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border border-rose-200 text-rose-800'
                }`}
              >
                {recoveryResult.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div className="space-y-2 flex-1">
                  <span>{recoveryResult.text}</span>
                  {recoveryResult.loginIdFound && (
                    <div className="pt-2 border-t border-emerald-200 flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(recoveryResult.loginIdFound || '');
                          setRecoveryModal('forgotPassword');
                          setRecoveryInput(recoveryResult.loginIdFound || '');
                          setRecoveryResult(null);
                        }}
                        className="px-3 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        Reset Password for this ID
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* FORM 1: FORGOT PASSWORD */}
            {recoveryModal === 'forgotPassword' && (
              <form onSubmit={handleTriggerForgotPassword} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Login Email / User ID <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      required
                      autoFocus
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                      placeholder="e.g. admin@knsgp.com or pm_admin"
                      className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    A secure password-reset link will be sent to the registered Recovery Email Address on file.
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryModal('forgotLoginId');
                      setRecoveryInput('');
                      setRecoveryResult(null);
                    }}
                    className="text-xs text-blue-600 hover:underline cursor-pointer"
                  >
                    Forgot Login ID instead?
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRecoveryModal(null)}
                      className="px-3 py-1.5 rounded-xl text-xs text-slate-600 hover:text-slate-900 border border-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={recoveryLoading}
                      className="flex items-center gap-1.5 px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                    >
                      {recoveryLoading ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Sending Link...</span>
                        </>
                      ) : (
                        <span>Send Reset Link</span>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* FORM 2: FORGOT LOGIN ID */}
            {recoveryModal === 'forgotLoginId' && (
              <form onSubmit={handleTriggerForgotLoginId} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Registered Recovery Email Address <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <ShieldCheck className="w-4 h-4 absolute left-3 top-3 text-blue-600" />
                    <input
                      type="email"
                      required
                      autoFocus
                      value={recoveryInput}
                      onChange={(e) => setRecoveryInput(e.target.value)}
                      placeholder="e.g. manager.recovery@gmail.com"
                      className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Enter the exact Recovery Email specified during Production Manager registration.
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryModal('forgotPassword');
                      setRecoveryInput('');
                      setRecoveryResult(null);
                    }}
                    className="text-xs text-blue-600 hover:underline cursor-pointer"
                  >
                    Know your Login ID? Reset Password
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRecoveryModal(null)}
                      className="px-3 py-1.5 rounded-xl text-xs text-slate-600 hover:text-slate-900 border border-slate-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={recoveryLoading}
                      className="flex items-center gap-1.5 px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                    >
                      {recoveryLoading ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Verifying...</span>
                        </>
                      ) : (
                        <span>Verify & Recover ID</span>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* FORM 3: IN-APP RESET PASSWORD (when opened from reset link) */}
            {recoveryModal === 'resetPassword' && (
              <form onSubmit={handleConfirmNewPassword} className="space-y-4">
                {resetSuccess ? (
                  <div className="space-y-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryModal(null);
                        setOobCode(null);
                      }}
                      className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs"
                    >
                      Proceed to Sign In
                    </button>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        New Password <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        autoFocus
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">Minimum 6 characters.</p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Confirm New Password <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setRecoveryModal(null)}
                        className="px-3 py-1.5 rounded-xl text-xs text-slate-600 hover:text-slate-900 border border-slate-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={recoveryLoading}
                        className="flex items-center gap-1.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                      >
                        {recoveryLoading ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Saving Password...</span>
                          </>
                        ) : (
                          <span>Update Password</span>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
