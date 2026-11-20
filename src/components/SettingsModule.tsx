import React, { useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { changeOwnPassword, mapAuthErrorMessage } from '../services/authService';
import { hasPermission } from '../utils/permissionUtils';
import { parseApiJsonResponse } from '../utils/apiResponse';
import {
  Settings as SettingsIcon,
  Shield,
  CheckCircle2,
  AlertTriangle,
  X,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  Lock,
} from 'lucide-react';

export const SettingsModule: React.FC = () => {
  const { userProfile, refreshAuth } = useAuth();
  const canViewSettings = hasPermission(userProfile, 'user_settings', 'view');
  const canChangePassword = hasPermission(userProfile, 'user_settings', 'change_password');
  const canChangeLoginId = hasPermission(userProfile, 'user_settings', 'change_login_id');

  const [activeTab, setActiveTab] = useState<'changePassword' | 'changeLoginId'>(
    canChangePassword ? 'changePassword' : 'changeLoginId'
  );

  React.useEffect(() => {
    if (activeTab === 'changePassword' && !canChangePassword && canChangeLoginId) {
      setActiveTab('changeLoginId');
    } else if (activeTab === 'changeLoginId' && !canChangeLoginId && canChangePassword) {
      setActiveTab('changePassword');
    }
  }, [activeTab, canChangePassword, canChangeLoginId]);

  // Change Password State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [submittingPassword, setSubmittingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Change Login ID State
  const [currentLoginId, setCurrentLoginId] = useState('');
  const [newLoginId, setNewLoginId] = useState('');
  const [confirmNewLoginId, setConfirmNewLoginId] = useState('');
  const [loginIdPassword, setLoginIdPassword] = useState('');
  const [showLoginIdPassword, setShowLoginIdPassword] = useState(false);
  const [submittingLoginId, setSubmittingLoginId] = useState(false);
  const [loginIdMessage, setLoginIdMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // CHANGE PASSWORD HANDLER (Available to all non-Guest authenticated users)
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMessage(null);

    if (!canChangePassword) {
      setPasswordMessage({
        type: 'error',
        text: 'Guest users are not authorized to change passwords.',
      });
      return;
    }

    const user = auth.currentUser;
    if (!user || !user.email) {
      setPasswordMessage({
        type: 'error',
        text: 'Active session not found. Please log in again.',
      });
      return;
    }

    if (!currentPassword) {
      setPasswordMessage({
        type: 'error',
        text: 'Please enter your current password.',
      });
      return;
    }

    if (!newPassword || !confirmPassword) {
      setPasswordMessage({
        type: 'error',
        text: 'Please enter and confirm your new password.',
      });
      return;
    }

    if (newPassword.length < 6) {
      setPasswordMessage({
        type: 'error',
        text: 'New password must be at least 6 characters long.',
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPasswordMessage({
        type: 'error',
        text: 'Passwords do not match.',
      });
      return;
    }

    if (currentPassword === newPassword) {
      setPasswordMessage({
        type: 'error',
        text: 'New password cannot be the same as your current password.',
      });
      return;
    }

    setSubmittingPassword(true);
    try {
      await changeOwnPassword(currentPassword, newPassword);

      setPasswordMessage({
        type: 'success',
        text: 'Password changed successfully.',
      });

      // Clear input fields
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      console.warn('Password change attempt failed:', err?.message || err);
      const msg = mapAuthErrorMessage(err);
      setPasswordMessage({ type: 'error', text: msg });
    } finally {
      setSubmittingPassword(false);
    }
  };

  // Change Login ID handler (Enforced via user_settings.change_login_id permission)
  const handleChangeLoginId = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginIdMessage(null);

    if (!canChangeLoginId) {
      setLoginIdMessage({
        type: 'error',
        text: 'You do not have permission to change your Login ID.',
      });
      return;
    }

    const user = auth.currentUser;
    if (!user || !user.email) {
      setLoginIdMessage({
        type: 'error',
        text: 'Active session not found. Please log in again.',
      });
      return;
    }

    const cleanCurrent = currentLoginId.trim();
    const cleanNew = newLoginId.trim();
    const cleanConfirm = confirmNewLoginId.trim();

    if (!cleanCurrent || !cleanNew || !cleanConfirm || !loginIdPassword) {
      setLoginIdMessage({
        type: 'error',
        text: 'Please fill out all the security fields.',
      });
      return;
    }

    if (cleanNew !== cleanConfirm) {
      setLoginIdMessage({
        type: 'error',
        text: 'New Login ID and Confirm New Login ID do not match.',
      });
      return;
    }

    // Login ID validation: format (flexible, user-defined)
    if (cleanNew.length < 3) {
      setLoginIdMessage({
        type: 'error',
        text: 'New Login ID must be at least 3 characters long.',
      });
      return;
    }

    if (cleanCurrent.toLowerCase() === cleanNew.toLowerCase()) {
      setLoginIdMessage({
        type: 'error',
        text: 'New Login ID must be different from current Login ID.',
      });
      return;
    }

    setSubmittingLoginId(true);
    try {
      // 1. Targeted uniqueness check against other users in collection (limit 1)
      let alreadyExists = false;
      try {
        const candidates = Array.from(new Set([cleanNew, cleanNew.toLowerCase()]));
        const snaps = await Promise.all(
          candidates.map((val) => getDocs(query(collection(db, 'Users'), where('loginId', '==', val), limit(1))))
        );
        alreadyExists = snaps.some((s) =>
          s.docs.some((d) => {
            const data = d.data();
            return d.id !== user.uid && data.userId !== user.uid && String(data.loginId || '').toLowerCase() === cleanNew.toLowerCase();
          })
        );
      } catch {
        // Server /api/admin/change-login-id also performs authoritative uniqueness verification
      }

      if (alreadyExists) {
        setLoginIdMessage({
          type: 'error',
          text: 'This Login ID is already in use. Please choose another Login ID.',
        });
        setSubmittingLoginId(false);
        return;
      }

      // 2. Re-authenticate user via credential using current password
      const credential = EmailAuthProvider.credential(user.email, loginIdPassword);
      await reauthenticateWithCredential(user, credential);

      // 3. Obtain fresh Firebase Authentication ID token for server-side authorization
      const token = await user.getIdToken(true);

      // 4. Call secure server-side Firebase Admin SDK endpoint
      const isEmailFormat = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNew);
      const res = await fetch('/api/admin/change-login-id', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          targetUid: user.uid,
          newLoginId: cleanNew,
          newEmail: isEmailFormat ? cleanNew.toLowerCase() : undefined,
        }),
      });

      let apiData: any;
      try {
        apiData = await parseApiJsonResponse(res, 'Failed to change Login ID');
      } catch (apiErr: any) {
        const errorMsg = apiErr?.message || `Failed to change Login ID (Server Status ${res.status})`;
        if (
          errorMsg.toLowerCase().includes('already registered') ||
          errorMsg.toLowerCase().includes('already in use') ||
          apiErr?.code === 'auth/email-already-in-use' ||
          apiErr?.code === 'auth/email-already-exists'
        ) {
          setLoginIdMessage({
            type: 'error',
            text: `The Login ID / Email "${cleanNew}" is already registered to another account.`,
          });
          setSubmittingLoginId(false);
          return;
        }
        throw apiErr;
      }
      if (!apiData.success) {
        throw new Error(apiData.error || `Failed to change Login ID (Server Status ${res.status})`);
      }

      // 5. Handle session refresh to ensure active token reflects the updated credentials
      await user.getIdToken(true);
      await user.reload();
      await refreshAuth();

      // 6. Only after Firebase Authentication and required Firestore synchronization succeed show success
      setLoginIdMessage({
        type: 'success',
        text: 'Login ID changed successfully.',
      });

      // Clear fields
      setCurrentLoginId('');
      setNewLoginId('');
      setConfirmNewLoginId('');
      setLoginIdPassword('');
    } catch (err: any) {
      console.warn('Login ID change attempt failed:', err?.code || err?.message || err);
      const errCode = String(err?.code || '').toLowerCase();
      const errStr = String(err?.message || err || '').toLowerCase();

      let msg = 'Current password is incorrect. Please try again.';
      if (
        errCode.includes('wrong-password') ||
        errCode.includes('invalid-credential') ||
        errStr.includes('wrong-password') ||
        errStr.includes('invalid-credential') ||
        errStr.includes('invalid credential')
      ) {
        msg = 'Current password is incorrect. Please try again.';
      } else if (
        errCode.includes('requires-recent-login') ||
        errStr.includes('requires-recent-login')
      ) {
        msg = 'For security reasons, please log out and log in again before changing your Login ID.';
      } else if (err.message) {
        msg = err.message;
      }

      setLoginIdMessage({ type: 'error', text: msg });
    } finally {
      setSubmittingLoginId(false);
    }
  };

  if (!canViewSettings || (!canChangePassword && !canChangeLoginId)) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm my-8">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          You do not have permission to access User Settings actions.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-blue-600" />
            User Settings & Profile Configuration
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Account password security and login credentials.
          </p>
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

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {canChangePassword && (
          <button
            onClick={() => setActiveTab('changePassword')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'changePassword'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Change Password</span>
          </button>
        )}

        {canChangeLoginId && (
          <button
            onClick={() => setActiveTab('changeLoginId')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'changeLoginId'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Change Login ID</span>
          </button>
        )}
      </div>

      {/* TAB 0: CHANGE PASSWORD */}
      {activeTab === 'changePassword' && canChangePassword && (
        <div className="max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
            <div className="p-2.5 bg-blue-100 text-blue-700 rounded-xl">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Change Account Password</h3>
              <p className="text-xs text-slate-500">
                Update your Firebase Authentication password for <span className="font-semibold text-slate-700">{userProfile?.email}</span> ({userProfile?.role}).
              </p>
            </div>
          </div>

          {passwordMessage && (
            <div
              className={`p-4 rounded-xl text-xs sm:text-sm flex items-start gap-2.5 ${
                passwordMessage.type === 'error'
                  ? 'bg-rose-50 border border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              {passwordMessage.type === 'error' ? (
                <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <span className="font-semibold">{passwordMessage.text}</span>
            </div>
          )}

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                Current Password <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type={showCurrentPass ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPass(!showCurrentPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                >
                  {showCurrentPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                New Password <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type={showNewPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPass(!showNewPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                >
                  {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                Confirm New Password <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <input
                  type={showConfirmPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPass(!showConfirmPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                >
                  {showConfirmPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submittingPassword}
                className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                {submittingPassword ? 'Updating Password...' : 'Change Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 0.5: CHANGE LOGIN ID */}
      {activeTab === 'changeLoginId' && canChangeLoginId && (
        <div className="max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
            <div className="p-2.5 bg-blue-100 text-blue-700 rounded-xl">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Change Login ID</h3>
              <p className="text-xs text-slate-500">
                Change your account's secure Login ID / username used for authentication.
              </p>
            </div>
          </div>

          {loginIdMessage && (
            <div
              className={`p-4 rounded-xl text-xs sm:text-sm flex items-start gap-2.5 ${
                loginIdMessage.type === 'error'
                  ? 'bg-rose-50 border border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              }`}
            >
              {loginIdMessage.type === 'error' ? (
                <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <span className="font-semibold">{loginIdMessage.text}</span>
            </div>
          )}

          <form onSubmit={handleChangeLoginId} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                Current Login ID <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3.5 text-slate-400" />
                <input
                  type="text"
                  required
                  value={currentLoginId}
                  onChange={(e) => setCurrentLoginId(e.target.value)}
                  placeholder="e.g. productionmanager"
                  className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                New Login ID <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Shield className="w-4 h-4 absolute left-3 top-3.5 text-slate-400" />
                <input
                  type="text"
                  required
                  value={newLoginId}
                  onChange={(e) => setNewLoginId(e.target.value)}
                  placeholder="Letters, numbers, underscores"
                  className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                Confirm New Login ID <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <ShieldCheck className="w-4 h-4 absolute left-3 top-3.5 text-slate-400" />
                <input
                  type="text"
                  required
                  value={confirmNewLoginId}
                  onChange={(e) => setConfirmNewLoginId(e.target.value)}
                  placeholder="Re-enter new Login ID"
                  className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
                Current Password <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 absolute left-3 top-3.5 text-slate-400" />
                <input
                  type={showLoginIdPassword ? 'text' : 'password'}
                  required
                  value={loginIdPassword}
                  onChange={(e) => setLoginIdPassword(e.target.value)}
                  placeholder="Verify your identity with current password"
                  className="w-full pl-9 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginIdPassword(!showLoginIdPassword)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 transition cursor-pointer p-0.5"
                >
                  {showLoginIdPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submittingLoginId}
                className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-sm rounded-xl shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                {submittingLoginId ? 'Saving new Login ID...' : 'Change Login ID'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
