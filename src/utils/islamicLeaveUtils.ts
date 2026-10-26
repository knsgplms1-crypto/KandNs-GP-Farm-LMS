import {
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  IslamicHolidayEvent,
  IslamicHolidayKey,
  CarryForwardRecord,
  EmployeeQuota,
  EmployeeQuotaSetup,
} from '../types';
import { getFinancialYearDateRange } from './leaveCalculations';
import { checkLeaveServiceEligibility } from './serviceCalculator';

export const isIslamicCategory = (categoryOrName?: string | LeaveType | null): boolean => {
  if (!categoryOrName) return false;
  if (typeof categoryOrName === 'object') {
    const c = (categoryOrName.category || '').toLowerCase();
    const n = (categoryOrName.leaveTypeName || '').toLowerCase();
    const id = (categoryOrName.leaveTypeId || '').toLowerCase();
    const code = (categoryOrName.leaveCode || '').toLowerCase();
    return c.includes('islamic') || c.includes('eid') || n.includes('islamic') || n.includes('eid') || id.includes('isl') || id.includes('eid') || code.includes('isl') || code.includes('eid');
  }
  const str = String(categoryOrName).toLowerCase();
  return str.includes('islamic') || str.includes('eid') || str.includes('isl') || str.includes('muharram') || str.includes('rabi');
};

export const isEidIslamicCategory = (categoryOrName?: string | LeaveType | null): boolean => {
  return isIslamicCategory(categoryOrName);
};

export const getPreviousFinancialYearId = (currentFYId: string): string => {
  const match = currentFYId.match(/FY-(\d{4})-(\d{2})/);
  if (!match) return 'FY-2025-26';
  const start = parseInt(match[1], 10);
  const prevStart = start - 1;
  const prevEnd = String(start).slice(-2);
  return `FY-${prevStart}-${prevEnd}`;
};

export const getCarriedForwardIslamicToken = (
  sourceFinancialYearId: string,
  targetFinancialYearId: string,
  leaveTypeId: string
): string => {
  return `CF_${sourceFinancialYearId}_${targetFinancialYearId}_${leaveTypeId}`;
};

export interface IslamicEntitlementInfo {
  token: string; // e.g. "FY-2026-27_LT-ISL-EID_UL_FITR" or "CF_FY-2025-26_FY-2026-27_LT-ISL-EID_UL_FITR"
  leaveTypeId: string;
  leaveTypeName: string;
  leaveCode?: string;
  category: string;
  financialYearId: string;
  isCarriedForward: boolean;
  sourceFinancialYearId: string;
  targetFinancialYearId: string;
  sourceLabel: string;
  entitledDays: number;
  usedDays: number;
  remainingDays: number;
  state: 'EARNED_AVAILABLE' | 'CONSUMED' | 'LOCKED' | 'CARRIED_FORWARD';
  isFuture: boolean;
  isServiceEligible: boolean;
  isEmployeeEligible: boolean;
  isUnlimited?: boolean;
  maxAllowedPerRequest?: number;
  consumedInLeaveId?: string;
  lockReason?: string;
  matchingEvent?: IslamicHolidayEvent;
  leaveType: LeaveType;
}

export interface IslamicHolidaysScheduleResult {
  financialYearId: string;
  entitlements: IslamicEntitlementInfo[];
  cfEntitlements: IslamicEntitlementInfo[];
  currentFyEntitlements: IslamicEntitlementInfo[];
  totalAvailable: number;
  totalConsumed: number;
  totalCarriedForward: number;
}

export const HOLIDAY_KEY_DEFAULTS: Record<
  IslamicHolidayKey,
  { eventName: string; defaultDays: number; hijriName: string }
> = {
  MUHARRAM: { eventName: 'Muharram (Ashura)', defaultDays: 2, hijriName: '9-10 Muharram (Ashura)' },
  RABI_UL_AWWAL: { eventName: '12 Rabi-ul-Awwal', defaultDays: 1, hijriName: '12 Rabi-ul-Awwal (Eid Milad-un-Nabi)' },
  EID_UL_FITR: { eventName: 'Eid-ul-Fitr', defaultDays: 3, hijriName: '1-3 Shawwal (Eid-ul-Fitr)' },
  EID_UL_ADHA: { eventName: 'Eid-ul-Adha', defaultDays: 3, hijriName: '10-12 Dhul-Hijjah (Eid-ul-Adha)' },
};

export const ISLAMIC_HOLIDAY_KEYS: IslamicHolidayKey[] = [
  'MUHARRAM',
  'RABI_UL_AWWAL',
  'EID_UL_FITR',
  'EID_UL_ADHA',
];

/**
 * Calculates the numeric Hijri year for a given Gregorian date (or current date if omitted).
 */
export const getHijriYearNumber = (dateInput?: Date | string): number => {
  try {
    const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput || new Date();
    if (isNaN(d.getTime())) return 1448;
    const formatter = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { year: 'numeric' });
    const formatted = formatter.format(d);
    const num = parseInt(formatted.replace(/[^0-9]/g, ''), 10);
    if (!isNaN(num) && num > 1400) return num;
  } catch {
    // Fallback
  }
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput || new Date();
  const gYear = d.getFullYear();
  const approx = Math.round((gYear - 622) * 1.03068);
  return approx || 1448;
};

/**
 * Returns formatted Hijri year label, e.g. "1448 AH".
 */
export const getHijriYearLabel = (dateInput?: Date | string): string => {
  const num = getHijriYearNumber(dateInput);
  return `${num} AH`;
};

/**
 * Derives previous and current Hijri year labels and numbers based on a reference Gregorian date.
 */
export const getPreviousAndCurrentHijriYears = (
  referenceDateInput?: Date | string
): {
  prevHijriYear: string;
  curHijriYear: string;
  prevHijriNum: number;
  curHijriNum: number;
} => {
  const curNum = getHijriYearNumber(referenceDateInput);
  const prevNum = curNum - 1;
  return {
    curHijriNum: curNum,
    curHijriYear: `${curNum} AH`,
    prevHijriNum: prevNum,
    prevHijriYear: `${prevNum} AH`,
  };
};

/**
 * Known astronomical Gregorian dates for Islamic holidays across common Financial Years and Hijri Years.
 * Used as high-reliability fallback when Intl astronomical calendar parser is consulted.
 */
const KNOWN_ASTRONOMICAL_ISLAMIC_DATES: Record<string, Record<IslamicHolidayKey, { startDate: string; hijriDesc: string }>> = {
  '1446': {
    MUHARRAM: { startDate: '2024-07-16', hijriDesc: '9-10 Muharram 1446 AH' },
    RABI_UL_AWWAL: { startDate: '2024-09-16', hijriDesc: '12 Rabi-ul-Awwal 1446 AH' },
    EID_UL_FITR: { startDate: '2025-03-31', hijriDesc: '1 Shawwal 1446 AH' },
    EID_UL_ADHA: { startDate: '2025-06-06', hijriDesc: '10 Dhul-Hijjah 1446 AH' },
  },
  '1446 AH': {
    MUHARRAM: { startDate: '2024-07-16', hijriDesc: '9-10 Muharram 1446 AH' },
    RABI_UL_AWWAL: { startDate: '2024-09-16', hijriDesc: '12 Rabi-ul-Awwal 1446 AH' },
    EID_UL_FITR: { startDate: '2025-03-31', hijriDesc: '1 Shawwal 1446 AH' },
    EID_UL_ADHA: { startDate: '2025-06-06', hijriDesc: '10 Dhul-Hijjah 1446 AH' },
  },
  '1447': {
    MUHARRAM: { startDate: '2025-07-05', hijriDesc: '9-10 Muharram 1447 AH' },
    RABI_UL_AWWAL: { startDate: '2025-09-05', hijriDesc: '12 Rabi-ul-Awwal 1447 AH' },
    EID_UL_FITR: { startDate: '2026-03-20', hijriDesc: '1 Shawwal 1447 AH' },
    EID_UL_ADHA: { startDate: '2026-05-27', hijriDesc: '10 Dhul-Hijjah 1447 AH' },
  },
  '1447 AH': {
    MUHARRAM: { startDate: '2025-07-05', hijriDesc: '9-10 Muharram 1447 AH' },
    RABI_UL_AWWAL: { startDate: '2025-09-05', hijriDesc: '12 Rabi-ul-Awwal 1447 AH' },
    EID_UL_FITR: { startDate: '2026-03-20', hijriDesc: '1 Shawwal 1447 AH' },
    EID_UL_ADHA: { startDate: '2026-05-27', hijriDesc: '10 Dhul-Hijjah 1447 AH' },
  },
  '1448': {
    MUHARRAM: { startDate: '2026-07-24', hijriDesc: '9-10 Muharram 1448 AH' },
    RABI_UL_AWWAL: { startDate: '2026-08-25', hijriDesc: '12 Rabi-ul-Awwal 1448 AH' },
    EID_UL_FITR: { startDate: '2027-03-10', hijriDesc: '1 Shawwal 1448 AH' },
    EID_UL_ADHA: { startDate: '2027-05-17', hijriDesc: '10 Dhul-Hijjah 1448 AH' },
  },
  '1448 AH': {
    MUHARRAM: { startDate: '2026-07-24', hijriDesc: '9-10 Muharram 1448 AH' },
    RABI_UL_AWWAL: { startDate: '2026-08-25', hijriDesc: '12 Rabi-ul-Awwal 1448 AH' },
    EID_UL_FITR: { startDate: '2027-03-10', hijriDesc: '1 Shawwal 1448 AH' },
    EID_UL_ADHA: { startDate: '2027-05-17', hijriDesc: '10 Dhul-Hijjah 1448 AH' },
  },
  '1449': {
    MUHARRAM: { startDate: '2027-07-14', hijriDesc: '9-10 Muharram 1449 AH' },
    RABI_UL_AWWAL: { startDate: '2027-08-14', hijriDesc: '12 Rabi-ul-Awwal 1449 AH' },
    EID_UL_FITR: { startDate: '2028-02-27', hijriDesc: '1 Shawwal 1449 AH' },
    EID_UL_ADHA: { startDate: '2028-05-05', hijriDesc: '10 Dhul-Hijjah 1449 AH' },
  },
  '1449 AH': {
    MUHARRAM: { startDate: '2027-07-14', hijriDesc: '9-10 Muharram 1449 AH' },
    RABI_UL_AWWAL: { startDate: '2027-08-14', hijriDesc: '12 Rabi-ul-Awwal 1449 AH' },
    EID_UL_FITR: { startDate: '2028-02-27', hijriDesc: '1 Shawwal 1449 AH' },
    EID_UL_ADHA: { startDate: '2028-05-05', hijriDesc: '10 Dhul-Hijjah 1449 AH' },
  },
  'FY-2024-25': {
    MUHARRAM: { startDate: '2024-07-16', hijriDesc: '9-10 Muharram 1446 AH' },
    RABI_UL_AWWAL: { startDate: '2024-09-16', hijriDesc: '12 Rabi-ul-Awwal 1446 AH' },
    EID_UL_FITR: { startDate: '2025-03-31', hijriDesc: '1 Shawwal 1446 AH' },
    EID_UL_ADHA: { startDate: '2025-06-06', hijriDesc: '10 Dhul-Hijjah 1446 AH' },
  },
  'FY-2025-26': {
    MUHARRAM: { startDate: '2025-07-05', hijriDesc: '9-10 Muharram 1447 AH' },
    RABI_UL_AWWAL: { startDate: '2025-09-05', hijriDesc: '12 Rabi-ul-Awwal 1447 AH' },
    EID_UL_FITR: { startDate: '2026-03-20', hijriDesc: '1 Shawwal 1447 AH' },
    EID_UL_ADHA: { startDate: '2026-05-27', hijriDesc: '10 Dhul-Hijjah 1447 AH' },
  },
  'FY-2026-27': {
    MUHARRAM: { startDate: '2026-07-24', hijriDesc: '9-10 Muharram 1448 AH' },
    RABI_UL_AWWAL: { startDate: '2026-08-25', hijriDesc: '12 Rabi-ul-Awwal 1448 AH' },
    EID_UL_FITR: { startDate: '2027-03-10', hijriDesc: '1 Shawwal 1448 AH' },
    EID_UL_ADHA: { startDate: '2027-05-17', hijriDesc: '10 Dhul-Hijjah 1448 AH' },
  },
  'FY-2027-28': {
    MUHARRAM: { startDate: '2027-07-14', hijriDesc: '9-10 Muharram 1449 AH' },
    RABI_UL_AWWAL: { startDate: '2027-08-14', hijriDesc: '12 Rabi-ul-Awwal 1449 AH' },
    EID_UL_FITR: { startDate: '2028-02-27', hijriDesc: '1 Shawwal 1449 AH' },
    EID_UL_ADHA: { startDate: '2028-05-05', hijriDesc: '10 Dhul-Hijjah 1449 AH' },
  },
  'FY-2028-29': {
    MUHARRAM: { startDate: '2028-07-03', hijriDesc: '9-10 Muharram 1450 AH' },
    RABI_UL_AWWAL: { startDate: '2028-08-03', hijriDesc: '12 Rabi-ul-Awwal 1450 AH' },
    EID_UL_FITR: { startDate: '2029-02-15', hijriDesc: '1 Shawwal 1450 AH' },
    EID_UL_ADHA: { startDate: '2029-04-24', hijriDesc: '10 Dhul-Hijjah 1450 AH' },
  },
};

export interface IslamicHolidayDateSuggestion {
  holidayKey: IslamicHolidayKey;
  eventName: string;
  suggestedStartDate: string;
  suggestedDates: string[];
  hijriDescription: string;
  note: string;
}

/**
 * Calculates a suggested Gregorian date for an Islamic holiday within a given Financial Year (1 July - 30 June).
 *
 * Workflow:
 * Islamic / Hijri Calendar -> System Suggested Gregorian Date -> Production Manager Review / Confirmation -> Final Company Date
 *
 * The suggested date is purely advisory and can be freely confirmed or adjusted by the Production Manager.
 */
export const getSuggestedIslamicHolidayDate = (
  holidayKey: IslamicHolidayKey,
  financialYearId: string,
  allowedDaysCount?: number
): IslamicHolidayDateSuggestion => {
  const defaults = HOLIDAY_KEY_DEFAULTS[holidayKey];
  const numDays = allowedDaysCount && allowedDaysCount > 0 ? allowedDaysCount : defaults.defaultDays;
  const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(financialYearId);

  let calculatedStartDate = '';
  let hijriDesc = defaults.hijriName;

  // 1. Check known astronomical table first
  if (KNOWN_ASTRONOMICAL_ISLAMIC_DATES[financialYearId]?.[holidayKey]) {
    calculatedStartDate = KNOWN_ASTRONOMICAL_ISLAMIC_DATES[financialYearId][holidayKey].startDate;
    hijriDesc = KNOWN_ASTRONOMICAL_ISLAMIC_DATES[financialYearId][holidayKey].hijriDesc;
  }

  // 2. Dynamic Intl Islamic Calendar Scanner as universal engine
  if (!calculatedStartDate) {
    try {
      const targetHijriMonth =
        holidayKey === 'MUHARRAM' ? 1 : holidayKey === 'RABI_UL_AWWAL' ? 3 : holidayKey === 'EID_UL_FITR' ? 10 : 12;
      const targetHijriDay =
        holidayKey === 'MUHARRAM' ? 9 : holidayKey === 'RABI_UL_AWWAL' ? 12 : holidayKey === 'EID_UL_FITR' ? 1 : 10;

      const intlFormatter = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
      });

      const startD = new Date(fyStart);
      const endD = new Date(fyEnd);

      for (let curr = new Date(startD); curr <= endD; curr.setDate(curr.getDate() + 1)) {
        const parts = intlFormatter.formatToParts(curr);
        const mPart = parts.find((p) => p.type === 'month')?.value;
        const dPart = parts.find((p) => p.type === 'day')?.value;
        const yPart = parts.find((p) => p.type === 'year')?.value;

        if (mPart && dPart) {
          const mNum = parseInt(mPart, 10);
          const dNum = parseInt(dPart, 10);
          if (mNum === targetHijriMonth && dNum === targetHijriDay) {
            calculatedStartDate = curr.toISOString().split('T')[0];
            hijriDesc = `${targetHijriDay} ${
              holidayKey === 'MUHARRAM'
                ? 'Muharram'
                : holidayKey === 'RABI_UL_AWWAL'
                ? "Rabi' al-Awwal"
                : holidayKey === 'EID_UL_FITR'
                ? 'Shawwal'
                : 'Dhul-Hijjah'
            } ${yPart || ''} AH`;
            break;
          }
        }
      }
    } catch {
      // Graceful fallback if Intl is restricted
    }
  }

  // 3. Fallback to middle of FY if no calculation succeeded
  if (!calculatedStartDate) {
    const startYear = parseInt(fyStart.substring(0, 4), 10) || 2026;
    if (holidayKey === 'MUHARRAM') calculatedStartDate = `${startYear}-07-20`;
    else if (holidayKey === 'RABI_UL_AWWAL') calculatedStartDate = `${startYear}-08-25`;
    else if (holidayKey === 'EID_UL_FITR') calculatedStartDate = `${startYear + 1}-03-15`;
    else calculatedStartDate = `${startYear + 1}-05-20`;
  }

  // Generate consecutive date array matching allowedDaysCount
  const suggestedDates: string[] = [];
  const baseDate = new Date(calculatedStartDate);
  for (let i = 0; i < numDays; i++) {
    const d = new Date(baseDate);
    d.setDate(d.getDate() + i);
    suggestedDates.push(d.toISOString().split('T')[0]);
  }

  return {
    holidayKey,
    eventName: defaults.eventName,
    suggestedStartDate: calculatedStartDate,
    suggestedDates,
    hijriDescription: hijriDesc,
    note: 'System suggestion derived from Islamic calendar calculation. Production Manager must confirm or adjust final company date(s).',
  };
};

/**
 * Validates an IslamicHolidayEvent object prior to Firestore persistence.
 * Enforces positive integers, no negative numbers, no decimals, and strict length match between
 * declaredDays (Company Allowed Days) and eventDates.
 */
export const validateIslamicHolidayEvent = (
  event: Partial<IslamicHolidayEvent>
): { valid: boolean; errorMessage?: string } => {
  if (!event.financialYearId) {
    return { valid: false, errorMessage: 'Financial Year ID is required.' };
  }
  if (!event.holidayKey || !ISLAMIC_HOLIDAY_KEYS.includes(event.holidayKey as IslamicHolidayKey)) {
    return { valid: false, errorMessage: 'Valid Islamic Holiday key is required.' };
  }
  if (
    event.declaredDays === undefined ||
    event.declaredDays === null ||
    typeof event.declaredDays !== 'number' ||
    !Number.isInteger(event.declaredDays) ||
    event.declaredDays <= 0
  ) {
    return {
      valid: false,
      errorMessage: 'Company Allowed / Entitled Days must be a positive integer greater than 0 (no decimals or negative values allowed).',
    };
  }
  if (!Array.isArray(event.eventDates) || event.eventDates.length !== event.declaredDays) {
    return {
      valid: false,
      errorMessage: `The number of selected holiday dates (${event.eventDates?.length || 0}) must exactly match Company Allowed Days (${event.declaredDays}).`,
    };
  }
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  for (const dStr of event.eventDates) {
    if (!dStr || !dateRegex.test(dStr) || isNaN(Date.parse(dStr))) {
      return { valid: false, errorMessage: `Invalid date format: "${dStr}". All dates must be in YYYY-MM-DD format.` };
    }
  }
  return { valid: true };
};

export interface IslamicEventEntitlementInfo {
  eventId: string;
  financialYearId: string;
  holidayKey: IslamicHolidayKey;
  eventName: string;
  declaredDays: number; // Represents Company Allowed / Entitled Days
  usedDays: number;
  remainingDays: number;
  eventDates: string[];
  startDate: string;
  endDate: string;
  status: 'Active' | 'Inactive';
  isConfigured: boolean;
}

export interface IslamicScheduleResult {
  financialYearId: string;
  events: IslamicEventEntitlementInfo[];
  totalDeclared: number;
  totalUsed: number;
  totalRemaining: number;
}

/**
 * Calculates authoritative Islamic Holiday usage and balance for an employee in a specific Financial Year.
 *
 * Rules:
 * - Entitlement is FY-specific.
 * - Employee cannot exceed company-approved entitlement in that FY.
 * - Remaining = Math.max(0, CompanyEntitledDays - NetUsedDays).
 * - NetUsedDays = Assigned + Extensions - Restored from Closures.
 */
export const calculateEmployeeIslamicEntitlements = ({
  employeeId,
  employee,
  isEligible,
  financialYearId = 'FY-2026-27',
  eventsList = [],
  leaveRecords = [],
  extensions = [],
  closures = [],
  configuredIslamicEntitlements,
  leaveTypes = [],
}: {
  employeeId: string;
  employee?: { employeeId: string; islamicEligible?: boolean } | null;
  isEligible?: boolean;
  financialYearId?: string;
  eventsList: IslamicHolidayEvent[];
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  configuredIslamicEntitlements?: Record<string, { selected: boolean; days: number }>;
  leaveTypes?: LeaveType[];
}): IslamicScheduleResult => {
  const isEmployeeEligible = isEligible !== undefined ? isEligible : employee?.islamicEligible !== false;
  const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(financialYearId);

  // Filter events for selected FY
  const fyEvents = eventsList.filter((e) => e.financialYearId === financialYearId && e.status === 'Active');

  // Filter valid leave records for this employee in this FY
  const validRecords = leaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    const st = rec.status as string;
    if (st === 'Cancelled' || st === 'Rejected') return false;
    return rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Map used days per leaveTypeId / holidayKey
  const usedDaysMap: Record<string, number> = {};

  validRecords.forEach((rec) => {
    if (!rec.selectedLeaveTypes || !Array.isArray(rec.selectedLeaveTypes)) return;
    rec.selectedLeaveTypes.forEach((slt) => {
      const isIsl = isIslamicCategory(slt.leaveTypeName) || slt.leaveTypeId.includes('ISL') || slt.leaveTypeId.includes('EID');
      if (isIsl && slt.days > 0) {
        const key = slt.leaveTypeId;
        usedDaysMap[key] = (usedDaysMap[key] || 0) + Number(slt.days || 0);
      }
    });
  });

  // Extensions
  if (extensions && Array.isArray(extensions)) {
    extensions.forEach((ext) => {
      if (ext.employeeId !== employeeId || !validRecordIds.has(ext.leaveId)) return;
      const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
      if (Array.isArray(list)) {
        list.forEach((elt: any) => {
          const isIsl = isIslamicCategory(elt.leaveTypeName) || elt.leaveTypeId.includes('ISL') || elt.leaveTypeId.includes('EID');
          if (isIsl && elt.days > 0) {
            const key = elt.leaveTypeId;
            usedDaysMap[key] = (usedDaysMap[key] || 0) + Number(elt.days || 0);
          }
        });
      }
    });
  }

  // Early Return Restorations
  if (closures && Array.isArray(closures)) {
    closures.forEach((cls) => {
      if (cls.employeeId !== employeeId || !validRecordIds.has(cls.leaveId)) return;
      if (cls.unusedDaysRestored && cls.unusedDaysRestored > 0) {
        const parentRec = validRecords.find((r) => r.leaveId === cls.leaveId);
        if (parentRec && parentRec.selectedLeaveTypes) {
          let remainingToRestore = cls.unusedDaysRestored;
          for (let i = parentRec.selectedLeaveTypes.length - 1; i >= 0 && remainingToRestore > 0; i--) {
            const slt = parentRec.selectedLeaveTypes[i];
            const isIsl = isIslamicCategory(slt.leaveTypeName) || slt.leaveTypeId.includes('ISL') || slt.leaveTypeId.includes('EID');
            if (isIsl) {
              const amountForThisType = Math.min(slt.days, remainingToRestore);
              const key = slt.leaveTypeId;
              usedDaysMap[key] = Math.max(0, (usedDaysMap[key] || 0) - amountForThisType);
              remainingToRestore -= amountForThisType;
            }
          }
        }
      }
    });
  }

  const events: IslamicEventEntitlementInfo[] = [];
  let totalDeclared = 0;
  let totalUsed = 0;
  let totalRemaining = 0;

  for (const hKey of ISLAMIC_HOLIDAY_KEYS) {
    const configuredEvent = fyEvents.find((e) => e.holidayKey === hKey);
    const isConfigured = !!configuredEvent;
    const eventId = configuredEvent?.eventId || `${financialYearId}_${hKey}`;
    const eventName = configuredEvent?.eventName || HOLIDAY_KEY_DEFAULTS[hKey].eventName;

    // Check if EmployeeQuotaSetup defined specific entitlement
    let declaredDays = 0;
    if (configuredIslamicEntitlements) {
      // Find matching key
      const match = Object.entries(configuredIslamicEntitlements).find(
        ([k]) => k.includes(hKey) || k === eventId || (configuredEvent && k === configuredEvent.eventId)
      );
      if (match && match[1].selected) {
        declaredDays = match[1].days || 1;
      }
    } else {
      const rawDeclared = configuredEvent ? configuredEvent.declaredDays : 0;
      declaredDays = isEmployeeEligible ? rawDeclared : 0;
    }

    const eventDates = configuredEvent?.eventDates || [];
    const startDate = configuredEvent?.startDate || (eventDates[0] || '');
    const endDate = configuredEvent?.endDate || (eventDates[eventDates.length - 1] || '');

    // Resolve matching canonical Leave Type from master if provided
    const matchingLt = leaveTypes && leaveTypes.length > 0
      ? resolveCanonicalIslamicLeaveType(hKey, eventName, leaveTypes)
      : null;

    // Match used days by key, holidayKey, eventId, or canonical leaveTypeId
    const matchingUsedKeys = Object.keys(usedDaysMap).filter((k) =>
      k.includes(hKey) ||
      k === eventId ||
      (configuredEvent && k === configuredEvent.eventId) ||
      (matchingLt && k === matchingLt.leaveTypeId)
    );
    const usedDays = matchingUsedKeys.reduce((sum, k) => sum + (usedDaysMap[k] || 0), 0);
    const remainingDays = Math.max(0, declaredDays - usedDays);

    totalDeclared += declaredDays;
    totalUsed += usedDays;
    totalRemaining += remainingDays;

    events.push({
      eventId,
      financialYearId,
      holidayKey: hKey,
      eventName,
      declaredDays,
      usedDays,
      remainingDays,
      eventDates,
      startDate,
      endDate,
      status: configuredEvent?.status || 'Active',
      isConfigured: declaredDays > 0,
    });
  }

  return {
    financialYearId,
    events,
    totalDeclared,
    totalUsed,
    totalRemaining,
  };
};

/**
 * Resolves an Islamic holiday event to its canonical, active Leave Type in the master configuration.
 * Avoids any synthetic IDs or runtime guessing.
 */
export const resolveCanonicalIslamicLeaveType = (
  holidayKey: string,
  eventName: string,
  availableLeaveTypes: LeaveType[]
): LeaveType | null => {
  if (!availableLeaveTypes || !Array.isArray(availableLeaveTypes)) return null;

  const keyUpper = (holidayKey || '').toUpperCase().trim();
  const nameLower = (eventName || '').toLowerCase().trim();

  return (
    availableLeaveTypes.find((lt) => {
      if (lt.status !== 'Active') return false;
      const cat = (lt.category || '').toLowerCase().trim();
      if (!cat.includes('islamic') && !cat.includes('eid')) return false;

      const idUpper = (lt.leaveTypeId || '').toUpperCase().trim();
      const codeUpper = (lt.leaveCode || '').toUpperCase().trim();
      const ltNameLower = (lt.leaveTypeName || '').toLowerCase().trim();

      // 1. Exact canonical ID check e.g. "LT-ISL-EID_UL_FITR" or "LT-ISL-MUHARRAM"
      if (idUpper === `LT-ISL-${keyUpper}` || idUpper.endsWith(`_${keyUpper}`)) return true;

      // 2. Exact code match e.g. "EUF", "EUA", "MUH", "RABI"
      if (codeUpper === keyUpper) return true;

      // 3. Name containment e.g. "Eid-ul-Fitr" vs "Eid-ul-Fitr"
      if (ltNameLower === nameLower) return true;
      if (nameLower.includes(ltNameLower) || ltNameLower.includes(nameLower)) return true;

      return false;
    }) || null
  );
};

// Helper to resolve canonical Islamic holiday key from LeaveType details
export const getCanonicalIslamicHolidayKey = (lt: LeaveType): IslamicHolidayKey | null => {
  const id = lt.leaveTypeId.toUpperCase();
  const code = (lt.leaveCode || '').toUpperCase();
  const name = lt.leaveTypeName.toUpperCase();

  if (id.includes('MUHARRAM') || code === 'MUHARRAM' || name.includes('MUHARRAM')) return 'MUHARRAM';
  if (id.includes('RABI') || code === 'RABI_UL_AWWAL' || name.includes('RABI')) return 'RABI_UL_AWWAL';
  if (id.includes('FITR') || code === 'EID_UL_FITR' || name.includes('FITR')) return 'EID_UL_FITR';
  if (id.includes('ADHA') || code === 'EID_UL_ADHA' || name.includes('ADHA')) return 'EID_UL_ADHA';
  return null;
};

export interface CalculateIslamicScheduleParams {
  employee?: { employeeId: string; joiningDate?: string; employeeName?: string; islamicEligible?: boolean } | null;
  financialYearId?: string;
  islamicLeaveTypes: LeaveType[];
  holidayEvents?: IslamicHolidayEvent[];
  leaveRecords?: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  carryForwardRecords?: CarryForwardRecord[];
  employeeQuotas?: EmployeeQuota[] | Record<string, EmployeeQuota>;
  quotaSetup?: EmployeeQuotaSetup | null;
  balances?: Record<string, any>;
  excludeLeaveId?: string;
}

/**
 * Calculates authoritative two-pool Islamic Holidays schedule for an employee:
 * Pool 1: Carried-Forward Entitlements (from prior financial years)
 * Pool 2: Current Financial Year Entitlements (strictly belonging to active financial year)
 *
 * Enforces complete mathematical and transactional separation between the two pools.
 */
export const calculateEmployeeIslamicSchedule = ({
  employee,
  financialYearId = 'FY-2026-27',
  islamicLeaveTypes = [],
  holidayEvents = [],
  leaveRecords = [],
  extensions = [],
  closures = [],
  carryForwardRecords = [],
  employeeQuotas,
  quotaSetup,
  balances = {},
  excludeLeaveId,
}: CalculateIslamicScheduleParams): IslamicHolidaysScheduleResult => {
  const isEmployeeEligible = (employee as any)?.islamicEligible !== false;
  const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(financialYearId);

  // 1. Gather valid leave records for this employee within target FY
  const validRecords = (leaveRecords || []).filter((rec) => {
    if (rec.employeeId !== employee?.employeeId) return false;
    if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
    const st = rec.status as string;
    if (st === 'Cancelled' || st === 'Rejected') return false;
    return rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Helper to resolve canonical Islamic LeaveType ID from raw tokens or names
  const getCanonicalIslamicLtId = (rawId: string, name?: string): string => {
    let cleanId = rawId || '';
    if (cleanId.startsWith('CF_')) {
      cleanId = cleanId.split('_').slice(3).join('_');
    }
    const matched = islamicLeaveTypes.find(
      (il) => il.leaveTypeId === cleanId || (il.leaveCode && il.leaveCode.toUpperCase() === cleanId.toUpperCase())
    );
    if (matched) return matched.leaveTypeId;
    if (name) {
      const nameClean = name.replace(/\(Carried Forward.*?\)/i, '').trim().toLowerCase();
      const matchedByName = islamicLeaveTypes.find(
        (il) =>
          il.leaveTypeName.toLowerCase() === nameClean ||
          nameClean.includes(il.leaveTypeName.toLowerCase()) ||
          il.leaveTypeName.toLowerCase().includes(nameClean)
      );
      if (matchedByName) return matchedByName.leaveTypeId;
    }
    return cleanId;
  };

  // Helper to accurately determine whether a leave item consumed from the Carried-Forward pool
  const isCfRecordConsumption = (slt: any): boolean => {
    if (!slt) return false;
    if (slt.isCarriedForward === true || slt.isCarriedForward === 'true') return true;
    if (typeof slt.leaveTypeId === 'string' && slt.leaveTypeId.startsWith('CF_')) return true;
    if (
      Array.isArray(slt.consumedEntitlements) &&
      slt.consumedEntitlements.some((tok: string) => String(tok).startsWith('CF_'))
    ) {
      return true;
    }
    if (
      typeof slt.leaveTypeName === 'string' &&
      (slt.leaveTypeName.includes('Carried Forward') || slt.leaveTypeName.includes('CF '))
    ) {
      return true;
    }
    return false;
  };

  // 2. Track CF consumed days and Current FY consumed days strictly separately
  const cfUsedMap: Record<string, number> = {};
  const currentFyUsedMap: Record<string, number> = {};
  const consumedCfTokensMap = new Map<string, string>();

  validRecords.forEach((rec) => {
    if (!rec.selectedLeaveTypes || !Array.isArray(rec.selectedLeaveTypes)) return;

    rec.selectedLeaveTypes.forEach((slt) => {
      const isIsl =
        isIslamicCategory(slt.leaveTypeName) ||
        slt.leaveTypeId.includes('ISL') ||
        slt.leaveTypeId.includes('EID') ||
        islamicLeaveTypes.some((il) => il.leaveTypeId === slt.leaveTypeId);

      if (!isIsl || Number(slt.days || 0) <= 0) return;

      const canonicalId = getCanonicalIslamicLtId(slt.leaveTypeId, slt.leaveTypeName);
      const days = Number(slt.days || 0);

      if (isCfRecordConsumption(slt)) {
        cfUsedMap[canonicalId] = (cfUsedMap[canonicalId] || 0) + days;
        if (Array.isArray(slt.consumedEntitlements)) {
          slt.consumedEntitlements.forEach((tok) => {
            if (String(tok).startsWith('CF_')) consumedCfTokensMap.set(String(tok), rec.leaveId);
          });
        }
      } else {
        currentFyUsedMap[canonicalId] = (currentFyUsedMap[canonicalId] || 0) + days;
      }
    });
  });

  // Account for Extensions
  if (extensions && Array.isArray(extensions)) {
    extensions.forEach((ext) => {
      if (ext.employeeId !== employee?.employeeId || !validRecordIds.has(ext.leaveId)) return;
      const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
      if (Array.isArray(list)) {
        list.forEach((elt: any) => {
          const isIsl =
            isIslamicCategory(elt.leaveTypeName) ||
            elt.leaveTypeId?.includes('ISL') ||
            elt.leaveTypeId?.includes('EID') ||
            islamicLeaveTypes.some((il) => il.leaveTypeId === elt.leaveTypeId);

          if (!isIsl || Number(elt.days || 0) <= 0) return;

          const canonicalId = getCanonicalIslamicLtId(elt.leaveTypeId, elt.leaveTypeName);
          const days = Number(elt.days || 0);

          if (isCfRecordConsumption(elt)) {
            cfUsedMap[canonicalId] = (cfUsedMap[canonicalId] || 0) + days;
          } else {
            currentFyUsedMap[canonicalId] = (currentFyUsedMap[canonicalId] || 0) + days;
          }
        });
      }
    });
  }

  // Account for Early Return Closures
  if (closures && Array.isArray(closures)) {
    closures.forEach((cls) => {
      if (cls.employeeId !== employee?.employeeId || !validRecordIds.has(cls.leaveId)) return;
      if (cls.unusedDaysRestored && cls.unusedDaysRestored > 0) {
        const parentRec = validRecords.find((r) => r.leaveId === cls.leaveId);
        if (parentRec && parentRec.selectedLeaveTypes) {
          let remToRestore = cls.unusedDaysRestored;
          for (let i = parentRec.selectedLeaveTypes.length - 1; i >= 0 && remToRestore > 0; i--) {
            const slt = parentRec.selectedLeaveTypes[i];
            const isIsl =
              isIslamicCategory(slt.leaveTypeName) ||
              slt.leaveTypeId.includes('ISL') ||
              slt.leaveTypeId.includes('EID') ||
              islamicLeaveTypes.some((il) => il.leaveTypeId === slt.leaveTypeId);

            if (isIsl) {
              const toRestore = Math.min(Number(slt.days || 0), remToRestore);
              const canonicalId = getCanonicalIslamicLtId(slt.leaveTypeId, slt.leaveTypeName);

              if (isCfRecordConsumption(slt)) {
                cfUsedMap[canonicalId] = Math.max(0, (cfUsedMap[canonicalId] || 0) - toRestore);
              } else {
                currentFyUsedMap[canonicalId] = Math.max(0, (currentFyUsedMap[canonicalId] || 0) - toRestore);
              }
              remToRestore -= toRestore;
            }
          }
        }
      }
    });
  }

  const quotaList: EmployeeQuota[] = Array.isArray(employeeQuotas)
    ? employeeQuotas
    : employeeQuotas
    ? Object.values(employeeQuotas)
    : [];

  const cfEntitlements: IslamicEntitlementInfo[] = [];
  const currentFyEntitlements: IslamicEntitlementInfo[] = [];

  // -------------------------------------------------------------------------
  // POOL 1: CARRIED-FORWARD ENTITLEMENTS (Top Section)
  // -------------------------------------------------------------------------
  if (employee?.employeeId && isEmployeeEligible) {
    const prevFYId = getPreviousFinancialYearId(financialYearId);

    // Identify authoritative carry-forward records from Previous Financial Year
    const eligibleCfRecords = (carryForwardRecords || []).filter((r) => {
      if (r.employeeId !== employee.employeeId) return false;
      const statusOk = !r.status || r.status === 'Completed' || String(r.status).toLowerCase() === 'completed';
      if (!statusOk) return false;
      const fyMatch =
        r.newFinancialYearId === financialYearId ||
        (!r.newFinancialYearId && r.previousFinancialYearId === prevFYId) ||
        r.previousFinancialYearId === prevFYId;
      if (!fyMatch) return false;
      const days = Number(r.actualCarryForward ?? r.eligibleCarryForward ?? r.closingBalance ?? 0);
      if (days <= 0) return false;

      return (
        isIslamicCategory(r.leaveTypeName) ||
        r.leaveTypeId.includes('ISL') ||
        r.leaveTypeId.includes('EID') ||
        islamicLeaveTypes.some((il) => il.leaveTypeId === r.leaveTypeId)
      );
    });

    const cfItemsToProcess: Array<{
      sourceFYId: string;
      leaveTypeId: string;
      leaveTypeName: string;
      actualCarryForward: number;
      lt: LeaveType;
    }> = [];

    eligibleCfRecords.forEach((r) => {
      const canonicalId = getCanonicalIslamicLtId(r.leaveTypeId, r.leaveTypeName);
      const matchedLt = islamicLeaveTypes.find((il) => il.leaveTypeId === canonicalId) || ({
        leaveTypeId: canonicalId,
        leaveTypeName: r.leaveTypeName,
        category: 'Islamic Holidays',
        quotaType: 'Standard',
        maximumQuota: Number(r.actualCarryForward ?? r.eligibleCarryForward ?? r.closingBalance ?? 0),
        status: 'Active',
        displayOrder: 99,
        createdDate: '',
      } as LeaveType);

      const days = Number(r.actualCarryForward ?? r.eligibleCarryForward ?? r.closingBalance ?? 0);

      const existing = cfItemsToProcess.find((item) => item.leaveTypeId === canonicalId);
      if (existing) {
        existing.actualCarryForward = Math.max(existing.actualCarryForward, days);
      } else {
        cfItemsToProcess.push({
          sourceFYId: r.previousFinancialYearId || prevFYId,
          leaveTypeId: canonicalId,
          leaveTypeName: matchedLt.leaveTypeName || r.leaveTypeName,
          actualCarryForward: days,
          lt: matchedLt,
        });
      }
    });

    // Check quotaList for any Islamic leave type with carryForward > 0 if not already in cfItemsToProcess
    quotaList.forEach((q) => {
      if (
        q.employeeId === employee.employeeId &&
        q.financialYearId === financialYearId &&
        Number(q.carryForward || 0) > 0 &&
        (isIslamicCategory(q.leaveTypeName) ||
          q.leaveTypeId.includes('ISL') ||
          q.leaveTypeId.includes('EID') ||
          islamicLeaveTypes.some((il) => il.leaveTypeId === q.leaveTypeId))
      ) {
        const canonicalId = getCanonicalIslamicLtId(q.leaveTypeId, q.leaveTypeName);
        if (!cfItemsToProcess.some((item) => item.leaveTypeId === canonicalId)) {
          const matchedLt = islamicLeaveTypes.find((il) => il.leaveTypeId === canonicalId) || ({
            leaveTypeId: canonicalId,
            leaveTypeName: q.leaveTypeName,
            category: 'Islamic Holidays',
            quotaType: 'Standard',
            maximumQuota: Number(q.carryForward),
            status: 'Active',
            displayOrder: 99,
            createdDate: '',
          } as LeaveType);

          cfItemsToProcess.push({
            sourceFYId: prevFYId,
            leaveTypeId: canonicalId,
            leaveTypeName: matchedLt.leaveTypeName || q.leaveTypeName,
            actualCarryForward: Number(q.carryForward),
            lt: matchedLt,
          });
        }
      }
    });

    cfItemsToProcess.forEach((cfItem) => {
      const cfToken = getCarriedForwardIslamicToken(cfItem.sourceFYId, financialYearId, cfItem.leaveTypeId);
      // Strictly calculate used days from leaves consumed from Pool 1
      const cfUsed = cfUsedMap[cfItem.leaveTypeId] || 0;
      const cfRemaining = Math.max(0, cfItem.actualCarryForward - cfUsed);

      const serviceCheck = checkLeaveServiceEligibility(employee, cfItem.lt);
      const isServiceEligible = serviceCheck.eligible;

      const canonicalKey = getCanonicalIslamicHolidayKey(cfItem.lt);
      const matchingEvent = (holidayEvents || []).find(
        (ev) =>
          (canonicalKey
            ? ev.holidayKey === canonicalKey
            : ev.eventId === cfItem.leaveTypeId ||
              (cfItem.lt.leaveCode && ev.holidayKey === cfItem.lt.leaveCode.toUpperCase()) ||
              (cfItem.leaveTypeId && cfItem.leaveTypeId.toUpperCase().includes(ev.holidayKey?.toUpperCase() || '___')) ||
              (ev.eventName && ev.eventName.toLowerCase().includes(cfItem.leaveTypeName.toLowerCase())) ||
              (cfItem.leaveTypeName && cfItem.leaveTypeName.toLowerCase().includes(ev.eventName?.toLowerCase())))
      );

      let state: 'CARRIED_FORWARD' | 'CONSUMED' | 'LOCKED' = 'CARRIED_FORWARD';
      let lockReason: string | undefined;

      if (!isServiceEligible) {
        state = 'LOCKED';
        lockReason = `Service tenure requirement not met (requires ${serviceCheck.requiredDays}d service)`;
      } else if (cfRemaining <= 0) {
        state = 'CONSUMED';
        lockReason = 'All carried-forward quota has been used';
      }

      cfEntitlements.push({
        token: cfToken,
        leaveTypeId: cfItem.leaveTypeId,
        leaveTypeName: cfItem.leaveTypeName,
        leaveCode: cfItem.lt.leaveCode,
        category: cfItem.lt.category || 'Islamic Holidays',
        financialYearId,
        isCarriedForward: true,
        sourceFinancialYearId: cfItem.sourceFYId,
        targetFinancialYearId: financialYearId,
        sourceLabel: `Carried Forward from ${cfItem.sourceFYId}`,
        entitledDays: cfItem.actualCarryForward,
        usedDays: cfUsed,
        remainingDays: cfRemaining,
        state,
        isFuture: false,
        isServiceEligible,
        isEmployeeEligible: true,
        isUnlimited: false,
        maxAllowedPerRequest: cfItem.lt.maxAllowedPerRequest || cfItem.actualCarryForward,
        lockReason,
        matchingEvent,
        leaveType: cfItem.lt,
      });
    });
  }

  // -------------------------------------------------------------------------
  // POOL 2: CURRENT FINANCIAL YEAR ENTITLEMENTS (Bottom Section)
  // -------------------------------------------------------------------------
  islamicLeaveTypes.forEach((lt) => {
    const isUnlimited = lt.quotaType === 'Unlimited';
    const qDoc = quotaList.find(
      (q) => (q.leaveTypeId === lt.leaveTypeId || (lt.leaveCode && q.leaveTypeId === lt.leaveCode)) && q.financialYearId === financialYearId
    );
    const islSetup = quotaSetup?.islamicHolidays?.[lt.leaveTypeId] || (
      quotaSetup?.islamicHolidays ? Object.entries(quotaSetup.islamicHolidays).find(([k]) => k.includes(lt.leaveTypeId) || (lt.leaveCode && k.includes(lt.leaveCode)))?.[1] : undefined
    );
    const setupQuota = islSetup !== undefined
      ? (islSetup.selected ? (islSetup.days || 0) : 0)
      : quotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = balances ? (balances as Record<string, any>)[lt.leaveTypeId] : undefined;
    const canonicalKey = getCanonicalIslamicHolidayKey(lt);
    const matchingEvent = (holidayEvents || []).find(
      (ev) =>
        (ev.financialYearId ? ev.financialYearId === financialYearId : true) &&
        (canonicalKey
          ? ev.holidayKey === canonicalKey
          : ev.eventId === lt.leaveTypeId ||
            (lt.leaveCode && ev.holidayKey === lt.leaveCode.toUpperCase()) ||
            (lt.leaveTypeId && lt.leaveTypeId.toUpperCase().includes(ev.holidayKey?.toUpperCase() || '___')) ||
            (ev.eventName && ev.eventName.toLowerCase().includes(lt.leaveTypeName.toLowerCase())) ||
            (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().includes(ev.eventName?.toLowerCase())))
    );

    // Islamic Holidays do not require employee quota setup or individual employee quota records.
    // They derive their entitlement from the authoritative Financial Year-specific event records.
    let baseQuota = 0;
    if (isUnlimited) {
      baseQuota = 999999;
    } else if (matchingEvent && (typeof matchingEvent.approvedDays === 'number' || typeof matchingEvent.declaredDays === 'number')) {
      baseQuota = Number(matchingEvent.approvedDays ?? matchingEvent.declaredDays);
    } else if (matchingEvent && Array.isArray(matchingEvent.eventDates) && matchingEvent.eventDates.length > 0) {
      baseQuota = matchingEvent.eventDates.length;
    } else if (qDoc) {
      baseQuota = qDoc.revisedQuota !== undefined && qDoc.revisedQuota !== null
        ? qDoc.revisedQuota
        : (qDoc.originalQuota ?? 0);
    } else if (quotaList.length > 0) {
      baseQuota = 0;
    } else if (islSetup !== undefined && islSetup.selected) {
      baseQuota = islSetup.days || 0;
    } else if (setupQuota !== undefined && setupQuota > 0) {
      baseQuota = setupQuota;
    } else if (bal && bal.totalQuota !== undefined && bal.totalQuota !== null) {
      baseQuota = bal.totalQuota;
    } else {
      baseQuota = lt.maximumQuota ?? lt.totalQuota ?? lt.maxAllowedPerRequest ?? 0;
    }

    const usedDays = currentFyUsedMap[lt.leaveTypeId] || 0;
    const remainingDays = isUnlimited ? 999999 : Math.max(0, baseQuota - usedDays);

    const serviceCheck = checkLeaveServiceEligibility(employee, lt);
    const isServiceEligible = serviceCheck.eligible;

    let state: 'EARNED_AVAILABLE' | 'CONSUMED' | 'LOCKED' | 'CARRIED_FORWARD' = 'EARNED_AVAILABLE';
    let lockReason: string | undefined;

    if (!isEmployeeEligible) {
      state = 'LOCKED';
      lockReason = 'Employee configured as Not Eligible for Islamic Holidays';
    } else if (!isServiceEligible) {
      state = 'LOCKED';
      lockReason = `Service tenure requirement not met (requires ${serviceCheck.requiredDays}d service)`;
    } else if (baseQuota === 0) {
      state = 'CONSUMED';
      lockReason = 'No balance allocated for this Islamic Holiday';
    } else if (remainingDays <= 0 && !isUnlimited) {
      state = 'CONSUMED';
      lockReason = 'All allocated quota has been used';
    }

    currentFyEntitlements.push({
      token: `${financialYearId}_${lt.leaveTypeId}`,
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      leaveCode: lt.leaveCode,
      category: lt.category || 'Islamic Holidays',
      financialYearId,
      isCarriedForward: false,
      sourceFinancialYearId: financialYearId,
      targetFinancialYearId: financialYearId,
      sourceLabel: `Current FY (${financialYearId})`,
      entitledDays: isUnlimited ? 999999 : baseQuota,
      usedDays,
      remainingDays,
      state,
      isFuture: false,
      isServiceEligible,
      isEmployeeEligible,
      isUnlimited,
      maxAllowedPerRequest: lt.maxAllowedPerRequest,
      lockReason,
      matchingEvent,
      leaveType: lt,
    });
  });

  const allEntitlements = [...cfEntitlements, ...currentFyEntitlements];

  return {
    financialYearId,
    entitlements: allEntitlements,
    cfEntitlements,
    currentFyEntitlements,
    totalAvailable: allEntitlements.reduce((sum, e) => sum + (e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD' ? (e.isUnlimited ? 0 : e.remainingDays) : 0), 0),
    totalConsumed: allEntitlements.reduce((sum, e) => sum + e.usedDays, 0),
    totalCarriedForward: cfEntitlements.reduce((sum, e) => sum + e.entitledDays, 0),
  };
};


