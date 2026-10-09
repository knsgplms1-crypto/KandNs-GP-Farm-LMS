import { parseDateToISO } from './dateUtils';

export const calculateTotalService = (joiningDateStr?: string, targetDateStr?: string): string => {
  if (!joiningDateStr || typeof joiningDateStr !== 'string') return '0 Years, 0 Months, 0 Days';

  const cleanStr = joiningDateStr.trim();
  let startY: number, startM: number, startD: number;

  if (cleanStr.includes('-')) {
    const parts = cleanStr.split('-');
    if (parts.length !== 3) return '0 Years, 0 Months, 0 Days';
    if (parts[0].length === 4) {
      startY = parseInt(parts[0], 10);
      startM = parseInt(parts[1], 10) - 1;
      startD = parseInt(parts[2], 10);
    } else {
      startD = parseInt(parts[0], 10);
      startM = parseInt(parts[1], 10) - 1;
      startY = parseInt(parts[2], 10);
    }
  } else if (cleanStr.includes('/')) {
    const parts = cleanStr.split('/');
    if (parts.length !== 3) return '0 Years, 0 Months, 0 Days';
    if (parts[0].length === 4) {
      startY = parseInt(parts[0], 10);
      startM = parseInt(parts[1], 10) - 1;
      startD = parseInt(parts[2], 10);
    } else {
      startD = parseInt(parts[0], 10);
      startM = parseInt(parts[1], 10) - 1;
      startY = parseInt(parts[2], 10);
    }
  } else {
    return '0 Years, 0 Months, 0 Days';
  }

  if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return '0 Years, 0 Months, 0 Days';

  const endDate = targetDateStr ? new Date(targetDateStr) : new Date();
  const endY = endDate.getFullYear();
  const endM = endDate.getMonth();
  const endD = endDate.getDate();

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

  if (years < 0) return '0 Years, 0 Months, 0 Days';

  const yLabel = years === 1 ? 'Year' : 'Years';
  const mLabel = months === 1 ? 'Month' : 'Months';
  const dLabel = days === 1 ? 'Day' : 'Days';

  return `${years} ${yLabel}, ${months} ${mLabel}, ${days} ${dLabel}`;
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

/**
 * Validates all entered leave allocations against each leave type's Minimum Service Days.
 */
export const validateLeaveAllocationsServiceEligibility = (
  employee: { joiningDate?: string; employeeName?: string } | null | undefined,
  allocations: { [leaveTypeId: string]: number },
  leaveTypes: { minimumServiceDays?: number; leaveTypeName: string; leaveTypeId: string }[],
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
      const lt = leaveTypes.find((l) => l.leaveTypeId === rawLtId || l.leaveTypeId === baseLtId);
      if (lt) {
        const res = checkLeaveServiceEligibility(employee, lt, targetDate);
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

