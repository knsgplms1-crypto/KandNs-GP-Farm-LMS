import {
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  IslamicHolidayEvent,
  IslamicHolidayKey,
} from '../types';
import { getFinancialYearDateRange } from './leaveCalculations';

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
 * Checks whether a LeaveType or category string belongs to Islamic Holidays.
 */
export const isIslamicCategory = (
  lt?: LeaveType | { category?: string } | string | null
): boolean => {
  if (!lt) return false;
  const cat = typeof lt === 'string' ? lt.toLowerCase().trim() : (lt.category || '').toLowerCase().trim();
  return cat.includes('islamic') || cat.includes('eid');
};

/**
 * Known astronomical Gregorian dates for Islamic holidays across common Financial Years (July 1 to June 30).
 * Used as high-reliability fallback when Intl astronomical calendar parser is consulted.
 */
const KNOWN_ASTRONOMICAL_ISLAMIC_DATES: Record<string, Record<IslamicHolidayKey, { startDate: string; hijriDesc: string }>> = {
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
