import { Employee, LeaveRecord, LeaveExtension, LeaveClosure } from '../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../constants';
import { calculateEmployeeServiceDays } from './serviceCalculator';
import { getFinancialYearDateRange } from './leaveCalculations';

export type MonthlyOffTokenState = 'LOCKED' | 'EARNED_AVAILABLE' | 'CONSUMED' | 'CARRIED_FORWARD';

export interface MonthlyOffTokenInfo {
  token: string; // "YYYY-MM", e.g. "2026-07"
  monthName: string; // "July 2026"
  orderInFY: number; // 1 to 12
  state: MonthlyOffTokenState;
  isFuture: boolean;
  isServiceEligible: boolean;
  consumedInLeaveId?: string;
  lockReason?: string;
}

export interface MonthlyOffScheduleResult {
  financialYearId: string;
  currentEntitlementMonth: string; // "YYYY-MM"
  tokens: MonthlyOffTokenInfo[];
  earnedTokens: string[]; // All tokens earned up to current date (available + consumed)
  availableTokens: string[]; // Tokens currently available to be consumed
  consumedTokens: string[]; // Tokens already consumed in valid records
  lockedTokens: string[]; // Tokens locked (future or pre-joining service ineligible)
  totalEarned: number;
  totalAvailable: number;
  totalConsumed: number;
  totalLocked: number;
}

/**
 * Returns canonical list of 12 "YYYY-MM" tokens for a given Financial Year (1 July to 30 June).
 * e.g., "FY-2026-27" -> ["2026-07", "2026-08", ..., "2027-06"]
 */
export const getFinancialYearMonths = (financialYearId: string = 'FY-2026-27'): string[] => {
  const match = financialYearId.match(/FY-(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  const nextYear = startYear + 1;

  return [
    `${startYear}-07`,
    `${startYear}-08`,
    `${startYear}-09`,
    `${startYear}-10`,
    `${startYear}-11`,
    `${startYear}-12`,
    `${nextYear}-01`,
    `${nextYear}-02`,
    `${nextYear}-03`,
    `${nextYear}-04`,
    `${nextYear}-05`,
    `${nextYear}-06`,
  ];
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
 * Human-readable month label: "2026-07" -> "July 2026"
 */
export const getMonthTokenDisplayName = (token: string): string => {
  const parts = token.split('-');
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
 */
export const extractConsumedMonthlyOffTokens = ({
  employeeId,
  leaveRecords = [],
  extensions = [],
  closures = [],
  excludeLeaveId,
}: {
  employeeId: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  excludeLeaveId?: string;
}): Map<string, string> => {
  const tokenToLeaveIdMap = new Map<string, string>();

  // 1. Gather valid records for this employee
  const validRecords = leaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    if (excludeLeaveId && rec.leaveId === excludeLeaveId) return false;
    const st = rec.status as string;
    if (st === 'Cancelled' || st === 'Rejected') return false;
    return true;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Build closures map for fast lookup of restored tokens or restored counts
  const closureByLeaveId = new Map<string, LeaveClosure>();
  closures.forEach((c) => {
    if (c.employeeId === employeeId && validRecordIds.has(c.leaveId)) {
      closureByLeaveId.set(c.leaveId, c);
    }
  });

  validRecords.forEach((rec) => {
    const moAlloc = rec.selectedLeaveTypes?.find(
      (slt) => slt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID
    );
    if (!moAlloc || moAlloc.days <= 0) return;

    let consumedList: string[] = [];
    if (Array.isArray(moAlloc.consumedEntitlements) && moAlloc.consumedEntitlements.length > 0) {
      consumedList = [...moAlloc.consumedEntitlements];
    }

    // Check if early return restored any of these tokens
    const closure = closureByLeaveId.get(rec.leaveId);
    if (closure && closure.unusedDaysRestored > 0) {
      if (Array.isArray(closure.restoredEntitlements) && closure.restoredEntitlements.length > 0) {
        const restoredSet = new Set(closure.restoredEntitlements);
        consumedList = consumedList.filter((tok) => !restoredSet.has(tok));
      } else {
        // If specific restored tokens weren't logged, LIFO restore
        const numToRestore = Math.min(moAlloc.days, closure.unusedDaysRestored);
        consumedList = consumedList.slice(0, Math.max(0, consumedList.length - numToRestore));
      }
    }

    consumedList.forEach((token) => {
      tokenToLeaveIdMap.set(token, rec.leaveId);
    });
  });

  // 2. Also account for any Monthly Off consumed via LeaveExtensions
  extensions.forEach((ext) => {
    if (ext.employeeId !== employeeId) return;
    if (excludeLeaveId && ext.leaveId === excludeLeaveId) return;
    if (!validRecordIds.has(ext.leaveId)) return;

    const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
    const moExt = list.find((elt: any) => elt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
    if (moExt && moExt.days > 0 && Array.isArray(moExt.consumedEntitlements)) {
      moExt.consumedEntitlements.forEach((token: string) => {
        tokenToLeaveIdMap.set(token, `${ext.leaveId} (ext)`);
      });
    }
  });

  return tokenToLeaveIdMap;
};

/**
 * Calculates canonical schedule of 12 Monthly Off tokens for an employee in a Financial Year.
 * Pure function: deterministic and collision-safe.
 */
export const calculateEmployeeMonthlyOffTokens = ({
  employee,
  financialYearId = 'FY-2026-27',
  leaveRecords = [],
  extensions = [],
  closures = [],
  referenceDate,
  minimumServiceDays = 1,
  excludeLeaveId,
}: {
  employee?: { employeeId: string; joiningDate?: string; employeeName?: string } | null;
  financialYearId?: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  referenceDate?: Date | string | null;
  minimumServiceDays?: number;
  excludeLeaveId?: string;
}): MonthlyOffScheduleResult => {
  const currentMonthToken = getCurrentEntitlementMonth(referenceDate);
  const fyMonths = getFinancialYearMonths(financialYearId);

  const consumedMap = employee?.employeeId
    ? extractConsumedMonthlyOffTokens({
        employeeId: employee.employeeId,
        leaveRecords,
        extensions,
        closures,
        excludeLeaveId,
      })
    : new Map<string, string>();

  const tokens: MonthlyOffTokenInfo[] = [];
  const earnedTokens: string[] = [];
  const availableTokens: string[] = [];
  const consumedTokens: string[] = [];
  const lockedTokens: string[] = [];

  const minRequired = Math.max(1, minimumServiceDays || 1);

  fyMonths.forEach((token, idx) => {
    const isFuture = token > currentMonthToken;
    const monthEndDate = getMonthTokenEndDate(token);

    // Service tenure check for this specific month
    let isServiceEligible = false;
    let lockReason: string | undefined;

    if (isFuture) {
      lockReason = 'Future entitlement month — cannot be earned or consumed in advance';
    } else if (!employee?.joiningDate) {
      lockReason = 'Joining date missing';
    } else {
      // Evaluate service tenure up to this month's end (or up to reference date if current month)
      const dateToCheck = token === currentMonthToken
        ? (referenceDate ? (typeof referenceDate === 'string' ? referenceDate : referenceDate.toISOString().split('T')[0]) : new Date().toISOString().split('T')[0])
        : monthEndDate;

      const serviceDays = calculateEmployeeServiceDays(employee.joiningDate, dateToCheck);
      isServiceEligible = serviceDays >= minRequired;

      if (!isServiceEligible) {
        lockReason = `Service tenure requirement not met (requires ${minRequired}d service, employee had ${serviceDays}d by ${token})`;
      }
    }

    let state: MonthlyOffTokenState;
    let consumedInLeaveId: string | undefined;

    if (consumedMap.has(token)) {
      state = 'CONSUMED';
      consumedInLeaveId = consumedMap.get(token);
      consumedTokens.push(token);
      earnedTokens.push(token);
    } else if (isFuture || !isServiceEligible) {
      state = 'LOCKED';
      lockedTokens.push(token);
    } else {
      state = 'EARNED_AVAILABLE';
      availableTokens.push(token);
      earnedTokens.push(token);
    }

    tokens.push({
      token,
      monthName: getMonthTokenDisplayName(token),
      orderInFY: idx + 1,
      state,
      isFuture,
      isServiceEligible,
      consumedInLeaveId,
      lockReason,
    });
  });

  return {
    financialYearId,
    currentEntitlementMonth: currentMonthToken,
    tokens,
    earnedTokens,
    availableTokens,
    consumedTokens,
    lockedTokens,
    totalEarned: earnedTokens.length,
    totalAvailable: availableTokens.length,
    totalConsumed: consumedTokens.length,
    totalLocked: lockedTokens.length,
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
    if (!tokenInfo) {
      return {
        valid: false,
        errorMessage: `Entitlement month "${token}" is not part of Financial Year ${schedule.financialYearId}.`,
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

    if (!availableSet.has(token)) {
      return {
        valid: false,
        errorMessage: `Entitlement month "${tokenInfo.monthName}" is currently locked or ineligible: ${tokenInfo.lockReason || 'Not available'}.`,
      };
    }
  }

  return { valid: true };
};
