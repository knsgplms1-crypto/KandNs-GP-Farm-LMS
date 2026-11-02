import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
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
} from '../../types';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearFromDate,
  getFinancialYearDateRange,
} from '../../utils/leaveCalculations';
import {
  calculateCalendarDuration,
  calculateTotalService,
  calculateEmployeeServiceDays,
} from '../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  resolveMonthlyOffMetadata,
  CANONICAL_MONTH_MAPPINGS,
  getPreviousFinancialYearId,
  getFinancialYearMonthToken,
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
  ISLAMIC_HOLIDAY_KEYS,
} from '../../utils/islamicLeaveUtils';
import { formatDate, parseDateToISO } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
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


  // Selected employee for Balance Details page view (null = Main Table View)
  const [selectedEmployeeDetail, setSelectedEmployeeDetail] = useState<Employee | null>(null);
  const [detailFY, setDetailFY] = useState<string>('');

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

  // Main Page Filter States (Exact order 1 to 6)
  const [searchQuery, setSearchQuery] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [designationFilter, setDesignationFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'On Duty' | 'On Leave'>('ALL');
  const [dateOfReturnFrom, setDateOfReturnFrom] = useState('');
  const [dateOfReturnTo, setDateOfReturnTo] = useState('');
  const [minDaysOnDuty, setMinDaysOnDuty] = useState<string>('');
  const [maxDaysOnDuty, setMaxDaysOnDuty] = useState<string>('');

  // Main Excel Export Modal State
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Fetch supplementary Firestore collections
  const fetchSupplementaryData = useCallback(async () => {
    setLoading(true);
    try {
      // 1. EmployeeQuotas for selected FY
      try {
        const qSnap = await getDocs(
          query(collection(db, 'EmployeeQuotas'), where('financialYearId', '==', selectedFY))
        );
        setEmployeeQuotas(qSnap.docs.map((d) => d.data() as EmployeeQuota));
      } catch (e) {
        console.warn('Error fetching EmployeeQuotas:', e);
      }

      // 2. EmployeeQuotaSetups
      try {
        const qsSnap = await getDocs(
          query(collection(db, 'EmployeeQuotaSetups'), where('financialYearId', '==', selectedFY))
        );
        setQuotaSetups(qsSnap.docs.map((d) => d.data() as EmployeeQuotaSetup));
      } catch {
        try {
          const qsSnap2 = await getDocs(
            query(collection(db, 'EmployeeQuotaSetup'), where('financialYearId', '==', selectedFY))
          );
          setQuotaSetups(qsSnap2.docs.map((d) => d.data() as EmployeeQuotaSetup));
        } catch (e) {
          console.warn('Error fetching EmployeeQuotaSetup:', e);
        }
      }

      // 3. CarryForwardRecords
      try {
        const cfSnap = await getDocs(
          query(
            collection(db, 'CarryForwardRecords'),
            where('newFinancialYearId', '==', selectedFY),
            where('status', '==', 'Completed')
          )
        );
        setCarryForwardRecords(cfSnap.docs.map((d) => d.data() as CarryForwardRecord));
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

      // 6. LeaveForfeitures
      try {
        const fSnap = await getDocs(collection(db, 'LeaveForfeitures'));
        setForfeitureRecords(fSnap.docs.map((d) => d.data() as LeaveForfeitureRecord));
      } catch (e) {
        console.warn('Error fetching LeaveForfeitures:', e);
      }

      // 7. LeaveEncashments for selected FY
      try {
        const encSnap = await getDocs(
          query(collection(db, 'LeaveEncashments'), where('financialYearId', '==', selectedFY))
        );
        setEncashmentRecords(encSnap.docs.map((d) => d.data() as LeaveEncashmentRecord));
      } catch (e) {
        console.warn('Error fetching LeaveEncashments:', e);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedFY]);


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

  // Filter ONLY active employees according to LMS rules
  const activeEmployees = useMemo(() => {
    return employees.filter((emp) => {
      const status = emp.employeeStatus || emp.employmentStatus || 'Active';
      if (status !== 'Active') return false;
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      return true;
    });
  }, [employees, isPM, userFarmId]);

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

  // Helper to compute Days on Duty for an employee
  const getDaysOnDuty = useCallback(
    (emp: Employee): number => {
      const lastReturnIso = employeeLastReturnMap.get(emp.employeeId);
      const today = new Date().toISOString().split('T')[0];

      if (lastReturnIso) {
        // Calculate days elapsed from last return date to today
        return calculateEmployeeServiceDays(lastReturnIso, today) - 1;
      }

      // If return date is missing, calculate Days on Duty from joining date
      return calculateEmployeeServiceDays(emp.joiningDate, today);
    },
    [employeeLastReturnMap]
  );

  // Helper to check if employee is currently On Leave
  const isEmployeeOnLeave = useCallback(
    (emp: Employee): boolean => {
      const normEmpId = emp.employeeId.trim().toLowerCase();
      const duty = emp.dutyStatus || (emp.employeeStatus as string);
      if (duty === 'On Leave' || duty === 'Overdue') {
        return true;
      }
      return leaveRecords.some((r) => {
        if ((r.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
        return r.status === 'Active' || r.status === 'Scheduled' || r.status === 'Overdue';
      });
    },
    [leaveRecords]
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
          leaveRecords,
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

        alRemaining = Math.max(0, alQuota + alCarryForward - alUsed - alEncashed);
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
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
        });
        clUsed = usage.netUsedDays;
        clRemaining = clQuota + clCarryForward - clUsed;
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
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
        });
        slUsed = usage.netUsedDays;
        slRemaining = slQuota + slCarryForward - slUsed;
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
    setFarmFilter(isPM ? 'ALL' : userFarmId || 'ALL');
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
  // STATUS CALCULATION HELPERS FOR GAZETTED & ISLAMIC HOLIDAYS (PART 5)
  // Ensures actual status: Assigned, Forfeited, Available (or empty if unconfigured/ineligible)
  // =========================================================================
  const ISLAMIC_EXPORT_COLUMNS: { name: string; key: IslamicHolidayKey }[] = [
    { name: 'Muharram', key: 'MUHARRAM' },
    { name: 'Rabi-ul-Awwal', key: 'RABI_UL_AWWAL' },
    { name: 'Eid-ul-Fitr', key: 'EID_UL_FITR' },
    { name: 'Eid-ul-Adha', key: 'EID_UL_ADHA' },
  ];

  const getGazettedExportStatus = (
    emp: Employee,
    lt: LeaveType,
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const isEmpEligible = (emp as any).gazettedEligible !== false;

    const matchedEv = gazettedEvents.find((ev: any) => {
      if (ev.leaveTypeId !== lt.leaveTypeId && ev.leaveCode !== lt.leaveCode) return false;
      if (ev.financialYearId === targetFY) return true;
      const d = ev.eventDate || ev.date || '';
      const { startDate: fS, endDate: fE } = getFinancialYearDateRange(targetFY);
      return d >= fS && d <= fE;
    });

    const derived = deriveGazettedEventDate({ leaveType: lt, financialYearId: targetFY, eventsList: gazettedEvents });
    const eventDate = matchedEv?.eventDate || (matchedEv as any)?.date || derived.eventDate;
    const rawEvId = matchedEv?.eventId || (matchedEv as any)?.id || lt.leaveTypeId;
    const evId = rawEvId.startsWith(targetFY) ? rawEvId : `${targetFY}_${rawEvId}`;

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

      if (opp === evId || opp === rawEvId || opp === lt.leaveTypeId || opp === `${targetFY}_${lt.leaveTypeId}`) return true;
      if (fId === `${emp.employeeId}_${evId}` || fId === `${emp.employeeId}_${rawEvId}` || fId === `${emp.employeeId}_${targetFY}_${lt.leaveTypeId}`) return true;
      if (fLt && (fLt === lt.leaveTypeId || fLt === evId || fLt === rawEvId)) return true;
      return false;
    });

    if (isForfeited) {
      return 'Forfeited';
    }

    // 2. Check authoritative Gazetted schedule
    const gazSched = calculateEmployeeGazettedEntitlements({
      employee: emp,
      financialYearId: targetFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      leaveTypes,
      gazettedHolidayEvents: gazettedEvents,
      employeeQuotas,
      carryForwardRecords,
    });

    const ent = gazSched.entitlements.find(
      (e) => (e.eventId === evId || e.eventId === rawEvId || e.leaveTypeId === lt.leaveTypeId) && e.financialYearId === targetFY
    );

    if (ent && (ent.state === 'CONSUMED' || (ent.state as string) === 'ASSIGNED')) {
      return 'Assigned';
    }

    // 3. Check Leave Records strictly for this financial year
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFY);
    const isAssignedInRecords = leaveRecords.some((rec) => {
      if ((rec.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected') return false;

      const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
      const recMatchesFY = !recFY || recFY === targetFY || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);
      if (!recMatchesFY) return false;

      const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
      return allocs.some((a: any) => {
        if (!a) return false;
        const isGaz = isGazettedCategory(a.category || a.leaveTypeName) || isGazettedCategory((rec as any).category);
        if (!isGaz) return false;

        const allocFY = a.financialYearId || recFY;
        if (allocFY && allocFY !== targetFY) return false;

        if (a.token === evId || a.opportunityId === evId || a.eventId === evId || a.token === rawEvId || a.eventId === rawEvId) return true;
        if (Array.isArray(a.consumedEntitlements) && (a.consumedEntitlements.includes(evId) || a.consumedEntitlements.includes(rawEvId) || a.consumedEntitlements.includes(lt.leaveTypeId))) return true;
        if (allocFY === targetFY && a.leaveTypeId === lt.leaveTypeId) return true;
        return false;
      }) || (
        isGazettedCategory((rec as any).category) &&
        recMatchesFY &&
        (
          (rec as any).token === evId ||
          (rec as any).token === rawEvId ||
          (Array.isArray((rec as any).consumedEntitlements) && ((rec as any).consumedEntitlements.includes(evId) || (rec as any).consumedEntitlements.includes(rawEvId))) ||
          ((rec as any).leaveTypeId === lt.leaveTypeId && recFY === targetFY)
        )
      );
    });

    if (isAssignedInRecords) {
      return 'Assigned';
    }

    // 4. Check eligibility & service date
    if (!isEmpEligible) {
      return '';
    }

    const cleanJoiningIso = parseDateToISO(emp.joiningDate);
    const cleanEventIso = parseDateToISO(eventDate) || eventDate;
    if (cleanJoiningIso && cleanEventIso && cleanJoiningIso > cleanEventIso) {
      return '';
    }

    return 'Available';
  };

  const getIslamicExportStatus = (
    emp: Employee,
    holidayKey: IslamicHolidayKey,
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const isEmpEligible = (emp as any).islamicEligible !== false;

    const hNum = getHijriYearNumber(targetFY);
    const hYearLabel = `${hNum} AH`;
    const token = getIslamicEventToken(hNum, holidayKey);

    const matchedEv = islamicEvents.find((ev: any) => {
      const evKey = (ev.holidayKey || '').toUpperCase().trim();
      if (evKey !== holidayKey) return false;
      if (ev.hijriYear && ev.hijriYear.includes(String(hNum))) return true;
      if (ev.eventId === `${hNum}_${holidayKey}` || (ev.eventId && ev.eventId.startsWith(`${hNum}_`))) return true;
      const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
      if (evHNum === hNum) return true;
      if (ev.financialYearId === targetFY) return true;
      return false;
    });

    const evId = matchedEv?.eventId || token;

    // 1. Check Forfeitures FIRST
    const isForfeited = forfeitureRecords.some((f) => {
      if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('islamic') && !fCat.includes('eid')) return false;

      const fFY = String(f.financialYearId || '');
      const fHNum = getHijriYearNumber(fFY) || getHijriYearNumber(f.opportunityId) || parseInt(fFY.replace(/[^0-9]/g, ''), 10);
      if (fHNum && fHNum !== hNum) return false;
      if (fFY && fFY !== targetFY && fFY !== hYearLabel && !fFY.includes(String(hNum))) return false;

      const opp = (f.opportunityId || '').toUpperCase().trim();
      const fId = (f.id || '').toUpperCase().trim();
      const fKeyUpper = holidayKey.toUpperCase();
      const evIdUpper = (evId || '').toUpperCase().trim();
      const tokenUpper = token.toUpperCase().trim();

      if (opp === tokenUpper || opp === evIdUpper || opp.includes(fKeyUpper)) return true;
      if (fId === `${emp.employeeId.toUpperCase()}_${tokenUpper}` || fId === `${emp.employeeId.toUpperCase()}_${evIdUpper}`) return true;
      if (f.leaveTypeName && f.leaveTypeName.toUpperCase().includes(fKeyUpper)) return true;
      return false;
    });

    if (isForfeited) {
      return 'Forfeited';
    }

    // 2. Check authoritative Islamic Schedule
    const islSched = calculateEmployeeIslamicSchedule({
      employee: emp,
      financialYearId: targetFY,
      islamicLeaveTypes: leaveTypes.filter(isEidIslamicCategory),
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      holidayEvents: islamicEvents,
      employeeQuotas,
    });

    const ent = islSched.entitlements.find(
      (e) => (e.holidayKey === holidayKey || e.token === token || (e.matchingEvent?.eventId && e.matchingEvent.eventId === evId)) &&
             (e.hNum === hNum || e.financialYearId === targetFY) && !e.isCarriedForward
    );

    if (ent && (ent.state === 'CONSUMED' || (ent.state as string) === 'ASSIGNED')) {
      return 'Assigned';
    }

    // 3. Check leave records
    const isAssignedInRecords = leaveRecords.some((rec) => {
      if ((rec.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected') return false;

      const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
      if (!Array.isArray(allocs)) return false;

      return allocs.some((a: any) => {
        if (!a || Number(a.days || 0) <= 0) return false;
        const aLtId = String(a.leaveTypeId || '').toUpperCase().trim();
        if (
          aLtId === 'LT-001' || aLtId === 'LT-002' || aLtId === 'LT-003' || aLtId === 'LT-004' || aLtId === 'LT-005' ||
          aLtId === 'AL' || aLtId === 'CL' || aLtId === 'SL' || aLtId === 'LWP' ||
          aLtId.startsWith('LT-MO') || aLtId.startsWith('LT-GZ')
        ) {
          return false;
        }
        const aCat = String(a.category || '').toLowerCase();
        if (aCat.includes('card') || aCat.includes('monthly') || aCat.includes('gazetted')) return false;

        if (a.eventId && evId && a.eventId === evId) {
          const aHNum = getHijriYearFromRecord(a);
          if (!aHNum || aHNum === hNum) return true;
        }
        if (a.token === token || (Array.isArray(a.consumedEntitlements) && a.consumedEntitlements.includes(token))) {
          return true;
        }

        return isRecordMatchForIslamicEvent(
          a,
          matchedEv || { eventId: token, holidayKey, hijriYear: hYearLabel, financialYearId: targetFY },
          hNum,
          holidayKey
        );
      });
    });

    if (isAssignedInRecords) {
      return 'Assigned';
    }

    // 4. Check eligibility & service date
    if (!isEmpEligible) {
      return '';
    }

    const eventDate = matchedEv?.startDate || (matchedEv?.eventDates && matchedEv.eventDates[0]);
    if (eventDate) {
      const cleanJoiningIso = parseDateToISO(emp.joiningDate);
      const cleanEventIso = parseDateToISO(eventDate);
      if (cleanJoiningIso && cleanEventIso && cleanJoiningIso > cleanEventIso) {
        return '';
      }
    }

    return 'Available';
  };

  const getMonthlyOffExportStatus = (
    emp: Employee,
    meta: typeof CANONICAL_MONTH_MAPPINGS[0],
    targetFY: string
  ): string => {
    const normEmpId = (emp.employeeId || '').trim().toLowerCase();
    const moSched = calculateEmployeeMonthlyOffTokens({
      employee: emp,
      financialYearId: targetFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      carryForwardRecords,
      employeeQuotas,
    });

    const tok = moSched.tokens.find((t) => t.token.includes(meta.monthToken));

    const isMoForfeited = forfeitureRecords.some((f) => {
      if ((f.employeeId || '').trim().toLowerCase() !== normEmpId) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('monthly')) return false;
      const opp = f.opportunityId || '';
      return opp === meta.monthToken || opp === `${targetFY}_${meta.monthToken}` || (tok && opp === tok.token);
    });

    if (isMoForfeited) return 'Forfeited';
    if (tok?.state === 'CONSUMED') return 'Assigned';
    if (tok?.state === 'EARNED_AVAILABLE') return 'Available';
    return '';
  };

  // =========================================================================
  // MAIN EXCEL EXPORT WORKFLOW WITH SELECTABLE COLUMNS (PARTS 2, 3, 4, 5, 6, 7)
  // Preserves 3 sections and column order: Carried Forward, Current Quota, Encashed (AL only), Used, Remaining Balance
  // =========================================================================
  const [selectedExportColumns, setSelectedExportColumns] = useState<Record<string, boolean>>({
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
    // Section 3: Other Leave Categories
    monthlyOff: true,
    gazettedLeaves: true,
    islamicHolidays: true,
  });

  const handleToggleAllExportColumns = (select: boolean) => {
    const updated: Record<string, boolean> = {};
    Object.keys(selectedExportColumns).forEach((k) => {
      updated[k] = select;
    });
    setSelectedExportColumns(updated);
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
    // Dynamic Monthly Off
    if (selectedExportColumns.monthlyOff) {
      CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
        columns.push({ header: `${meta.monthName} Off (${selectedFY})`, key: `mo_${meta.monthToken}`, width: 20 });
      });
    }

      // Dynamic Gazetted Leaves
    if (selectedExportColumns.gazettedLeaves) {
      const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
      const list = gazTypes.length > 0 ? gazTypes : ([{ leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August' }] as unknown as LeaveType[]);
      list.forEach((lt) => {
        columns.push({ header: `${lt.leaveTypeName} (${selectedFY})`, key: `gaz_${lt.leaveTypeId}`, width: 22 });
      });
    }

    // Dynamic Islamic Holidays
    if (selectedExportColumns.islamicHolidays) {
      ISLAMIC_EXPORT_COLUMNS.forEach((col) => {
        columns.push({ header: `${col.name} (${selectedFY})`, key: `isl_${col.name}`, width: 22 });
      });
    }

    // Critical Requirement (Part 2): Export ONLY employees matching the applied filters, preserving sort order
    const rows = sortedFilteredEmployees.map((emp) => {
      const cb = employeeCardBalancesMap.get(emp.employeeId) || getEmployeeCardLeaveBalances(emp);
      const lastReturn = employeeLastReturnMap.get(emp.employeeId);
      const dod = getDaysOnDuty(emp);

      // Blank values rule (Part 6): If not configured / missing, keep empty string (never dash, never placeholder).
      // Zero values rule (Part 6): If actual numeric value is 0, display 0.
      const r: Record<string, any> = {
        empId: emp.employeeId || '',
        empName: emp.employeeName || '',
        farm: emp.farm || '',
        designation: emp.designation || '',
        dateOfReturn: lastReturn ? formatDate(lastReturn) : '',
        daysOnDuty: typeof dod === 'number' && !isNaN(dod) ? dod : '',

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

      if (selectedExportColumns.monthlyOff) {
        CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
          r[`mo_${meta.monthToken}`] = getMonthlyOffExportStatus(emp, meta, selectedFY);
        });
      }

      if (selectedExportColumns.gazettedLeaves) {
        const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
        const list = gazTypes.length > 0 ? gazTypes : ([{ leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August' }] as unknown as LeaveType[]);
        list.forEach((lt) => {
          r[`gaz_${lt.leaveTypeId}`] = getGazettedExportStatus(emp, lt, selectedFY);
        });
      }

      if (selectedExportColumns.islamicHolidays) {
        ISLAMIC_EXPORT_COLUMNS.forEach((col) => {
          r[`isl_${col.name}`] = getIslamicExportStatus(emp, col.key, selectedFY);
        });
      }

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

    // Reliable Excel workbook generation & direct binary download (Part 7)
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
                disabled={!isPM}
                onChange={(e) => setFarmFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-100"
              >
                {isPM && <option value="ALL">All GP Farms</option>}
                {farms.map((f) => (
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

      {/* Employee Data Table (Single table, no pagination, page scrolls naturally) */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <span className="text-xs font-bold text-slate-700">
            Active Staff Roster ({sortedFilteredEmployees.length} Employee{sortedFilteredEmployees.length === 1 ? '' : 's'})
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
                <th className="px-3.5 py-3 text-center whitespace-nowrap w-44 cursor-default text-slate-600 font-bold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {sortedFilteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    No active employees match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                sortedFilteredEmployees.map((emp) => {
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
                            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-lg border border-blue-200 transition cursor-pointer text-[11px] whitespace-nowrap"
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
      </div>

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
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
                <span className="font-bold text-slate-800 block">3. Other Leave Categories</span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.monthlyOff}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, monthlyOff: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Monthly Off (Dynamic 12 Months)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.gazettedLeaves}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, gazettedLeaves: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Gazetted Leaves (Dynamic Types)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedExportColumns.islamicHolidays}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, islamicHolidays: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>Islamic Holidays (Dynamic Events)</span>
                  </label>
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
              <div className="bg-slate-900 text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 shrink-0">
                <div>
                  <h2 className="text-xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
                    <User className="w-5 h-5 text-blue-400" />
                    Employee Balance Details
                  </h2>
                  <p className="text-sm font-semibold text-slate-300 mt-0.5">
                    {emp.employeeName} ({emp.employeeId})
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700">
                    <Calendar className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span className="text-xs font-bold text-slate-200 whitespace-nowrap">Financial Year:</span>
                    <select
                      value={activeDetailFY}
                      onChange={(e) => handleDetailFYChange(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg text-xs font-bold text-white px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500/40 cursor-pointer"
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
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                    title="Close modal"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="p-6 space-y-6 overflow-y-auto flex-1">
                {/* SECTION ONE: EMPLOYEE INFORMATION */}
                <div className="bg-slate-50/70 border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div className="border-b border-slate-200/80 pb-2.5">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <User className="w-4 h-4 text-blue-600" />
                      1. Employee Information
                    </h3>
                  </div>

                  <div className="space-y-2 text-xs py-1">
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">1. Employee ID:</span>
                      <span className="font-mono font-extrabold text-blue-700 text-sm">{emp.employeeId}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">2. Employee Name:</span>
                      <span className="font-extrabold text-slate-900 text-sm">{emp.employeeName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">3. Farm:</span>
                      <span className="font-bold text-slate-800">{emp.farm}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">4. Designation:</span>
                      <span className="font-bold text-slate-800">{emp.designation}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">5. Joining Date:</span>
                      <span className="font-mono font-bold text-slate-900">{emp.joiningDate ? formatDate(emp.joiningDate) : '—'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">6. Date of Return:</span>
                      <span className="font-mono font-bold text-slate-900">{lastReturnIso ? formatDate(lastReturnIso) : '—'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-36 font-semibold text-slate-500 shrink-0">7. Days on Duty:</span>
                      <span className="font-mono font-extrabold text-emerald-700 text-sm">{dod} Days</span>
                    </div>
                  </div>
                </div>

                {/* SECTION TWO: CARD LEAVE BALANCE */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-4">
                  <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Scale className="w-4 h-4 text-blue-600" />
                      2. Card Leave Balance
                      <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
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
              <div className="bg-slate-50 p-4 border-t border-slate-200 flex items-center justify-start shrink-0">
                <button
                  type="button"
                  onClick={handleBackToBalances}
                  className="px-5 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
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
