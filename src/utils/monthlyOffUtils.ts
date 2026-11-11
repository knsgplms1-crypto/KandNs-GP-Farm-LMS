import { Employee, LeaveRecord, LeaveExtension, LeaveClosure, LeaveType, CarryForwardRecord, EmployeeQuota, DesignationMonthlyOffConfig, LeaveForfeitureRecord } from '../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../constants';
import { calculateEmployeeServiceDays } from './serviceCalculator';
import { getFinancialYearDateRange, getFinancialYearFromDate } from './leaveCalculations';

export type MonthlyOffTokenState = 'LOCKED' | 'EARNED_AVAILABLE' | 'CONSUMED' | 'CARRIED_FORWARD';

export const getPreviousFinancialYearId = (currentFYId: string): string => {
  const match = currentFYId.match(/FY-(\d{4})-(\d{2})/);
  if (!match) return 'FY-2025-26';
  const start = parseInt(match[1], 10);
  const prevStart = start - 1;
  const prevEnd = String(start).slice(-2);
  return `FY-${prevStart}-${prevEnd}`;
};

export const getFinancialYearFromToken = (token: string): string => {
  if (!token) return 'FY-2026-27';
  if (token.startsWith('CF_')) {
    const parts = token.split('_');
    if (parts.length >= 2 && parts[1].startsWith('FY-')) {
      return parts[1];
    }
  }
  const match = token.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const startYear = month >= 7 ? year : year - 1;
    const endYearStr = String(startYear + 1).slice(-2);
    return `FY-${startYear}-${endYearStr}`;
  }
  return 'FY-2026-27';
};

export const getCarriedForwardMonthlyOffToken = (
  sourceFinancialYearId: string,
  targetFinancialYearId: string,
  leaveTypeIdOrMonth: string,
  index?: number
): string => {
  const suffix = index !== undefined ? `_${index}` : '';
  return `CF_${sourceFinancialYearId}_${targetFinancialYearId}_${leaveTypeIdOrMonth}${suffix}`;
};

export interface MonthMappingInfo {
  monthName: string; // 'July', 'August', etc.
  leaveTypeName: string; // 'July Off', 'August Off', etc.
  monthNumber: number; // Calendar month: 7, 8, ..., 12, 1, ..., 6
  monthToken: string; // '07', '08', ..., '12', '01', ..., '06'
  fyMonthOrder: number; // 1 to 12 in July-to-June sequence
  yearOffset: number; // 0 for Jul-Dec, 1 for Jan-Jun
  canonicalId: string; // 'LT-MO-JUL'
  canonicalCode: string; // 'JUL-OFF'
}

/**
 * Canonical 12 Monthly Off mappings ordered in July-to-June Financial Year sequence.
 */
export const CANONICAL_MONTH_MAPPINGS: readonly MonthMappingInfo[] = [
  { monthName: 'July', leaveTypeName: 'Jul Off', monthNumber: 7, monthToken: '07', fyMonthOrder: 1, yearOffset: 0, canonicalId: 'LT-MO-JUL', canonicalCode: 'JUL-OFF' },
  { monthName: 'August', leaveTypeName: 'Aug Off', monthNumber: 8, monthToken: '08', fyMonthOrder: 2, yearOffset: 0, canonicalId: 'LT-MO-AUG', canonicalCode: 'AUG-OFF' },
  { monthName: 'September', leaveTypeName: 'Sep Off', monthNumber: 9, monthToken: '09', fyMonthOrder: 3, yearOffset: 0, canonicalId: 'LT-MO-SEP', canonicalCode: 'SEP-OFF' },
  { monthName: 'October', leaveTypeName: 'Oct Off', monthNumber: 10, monthToken: '10', fyMonthOrder: 4, yearOffset: 0, canonicalId: 'LT-MO-OCT', canonicalCode: 'OCT-OFF' },
  { monthName: 'November', leaveTypeName: 'Nov Off', monthNumber: 11, monthToken: '11', fyMonthOrder: 5, yearOffset: 0, canonicalId: 'LT-MO-NOV', canonicalCode: 'NOV-OFF' },
  { monthName: 'December', leaveTypeName: 'Dec Off', monthNumber: 12, monthToken: '12', fyMonthOrder: 6, yearOffset: 0, canonicalId: 'LT-MO-DEC', canonicalCode: 'DEC-OFF' },
  { monthName: 'January', leaveTypeName: 'Jan Off', monthNumber: 1, monthToken: '01', fyMonthOrder: 7, yearOffset: 1, canonicalId: 'LT-MO-JAN', canonicalCode: 'JAN-OFF' },
  { monthName: 'February', leaveTypeName: 'Feb Off', monthNumber: 2, monthToken: '02', fyMonthOrder: 8, yearOffset: 1, canonicalId: 'LT-MO-FEB', canonicalCode: 'FEB-OFF' },
  { monthName: 'March', leaveTypeName: 'Mar Off', monthNumber: 3, monthToken: '03', fyMonthOrder: 9, yearOffset: 1, canonicalId: 'LT-MO-MAR', canonicalCode: 'MAR-OFF' },
  { monthName: 'April', leaveTypeName: 'Apr Off', monthNumber: 4, monthToken: '04', fyMonthOrder: 10, yearOffset: 1, canonicalId: 'LT-MO-APR', canonicalCode: 'APR-OFF' },
  { monthName: 'May', leaveTypeName: 'May Off', monthNumber: 5, monthToken: '05', fyMonthOrder: 11, yearOffset: 1, canonicalId: 'LT-MO-MAY', canonicalCode: 'MAY-OFF' },
  { monthName: 'June', leaveTypeName: 'Jun Off', monthNumber: 6, monthToken: '06', fyMonthOrder: 12, yearOffset: 1, canonicalId: 'LT-MO-JUN', canonicalCode: 'JUN-OFF' },
] as const;

/**
 * Determines whether a category string corresponds to Monthly Off Leaves.
 */
export const isMonthlyOffCategory = (categoryOrItem?: string | LeaveType | { category?: string; leaveTypeName?: string } | null): boolean => {
  if (!categoryOrItem) return false;
  if (typeof categoryOrItem === 'object') {
    const id = ((categoryOrItem as any).leaveTypeId || '').toUpperCase().trim();
    const cat = ((categoryOrItem as any).category || '').toLowerCase().trim();
    const name = ((categoryOrItem as any).leaveTypeName || '').toLowerCase().trim();

    if (
      id === 'LT-001' || id === 'LT-002' || id === 'LT-003' || id === 'LT-004' || id === 'LT-005' ||
      id.startsWith('LT-GZ') || id.startsWith('LT-ISL') ||
      cat === 'card leaves' || cat === 'gazetted leaves' || cat === 'islamic holidays' || cat === 'eid leaves'
    ) {
      return false;
    }
    return cat.includes('monthly') || name.includes('monthly off') || id === MONTHLY_OFF_LEAVE_TYPE_ID || id.startsWith('LT-MO');
  }

  const lower = String(categoryOrItem).toLowerCase().trim();
  if (
    lower === 'card leaves' ||
    lower === 'card leave' ||
    lower === 'gazetted leaves' ||
    lower === 'gazetted leave' ||
    lower === 'islamic holidays' ||
    lower === 'eid leaves'
  ) {
    return false;
  }
  return lower === 'monthly off leaves' || lower === 'monthly off' || lower === 'monthly' || lower.includes('monthly');
};

/**
 * Resolves stable month metadata for any given LeaveType or string identifier.
 * Supports explicit metadata fields (monthNumber, monthToken, fyMonthOrder), canonical IDs,
 * leave codes (e.g. JUL-OFF, JAN-OFF), and names (e.g. July Off, Jan Off, etc.).
 * Returns null if the item is not a month-specific leave type (or is the legacy aggregate LT-MO).
 */
export const resolveMonthlyOffMetadata = (
  ltOrIdentifier: Partial<LeaveType> | string | number | null | undefined
): MonthMappingInfo | null => {
  if (ltOrIdentifier === null || ltOrIdentifier === undefined) return null;

  if (typeof ltOrIdentifier === 'number') {
    return CANONICAL_MONTH_MAPPINGS.find((m) => m.monthNumber === ltOrIdentifier) || null;
  }

  if (typeof ltOrIdentifier === 'string') {
    const id = ltOrIdentifier.trim();
    if (id === MONTHLY_OFF_LEAVE_TYPE_ID) return null; // Legacy aggregate container
    // Check if format is YYYY-MM (e.g. '2026-07')
    const ymMatch = id.match(/^\d{4}-(\d{2})/);
    if (ymMatch) {
      const monthPart = ymMatch[1];
      const foundByMonthPart = CANONICAL_MONTH_MAPPINGS.find((m) => m.monthToken === monthPart);
      if (foundByMonthPart) return foundByMonthPart;
    }
    const found = CANONICAL_MONTH_MAPPINGS.find(
      (m) =>
        m.canonicalId.toLowerCase() === id.toLowerCase() ||
        m.canonicalCode.toLowerCase() === id.toLowerCase() ||
        m.leaveTypeName.toLowerCase() === id.toLowerCase() ||
        m.monthName.toLowerCase() === id.toLowerCase() ||
        m.monthToken === id ||
        id.toLowerCase().startsWith(m.monthName.toLowerCase().slice(0, 3))
    );
    return found || null;
  }

  const lt = ltOrIdentifier;
  if (lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID) return null; // Legacy aggregate container

  // 1. Direct metadata match
  if (lt.monthNumber !== undefined && lt.monthNumber >= 1 && lt.monthNumber <= 12) {
    const found = CANONICAL_MONTH_MAPPINGS.find((m) => m.monthNumber === lt.monthNumber);
    if (found) return found;
  }
  if (lt.monthToken) {
    const padToken = String(lt.monthToken).padStart(2, '0');
    const found = CANONICAL_MONTH_MAPPINGS.find((m) => m.monthToken === padToken);
    if (found) return found;
  }
  if (lt.fyMonthOrder !== undefined && lt.fyMonthOrder >= 1 && lt.fyMonthOrder <= 12) {
    const found = CANONICAL_MONTH_MAPPINGS.find((m) => m.fyMonthOrder === lt.fyMonthOrder);
    if (found) return found;
  }

  // 2. ID / Code / Name match
  const testStrings = [lt.leaveTypeId || '', lt.leaveCode || '', lt.leaveTypeName || '']
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);

  for (const mapping of CANONICAL_MONTH_MAPPINGS) {
    const mCanonicalId = mapping.canonicalId.toLowerCase();
    const mCanonicalCode = mapping.canonicalCode.toLowerCase();
    const mFullName = mapping.leaveTypeName.toLowerCase();
    const mShortName = mapping.monthName.toLowerCase();
    const mPrefix = mShortName.slice(0, 3); // 'jul', 'aug', etc.

    for (const test of testStrings) {
      if (
        test === mCanonicalId ||
        test === mCanonicalCode ||
        test === mFullName ||
        test === mShortName ||
        test.includes(mFullName) ||
        test.startsWith(mPrefix) ||
        (test.includes(mPrefix) && test.includes('off'))
      ) {
        return mapping;
      }
    }
  }

  return null;
};

/**
 * Checks whether a LeaveType or allocation is a Monthly Off Leave Type.
 */
export const isMonthlyOffLeaveType = (lt: Partial<LeaveType> | any | null | undefined): boolean => {
  if (!lt) return false;
  const id = (typeof lt === 'string' ? lt.trim() : (lt.leaveTypeId || lt.id || '')).toUpperCase().trim();
  const name = (typeof lt === 'string' ? lt.trim() : (lt.leaveTypeName || lt.name || '')).toLowerCase().trim();
  const cat = (typeof lt === 'object' ? (lt.category || '') : '').toLowerCase().trim();
  const code = (typeof lt === 'object' ? (lt.leaveCode || '') : '').toUpperCase().trim();

  // STRICT NEGATIVE: Card Leaves (AL, CL, SL, LWP), Gazetted, and Islamic Holidays are NEVER Monthly Off!
  if (
    id === 'LT-001' || id === 'LT-002' || id === 'LT-003' || id === 'LT-004' || id === 'LT-005' ||
    id.startsWith('LT-GZ') || id.startsWith('LT-ISL') ||
    code === 'AL' || code === 'CL' || code === 'SL' || code === 'LWP' ||
    cat === 'card leaves' || cat === 'gazetted leaves' || cat === 'islamic holidays' || cat === 'eid leaves' ||
    name === 'al' || name === 'annual leave' || name === 'annual leaves' ||
    name === 'cl' || name === 'casual leave' || name === 'sl' || name === 'sick leave' ||
    name === 'lwp' || name === 'leave without pay' || name === 'card leave' || name === 'card leaves' ||
    name.includes('gazetted') || name.includes('islamic') || name.includes('eid') ||
    name === 'muharram' || name === 'rabi_ul_awwal' || name === 'eid_ul_fitr' || name === 'eid_ul_adha'
  ) {
    return false;
  }

  if (id === MONTHLY_OFF_LEAVE_TYPE_ID || (id.startsWith('LT-MO') && id !== 'LT-003')) return true;
  if (isMonthlyOffCategory(cat)) return true;
  if (name === 'monthly off' || name.includes('monthly off') || name === 'monthly leave' || name.includes('monthly leave')) return true;
  if (code.endsWith('-OFF') || code === 'MO-OFF' || code === 'MO' || code === 'LT-MO' || code.startsWith('LT-MO-')) return true;
  for (const m of ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']) {
    if (name.includes(m) && name.includes('off')) return true;
  }
  return resolveMonthlyOffMetadata(lt) !== null;
};

/**
 * Resolves the authoritative configured Minimum Service Required for Monthly Off.
 * Checks specific month LeaveType, canonical aggregate LT-MO, or any configured Monthly Off LeaveType.
 * Defaults to 30 if no specific configuration is found.
 */
export const getMonthlyOffMinimumServiceDays = (
  leaveTypes?: Partial<LeaveType>[] | null,
  tokenOrMonthNumber?: string | number | null
): number => {
  if (!leaveTypes || leaveTypes.length === 0) return 30;

  if (tokenOrMonthNumber !== undefined && tokenOrMonthNumber !== null) {
    const meta = resolveMonthlyOffMetadata(tokenOrMonthNumber as any);
    if (meta) {
      const specific = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === meta.canonicalId ||
          lt.leaveCode === meta.canonicalCode ||
          (resolveMonthlyOffMetadata(lt)?.monthNumber === meta.monthNumber)
      );
      if (typeof specific?.minimumServiceDays === 'number' && !isNaN(specific.minimumServiceDays)) {
        return Math.max(0, specific.minimumServiceDays);
      }
    }
  }

  // Look for canonical or aggregate Monthly Off type
  const moAggregate = leaveTypes.find((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
  if (typeof moAggregate?.minimumServiceDays === 'number' && !isNaN(moAggregate.minimumServiceDays)) {
    return Math.max(0, moAggregate.minimumServiceDays);
  }

  // Fallback to any active Monthly Off leave type with configured minimumServiceDays
  const anyActiveMo = leaveTypes.find(
    (lt) => isMonthlyOffLeaveType(lt) && lt.status === 'Active' && typeof lt.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
  );
  if (typeof anyActiveMo?.minimumServiceDays === 'number') {
    return Math.max(0, anyActiveMo.minimumServiceDays);
  }

  const anyMo = leaveTypes.find(
    (lt) => isMonthlyOffLeaveType(lt) && typeof lt.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
  );
  if (typeof anyMo?.minimumServiceDays === 'number') {
    return Math.max(0, anyMo.minimumServiceDays);
  }

  return 30;
};

const SHORT_MONTH_OFF_DISPLAY_MAP: Record<number, string> = {
  1: 'Jan Off',
  2: 'Feb Off',
  3: 'Mar Off',
  4: 'Apr Off',
  5: 'May Off',
  6: 'Jun Off',
  7: 'Jul Off',
  8: 'Aug Off',
  9: 'Sep Off',
  10: 'Oct Off',
  11: 'Nov Off',
  12: 'Dec Off',
};

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

/**
 * Returns the exact authoritative employee-facing display name for a Monthly Off record/allocation/type.
 * e.g., "Jan Off", "Feb Off", ..., "Dec Off".
 */
export const getMonthlyOffDisplayName = (
  item?: { leaveTypeId?: string; leaveTypeName?: string; consumedEntitlements?: string[] } | string | null,
  leaveStartDate?: string | null
): string => {
  if (!item) return 'Monthly Off';

  // 1. Check consumedEntitlements (e.g. ["2026-07"])
  if (typeof item === 'object' && Array.isArray(item.consumedEntitlements) && item.consumedEntitlements.length > 0) {
    const firstTok = item.consumedEntitlements[0];
    if (typeof firstTok === 'string' && firstTok.includes('-')) {
      const parts = firstTok.split('-');
      if (parts.length >= 2) {
        const mNum = parseInt(parts[1], 10);
        if (SHORT_MONTH_OFF_DISPLAY_MAP[mNum]) {
          return SHORT_MONTH_OFF_DISPLAY_MAP[mNum];
        }
      }
    }
  }

  // 2. Check metadata from leaveTypeId / item
  const meta = resolveMonthlyOffMetadata(item);
  if (meta && SHORT_MONTH_OFF_DISPLAY_MAP[meta.monthNumber]) {
    return SHORT_MONTH_OFF_DISPLAY_MAP[meta.monthNumber];
  }

  // 3. Check leaveStartDate
  if (leaveStartDate) {
    const d = new Date(leaveStartDate);
    if (!isNaN(d.getTime())) {
      const mNum = d.getMonth() + 1;
      if (SHORT_MONTH_OFF_DISPLAY_MAP[mNum]) {
        return SHORT_MONTH_OFF_DISPLAY_MAP[mNum];
      }
    }
  }

  // 4. Check leaveTypeName / string
  const ltName = typeof item === 'string' ? item : item.leaveTypeName || '';
  if (ltName) {
    const lower = ltName.toLowerCase().trim();
    for (const [nameKey, mNum] of Object.entries(MONTH_NAME_TO_NUMBER)) {
      if (lower.includes(nameKey)) {
        return SHORT_MONTH_OFF_DISPLAY_MAP[mNum];
      }
    }
  }

  const ltId = typeof item === 'string' ? item : item.leaveTypeId || '';
  if (ltId === MONTHLY_OFF_LEAVE_TYPE_ID || isMonthlyOffLeaveType(typeof item === 'string' ? { leaveTypeId: item } : item)) {
    return 'Monthly Off';
  }

  return typeof item === 'string' ? item : item.leaveTypeName || 'Monthly Off';
};

/**
 * Generates the dynamic "YYYY-MM" token for a given MonthMappingInfo in a Financial Year.
 * e.g. July (offset 0) in FY-2026-27 -> "2026-07"
 *      January (offset 1) in FY-2026-27 -> "2027-01"
 */
export const getFinancialYearMonthToken = (
  mapping: MonthMappingInfo,
  financialYearId: string = 'FY-2026-27'
): string => {
  const match = financialYearId.match(/FY-(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  const targetYear = startYear + mapping.yearOffset;
  return `${targetYear}-${mapping.monthToken}`;
};

/**
 * Sorts Monthly Off Leave Types according to their authoritative July-to-June Financial Year sequence.
 */
export const sortMonthlyOffLeaveTypes = (leaveTypes: LeaveType[]): LeaveType[] => {
  return [...leaveTypes].sort((a, b) => {
    const metaA = resolveMonthlyOffMetadata(a);
    const metaB = resolveMonthlyOffMetadata(b);
    const orderA = metaA ? metaA.fyMonthOrder : (a.displayOrder || 999);
    const orderB = metaB ? metaB.fyMonthOrder : (b.displayOrder || 999);
    return orderA - orderB;
  });
};

export interface MonthlyOffTokenInfo {
  token: string; // "YYYY-MM", e.g. "2026-07" or CF token
  monthName: string; // "July 2026"
  orderInFY: number; // 1 to 12
  state: MonthlyOffTokenState;
  isFuture: boolean;
  isServiceEligible: boolean;
  leaveTypeId?: string; // Associated LeaveType ID (e.g. 'LT-MO-JUL')
  leaveTypeName?: string; // Associated LeaveType Name (e.g. 'July Off')
  consumedInLeaveId?: string;
  lockReason?: string;
  isCarriedForward?: boolean;
  isForfeited?: boolean;
  sourceFinancialYearId?: string;
  targetFinancialYearId?: string;
  financialYearId?: string;
  sourceLabel?: string;
}

export interface MonthlyOffScheduleResult {
  financialYearId: string;
  currentEntitlementMonth: string; // "YYYY-MM"
  tokens: MonthlyOffTokenInfo[];
  earnedTokens: string[]; // All tokens earned up to current date (available + consumed)
  availableTokens: string[]; // Tokens currently available to be consumed
  consumedTokens: string[]; // Tokens already consumed in valid records
  lockedTokens: string[]; // Tokens locked (future or pre-joining service ineligible)
  forfeitedTokens?: string[]; // Tokens permanently forfeited
  totalEarned: number;
  totalAvailable: number;
  totalConsumed: number;
  totalLocked: number;
  totalCarriedForward?: number;
}

/**
 * Returns dynamic list of 12 "YYYY-MM" tokens for a given Financial Year (1 July to 30 June)
 * generated from canonical month mappings across the year boundary.
 */
export const getFinancialYearMonths = (financialYearId: string = 'FY-2026-27'): string[] => {
  return CANONICAL_MONTH_MAPPINGS.map((m) => getFinancialYearMonthToken(m, financialYearId));
};

/**
 * Returns the current local entitlement month in "YYYY-MM" format.
 */
export const getCurrentEntitlementMonth = (targetDate?: Date | string | null): string => {
  const d = targetDate ? (typeof targetDate === 'string' ? new Date(targetDate) : targetDate) : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Resolves the authoritative maximum Monthly Off allowance per month for an employee designation.
 * Defaults strictly to 1 if not configured, inactive, or invalid (per backward-compatibility mandate).
 */
export const getDesignationMonthlyOffAllowance = (
  designation?: string | null,
  configs?: DesignationMonthlyOffConfig[] | null
): number => {
  if (!designation || !configs || configs.length === 0) return 1;
  const clean = designation.trim().toLowerCase();
  const match = configs.find(
    (c) =>
      c.status === 'Active' &&
      ((c.designationId && c.designationId.trim().toLowerCase() === clean) ||
       (c.designationName && c.designationName.trim().toLowerCase() === clean))
  );
  if (match && typeof match.maxMonthlyOffPerMonth === 'number' && match.maxMonthlyOffPerMonth > 0) {
    return Math.floor(match.maxMonthlyOffPerMonth);
  }
  return 1;
};

/**
 * Returns the array of token strings for a given month and quantity, avoiding already consumed tokens.
 * e.g. for base '2026-07' and quantity 3: ['2026-07', '2026-07_2', '2026-07_3']
 */
export const getMonthlyOffTokensForQuantity = (
  baseMonthToken: string,
  quantity: number,
  alreadyConsumedTokens: string[] = []
): string[] => {
  if (quantity <= 0) return [];
  const consumedSet = new Set(alreadyConsumedTokens);
  const result: string[] = [];
  let index = 1;
  while (result.length < quantity && index <= 100) {
    const tok = index === 1 ? baseMonthToken : `${baseMonthToken}_${index}`;
    if (!consumedSet.has(tok)) {
      result.push(tok);
    }
    index++;
  }
  return result;
};

/**
 * Human-readable month label: "2026-07" or "2026-07_2" -> "July 2026"
 */
export const getMonthTokenDisplayName = (token: string): string => {
  const base = token.split('_')[0];
  const parts = base.split('-');
  if (parts.length !== 2) return token;
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  const name = MONTH_NAMES[monthIdx] || parts[1];
  return `${name} ${year}`;
};

/**
 * Get last day of the given token month: "2026-07" -> "2026-07-31"
 */
export const getMonthTokenEndDate = (token: string): string => {
  const parts = token.split('-');
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
};

/**
 * Extract map of already consumed Monthly Off tokens for an employee in this FY,
 * accounting for valid leave records, extensions, and early-return restorations.
 * Supports both new individual Monthly Off Leave Types and legacy LT-MO allocations.
 */
export const extractConsumedMonthlyOffTokens = ({
  employeeId,
  leaveRecords = [],
  extensions = [],
  closures = [],
  excludeLeaveId,
  financialYearId = 'FY-2026-27',
}: {
  employeeId: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  excludeLeaveId?: string;
  financialYearId?: string;
}): Map<string, string> => {
  const tokenToLeaveIdMap = new Map<string, string>();

  const normEmpId = (employeeId || '').trim().toLowerCase();

  // 1. Gather valid records for this employee (active, scheduled, approved, overdue, returned, closed)
  const validRecords = leaveRecords.filter((rec) => {
    if (!rec) return false;
    const recEmpId = (rec.employeeId || (rec as any).empId || (rec as any).employee_id || '').trim().toLowerCase();
    if (recEmpId !== normEmpId) return false;
    if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
    const st = String(rec.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'rejected' || st === 'voided' || st === 'reversed' || st === 'deleted') return false;
    const sanc = String((rec as any).sanctioned || '').trim().toLowerCase();
    if (sanc === 'cancelled' || sanc === 'deleted') return false;
    return true;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Build closures map for fast lookup of restored tokens or restored counts
  const closureByLeaveId = new Map<string, LeaveClosure>();
  (closures || []).forEach((c) => {
    if (!c) return;
    const cEmpId = (c.employeeId || '').trim().toLowerCase();
    const cLeaveId = c.leaveId || (c as any).id;
    if ((!cEmpId || cEmpId === normEmpId) && cLeaveId && validRecordIds.has(cLeaveId)) {
      closureByLeaveId.set(cLeaveId, c);
    }
  });

  const { startDate, endDate } = getFinancialYearDateRange(financialYearId);
  const fyMonths = getFinancialYearMonths(financialYearId);
  const fyMonthsSet = new Set(fyMonths);

  validRecords.forEach((rec) => {
    const rawAllocations = rec.selectedLeaveTypes || (rec as any).leaveTypes || (rec as any).childLeaveDetails || (rec as any).allocations;
    let allocations: any[] = Array.isArray(rawAllocations) ? rawAllocations : [];

    if (allocations.length === 0) {
      const directId = (rec as any).leaveTypeId || (typeof (rec as any).leaveType === 'string' ? (rec as any).leaveType : (rec as any).leaveType?.leaveTypeId);
      const directName = (rec as any).leaveTypeName || (typeof (rec as any).leaveType === 'string' ? (rec as any).leaveType : (rec as any).leaveType?.leaveTypeName);
      const directCandidate = { leaveTypeId: directId, leaveTypeName: directName };
      if (isMonthlyOffLeaveType(directCandidate) || isMonthlyOffLeaveType(rec)) {
        allocations = [
          {
            leaveTypeId: directId || 'LT-MO',
            leaveTypeName: directName || 'Monthly Off',
            days: Number(rec.totalLeaveDays || (rec as any).days || (rec as any).leaveDays || 1),
            consumedEntitlements: (rec as any).consumedEntitlements || (rec as any).selectedMonthlyOffTokens,
          },
        ];
      }
    }

    allocations.forEach((slt) => {
      const isMo = isMonthlyOffLeaveType(slt);
      if (!isMo) return;
      const assignedDays = Number(slt.days || slt.deductedDays || rec.totalLeaveDays || 1);
      if (assignedDays <= 0) return;

      // Check if closure provides actual used days or restored days
      const closure = closureByLeaveId.get(rec.leaveId);
      let netDays = assignedDays;
      if (closure) {
        if (typeof (closure as any).actualUsedDays === 'number' && (closure as any).actualUsedDays >= 0) {
          netDays = Math.min(assignedDays, (closure as any).actualUsedDays);
        } else if (closure.unusedDaysRestored && closure.unusedDaysRestored > 0) {
          const restored = Math.min(assignedDays, closure.unusedDaysRestored);
          netDays = Math.max(0, assignedDays - restored);
        }
      }
      if (netDays <= 0) return;

      let consumedList: string[] = [];
      const sltFY = slt.financialYearId || (rec as any).financialYearId;

      if (Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements.length > 0) {
        consumedList = slt.consumedEntitlements.filter((tok: string) => {
          if (typeof tok !== 'string') return false;
          if (tok.startsWith('CF_')) {
            const parts = tok.split('_');
            return parts[2] === financialYearId || sltFY === financialYearId;
          }
          const tokFY = getFinancialYearFromToken(tok);
          if (sltFY && sltFY !== financialYearId) return false;
          const baseTok = tok.split('_')[0];
          return tokFY === financialYearId || (fyMonthsSet.has(baseTok) && (!sltFY || sltFY === financialYearId));
        });

        if (closure && closure.unusedDaysRestored > 0) {
          if (Array.isArray(closure.restoredEntitlements) && closure.restoredEntitlements.length > 0) {
            const restoredSet = new Set(closure.restoredEntitlements);
            consumedList = consumedList.filter((tok) => !restoredSet.has(tok));
          } else {
            consumedList = consumedList.slice(0, netDays);
          }
        }
      } else {
        // Fallback for records without explicit consumedEntitlements:
        // STRICT: Only attribute to financialYearId if the allocation/record explicitly belongs to this financial year!
        const recFY = sltFY || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
        if (recFY === financialYearId) {
          const meta = resolveMonthlyOffMetadata(slt);
          if (meta) {
            const inferToken = getFinancialYearMonthToken(meta, financialYearId);
            consumedList = [inferToken];
          } else {
            let normStartDate = '';
            if (rec.leaveStartDate) {
              const parts = String(rec.leaveStartDate).trim().split('T')[0].split(/[-/]/);
              if (parts.length === 3) {
                if (parts[0].length === 4) {
                  normStartDate = `${parts[0]}-${parts[1].padStart(2, '0')}`;
                } else if (parts[2].length === 4) {
                  normStartDate = `${parts[2]}-${parts[1].padStart(2, '0')}`;
                }
              }
            }
            if (normStartDate && fyMonthsSet.has(normStartDate)) {
              consumedList.push(normStartDate);
            }
          }

          // If still fewer tokens than netDays, allocate from unconsumed fyMonths of THIS financial year
          while (consumedList.length < netDays) {
            const nextAvail = fyMonths.find((m) => !tokenToLeaveIdMap.has(m) && !consumedList.includes(m));
            if (nextAvail) {
              consumedList.push(nextAvail);
            } else {
              consumedList.push(`MO_USED_${rec.leaveId}_${consumedList.length + 1}`);
            }
          }
        }
      }

      consumedList.forEach((token) => {
        tokenToLeaveIdMap.set(token, rec.leaveId);
      });
    });
  });

  // 2. Also account for any Monthly Off consumed via LeaveExtensions
  (extensions || []).forEach((ext) => {
    if (ext.employeeId !== employeeId) return;
    if (excludeLeaveId && ext.leaveId === excludeLeaveId) return;
    if (!validRecordIds.has(ext.leaveId)) return;

    const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
    list.forEach((elt: any) => {
      if (isMonthlyOffLeaveType(elt) && elt.days > 0) {
        if (Array.isArray(elt.consumedEntitlements) && elt.consumedEntitlements.length > 0) {
          elt.consumedEntitlements.forEach((token: string) => {
            if (typeof token === 'string' && (getFinancialYearFromToken(token) === financialYearId || fyMonthsSet.has(token) || token.includes(financialYearId))) {
              tokenToLeaveIdMap.set(token, `${ext.leaveId} (ext)`);
            }
          });
        } else {
          const extDate = ext.extensionStartDate || '';
          const extFY = extDate ? getFinancialYearFromDate(extDate) : '';
          if (extFY === financialYearId || (extDate >= startDate && extDate <= endDate)) {
            const meta = resolveMonthlyOffMetadata(elt);
            if (meta) {
              tokenToLeaveIdMap.set(getFinancialYearMonthToken(meta, financialYearId), `${ext.leaveId} (ext)`);
            }
          }
        }
      }
    });
  });

  return tokenToLeaveIdMap;
};

/**
 * Calculates canonical schedule of Monthly Off tokens for an employee in a Financial Year.
 * Dynamically driven by active Monthly Off Leave Types from the Leave Type Master.
 */
export interface CalculateMonthlyOffTokensParams {
  employee?: {
    employeeId: string;
    joiningDate?: string;
    employeeName?: string;
    designation?: string;
    monthlyOffEligible?: boolean;
    monthlyOffEffectiveDate?: string;
    payrollStatus?: string;
  } | null;
  financialYearId?: string;
  targetFinancialYearId?: string;
  monthlyLeaveTypes?: LeaveType[]; // Master active Monthly Off Leave Types
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  referenceDate?: Date | string | null;
  minimumServiceDays?: number;
  excludeLeaveId?: string;
  configuredMonths?: string[]; // Authoritative months selected in EmployeeQuotaSetup (YYYY-MM)
  carryForwardRecords?: CarryForwardRecord[];
  employeeQuotas?: EmployeeQuota[] | Record<string, EmployeeQuota>;
  designationMonthlyOffConfigs?: DesignationMonthlyOffConfig[];
  forfeitureRecords?: LeaveForfeitureRecord[];
  maxMonthlyOffPerMonth?: number;
}

export const calculateEmployeeMonthlyOffTokens = ({
  employee,
  financialYearId = 'FY-2026-27',
  targetFinancialYearId,
  monthlyLeaveTypes,
  leaveRecords = [],
  extensions = [],
  closures = [],
  referenceDate,
  minimumServiceDays,
  excludeLeaveId,
  configuredMonths,
  carryForwardRecords,
  employeeQuotas,
  designationMonthlyOffConfigs,
  forfeitureRecords,
  maxMonthlyOffPerMonth,
}: CalculateMonthlyOffTokensParams): MonthlyOffScheduleResult => {
  const currentMonthToken = getCurrentEntitlementMonth(referenceDate);

  const allowancePerMonth = maxMonthlyOffPerMonth ?? getDesignationMonthlyOffAllowance(
    (employee as any)?.designation,
    designationMonthlyOffConfigs
  );

  // Canonical 12-month July-to-June sequence is ALWAYS preserved for every Financial Year.
  // When active monthlyLeaveTypes from the Leave Type Master are present, we enrich each canonical month
  // with master metadata (custom minimumServiceDays, custom names, or specific leaveTypeId),
  // ensuring no month (e.g. July or August) is ever omitted.
  interface MonthItem {
    token: string;
    monthName: string;
    orderInFY: number;
    leaveTypeId?: string;
    leaveTypeName?: string;
  }

  const monthItems: MonthItem[] = CANONICAL_MONTH_MAPPINGS.map((meta) => {
    const token = getFinancialYearMonthToken(meta, financialYearId);
    const matchingLt = (monthlyLeaveTypes || []).find((lt) => {
      if (lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID) return false;
      const ltMeta = resolveMonthlyOffMetadata(lt);
      return (
        ltMeta?.canonicalId === meta.canonicalId ||
        ltMeta?.monthNumber === meta.monthNumber ||
        lt.leaveTypeId === meta.canonicalId ||
        lt.leaveCode === meta.canonicalCode
      );
    });

    return {
      token,
      monthName: `${meta.monthName} ${token.split('-')[0]}`,
      orderInFY: meta.fyMonthOrder,
      leaveTypeId: matchingLt?.leaveTypeId || meta.canonicalId,
      leaveTypeName: matchingLt?.leaveTypeName || `${meta.monthName} Off`,
    };
  });

  const consumedMap = employee?.employeeId
    ? extractConsumedMonthlyOffTokens({
        employeeId: employee.employeeId,
        leaveRecords,
        extensions,
        closures,
        excludeLeaveId,
        financialYearId,
      })
    : new Map<string, string>();

  const tokens: MonthlyOffTokenInfo[] = [];
  const earnedTokens: string[] = [];
  const availableTokens: string[] = [];
  const consumedTokens: string[] = [];
  const lockedTokens: string[] = [];
  const forfeitedTokens: string[] = [];

  const resolvedDefaultMin = minimumServiceDays !== undefined
    ? Math.max(0, minimumServiceDays)
    : getMonthlyOffMinimumServiceDays(monthlyLeaveTypes);
  const minRequired = resolvedDefaultMin;
  const hasConfiguredList = Array.isArray(configuredMonths);
  const configuredSet = hasConfiguredList ? new Set(configuredMonths) : null;

  // Authoritative Overall service calculation:
  // Calculate employee's actual service using authoritative service-calculation logic and joining date
  const totalServiceDays = employee?.joiningDate
    ? calculateEmployeeServiceDays(employee.joiningDate, referenceDate)
    : 0;

  monthItems.forEach((item) => {
    const { token, monthName, orderInFY, leaveTypeId, leaveTypeName } = item;

    // Check if individual month Leave Type has custom minimumServiceDays
    const itemLt = (monthlyLeaveTypes || []).find(
      (lt) => lt.leaveTypeId === leaveTypeId || resolveMonthlyOffMetadata(lt)?.canonicalId === leaveTypeId
    );
    const itemMinRequired = typeof itemLt?.minimumServiceDays === 'number' && !isNaN(itemLt.minimumServiceDays)
      ? itemLt.minimumServiceDays
      : getMonthlyOffMinimumServiceDays(monthlyLeaveTypes, token);

    let isServiceEligible = true;
    let lockReason: string | undefined;

    if (employee && (employee as any).monthlyOffEligible === false) {
      lockReason = 'Employee is configured as Not Eligible for Monthly Off in Employee Leave Setup';
      isServiceEligible = false;
    } else if (configuredSet !== null && !configuredSet.has(token)) {
      lockReason = 'Not entitled in employee quota setup for this Financial Year';
      isServiceEligible = false;
    } else if (employee?.joiningDate) {
      const monthEndDate = getMonthTokenEndDate(token);
      const isCasual = (employee as any)?.payrollStatus === 'Casual';
      const isSelectedFY = !targetFinancialYearId || financialYearId === targetFinancialYearId;
      const isCasualExceptionApplies = isCasual && isSelectedFY;
      // 1. Overall service requirement:
      // If employee's overall service is less than configured Minimum Service Required,
      // do not allow ANY Monthly Off assignment for past, current, or future entitlement months.
      if (totalServiceDays < itemMinRequired) {
        isServiceEligible = false;
        lockReason = `Minimum service required: ${itemMinRequired} days. Employee service: ${totalServiceDays} day${totalServiceDays === 1 ? '' : 's'}.`;
      }
      // 2. Joining-date restriction:
      // Never allow a Monthly Off for an entitlement month that falls before the employee's joining date.
      // Exception: Employees with Payroll Status "Casual" are allowed Monthly Off entitlement assignment for months in the Selected FY only.
      else if (!isCasualExceptionApplies && monthEndDate < employee.joiningDate) {
        isServiceEligible = false;
        lockReason = 'This entitlement month is before the employee\'s joining date.';
      }
      // 3. For months that overlap the joining date, follow existing policy:
      else if (!isCasualExceptionApplies) {
        const effectiveStart = (employee as any)?.monthlyOffEffectiveDate || employee?.joiningDate;
        const serviceDays = calculateEmployeeServiceDays(effectiveStart, monthEndDate);
        if (serviceDays < itemMinRequired) {
          isServiceEligible = false;
          lockReason = `Service tenure requirement not met (requires ${itemMinRequired}d service, employee has ${serviceDays}d by ${token})`;
        }
      }
    }

    // Check if this entire month is forfeited for this employee
    const isMonthForfeited = (forfeitureRecords || []).some((f) => {
      if (!employee?.employeeId) return false;
      const fEmpId = (f.employeeId || '').trim().toLowerCase();
      if (fEmpId !== employee.employeeId.trim().toLowerCase()) return false;
      if (f.status && f.status !== 'Forfeited') return false;
      const fCat = String(f.category || '').toLowerCase();
      if (fCat && !fCat.includes('monthly') && !fCat.includes('mo')) return false;
      const fFY = f.financialYearId || '';
      if (fFY && fFY !== financialYearId) return false;
      const opp = String(f.opportunityId || f.leaveTypeId || (f as any).token || '').trim();
      return (
        opp === token ||
        opp === `${employee.employeeId}_${token}` ||
        opp === `${employee.employeeId}_${financialYearId}_${token}` ||
        opp === `${financialYearId}_${token}`
      );
    });

    for (let k = 1; k <= allowancePerMonth; k++) {
      const subToken = k === 1 ? token : `${token}_${k}`;
      let state: MonthlyOffTokenState;
      let consumedInLeaveId: string | undefined;

      if (consumedMap.has(subToken)) {
        state = 'CONSUMED';
        consumedInLeaveId = consumedMap.get(subToken);
        consumedTokens.push(subToken);
        earnedTokens.push(subToken);
      } else if (isMonthForfeited) {
        state = 'LOCKED';
        lockReason = 'Monthly Off entitlement for this calendar month has been forfeited';
        lockedTokens.push(subToken);
        forfeitedTokens.push(subToken);
      } else if (!isServiceEligible) {
        state = 'LOCKED';
        lockedTokens.push(subToken);
      } else {
        state = 'EARNED_AVAILABLE';
        availableTokens.push(subToken);
        earnedTokens.push(subToken);
      }

      tokens.push({
        token: subToken,
        monthName: allowancePerMonth > 1 ? `${monthName} (Day ${k})` : monthName,
        orderInFY,
        state,
        isFuture: false, // Financial Year boundary controls entitlement
        isServiceEligible: isServiceEligible && !isMonthForfeited,
        isForfeited: isMonthForfeited,
        leaveTypeId,
        leaveTypeName: allowancePerMonth > 1 ? `${leaveTypeName} (${k})` : leaveTypeName,
        consumedInLeaveId,
        lockReason: isMonthForfeited ? 'Monthly Off entitlement for this calendar month has been forfeited' : lockReason,
        isCarriedForward: false,
        financialYearId: financialYearId,
        sourceFinancialYearId: financialYearId,
        targetFinancialYearId: financialYearId,
        sourceLabel: `Current FY (${financialYearId})`,
      });
    }
  });

  // 2. Carried-Forward Monthly Off Entitlements (strictly separated from previous FY)
  let totalCarriedForward = 0;
  if (employee?.employeeId && (employee as any).monthlyOffEligible !== false) {
    const eligibleCfRecords = (carryForwardRecords || []).filter(
      (r) =>
        r.employeeId === employee.employeeId &&
        r.newFinancialYearId === financialYearId &&
        r.status === 'Completed' &&
        r.actualCarryForward > 0 &&
        (r.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
          r.leaveTypeId.startsWith('LT-MO') ||
          isMonthlyOffCategory(r.leaveTypeName) ||
          isMonthlyOffLeaveType({ leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveTypeName }))
    );

    const quotaList = Array.isArray(employeeQuotas)
      ? employeeQuotas
      : employeeQuotas
      ? Object.values(employeeQuotas)
      : [];
    const moQuota = quotaList.find(
      (q) =>
        q.employeeId === employee.employeeId &&
        q.financialYearId === financialYearId &&
        (q.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || q.leaveTypeId.startsWith('LT-MO'))
    );

    const cfItemsToProcess: Array<{
      sourceFYId: string;
      leaveTypeId: string;
      leaveTypeName: string;
      actualCarryForward: number;
    }> = [];

    if (eligibleCfRecords.length > 0) {
      eligibleCfRecords.forEach((r) => {
        cfItemsToProcess.push({
          sourceFYId: r.previousFinancialYearId || getPreviousFinancialYearId(financialYearId),
          leaveTypeId: r.leaveTypeId,
          leaveTypeName: r.leaveTypeName || 'Monthly Off',
          actualCarryForward: r.actualCarryForward,
        });
      });
    } else if (moQuota && (moQuota.carryForward || 0) > 0) {
      cfItemsToProcess.push({
        sourceFYId: getPreviousFinancialYearId(financialYearId),
        leaveTypeId: moQuota.leaveTypeId || MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: moQuota.leaveTypeName || 'Monthly Off',
        actualCarryForward: Number(moQuota.carryForward),
      });
    }

    cfItemsToProcess.forEach((cfItem) => {
      totalCarriedForward += cfItem.actualCarryForward;
      for (let i = 1; i <= cfItem.actualCarryForward; i++) {
        const cfToken = cfItem.actualCarryForward === 1
          ? getCarriedForwardMonthlyOffToken(cfItem.sourceFYId, financialYearId, cfItem.leaveTypeId)
          : getCarriedForwardMonthlyOffToken(cfItem.sourceFYId, financialYearId, cfItem.leaveTypeId, i);

        let isCfConsumed = false;
        let cfConsumedInLeaveId: string | undefined;

        if (consumedMap.has(cfToken)) {
          isCfConsumed = true;
          cfConsumedInLeaveId = consumedMap.get(cfToken);
        } else if (consumedMap.has(`${cfItem.sourceFYId}_${cfItem.leaveTypeId}`)) {
          isCfConsumed = true;
          cfConsumedInLeaveId = consumedMap.get(`${cfItem.sourceFYId}_${cfItem.leaveTypeId}`);
        }

        const cfState: MonthlyOffTokenState = isCfConsumed ? 'CONSUMED' : 'EARNED_AVAILABLE';

        if (isCfConsumed) {
          consumedTokens.push(cfToken);
          earnedTokens.push(cfToken);
        } else {
          availableTokens.push(cfToken);
          earnedTokens.push(cfToken);
        }

        tokens.push({
          token: cfToken,
          monthName: cfItem.leaveTypeName || 'Monthly Off',
          orderInFY: 0,
          state: cfState,
          isFuture: false,
          isServiceEligible: true,
          leaveTypeId: cfItem.leaveTypeId,
          leaveTypeName: cfItem.leaveTypeName,
          consumedInLeaveId: cfConsumedInLeaveId,
          isCarriedForward: true,
          financialYearId: financialYearId,
          sourceFinancialYearId: cfItem.sourceFYId,
          targetFinancialYearId: financialYearId,
          sourceLabel: `Carried Forward from ${cfItem.sourceFYId}`,
        });
      }
    });
  }

  // Compute direct net consumed days across all valid records for this employee in this FY
  const normEmpId = (employee?.employeeId || '').trim().toLowerCase();
  const fyDateRange = getFinancialYearDateRange(financialYearId);
  const validRecords = leaveRecords.filter((rec) => {
    if (!rec) return false;
    const recEmpId = (rec.employeeId || (rec as any).empId || (rec as any).employee_id || '').trim().toLowerCase();
    if (recEmpId !== normEmpId) return false;
    if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
    const st = String(rec.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'rejected' || st === 'voided' || st === 'reversed' || st === 'deleted') return false;
    const sanc = String((rec as any).sanctioned || '').trim().toLowerCase();
    if (sanc === 'cancelled' || sanc === 'deleted') return false;

    // Strict FY filter: ensure record belongs to this financial year
    const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
    const inDateRange = rec.leaveStartDate && rec.leaveStartDate >= fyDateRange.startDate && rec.leaveStartDate <= fyDateRange.endDate;
    return recFY === financialYearId || inDateRange;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));
  const closureByLeaveId = new Map<string, LeaveClosure>();
  (closures || []).forEach((c) => {
    if (!c) return;
    const cEmpId = (c.employeeId || '').trim().toLowerCase();
    const cLeaveId = c.leaveId || (c as any).id;
    if ((!cEmpId || cEmpId === normEmpId) && cLeaveId && validRecordIds.has(cLeaveId)) {
      closureByLeaveId.set(cLeaveId, c);
    }
  });

  let directConsumedCount = 0;
  validRecords.forEach((rec) => {
    const rawAllocations = rec.selectedLeaveTypes || (rec as any).leaveTypes || (rec as any).childLeaveDetails || (rec as any).allocations;
    let allocations: any[] = Array.isArray(rawAllocations) ? rawAllocations : [];
    if (allocations.length === 0) {
      const directId = (rec as any).leaveTypeId || (typeof (rec as any).leaveType === 'string' ? (rec as any).leaveType : (rec as any).leaveType?.leaveTypeId);
      const directName = (rec as any).leaveTypeName || (typeof (rec as any).leaveType === 'string' ? (rec as any).leaveType : (rec as any).leaveType?.leaveTypeName);
      const directCandidate = { leaveTypeId: directId, leaveTypeName: directName };
      if (isMonthlyOffLeaveType(directCandidate) || isMonthlyOffLeaveType(rec)) {
        allocations = [
          {
            leaveTypeId: directId || 'LT-MO',
            leaveTypeName: directName || 'Monthly Off',
            days: Number(rec.totalLeaveDays || (rec as any).days || (rec as any).leaveDays || 1),
            consumedEntitlements: (rec as any).consumedEntitlements || (rec as any).selectedMonthlyOffTokens,
          },
        ];
      }
    }

    allocations.forEach((slt) => {
      if (!isMonthlyOffLeaveType(slt)) return;

      // Determine allocation financial year
      const tok = Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements[0];
      let allocFY = slt.financialYearId;
      if (!allocFY && tok && typeof tok === 'string') {
        allocFY = tok.startsWith('CF_') ? tok.split('_')[2] : getFinancialYearFromToken(tok);
      }
      if (!allocFY) {
        allocFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
      }

      if (allocFY !== financialYearId) return;

      const assigned = Number(slt.days || slt.deductedDays || rec.totalLeaveDays || 1);
      if (assigned <= 0) return;
      const closure = closureByLeaveId.get(rec.leaveId);
      let netUsed = assigned;
      if (closure) {
        if (typeof (closure as any).actualUsedDays === 'number' && (closure as any).actualUsedDays >= 0) {
          netUsed = Math.min(assigned, (closure as any).actualUsedDays);
        } else if (closure.unusedDaysRestored && closure.unusedDaysRestored > 0) {
          const restored = Math.min(assigned, closure.unusedDaysRestored);
          netUsed = Math.max(0, assigned - restored);
        }
      }
      if (netUsed > 0) {
        directConsumedCount += netUsed;
      }
    });
  });

  (extensions || []).forEach((ext) => {
    if (ext.employeeId !== employee?.employeeId) return;
    if (excludeLeaveId && ext.leaveId === excludeLeaveId) return;
    if (!validRecordIds.has(ext.leaveId)) return;
    const extDate = ext.extensionStartDate || '';
    const inExtFY = extDate && extDate >= fyDateRange.startDate && extDate <= fyDateRange.endDate;
    if (!inExtFY) return;
    const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
    list.forEach((elt: any) => {
      if (isMonthlyOffLeaveType(elt) && elt.days > 0) {
        directConsumedCount += Number(elt.days);
      }
    });
  });

  // If directConsumedCount exceeds consumedTokens.length, consume from available tokens
  let neededToConsume = directConsumedCount - consumedTokens.length;
  if (neededToConsume > 0) {
    for (const tok of tokens) {
      if (neededToConsume <= 0) break;
      if (tok.state === 'EARNED_AVAILABLE') {
        tok.state = 'CONSUMED';
        if (!consumedTokens.includes(tok.token)) {
          consumedTokens.push(tok.token);
        }
        const aIdx = availableTokens.indexOf(tok.token);
        if (aIdx >= 0) {
          availableTokens.splice(aIdx, 1);
        }
        neededToConsume--;
      }
    }
  }

  const finalTotalEarned = earnedTokens.length;
  const finalTotalConsumed = Math.max(consumedTokens.length, directConsumedCount);
  const finalTotalAvailable = Math.max(0, finalTotalEarned - finalTotalConsumed);

  return {
    financialYearId,
    currentEntitlementMonth: currentMonthToken,
    tokens,
    earnedTokens,
    availableTokens,
    consumedTokens,
    lockedTokens,
    forfeitedTokens,
    totalEarned: finalTotalEarned,
    totalAvailable: finalTotalAvailable,
    totalConsumed: finalTotalConsumed,
    totalLocked: lockedTokens.length,
    totalCarriedForward,
  };
};

/**
 * Calculates a consolidated Monthly Off schedule across multiple Financial Years.
 */
export const getMultiFYMonthlyOffSchedule = ({
  employee,
  financialYearIds,
  monthlyLeaveTypes,
  leaveRecords,
  extensions,
  closures,
  referenceDate,
  minimumServiceDays,
  excludeLeaveId,
  configuredMonths,
  carryForwardRecords,
  employeeQuotas,
  designationMonthlyOffConfigs,
  forfeitureRecords,
  maxMonthlyOffPerMonth,
}: CalculateMonthlyOffTokensParams & { financialYearIds: string[] }): MonthlyOffScheduleResult => {
  const targetFY = financialYearIds.length > 0 ? financialYearIds[financialYearIds.length - 1] : undefined;
  const schedules = financialYearIds.map((fyId) =>
    calculateEmployeeMonthlyOffTokens({
      employee,
      financialYearId: fyId,
      targetFinancialYearId: targetFY,
      monthlyLeaveTypes,
      leaveRecords,
      extensions,
      closures,
      referenceDate,
      minimumServiceDays,
      excludeLeaveId,
      configuredMonths,
      carryForwardRecords,
      employeeQuotas,
      designationMonthlyOffConfigs,
      forfeitureRecords,
      maxMonthlyOffPerMonth,
    })
  );

  const combinedTokens: MonthlyOffTokenInfo[] = [];
  const combinedEarnedSet = new Set<string>();
  const combinedAvailableSet = new Set<string>();
  const combinedConsumedSet = new Set<string>();
  const combinedLockedSet = new Set<string>();
  const combinedForfeitedSet = new Set<string>();

  schedules.forEach((s) => {
    combinedTokens.push(...s.tokens);
    s.earnedTokens.forEach((t) => combinedEarnedSet.add(t));
    s.availableTokens.forEach((t) => combinedAvailableSet.add(t));
    s.consumedTokens.forEach((t) => combinedConsumedSet.add(t));
    s.lockedTokens.forEach((t) => combinedLockedSet.add(t));
    (s.forfeitedTokens || []).forEach((t) => combinedForfeitedSet.add(t));
  });

  const primarySchedule = schedules[schedules.length - 1];

  return {
    financialYearId: primarySchedule?.financialYearId || financialYearIds[financialYearIds.length - 1] || 'FY-2026-27',
    currentEntitlementMonth: primarySchedule?.currentEntitlementMonth || getCurrentEntitlementMonth(referenceDate),
    tokens: combinedTokens,
    earnedTokens: Array.from(combinedEarnedSet),
    availableTokens: Array.from(combinedAvailableSet),
    consumedTokens: Array.from(combinedConsumedSet),
    lockedTokens: Array.from(combinedLockedSet),
    forfeitedTokens: Array.from(combinedForfeitedSet),
    totalEarned: combinedEarnedSet.size,
    totalAvailable: combinedAvailableSet.size,
    totalConsumed: combinedConsumedSet.size,
    totalLocked: combinedLockedSet.size,
    totalCarriedForward: schedules.reduce((sum, s) => sum + (s.totalCarriedForward || 0), 0),
  };
};

/**
 * Validates selected Monthly Off entitlement tokens before leave assignment or update.
 */
export const validateMonthlyOffTokensSelection = ({
  requestedTokens,
  schedule,
  requestedDays,
}: {
  requestedTokens: string[];
  schedule: MonthlyOffScheduleResult;
  requestedDays: number;
}): { valid: boolean; errorMessage?: string } => {
  if (requestedDays <= 0 && requestedTokens.length === 0) {
    return { valid: true };
  }

  if (requestedTokens.length !== requestedDays) {
    return {
      valid: false,
      errorMessage: `Monthly Off selection mismatch: allocated ${requestedDays} day(s), but selected ${requestedTokens.length} entitlement month(s). Every Monthly Off day must map to an eligible entitlement month.`,
    };
  }

  // Duplicate token check in selection
  const uniqueTokens = new Set(requestedTokens);
  if (uniqueTokens.size !== requestedTokens.length) {
    return {
      valid: false,
      errorMessage: 'Duplicate Monthly Off entitlement tokens selected. Each entitlement month can only be consumed once.',
    };
  }

  const availableSet = new Set(schedule.availableTokens);

  for (const token of requestedTokens) {
    const tokenInfo = schedule.tokens.find((t) => t.token === token);
    const tokenFY = token.startsWith('CF_')
      ? (token.split('_')[2] || token.split('_')[1])
      : getFinancialYearFromToken(token);

    if (!tokenInfo) {
      return {
        valid: false,
        errorMessage: `Entitlement month "${token}" is not part of Financial Year ${tokenFY || schedule.financialYearId}.`,
      };
    }

    if (tokenInfo.isFuture) {
      return {
        valid: false,
        errorMessage: `Cannot consume future entitlement month "${tokenInfo.monthName}". Future monthly entitlements cannot be earned or consumed in advance.`,
      };
    }

    if (tokenInfo.state === 'CONSUMED') {
      return {
        valid: false,
        errorMessage: `Entitlement month "${tokenInfo.monthName}" has already been consumed in leave record "${tokenInfo.consumedInLeaveId || 'existing'}". Duplicate consumption is prohibited.`,
      };
    }

    if (!availableSet.has(token) && tokenInfo.state !== 'EARNED_AVAILABLE' && tokenInfo.state !== 'CARRIED_FORWARD') {
      return {
        valid: false,
        errorMessage: `Entitlement month "${tokenInfo.monthName}" is currently locked or ineligible: ${tokenInfo.lockReason || 'Not available'}.`,
      };
    }
  }

  return { valid: true };
};
