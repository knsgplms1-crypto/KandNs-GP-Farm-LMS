import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  getDoc,
  doc,
  writeBatch,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  Employee,
  LeaveType,
  LeaveBalance,
  LeaveRecord,
  CombinedLeaveTransaction,
  ChildLeaveDetail,
  SelectedLeaveTypeAllocation,
  Farm,
  LeaveExtension,
  LeaveClosure,
  IslamicHolidayEvent,
  EmployeeQuotaSetup,
  EmployeeQuota,
  CarryForwardRecord,
} from '../../types';
import {
  getFinancialYearFromDate,
  getFinancialYearDateRange,
  calculateAuthoritativeLeaveUsage,
  syncAuthoritativeFirestoreLeaveData,
  isQuotaBasedLeaveType,
} from '../../utils/leaveCalculations';
import {
  calculateEmployeeServiceDays,
  calculateTotalService,
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
} from '../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  validateMonthlyOffTokensSelection,
  MonthlyOffScheduleResult,
  MonthlyOffTokenInfo,
  getMonthTokenDisplayName,
  getMonthlyOffDisplayName,
  isMonthlyOffLeaveType,
} from '../../utils/monthlyOffUtils';
import {
  calculateEmployeeIslamicSchedule,
  getPreviousFinancialYearId,
  IslamicEntitlementInfo,
  IslamicHolidaysScheduleResult,
} from '../../utils/islamicLeaveUtils';
import {
  calculateEmployeeGazettedEntitlements,
  validateGazettedEntitlementsSelection,
  getGazettedEntitlementToken,
  GazettedScheduleResult,
  GazettedEntitlementInfo,
} from '../../utils/gazettedLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import { formatDate, calculateLeaveEndDate, formatDateToDDMonYYYY } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';
import {
  User,
  Calendar,
  Layers,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldCheck,
  Building2,
  FileCheck,
  RotateCcw,
  Check,
  X,
  Lock,
  Ticket,
  FileText,
  Printer,
} from 'lucide-react';

interface AssignLeaveWizardProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  allLeaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
  onSuccess: (msg: string) => void;
  onNavigateToActive?: () => void;
}

export const AssignLeaveWizard: React.FC<AssignLeaveWizardProps> = ({
  employees,
  farms,
  leaveTypes,
  allLeaveRecords,
  isPM,
  userFarmId,
  onSuccess,
}) => {
  const { userProfile } = useAuth();

  // Wizard Step: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Form State (Preserved across all Back/Next transitions)
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [leaveStartDate, setLeaveStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [allocatedDays, setAllocatedDays] = useState<{ [ltId: string]: number }>({});
  const [editingAllocatedDays, setEditingAllocatedDays] = useState<Record<string, string>>({});
  const [selectedMonthlyOffTokens, setSelectedMonthlyOffTokens] = useState<string[]>([]);
  const [selectedGazettedTokens, setSelectedGazettedTokens] = useState<string[]>([]);
  const [employeeExtensions, setEmployeeExtensions] = useState<LeaveExtension[]>([]);
  const [employeeClosures, setEmployeeClosures] = useState<LeaveClosure[]>([]);
  const [holidayEvents, setHolidayEvents] = useState<any[]>([]);
  const [islamicHolidayEvents, setIslamicHolidayEvents] = useState<IslamicHolidayEvent[]>([]);
  const [lastReturnFromLastLeaveDate, setLastReturnFromLastLeaveDate] = useState('');

  // Employee search filter & autocomplete inside Step 1
  const [empSearchFilter, setEmpSearchFilter] = useState('');
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchContainerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const suggestionListRef = React.useRef<HTMLUListElement>(null);

  // Close suggestions panel on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setIsSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Ensure highlighted suggestion scrolls into view during keyboard navigation
  useEffect(() => {
    if (highlightedIndex >= 0 && suggestionListRef.current) {
      const items = suggestionListRef.current.querySelectorAll('li');
      if (items[highlightedIndex]) {
        items[highlightedIndex].scrollIntoView({ block: 'nearest' });
      }
    }
  }, [highlightedIndex]);

  // Handle employee selection from suggestions
  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmpId(emp.employeeId);
    setSelectedEmployee(emp);
    setEmpSearchFilter(`${emp.employeeName} (${emp.employeeId})`);
    setIsSuggestionsOpen(false);
    setHighlightedIndex(-1);
    setStepError(null);
  };

  // Handle clearing selected employee & search query
  const handleClearEmployee = () => {
    setSelectedEmpId('');
    setSelectedEmployee(null);
    setEmpSearchFilter('');
    setIsSuggestionsOpen(false);
    setHighlightedIndex(-1);
    searchInputRef.current?.focus();
  };

  // Keyboard navigation for suggestions
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isSuggestionsOpen || matchingEmployees.length === 0) {
      if (e.key === 'ArrowDown' && empSearchFilter.trim().length > 0) {
        setIsSuggestionsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < matchingEmployees.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : matchingEmployees.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < matchingEmployees.length) {
        handleSelectEmployee(matchingEmployees[highlightedIndex]);
      } else if (matchingEmployees.length === 1) {
        handleSelectEmployee(matchingEmployees[0]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsSuggestionsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  // Policy warning alert (Early repeat / Same month multiple leave)
  const [policyWarning, setPolicyWarning] = useState<string | null>(null);
  const [warningConfirmed, setWarningConfirmed] = useState(false);

  // Validation / Submission state
  const [submitting, setSubmitting] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  // Fetch holiday events on mount
  useEffect(() => {
    getDocs(collection(db, 'GazettedHolidayEvents'))
      .then((snap) => setHolidayEvents(snap.docs.map((d) => d.data())))
      .catch((err) => console.warn('Could not load gazetted holiday events:', err));

    getDocs(collection(db, 'IslamicHolidayEvents'))
      .then((snap) => setIslamicHolidayEvents(snap.docs.map((d) => d.data() as IslamicHolidayEvent)))
      .catch((err) => console.warn('Could not load islamic holiday events:', err));
  }, []);

  // Quota Setup & FY Quotas for selected employee
  const [employeeQuotaSetup, setEmployeeQuotaSetup] = useState<EmployeeQuotaSetup | null>(null);
  const [employeeFYQuotas, setEmployeeFYQuotas] = useState<{ [ltId: string]: EmployeeQuota }>({});
  const [employeeCarryForwardRecords, setEmployeeCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [quotaSetupChecked, setQuotaSetupChecked] = useState(false);

  // Fetch balances, quota setup, and history docs when selected employee or leaveStartDate changes
  useEffect(() => {
    if (!selectedEmpId) {
      setSelectedEmployee(null);
      setEmployeeBalances({});
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setEmployeeExtensions([]);
      setEmployeeClosures([]);
      setEmployeeQuotaSetup(null);
      setEmployeeFYQuotas({});
      setEmployeeCarryForwardRecords([]);
      setQuotaSetupChecked(false);
      setLastReturnFromLastLeaveDate('');
      return;
    }

    // Auto-populate last return date
    const returnedRecords = allLeaveRecords.filter(
      (r) => r.employeeId === selectedEmpId && r.status === 'Returned' && r.actualReturnDate
    );
    if (returnedRecords.length > 0) {
      returnedRecords.sort((a, b) => new Date(b.actualReturnDate!).getTime() - new Date(a.actualReturnDate!).getTime());
      setLastReturnFromLastLeaveDate(returnedRecords[0].actualReturnDate!);
    } else {
      setLastReturnFromLastLeaveDate('');
    }

    const emp = employees.find((e) => e.employeeId === selectedEmpId);
    setSelectedEmployee(emp || null);
    setSelectedMonthlyOffTokens([]);
    setSelectedGazettedTokens([]);

    if (emp) {
      const targetFYId = getFinancialYearFromDate(leaveStartDate);
      const setupDocId = `${emp.employeeId}_${targetFYId}`;

      // 1. Fetch EmployeeQuotaSetup for the target FY
      getDoc(doc(db, 'EmployeeQuotaSetups', setupDocId))
        .then((snap) => {
          if (snap.exists()) {
            setEmployeeQuotaSetup(snap.data() as EmployeeQuotaSetup);
          } else {
            setEmployeeQuotaSetup(null);
          }
          setQuotaSetupChecked(true);
        })
        .catch(() => {
          setEmployeeQuotaSetup(null);
          setQuotaSetupChecked(true);
        });

      // 2. Fetch EmployeeQuotas for the target FY
      getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', emp.employeeId),
          where('financialYearId', '==', targetFYId)
        )
      )
        .then((qSnap) => {
          const qMap: { [ltId: string]: EmployeeQuota } = {};
          qSnap.docs.forEach((d) => {
            const q = d.data() as EmployeeQuota;
            qMap[q.leaveTypeId] = q;
          });
          setEmployeeFYQuotas(qMap);
        })
        .catch(() => setEmployeeFYQuotas({}));

      // 2b. Fetch CarryForwardRecords for this employee
      getDocs(
        query(
          collection(db, 'CarryForwardRecords'),
          where('employeeId', '==', emp.employeeId)
        )
      )
        .then((cfSnap) => {
          const allCf = cfSnap.docs.map((d) => d.data() as CarryForwardRecord);
          const prevFYId = getPreviousFinancialYearId(targetFYId);
          const relevant = allCf.filter(
            (r) =>
              (r.newFinancialYearId === targetFYId ||
               r.previousFinancialYearId === prevFYId ||
               !r.newFinancialYearId) &&
              (!r.status || r.status === 'Completed' || String(r.status).toLowerCase() === 'completed')
          );
          setEmployeeCarryForwardRecords(relevant);
        })
        .catch(() => setEmployeeCarryForwardRecords([]));

      // 3. Fallback / supplementary LeaveBalances
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', emp.employeeId))).then((snap) => {
        const map: { [ltId: string]: LeaveBalance } = {};
        snap.docs.forEach((d) => {
          const bal = d.data() as LeaveBalance;
          map[bal.leaveTypeId] = bal;
        });
        setEmployeeBalances(map);
      });

      getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => setEmployeeExtensions(snap.docs.map((d) => d.data() as LeaveExtension)))
        .catch(() => setEmployeeExtensions([]));

      getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => setEmployeeClosures(snap.docs.map((d) => d.data() as LeaveClosure)))
        .catch(() => setEmployeeClosures([]));
    }
  }, [selectedEmpId, leaveStartDate, employees]);

  // Authoritative dynamic Monthly Off schedule for selected employee & FY
  const monthlyOffSchedule: MonthlyOffScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const moLt = leaveTypes.find((l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
    const fyId = getFinancialYearFromDate(leaveStartDate);
    return calculateEmployeeMonthlyOffTokens({
      employee: selectedEmployee,
      financialYearId: fyId,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      minimumServiceDays: moLt?.minimumServiceDays ?? 1,
      configuredMonths: employeeQuotaSetup?.monthlyOffMonths,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
    });
  }, [
    selectedEmployee,
    leaveStartDate,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    leaveTypes,
    employeeQuotaSetup,
    employeeCarryForwardRecords,
    employeeFYQuotas,
  ]);

  // Authoritative dynamic Gazetted Holidays schedule for selected employee & FY
  const gazettedSchedule: GazettedScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const fyId = getFinancialYearFromDate(leaveStartDate);
    const gazettedTypes = leaveTypes.filter((lt) => {
      const c = (lt.category || '').toLowerCase();
      return c.includes('gazetted') || c === 'gazetted leaves';
    });
    return calculateEmployeeGazettedEntitlements({
      employee: selectedEmployee,
      financialYearId: fyId,
      gazettedLeaveTypes: gazettedTypes,
      holidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      referenceDate: leaveStartDate,
      configuredHolidayIds: employeeQuotaSetup?.gazettedHolidayIds,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
    });
  }, [
    selectedEmployee,
    leaveStartDate,
    leaveTypes,
    holidayEvents,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    employeeQuotaSetup,
    employeeCarryForwardRecords,
    employeeFYQuotas,
  ]);

  // Authoritative balance calculation for card/standard leaves
  const getCardLeaveRemainingBalance = (lt?: LeaveType): number => {
    if (!lt) return 0;
    const isUnlimited = lt.quotaType === 'Unlimited';
    if (isUnlimited) return 999999;

    const quotaDoc = employeeFYQuotas[lt.leaveTypeId];
    const setupQuota = employeeQuotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = employeeBalances[lt.leaveTypeId];

    const targetFYId = getFinancialYearFromDate(leaveStartDate);
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    const usage = selectedEmployee
      ? calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        })
      : { netUsedDays: 0 };

    const hasConfig = quotaDoc !== undefined || setupQuota !== undefined;
    const totalEffectiveQuota = quotaDoc
      ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
      : setupQuota !== undefined
      ? setupQuota
      : bal?.totalQuota ?? 0;

    const usedDays = hasConfig ? usage.netUsedDays : (bal ? bal.used : 0);
    return hasConfig
      ? Math.max(0, totalEffectiveQuota - usedDays)
      : bal
      ? bal.remaining
      : 0;
  };

  // Authoritative balance calculation for Islamic holidays based on Leave Type Management & Quotas
  const getIslamicLeaveRemainingBalance = (lt?: LeaveType): number => {
    if (!lt) return 0;
    if ((selectedEmployee as any)?.islamicEligible === false) return 0;
    const isUnlimited = lt.quotaType === 'Unlimited';
    if (isUnlimited) return 999999;

    // Check if we have the authoritative schedule entitlement calculated
    const schedEnt = islamicSchedule?.currentFyEntitlements?.find((e) => e.leaveTypeId === lt.leaveTypeId);
    if (schedEnt) {
      return schedEnt.remainingDays;
    }

    const quotaDoc = employeeFYQuotas[lt.leaveTypeId];
    const islSetup = employeeQuotaSetup?.islamicHolidays?.[lt.leaveTypeId] || (
      employeeQuotaSetup?.islamicHolidays ? Object.entries(employeeQuotaSetup.islamicHolidays).find(([k]) => k.includes(lt.leaveTypeId) || (lt.leaveCode && k.includes(lt.leaveCode)))?.[1] : undefined
    );
    const setupQuota = islSetup !== undefined
      ? (islSetup.selected ? (islSetup.days || 0) : 0)
      : employeeQuotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = employeeBalances[lt.leaveTypeId];

    const targetFYId = getFinancialYearFromDate(leaveStartDate);
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    const usage = selectedEmployee
      ? calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        })
      : { netUsedDays: 0 };

    let baseQuota = 0;
    if (quotaDoc) {
      baseQuota = quotaDoc.revisedQuota !== undefined && quotaDoc.revisedQuota !== null
        ? quotaDoc.revisedQuota
        : (quotaDoc.originalQuota ?? 0);
    } else if (islSetup !== undefined) {
      baseQuota = islSetup.selected ? (islSetup.days || 0) : 0;
    } else if (setupQuota !== undefined) {
      baseQuota = setupQuota;
    } else if (bal && bal.totalQuota !== undefined && bal.totalQuota !== null) {
      baseQuota = bal.totalQuota;
    } else {
      baseQuota = 0;
    }

    return Math.max(0, baseQuota - usage.netUsedDays);
  };

  // Dynamic Categorization of Leave Types
  const isCardCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('card');
  };
  const isMonthlyCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('monthly');
  };
  const isGazettedCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('gazetted') || c === 'gazetted leaves';
  };
  const isEidIslamicCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('islamic') || c.includes('eid');
  };

  const cardLeaves = leaveTypes.filter(isCardCategory);
  const monthlyLeaves = leaveTypes.filter(isMonthlyCategory);
  const gazettedLeaves = leaveTypes.filter(isGazettedCategory);

  // Authoritative dynamic list of eligible Islamic Leave Types from Leave Type Management
  const eligibleIslamicLeaveTypes = React.useMemo(() => {
    const map = new Map<string, LeaveType>();
    (leaveTypes || []).forEach((lt) => {
      if (lt && lt.status === 'Active' && isEidIslamicCategory(lt)) {
        if (!map.has(lt.leaveTypeId)) {
          map.set(lt.leaveTypeId, lt);
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
  }, [leaveTypes]);
  const eidLeaves = eligibleIslamicLeaveTypes;

  // Authoritative dynamic two-pool Islamic Holidays schedule for selected employee & FY
  const islamicSchedule: IslamicHolidaysScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const fyId = getFinancialYearFromDate(leaveStartDate);
    return calculateEmployeeIslamicSchedule({
      employee: selectedEmployee,
      financialYearId: fyId,
      islamicLeaveTypes: eidLeaves,
      holidayEvents: islamicHolidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
      quotaSetup: employeeQuotaSetup,
      balances: employeeBalances,
    });
  }, [
    selectedEmployee,
    leaveStartDate,
    eidLeaves,
    islamicHolidayEvents,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    employeeCarryForwardRecords,
    employeeFYQuotas,
    employeeQuotaSetup,
    employeeBalances,
  ]);

  // Total days calculations
  const totalAssignedDays = Object.values(allocatedDays).reduce((sum, d) => sum + (d || 0), 0);

  const calculateSubtotal = (typesList: LeaveType[]) => {
    let sum = 0;
    for (const [key, d] of Object.entries(allocatedDays)) {
      if (!d || d <= 0) continue;
      const baseId = key.startsWith('CF_') ? key.split('_').slice(3).join('_') : key;
      if (typesList.some((lt) => lt.leaveTypeId === key || lt.leaveTypeId === baseId)) {
        sum += d;
      }
    }
    return sum;
  };

  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);
  const leaveEndDate = calculateLeaveEndDate(leaveStartDate, totalAssignedDays);

  // Helper for sequential Leave ID generation
  const generateNextLeaveId = (existingRecords: LeaveRecord[]): string => {
    const currentYear = new Date().getFullYear();
    const prefix = `LV-${currentYear}-`;
    let maxSeq = 0;

    existingRecords.forEach((rec) => {
      if (rec.leaveId && rec.leaveId.startsWith(prefix)) {
        const numPart = parseInt(rec.leaveId.replace(prefix, ''), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    });

    const nextSeq = maxSeq + 1;
    return `${prefix}${String(nextSeq).padStart(6, '0')}`;
  };

  // Target Financial Year derived dynamically from leaveStartDate
  const targetFYId = React.useMemo(() => getFinancialYearFromDate(leaveStartDate), [leaveStartDate]);

  // Authoritative Leave Pass allocations calculated directly from the NEW Architecture:
  // (New Leave Types Master + Employee Quota Setup + Central Quota Balance + Selected Financial Year + Current selections)
  const leavePassAllocations = React.useMemo(() => {
    if (!selectedEmployee) return [];
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    return Object.entries(allocatedDays)
      .filter(([_, days]) => days > 0)
      .map(([rawLtId, days]) => {
        const isCF = rawLtId.startsWith('CF_');
        const ltId = isCF ? rawLtId.split('_').slice(3).join('_') : rawLtId;
        const sourceFYIdFromToken = isCF ? rawLtId.split('_')[1] : targetFYId;
        const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
        const isUnlimited = !isCF && lt?.quotaType === 'Unlimited';
        const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = lt ? isGazettedCategory(lt) : false;
        const isIsl = (lt && isEidIslamicCategory(lt)) || ltId.includes('ISL') || ltId.includes('EID');

        const cfIslamicEnt = isCF && isIsl && islamicSchedule ? islamicSchedule.cfEntitlements.find((e) => e.token === rawLtId) : null;
        const currentFyIslamicEnt = !isCF && isIsl && islamicSchedule ? islamicSchedule.currentFyEntitlements.find((e) => e.leaveTypeId === ltId) : null;

        const gazEnts = isGaz && gazettedSchedule ? gazettedSchedule.entitlements.filter((e) => e.leaveTypeId === ltId) : [];
        const gazEarnedCount = gazEnts.filter((e) => e.state !== 'LOCKED').length;
        const gazConsumedCount = gazEnts.filter((e) => e.state === 'CONSUMED').length;
        const gazAvailableCount = gazEnts.filter((e) => e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD').length;

        const quotaDoc = employeeFYQuotas[ltId];
        const setupQuota = employeeQuotaSetup?.basicQuotas?.[ltId];
        const bal = employeeBalances[ltId];
        const matchedCF = employeeCarryForwardRecords.find(
          (r) => r.leaveTypeId === ltId && r.status === 'Completed' && r.newFinancialYearId === targetFYId
        );
        const cf = quotaDoc?.carryForward !== undefined && quotaDoc.carryForward !== null
          ? quotaDoc.carryForward
          : (matchedCF?.actualCarryForward ?? 0);

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: ltId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        });

        // 1. Assigned Entitlement (Effective Quota from NEW Architecture)
        const assignedEntitlement = isCF && cfIslamicEnt
          ? cfIslamicEnt.entitledDays
          : !isCF && currentFyIslamicEnt
          ? (isUnlimited ? 'Unlimited' : currentFyIslamicEnt.entitledDays)
          : isUnlimited
          ? 'Unlimited'
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalEarned
          : isGaz && gazettedSchedule
          ? gazEarnedCount
          : isIsl
          ? (quotaDoc ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) : (employeeQuotaSetup?.islamicHolidays?.[ltId]?.selected ? (employeeQuotaSetup.islamicHolidays[ltId].days || 0) : (setupQuota !== undefined ? setupQuota : (bal?.totalQuota ?? 0))))
          : quotaDoc
          ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
          : setupQuota !== undefined
          ? setupQuota
          : (bal?.totalQuota ?? 0);

        // 2. Previously Used (Net used days from central usage ledger)
        const previouslyUsed = isCF && cfIslamicEnt
          ? cfIslamicEnt.usedDays
          : !isCF && currentFyIslamicEnt
          ? currentFyIslamicEnt.usedDays
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalConsumed
          : isGaz && gazettedSchedule
          ? gazConsumedCount
          : isIsl
          ? usage.netUsedDays
          : (quotaDoc !== undefined || setupQuota !== undefined)
          ? usage.netUsedDays
          : (bal?.used ?? 0);

        // 3. Available Balance Before Assignment
        const availableBefore = isCF && cfIslamicEnt
          ? cfIslamicEnt.remainingDays
          : !isCF && currentFyIslamicEnt
          ? (isUnlimited ? 'Unlimited' : currentFyIslamicEnt.remainingDays)
          : isUnlimited
          ? 'Unlimited'
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazettedSchedule
          ? gazAvailableCount
          : isIsl
          ? (currentFyIslamicEnt ? currentFyIslamicEnt.remainingDays : getIslamicLeaveRemainingBalance(lt))
          : typeof assignedEntitlement === 'number'
          ? Math.max(0, assignedEntitlement - (typeof previouslyUsed === 'number' ? previouslyUsed : 0))
          : (bal?.remaining ?? 0);

        // 4. Remaining Balance After Assignment
        const remainingAfter = isUnlimited
          ? 'Unlimited'
          : typeof availableBefore === 'number'
          ? Math.max(0, availableBefore - days)
          : 0;

        return {
          ltId: rawLtId,
          leaveTypeName: isCF
            ? `${lt?.leaveTypeName || ltId} (Carried Forward from ${sourceFYIdFromToken})`
            : (lt?.leaveTypeName || ltId),
          leaveCode: lt?.leaveCode || ltId,
          category: lt?.category || (isMonthlyOff ? 'Monthly Off Leaves' : isGaz ? 'Gazetted Leaves' : isIsl ? 'Islamic Holidays' : 'Card Leaves'),
          assignedEntitlement,
          previouslyUsed,
          availableBefore,
          requestedDays: days,
          remainingAfter,
          isUnlimited,
          isCarriedForward: isCF,
          sourceFinancialYearId: sourceFYIdFromToken,
          maxAllowedPerRequest: lt?.maxAllowedPerRequest,
        };
      });
  }, [
    selectedEmployee,
    targetFYId,
    allocatedDays,
    leaveTypes,
    monthlyOffSchedule,
    gazettedSchedule,
    islamicSchedule,
    employeeFYQuotas,
    employeeQuotaSetup,
    employeeBalances,
    employeeCarryForwardRecords,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
  ]);

  // Live Comprehensive Validation for Leave Pass according to NEW architecture rules
  const leavePassValidation = React.useMemo(() => {
    if (!selectedEmployee) {
      return { valid: false, error: 'Employee is not selected or invalid.' };
    }
    if (!targetFYId) {
      return { valid: false, error: 'Target Financial Year is invalid.' };
    }
    if (totalAssignedDays <= 0 || leavePassAllocations.length === 0) {
      return { valid: false, error: 'Requested leave duration must be at least 1 day.' };
    }

    // Minimum Service Required rule check
    const serviceVal = validateLeaveAllocationsServiceEligibility(selectedEmployee, allocatedDays, leaveTypes);
    if (!serviceVal.valid) {
      return { valid: false, error: serviceVal.errorMessage || 'Employee does not meet Minimum Service Required rule.' };
    }

    // Monthly Off Eligibility & Tokens check
    const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
    if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
      if ((selectedEmployee as any)?.monthlyOffEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Monthly Off in profile.' };
      }
      if (!monthlyOffSchedule) {
        return { valid: false, error: 'Monthly Off schedule is unavailable for this employee.' };
      }
      const tokenVal = validateMonthlyOffTokensSelection({
        requestedTokens: selectedMonthlyOffTokens,
        schedule: monthlyOffSchedule,
        requestedDays: moDays,
      });
      if (!tokenVal.valid) {
        return { valid: false, error: tokenVal.errorMessage || 'Selected Monthly Off months are invalid.' };
      }
    }

    // Gazetted Holiday Eligibility & Tokens check
    const gazDays = calculateSubtotal(gazettedLeaves);
    if (gazDays > 0 || selectedGazettedTokens.length > 0) {
      if ((selectedEmployee as any)?.gazettedEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Gazetted Holidays in profile.' };
      }
      if (!gazettedSchedule) {
        return { valid: false, error: 'Gazetted holiday schedule is unavailable.' };
      }
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        return { valid: false, error: gazVal.errorMessage || 'Selected Gazetted holidays are invalid.' };
      }
    }

    // Islamic Holiday Eligibility & Limit check
    const eidDays = calculateSubtotal(eidLeaves);
    if (eidDays > 0) {
      if ((selectedEmployee as any)?.islamicEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Islamic Holidays in profile.' };
      }
      for (const lt of eidLeaves) {
        const requested = allocatedDays[lt.leaveTypeId] || 0;
        if (requested > 0) {
          const isUnlimited = lt.quotaType === 'Unlimited';
          const remaining = getIslamicLeaveRemainingBalance(lt);
          if (!isUnlimited && requested > remaining) {
            return {
              valid: false,
              error: `Requested ${requested} day(s) for "${lt.leaveTypeName}" exceeds available entitlement of ${remaining} days.`,
            };
          }
        }
      }
    }

    // Available Balance sufficiency & Max Allowed Per Request rule check
    for (const alloc of leavePassAllocations) {
      if (!alloc.isUnlimited) {
        const isGaz = gazettedLeaves.some((g) => g.leaveTypeId === alloc.ltId);
        if (!isGaz && alloc.maxAllowedPerRequest && alloc.requestedDays > alloc.maxAllowedPerRequest) {
          return {
            valid: false,
            error: `Requested ${alloc.requestedDays} days for "${alloc.leaveTypeName}" exceeds Maximum Request rule of ${alloc.maxAllowedPerRequest} days.`,
          };
        }
        if (typeof alloc.availableBefore === 'number' && alloc.requestedDays > alloc.availableBefore) {
          return {
            valid: false,
            error: `Available balance for "${alloc.leaveTypeName}" is insufficient (${alloc.availableBefore}d available, ${alloc.requestedDays}d requested).`,
          };
        }
      }
    }

    return { valid: true };
  }, [
    selectedEmployee,
    targetFYId,
    totalAssignedDays,
    leavePassAllocations,
    allocatedDays,
    leaveTypes,
    monthlyOffSchedule,
    selectedMonthlyOffTokens,
    gazettedSchedule,
    selectedGazettedTokens,
    eidLeaves,
    gazettedLeaves,
  ]);

  // Toggle Monthly Off token selection and sync allocatedDays
  const toggleMonthlyOffToken = (token: string) => {
    const current = new Set(selectedMonthlyOffTokens);
    if (current.has(token)) {
      current.delete(token);
    } else {
      current.add(token);
    }
    const nextList = Array.from(current).sort();
    setSelectedMonthlyOffTokens(nextList);
    setAllocatedDays((prev) => ({
      ...prev,
      [MONTHLY_OFF_LEAVE_TYPE_ID]: nextList.length,
    }));
  };

  // Toggle Gazetted Holiday token selection and sync allocatedDays
  const toggleGazettedHoliday = (lt: LeaveType, ent: GazettedEntitlementInfo) => {
    const current = new Set(selectedGazettedTokens);
    const token = ent.token;
    const isCurrentlySelected = current.has(token);

    if (isCurrentlySelected) {
      current.delete(token);
    } else {
      current.add(token);
    }
    const nextList = Array.from(current);
    setSelectedGazettedTokens(nextList);

    // Compute total selected tokens for this specific lt.leaveTypeId
    const tokensForThisLT = nextList.filter((tok) => {
      const e = gazettedSchedule?.entitlements.find((x) => x.token === tok);
      return e ? e.leaveTypeId === lt.leaveTypeId : tok.includes(lt.leaveTypeId);
    });

    setAllocatedDays((prev) => ({
      ...prev,
      [lt.leaveTypeId]: tokensForThisLT.length,
    }));
  };

  // Toggle Card Leave selection and sync allocatedDays
  const toggleCardLeave = (lt: LeaveType) => {
    if (!selectedEmployee) return;
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    if (!serviceEligibility.eligible) return;
    const isUnlimited = lt.quotaType === 'Unlimited';
    const remaining = getCardLeaveRemainingBalance(lt);
    if (!isUnlimited && remaining <= 0) return;

    const currentAssigned = allocatedDays[lt.leaveTypeId] || 0;
    if (currentAssigned > 0) {
      setAllocatedDays((prev) => ({ ...prev, [lt.leaveTypeId]: 0 }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[lt.leaveTypeId];
        return copy;
      });
    } else {
      const maxVal = isUnlimited ? 365 : (lt.maxAllowedPerRequest ? Math.min(remaining, lt.maxAllowedPerRequest) : remaining);
      const defaultDays = Math.min(maxVal, 1);
      setAllocatedDays((prev) => ({ ...prev, [lt.leaveTypeId]: defaultDays }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[lt.leaveTypeId];
        return copy;
      });
    }
  };

  // Toggle Islamic Holiday selection and sync allocatedDays (supporting separate pools)
  const toggleIslamicHoliday = (entOrLt: IslamicEntitlementInfo | LeaveType) => {
    if (!selectedEmployee || !entOrLt) return;
    if ((selectedEmployee as any)?.islamicEligible === false) return;

    const isEnt = 'token' in entOrLt && 'entitledDays' in entOrLt;
    const ent = isEnt ? (entOrLt as IslamicEntitlementInfo) : null;
    const lt = isEnt ? ent!.leaveType : (entOrLt as LeaveType);

    const serviceCheck = checkLeaveServiceEligibility(selectedEmployee, lt);
    if (!serviceCheck.eligible) return;

    const key = ent ? (ent.isCarriedForward ? ent.token : ent.leaveTypeId) : lt.leaveTypeId;
    const remaining = ent ? ent.remainingDays : getIslamicLeaveRemainingBalance(lt);
    const isUnlimited = ent ? !!ent.isUnlimited : lt.quotaType === 'Unlimited';
    if (!isUnlimited && remaining <= 0) return;

    const currentAssigned = allocatedDays[key] || 0;
    if (currentAssigned > 0) {
      setAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    } else {
      const maxVal = isUnlimited
        ? 365
        : ent?.maxAllowedPerRequest || lt.maxAllowedPerRequest
        ? Math.min(remaining, (ent?.maxAllowedPerRequest || lt.maxAllowedPerRequest)!)
        : remaining;
      const defaultDays = Math.min(maxVal, 1);
      setAllocatedDays((prev) => ({ ...prev, [key]: defaultDays }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    }
  };

  // Step 1 Validation
  const validateStep1 = () => {
    if (!selectedEmployee) {
      setStepError('Please select an employee to assign leave.');
      return false;
    }
    if (!leaveStartDate) {
      setStepError('Please select a valid leave start date.');
      return false;
    }
    const isQuotaConfigured =
      employeeQuotaSetup !== null &&
      (employeeQuotaSetup.isCompleted || employeeQuotaSetup.status === 'Completed');
    if (!isQuotaConfigured) {
      // Quota configuration is required for quota-based leaves (Annual Leave, Casual Leave, Sick Leave).
      // Non-quota leaves (LWP, Monthly Off, Gazetted, Islamic) do not require employee quota setup.
      // If the user allocates quota-based leaves in Step 2, validateCategoryStep blocks with:
      // "Leave Quota Not Configured. Please configure this employee's Leave Quota in Quota Management before assigning leave."
    }
    setStepError(null);
    return true;
  };

  // Category Step Validation
  const validateCategoryStep = (typesList: LeaveType[]) => {
    // 0. Enforce Quota Configuration strictly for Quota-based leaves (AL, CL, SL)
    const isQuotaConfigured =
      employeeQuotaSetup !== null &&
      (employeeQuotaSetup.isCompleted || employeeQuotaSetup.status === 'Completed');
    for (const lt of typesList) {
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0 && isQuotaBasedLeaveType(lt) && !isQuotaConfigured) {
        setStepError(
          'Leave Quota Not Configured. Please configure this employee\'s Leave Quota in Quota Management before assigning leave.'
        );
        return false;
      }
    }
    // 1. Enforce Minimum Service Days requirement for any entered leave type
    for (const lt of typesList) {
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0) {
        const serviceCheck = checkLeaveServiceEligibility(selectedEmployee, lt);
        if (!serviceCheck.eligible) {
          setStepError(
            `Eligibility Requirement Blocked: Employee "${selectedEmployee?.employeeName}" does not meet the Minimum Service Days requirement for "${lt.leaveTypeName}". Required: ${serviceCheck.requiredDays} days of service, but employee currently has ${serviceCheck.currentServiceDays} day${serviceCheck.currentServiceDays === 1 ? '' : 's'} (Joining Date: ${selectedEmployee?.joiningDate || 'N/A'}). Please clear or remove the entered days (${days}) for "${lt.leaveTypeName}" to continue.`
          );
          return false;
        }
      }
    }

    // 2. Validate Quota and Max Allowed Per Request
    for (const lt of typesList) {
      if (isEidIslamicCategory(lt)) continue; // Validated in Section 5 with two-pool support
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0) {
        const bal = employeeBalances[lt.leaveTypeId];
        const isUnlimited = lt.quotaType === 'Unlimited';
        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = isGazettedCategory(lt);
        const gazAvailable = isGaz && gazettedSchedule
          ? gazettedSchedule.entitlements.filter(
              (e) => e.leaveTypeId === lt.leaveTypeId && (e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD')
            ).length
          : 0;

        const remaining = isUnlimited
          ? 999999
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazettedSchedule
          ? gazAvailable
          : getCardLeaveRemainingBalance(lt);

        if (!isUnlimited && days > remaining) {
          setStepError(`Requested days (${days}) for ${lt.leaveTypeName} exceed available balance (${remaining}).`);
          return false;
        }
        if (!isUnlimited && !isGaz && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
          setStepError(`Maximum allowed days per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days.`);
          return false;
        }
      }
    }

    // 3. Validate Monthly Off Entitlement Tokens Selection
    if (typesList.some((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID)) {
      const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
      if ((moDays > 0 || selectedMonthlyOffTokens.length > 0) && (selectedEmployee as any)?.monthlyOffEligible === false) {
        setStepError('This employee is configured as Not Eligible for Monthly Off in Employee Leave Setup.');
        return false;
      }
      if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
        if (!monthlyOffSchedule) {
          setStepError('Monthly Off schedule could not be computed for this employee.');
          return false;
        }
        if (selectedMonthlyOffTokens.length !== moDays) {
          setStepError(`Monthly Off selection mismatch: requested ${moDays} day(s), but selected ${selectedMonthlyOffTokens.length} month entitlement(s). Please select the exact month(s).`);
          return false;
        }
        const tokenVal = validateMonthlyOffTokensSelection({
          requestedTokens: selectedMonthlyOffTokens,
          schedule: monthlyOffSchedule,
          requestedDays: moDays,
        });
        if (!tokenVal.valid) {
          setStepError(tokenVal.errorMessage || 'Invalid Monthly Off entitlement month selection.');
          return false;
        }
      }
    }

    // 4. Validate Gazetted Holiday Entitlements Selection
    const hasGazettedInStep = typesList.some(isGazettedCategory);
    if (hasGazettedInStep && gazettedSchedule) {
      const gazDays = calculateSubtotal(gazettedLeaves);
      if ((gazDays > 0 || selectedGazettedTokens.length > 0) && (selectedEmployee as any)?.gazettedEligible === false) {
        setStepError('This employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup.');
        return false;
      }
      if (selectedGazettedTokens.length !== gazDays) {
        setStepError(`Gazetted holiday selection mismatch: requested ${gazDays} day(s), but selected ${selectedGazettedTokens.length} entitlement token(s). Please select the exact holiday entitlement(s).`);
        return false;
      }
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        setStepError(gazVal.errorMessage || 'Invalid Gazetted holiday entitlement selection.');
        return false;
      }
    }

    // 5. Validate Islamic / Eid Holiday Entitlements Selection
    const hasIslamicInStep = typesList.some(isEidIslamicCategory);
    if (hasIslamicInStep) {
      const eidDays = calculateSubtotal(typesList.filter(isEidIslamicCategory));
      if (eidDays > 0 && (selectedEmployee as any)?.islamicEligible === false) {
        setStepError('This employee is configured as Not Eligible for Islamic Holidays in Employee Leave Setup.');
        return false;
      }
      for (const lt of typesList.filter(isEidIslamicCategory)) {
        const requested = allocatedDays[lt.leaveTypeId] || 0;
        if (requested > 0) {
          const isUnlimited = lt.quotaType === 'Unlimited';
          const curEnt = islamicSchedule?.currentFyEntitlements?.find((e) => e.leaveTypeId === lt.leaveTypeId);
          const remaining = curEnt ? curEnt.remainingDays : getIslamicLeaveRemainingBalance(lt);
          if (!isUnlimited && requested > remaining) {
            setStepError(
              `Requested ${requested} day(s) for "${lt.leaveTypeName}" exceeds remaining available entitlement (${remaining} days available).`
            );
            return false;
          }
          if (!isUnlimited && lt.maxAllowedPerRequest && requested > lt.maxAllowedPerRequest) {
            setStepError(
              `Maximum allowed days per request for "${lt.leaveTypeName}" is ${lt.maxAllowedPerRequest} days (requested: ${requested}).`
            );
            return false;
          }
        }
      }
      if (islamicSchedule?.cfEntitlements) {
        for (const cfEnt of islamicSchedule.cfEntitlements) {
          const cfRequested = allocatedDays[cfEnt.token] || 0;
          if (cfRequested > 0) {
            if (cfRequested > cfEnt.remainingDays) {
              setStepError(
                `Requested ${cfRequested} day(s) for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" exceeds available carried-forward entitlement (${cfEnt.remainingDays} days available).`
              );
              return false;
            }
            if (cfEnt.maxAllowedPerRequest && cfRequested > cfEnt.maxAllowedPerRequest) {
              setStepError(
                `Maximum allowed days per request for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" is ${cfEnt.maxAllowedPerRequest} days (requested: ${cfRequested}).`
              );
              return false;
            }
          }
        }
      }
    }

    setStepError(null);
    return true;
  };

  // Full Assignment Pre-check
  const validateFullAssignment = async (): Promise<{ ok: boolean; message?: string; isWarning?: boolean }> => {
    if (!selectedEmployee) return { ok: false, message: 'Please select an employee.' };
    if (!leaveStartDate) return { ok: false, message: 'Please select a leave start date.' };
    if (totalAssignedDays <= 0) {
      return { ok: false, message: 'Please allocate at least 1 leave day across the categories.' };
    }

    // Central Minimum Service Days Validation for all entered leave allocations
    const serviceVal = validateLeaveAllocationsServiceEligibility(
      selectedEmployee,
      allocatedDays,
      leaveTypes
    );
    if (!serviceVal.valid) {
      return {
        ok: false,
        message: serviceVal.errorMessage || 'Employee does not meet Minimum Service Days requirement.',
      };
    }

    // Validate Monthly Off Entitlement Tokens
    const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
    if ((moDays > 0 || selectedMonthlyOffTokens.length > 0) && (selectedEmployee as any)?.monthlyOffEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Monthly Off in Employee Leave Setup.' };
    }
    if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
      if (!monthlyOffSchedule) {
        return { ok: false, message: 'Monthly Off schedule is unavailable for this employee.' };
      }
      if (selectedMonthlyOffTokens.length !== moDays) {
        return { ok: false, message: `Monthly Off selection mismatch: requested ${moDays} day(s), but selected ${selectedMonthlyOffTokens.length} month entitlement(s).` };
      }
      const tokenVal = validateMonthlyOffTokensSelection({
        requestedTokens: selectedMonthlyOffTokens,
        schedule: monthlyOffSchedule,
        requestedDays: moDays,
      });
      if (!tokenVal.valid) {
        return { ok: false, message: tokenVal.errorMessage };
      }
    }

    // Validate Gazetted Holiday Entitlement Tokens
    const gazDays = calculateSubtotal(gazettedLeaves);
    if ((gazDays > 0 || selectedGazettedTokens.length > 0) && (selectedEmployee as any)?.gazettedEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup.' };
    }
    if (gazDays > 0 || selectedGazettedTokens.length > 0) {
      if (!gazettedSchedule) {
        return { ok: false, message: 'Gazetted holiday schedule is unavailable.' };
      }
      if (selectedGazettedTokens.length !== gazDays) {
        return { ok: false, message: `Gazetted holiday selection mismatch: requested ${gazDays} day(s), but selected ${selectedGazettedTokens.length} entitlement token(s).` };
      }
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        return { ok: false, message: gazVal.errorMessage };
      }
    }

    // Validate Islamic / Eid Holiday Entitlement Tokens
    const eidDays = calculateSubtotal(eidLeaves);
    if (eidDays > 0 && (selectedEmployee as any)?.islamicEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Islamic Holidays in Employee Leave Setup.' };
    }
    if (eidDays > 0) {
      for (const lt of eidLeaves) {
        const requested = allocatedDays[lt.leaveTypeId] || 0;
        if (requested > 0) {
          const isUnlimited = lt.quotaType === 'Unlimited';
          const remaining = getIslamicLeaveRemainingBalance(lt);
          if (!isUnlimited && requested > remaining) {
            return {
              ok: false,
              message: `Requested ${requested} day(s) for "${lt.leaveTypeName}" exceeds remaining available entitlement (${remaining} days available).`,
            };
          }
          if (!isUnlimited && lt.maxAllowedPerRequest && requested > lt.maxAllowedPerRequest) {
            return {
              ok: false,
              message: `Maximum allowed per request for "${lt.leaveTypeName}" is ${lt.maxAllowedPerRequest} days (requested: ${requested}).`,
            };
          }
        }
      }
      if (islamicSchedule?.cfEntitlements) {
        for (const cfEnt of islamicSchedule.cfEntitlements) {
          const cfRequested = allocatedDays[cfEnt.token] || 0;
          if (cfRequested > 0) {
            if (cfRequested > cfEnt.remainingDays) {
              return {
                ok: false,
                message: `Requested ${cfRequested} day(s) for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" exceeds available carried-forward entitlement (${cfEnt.remainingDays} days available).`,
              };
            }
            if (cfEnt.maxAllowedPerRequest && cfRequested > cfEnt.maxAllowedPerRequest) {
              return {
                ok: false,
                message: `Maximum allowed per request for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" is ${cfEnt.maxAllowedPerRequest} days (requested: ${cfRequested}).`,
              };
            }
          }
        }
      }
    }

    const activeAllocatedTypes = Object.entries(allocatedDays).filter(([_, days]) => days > 0);
    const isCombined = activeAllocatedTypes.length > 1;

    for (const [rawLtId, days] of activeAllocatedTypes) {
      const isCF = rawLtId.startsWith('CF_');
      const ltId = isCF ? rawLtId.split('_').slice(3).join('_') : rawLtId;
      const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
      const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
      const isGaz = lt ? isGazettedCategory(lt) : false;
      const isIsl = (lt && isEidIslamicCategory(lt)) || ltId.includes('ISL') || ltId.includes('EID') || rawLtId.includes('ISL') || rawLtId.includes('EID');

      if (isCombined && lt && lt.allowCombinedLeave === false) {
        return {
          ok: false,
          message: `Combined Leave is not permitted for leave type "${lt.leaveTypeName}".`,
        };
      }
      if (lt && lt.quotaType !== 'Unlimited' && !isGaz && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
        return {
          ok: false,
          message: `Maximum allowed per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days (requested: ${days}).`,
        };
      }

      if (!isCF && lt?.quotaType === 'Unlimited') {
        continue;
      }

      // Check balance per pool
      let remaining = 0;
      if (isCF && isIsl) {
        const cfEnt = islamicSchedule?.cfEntitlements?.find((e) => e.token === rawLtId);
        remaining = cfEnt ? cfEnt.remainingDays : 0;
      } else if (isIsl) {
        const curEnt = islamicSchedule?.currentFyEntitlements?.find((e) => e.leaveTypeId === ltId);
        remaining = curEnt ? curEnt.remainingDays : getIslamicLeaveRemainingBalance(lt);
      } else if (isMonthlyOff && monthlyOffSchedule) {
        remaining = monthlyOffSchedule.totalAvailable;
      } else if (isGaz && gazettedSchedule) {
        remaining = gazettedSchedule.entitlements.filter(
          (e) => e.leaveTypeId === ltId && (e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD')
        ).length;
      } else {
        remaining = getCardLeaveRemainingBalance(lt);
      }

      if (days > remaining) {
        const displayName = isCF && isIsl
          ? (islamicSchedule?.cfEntitlements?.find((e) => e.token === rawLtId)?.leaveTypeName || lt?.leaveTypeName || ltId) + ` (Carried Forward)`
          : (lt?.leaveTypeName || ltId);
        return {
          ok: false,
          message: `Insufficient leave balance for ${displayName}. Available: ${remaining}, Requested: ${days}.`,
        };
      }
    }

    // Check Overlap with active records
    const recSnap = await getDocs(
      query(collection(db, 'LeaveRecords'), where('employeeId', '==', selectedEmployee.employeeId))
    );
    const existingRecords = recSnap.docs.map((d) => d.data() as LeaveRecord);

    const newStart = new Date(leaveStartDate).getTime();
    const newEnd = new Date(expectedReturnDate).getTime();

    for (const rec of existingRecords) {
      if (rec.status === 'Returned' || (rec.status as string) === 'Cancelled') continue;
      const recStart = new Date(rec.leaveStartDate).getTime();
      const recEnd = new Date(rec.expectedReturnDate).getTime();
      if (newStart <= recEnd && newEnd >= recStart) {
        return {
          ok: false,
          message: `Dates overlap with an existing active leave record (${rec.leaveId}: ${formatDate(rec.leaveStartDate)} to ${formatDate(rec.expectedReturnDate)}).`,
        };
      }
    }

    // Policy warnings
    const thirtyDaysAgo = new Date(newStart);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyDaysAgoTime = thirtyDaysAgo.getTime();

    const recentLeave = existingRecords.find((rec) => {
      if (rec.status === 'Returned') return false;
      const recEnd = new Date(rec.expectedReturnDate).getTime();
      return recEnd >= thirtyDaysAgoTime && recEnd < newStart;
    });

    if (recentLeave && !warningConfirmed) {
      return {
        ok: true,
        isWarning: true,
        message: 'Early Repeat Leave Notice: This employee has taken leave within the previous 30 days.',
      };
    }

    const currentMonth = leaveStartDate.substring(0, 7);
    const sameMonthLeave = existingRecords.find(
      (rec) => rec.status !== 'Returned' && (rec.status as string) !== 'Cancelled' && rec.leaveStartDate.startsWith(currentMonth)
    );
    if (sameMonthLeave && !warningConfirmed) {
      return {
        ok: true,
        isWarning: true,
        message: 'Same Month Multiple Leave Notice: This employee already has another registered leave in this month.',
      };
    }

    return { ok: true };
  };

  // Step Navigation Handlers
  const handleNext = () => {
    setStepError(null);
    if (currentStep === 1) {
      if (!validateStep1()) return;
    } else if (currentStep === 2) {
      if (!validateCategoryStep(cardLeaves)) return;
    } else if (currentStep === 3) {
      if (!validateCategoryStep(monthlyLeaves)) return;
    } else if (currentStep === 4) {
      if (!validateCategoryStep(gazettedLeaves)) return;
    } else if (currentStep === 5) {
      if (!validateCategoryStep(eidLeaves)) return;
      if (totalAssignedDays <= 0) {
        setStepError('Please allocate at least 1 day in at least one category before proceeding to Leave Pass.');
        return;
      }
      // Re-verify all entered leave types across all categories for minimum service days
      const allCheck = validateLeaveAllocationsServiceEligibility(selectedEmployee, allocatedDays, leaveTypes);
      if (!allCheck.valid) {
        setStepError(allCheck.errorMessage || 'Minimum service days validation failed.');
        return;
      }
    }
    setCurrentStep((prev) => Math.min(6, prev + 1));
  };

  const handleBack = () => {
    setStepError(null);
    setCurrentStep((prev) => Math.max(1, prev - 1));
  };

  // Final Safe Atomic Submission
  const handleConfirmAndAssign = async () => {
    setStepError(null);
    setSubmitting(true);

    try {
      const val = await validateFullAssignment();
      if (!val.ok) {
        setStepError(val.message || 'Validation failed.');
        setSubmitting(false);
        return;
      }

      if (val.isWarning && !warningConfirmed) {
        setPolicyWarning(val.message || 'Policy warning detected.');
        setSubmitting(false);
        return;
      }

      if (!selectedEmployee) return;

      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const nowTimeStr = new Date().toLocaleTimeString('en-US', { hour12: true });

      // Fetch fresh existing records to compute unique sequence
      const latestRecSnap = await getDocs(collection(db, 'LeaveRecords'));
      const freshExisting = latestRecSnap.docs.map((d) => d.data() as LeaveRecord);
      const leaveId = generateNextLeaveId(freshExisting);

      const isFuture = leaveStartDate > todayStr;
      const leaveStatus = isFuture ? 'Scheduled' : 'Active';
      const targetFYId = getFinancialYearFromDate(leaveStartDate);

      // Re-validate gazetted entitlements against fresh database records to prevent duplicate consumption
      const gazDaysTotal = calculateSubtotal(gazettedLeaves);
      if (gazDaysTotal > 0 || selectedGazettedTokens.length > 0) {
        if (selectedGazettedTokens.length !== gazDaysTotal) {
          setStepError(`Gazetted holiday selection mismatch: requested ${gazDaysTotal} day(s), but selected ${selectedGazettedTokens.length} token(s).`);
          setSubmitting(false);
          return;
        }

        const freshGazSchedule = calculateEmployeeGazettedEntitlements({
          employee: selectedEmployee,
          financialYearId: targetFYId,
          gazettedLeaveTypes: gazettedLeaves,
          holidayEvents,
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          referenceDate: leaveStartDate,
          configuredHolidayIds: employeeQuotaSetup?.gazettedHolidayIds,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
        });

        const freshGazVal = validateGazettedEntitlementsSelection({
          requestedTokens: selectedGazettedTokens,
          schedule: freshGazSchedule,
          requestedDays: gazDaysTotal,
        });

        if (!freshGazVal.valid) {
          setStepError(freshGazVal.errorMessage || 'Selected Gazetted entitlement is no longer available.');
          setSubmitting(false);
          return;
        }
      }

      // Re-validate Monthly Off entitlements against fresh database records to prevent duplicate consumption
      const moDaysTotal = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
      if (moDaysTotal > 0 || selectedMonthlyOffTokens.length > 0) {
        if (selectedMonthlyOffTokens.length !== moDaysTotal) {
          setStepError(`Monthly Off selection mismatch: requested ${moDaysTotal} day(s), but selected ${selectedMonthlyOffTokens.length} month(s).`);
          setSubmitting(false);
          return;
        }

        const moLt = leaveTypes.find((l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
        const freshMoSchedule = calculateEmployeeMonthlyOffTokens({
          employee: selectedEmployee,
          financialYearId: targetFYId,
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          minimumServiceDays: moLt?.minimumServiceDays ?? 1,
          configuredMonths: employeeQuotaSetup?.monthlyOffMonths,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
        });

        const freshMoVal = validateMonthlyOffTokensSelection({
          requestedTokens: selectedMonthlyOffTokens,
          schedule: freshMoSchedule,
          requestedDays: moDaysTotal,
        });

        if (!freshMoVal.valid) {
          setStepError(freshMoVal.errorMessage || 'Selected Monthly Off entitlement is no longer available.');
          setSubmitting(false);
          return;
        }
      }

      // Re-validate Islamic / Eid entitlements against fresh database records to prevent duplicate consumption
      const eidDaysTotal = calculateSubtotal(eidLeaves);
      if (eidDaysTotal > 0) {
        const freshIslamicSchedule = calculateEmployeeIslamicSchedule({
          employee: selectedEmployee,
          financialYearId: targetFYId,
          islamicLeaveTypes: eidLeaves,
          holidayEvents: islamicHolidayEvents,
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
          quotaSetup: employeeQuotaSetup,
          balances: employeeBalances,
        });

        for (const lt of eidLeaves) {
          const requested = allocatedDays[lt.leaveTypeId] || 0;
          if (requested > 0) {
            const isUnlimited = lt.quotaType === 'Unlimited';
            const curEnt = freshIslamicSchedule?.currentFyEntitlements?.find((e) => e.leaveTypeId === lt.leaveTypeId);
            const remaining = curEnt ? curEnt.remainingDays : 0;
            if (!isUnlimited && requested > remaining) {
              setStepError(
                `Authoritative Duplicate Check Failed: "${lt.leaveTypeName}" has already been assigned or exceeds available entitlement (${remaining} day(s) remaining).`
              );
              setSubmitting(false);
              return;
            }
          }
        }
      }

      // Explicit Authoritative Backend Duplicate Checks:
      // 1. Monthly Off duplicate check
      if (selectedMonthlyOffTokens.length > 0) {
        const alreadyConsumedTokens = new Set<string>();
        freshExisting.forEach((rec) => {
          if (rec.employeeId !== selectedEmployee.employeeId) return;
          const st = String(rec.status || '').trim();
          if (st === 'Cancelled' || st === 'Rejected' || st === 'Voided') return;
          const list = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
          list.forEach((slt: any) => {
            if (isMonthlyOffLeaveType(slt) && Array.isArray(slt.consumedEntitlements)) {
              slt.consumedEntitlements.forEach((tok: string) => alreadyConsumedTokens.add(tok));
            }
          });
        });

        for (const tok of selectedMonthlyOffTokens) {
          if (alreadyConsumedTokens.has(tok)) {
            const displayMonth = getMonthlyOffDisplayName({ consumedEntitlements: [tok] });
            setStepError(
              `Authoritative Duplicate Check Failed: Monthly Off for ${displayMonth} (${tok}) has already been assigned to this employee.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      // 2. Gazetted Holidays duplicate check
      if (selectedGazettedTokens.length > 0) {
        const alreadyConsumedGaz = new Set<string>();
        freshExisting.forEach((rec) => {
          if (rec.employeeId !== selectedEmployee.employeeId) return;
          const st = String(rec.status || '').trim();
          if (st === 'Cancelled' || st === 'Rejected' || st === 'Voided') return;
          const list = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
          list.forEach((slt: any) => {
            if (isGazettedCategory(slt) && Array.isArray(slt.consumedEntitlements)) {
              slt.consumedEntitlements.forEach((tok: string) => alreadyConsumedGaz.add(tok));
            }
          });
        });

        for (const tok of selectedGazettedTokens) {
          if (alreadyConsumedGaz.has(tok)) {
            setStepError(
              `Authoritative Duplicate Check Failed: Gazetted Holiday entitlement (${tok}) has already been assigned to this employee.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      const childLeaveDetails: ChildLeaveDetail[] = [];
      const selectedList: SelectedLeaveTypeAllocation[] = [];

      for (const [rawLtId, days] of Object.entries(allocatedDays)) {
        if (!days || days <= 0) continue;
        const isCF = rawLtId.startsWith('CF_');
        const ltId = isCF ? rawLtId.split('_').slice(3).join('_') : rawLtId;
        const sourceFYIdFromToken = isCF ? rawLtId.split('_')[1] : targetFYId;
        const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
        const bal = employeeBalances[ltId];
        const isUnlimited = !isCF && lt?.quotaType === 'Unlimited';
        const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = lt ? isGazettedCategory(lt) : false;
        const isIsl = (lt && isEidIslamicCategory(lt)) || ltId.includes('ISL') || ltId.includes('EID');

        // Non-Quota Category 1: Monthly Off
        if (isMonthlyOff && selectedMonthlyOffTokens.length > 0) {
          for (const tok of selectedMonthlyOffTokens) {
            const tokInfo = monthlyOffSchedule?.tokens.find((t) => t.token === tok);
            const isTokCF = tokInfo?.isCarriedForward || tok.startsWith('CF_');
            const displayLabel = isTokCF
              ? `${getMonthlyOffDisplayName({ consumedEntitlements: [tok] })} (Carried Forward from ${tokInfo?.sourceFinancialYearId || 'Prev FY'})`
              : getMonthlyOffDisplayName({ consumedEntitlements: [tok] });

            const detail: ChildLeaveDetail = {
              leaveTypeId: ltId,
              leaveTypeName: displayLabel,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: [tok],
            };
            if (isTokCF) {
              (detail as any).isCarriedForward = true;
              (detail as any).sourceFinancialYearId = tokInfo?.sourceFinancialYearId;
            }
            childLeaveDetails.push(detail);

            const alloc: SelectedLeaveTypeAllocation = {
              leaveTypeId: ltId,
              leaveTypeName: displayLabel,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: [tok],
            };
            if (isTokCF) {
              (alloc as any).isCarriedForward = true;
              (alloc as any).sourceFinancialYearId = tokInfo?.sourceFinancialYearId;
            }
            selectedList.push(alloc);
          }
          continue;
        }

        // Non-Quota Category 2: Gazetted Public Holidays
        if (isGaz) {
          const gazTokensForThisLT = selectedGazettedTokens.filter((tok) => {
            const e = gazettedSchedule?.entitlements.find((x) => x.token === tok);
            return e ? e.leaveTypeId === ltId : tok.includes(ltId);
          });
          const gazEnt = gazettedSchedule?.entitlements.find((e) => e.leaveTypeId === ltId);
          const holidayName = gazEnt?.leaveTypeName || lt?.leaveTypeName || ltId;

          const detail: ChildLeaveDetail = {
            leaveTypeId: ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: '—',
            deductedDays: days,
            remainingBalance: '—',
            consumedEntitlements: [...gazTokensForThisLT],
          };
          childLeaveDetails.push(detail);

          const alloc: SelectedLeaveTypeAllocation = {
            leaveTypeId: ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: '—',
            deductedDays: days,
            remainingBalance: '—',
            consumedEntitlements: [...gazTokensForThisLT],
          };
          selectedList.push(alloc);
          continue;
        }

        // Non-Quota Category 3: Islamic Holidays
        if (isIsl) {
          const cfIslamicEnt = isCF && islamicSchedule ? islamicSchedule.cfEntitlements.find((e) => e.token === rawLtId) : null;
          const curEnt = !isCF && islamicSchedule ? islamicSchedule.currentFyEntitlements.find((e) => e.leaveTypeId === ltId) : null;
          const holidayName = isCF
            ? `${cfIslamicEnt?.leaveTypeName || lt?.leaveTypeName || ltId} (${cfIslamicEnt?.sourceLabel || `Carried Forward from ${sourceFYIdFromToken}`})`
            : (curEnt?.leaveTypeName || lt?.leaveTypeName || ltId);

          const curRemaining = curEnt?.remainingDays ?? '—';
          const newRemaining = typeof curRemaining === 'number' ? Math.max(0, curRemaining - days) : '—';

          const detail: ChildLeaveDetail = {
            leaveTypeId: ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: curRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
            consumedEntitlements: [`${targetFYId}_${ltId}`],
          };
          if (isCF) {
            (detail as any).isCarriedForward = true;
            (detail as any).sourceFinancialYearId = sourceFYIdFromToken;
            detail.consumedEntitlements = [rawLtId];
          }
          childLeaveDetails.push(detail);

          const alloc: SelectedLeaveTypeAllocation = {
            leaveTypeId: ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: curRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
            consumedEntitlements: [`${targetFYId}_${ltId}`],
          };
          if (isCF) {
            (alloc as any).isCarriedForward = true;
            (alloc as any).sourceFinancialYearId = sourceFYIdFromToken;
            alloc.consumedEntitlements = [rawLtId];
          }
          selectedList.push(alloc);
          continue;
        }

        // Non-Quota Category 4: Leave Without Pay (LWP)
        const isLWP = ltId === 'LT-005' || ltId === 'LT-004' || lt?.leaveCode === 'LWP' || (lt?.leaveTypeName || '').toLowerCase().includes('without pay');
        if (isLWP || isUnlimited) {
          const detail: ChildLeaveDetail = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: 'Unlimited',
            deductedDays: days,
            remainingBalance: 'Unlimited',
          };
          childLeaveDetails.push(detail);

          const alloc: SelectedLeaveTypeAllocation = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: 'Unlimited',
            deductedDays: days,
            remainingBalance: 'Unlimited',
          };
          selectedList.push(alloc);
          continue;
        }

        // Quota-Based Categories: Annual Leave, Casual Leave, Sick Leave (AL, CL, SL)
        const prevRemaining = getCardLeaveRemainingBalance(lt);
        const newRemaining = Math.max(0, prevRemaining - days);

        const detail: ChildLeaveDetail = {
          leaveTypeId: ltId,
          leaveTypeName: lt?.leaveTypeName || ltId,
          days,
          previousBalance: prevRemaining,
          deductedDays: days,
          remainingBalance: newRemaining,
        };
        childLeaveDetails.push(detail);

        const alloc: SelectedLeaveTypeAllocation = {
          leaveTypeId: ltId,
          leaveTypeName: lt?.leaveTypeName || ltId,
          days,
          previousBalance: prevRemaining,
          deductedDays: days,
          remainingBalance: newRemaining,
        };
        selectedList.push(alloc);
      }

      const batch = writeBatch(db);

      // 1. LeaveRecord document
      const leaveRef = doc(db, 'LeaveRecords', leaveId);
      const newRecord: LeaveRecord = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: selectedList,
        status: leaveStatus,
        remarks: remarks || '',
        returnFromLastLeaveDate: lastReturnFromLastLeaveDate || undefined,
        createdBy: userProfile?.fullName || 'Authorized Staff',
        createdDate: now,
        transactionTime: nowTimeStr,
      };
      batch.set(leaveRef, removeUndefinedFields(newRecord));

      // 2. LeavesTransactions document
      const combinedTxnRef = doc(db, 'LeavesTransactions', leaveId);
      const combinedTxnData: CombinedLeaveTransaction = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farm: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        leaveTypes: childLeaveDetails,
        status: leaveStatus,
        assignedBy: userProfile?.fullName || 'Authorized Staff',
        transactionDate: todayStr,
        transactionTime: nowTimeStr,
        createdDate: now,
        remarks: remarks || '',
      };
      batch.set(combinedTxnRef, removeUndefinedFields(combinedTxnData));

      // 3. Sync authoritative live balance and quota values dynamically
      const freshRecords = [...allLeaveRecords, newRecord];
      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: selectedEmployee.employeeId,
        employee: selectedEmployee,
        financialYearId: targetFYId,
        leaveRecords: freshRecords,
        extensions: employeeExtensions,
        closures: employeeClosures,
        leaveTypes,
        holidayEvents,
        quotas: Object.values(employeeFYQuotas),
        userName: userProfile?.fullName || 'Staff',
        quotaSetup: employeeQuotaSetup,
        balances: Object.values(employeeBalances),
        carryForwardRecords: employeeCarryForwardRecords,
      });

      // 4. Update employee duty status if active today or past
      if (!isFuture) {
        const empRef = doc(db, 'Employees', selectedEmployee.employeeId);
        batch.update(empRef, {
          employeeStatus: 'On Leave',
          lastUpdated: now,
        });
      }

      await withExponentialBackoff(() => batch.commit());

      onSuccess(`Leave successfully assigned! Leave ID: ${leaveId} (${totalAssignedDays} Days). Status: ${leaveStatus}.`);

      // Reset Wizard state completely
      setCurrentStep(1);
      setSelectedEmpId('');
      setSelectedEmployee(null);
      setAllocatedDays({});
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setRemarks('');
      setPolicyWarning(null);
      setWarningConfirmed(false);
      setEmpSearchFilter('');
      setIsSuggestionsOpen(false);
      setHighlightedIndex(-1);
    } catch (err: any) {
      console.error('Error assigning leave:', err);
      setStepError('Failed to assign leave: ' + (err.message || ''));
    } finally {
      setSubmitting(false);
    }
  };

  // Filtered/matching employees for Step 1 integrated autocomplete
  const matchingEmployees = React.useMemo(() => {
    const q = empSearchFilter.trim().toLowerCase();
    const scoped = employees.filter((e) => {
      if (!isPM && userFarmId && e.farm !== userFarmId) return false;
      return true;
    });

    if (!q) return [];

    return scoped.filter((e) => {
      const name = (e.employeeName || '').toLowerCase();
      const id = (e.employeeId || '').toLowerCase();
      const farm = (e.farm || '').toLowerCase();
      const desig = (e.designation || '').toLowerCase();
      return name.includes(q) || id.includes(q) || farm.includes(q) || desig.includes(q);
    });
  }, [employees, isPM, userFarmId, empSearchFilter]);

  const filteredEmployees = matchingEmployees;

  // Reusable Step Header
  const stepItems = [
    { num: 1, label: 'Employee & Info' },
    { num: 2, label: 'Card Leaves' },
    { num: 3, label: 'Monthly Off' },
    { num: 4, label: 'Gazetted' },
    { num: 5, label: 'Eid / Islamic' },
    { num: 6, label: 'Leave Pass' },
  ];

  // Helper to render Leave Type Card
  const renderLeaveTypeCard = (lt: LeaveType) => {
    const isUnlimited = lt.quotaType === 'Unlimited';
    const quotaDoc = employeeFYQuotas[lt.leaveTypeId];
    const setupQuota = employeeQuotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = employeeBalances[lt.leaveTypeId];

    const targetFYId = getFinancialYearFromDate(leaveStartDate);
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    const usage = selectedEmployee
      ? calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        })
      : { netUsedDays: 0 };

    const hasConfig = quotaDoc !== undefined || setupQuota !== undefined;
    const totalEffectiveQuota = quotaDoc
      ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
      : setupQuota !== undefined
      ? setupQuota
      : bal?.totalQuota ?? 0;

    const usedDays = hasConfig ? usage.netUsedDays : (bal ? bal.used : 0);
    const remaining = getCardLeaveRemainingBalance(lt);

    const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
    const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
    const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, remaining - assignedNumber));

    // Service Days Eligibility Check
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    const isServiceIneligible = !serviceEligibility.eligible;
    const hasEnteredValue = assignedNumber > 0;
    const isSelected = assignedNumber > 0;
    const isAvailable = !!selectedEmployee && !isServiceIneligible && (isUnlimited || remaining > 0);

    // Retrieve actual carry-forward amount from authoritative CarryForwardRecords & EmployeeQuotas
    // Match the selected financial year and its immediately preceding financial year
    const match = targetFYId.match(/FY-(\d{4})/);
    const prevStartYear = match ? parseInt(match[1], 10) - 1 : null;
    const prevFYId = prevStartYear ? `FY-${prevStartYear}-${String(prevStartYear + 1).slice(-2)}` : null;

    const matchedCF = employeeCarryForwardRecords.find(
      (r) =>
        r.leaveTypeId === lt.leaveTypeId &&
        r.status === 'Completed' &&
        r.newFinancialYearId === targetFYId &&
        (prevFYId ? r.previousFinancialYearId === prevFYId : true)
    ) || employeeCarryForwardRecords.find(
      (r) =>
        r.leaveTypeId === lt.leaveTypeId &&
        r.status === 'Completed' &&
        r.newFinancialYearId === targetFYId
    );

    const carryForwardDays = isUnlimited
      ? 0
      : matchedCF !== undefined
      ? Math.max(0, matchedCF.actualCarryForward ?? 0)
      : Math.max(0, quotaDoc?.carryForward ?? 0);

    // Retrieve Current Year Quota:
    // Actual quota assigned to employee for selected FY and Card Leave type
    let currentYearQuota = 0;
    if (quotaDoc) {
      currentYearQuota = quotaDoc.revisedQuota !== undefined && quotaDoc.revisedQuota !== null
        ? quotaDoc.revisedQuota
        : (quotaDoc.originalQuota ?? 0);
    } else if (setupQuota !== undefined) {
      currentYearQuota = setupQuota;
    } else if (bal && bal.totalQuota !== undefined) {
      currentYearQuota = Math.max(0, bal.totalQuota - carryForwardDays);
    } else {
      currentYearQuota = 0;
    }

    // Display values for the Six Essential Balance Fields
    const cfDisplay = !selectedEmployee ? '—' : isUnlimited ? '0d' : `${carryForwardDays}d`;
    const quotaDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${currentYearQuota}d`;
    const usedDisplay = !selectedEmployee ? '—' : `${usedDays}d`;
    const availableDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remaining}d`;
    const assignedDisplay = !selectedEmployee ? '—' : `${assignedNumber}d`;
    const remainingDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remainingAfterAlloc}d`;

    return (
      <div
        key={lt.leaveTypeId}
        onClick={() => {
          if (isAvailable) toggleCardLeave(lt);
        }}
        className={`p-4 rounded-2xl border-2 transition-all relative select-none flex flex-col justify-between ${
          hasEnteredValue && isServiceIneligible
            ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-400/30 shadow-sm'
            : isAvailable
            ? isSelected
              ? 'bg-blue-50/70 border-blue-500 ring-2 ring-blue-500/20 shadow-md cursor-pointer'
              : 'bg-white border-slate-300 hover:border-blue-400 hover:shadow-md shadow-xs cursor-pointer'
            : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
        } space-y-3.5`}
      >
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {isAvailable ? (
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => {
                  e.stopPropagation();
                  toggleCardLeave(lt);
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 mt-0.5 cursor-pointer shrink-0"
                aria-label={`Select ${lt.leaveTypeName}`}
              />
            ) : (
              <input
                type="checkbox"
                disabled
                checked={false}
                className="w-4 h-4 rounded text-slate-300 border-slate-300 mt-0.5 cursor-not-allowed shrink-0 opacity-50"
                aria-label={`Select ${lt.leaveTypeName} (Disabled)`}
              />
            )}
            <div className="min-w-0">
              <span className="font-bold text-slate-900 text-sm block leading-snug truncate" title={lt.leaveTypeName}>
                {lt.leaveTypeName}
              </span>
              <span className="text-[11px] text-slate-500 font-mono font-medium block">
                {lt.leaveCode || lt.leaveTypeId}
              </span>
            </div>
          </div>
          <div className="shrink-0">
            {isSelected ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 border border-blue-300 font-mono">
                <CheckCircle2 className="w-3 h-3 text-blue-600" />
                {assignedNumber}d
              </span>
            ) : isServiceIneligible && selectedEmployee ? (
              <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300">
                Ineligible
              </span>
            ) : !isUnlimited && remaining <= 0 && selectedEmployee ? (
              <span className="inline-block text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-200 text-slate-600">
                0 Balance
              </span>
            ) : null}
          </div>
        </div>

        {/* Entry Feedback: Warning if user enters a value for a leave type where employee is not eligible */}
        {hasEnteredValue && isServiceIneligible && (
          <div className="p-2.5 bg-rose-100/90 border border-rose-300 rounded-xl text-[11px] text-rose-900 space-y-1">
            <div className="flex items-center gap-1 font-bold text-rose-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
              <span>Service Requirement Not Met</span>
            </div>
            <div className="leading-tight text-[11px] space-y-0.5">
              <div>Leave Type: <strong>{lt.leaveTypeName}</strong></div>
              <div>Required Minimum Service: <strong>{serviceEligibility.requiredDays} Days</strong></div>
              <div>Employee Current Service: <strong>{serviceEligibility.currentServiceDays} Day{serviceEligibility.currentServiceDays === 1 ? '' : 's'}</strong></div>
            </div>
            <p className="text-[10px] text-rose-700 font-medium pt-1 border-t border-rose-200">
              The Next button will block progression until this value is removed or adjusted.
            </p>
          </div>
        )}

        {/* The Essential Balance Fields (Consistent order across all Card Leaves) */}
        <div
          className={`p-3 rounded-xl border space-y-2 text-xs transition-colors ${
            isSelected ? 'bg-white border-blue-200 shadow-2xs' : 'bg-slate-50 border-slate-200'
          }`}
        >
          {/* 1. Previous Financial Year Carry Forward */}
          <div className="flex justify-between items-center gap-2 text-slate-600">
            <span className="text-slate-600 font-medium text-[11px] leading-tight">
              Previous Financial Year Carry Forward
            </span>
            <span
              className={`font-mono font-semibold tabular-nums text-xs shrink-0 ${
                !selectedEmployee
                  ? 'text-slate-400'
                  : carryForwardDays > 0
                  ? 'text-blue-700 font-bold'
                  : 'text-slate-600'
              }`}
            >
              {cfDisplay}
            </span>
          </div>

          {/* 2. Current Year Quota */}
          <div className="flex justify-between items-center gap-2 text-slate-600">
            <span className="text-slate-600 font-medium text-[11px] leading-tight">
              Current Year Quota
            </span>
            <span
              className={`font-mono font-semibold tabular-nums text-xs shrink-0 ${
                !selectedEmployee
                  ? 'text-slate-400'
                  : isUnlimited
                  ? 'text-emerald-700 font-bold'
                  : currentYearQuota > 0
                  ? 'text-slate-900 font-bold'
                  : 'text-slate-600'
              }`}
            >
              {quotaDisplay}
            </span>
          </div>

          {/* 3. Already Used */}
          <div className="flex justify-between items-center gap-2 text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Already Used</span>
            <span className="font-mono font-semibold tabular-nums text-xs text-slate-700 shrink-0">
              {usedDisplay}
            </span>
          </div>

          {/* 4. Available Balance */}
          <div className="flex justify-between items-center gap-2 text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Available Balance</span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                isUnlimited
                  ? 'text-emerald-700'
                  : !selectedEmployee
                  ? 'text-slate-400'
                  : remaining > 0
                  ? 'text-slate-900'
                  : 'text-slate-400'
              }`}
            >
              {availableDisplay}
            </span>
          </div>

          {/* 5. Currently Assigned */}
          <div className="flex justify-between items-center gap-2 text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Currently Assigned</span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                assignedNumber > 0 ? 'text-blue-700' : 'text-slate-500'
              }`}
            >
              {assignedDisplay}
            </span>
          </div>
        </div>

        {/* Input Allocation Section with Remaining Balance Prominently Positioned Directly Above Quantity Input */}
        <div onClick={(e) => e.stopPropagation()} className="pt-2 border-t border-slate-200 space-y-2">
          {/* 6. Remaining Balance - Displayed Prominently Immediately ABOVE the Leave Quantity Input */}
          <div
            className={`p-2.5 rounded-xl border flex items-center justify-between transition-colors ${
              isUnlimited
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : !selectedEmployee
                ? 'bg-slate-100 border-slate-200 text-slate-500'
                : Number(remainingAfterAlloc) > 0
                ? 'bg-emerald-50 border-emerald-300 ring-1 ring-emerald-400/30 text-emerald-950 shadow-2xs'
                : 'bg-slate-100 border-slate-200 text-slate-600'
            }`}
          >
            <div className="min-w-0 pr-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900 block">
                Remaining Balance
              </span>
              <span className="text-[10px] text-slate-500 block leading-tight">
                After proposed assignment
              </span>
            </div>
            <div className="shrink-0 text-right">
              <span
                className={`font-mono text-base font-extrabold tabular-nums ${
                  isUnlimited
                    ? 'text-emerald-700'
                    : !selectedEmployee
                    ? 'text-slate-400'
                    : Number(remainingAfterAlloc) > 0
                    ? 'text-emerald-700'
                    : 'text-slate-500'
                }`}
              >
                {remainingDisplay}
              </span>
            </div>
          </div>

          {/* Quantity Input Allocation & Clear Action (Manual entry only - no +1, +2, or Maximum controls) */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
            <input
              type="text"
              inputMode="numeric"
              value={
                editingAllocatedDays[lt.leaveTypeId] !== undefined
                  ? editingAllocatedDays[lt.leaveTypeId]
                  : allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0
                  ? String(allocatedDays[lt.leaveTypeId])
                  : ''
              }
              placeholder="0"
              disabled={!selectedEmployee || (!isUnlimited && remaining <= 0) || isServiceIneligible}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, '');
                let cleaned = raw;
                if (raw.length > 1 && raw.startsWith('0')) {
                  cleaned = raw.replace(/^0+/, '');
                }
                setEditingAllocatedDays({ ...editingAllocatedDays, [lt.leaveTypeId]: cleaned });

                const parsed = parseInt(cleaned, 10) || 0;
                const maxVal = isUnlimited ? 365 : (lt.maxAllowedPerRequest ? Math.min(remaining, lt.maxAllowedPerRequest) : remaining);
                const clamped = Math.min(maxVal, parsed);
                setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: clamped });
              }}
              onBlur={() => {
                setEditingAllocatedDays((prev) => {
                  const copy = { ...prev };
                  delete copy[lt.leaveTypeId];
                  return copy;
                });
                if (allocatedDays[lt.leaveTypeId] === undefined) {
                  setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                }
              }}
              className={`flex-1 min-w-0 px-2.5 py-1.5 bg-white border rounded-lg text-xs text-right font-mono font-bold focus:outline-none focus:ring-2 disabled:opacity-40 disabled:bg-slate-100 ${
                hasEnteredValue && isServiceIneligible
                  ? 'border-rose-400 text-rose-700 focus:ring-rose-500/20 focus:border-rose-500'
                  : 'border-slate-300 text-blue-700 focus:ring-blue-500/20 focus:border-blue-500'
              }`}
              aria-label={`Assigned days for ${lt.leaveTypeName}`}
            />
            {selectedEmployee && !isServiceIneligible && (assignedNumber > 0 || Boolean(editingAllocatedDays[lt.leaveTypeId])) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[lt.leaveTypeId];
                    return copy;
                  });
                  setEditingAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[lt.leaveTypeId];
                    return copy;
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer shrink-0"
                title="Clear allocation"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Helper to render Authoritative Islamic Leave Type Card (supporting both pools: CF and Current FY)
  const renderIslamicLeaveCard = (entOrLt: IslamicEntitlementInfo | LeaveType) => {
    const isEnt = 'token' in entOrLt && 'entitledDays' in entOrLt;
    const ent = isEnt ? (entOrLt as IslamicEntitlementInfo) : null;
    const lt = isEnt ? ent!.leaveType : (entOrLt as LeaveType);
    const isCF = ent ? ent.isCarriedForward : false;
    const key = ent ? (isCF ? ent.token : ent.leaveTypeId) : lt.leaveTypeId;

    const isUnlimited = ent ? !!ent.isUnlimited : lt.quotaType === 'Unlimited';

    const baseQuota = isUnlimited
      ? 999999
      : isEnt
      ? ent!.entitledDays
      : getIslamicLeaveRemainingBalance(lt);

    const totalEffectiveQuota = isUnlimited ? 999999 : baseQuota;
    const usedDays = isEnt ? ent!.usedDays : (employeeBalances[lt.leaveTypeId]?.used ?? 0);
    const remaining = isUnlimited ? 999999 : (isEnt ? ent!.remainingDays : getIslamicLeaveRemainingBalance(lt));

    const currentAlloc = editingAllocatedDays[key] !== undefined
      ? editingAllocatedDays[key]
      : (allocatedDays[key] !== undefined && allocatedDays[key] !== 0 ? String(allocatedDays[key]) : '');
    const assignedNumber = allocatedDays[key] || 0;
    const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, remaining - assignedNumber));

    // Service Days Eligibility Check
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    const isServiceIneligible = !serviceEligibility.eligible;
    const isEmpIslamicIneligible = (selectedEmployee as any)?.islamicEligible === false;
    const hasEnteredValue = assignedNumber > 0;
    const isSelected = assignedNumber > 0;
    const isAvailable = isEnt
      ? (ent!.state === 'CARRIED_FORWARD' || ent!.state === 'EARNED_AVAILABLE') && !isEmpIslamicIneligible && (isUnlimited || remaining > 0)
      : !!selectedEmployee && !isEmpIslamicIneligible && !isServiceIneligible && (isUnlimited || remaining > 0);

    // Optional Gregorian Dates from configured IslamicHolidayEvents
    const matchingEvent = isEnt && ent!.matchingEvent ? ent!.matchingEvent : (islamicHolidayEvents || []).find((ev) =>
      ev.eventId === lt.leaveTypeId ||
      (lt.leaveCode && ev.holidayKey === lt.leaveCode.toUpperCase()) ||
      (lt.leaveTypeId && lt.leaveTypeId.toUpperCase().includes(ev.holidayKey?.toUpperCase() || '___')) ||
      (ev.eventName && ev.eventName.toLowerCase().includes(lt.leaveTypeName.toLowerCase())) ||
      (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().includes(ev.eventName?.toLowerCase()))
    );

    return (
      <div
        key={key}
        onClick={() => {
          if (isAvailable) toggleIslamicHoliday(entOrLt);
        }}
        className={`p-4 rounded-2xl border transition relative select-none ${
          hasEnteredValue && isServiceIneligible
            ? 'bg-rose-50/80 border-rose-400 ring-2 ring-rose-400/40'
            : isAvailable
            ? isSelected
              ? isCF
                ? 'bg-amber-50/95 border-amber-500 ring-2 ring-amber-400/40 shadow-xs cursor-pointer'
                : 'bg-purple-50/95 border-purple-500 ring-2 ring-purple-400/40 shadow-xs cursor-pointer'
              : isCF
              ? 'bg-white border-amber-200 hover:border-amber-300 hover:bg-amber-50/30 shadow-2xs cursor-pointer'
              : 'bg-white border-slate-200 hover:border-purple-300 hover:bg-purple-50/30 shadow-2xs cursor-pointer'
            : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
        } space-y-2.5`}
      >
        <div className="flex justify-between items-start gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {isAvailable ? (
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => {
                  e.stopPropagation();
                  toggleIslamicHoliday(entOrLt);
                }}
                onClick={(e) => e.stopPropagation()}
                className={`w-4 h-4 rounded mt-0.5 cursor-pointer shrink-0 ${
                  isCF
                    ? 'text-amber-600 focus:ring-amber-500'
                    : 'text-purple-600 focus:ring-purple-500'
                } ${isSelected ? (isCF ? 'ring-2 ring-amber-400/60' : 'ring-2 ring-purple-400/60') : ''}`}
                aria-label={`Select ${lt.leaveTypeName} (${key})`}
              />
            ) : (
              <input
                type="checkbox"
                disabled
                checked={false}
                className="w-4 h-4 rounded text-slate-300 border-slate-300 mt-0.5 cursor-not-allowed shrink-0 opacity-50"
                aria-label={`Select ${lt.leaveTypeName} (Disabled)`}
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-bold text-slate-900 text-xs block leading-tight truncate">
                  {lt.leaveTypeName}
                </span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider ${
                    isCF
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : 'bg-purple-50 text-purple-700 border border-purple-200'
                  }`}
                >
                  {isCF
                    ? `From ${ent?.sourceFinancialYearId || 'Prev FY'}`
                    : `Current FY ${ent?.financialYearId || targetFYId}`}
                </span>
              </div>
              <span className={`text-[10px] font-mono font-semibold block ${isCF ? 'text-amber-800' : 'text-purple-700'}`}>
                {lt.leaveCode || lt.leaveTypeId}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isSelected && (
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border flex items-center gap-0.5 ${
                  isCF
                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-purple-100 text-purple-800 border-purple-300'
                }`}
              >
                <CheckCircle2 className={`w-3 h-3 ${isCF ? 'text-amber-600' : 'text-purple-600'}`} />
                {assignedNumber}d
              </span>
            )}
          </div>
        </div>

        {/* Optional Gregorian Dates Pill */}
        {matchingEvent?.startDate && (
          <div className="p-1.5 rounded-lg text-[10px] font-mono flex items-center justify-between bg-purple-50/70 border border-purple-200/60 text-purple-900">
            <span className="text-[9px] text-purple-700 uppercase font-sans font-semibold">Gregorian Dates:</span>
            <span className="font-bold">
              {matchingEvent.startDate} {matchingEvent.endDate && matchingEvent.endDate !== matchingEvent.startDate ? `→ ${matchingEvent.endDate}` : ''}
            </span>
          </div>
        )}

        {/* Service Warning Feedback */}
        {hasEnteredValue && isServiceIneligible && (
          <div className="p-2.5 bg-rose-100/90 border border-rose-300 rounded-xl text-[11px] text-rose-900 space-y-1">
            <div className="flex items-center gap-1 font-bold text-rose-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
              <span>Service Requirement Not Met</span>
            </div>
            <div className="leading-tight text-[11px] space-y-0.5">
              <div>Leave Type: <strong>{lt.leaveTypeName}</strong></div>
              <div>Required Minimum Service: <strong>{serviceEligibility.requiredDays} Days</strong></div>
              <div>Employee Current Service: <strong>{serviceEligibility.currentServiceDays} Day{serviceEligibility.currentServiceDays === 1 ? '' : 's'}</strong></div>
            </div>
          </div>
        )}

        {/* Balance Information (Strict Order: 1. Already Used, 2. Available Balance, 3. Currently Assigned) */}
        <div
          className={`p-2.5 rounded-xl border space-y-1.5 text-xs transition-colors ${
            isSelected
              ? isCF
                ? 'bg-amber-50/50 border-amber-200'
                : 'bg-purple-50/50 border-purple-200'
              : 'bg-slate-50/80 border-slate-200'
          }`}
        >
          {/* 1. Already Used */}
          <div className="flex justify-between items-center text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Already Used</span>
            <span className="font-mono font-semibold tabular-nums text-xs text-slate-700 shrink-0">
              {!selectedEmployee ? '—' : `${usedDays}d`}
            </span>
          </div>

          {/* 2. Available Balance */}
          <div className="flex justify-between items-center text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Available Balance</span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                isUnlimited
                  ? 'text-emerald-700'
                  : !selectedEmployee
                  ? 'text-slate-400'
                  : remaining > 0
                  ? (isCF ? 'text-amber-800' : 'text-purple-800')
                  : 'text-slate-400'
              }`}
            >
              {!selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remaining}d`}
            </span>
          </div>

          {/* 3. Currently Assigned */}
          <div className="flex justify-between items-center text-slate-600">
            <span className="text-slate-600 font-medium text-[11px]">Currently Assigned</span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                assignedNumber > 0 ? (isCF ? 'text-amber-700' : 'text-purple-700') : 'text-slate-500'
              }`}
            >
              {!selectedEmployee ? '—' : `${assignedNumber}d`}
            </span>
          </div>
        </div>

        {/* Assignment Controls Area with Remaining Balance Prominently Positioned Directly Above Quantity Input Textbox */}
        <div onClick={(e) => e.stopPropagation()} className="pt-2 border-t border-slate-200/80 space-y-2">
          {/* 4. Remaining Balance - Displayed Prominently Immediately ABOVE the Assign Quantity Input Textbox */}
          <div
            className={`p-2.5 rounded-xl border flex items-center justify-between transition-colors ${
              isUnlimited
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : !selectedEmployee
                ? 'bg-slate-100 border-slate-200 text-slate-500'
                : Number(remainingAfterAlloc) > 0
                ? 'bg-emerald-50 border-emerald-300 ring-1 ring-emerald-400/30 text-emerald-950 shadow-2xs'
                : 'bg-slate-100 border-slate-200 text-slate-600'
            }`}
          >
            <div className="min-w-0 pr-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900 block">
                Remaining Balance
              </span>
              <span className="text-[10px] text-slate-500 block leading-tight">
                After proposed assignment
              </span>
            </div>
            <div className="shrink-0 text-right">
              <span
                className={`font-mono text-sm sm:text-base font-extrabold tabular-nums ${
                  isUnlimited
                    ? 'text-emerald-700'
                    : !selectedEmployee
                    ? 'text-slate-400'
                    : Number(remainingAfterAlloc) > 0
                    ? 'text-emerald-700'
                    : 'text-slate-500'
                }`}
              >
                {!selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remainingAfterAlloc}d`}
              </span>
            </div>
          </div>

          {/* 5. Assign: Quantity Input Textbox & Clear Action */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
            <input
              type="text"
              inputMode="numeric"
              value={currentAlloc}
              placeholder="0"
              disabled={!selectedEmployee || (!isUnlimited && remaining <= 0) || isServiceIneligible || isEmpIslamicIneligible}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, '');
                let cleaned = raw;
                if (raw.length > 1 && raw.startsWith('0')) {
                  cleaned = raw.replace(/^0+/, '');
                }
                setEditingAllocatedDays({ ...editingAllocatedDays, [key]: cleaned });

                const parsed = parseInt(cleaned, 10) || 0;
                const maxVal = isUnlimited ? 365 : remaining;
                const clamped = Math.min(maxVal, parsed);
                setAllocatedDays({ ...allocatedDays, [key]: clamped });
              }}
              onBlur={() => {
                setEditingAllocatedDays((prev) => {
                  const copy = { ...prev };
                  delete copy[key];
                  return copy;
                });
                if (allocatedDays[key] === undefined) {
                  setAllocatedDays({ ...allocatedDays, [key]: 0 });
                }
              }}
              className={`flex-1 min-w-0 px-2.5 py-1.5 bg-white border rounded-lg text-xs text-right font-mono font-bold focus:outline-none focus:ring-2 disabled:opacity-40 disabled:bg-slate-100 ${
                hasEnteredValue && isServiceIneligible
                  ? 'border-rose-400 text-rose-700 focus:ring-rose-500/20 focus:border-rose-500'
                  : isCF
                  ? 'border-slate-300 text-amber-700 focus:ring-amber-500/20 focus:border-amber-500'
                  : 'border-slate-300 text-purple-700 focus:ring-purple-500/20 focus:border-purple-500'
              }`}
              aria-label={`Assigned days for ${lt.leaveTypeName}`}
            />
            {selectedEmployee && !isServiceIneligible && !isEmpIslamicIneligible && (assignedNumber > 0 || Boolean(editingAllocatedDays[key])) && (
              <button
                type="button"
                onClick={() => {
                  setAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[key];
                    return copy;
                  });
                  setEditingAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[key];
                    return copy;
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer shrink-0"
                title="Clear allocation"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Wizard Progress Indicator */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {stepItems.map((step) => {
            const isCompleted = currentStep > step.num;
            const isCurrent = currentStep === step.num;

            return (
              <button
                key={step.num}
                type="button"
                onClick={() => {
                  // Only allow jumping back to previous completed steps or validated progression
                  if (step.num < currentStep) {
                    setCurrentStep(step.num);
                  }
                }}
                disabled={step.num > currentStep}
                className={`p-2 rounded-xl text-left transition flex items-center gap-2 ${
                  isCurrent
                    ? 'bg-blue-600 text-white shadow-xs font-semibold'
                    : isCompleted
                    ? 'bg-blue-50 text-blue-900 border border-blue-200 hover:bg-blue-100 cursor-pointer'
                    : 'bg-slate-50 text-slate-400 border border-slate-200/60 cursor-not-allowed opacity-60'
                }`}
              >
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                    isCurrent
                      ? 'bg-white/20 text-white'
                      : isCompleted
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="w-3.5 h-3.5" /> : step.num}
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] truncate block leading-tight">{step.label}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Error / Warning Alert Banner */}
      {stepError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1 font-semibold">{stepError}</div>
        </div>
      )}

      {policyWarning && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>Policy Warning Notice</span>
          </div>
          <p>{policyWarning}</p>
          <div className="flex items-center gap-2 pt-2">
            <label className="flex items-center gap-2 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={warningConfirmed}
                onChange={(e) => setWarningConfirmed(e.target.checked)}
                className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
              />
              <span>I acknowledge and confirm this exception leave request.</span>
            </label>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1: EMPLOYEE & BASIC LEAVE INFORMATION */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="border-b border-slate-200 pb-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <User className="w-4 h-4 text-blue-600" />
              Step 1 — Employee & Basic Leave Information
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Select the employee and specify starting dates and authorization parameters.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Employee Selection */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Search & Select Employee <span className="text-rose-500">*</span>
                </label>
                <div ref={searchContainerRef} className="relative">
                  <div className="relative">
                    <input
                      ref={searchInputRef}
                      type="text"
                      data-search-box="true"
                      value={empSearchFilter}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEmpSearchFilter(val);
                        if (
                          selectedEmployee &&
                          val !== `${selectedEmployee.employeeName} (${selectedEmployee.employeeId})`
                        ) {
                          setSelectedEmpId('');
                          setSelectedEmployee(null);
                        }
                        if (val.trim().length > 0) {
                          setIsSuggestionsOpen(true);
                        } else {
                          setIsSuggestionsOpen(false);
                        }
                        setHighlightedIndex(-1);
                      }}
                      onFocus={() => {
                        if (empSearchFilter.trim().length > 0 && !selectedEmployee) {
                          setIsSuggestionsOpen(true);
                        }
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Type employee name or ID..."
                      aria-label="Search and select employee"
                      aria-autocomplete="list"
                      aria-expanded={isSuggestionsOpen}
                      className="w-full pl-3.5 pr-9 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs"
                    />
                    {empSearchFilter && (
                      <button
                        type="button"
                        onClick={handleClearEmployee}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                        title="Clear employee search"
                        aria-label="Clear employee search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Autocomplete Dropdown Panel directly beneath the textbox */}
                  {isSuggestionsOpen && empSearchFilter.trim().length > 0 && (
                    <div
                      role="listbox"
                      aria-label="Matching employees"
                      className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-60 overflow-y-auto"
                    >
                      {matchingEmployees.length === 0 ? (
                        <div className="p-3.5 text-center text-xs text-slate-500">
                          No matching employees found
                        </div>
                      ) : (
                        <ul ref={suggestionListRef} className="divide-y divide-slate-100 py-1">
                          {matchingEmployees.map((emp, idx) => {
                            const isHighlighted = idx === highlightedIndex;
                            const isCurrentlySelected = emp.employeeId === selectedEmpId;
                            return (
                              <li
                                key={emp.employeeId}
                                role="option"
                                aria-selected={isCurrentlySelected}
                                onClick={() => handleSelectEmployee(emp)}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                className={`px-3.5 py-2.5 cursor-pointer transition flex items-center justify-between gap-2.5 text-xs ${
                                  isHighlighted
                                    ? 'bg-blue-50 text-blue-900'
                                    : isCurrentlySelected
                                    ? 'bg-blue-50/60 text-slate-900'
                                    : 'hover:bg-slate-50 text-slate-900'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-slate-900 truncate">
                                      {emp.employeeName}
                                    </span>
                                    <span className="font-mono text-[11px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                      {emp.employeeId}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                                    {emp.farm && (
                                      <span className="truncate">
                                        Farm: <span className="font-medium text-slate-700">{emp.farm}</span>
                                      </span>
                                    )}
                                    {emp.designation && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300">·</span>
                                        <span className="truncate font-medium text-slate-700">
                                          {emp.designation}
                                        </span>
                                      </>
                                    )}
                                    {emp.employeeStatus && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300">·</span>
                                        <span
                                          className={`font-medium ${
                                            emp.employeeStatus === 'Present/Active'
                                              ? 'text-emerald-700'
                                              : 'text-amber-700'
                                          }`}
                                        >
                                          {emp.employeeStatus}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {isCurrentlySelected && (
                                  <Check className="w-4 h-4 text-blue-600 shrink-0" />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Selected Employee Card */}
              {selectedEmployee ? (
                <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-blue-900 text-sm truncate">{selectedEmployee.employeeName}</span>
                      <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded-md border border-blue-200 shrink-0">
                        {selectedEmployee.employeeId}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearEmployee}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-medium hover:underline cursor-pointer shrink-0 ml-2"
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-blue-200/60 text-slate-700">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Assigned Farm:</span>
                      <strong className="text-slate-900">{selectedEmployee.farm}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Designation:</span>
                      <strong className="text-slate-900">{selectedEmployee.designation}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Duty Status:</span>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          selectedEmployee.employeeStatus === 'Present/Active'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {selectedEmployee.employeeStatus}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Joining Date:</span>
                      <span className="font-mono">{selectedEmployee.joiningDate || '—'}</span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-blue-200/40 flex items-center justify-between">
                      <span className="text-slate-500 text-[10px]">Total Service Tenure:</span>
                      <span className="font-mono font-semibold text-blue-900">
                        {calculateEmployeeServiceDays(selectedEmployee.joiningDate)} Days{' '}
                        <span className="text-[10px] text-slate-500 font-normal">
                          ({calculateTotalService(selectedEmployee.joiningDate)})
                        </span>
                      </span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-blue-200/40 flex items-center justify-between">
                      <span className="text-slate-500 text-[10px]">Quota Setup ({getFinancialYearFromDate(leaveStartDate)}):</span>
                      {employeeQuotaSetup ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 text-[10px] bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          Configured ({employeeQuotaSetup.totalEntitlementDays} Total Days)
                        </span>
                      ) : quotaSetupChecked ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-800 text-[10px] bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                          <AlertTriangle className="w-3 h-3 text-amber-600" />
                          Pending Setup in Quota Management
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[10px]">Checking quota...</span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-center text-xs text-slate-400">
                  Search and select an employee above to load live quota balances.
                </div>
              )}
            </div>

            {/* Leave Parameters */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date of Return From Last Leave
                </label>
                <input
                  type="text"
                  value={lastReturnFromLastLeaveDate ? formatDateToDDMonYYYY(lastReturnFromLastLeaveDate) : ''}
                  readOnly
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-500 cursor-not-allowed"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Leave Start Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  value={leaveStartDate}
                  onChange={(e) => setLeaveStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Reason, destination address or emergency contact..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 2: CARD LEAVES */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600" />
                Step 2 — Card Leaves
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Annual (AL), Casual (CL), Sick (SL), Leave Without Pay (LWP), and other card categories.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {calculateSubtotal(cardLeaves)} Days
            </div>
          </div>

          {cardLeaves.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center italic">No Leave Types configured under Card category.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-4 gap-4 p-4 bg-slate-50/70 border border-slate-200/80 rounded-2xl">
              {cardLeaves.map(renderLeaveTypeCard)}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: MONTHLY OFF */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Step 3 — Monthly Off Leaves
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Two-Pool separation: Carry Forward Monthly Off Pool at the top and Current Financial Year Monthly Off Pool below.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || calculateSubtotal(monthlyLeaves)} Days
            </div>
          </div>

          {/* Unified System-Managed Monthly Off Card with Two-Pool Separation */}
          <div className="p-4 bg-gradient-to-br from-blue-50/80 via-white to-indigo-50/50 border-2 border-blue-200 rounded-2xl space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-blue-200/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-600 text-white rounded-xl shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900">Monthly Off</h4>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
                      Two-Pool Architecture
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                      LT-MO
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Auto-Earned: 1 day/eligible month • Rollover in FY ({getFinancialYearFromDate(leaveStartDate)}) • Independent Pool Selection
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <div className="px-3 py-1.5 bg-white border border-blue-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Earned</span>
                  <strong className="text-slate-800 font-bold">{monthlyOffSchedule?.totalEarned || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-emerald-600 block uppercase tracking-wider font-sans">Available</span>
                  <strong className="text-emerald-700 font-bold">{monthlyOffSchedule?.totalAvailable || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Consumed</span>
                  <strong className="text-slate-700 font-bold">{monthlyOffSchedule?.totalConsumed || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-blue-600 text-white rounded-xl font-mono text-center shadow-xs">
                  <span className="text-[10px] text-blue-100 block uppercase tracking-wider font-sans">Selected</span>
                  <strong className="font-bold">{selectedMonthlyOffTokens.length}d</strong>
                </div>
              </div>
            </div>

            {/* Monthly Entitlement Pools: CARRY FORWARD MONTHLY OFF POOL vs CURRENT FINANCIAL YEAR MONTHLY OFF POOL */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                Select Entitlement Month(s) from Both Pools:
              </span>

              {!selectedEmployee ? (
                <p className="text-xs text-slate-400 py-3 text-center italic">
                  Please select an employee in Step 1 to calculate the Monthly Off schedule.
                </p>
              ) : (
                (() => {
                  const cfTokens = (monthlyOffSchedule?.tokens || []).filter((tok) => tok.isCarriedForward);
                  const currentFyTokens = (monthlyOffSchedule?.tokens || []).filter((tok) => !tok.isCarriedForward);

                  const renderMonthlyOffCard = (tokInfo: MonthlyOffTokenInfo) => {
                    const isSelected = selectedMonthlyOffTokens.includes(tokInfo.token);
                    const isAvailable = tokInfo.state === 'EARNED_AVAILABLE' || tokInfo.state === 'CARRIED_FORWARD';
                    const isConsumed = tokInfo.state === 'CONSUMED';
                    const isCF = tokInfo.isCarriedForward;

                    return (
                      <div
                        key={tokInfo.token}
                        onClick={() => {
                          if (isAvailable) toggleMonthlyOffToken(tokInfo.token);
                        }}
                        className={`p-3 rounded-xl border text-xs transition relative select-none ${
                          isAvailable
                            ? isSelected
                              ? isCF
                                ? 'bg-amber-600 text-white border-amber-600 shadow-xs cursor-pointer ring-2 ring-amber-400/40'
                                : 'bg-blue-600 text-white border-blue-600 shadow-xs cursor-pointer ring-2 ring-blue-400/40'
                              : isCF
                              ? 'bg-white hover:bg-amber-50/60 border-amber-200 text-slate-800 cursor-pointer'
                              : 'bg-white hover:bg-blue-50/60 border-blue-200 text-slate-800 cursor-pointer'
                            : isConsumed
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                            : 'bg-amber-50/50 border-amber-200 text-slate-400 cursor-not-allowed opacity-70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1">
                          <div className="min-w-0 flex-1">
                            <span
                              className={`font-bold block text-xs leading-tight truncate ${
                                isSelected ? 'text-white' : 'text-slate-900'
                              }`}
                              title={tokInfo.monthName}
                            >
                              {tokInfo.monthName}
                            </span>
                            <span
                              className={`text-[10px] font-mono block truncate ${
                                isSelected
                                  ? isCF
                                    ? 'text-amber-100'
                                    : 'text-blue-100'
                                  : 'text-slate-400'
                              }`}
                              title={tokInfo.token}
                            >
                              {tokInfo.token}
                            </span>
                            {isCF && (
                              <span
                                className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider ${
                                  isSelected
                                    ? 'bg-amber-800 text-amber-100 border border-amber-400'
                                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                                }`}
                              >
                                From {tokInfo.sourceFinancialYearId || 'Prev FY'}
                              </span>
                            )}
                          </div>

                          {isAvailable && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                e.stopPropagation();
                                toggleMonthlyOffToken(tokInfo.token);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className={`w-4 h-4 rounded mt-0.5 cursor-pointer shrink-0 ${
                                isCF
                                  ? 'text-amber-600 focus:ring-amber-500'
                                  : 'text-blue-600 focus:ring-blue-500'
                              } ${isSelected ? 'ring-2 ring-white/60' : ''}`}
                              aria-label={`Select ${tokInfo.monthName} (${tokInfo.token})`}
                            />
                          )}
                        </div>

                        <div className="mt-2 pt-1.5 border-t border-slate-200/50 text-[10px]">
                          {isAvailable ? (
                            <span
                              className={`font-semibold inline-flex items-center gap-1 ${
                                isSelected
                                  ? 'text-white'
                                  : isCF
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {isSelected
                                ? isCF
                                  ? 'Selected (1 Day CF)'
                                  : 'Selected (1 Day)'
                                : isCF
                                ? 'Available (1 Day CF)'
                                : 'Available (1 Day)'}
                            </span>
                          ) : isConsumed ? (
                            <span className="text-slate-500 block truncate" title={`Consumed in ${tokInfo.consumedInLeaveId || 'Leave'}`}>
                              Consumed ({tokInfo.consumedInLeaveId?.slice(0, 10) || 'Used'})
                            </span>
                          ) : (
                            <span
                              className="text-amber-800 block truncate font-medium"
                              title={tokInfo.lockReason || 'Locked month'}
                            >
                              {tokInfo.isFuture ? 'Future (Locked)' : 'Tenure Locked'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div className="space-y-5">
                      {/* CARRY FORWARD MONTHLY OFF POOL (Top Section) */}
                      <div className="space-y-2.5 p-3.5 rounded-2xl bg-amber-50/40 border border-amber-200/80">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <RotateCcw className="w-4 h-4 text-amber-700" />
                            <h5 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                              CARRY FORWARD MONTHLY OFF POOL ({cfTokens.length})
                            </h5>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                              Previous FY Pool
                            </span>
                          </div>
                          <span className="text-[11px] text-amber-800 font-mono font-semibold">
                            Available: {cfTokens.filter((t) => t.state === 'EARNED_AVAILABLE' || t.state === 'CARRIED_FORWARD').length}d
                          </span>
                        </div>
                        <p className="text-[11px] text-amber-800/80">
                          Monthly Off entitlements carried forward from prior financial years. Each entry uses its own balance independently from current-year entitlements.
                        </p>

                        {cfTokens.length === 0 ? (
                          <div className="p-3 bg-white/70 border border-dashed border-amber-200 rounded-xl text-center text-xs text-amber-800/70 italic">
                            No eligible carried-forward Monthly Off entitlements for this employee in {targetFYId}.
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-1">
                            {cfTokens.map(renderMonthlyOffCard)}
                          </div>
                        )}
                      </div>

                      {/* CURRENT FINANCIAL YEAR MONTHLY OFF POOL (Bottom Section) */}
                      <div className="space-y-2.5 p-3.5 rounded-2xl bg-blue-50/40 border border-blue-200/80">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-blue-700" />
                            <h5 className="text-xs font-bold text-blue-950 uppercase tracking-wider">
                              CURRENT FINANCIAL YEAR MONTHLY OFF POOL ({targetFYId}) ({currentFyTokens.length})
                            </h5>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
                              Current FY
                            </span>
                          </div>
                          <span className="text-[11px] text-blue-800 font-mono font-semibold">
                            Available: {currentFyTokens.filter((t) => t.state === 'EARNED_AVAILABLE').length}d
                          </span>
                        </div>
                        <p className="text-[11px] text-blue-800/80">
                          Authoritative monthly off schedule for the active financial year {targetFYId}. 1 day per eligible month.
                        </p>

                        {currentFyTokens.length === 0 ? (
                          <div className="p-3 bg-white/70 border border-dashed border-blue-200 rounded-xl text-center text-xs text-blue-800/70 italic">
                            No active current-year Monthly Off entitlements configured for {targetFYId}.
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-1">
                            {currentFyTokens.map(renderMonthlyOffCard)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 4: GAZETTED HOLIDAYS */}
      {/* ========================================================================= */}
      {currentStep === 4 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-600" />
                Step 4 — Gazetted Public Holidays
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Annual system-entitlement-driven Gazetted public holidays ({getFinancialYearFromDate(leaveStartDate)}). Future holidays remain locked until the holiday date is reached.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {calculateSubtotal(gazettedLeaves)} Days
            </div>
          </div>

          {/* Unified System-Managed Gazetted Holidays Card */}
          <div className="p-4 bg-gradient-to-br from-indigo-50/80 via-white to-purple-50/50 border-2 border-indigo-200 rounded-2xl space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-200/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900">Annual Gazetted Entitlements</h4>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-300">
                      System Managed
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    1 Day per Eligible Holiday Event • Tenure-validated • No advance consumption for future dates
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <div className="px-3 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Earned</span>
                  <strong className="text-slate-800 font-bold">{gazettedSchedule?.totalEarned || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-emerald-600 block uppercase tracking-wider font-sans">Available</span>
                  <strong className="text-emerald-700 font-bold">{gazettedSchedule?.totalAvailable || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Consumed</span>
                  <strong className="text-slate-700 font-bold">{gazettedSchedule?.totalConsumed || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-indigo-600 text-white rounded-xl font-mono text-center shadow-xs">
                  <span className="text-[10px] text-indigo-100 block uppercase tracking-wider font-sans">Selected</span>
                  <strong className="font-bold">{selectedGazettedTokens.length}d</strong>
                </div>
              </div>
            </div>

            {/* Gazetted Entitlement Tokens Grid */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                Select Gazetted Holiday(s) to Consume:
              </span>

              {/* Gazetted Entitlement Pools: Carried-Forward Pool vs Current Financial Year Pool */}
              {!selectedEmployee ? (
                <p className="text-xs text-slate-400 py-3 text-center italic">
                  Please select an employee in Step 1 to calculate Gazetted holiday entitlements.
                </p>
              ) : !gazettedSchedule || gazettedSchedule.entitlements.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center italic">
                  No Gazetted Leave Types configured in system.
                </p>
              ) : (
                (() => {
                  const cfEntitlements = gazettedSchedule.entitlements.filter((e) => e.isCarriedForward);
                  const currentFyEntitlements = gazettedSchedule.entitlements.filter((e) => !e.isCarriedForward);

                  const renderGazettedCard = (ent: GazettedEntitlementInfo) => {
                    const isSelected = selectedGazettedTokens.includes(ent.token);
                    const isAvailable = ent.state === 'EARNED_AVAILABLE' || ent.state === 'CARRIED_FORWARD';
                    const isConsumed = ent.state === 'CONSUMED';
                    const lt = gazettedLeaves.find((l) => l.leaveTypeId === ent.leaveTypeId);

                    return (
                      <div
                        key={ent.token}
                        onClick={() => {
                          if (isAvailable && lt) toggleGazettedHoliday(lt, ent);
                        }}
                        className={`p-3.5 rounded-2xl border text-xs transition relative select-none ${
                          isAvailable
                            ? isSelected
                              ? ent.isCarriedForward
                                ? 'bg-amber-600 text-white border-amber-600 shadow-xs cursor-pointer ring-2 ring-amber-400/40'
                                : 'bg-indigo-600 text-white border-indigo-600 shadow-xs cursor-pointer ring-2 ring-indigo-400/40'
                              : ent.isCarriedForward
                              ? 'bg-white hover:bg-amber-50/60 border-amber-200 text-slate-800 cursor-pointer'
                              : 'bg-white hover:bg-indigo-50/60 border-indigo-200 text-slate-800 cursor-pointer'
                            : isConsumed
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                            : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`font-bold block text-xs leading-tight truncate ${
                                  isSelected ? 'text-white' : 'text-slate-900'
                                }`}
                                title={`${ent.leaveTypeName} (${ent.token})`}
                              >
                                {ent.leaveTypeName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                  ent.isCarriedForward
                                    ? isSelected
                                      ? 'bg-amber-800 text-amber-100 border border-amber-400'
                                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                                    : isSelected
                                    ? 'bg-indigo-800/80 text-indigo-100 border border-indigo-400'
                                    : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                }`}
                              >
                                {ent.isCarriedForward
                                  ? `Carried Forward from ${ent.sourceFinancialYearId || 'Prev FY'}`
                                  : `Current FY ${ent.financialYearId}`}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-1 text-[10px]">
                              <span className={isSelected ? 'text-white/80' : 'text-slate-500'}>
                                Date: <strong className="font-mono">{formatDate(ent.eventDate)}</strong>
                              </span>
                              <span className={`font-mono text-[9px] ${isSelected ? 'text-white/70' : 'text-slate-400'}`}>
                                ({ent.token})
                              </span>
                            </div>
                          </div>

                          {isAvailable && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => {
                                e.stopPropagation();
                                if (lt) toggleGazettedHoliday(lt, ent);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              className={`w-4 h-4 rounded focus:ring-2 mt-0.5 shrink-0 cursor-pointer ${
                                ent.isCarriedForward ? 'text-amber-600 focus:ring-amber-500' : 'text-indigo-600 focus:ring-indigo-500'
                              }`}
                              aria-label={`Select ${ent.leaveTypeName} (${ent.token})`}
                            />
                          )}
                          {!isAvailable && ent.isFuture && (
                            <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                          )}
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-200/50 text-[10px]">
                          {isAvailable ? (
                            <span
                              className={`font-semibold inline-flex items-center gap-1 ${
                                isSelected ? 'text-white' : 'text-emerald-700'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {isSelected
                                ? ent.isCarriedForward ? 'Selected — Carried Forward (1 Day)' : 'Selected — Current FY (1 Day)'
                                : ent.isCarriedForward ? 'Available — Carried Forward (1 Day)' : 'Available — Current FY (1 Day)'}
                            </span>
                          ) : isConsumed ? (
                            <span
                              className="text-slate-500 block truncate"
                              title={`Consumed in ${ent.consumedInLeaveId || 'Leave'}`}
                            >
                              Consumed ({ent.consumedInLeaveId?.slice(0, 10) || 'Used'})
                            </span>
                          ) : (
                            <span
                              className="text-amber-800 block truncate font-medium"
                              title={ent.lockReason || 'Holiday Locked'}
                            >
                              {ent.isFuture ? 'Future (Locked)' : (ent.lockReason || 'Tenure Ineligible')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div className="space-y-5">
                      {/* Pool 1: Carried-Forward Entitlements Pool */}
                      <div className="space-y-2.5 p-3.5 rounded-2xl bg-amber-50/40 border border-amber-200/80">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <RotateCcw className="w-4 h-4 text-amber-700" />
                            <h5 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                              Pool 1: Carried-Forward Entitlements ({cfEntitlements.length})
                            </h5>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                              Previous FY Pool
                            </span>
                          </div>
                          <span className="text-[11px] text-amber-800 font-mono font-semibold">
                            Available: {cfEntitlements.filter((e) => e.state === 'CARRIED_FORWARD' || e.state === 'EARNED_AVAILABLE').length}d
                          </span>
                        </div>
                        <p className="text-[11px] text-amber-800/80">
                          Holidays carried forward from prior financial years. These can be selected and consumed independently from current-year entitlements.
                        </p>

                        {cfEntitlements.length === 0 ? (
                          <div className="p-3 bg-white/70 border border-dashed border-amber-200 rounded-xl text-center text-xs text-amber-800/70 italic">
                            No carried-forward Gazetted holiday entitlements for this employee in {targetFYId}.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 pt-1">
                            {cfEntitlements.map(renderGazettedCard)}
                          </div>
                        )}
                      </div>

                      {/* Pool 2: Current Financial Year Entitlements Pool */}
                      <div className="space-y-2.5 p-3.5 rounded-2xl bg-indigo-50/40 border border-indigo-200/80">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-indigo-700" />
                            <h5 className="text-xs font-bold text-indigo-950 uppercase tracking-wider">
                              Pool 2: Current Financial Year Entitlements ({targetFYId}) ({currentFyEntitlements.length})
                            </h5>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-300">
                              Current FY
                            </span>
                          </div>
                          <span className="text-[11px] text-indigo-800 font-mono font-semibold">
                            Available: {currentFyEntitlements.filter((e) => e.state === 'EARNED_AVAILABLE').length}d
                          </span>
                        </div>
                        <p className="text-[11px] text-indigo-800/80">
                          Official Gazetted public holidays for the active financial year {targetFYId}. 1 day per eligible event.
                        </p>

                        {currentFyEntitlements.length === 0 ? (
                          <div className="p-3 bg-white/70 border border-dashed border-indigo-200 rounded-xl text-center text-xs text-indigo-800/70 italic">
                            No active current-year Gazetted holiday entitlements configured for {targetFYId}.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 pt-1">
                            {currentFyEntitlements.map(renderGazettedCard)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 5: ISLAMIC HOLIDAYS */}
      {/* ========================================================================= */}
      {currentStep === 5 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-600" />
                Step 5 — Islamic Holidays
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Religious festival leave types configured in Leave Type Management for FY {targetFYId}.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-purple-700 bg-purple-50 px-3 py-1 rounded-xl border border-purple-200">
              Subtotal: {calculateSubtotal(eidLeaves)} Days
            </div>
          </div>

          {/* Employee Ineligibility Notice */}
          {selectedEmployee && (selectedEmployee as any)?.islamicEligible === false && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2.5 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Employee <strong>{selectedEmployee.employeeName}</strong> is configured as <strong>Not Eligible</strong> for Islamic Holidays in Employee Leave Setup. Selection is disabled.
              </span>
            </div>
          )}

          {/* Islamic Holidays Entitlement Pools: Carried-Forward Pool vs Current Financial Year Pool */}
          {!selectedEmployee ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
              <p className="text-xs text-slate-400 italic">
                Please select an employee in Step 1 to view and allocate Islamic Holidays.
              </p>
            </div>
          ) : eidLeaves.length === 0 ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
              <p className="text-xs text-slate-400 italic">
                No active Islamic Leave Types configured in Leave Type Management.
              </p>
            </div>
          ) : (
            (() => {
              const cfEntitlements = islamicSchedule?.cfEntitlements || [];
              const currentFyEntitlements = islamicSchedule?.currentFyEntitlements || [];

              return (
                <div className="space-y-5">
                  {/* Previous Financial Year Carry Forward Section (Top Section) */}
                  <div className="space-y-2.5 p-3.5 rounded-2xl bg-amber-50/40 border border-amber-200/80">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <RotateCcw className="w-4 h-4 text-amber-700" />
                        <h5 className="text-xs font-bold text-amber-950 uppercase tracking-wider">
                          Previous Financial Year Carry Forward ({cfEntitlements.length})
                        </h5>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          Previous FY Carry Forward
                        </span>
                      </div>
                      <span className="text-[11px] text-amber-800 font-mono font-semibold">
                        Available: {cfEntitlements.reduce((sum, e) => sum + e.remainingDays, 0)}d
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-800/80">
                      Islamic holidays carried forward from prior financial years. Each holiday uses its own balance independently from current-year entitlements.
                    </p>

                    {cfEntitlements.length === 0 ? (
                      <div className="p-3 bg-white/70 border border-dashed border-amber-200 rounded-xl text-center text-xs text-amber-800/70 italic">
                        No carried-forward Islamic Holiday entitlements for this employee in {targetFYId}.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
                        {cfEntitlements.map(renderIslamicLeaveCard)}
                      </div>
                    )}
                  </div>

                  {/* Current Financial Year Islamic Holidays Section (Bottom Section) */}
                  <div className="space-y-2.5 p-3.5 rounded-2xl bg-purple-50/40 border border-purple-200/80">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-purple-700" />
                        <h5 className="text-xs font-bold text-purple-950 uppercase tracking-wider">
                          Current Financial Year Islamic Holidays ({targetFYId}) ({currentFyEntitlements.length})
                        </h5>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300">
                          Current FY
                        </span>
                      </div>
                      <span className="text-[11px] text-purple-800 font-mono font-semibold">
                        Available: {currentFyEntitlements.filter((e) => e.state === 'EARNED_AVAILABLE').reduce((sum, e) => sum + (e.isUnlimited ? 0 : e.remainingDays), 0)}d
                      </span>
                    </div>
                    <p className="text-[11px] text-purple-800/80">
                      Configured Islamic festival leave types for the active financial year {targetFYId}.
                    </p>

                    {currentFyEntitlements.length === 0 ? (
                      <div className="p-3 bg-white/70 border border-dashed border-purple-200 rounded-xl text-center text-xs text-purple-800/70 italic">
                        No active current-year Islamic Holiday entitlements configured for {targetFYId}.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
                        {currentFyEntitlements.map(renderIslamicLeaveCard)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 6: LEAVE PASS — FINAL REVIEW & CONFIRMATION */}
      {/* ========================================================================= */}
      {currentStep === 6 && (
        <div className="space-y-6">
          {/* Main Leave Pass Document Container */}
          <div className="bg-white border-2 border-slate-300 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6 relative overflow-hidden">
            {/* Watermark / Pass Badge Accent */}
            <div className="absolute -top-12 -right-12 w-48 h-48 bg-blue-500/5 rounded-full pointer-events-none blur-2xl" />

            {/* Official Pass Header */}
            <div className="border-b-2 border-slate-200 pb-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Ticket className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-extrabold text-slate-900 tracking-tight">LEAVE PASS</h3>
                    <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-bold uppercase rounded-md tracking-wider border border-blue-200">
                      Official Pass
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    K&N's Poultry Leave Management System • Final Authorization & Assignment Pass
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-right">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase font-mono">Financial Year</span>
                  <span className="text-xs font-mono font-extrabold text-blue-900">{targetFYId}</span>
                </div>
                <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl text-right">
                  <span className="text-[10px] text-emerald-600 block font-bold uppercase font-mono">Total Duration</span>
                  <span className="text-xs font-mono font-extrabold text-emerald-800">{totalAssignedDays} Days</span>
                </div>
              </div>
            </div>

            {/* 1. EMPLOYEE INFORMATION */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                <User className="w-3.5 h-3.5 text-blue-600" />
                <span>Employee Information</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50/90 border border-slate-200 rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Employee ID</span>
                  <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block">{selectedEmployee?.employeeId || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Employee Name</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">{selectedEmployee?.employeeName || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Farm</span>
                  <span className="font-semibold text-slate-800 mt-0.5 block">{selectedEmployee?.farm || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Designation</span>
                  <span className="font-semibold text-slate-800 mt-0.5 block">{selectedEmployee?.designation || '—'}</span>
                </div>
              </div>
            </div>

            {/* 2. LEAVE DETAILS */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                <Calendar className="w-3.5 h-3.5 text-blue-600" />
                <span>Leave Details</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-blue-50/40 border border-blue-200/80 rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Financial Year</span>
                  <span className="font-mono font-bold text-blue-900 mt-0.5 block">{targetFYId}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-blue-700 block tracking-wider">Leave Start Date</span>
                  <span className="font-mono font-bold text-blue-800 bg-blue-100/70 px-2 py-0.5 rounded-md border border-blue-200 mt-0.5 inline-block">
                    {formatDate(leaveStartDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-indigo-700 block tracking-wider">Leave End Date</span>
                  <span className="font-mono font-bold text-indigo-800 bg-indigo-100/70 px-2 py-0.5 rounded-md border border-indigo-200 mt-0.5 inline-block">
                    {formatDate(leaveEndDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-emerald-700 block tracking-wider">Expected Return Date</span>
                  <span className="font-mono font-bold text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded-md border border-emerald-200 mt-0.5 inline-block">
                    {formatDate(expectedReturnDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Number of Days</span>
                  <span className="font-mono font-bold text-emerald-700 text-sm mt-0.5 block">{totalAssignedDays} Day(s)</span>
                </div>
                {remarks && (
                  <div className="sm:col-span-2 lg:col-span-5 pt-2 border-t border-blue-200/60">
                    <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Remarks</span>
                    <span className="text-slate-700 italic mt-0.5 block">{remarks}</span>
                  </div>
                )}
              </div>
            </div>

            {/* 3. QUOTA / BALANCE INFORMATION */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                  <span>Quota & Balance Information</span>
                </div>
                <span className="text-[10px] text-slate-500 font-mono">
                  Authoritative Data: New Quota Management Architecture
                </span>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                      <tr>
                        <th className="px-4 py-3">Leave Type</th>
                        <th className="px-3 py-3">Category</th>
                        <th className="px-3 py-3 text-right">Assigned Entitlement</th>
                        <th className="px-3 py-3 text-right text-slate-600">Previously Used</th>
                        <th className="px-3 py-3 text-right text-slate-700">Available Balance Before</th>
                        <th className="px-3 py-3 text-right text-blue-700 font-bold">Requested Days</th>
                        <th className="px-4 py-3 text-right text-emerald-700 font-bold">Remaining Balance After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-sans">
                      {leavePassAllocations.map((item) => (
                        <tr key={item.ltId} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3 font-bold text-slate-900">
                            <div>{item.leaveTypeName}</div>
                            <span className="text-[10px] text-slate-400 font-mono font-normal">{item.leaveCode}</span>
                          </td>
                          <td className="px-3 py-3 text-slate-500 text-[11px]">{item.category}</td>
                          <td className="px-3 py-3 text-right font-mono text-slate-700">
                            {item.isUnlimited ? 'Unlimited' : `${item.assignedEntitlement}d`}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600">
                            {item.isUnlimited ? '—' : `${item.previouslyUsed}d`}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-800">
                            {item.isUnlimited ? (
                              <span className="text-emerald-700 font-bold">Unlimited</span>
                            ) : (
                              `${item.availableBefore}d`
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold text-blue-700 text-sm">
                            +{item.requestedDays}d
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 text-sm">
                            {item.isUnlimited ? (
                              <span className="text-emerald-700">Unlimited</span>
                            ) : (
                              `${item.remainingAfter}d`
                            )}
                          </td>
                        </tr>
                      ))}

                      {leavePassAllocations.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400 italic">
                            No leave days allocated. Please go back to Steps 2–5 to assign leave days.
                          </td>
                        </tr>
                      )}

                      {leavePassAllocations.length > 0 && (
                        <tr className="bg-slate-50/90 font-bold border-t-2 border-slate-200">
                          <td colSpan={5} className="px-4 py-3 text-slate-900 uppercase text-xs">
                            Total Requested Leave Days
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-base text-blue-700">
                            {totalAssignedDays} Days
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-emerald-700">—</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* 4. ADDITIONAL LEAVE SELECTIONS (If applicable) */}
            {(selectedMonthlyOffTokens.length > 0 ||
              selectedGazettedTokens.length > 0 ||
              calculateSubtotal(eidLeaves) > 0) && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                  Additional Leave Sections
                </span>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Monthly Off Selection */}
                  {selectedMonthlyOffTokens.length > 0 && (
                    <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-blue-950 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-blue-600" />
                          Monthly Off Selections
                        </span>
                        <span className="font-mono font-bold text-blue-700 px-2 py-0.5 bg-white rounded-md border border-blue-200 text-[10px]">
                          {selectedMonthlyOffTokens.length} Month(s)
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selectedMonthlyOffTokens.map((token) => {
                          const tokInfo = monthlyOffSchedule?.tokens.find((t) => t.token === token);
                          return (
                            <span
                              key={token}
                              className={`px-2 py-0.5 bg-white border rounded-md text-[11px] font-mono font-semibold ${
                                tokInfo?.isCarriedForward
                                  ? 'border-amber-300 text-amber-800'
                                  : 'border-blue-300 text-blue-800'
                              }`}
                            >
                              {tokInfo?.isCarriedForward
                                ? `${tokInfo.monthName} (CF from ${tokInfo.sourceFinancialYearId || 'Prev FY'})`
                                : getMonthTokenDisplayName(token)}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Gazetted Holiday Selection */}
                  {selectedGazettedTokens.length > 0 && (
                    <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-2xl space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />
                          Gazetted Holiday Selections
                        </span>
                        <span className="font-mono font-bold text-indigo-700 px-2 py-0.5 bg-white rounded-md border border-indigo-200 text-[10px]">
                          {selectedGazettedTokens.length} Day(s)
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selectedGazettedTokens.map((token) => {
                          const ent = gazettedSchedule?.entitlements.find((e) => e.token === token);
                          return (
                            <span
                              key={token}
                              className="px-2 py-0.5 bg-white border border-indigo-300 rounded-md text-[11px] font-medium text-indigo-800"
                            >
                              {ent?.leaveTypeName || token} — {ent?.isCarriedForward ? `Carried Forward (${ent.sourceFinancialYearId})` : `Current FY (${ent?.financialYearId})`} {ent?.eventDate ? `(${formatDate(ent.eventDate)})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Islamic Holiday Selection */}
                  {calculateSubtotal(eidLeaves) > 0 && (
                    <div className="p-3.5 bg-purple-50/60 border border-purple-200 rounded-2xl space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-purple-950 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                          Islamic Holiday Selections
                        </span>
                        <span className="font-mono font-bold text-purple-700 px-2 py-0.5 bg-white rounded-md border border-purple-200 text-[10px]">
                          {calculateSubtotal(eidLeaves)} Day(s)
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {leavePassAllocations
                          .filter((alloc) => alloc.category === 'Islamic Holidays' || alloc.category === 'Eid Leaves' || alloc.ltId.includes('ISL') || alloc.ltId.includes('EID'))
                          .map((alloc) => {
                            const isCF = alloc.isCarriedForward;
                            const ev = !isCF ? (islamicHolidayEvents || []).find(
                              (e) =>
                                e.eventId === alloc.ltId ||
                                (alloc.leaveCode && e.holidayKey === alloc.leaveCode.toUpperCase()) ||
                                (alloc.ltId && alloc.ltId.toUpperCase().includes(e.holidayKey?.toUpperCase() || '___')) ||
                                (e.eventName && e.eventName.toLowerCase().includes(alloc.leaveTypeName.toLowerCase()))
                            ) : null;
                            return (
                              <span
                                key={alloc.ltId}
                                className={`px-2 py-0.5 bg-white border rounded-md text-[11px] font-medium ${
                                  isCF
                                    ? 'border-amber-300 text-amber-800'
                                    : 'border-purple-300 text-purple-800'
                                }`}
                              >
                                {alloc.leaveTypeName}: +{alloc.requestedDays}d {isCF ? `(Carried Forward from ${alloc.sourceFinancialYearId})` : ev?.startDate ? `(${ev.startDate})` : ''}
                              </span>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. FINAL VALIDATION STATUS */}
            <div className="pt-2 border-t border-slate-200">
              {leavePassValidation.valid ? (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-start gap-3 text-xs text-emerald-800">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold block text-emerald-900 text-sm">
                      Leave Pass Validated & Approved for Assignment
                    </span>
                    <p className="text-[11px] text-emerald-700">
                      Authoritative checks confirmed: Employee entitlement exists, available balances are sufficient,
                      maximum request limits respected, service tenure requirement met, and no conflicting active records found.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-rose-50 border border-rose-300 rounded-2xl flex items-start gap-3 text-xs text-rose-800">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold block text-rose-900 text-sm">
                      Validation Block: Cannot Proceed With Assignment
                    </span>
                    <p className="text-[11px] text-rose-700">
                      {leavePassValidation.error || 'One or more leave validation constraints are not satisfied.'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Wizard Bottom Controls (Back & Next / Confirm) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
        <div>
          {currentStep > 1 && (
            <button
              type="button"
              onClick={handleBack}
              disabled={submitting}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right hidden sm:block">
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Total Allocated</span>
            <span className="text-sm font-mono font-bold text-blue-600">{totalAssignedDays} Days</span>
          </div>

          {currentStep < 6 ? (
            <button
              type="button"
              onClick={handleNext}
              className="flex items-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <span>Next Step</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || totalAssignedDays <= 0 || !selectedEmployee || !leavePassValidation.valid}
              onClick={handleConfirmAndAssign}
              className="flex items-center gap-2 px-7 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Committing Leave...' : 'Confirm & Assign Leave'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
