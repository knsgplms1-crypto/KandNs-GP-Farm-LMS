import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../../utils/permissionUtils';
import { queryByFarmScopeWithTransfers } from '../../utils/farmQueryUtils';
import {
  Employee,
  Farm,
  LeaveType,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  EmployeeQuota,
  EmployeeQuotaSetup,
  CarryForwardRecord,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  LeaveForfeitureRecord,
  LeaveEncashmentRecord,
  IslamicHolidayKey,
  DesignationMonthlyOffConfig,
} from '../../types';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearFromDate,
  getFinancialYearDateRange,
} from '../../utils/leaveCalculations';
import {
  getAuthoritativeDaysOnDuty,
  getAuthoritativeEmployeeCategory,
  calculateOverdueDays,
} from '../../utils/employeeStatusUtils';
import {
  calculateCalendarDuration,
  calculateTotalService,
  calculateEmployeeServiceDays,
  checkLeaveServiceEligibility,
} from '../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  resolveMonthlyOffMetadata,
  CANONICAL_MONTH_MAPPINGS,
  getPreviousFinancialYearId,
  getFinancialYearMonthToken,
  getMonthTokenEndDate,
  getMonthlyOffMinimumServiceDays,
  isMonthlyOffLeaveType,
  isMonthlyOffCategory,
  getDesignationMonthlyOffAllowance,
} from '../../utils/monthlyOffUtils';
import {
  calculateEmployeeGazettedEntitlements,
  deriveGazettedEventDate,
  isGazettedCategory,
} from '../../utils/gazettedLeaveUtils';
import {
  calculateEmployeeIslamicSchedule,
  getPreviousAndCurrentHijriYears,
  isEidIslamicCategory,
  getHijriYearNumber,
  getIslamicEventToken,
  isRecordMatchForIslamicEvent,
  getHijriYearFromRecord,
  getIslamicHolidayKeyFromRecord,
  ISLAMIC_HOLIDAY_KEYS,
  HOLIDAY_KEY_DEFAULTS,
} from '../../utils/islamicLeaveUtils';
import {
  formatDate,
  parseDateToISO,
  formatDateToDDMonYYYY,
  getPreviousCalendarDay,
  getRecordActualLeaveEndDate,
} from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { LeaveCardPage } from './LeaveCardPage';
import * as XLSX from 'xlsx';
import {
  Scale,
  Search,
  Filter,
  Download,
  RefreshCw,
  PlusCircle,
  ArrowLeft,
  User,
  Building2,
  Calendar,
  Layers,
  CheckCircle2,
  X,
  FileSpreadsheet,
  Info,
  AlertTriangle,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

interface LeaveBalancesModuleProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures: LeaveClosure[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  onAssignLeave: (employeeId: string, farmId: string) => void;
}

export const LeaveBalancesModule: React.FC<LeaveBalancesModuleProps> = ({
  employees,
  farms,
  leaveTypes,
  leaveRecords,
  allExtensions,
  allClosures,
  isPM,
  isGuest,
  userFarmId,
  onAssignLeave,
}) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const effectiveScope = userProfile ? getEffectiveFarmScopeIds(userProfile, selectedFarmId) : (isPM ? 'ALL' : (userFarmId ? [userFarmId] : []));
  const effectiveAllFarms = effectiveScope === 'ALL';
  const assignedFarmIds = effectiveScope === 'ALL' ? [] : effectiveScope;
  const defaultFarmFilter = effectiveAllFarms || assignedFarmIds.length !== 1 ? 'ALL' : assignedFarmIds[0];
  const accessibleFarms = useMemo(
    () => (userProfile ? filterByActiveFarmScope(getAccessibleFarms(userProfile, farms), userProfile, selectedFarmId, (f) => f.farmId) : farms),
    [userProfile, selectedFarmId, farms]
  );

  // Current FY default calculated dynamically
  const defaultFY = useMemo(() => getFinancialYearFromDate(new Date().toISOString().split('T')[0]), []);
  const [selectedFY, setSelectedFY] = useState<string>(defaultFY || 'FY-2026-27');
  const [availableFYs, setAvailableFYs] = useState<string[]>(() =>
    Array.from(new Set([
      defaultFY || 'FY-2026-27',
      'FY-2027-28',
      'FY-2026-27',
      'FY-2025-26',
      'FY-2024-25',
      'FY-2023-24',
    ]))
  );

  // Load available Financial Years from Firestore and historical records
  useEffect(() => {
    const loadFinancialYears = async () => {
      try {
        const fySnap = await getDocs(collection(db, 'FinancialYears'));
        const fyDocs = fySnap.docs.map((d) => d.data() as { id: string });
        const fetchedIds = fyDocs.map((f) => f.id).filter(Boolean);

        const yearSet = new Set<string>([
          selectedFY,
          defaultFY,
          'FY-2023-24',
          'FY-2024-25',
          'FY-2025-26',
          'FY-2026-27',
          'FY-2027-28',
          ...fetchedIds,
        ]);

        (leaveRecords || []).forEach((r) => {
          if (r.leaveStartDate) {
            yearSet.add(getFinancialYearFromDate(r.leaveStartDate));
          }
        });

        const sorted = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
        setAvailableFYs(sorted);
      } catch (e) {
        console.warn('Error fetching FinancialYears:', e);
        setAvailableFYs(Array.from(new Set([selectedFY, 'FY-2027-28', 'FY-2026-27', 'FY-2025-26', 'FY-2024-25', 'FY-2023-24'])));
      }
    };
    loadFinancialYears();
  }, [defaultFY, leaveRecords, selectedFY]);

  // Supplementary data fetched from Firestore
  const [loading, setLoading] = useState(false);
  const [employeeQuotas, setEmployeeQuotas] = useState<EmployeeQuota[]>([]);
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);
  const [carryForwardRecords, setCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [gazettedEvents, setGazettedEvents] = useState<GazettedHolidayEvent[]>([]);
  const [islamicEvents, setIslamicEvents] = useState<IslamicHolidayEvent[]>([]);
  const [forfeitureRecords, setForfeitureRecords] = useState<LeaveForfeitureRecord[]>([]);
  const [encashmentRecords, setEncashmentRecords] = useState<LeaveEncashmentRecord[]>([]);
  const [leavesTransactions, setLeavesTransactions] = useState<any[]>([]);
  const [designationConfigs, setDesignationConfigs] = useState<DesignationMonthlyOffConfig[]>([]);

  // Selected employee for Balance Details page view (null = Main Table View)
  const [selectedEmployeeDetail, setSelectedEmployeeDetail] = useState<Employee | null>(null);
  const [detailFY, setDetailFY] = useState<string>('');

  // Selected employee for standalone Leave Card full-page view
  const [selectedLeaveCardEmployee, setSelectedLeaveCardEmployee] = useState<Employee | null>(null);
  const savedBalancesScrollYRef = useRef<number>(0);

  const handleOpenBalanceDetail = useCallback((emp: Employee, fy?: string) => {
    const chosenYear = fy || selectedFY || defaultFY;
    setDetailFY(chosenYear);
    setSelectedFY(chosenYear);
    setSelectedEmployeeDetail(emp);
  }, [selectedFY, defaultFY]);

  const handleDetailFYChange = useCallback((newFY: string) => {
    setDetailFY(newFY);
    setSelectedFY(newFY);
  }, []);

  const handleBackToBalances = useCallback(() => {
    setSelectedEmployeeDetail(null);
  }, []);

  const handleOpenLeaveCard = useCallback((emp: Employee) => {
    savedBalancesScrollYRef.current = window.scrollY || 0;
    setSelectedEmployeeDetail(null);
    setSelectedLeaveCardEmployee(emp);
  }, []);

  const handleBackFromLeaveCard = useCallback(() => {
    const scrollTarget = savedBalancesScrollYRef.current || 0;
    setSelectedLeaveCardEmployee(null);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: scrollTarget, behavior: 'instant' as ScrollBehavior });
      });
    });
  }, []);

  // Main Page Filter States (Exact order 1 to 6)
  const [searchQuery, setSearchQuery] = useState('');
  const [farmFilter, setFarmFilter] = useState(defaultFarmFilter);
  const [designationFilter, setDesignationFilter] = useState('ALL');

  useEffect(() => {
    setFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'On Duty' | 'On Leave'>('ALL');
  const [dateOfReturnFrom, setDateOfReturnFrom] = useState('');
  const [dateOfReturnTo, setDateOfReturnTo] = useState('');
  const [minDaysOnDuty, setMinDaysOnDuty] = useState<string>('');
  const [maxDaysOnDuty, setMaxDaysOnDuty] = useState<string>('');

  // Pagination State for Leave Balances Table (100 records per page)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 100;

  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    farmFilter,
    designationFilter,
    statusFilter,
    dateOfReturnFrom,
    dateOfReturnTo,
    minDaysOnDuty,
    maxDaysOnDuty,
    selectedFY,
  ]);

  // Main Excel Export Modal State
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Clear detail and leave card views when active farm changes
  useEffect(() => {
    setSelectedEmployeeDetail(null);
    setSelectedLeaveCardEmployee(null);
  }, [selectedFarmId, farmContextVersion]);

  // Fetch supplementary Firestore collections (with transferred-employee historical preservation)
  const fetchSupplementaryData = useCallback(async () => {
    setLoading(true);
    try {
      // 1. EmployeeQuotas for selected FY (farm-scoped + transferred employees)
      try {
        const qList = await queryByFarmScopeWithTransfers<EmployeeQuota>(
          'EmployeeQuotas',
          'farmId',
          userProfile,
          selectedFarmId,
          employees
        );
        setEmployeeQuotas(qList.filter((q) => q.financialYearId === selectedFY));
      } catch (e) {
        console.warn('Error fetching EmployeeQuotas:', e);
      }

      // 2. EmployeeQuotaSetups (farm-scoped + transferred employees)
      try {
        const qsList = await queryByFarmScopeWithTransfers<EmployeeQuotaSetup>(
          'EmployeeQuotaSetups',
          'farmId',
          userProfile,
          selectedFarmId,
          employees
        );
        setQuotaSetups(qsList.filter((s) => s.financialYearId === selectedFY));
      } catch (e) {
        console.warn('Error fetching EmployeeQuotaSetups:', e);
      }

      // 3. CarryForwardRecords (farm-scoped + transferred employees)
      try {
        const cfList = await queryByFarmScopeWithTransfers<CarryForwardRecord>(
          'CarryForwardRecords',
          'farmId',
          userProfile,
          selectedFarmId,
          employees
        );
        setCarryForwardRecords(
          cfList.filter((cf) => cf.newFinancialYearId === selectedFY && cf.status === 'Completed')
        );
      } catch (e) {
        console.warn('Error fetching CarryForwardRecords:', e);
      }

      // 4. GazettedHolidayEvents
      try {
        const gSnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
        setGazettedEvents(gSnap.docs.map((d) => d.data() as GazettedHolidayEvent));
      } catch (e) {
        console.warn('Error fetching GazettedHolidayEvents:', e);
      }

      // 5. IslamicHolidayEvents
      try {
        const iSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
        setIslamicEvents(iSnap.docs.map((d) => d.data() as IslamicHolidayEvent));
      } catch (e) {
        console.warn('Error fetching IslamicHolidayEvents:', e);
      }

      // 6. LeaveForfeitures (farm-scoped + transferred employees)
      try {
        const fList = await queryByFarmScopeWithTransfers<LeaveForfeitureRecord>(
          'LeaveForfeitures',
          'farmId',
          userProfile,
          selectedFarmId,
          employees
        );
        setForfeitureRecords(fList);
      } catch (e) {
        console.warn('Error fetching LeaveForfeitures:', e);
      }

      // 7. LeaveEncashments for selected FY (farm-scoped + transferred employees)
      try {
        const encList = await queryByFarmScopeWithTransfers<LeaveEncashmentRecord>(
          'LeaveEncashments',
          'farmId',
          userProfile,
          selectedFarmId,
          employees
        );
        setEncashmentRecords(encList.filter((enc) => enc.financialYearId === selectedFY));
      } catch (e) {
        console.warn('Error fetching LeaveEncashments:', e);
      }

      // 8. LeavesTransactions (farm-scoped on 'farm' + transferred employees, fallback to LeaveTransactions)
      try {
        const txList = await queryByFarmScopeWithTransfers<any>(
          'LeavesTransactions',
          'farm',
          userProfile,
          selectedFarmId,
          employees
        );
        if (txList.length > 0) {
          setLeavesTransactions(txList);
        } else {
          const txList2 = await queryByFarmScopeWithTransfers<any>(
            'LeaveTransactions',
            'farm',
            userProfile,
            selectedFarmId,
            employees
          );
          setLeavesTransactions(txList2);
        }
      } catch (e) {
        console.warn('Error fetching LeavesTransactions:', e);
      }

      // 9. DesignationMonthlyOffConfigs
      try {
        const dSnap = await getDocs(collection(db, 'DesignationMonthlyOffConfigs'));
        setDesignationConfigs(
          dSnap.docs.map((d) => ({ id: d.id, ...d.data() } as DesignationMonthlyOffConfig))
        );
      } catch (e) {
        console.warn('Error fetching DesignationMonthlyOffConfigs:', e);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedFY, userProfile, selectedFarmId, farmContextVersion, employees]);

  // Combined authoritative leave records list across leaveRecords and historical leavesTransactions
  const allCombinedLeaveRecords = useMemo(() => {
    const map = new Map<string, any>();
    (leaveRecords || []).forEach((r) => {
      const id = r.leaveId || (r as any).id;
      if (id) {
        map.set(id, r);
      } else {
        map.set(JSON.stringify(r), r);
      }
    });
    (leavesTransactions || []).forEach((r) => {
      const id = r.leaveId || (r as any).id;
      if (id && !map.has(id)) {
        map.set(id, r);
      } else if (!id) {
        map.set(JSON.stringify(r), r);
      }
    });
    return Array.from(map.values());
  }, [leaveRecords, leavesTransactions]);


  useEffect(() => {
    fetchSupplementaryData();
  }, [fetchSupplementaryData]);

  // Master Designations list for filter dropdown
  const designationsList = useMemo(() => {
    const s = new Set<string>();
    employees.forEach((e) => {
      if (e.designation) s.add(e.designation);
    });
    return Array.from(s).sort();
  }, [employees]);

  // Filter ONLY active employees according to LMS rules and active farm scope
  const activeEmployees = useMemo(() => {
    return employees.filter((emp) => {
      const status = emp.employeeStatus || emp.employmentStatus || 'Active';
      if (status !== 'Active') return false;
      if (userProfile ? !isInActiveFarmScope(userProfile, selectedFarmId, emp.farm) : (!isPM && userFarmId && emp.farm !== userFarmId)) {
        return false;
      }
      return true;
    });
  }, [employees, userProfile, selectedFarmId, isPM, userFarmId]);

  // Map of last actual return-from-leave date per employee
  const employeeLastReturnMap = useMemo(() => {
    const map = new Map<string, string>(); // employeeId -> ISO actualReturnDate

    activeEmployees.forEach((emp) => {
      const normEmpId = emp.employeeId.trim().toLowerCase();

      // Look across leaveRecords, allClosures, etc.
      let latestReturnDate = '';

      // 1. Check leaveRecords
      leaveRecords.forEach((r) => {
        if ((r.employeeId || '').trim().toLowerCase() === normEmpId) {
          const ret = r.actualReturnDate || r.returnFromLastLeaveDate;
          if (ret) {
            const iso = parseDateToISO(ret);
            if (iso && iso > latestReturnDate) {
              latestReturnDate = iso;
            }
          }
        }
      });

      // 2. Check allClosures
      allClosures.forEach((c) => {
        if ((c.employeeId || '').trim().toLowerCase() === normEmpId) {
          if (c.actualReturnDate) {
            const iso = parseDateToISO(c.actualReturnDate);
            if (iso && iso > latestReturnDate) {
              latestReturnDate = iso;
            }
          }
        }
      });

      if (latestReturnDate) {
        map.set(emp.employeeId, latestReturnDate);
      }
    });

    return map;
  }, [activeEmployees, leaveRecords, allClosures]);

  // Authoritative Duty Status Info matching AssignLeaveWizard dutyStatusInfo exactly
  const getAuthoritativeDutyStatusInfo = useCallback(
    (emp: Employee) => {
      const normEmpId = emp.employeeId.trim().toLowerCase();
      const todayIso = new Date().toISOString().split('T')[0];

      const closedLeaveIds = new Set<string>();
      (allClosures || []).forEach((c) => {
        if (c?.leaveId && c.employeeId && String(c.employeeId).trim().toLowerCase() === normEmpId) {
          closedLeaveIds.add(String(c.leaveId));
        }
      });

      const candidateLeaves: {
        leaveId: string;
        startDate: string;
        endDate: string;
        rawRec: any;
      }[] = [];

      const processRec = (rec: any) => {
        if (!rec) return;
        const rEmp = String(rec.employeeId || '').trim().toLowerCase();
        if (rEmp !== normEmpId) return;

        const st = String(rec.status || '').toLowerCase();
        if (st === 'cancelled' || st === 'rejected' || st === 'deleted' || st === 'voided') return;
        if (st === 'returned' || st === 'closed') return;
        if (rec.leaveId && closedLeaveIds.has(String(rec.leaveId))) return;
        if (rec.actualReturnDate) return;

        const startDate = parseDateToISO(rec.leaveStartDate);
        if (!startDate) return;

        let endDate = '';
        const matchingExts = (allExtensions || []).filter(
          (e) => (e?.leaveId && e.leaveId === rec.leaveId) || (rec.leaveId && e?.extensionId?.startsWith(rec.leaveId))
        );
        if (matchingExts.length > 0) {
          const sortedExts = [...matchingExts].sort((a, b) =>
            String(b.newExpectedReturnDate || '').localeCompare(String(a.newExpectedReturnDate || ''))
          );
          if (sortedExts[0]?.newExpectedReturnDate) {
            const extRetIso = parseDateToISO(sortedExts[0].newExpectedReturnDate);
            if (extRetIso) {
              endDate = getPreviousCalendarDay(extRetIso);
            }
          }
        }

        if (!endDate) {
          endDate = getRecordActualLeaveEndDate(rec);
        }
        if (!endDate && rec.expectedReturnDate) {
          const expRetIso = parseDateToISO(rec.expectedReturnDate);
          if (expRetIso) {
            endDate = getPreviousCalendarDay(expRetIso);
          }
        }
        if (!endDate) {
          endDate = startDate;
        }

        candidateLeaves.push({
          leaveId: rec.leaveId || '',
          startDate,
          endDate,
          rawRec: rec,
        });
      };

      const processedIds = new Set<string>();
      const processUnique = (rec: any) => {
        const id = rec?.leaveId;
        if (id) {
          if (processedIds.has(id)) return;
          processedIds.add(id);
        }
        processRec(rec);
      };

      (allCombinedLeaveRecords || []).forEach(processUnique);

      // Active leaves
      const activeLeaves = candidateLeaves.filter(
        (l) => l.startDate <= todayIso && todayIso <= l.endDate
      );
      if (activeLeaves.length > 0) {
        return {
          isOnLeave: true,
          isOverdue: false,
          daysOnDuty: 0,
          lastReturnIso: '',
        };
      }

      // Overdue leaves
      const overdueLeaves = candidateLeaves.filter(
        (l) => l.startDate <= todayIso && todayIso > l.endDate
      );
      if (overdueLeaves.length > 0) {
        return {
          isOnLeave: false,
          isOverdue: true,
          daysOnDuty: 0,
          lastReturnIso: '',
        };
      }

      // Present on Duty: search closed return dates
      const closedReturnDates: string[] = [];
      const processClosedRec = (rec: any) => {
        if (!rec) return;
        const rEmp = String(rec.employeeId || '').trim().toLowerCase();
        if (rEmp !== normEmpId) return;

        if (rec.actualReturnDate) {
          const st = String(rec.status || '').toLowerCase();
          if (st === 'returned' || st === 'closed' || closedLeaveIds.has(String(rec.leaveId))) {
            closedReturnDates.push(rec.actualReturnDate);
          }
        }
      };

      (allCombinedLeaveRecords || []).forEach(processClosedRec);
      (allClosures || []).forEach((c) => {
        if (c.employeeId && String(c.employeeId).trim().toLowerCase() === normEmpId && c.actualReturnDate) {
          closedReturnDates.push(c.actualReturnDate);
        }
      });

      if (closedReturnDates.length > 0) {
        closedReturnDates.sort((a, b) => {
          const isoA = parseDateToISO(a) || a;
          const isoB = parseDateToISO(b) || b;
          return isoB.localeCompare(isoA);
        });

        const lastReturnIso = parseDateToISO(closedReturnDates[0]) || closedReturnDates[0];
        const retObj = new Date(lastReturnIso);
        const todayObj = new Date(todayIso);
        const diffTime = todayObj.getTime() - retObj.getTime();
        const diffDays = Math.floor(diffTime / (1000 * 3600 * 24));
        const daysOnDuty = Math.max(0, diffDays + 1);

        return {
          isOnLeave: false,
          isOverdue: false,
          daysOnDuty,
          lastReturnIso,
        };
      }

      // Fallback: calculate inclusive service days from joining date
      let fallbackDays = 0;
      if (emp.joiningDate) {
        const joinIso = parseDateToISO(emp.joiningDate);
        if (joinIso && joinIso <= todayIso) {
          const joinObj = new Date(joinIso);
          const todayObj = new Date(todayIso);
          const diffTime = todayObj.getTime() - joinObj.getTime();
          const diffDays = Math.floor(diffTime / (1000 * 3600 * 24)) + 1;
          fallbackDays = Math.max(0, diffDays);
        }
      }

      return {
        isOnLeave: false,
        isOverdue: false,
        daysOnDuty: fallbackDays,
        lastReturnIso: employeeLastReturnMap.get(emp.employeeId) || '',
      };
    },
    [allClosures, allExtensions, allCombinedLeaveRecords, employeeLastReturnMap]
  );

  // Helper to compute Days on Duty for an employee
  const getDaysOnDuty = useCallback(
    (emp: Employee): number => {
      return getAuthoritativeDaysOnDuty(emp, allCombinedLeaveRecords as any, allClosures);
    },
    [allCombinedLeaveRecords, allClosures]
  );

  // Helper to check if employee is currently On Leave or Overdue
  const isEmployeeOnLeave = useCallback(
    (emp: Employee): boolean => {
      const cat = getAuthoritativeEmployeeCategory(emp, allCombinedLeaveRecords as any, allClosures);
      return cat === 'On Leave' || cat === 'Overdue';
    },
    [allCombinedLeaveRecords, allClosures]
  );

  // Helper to inspect AL, CL, SL quota status for an employee
  const getEmployeeCardLeaveBalances = useCallback(
    (emp: Employee, targetFY: string = selectedFY) => {
      const normEmpId = emp.employeeId.trim().toLowerCase();

      // Find AL (LT-001 or category 'Card Leaves' & AL)
      const alLt = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-001' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'AL' || lt.leaveTypeName === 'Annual Leave'))
      );
      const clLt = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-002' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'CL' || lt.leaveTypeName === 'Casual Leave'))
      );
      const slLt = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-003' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'SL' || lt.leaveTypeName === 'Sick Leave'))
      );

      const setupDoc = quotaSetups.find(
        (s) => (s.employeeId || '').trim().toLowerCase() === normEmpId
      );

      // Check AL
      const alQDoc = employeeQuotas.find(
        (q) =>
          (q.employeeId || '').trim().toLowerCase() === normEmpId &&
          (q.leaveTypeId === 'LT-001' || q.leaveTypeId === alLt?.leaveTypeId)
      );
      const isALConfigured = Boolean(
        alQDoc ||
          (setupDoc?.basicQuotas &&
            (setupDoc.basicQuotas['LT-001'] !== undefined ||
              (alLt?.leaveTypeId && setupDoc.basicQuotas[alLt.leaveTypeId] !== undefined)))
      );

      let alQuota = 0;
      let alCarryForward = 0;
      let alUsed = 0;
      let alRemaining = 0;
      let alEncashed = 0;

      if (isALConfigured && alLt) {
        alQuota = alQDoc
          ? alQDoc.revisedQuota || alQDoc.originalQuota || 0
          : setupDoc?.basicQuotas?.[alLt.leaveTypeId] || setupDoc?.basicQuotas?.['LT-001'] || 0;

        const alCfRec = carryForwardRecords.find(
          (c) =>
            (c.employeeId || '').trim().toLowerCase() === normEmpId &&
            (c.leaveTypeId === 'LT-001' || c.leaveTypeId === alLt.leaveTypeId)
        );
        alCarryForward = alQDoc?.carryForward || alCfRec?.actualCarryForward || 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: emp.employeeId,
          leaveTypeId: alLt.leaveTypeId,
          financialYearId: targetFY,
          leaveRecords: allCombinedLeaveRecords,
          extensions: allExtensions,
          closures: allClosures,
        });
        alUsed = usage.netUsedDays;

        // Authoritative encashment deduction for AL in target FY
        const encRec = encashmentRecords.find(
          (e) =>
            (e.employeeId || '').trim().toLowerCase() === normEmpId &&
            (!e.financialYearId || e.financialYearId === targetFY) &&
            (!e.status || e.status === 'Encashed')
        );
        alEncashed = encRec ? Number(encRec.encashedDays || encRec.annualLeaveEncash || 0) : Number(alQDoc?.encashed || 0);

        alRemaining = alQDoc?.isClosed ? 0 : Math.max(0, alQuota + alCarryForward - alUsed - alEncashed);
      }

      // Check CL
      const clQDoc = employeeQuotas.find(
        (q) =>
          (q.employeeId || '').trim().toLowerCase() === normEmpId &&
          (q.leaveTypeId === 'LT-002' || q.leaveTypeId === clLt?.leaveTypeId)
      );
      const isCLConfigured = Boolean(
        clQDoc ||
          (setupDoc?.basicQuotas &&
            (setupDoc.basicQuotas['LT-002'] !== undefined ||
              (clLt?.leaveTypeId && setupDoc.basicQuotas[clLt.leaveTypeId] !== undefined)))
      );

      let clQuota = 0;
      let clCarryForward = 0;
      let clUsed = 0;
      let clRemaining = 0;

      if (isCLConfigured && clLt) {
        clQuota = clQDoc
          ? clQDoc.revisedQuota || clQDoc.originalQuota || 0
          : setupDoc?.basicQuotas?.[clLt.leaveTypeId] || setupDoc?.basicQuotas?.['LT-002'] || 0;

        const clCfRec = carryForwardRecords.find(
          (c) =>
            (c.employeeId || '').trim().toLowerCase() === normEmpId &&
            (c.leaveTypeId === 'LT-002' || c.leaveTypeId === clLt.leaveTypeId)
        );
        clCarryForward = clQDoc?.carryForward || clCfRec?.actualCarryForward || 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: emp.employeeId,
          leaveTypeId: clLt.leaveTypeId,
          financialYearId: targetFY,
          leaveRecords: allCombinedLeaveRecords,
          extensions: allExtensions,
          closures: allClosures,
        });
        clUsed = usage.netUsedDays;
        clRemaining = clQDoc?.isClosed ? 0 : clQuota + clCarryForward - clUsed;
      }

      // Check SL
      const slQDoc = employeeQuotas.find(
        (q) =>
          (q.employeeId || '').trim().toLowerCase() === normEmpId &&
          (q.leaveTypeId === 'LT-003' || q.leaveTypeId === slLt?.leaveTypeId)
      );
      const isSLConfigured = Boolean(
        slQDoc ||
          (setupDoc?.basicQuotas &&
            (setupDoc.basicQuotas['LT-003'] !== undefined ||
              (slLt?.leaveTypeId && setupDoc.basicQuotas[slLt.leaveTypeId] !== undefined)))
      );

      let slQuota = 0;
      let slCarryForward = 0;
      let slUsed = 0;
      let slRemaining = 0;

      if (isSLConfigured && slLt) {
        slQuota = slQDoc
          ? slQDoc.revisedQuota || slQDoc.originalQuota || 0
          : setupDoc?.basicQuotas?.[slLt.leaveTypeId] || setupDoc?.basicQuotas?.['LT-003'] || 0;

        const slCfRec = carryForwardRecords.find(
          (c) =>
            (c.employeeId || '').trim().toLowerCase() === normEmpId &&
            (c.leaveTypeId === 'LT-003' || c.leaveTypeId === slLt.leaveTypeId)
        );
        slCarryForward = slQDoc?.carryForward || slCfRec?.actualCarryForward || 0;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: emp.employeeId,
          leaveTypeId: slLt.leaveTypeId,
          financialYearId: targetFY,
          leaveRecords: allCombinedLeaveRecords,
          extensions: allExtensions,
          closures: allClosures,
        });
        slUsed = usage.netUsedDays;
        slRemaining = slQDoc?.isClosed ? 0 : slQuota + slCarryForward - slUsed;
      }

      return {
        isALConfigured,
        alQuota,
        alCarryForward,
        alUsed,
        alEncashed,
        alRemaining,
        isCLConfigured,
        clQuota,
        clCarryForward,
        clUsed,
        clRemaining,
        isSLConfigured,
        slQuota,
        slCarryForward,
        slUsed,
        slRemaining,
      };

    },
    [
      leaveTypes,
      quotaSetups,
      employeeQuotas,
      carryForwardRecords,
      encashmentRecords,
      leaveRecords,
      allExtensions,
      allClosures,
      selectedFY,
    ]
  );


  // Filtered active employees for Main Table
  const filteredEmployees = useMemo(() => {
    return activeEmployees.filter((emp) => {
      // 1. Search query (ID or Name)
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const idMatch = emp.employeeId.toLowerCase().includes(q);
        const nameMatch = emp.employeeName.toLowerCase().includes(q);
        if (!idMatch && !nameMatch) return false;
      }

      // 2. Farm
      if (farmFilter !== 'ALL' && emp.farm !== farmFilter) {
        return false;
      }

      // 3. Designation
      if (designationFilter !== 'ALL' && emp.designation !== designationFilter) {
        return false;
      }

      // 4. Employee Status (On Duty / On Leave)
      if (statusFilter !== 'ALL') {
        const onLeave = isEmployeeOnLeave(emp);
        if (statusFilter === 'On Leave' && !onLeave) return false;
        if (statusFilter === 'On Duty' && onLeave) return false;
      }

      // 5. Date of Return
      const lastReturnIso = employeeLastReturnMap.get(emp.employeeId);
      if (dateOfReturnFrom || dateOfReturnTo) {
        if (!lastReturnIso) return false; // Exclude if return date missing
        if (dateOfReturnFrom && lastReturnIso < dateOfReturnFrom) return false;
        if (dateOfReturnTo && lastReturnIso > dateOfReturnTo) return false;
      }

      // 6. Days on Duty
      const dod = getDaysOnDuty(emp);
      if (minDaysOnDuty !== '') {
        const minVal = parseInt(minDaysOnDuty, 10);
        if (!isNaN(minVal) && dod < minVal) return false;
      }
      if (maxDaysOnDuty !== '') {
        const maxVal = parseInt(maxDaysOnDuty, 10);
        if (!isNaN(maxVal) && dod > maxVal) return false;
      }

      return true;
    });
  }, [
    activeEmployees,
    searchQuery,
    farmFilter,
    designationFilter,
    statusFilter,
    dateOfReturnFrom,
    dateOfReturnTo,
    minDaysOnDuty,
    maxDaysOnDuty,
    isEmployeeOnLeave,
    employeeLastReturnMap,
    getDaysOnDuty,
  ]);

  // Reset filters
  const handleResetFilters = () => {
    setSearchQuery('');
    setFarmFilter(defaultFarmFilter);
    setDesignationFilter('ALL');
    setStatusFilter('ALL');
    setDateOfReturnFrom('');
    setDateOfReturnTo('');
    setMinDaysOnDuty('');
    setMaxDaysOnDuty('');
  };



  // Pre-computed map of card leave balances for fast table rendering and sorting
  const employeeCardBalancesMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getEmployeeCardLeaveBalances>>();
    activeEmployees.forEach((emp) => {
      map.set(emp.employeeId, getEmployeeCardLeaveBalances(emp, selectedFY));
    });
    return map;
  }, [activeEmployees, getEmployeeCardLeaveBalances, selectedFY]);

  // =========================================================================
  // TABLE SORTING LOGIC (PART 1)
  // Default sorting: Employee ID in ascending numerical order (1, 2, 3... 9, 10)
  // =========================================================================
  type SortField =
    | 'employeeId'
    | 'employeeName'
    | 'farm'
    | 'designation'
    | 'alRemaining'
    | 'clRemaining'
    | 'slRemaining';
  type SortDirection = 'asc' | 'desc';

  const [sortField, setSortField] = useState<SortField>('employeeId');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  // Natural numeric comparison for Employee IDs (e.g. 1, 2, ... 9, 10, or EMP-2 vs EMP-10)
  const compareEmployeeId = (aId: string = '', bId: string = ''): number => {
    const cleanA = String(aId || '').trim();
    const cleanB = String(bId || '').trim();
    const numA = Number(cleanA);
    const numB = Number(cleanB);
    if (!isNaN(numA) && !isNaN(numB) && cleanA !== '' && cleanB !== '') {
      return numA - numB;
    }
    return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
  };

  // Atomically sorted filtered employees
  const sortedFilteredEmployees = useMemo(() => {
    const list = [...filteredEmployees];
    list.sort((a, b) => {
      let comparison = 0;
      if (sortField === 'employeeId') {
        comparison = compareEmployeeId(a.employeeId, b.employeeId);
      } else if (sortField === 'employeeName') {
        comparison = (a.employeeName || '').localeCompare(b.employeeName || '', undefined, { sensitivity: 'base' });
      } else if (sortField === 'farm') {
        comparison = (a.farm || '').localeCompare(b.farm || '', undefined, { sensitivity: 'base' });
      } else if (sortField === 'designation') {
        comparison = (a.designation || '').localeCompare(b.designation || '', undefined, { sensitivity: 'base' });
      } else if (sortField === 'alRemaining') {
        const cbA = employeeCardBalancesMap.get(a.employeeId);
        const cbB = employeeCardBalancesMap.get(b.employeeId);
        const confA = cbA?.isALConfigured ?? false;
        const confB = cbB?.isALConfigured ?? false;
        if (!confA && !confB) comparison = 0;
        else if (!confA) comparison = 1;
        else if (!confB) comparison = -1;
        else comparison = (cbA?.alRemaining || 0) - (cbB?.alRemaining || 0);
      } else if (sortField === 'clRemaining') {
        const cbA = employeeCardBalancesMap.get(a.employeeId);
        const cbB = employeeCardBalancesMap.get(b.employeeId);
        const confA = cbA?.isCLConfigured ?? false;
        const confB = cbB?.isCLConfigured ?? false;
        if (!confA && !confB) comparison = 0;
        else if (!confA) comparison = 1;
        else if (!confB) comparison = -1;
        else comparison = (cbA?.clRemaining || 0) - (cbB?.clRemaining || 0);
      } else if (sortField === 'slRemaining') {
        const cbA = employeeCardBalancesMap.get(a.employeeId);
        const cbB = employeeCardBalancesMap.get(b.employeeId);
        const confA = cbA?.isSLConfigured ?? false;
        const confB = cbB?.isSLConfigured ?? false;
        if (!confA && !confB) comparison = 0;
        else if (!confA) comparison = 1;
        else if (!confB) comparison = -1;
        else comparison = (cbA?.slRemaining || 0) - (cbB?.slRemaining || 0);
      }

      // Tie-breaker: Always sort by Employee ID in ascending order
      if (comparison === 0 && sortField !== 'employeeId') {
        comparison = compareEmployeeId(a.employeeId, b.employeeId);
      }

      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return list;
  }, [filteredEmployees, sortField, sortDirection, employeeCardBalancesMap]);

  // Render header with sort indicators
  const renderSortHeader = (
    field: SortField,
    label: string,
    align: 'left' | 'right' = 'left',
    widthClass: string = ''
  ) => {
    const isSorted = sortField === field;
    return (
      <th
        className={`px-3.5 py-3 ${widthClass} cursor-pointer hover:bg-slate-100/90 transition select-none group`}
        onClick={() => handleSort(field)}
        title={`Sort by ${label} (${isSorted ? (sortDirection === 'asc' ? 'Descending' : 'Ascending') : 'Ascending'})`}
      >
        <div className={`flex items-center gap-1.5 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
          <span className={isSorted ? 'text-blue-900 font-extrabold' : 'text-slate-600'}>
            {label}
          </span>
          <span className="shrink-0">
            {isSorted ? (
              sortDirection === 'asc' ? (
                <ArrowUp className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
              ) : (
                <ArrowDown className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
              )
            ) : (
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 opacity-40 group-hover:opacity-100 transition" />
            )}
          </span>
        </div>
      </th>
    );
  };

  // =========================================================================
  // AUTHORITATIVE EXPORT CALCULATION HELPERS & STATUS LOGIC (PARTS 4, 5, 6, 7, 8)
  // Single Source of Truth matching AssignLeaveWizard:
  // Strictly three statuses: Assigned (X Days), Available (X Days), Forfeited (X Days)
  // Blank cell if unconfigured / ineligible; numeric values for card leaves.
  // =========================================================================

  const formatStatusWithDays = (
    status: 'Assigned' | 'Available' | 'Forfeited',
    days: number
  ): string => {
    const d = Math.max(0, Math.round(Number(days) || 0));
    const dayText = d === 1 ? '1 Day' : `${d} Days`;
    return `${status} (${dayText})`;
  };

  // 7 Official Gazetted categories in Pakistan Financial Year chronological order (Part 6)
  const OFFICIAL_GAZETTED_CATEGORIES = useMemo(
    () => [
      { key: '14aug', defaultName: '14 August', month: 8, day: 14, defaultLtId: 'LT-GZ-14AUG' },
      { key: '9nov', defaultName: '9 November', month: 11, day: 9, defaultLtId: 'LT-GZ-9NOV' },
      { key: '25dec', defaultName: '25 December', month: 12, day: 25, defaultLtId: 'LT-GZ-25DEC' },
      { key: '5feb', defaultName: '5 February', month: 2, day: 5, defaultLtId: 'LT-GZ-5FEB' },
      { key: '23mar', defaultName: '23 March', month: 3, day: 23, defaultLtId: 'LT-GZ-23MAR' },
      { key: '1may', defaultName: '1 May', month: 5, day: 1, defaultLtId: 'LT-GZ-1MAY' },
      { key: '28may', defaultName: '28 May', month: 5, day: 28, defaultLtId: 'LT-GZ-28MAY' },
    ],
    []
  );

  // Dynamic Gazetted Leave category definitions for selected FY (Part 6)
  const dynamicGazettedColumns = useMemo(() => {
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(selectedFY);
    const fyStartYear = parseInt(fyStart.split('-')[0], 10);
    const fyEndYear = parseInt(fyEnd.split('-')[0], 10);

    return OFFICIAL_GAZETTED_CATEGORIES.map((def) => {
      const year = def.month >= 7 ? fyStartYear : fyEndYear;
      const mm = String(def.month).padStart(2, '0');
      const dd = String(def.day).padStart(2, '0');
      const calculatedDate = `${year}-${mm}-${dd}`;

      const matchedLt = leaveTypes.find((lt) => {
        if (!isGazettedCategory(lt)) return false;
        const n = (lt.leaveTypeName || '').toLowerCase().trim();
        const c = (lt.leaveCode || '').toLowerCase().trim();
        const id = (lt.leaveTypeId || '').toLowerCase().trim();
        return (
          n === def.defaultName.toLowerCase() ||
          n.includes(def.defaultName.toLowerCase()) ||
          c.includes(def.key) ||
          id.includes(def.key)
        );
      });

      const matchedEv = gazettedEvents.find((ev: any) => {
        if (matchedLt && (ev.leaveTypeId === matchedLt.leaveTypeId || ev.leaveCode === matchedLt.leaveCode)) {
          if (ev.financialYearId === selectedFY) return true;
          const d = ev.eventDate || ev.date || '';
          return d >= fyStart && d <= fyEnd;
        }
        const evName = String(ev.eventName || ev.name || '').toLowerCase();
        if (evName.includes(def.defaultName.toLowerCase())) {
          if (ev.financialYearId === selectedFY) return true;
          const d = ev.eventDate || ev.date || '';
          return d >= fyStart && d <= fyEnd;
        }
        return false;
      });

      const eventDate = matchedEv?.eventDate || (matchedEv as any)?.date || calculatedDate;
      const rawEvId = matchedEv?.eventId || (matchedEv as any)?.id || matchedLt?.leaveTypeId || def.defaultLtId;
      const evId = rawEvId.startsWith(selectedFY) ? rawEvId : `${selectedFY}_${rawEvId}`;
      const name = matchedLt?.leaveTypeName || matchedEv?.eventName || def.defaultName;

      return {
        key: def.key,
        name,
        header: `${name} (${selectedFY})`,
        eventDate,
        evId,
        rawEvId,
        leaveType: matchedLt,
        matchingEvent: matchedEv,
        leaveTypeId: matchedLt?.leaveTypeId || def.defaultLtId,
      };
    });
  }, [selectedFY, leaveTypes, gazettedEvents, OFFICIAL_GAZETTED_CATEGORIES]);

  // Current Hijri Year Number and label for the selected Financial Year (Part 7)
  const curHijriNum = useMemo(() => getHijriYearNumber(selectedFY), [selectedFY]);
  const curHijriYearLabel = useMemo(() => `${curHijriNum} AH`, [curHijriNum]);

  // Dynamic Islamic Holiday category definitions for selected FY / Hijri Year (Part 7)
  const dynamicIslamicEvents = useMemo(() => {
    const list: {
      key: string;
      holidayKey: IslamicHolidayKey;
      name: string;
      header: string;
      token: string;
      eventId: string;
      approvedDays: number;
      startDate?: string;
      eventDates?: string[];
      matchingEvent?: IslamicHolidayEvent;
      leaveType?: LeaveType;
    }[] = [];

    // 1. Add canonical holiday keys
    ISLAMIC_HOLIDAY_KEYS.forEach((holidayKey) => {
      const token = getIslamicEventToken(curHijriNum, holidayKey);
      const matchedEv = islamicEvents.find((ev: any) => {
        const evKey = (ev.holidayKey || '').toUpperCase().trim();
        if (evKey !== holidayKey) return false;
        const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
        if (evHNum === curHijriNum) return true;
        if (ev.eventId === token) return true;
        if (ev.financialYearId === selectedFY) return true;
        return false;
      });

      const matchedLt = leaveTypes.find((lt) => {
        if (!isEidIslamicCategory(lt)) return false;
        return getIslamicHolidayKeyFromRecord(lt) === holidayKey;
      });

      const defaultDays =
        matchedEv?.approvedDays !== undefined && matchedEv?.approvedDays !== null && !isNaN(Number(matchedEv.approvedDays)) && Number(matchedEv.approvedDays) > 0
          ? Number(matchedEv.approvedDays)
          : (matchedEv as any)?.days !== undefined && (matchedEv as any)?.days !== null && !isNaN(Number((matchedEv as any).days)) && Number((matchedEv as any).days) > 0
          ? Number((matchedEv as any).days)
          : HOLIDAY_KEY_DEFAULTS[holidayKey]?.defaultDays ||
            matchedLt?.maxAllowedPerRequest ||
            2;
      const name = matchedEv?.eventName || matchedLt?.leaveTypeName || HOLIDAY_KEY_DEFAULTS[holidayKey]?.eventName;
      const eventId = matchedEv?.eventId || token;

      list.push({
        key: holidayKey,
        holidayKey,
        name,
        header: `${name} (${selectedFY})`,
        token,
        eventId,
        approvedDays: defaultDays,
        startDate: matchedEv?.startDate || '',
        eventDates: matchedEv?.eventDates || (matchedEv?.startDate ? [matchedEv.startDate] : []),
        matchingEvent: matchedEv,
        leaveType: matchedLt,
      });
    });

    // 2. Also include any custom Islamic events in islamicEvents that match this Hijri Year or FY
    islamicEvents.forEach((ev: any) => {
      const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
      const matchesHNum = evHNum === curHijriNum || ev.financialYearId === selectedFY;
      if (!matchesHNum) return;
      const evKey = (ev.holidayKey || '').toUpperCase().trim() as IslamicHolidayKey;
      const alreadyInList = list.some((item) => item.eventId === ev.eventId || (evKey && item.holidayKey === evKey));
      if (!alreadyInList) {
        const token = ev.eventId || getIslamicEventToken(curHijriNum, evKey || 'CUSTOM');
        const defaultDays = ev.approvedDays || ev.days || 2;
        const name = ev.eventName || 'Islamic Holiday';
        list.push({
          key: ev.eventId || evKey || name,
          holidayKey: evKey || ('CUSTOM' as any),
          name,
          header: `${name} (${selectedFY})`,
          token,
          eventId: ev.eventId || token,
          approvedDays: defaultDays,
          startDate: ev.startDate || '',
          eventDates: ev.eventDates || (ev.startDate ? [ev.startDate] : []),
          matchingEvent: ev,
          leaveType: undefined,
        });
      }
    });

    return list;
  }, [curHijriNum, selectedFY, islamicEvents, leaveTypes]);

  // Authoritative Gazetted Leave Status (Part 6)
  const getGazettedExportStatus = (
    emp: Employee,
    gazItem: (typeof dynamicGazettedColumns)[0],
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const isEmpEligible = (emp as any).gazettedEligible !== false;
    const { eventDate, evId, rawEvId, leaveTypeId, leaveType: lt } = gazItem;

    // 1. Check Forfeitures FIRST
    const isForfeited = forfeitureRecords.some((f) => {
      if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('gazetted')) return false;

      const fFY = f.financialYearId || '';
      if (fFY && fFY !== targetFY) return false;

      const opp = f.opportunityId || '';
      const fId = f.id || '';
      const fLt = f.leaveTypeId || '';

      if (opp === evId || opp === rawEvId || opp === leaveTypeId || opp === `${targetFY}_${leaveTypeId}`) return true;
      if (fId === `${emp.employeeId}_${evId}` || fId === `${emp.employeeId}_${rawEvId}` || fId === `${emp.employeeId}_${targetFY}_${leaveTypeId}`) return true;
      if (fLt && (fLt === leaveTypeId || fLt === evId || fLt === rawEvId)) return true;
      return false;
    });

    if (isForfeited) {
      const fRec = forfeitureRecords.find((f) => {
        if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
        const opp = f.opportunityId || '';
        return opp === evId || opp === rawEvId || opp === leaveTypeId;
      });
      const days = (fRec as any)?.days || (fRec as any)?.forfeitedDays || 1;
      return formatStatusWithDays('Forfeited', days);
    }

    // 2. Check allCombinedLeaveRecords strictly within targetFY
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFY);
    let assignedDays = 0;
    const isAssigned = allCombinedLeaveRecords.some((rec) => {
      if (!rec || (rec.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected' || st === 'deleted') return false;

      const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
      const recMatchesFY = !recFY || recFY === targetFY || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);
      if (!recMatchesFY) return false;

      const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
      if (Array.isArray(allocs) && allocs.length > 0) {
        const match = allocs.find((a: any) => {
          if (!a) return false;
          const isGaz = isGazettedCategory(a.category || a.leaveTypeName) || isGazettedCategory((rec as any).category);
          if (!isGaz) return false;

          const allocFY = a.financialYearId || recFY;
          if (allocFY && allocFY !== targetFY) return false;

          if (a.token === evId || a.opportunityId === evId || a.eventId === evId || a.token === rawEvId || a.eventId === rawEvId) return true;
          if (Array.isArray(a.consumedEntitlements) && (a.consumedEntitlements.includes(evId) || a.consumedEntitlements.includes(rawEvId) || a.consumedEntitlements.includes(leaveTypeId))) return true;
          if (allocFY === targetFY && a.leaveTypeId === leaveTypeId) return true;
          return false;
        });
        if (match) {
          assignedDays = Number(match.days || match.allocatedDays || 1);
          return true;
        }
      }

      if (
        isGazettedCategory((rec as any).category) &&
        recMatchesFY &&
        (
          (rec as any).token === evId ||
          (rec as any).token === rawEvId ||
          (Array.isArray((rec as any).consumedEntitlements) && ((rec as any).consumedEntitlements.includes(evId) || (rec as any).consumedEntitlements.includes(rawEvId))) ||
          ((rec as any).leaveTypeId === leaveTypeId && recFY === targetFY)
        )
      ) {
        assignedDays = Number(rec.totalDays || rec.leaveDays || 1);
        return true;
      }

      return false;
    });

    if (isAssigned) {
      return formatStatusWithDays('Assigned', assignedDays || 1);
    }

    // 3. Eligibility Check
    if (!isEmpEligible) return '';

    const cleanJoiningIso = parseDateToISO(emp.joiningDate);
    const cleanEventIso = parseDateToISO(eventDate) || eventDate;
    if (cleanJoiningIso && cleanEventIso && cleanJoiningIso > cleanEventIso) {
      return '';
    }

    const gzMinService = typeof lt?.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
      ? Math.max(0, lt.minimumServiceDays)
      : 1;
    const todayIso = new Date().toISOString().split('T')[0];
    const totalServiceDays = cleanJoiningIso ? calculateEmployeeServiceDays(cleanJoiningIso, todayIso) : 0;
    if (totalServiceDays < gzMinService) {
      return '';
    }

    return formatStatusWithDays('Available', 1);
  };

  // Authoritative Islamic Holiday Status (Part 7)
  const getIslamicExportStatus = (
    emp: Employee,
    islItem: (typeof dynamicIslamicEvents)[0],
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const isEmpEligible = (emp as any).islamicEligible !== false;
    const { holidayKey, token, eventId, approvedDays, matchingEvent, leaveType: matchingLt } = islItem;

    // 1. Check Forfeitures FIRST (strict Hijri year match)
    const isForfeited = forfeitureRecords.some((f) => {
      if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('islamic') && !fCat.includes('eid')) return false;

      const fFY = String(f.financialYearId || '');
      const fHNum = getHijriYearNumber(fFY) || getHijriYearNumber(f.opportunityId) || parseInt(fFY.replace(/[^0-9]/g, ''), 10);
      if (fHNum && fHNum !== curHijriNum) return false;
      if (fFY && fFY !== targetFY && fFY !== curHijriYearLabel && !fFY.includes(String(curHijriNum))) return false;

      const opp = (f.opportunityId || '').toUpperCase().trim();
      const fId = (f.id || '').toUpperCase().trim();
      const tokenUpper = token.toUpperCase().trim();
      const evIdUpper = (eventId || '').toUpperCase().trim();

      if (opp === tokenUpper || opp === evIdUpper) return true;
      if (fId === `${emp.employeeId.toUpperCase()}_${tokenUpper}` || fId === `${emp.employeeId.toUpperCase()}_${evIdUpper}`) return true;
      return false;
    });

    if (isForfeited) {
      const fRec = forfeitureRecords.find((f) => {
        if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
        const opp = (f.opportunityId || '').toUpperCase().trim();
        return opp === token.toUpperCase() || opp === eventId.toUpperCase();
      });
      const days = (fRec as any)?.days || (fRec as any)?.forfeitedDays || approvedDays || 0;
      return formatStatusWithDays('Forfeited', days);
    }

    // 2. Check allCombinedLeaveRecords strictly matching current Hijri year
    let assignedDays = 0;
    const isAssigned = allCombinedLeaveRecords.some((rec) => {
      if (!rec || (rec.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected' || st === 'deleted') return false;

      const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
      if (Array.isArray(allocs) && allocs.length > 0) {
        const match = allocs.find((a: any) => {
          if (!a) return false;
          const aDays = Number(a.days || a.allocatedDays || a.approvedDays || a.leaveDays || 0);
          if (aDays <= 0 && Number(rec.totalLeaveDays || rec.leaveDays || rec.totalDays || 0) <= 0) return false;

          const aLtId = String(a.leaveTypeId || '').toUpperCase().trim();
          if (
            aLtId === 'LT-001' || aLtId === 'LT-002' || aLtId === 'LT-003' || aLtId === 'LT-004' || aLtId === 'LT-005' ||
            aLtId === 'AL' || aLtId === 'CL' || aLtId === 'SL' || aLtId === 'LWP' ||
            aLtId.startsWith('LT-MO') || aLtId.startsWith('LT-GZ')
          ) return false;
          const aCat = String(a.category || '').toLowerCase();
          if (aCat.includes('card') || aCat.includes('monthly') || aCat.includes('gazetted')) return false;

          if (a.eventId && eventId && a.eventId === eventId) {
            const aHNum = getHijriYearFromRecord(a);
            if (!aHNum || aHNum === curHijriNum) return true;
          }
          if (a.token === token || (Array.isArray(a.consumedEntitlements) && a.consumedEntitlements.includes(token))) {
            return true;
          }

          return isRecordMatchForIslamicEvent(
            a,
            matchingEvent || { eventId, holidayKey, hijriYear: curHijriYearLabel, financialYearId: targetFY },
            curHijriNum,
            holidayKey
          );
        });

        if (match) {
          assignedDays = Number(
            match.days ||
            match.allocatedDays ||
            match.approvedDays ||
            match.leaveDays ||
            rec.totalLeaveDays ||
            rec.leaveDays ||
            rec.totalDays ||
            approvedDays ||
            0
          );
          return true;
        }
      }

      // Fallback check for root leave record without allocs array
      const recCat = String((rec as any).category || '').toLowerCase();
      const recLtId = String((rec as any).leaveTypeId || '').toUpperCase().trim();
      if (
        !recCat.includes('card') && !recCat.includes('monthly') && !recCat.includes('gazetted') &&
        !recLtId.startsWith('LT-MO') && !recLtId.startsWith('LT-GZ') &&
        recLtId !== 'LT-001' && recLtId !== 'LT-002' && recLtId !== 'LT-003' && recLtId !== 'LT-004' && recLtId !== 'LT-005'
      ) {
        const recKey = getIslamicHolidayKeyFromRecord(rec);
        const recToken = String((rec as any).token || (rec as any).opportunityId || '').trim();
        const recEventId = String((rec as any).eventId || '').trim();
        const recConsumed = Array.isArray((rec as any).consumedEntitlements)
          ? (rec as any).consumedEntitlements.map((c: any) => String(c).trim())
          : [];

        const isRootMatch =
          (recKey && recKey === holidayKey) ||
          recToken === token ||
          recEventId === eventId ||
          recConsumed.includes(token) ||
          isRecordMatchForIslamicEvent(
            rec,
            matchingEvent || { eventId, holidayKey, hijriYear: curHijriYearLabel, financialYearId: targetFY },
            curHijriNum,
            holidayKey
          );

        if (isRootMatch) {
          const recHNum = getHijriYearFromRecord(rec);
          if (!recHNum || recHNum === curHijriNum) {
            assignedDays = Number(
              rec.totalLeaveDays ||
              rec.leaveDays ||
              rec.totalDays ||
              rec.days ||
              rec.approvedDays ||
              approvedDays ||
              0
            );
            return true;
          }
        }
      }

      return false;
    });

    if (isAssigned) {
      return formatStatusWithDays('Assigned', assignedDays || approvedDays);
    }

    // 3. Eligibility Check
    if (!isEmpEligible) return '';

    const eventDate = matchingEvent?.startDate || (matchingEvent?.eventDates && matchingEvent.eventDates[0]);
    if (eventDate) {
      const cleanJoiningIso = parseDateToISO(emp.joiningDate);
      const cleanEventIso = parseDateToISO(eventDate);
      if (cleanJoiningIso && cleanEventIso && cleanJoiningIso > cleanEventIso) {
        return '';
      }
    }

    const islMinService = typeof matchingLt?.minimumServiceDays === 'number' && !isNaN(matchingLt.minimumServiceDays)
      ? Math.max(0, matchingLt.minimumServiceDays)
      : 1;
    const todayIso = new Date().toISOString().split('T')[0];
    const serviceCheck = matchingLt ? checkLeaveServiceEligibility(emp, matchingLt, todayIso) : { eligible: true };
    if (!serviceCheck.eligible) {
      return '';
    }

    return formatStatusWithDays('Available', approvedDays);
  };

  // Authoritative Monthly Off Status (Part 5)
  const getMonthlyOffExportStatus = (
    emp: Employee,
    meta: (typeof CANONICAL_MONTH_MAPPINGS)[0],
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const token = getFinancialYearMonthToken(meta, targetFY); // Corrected: meta first, targetFY second!
    const rawToken = meta.monthToken; // e.g. "07"
    const canonicalId = meta.canonicalId; // e.g. "LT-MO-JUL"
    const canonicalCode = meta.canonicalCode; // e.g. "JUL-OFF"
    const fyToken = `${targetFY}_${rawToken}`; // e.g. "FY-2026-27_07"
    const fyCanonical = `${targetFY}_${canonicalId}`; // e.g. "FY-2026-27_LT-MO-JUL"
    const empAllowance = getDesignationMonthlyOffAllowance(emp.designation, designationConfigs);

    // 1. Check Forfeitures FIRST
    const isForfeited = forfeitureRecords.some((f) => {
      if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('monthly') && !fCat.includes('mo')) return false;

      const fFY = f.financialYearId || '';
      if (fFY && fFY !== targetFY) return false;

      const opp = String(f.opportunityId || f.leaveTypeId || (f as any).token || '').trim();
      return (
        opp === rawToken ||
        opp === token ||
        opp === fyToken ||
        opp === canonicalId ||
        opp === canonicalCode ||
        opp === fyCanonical ||
        ((f as any).monthNumber !== undefined && (f as any).monthNumber === meta.monthNumber)
      );
    });

    if (isForfeited) {
      const fRec = forfeitureRecords.find((f) => {
        if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
        const opp = String(f.opportunityId || f.leaveTypeId || (f as any).token || '').trim();
        return (
          opp === rawToken ||
          opp === token ||
          opp === fyToken ||
          opp === canonicalId ||
          opp === canonicalCode ||
          opp === fyCanonical ||
          ((f as any).monthNumber !== undefined && (f as any).monthNumber === meta.monthNumber)
        );
      });
      const days = (fRec as any)?.days || (fRec as any)?.forfeitedDays || empAllowance;
      return formatStatusWithDays('Forfeited', days);
    }

    // 2. Check allCombinedLeaveRecords strictly within targetFY
    let assignedDays = 0;
    const isAssigned = allCombinedLeaveRecords.some((rec) => {
      if (!rec || (rec.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected' || st === 'deleted' || st === 'voided') return false;

      const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
      const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFY);
      const recMatchesFY = !recFY || recFY === targetFY || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);
      if (!recMatchesFY) return false;

      const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
      if (Array.isArray(allocs) && allocs.length > 0) {
        const match = allocs.find((a: any) => {
          if (!a) return false;
          const isMo = isMonthlyOffCategory(a.category || a.leaveTypeName) || isMonthlyOffLeaveType(a);
          if (!isMo) return false;

          const allocFY = a.financialYearId || recFY;
          if (allocFY && allocFY !== targetFY) return false;

          const aToken = String(a.token || a.opportunityId || '').trim();
          const aLtId = String(a.leaveTypeId || '').trim();
          const aMonthToken = String(a.monthToken || '').trim();
          const consumed = Array.isArray(a.consumedEntitlements) ? a.consumedEntitlements.map((c: any) => String(c).trim()) : [];

          if (
            aToken === token ||
            aToken === rawToken ||
            aToken === fyToken ||
            aMonthToken === rawToken ||
            aLtId === canonicalId ||
            aLtId === canonicalCode ||
            a.monthNumber === meta.monthNumber
          ) {
            return true;
          }

          if (consumed.includes(token) || consumed.includes(rawToken) || consumed.includes(canonicalId) || consumed.includes(fyToken)) {
            return true;
          }

          return false;
        });
        if (match) {
          assignedDays = Number(match.days || match.allocatedDays || 1);
          return true;
        }
      }

      if (
        (isMonthlyOffCategory((rec as any).category) || isMonthlyOffLeaveType(rec)) &&
        recMatchesFY
      ) {
        const recToken = String((rec as any).token || (rec as any).opportunityId || '').trim();
        const recConsumed = Array.isArray((rec as any).consumedEntitlements) ? (rec as any).consumedEntitlements.map((c: any) => String(c).trim()) : [];
        if (
          recToken === token ||
          recToken === rawToken ||
          recToken === fyToken ||
          (rec as any).leaveTypeId === canonicalId ||
          (rec as any).monthNumber === meta.monthNumber ||
          recConsumed.includes(token) ||
          recConsumed.includes(rawToken) ||
          recConsumed.includes(canonicalId)
        ) {
          assignedDays = Number(rec.totalDays || rec.leaveDays || 1);
          return true;
        }
      }

      return false;
    });

    if (isAssigned) {
      return formatStatusWithDays('Assigned', assignedDays || 1);
    }

    // 3. Eligibility Check
    if ((emp as any).monthlyOffEligible === false) return '';

    const moMinService = getMonthlyOffMinimumServiceDays(leaveTypes, token);
    const monthEndDate = getMonthTokenEndDate(token);

    // If employee joined after this month ended, they were not with the farm in this month -> Blank ("")
    if (emp.joiningDate) {
      const joinIso = parseDateToISO(emp.joiningDate);
      if (joinIso && joinIso > monthEndDate) {
        return '';
      }
    }

    // Check service tenure as of monthEndDate (or todayIso for current/past months)
    const todayIso = new Date().toISOString().split('T')[0];
    const calcRefDate = monthEndDate < todayIso ? monthEndDate : todayIso;
    const effectiveStart = (emp as any).monthlyOffEffectiveDate || emp.joiningDate;

    if (effectiveStart) {
      const startIso = parseDateToISO(effectiveStart);
      if (startIso) {
        const tenureInDays = calculateEmployeeServiceDays(startIso, calcRefDate);
        if (tenureInDays < moMinService) {
          return '';
        }
      }
    }

    return formatStatusWithDays('Available', empAllowance);
  };

  // =========================================================================
  // MAIN EXCEL EXPORT WORKFLOW WITH SELECTABLE COLUMNS (PARTS 1, 2, 3, 4, 5, 6, 7)
  // Preserves 3 sections and column order: Carried Forward, Current Quota, Encashed (AL only), Used, Remaining Balance
  // =========================================================================
  const [selectedExportColumns, setSelectedExportColumns] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {
      // Section 1: Employee Information
      empId: true,
      empName: true,
      farm: true,
      designation: true,
      dateOfReturn: true,
      daysOnDuty: true,
      // Section 2: Card Leaves - AL
      alCarryForward: true,
      alQuota: true,
      alEncashed: true,
      alUsed: true,
      alRemaining: true,
      // Section 2: Card Leaves - CL
      clCarryForward: true,
      clQuota: true,
      clUsed: true,
      clRemaining: true,
      // Section 2: Card Leaves - SL
      slCarryForward: true,
      slQuota: true,
      slUsed: true,
      slRemaining: true,
      // Section 3: Master Categories
      monthlyOff: true,
      gazettedLeaves: true,
      islamicHolidays: true,
    };

    // Add all 12 Monthly Off keys
    CANONICAL_MONTH_MAPPINGS.forEach((m) => {
      init[`mo_${m.monthToken}`] = true;
    });

    // Add all 7 Gazetted keys
    OFFICIAL_GAZETTED_CATEGORIES.forEach((g) => {
      init[`gaz_${g.key}`] = true;
    });

    // Add Islamic keys
    ISLAMIC_HOLIDAY_KEYS.forEach((k) => {
      init[`isl_${k}`] = true;
    });

    return init;
  });

  const handleToggleAllExportColumns = (select: boolean) => {
    const updated: Record<string, boolean> = {};
    Object.keys(selectedExportColumns).forEach((k) => {
      updated[k] = select;
    });
    CANONICAL_MONTH_MAPPINGS.forEach((m) => {
      updated[`mo_${m.monthToken}`] = select;
    });
    OFFICIAL_GAZETTED_CATEGORIES.forEach((g) => {
      updated[`gaz_${g.key}`] = select;
    });
    dynamicIslamicEvents.forEach((ev) => {
      updated[`isl_${ev.key}`] = select;
    });
    setSelectedExportColumns(updated);
  };

  const handleToggleMonthlyOffCategory = (checked: boolean) => {
    setSelectedExportColumns((prev) => {
      const next: Record<string, boolean> = { ...prev, monthlyOff: checked };
      CANONICAL_MONTH_MAPPINGS.forEach((m) => {
        next[`mo_${m.monthToken}`] = checked;
      });
      return next;
    });
  };

  const handleToggleGazettedCategory = (checked: boolean) => {
    setSelectedExportColumns((prev) => {
      const next: Record<string, boolean> = { ...prev, gazettedLeaves: checked };
      OFFICIAL_GAZETTED_CATEGORIES.forEach((g) => {
        next[`gaz_${g.key}`] = checked;
      });
      return next;
    });
  };

  const handleToggleIslamicCategory = (checked: boolean) => {
    setSelectedExportColumns((prev) => {
      const next: Record<string, boolean> = { ...prev, islamicHolidays: checked };
      dynamicIslamicEvents.forEach((ev) => {
        next[`isl_${ev.key}`] = checked;
      });
      return next;
    });
  };

  const handleExecuteMainExcelExport = () => {
    const columns: { header: string; key: string; width: number }[] = [];

    // Section 1: Employee Information
    if (selectedExportColumns.empId) columns.push({ header: 'Employee ID', key: 'empId', width: 14 });
    if (selectedExportColumns.empName) columns.push({ header: 'Employee Name', key: 'empName', width: 22 });
    if (selectedExportColumns.farm) columns.push({ header: 'Farm', key: 'farm', width: 12 });
    if (selectedExportColumns.designation) columns.push({ header: 'Designation', key: 'designation', width: 18 });
    if (selectedExportColumns.dateOfReturn) columns.push({ header: 'Date of Return', key: 'dateOfReturn', width: 15 });
    if (selectedExportColumns.daysOnDuty) columns.push({ header: 'Days on Duty', key: 'daysOnDuty', width: 14 });

    // Section 2: Card Leave Balances
    // Annual Leave (AL) sequence: 1. Carried Forward, 2. Current Quota, 3. Encashed, 4. Used, 5. Remaining Balance
    if (selectedExportColumns.alCarryForward) columns.push({ header: 'AL Carried Forward', key: 'alCarryForward', width: 18 });
    if (selectedExportColumns.alQuota) columns.push({ header: 'AL Current Quota', key: 'alQuota', width: 18 });
    if (selectedExportColumns.alEncashed) columns.push({ header: 'AL Encashed', key: 'alEncashed', width: 16 });
    if (selectedExportColumns.alUsed) columns.push({ header: 'AL Used', key: 'alUsed', width: 14 });
    if (selectedExportColumns.alRemaining) columns.push({ header: 'AL Remaining Balance', key: 'alRemaining', width: 22 });

    // Casual Leave (CL) sequence: 1. Carried Forward, 2. Current Quota, 3. Used, 4. Remaining Balance (No Encashed)
    if (selectedExportColumns.clCarryForward) columns.push({ header: 'CL Carried Forward', key: 'clCarryForward', width: 18 });
    if (selectedExportColumns.clQuota) columns.push({ header: 'CL Current Quota', key: 'clQuota', width: 18 });
    if (selectedExportColumns.clUsed) columns.push({ header: 'CL Used', key: 'clUsed', width: 14 });
    if (selectedExportColumns.clRemaining) columns.push({ header: 'CL Remaining Balance', key: 'clRemaining', width: 22 });

    // Sick Leave (SL) sequence: 1. Carried Forward, 2. Current Quota, 3. Used, 4. Remaining Balance (No Encashed)
    if (selectedExportColumns.slCarryForward) columns.push({ header: 'SL Carried Forward', key: 'slCarryForward', width: 18 });
    if (selectedExportColumns.slQuota) columns.push({ header: 'SL Current Quota', key: 'slQuota', width: 18 });
    if (selectedExportColumns.slUsed) columns.push({ header: 'SL Used', key: 'slUsed', width: 14 });
    if (selectedExportColumns.slRemaining) columns.push({ header: 'SL Remaining Balance', key: 'slRemaining', width: 22 });

    // Section 3: Other Leave Categories
    // Dynamic Monthly Off (All 12 Months)
    CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
      const colKey = `mo_${meta.monthToken}`;
      if (selectedExportColumns[colKey] ?? selectedExportColumns.monthlyOff) {
        columns.push({ header: `${meta.monthName} Off (${selectedFY})`, key: colKey, width: 20 });
      }
    });

    // Dynamic Gazetted Leaves (All 7 Categories)
    dynamicGazettedColumns.forEach((gazItem) => {
      const colKey = `gaz_${gazItem.key}`;
      if (selectedExportColumns[colKey] ?? selectedExportColumns.gazettedLeaves) {
        columns.push({ header: gazItem.header, key: colKey, width: 22 });
      }
    });

    // Dynamic Islamic Holidays
    dynamicIslamicEvents.forEach((islItem) => {
      const colKey = `isl_${islItem.key}`;
      if (selectedExportColumns[colKey] ?? selectedExportColumns.islamicHolidays) {
        columns.push({ header: islItem.header, key: colKey, width: 22 });
      }
    });

    // Critical Requirement: Export ONLY employees matching active filters in sorted order
    const rows = sortedFilteredEmployees.map((emp) => {
      const cb = employeeCardBalancesMap.get(emp.employeeId) || getEmployeeCardLeaveBalances(emp);
      const dutyInfo = getAuthoritativeDutyStatusInfo(emp);

      // Blank values rule (Part 3): If not configured / missing, keep empty string ("").
      // Zero values rule (Part 3): If actual numeric value is 0, display 0.
      const r: Record<string, any> = {
        // Section 1: Employee Information
        empId: emp.employeeId || '',
        empName: emp.employeeName || '',
        farm: emp.farm || '',
        designation: emp.designation || '',
        dateOfReturn: dutyInfo.lastReturnIso ? formatDate(dutyInfo.lastReturnIso) : '',
        daysOnDuty: typeof dutyInfo.daysOnDuty === 'number' && !isNaN(dutyInfo.daysOnDuty) ? dutyInfo.daysOnDuty : '',

        // Section 2: Card Leaves
        // AL
        alCarryForward: cb.isALConfigured ? cb.alCarryForward : '',
        alQuota: cb.isALConfigured ? cb.alQuota : '',
        alEncashed: cb.isALConfigured ? cb.alEncashed : '',
        alUsed: cb.isALConfigured ? cb.alUsed : '',
        alRemaining: cb.isALConfigured ? cb.alRemaining : '',

        // CL
        clCarryForward: cb.isCLConfigured ? cb.clCarryForward : '',
        clQuota: cb.isCLConfigured ? cb.clQuota : '',
        clUsed: cb.isCLConfigured ? cb.clUsed : '',
        clRemaining: cb.isCLConfigured ? cb.clRemaining : '',

        // SL
        slCarryForward: cb.isSLConfigured ? cb.slCarryForward : '',
        slQuota: cb.isSLConfigured ? cb.slQuota : '',
        slUsed: cb.isSLConfigured ? cb.slUsed : '',
        slRemaining: cb.isSLConfigured ? cb.slRemaining : '',
      };

      // Section 3: Monthly Off (All 12 Months)
      CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
        const colKey = `mo_${meta.monthToken}`;
        if (selectedExportColumns[colKey] ?? selectedExportColumns.monthlyOff) {
          r[colKey] = getMonthlyOffExportStatus(emp, meta, selectedFY);
        }
      });

      // Section 3: Gazetted Leaves (All 7 Categories)
      dynamicGazettedColumns.forEach((gazItem) => {
        const colKey = `gaz_${gazItem.key}`;
        if (selectedExportColumns[colKey] ?? selectedExportColumns.gazettedLeaves) {
          r[colKey] = getGazettedExportStatus(emp, gazItem, selectedFY);
        }
      });

      // Section 3: Islamic Holidays (Dynamic Events)
      dynamicIslamicEvents.forEach((islItem) => {
        const colKey = `isl_${islItem.key}`;
        if (selectedExportColumns[colKey] ?? selectedExportColumns.islamicHolidays) {
          r[colKey] = getIslamicExportStatus(emp, islItem, selectedFY);
        }
      });

      return r;
    });

    const headers = columns.map((c) => c.header);
    const dataRows = rows.map((r) =>
      columns.map((c) => {
        const val = r[c.key];
        if (val === null || val === undefined) return '';
        return val;
      })
    );

    const sheetData = [
      ["K&N's GP POULTRY FARM LEAVE MANAGEMENT SYSTEM"],
      [`LEAVE BALANCES REPORT - Financial Year: ${selectedFY}`],
      [`Generated On: ${new Date().toLocaleString()}`],
      [],
      headers,
      ...dataRows,
    ];

    const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
    worksheet['!cols'] = columns.map((c) => ({ wch: c.width || 18 }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Leave Balances');

    // Reliable Excel workbook generation & direct binary download (Part 8)
    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Leave_Balances_Export_${selectedFY}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setIsExportModalOpen(false);
  };



  // =========================================================================
  // STANDALONE VIEW: EMPLOYEE LEAVE CARD FULL-PAGE VIEW
  // =========================================================================
  if (selectedLeaveCardEmployee) {
    return (
      <LeaveCardPage
        employee={selectedLeaveCardEmployee}
        onBack={handleBackFromLeaveCard}
      />
    );
  }

  // =========================================================================
  // VIEW 1: LEAVE BALANCES MAIN PAGE VIEW
  // =========================================================================
  return (
    <div className="space-y-6">
      {/* Top Banner Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-600" />
              Leave Balances
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {selectedFY}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live employee roster showing actual remaining AL/CL/SL balances for active staff.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-300">
              <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Financial Year:</span>
              <select
                value={selectedFY}
                onChange={(e) => setSelectedFY(e.target.value)}
                className="bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer shadow-2xs"
                aria-label="Select Financial Year"
              >
                {Array.from(new Set([selectedFY, defaultFY, ...availableFYs]))
                  .filter(Boolean)
                  .sort((a, b) => b.localeCompare(a))
                  .map((fy, idx) => (
                    <option key={`fy-${fy}-${idx}`} value={fy}>
                      {fy} {fy === defaultFY ? '(Current)' : ''}
                    </option>
                  ))}
              </select>
            </div>

            <button
              type="button"
              onClick={fetchSupplementaryData}
              disabled={loading}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-500' : ''}`} />
              <span>Refresh Balances</span>
            </button>
            <button
              type="button"
              onClick={() => setIsExportModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Excel</span>
            </button>
          </div>
        </div>

        {/* Filter Controls (Order 1 to 6) */}
        <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-blue-600" />
              Filters
            </span>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline"
            >
              Reset Filters
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            {/* Search Staff */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Search Staff
              </label>
              <div className="relative">
                <input
                  type="text"
                  data-search-box="true"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Employee ID or Name..."
                  className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
            </div>

            {/* Farm */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Farm
              </label>
              <select
                value={farmFilter}
                disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
                onChange={(e) => setFarmFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-100"
              >
                {(effectiveAllFarms || accessibleFarms.length > 1) && (
                  <option value="ALL">{effectiveAllFarms ? 'All GP Farms' : 'All Assigned Farms'}</option>
                )}
                {accessibleFarms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* Designation */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Designation
              </label>
              <select
                value={designationFilter}
                onChange={(e) => setDesignationFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="ALL">All Designations</option>
                {designationsList.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            {/* Duty Status */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Duty Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="ALL">All Statuses</option>
                <option value="On Duty">On Duty</option>
                <option value="On Leave">On Leave</option>
              </select>
            </div>

            {/* Date of Return */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Date of Return (From - To)
              </label>
              <div className="flex items-center gap-1">
                <DateInput
                  value={dateOfReturnFrom}
                  onChange={(e) => setDateOfReturnFrom(e.target.value)}
                  placeholder="From"
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-[11px]"
                />
                <DateInput
                  value={dateOfReturnTo}
                  onChange={(e) => setDateOfReturnTo(e.target.value)}
                  placeholder="To"
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-[11px]"
                />
              </div>
            </div>

            {/* Days on Duty */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Days on Duty (Min - Max)
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  value={minDaysOnDuty}
                  onChange={(e) => setMinDaysOnDuty(e.target.value)}
                  placeholder="Min"
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs"
                />
                <input
                  type="number"
                  min={0}
                  value={maxDaysOnDuty}
                  onChange={(e) => setMaxDaysOnDuty(e.target.value)}
                  placeholder="Max"
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Employee Data Table */}
      {(() => {
        const totalBalanceRecords = sortedFilteredEmployees.length;
        const totalBalancePages = Math.ceil(totalBalanceRecords / pageSize) || 1;
        const validBalanceCurrentPage = Math.min(Math.max(1, currentPage), totalBalancePages);
        const startIdx = (validBalanceCurrentPage - 1) * pageSize;
        const paginatedEmployees = sortedFilteredEmployees.slice(startIdx, startIdx + pageSize);

        return (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <span className="text-xs font-bold text-slate-700">
                Active Staff Roster ({totalBalanceRecords} Employee{totalBalanceRecords === 1 ? '' : 's'})
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                Financial Year: {selectedFY}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs" style={{ tableLayout: 'auto' }}>
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold select-none">
                    {renderSortHeader('employeeId', 'Employee ID', 'left', 'w-32 whitespace-nowrap')}
                    {renderSortHeader('employeeName', 'Employee Name', 'left', 'w-48')}
                    {renderSortHeader('farm', 'Farm', 'left', 'w-32')}
                    {renderSortHeader('designation', 'Designation', 'left', 'w-44')}
                    {renderSortHeader('alRemaining', 'AL Balance', 'right', 'w-28 whitespace-nowrap')}
                    {renderSortHeader('clRemaining', 'CL Balance', 'right', 'w-28 whitespace-nowrap')}
                    {renderSortHeader('slRemaining', 'SL Balance', 'right', 'w-28 whitespace-nowrap')}
                    <th className="px-3.5 py-3 text-center whitespace-nowrap w-32 cursor-default text-slate-600 font-bold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {paginatedEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No active employees match the selected filter criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedEmployees.map((emp) => {
                      const cardBalances = employeeCardBalancesMap.get(emp.employeeId) || getEmployeeCardLeaveBalances(emp);

                      return (
                        <tr key={emp.employeeId} className="hover:bg-slate-50/80 transition">
                          {/* 1. Employee ID */}
                          <td className="px-3.5 py-3 font-mono font-bold text-blue-600 whitespace-nowrap">
                            {emp.employeeId}
                          </td>

                          {/* 2. Employee Name */}
                          <td className="px-3 py-3 font-bold text-slate-900 break-words">
                            {emp.employeeName}
                          </td>

                          {/* 3. Farm */}
                          <td className="px-3 py-3 text-slate-600 break-words">
                            {emp.farm}
                          </td>

                          {/* 4. Designation */}
                          <td className="px-3 py-3 text-slate-600 break-words">
                            {emp.designation}
                          </td>

                          {/* 5. AL Balance */}
                          <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                            {cardBalances.isALConfigured ? (
                              <span className="font-extrabold text-blue-900 text-sm">
                                {cardBalances.alRemaining}
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                Quota Not Configured
                              </span>
                            )}
                          </td>

                          {/* 6. CL Balance */}
                          <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                            {cardBalances.isCLConfigured ? (
                              <span className="font-extrabold text-blue-900 text-sm">
                                {cardBalances.clRemaining}
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                Quota Not Configured
                              </span>
                            )}
                          </td>

                          {/* 7. SL Balance */}
                          <td className="px-3 py-3 text-right font-mono whitespace-nowrap">
                            {cardBalances.isSLConfigured ? (
                              <span className="font-extrabold text-blue-900 text-sm">
                                {cardBalances.slRemaining}
                              </span>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                Quota Not Configured
                              </span>
                            )}
                          </td>

                          {/* 8. Actions */}
                          <td className="px-3.5 py-3 whitespace-nowrap text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleOpenBalanceDetail(emp, selectedFY)}
                                className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-lg border border-blue-200 transition cursor-pointer text-[11px] whitespace-nowrap"
                              >
                                Balance Detail
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenLeaveCard(emp)}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg border border-emerald-700 transition cursor-pointer text-[11px] whitespace-nowrap shadow-2xs"
                              >
                                Leave Card
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-700">
                  Total Active Staff: <strong className="font-mono text-blue-700">{totalBalanceRecords}</strong>
                </span>
                {totalBalanceRecords > 0 && (
                  <span className="text-[11px] text-slate-400">
                    (Showing {startIdx + 1} - {Math.min(startIdx + pageSize, totalBalanceRecords)} of {totalBalanceRecords})
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={validBalanceCurrentPage <= 1}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>

                <span className="font-mono font-bold text-slate-800 text-[11px] px-2 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
                  Page {validBalanceCurrentPage} of {totalBalancePages}
                </span>

                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalBalancePages, p + 1))}
                  disabled={validBalanceCurrentPage >= totalBalancePages}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MAIN LEAVE BALANCES EXCEL EXPORT MODAL */}
      {/* ========================================================================= */}
      {isExportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-3xl w-full p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900">
                  Export Leave Balances to Excel
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Select which column groups and fields to include in the exported Excel file for all{' '}
              <strong className="text-slate-800">{sortedFilteredEmployees.length} matching active employees</strong>.
            </p>

            <div className="flex items-center gap-2 pb-2">
              <button
                type="button"
                onClick={() => handleToggleAllExportColumns(true)}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
              >
                Select All
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => handleToggleAllExportColumns(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                Deselect All
              </button>
            </div>

            <div className="space-y-4 max-h-96 overflow-y-auto pr-2 text-xs">
              {/* Group 1: Employee Information */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
                <span className="font-bold text-slate-800 block">1. Employee Information</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.empId}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, empId: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Employee ID</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.empName}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, empName: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Employee Name</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.farm}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, farm: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Farm</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.designation}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, designation: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Designation</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.dateOfReturn}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, dateOfReturn: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Date of Return</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.daysOnDuty}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, daysOnDuty: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Days on Duty</span>
                  </label>
                </div>
              </div>

              {/* Group 2: Card Leave Balance (AL, CL, SL) */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3">
                <span className="font-bold text-slate-800 block">2. Card Leave Balance (AL, CL, SL)</span>

                {/* Annual Leave (AL): 1. Carried Forward, 2. Current Quota, 3. Encashed, 4. Used, 5. Remaining Balance */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-700 block">Annual Leave (AL):</span>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.alCarryForward}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, alCarryForward: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>AL Carried Forward</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.alQuota}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, alQuota: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>AL Current Quota</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.alEncashed}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, alEncashed: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span className="text-amber-800 font-semibold">AL Encashed</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.alUsed}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, alUsed: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>AL Used</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.alRemaining}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, alRemaining: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>AL Remaining Balance</span>
                    </label>
                  </div>
                </div>

                {/* Casual Leave (CL): 1. Carried Forward, 2. Current Quota, 3. Used, 4. Remaining Balance */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-700 block">Casual Leave (CL):</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.clCarryForward}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, clCarryForward: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>CL Carried Forward</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.clQuota}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, clQuota: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>CL Current Quota</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.clUsed}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, clUsed: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>CL Used</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.clRemaining}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, clRemaining: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>CL Remaining Balance</span>
                    </label>
                  </div>
                </div>

                {/* Sick Leave (SL): 1. Carried Forward, 2. Current Quota, 3. Used, 4. Remaining Balance */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-700 block">Sick Leave (SL):</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.slCarryForward}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, slCarryForward: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>SL Carried Forward</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.slQuota}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, slQuota: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>SL Current Quota</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.slUsed}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, slUsed: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>SL Used</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.slRemaining}
                        onChange={(e) =>
                          setSelectedExportColumns({ ...selectedExportColumns, slRemaining: e.target.checked })
                        }
                        className="rounded text-blue-600"
                      />
                      <span>SL Remaining Balance</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Group 3: Dynamic Category Columns */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3">
                <span className="font-bold text-slate-800 block">3. Other Leave Categories</span>

                {/* 1. Monthly Off (All 12 Months) */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 text-[11px]">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.monthlyOff}
                        onChange={(e) => handleToggleMonthlyOffCategory(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <span>Monthly Off (All 12 Months - {selectedFY})</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 pt-0.5">
                    {CANONICAL_MONTH_MAPPINGS.map((meta) => {
                      const colKey = `mo_${meta.monthToken}`;
                      return (
                        <label key={colKey} className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedExportColumns[colKey])}
                            onChange={(e) =>
                              setSelectedExportColumns({ ...selectedExportColumns, [colKey]: e.target.checked })
                            }
                            className="rounded text-blue-600"
                          />
                          <span>{meta.monthName} Off</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Gazetted Leaves (All 7 Categories) */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 text-[11px]">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.gazettedLeaves}
                        onChange={(e) => handleToggleGazettedCategory(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <span>Gazetted Leaves (All 7 Categories - {selectedFY})</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
                    {dynamicGazettedColumns.map((gazItem) => {
                      const colKey = `gaz_${gazItem.key}`;
                      return (
                        <label key={colKey} className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedExportColumns[colKey])}
                            onChange={(e) =>
                              setSelectedExportColumns({ ...selectedExportColumns, [colKey]: e.target.checked })
                            }
                            className="rounded text-blue-600"
                          />
                          <span>{gazItem.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Islamic Holidays (Dynamic Events) */}
                <div className="bg-white p-2.5 rounded-lg border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 text-[11px]">
                      <input
                        type="checkbox"
                        checked={selectedExportColumns.islamicHolidays}
                        onChange={(e) => handleToggleIslamicCategory(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <span>Islamic Holidays ({curHijriYearLabel} - {selectedFY})</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-0.5">
                    {dynamicIslamicEvents.map((islItem) => {
                      const colKey = `isl_${islItem.key}`;
                      return (
                        <label key={colKey} className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedExportColumns[colKey])}
                            onChange={(e) =>
                              setSelectedExportColumns({ ...selectedExportColumns, [colKey]: e.target.checked })
                            }
                            className="rounded text-blue-600"
                          />
                          <span>{islItem.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteMainExcelExport}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Generate & Download Excel</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ========================================================================= */}
      {/* EMPLOYEE BALANCE DETAILS MODAL OVERLAY */}
      {/* ========================================================================= */}
      {selectedEmployeeDetail && (() => {
        const emp = selectedEmployeeDetail;
        const activeDetailFY = detailFY || selectedFY || defaultFY;
        const cardBalances = getEmployeeCardLeaveBalances(emp, activeDetailFY);
        const lastReturnIso = employeeLastReturnMap.get(emp.employeeId);
        const dod = getDaysOnDuty(emp);

        const detailFYOptions = Array.from(
          new Set([activeDetailFY, selectedFY, defaultFY, ...availableFYs])
        )
          .filter(Boolean)
          .sort((a, b) => b.localeCompare(a));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 sm:p-6 overflow-y-auto">
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl w-full my-8 overflow-hidden flex flex-col max-h-[90vh]">
              {/* Modal Header */}
              <div className="bg-white border-b border-slate-200 p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0 shadow-2xs">
                    <User className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                      Employee Balance Details
                    </h2>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      {emp.employeeName} <span className="font-mono font-bold text-blue-600">({emp.employeeId})</span>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl shadow-2xs">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="text-xs font-bold text-slate-700 whitespace-nowrap">Financial Year:</span>
                    <select
                      value={activeDetailFY}
                      onChange={(e) => handleDetailFYChange(e.target.value)}
                      className="bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer shadow-2xs"
                      aria-label="Select Financial Year"
                    >
                      {detailFYOptions.map((fy, idx) => (
                        <option key={`detail-fy-${fy}-${idx}`} value={fy}>
                          {fy} {fy === defaultFY ? '(Current)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleBackToBalances}
                    className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                    title="Close details"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
                {/* SECTION ONE: EMPLOYEE INFORMATION */}
                <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="border-b border-slate-200/80 pb-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                      <User className="w-4 h-4 text-blue-600" />
                      Employee Information
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3 pt-1 text-xs">
                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Employee ID
                      </span>
                      <span className="font-mono font-extrabold text-blue-700 text-xs sm:text-sm truncate block">
                        {emp.employeeId}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Employee Name
                      </span>
                      <span className="font-bold text-slate-900 text-xs sm:text-sm truncate block" title={emp.employeeName}>
                        {emp.employeeName}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Farm
                      </span>
                      <span className="font-semibold text-slate-800 text-xs truncate block" title={emp.farm}>
                        {emp.farm}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Designation
                      </span>
                      <span className="font-semibold text-slate-800 text-xs truncate block" title={emp.designation}>
                        {emp.designation}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Joining Date
                      </span>
                      <span className="font-mono font-bold text-slate-900 text-xs truncate block">
                        {emp.joiningDate ? formatDate(emp.joiningDate) : '—'}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Date of Return
                      </span>
                      <span className="font-mono font-bold text-slate-900 text-xs truncate block">
                        {lastReturnIso ? formatDate(lastReturnIso) : '—'}
                      </span>
                    </div>

                    <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 shadow-2xs">
                      <span className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-0.5">
                        Days on Duty
                      </span>
                      <span className="font-mono font-extrabold text-emerald-700 text-xs sm:text-sm truncate block">
                        {dod} Days
                      </span>
                    </div>
                  </div>
                </div>

                {/* SECTION TWO: CARD LEAVE BALANCE */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
                  <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                      <Scale className="w-4 h-4 text-blue-600" />
                      Card Leave Balance
                      <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
                        {activeDetailFY}
                      </span>
                    </h3>
                  </div>

                  <div className="border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                            <th className="px-4 py-3">Leave Type</th>
                            <th className="px-4 py-3 text-right">Current Year Quota</th>
                            <th className="px-4 py-3 text-right">Carry Forward</th>
                            <th className="px-4 py-3 text-right">Used</th>
                            <th className="px-4 py-3 text-right text-amber-800">Encashment</th>
                            <th className="px-4 py-3 text-right font-bold text-blue-900">
                              Remaining Balance
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-800">
                          {/* Row 1: AL */}
                          <tr className="hover:bg-slate-50/80 transition">
                            <td className="px-4 py-3 font-bold text-slate-900">Annual Leave (AL)</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">
                              {cardBalances.isALConfigured ? (
                                cardBalances.alQuota
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-700">
                              {cardBalances.alCarryForward}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-rose-700 font-semibold">
                              {cardBalances.alUsed}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-amber-700 font-bold">
                              {cardBalances.alEncashed || 0}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-extrabold text-blue-900 text-sm">
                              {cardBalances.isALConfigured ? (
                                cardBalances.alRemaining
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Row 2: CL */}
                          <tr className="hover:bg-slate-50/80 transition">
                            <td className="px-4 py-3 font-bold text-slate-900">Casual Leave (CL)</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">
                              {cardBalances.isCLConfigured ? (
                                cardBalances.clQuota
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-700">
                              {cardBalances.clCarryForward}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-rose-700 font-semibold">
                              {cardBalances.clUsed}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-400">
                              0
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-extrabold text-blue-900 text-sm">
                              {cardBalances.isCLConfigured ? (
                                cardBalances.clRemaining
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Row 3: SL */}
                          <tr className="hover:bg-slate-50/80 transition">
                            <td className="px-4 py-3 font-bold text-slate-900">Sick Leave (SL)</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">
                              {cardBalances.isSLConfigured ? (
                                cardBalances.slQuota
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-700">
                              {cardBalances.slCarryForward}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-rose-700 font-semibold">
                              {cardBalances.slUsed}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-slate-400">
                              0
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-extrabold text-blue-900 text-sm">
                              {cardBalances.isSLConfigured ? (
                                cardBalances.slRemaining
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                  Quota Not Configured
                                </span>
                              )}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="bg-slate-50 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-200 flex items-center justify-end shrink-0">
                <button
                  type="button"
                  onClick={handleBackToBalances}
                  className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer shadow-2xs flex items-center gap-1.5"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
