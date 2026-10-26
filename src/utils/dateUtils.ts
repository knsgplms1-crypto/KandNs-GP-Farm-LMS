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
  monthTo: string
): boolean {
  if (!monthFrom || !monthTo) return true;
  const normFrom = parseMonthYearToken(monthFrom);
  const normTo = parseMonthYearToken(monthTo);
  if (!normFrom || !normTo) return true;

  if (normFrom > normTo) return false;

  const boundaries = getLeavePeriodBoundaries(rec);
  if (!boundaries) return false;

  const rangeStart = `${normFrom}-01`;
  const [toYearStr, toMonthStr] = normTo.split('-');
  const toYear = parseInt(toYearStr, 10);
  const toMonth = parseInt(toMonthStr, 10);
  const daysInToMonth = new Date(toYear, toMonth, 0).getDate();
  const rangeEnd = `${toYear}-${String(toMonth).padStart(2, '0')}-${String(daysInToMonth).padStart(2, '0')}`;

  return boundaries.startDate <= rangeEnd && boundaries.returnDate > rangeStart;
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
    if (st === 'returned' || st === 'cancelled' || st === 'rejected') continue;

    const overlap = checkLeaveDateOverlap(newStartDate, newEndDate, rec);
    if (overlap.isOverlapping) {
      return {
        conflictingRecord: rec,
        actualStartDate: overlap.actualStartDate,
        actualEndDate: overlap.actualEndDate,
        errorMessage: `Dates overlap with an existing active leave record (${rec.leaveId || 'Record'}: ${formatDate(overlap.actualStartDate)} to ${formatDate(overlap.actualEndDate)}).`,
      };
    }
  }
  return null;
}



