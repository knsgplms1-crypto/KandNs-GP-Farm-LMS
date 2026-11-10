/**
 * Unified Date Utilities for K&N GP Farm Leave Management System
 * Enforces DD/MM/YYYY display and input standard across all modules.
 */

/**
 * Formats any date (ISO string 'YYYY-MM-DD', ISO timestamp, Date object, or timestamp)
 * into authoritative display string 'DD/MM/YYYY'.
 * Example: '2026-10-06' -> '06/10/2026' (6 October 2026)
 */
export function formatDate(date: string | Date | number | null | undefined, fallback = '—'): string {
  if (date === undefined || date === null || date === '') {
    return fallback;
  }

  // If already in DD/MM/YYYY format, validate and return
  if (typeof date === 'string') {
    const trimmed = date.trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
      return trimmed;
    }
    // Match DD/MM/YYYY with single-digit day or month
    const ddmmyyyySlash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (ddmmyyyySlash) {
      const day = ddmmyyyySlash[1].padStart(2, '0');
      const month = ddmmyyyySlash[2].padStart(2, '0');
      const year = ddmmyyyySlash[3];
      return `${day}/${month}/${year}`;
    }
    // Match YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
    const isoMatch = trimmed.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
    if (isoMatch) {
      const year = isoMatch[1];
      const month = isoMatch[2].padStart(2, '0');
      const day = isoMatch[3].padStart(2, '0');
      return `${day}/${month}/${year}`;
    }
    // Match DD-MM-YYYY
    const ddmmyyyyDash = trimmed.match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);
    if (ddmmyyyyDash) {
      const day = ddmmyyyyDash[1].padStart(2, '0');
      const month = ddmmyyyyDash[2].padStart(2, '0');
      const year = ddmmyyyyDash[3];
      return `${day}/${month}/${year}`;
    }
  }

  // Handle Date instance or numeric timestamp
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) {
    return fallback;
  }

  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Parses any date format (DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, Date object)
 * into standard ISO 'YYYY-MM-DD' for internal calculations, comparisons, and Firestore storage.
 * Explicitly prevents '06/10/2026' from being misinterpreted as 10 June.
 */
export function parseDateToISO(input: string | Date | number | null | undefined): string {
  if (input === undefined || input === null || input === '') {
    return '';
  }

  if (input instanceof Date) {
    if (isNaN(input.getTime())) return '';
    const yyyy = input.getFullYear();
    const mm = String(input.getMonth() + 1).padStart(2, '0');
    const dd = String(input.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  const str = String(input).trim();

  // Match DD/MM/YYYY or DD-MM-YYYY
  const ddmmyyyy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (ddmmyyyy) {
    const day = parseInt(ddmmyyyy[1], 10);
    const month = parseInt(ddmmyyyy[2], 10);
    const year = parseInt(ddmmyyyy[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const dd = String(day).padStart(2, '0');
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  // Match YYYY-MM-DD or YYYY/MM/DD
  const yyyymmdd = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (yyyymmdd) {
    const year = parseInt(yyyymmdd[1], 10);
    const month = parseInt(yyyymmdd[2], 10);
    const day = parseInt(yyyymmdd[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const dd = String(day).padStart(2, '0');
      const mm = String(month).padStart(2, '0');
      const yyyy = String(year);
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  return '';
}

/**
 * Formats a start and end date into a standard 'DD/MM/YYYY → DD/MM/YYYY' range.
 */
export function formatDateRange(
  startDate: string | Date | null | undefined,
  endDate: string | Date | null | undefined,
  separator = ' → '
): string {
  const formattedStart = formatDate(startDate);
  const formattedEnd = formatDate(endDate);
  if (formattedStart === '—' && formattedEnd === '—') return '—';
  if (formattedStart === '—') return formattedEnd;
  if (formattedEnd === '—') return formattedStart;
  return `${formattedStart}${separator}${formattedEnd}`;
}

/**
 * Validates whether a given string is a valid DD/MM/YYYY date.
 */
export function isValidDDMMYYYY(str: string): boolean {
  if (!str) return false;
  const match = str.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return false;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/**
 * Converts ISO 'YYYY-MM-DD' into display 'DD/MM/YYYY'.
 */
export function isoToDDMMYYYY(isoDate: string): string {
  return formatDate(isoDate, '');
}

/**
 * Converts 'DD/MM/YYYY' into ISO 'YYYY-MM-DD'.
 */
export function ddmmyyyyToISO(ddmmyyyy: string): string {
  return parseDateToISO(ddmmyyyy);
}
/**
 * Formats a date string 'YYYY-MM-DD' into 'DD/Mon/YYYY' (e.g., '15/Oct/2026').
 */
export function formatDateToDDMonYYYY(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const iso = parseDateToISO(dateStr);
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  const monthIdx = parseInt(m, 10) - 1;
  return `${d}/${MONTH_NAMES_SHORT[monthIdx]}/${y}`;
}

export const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

export const MONTH_NAMES_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Returns current calendar month and year token in 'YYYY-MM' format (e.g. '2026-10').
 */
export function getCurrentMonthYearToken(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Returns immediately preceding calendar month and year token in 'YYYY-MM' format (e.g. '2026-10').
 * Handles year transitions dynamically (e.g. Nov 2026 -> Oct 2026, Jan 2027 -> Dec 2026).
 */
export function getPreviousMonthYearToken(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = d.getMonth();
  const prevDate = new Date(year, month - 1, 1);
  const prevYear = prevDate.getFullYear();
  const prevMonth = String(prevDate.getMonth() + 1).padStart(2, '0');
  return `${prevYear}-${prevMonth}`;
}

/**
 * Parses any month-year string ('YYYY-MM', 'MMM YYYY', 'Month YYYY', 'MM/YYYY')
 * into standard 'YYYY-MM' token.
 */
export function parseMonthYearToken(input: string | null | undefined): string {
  if (!input) return '';
  const trimmed = input.trim();
  // Match YYYY-MM
  if (/^\d{4}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  // Match YYYY/MM
  if (/^\d{4}\/\d{1,2}$/.test(trimmed)) {
    const [y, m] = trimmed.split('/');
    return `${y}-${m.padStart(2, '0')}`;
  }
  // Match MM/YYYY or MM-YYYY
  const mmyyyy = trimmed.match(/^(\d{1,2})[\/\-](\d{4})$/);
  if (mmyyyy) {
    const month = parseInt(mmyyyy[1], 10);
    const year = mmyyyy[2];
    if (month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}`;
    }
  }
  // Match MMM YYYY or Month YYYY (e.g. "Oct 2026", "October 2026")
  const textMatch = trimmed.match(/^([a-zA-Z]{3,9})[\s,]+(\d{4})$/);
  if (textMatch) {
    const mStr = textMatch[1].toLowerCase().slice(0, 3);
    const year = textMatch[2];
    const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const idx = monthNames.indexOf(mStr);
    if (idx !== -1) {
      return `${year}-${String(idx + 1).padStart(2, '0')}`;
    }
  }
  return '';
}

/**
 * Formats a month token into 'MMM YYYY' display format (e.g. '2026-10' -> 'Oct 2026').
 */
export function formatMonthYearDisplay(monthToken: string | null | undefined): string {
  if (!monthToken) return '';
  const parsed = parseMonthYearToken(monthToken);
  if (!parsed) return '';
  const [yearStr, monthStr] = parsed.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) return monthToken;
  return `${MONTH_NAMES_SHORT[month - 1]} ${year}`;
}

/**
 * Returns the calendar boundary dates for a month:
 * { start: 'YYYY-MM-01', end: 'YYYY-MM-lastDay' }
 */
export function getMonthDateBoundaries(monthToken: string): { start: string; end: string } {
  const normalized = parseMonthYearToken(monthToken) || getCurrentMonthYearToken();
  const [yearStr, monthStr] = normalized.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const end = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  return { start, end };
}

/**
 * Returns the leave period boundaries [startDate, expectedReturnDate) for a leave transaction.
 * Start Date is the beginning of the leave period.
 * Expected Return Date is the return boundary (first day back on duty, excluded from leave).
 */
export function getLeavePeriodBoundaries(rec: {
  leaveStartDate?: string;
  expectedReturnDate?: string;
  leaveEndDate?: string;
  totalLeaveDays?: number;
}): { startDate: string; returnDate: string } | null {
  if (!rec.leaveStartDate) return null;
  const start = parseDateToISO(rec.leaveStartDate);
  if (!start) return null;

  let ret = rec.expectedReturnDate ? parseDateToISO(rec.expectedReturnDate) : '';

  // If expectedReturnDate is missing or not strictly after start:
  if (!ret || ret <= start) {
    if (rec.leaveEndDate) {
      const endIso = parseDateToISO(rec.leaveEndDate);
      if (endIso && endIso >= start) {
        // Return date is the calendar day after leaveEndDate
        const [y, m, d] = endIso.split('-').map(Number);
        const nextDay = new Date(y, m - 1, d + 1);
        const ny = nextDay.getFullYear();
        const nm = String(nextDay.getMonth() + 1).padStart(2, '0');
        const nd = String(nextDay.getDate()).padStart(2, '0');
        ret = `${ny}-${nm}-${nd}`;
      }
    }
  }

  // If still missing or <= start, add totalLeaveDays (minimum 1 day)
  if (!ret || ret <= start) {
    const days = Math.max(1, rec.totalLeaveDays || 1);
    const [y, m, d] = start.split('-').map(Number);
    const nextDay = new Date(y, m - 1, d + days);
    const ny = nextDay.getFullYear();
    const nm = String(nextDay.getMonth() + 1).padStart(2, '0');
    const nd = String(nextDay.getDate()).padStart(2, '0');
    ret = `${ny}-${nm}-${nd}`;
  }

  return { startDate: start, returnDate: ret };
}

/**
 * Determines whether a leave transaction's leave period [Start Date, Expected Return Date)
 * overlaps at least one day within the selected month range [Month From, Month To].
 *
 * Rules:
 * - Month From represents the first day of that month (inclusive).
 * - Month To represents the last day of that month (inclusive).
 * - Leave period is treated as "[Start Date, Expected Return Date)", excluding the Expected Return Date itself.
 * - Overlap condition:
 *     leaveStartDate <= rangeEnd && returnDate > rangeStart
 * - If Month From is later than Month To, returns false (invalid range).
 */
export function isLeaveOverlappingMonthRange(
  rec: {
    leaveStartDate?: string;
    expectedReturnDate?: string;
    leaveEndDate?: string;
    totalLeaveDays?: number;
  },
  monthFrom: string,
  monthTo?: string
): boolean {
  if (!monthFrom && !monthTo) return true;

  const normFrom = monthFrom ? parseMonthYearToken(monthFrom) : '';
  const normTo = monthTo ? parseMonthYearToken(monthTo) : '';

  if (normFrom && normTo && normFrom > normTo) return false;

  const boundaries = getLeavePeriodBoundaries(rec);
  if (!boundaries) return false;

  // Lower date boundary check (Month From)
  if (normFrom) {
    const rangeStart = `${normFrom}-01`;
    if (boundaries.returnDate <= rangeStart) {
      return false;
    }
  }

  // Upper date boundary check (Month To)
  if (normTo) {
    const [toYearStr, toMonthStr] = normTo.split('-');
    const toYear = parseInt(toYearStr, 10);
    const toMonth = parseInt(toMonthStr, 10);
    const daysInToMonth = new Date(toYear, toMonth, 0).getDate();
    const rangeEnd = `${toYear}-${String(toMonth).padStart(2, '0')}-${String(daysInToMonth).padStart(2, '0')}`;
    if (boundaries.startDate > rangeEnd) {
      return false;
    }
  }

  return true;
}

/**
 * Calculates the actual last calendar date of leave given start date and total leave days.
 * Example: start 2026-10-18, 3 days -> 2026-10-20.
 */
export function calculateLeaveEndDate(startStr: string, days: number): string {
  if (!startStr) return '';
  const parsed = parseDateToISO(startStr);
  if (!parsed) return startStr;
  const dCount = Math.max(1, days || 1);
  const [y, m, d] = parsed.split('-').map(Number);
  const date = new Date(y, m - 1, d + dCount - 1);
  const ny = date.getFullYear();
  const nm = String(date.getMonth() + 1).padStart(2, '0');
  const nd = String(date.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

/**
 * Resolves the authoritative leave end date for a leave record.
 * Uses `rec.leaveEndDate` if present; otherwise calculates it from `leaveStartDate` and `totalLeaveDays`.
 * If neither is available, derives it from `expectedReturnDate` (the day prior).
 */
export function getRecordActualLeaveEndDate(rec: {
  leaveStartDate?: string;
  leaveEndDate?: string;
  expectedReturnDate?: string;
  totalLeaveDays?: number;
}): string {
  if (rec.leaveEndDate) {
    const iso = parseDateToISO(rec.leaveEndDate);
    if (iso) return iso;
  }
  if (rec.leaveStartDate && typeof rec.totalLeaveDays === 'number' && rec.totalLeaveDays > 0) {
    return calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays);
  }
  if (rec.expectedReturnDate) {
    const retIso = parseDateToISO(rec.expectedReturnDate);
    if (retIso) {
      const [y, m, d] = retIso.split('-').map(Number);
      const prevDate = new Date(y, m - 1, d - 1);
      const ny = prevDate.getFullYear();
      const nm = String(prevDate.getMonth() + 1).padStart(2, '0');
      const nd = String(prevDate.getDate()).padStart(2, '0');
      return `${ny}-${nm}-${nd}`;
    }
  }
  return rec.leaveStartDate ? parseDateToISO(rec.leaveStartDate) : '';
}

/**
 * Checks whether a proposed leave period [newStartDate, newEndDate] overlaps with an existing leave record's
 * actual leave period [recStartDate, recEndDate].
 *
 * Rules:
 * - Compares new leave's Start Date and End Date exclusively against the existing leave record's actual Leave Start Date and actual Leave End Date.
 * - Expected Return Date (first day back on duty) is EXCLUDED and never used as the leave end boundary for overlap detection.
 * - Overlap condition: newStartDate <= recEndDate && newEndDate >= recStartDate.
 * - A new leave starting on the previous leave's Expected Return Date is ALLOWED because it does not overlap actual leave dates.
 */
export function checkLeaveDateOverlap(
  newStartDate: string,
  newEndDate: string,
  existingRecord: {
    leaveId?: string;
    leaveStartDate?: string;
    leaveEndDate?: string;
    expectedReturnDate?: string;
    totalLeaveDays?: number;
    status?: string;
  }
): { isOverlapping: boolean; actualStartDate: string; actualEndDate: string } {
  const normNewStart = parseDateToISO(newStartDate);
  const normNewEnd = parseDateToISO(newEndDate);
  const recStart = existingRecord.leaveStartDate ? parseDateToISO(existingRecord.leaveStartDate) : '';
  const recEnd = getRecordActualLeaveEndDate(existingRecord);

  if (!normNewStart || !normNewEnd || !recStart || !recEnd) {
    return { isOverlapping: false, actualStartDate: recStart, actualEndDate: recEnd };
  }

  const isOverlapping = normNewStart <= recEnd && normNewEnd >= recStart;
  return {
    isOverlapping,
    actualStartDate: recStart,
    actualEndDate: recEnd,
  };
}

/**
 * Finds the first conflicting active leave record that overlaps with the proposed leave dates.
 * Filters out records with status 'Returned', 'Cancelled', or 'Rejected'.
 */
export function findConflictingLeaveRecord<T extends {
  leaveId?: string;
  employeeId?: string;
  leaveStartDate?: string;
  leaveEndDate?: string;
  expectedReturnDate?: string;
  totalLeaveDays?: number;
  status?: string;
}>(
  newStartDate: string,
  newEndDate: string,
  records: T[],
  employeeId?: string
): { conflictingRecord: T; actualStartDate: string; actualEndDate: string; errorMessage: string } | null {
  if (!newStartDate || !newEndDate || !records || records.length === 0) return null;

  for (const rec of records) {
    if (employeeId && rec.employeeId && rec.employeeId !== employeeId) continue;
    const st = String(rec.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'rejected' || st === 'deleted') continue;

    const overlap = checkLeaveDateOverlap(newStartDate, newEndDate, rec);
    if (overlap.isOverlapping) {
      return {
        conflictingRecord: rec,
        actualStartDate: overlap.actualStartDate,
        actualEndDate: overlap.actualEndDate,
        errorMessage: `Dates overlap with an existing leave record (${rec.leaveId || 'Record'}: ${formatDate(overlap.actualStartDate)} to ${formatDate(overlap.actualEndDate)}).`,
      };
    }
  }
  return null;
}

/**
 * Formats a date string 'YYYY-MM-DD' into 'DD-Mon-YYYY' (e.g. '25-Oct-2026').
 */
export function formatPeriodDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const iso = parseDateToISO(dateStr);
  if (!iso) return dateStr;
  const [y, m, d] = iso.split('-');
  const monthIdx = parseInt(m, 10) - 1;
  return `${d}-${MONTH_NAMES_SHORT[monthIdx]}-${y}`;
}

/**
 * Returns the calendar day immediately preceding the given date (ISO 'YYYY-MM-DD').
 */
export function getPreviousCalendarDay(dateStr: string): string {
  const iso = parseDateToISO(dateStr);
  if (!iso) return dateStr;
  const [y, m, d] = iso.split('-').map(Number);
  const prevDate = new Date(y, m - 1, d - 1);
  const ny = prevDate.getFullYear();
  const nm = String(prevDate.getMonth() + 1).padStart(2, '0');
  const nd = String(prevDate.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

/**
 * Returns the calendar day immediately following the given date (ISO 'YYYY-MM-DD').
 */
export function getNextCalendarDay(dateStr: string): string {
  const iso = parseDateToISO(dateStr);
  if (!iso) return dateStr;
  const [y, m, d] = iso.split('-').map(Number);
  const nextDate = new Date(y, m - 1, d + 1);
  const ny = nextDate.getFullYear();
  const nm = String(nextDate.getMonth() + 1).padStart(2, '0');
  const nd = String(nextDate.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

/**
 * Calculates smart default Leave Start Date based on an employee's existing Leave Transactions.
 * Logic:
 * - Scenario A: No valid previous Leave Transactions -> Current Local Date + 1 Day.
 * - Scenario B: Latest Leave End Date is today or in the future -> Latest Leave End Date + 1 Day.
 * - Scenario C: All previous leaves ended in the past (< today) -> Current Local Date + 1 Day.
 * Excludes Cancelled, Rejected, or Deleted records.
 */
export function calculateSmartDefaultLeaveStartDate(
  employeeId: string,
  records: any[],
  transactions: any[],
  todayIso: string = new Date().toISOString().split('T')[0]
): string {
  const tomorrowIso = getNextCalendarDay(todayIso);
  if (!employeeId) return tomorrowIso;

  const normEmpId = employeeId.trim().toLowerCase();
  const validEndDates: string[] = [];

  const processRecord = (rec: any) => {
    if (!rec) return;
    const emp = String(rec.employeeId || '').trim().toLowerCase();
    if (emp !== normEmpId) return;

    const st = String(rec.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'rejected' || st === 'deleted') return;

    const endDateIso = getRecordActualLeaveEndDate(rec);
    if (endDateIso) {
      validEndDates.push(endDateIso);
    }
  };

  (records || []).forEach(processRecord);
  (transactions || []).forEach(processRecord);

  if (validEndDates.length === 0) {
    return tomorrowIso;
  }

  // Find latest Leave End Date
  validEndDates.sort((a, b) => b.localeCompare(a));
  const latestLeaveEndDate = validEndDates[0];

  if (latestLeaveEndDate >= todayIso) {
    return getNextCalendarDay(latestLeaveEndDate);
  } else {
    return tomorrowIso;
  }
}


/**
 * Resolves the Active Leave End Date for an employee.
 * Rules:
 * 1. If the employee has an active leave and no later scheduled leave, returns the active leave's end date.
 * 2. If the employee has a later scheduled leave, returns that scheduled leave's end date instead.
 * 3. If multiple scheduled leaves exist, returns the latest relevant scheduled assignment's end date.
 * 4. Excludes cancelled, rejected, deleted, or otherwise ineligible leave records (or returned/closed records).
 * 5. If no eligible active or scheduled leave exists, returns empty string ('').
 * 6. Uses actual leave start and end dates (not transaction creation timestamps).
 */
export function getActiveOrLatestScheduledLeaveEndDate(options: {
  employeeId: string;
  records: any[];
  closures?: any[];
  extensions?: any[];
  referenceDate?: string;
}): string {
  const { employeeId, records = [], closures = [], extensions = [], referenceDate } = options;
  if (!employeeId) return '';
  const normEmpId = employeeId.trim().toLowerCase();
  const todayStr = referenceDate || new Date().toISOString().split('T')[0];

  // Map of closures for fast lookup
  const closedLeaveIds = new Set<string>();
  closures.forEach((c) => {
    if (c?.leaveId) closedLeaveIds.add(String(c.leaveId));
  });

  // Filter eligible active and scheduled records for this employee
  const candidateAssignments: {
    leaveId: string;
    startDate: string;
    endDate: string;
    isScheduled: boolean;
    isActive: boolean;
  }[] = [];

  for (const rec of records) {
    if (!rec) continue;
    const emp = String(rec.employeeId || '').trim().toLowerCase();
    if (emp !== normEmpId) continue;

    const st = String(rec.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'rejected') continue;
    if (st === 'returned' || st === 'closed') continue;
    if (rec.leaveId && closedLeaveIds.has(String(rec.leaveId))) continue;
    if (rec.actualReturnDate) continue;

    const startDate = parseDateToISO(rec.leaveStartDate);
    if (!startDate) continue;

    // Resolve end date considering extensions
    let endDate = '';
    const matchingExts = extensions.filter(
      (e) => (e?.leaveId && e.leaveId === rec.leaveId) || (rec.leaveId && e?.extensionId?.startsWith(rec.leaveId))
    );
    if (matchingExts.length > 0) {
      const sortedExts = [...matchingExts].sort((a, b) =>
        String(b.newExpectedReturnDate || '').localeCompare(String(a.newExpectedReturnDate || ''))
      );
      if (sortedExts[0]?.newExpectedReturnDate) {
        endDate = getPreviousCalendarDay(sortedExts[0].newExpectedReturnDate);
      }
    }

    if (!endDate) {
      endDate = getRecordActualLeaveEndDate(rec);
    }
    if (!endDate) {
      endDate = startDate;
    }

    const isScheduled = st === 'scheduled' || startDate > todayStr;
    const isActive = st === 'active' || st === 'overdue' || (startDate <= todayStr && endDate >= todayStr);

    if (isScheduled || isActive) {
      candidateAssignments.push({
        leaveId: rec.leaveId || '',
        startDate,
        endDate,
        isScheduled,
        isActive,
      });
    }
  }

  if (candidateAssignments.length === 0) return '';

  const scheduledAssignments = candidateAssignments.filter((a) => a.isScheduled);
  const activeAssignments = candidateAssignments.filter((a) => a.isActive);

  // If there are scheduled leaves, find the latest scheduled leave
  if (scheduledAssignments.length > 0) {
    scheduledAssignments.sort((a, b) => {
      if (a.endDate !== b.endDate) return b.endDate.localeCompare(a.endDate);
      return b.startDate.localeCompare(a.startDate);
    });
    const latestScheduled = scheduledAssignments[0];

    // If there is also an active leave
    if (activeAssignments.length > 0) {
      activeAssignments.sort((a, b) => b.endDate.localeCompare(a.endDate));
      const latestActive = activeAssignments[0];
      // Rule 1: If active leave and no later scheduled leave, display active leave's end date
      // Rule 2: If later scheduled leave, display that scheduled leave's end date
      if (latestScheduled.endDate > latestActive.endDate) {
        return latestScheduled.endDate;
      }
      return latestActive.endDate;
    }

    // Only scheduled leaves exist
    return latestScheduled.endDate;
  }

  // Only active leaves exist
  if (activeAssignments.length > 0) {
    activeAssignments.sort((a, b) => b.endDate.localeCompare(a.endDate));
    return activeAssignments[0].endDate;
  }

  return '';
}

export interface ComprehensiveOverlapConflict {
  conflictingRecord: any;
  leaveTypeDisplay: string;
  actualStartDate: string;
  actualEndDate: string;
  errorMessage: string;
}

/**
 * Validates a proposed leave start date and optional duration against all relevant existing leave assignments
 * and transactions (active, scheduled, completed, closed, historical).
 *
 * Rules:
 * - Checks whether proposed date / period overlaps with an existing leave period.
 * - Inspects active leaves, scheduled leaves, completed transactions, and closure records.
 * - Avoids double-counting assignments, transactions, and closures for the same underlying leave.
 * - Excludes cancelled and rejected records.
 * - Identifies conflicting leave type and date range in the message.
 */
export function checkComprehensiveLeaveOverlap(options: {
  employeeId: string;
  leaveStartDate: string;
  totalDays?: number;
  records: any[];
  closures?: any[];
  extensions?: any[];
  transactions?: any[];
  leaveTypes?: any[];
}): ComprehensiveOverlapConflict | null {
  const {
    employeeId,
    leaveStartDate,
    totalDays = 0,
    records = [],
    closures = [],
    extensions = [],
    transactions = [],
    leaveTypes = [],
  } = options;

  if (!employeeId || !leaveStartDate) return null;
  const proposedStart = parseDateToISO(leaveStartDate);
  if (!proposedStart) return null;

  const count = Math.max(0, totalDays || 0);
  const proposedEnd = count > 1 ? calculateLeaveEndDate(proposedStart, count) : proposedStart;

  const normEmpId = employeeId.trim().toLowerCase();

  // Create a type mapping helper for leaveType display
  const ltMap = new Map<string, string>();
  (leaveTypes || []).forEach((lt) => {
    if (lt?.leaveTypeId) {
      ltMap.set(lt.leaveTypeId, lt.leaveCode || lt.leaveTypeName || lt.leaveTypeId);
    }
  });

  // Extract helper for leave type display from record
  const extractLeaveTypeDisplay = (rec: any): string => {
    if (Array.isArray(rec?.selectedLeaveTypes) && rec.selectedLeaveTypes.length > 0) {
      const names = rec.selectedLeaveTypes
        .map((x: any) => x.leaveCode || x.leaveTypeName || ltMap.get(x.leaveTypeId) || x.leaveTypeId)
        .filter(Boolean);
      if (names.length > 0) return names.join(', ');
    }
    if (Array.isArray(rec?.leaveTypes) && rec.leaveTypes.length > 0) {
      const names = rec.leaveTypes
        .map((x: any) => x.leaveCode || x.leaveTypeName || ltMap.get(x.leaveTypeId) || x.leaveTypeId)
        .filter(Boolean);
      if (names.length > 0) return names.join(', ');
    }
    if (rec?.leaveTypeId && ltMap.has(rec.leaveTypeId)) {
      return ltMap.get(rec.leaveTypeId)!;
    }
    if (rec?.leaveTypeName) return rec.leaveTypeName;
    if (rec?.leaveType) return rec.leaveType;
    if (rec?.leaveCode) return rec.leaveCode;
    return 'Leave';
  };

  // Group unified records by leaveId to avoid double-counting
  const unifiedMap = new Map<string, any>();

  const processRecord = (rec: any, source: 'record' | 'transaction' | 'closure') => {
    if (!rec) return;
    const emp = String(rec.employeeId || '').trim().toLowerCase();
    if (emp !== normEmpId) return;

    const st = String(rec.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'rejected') return;

    const leaveId = rec.leaveId || rec.id || `${rec.employeeId}_${rec.leaveStartDate}_${rec.expectedReturnDate}`;
    const existing = unifiedMap.get(leaveId) || {
      leaveId,
      employeeId: rec.employeeId,
      sources: new Set<string>(),
      extensions: [],
    };

    existing.sources.add(source);
    if (rec.leaveStartDate && !existing.leaveStartDate) existing.leaveStartDate = rec.leaveStartDate;
    if (rec.leaveEndDate && !existing.leaveEndDate) existing.leaveEndDate = rec.leaveEndDate;
    if (rec.expectedReturnDate && !existing.expectedReturnDate) existing.expectedReturnDate = rec.expectedReturnDate;
    if (rec.actualReturnDate && !existing.actualReturnDate) existing.actualReturnDate = rec.actualReturnDate;
    if (rec.status && !existing.status) existing.status = rec.status;
    if (rec.totalLeaveDays && !existing.totalLeaveDays) existing.totalLeaveDays = rec.totalLeaveDays;

    if (!existing.leaveTypeDisplay) {
      const display = extractLeaveTypeDisplay(rec);
      if (display && display !== 'Leave') existing.leaveTypeDisplay = display;
    }

    unifiedMap.set(leaveId, existing);
  };

  records.forEach((r) => processRecord(r, 'record'));
  transactions.forEach((t) => processRecord(t, 'transaction'));
  closures.forEach((c) => {
    if (!c) return;
    const emp = String(c.employeeId || '').trim().toLowerCase();
    if (emp !== normEmpId) return;
    const leaveId = c.leaveId;
    if (leaveId && unifiedMap.has(leaveId)) {
      const existing = unifiedMap.get(leaveId);
      existing.hasClosure = true;
      if (c.actualReturnDate) existing.actualReturnDate = c.actualReturnDate;
    } else {
      processRecord(c, 'closure');
    }
  });

  // Attach extensions
  extensions.forEach((e) => {
    if (!e) return;
    const emp = String(e.employeeId || '').trim().toLowerCase();
    if (emp !== normEmpId) return;
    if (e.leaveId && unifiedMap.has(e.leaveId)) {
      unifiedMap.get(e.leaveId).extensions.push(e);
    }
  });

  // Evaluate overlaps across unified records using original Leave End Date
  let latestRecEnd = '';
  let latestConflictingRecord: any = null;

  for (const unified of unifiedMap.values()) {
    const st = String(unified.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'rejected' || st === 'deleted') continue;

    const recStart = parseDateToISO(unified.leaveStartDate);
    if (!recStart) continue;

    // Resolve authoritative Leave End Date stored in transaction (NEVER use Actual Return Date from Leave Closure)
    let recEnd = '';

    // Check extensions if present
    if (unified.extensions && unified.extensions.length > 0) {
      const sorted = [...unified.extensions].sort((a, b) =>
        String(b.newExpectedReturnDate || '').localeCompare(String(a.newExpectedReturnDate || ''))
      );
      if (sorted[0]?.newExpectedReturnDate) {
        recEnd = getPreviousCalendarDay(sorted[0].newExpectedReturnDate);
      }
    }

    // Use original Leave End Date stored in transaction
    if (!recEnd) {
      recEnd = getRecordActualLeaveEndDate(unified);
    }
    if (!recEnd) {
      recEnd = recStart;
    }

    if (!latestRecEnd || recEnd > latestRecEnd) {
      latestRecEnd = recEnd;
      latestConflictingRecord = unified;
    }

    // Direct interval overlap check: proposedStart <= recEnd && proposedEnd >= recStart
    if (proposedStart <= recEnd && proposedEnd >= recStart) {
      const ltDisplay = unified.leaveTypeDisplay || extractLeaveTypeDisplay(unified) || 'AL';
      const startDisplay = formatPeriodDate(recStart);
      const endDisplay = formatPeriodDate(recEnd);
      const earliestPermitted = getNextCalendarDay(recEnd);
      const earliestDisplay = formatPeriodDate(earliestPermitted);
      return {
        conflictingRecord: unified,
        leaveTypeDisplay: ltDisplay,
        actualStartDate: recStart,
        actualEndDate: recEnd,
        errorMessage: `Selected Leave Start Date overlaps with an existing leave record (Leave Type: ${ltDisplay}, Existing Period: ${startDisplay} to ${endDisplay}). Earliest permitted Leave Start Date is ${earliestDisplay}.`,
      };
    }
  }

  // Enforce Validation Rule: New Leave Start Date >= Latest Existing Leave End Date + 1 Calendar Day
  if (latestRecEnd && proposedStart <= latestRecEnd) {
    const ltDisplay = latestConflictingRecord
      ? latestConflictingRecord.leaveTypeDisplay || extractLeaveTypeDisplay(latestConflictingRecord)
      : 'Leave';
    const recStart = latestConflictingRecord?.leaveStartDate ? parseDateToISO(latestConflictingRecord.leaveStartDate) : '';
    const startDisplay = recStart ? formatPeriodDate(recStart) : '';
    const endDisplay = formatPeriodDate(latestRecEnd);
    const earliestPermitted = getNextCalendarDay(latestRecEnd);
    const earliestDisplay = formatPeriodDate(earliestPermitted);

    return {
      conflictingRecord: latestConflictingRecord,
      leaveTypeDisplay: ltDisplay,
      actualStartDate: recStart,
      actualEndDate: latestRecEnd,
      errorMessage: `Selected Leave Start Date overlaps with an existing leave record (${ltDisplay}: ${startDisplay ? startDisplay + ' to ' : ''}${endDisplay}). Earliest permitted Leave Start Date is ${earliestDisplay}.`,
    };
  }

  return null;
}




