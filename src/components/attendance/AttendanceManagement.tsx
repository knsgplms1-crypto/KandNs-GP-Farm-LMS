import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  query,
  where,
  runTransaction,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  hasSubModulePermission,
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
  getEffectiveFarmScopeIds,
  getAccessibleFarms,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  queryByFarmScopeWithTransfers,
  chunkArray,
  FIRESTORE_IN_BATCH_LIMIT,
} from '../../utils/farmQueryUtils';
import { buildFarmQueryTokens } from '../../utils/farmQueryHelpers';
import {
  Employee,
  FinancialYear,
  AttendanceRecord,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  EmployeeQuotaSetup,
  Farm,
  FarmTransferRecord,
  AttendanceCalendarColors,
} from '../../types';
import { AttendanceDashboard } from './AttendanceDashboard';
import { AttendanceSettingsSubmodule } from './AttendanceSettingsSubmodule';
import {
  loadAttendanceSettingsFromDb,
  getEffectiveCalendarCardColors,
} from '../../utils/attendanceColorUtils';
import {
  getCurrentAttendancePeriod,
  findDuplicateAttendanceRecord,
  validateEmployeeFarmAttendanceEligibility,
  normalizeAttendanceFarmId,
  buildAttendanceDuplicateCompositeKey,
} from '../../utils/attendanceUtils';
import {
  LayoutDashboard,
  FileSpreadsheet,
  Settings,
  Loader2,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';

// Code-split heavy CreateViewAttendance (which includes AttendanceCalendar and Excel exporter)
const CreateViewAttendance = lazy(() =>
  import('./CreateViewAttendance').then((m) => ({ default: m.CreateViewAttendance }))
);

// Module-level in-memory cache to ensure instant transitions when switching tabs
interface AttendanceCache {
  userKey: string;
  timestamp: number;
  employees: Employee[];
  historicalTransferEmployees: Employee[];
  transferHistory: FarmTransferRecord[];
  farms: Farm[];
  financialYears: FinancialYear[];
  attendanceRecords: AttendanceRecord[];
  leaveRecords: LeaveRecord[];
  combinedTransactions: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents: GazettedHolidayEvent[];
  islamicEvents: IslamicHolidayEvent[];
  quotaSetups: EmployeeQuotaSetup[];
  tier2Loaded: boolean;
  calendarCardColors?: AttendanceCalendarColors;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache lifetime
let attendanceCache: AttendanceCache | null = null;
let activeTier2Promise: Promise<void> | null = null;

export const AttendanceManagement: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const effectiveAllFarms = hasAllFarmsAccess(userProfile);
  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const assignedFarmIds = getUserAssignedFarmIds(userProfile);
  const assignedFarmsKey = assignedFarmIds.join(',');
  const currentUserKey = `${userProfile?.uid || ''}_${userProfile?.role || ''}_${userProfile?.farmScope || ''}_${assignedFarmsKey}_${selectedFarmId}_${userProfile?.permissionVersion || 2}_${farmContextVersion}`;

  // Check if existing cache is fresh and valid for the current user AND active farm selection
  const hasValidCache = Boolean(
    attendanceCache &&
    attendanceCache.userKey === currentUserKey &&
    Date.now() - attendanceCache.timestamp < CACHE_TTL_MS
  );

  // Granular Submodule Permissions
  const canViewDashboard = hasSubModulePermission(userProfile, 'attendance', 'attendance_dashboard', 'view');
  const canViewRecords = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'view');
  const canCreate = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'create');
  const canEdit = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'edit');
  const canFinalize = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'finalize');
  const canDelete = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'delete');
  const canExport = hasSubModulePermission(userProfile, 'attendance', 'create_view_attendance', 'export');
  const canManageSettings = hasSubModulePermission(userProfile, 'attendance', 'attendance_settings', 'settings');
  const canAccessRecordsTab = canViewRecords || canCreate || canEdit || canFinalize || canDelete || canExport;
  const canView = canViewDashboard || canAccessRecordsTab || canManageSettings;

  // Tab State: 1. Attendance Dashboard, 2. Attendance Records, 3. Attendance Settings
  const [activeTab, setActiveTab] = useState<'dashboard' | 'create_view' | 'settings'>(() =>
    canViewDashboard ? 'dashboard' : canAccessRecordsTab ? 'create_view' : 'settings'
  );

  // Attendance Calendar Card Colors configuration state
  const [cardColors, setCardColors] = useState<AttendanceCalendarColors>(() =>
    hasValidCache && attendanceCache?.calendarCardColors
      ? attendanceCache.calendarCardColors
      : getEffectiveCalendarCardColors(null)
  );

  // Deep linking / filter transfer states
  const [initialFiltersForRecords, setInitialFiltersForRecords] = useState<{
    fy?: string;
    month?: string;
    status?: string;
  }>({});
  const [initialWizardTrigger, setInitialWizardTrigger] = useState<{
    fyId: string;
    month: string;
  } | null>(null);

  // Tier 1 Data Collections (Required for Dashboard & Records Table)
  const [employees, setEmployees] = useState<Employee[]>(() =>
    hasValidCache ? attendanceCache!.employees : []
  );
  const [historicalTransferEmployees, setHistoricalTransferEmployees] = useState<Employee[]>(() =>
    hasValidCache ? attendanceCache!.historicalTransferEmployees : []
  );
  const [transferHistory, setTransferHistory] = useState<FarmTransferRecord[]>(() =>
    hasValidCache ? attendanceCache!.transferHistory : []
  );
  const [farms, setFarms] = useState<Farm[]>(() =>
    hasValidCache ? attendanceCache!.farms : []
  );
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>(() =>
    hasValidCache ? attendanceCache!.financialYears : []
  );
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() =>
    hasValidCache ? attendanceCache!.attendanceRecords : []
  );

  // Concurrency guard for new attendance record saves
  const inFlightCreateKeysRef = useRef<Set<string>>(new Set());

  // Tier 2 Data Collections (Deferred for Calendar & Leave calculations)
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>(() =>
    hasValidCache ? attendanceCache!.leaveRecords : []
  );
  const [combinedTransactions, setCombinedTransactions] = useState<CombinedLeaveTransaction[]>(() =>
    hasValidCache ? attendanceCache!.combinedTransactions : []
  );
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>(() =>
    hasValidCache ? attendanceCache!.leaveTypes : []
  );
  const [holidayEvents, setHolidayEvents] = useState<GazettedHolidayEvent[]>(() =>
    hasValidCache ? attendanceCache!.holidayEvents : []
  );
  const [islamicEvents, setIslamicEvents] = useState<IslamicHolidayEvent[]>(() =>
    hasValidCache ? attendanceCache!.islamicEvents : []
  );
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>(() =>
    hasValidCache ? attendanceCache!.quotaSetups : []
  );

  // Loading States
  const [loading, setLoading] = useState<boolean>(() => !hasValidCache);
  const [isTier2Loading, setIsTier2Loading] = useState<boolean>(() => !(hasValidCache && attendanceCache!.tier2Loaded));
  const [error, setError] = useState<string | null>(null);

  // Background loader for Tier 2 data (Leave records, transactions, holiday events, leave types, quota setups)
  const loadTier2Data = async (scopedEmpsParam?: Employee[]): Promise<void> => {
    if (activeTier2Promise) {
      return activeTier2Promise;
    }
    setIsTier2Loading(true);

    const promise = (async () => {
      try {
        const scopedEmps = scopedEmpsParam && scopedEmpsParam.length > 0 ? scopedEmpsParam : employees;
        const scopedEmpIds = new Set(
          scopedEmps.map((e) => (e.employeeId || '').trim().toLowerCase()).filter(Boolean)
        );
        const [ltSnap, gazSnap, islSnap, setupList, rawLeaveRecs, rawTxns] = await Promise.all([
          getDocs(collection(db, 'LeaveTypes')).catch(() => ({ docs: [] })),
          getDocs(collection(db, 'GazettedHolidayEvents')).catch(() => ({ docs: [] })),
          getDocs(collection(db, 'IslamicHolidayEvents')).catch(() => ({ docs: [] })),
          queryByFarmScopeWithTransfers<EmployeeQuotaSetup>('EmployeeQuotaSetups', 'farmId', userProfile, selectedFarmId, scopedEmps).catch(() => []),
          queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, scopedEmps).catch(() => []),
          queryByFarmScopeWithTransfers<CombinedLeaveTransaction>('LeavesTransactions', 'farm', userProfile, selectedFarmId, scopedEmps).catch(() => []),
        ]);

        const ltList = ltSnap.docs.map((d) => d.data() as LeaveType);
        const gazList = gazSnap.docs.map((d) => d.data() as GazettedHolidayEvent);
        const islList = islSnap.docs.map((d) => d.data() as IslamicHolidayEvent);

        const rList = rawLeaveRecs.filter(
          (r) =>
            isInActiveFarmScope(userProfile, selectedFarmId, r.farmId) ||
            scopedEmpIds.has((r.employeeId || '').trim().toLowerCase())
        );
        const tList = rawTxns.filter(
          (t) =>
            isInActiveFarmScope(userProfile, selectedFarmId, t.farm) ||
            scopedEmpIds.has((t.employeeId || '').trim().toLowerCase())
        );

        setLeaveTypes(ltList);
        setHolidayEvents(gazList);
        setIslamicEvents(islList);
        setQuotaSetups(setupList);
        setLeaveRecords(rList);
        setCombinedTransactions(tList);

        if (attendanceCache && attendanceCache.userKey === currentUserKey) {
          attendanceCache.leaveTypes = ltList;
          attendanceCache.holidayEvents = gazList;
          attendanceCache.islamicEvents = islList;
          attendanceCache.quotaSetups = setupList;
          attendanceCache.leaveRecords = rList;
          attendanceCache.combinedTransactions = tList;
          attendanceCache.tier2Loaded = true;
          attendanceCache.timestamp = Date.now();
        }
      } catch (err: any) {
        console.warn('[ATTENDANCE TIER 2 BACKGROUND LOAD]:', err);
      } finally {
        setIsTier2Loading(false);
        activeTier2Promise = null;
      }
    })();

    activeTier2Promise = promise;
    return promise;
  };

  // Helper to ensure Tier 2 data is loaded before finalization or wizard calendar review
  const ensureTier2Ready = async (): Promise<void> => {
    if (attendanceCache?.tier2Loaded) {
      return;
    }
    if (activeTier2Promise) {
      await activeTier2Promise;
      return;
    }
    await loadTier2Data();
  };

  // Tier 1 Data Loader (Parallel execution of primary collections)
  const fetchTier1Data = async (forceRefresh = false) => {
    const needsAttendanceData = canViewDashboard || canAccessRecordsTab;

    const cacheValidNow = Boolean(
      !forceRefresh &&
      attendanceCache &&
      attendanceCache.userKey === currentUserKey &&
      Date.now() - attendanceCache.timestamp < CACHE_TTL_MS &&
      (!needsAttendanceData || attendanceCache.employees.length > 0 || attendanceCache.attendanceRecords.length > 0 || attendanceCache.farms.length > 0)
    );

    if (cacheValidNow && attendanceCache) {
      setEmployees(attendanceCache.employees);
      setHistoricalTransferEmployees(attendanceCache.historicalTransferEmployees);
      setTransferHistory(attendanceCache.transferHistory);
      setFarms(attendanceCache.farms);
      setFinancialYears(attendanceCache.financialYears);
      setAttendanceRecords(attendanceCache.attendanceRecords);
      if (attendanceCache.calendarCardColors) {
        setCardColors(attendanceCache.calendarCardColors);
      }
      setLoading(false);
      // Re-trigger background Tier 2 if operational attendance tabs are accessible and not yet loaded
      if (needsAttendanceData && !attendanceCache.tier2Loaded) {
        const mergedPool = [
          ...attendanceCache.employees,
          ...attendanceCache.historicalTransferEmployees,
        ];
        loadTier2Data(mergedPool);
      } else if (!needsAttendanceData) {
        setIsTier2Loading(false);
      } else {
        setLeaveRecords(attendanceCache.leaveRecords);
        setCombinedTransactions(attendanceCache.combinedTransactions);
        setLeaveTypes(attendanceCache.leaveTypes);
        setHolidayEvents(attendanceCache.holidayEvents);
        setIslamicEvents(attendanceCache.islamicEvents);
        setQuotaSetups(attendanceCache.quotaSetups);
      }
      return;
    }

    attendanceCache = null;
    activeTier2Promise = null;
    setLoading(true);
    setError(null);

    try {
      // Settings-only users do not have permission to read Employees/AttendanceRecords/LeaveRecords;
      // load only AttendanceSettings collections and return cleanly.
      if (!needsAttendanceData) {
        const settingsDoc = await loadAttendanceSettingsFromDb();
        const loadedColors = settingsDoc.calendarCardColors;
        setCardColors(loadedColors);
        setEmployees([]);
        setHistoricalTransferEmployees([]);
        setTransferHistory([]);
        setFarms([]);
        setFinancialYears([]);
        setAttendanceRecords([]);
        setIsTier2Loading(false);

        attendanceCache = {
          userKey: currentUserKey,
          timestamp: Date.now(),
          employees: [],
          historicalTransferEmployees: [],
          transferHistory: [],
          farms: [],
          financialYears: [],
          attendanceRecords: [],
          leaveRecords: [],
          combinedTransactions: [],
          leaveTypes: [],
          holidayEvents: [],
          islamicEvents: [],
          quotaSetups: [],
          tier2Loaded: true,
          calendarCardColors: loadedColors,
        };
        setLoading(false);
        return;
      }

      // Execute foundational operational collections and attendance settings queries in parallel
      const fetchInitialTransfers = async (): Promise<FarmTransferRecord[]> => {
        try {
          if (effectiveScope === 'ALL') {
            const snap = await getDocs(collection(db, 'FarmTransferHistory'));
            return snap.docs.map((d) => ({ ...(d.data() as FarmTransferRecord), docId: d.id } as any));
          }
          const tokens = buildFarmQueryTokens(effectiveScope);
          if (tokens.length === 0) return [];
          const tokenChunks = chunkArray(tokens, FIRESTORE_IN_BATCH_LIMIT);
          const [prevSnaps, newSnaps] = await Promise.all([
            Promise.all(
              tokenChunks.map((chunk) =>
                getDocs(
                  chunk.length === 1
                    ? query(collection(db, 'FarmTransferHistory'), where('previousFarmId', '==', chunk[0]))
                    : query(collection(db, 'FarmTransferHistory'), where('previousFarmId', 'in', chunk))
                )
              )
            ),
            Promise.all(
              tokenChunks.map((chunk) =>
                getDocs(
                  chunk.length === 1
                    ? query(collection(db, 'FarmTransferHistory'), where('newFarmId', '==', chunk[0]))
                    : query(collection(db, 'FarmTransferHistory'), where('newFarmId', 'in', chunk))
                )
              )
            ),
          ]);
          const byKey = new Map<string, FarmTransferRecord>();
          for (const snap of [...prevSnaps, ...newSnaps]) {
            for (const d of snap.docs) {
              const data = d.data() as FarmTransferRecord;
              const k = data.transferId || d.id;
              if (!byKey.has(k)) byKey.set(k, data);
            }
          }
          return Array.from(byKey.values());
        } catch {
          return [];
        }
      };

      const [rawEmps, farmSnap, fySnap, settingsDoc, initialTransfers] = await Promise.all([
        queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId),
        getDocs(collection(db, 'Farms')),
        getDocs(collection(db, 'FinancialYears')),
        loadAttendanceSettingsFromDb(),
        fetchInitialTransfers(),
      ]);

      // 1. Employees (current active farm scope roster)
      const eList = filterByActiveFarmScope(rawEmps, userProfile, selectedFarmId, (e) => e.farm);
      setEmployees(eList);

      // 2. Farms
      const authFarms = getAccessibleFarms(userProfile, farmSnap.docs.map((d) => d.data() as Farm));
      const fList =
        effectiveScope === 'ALL'
          ? authFarms
          : authFarms.filter((f) => effectiveScope.some((id) => id.toLowerCase() === f.farmId.toLowerCase()));
      setFarms(fList);

      // 3. Financial Years
      const fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
      setFinancialYears(fyList);

      // 4. Complete Transfer History & Transferred-Out Employees (when scoped to subset of farms)
      let tfList = initialTransfers;
      let transferredOutEmps: Employee[] = [];
      if (effectiveScope !== 'ALL') {
        const eIdLowerSet = new Set(
          eList.map((e) => (e.employeeId || '').trim().toLowerCase()).filter(Boolean)
        );
        const scopeLowerSet = new Set(effectiveScope.map((id) => id.trim().toLowerCase()));

        // Collect all employeeIds mentioned in scoped transfer records + current roster
        const relevantEmpIds = Array.from(
          new Set([
            ...eList.map((e) => (e.employeeId || '').trim()).filter(Boolean),
            ...tfList.map((t) => (t.employeeId || '').trim()).filter(Boolean),
          ])
        );

        // Fetch full transfer chain for multi-hop timeline completeness
        if (relevantEmpIds.length > 0) {
          try {
            const empChunks = chunkArray(relevantEmpIds, FIRESTORE_IN_BATCH_LIMIT);
            const fullTfSnaps = await Promise.all(
              empChunks.map((chunk) =>
                getDocs(
                  chunk.length === 1
                    ? query(collection(db, 'FarmTransferHistory'), where('employeeId', '==', chunk[0]))
                    : query(collection(db, 'FarmTransferHistory'), where('employeeId', 'in', chunk))
                )
              )
            );
            const mergedTf = new Map<string, FarmTransferRecord>();
            for (const t of tfList) {
              if (t.transferId) mergedTf.set(t.transferId, t);
            }
            for (const s of fullTfSnaps) {
              for (const d of s.docs) {
                const data = d.data() as FarmTransferRecord;
                const k = data.transferId || d.id;
                if (!mergedTf.has(k)) mergedTf.set(k, data);
              }
            }
            tfList = Array.from(mergedTf.values());
          } catch {
            // Keep initialTransfers if per-employee lookup is skipped
          }
        }

        // Load Employee docs for transferred-out employees who worked on a farm in effectiveScope
        const prevScopeEmpIds = Array.from(
          new Set(
            tfList
              .filter(
                (t) =>
                  t.employeeId &&
                  scopeLowerSet.has((t.previousFarmId || '').trim().toLowerCase()) &&
                  !eIdLowerSet.has(t.employeeId.trim().toLowerCase())
              )
              .map((t) => t.employeeId.trim())
          )
        );

        if (prevScopeEmpIds.length > 0) {
          const loadedByEmpLower = new Map<string, Employee>();
          try {
            const empChunks = chunkArray(prevScopeEmpIds, FIRESTORE_IN_BATCH_LIMIT);
            const empSnaps = await Promise.all(
              empChunks.map((chunk) =>
                getDocs(
                  chunk.length === 1
                    ? query(collection(db, 'Employees'), where('employeeId', '==', chunk[0]))
                    : query(collection(db, 'Employees'), where('employeeId', 'in', chunk))
                ).catch(() => null)
              )
            );
            for (const snap of empSnaps) {
              if (!snap) continue;
              for (const d of snap.docs) {
                const empData = { ...(d.data() as Employee), docId: d.id };
                if (empData.employeeId) {
                  loadedByEmpLower.set(empData.employeeId.trim().toLowerCase(), empData);
                }
              }
            }
          } catch {
            // Single-farm General Users cannot read cross-farm Employees PII docs; synthesize safe metadata from transfer history below
          }

          transferredOutEmps = prevScopeEmpIds.map((empId) => {
            const existing = loadedByEmpLower.get(empId.toLowerCase());
            if (existing) return existing;
            const matchingTf =
              tfList.find(
                (t) =>
                  t.employeeId.trim().toLowerCase() === empId.toLowerCase() &&
                  scopeLowerSet.has((t.previousFarmId || '').trim().toLowerCase())
              ) || tfList.find((t) => t.employeeId.trim().toLowerCase() === empId.toLowerCase());
            return {
              employeeId: empId,
              employeeName: matchingTf?.employeeName || empId,
              designation: matchingTf?.previousDesignation || matchingTf?.newDesignation || '',
              farm: matchingTf?.previousFarmId || '',
              joiningDate: '',
              employeeStatus: 'Active',
              employmentStatus: 'Active',
              createdDate: matchingTf?.createdDate || '',
            } as Employee;
          });
        }
      }

      setTransferHistory(tfList);
      setHistoricalTransferEmployees(transferredOutEmps);

      // 5. Attendance Records (strictly scoped to active Farm IDs so transferred records on other Farms never bleed in)
      const rawAtt = await queryByActiveFarmScope<AttendanceRecord>(
        'AttendanceRecords',
        'farmId',
        userProfile,
        selectedFarmId
      );
      const aList = rawAtt.filter((a) =>
        isInActiveFarmScope(userProfile, selectedFarmId, a.farmId)
      );
      setAttendanceRecords(aList);

      // 6. Attendance Settings Colors
      const loadedColors = settingsDoc.calendarCardColors;
      setCardColors(loadedColors);

      // Update in-memory cache with Tier 1 and Settings
      attendanceCache = {
        userKey: currentUserKey,
        timestamp: Date.now(),
        employees: eList,
        historicalTransferEmployees: transferredOutEmps,
        transferHistory: tfList,
        farms: fList,
        financialYears: fyList,
        attendanceRecords: aList,
        leaveRecords: [],
        combinedTransactions: [],
        leaveTypes: [],
        holidayEvents: [],
        islamicEvents: [],
        quotaSetups: [],
        tier2Loaded: false,
        calendarCardColors: loadedColors,
      };

      // Module is ready to display!
      setLoading(false);

      // Immediately launch Tier 2 in the background (non-blocking)
      loadTier2Data([...eList, ...transferredOutEmps]);
    } catch (err: any) {
      console.error('Error fetching Attendance module foundational data:', err);
      setError(err?.message || 'Failed to load Attendance data from server.');
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!userProfile || !canView) {
      setLoading(false);
      return;
    }
    fetchTier1Data();
  }, [currentUserKey, canView, canViewDashboard, canAccessRecordsTab, canManageSettings]);

  useEffect(() => {
    if (activeTab === 'dashboard' && !canViewDashboard) {
      setActiveTab(canAccessRecordsTab ? 'create_view' : 'settings');
    } else if (activeTab === 'create_view' && !canAccessRecordsTab) {
      setActiveTab(canViewDashboard ? 'dashboard' : 'settings');
    } else if (activeTab === 'settings' && !canManageSettings) {
      setActiveTab(canViewDashboard ? 'dashboard' : 'create_view');
    }
  }, [activeTab, canViewDashboard, canAccessRecordsTab, canManageSettings]);

  // Current Financial Year ID determined dynamically from current date (1 July - 30 June)
  const currentFYId = useMemo(() => {
    return getCurrentAttendancePeriod(new Date(), financialYears).financialYearId;
  }, [financialYears]);

  // Combined employee pool (current roster + transferred-out employees eligible for active farm scope)
  const allEligibleEmployeesPool = useMemo(() => {
    const seen = new Set<string>();
    const combined: Employee[] = [];
    for (const emp of [...employees, ...historicalTransferEmployees]) {
      const k = (emp?.employeeId || '').trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      combined.push(emp);
    }
    return combined;
  }, [employees, historicalTransferEmployees]);

  // Persistence handler for Attendance Record
  const handleSaveAttendanceRecord = async (record: AttendanceRecord) => {
    const canonicalFarmId = normalizeAttendanceFarmId(record.farmId, farms) || record.farmId;
    const normalizedRecord: AttendanceRecord = {
      ...record,
      farmId: canonicalFarmId,
    };

    const isExisting = attendanceRecords.some((r) => r.id === normalizedRecord.id);
    if (!isInActiveFarmScope(userProfile, selectedFarmId, normalizedRecord.farmId)) {
      throw new Error('Permission Denied: You cannot modify attendance records outside your active farm scope.');
    }
    if (isExisting) {
      if (!canEdit && !canFinalize) {
        throw new Error('Permission Denied: You do not have permission to edit or finalize attendance records.');
      }
    } else if (!canCreate) {
      throw new Error('Permission Denied: You do not have permission to create attendance records.');
    }

    const sanitizeForFirestore = (val: unknown): unknown => {
      if (Array.isArray(val)) {
        return val.map(sanitizeForFirestore).filter((item) => item !== undefined);
      }
      if (val && typeof val === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          if (v !== undefined) {
            out[k] = sanitizeForFirestore(v);
          }
        }
        return out;
      }
      return val;
    };

    const payload = sanitizeForFirestore(normalizedRecord) as AttendanceRecord;
    const docRef = doc(db, 'AttendanceRecords', normalizedRecord.id);

    if (!isExisting) {
      // 1. Validate 4-key duplicate rule (Employee + FY + Month + Farm) against in-memory state
      const localDuplicate = findDuplicateAttendanceRecord(attendanceRecords, {
        employeeId: normalizedRecord.employeeId,
        financialYearId: normalizedRecord.financialYearId,
        month: normalizedRecord.month,
        farmId: normalizedRecord.farmId,
        farms,
      });
      if (localDuplicate) {
        throw new Error(
          `An attendance record for ${normalizedRecord.employeeName} (${normalizedRecord.employeeId}) already exists for ${normalizedRecord.month} (${normalizedRecord.financialYearId}) at Farm ${normalizedRecord.farmId}.`
        );
      }

      // 2. Validate Farm Transfer History & joining date eligibility before committing
      const targetEmp = allEligibleEmployeesPool.find(
        (e) =>
          (e.employeeId || '').trim().toLowerCase() ===
          (normalizedRecord.employeeId || '').trim().toLowerCase()
      );
      if (targetEmp) {
        const eligibility = validateEmployeeFarmAttendanceEligibility({
          employee: targetEmp,
          targetFarmId: normalizedRecord.farmId,
          financialYearId: normalizedRecord.financialYearId,
          month: normalizedRecord.month,
          transferHistory,
          farms,
        });
        if (!eligibility.eligible) {
          throw new Error(
            eligibility.reason ||
              `Employee ${normalizedRecord.employeeId} is not eligible for attendance on Farm ${normalizedRecord.farmId} for ${normalizedRecord.month} (${normalizedRecord.financialYearId}).`
          );
        }
      }

      // 3. In-flight concurrency lock + authoritative backend Firestore check + transaction
      const lockKey = buildAttendanceDuplicateCompositeKey({
        employeeId: normalizedRecord.employeeId,
        financialYearId: normalizedRecord.financialYearId,
        month: normalizedRecord.month,
        farmId: normalizedRecord.farmId,
        farms,
      });
      if (inFlightCreateKeysRef.current.has(lockKey)) {
        throw new Error(
          `An attendance save request is already in progress for ${normalizedRecord.employeeId} at Farm ${normalizedRecord.farmId} (${normalizedRecord.month} ${normalizedRecord.financialYearId}).`
        );
      }

      inFlightCreateKeysRef.current.add(lockKey);
      try {
        // Query Firestore by employeeId (single-field index) to catch legacy doc IDs or remote creates on the same Farm
        const empAttSnap = await getDocs(
          query(collection(db, 'AttendanceRecords'), where('employeeId', '==', normalizedRecord.employeeId))
        );
        const remoteRecords = empAttSnap.docs.map((d) => ({
          ...(d.data() as AttendanceRecord),
          id: (d.data() as AttendanceRecord).id || d.id,
        }));
        const remoteDuplicate = findDuplicateAttendanceRecord(remoteRecords, {
          employeeId: normalizedRecord.employeeId,
          financialYearId: normalizedRecord.financialYearId,
          month: normalizedRecord.month,
          farmId: normalizedRecord.farmId,
          farms,
        });
        if (remoteDuplicate) {
          throw new Error(
            `An attendance record for ${normalizedRecord.employeeName} (${normalizedRecord.employeeId}) already exists for ${normalizedRecord.month} (${normalizedRecord.financialYearId}) at Farm ${normalizedRecord.farmId}.`
          );
        }

        // Atomic transaction prevents concurrent duplicate document creation on the exact same Farm/Month/FY/Employee
        await runTransaction(db, async (tx) => {
          const existingSnap = await tx.get(docRef);
          if (existingSnap.exists()) {
            throw new Error(
              `An attendance record for ${normalizedRecord.employeeName} (${normalizedRecord.employeeId}) already exists for ${normalizedRecord.month} (${normalizedRecord.financialYearId}) at Farm ${normalizedRecord.farmId}.`
            );
          }
          tx.set(docRef, payload);
        });
      } finally {
        inFlightCreateKeysRef.current.delete(lockKey);
      }
    } else {
      // Updating existing record preserves original ID and replaces full record cleanly
      await setDoc(docRef, payload);
    }

    // Update local state and memory cache smoothly
    setAttendanceRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === normalizedRecord.id);
      const updated =
        idx >= 0
          ? prev.map((item, i) => (i === idx ? normalizedRecord : item))
          : [normalizedRecord, ...prev];
      if (attendanceCache) {
        attendanceCache.attendanceRecords = updated;
      }
      return updated;
    });
  };

  // Delete handler for Attendance Record
  const handleDeleteAttendanceRecord = async (recordId: string) => {
    const targetRecord = attendanceRecords.find((r) => r.id === recordId);
    if (!canDelete) {
      throw new Error('Permission Denied: You do not have permission to delete attendance records.');
    }
    if (targetRecord && !isInActiveFarmScope(userProfile, selectedFarmId, targetRecord.farmId)) {
      throw new Error('Permission Denied: You cannot delete attendance records outside your active farm scope.');
    }

    const docRef = doc(db, 'AttendanceRecords', recordId);
    await deleteDoc(docRef);

    setAttendanceRecords((prev) => {
      const updated = prev.filter((r) => r.id !== recordId);
      if (attendanceCache) {
        attendanceCache.attendanceRecords = updated;
      }
      return updated;
    });
  };

  // Manual refresh handler
  const handleRefresh = async () => {
    attendanceCache = null;
    activeTier2Promise = null;
    await fetchTier1Data(true);
  };

  // Tab navigation from Dashboard
  const handleDashboardNavigate = (
    tab: 'create_view',
    filterFY?: string,
    filterMonth?: string,
    filterStatus?: string
  ) => {
    setInitialFiltersForRecords({
      fy: filterFY,
      month: filterMonth,
      status: filterStatus,
    });
    setActiveTab('create_view');
  };

  // Launcher wizard directly from Dashboard
  const handleOpenCreateWizard = (fyId: string, month: string) => {
    if (!canCreate) return;
    setInitialWizardTrigger({ fyId, month });
    setActiveTab('create_view');
  };

  if (!canView) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to access the Attendance Management module. Please contact your system administrator.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[350px] space-y-3 text-slate-500">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <span className="text-xs font-semibold tracking-wider uppercase">
          Loading Attendance Management...
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Module Title Banner & Tab Navigation Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto p-1 bg-slate-100 rounded-xl">
          {canViewDashboard && (
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Attendance Dashboard</span>
            </button>
          )}

          {canAccessRecordsTab && (
            <button
              type="button"
              onClick={() => setActiveTab('create_view')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                activeTab === 'create_view'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Attendance Records</span>
            </button>
          )}

          {canManageSettings && (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span>Attendance Settings</span>
            </button>
          )}
        </div>

        {/* Refresh button */}
        <button
          type="button"
          onClick={handleRefresh}
          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer self-end sm:self-center"
          title="Refresh attendance data"
        >
          <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <span>{error}</span>
          <button onClick={handleRefresh} className="font-bold underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* TAB 1: ATTENDANCE DASHBOARD */}
      {activeTab === 'dashboard' && canViewDashboard && (
        <AttendanceDashboard
          employees={employees}
          eligibleEmployees={allEligibleEmployeesPool}
          farms={farms}
          transferHistory={transferHistory}
          financialYears={financialYears}
          attendanceRecords={attendanceRecords}
          currentFYId={currentFYId}
          canCreate={canCreate}
          isAllFarms={effectiveScope === 'ALL'}
          userProfile={userProfile}
          selectedFarmId={selectedFarmId}
          onNavigateToTab={handleDashboardNavigate}
          onOpenCreateWizard={handleOpenCreateWizard}
        />
      )}

      {/* TAB 2: ATTENDANCE RECORDS (Code-split with fallback) */}
      {activeTab === 'create_view' && canAccessRecordsTab && (
        <Suspense
          fallback={
            <div className="flex flex-col items-center justify-center min-h-[350px] space-y-3 text-slate-500">
              <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
              <span className="text-xs font-semibold tracking-wider uppercase">
                Loading Attendance Records...
              </span>
            </div>
          }
        >
          <CreateViewAttendance
            employees={employees}
            allEligibleEmployees={allEligibleEmployeesPool}
            transferHistory={transferHistory}
            farms={farms}
            financialYears={financialYears}
            attendanceRecords={attendanceRecords}
            leaveRecords={leaveRecords}
            combinedTransactions={combinedTransactions}
            leaveTypes={leaveTypes}
            holidayEvents={holidayEvents}
            islamicEvents={islamicEvents}
            quotaSetups={quotaSetups}
            currentFYId={currentFYId}
            userName={userProfile?.fullName || 'Staff'}
            canCreate={canCreate}
            canEdit={canEdit}
            canFinalize={canFinalize}
            canDelete={canDelete}
            canExport={canExport}
            onSaveAttendanceRecord={handleSaveAttendanceRecord}
            onDeleteAttendanceRecord={handleDeleteAttendanceRecord}
            initialWizardState={initialWizardTrigger}
            onClearInitialWizard={() => setInitialWizardTrigger(null)}
            initialFilters={initialFiltersForRecords}
            isTier2Loading={isTier2Loading}
            onEnsureTier2Data={ensureTier2Ready}
            cardColors={cardColors}
          />
        </Suspense>
      )}

      {/* TAB 3: ATTENDANCE SETTINGS */}
      {activeTab === 'settings' && canManageSettings && (
        <AttendanceSettingsSubmodule
          currentColors={cardColors}
          onSettingsSaved={(newColors) => {
            setCardColors(newColors);
            if (attendanceCache) {
              attendanceCache.calendarCardColors = newColors;
            }
          }}
        />
      )}
    </div>
  );
};

