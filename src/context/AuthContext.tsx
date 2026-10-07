import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signOut as firebaseSignOut, deleteUser } from 'firebase/auth';
import { doc, getDoc, collection, getDocs, limit, query, where, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { UserProfile, WebsiteSystemSettings, Farm, SystemRole } from '../types';
import {
  AUTHORITATIVE_DESIGNATIONS,
  AUTHORITATIVE_LEAVE_TYPES,
  INITIAL_SYSTEM_SETTINGS,
  MONTHLY_OFF_LEAVE_TYPE_ID,
  PROTECTED_MONTHLY_OFF_DEFINITION,
} from '../constants';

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
      // 1. Settings
      const settingsRef = doc(db, 'WebsiteSystemSettings', 'main');
      const settingsDoc = await getDoc(settingsRef);
      if (!settingsDoc.exists()) {
        await setDoc(settingsRef, {
          ...INITIAL_SYSTEM_SETTINGS,
          lastUpdated: new Date().toISOString(),
        });
      }

      // 2. Designations - verify 28 authoritative designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      if (desigSnap.empty) {
        for (let i = 0; i < AUTHORITATIVE_DESIGNATIONS.length; i++) {
          const name = AUTHORITATIVE_DESIGNATIONS[i];
          const desigId = `DESIG-${String(i + 1).padStart(3, '0')}`;
          await setDoc(doc(db, 'Designations', desigId), {
            designationId: desigId,
            designationName: name,
            status: 'Active',
            createdDate: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          });
        }
      }

      // 3. Leave Types - verify 34 authoritative leave types
      const leaveTypeSnap = await getDocs(collection(db, 'LeaveTypes'));
      if (leaveTypeSnap.empty) {
        for (let i = 0; i < AUTHORITATIVE_LEAVE_TYPES.length; i++) {
          const def = AUTHORITATIVE_LEAVE_TYPES[i];
          const ltId = `LT-${String(i + 1).padStart(3, '0')}`;
          await setDoc(doc(db, 'LeaveTypes', ltId), {
            leaveTypeId: ltId,
            leaveTypeName: def.name,
            leaveCode: def.name,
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
            createdBy: 'System Setup',
            createdDate: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          });
        }
      } else {
        // Safe migration for existing LeaveTypes:
        // Ensure maximumQuota is defined on every LeaveType record without touching any employee quotas.
        // Migrate defaultQuota value to maximumQuota where intended to represent the maximum limit.
        for (const d of leaveTypeSnap.docs) {
          const ltData = d.data();
          if (ltData.maximumQuota === undefined || ltData.maximumQuota === null) {
            let maxQ = 0;
            if (ltData.quotaType === 'Unlimited') {
              maxQ = 0;
            } else if (ltData.leaveTypeName === 'AL') {
              maxQ = 37;
            } else if (ltData.leaveTypeName === 'CL') {
              maxQ = 10;
            } else if (ltData.leaveTypeName === 'SL') {
              maxQ = 8;
            } else if (
              ltData.category === 'Monthly Off Leaves' ||
              ltData.category === 'Gazetted Leaves' ||
              ltData.category === 'Islamic Holidays' ||
              ltData.category === 'Eid Leaves'
            ) {
              maxQ = 1;
            } else {
              maxQ = Number(ltData.maxAllowedPerRequest ?? ltData.defaultQuota ?? ltData.totalQuota ?? 0);
            }
            await updateDoc(d.ref, {
              maximumQuota: maxQ,
              totalQuota: maxQ,
              lastUpdated: new Date().toISOString(),
            });
          }

          // Migrate existing Eid Leave category to Islamic Holidays while preserving ID and all other data
          const rawCat = ltData.category as string;
          const isEidRelated =
            rawCat === 'Eid Leaves' ||
            rawCat === 'Eid Leave' ||
            (ltData.leaveTypeName && String(ltData.leaveTypeName).toLowerCase().includes('eid'));

          if (rawCat === 'Eid Leaves' || rawCat === 'Eid Leave' || (isEidRelated && rawCat !== 'Islamic Holidays')) {
            await updateDoc(d.ref, {
              category: 'Islamic Holidays',
              lastUpdated: new Date().toISOString(),
            });
          }
        }
      }

      // 3b. Ensure Protected System-Managed Unified Monthly Off exists
      try {
        const moDocRef = doc(db, 'LeaveTypes', MONTHLY_OFF_LEAVE_TYPE_ID);
        const moDoc = await getDoc(moDocRef);
        if (!moDoc.exists()) {
          await setDoc(moDocRef, {
            ...PROTECTED_MONTHLY_OFF_DEFINITION,
            createdDate: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          });
        } else {
          const moData = moDoc.data();
          if (!moData.isProtected || moData.accrualType !== 'MonthlyRecurring') {
            await updateDoc(moDocRef, {
              isProtected: true,
              accrualType: 'MonthlyRecurring',
              lastUpdated: new Date().toISOString(),
            });
          }
        }
      } catch (moErr) {
        console.warn('Notice: Non-blocking Monthly Off init check:', moErr);
      }

      // 4. Default Farms if empty (GP Farm 01, GP Farm 02)
      const farmSnap = await getDocs(collection(db, 'Farms'));
      if (farmSnap.empty) {
        const defaultFarms = [
          { farmId: 'GP-01', farmName: "K&N's GP Farm 01", farmLocation: 'Chakri Road, Rawalpindi', farmStatus: 'Active' },
          { farmId: 'GP-02', farmName: "K&N's GP Farm 02", farmLocation: 'Fateh Jang Road, Attock', farmStatus: 'Active' },
          { farmId: 'GP-03', farmName: "K&N's GP Farm 03", farmLocation: 'Mandra, Gujar Khan', farmStatus: 'Active' },
        ];
        for (const f of defaultFarms) {
          await setDoc(doc(db, 'Farms', f.farmId), {
            ...f,
            createdBy: 'System Setup',
            createdDate: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          });
        }
      }
    } catch (e) {
      console.warn('Auto-bootstrap notice:', e);
    }
  };

  const loadUserProfile = async (uid: string) => {
    try {
      // Dev logging per Requirement 17
      console.log(`[AUTH DEBUG] AUTH UID: ${uid}`);
      console.log(`[AUTH DEBUG] AUTH EMAIL: ${auth.currentUser?.email || 'N/A'}`);
      console.log(`[AUTH DEBUG] PROFILE PATH: Users/${uid}`);

      const userDocRef = doc(db, 'Users', uid);
      let userDoc = await getDoc(userDocRef);

      // Safe migration/repair mechanism for existing users
      if (!userDoc.exists() && auth.currentUser?.email) {
        const userEmail = auth.currentUser.email.trim().toLowerCase();
        console.log(`[AUTH DEBUG] Profile Users/${uid} missing. Checking for legacy profile by email: ${userEmail}...`);

        let q = query(collection(db, 'Users'), where('email', '==', userEmail), limit(1));
        let snap = await getDocs(q);

        if (snap.empty) {
          q = query(collection(db, 'Users'), where('recoveryEmail', '==', userEmail), limit(1));
          snap = await getDocs(q);
        }

        if (snap.empty) {
          // If no document matches email, check if a Production Manager profile exists in Users collection
          q = query(collection(db, 'Users'), where('role', '==', 'Production Manager'), limit(1));
          snap = await getDocs(q);
        }

        if (!snap.empty) {
          const oldDoc = snap.docs[0];
          const oldId = oldDoc.id;
          const oldData = oldDoc.data();

          console.log(`[AUTH DEBUG] Profile found with ID: ${oldId}. Repairing/migrating to UID document...`);

          const isPmRole =
            oldData.role === 'Production Manager' ||
            oldData.designation === 'Production Manager' ||
            String(oldData.role || '').toLowerCase().trim() === 'production manager' ||
            String(oldData.designation || '').toLowerCase().trim() === 'production manager' ||
            ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(userEmail);

          const migratedProfile = {
            ...oldData,
            userId: uid,
            uid: uid,
            fullName: oldData.fullName || oldData.name || 'Sajjad Ahmad',
            name: oldData.name || oldData.fullName || 'Sajjad Ahmad',
            email: oldData.email || userEmail,
            recoveryEmail: oldData.recoveryEmail || userEmail,
            role: isPmRole ? 'Production Manager' : (oldData.role || 'Office Clerk'),
            assignedFarmId: isPmRole ? '' : (oldData.assignedFarmId || oldData.farmId || ''),
            farmId: isPmRole ? '' : (oldData.farmId || oldData.assignedFarmId || ''),
            farmName: isPmRole ? 'Company-wide (All Farms)' : (oldData.farmName || ''),
            designation: isPmRole ? 'Production Manager' : (oldData.designation || oldData.role || ''),
            accountStatus: oldData.accountStatus || oldData.status || 'Active',
            status: oldData.status || oldData.accountStatus || 'Active',
            createdBy: oldData.createdBy || 'Production Manager',
            createdDate: oldData.createdDate || oldData.createdAt || new Date().toISOString(),
            createdAt: oldData.createdAt || oldData.createdDate || new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          };

          await setDoc(doc(db, 'Users', uid), migratedProfile);

          if (oldId !== uid) {
            try {
              await deleteDoc(doc(db, 'Users', oldId));
              console.log(`[AUTH DEBUG] Cleaned up legacy manual profile document: ${oldId}`);
            } catch (delErr) {
              console.warn(`[AUTH DEBUG] Non-blocking warning: Failed to delete legacy profile ${oldId}:`, delErr);
            }
          }

          userDoc = await getDoc(userDocRef);
        } else {
          // If no user profile exists in Firestore at all, auto-bootstrap the initial Production Manager profile
          console.log(`[AUTH DEBUG] Initializing default Production Manager profile for Users/${uid}...`);
          const defaultPmProfile = {
            userId: uid,
            uid: uid,
            fullName: auth.currentUser.displayName || 'Sajjad Ahmad',
            name: auth.currentUser.displayName || 'Sajjad Ahmad',
            email: userEmail,
            recoveryEmail: userEmail,
            role: 'Production Manager',
            assignedFarmId: '',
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
          await setDoc(doc(db, 'Users', uid), defaultPmProfile);
          userDoc = await getDoc(userDocRef);
        }
      }

      if (!userDoc.exists()) {
        console.warn(`[AUTH DEBUG] AUTHORIZATION RESULT: DENIED - Document Users/${uid} not found.`);
        setUserProfile(null);
        setAuthError(
          'Your account is authenticated, but your application profile could not be found. Please contact the Production Manager.'
        );
        return;
      }

      const profile = userDoc.data() as any;
      const userEmail = (auth.currentUser?.email || profile.email || '').trim().toLowerCase();

      // Check if this document represents the Production Manager account
      const isPmAccount =
        profile.role === 'Production Manager' ||
        profile.designation === 'Production Manager' ||
        String(profile.role || '').toLowerCase().trim() === 'production manager' ||
        String(profile.designation || '').toLowerCase().trim() === 'production manager' ||
        ['knsgplms1@gmail.com', 'sajjadahmad@lms.com'].includes(userEmail) ||
        profile.createdBy === 'First Admin Self-Registration';

      // Persist canonical "Production Manager" role into Firestore if needed
      if (isPmAccount && profile.role !== 'Production Manager') {
        console.log(`[AUTH DEBUG] Correcting role for Users/${uid} to "Production Manager"...`);
        profile.role = 'Production Manager';
        profile.designation = 'Production Manager';
        profile.assignedFarmId = '';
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
      console.log(`[AUTH DEBUG] IS PRODUCTION MANAGER: ${userRole === 'Production Manager'}`);
      console.log(`[AUTH DEBUG] AUTHORIZATION RESULT: ${userStatus === 'Inactive' ? 'DENIED (Inactive)' : 'SUCCESS'}`);

      // Requirement 11 / 28: Reject access if account status is Inactive
      if (userStatus === 'Inactive') {
        setUserProfile(null);
        setAuthError('Your account is Inactive. Please contact the Production Manager.');
        return;
      }

      setUserProfile(profile);
      setAuthError(null);

      // If user has an assigned farm, fetch farm details
      if (userFarmId) {
        try {
          const farmDoc = await getDoc(doc(db, 'Farms', userFarmId));
          if (farmDoc.exists()) {
            setAssignedFarm(farmDoc.data() as Farm);
          }
        } catch {
          // Keep farm ID without metadata if read error
        }
      }
    } catch (err: any) {
      console.error('[AUTH DEBUG] Failed to load user profile:', err);
      setAuthError('Failed to verify user authorization. Please try again.');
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
        setUserProfile(null);
        setAssignedFarm(null);
      }
      setLoading(false);
      // Recheck first admin needed after auth transition
      checkFirstAdminNeeded();
    });

    return () => unsubscribe();
  }, []);

  const logout = async () => {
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
