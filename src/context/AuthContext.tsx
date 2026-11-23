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
  isExplicitAllFarmsToken,
} from '../utils/permissionUtils';
import { resolveCanonicalFarmId, resolveCanonicalFarmList } from '../utils/farmQueryUtils';
import { clearDashboardCache } from '../utils/dashboardCache';
import { parseApiJsonResponse } from '../utils/apiResponse';

import {
  isSystemInitialized,
  checkAuthoritativeUserExistence,
  UserExistenceState,
  UserExistenceCheckResult,
} from '../services/authService';

let masterFarmsCache: Farm[] | null = null;
let masterFarmsPromise: Promise<Farm[]> | null = null;

export function invalidateAuthFarmsCache(): void {
  masterFarmsCache = null;
  masterFarmsPromise = null;
}

function buildCanonicalProfileSig(raw: any): string {
  if (!raw || typeof raw !== 'object') return 'null';
  const sortObj = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(sortObj);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        const v = (val as Record<string, unknown>)[k];
        if (v !== undefined) out[k] = sortObj(v);
      }
      return out;
    }
    return val;
  };
  return JSON.stringify(sortObj(raw));
}

async function getMasterFarmsCached(): Promise<Farm[]> {
  if (masterFarmsCache) {
    return masterFarmsCache;
  }
  if (masterFarmsPromise) {
    return masterFarmsPromise;
  }
  masterFarmsPromise = getDocs(collection(db, 'Farms'))
    .then((farmsSnap) => {
      const parsed = farmsSnap.docs.map((d) => {
        const fd = d.data() as Farm;
        return { ...fd, farmId: fd.farmId || d.id };
      });
      masterFarmsCache = parsed;
      return parsed;
    })
    .finally(() => {
      masterFarmsPromise = null;
    });
  return masterFarmsPromise;
}

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  firstAdminNeeded: boolean;
  setupDetectionState: UserExistenceState;
  setupDetectionError: string | null;
  recheckSetupState: () => Promise<UserExistenceCheckResult>;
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
  const [setupDetectionState, setSetupDetectionState] = useState<UserExistenceState>('LOADING');
  const [setupDetectionError, setSetupDetectionError] = useState<string | null>(null);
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
  const lastProcessedRawProfileSigRef = useRef<string>('');
  const systemInitResolvedTrueRef = useRef<boolean>(false);
  const settingsLoadPromiseRef = useRef<Promise<void> | null>(null);
  const selectedFarmIdRef = useRef<string>('');
  const prevScopeSignatureRef = useRef<{ uid: string; hasAll: boolean; assignedKey: string } | null>(null);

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

  const loadSystemMetadataOnce = async (forceRefresh: boolean = false) => {
    if (settingsLoadPromiseRef.current && !forceRefresh) {
      return settingsLoadPromiseRef.current;
    }

    const run = async () => {
      try {
        const settingsDoc = await getDoc(doc(db, 'WebsiteSystemSettings', 'main'));
        if (settingsDoc.exists()) {
          const data = settingsDoc.data() as WebsiteSystemSettings & { isInitialized?: boolean };
          setSystemSettings(data);
          if (data.isInitialized === true) {
            systemInitResolvedTrueRef.current = true;
            setSetupDetectionState('USERS_EXIST');
            setSetupDetectionError(null);
            setFirstAdminNeeded(false);
            return;
          }
        } else {
          setSystemSettings(INITIAL_SYSTEM_SETTINGS);
        }

        const res = await checkAuthoritativeUserExistence({ skipCache: forceRefresh });
        setSetupDetectionState(res.state);
        setSetupDetectionError(res.error || null);

        if (res.state === 'NO_USERS_CONFIRMED') {
          setFirstAdminNeeded(true);
        } else {
          setFirstAdminNeeded(false);
          if (res.state === 'USERS_EXIST') {
            systemInitResolvedTrueRef.current = true;
          }
        }
      } catch (err: any) {
        console.warn('Notice loading system settings and initialization status:', err);
        setSystemSettings((prev) => prev || INITIAL_SYSTEM_SETTINGS);
        setSetupDetectionState('ERROR');
        setSetupDetectionError(err?.message || 'Temporary service error');
        setFirstAdminNeeded(false);
      } finally {
        settingsLoadPromiseRef.current = null;
      }
    };

    const promise = run();
    settingsLoadPromiseRef.current = promise;
    return promise;
  };

  const recheckSetupState = async (): Promise<UserExistenceCheckResult> => {
    setSetupDetectionState('LOADING');
    setSetupDetectionError(null);
    try {
      const res = await checkAuthoritativeUserExistence({ skipCache: true });
      setSetupDetectionState(res.state);
      setSetupDetectionError(res.error || null);
      if (res.state === 'NO_USERS_CONFIRMED') {
        setFirstAdminNeeded(true);
      } else {
        setFirstAdminNeeded(false);
        if (res.state === 'USERS_EXIST') {
          systemInitResolvedTrueRef.current = true;
        }
      }
      return res;
    } catch (err: any) {
      const errRes: UserExistenceCheckResult = {
        state: 'ERROR',
        hasUsers: false,
        error: err?.message || 'Failed to verify system status with Firebase.',
      };
      setSetupDetectionState('ERROR');
      setSetupDetectionError(errRes.error || null);
      setFirstAdminNeeded(false);
      return errRes;
    }
  };

  const checkFirstAdminNeeded = async () => {
    if (systemInitResolvedTrueRef.current) {
      setSetupDetectionState('USERS_EXIST');
      setSetupDetectionError(null);
      setFirstAdminNeeded(false);
      return false;
    }
    const res = await recheckSetupState();
    return res.state === 'NO_USERS_CONFIRMED';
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

    const normalizedRole = String(profile.role || '').trim().toLowerCase();
    const isPmAccount =
      profile.role === 'Production Manager' ||
      normalizedRole === 'production manager' ||
      profile.createdBy === 'First Admin Self-Registration' ||
      profile.createdBy === 'Bootstrap Admin Self-Registration' ||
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
          farmScope: 'ALL',
          assignedFarmId: '',
          assignedFarmIds: [],
          farmId: '',
          farmName: 'Company-wide (All Farms)',
          accountStatus: profile.accountStatus || profile.status || 'Active',
          status: profile.status || profile.accountStatus || 'Active',
          lastUpdated: new Date().toISOString(),
        }, { merge: true });
      } catch (updErr) {
        console.warn('[AUTH DEBUG] Notice persisting Production Manager role:', updErr);
      }
    }

    const isGeneralAccount =
      !isPmAccount &&
      (profile.role === 'General User' || normalizedRole === 'general user');

    if (!isPmAccount && !isGeneralAccount) {
      setUserProfile(null);
      setAssignedFarm(null);
      setAccessibleFarms([]);
      setSelectedFarmIdState('');
      selectedFarmIdRef.current = '';
      prevScopeSignatureRef.current = null;
      allFarmsCacheRef.current = [];
      setAuthError('Unauthorized: Your account does not have an authorized system role. Please contact your system administrator.');
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore signout notice
      }
      return;
    }

    const userStatus = profile.accountStatus || profile.status || 'Active';
    if (userStatus === 'Inactive') {
      setUserProfile(null);
      setAssignedFarm(null);
      setAccessibleFarms([]);
      setSelectedFarmIdState('');
      selectedFarmIdRef.current = '';
      prevScopeSignatureRef.current = null;
      allFarmsCacheRef.current = [];
      setAuthError('Your account is Inactive. Please contact the Production Manager.');
      try {
        await firebaseSignOut(auth);
      } catch {
        // ignore signout notice
      }
      return;
    }

    // Load Farms metadata (reuses session cache across profile updates; invalidated on farm edits or logout)
    let allFarms: Farm[] = [];
    try {
      allFarms = await getMasterFarmsCached();
    } catch (farmErr) {
      console.warn('[AUTH DEBUG] Notice loading accessible farms:', farmErr);
    }

    if (isPmAccount) {
      profile.role = 'Production Manager';
      profile.farmScope = 'ALL';
      profile.assignedFarmId = '';
      profile.assignedFarmIds = [];
      profile.farmId = '';
      profile.farmName = 'Company-wide (All Farms)';
      allFarmsCacheRef.current = allFarms;
      setAccessibleFarms(allFarms);
    } else {
      profile.role = 'General User';
      profile.designation = profile.designation || 'General User';
      profile.farmScope = 'SELECTED';

      const rawAssigned = getUserAssignedFarmIds(profile);
      const canonicalAssigned = resolveCanonicalFarmList(rawAssigned, allFarms);
      profile.assignedFarmIds = canonicalAssigned;
      profile.assignedFarmId = canonicalAssigned[0] || '';
      profile.farmId = canonicalAssigned[0] || '';
      profile.farmName = canonicalAssigned.join(', ');

      const userFarms = getAccessibleFarms(profile, allFarms);
      allFarmsCacheRef.current = userFarms;
      setAccessibleFarms(userFarms);
    }

    const nextAssignedKey = isPmAccount
      ? 'all'
      : (profile.assignedFarmIds || []).map((id: string) => id.toLowerCase()).sort().join(',');

    const prevScope = prevScopeSignatureRef.current;
    const scopeChanged = Boolean(
      prevScope && (prevScope.uid !== uid || prevScope.hasAll !== isPmAccount || prevScope.assignedKey !== nextAssignedKey)
    );

    // Active farm selection in header dropdown
    let savedCandidate = scopeChanged ? '' : selectedFarmIdRef.current;
    if (!savedCandidate && !scopeChanged) {
      try {
        savedCandidate = window.sessionStorage.getItem(getSessionFarmKey(uid)) || '';
      } catch {
        savedCandidate = '';
      }
    }

    if (savedCandidate && !isExplicitAllFarmsToken(savedCandidate) && savedCandidate.toUpperCase() !== 'ALL_ASSIGNED') {
      savedCandidate = resolveCanonicalFarmId(savedCandidate, isPmAccount ? allFarms : allFarmsCacheRef.current);
    }

    const nextSelectedFarmId = normalizeSelectedFarmId(profile, savedCandidate);
    selectedFarmIdRef.current = nextSelectedFarmId;
    setSelectedFarmIdState(nextSelectedFarmId);
    prevScopeSignatureRef.current = {
      uid,
      hasAll: isPmAccount,
      assignedKey: nextAssignedKey,
    };

    const scopedFarmsPool = allFarmsCacheRef.current;
    if (nextSelectedFarmId && nextSelectedFarmId !== 'ALL' && nextSelectedFarmId !== 'ALL_ASSIGNED') {
      const matched = scopedFarmsPool.find((f) => f.farmId.toLowerCase() === nextSelectedFarmId.toLowerCase()) || null;
      setAssignedFarm(matched);
    } else if (!isPmAccount && scopedFarmsPool.length === 1) {
      setAssignedFarm(scopedFarmsPool[0]);
    } else {
      setAssignedFarm(null);
    }

    const nextSig = JSON.stringify({
      role: profile.role,
      status: userStatus,
      selectedFarmId: nextSelectedFarmId,
      assignedKey: nextAssignedKey,
      permissions: profile.permissions || null,
    });

    setUserProfile(profile);
    setAuthError(null);

    if (lastAuthSignatureRef.current !== nextSig) {
      lastAuthSignatureRef.current = nextSig;
      setFarmContextVersion((v) => v + 1);
    }
  };

  const loadUserProfile = async (uid: string) => {
    if (activeAuthUidRef.current && activeAuthUidRef.current !== uid) {
      clearDashboardCache();
      invalidateAuthFarmsCache();
    }
    clearProfileListener();
    lastProcessedRawProfileSigRef.current = '';
    activeAuthUidRef.current = uid;

    try {
      const userDocRef = doc(db, 'Users', uid);
      let userDoc = await getDoc(userDocRef);

      if (!userDoc.exists() && auth.currentUser?.email) {
        const userEmail = auth.currentUser.email.trim().toLowerCase();

        try {
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch('/api/admin/reconcile-self', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
          const reconcileData = await parseApiJsonResponse(res, 'Self-reconciliation failed');
          if (reconcileData.success) {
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

            const isGeneralRole =
              !isPmRole &&
              (oldData.role === 'General User' ||
                String(oldData.role || '').toLowerCase().trim() === 'general user');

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
            } else if (isGeneralRole) {
              // Preserve legacy General User authorization record cleanly without altering permissions or farms
              const legacyAssigned = getUserAssignedFarmIds(oldData as UserProfile);
              const migratedProfile = {
                ...oldData,
                userId: uid,
                uid: uid,
                role: 'General User',
                farmScope: 'SELECTED',
                assignedFarmIds: legacyAssigned,
                assignedFarmId: legacyAssigned[0] || '',
                farmId: legacyAssigned[0] || '',
                lastUpdated: new Date().toISOString(),
              };
              await applyLoadedUserProfile(migratedProfile, uid);
              return;
            } else {
              setUserProfile(null);
              setAssignedFarm(null);
              setAccessibleFarms([]);
              setAuthError('Unauthorized: Your account role is invalid or unrecognized. Please contact your system administrator.');
              try {
                await firebaseSignOut(auth);
              } catch {
                // ignore
              }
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
          'Your account is authenticated, but no authorized application profile exists for it. Please contact the Production Manager.'
        );
        try {
          await firebaseSignOut(auth);
        } catch {
          // ignore
        }
        return;
      }

      const initialData = userDoc.data();
      lastProcessedRawProfileSigRef.current = buildCanonicalProfileSig(initialData);
      await applyLoadedUserProfile(initialData, uid);

      profileUnsubscribeRef.current = onSnapshot(
        userDocRef,
        (snap) => {
          if (activeAuthUidRef.current !== uid) return;
          if (!snap.exists()) {
            lastProcessedRawProfileSigRef.current = '';
            clearDashboardCache();
            setUserProfile(null);
            setAssignedFarm(null);
            setAccessibleFarms([]);
            setAuthError('Your user profile has been removed. Please contact the Production Manager.');
            return;
          }
          const nextData = snap.data();
          const nextRawSig = buildCanonicalProfileSig(nextData);
          if (nextRawSig === lastProcessedRawProfileSigRef.current) {
            return;
          }
          lastProcessedRawProfileSigRef.current = nextRawSig;
          void applyLoadedUserProfile(nextData, uid);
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
    invalidateAuthFarmsCache();
    lastProcessedRawProfileSigRef.current = '';
    if (auth.currentUser) {
      await loadUserProfile(auth.currentUser.uid);
    }
    await loadSystemMetadataOnce(true);
  };

  useEffect(() => {
    void loadSystemMetadataOnce();

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        if (activeAuthUidRef.current === user.uid && profileUnsubscribeRef.current) {
          setLoading(false);
          return;
        }
        await loadUserProfile(user.uid);
      } else {
        activeAuthUidRef.current = null;
        clearProfileListener();
        clearDashboardCache();
        invalidateAuthFarmsCache();
        lastProcessedRawProfileSigRef.current = '';
        lastAuthSignatureRef.current = '';
        selectedFarmIdRef.current = '';
        prevScopeSignatureRef.current = null;
        allFarmsCacheRef.current = [];
        setUserProfile(null);
        setAssignedFarm(null);
        setAccessibleFarms([]);
        setSelectedFarmIdState('');
      }
      setLoading(false);
      if (!systemInitResolvedTrueRef.current) {
        void checkFirstAdminNeeded();
      }
    });

    const handleOnline = () => {
      console.log('[AUTH] Internet reconnection detected. Rechecking Firebase user existence...');
      void recheckSetupState();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      clearProfileListener();
      unsubscribe();
    };
  }, []);

  const logout = async () => {
    activeAuthUidRef.current = null;
    clearProfileListener();
    clearDashboardCache();
    invalidateAuthFarmsCache();
    lastProcessedRawProfileSigRef.current = '';
    lastAuthSignatureRef.current = '';
    selectedFarmIdRef.current = '';
    prevScopeSignatureRef.current = null;
    allFarmsCacheRef.current = [];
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
      systemInitResolvedTrueRef.current = false;
      const usersSnap = await getDocs(collection(db, 'Users'));

      for (const userDoc of usersSnap.docs) {
        try {
          await deleteDoc(doc(db, 'Users', userDoc.id));
        } catch (delErr) {
          console.warn(`[USER RESET] Failed to delete user profile ${userDoc.id}:`, delErr);
        }
      }

      try {
        await setDoc(
          doc(db, 'WebsiteSystemSettings', 'main'),
          { isInitialized: false, initializedAt: null },
          { merge: true }
        );
      } catch (settingsResetErr) {
        console.warn('[USER RESET] Notice resetting system settings:', settingsResetErr);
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

      await recheckSetupState();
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
        setupDetectionState,
        setupDetectionError,
        recheckSetupState,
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
