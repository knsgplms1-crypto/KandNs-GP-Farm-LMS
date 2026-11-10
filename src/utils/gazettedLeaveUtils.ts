import {
  Employee,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  GazettedHolidayEvent,
  CarryForwardRecord,
  EmployeeQuota,
} from '../types';
import { calculateEmployeeServiceDays } from './serviceCalculator';
import { getFinancialYearDateRange, getFinancialYearFromDate } from './leaveCalculations';
import { parseDateToISO, formatDateToDDMonYYYY } from './dateUtils';

export type GazettedEntitlementState = 'LOCKED' | 'EARNED_AVAILABLE' | 'CONSUMED' | 'CARRIED_FORWARD';

export interface GazettedEntitlementInfo {
  token: string; // e.g. "FY-2026-27_LT-019" or "CF_FY-2025-26_FY-2026-27_LT-019"
  eventId?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  category: string;
  eventDate: string; // "YYYY-MM-DD" e.g. "2026-08-14"
  financialYearId: string;
  state: GazettedEntitlementState;
  isFuture: boolean;
  isServiceEligible: boolean;
  consumedInLeaveId?: string;
  lockReason?: string;
  isCustomConfigured?: boolean;
  isCarriedForward?: boolean;
  sourceFinancialYearId?: string;
  targetFinancialYearId?: string;
  sourceLabel?: string;
}

export interface GazettedScheduleResult {
  financialYearId: string;
  referenceDate: string; // "YYYY-MM-DD"
  entitlements: GazettedEntitlementInfo[];
  earnedTokens: string[]; // Earned up to referenceDate (Available + Consumed)
  availableTokens: string[]; // Currently available to consume
  consumedTokens: string[]; // Already consumed in valid leave records
  lockedTokens: string[]; // Locked due to future date or service tenure requirement
  totalEarned: number;
  totalAvailable: number;
  totalConsumed: number;
  totalLocked: number;
  totalCarriedForward?: number;
}

/**
 * Standard known fixed-date Gazetted holidays mapping in Pakistan:
 * Month (1-12), Day (1-31).
 */
export const KNOWN_GAZETTED_FIXED_DATES: Record<string, { month: number; day: number; defaultName: string }> = {
  '14 aug': { month: 8, day: 14, defaultName: '14 August' },
  '14 august': { month: 8, day: 14, defaultName: '14 August' },
  '9 nov': { month: 11, day: 9, defaultName: '9 November' },
  '9 november': { month: 11, day: 9, defaultName: '9 November' },
  '25 dec': { month: 12, day: 25, defaultName: '25 December' },
  '25 december': { month: 12, day: 25, defaultName: '25 December' },
  '5 feb': { month: 2, day: 5, defaultName: '5 February' },
  '5 february': { month: 2, day: 5, defaultName: '5 February' },
  '23 mar': { month: 3, day: 23, defaultName: '23 March' },
  '23 march': { month: 3, day: 23, defaultName: '23 March' },
  '1 may': { month: 5, day: 1, defaultName: '1 May' },
  '28 may': { month: 5, day: 28, defaultName: '28 May' },
};

/**
 * Checks whether a LeaveType or category string is in the Gazetted Leaves category.
 */
export const isGazettedCategory = (lt?: LeaveType | { category?: string; leaveTypeId?: string; leaveCode?: string; leaveTypeName?: string } | string | null): boolean => {
  if (!lt) return false;
  if (typeof lt === 'object') {
    const id = (lt.leaveTypeId || '').toUpperCase().trim();
    const cat = (lt.category || '').toLowerCase().trim();
    const code = (lt.leaveCode || '').toUpperCase().trim();
    const name = (lt.leaveTypeName || '').toLowerCase().trim();

    // STRICT NEGATIVE: Card Leaves, Monthly Off, and Islamic Holidays are NEVER Gazetted!
    if (
      id === 'LT-001' || id === 'LT-002' || id === 'LT-003' || id === 'LT-004' || id === 'LT-005' ||
      id.startsWith('LT-MO') || id.startsWith('LT-ISL') ||
      code === 'AL' || code === 'CL' || code === 'SL' || code === 'LWP' || code === 'MO' ||
      cat === 'card leaves' || cat === 'monthly off leaves' || cat === 'islamic holidays' || cat === 'eid leaves' ||
      name === 'al' || name === 'annual leave' || name === 'annual leaves' ||
      name === 'cl' || name === 'casual leave' || name === 'sl' || name === 'sick leave' ||
      name === 'lwp' || name === 'leave without pay' || name === 'card leave' || name === 'card leaves' ||
      name.includes('monthly off') || name.includes('islamic') || name.includes('eid') ||
      name === 'muharram' || name === 'rabi_ul_awwal' || name === 'eid_ul_fitr' || name === 'eid_ul_adha'
    ) {
      return false;
    }
    return cat.includes('gazetted') || cat === 'gazetted leaves' || cat === 'gazetted leave' || id.startsWith('LT-GZ') || name.includes('gazetted');
  }
  const str = String(lt).toLowerCase().trim();
  if (
    str === 'card leaves' || str === 'monthly off leaves' || str === 'islamic holidays' || str === 'eid leaves' ||
    str === 'lt-001' || str === 'lt-002' || str === 'lt-003' || str === 'lt-004' || str === 'lt-005' ||
    str.startsWith('lt-mo') || str.startsWith('lt-isl')
  ) {
    return false;
  }
  return str.includes('gazetted') || str === 'gazetted leaves' || str === 'gazetted leave';
};

/**
 * Derives the fixed ISO date ("YYYY-MM-DD") for a fixed-date Gazetted holiday in a Financial Year.
 */
export const deriveFixedGazettedDate = (name: string, financialYearId = 'FY-2026-27'): string | null => {
  const md = parseMonthDayFromName(name);
  if (!md) return null;

  const match = financialYearId.match(/FY-(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  const nextYear = startYear + 1;

  const year = md.month >= 7 ? startYear : nextYear;
  const mStr = String(md.month).padStart(2, '0');
  const dStr = String(md.day).padStart(2, '0');
  return `${year}-${mStr}-${dStr}`;
};

/**
 * Default fallback estimates for Lunar / Islamic Gazetted holidays for recent Financial Years.
 * These can be overridden at runtime by GazettedHolidayEvents documents in Firestore.
 */
const KNOWN_LUNAR_HOLIDAYS_BY_FY: Record<string, Record<string, string>> = {
  'FY-2025-26': {
    'eid milad': '2025-09-05',
  },
  'FY-2026-27': {
    'eid milad': '2026-08-25',
  },
  'FY-2027-28': {
    'eid milad': '2027-08-14',
  },
};

/**
 * Parses month and day from a LeaveType name if present (e.g. "14 Aug", "25 Dec", "5 Feb", "March 23").
 */
export const parseMonthDayFromName = (name: string): { month: number; day: number } | null => {
  if (!name) return null;
  const lower = name.toLowerCase().trim();

  // 1. Check known lookup table
  for (const [key, val] of Object.entries(KNOWN_GAZETTED_FIXED_DATES)) {
    if (lower.includes(key)) {
      return { month: val.month, day: val.day };
    }
  }

  // 2. Regex check: e.g. "14 Aug", "25 December", "5 Feb", "1 May"
  const monthMap: Record<string, number> = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };

  // Pattern 1: Day followed by Month (e.g. "14 Aug", "25 Dec")
  const match1 = lower.match(/\b(\d{1,2})\s*([a-z]+)\b/);
  if (match1) {
    const day = parseInt(match1[1], 10);
    const mStr = match1[2];
    for (const [mKey, mNum] of Object.entries(monthMap)) {
      if (mStr.startsWith(mKey)) {
        if (day >= 1 && day <= 31) return { month: mNum, day };
      }
    }
  }

  // Pattern 2: Month followed by Day (e.g. "Aug 14", "December 25")
  const match2 = lower.match(/\b([a-z]+)\s*(\d{1,2})\b/);
  if (match2) {
    const mStr = match2[1];
    const day = parseInt(match2[2], 10);
    for (const [mKey, mNum] of Object.entries(monthMap)) {
      if (mStr.startsWith(mKey)) {
        if (day >= 1 && day <= 31) return { month: mNum, day };
      }
    }
  }

  return null;
};

/**
 * Calculates the exact annual ISO event date ("YYYY-MM-DD") for a Gazetted Leave Type in a specific Financial Year.
 * Financial Year: 1 July (startYear) -> 30 June (startYear + 1).
 */
export const deriveGazettedEventDate = ({
  leaveType,
  financialYearId = 'FY-2026-27',
  eventsList = [],
}: {
  leaveType: LeaveType;
  financialYearId?: string;
  eventsList?: GazettedHolidayEvent[];
}): { eventDate: string; isCustomConfigured: boolean } => {
  // 1. Check if an explicit GazettedHolidayEvent exists in Firestore for this (leaveTypeId, financialYearId)
  if (eventsList && eventsList.length > 0) {
    const matchedEvent = eventsList.find((ev) => {
      if (ev.leaveTypeId !== leaveType.leaveTypeId) return false;
      if (ev.status === 'Inactive') return false;
      if (ev.financialYearId && ev.financialYearId === financialYearId) return true;
      if (ev.eventDate && getFinancialYearFromDate(ev.eventDate) === financialYearId) return true;
      return false;
    });

    if (matchedEvent && matchedEvent.eventDate) {
      return { eventDate: matchedEvent.eventDate, isCustomConfigured: true };
    }
  }

  // 2. Extract base start year from Financial Year ID (e.g. "FY-2026-27" -> 2026)
  const match = financialYearId.match(/FY-(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  const nextYear = startYear + 1;

  const ltName = leaveType.leaveTypeName || '';
  const lowerName = ltName.toLowerCase().trim();

  // 3. Check lunar/Islamic known holiday tables
  const fyLunar = KNOWN_LUNAR_HOLIDAYS_BY_FY[financialYearId];
  if (fyLunar) {
    for (const [key, dateStr] of Object.entries(fyLunar)) {
      if (lowerName.includes(key)) {
        return { eventDate: dateStr, isCustomConfigured: false };
      }
    }
  }

  // 4. Try parsing Month and Day from Leave Type Name
  const md = parseMonthDayFromName(ltName);
  if (md) {
    // If month is July to Dec (>= 7), it falls in startYear (e.g. 2026)
    // If month is Jan to June (<= 6), it falls in nextYear (e.g. 2027)
    const year = md.month >= 7 ? startYear : nextYear;
    const mStr = String(md.month).padStart(2, '0');
    const dStr = String(md.day).padStart(2, '0');
    return { eventDate: `${year}-${mStr}-${dStr}`, isCustomConfigured: false };
  }

  // 5. Default fallback to 1st of July of the startYear
  return { eventDate: `${startYear}-07-01`, isCustomConfigured: false };
};

/**
 * Returns deterministic unique Gazetted Entitlement Token ID.
 * e.g. "FY-2026-27_LT-019"
 */
export const getGazettedEntitlementToken = (financialYearId: string, leaveTypeId: string): string => {
  const cleanFY = financialYearId || 'FY-2026-27';
  return `${cleanFY}_${leaveTypeId}`;
};

/**
 * Returns deterministic unique token for a Carried-Forward Gazetted Entitlement.
 * e.g. "CF_FY-2025-26_FY-2026-27_LT-019"
 */
export const getCarriedForwardGazettedToken = (
  sourceFinancialYearId: string,
  targetFinancialYearId: string,
  leaveTypeId: string
): string => {
  const cleanSource = sourceFinancialYearId || 'FY-2025-26';
  const cleanTarget = targetFinancialYearId || 'FY-2026-27';
  return `CF_${cleanSource}_${cleanTarget}_${leaveTypeId}`;
};

/**
 * Checks if a token is a Carried-Forward Gazetted Entitlement token.
 */
export const isCarriedForwardGazettedToken = (token: string): boolean => {
  return typeof token === 'string' && token.startsWith('CF_');
};

/**
 * Derives immediately previous financial year ID (e.g. "FY-2026-27" -> "FY-2025-26").
 */
export const getPreviousFinancialYearId = (currentFYId: string): string => {
  const match = (currentFYId || 'FY-2026-27').match(/FY-(\d{4})/);
  if (!match) return 'FY-2025-26';
  const startYear = parseInt(match[1], 10);
  const prevStart = startYear - 1;
  const prevEndShort = String(startYear).slice(-2);
  return `FY-${prevStart}-${prevEndShort}`;
};

/**
 * Extracts map of consumed Gazetted entitlement tokens for an employee in this FY,
 * accounting for valid leave records, extensions, and early-return restorations.
 */
export const extractConsumedGazettedTokens = ({
  employeeId,
  financialYearId = 'FY-2026-27',
  gazettedLeaveTypeIds = new Set<string>(),
  leaveRecords = [],
  extensions = [],
  closures = [],
  excludeLeaveId,
}: {
  employeeId: string;
  financialYearId?: string;
  gazettedLeaveTypeIds?: Set<string>;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  excludeLeaveId?: string;
}): Map<string, string> => {
  const tokenToLeaveIdMap = new Map<string, string>();
  const { startDate, endDate } = getFinancialYearDateRange(financialYearId);

  // 1. Gather valid records for this employee
  const validRecords = leaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
    const st = rec.status as string;
    if (st === 'Cancelled' || st === 'Rejected') return false;
    return true;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Build closures map for fast lookup of restored tokens
  const closureByLeaveId = new Map<string, LeaveClosure>();
  closures.forEach((c) => {
    if (c.employeeId === employeeId && validRecordIds.has(c.leaveId)) {
      closureByLeaveId.set(c.leaveId, c);
    }
  });

  validRecords.forEach((rec) => {
    if (!rec.selectedLeaveTypes || !Array.isArray(rec.selectedLeaveTypes)) return;

    rec.selectedLeaveTypes.forEach((slt) => {
      const isGazetted = isGazettedCategory(slt) || gazettedLeaveTypeIds.has(slt.leaveTypeId);
      if (!isGazetted || slt.days <= 0) return;

      const closure = closureByLeaveId.get(rec.leaveId);
      const restoredTokensSet = new Set(
        closure && Array.isArray(closure.restoredEntitlements) ? closure.restoredEntitlements : []
      );

      // Check if explicit consumedEntitlements are present on slt
      if (Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements.length > 0) {
        slt.consumedEntitlements.forEach((tok) => {
          if (!restoredTokensSet.has(tok)) {
            let tokFY = '';
            if (tok.startsWith('CF_')) {
              const parts = tok.split('_');
              tokFY = parts[2] || '';
            } else if (tok.includes('_')) {
              tokFY = tok.split('_')[0];
            }
            const sltFY = slt.financialYearId || (rec as any).financialYearId;

            // Strict check: if token has an explicit FY prefix, it MUST match financialYearId
            const belongsToFY = tokFY
              ? tokFY === financialYearId
              : (sltFY ? sltFY === financialYearId : (rec.leaveStartDate >= startDate && rec.leaveStartDate <= endDate));

            if (belongsToFY) {
              tokenToLeaveIdMap.set(tok, rec.leaveId);
              if (sltFY === financialYearId || tokFY === financialYearId) {
                const defaultToken = getGazettedEntitlementToken(financialYearId, slt.leaveTypeId);
                tokenToLeaveIdMap.set(defaultToken, rec.leaveId);
              }
            }
          }
        });
      } else {
        const sltFY = slt.financialYearId || (rec as any).financialYearId;
        const recFY = sltFY || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
        if (recFY === financialYearId) {
          // Fallback for historical records: default token is current FY token
          const defaultToken = getGazettedEntitlementToken(financialYearId, slt.leaveTypeId);
          let isConsumed = true;

          // Check if closure restored this Gazetted token
          if (closure && closure.unusedDaysRestored > 0) {
            if (restoredTokensSet.has(defaultToken)) {
              isConsumed = false;
            } else {
              // If restored count covers this item, mark as restored
              let remainingToRestore = closure.unusedDaysRestored;
              for (let i = rec.selectedLeaveTypes.length - 1; i >= 0 && remainingToRestore > 0; i--) {
                const item = rec.selectedLeaveTypes[i];
                const restoreAmt = Math.min(item.days, remainingToRestore);
                if (item.leaveTypeId === slt.leaveTypeId && restoreAmt >= slt.days) {
                  isConsumed = false;
                }
                remainingToRestore -= restoreAmt;
              }
            }
          }

          if (isConsumed) {
            tokenToLeaveIdMap.set(defaultToken, rec.leaveId);
            // If slt.days >= 2 in historical records without explicit tokens, also mark CF token as consumed
            if (slt.days >= 2) {
              const cfToken = getCarriedForwardGazettedToken(getPreviousFinancialYearId(financialYearId), financialYearId, slt.leaveTypeId);
              tokenToLeaveIdMap.set(cfToken, rec.leaveId);
            }
          }
        }
      }
    });
  });

  // 2. Also account for any Gazetted Leave consumed via LeaveExtensions
  extensions.forEach((ext) => {
    if (ext.employeeId !== employeeId) return;
    if (excludeLeaveId && ext.leaveId === excludeLeaveId) return;
    if (!validRecordIds.has(ext.leaveId)) return;

    const closure = closureByLeaveId.get(ext.leaveId);
    const restoredTokensSet = new Set(
      closure && Array.isArray(closure.restoredEntitlements) ? closure.restoredEntitlements : []
    );

    const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
    list.forEach((elt: any) => {
      if (gazettedLeaveTypeIds.has(elt.leaveTypeId) && elt.days > 0) {
        if (Array.isArray(elt.consumedEntitlements) && elt.consumedEntitlements.length > 0) {
          elt.consumedEntitlements.forEach((tok: string) => {
            if (!restoredTokensSet.has(tok)) {
              tokenToLeaveIdMap.set(tok, `${ext.leaveId} (ext)`);
            }
          });
        } else {
          const token = getGazettedEntitlementToken(financialYearId, elt.leaveTypeId);
          if (!restoredTokensSet.has(token)) {
            tokenToLeaveIdMap.set(token, `${ext.leaveId} (ext)`);
          }
        }
      }
    });
  });

  return tokenToLeaveIdMap;
};

/**
 * Calculates canonical schedule of Gazetted holiday entitlements for an employee in a Financial Year.
 * Pure deterministic function: evaluates event dates, tenure eligibility, locked status, consumed states,
 * and carried-forward entitlements from previous financial years.
 */
export const calculateEmployeeGazettedEntitlements = ({
  employee,
  financialYearId = 'FY-2026-27',
  targetFinancialYearId,
  gazettedLeaveTypes = [],
  leaveTypes = [],
  holidayEvents = [],
  gazettedHolidayEvents = [],
  leaveRecords = [],
  extensions = [],
  closures = [],
  referenceDate,
  excludeLeaveId,
  minimumServiceDays,
  configuredHolidayIds,
  carryForwardRecords = [],
  employeeQuotas,
}: {
  employee?: {
    employeeId: string;
    joiningDate?: string;
    employeeName?: string;
    gazettedEligible?: boolean;
    payrollStatus?: string;
  } | null;
  financialYearId?: string;
  targetFinancialYearId?: string;
  gazettedLeaveTypes?: LeaveType[];
  leaveTypes?: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  gazettedHolidayEvents?: GazettedHolidayEvent[];
  leaveRecords?: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  referenceDate?: Date | string | null;
  excludeLeaveId?: string;
  minimumServiceDays?: number;
  configuredHolidayIds?: string[];
  carryForwardRecords?: CarryForwardRecord[];
  employeeQuotas?: EmployeeQuota[] | Record<string, EmployeeQuota>;
}): GazettedScheduleResult => {
  const refDateStr = referenceDate
    ? typeof referenceDate === 'string'
      ? referenceDate.split('T')[0]
      : referenceDate.toISOString().split('T')[0]
    : new Date().toISOString().split('T')[0];

  const sourceLeaveTypes = (gazettedLeaveTypes && gazettedLeaveTypes.length > 0)
    ? gazettedLeaveTypes
    : leaveTypes;

  const sourceEvents = (holidayEvents && holidayEvents.length > 0)
    ? holidayEvents
    : gazettedHolidayEvents;

  const activeGazettedTypes = sourceLeaveTypes.filter((lt) => {
    return isGazettedCategory(lt) && lt.status !== 'Inactive';
  });

  const gazettedTypeIdsSet = new Set(activeGazettedTypes.map((l) => l.leaveTypeId));

  const consumedMap = employee?.employeeId
    ? extractConsumedGazettedTokens({
        employeeId: employee.employeeId,
        financialYearId,
        gazettedLeaveTypeIds: gazettedTypeIdsSet,
        leaveRecords,
        extensions,
        closures,
        excludeLeaveId,
      })
    : new Map<string, string>();

  const entitlements: GazettedEntitlementInfo[] = [];
  const earnedTokens: string[] = [];
  const availableTokens: string[] = [];
  const consumedTokens: string[] = [];
  const lockedTokens: string[] = [];

  const hasConfiguredSet = Array.isArray(configuredHolidayIds);
  const configuredSet = hasConfiguredSet ? new Set(configuredHolidayIds) : null;

  activeGazettedTypes.forEach((lt) => {
    // 1. Current-Year Entitlement
    const { eventDate, isCustomConfigured } = deriveGazettedEventDate({
      leaveType: lt,
      financialYearId,
      eventsList: sourceEvents,
    });

    const token = getGazettedEntitlementToken(financialYearId, lt.leaveTypeId);
    const minRequiredDays = typeof lt.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
      ? Math.max(0, lt.minimumServiceDays)
      : 1;

    let isServiceEligible = true;
    let lockReason: string | undefined;

    if (employee && (employee as any).gazettedEligible === false) {
      lockReason = 'Employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup';
      isServiceEligible = false;
    } else if (configuredSet !== null && !configuredSet.has(lt.leaveTypeId)) {
      lockReason = 'Not entitled in employee quota setup for this Financial Year';
      isServiceEligible = false;
    } else if (employee?.joiningDate) {
      const cleanJoining = parseDateToISO(employee.joiningDate) || employee.joiningDate.trim();
      const cleanEventDate = parseDateToISO(eventDate) || eventDate.trim();
      const isCasual = (employee as any)?.payrollStatus === 'Casual';
      const isSelectedFY = !targetFinancialYearId || financialYearId === targetFinancialYearId;
      const isCasualExceptionApplies = isCasual && isSelectedFY;
      if (!isCasualExceptionApplies && cleanJoining > cleanEventDate) {
        lockReason = `Employee joined on ${formatDateToDDMonYYYY(cleanJoining)}, after holiday event date (${formatDateToDDMonYYYY(cleanEventDate)})`;
        isServiceEligible = false;
      } else {
        const serviceDaysOnEvent = calculateEmployeeServiceDays(cleanJoining, cleanEventDate);
        const serviceDaysAsOfRef = calculateEmployeeServiceDays(cleanJoining, refDateStr);
        if (!isCasualExceptionApplies && serviceDaysOnEvent < minRequiredDays) {
          isServiceEligible = false;
          lockReason = `Service tenure requirement not met (requires ${minRequiredDays}d service, employee had ${serviceDaysOnEvent}d on ${formatDateToDDMonYYYY(cleanEventDate)})`;
        } else if (serviceDaysAsOfRef < minRequiredDays) {
          isServiceEligible = false;
          lockReason = `Service tenure requirement not met (requires ${minRequiredDays}d service, employee had ${serviceDaysAsOfRef}d on ${formatDateToDDMonYYYY(refDateStr)})`;
        }
      }
    }

    let state: GazettedEntitlementState;
    let consumedInLeaveId: string | undefined;

    if (consumedMap.has(token)) {
      state = 'CONSUMED';
      consumedInLeaveId = consumedMap.get(token);
      consumedTokens.push(token);
      earnedTokens.push(token);
    } else if (!isServiceEligible) {
      state = 'LOCKED';
      lockedTokens.push(token);
    } else {
      state = 'EARNED_AVAILABLE';
      availableTokens.push(token);
      earnedTokens.push(token);
    }

    entitlements.push({
      token,
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      category: lt.category,
      eventDate,
      financialYearId,
      sourceFinancialYearId: financialYearId,
      targetFinancialYearId: financialYearId,
      isCarriedForward: false,
      sourceLabel: `Current FY (${financialYearId})`,
      state,
      isFuture: false, // In new architecture, FY boundary controls entitlement
      isServiceEligible,
      consumedInLeaveId,
      lockReason,
      isCustomConfigured,
    });

    // 2. Carried-Forward Entitlement (if employee has eligible carry forward for this holiday)
    let cfAmount = 0;
    let sourceFYId = getPreviousFinancialYearId(financialYearId);

    // Look up in CarryForwardRecords first
    if (carryForwardRecords && carryForwardRecords.length > 0 && employee?.employeeId) {
      const matchedCF = carryForwardRecords.find(
        (r) =>
          r.employeeId === employee.employeeId &&
          r.newFinancialYearId === financialYearId &&
          r.leaveTypeId === lt.leaveTypeId &&
          r.status === 'Completed'
      );
      if (matchedCF && matchedCF.actualCarryForward > 0) {
        cfAmount = matchedCF.actualCarryForward;
        if (matchedCF.previousFinancialYearId) {
          sourceFYId = matchedCF.previousFinancialYearId;
        }
      }
    }

    // Look up in employeeQuotas if cfAmount not found from records
    if (cfAmount <= 0 && employeeQuotas && employee?.employeeId) {
      let quotaForLT: EmployeeQuota | undefined;
      if (Array.isArray(employeeQuotas)) {
        quotaForLT = employeeQuotas.find(
          (q) =>
            q.employeeId === employee.employeeId &&
            q.financialYearId === financialYearId &&
            q.leaveTypeId === lt.leaveTypeId
        );
      } else if (typeof employeeQuotas === 'object') {
        quotaForLT = (employeeQuotas as Record<string, EmployeeQuota>)[lt.leaveTypeId];
      }
      if (quotaForLT && (quotaForLT.carryForward || 0) > 0) {
        cfAmount = Number(quotaForLT.carryForward);
      }
    }

    const maxCF = lt.maximumCarryForward !== undefined && lt.maximumCarryForward !== null
      ? lt.maximumCarryForward
      : 1;
    const eligibleCF = Math.min(cfAmount, maxCF);

    if (eligibleCF > 0) {
      const cfToken = getCarriedForwardGazettedToken(sourceFYId, financialYearId, lt.leaveTypeId);
      const cfDateInfo = deriveGazettedEventDate({
        leaveType: lt,
        financialYearId: sourceFYId,
        eventsList: sourceEvents,
      });

      let isCfConsumed = false;
      let cfConsumedInLeaveId: string | undefined;

      if (consumedMap.has(cfToken)) {
        isCfConsumed = true;
        cfConsumedInLeaveId = consumedMap.get(cfToken);
      } else if (consumedMap.has(`${sourceFYId}_${lt.leaveTypeId}`)) {
        isCfConsumed = true;
        cfConsumedInLeaveId = consumedMap.get(`${sourceFYId}_${lt.leaveTypeId}`);
      } else {
        // Check if total net consumed days for this leave type in this FY exceeds 1 (e.g. multi-day or extension usage)
        const { startDate, endDate } = getFinancialYearDateRange(financialYearId);
        const validRecords = leaveRecords.filter((rec) => {
          if (rec.employeeId !== employee?.employeeId) return false;
          if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
          const st = rec.status as string;
          if (st === 'Cancelled' || st === 'Rejected') return false;
          return rec.leaveStartDate >= startDate && rec.leaveStartDate <= endDate;
        });

        const validRecordIds = new Set(validRecords.map((r) => r.leaveId));
        let totalAssigned = 0;
        let lastLeaveId = '';
        validRecords.forEach((r) => {
          const slt = r.selectedLeaveTypes?.find((s) => s.leaveTypeId === lt.leaveTypeId);
          if (slt && slt.days > 0) {
            totalAssigned += slt.days;
            lastLeaveId = r.leaveId;
          }
        });

        let totalExt = 0;
        extensions.forEach((ext) => {
          if (ext.employeeId !== employee?.employeeId) return;
          if (excludeLeaveId && ext.leaveId === excludeLeaveId) return;
          if (!validRecordIds.has(ext.leaveId)) return;
          const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
          list.forEach((elt: any) => {
            if (elt.leaveTypeId === lt.leaveTypeId && elt.days > 0) {
              totalExt += elt.days;
              lastLeaveId = `${ext.leaveId} (ext)`;
            }
          });
        });

        let totalRestored = 0;
        closures.forEach((cls) => {
          if (cls.employeeId !== employee?.employeeId) return;
          if (!validRecordIds.has(cls.leaveId)) return;
          if (cls.unusedDaysRestored > 0) {
            const parentRec = validRecords.find((r) => r.leaveId === cls.leaveId);
            if (parentRec && parentRec.selectedLeaveTypes) {
              let rem = cls.unusedDaysRestored;
              for (let i = parentRec.selectedLeaveTypes.length - 1; i >= 0 && rem > 0; i--) {
                const slt = parentRec.selectedLeaveTypes[i];
                const amt = Math.min(slt.days, rem);
                if (slt.leaveTypeId === lt.leaveTypeId) {
                  totalRestored += amt;
                }
                rem -= amt;
              }
            }
          }
        });

        const netUsed = Math.max(0, (totalAssigned + totalExt) - totalRestored);
        if (netUsed >= 2) {
          isCfConsumed = true;
          cfConsumedInLeaveId = lastLeaveId;
        }
      }

      let cfState: GazettedEntitlementState;
      let cfLockReason: string | undefined;

      if (employee && (employee as any).gazettedEligible === false) {
        cfState = 'LOCKED';
        cfLockReason = 'Employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup';
        lockedTokens.push(cfToken);
      } else if (isCfConsumed) {
        cfState = 'CONSUMED';
        consumedTokens.push(cfToken);
        earnedTokens.push(cfToken);
      } else {
        cfState = 'CARRIED_FORWARD';
        availableTokens.push(cfToken);
        earnedTokens.push(cfToken);
      }

      entitlements.push({
        token: cfToken,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        eventDate: cfDateInfo.eventDate,
        financialYearId,
        sourceFinancialYearId: sourceFYId,
        targetFinancialYearId: financialYearId,
        isCarriedForward: true,
        sourceLabel: `Carried Forward from ${sourceFYId}`,
        state: cfState,
        isFuture: false,
        isServiceEligible: employee ? (employee as any).gazettedEligible !== false : true,
        consumedInLeaveId: cfConsumedInLeaveId,
        lockReason: cfLockReason,
        isCustomConfigured: cfDateInfo.isCustomConfigured,
      });
    }
  });

  // Sort entitlements: carried-forward first for same leave type, then by eventDate
  entitlements.sort((a, b) => {
    if (a.leaveTypeId === b.leaveTypeId) {
      if (a.isCarriedForward && !b.isCarriedForward) return -1;
      if (!a.isCarriedForward && b.isCarriedForward) return 1;
    }
    return a.eventDate.localeCompare(b.eventDate);
  });

  const totalCarriedForward = entitlements.filter((e) => e.isCarriedForward).length;

  return {
    financialYearId,
    referenceDate: refDateStr,
    entitlements,
    earnedTokens,
    availableTokens,
    consumedTokens,
    lockedTokens,
    totalEarned: earnedTokens.length,
    totalAvailable: availableTokens.length,
    totalConsumed: consumedTokens.length,
    totalLocked: lockedTokens.length,
    totalCarriedForward,
  };
};

/**
 * Calculates a consolidated Gazetted holiday schedule across multiple Financial Years.
 */
export const getMultiFYGazettedSchedule = ({
  employee,
  financialYearIds,
  gazettedLeaveTypes,
  leaveTypes,
  holidayEvents,
  gazettedHolidayEvents,
  leaveRecords,
  extensions,
  closures,
  referenceDate,
  excludeLeaveId,
  minimumServiceDays,
  configuredHolidayIds,
  carryForwardRecords,
  employeeQuotas,
}: Parameters<typeof calculateEmployeeGazettedEntitlements>[0] & { financialYearIds: string[] }): GazettedScheduleResult => {
  const targetFY = financialYearIds.length > 0 ? financialYearIds[financialYearIds.length - 1] : undefined;
  const schedules = financialYearIds.map((fyId) =>
    calculateEmployeeGazettedEntitlements({
      employee,
      financialYearId: fyId,
      targetFinancialYearId: targetFY,
      gazettedLeaveTypes,
      leaveTypes,
      holidayEvents,
      gazettedHolidayEvents,
      leaveRecords,
      extensions,
      closures,
      referenceDate,
      excludeLeaveId,
      minimumServiceDays,
      configuredHolidayIds,
      carryForwardRecords,
      employeeQuotas,
    })
  );

  const combinedEntitlements: GazettedEntitlementInfo[] = [];
  const combinedEarnedSet = new Set<string>();
  const combinedAvailableSet = new Set<string>();
  const combinedConsumedSet = new Set<string>();
  const combinedLockedSet = new Set<string>();

  schedules.forEach((s) => {
    combinedEntitlements.push(...s.entitlements);
    s.earnedTokens.forEach((t) => combinedEarnedSet.add(t));
    s.availableTokens.forEach((t) => combinedAvailableSet.add(t));
    s.consumedTokens.forEach((t) => combinedConsumedSet.add(t));
    s.lockedTokens.forEach((t) => combinedLockedSet.add(t));
  });

  const primarySchedule = schedules[schedules.length - 1];

  return {
    financialYearId: financialYearIds.join(' & '),
    referenceDate: primarySchedule?.referenceDate || (typeof referenceDate === 'string' ? referenceDate : new Date().toISOString().split('T')[0]),
    entitlements: combinedEntitlements,
    earnedTokens: Array.from(combinedEarnedSet),
    availableTokens: Array.from(combinedAvailableSet),
    consumedTokens: Array.from(combinedConsumedSet),
    lockedTokens: Array.from(combinedLockedSet),
    totalEarned: combinedEarnedSet.size,
    totalAvailable: combinedAvailableSet.size,
    totalConsumed: combinedConsumedSet.size,
    totalLocked: combinedLockedSet.size,
    totalCarriedForward: schedules.reduce((sum, s) => sum + (s.totalCarriedForward || 0), 0),
  };
};

/**
 * Validates selected Gazetted holiday entitlement tokens before leave assignment or update.
 * Enforces NO ADVANCE CONSUMPTION and service tenure prerequisites at business logic level.
 */
export const validateGazettedEntitlementsSelection = ({
  requestedTokens,
  schedule,
  requestedDays,
}: {
  requestedTokens: string[];
  schedule: GazettedScheduleResult;
  requestedDays: number;
}): { valid: boolean; errorMessage?: string } => {
  if (requestedDays <= 0 && requestedTokens.length === 0) {
    return { valid: true };
  }

  if (requestedTokens.length !== requestedDays) {
    return {
      valid: false,
      errorMessage: `Gazetted holiday selection mismatch: requested ${requestedDays} day(s), but selected ${requestedTokens.length} holiday entitlement(s).`,
    };
  }

  // Duplicate check
  const unique = new Set(requestedTokens);
  if (unique.size !== requestedTokens.length) {
    return {
      valid: false,
      errorMessage: 'Duplicate Gazetted holiday tokens selected. Each holiday entitlement can only be consumed once.',
    };
  }

  const availableSet = new Set(schedule.availableTokens);

  for (const token of requestedTokens) {
    const ent = schedule.entitlements.find((e) => e.token === token);
    if (!ent) {
      return {
        valid: false,
        errorMessage: `Gazetted holiday token "${token}" is not configured for Financial Year ${schedule.financialYearId}.`,
      };
    }

    if (ent.isFuture) {
      return {
        valid: false,
        errorMessage: `Advance consumption rejected: "${ent.leaveTypeName}" occurs on ${ent.eventDate} and cannot be consumed in advance.`,
      };
    }

    if (ent.state === 'CONSUMED') {
      return {
        valid: false,
        errorMessage: `Gazetted holiday "${ent.leaveTypeName}" (${ent.eventDate}) has already been consumed in leave record "${ent.consumedInLeaveId || 'existing'}". Duplicate consumption is strictly prohibited.`,
      };
    }

    if (!availableSet.has(token) && ent.state !== 'EARNED_AVAILABLE' && ent.state !== 'CARRIED_FORWARD') {
      return {
        valid: false,
        errorMessage: `Gazetted holiday "${ent.leaveTypeName}" is currently locked: ${ent.lockReason || 'Not available'}.`,
      };
    }
  }

  return { valid: true };
};
