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
} from '../../utils/gazettedLeaveUtils';
import {
  calculateEmployeeIslamicSchedule,
  getPreviousAndCurrentHijriYears,
  isEidIslamicCategory,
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

  // =========================================================================
  // INDIVIDUAL BALANCE DETAILS EXCEL DOWNLOAD WORKFLOW
  // =========================================================================
  const handleDownloadIndividualDetailsExcel = (emp: Employee, targetFY: string = selectedFY) => {
    const cardBalances = getEmployeeCardLeaveBalances(emp, targetFY);
    const lastReturn = employeeLastReturnMap.get(emp.employeeId);
    const daysOnDuty = getDaysOnDuty(emp);
    const totalServiceStr = calculateTotalService(emp.joiningDate);

    const prevFY = getPreviousFinancialYearId(targetFY);

    const worksheetData: any[][] = [];

    // Title
    worksheetData.push(["K&N's GP POULTRY FARM LEAVE MANAGEMENT SYSTEM"]);
    worksheetData.push([`INDIVIDUAL LEAVE BALANCE DETAILS: ${emp.employeeName.toUpperCase()} (${emp.employeeId})`]);
    worksheetData.push([`Financial Year: ${targetFY}  |  Generated On: ${new Date().toLocaleString()} (PKT)`]);
    worksheetData.push([]);

    // 1. Employee Informations
    worksheetData.push(['1. EMPLOYEE INFORMATIONS']);
    worksheetData.push(['Field Name', 'Value']);
    worksheetData.push(['Employee ID', emp.employeeId]);
    worksheetData.push(['Employee Name', emp.employeeName]);
    worksheetData.push(['Farm', emp.farm]);
    worksheetData.push(['Designation', emp.designation]);
    worksheetData.push(['Total Service', totalServiceStr]);
    worksheetData.push(['Date of Return', lastReturn ? formatDate(lastReturn) : '—']);
    worksheetData.push(['Days on Duty', `${daysOnDuty} Days`]);
    worksheetData.push([]);

    // 2. Card Leave Balance
    worksheetData.push(['2. CARD LEAVE BALANCE']);
    worksheetData.push(['Leave Type', 'Current Year Quota', 'Carry Forward', 'Used', 'Encashment', 'Remaining Balance']);
    worksheetData.push([
      'Annual Leave (AL)',
      cardBalances.isALConfigured ? cardBalances.alQuota : 'Quota Not Configured',
      cardBalances.alCarryForward,
      cardBalances.alUsed,
      cardBalances.alEncashed || 0,
      cardBalances.isALConfigured ? cardBalances.alRemaining : 'Quota Not Configured',
    ]);
    worksheetData.push([
      'Casual Leave (CL)',
      cardBalances.isCLConfigured ? cardBalances.clQuota : 'Quota Not Configured',
      cardBalances.clCarryForward,
      cardBalances.clUsed,
      0,
      cardBalances.isCLConfigured ? cardBalances.clRemaining : 'Quota Not Configured',
    ]);
    worksheetData.push([
      'Sick Leave (SL)',
      cardBalances.isSLConfigured ? cardBalances.slQuota : 'Quota Not Configured',
      cardBalances.slCarryForward,
      cardBalances.slUsed,
      0,
      cardBalances.isSLConfigured ? cardBalances.slRemaining : 'Quota Not Configured',
    ]);
    worksheetData.push([]);


    // 3. Monthly Off
    worksheetData.push(['3. MONTHLY OFF']);
    worksheetData.push(['Leave Name', `Previous Financial Year (${prevFY})`, `Selected Financial Year (${selectedFY})`]);

    const prevMoSchedule = calculateEmployeeMonthlyOffTokens({
      employee: emp,
      financialYearId: prevFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      carryForwardRecords,
      employeeQuotas,
    });
    const curMoSchedule = calculateEmployeeMonthlyOffTokens({
      employee: emp,
      financialYearId: selectedFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      carryForwardRecords,
      employeeQuotas,
    });

    CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
      const prevToken = getFinancialYearMonthToken(meta, prevFY);
      const curToken = getFinancialYearMonthToken(meta, selectedFY);

      const getStatusText = (schedule: typeof curMoSchedule, tokStr: string) => {
        const forfeitRec = forfeitureRecords.find(
          (f) =>
            f.employeeId === emp.employeeId &&
            f.category === 'Monthly Off Leaves' &&
            f.opportunityId.includes(tokStr)
        );
        if (forfeitRec) return 'Forfeited — 1 Day';

        const tok = schedule.tokens.find((t) => t.token === tokStr || t.orderInFY === meta.fyMonthOrder);
        if (tok?.state === 'CONSUMED') return 'Assigned — 1 Day';
        if (tok?.state === 'EARNED_AVAILABLE') return 'Available — 1 Day';
        return '';
      };

      worksheetData.push([
        `${meta.monthName} Off`,
        getStatusText(prevMoSchedule, prevToken),
        getStatusText(curMoSchedule, curToken),
      ]);
    });
    worksheetData.push([]);

    // 4. Gazetted Leaves
    worksheetData.push(['4. GAZETTED LEAVES']);
    worksheetData.push(['Leave Name', `Previous Financial Year (${prevFY})`, `Selected Financial Year (${selectedFY})`]);

    const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
    const displayGazTypes =
      gazTypes.length > 0
        ? gazTypes
        : [
            { leaveTypeId: 'LT-GAZ-14AUG', leaveTypeName: '14 August' },
            { leaveTypeId: 'LT-GAZ-09NOV', leaveTypeName: '9 November' },
            { leaveTypeId: 'LT-GAZ-25DEC', leaveTypeName: '25 December' },
            { leaveTypeId: 'LT-GAZ-05FEB', leaveTypeName: '5 February' },
            { leaveTypeId: 'LT-GAZ-23MAR', leaveTypeName: '23 March' },
            { leaveTypeId: 'LT-GAZ-11MAY', leaveTypeName: '11 May' },
            { leaveTypeId: 'LT-GAZ-28MAY', leaveTypeName: '28 May' },
          ];

    const prevGazSchedule = calculateEmployeeGazettedEntitlements({
      employee: emp,
      financialYearId: prevFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      leaveTypes,
      gazettedHolidayEvents: gazettedEvents,
      employeeQuotas,
      carryForwardRecords,
    });
    const curGazSchedule = calculateEmployeeGazettedEntitlements({
      employee: emp,
      financialYearId: selectedFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      leaveTypes,
      gazettedHolidayEvents: gazettedEvents,
      employeeQuotas,
      carryForwardRecords,
    });

    displayGazTypes.forEach((lt) => {
      const getGazStatus = (schedule: typeof curGazSchedule, fyId: string) => {
        const forfeit = forfeitureRecords.find(
          (f) =>
            f.employeeId === emp.employeeId &&
            f.category === 'Gazetted Leaves' &&
            (f.leaveTypeId === lt.leaveTypeId || f.leaveTypeName === lt.leaveTypeName) &&
            f.financialYearId === fyId
        );
        if (forfeit) return 'Forfeited — 1 Day';

        const ent = schedule.entitlements.find(
          (e) => (e.leaveTypeId === lt.leaveTypeId || e.leaveTypeName === lt.leaveTypeName) && !e.isCarriedForward && (e.financialYearId === fyId || !e.financialYearId)
        );
        if (ent?.state === 'CONSUMED') return 'Assigned — 1 Day';
        if (ent?.state === 'EARNED_AVAILABLE') return 'Available — 1 Day';
        return '';
      };

      worksheetData.push([
        lt.leaveTypeName,
        getGazStatus(prevGazSchedule, prevFY),
        getGazStatus(curGazSchedule, selectedFY),
      ]);
    });
    worksheetData.push([]);

    // 5. Islamic Holidays
    const hijriYears = getPreviousAndCurrentHijriYears(selectedFY);
    worksheetData.push(['5. ISLAMIC HOLIDAYS']);
    worksheetData.push([
      'Leave Name',
      `Previous Hijri Year (${hijriYears.prevHijriYear})`,
      `Selected Hijri Year (${hijriYears.curHijriYear})`,
    ]);

    const islSchedule = calculateEmployeeIslamicSchedule({
      employee: emp,
      financialYearId: selectedFY,
      islamicLeaveTypes: leaveTypes.filter(isEidIslamicCategory),
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      holidayEvents: islamicEvents,
      employeeQuotas,
    });

    const islNames = ['Muharram', 'Rabi-ul-Awwal', 'Eid-ul-Fitr', 'Eid-ul-Adha'];
    islNames.forEach((islName) => {
      const getIslStatusFromList = (list: typeof islSchedule.cfEntitlements) => {
        const ent = list.find(
          (e) =>
            e.leaveTypeName?.toLowerCase().includes(islName.toLowerCase()) ||
            e.leaveCode?.toLowerCase().includes(islName.toLowerCase())
        );
        if (!ent) return '';
        const dCount = ent.entitledDays || ent.matchingEvent?.approvedDays || 1;
        if (ent.state === 'CONSUMED' || ent.remainingDays <= 0) return `Assigned — ${dCount} Day${dCount > 1 ? 's' : ''}`;
        return `Available — ${dCount} Day${dCount > 1 ? 's' : ''}`;
      };

      worksheetData.push([
        islName,
        getIslStatusFromList(islSchedule.cfEntitlements),
        getIslStatusFromList(islSchedule.currentFyEntitlements),
      ]);
    });

    // Build workbook & trigger download
    const ws = XLSX.utils.aoa_to_sheet(worksheetData);
    ws['!cols'] = [{ wch: 28 }, { wch: 32 }, { wch: 32 }, { wch: 15 }, { wch: 25 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Balance Details');
    XLSX.writeFile(wb, `Balance_Details_${emp.employeeId}_${selectedFY}.xlsx`);
  };

  // =========================================================================
  // MAIN EXCEL EXPORT WORKFLOW WITH SELECTABLE COLUMNS
  // =========================================================================
  const [selectedExportColumns, setSelectedExportColumns] = useState<Record<string, boolean>>({
    // Employee Info
    empId: true,
    empName: true,
    farm: true,
    designation: true,
    dateOfReturn: true,
    daysOnDuty: true,
    // Card Leaves
    alQuota: true,
    alCarryForward: true,
    alUsed: true,
    alRemaining: true,
    clQuota: true,
    clCarryForward: true,
    clUsed: true,
    clRemaining: true,
    slQuota: true,
    slCarryForward: true,
    slUsed: true,
    slRemaining: true,
    // Monthly Off
    monthlyOff: true,
    // Gazetted
    gazettedLeaves: true,
    // Islamic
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

    if (selectedExportColumns.empId) columns.push({ header: 'Employee ID', key: 'empId', width: 14 });
    if (selectedExportColumns.empName) columns.push({ header: 'Employee Name', key: 'empName', width: 22 });
    if (selectedExportColumns.farm) columns.push({ header: 'Farm', key: 'farm', width: 12 });
    if (selectedExportColumns.designation) columns.push({ header: 'Designation', key: 'designation', width: 18 });
    if (selectedExportColumns.dateOfReturn) columns.push({ header: 'Date of Return', key: 'dateOfReturn', width: 15 });
    if (selectedExportColumns.daysOnDuty) columns.push({ header: 'Days on Duty', key: 'daysOnDuty', width: 14 });

    if (selectedExportColumns.alQuota) columns.push({ header: 'AL Current Quota', key: 'alQuota', width: 18 });
    if (selectedExportColumns.alCarryForward) columns.push({ header: 'AL Carry Forward', key: 'alCarryForward', width: 18 });
    if (selectedExportColumns.alUsed) columns.push({ header: 'AL Used', key: 'alUsed', width: 12 });
    if (selectedExportColumns.alRemaining) columns.push({ header: 'AL Remaining Balance', key: 'alRemaining', width: 22 });

    if (selectedExportColumns.clQuota) columns.push({ header: 'CL Current Quota', key: 'clQuota', width: 18 });
    if (selectedExportColumns.clCarryForward) columns.push({ header: 'CL Carry Forward', key: 'clCarryForward', width: 18 });
    if (selectedExportColumns.clUsed) columns.push({ header: 'CL Used', key: 'clUsed', width: 12 });
    if (selectedExportColumns.clRemaining) columns.push({ header: 'CL Remaining Balance', key: 'clRemaining', width: 22 });

    if (selectedExportColumns.slQuota) columns.push({ header: 'SL Current Quota', key: 'slQuota', width: 18 });
    if (selectedExportColumns.slCarryForward) columns.push({ header: 'SL Carry Forward', key: 'slCarryForward', width: 18 });
    if (selectedExportColumns.slUsed) columns.push({ header: 'SL Used', key: 'slUsed', width: 12 });
    if (selectedExportColumns.slRemaining) columns.push({ header: 'SL Remaining Balance', key: 'slRemaining', width: 22 });

    // Dynamic Monthly Off
    if (selectedExportColumns.monthlyOff) {
      CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
        columns.push({ header: `${meta.monthName} Off (${selectedFY})`, key: `mo_${meta.monthToken}`, width: 20 });
      });
    }

    // Dynamic Gazetted Leaves
    if (selectedExportColumns.gazettedLeaves) {
      const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
      const list = gazTypes.length > 0 ? gazTypes : [{ leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August' }];
      list.forEach((lt) => {
        columns.push({ header: `${lt.leaveTypeName} (${selectedFY})`, key: `gaz_${lt.leaveTypeId}`, width: 22 });
      });
    }

    // Dynamic Islamic Holidays
    if (selectedExportColumns.islamicHolidays) {
      ['Muharram', 'Rabi-ul-Awwal', 'Eid-ul-Fitr', 'Eid-ul-Adha'].forEach((name) => {
        columns.push({ header: `${name} (${selectedFY})`, key: `isl_${name}`, width: 22 });
      });
    }

    const rows = filteredEmployees.map((emp) => {
      const cb = getEmployeeCardLeaveBalances(emp);
      const lastReturn = employeeLastReturnMap.get(emp.employeeId);
      const dod = getDaysOnDuty(emp);

      const r: Record<string, any> = {
        empId: emp.employeeId,
        empName: emp.employeeName,
        farm: emp.farm,
        designation: emp.designation,
        dateOfReturn: lastReturn ? formatDate(lastReturn) : '—',
        daysOnDuty: `${dod} Days`,

        alQuota: cb.isALConfigured ? cb.alQuota : 'Quota Not Configured',
        alCarryForward: cb.alCarryForward,
        alUsed: cb.alUsed,
        alRemaining: cb.isALConfigured ? cb.alRemaining : 'Quota Not Configured',

        clQuota: cb.isCLConfigured ? cb.clQuota : 'Quota Not Configured',
        clCarryForward: cb.clCarryForward,
        clUsed: cb.clUsed,
        clRemaining: cb.isCLConfigured ? cb.clRemaining : 'Quota Not Configured',

        slQuota: cb.isSLConfigured ? cb.slQuota : 'Quota Not Configured',
        slCarryForward: cb.slCarryForward,
        slUsed: cb.slUsed,
        slRemaining: cb.isSLConfigured ? cb.slRemaining : 'Quota Not Configured',
      };

      if (selectedExportColumns.monthlyOff) {
        const moSched = calculateEmployeeMonthlyOffTokens({
          employee: emp,
          financialYearId: selectedFY,
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
          carryForwardRecords,
          employeeQuotas,
        });
        CANONICAL_MONTH_MAPPINGS.forEach((meta) => {
          const tok = moSched.tokens.find((t) => t.token.includes(meta.monthToken));
          r[`mo_${meta.monthToken}`] =
            tok?.state === 'CONSUMED'
              ? 'Assigned — 1 Day'
              : tok?.state === 'EARNED_AVAILABLE'
              ? 'Available — 1 Day'
              : '';
        });
      }

      if (selectedExportColumns.gazettedLeaves) {
        const gazSched = calculateEmployeeGazettedEntitlements({
          employee: emp,
          financialYearId: selectedFY,
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
          leaveTypes,
          gazettedHolidayEvents: gazettedEvents,
          employeeQuotas,
          carryForwardRecords,
        });
        const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
        const list = gazTypes.length > 0 ? gazTypes : [{ leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August' }];
        list.forEach((lt) => {
          const ent = gazSched.entitlements.find((e) => e.leaveTypeId === lt.leaveTypeId);
          r[`gaz_${lt.leaveTypeId}`] =
            ent?.state === 'CONSUMED'
              ? 'Assigned — 1 Day'
              : ent?.state === 'EARNED_AVAILABLE'
              ? 'Available — 1 Day'
              : '';
        });
      }

      if (selectedExportColumns.islamicHolidays) {
        const islSched = calculateEmployeeIslamicSchedule({
          employee: emp,
          financialYearId: selectedFY,
          islamicLeaveTypes: leaveTypes.filter(isEidIslamicCategory),
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
          holidayEvents: islamicEvents,
          employeeQuotas,
        });
        ['Muharram', 'Rabi-ul-Awwal', 'Eid-ul-Fitr', 'Eid-ul-Adha'].forEach((name) => {
          const ent = islSched.entitlements.find(
            (e) =>
              e.leaveTypeName?.toLowerCase().includes(name.toLowerCase()) ||
              e.leaveCode?.toLowerCase().includes(name.toLowerCase())
          );
          const dCount = ent?.entitledDays || ent?.matchingEvent?.approvedDays || 1;
          r[`isl_${name}`] =
            ent?.state === 'CONSUMED'
              ? `Assigned — ${dCount} Day${dCount > 1 ? 's' : ''}`
              : ent?.state === 'EARNED_AVAILABLE'
              ? `Available — ${dCount} Day${dCount > 1 ? 's' : ''}`
              : '';
        });
      }

      return r;
    });

    const headers = columns.map((c) => c.header);
    const dataRows = rows.map((r) => columns.map((c) => r[c.key] ?? ''));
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
    XLSX.writeFile(workbook, `Leave_Balances_Export_${selectedFY}.xlsx`);

    setIsExportModalOpen(false);
  };

  // =========================================================================
  // VIEW 2: BALANCE DETAILS PAGE VIEW (Single Page - No Tabs)
  // =========================================================================
  if (selectedEmployeeDetail) {
    const emp = selectedEmployeeDetail;
    const activeDetailFY = detailFY || selectedFY || defaultFY;
    const cardBalances = getEmployeeCardLeaveBalances(emp, activeDetailFY);
    const lastReturnIso = employeeLastReturnMap.get(emp.employeeId);
    const dod = getDaysOnDuty(emp);
    const totalServiceStr = calculateTotalService(emp.joiningDate);

    const prevFY = getPreviousFinancialYearId(activeDetailFY);

    const prevMoSchedule = calculateEmployeeMonthlyOffTokens({
      employee: emp,
      financialYearId: prevFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      carryForwardRecords,
      employeeQuotas,
    });
    const curMoSchedule = calculateEmployeeMonthlyOffTokens({
      employee: emp,
      financialYearId: activeDetailFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      carryForwardRecords,
      employeeQuotas,
    });

    const gazTypes = leaveTypes.filter((lt) => lt.category === 'Gazetted Leaves');
    const displayGazTypes =
      gazTypes.length > 0
        ? gazTypes
        : [
            { leaveTypeId: 'LT-GAZ-14AUG', leaveTypeName: '14 August' },
            { leaveTypeId: 'LT-GAZ-09NOV', leaveTypeName: '9 November' },
            { leaveTypeId: 'LT-GAZ-25DEC', leaveTypeName: '25 December' },
            { leaveTypeId: 'LT-GAZ-05FEB', leaveTypeName: '5 February' },
            { leaveTypeId: 'LT-GAZ-23MAR', leaveTypeName: '23 March' },
            { leaveTypeId: 'LT-GAZ-11MAY', leaveTypeName: '11 May' },
            { leaveTypeId: 'LT-GAZ-28MAY', leaveTypeName: '28 May' },
          ];

    const prevGazSchedule = calculateEmployeeGazettedEntitlements({
      employee: emp,
      financialYearId: prevFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      leaveTypes,
      gazettedHolidayEvents: gazettedEvents,
      employeeQuotas,
      carryForwardRecords,
    });
    const curGazSchedule = calculateEmployeeGazettedEntitlements({
      employee: emp,
      financialYearId: activeDetailFY,
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      leaveTypes,
      gazettedHolidayEvents: gazettedEvents,
      employeeQuotas,
      carryForwardRecords,
    });

    const hijriYears = getPreviousAndCurrentHijriYears(activeDetailFY);
    const islSchedule = calculateEmployeeIslamicSchedule({
      employee: emp,
      financialYearId: activeDetailFY,
      islamicLeaveTypes: leaveTypes.filter(isEidIslamicCategory),
      leaveRecords,
      extensions: allExtensions,
      closures: allClosures,
      holidayEvents: islamicEvents,
      employeeQuotas,
    });

    // Detail FY Options guaranteed to contain activeDetailFY, selectedFY, defaultFY, and availableFYs
    const detailFYOptions = Array.from(
      new Set([activeDetailFY, selectedFY, defaultFY, ...availableFYs])
    )
      .filter(Boolean)
      .sort((a, b) => b.localeCompare(a));

    return (
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        {/* Simplified Page Header */}
        <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl text-white shadow-sm space-y-1">
          <h1 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <User className="w-6 h-6 text-blue-400" />
            Employee Balance Detail
          </h1>
          <p className="text-base font-semibold text-slate-200">
            {emp.employeeName}
          </p>
        </div>

        {/* Separate Control Section Below Header */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={handleBackToBalances}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 text-xs font-bold rounded-xl border border-slate-300 transition cursor-pointer shadow-2xs"
            >
              <ArrowLeft className="w-4 h-4 text-slate-500" />
              <span>Back to Leave Balances</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-2 rounded-xl border border-slate-300">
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
              onClick={() => handleDownloadIndividualDetailsExcel(emp, activeDetailFY)}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Excel</span>
            </button>
          </div>
        </div>

        {/* SECTION ONE: EMPLOYEE INFORMATIONS */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <User className="w-4 h-4 text-blue-600" />
              1. Employee Informations
            </h2>
            <span className="text-[11px] font-semibold text-slate-500">
              Joining Date: <span className="font-mono">{formatDate(emp.joiningDate)}</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                1. Employee ID
              </span>
              <span className="font-mono font-extrabold text-blue-700 text-sm mt-0.5 block">
                {emp.employeeId}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                2. Employee Name
              </span>
              <span className="font-extrabold text-slate-900 text-sm mt-0.5 block">
                {emp.employeeName}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                3. Farm
              </span>
              <span className="font-bold text-slate-800 text-sm mt-0.5 block">
                {emp.farm}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                4. Designation
              </span>
              <span className="font-bold text-slate-800 text-sm mt-0.5 block">
                {emp.designation}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80 lg:col-span-2">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                5. Total Service
              </span>
              <span className="font-semibold text-blue-900 text-xs mt-0.5 block">
                {totalServiceStr}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                6. Date of Return
              </span>
              <span className="font-mono font-bold text-slate-900 text-xs mt-0.5 block">
                {lastReturnIso ? formatDate(lastReturnIso) : '—'}
              </span>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
              <span className="text-[11px] font-semibold text-slate-500 block uppercase tracking-wider">
                7. Days on Duty
              </span>
              <span className="font-mono font-extrabold text-emerald-700 text-xs mt-0.5 block">
                {dod} Days
              </span>
            </div>
          </div>
        </div>

        {/* SECTION TWO: CARD LEAVE BALANCE */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-600" />
              2. Card Leave Balance
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {activeDetailFY}
              </span>
            </h2>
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

        {/* SECTION THREE: MONTHLY OFF */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              3. Monthly Off
            </h2>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                    <th className="px-4 py-3">Leave Name</th>
                    <th className="px-4 py-3">Previous Financial Year ({prevFY})</th>
                    <th className="px-4 py-3">Selected Financial Year ({activeDetailFY})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {CANONICAL_MONTH_MAPPINGS.map((meta) => {
                    const prevTokenStr = getFinancialYearMonthToken(meta, prevFY);
                    const curTokenStr = getFinancialYearMonthToken(meta, activeDetailFY);

                    const renderStatusBadge = (
                      schedule: typeof curMoSchedule,
                      tokStr: string
                    ) => {
                      const forfeit = forfeitureRecords.find(
                        (f) =>
                          f.employeeId === emp.employeeId &&
                          f.category === 'Monthly Off Leaves' &&
                          f.opportunityId.includes(tokStr)
                      );
                      if (forfeit) {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            Forfeited — 1 Day
                          </span>
                        );
                      }

                      const tok = schedule.tokens.find((t) =>
                        t.token === tokStr || t.orderInFY === meta.fyMonthOrder
                      );
                      if (tok?.state === 'CONSUMED') {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            Assigned — 1 Day
                          </span>
                        );
                      }
                      if (tok?.state === 'EARNED_AVAILABLE') {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Available — 1 Day
                          </span>
                        );
                      }
                      return <span className="text-slate-400 font-mono">—</span>;
                    };

                    return (
                      <tr key={meta.canonicalId} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3 font-bold text-slate-900">
                          {meta.monthName} Off
                        </td>
                        <td className="px-4 py-3">{renderStatusBadge(prevMoSchedule, prevTokenStr)}</td>
                        <td className="px-4 py-3">{renderStatusBadge(curMoSchedule, curTokenStr)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* SECTION FOUR: GAZETTED LEAVES */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600" />
              4. Gazetted Leaves
            </h2>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                    <th className="px-4 py-3">Leave Name</th>
                    <th className="px-4 py-3">Previous Financial Year ({prevFY})</th>
                    <th className="px-4 py-3">Selected Financial Year ({activeDetailFY})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {displayGazTypes.map((lt) => {
                    const renderGazBadge = (
                      schedule: typeof curGazSchedule,
                      fyId: string
                    ) => {
                      const forfeit = forfeitureRecords.find(
                        (f) =>
                          f.employeeId === emp.employeeId &&
                          f.category === 'Gazetted Leaves' &&
                          (f.leaveTypeId === lt.leaveTypeId ||
                            f.leaveTypeName === lt.leaveTypeName) &&
                          f.financialYearId === fyId
                      );
                      if (forfeit) {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            Forfeited — 1 Day
                          </span>
                        );
                      }

                      const ent = schedule.entitlements.find(
                        (e) =>
                          (e.leaveTypeId === lt.leaveTypeId || e.leaveTypeName === lt.leaveTypeName) &&
                          !e.isCarriedForward &&
                          (e.financialYearId === fyId || !e.financialYearId)
                      );
                      if (ent?.state === 'CONSUMED') {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            Assigned — 1 Day
                          </span>
                        );
                      }
                      if (ent?.state === 'EARNED_AVAILABLE') {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Available — 1 Day
                          </span>
                        );
                      }
                      return <span className="text-slate-400 font-mono">—</span>;
                    };

                    return (
                      <tr key={lt.leaveTypeId} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3 font-bold text-slate-900">{lt.leaveTypeName}</td>
                        <td className="px-4 py-3">{renderGazBadge(prevGazSchedule, prevFY)}</td>
                        <td className="px-4 py-3">{renderGazBadge(curGazSchedule, activeDetailFY)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* SECTION FIVE: ISLAMIC HOLIDAYS */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              5. Islamic Holidays
            </h2>
          </div>

          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                    <th className="px-4 py-3">Leave Name</th>
                    <th className="px-4 py-3">Previous Hijri Year ({hijriYears.prevHijriYear})</th>
                    <th className="px-4 py-3">Selected Hijri Year ({hijriYears.curHijriYear})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {['Muharram', 'Rabi-ul-Awwal', 'Eid-ul-Fitr', 'Eid-ul-Adha'].map((islName) => {
                    const renderIslBadge = (entList: typeof islSchedule.cfEntitlements) => {
                      const ent = entList.find(
                        (e) =>
                          e.leaveTypeName?.toLowerCase().includes(islName.toLowerCase()) ||
                          e.leaveCode?.toLowerCase().includes(islName.toLowerCase())
                      );
                      if (!ent) return <span className="text-slate-400 font-mono">—</span>;
                      const dCount = ent.entitledDays || ent.matchingEvent?.approvedDays || 1;
                      if (ent.state === 'CONSUMED' || ent.remainingDays <= 0) {
                        return (
                          <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            Assigned — {dCount} Day{dCount > 1 ? 's' : ''}
                          </span>
                        );
                      }
                      return (
                        <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Available — {dCount} Day{dCount > 1 ? 's' : ''}
                        </span>
                      );
                    };

                    return (
                      <tr key={islName} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3 font-bold text-slate-900">{islName}</td>
                        <td className="px-4 py-3">{renderIslBadge(islSchedule.cfEntitlements)}</td>
                        <td className="px-4 py-3">{renderIslBadge(islSchedule.currentFyEntitlements)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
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
            Active Staff Roster ({filteredEmployees.length} Employee{filteredEmployees.length === 1 ? '' : 's'})
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            Financial Year: {selectedFY}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs" style={{ tableLayout: 'auto' }}>
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold select-none">
                <th className="px-3.5 py-3 whitespace-nowrap w-28">Employee ID</th>
                <th className="px-3 py-3 w-48">Employee Name</th>
                <th className="px-3 py-3 w-32">Farm</th>
                <th className="px-3 py-3 w-44">Designation</th>
                <th className="px-3 py-3 text-right whitespace-nowrap w-24">AL Balance</th>
                <th className="px-3 py-3 text-right whitespace-nowrap w-24">CL Balance</th>
                <th className="px-3 py-3 text-right whitespace-nowrap w-24">SL Balance</th>
                <th className="px-3.5 py-3 text-center whitespace-nowrap w-44">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    No active employees match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const cardBalances = getEmployeeCardLeaveBalances(emp);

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
              <strong className="text-slate-800">{filteredEmployees.length} matching active employees</strong>.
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

              {/* Group 2: Card Leave Balance */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-2">
                <span className="font-bold text-slate-800 block">2. Card Leave Balance (AL, CL, SL)</span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                      checked={selectedExportColumns.alCarryForward}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, alCarryForward: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>AL Carry Forward</span>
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
                      checked={selectedExportColumns.clRemaining}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, clRemaining: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>CL Remaining Balance</span>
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
                      checked={selectedExportColumns.clCarryForward}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, clCarryForward: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>CL Carry Forward</span>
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
                      checked={selectedExportColumns.slRemaining}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, slRemaining: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>SL Remaining Balance</span>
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
                      checked={selectedExportColumns.slCarryForward}
                      onChange={(e) =>
                        setSelectedExportColumns({ ...selectedExportColumns, slCarryForward: e.target.checked })
                      }
                      className="rounded text-blue-600"
                    />
                    <span>SL Carry Forward</span>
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
    </div>
  );
};
