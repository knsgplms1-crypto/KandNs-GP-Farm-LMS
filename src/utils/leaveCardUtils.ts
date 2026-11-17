import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import {
  CarryForwardRecord,
  Employee,
  EmployeeQuota,
  EmployeeQuotaSetup,
  FinancialYear,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  LeaveClosure,
  LeaveEncashmentRecord,
  LeaveExtension,
  LeaveRecord,
  LeaveType,
} from '../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../constants';
import {
  calculateLeaveEndDate,
  formatDate,
  getPreviousCalendarDay,
  getRecordActualLeaveEndDate,
  parseDateToISO,
} from './dateUtils';
import { getFinancialYearFromDate } from './leaveCalculations';
import { isMonthlyOffLeaveType } from './monthlyOffUtils';
import { deriveGazettedEventDate, isGazettedCategory } from './gazettedLeaveUtils';
import { isIslamicCategory } from './islamicLeaveUtils';

export type LeaveCardSlot = 'AL' | 'CL' | 'SL' | 'LWP' | 'MO' | 'GL' | 'ISLAMIC' | 'OTHER';

export interface LeaveCardEmployeeInfo {
  employeeId: string;
  employeeName: string;
  designation: string;
  joiningDateISO: string;
  joiningDateDisplay: string;
}

export interface LeaveCardQuotaCell {
  isAssigned: boolean;
  opening: number | null;
  assigned: number | null;
  closing: number | null;
}

export interface LeaveCardTransactionRow {
  leaveId: string;
  startDateISO: string;
  endDateISO: string;
  startDateDisplay: string;
  endDateDisplay: string;
  al: LeaveCardQuotaCell;
  cl: LeaveCardQuotaCell;
  sl: LeaveCardQuotaCell;
  lwp: number | null;
  mo: string[];
  gl: string[];
  islamicHolidays: string[];
}

export interface LeaveCardFYSummaryRow {
  key: 'AL' | 'CL' | 'SL' | 'LWP';
  leaveTypeLabel: string;
  openingBalance: number | null;
  openingBalanceDisplay: string;
  totalAssigned: number;
  closingBalance: number | null;
  closingBalanceDisplay: string;
  encashedDays: number;
}

export interface LeaveCardFinancialYearSection {
  financialYearId: string;
  financialYearDisplay: string;
  startYear: number;
  endYear: number;
  transactions: LeaveCardTransactionRow[];
  summary: LeaveCardFYSummaryRow[];
}

export interface EmployeeLeaveCardModel {
  employeeInfo: LeaveCardEmployeeInfo;
  sections: LeaveCardFinancialYearSection[];
  totalTransactions: number;
}

export interface LeaveCardRawData {
  employee: Employee;
  leaveRecords: LeaveRecord[];
  leavesTransactions: any[];
  leaveTransactions: any[];
  extensions: LeaveExtension[];
  closures: LeaveClosure[];
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  carryForwardRecords: CarryForwardRecord[];
  quotaAdjustments: any[];
  encashmentRecords: LeaveEncashmentRecord[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  gazettedEvents: GazettedHolidayEvent[];
  islamicEvents: IslamicHolidayEvent[];
}

const SHORT_MONTHS_UPPER = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
] as const;

const EXCLUDED_STATUSES = new Set([
  'cancelled',
  'canceled',
  'rejected',
  'deleted',
  'voided',
  'void',
  'reversed',
]);

function normalizeStatus(status?: string): string {
  return String(status || '').trim().toLowerCase();
}

function isExcludedStatus(status?: string): boolean {
  return EXCLUDED_STATUSES.has(normalizeStatus(status));
}

function normalizeId(val?: string): string {
  return String(val || '').trim().toLowerCase();
}

/**
 * Formats an ISO date 'YYYY-MM-DD' into 'DD MMM YYYY' (uppercase month, e.g. '14 AUG 2026').
 */
export function formatDateUpperMonth(dateInput?: string | null): string {
  if (!dateInput) return '';
  const iso = parseDateToISO(dateInput);
  if (!iso) return String(dateInput).trim().toUpperCase();
  const [y, m, d] = iso.split('-');
  const monthIdx = parseInt(m, 10) - 1;
  if (monthIdx < 0 || monthIdx > 11) return String(dateInput).trim().toUpperCase();
  return `${d} ${SHORT_MONTHS_UPPER[monthIdx]} ${y}`;
}

/**
 * Given a FY ID ('FY-2026-27') or label ('2026-2027', '2026–2027') returns structured info
 * using en-dash format YYYY–YYYY (e.g. '2026–2027').
 */
export function parseFinancialYearInfo(fyInput: string): {
  fyId: string;
  startYear: number;
  endYear: number;
  display: string;
} {
  const raw = String(fyInput || '').trim();
  const fullRangeMatch = raw.match(/(\d{4})\s*[-–]\s*(\d{4})/);
  if (fullRangeMatch) {
    const startYear = parseInt(fullRangeMatch[1], 10);
    const endYear = parseInt(fullRangeMatch[2], 10);
    return {
      fyId: `FY-${startYear}-${String(endYear).slice(-2)}`,
      startYear,
      endYear,
      display: `${startYear}–${endYear}`,
    };
  }
  const fyMatch = raw.match(/(\d{4})\s*[-–]\s*(\d{2})/);
  if (fyMatch) {
    const startYear = parseInt(fyMatch[1], 10);
    const endYear = startYear + 1;
    return {
      fyId: `FY-${startYear}-${String(endYear).slice(-2)}`,
      startYear,
      endYear,
      display: `${startYear}–${endYear}`,
    };
  }
  const singleYearMatch = raw.match(/(\d{4})/);
  const startYear = singleYearMatch ? parseInt(singleYearMatch[1], 10) : 2026;
  const endYear = startYear + 1;
  return {
    fyId: `FY-${startYear}-${String(endYear).slice(-2)}`,
    startYear,
    endYear,
    display: `${startYear}–${endYear}`,
  };
}

/**
 * Strictly determines Financial Year (1 July -> 30 June) from actual Leave Start Date.
 * Never substitutes creation date, update date, end date, or current FY.
 */
export function getFinancialYearFromStartDate(leaveStartDate?: string): {
  fyId: string;
  startYear: number;
  endYear: number;
  display: string;
} | null {
  if (!leaveStartDate) return null;
  const iso = parseDateToISO(leaveStartDate);
  if (!iso) return null;
  const [yStr, mStr] = iso.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) return null;

  const startYear = month >= 7 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    fyId: `FY-${startYear}-${String(endYear).slice(-2)}`,
    startYear,
    endYear,
    display: `${startYear}–${endYear}`,
  };
}

/**
 * Classifies any leave allocation item or LeaveType into one of the Leave Card slots.
 */
export function resolveLeaveCardSlot(
  item: any,
  leaveTypes: LeaveType[] = []
): LeaveCardSlot {
  if (!item) return 'OTHER';
  const itemId = String(item.leaveTypeId || item.id || '').trim();
  const matchedLt = leaveTypes.find((lt) => lt.leaveTypeId === itemId);

  const code = String(item.leaveCode || matchedLt?.leaveCode || '').trim().toUpperCase();
  const name = String(item.leaveTypeName || matchedLt?.leaveTypeName || item.eventName || '').trim().toLowerCase();
  const cat = String(item.category || matchedLt?.category || '').trim().toLowerCase();

  // 1. Non-quota structured categories first
  if (
    itemId === MONTHLY_OFF_LEAVE_TYPE_ID ||
    (itemId.startsWith('LT-MO') && itemId !== 'LT-003') ||
    isMonthlyOffLeaveType(item) ||
    (matchedLt && isMonthlyOffLeaveType(matchedLt)) ||
    cat.includes('monthly')
  ) {
    return 'MO';
  }

  if (
    itemId.startsWith('LT-GZ') ||
    itemId.startsWith('GZ-') ||
    isGazettedCategory(item) ||
    (matchedLt && isGazettedCategory(matchedLt)) ||
    cat.includes('gazetted')
  ) {
    return 'GL';
  }

  if (
    itemId.includes('ISL') ||
    itemId.includes('EID') ||
    isIslamicCategory(item) ||
    (matchedLt && isIslamicCategory(matchedLt)) ||
    cat.includes('islamic') ||
    cat.includes('eid')
  ) {
    return 'ISLAMIC';
  }

  // 2. Check LWP before generic ID fallbacks (handles both LT-004 and LT-005 historical variants)
  if (
    code === 'LWP' ||
    name === 'lwp' ||
    name.includes('without pay') ||
    itemId === 'LT-005'
  ) {
    return 'LWP';
  }

  // 3. AL, CL, SL by explicit code/name first, then canonical IDs
  if (code === 'AL' || name === 'al' || name.includes('annual')) {
    return 'AL';
  }
  if (code === 'CL' || name === 'cl' || name.includes('casual')) {
    return 'CL';
  }
  if (code === 'SL' || name === 'sl' || name.includes('sick') || name.includes('medical')) {
    return 'SL';
  }

  if (itemId === 'LT-001') return 'AL';
  if (itemId === 'LT-002') return 'CL';
  if (itemId === 'LT-003') return 'SL';
  if (itemId === 'LT-004') {
    // Only treat LT-004 as LWP if matchedLt isn't SL
    return matchedLt?.quotaType === 'Unlimited' || !matchedLt ? 'LWP' : 'SL';
  }

  return 'OTHER';
}

/**
 * Formats a Monthly Off token or allocation item into strict 'MMM YYYY' uppercase format (e.g., 'JUL 2026').
 */
export function formatMonthlyOffLine(item: any, rawToken?: string): string {
  const tokenStr = String(rawToken || (Array.isArray(item?.consumedEntitlements) ? item.consumedEntitlements[0] : '') || '').trim();
  // Match YYYY-MM inside tokens such as '2026-07', '2026-07_2', 'CF_FY-2025-26_2026-06'
  const ymMatch = tokenStr.match(/(\d{4})-(\d{2})/);
  if (ymMatch) {
    const year = ymMatch[1];
    const mIdx = parseInt(ymMatch[2], 10) - 1;
    if (mIdx >= 0 && mIdx <= 11) {
      return `${SHORT_MONTHS_UPPER[mIdx]} ${year}`;
    }
  }

  // Fallback to monthYearLabel / leaveTypeName (e.g. 'Jul 2026', 'July 2026 Off', 'LT-MO-JUL')
  const label = String(item?.monthYearLabel || item?.leaveTypeName || '').trim();
  const labelMatch = label.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,\-]+(\d{4})\b/i);
  if (labelMatch) {
    return `${labelMatch[1].slice(0, 3).toUpperCase()} ${labelMatch[2]}`;
  }

  // Fallback to leaveTypeId month code if year is inferable from financialYearId
  const idMatch = String(item?.leaveTypeId || '').match(/LT-MO-([A-Z]{3})/i);
  if (idMatch) {
    const mon = idMatch[1].toUpperCase();
    const monNum = SHORT_MONTHS_UPPER.indexOf(mon as any) + 1;
    if (monNum >= 1 && item?.financialYearId) {
      const fy = parseFinancialYearInfo(item.financialYearId);
      const yr = monNum >= 7 ? fy.startYear : fy.endYear;
      return `${mon} ${yr}`;
    }
    return mon;
  }

  return label ? label.toUpperCase() : 'MONTHLY OFF';
}

/**
 * Strips redundant token prefix ('CF_...') to get canonical 'YYYY-MM' base token for restoration matching.
 */
function extractBaseMonthlyToken(token: string): string {
  const match = String(token || '').match(/(\d{4}-\d{2}(?:_\d+)?)/);
  return match ? match[1] : String(token || '').trim();
}

/**
 * Formats a Gazetted Leave allocation item as its actual leave date + English year ('14 AUG 2026').
 */
export function formatGazettedLeaveLine(
  item: any,
  rawToken: string | undefined,
  recStartDateISO: string,
  leaveTypes: LeaveType[],
  gazettedEvents: GazettedHolidayEvent[]
): string {
  // 1. Direct eventDate on the transaction item
  if (item?.eventDate) {
    const formatted = formatDateUpperMonth(item.eventDate);
    if (formatted) return formatted;
  }

  // 2. Match against GazettedHolidayEvents collection
  const itemLtId = String(item?.leaveTypeId || '').trim();
  const tok = String(rawToken || (Array.isArray(item?.consumedEntitlements) ? item.consumedEntitlements[0] : '') || '').trim();
  const fyFromTok = tok.match(/^(FY-\d{4}-\d{2})_/)?.[1];
  const allocFY = item?.financialYearId || item?.sourceFinancialYearId || fyFromTok || getFinancialYearFromDate(recStartDateISO);

  const matchedEvent = gazettedEvents.find((ev) => {
    if (tok && ev.eventId === tok) return true;
    if (itemLtId && ev.leaveTypeId === itemLtId && (!ev.financialYearId || ev.financialYearId === allocFY)) {
      return true;
    }
    return false;
  });

  if (matchedEvent?.eventDate) {
    const formatted = formatDateUpperMonth(matchedEvent.eventDate);
    if (formatted) return formatted;
  }

  // 3. Derive using gazettedLeaveUtils (resolves 14 Aug, 9 Nov, 25 Dec, 5 Feb, 23 Mar, 1 May, 28 May within FY)
  const ltObj: LeaveType | undefined =
    leaveTypes.find((l) => l.leaveTypeId === itemLtId) ||
    (item?.leaveTypeName || item?.eventName
      ? ({
          leaveTypeId: itemLtId,
          leaveTypeName: item.eventName || item.leaveTypeName || '',
          category: 'Gazetted Leaves',
          quotaType: 'Standard',
          maximumQuota: 1,
          displayOrder: 1,
          status: 'Active',
          createdDate: '',
        } as LeaveType)
      : undefined);

  if (ltObj) {
    const derived = deriveGazettedEventDate({
      leaveType: ltObj,
      financialYearId: allocFY,
      eventsList: gazettedEvents,
    });
    if (derived?.eventDate) {
      const formatted = formatDateUpperMonth(derived.eventDate);
      if (formatted) return formatted;
    }
  }

  return String(item?.eventName || item?.leaveTypeName || 'GAZETTED LEAVE').trim().toUpperCase();
}

/**
 * Formats an Islamic Holiday allocation item using its actual holiday name and DB Hijri date & year.
 * Never fabricates Hijri dates.
 */
export function formatIslamicHolidayLine(
  item: any,
  islamicEvents: IslamicHolidayEvent[],
  leaveTypes: LeaveType[]
): string {
  const itemId = String(item?.leaveTypeId || '').trim();
  const itemEventId = String(item?.eventId || '').trim();
  const itemKey = String(item?.holidayKey || '').trim().toUpperCase();
  const itemHijriYear = String(item?.hijriYear || '').trim();
  const itemFY = String(item?.financialYearId || item?.sourceFinancialYearId || '').trim();
  const tokens: string[] = Array.isArray(item?.consumedEntitlements) ? item.consumedEntitlements : [];

  // Match event in Firestore IslamicHolidayEvents
  const matchedEvent = islamicEvents.find((ev) => {
    if (itemEventId && ev.eventId === itemEventId) return true;
    if (tokens.some((t) => ev.eventId === t)) return true;
    if (itemKey && String(ev.holidayKey || '').toUpperCase() === itemKey) {
      if (itemHijriYear && ev.hijriYear && ev.hijriYear.trim() === itemHijriYear) return true;
      if (itemFY && ev.financialYearId === itemFY) return true;
    }
    if (itemId && ev.relatedLeaveTypeId === itemId && (!itemFY || ev.financialYearId === itemFY)) {
      return true;
    }
    return false;
  });

  const matchedLt = leaveTypes.find((lt) => lt.leaveTypeId === itemId);

  // Clean holiday name (strip trailing "(1448 AH)" if we're appending Hijri date & year cleanly)
  const rawName = String(
    item?.eventName || matchedEvent?.eventName || item?.leaveTypeName || matchedLt?.leaveTypeName || 'Islamic Holiday'
  ).trim();
  const cleanName = rawName.replace(/\s*\(\s*\d{4}\s*AH\s*\)\s*$/i, '').trim();

  // Extract authoritative Hijri date from item or IslamicHolidayEvent DB doc
  let dbHijriDate = String(item?.hijriDate || '').trim();
  if (!dbHijriDate || /event$/i.test(dbHijriDate)) {
    if (matchedEvent?.hijriDates && matchedEvent.hijriDates.length > 0) {
      dbHijriDate = matchedEvent.hijriDates.filter(Boolean).join(', ');
    } else if ((matchedEvent as any)?.hijriStartDate) {
      dbHijriDate = String((matchedEvent as any).hijriStartDate).trim();
    } else {
      dbHijriDate = '';
    }
  }

  const dbHijriYear = String(item?.hijriYear || matchedEvent?.hijriYear || '').trim();

  if (dbHijriDate) {
    const hasYearInDate = /\b1[345]\d{2}\b/.test(dbHijriDate) || /\bAH\b/i.test(dbHijriDate);
    if (hasYearInDate || !dbHijriYear) {
      return `${cleanName} (${dbHijriDate})`;
    }
    return `${cleanName} (${dbHijriDate} ${dbHijriYear})`;
  }

  if (dbHijriYear) {
    return `${cleanName} (${dbHijriYear})`;
  }

  return cleanName;
}

/**
 * Safely computes chronological tie-breaker timestamp string for sorting transactions on the same Start Date.
 */
function getCreatedSortKey(rec: any): string {
  const cDate = String(rec?.createdDate || rec?.transactionDate || '').trim();
  const tTime = String(rec?.transactionTime || '').trim();
  if (cDate && cDate.includes('T')) return cDate;
  if (cDate && tTime) return `${cDate}T${tTime}`;
  return cDate || '';
}

/**
 * Resolves total quota / opening balance inputs for a specific FY and card leave slot ('AL' | 'CL' | 'SL').
 */
function resolveFYOpeningInfo({
  employeeId,
  fyId,
  slot,
  leaveTypes,
  quotas,
  quotaSetups,
  carryForwardRecords,
  quotaAdjustments,
  firstTxnPreviousBalance,
}: {
  employeeId: string;
  fyId: string;
  slot: 'AL' | 'CL' | 'SL';
  leaveTypes: LeaveType[];
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  carryForwardRecords: CarryForwardRecord[];
  quotaAdjustments: any[];
  firstTxnPreviousBalance: number | null;
}): number | null {
  const normEmpId = normalizeId(employeeId);

  const matchesSlot = (obj: { leaveTypeId?: string; leaveTypeName?: string; leaveCode?: string; category?: string }) =>
    resolveLeaveCardSlot(obj, leaveTypes) === slot;

  // 1. Find matching EmployeeQuotas doc(s) for this employee, FY, and leave type slot
  const fyQuotaDoc = quotas.find(
    (q) =>
      normalizeId(q.employeeId) === normEmpId &&
      q.financialYearId === fyId &&
      matchesSlot(q)
  );

  // 2. Find matching EmployeeQuotaSetups doc for this employee and FY
  const fySetupDoc = quotaSetups.find(
    (s) => normalizeId(s.employeeId) === normEmpId && s.financialYearId === fyId
  );

  // 3. Find Completed CarryForwardRecords targeting this FY for this slot
  const matchingCFRecs = carryForwardRecords.filter(
    (cf) =>
      normalizeId(cf.employeeId) === normEmpId &&
      cf.newFinancialYearId === fyId &&
      (!cf.status || normalizeStatus(cf.status) === 'completed') &&
      matchesSlot(cf)
  );
  const cfFromRecords = matchingCFRecs.reduce(
    (sum, cf) => sum + Number(cf.actualCarryForward ?? cf.eligibleCarryForward ?? 0),
    0
  );

  // 4. Find any QuotaAdjustments for this employee + FY + slot
  const matchingAdjustments = quotaAdjustments.filter(
    (adj) =>
      normalizeId(adj.employeeId) === normEmpId &&
      (!adj.financialYearId || adj.financialYearId === fyId) &&
      matchesSlot(adj)
  );
  const netAdjustmentDelta = matchingAdjustments.reduce(
    (sum, adj) => sum + Number(adj.adjustmentDays ?? adj.delta ?? adj.amount ?? 0),
    0
  );

  // Determine Year Assigned Quota (original + adjustments)
  let yearQuota: number | null = null;
  if (fyQuotaDoc) {
    const orig = Number(fyQuotaDoc.originalQuota ?? 0);
    const adj = Number(fyQuotaDoc.adjustments ?? 0);
    const hasRevised = fyQuotaDoc.revisedQuota !== undefined && fyQuotaDoc.revisedQuota !== null;
    yearQuota = hasRevised ? Number(fyQuotaDoc.revisedQuota) : orig + adj;

    // Only incorporate standalone QuotaAdjustments if EmployeeQuotas doc hasn't recorded them
    if (adj === 0 && yearQuota === orig && netAdjustmentDelta !== 0) {
      yearQuota += netAdjustmentDelta;
    }
  } else if (fySetupDoc?.basicQuotas) {
    const setupEntry = Object.entries(fySetupDoc.basicQuotas).find(([ltId]) =>
      resolveLeaveCardSlot({ leaveTypeId: ltId }, leaveTypes) === slot
    );
    if (setupEntry && setupEntry[1] !== undefined && setupEntry[1] !== null) {
      yearQuota = Number(setupEntry[1]) + netAdjustmentDelta;
    }
  }

  // Determine Carry Forward added into this FY
  let carryForward = 0;
  if (fyQuotaDoc && fyQuotaDoc.carryForward !== undefined && fyQuotaDoc.carryForward !== null) {
    const qCF = Number(fyQuotaDoc.carryForward);
    // If Quota doc says 0 yet completed CarryForwardRecords exist into this FY, honor CarryForwardRecords
    carryForward = qCF > 0 ? qCF : cfFromRecords;
  } else {
    carryForward = cfFromRecords;
  }

  if (yearQuota !== null || carryForward > 0) {
    // Notice for AL: Combined single Opening Balance = Existing Carry Forward + New FY Assigned Annual Quota
    return Math.max(0, (yearQuota ?? 0) + carryForward);
  }

  // 5. Fallback for unconfigured historical records where transactions preserved previousBalance
  if (firstTxnPreviousBalance !== null && isFinite(firstTxnPreviousBalance) && firstTxnPreviousBalance >= 0) {
    return firstTxnPreviousBalance;
  }

  return null;
}

/**
 * Fetches ALL historical leave, extension, closure, quota, carry-forward, encashment,
 * and holiday data for the selected employee across ALL Financial Years.
 */
export async function fetchEmployeeLeaveCardData(employee: Employee): Promise<LeaveCardRawData> {
  const empId = String(employee.employeeId || '').trim();
  if (!empId) {
    throw new Error('Invalid employee record: Missing Employee ID.');
  }

  const safeOptionalCollection = async <T,>(
    promise: Promise<T>,
    fallback: T,
    collectionLabel: string
  ): Promise<T> => {
    try {
      return await promise;
    } catch (err: any) {
      // If user lacks read permission for an auxiliary module (e.g. encashment or legacy collection),
      // avoid blocking Leave Card unless core collections fail.
      if (err?.code === 'permission-denied') {
        console.warn(`Optional Leave Card dependency skipped (${collectionLabel}):`, err.message);
        return fallback;
      }
      throw err;
    }
  };

  const [
    leaveRecordsSnap,
    leavesTransactionsSnap,
    leaveTransactionsSnap,
    extensionsSnap,
    closuresSnap,
    quotasSnap,
    quotaSetupsSnap,
    carryForwardSnap,
    quotaAdjustmentsSnap,
    encashmentsSnap,
    leaveTypesSnap,
    financialYearsSnap,
    gazettedSnap,
    islamicSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', empId))),
    safeOptionalCollection(
      getDocs(query(collection(db, 'LeavesTransactions'), where('employeeId', '==', empId))),
      null,
      'LeavesTransactions'
    ),
    safeOptionalCollection(
      getDocs(query(collection(db, 'LeaveTransactions'), where('employeeId', '==', empId))),
      null,
      'LeaveTransactions'
    ),
    getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', empId))),
    getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', empId))),
    safeOptionalCollection(
      getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', empId))),
      null,
      'EmployeeQuotas'
    ),
    safeOptionalCollection(
      getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', empId))),
      null,
      'EmployeeQuotaSetups'
    ),
    safeOptionalCollection(
      getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', empId))),
      null,
      'CarryForwardRecords'
    ),
    safeOptionalCollection(
      getDocs(query(collection(db, 'QuotaAdjustments'), where('employeeId', '==', empId))),
      null,
      'QuotaAdjustments'
    ),
    safeOptionalCollection(
      getDocs(query(collection(db, 'LeaveEncashments'), where('employeeId', '==', empId))),
      null,
      'LeaveEncashments'
    ),
    getDocs(collection(db, 'LeaveTypes')),
    getDocs(collection(db, 'FinancialYears')),
    getDocs(collection(db, 'GazettedHolidayEvents')),
    getDocs(collection(db, 'IslamicHolidayEvents')),
  ]);

  return {
    employee,
    leaveRecords: leaveRecordsSnap.docs.map((d) => ({ ...(d.data() as LeaveRecord), leaveId: (d.data() as LeaveRecord).leaveId || d.id })),
    leavesTransactions: leavesTransactionsSnap ? leavesTransactionsSnap.docs.map((d) => ({ ...d.data(), leaveId: d.data().leaveId || d.id })) : [],
    leaveTransactions: leaveTransactionsSnap ? leaveTransactionsSnap.docs.map((d) => ({ ...d.data(), leaveId: d.data().leaveId || d.id })) : [],
    extensions: extensionsSnap.docs.map((d) => d.data() as LeaveExtension),
    closures: closuresSnap.docs.map((d) => d.data() as LeaveClosure),
    quotas: quotasSnap ? quotasSnap.docs.map((d) => d.data() as EmployeeQuota) : [],
    quotaSetups: quotaSetupsSnap ? quotaSetupsSnap.docs.map((d) => d.data() as EmployeeQuotaSetup) : [],
    carryForwardRecords: carryForwardSnap ? carryForwardSnap.docs.map((d) => d.data() as CarryForwardRecord) : [],
    quotaAdjustments: quotaAdjustmentsSnap ? quotaAdjustmentsSnap.docs.map((d) => d.data()) : [],
    encashmentRecords: encashmentsSnap ? encashmentsSnap.docs.map((d) => d.data() as LeaveEncashmentRecord) : [],
    leaveTypes: leaveTypesSnap.docs.map((d) => d.data() as LeaveType),
    financialYears: financialYearsSnap.docs.map((d) => d.data() as FinancialYear),
    gazettedEvents: gazettedSnap.docs.map((d) => d.data() as GazettedHolidayEvent),
    islamicEvents: islamicSnap.docs.map((d) => d.data() as IslamicHolidayEvent),
  };
}

/**
 * Pure builder that transforms raw Firestore records for one employee into the complete
 * Financial Year-wise Leave Card data model (newest FY first, chronological rows oldest-first).
 */
export function buildEmployeeLeaveCardModel(raw: LeaveCardRawData): EmployeeLeaveCardModel {
  const {
    employee,
    leaveRecords = [],
    leavesTransactions = [],
    leaveTransactions = [],
    extensions = [],
    closures = [],
    quotas = [],
    quotaSetups = [],
    carryForwardRecords = [],
    quotaAdjustments = [],
    encashmentRecords = [],
    leaveTypes = [],
    gazettedEvents = [],
    islamicEvents = [],
  } = raw;

  const normEmpId = normalizeId(employee.employeeId);
  const joiningDateISO = parseDateToISO(employee.joiningDate) || String(employee.joiningDate || '').trim();

  const employeeInfo: LeaveCardEmployeeInfo = {
    employeeId: employee.employeeId || '—',
    employeeName: employee.employeeName || '—',
    designation: employee.designation || '—',
    joiningDateISO,
    joiningDateDisplay: joiningDateISO ? formatDate(joiningDateISO) : '—',
  };

  // 1. Track any leaveId explicitly marked Cancelled / Rejected / Deleted / Voided / Reversed across any ledger
  const cancelledLeaveIds = new Set<string>();
  const registerStatusCheck = (arr: any[]) => {
    arr.forEach((rec) => {
      if (!rec) return;
      if (normalizeId(rec.employeeId) !== normEmpId) return;
      const lid = String(rec.leaveId || rec.id || '').trim();
      if (lid && isExcludedStatus(rec.status)) {
        cancelledLeaveIds.add(lid);
      }
    });
  };
  registerStatusCheck(leaveRecords);
  registerStatusCheck(leavesTransactions);
  registerStatusCheck(leaveTransactions);

  // 2. Deduplicate valid records by leaveId (preferring LeaveRecords as primary source)
  const txnById = new Map<string, any>();
  const mergeRecord = (rec: any, sourcePriority: 'primary' | 'secondary') => {
    if (!rec) return;
    if (normalizeId(rec.employeeId) !== normEmpId) return;
    const lid = String(rec.leaveId || rec.id || '').trim();
    if (!lid || cancelledLeaveIds.has(lid) || isExcludedStatus(rec.status)) return;

    const existing = txnById.get(lid);
    if (!existing) {
      txnById.set(lid, { ...rec, leaveId: lid });
      return;
    }
    if (sourcePriority === 'primary') {
      txnById.set(lid, {
        ...existing,
        ...rec,
        leaveId: lid,
        selectedLeaveTypes:
          Array.isArray(rec.selectedLeaveTypes) && rec.selectedLeaveTypes.length > 0
            ? rec.selectedLeaveTypes
            : existing.selectedLeaveTypes || rec.leaveTypes || existing.leaveTypes || [],
      });
    } else {
      txnById.set(lid, {
        ...rec,
        ...existing,
        leaveId: lid,
        selectedLeaveTypes:
          Array.isArray(existing.selectedLeaveTypes) && existing.selectedLeaveTypes.length > 0
            ? existing.selectedLeaveTypes
            : rec.selectedLeaveTypes || existing.leaveTypes || rec.leaveTypes || [],
      });
    }
  };

  leaveRecords.forEach((r) => mergeRecord(r, 'primary'));
  leavesTransactions.forEach((r) => mergeRecord(r, 'secondary'));
  leaveTransactions.forEach((r) => mergeRecord(r, 'secondary'));

  // 3. Bucket valid transactions strictly by Leave Start Date -> Financial Year (1 July - 30 June)
  interface PreparedTxn {
    rec: any;
    leaveId: string;
    startDateISO: string;
    endDateISO: string;
    createdSortKey: string;
    alDays: number;
    clDays: number;
    slDays: number;
    hasAL: boolean;
    hasCL: boolean;
    hasSL: boolean;
    alStoredPrevBal: number | null;
    clStoredPrevBal: number | null;
    slStoredPrevBal: number | null;
    alStoredRemBal: number | null;
    clStoredRemBal: number | null;
    slStoredRemBal: number | null;
    lwpDays: number;
    moLines: string[];
    glLines: string[];
    islamicLines: string[];
  }

  const bucketsByFY = new Map<
    string,
    {
      fyId: string;
      startYear: number;
      endYear: number;
      display: string;
      txns: PreparedTxn[];
    }
  >();

  Array.from(txnById.values()).forEach((rec) => {
    const startDateISO = parseDateToISO(rec.leaveStartDate);
    if (!startDateISO) return;

    const fyInfo = getFinancialYearFromStartDate(startDateISO);
    if (!fyInfo) return;

    // Matching extensions & closures for this leaveId
    const recExts = extensions.filter(
      (e) =>
        normalizeId(e.employeeId) === normEmpId &&
        (e.leaveId === rec.leaveId || e.extensionId?.startsWith(rec.leaveId))
    );
    const recClosures = closures.filter(
      (c) => normalizeId(c.employeeId) === normEmpId && c.leaveId === rec.leaveId
    );

    // Resolve End Date considering extensions
    let endDateISO = '';
    if (recExts.length > 0) {
      const sortedExts = [...recExts].sort((a, b) =>
        String(b.newExpectedReturnDate || '').localeCompare(String(a.newExpectedReturnDate || ''))
      );
      if (sortedExts[0]?.newExpectedReturnDate) {
        endDateISO = getPreviousCalendarDay(sortedExts[0].newExpectedReturnDate);
      }
    }
    if (!endDateISO) {
      endDateISO = getRecordActualLeaveEndDate(rec) || startDateISO;
    }

    // Gather allocations (base + extension allocations)
    const rawBaseAllocs: any[] =
      Array.isArray(rec.selectedLeaveTypes) && rec.selectedLeaveTypes.length > 0
        ? rec.selectedLeaveTypes
        : Array.isArray(rec.leaveTypes) && rec.leaveTypes.length > 0
        ? rec.leaveTypes
        : rec.leaveTypeId
        ? [
            {
              leaveTypeId: rec.leaveTypeId,
              leaveTypeName: rec.leaveTypeName,
              days: rec.totalLeaveDays || 1,
            },
          ]
        : [];

    const combinedAllocs: { item: any; days: number }[] = rawBaseAllocs.map((a) => ({
      item: a,
      days: Number(a?.days ?? a?.deductedDays ?? 0),
    }));

    recExts.forEach((ext) => {
      const extList = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || (ext as any).leaveTypes || [];
      if (Array.isArray(extList)) {
        extList.forEach((ea) => {
          const d = Number(ea?.days ?? ea?.deductedDays ?? 0);
          if (d > 0) {
            combinedAllocs.push({ item: ea, days: d });
          }
        });
      }
    });

    // Account for early return closure restoration (LIFO matching calculateAuthoritativeLeaveUsage)
    const restoredPerIndex = new Array<number>(combinedAllocs.length).fill(0);
    let remainingToRestore = recClosures.reduce(
      (sum, c) => sum + Number(c.unusedDaysRestored || 0),
      0
    );
    for (let i = combinedAllocs.length - 1; i >= 0 && remainingToRestore > 0; i--) {
      const gross = Math.max(0, combinedAllocs[i].days);
      const restoreNow = Math.min(gross, remainingToRestore);
      restoredPerIndex[i] = restoreNow;
      remainingToRestore -= restoreNow;
    }

    // Also track restored entitlement tokens if explicitly listed in closure.restoredEntitlements
    const restoredTokenCounts = new Map<string, number>();
    recClosures.forEach((c) => {
      if (Array.isArray(c.restoredEntitlements)) {
        c.restoredEntitlements.forEach((tok) => {
          const clean = String(tok || '').trim();
          if (!clean) return;
          restoredTokenCounts.set(clean, (restoredTokenCounts.get(clean) || 0) + 1);
          const baseTok = extractBaseMonthlyToken(clean);
          if (baseTok !== clean) {
            restoredTokenCounts.set(baseTok, (restoredTokenCounts.get(baseTok) || 0) + 1);
          }
        });
      }
    });

    let alDays = 0;
    let clDays = 0;
    let slDays = 0;
    let hasAL = false;
    let hasCL = false;
    let hasSL = false;
    let alStoredPrevBal: number | null = null;
    let clStoredPrevBal: number | null = null;
    let slStoredPrevBal: number | null = null;
    let alStoredRemBal: number | null = null;
    let clStoredRemBal: number | null = null;
    let slStoredRemBal: number | null = null;
    let lwpDays = 0;
    const moLines: string[] = [];
    const glLines: string[] = [];
    const glSeenTokens = new Set<string>();
    const islamicLines: string[] = [];
    const islamicSeenKeys = new Set<string>();

    combinedAllocs.forEach((entry, idx) => {
      const { item, days: grossDays } = entry;
      const restored = restoredPerIndex[idx] || 0;
      const netDays = Math.max(0, grossDays - restored);
      const slot = resolveLeaveCardSlot(item, leaveTypes);

      const prevBalNum =
        typeof item?.previousBalance === 'number' && isFinite(item.previousBalance)
          ? item.previousBalance
          : null;
      const remBalNum =
        typeof item?.remainingBalance === 'number' && isFinite(item.remainingBalance)
          ? item.remainingBalance
          : null;

      if (slot === 'AL') {
        if (netDays > 0 || (grossDays > 0 && restored < grossDays)) {
          hasAL = true;
          alDays += netDays;
        }
        if (alStoredPrevBal === null && prevBalNum !== null) alStoredPrevBal = prevBalNum;
        if (remBalNum !== null) alStoredRemBal = remBalNum;
      } else if (slot === 'CL') {
        if (netDays > 0 || (grossDays > 0 && restored < grossDays)) {
          hasCL = true;
          clDays += netDays;
        }
        if (clStoredPrevBal === null && prevBalNum !== null) clStoredPrevBal = prevBalNum;
        if (remBalNum !== null) clStoredRemBal = remBalNum;
      } else if (slot === 'SL') {
        if (netDays > 0 || (grossDays > 0 && restored < grossDays)) {
          hasSL = true;
          slDays += netDays;
        }
        if (slStoredPrevBal === null && prevBalNum !== null) slStoredPrevBal = prevBalNum;
        if (remBalNum !== null) slStoredRemBal = remBalNum;
      } else if (slot === 'LWP') {
        if (netDays > 0) lwpDays += netDays;
      } else if (slot === 'MO') {
        if (netDays <= 0) return;
        const toks: string[] = Array.isArray(item?.consumedEntitlements) && item.consumedEntitlements.length > 0
          ? item.consumedEntitlements
          : [''];
        let consumedThisAlloc = 0;
        for (const tok of toks) {
          if (consumedThisAlloc >= netDays) break;
          const baseTok = extractBaseMonthlyToken(tok);
          if (tok && (restoredTokenCounts.get(tok) || 0) > 0) {
            restoredTokenCounts.set(tok, restoredTokenCounts.get(tok)! - 1);
            continue;
          }
          if (baseTok && (restoredTokenCounts.get(baseTok) || 0) > 0) {
            restoredTokenCounts.set(baseTok, restoredTokenCounts.get(baseTok)! - 1);
            continue;
          }
          moLines.push(formatMonthlyOffLine(item, tok));
          consumedThisAlloc++;
        }
      } else if (slot === 'GL') {
        if (netDays <= 0) return;
        const toks: string[] = Array.isArray(item?.consumedEntitlements) && item.consumedEntitlements.length > 0
          ? item.consumedEntitlements
          : [''];
        for (const tok of toks) {
          if (tok && (restoredTokenCounts.get(tok) || 0) > 0) {
            restoredTokenCounts.set(tok, restoredTokenCounts.get(tok)! - 1);
            continue;
          }
          const dedupeKey = tok || String(item?.leaveTypeId || item?.eventName || idx);
          if (glSeenTokens.has(dedupeKey)) continue;
          glSeenTokens.add(dedupeKey);
          glLines.push(formatGazettedLeaveLine(item, tok, startDateISO, leaveTypes, gazettedEvents));
          break; // 1 Gazetted event allocation represents 1 holiday
        }
      } else if (slot === 'ISLAMIC') {
        if (netDays <= 0) return;
        const line = formatIslamicHolidayLine(item, islamicEvents, leaveTypes);
        const key = `${item?.eventId || item?.holidayKey || item?.leaveTypeId || line}`;
        if (!islamicSeenKeys.has(key)) {
          islamicSeenKeys.add(key);
          islamicLines.push(line);
        }
      }
    });

    if (!bucketsByFY.has(fyInfo.fyId)) {
      bucketsByFY.set(fyInfo.fyId, {
        ...fyInfo,
        txns: [],
      });
    }

    bucketsByFY.get(fyInfo.fyId)!.txns.push({
      rec,
      leaveId: rec.leaveId,
      startDateISO,
      endDateISO,
      createdSortKey: getCreatedSortKey(rec),
      alDays,
      clDays,
      slDays,
      hasAL,
      hasCL,
      hasSL,
      alStoredPrevBal,
      clStoredPrevBal,
      slStoredPrevBal,
      alStoredRemBal,
      clStoredRemBal,
      slStoredRemBal,
      lwpDays,
      moLines,
      glLines,
      islamicLines,
    });
  });

  // 4. Sort FY buckets: NEWEST Financial Year first, OLDER Financial Years afterward
  const sortedFYBuckets = Array.from(bucketsByFY.values()).sort(
    (a, b) => b.startYear - a.startYear
  );

  // 5. Build each FY section with chronological transactions (Oldest Start Date -> Newest Start Date)
  //    and step historical remaining balances chronologically + compute FY summary.
  let totalTransactions = 0;

  const sections: LeaveCardFinancialYearSection[] = sortedFYBuckets.map((bucket) => {
    const chronoTxns = [...bucket.txns].sort((a, b) => {
      if (a.startDateISO !== b.startDateISO) {
        return a.startDateISO.localeCompare(b.startDateISO);
      }
      if (a.createdSortKey !== b.createdSortKey) {
        return a.createdSortKey.localeCompare(b.createdSortKey);
      }
      return String(a.leaveId || '').localeCompare(String(b.leaveId || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
    });

    totalTransactions += chronoTxns.length;

    const firstAlPrev = chronoTxns.find((t) => t.hasAL && t.alStoredPrevBal !== null)?.alStoredPrevBal ?? null;
    const firstClPrev = chronoTxns.find((t) => t.hasCL && t.clStoredPrevBal !== null)?.clStoredPrevBal ?? null;
    const firstSlPrev = chronoTxns.find((t) => t.hasSL && t.slStoredPrevBal !== null)?.slStoredPrevBal ?? null;

    const alOpening = resolveFYOpeningInfo({
      employeeId: employee.employeeId,
      fyId: bucket.fyId,
      slot: 'AL',
      leaveTypes,
      quotas,
      quotaSetups,
      carryForwardRecords,
      quotaAdjustments,
      firstTxnPreviousBalance: firstAlPrev,
    });
    const clOpening = resolveFYOpeningInfo({
      employeeId: employee.employeeId,
      fyId: bucket.fyId,
      slot: 'CL',
      leaveTypes,
      quotas,
      quotaSetups,
      carryForwardRecords,
      quotaAdjustments,
      firstTxnPreviousBalance: firstClPrev,
    });
    const slOpening = resolveFYOpeningInfo({
      employeeId: employee.employeeId,
      fyId: bucket.fyId,
      slot: 'SL',
      leaveTypes,
      quotas,
      quotaSetups,
      carryForwardRecords,
      quotaAdjustments,
      firstTxnPreviousBalance: firstSlPrev,
    });

    // Resolve authoritative AL Encashments for this FY
    const fyEncashDocs = encashmentRecords.filter(
      (e) =>
        normalizeId(e.employeeId) === normEmpId &&
        (!e.financialYearId || e.financialYearId === bucket.fyId) &&
        (!e.status || normalizeStatus(e.status) === 'encashed')
    );
    let totalAlEncashed = 0;
    const datedEncashments: { dateISO: string; days: number; applied: boolean }[] = [];

    if (fyEncashDocs.length > 0) {
      fyEncashDocs.forEach((enc) => {
        const days = Number(enc.encashedDays ?? enc.annualLeaveEncash ?? 0);
        if (days > 0) {
          totalAlEncashed += days;
          const dateISO = parseDateToISO(enc.encashedDate) || '';
          if (dateISO) {
            datedEncashments.push({ dateISO, days, applied: false });
          }
        }
      });
    } else {
      const alQuotaDoc = quotas.find(
        (q) =>
          normalizeId(q.employeeId) === normEmpId &&
          q.financialYearId === bucket.fyId &&
          resolveLeaveCardSlot(q, leaveTypes) === 'AL'
      );
      totalAlEncashed = Number(alQuotaDoc?.encashed || 0);
    }

    let runningAL = alOpening;
    let runningCL = clOpening;
    let runningSL = slOpening;

    let totalALAssigned = 0;
    let totalCLAssigned = 0;
    let totalSLAssigned = 0;
    let totalLWPAssigned = 0;

    const rows: LeaveCardTransactionRow[] = chronoTxns.map((t) => {
      // Deduct any mid-year AL encashments that occurred strictly before/on this leave's Start Date
      if (runningAL !== null) {
        datedEncashments.forEach((enc) => {
          if (!enc.applied && enc.dateISO && enc.dateISO <= t.startDateISO) {
            runningAL = Math.max(0, runningAL! - enc.days);
            enc.applied = true;
          }
        });
      }

      let alCell: LeaveCardQuotaCell;
      if (t.hasAL) {
        totalALAssigned += t.alDays;
        if (runningAL !== null) {
          const opening = runningAL;
          const closing = Math.max(0, opening - t.alDays);
          runningAL = closing;
          alCell = {
            isAssigned: true,
            opening,
            assigned: t.alDays,
            closing,
          };
        } else {
          const opening = t.alStoredPrevBal;
          const closing =
            t.alStoredRemBal !== null
              ? t.alStoredRemBal
              : opening !== null
              ? Math.max(0, opening - t.alDays)
              : null;
          if (closing !== null) {
            runningAL = closing;
          }
          alCell = {
            isAssigned: true,
            opening,
            assigned: t.alDays,
            closing,
          };
        }
      } else {
        alCell = {
          isAssigned: false,
          opening: null,
          assigned: null,
          closing: runningAL,
        };
      }

      let clCell: LeaveCardQuotaCell;
      if (t.hasCL) {
        totalCLAssigned += t.clDays;
        if (runningCL !== null) {
          const opening = runningCL;
          const closing = Math.max(0, opening - t.clDays);
          runningCL = closing;
          clCell = {
            isAssigned: true,
            opening,
            assigned: t.clDays,
            closing,
          };
        } else {
          const opening = t.clStoredPrevBal;
          const closing =
            t.clStoredRemBal !== null
              ? t.clStoredRemBal
              : opening !== null
              ? Math.max(0, opening - t.clDays)
              : null;
          if (closing !== null) {
            runningCL = closing;
          }
          clCell = {
            isAssigned: true,
            opening,
            assigned: t.clDays,
            closing,
          };
        }
      } else {
        clCell = {
          isAssigned: false,
          opening: null,
          assigned: null,
          closing: runningCL,
        };
      }

      let slCell: LeaveCardQuotaCell;
      if (t.hasSL) {
        totalSLAssigned += t.slDays;
        if (runningSL !== null) {
          const opening = runningSL;
          const closing = Math.max(0, opening - t.slDays);
          runningSL = closing;
          slCell = {
            isAssigned: true,
            opening,
            assigned: t.slDays,
            closing,
          };
        } else {
          const opening = t.slStoredPrevBal;
          const closing =
            t.slStoredRemBal !== null
              ? t.slStoredRemBal
              : opening !== null
              ? Math.max(0, opening - t.slDays)
              : null;
          if (closing !== null) {
            runningSL = closing;
          }
          slCell = {
            isAssigned: true,
            opening,
            assigned: t.slDays,
            closing,
          };
        }
      } else {
        slCell = {
          isAssigned: false,
          opening: null,
          assigned: null,
          closing: runningSL,
        };
      }

      if (t.lwpDays > 0) {
        totalLWPAssigned += t.lwpDays;
      }

      return {
        leaveId: t.leaveId,
        startDateISO: t.startDateISO,
        endDateISO: t.endDateISO,
        startDateDisplay: formatDate(t.startDateISO),
        endDateDisplay: formatDate(t.endDateISO),
        al: alCell,
        cl: clCell,
        sl: slCell,
        lwp: t.lwpDays > 0 ? t.lwpDays : null,
        mo: t.moLines,
        gl: t.glLines,
        islamicHolidays: t.islamicLines,
      };
    });

    // Closing Balances reconcile full FY Opening - Total Assigned - Encashed (immune to source-CF reset zeros)
    const alClosing = alOpening !== null ? Math.max(0, alOpening - totalALAssigned - totalAlEncashed) : null;
    const clClosing = clOpening !== null ? Math.max(0, clOpening - totalCLAssigned) : null;
    const slClosing = slOpening !== null ? Math.max(0, slOpening - totalSLAssigned) : null;

    const summary: LeaveCardFYSummaryRow[] = [
      {
        key: 'AL',
        leaveTypeLabel: 'Annual Leave (AL)',
        openingBalance: alOpening,
        openingBalanceDisplay: alOpening !== null ? String(alOpening) : '—',
        totalAssigned: totalALAssigned,
        closingBalance: alClosing,
        closingBalanceDisplay: alClosing !== null ? String(alClosing) : '—',
        encashedDays: totalAlEncashed,
      },
      {
        key: 'CL',
        leaveTypeLabel: 'Casual Leave (CL)',
        openingBalance: clOpening,
        openingBalanceDisplay: clOpening !== null ? String(clOpening) : '—',
        totalAssigned: totalCLAssigned,
        closingBalance: clClosing,
        closingBalanceDisplay: clClosing !== null ? String(clClosing) : '—',
        encashedDays: 0,
      },
      {
        key: 'SL',
        leaveTypeLabel: 'Sick Leave (SL)',
        openingBalance: slOpening,
        openingBalanceDisplay: slOpening !== null ? String(slOpening) : '—',
        totalAssigned: totalSLAssigned,
        closingBalance: slClosing,
        closingBalanceDisplay: slClosing !== null ? String(slClosing) : '—',
        encashedDays: 0,
      },
      {
        key: 'LWP',
        leaveTypeLabel: 'Leave Without Pay (LWP)',
        openingBalance: null,
        openingBalanceDisplay: '—',
        totalAssigned: totalLWPAssigned,
        closingBalance: null,
        closingBalanceDisplay: '—',
        encashedDays: 0,
      },
    ];

    return {
      financialYearId: bucket.fyId,
      financialYearDisplay: bucket.display,
      startYear: bucket.startYear,
      endYear: bucket.endYear,
      transactions: rows,
      summary,
    };
  });

  return {
    employeeInfo,
    sections,
    totalTransactions,
  };
}
