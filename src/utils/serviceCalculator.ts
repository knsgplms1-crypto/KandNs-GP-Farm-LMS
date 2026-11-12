import { parseDateToISO } from './dateUtils';
import { FarmTransferRecord } from '../types';

export const calculateCalendarDuration = (
  startDateStr?: string | null,
  targetDateInput?: Date | string | null,
  options?: { isBirthDate?: boolean; fallbackInvalid?: string; fallbackFuture?: string }
): string => {
  const invalidFallback = options?.fallbackInvalid ?? (options?.isBirthDate ? 'Not Available' : 'N/A');
  if (!startDateStr || typeof startDateStr !== 'string' || !startDateStr.trim()) {
    return invalidFallback;
  }

  const isoStr = parseDateToISO(startDateStr);
  if (!isoStr) return invalidFallback;

  const parts = isoStr.split('-');
  if (parts.length !== 3) return invalidFallback;

  const startY = parseInt(parts[0], 10);
  const startM = parseInt(parts[1], 10) - 1; // 0-indexed
  const startD = parseInt(parts[2], 10);

  if (isNaN(startY) || isNaN(startM) || isNaN(startD) || startM < 0 || startM > 11 || startD < 1 || startD > 31) {
    return invalidFallback;
  }

  const startDate = new Date(startY, startM, startD, 0, 0, 0, 0);
  if (isNaN(startDate.getTime())) return invalidFallback;

  let endY: number;
  let endM: number;
  let endD: number;

  if (targetDateInput instanceof Date) {
    endY = targetDateInput.getFullYear();
    endM = targetDateInput.getMonth();
    endD = targetDateInput.getDate();
  } else if (targetDateInput && typeof targetDateInput === 'string') {
    const targetIso = parseDateToISO(targetDateInput) || targetDateInput;
    const tParts = targetIso.split('-');
    if (tParts.length === 3) {
      endY = parseInt(tParts[0], 10);
      endM = parseInt(tParts[1], 10) - 1;
      endD = parseInt(tParts[2], 10);
    } else {
      const d = new Date(targetIso);
      endY = d.getFullYear();
      endM = d.getMonth();
      endD = d.getDate();
    }
  } else {
    const now = new Date();
    endY = now.getFullYear();
    endM = now.getMonth();
    endD = now.getDate();
  }

  if (isNaN(endY) || isNaN(endM) || isNaN(endD)) return invalidFallback;

  const startMidnight = new Date(startY, startM, startD, 0, 0, 0, 0);
  const endMidnight = new Date(endY, endM, endD, 0, 0, 0, 0);

  if (startMidnight.getTime() > endMidnight.getTime()) {
    if (options?.fallbackFuture !== undefined) {
      return options.fallbackFuture;
    }
    return options?.isBirthDate ? 'Not Available' : 'Not Started';
  }

  let years = endY - startY;
  let months = endM - startM;
  let days = endD - startD;

  if (days < 0) {
    months -= 1;
    // Get last day of previous month relative to end date
    const prevMonthDate = new Date(endY, endM, 0);
    days += prevMonthDate.getDate();
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) {
    if (options?.fallbackFuture !== undefined) {
      return options.fallbackFuture;
    }
    return options?.isBirthDate ? 'Not Available' : 'Not Started';
  }

  const yLabel = years === 1 ? 'Year' : 'Years';
  const mLabel = months === 1 ? 'Month' : 'Months';
  const dLabel = days === 1 ? 'Day' : 'Days';

  return `${years} ${yLabel}, ${months} ${mLabel}, ${days} ${dLabel}`;
};

export const calculateTotalService = (joiningDateStr?: string, targetDateStr?: string): string => {
  return calculateCalendarDuration(joiningDateStr, targetDateStr, {
    isBirthDate: false,
    fallbackInvalid: 'N/A',
    fallbackFuture: 'Not Started',
  });
};

export const calculateTotalAge = (dobStr?: string, targetDateStr?: string): string => {
  return calculateCalendarDuration(dobStr, targetDateStr, {
    isBirthDate: true,
    fallbackInvalid: 'Not Available',
    fallbackFuture: 'Not Available',
  });
};

export interface CurrentFarmEffectiveDateResult {
  effectiveDate: string | null;
  source: 'transfer' | 'joining' | 'unknown';
  transferRecord?: FarmTransferRecord;
}

/**
 * Authoritatively determines the effective start date of the employee's current farm assignment.
 * Rules:
 * 1. Current farm is taken from the employee's authoritative current farm assignment (`employee.farm`).
 * 2. If the employee has never been transferred, use their original company joining date.
 * 3. If transferred multiple times, use the effective date of the latest transfer that established the current farm.
 * 4. If current farm assignment or effective date cannot be established reliably, returns null / 'unknown'.
 */
export const getEffectiveCurrentFarmStartDate = (
  employee: {
    farm?: string;
    joiningDate?: string;
    onSiteAttendanceDate?: string;
    lastTransferDate?: string;
    transferDate?: string;
    employeeId?: string;
  } | null | undefined,
  allTransfers?: FarmTransferRecord[]
): CurrentFarmEffectiveDateResult => {
  if (!employee) {
    return { effectiveDate: null, source: 'unknown' };
  }

  const currentFarm = (employee.farm || '').trim();
  if (!currentFarm) {
    return { effectiveDate: null, source: 'unknown' };
  }

  const empId = (employee.employeeId || '').trim();
  const empTransfers = (allTransfers || []).filter(
    (t) => t.employeeId && empId && t.employeeId.trim().toLowerCase() === empId.toLowerCase()
  );

  if (empTransfers.length === 0) {
    // 1. Check if employee creation specified a valid On-site Attendance / Last Transfer Date for current farm
    const onsiteDate = employee.onSiteAttendanceDate || employee.lastTransferDate || employee.transferDate;
    if (onsiteDate) {
      const lastTfIso = parseDateToISO(onsiteDate);
      if (lastTfIso) {
        return { effectiveDate: lastTfIso, source: 'transfer' };
      }
    }
    // 2. Otherwise use original company joining date as initial farm-assignment date
    const joinIso = parseDateToISO(employee.joiningDate);
    if (joinIso) {
      return { effectiveDate: joinIso, source: 'joining' };
    }
    return { effectiveDate: null, source: 'unknown' };
  }

  // Employee has transfer history.
  // Sort transfers chronologically (most recent first) using parsed ISO dates
  const sortedTransfers = [...empTransfers].sort((a, b) => {
    const dateA = parseDateToISO(a.onSiteAttendanceDate || a.transferDate) || a.onSiteAttendanceDate || a.transferDate || a.createdDate || '';
    const dateB = parseDateToISO(b.onSiteAttendanceDate || b.transferDate) || b.onSiteAttendanceDate || b.transferDate || b.createdDate || '';
    return dateB.localeCompare(dateA);
  });

  // Find the latest transfer where newFarmId matches the employee's current farm
  const transferToCurrentFarm = sortedTransfers.find(
    (t) => (t.newFarmId || '').trim().toLowerCase() === currentFarm.toLowerCase()
  );

  if (transferToCurrentFarm) {
    const tfIso = parseDateToISO(transferToCurrentFarm.onSiteAttendanceDate || transferToCurrentFarm.transferDate);
    if (tfIso) {
      return {
        effectiveDate: tfIso,
        source: 'transfer',
        transferRecord: transferToCurrentFarm,
      };
    }
  }

  // Fallback: If no transfer had newFarmId matching currentFarm,
  // check if employee's onSiteAttendanceDate/lastTransferDate matches
  const fallbackTfDate = employee.onSiteAttendanceDate || employee.lastTransferDate || employee.transferDate;
  if (fallbackTfDate) {
    const fallbackIso = parseDateToISO(fallbackTfDate);
    if (fallbackIso) {
      return {
        effectiveDate: fallbackIso,
        source: 'transfer',
        transferRecord: sortedTransfers[0],
      };
    }
  }

  return { effectiveDate: null, source: 'unknown' };
};

/**
 * Calculates Time in Current Farm in "X Years, Y Months, Z Days" format.
 * Returns "N/A" if effective date is missing or invalid.
 * Returns "Not Started" if effective start date is in the future.
 */
export const calculateTimeInCurrentFarm = (
  employee: {
    farm?: string;
    joiningDate?: string;
    lastTransferDate?: string;
    transferDate?: string;
    employeeId?: string;
  } | null | undefined,
  allTransfers?: FarmTransferRecord[],
  targetDateInput?: Date | string | null
): string => {
  const result = getEffectiveCurrentFarmStartDate(employee, allTransfers);
  if (!result.effectiveDate) {
    return 'N/A';
  }

  return calculateCalendarDuration(result.effectiveDate, targetDateInput, {
    isBirthDate: false,
    fallbackInvalid: 'N/A',
    fallbackFuture: 'Not Started',
  });
};

export interface TimeSpentAtFarmResult {
  durationText: string;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
}

/**
 * Calculates "Time Spent at Farm" for each farm assignment in Transfer History.
 * - Ended assignments: duration from its effective start date to the effective start date of the NEXT assignment.
 * - Current assignment: duration from its effective start date to the CURRENT date.
 * - Returns "N/A" if dates are missing or invalid.
 * - Returns "Not Started" if effective start date is in the future.
 */
export const calculateTimeSpentAtFarm = (
  record: FarmTransferRecord,
  allEmployeeTransfers: FarmTransferRecord[],
  employee: {
    farm?: string;
    joiningDate?: string;
    onSiteAttendanceDate?: string;
    lastTransferDate?: string;
    transferDate?: string;
    employeeId?: string;
  } | null | undefined,
  targetDateInput?: Date | string | null
): TimeSpentAtFarmResult => {
  const startDate = parseDateToISO(record.onSiteAttendanceDate || record.transferDate);
  if (!startDate) {
    return { durationText: 'N/A', startDate: null, endDate: null, isCurrent: false };
  }

  // Sort chronologically ascending (oldest first)
  const sortedAsc = [...allEmployeeTransfers].sort((a, b) => {
    const dateA = parseDateToISO(a.onSiteAttendanceDate || a.transferDate) || a.onSiteAttendanceDate || a.transferDate || a.createdDate || '';
    const dateB = parseDateToISO(b.onSiteAttendanceDate || b.transferDate) || b.onSiteAttendanceDate || b.transferDate || b.createdDate || '';
    return dateA.localeCompare(dateB);
  });

  const recordIdx = sortedAsc.findIndex((r) => r.transferId === record.transferId);

  // Determine if this assignment represents the employee's current active assignment
  const currentEffective = getEffectiveCurrentFarmStartDate(employee, allEmployeeTransfers);
  const isCurrent = Boolean(
    (currentEffective.transferRecord && currentEffective.transferRecord.transferId === record.transferId) ||
    (recordIdx === sortedAsc.length - 1 &&
      (record.newFarmId || '').trim().toLowerCase() === (employee?.farm || '').trim().toLowerCase())
  );

  if (isCurrent) {
    // Current assignment: calculate duration to the current date
    const duration = calculateCalendarDuration(startDate, targetDateInput, {
      isBirthDate: false,
      fallbackInvalid: 'N/A',
      fallbackFuture: 'Not Started',
    });
    return {
      durationText: duration,
      startDate,
      endDate: null,
      isCurrent: true,
    };
  }

  // Historical assignment that has ended:
  // Calculate duration between its effective start date and the next assignment's start date
  if (recordIdx >= 0 && recordIdx < sortedAsc.length - 1) {
    const nextRecord = sortedAsc[recordIdx + 1];
    const endDate = parseDateToISO(nextRecord.transferDate);
    if (!endDate) {
      return { durationText: 'N/A', startDate, endDate: null, isCurrent: false };
    }

    const duration = calculateCalendarDuration(startDate, endDate, {
      isBirthDate: false,
      fallbackInvalid: 'N/A',
      fallbackFuture: 'Not Started',
    });
    return {
      durationText: duration,
      startDate,
      endDate,
      isCurrent: false,
    };
  }

  // Historical assignment without subsequent known assignment and not current
  return { durationText: 'N/A', startDate, endDate: null, isCurrent: false };
};

export const getCalendarDurationParts = (
  startDateStr?: string | null,
  targetDateInput?: Date | string | null
): { years: number; months: number; days: number; isValid: boolean; isFuture: boolean } => {
  if (!startDateStr || typeof startDateStr !== 'string' || !startDateStr.trim()) {
    return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };
  }

  const isoStr = parseDateToISO(startDateStr);
  if (!isoStr) return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };

  const parts = isoStr.split('-');
  if (parts.length !== 3) return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };

  const startY = parseInt(parts[0], 10);
  const startM = parseInt(parts[1], 10) - 1;
  const startD = parseInt(parts[2], 10);

  if (isNaN(startY) || isNaN(startM) || isNaN(startD) || startM < 0 || startM > 11 || startD < 1 || startD > 31) {
    return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };
  }

  const startDate = new Date(startY, startM, startD, 0, 0, 0, 0);
  if (isNaN(startDate.getTime())) return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };

  let endY: number;
  let endM: number;
  let endD: number;

  if (targetDateInput instanceof Date) {
    endY = targetDateInput.getFullYear();
    endM = targetDateInput.getMonth();
    endD = targetDateInput.getDate();
  } else if (targetDateInput && typeof targetDateInput === 'string') {
    const targetIso = parseDateToISO(targetDateInput) || targetDateInput;
    const tParts = targetIso.split('-');
    if (tParts.length === 3) {
      endY = parseInt(tParts[0], 10);
      endM = parseInt(tParts[1], 10) - 1;
      endD = parseInt(tParts[2], 10);
    } else {
      const d = new Date(targetIso);
      endY = d.getFullYear();
      endM = d.getMonth();
      endD = d.getDate();
    }
  } else {
    const now = new Date();
    endY = now.getFullYear();
    endM = now.getMonth();
    endD = now.getDate();
  }

  if (isNaN(endY) || isNaN(endM) || isNaN(endD)) {
    return { years: 0, months: 0, days: 0, isValid: false, isFuture: false };
  }

  const startMidnight = new Date(startY, startM, startD, 0, 0, 0, 0);
  const endMidnight = new Date(endY, endM, endD, 0, 0, 0, 0);

  if (startMidnight.getTime() > endMidnight.getTime()) {
    return { years: 0, months: 0, days: 0, isValid: true, isFuture: true };
  }

  let years = endY - startY;
  let months = endM - startM;
  let days = endD - startD;

  if (days < 0) {
    months -= 1;
    const prevMonthDate = new Date(endY, endM, 0);
    days += prevMonthDate.getDate();
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) {
    return { years: 0, months: 0, days: 0, isValid: true, isFuture: true };
  }

  return { years, months, days, isValid: true, isFuture: false };
};

/**
 * Evaluates whether an employee matches the selected "Time in Current Farm" filter duration.
 * Supported options:
 * - 'ALL': All durations / clear filter
 * - '<1M': Less than 1 month
 * - '1M-6M': 1 month to less than 6 months
 * - '6M-1Y': 6 months to less than 1 year
 * - '1Y-3Y': 1 year to less than 3 years
 * - '3Y-5Y': 3 years to less than 5 years
 * - '>=5Y': 5 years or more
 */
export const matchesTimeInCurrentFarmFilter = (
  employee: {
    farm?: string;
    joiningDate?: string;
    lastTransferDate?: string;
    transferDate?: string;
    employeeId?: string;
  } | null | undefined,
  allTransfers?: FarmTransferRecord[],
  filterValue: string = 'ALL',
  targetDateInput?: Date | string | null
): boolean => {
  if (!filterValue || filterValue === 'ALL') {
    return true;
  }

  const result = getEffectiveCurrentFarmStartDate(employee, allTransfers);
  if (!result.effectiveDate) {
    // Missing or invalid current-farm assignment dates safely excluded from duration ranges
    return false;
  }

  const parts = getCalendarDurationParts(result.effectiveDate, targetDateInput);
  if (!parts.isValid || parts.isFuture) {
    // Invalid or future dates safely excluded from past duration ranges
    return false;
  }

  const { years, months } = parts;

  switch (filterValue) {
    case '<1M':
      return years === 0 && months === 0;
    case '1M-6M':
      return years === 0 && months >= 1 && months < 6;
    case '6M-1Y':
      return years === 0 && months >= 6;
    case '1Y-3Y':
      return years >= 1 && years < 3;
    case '3Y-5Y':
      return years >= 3 && years < 5;
    case '>=5Y':
      return years >= 5;
    default:
      return true;
  }
};

export const getFinancialYearRange = (date: Date) => {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-indexed (Oct = 9)

  let startYear, endYear;
  if (month >= 9) { // Oct or later
    startYear = year;
    endYear = year + 1;
  } else { // Before Oct
    startYear = year - 1;
    endYear = year;
  }
  return {
    start: new Date(startYear, 9, 1), // Oct 1
    end: new Date(endYear, 5, 30, 23, 59, 59, 999) // June 30
  };
};

export const calculateProratedLeaves = (joiningDateStr: string) => {
  const isoDate = parseDateToISO(joiningDateStr) || joiningDateStr;
  const joiningDate = new Date(isoDate);
  joiningDate.setHours(0, 0, 0, 0);

  const { end } = getFinancialYearRange(new Date());
  end.setHours(0, 0, 0, 0);

  if (joiningDate > end) return null; // Should be handled by caller (Scenario 2)

  // Inclusive calculation: end date minus start date plus one
  const diffInMs = end.getTime() - joiningDate.getTime();
  const diffDays = Math.max(0, Math.round(diffInMs / (1000 * 60 * 60 * 24)) + 1);

  const al = (diffDays * 26) / 365;
  const cl = (diffDays * 10) / 365;
  const sl = (diffDays * 8) / 365;

  return { al, cl, sl, totalDays: diffDays };
};

/**
 * Calculates total service days for an employee from their joining date to current/target date.
 * Inclusive count: employee joining on current date has 1 day of service.
 */
export const calculateEmployeeServiceDays = (
  joiningDateStr?: string | null,
  targetDate?: Date | string | null
): number => {
  if (!joiningDateStr || typeof joiningDateStr !== 'string') return 0;

  const cleanStr = joiningDateStr.trim();
  if (!cleanStr) return 0;

  let startY: number, startM: number, startD: number;
  if (cleanStr.includes('-')) {
    const parts = cleanStr.split('-');
    if (parts.length !== 3) return 0;
    startY = parseInt(parts[0], 10);
    startM = parseInt(parts[1], 10);
    startD = parseInt(parts[2], 10);
  } else if (cleanStr.includes('/')) {
    const parts = cleanStr.split('/');
    if (parts.length !== 3) return 0;
    startD = parseInt(parts[0], 10);
    startM = parseInt(parts[1], 10);
    startY = parseInt(parts[2], 10);
  } else {
    return 0;
  }

  if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return 0;

  const startDate = new Date(startY, startM - 1, startD);
  if (isNaN(startDate.getTime())) return 0;

  let endDate: Date;
  if (!targetDate) {
    const now = new Date();
    endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (typeof targetDate === 'string') {
    const cleanTarget = targetDate.trim();
    if (cleanTarget.includes('-')) {
      const parts = cleanTarget.split('-');
      endDate = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    } else {
      const d = new Date(targetDate);
      endDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }
  } else {
    endDate = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  }

  if (isNaN(endDate.getTime())) return 0;

  if (endDate.getTime() < startDate.getTime()) return 0;

  const diffMs = endDate.getTime() - startDate.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;

  return Math.max(0, diffDays);
};

export interface LeaveServiceEligibilityResult {
  eligible: boolean;
  requiredDays: number;
  currentServiceDays: number;
  leaveTypeName: string;
  leaveTypeId: string;
  reason?: string;
}

/**
 * Authoritative Central Eligibility Rule:
 * Eligible when employeeTotalServiceDays >= leaveType.minimumServiceDays
 */
export const checkLeaveServiceEligibility = (
  employee: { joiningDate?: string; employeeName?: string } | null | undefined,
  leaveType: { minimumServiceDays?: number; leaveTypeName: string; leaveTypeId: string },
  targetDate?: Date | string | null
): LeaveServiceEligibilityResult => {
  const currentServiceDays = calculateEmployeeServiceDays(employee?.joiningDate, targetDate);
  const requiredDays =
    typeof leaveType.minimumServiceDays === 'number' && !isNaN(leaveType.minimumServiceDays)
      ? Math.max(0, leaveType.minimumServiceDays)
      : (leaveType.leaveTypeName === 'AL' ? 365 : 1);

  const eligible = currentServiceDays >= requiredDays;
  return {
    eligible,
    requiredDays,
    currentServiceDays,
    leaveTypeName: leaveType.leaveTypeName,
    leaveTypeId: leaveType.leaveTypeId,
    reason: eligible
      ? undefined
      : `Employee has ${currentServiceDays} day${currentServiceDays === 1 ? '' : 's'} of service, but "${leaveType.leaveTypeName}" requires at least ${requiredDays} day${requiredDays === 1 ? '' : 's'} of service.`,
  };
};

export const getGazettedEventDate = (ltName: string, targetDateInput?: Date | string | null): string => {
  const refDateStr = targetDateInput
    ? typeof targetDateInput === 'string'
      ? parseDateToISO(targetDateInput) || targetDateInput
      : parseDateToISO(targetDateInput)
    : parseDateToISO(new Date());

  const year = refDateStr ? parseInt(refDateStr.split('-')[0], 10) : new Date().getFullYear();
  const month = refDateStr ? parseInt(refDateStr.split('-')[1], 10) : new Date().getMonth() + 1;
  const startYear = month >= 7 ? year : year - 1;
  const nextYear = startYear + 1;

  const lower = (ltName || '').toLowerCase();
  const monthMap: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
  };
  const mMatch = lower.match(/\b(\d{1,2})\s*([a-z]+)\b/) || lower.match(/\b([a-z]+)\s*(\d{1,2})\b/);
  if (mMatch) {
    let day = parseInt(mMatch[1], 10);
    let mStr = mMatch[2];
    if (isNaN(day)) {
      mStr = mMatch[1];
      day = parseInt(mMatch[2], 10);
    }
    let mNum = 0;
    for (const [k, v] of Object.entries(monthMap)) {
      if (mStr.startsWith(k)) { mNum = v; break; }
    }
    if (mNum >= 1 && day >= 1 && day <= 31) {
      const evYear = mNum >= 7 ? startYear : nextYear;
      return `${evYear}-${String(mNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return refDateStr;
};

/**
 * Validates all entered leave allocations against each leave type's Minimum Service Days.
 */
export const validateLeaveAllocationsServiceEligibility = (
  employee: { joiningDate?: string; employeeName?: string } | null | undefined,
  allocations: { [leaveTypeId: string]: number },
  leaveTypes: { minimumServiceDays?: number; leaveTypeName: string; leaveTypeId: string; category?: string }[],
  targetDate?: Date | string | null
): {
  valid: boolean;
  failedTypes: LeaveServiceEligibilityResult[];
  errorMessage?: string;
} => {
  const failedTypes: LeaveServiceEligibilityResult[] = [];

  for (const [rawLtId, days] of Object.entries(allocations)) {
    if (days > 0) {
      const baseLtId = rawLtId.startsWith('CF_') ? rawLtId.split('_').slice(3).join('_') : rawLtId;

      // 1. Monthly Off check
      const isMo =
        rawLtId === 'LT-MO' ||
        rawLtId.startsWith('LT-MO-') ||
        rawLtId.toLowerCase().includes('monthly');
      if (isMo) {
        const moLt = leaveTypes.find(
          (l) =>
            l.leaveTypeId === rawLtId ||
            l.leaveTypeId === baseLtId ||
            (l.category && l.category.toLowerCase().includes('monthly')) ||
            l.leaveTypeId.startsWith('LT-MO')
        );
        const reqDays =
          typeof moLt?.minimumServiceDays === 'number' && !isNaN(moLt.minimumServiceDays)
            ? Math.max(0, moLt.minimumServiceDays)
            : 30;
        const currentServiceDays = calculateEmployeeServiceDays(employee?.joiningDate, targetDate);
        if (currentServiceDays < reqDays) {
          failedTypes.push({
            eligible: false,
            requiredDays: reqDays,
            currentServiceDays,
            leaveTypeName: moLt?.leaveTypeName || 'Monthly Off',
            leaveTypeId: moLt?.leaveTypeId || 'LT-MO',
            reason: `Employee has ${currentServiceDays} day${currentServiceDays === 1 ? '' : 's'} of service, but "${moLt?.leaveTypeName || 'Monthly Off'}" requires at least ${reqDays} day${reqDays === 1 ? '' : 's'} of service.`,
          });
        }
        continue;
      }

      // 2. Individual leave type match (including prefixes like `${fyId}_${ltId}`)
      const lt = leaveTypes.find(
        (l) =>
          l.leaveTypeId === rawLtId ||
          l.leaveTypeId === baseLtId ||
          rawLtId.endsWith(`_${l.leaveTypeId}`) ||
          rawLtId.includes(l.leaveTypeId)
      );
      if (lt) {
        const isGaz = (lt.category || '').toLowerCase().includes('gazetted') || lt.leaveTypeId.startsWith('LT-GZ');
        let evalDate = targetDate;
        if (isGaz) {
          evalDate = getGazettedEventDate(lt.leaveTypeName, targetDate);
          const serviceOnEvent = calculateEmployeeServiceDays(employee?.joiningDate, evalDate);
          const serviceOnTarget = calculateEmployeeServiceDays(employee?.joiningDate, targetDate);
          const minService = Math.min(serviceOnEvent, serviceOnTarget);
          const reqDays = typeof lt.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
            ? Math.max(0, lt.minimumServiceDays)
            : 1;
          if (minService < reqDays) {
            failedTypes.push({
              eligible: false,
              requiredDays: reqDays,
              currentServiceDays: minService,
              leaveTypeName: lt.leaveTypeName,
              leaveTypeId: lt.leaveTypeId,
              reason: `Employee has ${minService} day${minService === 1 ? '' : 's'} of service, but "${lt.leaveTypeName}" requires at least ${reqDays} day${reqDays === 1 ? '' : 's'} of service.`,
            });
            continue;
          }
        }
        const res = checkLeaveServiceEligibility(employee, lt, evalDate);
        if (!res.eligible) {
          failedTypes.push(res);
        }
      }
    }
  }

  if (failedTypes.length > 0) {
    const errorDetails = failedTypes
      .map(
        (f) =>
          `"${f.leaveTypeName}" (requires ${f.requiredDays} service days, employee has ${f.currentServiceDays} days)`
      )
      .join('; ');
    return {
      valid: false,
      failedTypes,
      errorMessage: `Employee does not meet the Minimum Service Days requirement for: ${errorDetails}.`,
    };
  }

  return { valid: true, failedTypes: [] };
};

/**
 * Helper to ensure all existing Leave Types have minimumServiceDays backfilled.
 * AL = 365, all others = 1.
 */
export const backfillLeaveTypesList = <T extends { minimumServiceDays?: number; leaveTypeName: string; leaveTypeId: string }>(
  leaveTypes: T[]
): {
  migrated: T[];
  updatesNeeded: { leaveTypeId: string; minimumServiceDays: number }[];
} => {
  const updatesNeeded: { leaveTypeId: string; minimumServiceDays: number }[] = [];
  const migrated = leaveTypes.map((lt) => {
    if (lt.minimumServiceDays === undefined || lt.minimumServiceDays === null || isNaN(lt.minimumServiceDays)) {
      const defaultDays = lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1;
      updatesNeeded.push({ leaveTypeId: lt.leaveTypeId, minimumServiceDays: defaultDays });
      return {
        ...lt,
        minimumServiceDays: defaultDays,
      };
    }
    return lt;
  });
  return { migrated, updatesNeeded };
};

