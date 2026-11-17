import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  hasSubModulePermission,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  queryByFarmScopeWithTransfers,
} from '../utils/farmQueryUtils';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  CarryForwardRecord,
  LeaveRecord,
  Farm,
  Designation,
} from '../types';
import {
  LayoutDashboard,
  Users,
  Coins,
  ArrowRight,
  Calendar,
  Loader2,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  X,
} from 'lucide-react';
import { INITIAL_DEFAULT_FINANCIAL_YEARS } from './quota/quotaUtils';
import { reconcileEmployeeQuotasList } from '../utils/leaveCalculations';
import { withExponentialBackoff } from '../utils/firestoreUtils';
import { QuotaDashboardTab } from './quota/QuotaDashboardTab';
import { EmployeeQuotaSetupTab } from './quota/EmployeeQuotaSetupTab';
import { CarryForwardTab } from './quota/CarryForwardTab';
import { FinancialYearTab } from './quota/FinancialYearTab';

// In-memory module cache for static master collections within active session, scoped by user identity & farm scope
interface StaticMasterDataCache {
  userKey: string;
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  cachedAt: number;
}
let staticMasterCache: StaticMasterDataCache | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export const QuotaManagement: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const effectiveAllFarms = effectiveScope === 'ALL';
  const userFarmId = effectiveScope === 'ALL' ? '' : (effectiveScope[0] || '');
  const userName = userProfile?.fullName || 'System User';
  const currentUserKey = userProfile
    ? `${userProfile.userId || userProfile.uid || ''}_${userProfile.role}_${userProfile.farmScope || ''}_${selectedFarmId}_${userProfile.permissionVersion || 2}_${farmContextVersion}`
    : 'anon';

  const canViewDashboard = hasSubModulePermission(userProfile, 'quotas', 'quota_dashboard', 'view');
  const canViewSetup = hasSubModulePermission(userProfile, 'quotas', 'employee_quota_setup', 'view');
  const canSetupQuota = hasSubModulePermission(userProfile, 'quotas', 'employee_quota_setup', 'setup');
  const canAdjustQuota = hasSubModulePermission(userProfile, 'quotas', 'employee_quota_setup', 'adjust');
  const canViewCarryForward = hasSubModulePermission(userProfile, 'quotas', 'carry_forward', 'view');
  const canCarryForward = hasSubModulePermission(userProfile, 'quotas', 'carry_forward', 'carry_forward');
  const canViewFY = hasSubModulePermission(userProfile, 'quotas', 'financial_years', 'view');
  const canManageFY = hasSubModulePermission(userProfile, 'quotas', 'financial_years', 'manage_fy');
  const canAccessAnyQuotaTab =
    canViewDashboard ||
    canViewSetup ||
    canSetupQuota ||
    canAdjustQuota ||
    canViewCarryForward ||
    canCarryForward ||
    canViewFY ||
    canManageFY;

  // EXACT 4 Modules in exact order
  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'setup' | 'carry_forward' | 'fy'
  >('dashboard');

  // Navigation Filter Context
  const [navTargetFilter, setNavTargetFilter] = useState<any>(null);

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [quotas, setQuotas] = useState<EmployeeQuota[]>([]);
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);
  const [carryForwardRecords, setCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [selectedFYId, setSelectedFYId] = useState<string>('');

  // Independent Granular Loading States
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Controlled Orphaned Quota Data Cleanup State
  const [cleanupResult, setCleanupResult] = useState<{
    eqDeleted: number;
    eqsDeleted: number;
    qaDeleted: number;
    cfDeleted: number;
    lbDeleted: number;
    success: boolean;
    hasRun: boolean;
  } | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);

  // Targeted State Updates — Update only affected entities without unmounting or full reload
  const handleUpdateEmployeeQuota = (setupData: EmployeeQuotaSetup, updatedQuotas: EmployeeQuota[]) => {
    setQuotaSetups((prev) => {
      const idx = prev.findIndex((s) => s.id === setupData.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = setupData;
        return next;
      }
      return [...prev, setupData];
    });

    setQuotas((prev) => {
      const map = new Map(prev.map((q) => [q.id, q]));
      for (const uq of updatedQuotas) {
        map.set(uq.id, uq);
      }
      return Array.from(map.values());
    });
  };

  const handleUpdateCarryForward = (
    newCFRecords: CarryForwardRecord[],
    updatedTargetQuotas: EmployeeQuota[],
    updatedTargetSetup?: EmployeeQuotaSetup | null
  ) => {
    setCarryForwardRecords((prev) => {
      const map = new Map(prev.map((r) => [r.id, r]));
      for (const r of newCFRecords) {
        map.set(r.id, r);
      }
      return Array.from(map.values());
    });

    setQuotas((prev) => {
      const map = new Map(prev.map((q) => [q.id, q]));
      for (const tq of updatedTargetQuotas) {
        map.set(tq.id, tq);
      }
      return Array.from(map.values());
    });

    if (updatedTargetSetup) {
      setQuotaSetups((prev) => {
        const idx = prev.findIndex((s) => s.id === updatedTargetSetup.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = updatedTargetSetup;
          return next;
        }
        return [...prev, updatedTargetSetup];
      });
    }
  };

  const handleUpdateFinancialYears = (updatedFYList: FinancialYear[], newSelectedFYId?: string) => {
    setFinancialYears(updatedFYList);
    if (newSelectedFYId) {
      setSelectedFYId(newSelectedFYId);
    }
  };

  const handleDeleteFinancialYear = (deletedFYId: string) => {
    setFinancialYears((prev) => {
      const filtered = prev.filter((f) => f.id !== deletedFYId);
      if (selectedFYId === deletedFYId) {
        const current = filtered.find((f) => f.status === 'Current') || filtered[0];
        if (current) setSelectedFYId(current.id);
      }
      return filtered;
    });
  };

  const handleResetEmployeeQuota = (
    employeeId: string,
    fyId: string,
    resetQuotasList: EmployeeQuota[],
    resetSetup: EmployeeQuotaSetup
  ) => {
    setQuotaSetups((prev) => {
      const idx = prev.findIndex((s) => s.id === resetSetup.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = resetSetup;
        return next;
      }
      return [...prev, resetSetup];
    });

    setQuotas((prev) => {
      const map = new Map(prev.map((q) => [q.id, q]));
      for (const rq of resetQuotasList) {
        map.set(rq.id, rq);
      }
      return Array.from(map.values());
    });
  };

  // Controlled, On-Demand Orphaned Cleanup (Isolated from normal initialization)
  const runOrphanedCleanup = async () => {
    if (!isPM || cleaningUp) return;
    setCleaningUp(true);
    try {
      // 1. Fetch employee documents to derive authoritative set of existing employee IDs
      const empSnap = await getDocs(collection(db, 'Employees'));
      const existingEmployeeIds = new Set<string>();
      empSnap.docs.forEach((d) => {
        existingEmployeeIds.add(d.id.trim());
        const data = d.data();
        if (data && typeof data.employeeId === 'string') {
          existingEmployeeIds.add(data.employeeId.trim());
        }
      });

      // 2. Fetch the 5 collections concurrently to inspect for orphaned entries
      const [eqSnap, eqsSnap, qaSnap, cfSnap, lbSnap] = await Promise.all([
        getDocs(collection(db, 'EmployeeQuotas')),
        getDocs(collection(db, 'EmployeeQuotaSetups')),
        getDocs(collection(db, 'QuotaAdjustments')),
        getDocs(collection(db, 'CarryForwardRecords')),
        getDocs(collection(db, 'LeaveBalances')),
      ]);

      let eqDeleted = 0;
      let eqsDeleted = 0;
      let qaDeleted = 0;
      let cfDeleted = 0;
      let lbDeleted = 0;

      let batch = writeBatch(db);
      let batchCount = 0;

      const deleteRef = async (docRef: any) => {
        batch.delete(docRef);
        batchCount++;
        if (batchCount >= 200) {
          await batch.commit();
          batch = writeBatch(db);
          batchCount = 0;
        }
      };

      // Check EmployeeQuotas
      for (const d of eqSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          eqDeleted++;
        }
      }

      // Check EmployeeQuotaSetups
      for (const d of eqsSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          eqsDeleted++;
        }
      }

      // Check QuotaAdjustments
      for (const d of qaSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          qaDeleted++;
        }
      }

      // Check CarryForwardRecords
      for (const d of cfSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          cfDeleted++;
        }
      }

      // Check LeaveBalances
      for (const d of lbSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          lbDeleted++;
        }
      }

      if (batchCount > 0) {
        await batch.commit();
      }

      setCleanupResult({
        eqDeleted,
        eqsDeleted,
        qaDeleted,
        cfDeleted,
        lbDeleted,
        success: true,
        hasRun: true,
      });

      // If any records were deleted, perform silent background refresh without unmounting
      if (eqDeleted > 0 || eqsDeleted > 0 || qaDeleted > 0 || cfDeleted > 0 || lbDeleted > 0) {
        await loadMasterData(true, true);
      }
    } catch (err) {
      console.error('Error during orphaned quota cleanup:', err);
      setCleanupResult({
        eqDeleted: 0,
        eqsDeleted: 0,
        qaDeleted: 0,
        cfDeleted: 0,
        lbDeleted: 0,
        success: false,
        hasRun: true,
      });
    } finally {
      setCleaningUp(false);
    }
  };

  // Optimized, Parallelized Master Data Fetcher with Safe In-Memory Caching
  const loadMasterData = async (isSilent = false, forceBypassCache = false) => {
    if (!canAccessAnyQuotaTab) {
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (!isSilent && financialYears.length === 0 && employees.length === 0) {
      setIsInitialLoading(true);
    } else {
      setIsRefreshing(true);
    }

    try {
      const needsOperationalQuotaData =
        canViewDashboard ||
        canViewSetup ||
        canSetupQuota ||
        canAdjustQuota ||
        canViewCarryForward ||
        canCarryForward;

      // Financial-Year-only access: avoid unauthorized Employees / Quota / LeaveRecords queries
      if (!needsOperationalQuotaData) {
        const [farmSnap, fySnap] = await Promise.all([
          getDocs(collection(db, 'Farms')),
          getDocs(collection(db, 'FinancialYears')),
        ]);

        const farmList = farmSnap.docs.map((d) => d.data() as Farm);
        setFarms(
          filterByActiveFarmScope(
            getAccessibleFarms(userProfile, farmList),
            userProfile,
            selectedFarmId,
            (f) => f.farmId
          )
        );

        let fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
        if (fyList.length === 0) {
          if (canManageFY) {
            const batch = writeBatch(db);
            for (const defFY of INITIAL_DEFAULT_FINANCIAL_YEARS) {
              batch.set(doc(db, 'FinancialYears', defFY.id), defFY);
            }
            await withExponentialBackoff(() => batch.commit());
          }
          fyList = [...INITIAL_DEFAULT_FINANCIAL_YEARS];
        }
        setFinancialYears(fyList);
        const currentFY = fyList.find((f) => f.status === 'Current') || fyList[0];
        if (currentFY && !selectedFYId) {
          setSelectedFYId(currentFY.id);
        }

        setEmployees([]);
        setLeaveRecords([]);
        setQuotaSetups([]);
        setQuotas([]);
        setCarryForwardRecords([]);
        return;
      }

      const now = Date.now();
      const hasValidStaticCache =
        !forceBypassCache &&
        staticMasterCache !== null &&
        staticMasterCache.userKey === currentUserKey &&
        now - staticMasterCache.cachedAt < CACHE_TTL_MS;

      // Parallel query execution scoped to active farm context
      if (hasValidStaticCache && staticMasterCache) {
        setFarms(
          filterByActiveFarmScope(
            getAccessibleFarms(userProfile, staticMasterCache.farms),
            userProfile,
            selectedFarmId,
            (f) => f.farmId
          )
        );
        setDesignations(staticMasterCache.designations);
        setLeaveTypes(staticMasterCache.leaveTypes);

        const [rawEmpList, fySnap] = await Promise.all([
          queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId),
          getDocs(collection(db, 'FinancialYears')),
        ]);

        let empList = rawEmpList.filter((e) => (e.employmentStatus as string) !== 'Inactive');
        empList = filterByActiveFarmScope(empList, userProfile, selectedFarmId, (e) => e.farm);
        setEmployees(empList);
        const accessibleEmpIds = new Set(empList.map((e) => e.employeeId));

        const [rawSetupsList, rawQList, rawCfList, rawRecList] = await Promise.all([
          queryByFarmScopeWithTransfers<EmployeeQuotaSetup>('EmployeeQuotaSetups', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<EmployeeQuota>('EmployeeQuotas', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<CarryForwardRecord>('CarryForwardRecords', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, empList),
        ]);

        let fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
        if (fyList.length === 0) {
          if (canManageFY) {
            const batch = writeBatch(db);
            for (const defFY of INITIAL_DEFAULT_FINANCIAL_YEARS) {
              batch.set(doc(db, 'FinancialYears', defFY.id), defFY);
            }
            await withExponentialBackoff(() => batch.commit());
          }
          fyList = [...INITIAL_DEFAULT_FINANCIAL_YEARS];
        }
        setFinancialYears(fyList);

        const currentFY = fyList.find((f) => f.status === 'Current') || fyList[0];
        if (currentFY && !selectedFYId) {
          setSelectedFYId(currentFY.id);
        }

        const recList = effectiveAllFarms
          ? rawRecList
          : rawRecList.filter(
              (r) => isInActiveFarmScope(userProfile, selectedFarmId, r.farmId) || accessibleEmpIds.has(r.employeeId)
            );
        setLeaveRecords(recList);

        const setupsList = effectiveAllFarms
          ? rawSetupsList
          : rawSetupsList.filter(
              (s) => isInActiveFarmScope(userProfile, selectedFarmId, s.farmId) || accessibleEmpIds.has(s.employeeId)
            );
        setQuotaSetups(setupsList);

        const qList = effectiveAllFarms
          ? rawQList
          : rawQList.filter(
              (q) => isInActiveFarmScope(userProfile, selectedFarmId, q.farmId) || accessibleEmpIds.has(q.employeeId)
            );
        const reconciledQuotas = reconcileEmployeeQuotasList({
          quotas: qList,
          employees: empList,
          leaveTypes: staticMasterCache.leaveTypes,
          financialYears: fyList,
          leaveRecords: recList,
          selectedFYId: selectedFYId || currentFY?.id,
        });
        setQuotas(reconciledQuotas);

        const cfList = effectiveAllFarms
          ? rawCfList
          : rawCfList.filter(
              (cf) => isInActiveFarmScope(userProfile, selectedFarmId, cf.farmId) || accessibleEmpIds.has(cf.employeeId)
            );
        setCarryForwardRecords(cfList);
      } else {
        // Fetch static & scoped employee + FY collections first, then fetch transfer-aware quota/leave history
        const [
          farmSnap,
          desigSnap,
          ltSnap,
          rawEmpList,
          fySnap,
        ] = await Promise.all([
          getDocs(collection(db, 'Farms')),
          getDocs(collection(db, 'Designations')),
          getDocs(collection(db, 'LeaveTypes')),
          queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId),
          getDocs(collection(db, 'FinancialYears')),
        ]);

        const farmList = farmSnap.docs.map((d) => d.data() as Farm);
        setFarms(
          filterByActiveFarmScope(
            getAccessibleFarms(userProfile, farmList),
            userProfile,
            selectedFarmId,
            (f) => f.farmId
          )
        );

        const desigList = desigSnap.docs.map((d) => d.data() as Designation);
        setDesignations(desigList);

        const ltList = ltSnap.docs
          .map((d) => d.data() as LeaveType)
          .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
        setLeaveTypes(ltList);

        // Cache static master data in memory scoped to user & farm context
        staticMasterCache = {
          userKey: currentUserKey,
          farms: farmList,
          designations: desigList,
          leaveTypes: ltList,
          cachedAt: Date.now(),
        };

        let empList = rawEmpList.filter((e) => (e.employmentStatus as string) !== 'Inactive');
        empList = filterByActiveFarmScope(empList, userProfile, selectedFarmId, (e) => e.farm);
        setEmployees(empList);
        const accessibleEmpIds = new Set(empList.map((e) => e.employeeId));

        const [rawSetupsList, rawQList, rawCfList, rawRecList] = await Promise.all([
          queryByFarmScopeWithTransfers<EmployeeQuotaSetup>('EmployeeQuotaSetups', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<EmployeeQuota>('EmployeeQuotas', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<CarryForwardRecord>('CarryForwardRecords', 'farmId', userProfile, selectedFarmId, empList),
          queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, empList),
        ]);

        let fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
        if (fyList.length === 0) {
          if (canManageFY) {
            const batch = writeBatch(db);
            for (const defFY of INITIAL_DEFAULT_FINANCIAL_YEARS) {
              batch.set(doc(db, 'FinancialYears', defFY.id), defFY);
            }
            await withExponentialBackoff(() => batch.commit());
          }
          fyList = [...INITIAL_DEFAULT_FINANCIAL_YEARS];
        }
        setFinancialYears(fyList);

        const currentFY = fyList.find((f) => f.status === 'Current') || fyList[0];
        if (currentFY && !selectedFYId) {
          setSelectedFYId(currentFY.id);
        }

        const recList = effectiveAllFarms
          ? rawRecList
          : rawRecList.filter(
              (r) => isInActiveFarmScope(userProfile, selectedFarmId, r.farmId) || accessibleEmpIds.has(r.employeeId)
            );
        setLeaveRecords(recList);

        const setupsList = effectiveAllFarms
          ? rawSetupsList
          : rawSetupsList.filter(
              (s) => isInActiveFarmScope(userProfile, selectedFarmId, s.farmId) || accessibleEmpIds.has(s.employeeId)
            );
        setQuotaSetups(setupsList);

        const qList = effectiveAllFarms
          ? rawQList
          : rawQList.filter(
              (q) => isInActiveFarmScope(userProfile, selectedFarmId, q.farmId) || accessibleEmpIds.has(q.employeeId)
            );
        const reconciledQuotas = reconcileEmployeeQuotasList({
          quotas: qList,
          employees: empList,
          leaveTypes: ltList,
          financialYears: fyList,
          leaveRecords: recList,
          selectedFYId: selectedFYId || currentFY?.id,
        });
        setQuotas(reconciledQuotas);

        const cfList = effectiveAllFarms
          ? rawCfList
          : rawCfList.filter(
              (cf) => isInActiveFarmScope(userProfile, selectedFarmId, cf.farmId) || accessibleEmpIds.has(cf.employeeId)
            );
        setCarryForwardRecords(cfList);
      }
    } catch (err: any) {
      console.error('Error loading quota master data:', err);
    } finally {
      setIsInitialLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    setNavTargetFilter(null);
    loadMasterData(false);
  }, [userProfile, selectedFarmId, farmContextVersion]);

  useEffect(() => {
    const canTabSetup = canViewSetup || canSetupQuota || canAdjustQuota;
    const canTabCF = canViewCarryForward || canCarryForward;
    const canTabFY = canViewFY || canManageFY;

    if (activeTab === 'dashboard' && !canViewDashboard) {
      if (canTabSetup) setActiveTab('setup');
      else if (canTabCF) setActiveTab('carry_forward');
      else if (canTabFY) setActiveTab('fy');
    } else if (activeTab === 'setup' && !canTabSetup) {
      setActiveTab(canViewDashboard ? 'dashboard' : canTabCF ? 'carry_forward' : 'fy');
    } else if (activeTab === 'carry_forward' && !canTabCF) {
      setActiveTab(canViewDashboard ? 'dashboard' : canTabSetup ? 'setup' : 'fy');
    } else if (activeTab === 'fy' && !canTabFY) {
      setActiveTab(canViewDashboard ? 'dashboard' : canTabSetup ? 'setup' : 'carry_forward');
    }
  }, [
    activeTab,
    canViewDashboard,
    canViewSetup,
    canSetupQuota,
    canAdjustQuota,
    canViewCarryForward,
    canCarryForward,
    canViewFY,
    canManageFY,
  ]);

  const currentFY =
    financialYears.find((f) => f.id === selectedFYId) ||
    financialYears.find((f) => f.status === 'Current') ||
    null;

  // Handle Tab Navigation from Dashboard Cards
  const handleDashboardNavigate = (tab: any, filterState?: any) => {
    setActiveTab(tab);
    if (filterState) {
      setNavTargetFilter(filterState);
    }
  };

  if (userProfile && !canAccessAnyQuotaTab) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3 my-8">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to access Quota Management. Contact your Production Manager.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner Navigation */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Coins className="w-6 h-6 text-blue-600" />
            Quota Management System
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Year-based Quota Architecture: Dashboard, Employee Quota Setup, Carry Forward, and Financial Year Management.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start md:self-auto flex-wrap">
          {/* Production Manager On-Demand Orphan Cleanup Utility */}
          {isPM && (
            <button
              type="button"
              onClick={runOrphanedCleanup}
              disabled={cleaningUp || isRefreshing}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-50 text-amber-800 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
              title="Run Orphaned Quota Data Cleanup Check"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
              <span>{cleaningUp ? 'Checking Orphans...' : 'Check Orphan Data'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => loadMasterData(true, true)}
            disabled={isRefreshing || cleaningUp}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-blue-600' : ''}`} />
            <span>{isRefreshing ? 'Refreshing...' : 'Refresh Data'}</span>
          </button>
        </div>
      </div>

      {/* Orphaned Cleanup Status Banner - Dismissible on Success */}
      {isPM && cleanupResult?.hasRun && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            cleanupResult.success
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {cleanupResult.success ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>
              {cleanupResult.success
                ? `Orphaned Data Check Complete: Cleaned ${cleanupResult.eqDeleted} quota, ${cleanupResult.eqsDeleted} setup, ${cleanupResult.qaDeleted} adjustment, ${cleanupResult.cfDeleted} carry forward, and ${cleanupResult.lbDeleted} balance record(s).`
                : 'Automated check encountered an error while scanning for orphaned quota records.'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!cleanupResult.success && (
              <button
                type="button"
                onClick={runOrphanedCleanup}
                disabled={cleaningUp}
                className="text-[10px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 px-2.5 py-1 rounded-lg cursor-pointer transition shadow-2xs"
              >
                {cleaningUp ? 'Running...' : 'Retry'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCleanupResult(null)}
              className="text-slate-400 hover:text-slate-600 cursor-pointer p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Exactly 4 Main Modules Navigation Tabs in Exact Order */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200">
        {canViewDashboard && (
          <button
            onClick={() => {
              setActiveTab('dashboard');
              setNavTargetFilter(null);
            }}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'dashboard'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>1. Dashboard</span>
          </button>
        )}

        {(canViewSetup || canSetupQuota || canAdjustQuota) && (
          <button
            onClick={() => {
              setActiveTab('setup');
              setNavTargetFilter(null);
            }}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'setup'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>2. Employee Quota Setup</span>
          </button>
        )}

        {(canViewCarryForward || canCarryForward) && (
          <button
            onClick={() => {
              setActiveTab('carry_forward');
              setNavTargetFilter(null);
            }}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'carry_forward'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ArrowRight className="w-4 h-4" />
            <span>3. Carry Forward</span>
          </button>
        )}

        {(canViewFY || canManageFY) && (
          <button
            onClick={() => {
              setActiveTab('fy');
              setNavTargetFilter(null);
            }}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'fy'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>4. Financial Year Management</span>
          </button>
        )}
      </div>

      {/* Subtle Background Refresh Progress Indicator */}
      {isRefreshing && (
        <div className="w-full bg-blue-100 h-1 overflow-hidden rounded-full animate-pulse">
          <div className="bg-blue-600 h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite]" />
        </div>
      )}

      {/* Content Area — Displays initial loader only on very first boot with no data */}
      {isInitialLoading && financialYears.length === 0 ? (
        <div className="min-h-[380px] bg-white border border-slate-200 rounded-2xl flex flex-col items-center justify-center text-slate-500 space-y-3 p-12">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
          <p className="text-xs uppercase tracking-widest font-semibold">Loading Quota Management...</p>
        </div>
      ) : (
        <>
          {/* Module 1: Dashboard */}
          {activeTab === 'dashboard' && canViewDashboard && (
            <QuotaDashboardTab
              currentFY={currentFY}
              allFYs={financialYears}
              selectedFYId={selectedFYId}
              onSelectFY={setSelectedFYId}
              employees={employees}
              quotaSetups={quotaSetups}
              carryForwardRecords={carryForwardRecords}
              onNavigateTab={handleDashboardNavigate}
              isPM={effectiveAllFarms}
            />
          )}

          {/* Module 2: Employee Quota Setup */}
          {activeTab === 'setup' && (canViewSetup || canSetupQuota || canAdjustQuota) && (
            <EmployeeQuotaSetupTab
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              selectedFYId={selectedFYId}
              onSelectFY={setSelectedFYId}
              quotas={quotas}
              quotaSetups={quotaSetups}
              carryForwardRecords={carryForwardRecords}
              leaveRecords={leaveRecords}
              isPM={effectiveAllFarms}
              isGuest={isGuest}
              userFarmId={userFarmId}
              userName={userName}
              onRefreshData={() => loadMasterData(true, true)}
              onUpdateEmployeeQuota={handleUpdateEmployeeQuota}
              onResetEmployeeQuota={handleResetEmployeeQuota}
              preselectedEmpId={navTargetFilter?.empId}
              initialFilterMode={navTargetFilter?.filter}
            />
          )}

          {/* Module 3: Carry Forward Wizard */}
          {activeTab === 'carry_forward' && (canViewCarryForward || canCarryForward) && (
            <CarryForwardTab
              employees={employees}
              farms={farms}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              selectedFYId={selectedFYId}
              quotas={quotas}
              quotaSetups={quotaSetups}
              carryForwardRecords={carryForwardRecords}
              leaveRecords={leaveRecords}
              isPM={effectiveAllFarms}
              isGuest={isGuest}
              userFarmId={userFarmId}
              userName={userName}
              onRefreshData={() => loadMasterData(true, true)}
              onUpdateCarryForward={handleUpdateCarryForward}
            />
          )}

          {/* Module 4: Financial Year Management */}
          {activeTab === 'fy' && (canViewFY || canManageFY) && (
            <FinancialYearTab
              financialYears={financialYears}
              selectedFYId={selectedFYId}
              onSelectFY={setSelectedFYId}
              quotas={quotas}
              leaveRecords={leaveRecords}
              isPM={canManageFY}
              isGuest={isGuest}
              userName={userName}
              onRefreshData={() => loadMasterData(true, true)}
              onUpdateFinancialYears={handleUpdateFinancialYears}
              onDeleteFinancialYear={handleDeleteFinancialYear}
            />
          )}
        </>
      )}
    </div>
  );
};
