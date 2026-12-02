import * as XLSX from 'xlsx';
import {
  Employee,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  AttendanceRecord,
  DailyAttendanceStatus,
  MonthlyAttendanceSummary,
  Farm,
  FarmTransferRecord,
  UserProfile,
} from '../types';
import { formatDate } from './dateUtils';
import { getMonthlyOffDisplayName } from './monthlyOffUtils';
import { getEffectiveFarmScopeIds, isInActiveFarmScope } from './permissionUtils';
import { resolveCanonicalFarmId } from './farmQueryHelpers';

export interface FYMonthOption {
  monthName: string;
  monthNumber: number; // 1 - 12
  fyOrder: number; // 1 to 12 (July = 1, June = 12)
  token: string;
}

export const FY_MONTHS: FYMonthOption[] = [
  { monthName: 'July', monthNumber: 7, fyOrder: 1, token: '07' },
  { monthName: 'August', monthNumber: 8, fyOrder: 2, token: '08' },
  { monthName: 'September', monthNumber: 9, fyOrder: 3, token: '09' },
  { monthName: 'October', monthNumber: 10, fyOrder: 4, token: '10' },
  { monthName: 'November', monthNumber: 11, fyOrder: 5, token: '11' },
  { monthName: 'December', monthNumber: 12, fyOrder: 6, token: '12' },
  { monthName: 'January', monthNumber: 1, fyOrder: 7, token: '01' },
  { monthName: 'February', monthNumber: 2, fyOrder: 8, token: '02' },
  { monthName: 'March', monthNumber: 3, fyOrder: 9, token: '03' },
  { monthName: 'April', monthNumber: 4, fyOrder: 10, token: '04' },
  { monthName: 'May', monthNumber: 5, fyOrder: 11, token: '05' },
  { monthName: 'June', monthNumber: 6, fyOrder: 12, token: '06' },
];

/**
 * Extracts start and end calendar years from Financial Year ID (e.g. "FY-2026-27" -> 2026, 2027)
 */
export function parseFinancialYearYears(financialYearId: string): { startYear: number; endYear: number } {
  const match = financialYearId.match(/(\d{4})[–-](\d{2,4})/);
  if (match) {
    const startYear = parseInt(match[1], 10);
    let endYear = parseInt(match[2], 10);
    if (endYear < 100) {
      endYear = Math.floor(startYear / 100) * 100 + endYear;
    }
    return { startYear, endYear };
  }
  const cur = new Date().getFullYear();
  return { startYear: cur, endYear: cur + 1 };
}

/**
 * Resolves the dynamic current month and financial year based on the actual current date (or a supplied date),
 * adhering to the LMS financial year configuration (1 July to 30 June).
 * - 1 July to 31 December (months 7-12) fall into startYear = current calendar year.
 * - 1 January to 30 June (months 1-6) fall into endYear = current calendar year (startYear = current calendar year - 1).
 *
 * @param date The date to evaluate (defaults to new Date())
 * @param financialYears Optional array of configured FinancialYears to match against
 */
export function getCurrentAttendancePeriod(
  date: Date = new Date(),
  financialYears?: { id: string; yearName?: string; startDate?: string; endDate?: string; status?: string; isDefault?: boolean }[]
): {
  monthName: string;
  monthNumber: number;
  financialYearId: string;
} {
  const monthNumber = date.getMonth() + 1; // 1 - 12
  const foundMonth = FY_MONTHS.find((m) => m.monthNumber === monthNumber);
  const monthName = foundMonth ? foundMonth.monthName : 'July';

  const fullYear = date.getFullYear();
  // July (7) to Dec (12) -> starts in current year
  // Jan (1) to June (6) -> starts in previous year
  const startYear = monthNumber >= 7 ? fullYear : fullYear - 1;
  const endYearShort = String(startYear + 1).slice(-2);
  const calculatedFyId = `FY-${startYear}-${endYearShort}`;

  // If financialYears list is available, match by ID, date range, or current status
  if (financialYears && financialYears.length > 0) {
    const matchedById = financialYears.find(
      (fy) => fy.id.toUpperCase() === calculatedFyId.toUpperCase()
    );
    if (matchedById) {
      return { monthName, monthNumber, financialYearId: matchedById.id };
    }

    const curIso = `${fullYear}-${String(monthNumber).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const matchedByRange = financialYears.find(
      (fy) => fy.startDate && fy.endDate && curIso >= fy.startDate && curIso <= fy.endDate
    );
    if (matchedByRange) {
      return { monthName, monthNumber, financialYearId: matchedByRange.id };
    }

    const currentStatusFy = financialYears.find((fy) => fy.status === 'Current' || fy.isDefault);
    if (currentStatusFy) {
      return { monthName, monthNumber, financialYearId: currentStatusFy.id };
    }
  }

  return {
    monthName,
    monthNumber,
    financialYearId: calculatedFyId,
  };
}

/**
 * Resolves the calendar year for a given month in a Financial Year.
 * July-December falls in startYear; January-June falls in endYear.
 */
export function getCalendarYearForMonth(financialYearId: string, monthNumber: number): number {
  const { startYear, endYear } = parseFinancialYearYears(financialYearId);
  return monthNumber >= 7 ? startYear : endYear;
}

/**
 * Gets total days in a specific calendar month, respecting leap years.
 */
export function getDaysInMonth(year: number, monthNumber: number): number {
  return new Date(year, monthNumber, 0).getDate();
}

export interface CalendarDayInfo {
  dateStr: string; // YYYY-MM-DD
  dayNumber: number; // 1..31
  weekdayIndex: number; // 0=Mon, 1=Tue, ..., 6=Sun
  weekdayName: string; // 'Monday', 'Tuesday', etc.
}

export const WEEKDAY_COLUMNS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/**
 * Generates calendar cell days for a given month.
 * Computes weekday offset so day 1 aligns with its actual weekday (Monday=0 ... Sunday=6).
 */
export function getCalendarDaysForMonth(year: number, monthNumber: number): {
  days: CalendarDayInfo[];
  leadingBlankCount: number;
} {
  const totalDays = getDaysInMonth(year, monthNumber);
  const days: CalendarDayInfo[] = [];

  // Determine weekday of day 1 (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
  const firstDayObj = new Date(year, monthNumber - 1, 1);
  const jsDay = firstDayObj.getDay();
  // Convert to Monday=0, Tuesday=1, ..., Sunday=6
  const leadingBlankCount = (jsDay + 6) % 7;

  for (let d = 1; d <= totalDays; d++) {
    const dayObj = new Date(year, monthNumber - 1, d);
    const dayOfWeek = (dayObj.getDay() + 6) % 7;
    const mmStr = String(monthNumber).padStart(2, '0');
    const ddStr = String(d).padStart(2, '0');
    const dateStr = `${year}-${mmStr}-${ddStr}`;

    days.push({
      dateStr,
      dayNumber: d,
      weekdayIndex: dayOfWeek,
      weekdayName: WEEKDAY_COLUMNS[dayOfWeek],
    });
  }

  return { days, leadingBlankCount };
}

export interface ResolvedAttendanceDay {
  dateStr: string;
  displayCode: DailyAttendanceStatus;
  displayLabel: string;
  eventLabel?: string;
  category?: string;
  bgColorClass: string;
  textColorClass: string;
  borderColorClass: string;
  isLeave: boolean;
  canManualMark: boolean;
  isBeforeJoining: boolean;
  leaveRecord?: LeaveRecord | null;
  combinedTxn?: CombinedLeaveTransaction | null;
  leaveTypeName?: string;
  leaveStatus?: string;
  detailsNote?: string;
}

/**
 * Helper to identify category from Leave Type
 */
function isGazettedCategory(nameOrCategory: string): boolean {
  const s = (nameOrCategory || '').toLowerCase().trim();
  return s === 'gazetted leaves' || s.includes('gazetted');
}

function isIslamicCategory(nameOrCategory: string): boolean {
  const s = (nameOrCategory || '').toLowerCase().trim();
  return (
    s === 'islamic holidays' ||
    s === 'eid leaves' ||
    s.includes('islamic') ||
    s.includes('eid')
  );
}

function isMonthlyOffCategory(nameOrCategory: string): boolean {
  const s = (nameOrCategory || '').toLowerCase().trim();
  return (
    s === 'monthly off leaves' ||
    s === 'monthly off' ||
    s.includes('monthly off') ||
    s.includes('mo-')
  );
}

function isKnownIslamicHolidayName(name: string): boolean {
  const s = (name || '').toLowerCase().trim();
  return (
    s.includes('muharram') ||
    s.includes('ashura') ||
    s.includes('rabi-ul-awwal') ||
    s.includes('rabi ul awwal') ||
    s.includes('eid-ul-fitr') ||
    s.includes('eid ul fitr') ||
    s.includes('eid-ul-adha') ||
    s.includes('eid ul adha') ||
    s.includes('eid')
  );
}

function isKnownGazettedHolidayName(name: string): boolean {
  const s = (name || '').toLowerCase().trim();
  return (
    s.includes('independence day') ||
    s.includes('pakistan day') ||
    s.includes('kashmir day') ||
    s.includes('labour day') ||
    s.includes('labor day') ||
    s.includes('iqbal day') ||
    s.includes('quaid-e-azam') ||
    s.includes('quaid e azam') ||
    s.includes('14 august') ||
    s.includes('23 march') ||
    s.includes('1 may') ||
    s.includes('9 november') ||
    s.includes('25 december') ||
    s.includes('5 february') ||
    s.includes('28 may')
  );
}

/**
 * Resolves authoritative daily attendance and leave state for an employee on a given date.
 */
export function resolveDateAttendanceStatus(params: {
  dateStr: string;
  employee: Employee;
  leaveRecords: LeaveRecord[];
  combinedTransactions?: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  islamicEvents?: IslamicHolidayEvent[];
  manualAttendance?: Record<string, string>;
}): ResolvedAttendanceDay {
  const {
    dateStr,
    employee,
    leaveRecords,
    combinedTransactions = [],
    leaveTypes,
    holidayEvents = [],
    islamicEvents = [],
    manualAttendance = {},
  } = params;

  // 1. Check for Active / Applicable Leave Transaction covering this date
  // Rule: Display leave whenever an applicable Leave Transaction exists,
  // including Pending/Active, non-voided transactions.
  // Voided / Cancelled transactions are excluded.
  let applicableRecord = leaveRecords.find((rec) => {
    if (!rec || rec.employeeId !== employee.employeeId) return false;
    const statusStr = String(rec.status || '').toLowerCase();
    if (statusStr === 'cancelled' || statusStr === 'voided') return false;

    const start = rec.leaveStartDate;
    // If closed with return details, check actualReturnDate
    const end = rec.actualReturnDate || rec.expectedReturnDate;
    if (!start || !end) return false;

    // A leave spans from leaveStartDate up to expectedReturnDate / actualReturnDate
    return dateStr >= start && dateStr < end;
  });

  let matchingTxn = applicableRecord
    ? combinedTransactions.find((t) => t.leaveId === applicableRecord!.leaveId)
    : undefined;

  // If not found in leaveRecords, check combinedTransactions directly
  if (!applicableRecord && combinedTransactions.length > 0) {
    const applicableTxn = combinedTransactions.find((txn) => {
      if (!txn || txn.employeeId !== employee.employeeId) return false;
      const statusStr = String(txn.status || '').toLowerCase();
      if (statusStr === 'cancelled' || statusStr === 'voided') return false;

      const start = txn.leaveStartDate;
      const end = txn.actualReturnDate || txn.expectedReturnDate;
      if (start && end) {
        return dateStr >= start && dateStr < end;
      }
      if (start && txn.leaveEndDate) {
        return dateStr >= start && dateStr <= txn.leaveEndDate;
      }
      return false;
    });

    if (applicableTxn) {
      matchingTxn = applicableTxn;
      applicableRecord = {
        leaveId: applicableTxn.leaveId,
        employeeId: applicableTxn.employeeId,
        employeeName: applicableTxn.employeeName,
        farmId: applicableTxn.farm,
        designation: applicableTxn.designation,
        leaveStartDate: applicableTxn.leaveStartDate,
        expectedReturnDate: applicableTxn.expectedReturnDate,
        actualReturnDate: applicableTxn.actualReturnDate,
        totalLeaveDays: applicableTxn.totalLeaveDays,
        selectedLeaveTypes: (applicableTxn.leaveTypes || []).map((lt) => ({
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          days: lt.days,
          previousBalance: lt.previousBalance,
          deductedDays: lt.deductedDays,
          remainingBalance: lt.remainingBalance,
          consumedEntitlements: lt.consumedEntitlements,
        })),
        relief: applicableTxn.relief,
        sanctioned: applicableTxn.sanctioned,
        status: applicableTxn.status as any,
        remarks: applicableTxn.remarks,
        createdBy: applicableTxn.assignedBy,
        createdDate: applicableTxn.createdDate,
      };
    }
  }

  if (applicableRecord) {
    // Identify which child leave type applies to this date
    // Calculate day offset from start date using UTC date boundaries
    const dStart = new Date(`${applicableRecord.leaveStartDate}T00:00:00Z`).getTime();
    const dCurrent = new Date(`${dateStr}T00:00:00Z`).getTime();
    const dayOffset = Math.round((dCurrent - dStart) / (1000 * 60 * 60 * 24));

    // Support both LeaveRecord.selectedLeaveTypes and CombinedLeaveTransaction.leaveTypes
    type AllocItem = {
      leaveTypeId?: string;
      leaveTypeName?: string;
      days: number;
      category?: string;
    };

    let allocations: AllocItem[] = [];
    if (applicableRecord.selectedLeaveTypes && applicableRecord.selectedLeaveTypes.length > 0) {
      allocations = applicableRecord.selectedLeaveTypes;
    } else if (matchingTxn?.leaveTypes && matchingTxn.leaveTypes.length > 0) {
      allocations = matchingTxn.leaveTypes;
    }

    let activeAlloc: AllocItem | null = null;
    let accDays = 0;
    for (const alloc of allocations) {
      accDays += (alloc.days || 0);
      if (dayOffset < accDays) {
        activeAlloc = alloc;
        break;
      }
    }

    if (!activeAlloc && allocations.length > 0) {
      activeAlloc = allocations[0];
    }

    const rawLtId = activeAlloc?.leaveTypeId || '';
    const rawLtName = activeAlloc?.leaveTypeName || '';
    const rawLtCategory = activeAlloc?.category || '';

    // Priority 1: Match allocation's Leave Type ID against master leaveTypes
    let matchedLt: LeaveType | undefined;
    if (rawLtId) {
      matchedLt = leaveTypes.find((lt) => lt.leaveTypeId === rawLtId);
    }

    // Secondary lookup: Match by authoritative Leave Type name or code if ID not matched
    if (!matchedLt && rawLtName) {
      const lowerRaw = rawLtName.trim().toLowerCase();
      matchedLt = leaveTypes.find(
        (lt) =>
          lt.leaveTypeName.trim().toLowerCase() === lowerRaw ||
          (lt.leaveCode && lt.leaveCode.trim().toLowerCase() === lowerRaw)
      );
    }

    // Priority 2 & 3: Authoritative name, category, and code resolution
    const resolvedLtId = matchedLt?.leaveTypeId || rawLtId;
    const resolvedLtName = matchedLt?.leaveTypeName || rawLtName;
    const resolvedLtCategory = matchedLt?.category || rawLtCategory;
    const resolvedLtCode = matchedLt?.leaveCode || '';

    const ltLower = resolvedLtName.trim().toLowerCase();
    const catLower = resolvedLtCategory.trim().toLowerCase();

    // Check holidayEvents (Gazetted)
    const matchedGazEvent = holidayEvents.find((e) => {
      if (resolvedLtId && e.leaveTypeId === resolvedLtId) return true;
      if (resolvedLtName && e.eventName && e.eventName.trim().toLowerCase() === ltLower) return true;
      if (e.eventDate === dateStr) {
        if (isGazettedCategory(resolvedLtCategory) || resolvedLtId.toLowerCase().includes('gaz')) return true;
      }
      return false;
    });

    // Check islamicEvents (Islamic Holidays)
    const matchedIslamicEvent = islamicEvents.find((e) => {
      if (resolvedLtId && e.holidayKey && resolvedLtId.toUpperCase().includes(e.holidayKey.toUpperCase())) return true;
      if (resolvedLtId && e.eventId === resolvedLtId) return true;
      if (resolvedLtName && e.eventName && e.eventName.trim().toLowerCase() === ltLower) return true;
      const isDateInIslamic =
        e.startDate === dateStr ||
        (e.eventDates && e.eventDates.includes(dateStr)) ||
        (e.startDate <= dateStr && dateStr <= e.endDate);
      if (isDateInIslamic) {
        if (
          isIslamicCategory(resolvedLtCategory) ||
          resolvedLtId.toLowerCase().includes('isl') ||
          resolvedLtId.toLowerCase().includes('eid')
        ) {
          return true;
        }
      }
      return false;
    });

    // 1. Annual Leave (AL) - Yellow: bg-yellow-200 text-yellow-950 border-yellow-400
    const isAnnual =
      resolvedLtCode === 'AL' ||
      resolvedLtId === 'LT-001' ||
      resolvedLtId === 'LT-AL' ||
      resolvedLtId.toLowerCase().endsWith('-al') ||
      ltLower === 'al' ||
      ltLower.includes('annual');

    if (isAnnual) {
      return {
        dateStr,
        displayCode: 'AL',
        displayLabel: 'Annual Leave',
        category: 'Card Leaves',
        bgColorClass: 'bg-yellow-200 text-yellow-950 border-yellow-400',
        textColorClass: 'text-yellow-950',
        borderColorClass: 'border-yellow-400',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: resolvedLtName || 'Annual Leave',
        leaveStatus: applicableRecord.status,
      };
    }

    // 2. Casual Leave (CL) - Orange: bg-orange-200 text-orange-950 border-orange-400
    const isCasual =
      resolvedLtCode === 'CL' ||
      resolvedLtId === 'LT-002' ||
      resolvedLtId === 'LT-CL' ||
      resolvedLtId.toLowerCase().endsWith('-cl') ||
      ltLower === 'cl' ||
      ltLower.includes('casual');

    if (isCasual) {
      return {
        dateStr,
        displayCode: 'CL',
        displayLabel: 'Casual Leave',
        category: 'Card Leaves',
        bgColorClass: 'bg-orange-200 text-orange-950 border-orange-400',
        textColorClass: 'text-orange-950',
        borderColorClass: 'border-orange-400',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: resolvedLtName || 'Casual Leave',
        leaveStatus: applicableRecord.status,
      };
    }

    // 3. Sick Leave (SL) - Sky Blue: bg-sky-200 text-sky-950 border-sky-400
    const isSick =
      resolvedLtCode === 'SL' ||
      resolvedLtId === 'LT-003' ||
      resolvedLtId === 'LT-SL' ||
      resolvedLtId.toLowerCase().endsWith('-sl') ||
      ltLower === 'sl' ||
      ltLower.includes('sick');

    if (isSick) {
      return {
        dateStr,
        displayCode: 'SL',
        displayLabel: 'Sick Leave',
        category: 'Card Leaves',
        bgColorClass: 'bg-sky-200 text-sky-950 border-sky-400',
        textColorClass: 'text-sky-950',
        borderColorClass: 'border-sky-400',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: resolvedLtName || 'Sick Leave',
        leaveStatus: applicableRecord.status,
      };
    }

    // 4. Leave Without Pay (LWP) - Gray: bg-slate-300 text-slate-900 border-slate-400
    const isLwp =
      resolvedLtCode === 'LWP' ||
      resolvedLtId === 'LT-004' ||
      resolvedLtId === 'LT-LWP' ||
      resolvedLtId.toLowerCase().endsWith('-lwp') ||
      ltLower === 'lwp' ||
      ltLower.includes('without pay');

    if (isLwp) {
      return {
        dateStr,
        displayCode: 'LWP',
        displayLabel: 'Leave Without Pay',
        category: 'Card Leaves',
        bgColorClass: 'bg-slate-300 text-slate-900 border-slate-400',
        textColorClass: 'text-slate-900',
        borderColorClass: 'border-slate-400',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: resolvedLtName || 'Leave Without Pay',
        leaveStatus: applicableRecord.status,
      };
    }

    // 5. Monthly Off (MO) - Pink: bg-pink-200 text-pink-950 border-pink-400
    const isMonthlyOff =
      isMonthlyOffCategory(catLower) ||
      resolvedLtId.startsWith('LT-MO') ||
      resolvedLtCode === 'MO' ||
      (resolvedLtCode && resolvedLtCode.endsWith('-OFF')) ||
      isMonthlyOffCategory(ltLower) ||
      ltLower.endsWith(' off');

    if (isMonthlyOff) {
      const moDisplayName = getMonthlyOffDisplayName(
        {
          leaveTypeId: resolvedLtId,
          leaveTypeName: resolvedLtName,
          consumedEntitlements: (activeAlloc as any)?.consumedEntitlements,
        },
        applicableRecord.leaveStartDate
      );
      return {
        dateStr,
        displayCode: 'MO',
        displayLabel: 'Monthly Off',
        eventLabel: moDisplayName,
        category: 'Monthly Off Leaves',
        bgColorClass: 'bg-pink-200 text-pink-950 border-pink-400',
        textColorClass: 'text-pink-950',
        borderColorClass: 'border-pink-400',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: moDisplayName,
        leaveStatus: applicableRecord.status,
      };
    }

    // 6. Islamic Holidays - Code GL, Purple: bg-purple-600 text-white border-purple-700
    const isIslamic =
      isIslamicCategory(catLower) ||
      resolvedLtId.toLowerCase().startsWith('lt-isl') ||
      resolvedLtId.toLowerCase().includes('islamic') ||
      Boolean(matchedIslamicEvent) ||
      isKnownIslamicHolidayName(ltLower);

    if (isIslamic) {
      const holidayName = matchedIslamicEvent?.eventName || resolvedLtName || 'Islamic Holiday';
      return {
        dateStr,
        displayCode: 'GL',
        displayLabel: 'Islamic Holiday',
        eventLabel: holidayName,
        category: 'Islamic Holidays',
        bgColorClass: 'bg-purple-600 text-white border-purple-700',
        textColorClass: 'text-white',
        borderColorClass: 'border-purple-700',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: holidayName,
        leaveStatus: applicableRecord.status,
      };
    }

    // 7. Gazetted Leaves - Code GL, Brown: bg-[#78350f] text-white border-amber-950
    const isGazetted =
      isGazettedCategory(catLower) ||
      resolvedLtId.toLowerCase().startsWith('lt-gaz') ||
      resolvedLtId.toLowerCase().includes('gazetted') ||
      Boolean(matchedGazEvent) ||
      isKnownGazettedHolidayName(ltLower);

    if (isGazetted) {
      const eventName = matchedGazEvent?.eventName || resolvedLtName || 'Gazetted Leave';
      return {
        dateStr,
        displayCode: 'GL',
        displayLabel: 'Gazetted Leave',
        eventLabel: eventName,
        category: 'Gazetted Leaves',
        bgColorClass: 'bg-[#78350f] text-white border-amber-950', // Brown
        textColorClass: 'text-white',
        borderColorClass: 'border-amber-950',
        isLeave: true,
        canManualMark: false,
        isBeforeJoining: false,
        leaveRecord: applicableRecord,
        combinedTxn: matchingTxn,
        leaveTypeName: eventName,
        leaveStatus: applicableRecord.status,
      };
    }

    // 8. Neutral Unclassified Leave Fallback (Zinc, distinct from all other categories)
    const fallbackCode = (
      resolvedLtCode ||
      (resolvedLtName && resolvedLtName.trim().length <= 4
        ? resolvedLtName.trim().toUpperCase()
        : resolvedLtName
        ? resolvedLtName.slice(0, 3).toUpperCase()
        : 'LV')
    ) as DailyAttendanceStatus;

    return {
      dateStr,
      displayCode: fallbackCode,
      displayLabel: resolvedLtName || 'Leave',
      category: resolvedLtCategory || undefined,
      bgColorClass: 'bg-zinc-200 text-zinc-900 border-zinc-400',
      textColorClass: 'text-zinc-900',
      borderColorClass: 'border-zinc-400',
      isLeave: true,
      canManualMark: false,
      isBeforeJoining: false,
      leaveRecord: applicableRecord,
      combinedTxn: matchingTxn,
      leaveTypeName: resolvedLtName || 'Leave',
      leaveStatus: applicableRecord.status,
    };
  }

  // 2. Check for Manual Marking (Present, Absent, Out Duty, Transferred, Resigned, Left)
  const manual = manualAttendance[dateStr];
  if (manual === 'P') {
    return {
      dateStr,
      displayCode: 'P',
      displayLabel: 'Present',
      bgColorClass: 'bg-emerald-800 text-white border-emerald-900', // Dark Green
      textColorClass: 'text-white',
      borderColorClass: 'border-emerald-900',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }
  if (manual === 'A') {
    return {
      dateStr,
      displayCode: 'A',
      displayLabel: 'Absent',
      bgColorClass: 'bg-red-600 text-white border-red-700', // Red
      textColorClass: 'text-white',
      borderColorClass: 'border-red-700',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }
  if (manual === 'OD') {
    return {
      dateStr,
      displayCode: 'OD',
      displayLabel: 'Out Duty',
      bgColorClass: 'bg-emerald-400 text-emerald-950 border-emerald-500', // Light Green
      textColorClass: 'text-emerald-950',
      borderColorClass: 'border-emerald-500',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }
  if (manual === 'TRF') {
    return {
      dateStr,
      displayCode: 'TRF',
      displayLabel: 'Transferred',
      bgColorClass: 'bg-teal-600 text-white border-teal-700', // Teal
      textColorClass: 'text-white',
      borderColorClass: 'border-teal-700',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }
  if (manual === 'RES') {
    return {
      dateStr,
      displayCode: 'RES',
      displayLabel: 'Resigned',
      bgColorClass: 'bg-orange-600 text-white border-orange-700', // Deep Orange
      textColorClass: 'text-white',
      borderColorClass: 'border-orange-700',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }
  if (manual === 'LFT') {
    return {
      dateStr,
      displayCode: 'LFT',
      displayLabel: 'Left',
      bgColorClass: 'bg-slate-700 text-white border-slate-800', // Deep Grey
      textColorClass: 'text-white',
      borderColorClass: 'border-slate-800',
      isLeave: false,
      canManualMark: true,
      isBeforeJoining: false,
    };
  }

  // 3. Check Before Joining Rule
  // If date < joiningDate and no manual attendance marked, show "Before Joining"
  if (employee.joiningDate && dateStr < employee.joiningDate) {
    return {
      dateStr,
      displayCode: 'Before Joining',
      displayLabel: 'Before Joining',
      bgColorClass: 'bg-slate-100 text-slate-500 border-dashed border-slate-300',
      textColorClass: 'text-slate-500',
      borderColorClass: 'border-slate-300',
      isLeave: false,
      canManualMark: true, // Authorized user can change Before Joining to P, A, OD, TRF, RES, LFT!
      isBeforeJoining: true,
      detailsNote: `Date is prior to employee's official joining date (${formatDate(employee.joiningDate)}).`,
    };
  }

  // 4. Blank / Unmarked
  return {
    dateStr,
    displayCode: '',
    displayLabel: 'Unmarked',
    bgColorClass: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
    textColorClass: 'text-slate-700',
    borderColorClass: 'border-slate-200',
    isLeave: false,
    canManualMark: true,
    isBeforeJoining: false,
  };
}

/**
 * Idempotently initializes default Present ('P') status for genuinely empty,
 * unassigned date cards in a given month without overwriting:
 * - Leave Transactions (AL, CL, SL, LWP, MO, GL, etc.)
 * - Before Joining dates
 * - Existing saved manual attendance statuses (P, A, OD, TRF, RES, LFT)
 * - Dates explicitly cleared by the user (clearedDates)
 */
export function computeDefaultPresentAttendance(params: {
  year: number;
  monthNumber: number;
  employee: Employee;
  leaveRecords: LeaveRecord[];
  combinedTransactions?: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  islamicEvents?: IslamicHolidayEvent[];
  manualAttendance?: Record<string, string>;
  clearedDates?: string[];
}): {
  manualAttendance: Record<string, string>;
  addedCount: number;
} {
  const {
    year,
    monthNumber,
    employee,
    leaveRecords,
    combinedTransactions = [],
    leaveTypes,
    holidayEvents = [],
    islamicEvents = [],
    manualAttendance = {},
    clearedDates = [],
  } = params;

  const clearedSet = new Set(clearedDates);
  const nextManual: Record<string, string> = { ...manualAttendance };
  let addedCount = 0;

  const { days } = getCalendarDaysForMonth(year, monthNumber);
  for (const day of days) {
    const { dateStr } = day;
    if (clearedSet.has(dateStr)) {
      continue;
    }
    const existingManual = nextManual[dateStr];
    if (existingManual && existingManual.trim() !== '') {
      continue;
    }

    const resolved = resolveDateAttendanceStatus({
      dateStr,
      employee,
      leaveRecords,
      combinedTransactions,
      leaveTypes,
      holidayEvents,
      islamicEvents,
      manualAttendance: nextManual,
    });

    if (resolved.isLeave || resolved.isBeforeJoining) {
      continue;
    }

    if (resolved.displayCode === '') {
      nextManual[dateStr] = 'P';
      addedCount++;
    }
  }

  return {
    manualAttendance: nextManual,
    addedCount,
  };
}

/**
 * Counts monthly summary breakdown for an attendance calendar
 */
export function calculateMonthlyAttendanceSummary(resolvedDays: ResolvedAttendanceDay[]): {
  totalDays: number;
  presentCount: number;
  absentCount: number;
  outDutyCount: number;
  transferredCount: number;
  resignedCount: number;
  leftCount: number;
  annualLeaveCount: number;
  casualLeaveCount: number;
  sickLeaveCount: number;
  lwpCount: number;
  monthlyOffCount: number;
  gazettedCount: number;
  islamicCount: number;
  beforeJoiningCount: number;
  unmarkedCount: number;
} {
  let presentCount = 0;
  let absentCount = 0;
  let outDutyCount = 0;
  let transferredCount = 0;
  let resignedCount = 0;
  let leftCount = 0;
  let annualLeaveCount = 0;
  let casualLeaveCount = 0;
  let sickLeaveCount = 0;
  let lwpCount = 0;
  let monthlyOffCount = 0;
  let gazettedCount = 0;
  let islamicCount = 0;
  let beforeJoiningCount = 0;
  let unmarkedCount = 0;

  for (const day of resolvedDays) {
    switch (day.displayCode) {
      case 'P':
        presentCount++;
        break;
      case 'A':
        absentCount++;
        break;
      case 'OD':
        outDutyCount++;
        break;
      case 'TRF':
        transferredCount++;
        break;
      case 'RES':
        resignedCount++;
        break;
      case 'LFT':
        leftCount++;
        break;
      case 'AL':
        annualLeaveCount++;
        break;
      case 'CL':
        casualLeaveCount++;
        break;
      case 'SL':
        sickLeaveCount++;
        break;
      case 'LWP':
        lwpCount++;
        break;
      case 'MO':
        monthlyOffCount++;
        break;
      case 'GL':
        if (day.category === 'Islamic Holidays') {
          islamicCount++;
        } else {
          gazettedCount++;
        }
        break;
      case 'Before Joining':
        beforeJoiningCount++;
        break;
      default:
        if (!day.isLeave && (day.displayCode === '' || day.displayCode === 'Blank')) {
          unmarkedCount++;
        }
        break;
    }
  }

  return {
    totalDays: resolvedDays.length,
    presentCount,
    absentCount,
    outDutyCount,
    transferredCount,
    resignedCount,
    leftCount,
    annualLeaveCount,
    casualLeaveCount,
    sickLeaveCount,
    lwpCount,
    monthlyOffCount,
    gazettedCount,
    islamicCount,
    beforeJoiningCount,
    unmarkedCount,
  };
}

/**
 * Canonical formula variable mapping for Monthly Attendance Summary calculation engine.
 * Synchronizes display label "Days Worked" with internal calculation reference.
 */
export const ATTENDANCE_SUMMARY_VARIABLE_MAP = {
  'Days Worked': 'daysWorked',
  'Absent': 'absent',
  'AL': 'al',
  'CL': 'cl',
  'SL': 'sl',
  'P': 'p',
  'OD': 'od',
  'MO': 'mo',
  'GL': 'gl',
  'LWP': 'lwp',
  'Working Days': 'workingDays',
  'Com': 'com',
} as const;

import { evaluateComFormula } from './comFormulaEngine';

/**
 * Calculates Excel-style COM value using dynamic formula or default fallback:
 * Default: COM = IF((ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent)<=0,0,(ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent))
 *
 * Internal Variable / Calculation Reference: "Days Worked"
 */
export function calculateAttendanceCom(
  daysWorkedOrVariables:
    | number
    | {
        'Days Worked'?: number;
        DaysWorked?: number;
        daysWorked?: number;
        Absent?: number;
        absent?: number;
        AL?: number;
        al?: number;
        CL?: number;
        cl?: number;
        SL?: number;
        sl?: number;
        P?: number;
        p?: number;
        OD?: number;
        od?: number;
        MO?: number;
        mo?: number;
        GL?: number;
        gl?: number;
        LWP?: number;
        lwp?: number;
        'Working Days'?: number;
        workingDays?: number;
        customFormula?: string;
      },
  absentInput?: number,
  alInput?: number,
  clInput?: number,
  slInput?: number,
  customFormulaInput?: string
): number {
  if (typeof daysWorkedOrVariables === 'object' && daysWorkedOrVariables !== null) {
    const vars = daysWorkedOrVariables;
    const formulaStr = vars.customFormula || customFormulaInput;
    return evaluateComFormula(formulaStr, vars);
  } else {
    const vars = {
      daysWorked: Number(daysWorkedOrVariables) || 0,
      absent: Number(absentInput) || 0,
      al: Number(alInput) || 0,
      cl: Number(clInput) || 0,
      sl: Number(slInput) || 0,
    };
    return evaluateComFormula(customFormulaInput, vars);
  }
}

/**
 * Calculates authoritative Monthly Attendance Summary (12 values) based on the monthly attendance calendar cards.
 * Values:
 * 1. Absent: Total number of calendar cards with Short Code "A"
 * 2. P: Total number of calendar cards with Short Code "P"
 * 3. OD: Total number of calendar cards with Short Code "OD"
 * 4. AL: Total number of calendar cards with Short Code "AL"
 * 5. CL: Total number of calendar cards with Short Code "CL"
 * 6. SL: Total number of calendar cards with Short Code "SL"
 * 7. MO: Total number of calendar cards with Short Code "MO"
 * 8. GL: Total number of calendar cards with Short Code "GL"
 * 9. LWP: Total number of calendar cards with Short Code "LWP"
 * 10. Working Days: Total number of calendar days in the selected month of the selected FY
 * 11. Days Worked: P + OD + AL + CL + SL + MO + GL (Excel-style arithmetic, excluding LWP and Absent)
 * 12. Com: Dynamically calculated via formula engine
 */
export function calculateAttendanceSummaryFromCalendar(params: {
  year: number;
  monthNumber: number;
  employee: Employee;
  leaveRecords: LeaveRecord[];
  combinedTransactions?: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  islamicEvents?: IslamicHolidayEvent[];
  manualAttendance: Record<string, string>;
  customComFormula?: string;
}): MonthlyAttendanceSummary {
  const {
    year,
    monthNumber,
    employee,
    leaveRecords,
    combinedTransactions = [],
    leaveTypes,
    holidayEvents = [],
    islamicEvents = [],
    manualAttendance = {},
    customComFormula,
  } = params;

  // 1. Working Days = Total calendar days in the selected month of the selected FY
  const workingDays = getDaysInMonth(year, monthNumber);

  // 2. Resolve each calendar day exactly once
  const { days } = getCalendarDaysForMonth(year, monthNumber);

  let absent = 0;
  let p = 0;
  let od = 0;
  let al = 0;
  let cl = 0;
  let sl = 0;
  let mo = 0;
  let gl = 0;
  let lwp = 0;

  for (const day of days) {
    const resolved = resolveDateAttendanceStatus({
      dateStr: day.dateStr,
      employee,
      leaveRecords,
      combinedTransactions,
      leaveTypes,
      holidayEvents,
      islamicEvents,
      manualAttendance,
    });

    switch (resolved.displayCode) {
      case 'A':
        absent++;
        break;
      case 'P':
        p++;
        break;
      case 'OD':
        od++;
        break;
      case 'AL':
        al++;
        break;
      case 'CL':
        cl++;
        break;
      case 'SL':
        sl++;
        break;
      case 'MO':
        mo++;
        break;
      case 'GL':
        gl++;
        break;
      case 'LWP':
        lwp++;
        break;
    }
  }

  // 3. Days Worked = P + OD + AL + CL + SL + MO + GL
  const daysWorked = p + od + al + cl + sl + mo + gl;

  // 4. Com formula calculation via Formula Engine
  const com = calculateAttendanceCom(
    {
      'Days Worked': daysWorked,
      Absent: absent,
      AL: al,
      CL: cl,
      SL: sl,
      P: p,
      OD: od,
      MO: mo,
      GL: gl,
      LWP: lwp,
      'Working Days': workingDays,
    },
    undefined,
    undefined,
    undefined,
    undefined,
    customComFormula
  );

  return {
    absent,
    p,
    od,
    al,
    cl,
    sl,
    mo,
    gl,
    lwp,
    workingDays,
    daysWorked,
    com,
  };
}

/**
 * Generates and triggers download of a genuine Excel workbook (.xlsx)
 * with Daily Attendance and Monthly Summary worksheets.
 * Completely read-only: does NOT modify any database records.
 */
export function exportAttendanceToExcel(params: {
  attendanceRecord: AttendanceRecord;
  employee: Employee;
  resolvedDays: ResolvedAttendanceDay[];
}) {
  const { attendanceRecord, employee, resolvedDays } = params;
  const summary = calculateMonthlyAttendanceSummary(resolvedDays);

  const wb = XLSX.utils.book_new();

  // SHEET 1: DAILY ATTENDANCE DETAIL
  const dailyRows: any[] = [];
  dailyRows.push(['K&N\'S GP POULTRY FARM — MONTHLY ATTENDANCE REGISTER']);
  dailyRows.push([]);
  dailyRows.push(['Employee ID:', employee.employeeId, '', 'Employee Name:', employee.employeeName]);
  dailyRows.push(['Farm / Unit:', employee.farm || '—', '', 'Designation:', employee.designation || '—']);
  dailyRows.push(['Financial Year:', attendanceRecord.financialYearId, '', 'Month:', attendanceRecord.month]);
  dailyRows.push(['Joining Date:', formatDate(employee.joiningDate), '', 'Attendance Status:', attendanceRecord.status]);
  dailyRows.push([
    'Last Modified:',
    formatDate(attendanceRecord.lastModified),
    '',
    'Finalized Date:',
    attendanceRecord.finalizedDate ? formatDate(attendanceRecord.finalizedDate) : 'Pending',
  ]);
  dailyRows.push([]);
  dailyRows.push([
    'Day',
    'Date (DD/MM/YYYY)',
    'Weekday',
    'Attendance Code',
    'Status Description',
    'Leave / Event Details',
  ]);

  resolvedDays.forEach((day, index) => {
    const dayObj = new Date(day.dateStr);
    const dayOfWeek = (dayObj.getDay() + 6) % 7;
    const weekdayName = WEEKDAY_COLUMNS[dayOfWeek];

    let codeRepresentation = '';
    if (day.displayCode === 'Before Joining') {
      codeRepresentation = 'Before Joining';
    } else if (day.displayCode === '') {
      codeRepresentation = 'Blank';
    } else {
      codeRepresentation = day.displayCode;
    }

    const eventOrType = day.eventLabel || day.leaveTypeName || (day.isBeforeJoining ? 'Before Joining' : '—');

    dailyRows.push([
      index + 1,
      formatDate(day.dateStr),
      weekdayName,
      codeRepresentation,
      day.displayLabel,
      eventOrType,
    ]);
  });

  const wsDaily = XLSX.utils.aoa_to_sheet(dailyRows);
  wsDaily['!cols'] = [
    { wch: 6 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 22 },
    { wch: 32 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily Attendance');

  // SHEET 2: MONTHLY SUMMARY
  const summaryRows: any[] = [];
  summaryRows.push(['MONTHLY ATTENDANCE SUMMARY BREAKDOWN']);
  summaryRows.push([]);
  summaryRows.push(['Employee ID:', employee.employeeId, 'Employee Name:', employee.employeeName]);
  summaryRows.push(['Period:', `${attendanceRecord.month} (${attendanceRecord.financialYearId})`]);
  summaryRows.push(['Finalization Status:', attendanceRecord.status]);
  summaryRows.push([]);
  summaryRows.push(['Category', 'Code', 'Count (Days)']);
  summaryRows.push(['Total Days in Month', '—', summary.totalDays]);
  summaryRows.push(['Present', 'P', summary.presentCount]);
  summaryRows.push(['Absent', 'A', summary.absentCount]);
  summaryRows.push(['Out Duty', 'OD', summary.outDutyCount]);
  summaryRows.push(['Transferred', 'TRF', summary.transferredCount]);
  summaryRows.push(['Resigned', 'RES', summary.resignedCount]);
  summaryRows.push(['Left', 'LFT', summary.leftCount]);
  summaryRows.push(['Annual Leave', 'AL', summary.annualLeaveCount]);
  summaryRows.push(['Casual Leave', 'CL', summary.casualLeaveCount]);
  summaryRows.push(['Sick Leave', 'SL', summary.sickLeaveCount]);
  summaryRows.push(['Leave Without Pay', 'LWP', summary.lwpCount]);
  summaryRows.push(['Monthly Off', 'MO', summary.monthlyOffCount]);
  summaryRows.push(['Gazetted Public Holidays', 'GL', summary.gazettedCount]);
  summaryRows.push(['Islamic / Eid Holidays', 'GL', summary.islamicCount]);
  summaryRows.push(['Before Joining', 'BJ', summary.beforeJoiningCount]);
  summaryRows.push(['Unrecorded / Blank Dates', '—', summary.unmarkedCount]);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 28 }, { wch: 10 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Monthly Summary');

  // Generate safe filename: Attendance_EMPLOYEEID_FY-2026-27_October.xlsx
  const safeEmpId = employee.employeeId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeFy = attendanceRecord.financialYearId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeMonth = attendanceRecord.month.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `Attendance_${safeEmpId}_${safeFy}_${safeMonth}.xlsx`;

  XLSX.writeFile(wb, filename);
}

// ============================================================================
// FARM-SPECIFIC ATTENDANCE DUPLICATE, TRANSFER ELIGIBILITY & DASHBOARD LOGIC
// ============================================================================

export function toISODateString(value?: string | null): string {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const match = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

export function addDaysToISODate(isoDate: string, deltaDays: number): string {
  const clean = toISODateString(isoDate);
  if (!clean) return '';
  const [y, m, d] = clean.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function normalizeAttendanceFarmId(
  rawFarmId?: string | null,
  farms?: Array<Pick<Farm, 'farmId'>>
): string {
  const clean = String(rawFarmId || '').trim();
  if (!clean) return '';
  return resolveCanonicalFarmId(clean, farms) || clean;
}

export function buildFarmSpecificAttendanceRecordId(
  employeeId: string,
  financialYearId: string,
  month: string,
  farmId: string,
  farms?: Array<Pick<Farm, 'farmId'>>
): string {
  const cleanEmp = String(employeeId || '').trim().replace(/\//g, '-');
  const cleanFy = String(financialYearId || '').trim().replace(/\//g, '-');
  const cleanMonth = String(month || '').trim().replace(/\//g, '-');
  const canonicalFarm = normalizeAttendanceFarmId(farmId, farms).replace(/\//g, '-');
  if (!canonicalFarm) {
    return `${cleanEmp}_${cleanFy}_${cleanMonth}`;
  }
  return `${cleanEmp}_${cleanFy}_${cleanMonth}_${canonicalFarm}`;
}

export function buildAttendanceDuplicateCompositeKey(params: {
  employeeId?: string | null;
  financialYearId?: string | null;
  month?: string | null;
  farmId?: string | null;
  farms?: Array<Pick<Farm, 'farmId'>>;
}): string {
  const emp = String(params.employeeId || '').trim().toLowerCase();
  const fy = String(params.financialYearId || '').trim().toLowerCase();
  const mo = String(params.month || '').trim().toLowerCase();
  const farm = normalizeAttendanceFarmId(params.farmId, params.farms).toLowerCase();
  return `${emp}|${fy}|${mo}|${farm}`;
}

/**
 * Finds an existing Monthly Attendance Record matching all 4 required identifiers:
 * 1. Employee ID
 * 2. Financial Year
 * 3. Month
 * 4. Farm ID
 */
export function findDuplicateAttendanceRecord(
  records: AttendanceRecord[],
  params: {
    employeeId?: string | null;
    financialYearId?: string | null;
    month?: string | null;
    farmId?: string | null;
    farms?: Array<Pick<Farm, 'farmId'>>;
    excludeRecordId?: string;
  }
): AttendanceRecord | null {
  const empLower = String(params.employeeId || '').trim().toLowerCase();
  const fyLower = String(params.financialYearId || '').trim().toLowerCase();
  const monthLower = String(params.month || '').trim().toLowerCase();
  const targetFarmLower = normalizeAttendanceFarmId(params.farmId, params.farms).toLowerCase();

  if (!empLower || !fyLower || !monthLower || !targetFarmLower) {
    return null;
  }

  for (const r of records || []) {
    if (!r) continue;
    if (params.excludeRecordId && r.id === params.excludeRecordId) continue;

    const rEmp = String(r.employeeId || '').trim().toLowerCase();
    const rFy = String(r.financialYearId || '').trim().toLowerCase();
    const rMonth = String(r.month || '').trim().toLowerCase();
    const rFarm = normalizeAttendanceFarmId(r.farmId, params.farms).toLowerCase();

    if (rEmp === empLower && rFy === fyLower && rMonth === monthLower && rFarm === targetFarmLower) {
      return r;
    }
  }

  return null;
}

export function hasDuplicateAttendanceRecord(
  records: AttendanceRecord[],
  params: {
    employeeId?: string | null;
    financialYearId?: string | null;
    month?: string | null;
    farmId?: string | null;
    farms?: Array<Pick<Farm, 'farmId'>>;
    excludeRecordId?: string;
  }
): boolean {
  return Boolean(findDuplicateAttendanceRecord(records, params));
}

export function getMonthDateBounds(
  financialYearId: string,
  monthName: string
): {
  year: number;
  monthNumber: number;
  monthStartISO: string;
  monthEndISO: string;
} {
  const cleanMonth = String(monthName || '').trim().toLowerCase();
  const found =
    FY_MONTHS.find((m) => m.monthName.toLowerCase() === cleanMonth) || FY_MONTHS[0];
  const year = getCalendarYearForMonth(financialYearId, found.monthNumber);
  const daysInMonth = getDaysInMonth(year, found.monthNumber);
  const mm = String(found.monthNumber).padStart(2, '0');
  const ddEnd = String(daysInMonth).padStart(2, '0');

  return {
    year,
    monthNumber: found.monthNumber,
    monthStartISO: `${year}-${mm}-01`,
    monthEndISO: `${year}-${mm}-${ddEnd}`,
  };
}

export interface EmployeeFarmAssignmentSegment {
  farmId: string;
  canonicalFarmId: string;
  startDate: string; // YYYY-MM-DD (or '0000-01-01' when unknown joiningDate)
  endDate: string; // YYYY-MM-DD (or '9999-12-31' for open-ended current assignment)
  transferId?: string;
}

/**
 * Reconstructs chronological inclusive Farm assignment intervals for an employee
 * from FarmTransferHistory and employee joining/transfer metadata.
 */
export function buildEmployeeFarmTimeline(
  employee: Employee,
  transferHistory: FarmTransferRecord[] = [],
  farms?: Array<Pick<Farm, 'farmId'>>
): EmployeeFarmAssignmentSegment[] {
  const empIdLower = String(employee?.employeeId || '').trim().toLowerCase();
  const empJoinISO = toISODateString(employee?.joiningDate);

  const empTransfers = (transferHistory || []).filter(
    (tf) => tf && String(tf.employeeId || '').trim().toLowerCase() === empIdLower
  );

  const initRecords = empTransfers
    .filter((tf) => !String(tf.previousFarmId || '').trim() && String(tf.newFarmId || '').trim())
    .sort((a, b) => (a.createdDate || '').localeCompare(b.createdDate || ''));

  const interTransfers = empTransfers
    .filter((tf) => Boolean(String(tf.previousFarmId || '').trim()) && Boolean(String(tf.newFarmId || '').trim()))
    .sort((a, b) => {
      const aEff = toISODateString(a.onSiteAttendanceDate) || toISODateString(a.transferDate);
      const bEff = toISODateString(b.onSiteAttendanceDate) || toISODateString(b.transferDate);
      if (aEff !== bEff) return aEff.localeCompare(bEff);
      const aTf = toISODateString(a.transferDate);
      const bTf = toISODateString(b.transferDate);
      if (aTf !== bTf) return aTf.localeCompare(bTf);
      const aCreated = String(a.createdDate || '');
      const bCreated = String(b.createdDate || '');
      if (aCreated !== bCreated) return aCreated.localeCompare(bCreated);
      return String(a.transferId || '').localeCompare(String(b.transferId || ''));
    });

  const latestInit = initRecords.length > 0 ? initRecords[initRecords.length - 1] : undefined;
  const initialStart = empJoinISO || toISODateString(latestInit?.transferDate) || '0000-01-01';

  const makeSeg = (
    rawFarmId: string,
    startDate: string,
    endDate: string,
    transferId?: string
  ): EmployeeFarmAssignmentSegment | null => {
    const cleanRaw = String(rawFarmId || '').trim();
    if (!cleanRaw) return null;
    const canonical = normalizeAttendanceFarmId(cleanRaw, farms);
    return {
      farmId: cleanRaw,
      canonicalFarmId: canonical,
      startDate,
      endDate,
      transferId,
    };
  };

  if (interTransfers.length === 0) {
    const currentRawFarm = latestInit?.newFarmId || employee.farm || employee.farmId || '';
    const singleSeg = makeSeg(currentRawFarm, initialStart, '9999-12-31', latestInit?.transferId);
    return singleSeg ? [singleSeg] : [];
  }

  const segments: EmployeeFarmAssignmentSegment[] = [];

  // Segment 0: Initial Farm prior to first inter-farm transfer
  const firstTf = interTransfers[0];
  const firstDestStart =
    toISODateString(firstTf.onSiteAttendanceDate) || toISODateString(firstTf.transferDate);
  const firstPrevRaw = String(firstTf.previousFarmId || latestInit?.newFarmId || '').trim();
  const firstPrevEnd = firstDestStart ? addDaysToISODate(firstDestStart, -1) : '9999-12-31';

  if (firstPrevRaw && initialStart <= firstPrevEnd) {
    const seg0 = makeSeg(firstPrevRaw, initialStart, firstPrevEnd, latestInit?.transferId);
    if (seg0) segments.push(seg0);
  }

  // Subsequent transfer segments
  for (let i = 0; i < interTransfers.length; i++) {
    const cur = interTransfers[i];
    const rawStart =
      toISODateString(cur.onSiteAttendanceDate) || toISODateString(cur.transferDate) || initialStart;
    const clampedStart = empJoinISO && rawStart < empJoinISO ? empJoinISO : rawStart;

    let segEnd = '9999-12-31';
    if (i < interTransfers.length - 1) {
      const next = interTransfers[i + 1];
      const nextStart =
        toISODateString(next.onSiteAttendanceDate) || toISODateString(next.transferDate);
      if (nextStart) {
        segEnd = addDaysToISODate(nextStart, -1);
      }
    }

    if (clampedStart <= segEnd || i === interTransfers.length - 1) {
      const effectiveEnd = clampedStart <= segEnd ? segEnd : clampedStart;
      const seg = makeSeg(cur.newFarmId, clampedStart, effectiveEnd, cur.transferId);
      if (seg) segments.push(seg);
    }
  }

  // Defensive sync: if employee.farm differs from latest transfer's newFarmId (e.g., direct update without history)
  const currentEmpCanonical = normalizeAttendanceFarmId(employee.farm || employee.farmId, farms);
  if (currentEmpCanonical && segments.length > 0) {
    const lastSeg = segments[segments.length - 1];
    if (lastSeg.canonicalFarmId.toLowerCase() !== currentEmpCanonical.toLowerCase()) {
      const empChangeStart =
        toISODateString(employee.onSiteAttendanceDate) ||
        toISODateString(employee.transferDate) ||
        toISODateString(employee.lastTransferDate);
      if (empChangeStart && empChangeStart >= lastSeg.startDate) {
        lastSeg.endDate = addDaysToISODate(empChangeStart, -1);
        if (lastSeg.startDate > lastSeg.endDate) {
          segments.pop();
        }
        const tailSeg = makeSeg(employee.farm || employee.farmId || '', empChangeStart, '9999-12-31');
        if (tailSeg) segments.push(tailSeg);
      }
    }
  }

  return segments;
}

export type FarmEligibilityErrorCode =
  | 'OK'
  | 'INACTIVE_EMPLOYEE'
  | 'MISSING_FARM'
  | 'BEFORE_JOINING'
  | 'NOT_ASSIGNED_IN_MONTH';

export interface FarmAttendanceEligibilityResult {
  eligible: boolean;
  code: FarmEligibilityErrorCode;
  reason?: string;
  eligibleIntervals?: EmployeeFarmAssignmentSegment[];
}

/**
 * Validates whether an employee is eligible to receive Monthly Attendance for a
 * specific target Farm, Month, and Financial Year based on active status, joining date,
 * and Farm Transfer History effective assignment dates.
 */
export function validateEmployeeFarmAttendanceEligibility(params: {
  employee: Employee;
  targetFarmId: string;
  financialYearId: string;
  month: string;
  transferHistory?: FarmTransferRecord[];
  farms?: Array<Pick<Farm, 'farmId'>>;
}): FarmAttendanceEligibilityResult {
  const {
    employee,
    targetFarmId,
    financialYearId,
    month,
    transferHistory = [],
    farms,
  } = params;

  const empStatus = employee.employmentStatus || employee.employeeStatus || 'Active';
  if (empStatus === 'Inactive') {
    return {
      eligible: false,
      code: 'INACTIVE_EMPLOYEE',
      reason: `${employee.employeeName} (${employee.employeeId}) is Inactive and cannot receive attendance.`,
    };
  }

  const canonicalTarget = normalizeAttendanceFarmId(targetFarmId, farms);
  if (!canonicalTarget) {
    return {
      eligible: false,
      code: 'MISSING_FARM',
      reason: 'Please select a valid target Farm before choosing an employee.',
    };
  }

  const { monthStartISO, monthEndISO } = getMonthDateBounds(financialYearId, month);
  const empJoinISO = toISODateString(employee.joiningDate);

  if (empJoinISO && empJoinISO > monthEndISO) {
    return {
      eligible: false,
      code: 'BEFORE_JOINING',
      reason: `${employee.employeeName} (${employee.employeeId}) joined on ${formatDate(
        empJoinISO
      )}, which is after ${month} (${financialYearId}). Attendance cannot be created before the joining date.`,
    };
  }

  const activeWindowStart =
    empJoinISO && empJoinISO > monthStartISO ? empJoinISO : monthStartISO;
  const activeWindowEnd = monthEndISO;

  const timeline = buildEmployeeFarmTimeline(employee, transferHistory, farms);
  const targetLower = canonicalTarget.toLowerCase();

  const overlapping = timeline.filter(
    (seg) =>
      seg.canonicalFarmId.toLowerCase() === targetLower &&
      seg.startDate <= activeWindowEnd &&
      seg.endDate >= activeWindowStart
  );

  if (overlapping.length === 0) {
    return {
      eligible: false,
      code: 'NOT_ASSIGNED_IN_MONTH',
      reason: `${employee.employeeName} (${employee.employeeId}) has no official Farm assignment or transfer history for Farm ${canonicalTarget} during ${month} (${financialYearId}).`,
    };
  }

  return {
    eligible: true,
    code: 'OK',
    eligibleIntervals: overlapping,
  };
}

export interface FarmScopedDashboardStats {
  totalEmployees: number;
  activeEmployeesCount: number;
  inactiveEmployeesCount: number;
  expectedEligibleCount: number;
  attendanceCreatedCount: number;
  finalizedCount: number;
  unfinalizedCount: number;
  notCreatedCount: number;
  completionPercentage: number;
  recordsForPeriod: AttendanceRecord[];
  activeRecordsForPeriod: AttendanceRecord[];
}

/**
 * Computes Farm-specific Attendance Dashboard statistics strictly scoped to the
 * active Farm ID(s), preventing attendance records from another Farm from inflating
 * or hiding the active Farm's created, finalized, unfinalized, or pending counts.
 */
export function computeFarmScopedAttendanceDashboardStats(params: {
  employees: Employee[]; // Current roster for active farm scope
  eligibleEmployees?: Employee[]; // Current roster + transferred-out employees when available
  attendanceRecords: AttendanceRecord[];
  financialYearId: string;
  month: string;
  userProfile?: UserProfile | null;
  selectedFarmId?: string | null;
  farms?: Array<Pick<Farm, 'farmId'>>;
  transferHistory?: FarmTransferRecord[];
}): FarmScopedDashboardStats {
  const {
    employees = [],
    eligibleEmployees,
    attendanceRecords = [],
    financialYearId,
    month,
    userProfile,
    selectedFarmId,
    farms = [],
    transferHistory = [],
  } = params;

  const rosterEmployees = employees;
  const totalEmployees = rosterEmployees.length;
  const activeRoster = rosterEmployees.filter(
    (e) => (e.employmentStatus || e.employeeStatus || 'Active') === 'Active'
  );
  const inactiveRoster = rosterEmployees.filter(
    (e) => (e.employmentStatus || e.employeeStatus || 'Active') === 'Inactive'
  );

  // Build combined lookup map of all known employees (preserving roster priority)
  const employeeByIdLower = new Map<string, Employee>();
  for (const e of [...rosterEmployees, ...(eligibleEmployees || [])]) {
    const key = String(e?.employeeId || '').trim().toLowerCase();
    if (key && !employeeByIdLower.has(key)) {
      employeeByIdLower.set(key, e);
    }
  }

  const fyLower = String(financialYearId || '').trim().toLowerCase();
  const monthLower = String(month || '').trim().toLowerCase();

  // Determine whether userProfile context is provided or infer single farm scope if needed
  const hasAuthContext = Boolean(userProfile);
  const effectiveScope = userProfile
    ? getEffectiveFarmScopeIds(userProfile, selectedFarmId)
    : selectedFarmId &&
      !['ALL', 'ALL_ASSIGNED'].includes(String(selectedFarmId).trim().toUpperCase())
    ? [String(selectedFarmId).trim()]
    : ('ALL' as const);

  const isRecordFarmInScope = (recordFarmId: string): boolean => {
    const cleanFarm = normalizeAttendanceFarmId(recordFarmId, farms);
    if (!cleanFarm) {
      return effectiveScope === 'ALL';
    }
    if (hasAuthContext) {
      return isInActiveFarmScope(userProfile, selectedFarmId, cleanFarm);
    }
    if (effectiveScope === 'ALL') return true;
    const cleanLower = cleanFarm.toLowerCase();
    return effectiveScope.some(
      (id) => normalizeAttendanceFarmId(id, farms).toLowerCase() === cleanLower
    );
  };

  // Deduplicate period records by exact 4-key identity: Employee + FY + Month + Farm
  const periodMap = new Map<string, AttendanceRecord>();
  for (const r of attendanceRecords) {
    if (!r) continue;
    if (String(r.financialYearId || '').trim().toLowerCase() !== fyLower) continue;
    if (String(r.month || '').trim().toLowerCase() !== monthLower) continue;

    const emp = employeeByIdLower.get(String(r.employeeId || '').trim().toLowerCase());
    const recFarm = normalizeAttendanceFarmId(r.farmId || emp?.farm || '', farms);
    if (!isRecordFarmInScope(recFarm)) continue;

    const key = buildAttendanceDuplicateCompositeKey({
      employeeId: r.employeeId,
      financialYearId: r.financialYearId,
      month: r.month,
      farmId: recFarm,
      farms,
    });
    if (!periodMap.has(key)) {
      periodMap.set(key, r);
    }
  }

  const recordsForPeriod = Array.from(periodMap.values());

  // Filter out records belonging to explicitly Inactive employees
  const activeRecordsForPeriod = recordsForPeriod.filter((r) => {
    const emp = employeeByIdLower.get(String(r.employeeId || '').trim().toLowerCase());
    if (!emp) {
      // Transferred-out historical employee whose record belongs to this Farm
      return true;
    }
    return (emp.employmentStatus || emp.employeeStatus || 'Active') === 'Active';
  });

  const activeRecordKeySet = new Set(
    activeRecordsForPeriod.map((r) => {
      const emp = employeeByIdLower.get(String(r.employeeId || '').trim().toLowerCase());
      return buildAttendanceDuplicateCompositeKey({
        employeeId: r.employeeId,
        financialYearId: r.financialYearId,
        month: r.month,
        farmId: r.farmId || emp?.farm || '',
        farms,
      });
    })
  );

  // Determine expected (employeeId, farmId) pairs in active scope for Not Created count
  const { monthEndISO } = getMonthDateBounds(financialYearId, month);
  const targetFarmScopeList: string[] = (() => {
    if (effectiveScope === 'ALL') {
      const farmSet = new Set<string>();
      for (const f of farms) {
        if (f?.farmId) farmSet.add(normalizeAttendanceFarmId(f.farmId, farms));
      }
      for (const emp of employeeByIdLower.values()) {
        if (emp.farm) farmSet.add(normalizeAttendanceFarmId(emp.farm, farms));
      }
      for (const tf of transferHistory) {
        if (tf.previousFarmId) farmSet.add(normalizeAttendanceFarmId(tf.previousFarmId, farms));
        if (tf.newFarmId) farmSet.add(normalizeAttendanceFarmId(tf.newFarmId, farms));
      }
      return Array.from(farmSet).filter(Boolean);
    }
    return Array.from(
      new Set(effectiveScope.map((id) => normalizeAttendanceFarmId(id, farms)).filter(Boolean))
    );
  })();

  const expectedPairKeys = new Set<string>();
  const transferEmpIds = new Set(
    transferHistory.map((tf) => String(tf?.employeeId || '').trim().toLowerCase()).filter(Boolean)
  );

  for (const emp of employeeByIdLower.values()) {
    const status = emp.employmentStatus || emp.employeeStatus || 'Active';
    if (status !== 'Active') continue;

    const joinISO = toISODateString(emp.joiningDate);
    if (joinISO && joinISO > monthEndISO) continue;

    const empIdLower = String(emp.employeeId || '').trim().toLowerCase();
    const hasTransfers =
      transferEmpIds.has(empIdLower) ||
      Boolean((emp.transferDate || '').trim() || (emp.lastTransferDate || '').trim());

    if (hasTransfers) {
      for (const targetFarm of targetFarmScopeList) {
        const res = validateEmployeeFarmAttendanceEligibility({
          employee: emp,
          targetFarmId: targetFarm,
          financialYearId,
          month,
          transferHistory,
          farms,
        });
        if (res.eligible) {
          expectedPairKeys.add(
            buildAttendanceDuplicateCompositeKey({
              employeeId: emp.employeeId,
              financialYearId,
              month,
              farmId: targetFarm,
              farms,
            })
          );
        }
      }
    } else {
      const empFarm = normalizeAttendanceFarmId(emp.farm || emp.farmId, farms);
      if (empFarm && isRecordFarmInScope(empFarm)) {
        expectedPairKeys.add(
          buildAttendanceDuplicateCompositeKey({
            employeeId: emp.employeeId,
            financialYearId,
            month,
            farmId: empFarm,
            farms,
          })
        );
      }
    }
  }

  // Ensure any already-created active records in scope are also represented in expected set
  for (const key of activeRecordKeySet) {
    expectedPairKeys.add(key);
  }

  let notCreatedCount = 0;
  for (const expectedKey of expectedPairKeys) {
    if (!activeRecordKeySet.has(expectedKey)) {
      notCreatedCount++;
    }
  }

  const attendanceCreatedCount = activeRecordsForPeriod.length;
  const finalizedCount = activeRecordsForPeriod.filter((r) => r.status === 'Finalized').length;
  const unfinalizedCount = activeRecordsForPeriod.filter(
    (r) => r.status === 'Unfinalized' || r.status === 'Pending Finalization'
  ).length;

  const expectedEligibleCount = expectedPairKeys.size;

  const completionPercentage =
    expectedEligibleCount > 0
      ? Math.min(100, Math.round((finalizedCount / expectedEligibleCount) * 100))
      : 0;

  return {
    totalEmployees,
    activeEmployeesCount: activeRoster.length,
    inactiveEmployeesCount: inactiveRoster.length,
    expectedEligibleCount,
    attendanceCreatedCount,
    finalizedCount,
    unfinalizedCount,
    notCreatedCount,
    completionPercentage,
    recordsForPeriod,
    activeRecordsForPeriod,
  };
}

