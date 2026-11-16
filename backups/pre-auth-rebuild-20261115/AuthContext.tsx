import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { User, onAuthStateChanged, signOut as firebaseSignOut, deleteUser } from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  collection,
  getDocs,
  limit,
  query,
  where,
  setDoc,
  deleteDoc,
  WriteBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { UserProfile, WebsiteSystemSettings, Farm, SystemRole } from '../types';
import {
  AUTHORITATIVE_DESIGNATIONS,
  AUTHORITATIVE_LEAVE_TYPES,
  INITIAL_SYSTEM_SETTINGS,
} from '../constants';
import { resolveMonthlyOffMetadata } from '../utils/monthlyOffUtils';
import { withExponentialBackoff, commitChunkedOperations } from '../utils/firestoreUtils';
import { hasAllFarmsAccess, getUserAssignedFarmIds, hasPermission } from '../utils/permissionUtils';

import { isSystemInitialized } from '../services/authService';

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  firstAdminNeeded: boolean;
  systemSettings: WebsiteSystemSettings | null;
  assignedFarm: Farm | null;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  authError: string | null;
  setAuthError: (err: string | null) => void;
  bootstrapMasterDataIfMissing: () => Promise<void>;
  executeUserSystemReset: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export const useAuth = () => useContext(AuthContext);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [firstAdminNeeded, setFirstAdminNeeded] = useState<boolean>(false);
  const [systemSettings, setSystemSettings] = useState<WebsiteSystemSettings | null>(null);
  const [assignedFarm, setAssignedFarm] = useState<Farm | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const profileUnsubscribeRef = useRef<(() => void) | null>(null);
  const activeAuthUidRef = useRef<string | null>(null);

  const clearProfileListener = () => {
    if (profileUnsubscribeRef.current) {
      try {
        profileUnsubscribeRef.current();
      } catch {
        // ignore listener cleanup errors
      }
      profileUnsubscribeRef.current = null;
    }
  };

  // Check if first production manager registration is needed
  const checkFirstAdminNeeded = async () => {
    try {
      const initialized = await isSystemInitialized();
      const needed = !initialized;
      setFirstAdminNeeded(needed);
      return needed;
    } catch (err: any) {
      console.warn('Notice checking initial admin setup status:', err);
      setFirstAdminNeeded(false);
      return false;
    }
  };

  // Load website system settings
  const loadSystemSettings = async () => {
    try {
      const settingsDoc = await getDoc(doc(db, 'WebsiteSystemSettings', 'main'));
      if (settingsDoc.exists()) {
        setSystemSettings(settingsDoc.data() as WebsiteSystemSettings);
      } else {
        setSystemSettings(INITIAL_SYSTEM_SETTINGS);
      }
    } catch {
      setSystemSettings(INITIAL_SYSTEM_SETTINGS);
    }
  };

  // Seed master data if empty (28 designations, 34 leave types, default settings, default initial farm if none)
  const bootstrapMasterDataIfMissing = async () => {
    try {
      let effectiveProfile: UserProfile | null = userProfile;
      if (!effectiveProfile && auth.currentUser) {
        try {
          const selfDoc = await getDoc(doc(db, 'Users', auth.currentUser.uid));
          if (selfDoc.exists()) {
            effectiveProfile = selfDoc.data() as UserProfile;
          }
        } catch {
          // ignore lookup failure
        }
      }
      if (!effectiveProfile) return;

      const isPmBoot = effectiveProfile.role === 'Production Manager';
      const canBootSettings = isPmBoot || hasPermission(effectiveProfile, 'website_settings', 'manage');
      const canBootDesig = isPmBoot || hasPermission(effectiveProfile, 'designations', 'manage');
      const canBootLeaveTypes = isPmBoot || hasPermission(effectiveProfile, 'leave_types', 'manage');
      const canBootFarms = isPmBoot || hasPermission(effectiveProfile, 'farms', 'add');

      // 1. Settings
      const settingsRef = doc(db, 'WebsiteSystemSettings', 'main');
      const settingsDoc = await getDoc(settingsRef);
      if (!settingsDoc.exists() && canBootSettings) {
        await withExponentialBackoff(() =>
          setDoc(settingsRef, {
            ...INITIAL_SYSTEM_SETTINGS,
            lastUpdated: new Date().toISOString(),
          })
        );
      }

      // 2. Designations - verify 28 authoritative designations
      const desigSnap = await getDocs(query(collection(db, 'Designations'), limit(1)));
      if (desigSnap.empty && canBootDesig) {
        const ops: Array<(b: WriteBatch) => void> = [];
        for (let i = 0; i < AUTHORITATIVE_DESIGNATIONS.length; i++) {
          const name = AUTHORITATIVE_DESIGNATIONS[i];
          const desigId = `DESIG-${String(i + 1).padStart(3, '0')}`;
          ops.push((b) =>
            b.set(doc(db, 'Designations', desigId), {
              designationId: desigId,
              designationName: name,
              status: 'Active',
              createdDate: new Date().toISOString(),
              lastUpdated: new Date().toISOString(),
            })
          );
        }
        await commitChunkedOperations(db, ops, 15, 150);
      }

      // 3. Leave Types - verify 34 authoritative leave types
      const leaveTypeSnap = await getDocs(query(collection(db, 'LeaveTypes'), limit(1)));
      if (leaveTypeSnap.empty && canBootLeaveTypes) {
        const ops: Array<(b: WriteBatch) => void> = [];
        for (let i = 0; i < AUTHORITATIVE_LEAVE_TYPES.length; i++) {
          const def = AUTHORITATIVE_LEAVE_TYPES[i];
          const ltId = `LT-${String(i + 1).padStart(3, '0')}`;
          const moMeta = resolveMonthlyOffMetadata(def.name);
          ops.push((b) =>
            b.set(doc(db, 'LeaveTypes', ltId), {
              leaveTypeId: ltId,
              leaveTypeName: def.name,
              leaveCode: moMeta ? moMeta.canonicalCode : def.name,
              category: def.category,
              quotaType: def.quotaType,
              maximumQuota: def.maximumQuota,
              totalQuota: def.maximumQuota,
              maxAllowedPerRequest: def.quotaType === 'Unlimited' ? 999999 : (def.name === 'AL' ? 37 : def.maximumQuota),
              allowCombinedLeave: true,
              allowCarryForward: def.name === 'AL',
              maximumCarryForward: def.name === 'AL' ? 10 : 0,
              minimumServiceDays: def.name === 'AL' ? 365 : 1,
              expiryRule: def.name === 'AL' ? 'Fiscal Year End' : 'None',
              status: 'Active',
              displayOrder: i + 1,
              isProtected: false,
              accrualType: 'Annual',
              ...(moMeta ? { monthNumber: moMeta.monthNumber, monthToken: moMeta.monthToken, fyMonthOrder: moMeta.fyMonthOrder } : {}),
              createdBy: 'System Setup',
              createdDate: new Date().toISOString(),
              lastUpdated: new Date().toISOString(),
            })
          );
        }
        await commitChunkedOperations(db, ops, 15, 150);
      }

      // 4. Default Farms if empty (GP Farm 01, GP Farm 02)
      const farmSnap = await getDocs(query(collection(db, 'Farms'), limit(1)));
      if (farmSnap.empty && canBootFarms) {
        const defaultFarms = [
          { farmId: 'GP-01', farmName: "K&N's GP Farm 01", farmLocation: 'Chakri Road, Rawalpindi', farmStatus: 'Active' },
          { farmId: 'GP-02', farmName: "K&N's GP Farm 02", farmLocation: 'Fateh Jang Road, Attock', farmStatus: 'Active' },
          { farmId: 'GP-03', farmName: "K&N's GP Farm 03", farmLocation: 'Mandra, Gujar Khan', farmStatus: 'Active' },
        ];
        const ops: Array<(b: WriteBatch) => void> = [];
        for (const f of defaultFarms) {
          ops.push((b) =>
            b.set(doc(db, 'Farms', f.farmId), {
              ...f,
              createdBy: 'System Setup',
              createdDate: new Date().toISOString(),
              lastUpdated: new Date().toISOString(),
            })
          );
        }
        await commitChunkedOperations(db, ops, 10, 100);
      }
    } catch (e) {
      console.warn('Auto-bootstrap notice:', e);
    }
  };

  const applyLoadedUserProfile = async (rawProfile: any, uid: string) => {
    const profile = { ...rawProfile } as any;
    const userEmail = (auth.currentUser?.email || profile.email || '').trim().toLowerCase();

    // Check if this document represents a Production Manager account
    const isPmAccount =
      profile.role === 'Production Manager' ||
      String(profile.role || '').toLowerCase().trim() === 'production manager' ||
      profile.createdBy === 'First Admin Self-Registration' ||
      (!profile.role && (
        profile.designation === 'Production Manager' ||
        String(profile.designation || '').toLowerCase().trim() === 'production manager' ||
        ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(userEmail)
      ));

    // Persist canonical "Production Manager" role into Firestore if needed
    if (isPmAccount && profile.role !== 'Production Manager') {
      console.log(`[AUTH DEBUG] Correcting role for Users/${uid} to "Production Manager"...`);
      profile.role = 'Production Manager';
      profile.designation = 'Production Manager';
      profile.farmScope = 'ALL';
      profile.assignedFarmId = '';
      profile.assignedFarmIds = [];
      profile.farmId = '';
      profile.farmName = 'Company-wide (All Farms)';
      try {
        await setDoc(doc(db, 'Users', uid), {
          ...profile,
          role: 'Production Manager',
          designation: 'Production Manager',
          accountStatus: profile.accountStatus || profile.status || 'Active',
          status: profile.status || profile.accountStatus || 'Active',
          lastUpdated: new Date().toISOString(),
        }, { merge: true });
      } catch (updErr) {
        console.warn('[AUTH DEBUG] Notice persisting Production Manager role:', updErr);
      }
    }

    // Normalize assignedFarmIds (strip empty strings from legacy records)
    const normalizedAssignedFarmIds = getUserAssignedFarmIds(profile);
    profile.assignedFarmIds = normalizedAssignedFarmIds;
    if (profile.role !== 'Production Manager' && profile.role !== 'Administrator') {
      profile.farmScope = 'SELECTED';
      if (!profile.assignedFarmId && normalizedAssignedFarmIds.length > 0) {
        profile.assignedFarmId = normalizedAssignedFarmIds[0];
        profile.farmId = normalizedAssignedFarmIds[0];
      }
    }

    const userStatus = profile.accountStatus || profile.status || 'Active';
    const userRole = (profile.role || 'Office Clerk') as SystemRole;
    const userFarmId = profile.assignedFarmId || profile.farmId || '';

    console.log(`[AUTH DEBUG] AUTH UID: ${uid}`);
    console.log(`[AUTH DEBUG] AUTH EMAIL: ${userEmail || 'N/A'}`);
    console.log(`[AUTH DEBUG] PROFILE PATH: Users/${uid}`);
    console.log(`[AUTH DEBUG] PROFILE DOC FOUND: true`);
    console.log(`[AUTH DEBUG] RETRIEVED ROLE: "${userRole}"`);
    console.log(`[AUTH DEBUG] RETRIEVED STATUS: "${userStatus}"`);
    console.log(`[AUTH DEBUG] FARM ID: "${userFarmId}"`);
    console.log(`[AUTH DEBUG] FARM IDS: ${JSON.stringify(normalizedAssignedFarmIds)}`);
    console.log(`[AUTH DEBUG] IS PRODUCTION MANAGER: ${userRole === 'Production Manager'}`);
    console.log(`[AUTH DEBUG] AUTHORIZATION RESULT: ${userStatus === 'Inactive' ? 'DENIED (Inactive)' : 'SUCCESS'}`);

    // Reject access immediately if account status is Inactive
    if (userStatus === 'Inactive') {
      setUserProfile(null);
      setAssignedFarm(null);
      setAuthError('Your account is Inactive. Please contact the Production Manager.');
      return;
    }

    setUserProfile(profile);
    setAuthError(null);

    // If user has specific assigned farm(s), fetch primary farm details
    const primarySpecificFarmId = !hasAllFarmsAccess(profile) ? (normalizedAssignedFarmIds[0] || '') : '';
    if (primarySpecificFarmId) {
      try {
        const farmDoc = await getDoc(doc(db, 'Farms', primarySpecificFarmId));
        if (farmDoc.exists()) {
          setAssignedFarm(farmDoc.data() as Farm);
        } else {
          setAssignedFarm(null);
        }
      } catch {
        setAssignedFarm(null);
      }
    } else {
      setAssignedFarm(null);
    }
  };

  const loadUserProfile = async (uid: string) => {
    clearProfileListener();
    activeAuthUidRef.current = uid;

    try {
      console.log(`[AUTH DEBUG] AUTH UID: ${uid}`);
      console.log(`[AUTH DEBUG] AUTH EMAIL: ${auth.currentUser?.email || 'N/A'}`);
      console.log(`[AUTH DEBUG] PROFILE PATH: Users/${uid}`);

      const userDocRef = doc(db, 'Users', uid);
      let userDoc = await getDoc(userDocRef);

      // Safe migration/repair mechanism for existing users
      if (!userDoc.exists() && auth.currentUser?.email) {
        const userEmail = auth.currentUser.email.trim().toLowerCase();
        console.log(`[AUTH DEBUG] Profile Users/${uid} missing. Checking reconciliation for ${userEmail}...`);

        // 1. Prefer server-side Admin reconciliation so non-PM users do not violate Firestore create rules
        try {
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch('/api/admin/reconcile-self', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (res.ok) {
            userDoc = await getDoc(userDocRef);
          }
        } catch {
          // Server endpoint unavailable; evaluate safe client fallback below
        }

        if (!userDoc.exists()) {
          let q = query(collection(db, 'Users'), where('email', '==', userEmail), limit(1));
          let snap = await getDocs(q);

          if (snap.empty) {
            q = query(collection(db, 'Users'), where('recoveryEmail', '==', userEmail), limit(1));
            snap = await getDocs(q);
          }

          if (!snap.empty) {
            const oldDoc = snap.docs[0];
            const oldId = oldDoc.id;
            const oldData = oldDoc.data();

            const isPmRole =
              oldData.role === 'Production Manager' ||
              String(oldData.role || '').toLowerCase().trim() === 'production manager' ||
              (!oldData.role && (
                oldData.designation === 'Production Manager' ||
                String(oldData.designation || '').toLowerCase().trim() === 'production manager' ||
                ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(userEmail)
              ));

            if (isPmRole) {
              console.log(`[AUTH DEBUG] Legacy PM profile found at ID: ${oldId}. Migrating to Users/${uid}...`);
              const migratedProfile = {
                ...oldData,
                userId: uid,
                uid: uid,
                fullName: oldData.fullName || oldData.name || 'Sajjad Ahmad',
                name: oldData.name || oldData.fullName || 'Sajjad Ahmad',
                email: oldData.email || userEmail,
                recoveryEmail: oldData.recoveryEmail || userEmail,
                role: 'Production Manager',
                farmScope: 'ALL',
                assignedFarmId: '',
                assignedFarmIds: [],
                farmId: '',
                farmName: 'Company-wide (All Farms)',
                designation: 'Production Manager',
                accountStatus: oldData.accountStatus || oldData.status || 'Active',
                status: oldData.status || oldData.accountStatus || 'Active',
                createdBy: oldData.createdBy || 'Production Manager',
                createdDate: oldData.createdDate || oldData.createdAt || new Date().toISOString(),
                createdAt: oldData.createdAt || oldData.createdDate || new Date().toISOString(),
                lastUpdated: new Date().toISOString(),
              };

              await setDoc(userDocRef, migratedProfile);
              if (oldId !== uid) {
                try {
                  await deleteDoc(doc(db, 'Users', oldId));
                } catch (delErr) {
                  console.warn(`[AUTH DEBUG] Non-blocking warning: Failed to delete legacy profile ${oldId}:`, delErr);
                }
              }
              userDoc = await getDoc(userDocRef);
            } else {
              console.warn(`[AUTH DEBUG] Non-PM profile exists under legacy ID "${oldId}" while signed-in UID is "${uid}".`);
              setUserProfile(null);
              setAssignedFarm(null);
              setAuthError(
                `Your profile exists under legacy document ID "${oldId}" and must be reconciled by a Production Manager before access is granted.`
              );
              return;
            }
          } else {
            // Only auto-bootstrap the initial Production Manager profile if NO Users exist in Firestore at all
            const anyUsersSnap = await getDocs(query(collection(db, 'Users'), limit(1)));
            if (anyUsersSnap.empty) {
              console.log(`[AUTH DEBUG] Initializing default Production Manager profile for Users/${uid}...`);
              const defaultPmProfile = {
                userId: uid,
                uid: uid,
                fullName: auth.currentUser.displayName || 'Sajjad Ahmad',
                name: auth.currentUser.displayName || 'Sajjad Ahmad',
                email: userEmail,
                recoveryEmail: userEmail,
                role: 'Production Manager',
                farmScope: 'ALL',
                assignedFarmId: '',
                assignedFarmIds: [],
                farmId: '',
                farmName: 'Company-wide (All Farms)',
                designation: 'Production Manager',
                accountStatus: 'Active',
                status: 'Active',
                createdBy: 'First Admin Self-Registration',
                createdDate: new Date().toISOString(),
                createdAt: new Date().toISOString(),
                lastUpdated: new Date().toISOString(),
              };
              await setDoc(userDocRef, defaultPmProfile);
              userDoc = await getDoc(userDocRef);
            }
          }
        }
      }

      if (!userDoc.exists()) {
        console.warn(`[AUTH DEBUG] AUTHORIZATION RESULT: DENIED - Document Users/${uid} not found.`);
        setUserProfile(null);
        setAssignedFarm(null);
        setAuthError(
          'Your account is authenticated, but your application profile could not be found. Please contact the Production Manager.'
        );
        return;
      }

      await applyLoadedUserProfile(userDoc.data(), uid);

      // Attach real-time profile listener so granted/revoked permissions, role, farmScope, or Inactive updates take effect immediately without logout/login
      profileUnsubscribeRef.current = onSnapshot(
        userDocRef,
        (snap) => {
          if (activeAuthUidRef.current !== uid) return;
          if (!snap.exists()) {
            setUserProfile(null);
            setAssignedFarm(null);
            setAuthError('Your user profile has been removed. Please contact the Production Manager.');
            return;
          }
          void applyLoadedUserProfile(snap.data(), uid);
        },
        (snapErr) => {
          console.warn('[AUTH DEBUG] Real-time user profile listener notice:', snapErr);
        }
      );
    } catch (err: any) {
      console.warn('[AUTH DEBUG] Failed to load user profile (may be offline):', err);
      const isOffline = err?.message?.includes('offline') || err?.code === 'unavailable' || err?.message?.includes('unavailable');
      if (isOffline) {
        setAuthError('Network connection unavailable. Operating in offline mode.');
      } else {
        setAuthError('Failed to verify user authorization. Please try again.');
      }
    }
  };

  const refreshAuth = async () => {
    if (auth.currentUser) {
      await loadUserProfile(auth.currentUser.uid);
    }
    await checkFirstAdminNeeded();
    await loadSystemSettings();
  };

  useEffect(() => {
    checkFirstAdminNeeded();
    loadSystemSettings();

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        await loadUserProfile(user.uid);
      } else {
        activeAuthUidRef.current = null;
        clearProfileListener();
        setUserProfile(null);
        setAssignedFarm(null);
      }
      setLoading(false);
      checkFirstAdminNeeded();
    });

    return () => {
      clearProfileListener();
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    activeAuthUidRef.current = null;
    clearProfileListener();
    try {
      await firebaseSignOut(auth);
    } catch (e) {
      console.warn('Sign out notice:', e);
    }
    setCurrentUser(null);
    setUserProfile(null);
    setAssignedFarm(null);
    setAuthError(null);
    await checkFirstAdminNeeded();
  };

  // Safe and thorough User Account System Reset (Requirement 1, 2, 3, 17)
  // ONLY affects Users collection and current user auth session.
  // Preserves Employees, Farms, LeaveRecords, LeaveBalances, Reports, and System Settings 100% untouched.
  const executeUserSystemReset = async () => {
    try {
      clearProfileListener();
      activeAuthUidRef.current = null;
      console.log('[USER RESET] Starting authoritative user system reset...');
      // 1. Fetch all documents in the Users collection only
      const usersSnap = await getDocs(collection(db, 'Users'));
      console.log(`[USER RESET] Found ${usersSnap.size} user profile documents to delete.`);

      for (const userDoc of usersSnap.docs) {
        try {
          await deleteDoc(doc(db, 'Users', userDoc.id));
          console.log(`[USER RESET] Deleted user profile document: ${userDoc.id}`);
        } catch (delErr) {
          console.warn(`[USER RESET] Failed to delete user profile ${userDoc.id}:`, delErr);
        }
      }

      // 2. Clean up current Firebase Auth user if signed in
      if (auth.currentUser) {
        try {
          console.log(`[USER RESET] Removing current Firebase Auth account: ${auth.currentUser.uid}`);
          await deleteUser(auth.currentUser);
        } catch (authDelErr) {
          console.warn('[USER RESET] Could not delete current auth account directly, signing out:', authDelErr);
          try {
            await firebaseSignOut(auth);
          } catch {}
        }
      }

      // 3. Clear local session & state
      setCurrentUser(null);
      setUserProfile(null);
      setAssignedFarm(null);
      setAuthError(null);

      // 4. Force first admin mode to true
      setFirstAdminNeeded(true);
      await checkFirstAdminNeeded();
      console.log('[USER RESET] User account system reset complete. First Admin mode enabled.');
    } catch (err) {
      console.error('[USER RESET] Error during user system reset:', err);
      throw err;
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        loading,
        firstAdminNeeded,
        systemSettings,
        assignedFarm,
        logout,
        refreshAuth,
        authError,
        setAuthError,
        bootstrapMasterDataIfMissing,
        executeUserSystemReset,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
