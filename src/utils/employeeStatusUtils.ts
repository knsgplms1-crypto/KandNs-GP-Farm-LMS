import { Employee, LeaveRecord, LeaveClosure } from '../types';
import { parseDateToISO, getRecordActualLeaveEndDate } from './dateUtils';

/**
 * Checks if an employee is active.
 * Inactive employees are excluded from all Active Staff categories.
 */
export function isEmployeeActive(emp: Employee | { employeeStatus?: string; employmentStatus?: string }): boolean {
  if (!emp) return false;
  const status = emp.employeeStatus || emp.employmentStatus || 'Active';
  return status !== 'Inactive' && emp.employeeStatus !== 'Inactive' && emp.employmentStatus !== 'Inactive';
}

/**
 * Determines the authoritative operational Dashboard category for an active employee.
 * Categories: 'On Duty' | 'On Leave' | 'Overdue' | 'Inactive'
 *
 * Rules:
 * 1. Exclude Inactive Employees.
 * 2. If an employee has a currently Active Leave (leaveStartDate <= todayStr && todayStr <= expectedReturnDate / leaveEndDate),
 *    classify them as 'On Leave'.
 *    (Section 3: When a second leave actually becomes Active, employee transitions from Overdue to On Leave).
 * 3. Otherwise, if an employee has an unresolved Overdue Leave (expectedReturnDate < todayStr with no Return Closure)
 *    and no currently Active Leave, classify them as 'Overdue'.
 * 4. Otherwise, classify as 'On Duty'.
 */
export function getAuthoritativeEmployeeCategory(
  emp: Employee,
  leaveRecords: LeaveRecord[] = [],
  closures: LeaveClosure[] = [],
  referenceDateStr?: string
): 'On Duty' | 'On Leave' | 'Overdue' | 'Inactive' {
  if (!isEmployeeActive(emp)) {
    return 'Inactive';
  }

  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const normEmpId = (emp.employeeId || '').trim().toLowerCase();

  // Find all non-cancelled/non-rejected leave records for this employee
  const empRecords = (leaveRecords || []).filter((r) => {
    if (!r) return false;
    const rEmpId = (r.employeeId || '').trim().toLowerCase();
    if (rEmpId !== normEmpId) return false;
    const st = (r.status || '').trim();
    if (st === 'Cancelled' || st === 'Rejected' || st === 'Deleted' || st === 'Voided') return false;
    return true;
  });

  // Filter out records that are already closed with a Return Closure or marked Returned/Closed
  const openRecords = empRecords.filter((r) => {
    const st = (r.status || '').trim();
    if (st === 'Returned' || st === 'Closed') return false;
    const hasClosure = (closures || []).some(
      (c) => c && (c.leaveId === r.leaveId || (c as any).recordId === r.leaveId)
    );
    if (hasClosure) return false;
    return true;
  });

  if (openRecords.length === 0) {
    return 'On Duty';
  }

  // Check for currently Active leaves (start date <= todayStr AND todayStr <= leave end / expected return date)
  const activeLeaves = openRecords.filter((r) => {
    const startIso = parseDateToISO(r.leaveStartDate);
    if (!startIso || startIso > todayStr) return false; // Scheduled leave in future is NOT active
    const endIso = parseDateToISO(r.expectedReturnDate) || getRecordActualLeaveEndDate(r);
    if (!endIso) return true;
    return todayStr <= endIso;
  });

  if (activeLeaves.length > 0) {
    return 'On Leave';
  }

  // Check for unresolved Overdue leaves (expected return date < todayStr AND Return Closure not completed)
  const overdueLeaves = openRecords.filter((r) => {
    const startIso = parseDateToISO(r.leaveStartDate);
    if (!startIso || startIso > todayStr) return false;
    const endIso = parseDateToISO(r.expectedReturnDate) || getRecordActualLeaveEndDate(r);
    if (!endIso) return false;
    return todayStr > endIso;
  });

  if (overdueLeaves.length > 0) {
    return 'Overdue';
  }

  return 'On Duty';
}

/**
 * Calculates Days on Duty for an employee based on Section 1 rules.
 *
 * Rules:
 * 1. Reset Days on Duty to ZERO (0) when leave becomes Active or if employee is currently On Leave or Overdue.
 * 2. Calculate Days on Duty after Return Closure using Actual Return on Duty Date through Current Date inclusive.
 *    Formula: Days on Duty = (Current Date - Actual Return Date) + 1.
 * 3. Never use Expected Return Date for this calculation.
 * 4. If Actual Return Date is in the future, Days on Duty remains 0 until that date arrives.
 * 5. Fallback if no return closure: calculate inclusive service days from joiningDate through Current Date.
 */
export function getAuthoritativeDaysOnDuty(
  emp: Employee,
  leaveRecords: LeaveRecord[] = [],
  closures: LeaveClosure[] = [],
  referenceDateStr?: string
): number {
  if (!isEmployeeActive(emp)) {
    return 0;
  }

  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const category = getAuthoritativeEmployeeCategory(emp, leaveRecords, closures, todayStr);

  // Section 1.1: Scheduled leave does not trigger reset, but once leave becomes Active (or if Overdue), Days on Duty = 0
  if (category === 'On Leave' || category === 'Overdue') {
    return 0;
  }

  // Section 1.2: Check completed return closures for the employee
  const normEmpId = (emp.employeeId || '').trim().toLowerCase();
  const returnDates: string[] = [];

  (closures || []).forEach((c) => {
    if (c && c.employeeId && String(c.employeeId).trim().toLowerCase() === normEmpId && c.actualReturnDate) {
      const iso = parseDateToISO(c.actualReturnDate) || c.actualReturnDate;
      if (iso) returnDates.push(iso);
    }
  });

  (leaveRecords || []).forEach((r) => {
    if (r && r.employeeId && String(r.employeeId).trim().toLowerCase() === normEmpId && r.actualReturnDate) {
      const st = (r.status || '').trim();
      if (st === 'Returned' || st === 'Closed') {
        const iso = parseDateToISO(r.actualReturnDate) || r.actualReturnDate;
        if (iso) returnDates.push(iso);
      }
    }
  });

  if (returnDates.length > 0) {
    // Sort latest actual return date first
    returnDates.sort((a, b) => b.localeCompare(a));
    const latestActualReturnIso = returnDates[0];

    // If actual return date is in the future, Days on Duty remains 0
    if (latestActualReturnIso > todayStr) {
      return 0;
    }

    // Inclusive calculation: Actual Return Date through Current Date inclusive
    const dRet = new Date(latestActualReturnIso + 'T00:00:00Z');
    const dToday = new Date(todayStr + 'T00:00:00Z');
    const diffMs = dToday.getTime() - dRet.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 3600 * 24));
    return Math.max(0, diffDays + 1);
  }

  // Fallback: Joining Date through Current Date inclusive
  if (emp.joiningDate) {
    const joinIso = parseDateToISO(emp.joiningDate);
    if (joinIso && joinIso <= todayStr) {
      const dJoin = new Date(joinIso + 'T00:00:00Z');
      const dToday = new Date(todayStr + 'T00:00:00Z');
      const diffMs = dToday.getTime() - dJoin.getTime();
      const diffDays = Math.floor(diffMs / (1000 * 3600 * 24));
      return Math.max(0, diffDays + 1);
    }
  }

  return 0;
}

/**
 * Calculates Overdue Days according to Section 4 rules.
 *
 * Formula:
 * Overdue Days = Current Date - Expected Return Date
 * The Expected Return Date itself MUST NOT be counted.
 *
 * Example:
 * Expected Return Date: 24 October 2026
 * Current Date: 25 October 2026
 * Overdue Days: 1
 */
export function calculateOverdueDays(expectedReturnDate: string, referenceDateStr?: string): number {
  if (!expectedReturnDate) return 0;
  const expIso = parseDateToISO(expectedReturnDate);
  if (!expIso) return 0;
  const todayIso = referenceDateStr || new Date().toISOString().split('T')[0];

  if (todayIso <= expIso) {
    return 0;
  }

  const dExp = new Date(expIso + 'T00:00:00Z');
  const dToday = new Date(todayIso + 'T00:00:00Z');
  const diffMs = dToday.getTime() - dExp.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 3600 * 24)));
}

/**
 * Retrieves individual unclosed Overdue leave transactions for the Dashboard table.
 *
 * Section 5.1 Rules:
 * Display ONLY individual Leave Transactions satisfying ALL the following conditions:
 * - Leave Closure has not been completed.
 * - Return Closure has not been completed.
 * - The individual Leave Transaction has an Overdue status (expectedReturnDate < todayStr).
 *
 * Excludes: Scheduled, Active, or Closed transactions.
 * Operates at individual transaction level.
 */
export function getUnclosedOverdueTransactions(
  leaveRecords: LeaveRecord[] = [],
  closures: LeaveClosure[] = [],
  employees: Employee[] = [],
  referenceDateStr?: string
): { record: LeaveRecord; overdueDays: number }[] {
  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const empMap = new Map<string, Employee>();
  (employees || []).forEach((e) => empMap.set(e.employeeId, e));

  const result: { record: LeaveRecord; overdueDays: number }[] = [];

  (leaveRecords || []).forEach((r) => {
    if (!r) return;
    const st = (r.status || '').trim();
    if (st === 'Cancelled' || st === 'Rejected' || st === 'Returned' || st === 'Closed' || st === 'Deleted') {
      return;
    }

    // Check if a Leave Closure record exists for this leave transaction
    const hasClosure = (closures || []).some(
      (c) => c && (c.leaveId === r.leaveId || (c as any).recordId === r.leaveId)
    );
    if (hasClosure) return;

    // Check if employee is inactive
    const emp = empMap.get(r.employeeId);
    if (emp && !isEmployeeActive(emp)) {
      return;
    }

    const expIso = parseDateToISO(r.expectedReturnDate) || getRecordActualLeaveEndDate(r);
    if (!expIso || todayStr <= expIso) {
      return; // Scheduled or Active leave - NOT overdue
    }

    const ovDays = calculateOverdueDays(r.expectedReturnDate || expIso, todayStr);

    result.push({
      record: r,
      overdueDays: ovDays,
    });
  });

  // Sort descending by overdue days / start date
  result.sort((a, b) => {
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    return (b.record.leaveStartDate || '').localeCompare(a.record.leaveStartDate || '');
  });

  return result;
}

export interface DashboardSummaryCounts {
  activeStaff: number;
  onDuty: number;
  onLeave: number;
  overdue: number;
}

/**
 * Calculates authoritative Dashboard Summary Card counts according to Section 6.
 *
 * Formula:
 * Active Staff = On Duty + On Leave + Overdue
 *
 * Rules:
 * - Counts each unique active employee exactly ONCE using Employee ID.
 * - Inactive employees excluded.
 * - Categorizes each employee into On Duty, On Leave, or Overdue.
 */
export function calculateDashboardSummaryCounts(
  employees: Employee[] = [],
  leaveRecords: LeaveRecord[] = [],
  closures: LeaveClosure[] = [],
  referenceDateStr?: string
): DashboardSummaryCounts {
  const todayStr = referenceDateStr || new Date().toISOString().split('T')[0];
  const activeEmps = (employees || []).filter(isEmployeeActive);

  let onDuty = 0;
  let onLeave = 0;
  let overdue = 0;

  activeEmps.forEach((emp) => {
    const cat = getAuthoritativeEmployeeCategory(emp, leaveRecords, closures, todayStr);
    if (cat === 'On Duty') onDuty++;
    else if (cat === 'On Leave') onLeave++;
    else if (cat === 'Overdue') overdue++;
  });

  const activeStaff = onDuty + onLeave + overdue;

  return {
    activeStaff,
    onDuty,
    onLeave,
    overdue,
  };
}
