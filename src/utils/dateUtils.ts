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
