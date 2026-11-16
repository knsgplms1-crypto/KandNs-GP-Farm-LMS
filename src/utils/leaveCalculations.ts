import {
  FinancialYear,
  FinancialYearChronologicalStatus,
  EmployeeQuota,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  Employee,
  LeaveBalance,
  GazettedHolidayEvent,
  CarryForwardRecord,
} from '../types';
import { doc, WriteBatch, Firestore } from 'firebase/firestore';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../constants';
import { removeUndefinedFields } from './formUtils';
import {
  calculateEmployeeMonthlyOffTokens,
  extractConsumedMonthlyOffTokens,
  getFinancialYearMonths,
  getFinancialYearFromToken,
  getCurrentEntitlementMonth,
  getMonthTokenDisplayName,
  getMonthlyOffDisplayName,
  getMonthlyOffMinimumServiceDays,
  validateMonthlyOffTokensSelection,
  isMonthlyOffLeaveType,
  isMonthlyOffCategory,
  type MonthlyOffTokenInfo,
  type MonthlyOffScheduleResult,
} from './monthlyOffUtils';
import {
  calculateEmployeeGazettedEntitlements,
  extractConsumedGazettedTokens,
  deriveGazettedEventDate,
  getGazettedEntitlementToken,
  validateGazettedEntitlementsSelection,
  isGazettedCategory,
  type GazettedEntitlementInfo,
  type GazettedScheduleResult,
  type GazettedEntitlementState,
} from './gazettedLeaveUtils';

export interface AuthoritativeLeaveUsage {
  assignedDays: number;
  extensionDays: number;
  restoredDays: number;
  grossUsedDays: number;
  netUsedDays: number;
}

export interface AuthoritativeLeaveBalance {
  employeeId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  category: string;
  financialYearId: string;
  quotaType: 'Standard' | 'Unlimited';
  originalQuota: number;
  adjustments: number;
  revisedQuota: number;
  carryForward: number;
  totalEffectiveQuota: number;
  assignedDays: number;
  extensionDays: number;
  restoredDays: number;
  usedDays: number; // Net consumed leave days
  encashedDays?: number; // Days encashed for Annual Leave
  remainingDays: number | 'Unlimited';
  isUnlimited: boolean;
}


/**
 * Determine the Financial Year ID (e.g., 'FY-2026-27') from an ISO date string.
 * Financial Year in K&N GP Poultry runs 1 July -> 30 June.
 */
export const getFinancialYearFromDate = (dateStr: string): string => {
  if (!dateStr) return 'FY-2026-27';
  let year: number;
  let month: number;

  const trimmed = dateStr.trim();
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    if (parts.length >= 3) {
      if (parts[0].length === 4) {
        year = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
      } else {
        month = parseInt(parts[1], 10);
        year = parseInt(parts[2], 10);
      }
    } else {
      return 'FY-2026-27';
    }
  } else {
    const parts = trimmed.split('-');
    if (parts.length < 2) return 'FY-2026-27';
    if (parts[0].length === 4) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10);
    } else {
      month = parseInt(parts[1], 10);
      year = parseInt(parts[2], 10);
    }
  }

  if (isNaN(year) || isNaN(month)) return 'FY-2026-27';

  if (month >= 7) {
    const nextYearShort = String(year + 1).slice(-2);
    return `FY-${year}-${nextYearShort}`;
  } else {
    const yearShort = String(year).slice(-2);
    return `FY-${year - 1}-${yearShort}`;
  }
};

/**
 * Get the ISO date boundaries for a given Financial Year ID (e.g., "FY-2026-27" -> 2026-07-01 to 2027-06-30).
 */
export const getFinancialYearDateRange = (
  fy: FinancialYear | string | undefined | null
): { startDate: string; endDate: string } => {
  if (typeof fy === 'object' && fy !== null && fy.startDate && fy.endDate) {
    return { startDate: fy.startDate, endDate: fy.endDate };
  }

  const fyId = typeof fy === 'string' ? fy : 'FY-2026-27';
  const match = fyId.match(/FY-(\d{4})/);
  const startYear = match ? parseInt(match[1], 10) : 2026;
  return {
    startDate: `${startYear}-07-01`,
    endDate: `${startYear + 1}-06-30`,
  };
};

/**
 * Check if a leave record belongs to a specific Financial Year based on its start date.
 */
export const isRecordInFinancialYear = (
  rec: LeaveRecord,
  fyStartDate: string,
  fyEndDate: string
): boolean => {
  if (!rec.leaveStartDate) return false;
  return rec.leaveStartDate >= fyStartDate && rec.leaveStartDate <= fyEndDate;
};

/**
 * Determine the dynamic Chronological Position ('Previous' | 'Current' | 'Upcoming')
 * of a Financial Year based on its start/end dates relative to a reference date (defaults to today YYYY-MM-DD).
 */
export const getFinancialYearChronologicalStatus = (
  fy: { startDate: string; endDate: string },
  referenceDateStr?: string
): FinancialYearChronologicalStatus => {
  if (!fy || !fy.startDate || !fy.endDate) return 'Upcoming';
  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  if (fy.endDate < todayStr) {
    return 'Previous';
  }
  if (fy.startDate <= todayStr && fy.endDate >= todayStr) {
    return 'Current';
  }
  return 'Upcoming';
};

/**
 * Checks if a proposed Financial Year date range [startDate, endDate] overlaps with any existing Financial Year.
 * Returns the overlapping Financial Year if one exists, or null if valid.
 */
export const findOverlappingFinancialYear = (
  startDate: string,
  endDate: string,
  existingFYs: FinancialYear[],
  excludeFYId?: string
): FinancialYear | null => {
  if (!startDate || !endDate || !Array.isArray(existingFYs)) return null;
  return (
    existingFYs.find((fy) => {
      if (!fy.startDate || !fy.endDate) return false;
      if (excludeFYId && fy.id === excludeFYId) return false;
      return startDate <= fy.endDate && endDate >= fy.startDate;
    }) || null
  );
};

/**
 * Central Authoritative Calculation for Leave Usage of an employee + leaveType in a Financial Year.
 *
 * Rules:
 * 1. Assigned Days: As soon as a leave is ASSIGNED, it consumes quota immediately (Scheduled, Active, Overdue, Returned, Extended).
 * 2. Cancelled / Rejected / Deleted leaves do NOT consume quota.
 * 3. Extensions: Extension days for this leave type add to the consumed amount.
 * 4. Early Return Restorations: If an employee returns early and days were restored in a LeaveClosure, those restored days are subtracted.
 * 5. Net Used = Math.max(0, (Assigned + Extended) - Restored).
 */
export const calculateAuthoritativeLeaveUsage = ({
  employeeId,
  leaveTypeId,
  financialYearId,
  fyStartDate,
  fyEndDate,
  leaveRecords = [],
  extensions = [],
  closures = [],
}: {
  employeeId: string;
  leaveTypeId: string;
  financialYearId?: string;
  fyStartDate?: string;
  fyEndDate?: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
}): AuthoritativeLeaveUsage => {
  const { startDate, endDate } = fyStartDate && fyEndDate
    ? { startDate: fyStartDate, endDate: fyEndDate }
    : getFinancialYearDateRange(financialYearId);

  let assignedDays = 0;
  let extensionDays = 0;
  let restoredDays = 0;

  const isTargetMO =
    leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
    (leaveTypeId.startsWith('LT-MO') && leaveTypeId !== 'LT-003') ||
    isMonthlyOffCategory(leaveTypeId);

  const isTargetGazetted = isGazettedCategory(leaveTypeId);

  const isMatchingAllocation = (item: any): boolean => {
    if (!item) return false;
    if (isTargetMO) {
      return isMonthlyOffLeaveType(item);
    }
    if (isTargetGazetted) {
      if (!isGazettedCategory(item)) return false;
      const id = (item.leaveTypeId || item.id || '').trim();
      const name = (item.leaveTypeName || item.name || item.eventName || '').trim();
      if (id === leaveTypeId) return true;
      if (name && name.toLowerCase() === leaveTypeId.toLowerCase()) return true;
      return false;
    }
    // If target is Card Leaves (AL, CL, SL, etc.) - must NEVER match Monthly Off, Gazetted, or Islamic!
    if (isMonthlyOffLeaveType(item) || isGazettedCategory(item)) return false;
    const cat = (item.category || '').toLowerCase().trim();
    if (cat.includes('islamic') || cat.includes('eid') || (item.leaveTypeId || '').includes('ISL') || (item.leaveTypeId || '').includes('EID')) {
      return false;
    }

    const id = (item.leaveTypeId || item.id || '').trim();
    const name = (item.leaveTypeName || item.name || '').trim();
    if (id === leaveTypeId) return true;
    if (name && name.toLowerCase() === leaveTypeId.toLowerCase()) return true;
    return false;
  };

  // 1. Gather all valid LeaveRecords for this employee
  const validRecords = leaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    const st = String(rec.status || '').trim();
    if (st === 'Cancelled' || st === 'Rejected' || st === 'Voided' || st === 'Reversed') return false;
    return true;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Sum assigned days from valid records
  validRecords.forEach((rec) => {
    const rawAllocations = rec.selectedLeaveTypes || (rec as any).leaveTypes;
    let allocations: any[] = Array.isArray(rawAllocations) ? rawAllocations : [];
    if (allocations.length === 0 && (rec as any).leaveTypeId && isMatchingAllocation(rec as any)) {
      allocations = [
        {
          leaveTypeId: (rec as any).leaveTypeId,
          leaveTypeName: (rec as any).leaveTypeName,
          days: rec.totalLeaveDays || 1,
        },
      ];
    }

    allocations.forEach((slt) => {
      if (isMatchingAllocation(slt)) {
        // Verify allocation belongs to target financialYearId
        const tok = Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements[0];
        let allocFY = slt.financialYearId;
        if (!allocFY && tok && typeof tok === 'string') {
          if (tok.startsWith('CF_')) {
            allocFY = tok.split('_')[2];
          } else if (tok.includes('_')) {
            allocFY = tok.split('_')[0];
          } else if (tok.match(/^\d{4}-\d{2}$/)) {
            allocFY = getFinancialYearFromToken(tok);
          }
        }
        if (!allocFY) {
          allocFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
        }

        if (financialYearId && allocFY !== financialYearId) return;

        const d = Number(slt.days || slt.deductedDays || 0);
        if (d > 0) {
          assignedDays += d;
        }
      }
    });
  });

  // 2. Sum extension days for valid records
  if (extensions && Array.isArray(extensions)) {
    extensions.forEach((ext) => {
      if (ext.employeeId !== employeeId) return;
      if (!validRecordIds.has(ext.leaveId)) return;

      const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || (ext as any).leaveTypes || [];
      if (Array.isArray(list)) {
        list.forEach((elt) => {
          if (isMatchingAllocation(elt)) {
            const d = Number(elt.days || 0);
            if (d > 0) {
              extensionDays += d;
            }
          }
        });
      }
    });
  }

  // 3. Sum restored days from early return closures for valid records
  if (closures && Array.isArray(closures)) {
    closures.forEach((cls) => {
      if (cls.employeeId !== employeeId) return;
      if (!validRecordIds.has(cls.leaveId)) return;

      if (cls.unusedDaysRestored && cls.unusedDaysRestored > 0) {
        // Find the corresponding record to distribute restored days across selected leave types (LIFO)
        const parentRec = validRecords.find((r) => r.leaveId === cls.leaveId);
        const parentAllocs = parentRec?.selectedLeaveTypes || (parentRec as any)?.leaveTypes;
        if (Array.isArray(parentAllocs) && parentAllocs.length > 0) {
          let remainingToRestore = cls.unusedDaysRestored;
          for (let i = parentAllocs.length - 1; i >= 0 && remainingToRestore > 0; i--) {
            const slt = parentAllocs[i];
            const amountForThisType = Math.min(Number(slt.days || 1), remainingToRestore);
            if (isMatchingAllocation(slt)) {
              restoredDays += amountForThisType;
            }
            remainingToRestore -= amountForThisType;
          }
        }
      }
    });
  }

  const grossUsedDays = assignedDays + extensionDays;
  const netUsedDays = Math.max(0, grossUsedDays - restoredDays);

  return {
    assignedDays,
    extensionDays,
    restoredDays,
    grossUsedDays,
    netUsedDays,
  };
};

/**
 * Calculate Authoritative Leave Balance for a single Leave Type and Employee in a Financial Year.
 */
export const calculateAuthoritativeLeaveBalance = ({
  employeeId,
  leaveTypeId,
  financialYearId = 'FY-2026-27',
  quota,
  leaveType,
  employee,
  leaveRecords = [],
  extensions = [],
  closures = [],
  holidayEvents = [],
  referenceDate,
  carryForwardRecords = [],
  encashmentRecords = [],
  encashedDays = 0,
}: {
  employeeId: string;
  leaveTypeId: string;
  financialYearId?: string;
  quota?: EmployeeQuota;
  leaveType?: LeaveType;
  employee?: { employeeId: string; joiningDate?: string; employeeName?: string } | null;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  holidayEvents?: GazettedHolidayEvent[];
  referenceDate?: Date | string | null;
  carryForwardRecords?: CarryForwardRecord[];
  encashmentRecords?: any[];
  encashedDays?: number;
}): AuthoritativeLeaveBalance => {
  const isMonthlyOff = leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
  const categoryStr = (leaveType?.category || quota?.category || '').toLowerCase();
  const isGazetted = !isMonthlyOff && (categoryStr.includes('gazetted') || categoryStr === 'gazetted leaves');
  const isUnlimited = !isMonthlyOff && !isGazetted && (leaveType?.quotaType === 'Unlimited' || quota?.quotaType === 'Unlimited');

  const usage = calculateAuthoritativeLeaveUsage({
    employeeId,
    leaveTypeId,
    financialYearId,
    leaveRecords,
    extensions,
    closures,
  });

  let originalQuota: number;
  let adjustments: number;
  let revisedQuota: number;
  let carryForward: number;
  let totalEffectiveQuota: number;
  let remainingDays: number | 'Unlimited';
  let usedDays = usage.netUsedDays;

  // Encashment applies exclusively to Annual Leave (AL)
  const isAL =
    (leaveType?.leaveCode || '').toUpperCase() === 'AL' ||
    (leaveType?.leaveTypeName || '').toLowerCase().includes('annual') ||
    leaveTypeId === 'LT-001' ||
    (quota?.leaveTypeName || '').toLowerCase().includes('annual');

  let alEncashed = 0;
  if (isAL) {
    if (encashedDays !== undefined && encashedDays > 0) {
      alEncashed = encashedDays;
    } else if (Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
      const encRec = encashmentRecords.find(
        (r) =>
          (r.employeeId || '').trim().toLowerCase() === (employeeId || '').trim().toLowerCase() &&
          (!r.financialYearId || r.financialYearId === financialYearId) &&
          (!r.status || r.status === 'Encashed')
      );
      alEncashed = encRec ? Number(encRec.encashedDays || encRec.annualLeaveEncash || 0) : Number(quota?.encashed || 0);
    } else {
      alEncashed = Number(quota?.encashed || 0);
    }
  }

  if (isMonthlyOff) {
    // Dynamic Monthly Recurring Entitlement: 1 Day/Month Auto-Earned
    const schedule = calculateEmployeeMonthlyOffTokens({
      employee: employee || (quota ? { employeeId: quota.employeeId, employeeName: quota.employeeName, joiningDate: (employee as any)?.joiningDate } : { employeeId }),
      financialYearId,
      leaveRecords,
      extensions,
      closures,
      referenceDate,
      minimumServiceDays: leaveType?.minimumServiceDays ?? 1,
    });
    originalQuota = schedule.totalEarned;
    adjustments = 0;
    revisedQuota = schedule.totalEarned;
    carryForward = quota?.carryForward ?? 0;
    totalEffectiveQuota = revisedQuota + carryForward;
    usedDays = schedule.totalConsumed;
    remainingDays = Math.max(0, totalEffectiveQuota - usedDays);
  } else if (isGazetted) {
    // System-Entitlement-Driven Gazetted Holiday: Auto-determined per holiday event & tenure
    const effectiveLt: LeaveType = leaveType || {
      leaveTypeId,
      leaveTypeName: quota?.leaveTypeName || leaveTypeId,
      category: 'Gazetted Leaves',
      quotaType: 'Standard',
      maximumQuota: 1,
      allowCombinedLeave: true,
      displayOrder: 1,
      status: 'Active',
      createdDate: '',
    };
    const gazettedSchedule = calculateEmployeeGazettedEntitlements({
      employee: employee || (quota ? { employeeId: quota.employeeId, employeeName: quota.employeeName, joiningDate: (employee as any)?.joiningDate } : { employeeId }),
      financialYearId,
      gazettedLeaveTypes: [effectiveLt],
      holidayEvents,
      leaveRecords,
      extensions,
      closures,
      referenceDate,
      employeeQuotas: quota ? [quota] : undefined,
      carryForwardRecords,
    });
    const ent = gazettedSchedule.entitlements.find((e) => e.leaveTypeId === leaveTypeId && !e.isCarriedForward);
    const earned = ent && (ent.state === 'EARNED_AVAILABLE' || ent.state === 'CONSUMED') ? 1 : 0;
    const matchedCF = carryForwardRecords?.find(
      (r) => r.newFinancialYearId === financialYearId && r.leaveTypeId === leaveTypeId && r.status === 'Completed'
    );
    const cf = quota?.carryForward !== undefined && quota?.carryForward !== null && quota.carryForward > 0
      ? quota.carryForward
      : (matchedCF?.actualCarryForward ?? 0);
    const totalEffective = earned + cf;
    const netUsed = usage.netUsedDays;

    originalQuota = earned;
    adjustments = 0;
    revisedQuota = earned;
    carryForward = cf;
    totalEffectiveQuota = totalEffective;
    remainingDays = Math.max(0, totalEffective - netUsed);
    usedDays = netUsed;
  } else {
    originalQuota = isUnlimited ? 0 : (quota?.originalQuota ?? 0);
    adjustments = isUnlimited ? 0 : (quota?.adjustments ?? 0);
    revisedQuota = isUnlimited ? 0 : (quota?.revisedQuota ?? originalQuota + adjustments);
    carryForward = isUnlimited ? 0 : (quota?.carryForward ?? 0);
    totalEffectiveQuota = isUnlimited ? 999999 : revisedQuota + carryForward;
    // Encashment is deducted directly from remaining Annual Leave balance
    remainingDays = isUnlimited ? 'Unlimited' : Math.max(0, totalEffectiveQuota - usage.netUsedDays - (isAL ? alEncashed : 0));
  }
  if (quota?.isClosed) {
    remainingDays = 0;
  }

  return {
    employeeId,
    leaveTypeId,
    leaveTypeName: isMonthlyOff
      ? getMonthlyOffDisplayName(leaveType || quota || leaveTypeId)
      : (leaveType?.leaveTypeName || quota?.leaveTypeName || leaveTypeId),
    category: leaveType?.category || quota?.category || (isMonthlyOff ? 'Monthly Off Leaves' : isGazetted ? 'Gazetted Leaves' : 'Card Leaves'),
    financialYearId,
    quotaType: isUnlimited ? 'Unlimited' : 'Standard',
    originalQuota,
    adjustments,
    revisedQuota,
    carryForward,
    totalEffectiveQuota,
    assignedDays: usage.assignedDays,
    extensionDays: usage.extensionDays,
    restoredDays: usage.restoredDays,
    usedDays,
    encashedDays: isAL ? alEncashed : 0,
    remainingDays,
    isUnlimited,
  };
};


/**
 * Reconciles the full EmployeeQuota array dynamically so that every quota record in the list has
 * mathematically authoritative `used` and `remaining` numbers derived from actual transactions.
 */
export const reconcileEmployeeQuotasList = ({
  quotas = [],
  employees = [],
  leaveTypes = [],
  financialYears = [],
  leaveRecords = [],
  extensions = [],
  closures = [],
  holidayEvents = [],
  encashmentRecords = [],
  selectedFYId,
}: {
  quotas: EmployeeQuota[];
  employees: Employee[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  holidayEvents?: GazettedHolidayEvent[];
  encashmentRecords?: any[];
  selectedFYId?: string;
}): EmployeeQuota[] => {
  return quotas.map((q) => {
    const fyId = q.financialYearId || selectedFYId || 'FY-2026-27';
    const lt = leaveTypes.find((l) => l.leaveTypeId === q.leaveTypeId);
    const isMonthlyOff = q.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
    const catStr = (lt?.category || q.category || '').toLowerCase();
    const isGazetted = !isMonthlyOff && (catStr.includes('gazetted') || catStr === 'gazetted leaves');
    const isUnlimited = !isMonthlyOff && !isGazetted && (q.quotaType === 'Unlimited' || lt?.quotaType === 'Unlimited');

    const usage = calculateAuthoritativeLeaveUsage({
      employeeId: q.employeeId,
      leaveTypeId: q.leaveTypeId,
      financialYearId: fyId,
      leaveRecords,
      extensions,
      closures,
    });

    if (isMonthlyOff) {
      const emp = employees.find((e) => e.employeeId === q.employeeId);
      const schedule = calculateEmployeeMonthlyOffTokens({
        employee: emp || ({ employeeId: q.employeeId, employeeName: q.employeeName, joiningDate: (emp as Employee | undefined)?.joiningDate } as Employee),
        financialYearId: fyId,
        monthlyLeaveTypes: leaveTypes.filter(isMonthlyOffLeaveType),
        leaveRecords,
        extensions,
        closures,
        minimumServiceDays: lt?.minimumServiceDays ?? getMonthlyOffMinimumServiceDays(leaveTypes),
      });
      const cf = Number(q.carryForward || 0);
      const totalEffective = schedule.totalEarned + cf;
      const used = schedule.totalConsumed;
      return {
        ...q,
        quotaType: 'Standard',
        originalQuota: schedule.totalEarned,
        adjustments: 0,
        revisedQuota: schedule.totalEarned,
        carryForward: cf,
        used,
        remaining: q.isClosed ? 0 : Math.max(0, totalEffective - used),
      };
    }

    if (isGazetted) {
      const emp = employees.find((e) => e.employeeId === q.employeeId);
      const effectiveLt: LeaveType = lt || {
        leaveTypeId: q.leaveTypeId,
        leaveTypeName: q.leaveTypeName,
        category: 'Gazetted Leaves',
        quotaType: 'Standard',
        maximumQuota: 1,
        allowCombinedLeave: true,
        displayOrder: 1,
        status: 'Active',
        createdDate: '',
      };
      const gazettedSchedule = calculateEmployeeGazettedEntitlements({
        employee: emp || { employeeId: q.employeeId, employeeName: q.employeeName },
        financialYearId: fyId,
        gazettedLeaveTypes: [effectiveLt],
        holidayEvents,
        leaveRecords,
        extensions,
        closures,
        employeeQuotas: [q],
      });
      const ent = gazettedSchedule.entitlements.find((e) => e.leaveTypeId === q.leaveTypeId && !e.isCarriedForward);
      const earned = ent && (ent.state === 'EARNED_AVAILABLE' || ent.state === 'CONSUMED') ? 1 : 0;
      const cf = Number(q.carryForward || 0);
      const totalEffective = earned + cf;
      const netUsed = usage.netUsedDays;

      return {
        ...q,
        quotaType: 'Standard',
        originalQuota: earned,
        adjustments: 0,
        revisedQuota: earned,
        carryForward: cf,
        used: netUsed,
        remaining: q.isClosed ? 0 : Math.max(0, totalEffective - netUsed),
      };
    }

    const isAL =
      (lt?.leaveCode || '').toUpperCase() === 'AL' ||
      (lt?.leaveTypeName || '').toLowerCase().includes('annual') ||
      q.leaveTypeId === 'LT-001' ||
      (q.leaveTypeName || '').toLowerCase().includes('annual');

    let encashCount = 0;
    if (isAL) {
      if (Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
        const encRec = encashmentRecords.find(
          (r) =>
            (r.employeeId || '').trim().toLowerCase() === (q.employeeId || '').trim().toLowerCase() &&
            (!r.financialYearId || r.financialYearId === fyId) &&
            (!r.status || r.status === 'Encashed')
        );
        encashCount = encRec ? Number(encRec.encashedDays || encRec.annualLeaveEncash || 0) : Number(q.encashed || 0);
      } else {
        encashCount = Number(q.encashed || 0);
      }
    }

    const originalQ = isUnlimited ? 0 : Number(q.originalQuota || 0);
    const adj = isUnlimited ? 0 : Number(q.adjustments || 0);
    const revisedQ = isUnlimited ? 0 : (q.revisedQuota !== undefined ? Number(q.revisedQuota) : originalQ + adj);
    const cf = isUnlimited ? 0 : Number(q.carryForward || 0);
    const totalEffective = isUnlimited ? 999999 : revisedQ + cf;
    const remaining = q.isClosed
      ? 0
      : (isUnlimited ? 999999 : Math.max(0, totalEffective - usage.netUsedDays - (isAL ? encashCount : 0)));

    return {
      ...q,
      quotaType: isUnlimited ? 'Unlimited' : 'Standard',
      originalQuota: originalQ,
      adjustments: adj,
      revisedQuota: revisedQ,
      carryForward: cf,
      used: usage.netUsedDays,
      encashed: isAL ? encashCount : 0,
      remaining,
    };
  });
};


/**
 * Determines whether a leave type is strictly quota-based (Annual Leave, Casual Leave, Sick Leave).
 * Non-quota leaves (Monthly Off, Gazetted Public Holidays, Islamic Holidays, Leave Without Pay)
 * must not require employee quota setup or create/consume quota balances, quota deductions,
 * quota adjustments, or Carry Forward records.
 */
export const isQuotaBasedLeaveType = (ltOrId: LeaveType | string | null | undefined): boolean => {
  if (!ltOrId) return false;
  const id = typeof ltOrId === 'string' ? ltOrId.trim() : (ltOrId.leaveTypeId || '').trim();
  const code = typeof ltOrId === 'object' ? (ltOrId.leaveCode || '').toUpperCase().trim() : '';
  const name = typeof ltOrId === 'object' ? (ltOrId.leaveTypeName || '').toLowerCase().trim() : '';
  const cat = typeof ltOrId === 'object' ? (ltOrId.category || '').toLowerCase().trim() : '';

  // 1. Non-quota explicit exclusions
  if (id === MONTHLY_OFF_LEAVE_TYPE_ID || (id.startsWith('LT-MO') && id !== 'LT-003') || cat.includes('monthly') || name.includes('monthly')) return false;
  if (cat.includes('gazetted') || name.includes('gazetted')) return false;
  if (cat.includes('islamic') || cat.includes('eid') || id.includes('ISL') || id.includes('EID') || name.includes('eid') || name.includes('islamic')) return false;
  if (code === 'LWP' || id === 'LT-005' || name.includes('without pay') || name.includes('lwp')) return false;

  // 2. Quota-based explicitly: AL, CL, SL
  if (code === 'AL' || code === 'CL' || code === 'SL') return true;
  if (id === 'LT-001' || id === 'LT-002' || id === 'LT-004') return true;
  if (name.includes('annual') || name.includes('casual') || name.includes('sick')) return true;

  // If card category and not unlimited or LWP
  if (cat.includes('card') && !name.includes('without pay') && code !== 'LWP') return true;

  return false;
};

/**
 * Synchronizes authoritative live balance and quota values to Firestore batch.
 * Updates both `EmployeeQuotas` document and `LeaveBalances` document for the employee.
 * Only applies to QUOTA-BASED leave types (AL, CL, SL).
 * Non-quota leaves (LWP, Monthly Off, Gazetted, Islamic) never create or consume quota records.
 */
export const syncAuthoritativeFirestoreLeaveData = ({
  batch,
  db,
  employeeId,
  employee,
  financialYearId = 'FY-2026-27',
  leaveRecords,
  extensions = [],
  closures = [],
  leaveTypes,
  holidayEvents = [],
  quotas = [],
  userName = 'System',
  quotaSetup = null,
  balances = [],
  carryForwardRecords = [],
  encashmentRecords = [],
  farmId,
}: {
  batch: WriteBatch;
  db: Firestore;
  employeeId: string;
  employee?: Employee;
  financialYearId?: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  leaveTypes: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  quotas?: EmployeeQuota[];
  userName?: string;
  quotaSetup?: any | null;
  balances?: LeaveBalance[];
  carryForwardRecords?: CarryForwardRecord[];
  encashmentRecords?: any[];
  farmId?: string;
}) => {
  const now = new Date().toISOString();

  leaveTypes.forEach((lt) => {
    // Non-quota leaves (LWP, Monthly Off, Gazetted, Islamic) must not create or update employee quota records or leave balance documents
    if (!isQuotaBasedLeaveType(lt)) {
      return;
    }

    const quotaDocId = `${employeeId}_${financialYearId}_${lt.leaveTypeId}`;
    const existingQ = quotas.find(
      (q) => q.employeeId === employeeId && q.financialYearId === financialYearId && q.leaveTypeId === lt.leaveTypeId
    );
    const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
    const catStr = (lt.category || '').toLowerCase();
    const isGazetted = !isMonthlyOff && (catStr.includes('gazetted') || catStr === 'gazetted leaves');
    const isIslamic = !isMonthlyOff && !isGazetted && (
      catStr.includes('islamic') ||
      lt.leaveTypeId.includes('ISL') ||
      lt.leaveTypeId.includes('EID')
    );
    const isUnlimited = !isMonthlyOff && !isGazetted && (lt.quotaType === 'Unlimited' || existingQ?.quotaType === 'Unlimited');

    const usage = calculateAuthoritativeLeaveUsage({
      employeeId,
      leaveTypeId: lt.leaveTypeId,
      financialYearId,
      leaveRecords,
      extensions,
      closures,
    });

    const matchedCF = carryForwardRecords?.find(
      (r) =>
        r.employeeId === employeeId &&
        (r.leaveTypeId === lt.leaveTypeId || (lt.leaveCode && r.leaveTypeId.includes(lt.leaveCode))) &&
        (r.newFinancialYearId === financialYearId || !r.newFinancialYearId) &&
        (!r.status || r.status === 'Completed' || String(r.status).toLowerCase() === 'completed')
    );

    let originalQuota: number;
    let adjustments: number;
    let revisedQuota: number;
    let carryForward: number;
    let remaining: number;
    let usedDays = usage.netUsedDays;

    const isAL = (lt.leaveCode || '').toUpperCase() === 'AL' || (lt.leaveTypeName || '').toLowerCase().includes('annual') || lt.leaveTypeId === 'LT-001';
    let alEncashed = 0;
    if (isAL) {
      if (Array.isArray(encashmentRecords) && encashmentRecords.length > 0) {
        const encRec = encashmentRecords.find(
          (r) =>
            (r.employeeId || '').trim().toLowerCase() === (employeeId || '').trim().toLowerCase() &&
            (!r.financialYearId || r.financialYearId === financialYearId) &&
            (!r.status || r.status === 'Encashed')
        );
        alEncashed = encRec ? Number(encRec.encashedDays || encRec.annualLeaveEncash || 0) : Number(existingQ?.encashed || 0);
      } else {
        alEncashed = Number(existingQ?.encashed || 0);
      }
    }

    if (isMonthlyOff) {
      const schedule = calculateEmployeeMonthlyOffTokens({
        employee: employee || (existingQ ? ({ employeeId: existingQ.employeeId, employeeName: existingQ.employeeName, joiningDate: (employee as Employee | undefined)?.joiningDate } as Employee) : ({ employeeId } as Employee)),
        financialYearId,
        monthlyLeaveTypes: leaveTypes.filter(isMonthlyOffLeaveType),
        leaveRecords,
        extensions,
        closures,
        minimumServiceDays: lt?.minimumServiceDays ?? getMonthlyOffMinimumServiceDays(leaveTypes),
      });
      originalQuota = schedule.totalEarned;
      adjustments = 0;
      revisedQuota = schedule.totalEarned;
      carryForward = existingQ?.carryForward ?? 0;
      usedDays = schedule.totalConsumed;
      remaining = Math.max(0, (revisedQuota + carryForward) - usedDays);
    } else if (isGazetted) {
      const gazettedSchedule = calculateEmployeeGazettedEntitlements({
        employee: employee || (existingQ ? { employeeId: existingQ.employeeId, employeeName: existingQ.employeeName } : { employeeId }),
        financialYearId,
        gazettedLeaveTypes: [lt],
        holidayEvents,
        leaveRecords,
        extensions,
        closures,
        employeeQuotas: existingQ ? [existingQ] : undefined,
      });
      const ent = gazettedSchedule.entitlements.find((e) => e.leaveTypeId === lt.leaveTypeId && !e.isCarriedForward);
      const earned = ent && (ent.state === 'EARNED_AVAILABLE' || ent.state === 'CONSUMED') ? 1 : 0;
      const cf = existingQ?.carryForward ?? (matchedCF?.actualCarryForward ?? matchedCF?.eligibleCarryForward ?? 0);
      const totalEffective = earned + cf;
      const netUsed = usage.netUsedDays;

      originalQuota = earned;
      adjustments = 0;
      revisedQuota = earned;
      carryForward = cf;
      remaining = Math.max(0, totalEffective - netUsed);
      usedDays = netUsed;
    } else {
      const fallbackBal = balances?.find((b) => b.employeeId === employeeId && b.leaveTypeId === lt.leaveTypeId);
      const islSetup = isIslamic
        ? (quotaSetup?.islamicHolidays?.[lt.leaveTypeId] || (
            quotaSetup?.islamicHolidays
              ? Object.entries(quotaSetup.islamicHolidays).find(([k]) => k.includes(lt.leaveTypeId) || (lt.leaveCode && k.includes(lt.leaveCode)))?.[1]
              : undefined
          ))
        : undefined;

      const setupQuota = islSetup !== undefined
        ? (islSetup.selected ? (islSetup.days || 0) : 0)
        : (quotaSetup?.basicQuotas?.[lt.leaveTypeId] ?? fallbackBal?.totalQuota ?? 0);

      originalQuota = isUnlimited
        ? 0
        : (existingQ?.originalQuota ?? (setupQuota ?? 0));
      adjustments = isUnlimited ? 0 : (existingQ?.adjustments ?? 0);
      revisedQuota = isUnlimited ? 0 : (existingQ?.revisedQuota ?? (originalQuota + adjustments));
      carryForward = isUnlimited
        ? 0
        : (existingQ?.carryForward !== undefined && existingQ?.carryForward !== null
          ? existingQ.carryForward
          : (matchedCF?.actualCarryForward ?? matchedCF?.eligibleCarryForward ?? 0));
      const totalEffective = isUnlimited ? 999999 : revisedQuota + carryForward;
      remaining = isUnlimited ? 999999 : Math.max(0, totalEffective - usage.netUsedDays - (isAL ? alEncashed : 0));
    }

    // 1. Update EmployeeQuotas document
    const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
    batch.set(
      quotaRef,
      removeUndefinedFields({
        id: quotaDocId,
        employeeId,
        employeeName: employee?.employeeName || existingQ?.employeeName || '',
        farmId: employee?.farm || existingQ?.farmId || farmId || '',
        designation: employee?.designation || existingQ?.designation || '',
        financialYearId,
        financialYearName: financialYearId.replace('-', ' '),
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        quotaType: isUnlimited ? 'Unlimited' : 'Standard',
        originalQuota,
        adjustments,
        revisedQuota,
        carryForward,
        used: usedDays,
        encashed: isAL ? alEncashed : 0,
        remaining,
        lastUpdated: now,
        lastUpdatedBy: userName,
      }),
      { merge: true }
    );


    // 2. Update LeaveBalances document
    const balRef = doc(db, 'LeaveBalances', `${employeeId}_${lt.leaveTypeId}`);
    batch.set(
      balRef,
      removeUndefinedFields({
        employeeId,
        farmId: employee?.farm || existingQ?.farmId || farmId || '',
        leaveTypeId: lt.leaveTypeId,
        totalQuota: isUnlimited ? 999999 : (revisedQuota + carryForward),
        used: usedDays,
        remaining,
      }),
      { merge: true }
    );
  });
};

/**
 * Calculates the live operational status of a leave record based on current date, actual return dates, and closures.
 * Operational statuses: 'Scheduled' | 'Active' | 'Overdue' | 'Returned' | 'Closed' | 'Cancelled' | 'Rejected'
 */
export const getAuthoritativeLeaveStatus = (
  record: LeaveRecord,
  closures: LeaveClosure[] = [],
  referenceDateStr?: string
): 'Scheduled' | 'Active' | 'Overdue' | 'Returned' | 'Closed' | 'Cancelled' | 'Rejected' => {
  const st = (record.status || '').trim();
  if (st === 'Cancelled') return 'Cancelled';
  if (st === 'Rejected') return 'Rejected';
  if (st === 'Returned' || st === 'Closed') return st as 'Returned' | 'Closed';

  const hasClosure = closures.some((c) => c.leaveId === record.leaveId);
  if (hasClosure) return 'Returned';

  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const start = record.leaveStartDate;
  const end = record.expectedReturnDate || (record as any).leaveEndDate;

  if (start && todayStr < start) {
    return 'Scheduled';
  }
  if (end && todayStr > end) {
    return 'Overdue';
  }
  return 'Active';
};

export interface EmployeeFYLeaveMetrics {
  employeeId: string;
  financialYearId: string;
  totalQuotas: number;
  totalAssignedDays: number;
  totalExtensionDays: number;
  totalRestoredDays: number;
  totalNetUsedDays: number;
  totalRemainingDays: number;
  activeLeavesCount: number;
  closedLeavesCount: number;
  cancelledLeavesCount: number;
  typeBalances: Record<string, AuthoritativeLeaveBalance>;
}

/**
 * Derives comprehensive, central leave metrics and balances per employee per Financial Year.
 */
export const calculateEmployeeFYLeaveMetrics = ({
  employeeId,
  financialYearId,
  leaveTypes = [],
  quotas = [],
  leaveRecords = [],
  extensions = [],
  closures = [],
  holidayEvents = [],
  referenceDateStr,
}: {
  employeeId: string;
  financialYearId: string;
  leaveTypes: LeaveType[];
  quotas?: EmployeeQuota[];
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  holidayEvents?: GazettedHolidayEvent[];
  referenceDateStr?: string;
}): EmployeeFYLeaveMetrics => {
  const { startDate, endDate } = getFinancialYearDateRange(financialYearId);
  const typeBalances: Record<string, AuthoritativeLeaveBalance> = {};

  let totalQuotas = 0;
  let totalAssignedDays = 0;
  let totalExtensionDays = 0;
  let totalRestoredDays = 0;
  let totalNetUsedDays = 0;
  let totalRemainingDays = 0;

  leaveTypes.forEach((lt) => {
    const qDoc = quotas?.find((q) => q.leaveTypeId === lt.leaveTypeId && q.financialYearId === financialYearId);
    const bal = calculateAuthoritativeLeaveBalance({
      employeeId,
      leaveTypeId: lt.leaveTypeId,
      financialYearId,
      quota: qDoc,
      leaveType: lt,
      leaveRecords,
      extensions,
      closures,
      holidayEvents,
      referenceDate: referenceDateStr,
    });

    typeBalances[lt.leaveTypeId] = bal;

    if (!bal.isUnlimited) {
      totalQuotas += bal.totalEffectiveQuota;
      totalRemainingDays += typeof bal.remainingDays === 'number' ? bal.remainingDays : 0;
    }
    totalAssignedDays += bal.assignedDays;
    totalExtensionDays += bal.extensionDays;
    totalRestoredDays += bal.restoredDays;
    totalNetUsedDays += bal.usedDays;
  });

  const fyRecords = leaveRecords.filter(
    (r) => r.employeeId === employeeId && r.leaveStartDate >= startDate && r.leaveStartDate <= endDate
  );

  let activeLeavesCount = 0;
  let closedLeavesCount = 0;
  let cancelledLeavesCount = 0;

  fyRecords.forEach((r) => {
    const st = getAuthoritativeLeaveStatus(r, closures, referenceDateStr);
    if (st === 'Cancelled' || st === 'Rejected') {
      cancelledLeavesCount++;
    } else if (st === 'Returned' || st === 'Closed') {
      closedLeavesCount++;
    } else {
      activeLeavesCount++;
    }
  });

  return {
    employeeId,
    financialYearId,
    totalQuotas,
    totalAssignedDays,
    totalExtensionDays,
    totalRestoredDays,
    totalNetUsedDays,
    totalRemainingDays,
    activeLeavesCount,
    closedLeavesCount,
    cancelledLeavesCount,
    typeBalances,
  };
};

export {
  calculateEmployeeServiceDays,
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
  backfillLeaveTypesList,
  type LeaveServiceEligibilityResult,
} from './serviceCalculator';

export {
  calculateEmployeeMonthlyOffTokens,
  extractConsumedMonthlyOffTokens,
  getFinancialYearMonths,
  getCurrentEntitlementMonth,
  getMonthTokenDisplayName,
  getMonthTokenEndDate,
  validateMonthlyOffTokensSelection,
  type MonthlyOffTokenState,
  type MonthlyOffTokenInfo,
  type MonthlyOffScheduleResult,
} from './monthlyOffUtils';

export {
  calculateEmployeeGazettedEntitlements,
  extractConsumedGazettedTokens,
  deriveGazettedEventDate,
  getGazettedEntitlementToken,
  validateGazettedEntitlementsSelection,
  parseMonthDayFromName,
  type GazettedEntitlementInfo,
  type GazettedScheduleResult,
  type GazettedEntitlementState,
} from './gazettedLeaveUtils';

export {
  getCurrentMonthYearToken,
  parseMonthYearToken,
  formatMonthYearDisplay,
  getMonthDateBoundaries,
  getLeavePeriodBoundaries,
  isLeaveOverlappingMonthRange,
} from './dateUtils';


