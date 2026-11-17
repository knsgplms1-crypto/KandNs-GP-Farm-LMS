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
import {
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
  hasPermission,
  getAccessibleFarms,
  normalizeSelectedFarmId,
} from '../utils/permissionUtils';

import { isSystemInitialized } from '../services/authService';

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  firstAdminNeeded: boolean;
  systemSettings: WebsiteSystemSettings | null;
  assignedFarm: Farm | null;
  accessibleFarms: Farm[];
  selectedFarmId: string;
  setSelectedFarmId: (farmId: string) => void;
  farmContextVersion: number;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  authError: string | null;
  setAuthError: (err: string | null) => void;
  bootstrapMasterDataIfMissing: () => Promise<void>;
  executeUserSystemReset: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export const useAuth = () => useContext(AuthContext);

const getSessionFarmKey = (uid: string) => `kns_active_farm_${uid}`;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [firstAdminNeeded, setFirstAdminNeeded] = useState<boolean>(false);
  const [systemSettings, setSystemSettings] = useState<WebsiteSystemSettings | null>(null);
  const [assignedFarm, setAssignedFarm] = useState<Farm | null>(null);
  const [accessibleFarms, setAccessibleFarms] = useState<Farm[]>([]);
  const [selectedFarmId, setSelectedFarmIdState] = useState<string>('');
  const [farmContextVersion, setFarmContextVersion] = useState<number>(0);
  const [authError, setAuthError] = useState<string | null>(null);

  const profileUnsubscribeRef = useRef<(() => void) | null>(null);
  const activeAuthUidRef = useRef<string | null>(null);
  const allFarmsCacheRef = useRef<Farm[]>([]);
  const lastAuthSignatureRef = useRef<string>('');
  const selectedFarmIdRef = useRef<string>('');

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

  const setSelectedFarmId = (nextCandidate: string) => {
    if (!userProfile) return;
    const normalized = normalizeSelectedFarmId(userProfile, nextCandidate);
    selectedFarmIdRef.current = normalized;
    setSelectedFarmIdState(normalized);
    setFarmContextVersion((v) => v + 1);

    try {
      const uid = userProfile.userId || userProfile.uid;
      if (uid && normalized) {
        window.sessionStorage.setItem(getSessionFarmKey(uid), normalized);
      }
    } catch {
      // ignore storage quota/availability errors
    }

    const farmsPool = allFarmsCacheRef.current;
    if (normalized && normalized !== 'ALL' && normalized !== 'ALL_ASSIGNED') {
      const found = farmsPool.find((f) => f.farmId.toLowerCase() === normalized.toLowerCase()) || null;
      setAssignedFarm(found);
    } else if (!hasAllFarmsAccess(userProfile)) {
      const assignedIds = getUserAssignedFarmIds(userProfile);
      const firstMatch = assignedIds[0]
        ? farmsPool.find((f) => f.farmId.toLowerCase() === assignedIds[0].toLowerCase()) || null
        : null;
      setAssignedFarm(firstMatch);
    } else {
      setAssignedFarm(null);
    }
  };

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

    const isPmAccount =
      profile.role === 'Production Manager' ||
      String(profile.role || '').toLowerCase().trim() === 'production manager' ||
      profile.createdBy === 'First Admin Self-Registration' ||
      (!profile.role && (
        profile.designation === 'Production Manager' ||
        String(profile.designation || '').toLowerCase().trim() === 'production manager' ||
        ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(userEmail)
      ));

    if (isPmAccount && profile.role !== 'Production Manager') {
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

    if (userStatus === 'Inactive') {
      setUserProfile(null);
      setAssignedFarm(null);
      setAccessibleFarms([]);
      setSelectedFarmIdState('');
      selectedFarmIdRef.current = '';
      setAuthError('Your account is Inactive. Please contact the Production Manager.');
      return;
    }

    // Load Farms metadata accessible to this user
    let loadedFarms: Farm[] = [];
    try {
      if (hasAllFarmsAccess(profile) || normalizedAssignedFarmIds.length > 0) {
        const farmsSnap = await getDocs(collection(db, 'Farms'));
        const allFarms = farmsSnap.docs.map((d) => {
          const fd = d.data() as Farm;
          return { ...fd, farmId: fd.farmId || d.id };
        });
        if (hasAllFarmsAccess(profile)) {
          loadedFarms = allFarms;
        } else {
          loadedFarms = normalizedAssignedFarmIds.map((fId) => {
            const matched = allFarms.find((af) => af.farmId.toLowerCase() === fId.toLowerCase());
            if (matched) return matched;
            return {
              farmId: fId,
              farmName: fId,
              farmLocation: '',
              farmStatus: 'Active' as const,
              createdBy: '',
              createdDate: '',
            };
          });
        }
      }
    } catch (farmErr) {
      console.warn('[AUTH DEBUG] Notice loading accessible farms:', farmErr);
    }

    allFarmsCacheRef.current = loadedFarms;
    const scopedFarms = getAccessibleFarms(profile, loadedFarms);
    setAccessibleFarms(scopedFarms);

    // Restore or compute valid active farm selection
    let savedCandidate = selectedFarmIdRef.current;
    if (!savedCandidate) {
      try {
        savedCandidate = window.sessionStorage.getItem(getSessionFarmKey(uid)) || '';
      } catch {
        savedCandidate = '';
      }
    }
    if (!savedCandidate && !hasAllFarmsAccess(profile) && normalizedAssignedFarmIds.length > 1) {
      savedCandidate = 'ALL_ASSIGNED';
    }
    const nextSelectedFarmId = normalizeSelectedFarmId(profile, savedCandidate);
    selectedFarmIdRef.current = nextSelectedFarmId;
    setSelectedFarmIdState(nextSelectedFarmId);

    // Resolve active/primary assignedFarm metadata
    if (nextSelectedFarmId && nextSelectedFarmId !== 'ALL' && nextSelectedFarmId !== 'ALL_ASSIGNED') {
      const matched = scopedFarms.find((f) => f.farmId.toLowerCase() === nextSelectedFarmId.toLowerCase()) || null;
      setAssignedFarm(matched);
    } else if (!hasAllFarmsAccess(profile) && normalizedAssignedFarmIds.length > 0) {
      const matched = scopedFarms.find((f) => f.farmId.toLowerCase() === normalizedAssignedFarmIds[0].toLowerCase()) || null;
      setAssignedFarm(matched);
    } else {
      setAssignedFarm(null);
    }

    const nextSig = JSON.stringify({
      role: userRole,
      status: userStatus,
      farmScope: profile.farmScope,
      assignedFarmIds: normalizedAssignedFarmIds,
      permissions: profile.permissions,
      permissionVersion: profile.permissionVersion,
      selectedFarmId: nextSelectedFarmId,
    });

    setUserProfile(profile);
    setAuthError(null);

    if (lastAuthSignatureRef.current !== nextSig) {
      lastAuthSignatureRef.current = nextSig;
      setFarmContextVersion((v) => v + 1);
    }
  };

  const loadUserProfile = async (uid: string) => {
    clearProfileListener();
    activeAuthUidRef.current = uid;

    try {
      const userDocRef = doc(db, 'Users', uid);
      let userDoc = await getDoc(userDocRef);

      if (!userDoc.exists() && auth.currentUser?.email) {
        const userEmail = auth.currentUser.email.trim().toLowerCase();

        let reconcileUnavailable = false;
        try {
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch('/api/admin/reconcile-self', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (res.ok) {
            userDoc = await getDoc(userDocRef);
          } else if (res.status === 503) {
            const errBody = await res.json().catch(() => ({}));
            if (errBody?.code === 'ADMIN_CREDENTIALS_REQUIRED' || String(errBody?.error || '').includes('Admin SDK')) {
              reconcileUnavailable = true;
            }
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
              setUserProfile(null);
              setAssignedFarm(null);
              setAccessibleFarms([]);
              setAuthError(
                reconcileUnavailable
                  ? `Your profile exists under legacy document ID "${oldId}". Automatic server reconciliation is unavailable because Firebase Admin SDK credentials are not configured on the backend; please ask your Production Manager to reconcile your account in User Management.`
                  : `Your profile exists under legacy document ID "${oldId}" and must be reconciled by a Production Manager before access is granted.`
              );
              return;
            }
          } else {
            const isBootstrapPm = userEmail === 'knsgplms1@gmail.com';
            if (isBootstrapPm) {
              const defaultPmProfile = {
                userId: uid,
                uid: uid,
                fullName: auth.currentUser.displayName || 'Production Manager (knsgplms1)',
                name: auth.currentUser.displayName || 'Production Manager (knsgplms1)',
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
                permissionVersion: 2,
                createdBy: 'Bootstrap Admin Self-Registration',
                createdDate: new Date().toISOString(),
                createdAt: new Date().toISOString(),
                lastUpdated: new Date().toISOString(),
              };
              await setDoc(userDocRef, defaultPmProfile);
              userDoc = await getDoc(userDocRef);
            } else {
              const anyUsersSnap = await getDocs(query(collection(db, 'Users'), limit(1)));
              if (anyUsersSnap.empty) {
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
                  permissionVersion: 2,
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
      }

      if (!userDoc.exists()) {
        setUserProfile(null);
        setAssignedFarm(null);
        setAccessibleFarms([]);
        setAuthError(
          'Your account is authenticated, but your application profile could not be found. Please contact the Production Manager.'
        );
        return;
      }

      await applyLoadedUserProfile(userDoc.data(), uid);

      profileUnsubscribeRef.current = onSnapshot(
        userDocRef,
        (snap) => {
          if (activeAuthUidRef.current !== uid) return;
          if (!snap.exists()) {
            setUserProfile(null);
            setAssignedFarm(null);
            setAccessibleFarms([]);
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
        lastAuthSignatureRef.current = '';
        selectedFarmIdRef.current = '';
        setUserProfile(null);
        setAssignedFarm(null);
        setAccessibleFarms([]);
        setSelectedFarmIdState('');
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
    lastAuthSignatureRef.current = '';
    selectedFarmIdRef.current = '';
    try {
      await firebaseSignOut(auth);
    } catch (e) {
      console.warn('Sign out notice:', e);
    }
    setCurrentUser(null);
    setUserProfile(null);
    setAssignedFarm(null);
    setAccessibleFarms([]);
    setSelectedFarmIdState('');
    setAuthError(null);
    await checkFirstAdminNeeded();
  };

  const executeUserSystemReset = async () => {
    try {
      clearProfileListener();
      activeAuthUidRef.current = null;
      const usersSnap = await getDocs(collection(db, 'Users'));

      for (const userDoc of usersSnap.docs) {
        try {
          await deleteDoc(doc(db, 'Users', userDoc.id));
        } catch (delErr) {
          console.warn(`[USER RESET] Failed to delete user profile ${userDoc.id}:`, delErr);
        }
      }

      if (auth.currentUser) {
        try {
          await deleteUser(auth.currentUser);
        } catch {
          try {
            await firebaseSignOut(auth);
          } catch {}
        }
      }

      setCurrentUser(null);
      setUserProfile(null);
      setAssignedFarm(null);
      setAccessibleFarms([]);
      setSelectedFarmIdState('');
      setAuthError(null);

      setFirstAdminNeeded(true);
      await checkFirstAdminNeeded();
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
        accessibleFarms,
        selectedFarmId,
        setSelectedFarmId,
        farmContextVersion,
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
