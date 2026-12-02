import React, { useState, useMemo, useRef, useEffect } from 'react';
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
  AttendanceCalendarColors,
  MonthlyAttendanceSummary,
  FarmTransferRecord,
} from '../../types';
import {
  FY_MONTHS,
  getCalendarYearForMonth,
  getDaysInMonth,
  resolveDateAttendanceStatus,
  computeDefaultPresentAttendance,
  exportAttendanceToExcel,
  calculateMonthlyAttendanceSummary,
  calculateAttendanceSummaryFromCalendar,
  getCurrentAttendancePeriod,
  buildFarmSpecificAttendanceRecordId,
  findDuplicateAttendanceRecord,
  validateEmployeeFarmAttendanceEligibility,
  normalizeAttendanceFarmId,
} from '../../utils/attendanceUtils';
import { formatDate } from '../../utils/dateUtils';
import {
  getEffectiveCalendarCardColors,
  DEFAULT_CALENDAR_CARD_COLORS,
} from '../../utils/attendanceColorUtils';
import { AttendanceCalendar } from './AttendanceCalendar';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  hasPermission,
  hasSubModulePermission,
  hasAllFarmsAccess,
  getEffectiveFarmScopeIds,
  getAccessibleFarms,
  isInActiveFarmScope,
} from '../../utils/permissionUtils';
import { ComFormulaEditorModal } from './ComFormulaEditorModal';
import { DEFAULT_COM_FORMULA } from '../../utils/comFormulaEngine';
import {
  Plus,
  Filter,
  CheckCircle2,
  Clock,
  Edit2,
  Trash2,
  Download,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  X,
  FileSpreadsheet,
  Building2,
  Briefcase,
  Calendar,
  User,
  ShieldCheck,
  AlertCircle,
  RotateCcw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Calculator,
} from 'lucide-react';

interface CreateViewAttendanceProps {
  employees: Employee[];
  allEligibleEmployees?: Employee[];
  transferHistory?: FarmTransferRecord[];
  farms: Farm[];
  financialYears: FinancialYear[];
  attendanceRecords: AttendanceRecord[];
  leaveRecords: LeaveRecord[];
  combinedTransactions: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents: GazettedHolidayEvent[];
  islamicEvents: IslamicHolidayEvent[];
  quotaSetups: EmployeeQuotaSetup[];
  currentFYId: string;
  userName: string;
  canCreate: boolean;
  canEdit: boolean;
  canFinalize: boolean;
  canDelete: boolean;
  canExport: boolean;
  onSaveAttendanceRecord: (record: AttendanceRecord) => Promise<void>;
  onDeleteAttendanceRecord: (recordId: string) => Promise<void>;
  initialWizardState?: { fyId: string; month: string } | null;
  onClearInitialWizard?: () => void;
  initialFilters?: { fy?: string; month?: string; status?: string };
  isTier2Loading?: boolean;
  onEnsureTier2Data?: () => Promise<void>;
  cardColors?: AttendanceCalendarColors;
}

export const CreateViewAttendance: React.FC<CreateViewAttendanceProps> = ({
  employees,
  allEligibleEmployees,
  transferHistory = [],
  farms,
  financialYears,
  attendanceRecords,
  leaveRecords,
  combinedTransactions,
  leaveTypes,
  holidayEvents,
  islamicEvents,
  quotaSetups,
  currentFYId,
  userName,
  canCreate,
  canEdit,
  canFinalize,
  canDelete,
  canExport,
  onSaveAttendanceRecord,
  onDeleteAttendanceRecord,
  initialWizardState,
  onClearInitialWizard,
  initialFilters,
  isTier2Loading,
  onEnsureTier2Data,
  cardColors,
}) => {
  // Dynamically determine current month name based on current date
  const defaultCurrentMonth = useMemo(() => {
    return getCurrentAttendancePeriod(new Date(), financialYears).monthName;
  }, [financialYears]);

  // Auth context and formula authorization
  const { userProfile, selectedFarmId, assignedFarm, systemSettings, refreshAuth } = useAuth();
  const effectiveAllFarms = hasAllFarmsAccess(userProfile);
  const effectiveScope = useMemo(
    () => getEffectiveFarmScopeIds(userProfile, selectedFarmId),
    [userProfile, selectedFarmId]
  );
  const defaultFarmFilter =
    effectiveScope === 'ALL'
      ? 'ALL'
      : effectiveScope.length === 1
      ? effectiveScope[0]
      : 'ALL';
  const canEditFormula =
    hasSubModulePermission(userProfile, 'attendance', 'attendance_settings', 'settings') ||
    hasPermission(userProfile, 'website_settings', 'manage');

  // Formula Editor & Context Menu State
  const [savedComFormula, setSavedComFormula] = useState<string>(() => systemSettings?.comFormula || DEFAULT_COM_FORMULA);
  const [isFormulaModalOpen, setIsFormulaModalOpen] = useState(false);
  const [showContextMenu, setShowContextMenu] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [formulaToastMessage, setFormulaToastMessage] = useState<string | null>(null);

  // Long-press refs for mobile touch/pointer interaction
  const touchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const ignoreNextClickRef = useRef<boolean>(false);

  // Sync saved formula from Firestore / systemSettings
  useEffect(() => {
    if (systemSettings?.comFormula) {
      setSavedComFormula(systemSettings.comFormula);
    } else {
      getDoc(doc(db, 'WebsiteSystemSettings', 'main'))
        .then((snap) => {
          if (snap.exists() && snap.data().comFormula) {
            setSavedComFormula(snap.data().comFormula);
          }
        })
        .catch(() => {});
    }
  }, [systemSettings]);

  // Context menu dismissal listener with Escape key support
  useEffect(() => {
    if (!showContextMenu) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowContextMenu(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showContextMenu]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
    };
  }, []);

  // Helper to open the context menu at specific viewport coordinates, safely clamped
  const openContextMenuAt = (clientX: number, clientY: number) => {
    if (!canEditFormula) return;
    const menuWidth = 192;
    const menuHeight = 110;
    const posX = Math.max(12, Math.min(clientX, window.innerWidth - menuWidth - 12));
    const posY = Math.max(12, Math.min(clientY, window.innerHeight - menuHeight - 12));
    setContextMenuPosition({ x: posX, y: posY });
    setShowContextMenu(true);
  };

  // COM card desktop right-click / context menu handler
  const handleComContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canEditFormula) return;
    e.preventDefault();
    e.stopPropagation();

    // If mobile long-press timer just triggered the menu, suppress duplicate handling
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }

    openContextMenuAt(e.clientX, e.clientY);
  };

  // COM card mobile touch start handler (starts 500ms long-press timer to open context menu)
  const handleComTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canEditFormula) return;
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    longPressTriggeredRef.current = false;

    const touch = e.touches[0];
    if (!touch) return;
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };

    touchTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      ignoreNextClickRef.current = true;

      try {
        if (typeof window !== 'undefined' && window.navigator && window.navigator.vibrate) {
          window.navigator.vibrate(50);
        }
      } catch {}

      const posX = touchStartPosRef.current ? touchStartPosRef.current.x : touch.clientX;
      const posY = touchStartPosRef.current ? touchStartPosRef.current.y : touch.clientY;
      openContextMenuAt(posX, posY);

      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
    }, 500);
  };

  // COM card mobile touch move handler (cancels press-and-hold if finger moves > 10px for normal page scrolling)
  const handleComTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchTimerRef.current || !touchStartPosRef.current) return;
    const touch = e.touches[0];
    if (!touch) return;
    const deltaX = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const deltaY = Math.abs(touch.clientY - touchStartPosRef.current.y);

    if (deltaX > 10 || deltaY > 10) {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
      touchStartPosRef.current = null;
    }
  };

  // COM card mobile touch end handler
  const handleComTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;

    if (longPressTriggeredRef.current) {
      if (e.cancelable) {
        e.preventDefault();
      }
      // Suppress synthetic clicks emitted by mobile browsers on finger lift
      setTimeout(() => {
        longPressTriggeredRef.current = false;
        ignoreNextClickRef.current = false;
      }, 350);
    }
  };

  // COM card mobile touch cancel handler
  const handleComTouchCancel = () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;
    longPressTriggeredRef.current = false;
  };

  // Save updated formula permanently to Firestore and recalculate COM
  const handleSaveComFormula = async (newFormula: string) => {
    if (!canEditFormula) {
      throw new Error('Permission Denied: You do not have permission to edit the COM formula.');
    }
    const settingsRef = doc(db, 'WebsiteSystemSettings', 'main');
    await setDoc(
      settingsRef,
      {
        comFormula: newFormula,
        lastUpdated: new Date().toISOString(),
        lastUpdatedBy: userName || userProfile?.fullName || 'Authorized User',
      },
      { merge: true }
    );

    try {
      const attRef = doc(db, 'WebsiteSystemSettings', 'attendanceSettings');
      await setDoc(attRef, { comFormula: newFormula, lastUpdated: new Date().toISOString() }, { merge: true });
    } catch {}

    setSavedComFormula(newFormula);
    if (refreshAuth) {
      try {
        await refreshAuth();
      } catch {}
    }

    setFormulaToastMessage('COM Formula saved successfully! COM values recalculated immediately.');
    setTimeout(() => setFormulaToastMessage(null), 4000);
  };

  // Filters for the Attendance Records table
  const [filterFarm, setFilterFarm] = useState<string>(defaultFarmFilter);
  useEffect(() => {
    setFilterFarm(defaultFarmFilter);
  }, [defaultFarmFilter]);
  const [filterFY, setFilterFY] = useState<string>(initialFilters?.fy || 'ALL');
  const [filterMonth, setFilterMonth] = useState<string>(() => {
    if (initialFilters?.month && initialFilters.month !== 'ALL') {
      return initialFilters.month;
    }
    return defaultCurrentMonth;
  });
  const [filterStatus, setFilterStatus] = useState<string>(initialFilters?.status || 'ALL');
  const [filterEmployeeTerm, setFilterEmployeeTerm] = useState<string>('');

  // Sorting state for table columns
  type SortField =
    | 'employeeId'
    | 'employeeName'
    | 'farm'
    | 'designation'
    | 'financialYearId'
    | 'month'
    | 'status'
    | 'lastModified';

  const [sortField, setSortField] = useState<SortField>('month');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Sync external filters (e.g. when navigated from dashboard cards)
  useEffect(() => {
    if (initialFilters) {
      if (initialFilters.fy !== undefined) setFilterFY(initialFilters.fy);
      if (initialFilters.month !== undefined && initialFilters.month !== 'ALL') {
        setFilterMonth(initialFilters.month);
      }
      if (initialFilters.status !== undefined) setFilterStatus(initialFilters.status);
    }
  }, [initialFilters]);

  // Wizard State
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);

  // Step 1 Form Selections - automatically select current calendar month within current FY by default
  const [selectedFY, setSelectedFY] = useState<string>(() => {
    return currentFYId || getCurrentAttendancePeriod(new Date(), financialYears).financialYearId;
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    return defaultCurrentMonth;
  });

  // Combined employee pool (current roster + transferred-out employees eligible for active farm scope)
  const employeesPool = useMemo(() => {
    const seen = new Set<string>();
    const merged: Employee[] = [];
    for (const e of [...employees, ...(allEligibleEmployees || [])]) {
      const key = (e?.employeeId || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(e);
    }
    return merged;
  }, [employees, allEligibleEmployees]);

  // Available farms list for dropdown filter & Step 1 Farm selection
  const availableFarms = useMemo(() => {
    if (farms && farms.length > 0) {
      const authFarms = getAccessibleFarms(userProfile, farms);
      if (effectiveScope === 'ALL') return authFarms;
      return authFarms.filter((f) =>
        effectiveScope.some(
          (id) =>
            id.toLowerCase() === f.farmId.toLowerCase() ||
            normalizeAttendanceFarmId(id, farms).toLowerCase() ===
              normalizeAttendanceFarmId(f.farmId, farms).toLowerCase()
        )
      );
    }
    // Fallback: collect unique accessible farm names from employees list
    const uniqueFarms = Array.from(
      new Set(
        employeesPool
          .map((e) => e.farm)
          .filter((f) => Boolean(f) && isInActiveFarmScope(userProfile, selectedFarmId, f))
      )
    );
    return uniqueFarms.map((f) => ({
      farmId: f,
      farmName: f,
      farmLocation: '',
      farmStatus: 'Active' as const,
      createdBy: '',
      createdDate: '',
      lastUpdated: '',
    }));
  }, [farms, employeesPool, userProfile, selectedFarmId, effectiveScope]);

  const resolveDefaultWizardFarmId = (): string => {
    if (effectiveScope !== 'ALL' && effectiveScope.length === 1) {
      const normalizedSingle = normalizeAttendanceFarmId(effectiveScope[0], farms) || effectiveScope[0];
      const matched = availableFarms.find(
        (f) =>
          f.farmId.toLowerCase() === normalizedSingle.toLowerCase() ||
          normalizeAttendanceFarmId(f.farmId, farms).toLowerCase() === normalizedSingle.toLowerCase()
      );
      return matched ? matched.farmId : normalizedSingle;
    }
    if (filterFarm && filterFarm !== 'ALL') {
      const normalizedFilter = normalizeAttendanceFarmId(filterFarm, farms) || filterFarm;
      const matched = availableFarms.find(
        (f) =>
          f.farmId.toLowerCase() === normalizedFilter.toLowerCase() ||
          normalizeAttendanceFarmId(f.farmId, farms).toLowerCase() === normalizedFilter.toLowerCase()
      );
      if (matched) return matched.farmId;
    }
    return availableFarms[0]?.farmId || '';
  };

  const getFarmDisplayLabel = (farmIdVal: string): string => {
    const clean = normalizeAttendanceFarmId(farmIdVal, farms) || farmIdVal;
    const matched = availableFarms.find(
      (f) =>
        f.farmId.toLowerCase() === clean.toLowerCase() ||
        normalizeAttendanceFarmId(f.farmId, farms).toLowerCase() === clean.toLowerCase()
    );
    if (matched?.farmName && matched.farmName.toLowerCase() !== matched.farmId.toLowerCase()) {
      return `${matched.farmName} (${matched.farmId})`;
    }
    return matched?.farmName || clean;
  };

  const [wizardFarmId, setWizardFarmId] = useState<string>(() => resolveDefaultWizardFarmId());
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');
  const [employeeSearchTerm, setEmployeeSearchTerm] = useState<string>('');
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState<boolean>(false);

  // Immediate duplicate & transfer eligibility validation warning states
  const [duplicateWarning, setDuplicateWarning] = useState<{
    employeeId: string;
    employeeName: string;
    month: string;
    financialYearId: string;
    farmId: string;
    farmLabel: string;
  } | null>(null);
  const [eligibilityWarning, setEligibilityWarning] = useState<string | null>(null);

  // Active Record being worked on in Step 2
  const [activeRecord, setActiveRecord] = useState<AttendanceRecord | null>(null);
  const activeRecordRef = useRef<AttendanceRecord | null>(null);
  const defaultInitPersistedRef = useRef<string | null>(null);
  const proceedingRef = useRef<boolean>(false);
  const savingRef = useRef<boolean>(false);
  useEffect(() => {
    activeRecordRef.current = activeRecord;
  }, [activeRecord]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingStatus, setSavingStatus] = useState<boolean>(false);
  const [proceedingStep2, setProceedingStep2] = useState<boolean>(false);
  const [downloadingMonthly, setDownloadingMonthly] = useState<boolean>(false);

  // Keep wizardFarmId synchronized with active single-farm scope or available farms
  useEffect(() => {
    if (effectiveScope !== 'ALL' && effectiveScope.length === 1) {
      const single = resolveDefaultWizardFarmId();
      if (single && wizardFarmId !== single) {
        setWizardFarmId(single);
      }
      return;
    }
    if (availableFarms.length > 0) {
      const stillAvailable = availableFarms.some(
        (f) =>
          f.farmId.toLowerCase() === wizardFarmId.toLowerCase() ||
          normalizeAttendanceFarmId(f.farmId, farms).toLowerCase() ===
            normalizeAttendanceFarmId(wizardFarmId, farms).toLowerCase()
      );
      if (!wizardFarmId || !stillAvailable) {
        setWizardFarmId(resolveDefaultWizardFarmId());
      }
    }
  }, [effectiveScope, availableFarms, farms]);

  // Finalize Confirmation Modal State
  const [showFinalizeModal, setShowFinalizeModal] = useState<boolean>(false);
  const [blankDatesWarning, setBlankDatesWarning] = useState<number>(0);

  // Unfinalize Confirmation Modal State
  const [recordToUnfinalize, setRecordToUnfinalize] = useState<AttendanceRecord | null>(null);
  const [unfinalizing, setUnfinalizing] = useState<boolean>(false);

  // Delete Confirmation Modal State
  const [recordToDelete, setRecordToDelete] = useState<AttendanceRecord | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const employeeDropdownRef = useRef<HTMLDivElement>(null);

  // Sync selectedFY and selectedMonth when financialYears/currentFYId loads (if not launched via initialWizardState)
  useEffect(() => {
    if (!initialWizardState) {
      const curPeriod = getCurrentAttendancePeriod(new Date(), financialYears);
      if (currentFYId) {
        setSelectedFY(currentFYId);
      } else if (financialYears.length > 0) {
        setSelectedFY(curPeriod.financialYearId);
      }
      setSelectedMonth(curPeriod.monthName);
    }
  }, [currentFYId, financialYears, initialWizardState]);

  // Handle external trigger to open wizard
  useEffect(() => {
    if (initialWizardState) {
      setSelectedFY(initialWizardState.fyId);
      setSelectedMonth(initialWizardState.month);
      setWizardFarmId(resolveDefaultWizardFarmId());
      setWizardStep(1);
      setActiveRecord(null);
      setDuplicateWarning(null);
      setEligibilityWarning(null);
      setSelectedEmployeeId('');
      setWizardOpen(true);
      onClearInitialWizard?.();
    }
  }, [initialWizardState]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (employeeDropdownRef.current && !employeeDropdownRef.current.contains(e.target as Node)) {
        setEmployeeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filter Active Employees eligible for the selected Wizard Farm, Month, and Financial Year via Farm Transfer History
  const activeEmployees = useMemo(() => {
    if (!wizardFarmId) return [];
    return employeesPool.filter(
      (e) =>
        validateEmployeeFarmAttendanceEligibility({
          employee: e,
          targetFarmId: wizardFarmId,
          financialYearId: selectedFY,
          month: selectedMonth,
          transferHistory,
          farms,
        }).eligible
    );
  }, [employeesPool, wizardFarmId, selectedFY, selectedMonth, transferHistory, farms]);

  // Quota configuration lookup
  const isEmployeeQuotaConfigured = (empId: string, fyId: string): boolean => {
    const setup = quotaSetups.find((s) => s.employeeId === empId && s.financialYearId === fyId);
    return Boolean(setup && (setup.isCompleted || setup.status === 'Completed'));
  };

  // Selected employee object for the active wizard
  const selectedEmployeeObj = useMemo(() => {
    const targetId = activeRecord ? activeRecord.employeeId : selectedEmployeeId;
    return employeesPool.find((e) => e.employeeId === targetId) || null;
  }, [employeesPool, activeRecord, selectedEmployeeId]);

  // Calendar year and monthNumber for active wizard
  const activeMonthInfo = useMemo(() => {
    const targetMonth = activeRecord ? activeRecord.month : selectedMonth;
    const targetFY = activeRecord ? activeRecord.financialYearId : selectedFY;
    const found = FY_MONTHS.find((m) => m.monthName === targetMonth) || FY_MONTHS[0];
    const year = getCalendarYearForMonth(targetFY, found.monthNumber);
    return {
      monthName: found.monthName,
      monthNumber: found.monthNumber,
      year,
    };
  }, [activeRecord, selectedMonth, selectedFY]);

  // Calculated Monthly Attendance Summary (12 values)
  const summaryValues = useMemo<MonthlyAttendanceSummary>(() => {
    // If historical finalized record already has saved summary, preserve and display it directly
    if (activeRecord?.status === 'Finalized' && activeRecord.monthlySummary) {
      return activeRecord.monthlySummary;
    }
    if (!selectedEmployeeObj || !activeRecord) {
      const daysInMo =
        activeMonthInfo.year && activeMonthInfo.monthNumber
          ? getDaysInMonth(activeMonthInfo.year, activeMonthInfo.monthNumber)
          : 0;
      return {
        absent: 0,
        p: 0,
        od: 0,
        al: 0,
        cl: 0,
        sl: 0,
        mo: 0,
        gl: 0,
        lwp: 0,
        workingDays: daysInMo,
        daysWorked: 0,
        com: 0,
      };
    }

    return calculateAttendanceSummaryFromCalendar({
      year: activeMonthInfo.year,
      monthNumber: activeMonthInfo.monthNumber,
      employee: selectedEmployeeObj,
      leaveRecords,
      combinedTransactions,
      leaveTypes,
      holidayEvents,
      islamicEvents,
      manualAttendance: activeRecord.manualAttendance || {},
      customComFormula: savedComFormula,
    });
  }, [
    activeRecord,
    selectedEmployeeObj,
    activeMonthInfo,
    leaveRecords,
    combinedTransactions,
    leaveTypes,
    holidayEvents,
    islamicEvents,
    savedComFormula,
  ]);

  // Centralized effective calendar card colors for summary cards
  const effectiveColors = useMemo(() => {
    return getEffectiveCalendarCardColors(cardColors);
  }, [cardColors]);

  // Standard Monthly Attendance Summary items (9 items) in exact sequence with uniform Dark Red styling
  const standardSummaryCards = useMemo(() => {
    const DARK_RED = '#8B0000';

    return [
      { id: 'absent', label: 'Absent', value: summaryValues.absent, color: DARK_RED },
      { id: 'p', label: 'P', value: summaryValues.p, color: DARK_RED },
      { id: 'od', label: 'OD', value: summaryValues.od, color: DARK_RED },
      { id: 'mo', label: 'MO', value: summaryValues.mo, color: DARK_RED },
      { id: 'al', label: 'AL', value: summaryValues.al, color: DARK_RED },
      { id: 'cl', label: 'CL', value: summaryValues.cl, color: DARK_RED },
      { id: 'sl', label: 'SL', value: summaryValues.sl, color: DARK_RED },
      { id: 'gl', label: 'GL', value: summaryValues.gl, color: DARK_RED },
      { id: 'lwp', label: 'LWP', value: summaryValues.lwp, color: DARK_RED },
    ];
  }, [summaryValues]);

  // Dedicated Calculated Summary items (3 items: Working Days, Days Worked, COM)
  const calculatedSummaryCards = useMemo(() => {
    return [
      { id: 'workingDays', label: 'Working Days', value: summaryValues.workingDays },
      { id: 'daysWorked', label: 'Days Worked', value: summaryValues.daysWorked },
      { id: 'com', label: 'COM', value: summaryValues.com },
    ];
  }, [summaryValues]);

  // Combined 12 items preserved for backwards compatibility
  const summaryCardItems = useMemo(() => {
    const DARK_RED = '#8B0000';
    return [
      ...standardSummaryCards,
      { id: 'workingDays', label: 'Working Days', value: summaryValues.workingDays, color: DARK_RED },
      { id: 'daysWorked', label: 'Days Worked', value: summaryValues.daysWorked, color: DARK_RED },
      { id: 'com', label: 'COM', value: summaryValues.com, color: DARK_RED },
    ];
  }, [standardSummaryCards, summaryValues]);

  // Filtered employees for dropdown search
  const filteredEmployeesForDropdown = useMemo(() => {
    const term = employeeSearchTerm.trim().toLowerCase();
    if (!term) return activeEmployees;
    return activeEmployees.filter(
      (e) =>
        e.employeeId.toLowerCase().includes(term) ||
        e.employeeName.toLowerCase().includes(term) ||
        (e.farm || '').toLowerCase().includes(term)
    );
  }, [activeEmployees, employeeSearchTerm]);

  // Check for duplicate record using all 4 required identifiers:
  // 1. Employee ID, 2. Financial Year, 3. Month, 4. Farm ID
  const checkDuplicateRecord = (
    empId: string,
    fyId: string,
    month: string,
    farmId: string = wizardFarmId
  ): AttendanceRecord | null => {
    return findDuplicateAttendanceRecord(attendanceRecords, {
      employeeId: empId,
      financialYearId: fyId,
      month,
      farmId,
      farms,
    });
  };

  const validateStep1Selection = (
    empId: string,
    fyId: string,
    month: string,
    farmId: string
  ): boolean => {
    const empObj = employeesPool.find((e) => e.employeeId === empId);
    const canonicalFarm = normalizeAttendanceFarmId(farmId, farms) || farmId;

    const existing = checkDuplicateRecord(empId, fyId, month, canonicalFarm);
    if (existing) {
      const empName = empObj ? empObj.employeeName : empId;
      setEligibilityWarning(null);
      setDuplicateWarning({
        employeeId: empId,
        employeeName: empName,
        month,
        financialYearId: fyId,
        farmId: canonicalFarm,
        farmLabel: getFarmDisplayLabel(canonicalFarm),
      });
      setSelectedEmployeeId('');
      return false;
    }

    if (!empObj) {
      setDuplicateWarning(null);
      setEligibilityWarning('Selected employee record could not be found.');
      setSelectedEmployeeId('');
      return false;
    }

    const eligibility = validateEmployeeFarmAttendanceEligibility({
      employee: empObj,
      targetFarmId: canonicalFarm,
      financialYearId: fyId,
      month,
      transferHistory,
      farms,
    });
    if (!eligibility.eligible) {
      setDuplicateWarning(null);
      setEligibilityWarning(
        eligibility.reason ||
          `${empObj.employeeName} (${empId}) is not eligible for attendance on Farm ${getFarmDisplayLabel(
            canonicalFarm
          )} for ${month} (${fyId}).`
      );
      setSelectedEmployeeId('');
      return false;
    }

    setDuplicateWarning(null);
    setEligibilityWarning(null);
    return true;
  };

  // Immediate validation handler when an employee is clicked or selected
  const handleSelectEmployee = (empId: string) => {
    setEmployeeDropdownOpen(false);
    setSaveError(null);

    if (!validateStep1Selection(empId, selectedFY, selectedMonth, wizardFarmId)) {
      return;
    }

    setSelectedEmployeeId(empId);
  };

  // Handle FY, Month, or Farm change in Step 1 (re-validate if an employee is currently selected)
  const handleFYChange = (newFY: string) => {
    setSelectedFY(newFY);
    setSaveError(null);
    if (selectedEmployeeId) {
      validateStep1Selection(selectedEmployeeId, newFY, selectedMonth, wizardFarmId);
    } else {
      setDuplicateWarning(null);
      setEligibilityWarning(null);
    }
  };

  const handleMonthChange = (newMonth: string) => {
    setSelectedMonth(newMonth);
    setSaveError(null);
    if (selectedEmployeeId) {
      validateStep1Selection(selectedEmployeeId, selectedFY, newMonth, wizardFarmId);
    } else {
      setDuplicateWarning(null);
      setEligibilityWarning(null);
    }
  };

  const handleWizardFarmChange = (newFarmId: string) => {
    setWizardFarmId(newFarmId);
    setSaveError(null);
    if (selectedEmployeeId) {
      validateStep1Selection(selectedEmployeeId, selectedFY, selectedMonth, newFarmId);
    } else {
      setDuplicateWarning(null);
      setEligibilityWarning(null);
    }
  };

  // Start Step 1 -> Validate and open Step 2
  const handleProceedToStep2 = async () => {
    if (proceedingRef.current) return;
    setSaveError(null);

    if (!canCreate) {
      setSaveError('Permission Denied: You do not have permission to create attendance records.');
      return;
    }
    if (!selectedFY) {
      setSaveError('Please select a Financial Year.');
      return;
    }
    if (!selectedMonth) {
      setSaveError('Please select a Month.');
      return;
    }
    if (!wizardFarmId) {
      setSaveError('Please select a Farm for attendance creation.');
      return;
    }
    if (!isInActiveFarmScope(userProfile, selectedFarmId, wizardFarmId)) {
      setSaveError('Permission Denied: Selected Farm is outside your active farm scope.');
      return;
    }
    if (!selectedEmployeeId) {
      setSaveError('Please select an active employee.');
      return;
    }

    proceedingRef.current = true;
    setProceedingStep2(true);
    try {
      if (onEnsureTier2Data) {
        await onEnsureTier2Data();
      }

      if (!validateStep1Selection(selectedEmployeeId, selectedFY, selectedMonth, wizardFarmId)) {
        return;
      }

      const emp = employeesPool.find((e) => e.employeeId === selectedEmployeeId);
      if (!emp) {
        setSaveError('Selected employee is not currently eligible.');
        return;
      }

      const mInfo = FY_MONTHS.find((m) => m.monthName === selectedMonth) || FY_MONTHS[0];
      const year = getCalendarYearForMonth(selectedFY, mInfo.monthNumber);
      const canonicalFarmId = normalizeAttendanceFarmId(wizardFarmId, farms) || wizardFarmId;
      const newRecordId = buildFarmSpecificAttendanceRecordId(
        emp.employeeId,
        selectedFY,
        selectedMonth,
        canonicalFarmId,
        farms
      );
      const nowIso = new Date().toISOString();

      const defaultInit = computeDefaultPresentAttendance({
        year,
        monthNumber: mInfo.monthNumber,
        employee: emp,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: {},
        clearedDates: [],
      });

      const record: AttendanceRecord = {
        id: newRecordId,
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        farmId: canonicalFarmId,
        designation: emp.designation,
        financialYearId: selectedFY,
        month: selectedMonth,
        monthNumber: mInfo.monthNumber,
        year,
        status: 'Unfinalized',
        manualAttendance: defaultInit.manualAttendance,
        clearedDates: [],
        createdDate: nowIso,
        createdBy: userName || 'Authorized Staff',
        lastModified: nowIso,
        lastModifiedBy: userName || 'Authorized Staff',
      };

      defaultInitPersistedRef.current = null;
      activeRecordRef.current = record;
      setActiveRecord(record);
      setWizardStep(2);
    } finally {
      proceedingRef.current = false;
      setProceedingStep2(false);
    }
  };

  // Cancel wizard and return cleanly to Attendance Records page without saving
  const handleCancelWizard = () => {
    setWizardOpen(false);
    setActiveRecord(null);
    setDuplicateWarning(null);
    setEligibilityWarning(null);
    setSaveError(null);
    setWizardStep(1);
    setSelectedEmployeeId('');
    setEmployeeSearchTerm('');
    if (onClearInitialWizard) {
      onClearInitialWizard();
    }
  };

  // Save attendance record and return to Attendance Records page upon completion
  const handleSaveAndExit = async () => {
    if (savingRef.current) return;
    if (!activeRecord || !selectedEmployeeObj) return;
    if (!isInActiveFarmScope(userProfile, selectedFarmId, activeRecord.farmId)) {
      setSaveError('Permission Denied: You cannot save attendance records outside your active farm scope.');
      return;
    }
    const isNewDoc = !attendanceRecords.some((r) => r.id === activeRecord.id);
    if (isNewDoc && !canCreate) {
      setSaveError('Permission Denied: You do not have permission to create attendance records.');
      return;
    }
    if (!isNewDoc && !canEdit) {
      setSaveError('Permission Denied: You do not have permission to edit attendance records.');
      return;
    }

    if (isNewDoc) {
      // Final 4-key duplicate check & Farm Transfer History eligibility check immediately before saving
      const existing = checkDuplicateRecord(
        activeRecord.employeeId,
        activeRecord.financialYearId,
        activeRecord.month,
        activeRecord.farmId
      );
      if (existing) {
        setSaveError(
          `Attendance Record Already Exists! An attendance record for ${existing.employeeName} (${existing.employeeId}) already exists for ${existing.month} (${existing.financialYearId}) at Farm ${getFarmDisplayLabel(
            activeRecord.farmId
          )}.`
        );
        return;
      }

      const eligibility = validateEmployeeFarmAttendanceEligibility({
        employee: selectedEmployeeObj,
        targetFarmId: activeRecord.farmId,
        financialYearId: activeRecord.financialYearId,
        month: activeRecord.month,
        transferHistory,
        farms,
      });
      if (!eligibility.eligible) {
        setSaveError(
          eligibility.reason ||
            `Employee ${selectedEmployeeObj.employeeId} is not eligible for attendance on Farm ${getFarmDisplayLabel(
              activeRecord.farmId
            )} for ${activeRecord.month} (${activeRecord.financialYearId}).`
        );
        return;
      }
    }

    savingRef.current = true;
    setSavingStatus(true);
    setSaveError(null);
    try {
      // 1. Recalculate all nine attendance code counts, 2. Working Days, 3. Days Worked, 4. Com
      const summaryToSave = calculateAttendanceSummaryFromCalendar({
        year: activeMonthInfo.year,
        monthNumber: activeMonthInfo.monthNumber,
        employee: selectedEmployeeObj,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: activeRecord.manualAttendance || {},
        customComFormula: savedComFormula,
      });

      // 5. Validate all calculated values
      if (
        typeof summaryToSave.absent !== 'number' ||
        typeof summaryToSave.p !== 'number' ||
        typeof summaryToSave.od !== 'number' ||
        typeof summaryToSave.al !== 'number' ||
        typeof summaryToSave.cl !== 'number' ||
        typeof summaryToSave.sl !== 'number' ||
        typeof summaryToSave.mo !== 'number' ||
        typeof summaryToSave.gl !== 'number' ||
        typeof summaryToSave.lwp !== 'number' ||
        typeof summaryToSave.workingDays !== 'number' ||
        typeof summaryToSave.daysWorked !== 'number' ||
        typeof summaryToSave.com !== 'number' ||
        isNaN(summaryToSave.com)
      ) {
        throw new Error('Validation failed: One or more calculated summary values are invalid.');
      }

      const nowIso = new Date().toISOString();
      // 6. Save all 12 values permanently in the attendance record in Firestore
      const recordToSave: AttendanceRecord = {
        ...activeRecord,
        monthlySummary: summaryToSave,
        lastModified: nowIso,
        lastModifiedBy: userName || 'Authorized Staff',
      };

      await onSaveAttendanceRecord(recordToSave);
      setWizardOpen(false);
      setActiveRecord(null);
      setDuplicateWarning(null);
      setEligibilityWarning(null);
      setWizardStep(1);
      setSelectedEmployeeId('');
      setEmployeeSearchTerm('');
      if (onClearInitialWizard) {
        onClearInitialWizard();
      }
    } catch (err: any) {
      console.error('Error saving attendance record:', err);
      setSaveError('Failed to save attendance record: ' + (err?.message || 'Network error'));
    } finally {
      savingRef.current = false;
      setSavingStatus(false);
    }
  };

  // Open an existing record for editing / viewing
  const handleOpenExistingRecord = async (record: AttendanceRecord, step: 1 | 2 = 2) => {
    if (step === 2 && onEnsureTier2Data) {
      await onEnsureTier2Data();
    }
    setActiveRecord(record);
    setSelectedFY(record.financialYearId);
    setSelectedMonth(record.month);
    setWizardFarmId(normalizeAttendanceFarmId(record.farmId, farms) || record.farmId);
    setSelectedEmployeeId(record.employeeId);
    setDuplicateWarning(null);
    setEligibilityWarning(null);
    setWizardStep(step);
    setWizardOpen(true);
  };

  // Reset default init guard when closing wizard or switching record
  useEffect(() => {
    if (!wizardOpen || wizardStep !== 2) {
      defaultInitPersistedRef.current = null;
    }
  }, [wizardOpen, wizardStep]);

  // Idempotent Default Present Initialization when Step 2 Calendar loads (after Tier 2 leave data is ready)
  useEffect(() => {
    if (!wizardOpen || wizardStep !== 2 || !activeRecord || !selectedEmployeeObj || isTier2Loading) {
      return;
    }
    if (activeRecord.status === 'Finalized' || !canEdit) {
      return;
    }
    if (!isInActiveFarmScope(userProfile, selectedFarmId, activeRecord.farmId)) {
      return;
    }

    const { manualAttendance: nextManual, addedCount } = computeDefaultPresentAttendance({
      year: activeMonthInfo.year,
      monthNumber: activeMonthInfo.monthNumber,
      employee: selectedEmployeeObj,
      leaveRecords,
      combinedTransactions,
      leaveTypes,
      holidayEvents,
      islamicEvents,
      manualAttendance: activeRecord.manualAttendance || {},
      clearedDates: activeRecord.clearedDates || [],
    });

    if (addedCount === 0) {
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedSummary = calculateAttendanceSummaryFromCalendar({
      year: activeMonthInfo.year,
      monthNumber: activeMonthInfo.monthNumber,
      employee: selectedEmployeeObj,
      leaveRecords,
      combinedTransactions,
      leaveTypes,
      holidayEvents,
      islamicEvents,
      manualAttendance: nextManual,
      customComFormula: savedComFormula,
    });

    const updatedRecord: AttendanceRecord = {
      ...activeRecord,
      manualAttendance: nextManual,
      monthlySummary: updatedSummary,
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
    };

    activeRecordRef.current = updatedRecord;
    setActiveRecord(updatedRecord);

    const isExistingRecord = attendanceRecords.some((r) => r.id === activeRecord.id);
    if (isExistingRecord && defaultInitPersistedRef.current !== activeRecord.id) {
      defaultInitPersistedRef.current = activeRecord.id;
      onSaveAttendanceRecord(updatedRecord).catch((err) => {
        console.error('Default Present persistence error:', err);
      });
    }
  }, [
    wizardOpen,
    wizardStep,
    activeRecord,
    selectedEmployeeObj,
    isTier2Loading,
    canEdit,
    userProfile,
    selectedFarmId,
    activeMonthInfo.year,
    activeMonthInfo.monthNumber,
    leaveRecords,
    combinedTransactions,
    leaveTypes,
    holidayEvents,
    islamicEvents,
    savedComFormula,
    userName,
    attendanceRecords,
    onSaveAttendanceRecord,
  ]);

  // Mark Attendance Status (P, A, OD, TRF, RES, LFT, or '' for Clear)
  const handleMarkAttendance = async (
    dateStr: string,
    status: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT' | ''
  ) => {
    const currentRecord = activeRecordRef.current || activeRecord;
    if (!currentRecord) return;
    if (currentRecord.status === 'Finalized') {
      return;
    }
    const isExistingRec = attendanceRecords.some((r) => r.id === currentRecord.id);
    if ((isExistingRec && !canEdit) || (!isExistingRec && !canCreate && !canEdit)) {
      setSaveError('Permission Denied: You do not have permission to edit attendance records.');
      return;
    }
    if (!isInActiveFarmScope(userProfile, selectedFarmId, currentRecord.farmId)) {
      setSaveError('Permission Denied: You cannot edit attendance records outside your active farm scope.');
      return;
    }
    setSaveError(null);

    const updatedManual = { ...currentRecord.manualAttendance };
    const existingCleared = currentRecord.clearedDates || [];
    let updatedCleared: string[];

    if (status === '') {
      delete updatedManual[dateStr];
      updatedCleared = Array.from(new Set([...existingCleared, dateStr])).sort();
    } else {
      updatedManual[dateStr] = status;
      updatedCleared = existingCleared.filter((d) => d !== dateStr);
    }

    const nowIso = new Date().toISOString();
    let updatedSummary = currentRecord.monthlySummary;
    if (selectedEmployeeObj) {
      updatedSummary = calculateAttendanceSummaryFromCalendar({
        year: activeMonthInfo.year,
        monthNumber: activeMonthInfo.monthNumber,
        employee: selectedEmployeeObj,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: updatedManual,
        customComFormula: savedComFormula,
      });
    }

    const updatedRecord: AttendanceRecord = {
      ...currentRecord,
      manualAttendance: updatedManual,
      clearedDates: updatedCleared,
      monthlySummary: updatedSummary,
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
    };

    // Update activeRecord state in memory immediately (and ref synchronously for rapid shortcuts)
    activeRecordRef.current = updatedRecord;
    setActiveRecord(updatedRecord);

    // If editing an existing record that already exists on file, persist immediately
    if (isExistingRec) {
      setSavingStatus(true);
      try {
        await onSaveAttendanceRecord(updatedRecord);
      } catch (err: any) {
        console.error('Auto-save attendance error:', err);
        setSaveError(
          `Failed to save attendance change for ${formatDate(dateStr)}: ${
            err?.message || 'Network error'
          }. Please try again.`
        );
      } finally {
        setSavingStatus(false);
      }
    }
  };

  // Check blank dates before finalization
  const handleInitiateFinalize = async (targetRecord?: AttendanceRecord, targetEmp?: Employee) => {
    const preRec = targetRecord || activeRecord;
    if (!canFinalize) {
      setSaveError('Permission Denied: You do not have permission to finalize attendance records.');
      return;
    }
    if (preRec && !isInActiveFarmScope(userProfile, selectedFarmId, preRec.farmId)) {
      setSaveError('Permission Denied: You cannot finalize attendance records outside your active farm scope.');
      return;
    }
    if (onEnsureTier2Data) {
      await onEnsureTier2Data();
    }
    const rec = targetRecord || activeRecord;
    const emp = targetEmp || selectedEmployeeObj;
    if (!rec || !emp) return;

    if (targetRecord) {
      setActiveRecord(rec);
      setSelectedEmployeeId(emp.employeeId);
      setSelectedFY(rec.financialYearId);
      setSelectedMonth(rec.month);
    }

    const mInfo = FY_MONTHS.find((m) => m.monthName === rec.month) || FY_MONTHS[0];
    const year = rec.year || getCalendarYearForMonth(rec.financialYearId, mInfo.monthNumber);
    const totalDays = getDaysInMonth(year, mInfo.monthNumber);
    let blankCount = 0;

    for (let d = 1; d <= totalDays; d++) {
      const mm = String(mInfo.monthNumber).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const dateStr = `${year}-${mm}-${dd}`;

      const res = resolveDateAttendanceStatus({
        dateStr,
        employee: emp,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: rec.manualAttendance,
      });

      if (res.displayCode === '') {
        blankCount++;
      }
    }

    setBlankDatesWarning(blankCount);
    setShowFinalizeModal(true);
  };

  // Confirm Finalize
  const handleConfirmFinalize = async () => {
    if (!activeRecord) return;
    if (!canFinalize || !isInActiveFarmScope(userProfile, selectedFarmId, activeRecord.farmId)) {
      setShowFinalizeModal(false);
      setSaveError('Permission Denied: You are not authorized to finalize this attendance record.');
      return;
    }
    setShowFinalizeModal(false);
    setSavingStatus(true);

    const nowIso = new Date().toISOString();
    let finalizedSummary = activeRecord.monthlySummary;
    if (selectedEmployeeObj) {
      finalizedSummary = calculateAttendanceSummaryFromCalendar({
        year: activeMonthInfo.year,
        monthNumber: activeMonthInfo.monthNumber,
        employee: selectedEmployeeObj,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: activeRecord.manualAttendance || {},
        customComFormula: savedComFormula,
      });
    }

    const finalizedRecord: AttendanceRecord = {
      ...activeRecord,
      status: 'Finalized',
      monthlySummary: finalizedSummary,
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
      finalizedDate: nowIso,
      finalizedBy: userName || 'Authorized Staff',
    };

    setActiveRecord(finalizedRecord);

    try {
      await onSaveAttendanceRecord(finalizedRecord);
      if (wizardOpen) {
        setWizardOpen(false);
        setActiveRecord(null);
        setDuplicateWarning(null);
        setWizardStep(1);
        setSelectedEmployeeId('');
        setEmployeeSearchTerm('');
        if (onClearInitialWizard) {
          onClearInitialWizard();
        }
      } else {
        setActiveRecord(null);
      }
    } catch (err: any) {
      console.error('Finalization save error:', err);
      setSaveError('Failed to finalize attendance: ' + (err?.message || 'Network error'));
    } finally {
      setSavingStatus(false);
    }
  };

  // Confirm Unfinalize Attendance Record
  const handleConfirmUnfinalize = async () => {
    if (!recordToUnfinalize) return;
    if (!canFinalize || !isInActiveFarmScope(userProfile, selectedFarmId, recordToUnfinalize.farmId)) {
      setRecordToUnfinalize(null);
      setSaveError('Permission Denied: You are not authorized to unfinalize this attendance record.');
      return;
    }
    setUnfinalizing(true);
    setSaveError(null);

    const nowIso = new Date().toISOString();
    const unfinalizedRecord: AttendanceRecord = {
      ...recordToUnfinalize,
      status: 'Unfinalized',
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
    };

    try {
      await onSaveAttendanceRecord(unfinalizedRecord);

      // If we are currently viewing this record in wizard step 2, update activeRecord in memory so editing unlocks immediately
      if (activeRecord && activeRecord.id === unfinalizedRecord.id) {
        setActiveRecord(unfinalizedRecord);
      }

      setRecordToUnfinalize(null);
    } catch (err: any) {
      console.error('Error unfinalizing attendance record:', err);
      setSaveError('Failed to unfinalize attendance: ' + (err?.message || 'Network error'));
    } finally {
      setUnfinalizing(false);
    }
  };

  // Confirm Delete Record
  const handleConfirmDelete = async () => {
    if (!recordToDelete) return;
    if (!canDelete || !isInActiveFarmScope(userProfile, selectedFarmId, recordToDelete.farmId)) {
      setRecordToDelete(null);
      setSaveError('Permission Denied: You are not authorized to delete this attendance record.');
      return;
    }
    setDeleting(true);
    try {
      await onDeleteAttendanceRecord(recordToDelete.id);
      setRecordToDelete(null);
      if (activeRecord?.id === recordToDelete.id) {
        setWizardOpen(false);
        setActiveRecord(null);
      }
    } catch (err: any) {
      alert('Failed to delete attendance record: ' + (err?.message || 'Server error'));
    } finally {
      setDeleting(false);
    }
  };

  // Chronological ranking helper for sorting Month
  const getChronologicalMonthRank = (rec: AttendanceRecord): number => {
    const mInfo = FY_MONTHS.find((m) => m.monthName === rec.month) || FY_MONTHS[0];
    const yr = rec.year || getCalendarYearForMonth(rec.financialYearId, mInfo.monthNumber);
    return yr * 100 + mInfo.monthNumber;
  };

  // Filtered and Sorted attendance records for the table below (strictly Farm-scoped)
  const filteredAndSortedRecords = useMemo(() => {
    const filtered = attendanceRecords.filter((rec) => {
      const emp = employeesPool.find((e) => e.employeeId === rec.employeeId);
      const recordFarm = normalizeAttendanceFarmId(rec.farmId || emp?.farm || '', farms);

      // 0. Enforce strict Farm-specific active farm scope (never mix another Farm's record)
      if (!isInActiveFarmScope(userProfile, selectedFarmId, recordFarm)) {
        return false;
      }

      // 1. Farm Filter
      if (filterFarm !== 'ALL') {
        const canonicalFilterFarm = normalizeAttendanceFarmId(filterFarm, farms);
        if (recordFarm.toLowerCase() !== canonicalFilterFarm.toLowerCase()) {
          return false;
        }
      }

      // 2. Financial Year Filter
      if (filterFY !== 'ALL' && rec.financialYearId !== filterFY) {
        return false;
      }

      // 3. Month Filter (All Months removed - exact month match)
      if (filterMonth && filterMonth !== 'ALL' && rec.month !== filterMonth) {
        return false;
      }

      // 4. Attendance Status Filter
      if (filterStatus !== 'ALL') {
        if (filterStatus === 'Unfinalized') {
          if (rec.status !== 'Unfinalized' && rec.status !== 'Pending Finalization') {
            return false;
          }
        } else if (rec.status !== filterStatus) {
          return false;
        }
      }

      // 5. Employee Search Filter
      if (filterEmployeeTerm.trim()) {
        const term = filterEmployeeTerm.trim().toLowerCase();
        const idMatch = (rec.employeeId || '').toLowerCase().includes(term);
        const nameMatch = (rec.employeeName || '').toLowerCase().includes(term);
        if (!idMatch && !nameMatch) return false;
      }
      return true;
    });

    // Sorting logic
    return [...filtered].sort((a, b) => {
      let result = 0;

      if (sortField === 'month') {
        // Chronological month sorting
        const rankA = getChronologicalMonthRank(a);
        const rankB = getChronologicalMonthRank(b);
        result = rankA - rankB;
      } else if (sortField === 'employeeId') {
        result = (a.employeeId || '').localeCompare(b.employeeId || '');
      } else if (sortField === 'employeeName') {
        result = (a.employeeName || '').localeCompare(b.employeeName || '');
      } else if (sortField === 'farm') {
        const empA = employeesPool.find((e) => e.employeeId === a.employeeId);
        const empB = employeesPool.find((e) => e.employeeId === b.employeeId);
        const farmA = a.farmId || empA?.farm || '';
        const farmB = b.farmId || empB?.farm || '';
        result = farmA.localeCompare(farmB);
      } else if (sortField === 'designation') {
        const empA = employeesPool.find((e) => e.employeeId === a.employeeId);
        const empB = employeesPool.find((e) => e.employeeId === b.employeeId);
        const desigA = a.designation || empA?.designation || '';
        const desigB = b.designation || empB?.designation || '';
        result = desigA.localeCompare(desigB);
      } else if (sortField === 'financialYearId') {
        result = (a.financialYearId || '').localeCompare(b.financialYearId || '');
      } else if (sortField === 'status') {
        result = (a.status || '').localeCompare(b.status || '');
      } else if (sortField === 'lastModified') {
        const timeA = new Date(a.lastModified || 0).getTime();
        const timeB = new Date(b.lastModified || 0).getTime();
        result = timeA - timeB;
      }

      if (sortDirection === 'desc') {
        result = -result;
      }

      // Secondary tie-breaker: Employee ID ascending
      if (result === 0) {
        return (a.employeeId || '').localeCompare(b.employeeId || '');
      }

      return result;
    });
  }, [
    attendanceRecords,
    employeesPool,
    farms,
    userProfile,
    selectedFarmId,
    filterFarm,
    filterFY,
    filterMonth,
    filterStatus,
    filterEmployeeTerm,
    sortField,
    sortDirection,
  ]);

  // Download Monthly Attendance Excel (all accessible Finalized records, independent of table filters)
  const handleDownloadMonthlyAttendance = async () => {
    if (downloadingMonthly) return;
    if (!canExport) {
      setSaveError('Permission Denied: You do not have permission to export attendance records.');
      return;
    }

    setDownloadingMonthly(true);
    setSaveError(null);
    try {
      const {
        filterEligibleFinalizedRecords,
        resolveMonthlyAttendanceReportMeta,
        buildMonthlyAttendanceRows,
        exportMonthlyAttendanceToExcel,
      } = await import('../../utils/monthlyAttendanceExport');

      const finalizedRecords = filterEligibleFinalizedRecords({
        attendanceRecords,
        employees: employeesPool,
        userProfile,
        selectedFarmId,
        filterFarm,
        filterMonth,
        filterFY,
        filterStatus,
        currentFYId,
        financialYears,
      });

      if (finalizedRecords.length === 0) {
        setSaveError('No Finalized Attendance Records Found.');
        return;
      }

      const meta = resolveMonthlyAttendanceReportMeta({
        farms,
        availableFarms,
        assignedFarm,
        selectedFarmId,
        filterFarm,
        filterMonth,
        filterFY,
        currentFYId,
        financialYears,
      });

      const { rows, grandTotals } = buildMonthlyAttendanceRows(finalizedRecords, employeesPool);

      await exportMonthlyAttendanceToExcel({
        meta,
        rows,
        grandTotals,
      });
    } catch (err: any) {
      console.error('Error downloading monthly attendance Excel:', err);
      setSaveError('Failed to download monthly attendance Excel: ' + (err?.message || 'Unexpected error'));
    } finally {
      setDownloadingMonthly(false);
    }
  };

  // Handle Header Column Sort Toggle
  const handleSortToggle = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      // Default to descending for Month & Last Modified, ascending for others
      if (field === 'month' || field === 'lastModified') {
        setSortDirection('desc');
      } else {
        setSortDirection('asc');
      }
    }
  };

  // Helper to render Column Sort Icon
  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 opacity-60 group-hover:opacity-100" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-400" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-400" />
    );
  };

  // Render Finalize Confirmation Modal
  const renderFinalizeModal = () => {
    if (!showFinalizeModal) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
          <div className="flex items-center gap-3 text-amber-600">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h3 className="font-bold text-slate-900 text-base">Finalize Attendance</h3>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Are you sure you want to finalize this attendance for{' '}
            <strong>{activeRecord?.employeeName}</strong> ({activeRecord?.employeeId}) for{' '}
            <strong>
              {activeRecord?.month} ({activeRecord?.financialYearId})
            </strong>
            ?
          </p>

          {blankDatesWarning > 0 && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-900 space-y-1">
              <span className="font-bold block">Blank Dates Notice:</span>
              <p>
                This monthly record contains <strong>{blankDatesWarning} unmarked / blank date(s)</strong>.
                Attendance can still be finalized before the month completes.
              </p>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setShowFinalizeModal(false)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmFinalize}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Continue Finalization</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Render Unfinalize Confirmation Modal
  const renderUnfinalizeModal = () => {
    if (!recordToUnfinalize) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
          <div className="flex items-center gap-3 text-amber-600">
            <RotateCcw className="w-6 h-6 shrink-0" />
            <h3 className="font-bold text-slate-900 text-base">Unfinalize Attendance Record</h3>
          </div>

          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <p>
              Are you sure you want to unfinalize this attendance record for{' '}
              <strong>{recordToUnfinalize.employeeName}</strong> ({recordToUnfinalize.employeeId}) for{' '}
              <strong>
                {recordToUnfinalize.month} ({recordToUnfinalize.financialYearId})
              </strong>
              ? This action will make the record editable again.
            </p>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={unfinalizing}
              onClick={() => setRecordToUnfinalize(null)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={unfinalizing}
              onClick={handleConfirmUnfinalize}
              className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{unfinalizing ? 'Unfinalizing...' : 'Confirm Unfinalize'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Render Delete Confirmation Modal
  const renderDeleteModal = () => {
    if (!recordToDelete) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
          <div className="flex items-center gap-3 text-rose-600">
            <AlertCircle className="w-6 h-6 shrink-0" />
            <h3 className="font-bold text-slate-900 text-base">Delete Attendance Record</h3>
          </div>

          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <p>
              Are you sure you want to delete the monthly attendance record for{' '}
              <strong>{recordToDelete.employeeName}</strong> ({recordToDelete.employeeId}) for{' '}
              <strong>
                {recordToDelete.month} {recordToDelete.financialYearId}
              </strong>
              ?
            </p>
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-800">
              <strong>Data Protection:</strong> Only this monthly Attendance record will be deleted.
              Leave transactions, leave balances, employee quotas, employee setups, and employee profiles
              remain completely unaffected.
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setRecordToDelete(null)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Helper to render COM Formula Editor Modal, Context Menu, and Toast Banner
  const renderComFormulaOverlay = () => {
    return (
      <>
        {/* COM Card Custom Context Menu & Backdrop */}
        {canEditFormula && showContextMenu && contextMenuPosition && (
          <>
            {/* Full-screen backdrop to capture outside clicks/taps cleanly on desktop and mobile */}
            <div
              className="fixed inset-0 z-40 bg-transparent"
              data-testid="com-context-menu-backdrop"
              onClick={(e) => {
                e.stopPropagation();
                if (ignoreNextClickRef.current) return;
                setShowContextMenu(false);
              }}
              onTouchStart={(e) => {
                e.stopPropagation();
                setShowContextMenu(false);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setShowContextMenu(false);
              }}
            />

            <div
              data-testid="com-context-menu"
              className="fixed z-50 bg-white border border-slate-200 rounded-xl shadow-2xl py-1 w-48 animate-fade-in divide-y divide-slate-100 select-none"
              style={{
                top: contextMenuPosition.y,
                left: contextMenuPosition.x,
              }}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                <span>COM Card Options</span>
                <span className="text-[9px] font-normal text-slate-400">Esc</span>
              </div>
              <button
                type="button"
                data-testid="com-edit-formula-btn"
                onClick={() => {
                  setShowContextMenu(false);
                  setIsFormulaModalOpen(true);
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs font-bold text-slate-800 hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2 cursor-pointer transition-colors active:bg-sky-100"
              >
                <Edit2 className="w-4 h-4 text-sky-600 shrink-0" />
                Edit Formula
              </button>
            </div>
          </>
        )}

        {/* COM Formula Editor Modal */}
        <ComFormulaEditorModal
          isOpen={isFormulaModalOpen}
          onClose={() => setIsFormulaModalOpen(false)}
          currentFormula={savedComFormula}
          onSave={handleSaveComFormula}
          cardName="COM"
        />

        {/* Toast Notification Banner */}
        {formulaToastMessage && (
          <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3 animate-slide-up">
            <div className="w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black text-xs">
              ✓
            </div>
            <span className="text-xs font-bold">{formulaToastMessage}</span>
            <button
              onClick={() => setFormulaToastMessage(null)}
              className="text-slate-400 hover:text-white text-xs font-bold ml-2 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
      </>
    );
  };

  // =============================================================
  // 1. SEPARATE DEDICATED WIZARD PAGE (OPENED ON CREATE / EDIT)
  // =============================================================
  if (wizardOpen) {
    return (
      <div className="space-y-6 animate-fadeIn">
        {/* WIZARD PAGE DEDICATED HEADER WITH BREADCRUMBS & TOP CANCEL BUTTON */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <span>Attendance Management</span>
              <span>/</span>
              <button
                type="button"
                onClick={handleCancelWizard}
                className="text-blue-600 hover:underline font-bold cursor-pointer"
              >
                Attendance Records
              </button>
              <span>/</span>
              <span className="text-slate-900 font-bold">
                {activeRecord && attendanceRecords.some((r) => r.id === activeRecord.id)
                  ? 'Review Attendance'
                  : 'Create New Attendance Wizard'}
              </span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              {activeRecord && attendanceRecords.some((r) => r.id === activeRecord.id)
                ? 'Review & Edit Attendance Record'
                : 'Create New Attendance Wizard'}
            </h2>
            <p className="text-xs text-slate-500">
              {wizardStep === 1
                ? 'Step 1 of 2: Select Financial Year, Month, and active staff member.'
                : 'Step 2 of 2: Review calendar, mark daily Present or Absent states, and finalize attendance.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCancelWizard}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs border border-slate-200"
              title="Cancel wizard and return to Attendance Records"
            >
              <ArrowLeft className="w-4 h-4 text-slate-600" />
              <span>Cancel</span>
            </button>
          </div>
        </div>

        {/* ERROR BANNER IF SAVE FAILED */}
        {saveError && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-800">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-bold block">Notice</span>
              <p className="mt-0.5">{saveError}</p>
            </div>
            <button onClick={() => setSaveError(null)} className="text-rose-500 hover:text-rose-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* DEDICATED WIZARD CONTAINER */}
        <div className="bg-white border-2 border-blue-500/20 rounded-3xl p-6 shadow-sm space-y-6">
          {/* Wizard Header / Step Progress (Step 1 only) */}
          {wizardStep === 1 && (
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-extrabold text-sm shadow-xs">
                  1
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">
                    Step 1: Select Attendance Period and Employees
                  </h3>
                  <p className="text-xs text-slate-500">
                    Specify the Financial Year, Month, and active staff member.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCancelWizard}
                className="px-3.5 py-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                title="Cancel wizard"
              >
                <X className="w-4 h-4" />
                <span>Cancel</span>
              </button>
            </div>
          )}

          {/* STEP 1: SELECT ATTENDANCE DETAILS */}
          {wizardStep === 1 && (
            <div className="space-y-5 max-w-2xl mx-auto py-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* 1. Financial Year */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Financial Year <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedFY}
                    onChange={(e) => handleFYChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                  >
                    {financialYears.length > 0 ? (
                      financialYears.map((fy) => (
                        <option key={fy.id} value={fy.id}>
                          {fy.yearName || fy.id}
                        </option>
                      ))
                    ) : (
                      <option value={selectedFY}>{selectedFY}</option>
                    )}
                    {financialYears.length > 0 &&
                      !financialYears.some((fy) => fy.id === selectedFY) && (
                        <option value={selectedFY}>{selectedFY}</option>
                      )}
                  </select>
                </div>

                {/* 2. Month */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Month <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedMonth}
                    onChange={(e) => handleMonthChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                  >
                    {FY_MONTHS.map((m) => (
                      <option key={m.monthName} value={m.monthName}>
                        {m.monthName} (FY Order: {m.fyOrder})
                      </option>
                    ))}
                  </select>
                </div>

                {/* 3. Target Farm */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Farm <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={wizardFarmId}
                    onChange={(e) => handleWizardFarmChange(e.target.value)}
                    disabled={effectiveScope !== 'ALL' && effectiveScope.length <= 1}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer disabled:opacity-80 disabled:cursor-default"
                  >
                    {availableFarms.length > 0 ? (
                      availableFarms.map((f) => (
                        <option key={f.farmId} value={f.farmId}>
                          {f.farmName && f.farmName !== f.farmId
                            ? `${f.farmName} (${f.farmId})`
                            : f.farmId}
                        </option>
                      ))
                    ) : (
                      <option value={wizardFarmId}>{wizardFarmId || '-- Select Farm --'}</option>
                    )}
                  </select>
                </div>
              </div>

              {/* 4. Employee Searchable Dropdown */}
              <div className="relative" ref={employeeDropdownRef}>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Select Active Employee <span className="text-rose-500">*</span>
                </label>

                {/* Selected Employee Display or Button */}
                <div
                  onClick={() => setEmployeeDropdownOpen(!employeeDropdownOpen)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-white border border-slate-300 rounded-xl text-xs flex items-center justify-between cursor-pointer transition"
                >
                  {selectedEmployeeId ? (
                    (() => {
                      const emp = activeEmployees.find((e) => e.employeeId === selectedEmployeeId);
                      const quotaConfigured = isEmployeeQuotaConfigured(selectedEmployeeId, selectedFY);
                      return emp ? (
                        <div className="flex items-center gap-2 truncate">
                          <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                          <span className="font-bold text-slate-900 truncate">{emp.employeeName}</span>
                          <span className="text-slate-400">({getFarmDisplayLabel(wizardFarmId)})</span>
                          {!quotaConfigured && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                              Quota Not Configured
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">-- Choose Employee --</span>
                      );
                    })()
                  ) : (
                    <span className="text-slate-500">-- Choose Active Employee --</span>
                  )}
                  <span className="text-xs text-blue-600 font-semibold ml-2">Change</span>
                </div>

                {/* Dropdown Menu */}
                {employeeDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden animate-fadeIn">
                    <div className="p-2 border-b border-slate-100 bg-slate-50">
                      <input
                        type="text"
                        value={employeeSearchTerm}
                        onChange={(e) => setEmployeeSearchTerm(e.target.value)}
                        placeholder="Type employee name or ID..."
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                        autoFocus
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {filteredEmployeesForDropdown.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-500">
                          {employeeSearchTerm.trim()
                            ? `No eligible active employees match "${employeeSearchTerm}".`
                            : `No active employees are eligible for ${getFarmDisplayLabel(
                                wizardFarmId
                              )} in ${selectedMonth} (${selectedFY}).`}
                        </div>
                      ) : (
                        filteredEmployeesForDropdown.map((emp) => {
                          const quotaConfigured = isEmployeeQuotaConfigured(emp.employeeId, selectedFY);
                          const isSelected = emp.employeeId === selectedEmployeeId;
                          const hasDuplicate = Boolean(
                            checkDuplicateRecord(emp.employeeId, selectedFY, selectedMonth, wizardFarmId)
                          );

                          return (
                            <div
                              key={emp.employeeId}
                              onClick={() => handleSelectEmployee(emp.employeeId)}
                              className={`p-3 hover:bg-slate-50 flex items-center justify-between text-xs cursor-pointer transition ${
                                isSelected ? 'bg-blue-50/70 font-semibold' : ''
                              } ${hasDuplicate ? 'bg-amber-50/40' : ''}`}
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                                  <span className="font-bold text-slate-900">{emp.employeeName}</span>
                                  {hasDuplicate && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                      Record Exists
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-2">
                                  <span>{emp.designation}</span>
                                  <span>•</span>
                                  <span>{emp.farm}</span>
                                  {emp.joiningDate && (
                                    <>
                                      <span>•</span>
                                      <span>Joining: {formatDate(emp.joiningDate)}</span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                {!quotaConfigured && !hasDuplicate && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                    Quota Not Configured
                                  </span>
                                )}
                                {isSelected && <CheckCircle2 className="w-4 h-4 text-blue-600" />}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* IMMEDIATE DUPLICATE WARNING DIALOG / BANNER */}
              {duplicateWarning && (
                <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl space-y-2 animate-fadeIn">
                  <div className="flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-amber-950 font-bold text-sm">
                        Attendance Record Already Exists!
                      </strong>
                      <p className="mt-1 text-amber-900 leading-relaxed">
                        An attendance record for <strong>{duplicateWarning.employeeName}</strong> (Employee ID:{' '}
                        <strong>{duplicateWarning.employeeId}</strong>) already exists for the selected Month (
                        <strong>{duplicateWarning.month}</strong>) and Financial Year (
                        <strong>{duplicateWarning.financialYearId}</strong>) at this Farm (
                        <strong>{duplicateWarning.farmLabel}</strong>).
                      </p>
                      <p className="mt-1.5 text-amber-800 text-[11px] font-semibold">
                        You cannot create another attendance record for the same employee, Farm, and Month.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* TRANSFER HISTORY / JOINING DATE ELIGIBILITY WARNING BANNER */}
              {eligibilityWarning && (
                <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl space-y-1.5 animate-fadeIn">
                  <div className="flex items-start gap-2.5 text-xs text-rose-900">
                    <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-rose-950 font-bold text-sm">
                        Employee Not Eligible for Selected Farm
                      </strong>
                      <p className="mt-1 text-rose-800 leading-relaxed">{eligibilityWarning}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Step 1 Actions */}
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleCancelWizard}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleProceedToStep2}
                  disabled={
                    !selectedEmployeeId ||
                    !selectedFY ||
                    !selectedMonth ||
                    !wizardFarmId ||
                    Boolean(duplicateWarning) ||
                    Boolean(eligibilityWarning) ||
                    proceedingStep2
                  }
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <span>Next: Open Calendar</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: REVIEW, EDIT, AND FINALIZE ATTENDANCE */}
          {wizardStep === 2 && activeRecord && selectedEmployeeObj && (
            <div className="space-y-6">
              {/* Attendance Calendar (Live Editing & Review) */}
              <AttendanceCalendar
                year={activeMonthInfo.year}
                monthNumber={activeMonthInfo.monthNumber}
                monthName={activeMonthInfo.monthName}
                financialYearId={activeRecord.financialYearId}
                employee={selectedEmployeeObj}
                leaveRecords={leaveRecords}
                combinedTransactions={combinedTransactions}
                leaveTypes={leaveTypes}
                holidayEvents={holidayEvents}
                islamicEvents={islamicEvents}
                manualAttendance={activeRecord.manualAttendance}
                onMarkAttendance={handleMarkAttendance}
                readOnly={!canEdit || activeRecord.status === 'Finalized'}
                cardColors={cardColors}
                shortcutsDisabled={
                  showFinalizeModal ||
                  Boolean(recordToUnfinalize) ||
                  Boolean(recordToDelete) ||
                  isFormulaModalOpen
                }
              />

              {/* Monthly Attendance Summary */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
                      Summary
                    </span>
                    <h3 className="font-bold text-slate-900 text-base">
                      Monthly Attendance Summary
                    </h3>
                  </div>
                </div>

                {/* FIRST SECTION: EXISTING ATTENDANCE SUMMARY CARDS */}
                <div className="w-full flex flex-wrap items-stretch justify-center mx-auto gap-2.5 sm:gap-3.5 pt-1 pb-1 text-center">
                  {standardSummaryCards.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderColor: item.color,
                        color: item.color,
                      }}
                      title={`${item.label}: ${item.value}`}
                      className="rounded-2xl border-2 px-4 py-2.5 sm:px-5 sm:py-3 flex flex-col items-center justify-center text-center shadow-md hover:shadow-lg transition-all duration-150 flex-initial min-w-[75px] sm:min-w-[88px] relative group select-none"
                    >
                      <span
                        className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-[#8B0000]"
                        aria-label={`${item.label}: ${item.value}`}
                      >
                        {item.value}
                      </span>
                      <span className="text-xs sm:text-sm font-bold tracking-tight mt-1.5 whitespace-nowrap text-[#8B0000]">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>

                {/* HORIZONTAL SEPARATOR */}
                <div className="pt-2 pb-0.5">
                  <div className="flex items-center gap-3">
                    <div className="h-px bg-slate-200 flex-grow" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 shrink-0 select-none">
                      <Calculator className="w-3.5 h-3.5 text-sky-600" />
                      Calculated Summary
                    </span>
                    <div className="h-px bg-slate-200 flex-grow" />
                  </div>
                </div>

                {/* SECOND SECTION: CALCULATED SUMMARY CARDS */}
                <div className="flex flex-wrap items-stretch justify-center gap-3 sm:gap-4 pb-1">
                  {/* Card 1: Working Days */}
                  <div
                    className="bg-sky-50/70 border-2 border-blue-600 rounded-2xl px-4 py-2.5 sm:px-5 sm:py-3 flex flex-col items-center justify-center text-center shadow-xs hover:shadow-sm transition-all duration-150 flex-initial min-w-[85px] sm:min-w-[105px] relative group select-none"
                    title={`Working Days: ${summaryValues.workingDays} (Calendar days in month)`}
                  >
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-slate-900">
                      {summaryValues.workingDays}
                    </span>
                    <span className="text-xs sm:text-sm font-bold tracking-tight mt-1.5 whitespace-nowrap text-slate-700 flex items-center gap-1">
                      Working Days
                    </span>
                  </div>

                  {/* Card 2: Days Worked */}
                  <div
                    className="bg-sky-50/70 border-2 border-blue-600 rounded-2xl px-4 py-2.5 sm:px-5 sm:py-3 flex flex-col items-center justify-center text-center shadow-xs hover:shadow-sm transition-all duration-150 flex-initial min-w-[85px] sm:min-w-[105px] relative group select-none"
                    title={`Days Worked: ${summaryValues.daysWorked} (P + OD + AL + CL + SL + MO + GL)`}
                  >
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-slate-900">
                      {summaryValues.daysWorked}
                    </span>
                    <span className="text-xs sm:text-sm font-bold tracking-tight mt-1.5 whitespace-nowrap text-slate-700 flex items-center gap-1">
                      Days Worked
                    </span>
                  </div>

                  {/* Card 3: COM (Interactive for Desktop Right-Click & Mobile Press-and-Hold when authorized) */}
                  <div
                    data-testid="com-summary-card"
                    onContextMenu={canEditFormula ? handleComContextMenu : undefined}
                    onTouchStart={canEditFormula ? handleComTouchStart : undefined}
                    onTouchMove={canEditFormula ? handleComTouchMove : undefined}
                    onTouchEnd={canEditFormula ? handleComTouchEnd : undefined}
                    onTouchCancel={canEditFormula ? handleComTouchCancel : undefined}
                    style={{
                      WebkitTouchCallout: 'none',
                      WebkitUserSelect: 'none',
                      userSelect: 'none',
                      touchAction: 'pan-y',
                    }}
                    title={canEditFormula ? 'Right-click or Press and Hold to Edit Formula' : `COM: ${summaryValues.com}`}
                    className={`bg-sky-50/70 border-2 border-blue-600 rounded-2xl px-4 py-2.5 sm:px-5 sm:py-3 flex flex-col items-center justify-center text-center shadow-xs transition-all duration-150 flex-initial min-w-[85px] sm:min-w-[105px] relative select-none ${
                      canEditFormula ? 'cursor-pointer hover:border-blue-700 hover:bg-sky-100/70 hover:shadow-sm active:bg-sky-100' : ''
                    }`}
                  >
                    <span className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-none text-slate-900 pointer-events-none select-none">
                      {summaryValues.com}
                    </span>
                    <div className="flex items-center gap-1.5 mt-1.5 whitespace-nowrap pointer-events-none select-none">
                      <span className="text-xs sm:text-sm font-bold tracking-tight text-slate-700 pointer-events-none select-none">
                        COM
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Step 2 Bottom Controls */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-end gap-3">

                {(() => {
                  const isNewRec = !attendanceRecords.some((r) => r.id === activeRecord.id);
                  return (
                    <div className="flex items-center gap-2.5">
                      {/* Save Attendance Record button */}
                      {((isNewRec && canCreate) || (!isNewRec && canEdit)) && activeRecord.status !== 'Finalized' && (
                        <button
                          type="button"
                          onClick={handleSaveAndExit}
                          disabled={savingStatus}
                          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                          title="Save attendance record and return to Attendance Records"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                          <span>Save Attendance Record</span>
                        </button>
                      )}

                      {/* Finalize button: ONLY shown for saved unfinalized records, NOT during initial creation */}
                      {canFinalize && !isNewRec && activeRecord.status !== 'Finalized' && (
                        <button
                          type="button"
                          onClick={() => handleInitiateFinalize()}
                          disabled={savingStatus}
                          className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Finalize Attendance</span>
                        </button>
                      )}

                      {/* Unfinalize button: ONLY shown for finalized records */}
                      {canFinalize && !isNewRec && activeRecord.status === 'Finalized' && (
                        <button
                          type="button"
                          onClick={() => setRecordToUnfinalize(activeRecord)}
                          disabled={savingStatus || unfinalizing}
                          className="px-5 py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span>Unfinalize Attendance</span>
                        </button>
                      )}

                      {activeRecord.status === 'Finalized' && (
                        <button
                          type="button"
                          onClick={handleCancelWizard}
                          className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-semibold cursor-pointer"
                        >
                          Done / Return to Records
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>

        {renderFinalizeModal()}
        {renderUnfinalizeModal()}
        {renderDeleteModal()}
        {renderComFormulaOverlay()}
      </div>
    );
  }

  // =============================================================
  // 2. DEDICATED ATTENDANCE RECORDS PAGE (NO EMBEDDED WIZARD)
  // =============================================================
  return (
    <div className="space-y-6">
      {/* SECTION 1: ATTENDANCE RECORDS HEADER (Removed Muster Roll labels, title on left, 2 buttons on right) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Title on the LEFT */}
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Attendance Records</h2>
        </div>

        {/* Buttons on the RIGHT: Create New Attendance & Download Monthly Attendance */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 shrink-0">
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                const curPeriod = getCurrentAttendancePeriod(new Date(), financialYears);
                setSelectedFY(currentFYId || curPeriod.financialYearId);
                setSelectedMonth(curPeriod.monthName);
                setWizardFarmId(resolveDefaultWizardFarmId());
                setWizardStep(1);
                setActiveRecord(null);
                setDuplicateWarning(null);
                setEligibilityWarning(null);
                setSelectedEmployeeId('');
                setEmployeeSearchTerm('');
                setWizardOpen(true);
              }}
              className="px-4 py-2.5 h-10 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Attendance</span>
            </button>
          )}

          {/* Download Monthly Attendance button */}
          {canExport && (
            <button
              type="button"
              onClick={handleDownloadMonthlyAttendance}
              disabled={downloadingMonthly}
              className="px-4 py-2.5 h-10 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer flex items-center justify-center gap-2"
            >
              <Download className={`w-4 h-4 ${downloadingMonthly ? 'animate-pulse' : ''}`} />
              <span>{downloadingMonthly ? 'Downloading...' : 'Download Monthly Attendance'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ERROR BANNER IF SAVE FAILED */}
      {saveError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-800">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-bold block">Notice</span>
            <p className="mt-0.5">{saveError}</p>
          </div>
          <button onClick={() => setSaveError(null)} className="text-rose-500 hover:text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SECTION 2: ATTENDANCE RECORDS LIST & FILTERS */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden space-y-4 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="font-bold text-slate-900 text-base">Monthly Attendance Records</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Displaying {filteredAndSortedRecords.length} saved monthly attendance registers.
            </p>
          </div>
        </div>

        {/* Filters Bar: 5 Filters in Exact Order (1. Farm, 2. FY, 3. Month, 4. Status, 5. Employee Search) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Filter 1: Farm */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
            <select
              value={filterFarm}
              onChange={(e) => setFilterFarm(e.target.value)}
              disabled={effectiveScope !== 'ALL' && effectiveScope.length <= 1}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer disabled:opacity-80 disabled:cursor-default"
            >
              {(effectiveScope === 'ALL' || effectiveScope.length > 1) && (
                <option value="ALL">{effectiveScope === 'ALL' ? 'All Farms' : 'All Assigned Farms'}</option>
              )}
              {availableFarms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName || f.farmId}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 2: Financial Year */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
            <select
              value={filterFY}
              onChange={(e) => setFilterFY(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="ALL">All Financial Years</option>
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName || fy.id}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 3: Month (All Months Option Completely Removed) */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month</label>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              {FY_MONTHS.map((m) => (
                <option key={m.monthName} value={m.monthName}>
                  {m.monthName}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 4: Attendance Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Attendance Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="ALL">All Status</option>
              <option value="Finalized">Finalized</option>
              <option value="Unfinalized">Unfinalized</option>
            </select>
          </div>

          {/* Filter 5: Search Employee */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee</label>
            <div className="relative">
              <input
                type="text"
                value={filterEmployeeTerm}
                onChange={(e) => setFilterEmployeeTerm(e.target.value)}
                placeholder="Search by ID or Name..."
                className="w-full pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              {filterEmployeeTerm && (
                <button
                  type="button"
                  onClick={() => setFilterEmployeeTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Responsive Table of Attendance Records with Column Sorting & New Farm and Designation Columns */}
        <div className="overflow-x-auto border border-slate-200 rounded-2xl">
          <table className="w-full text-xs text-left text-slate-700">
            <thead className="bg-slate-900 text-white uppercase text-[11px] font-bold">
              <tr>
                {/* 1. Employee ID */}
                <th
                  onClick={() => handleSortToggle('employeeId')}
                  className="px-4 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Employee ID</span>
                    {renderSortIcon('employeeId')}
                  </div>
                </th>

                {/* 2. Employee Name */}
                <th
                  onClick={() => handleSortToggle('employeeName')}
                  className="px-4 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Employee Name</span>
                    {renderSortIcon('employeeName')}
                  </div>
                </th>

                {/* 3. Farm (NEW) */}
                <th
                  onClick={() => handleSortToggle('farm')}
                  className="px-3 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Farm</span>
                    {renderSortIcon('farm')}
                  </div>
                </th>

                {/* 4. Designation (NEW) */}
                <th
                  onClick={() => handleSortToggle('designation')}
                  className="px-3 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Designation</span>
                    {renderSortIcon('designation')}
                  </div>
                </th>

                {/* 5. Financial Year */}
                <th
                  onClick={() => handleSortToggle('financialYearId')}
                  className="px-3 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Financial Year</span>
                    {renderSortIcon('financialYearId')}
                  </div>
                </th>

                {/* 6. Month */}
                <th
                  onClick={() => handleSortToggle('month')}
                  className="px-3 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Month</span>
                    {renderSortIcon('month')}
                  </div>
                </th>

                {/* 7. Attendance Status */}
                <th
                  onClick={() => handleSortToggle('status')}
                  className="px-3 py-3 text-center cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Attendance Status</span>
                    {renderSortIcon('status')}
                  </div>
                </th>

                {/* 8. Last Modified */}
                <th
                  onClick={() => handleSortToggle('lastModified')}
                  className="px-3 py-3 cursor-pointer select-none hover:bg-slate-800 transition group"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Last Modified</span>
                    {renderSortIcon('lastModified')}
                  </div>
                </th>

                {/* 9. Actions (Only Edit and Delete) */}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAndSortedRecords.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400 italic">
                    No attendance records match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredAndSortedRecords.map((rec) => {
                  const emp = employeesPool.find((e) => e.employeeId === rec.employeeId);
                  const farmDisplay = rec.farmId || emp?.farm || '—';
                  const desigDisplay = rec.designation || emp?.designation || '—';
                  const isFinal = rec.status === 'Finalized';

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono font-bold text-blue-700">
                        {rec.employeeId}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {rec.employeeName}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-700">{farmDisplay}</td>
                      <td className="px-3 py-3 font-medium text-slate-600">{desigDisplay}</td>
                      <td className="px-3 py-3 font-medium text-slate-600">
                        {rec.financialYearId}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-800">{rec.month}</td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-[10px] border ${
                            isFinal
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-orange-50 text-orange-800 border-orange-300'
                          }`}
                        >
                          {isFinal ? 'Finalized' : 'Unfinalized'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-500 font-mono text-[11px]">
                        {formatDate(rec.lastModified)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Button 1: Edit */}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleOpenExistingRecord(rec, 2)}
                              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer shadow-2xs shrink-0"
                              title="Edit Attendance Record"
                            >
                              Edit
                            </button>
                          )}

                          {/* Button 2: Finalize or Unfinalize */}
                          {canFinalize && (
                            isFinal ? (
                              <button
                                type="button"
                                onClick={() => setRecordToUnfinalize(rec)}
                                className="px-2.5 py-1 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-[11px] font-bold transition cursor-pointer shadow-2xs shrink-0"
                                title="Unfinalize Attendance Record"
                              >
                                Unfinalize
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetEmp = employeesPool.find((e) => e.employeeId === rec.employeeId);
                                  handleInitiateFinalize(rec, targetEmp);
                                }}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer shadow-2xs shrink-0"
                                title="Finalize Attendance Record"
                              >
                                Finalize
                              </button>
                            )
                          )}

                          {/* Button 3: Delete */}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setRecordToDelete(rec)}
                              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer shadow-2xs shrink-0"
                              title="Delete Record"
                            >
                              Delete
                            </button>
                          )}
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

      {renderFinalizeModal()}
      {renderUnfinalizeModal()}
      {renderDeleteModal()}
      {renderComFormulaOverlay()}
    </div>
  );
};
