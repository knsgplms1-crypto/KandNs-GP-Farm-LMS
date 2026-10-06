import {
  FinancialYear,
  EmployeeQuota,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  LeaveType,
  Employee,
  LeaveBalance,
} from '../types';
import { doc, WriteBatch, Firestore } from 'firebase/firestore';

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

  // 1. Gather all valid LeaveRecords for this employee starting in this FY
  const validRecords = leaveRecords.filter((rec) => {
    if (rec.employeeId !== employeeId) return false;
    const st = rec.status as string;
    if (st === 'Cancelled' || st === 'Rejected') return false;
    return rec.leaveStartDate >= startDate && rec.leaveStartDate <= endDate;
  });

  const validRecordIds = new Set(validRecords.map((r) => r.leaveId));

  // Sum assigned days from valid records
  validRecords.forEach((rec) => {
    if (rec.selectedLeaveTypes && Array.isArray(rec.selectedLeaveTypes)) {
      rec.selectedLeaveTypes.forEach((slt) => {
        if (slt.leaveTypeId === leaveTypeId && slt.days > 0) {
          assignedDays += Number(slt.days || 0);
        }
      });
    }
  });

  // 2. Sum extension days for valid records
  if (extensions && Array.isArray(extensions)) {
    extensions.forEach((ext) => {
      if (ext.employeeId !== employeeId) return false;
      if (!validRecordIds.has(ext.leaveId)) return;

      const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
      if (Array.isArray(list)) {
        list.forEach((elt) => {
          if (elt.leaveTypeId === leaveTypeId && elt.days > 0) {
            extensionDays += Number(elt.days || 0);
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
        if (parentRec && parentRec.selectedLeaveTypes) {
          let remainingToRestore = cls.unusedDaysRestored;
          for (let i = parentRec.selectedLeaveTypes.length - 1; i >= 0 && remainingToRestore > 0; i--) {
            const slt = parentRec.selectedLeaveTypes[i];
            const amountForThisType = Math.min(slt.days, remainingToRestore);
            if (slt.leaveTypeId === leaveTypeId) {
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
  leaveRecords = [],
  extensions = [],
  closures = [],
}: {
  employeeId: string;
  leaveTypeId: string;
  financialYearId?: string;
  quota?: EmployeeQuota;
  leaveType?: LeaveType;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
}): AuthoritativeLeaveBalance => {
  const isUnlimited = leaveType?.quotaType === 'Unlimited' || quota?.quotaType === 'Unlimited';
  const originalQuota = isUnlimited ? 0 : (quota?.originalQuota ?? 0);
  const adjustments = isUnlimited ? 0 : (quota?.adjustments ?? 0);
  const revisedQuota = isUnlimited ? 0 : (quota?.revisedQuota ?? originalQuota + adjustments);
  const carryForward = isUnlimited ? 0 : (quota?.carryForward ?? 0);
  const totalEffectiveQuota = isUnlimited ? 999999 : revisedQuota + carryForward;

  const usage = calculateAuthoritativeLeaveUsage({
    employeeId,
    leaveTypeId,
    financialYearId,
    leaveRecords,
    extensions,
    closures,
  });

  const remainingDays = isUnlimited
    ? 'Unlimited'
    : Math.max(0, totalEffectiveQuota - usage.netUsedDays);

  return {
    employeeId,
    leaveTypeId,
    leaveTypeName: leaveType?.leaveTypeName || quota?.leaveTypeName || leaveTypeId,
    category: leaveType?.category || quota?.category || 'Card Leaves',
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
    usedDays: usage.netUsedDays,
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
  selectedFYId,
}: {
  quotas: EmployeeQuota[];
  employees: Employee[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  selectedFYId?: string;
}): EmployeeQuota[] => {
  return quotas.map((q) => {
    const fyId = q.financialYearId || selectedFYId || 'FY-2026-27';
    const lt = leaveTypes.find((l) => l.leaveTypeId === q.leaveTypeId);
    const isUnlimited = q.quotaType === 'Unlimited' || lt?.quotaType === 'Unlimited';

    const usage = calculateAuthoritativeLeaveUsage({
      employeeId: q.employeeId,
      leaveTypeId: q.leaveTypeId,
      financialYearId: fyId,
      leaveRecords,
      extensions,
      closures,
    });

    const originalQ = isUnlimited ? 0 : Number(q.originalQuota || 0);
    const adj = isUnlimited ? 0 : Number(q.adjustments || 0);
    const revisedQ = isUnlimited ? 0 : (q.revisedQuota !== undefined ? Number(q.revisedQuota) : originalQ + adj);
    const cf = isUnlimited ? 0 : Number(q.carryForward || 0);
    const totalEffective = isUnlimited ? 999999 : revisedQ + cf;
    const remaining = isUnlimited ? 999999 : Math.max(0, totalEffective - usage.netUsedDays);

    return {
      ...q,
      quotaType: isUnlimited ? 'Unlimited' : 'Standard',
      originalQuota: originalQ,
      adjustments: adj,
      revisedQuota: revisedQ,
      carryForward: cf,
      used: usage.netUsedDays,
      remaining,
    };
  });
};

/**
 * Synchronizes authoritative live balance and quota values to Firestore batch.
 * Updates both `EmployeeQuotas` document and `LeaveBalances` document for the employee.
 */
export const syncAuthoritativeFirestoreLeaveData = ({
  batch,
  db,
  employeeId,
  financialYearId = 'FY-2026-27',
  leaveRecords,
  extensions = [],
  closures = [],
  leaveTypes,
  quotas = [],
  userName = 'System',
}: {
  batch: WriteBatch;
  db: Firestore;
  employeeId: string;
  financialYearId?: string;
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  leaveTypes: LeaveType[];
  quotas?: EmployeeQuota[];
  userName?: string;
}) => {
  const now = new Date().toISOString();

  leaveTypes.forEach((lt) => {
    const quotaDocId = `${employeeId}_${financialYearId}_${lt.leaveTypeId}`;
    const existingQ = quotas.find(
      (q) => q.employeeId === employeeId && q.financialYearId === financialYearId && q.leaveTypeId === lt.leaveTypeId
    );

    const isUnlimited = lt.quotaType === 'Unlimited' || existingQ?.quotaType === 'Unlimited';
    const originalQuota = isUnlimited ? 0 : (existingQ?.originalQuota ?? 0);
    const adjustments = isUnlimited ? 0 : (existingQ?.adjustments ?? 0);
    const revisedQuota = isUnlimited ? 0 : (existingQ?.revisedQuota ?? originalQuota + adjustments);
    const carryForward = isUnlimited ? 0 : (existingQ?.carryForward ?? 0);

    const usage = calculateAuthoritativeLeaveUsage({
      employeeId,
      leaveTypeId: lt.leaveTypeId,
      financialYearId,
      leaveRecords,
      extensions,
      closures,
    });

    const totalEffective = isUnlimited ? 999999 : revisedQuota + carryForward;
    const remaining = isUnlimited ? 999999 : Math.max(0, totalEffective - usage.netUsedDays);

    // 1. Update EmployeeQuotas document
    const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
    batch.set(
      quotaRef,
      {
        id: quotaDocId,
        employeeId,
        financialYearId,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category,
        quotaType: isUnlimited ? 'Unlimited' : 'Standard',
        originalQuota,
        adjustments,
        revisedQuota,
        carryForward,
        used: usage.netUsedDays,
        remaining,
        lastUpdated: now,
        lastUpdatedBy: userName,
      },
      { merge: true }
    );

    // 2. Update LeaveBalances document
    const balRef = doc(db, 'LeaveBalances', `${employeeId}_${lt.leaveTypeId}`);
    batch.set(
      balRef,
      {
        employeeId,
        leaveTypeId: lt.leaveTypeId,
        totalQuota: isUnlimited ? 999999 : totalEffective,
        used: usage.netUsedDays,
        remaining,
      },
      { merge: true }
    );
  });
};

export {
  calculateEmployeeServiceDays,
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
  backfillLeaveTypesList,
  type LeaveServiceEligibilityResult,
} from './serviceCalculator';

