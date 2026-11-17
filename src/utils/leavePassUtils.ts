import {
  CombinedLeaveTransaction,
  LeaveBalance,
  LeaveClosure,
  LeaveRecord,
  LeaveType,
} from '../types';
import { parseDateToISO } from './dateUtils';

export type CoreLeaveBalanceCode = 'AL' | 'CL' | 'SL';

export interface LeavePassBalanceColumn {
  code: CoreLeaveBalanceCode;
  leaveTypeId?: string;
  leaveTypeName: string;
  opening: number | 'Unlimited';
  assigned: number;
  closing: number | 'Unlimited';
}

/**
 * Strictly retrieves the actual return date from the employee's most recent previous
 * LeaveClosure record.
 * - Never falls back to Leave Start Date, Leave End Date, Expected Return Date, or
 *   unrelated Leave Transaction dates.
 * - Returns '' (blank) when the employee has never had a previous LeaveClosure.
 */
export function getLatestClosureReturnDate(
  employeeId: string,
  closures: LeaveClosure[]
): string {
  const normEmpId = String(employeeId || '').trim().toLowerCase();
  if (!normEmpId || !Array.isArray(closures) || closures.length === 0) {
    return '';
  }

  const validClosures = closures.filter((c) => {
    if (!c) return false;
    const cEmpId = String(c.employeeId || '').trim().toLowerCase();
    if (cEmpId !== normEmpId) return false;
    return typeof c.actualReturnDate === 'string' && c.actualReturnDate.trim().length > 0;
  });

  if (validClosures.length === 0) {
    return '';
  }

  const sorted = [...validClosures].sort((a, b) => {
    const retIsoA = parseDateToISO(a.actualReturnDate) || String(a.actualReturnDate || '').trim();
    const retIsoB = parseDateToISO(b.actualReturnDate) || String(b.actualReturnDate || '').trim();
    if (retIsoA !== retIsoB) {
      return retIsoB.localeCompare(retIsoA);
    }

    const clsIsoA = parseDateToISO(a.closureDate) || String(a.closureDate || '').trim();
    const clsIsoB = parseDateToISO(b.closureDate) || String(b.closureDate || '').trim();
    if (clsIsoA !== clsIsoB) {
      return clsIsoB.localeCompare(clsIsoA);
    }

    return String(b.returnId || '').localeCompare(String(a.returnId || ''));
  });

  const latest = sorted[0];
  return parseDateToISO(latest.actualReturnDate) || String(latest.actualReturnDate || '').trim();
}

export function resolveCoreQuotaLeaveTypes(leaveTypes: LeaveType[]): {
  alType?: LeaveType;
  clType?: LeaveType;
  slType?: LeaveType;
} {
  const alType = leaveTypes.find(
    (lt) =>
      (lt.leaveCode || '').toUpperCase() === 'AL' ||
      (lt.leaveTypeName || '').toLowerCase().includes('annual') ||
      lt.leaveTypeId === 'LT-001'
  );
  const clType = leaveTypes.find(
    (lt) =>
      (lt.leaveCode || '').toUpperCase() === 'CL' ||
      (lt.leaveTypeName || '').toLowerCase().includes('casual') ||
      lt.leaveTypeId === 'LT-002'
  );
  const slType = leaveTypes.find(
    (lt) =>
      (lt.leaveCode || '').toUpperCase() === 'SL' ||
      (lt.leaveTypeName || '').toLowerCase().includes('sick') ||
      lt.leaveTypeId === 'LT-003'
  );

  return { alType, clType, slType };
}

/**
 * Computes AL, CL, SL Opening, Assigned, Closing columns for Step 6 Balance Details.
 * Uses the authoritative pre-transaction remaining balance without double-deduction.
 */
export function buildLeavePassBalanceDetails(params: {
  leaveTypes: LeaveType[];
  allocatedDays: Record<string, number>;
  getRemainingBalance: (lt?: LeaveType) => number;
}): LeavePassBalanceColumn[] {
  const { leaveTypes, allocatedDays, getRemainingBalance } = params;
  const { alType, clType, slType } = resolveCoreQuotaLeaveTypes(leaveTypes);

  const specs: Array<{ code: CoreLeaveBalanceCode; lt?: LeaveType; fallbackName: string }> = [
    { code: 'AL', lt: alType, fallbackName: 'Annual Leave' },
    { code: 'CL', lt: clType, fallbackName: 'Casual Leave' },
    { code: 'SL', lt: slType, fallbackName: 'Sick Leave' },
  ];

  return specs.map(({ code, lt, fallbackName }) => {
    const isUnlimited = lt?.quotaType === 'Unlimited';
    const assigned = lt ? Math.max(0, Number(allocatedDays[lt.leaveTypeId] || 0)) : 0;

    if (isUnlimited) {
      return {
        code,
        leaveTypeId: lt?.leaveTypeId,
        leaveTypeName: lt?.leaveTypeName || fallbackName,
        opening: 'Unlimited',
        assigned,
        closing: 'Unlimited',
      };
    }

    const opening = lt ? Math.max(0, Number(getRemainingBalance(lt) || 0)) : 0;
    const closing = Math.max(0, opening - assigned);

    return {
      code,
      leaveTypeId: lt?.leaveTypeId,
      leaveTypeName: lt?.leaveTypeName || fallbackName,
      opening,
      assigned,
      closing,
    };
  });
}

/**
 * Reconstructs AL, CL, SL Opening, Assigned, Closing columns when reopening a saved
 * LeaveRecord or CombinedLeaveTransaction.
 */
export function buildSavedRecordBalanceDetails(params: {
  record: LeaveRecord | CombinedLeaveTransaction;
  leaveTypes: LeaveType[];
  employeeBalances: Record<string, LeaveBalance>;
}): LeavePassBalanceColumn[] {
  const { record, leaveTypes, employeeBalances } = params;
  const { alType, clType, slType } = resolveCoreQuotaLeaveTypes(leaveTypes);

  const items =
    'selectedLeaveTypes' in record && Array.isArray(record.selectedLeaveTypes)
      ? record.selectedLeaveTypes
      : 'leaveTypes' in record && Array.isArray(record.leaveTypes)
      ? record.leaveTypes
      : [];

  const specs: Array<{
    code: CoreLeaveBalanceCode;
    lt?: LeaveType;
    defaultId: string;
    fallbackName: string;
    nameNeedle: string;
  }> = [
    { code: 'AL', lt: alType, defaultId: 'LT-001', fallbackName: 'Annual Leave', nameNeedle: 'annual' },
    { code: 'CL', lt: clType, defaultId: 'LT-002', fallbackName: 'Casual Leave', nameNeedle: 'casual' },
    { code: 'SL', lt: slType, defaultId: 'LT-003', fallbackName: 'Sick Leave', nameNeedle: 'sick' },
  ];

  return specs.map(({ code, lt, defaultId, fallbackName, nameNeedle }) => {
    const targetId = lt?.leaveTypeId || defaultId;
    const matched = items.find(
      (item) =>
        item.leaveTypeId === targetId ||
        item.leaveTypeId === defaultId ||
        (item.leaveTypeName || '').toLowerCase().includes(nameNeedle)
    );

    const isUnlimited =
      lt?.quotaType === 'Unlimited' ||
      matched?.previousBalance === 'Unlimited' ||
      matched?.remainingBalance === 'Unlimited';

    const assigned = matched ? Math.max(0, Number(matched.days ?? matched.deductedDays ?? 0)) : 0;

    if (isUnlimited) {
      return {
        code,
        leaveTypeId: targetId,
        leaveTypeName: lt?.leaveTypeName || matched?.leaveTypeName || fallbackName,
        opening: 'Unlimited',
        assigned,
        closing: 'Unlimited',
      };
    }

    if (matched && typeof matched.previousBalance === 'number') {
      const opening = Math.max(0, matched.previousBalance);
      const closing =
        typeof matched.remainingBalance === 'number'
          ? Math.max(0, matched.remainingBalance)
          : Math.max(0, opening - assigned);
      return {
        code,
        leaveTypeId: targetId,
        leaveTypeName: lt?.leaveTypeName || matched.leaveTypeName || fallbackName,
        opening,
        assigned,
        closing,
      };
    }

    const bal = employeeBalances[targetId] || employeeBalances[defaultId];
    const currentRem = bal ? Math.max(0, Number(bal.remaining ?? 0)) : 0;
    const opening = assigned > 0 ? currentRem + assigned : currentRem;
    const closing = Math.max(0, opening - assigned);

    return {
      code,
      leaveTypeId: targetId,
      leaveTypeName: lt?.leaveTypeName || matched?.leaveTypeName || fallbackName,
      opening,
      assigned,
      closing,
    };
  });
}

export function prepareLeavePassTransactionFields(
  bookNo?: string,
  serialNo?: string
): { bookNo?: string; serialNo?: string } {
  const cleanBookNo = typeof bookNo === 'string' ? bookNo.trim() : '';
  const cleanSerialNo = typeof serialNo === 'string' ? serialNo.trim() : '';

  return {
    bookNo: cleanBookNo ? cleanBookNo : undefined,
    serialNo: cleanSerialNo ? cleanSerialNo : undefined,
  };
}

/**
 * Resolves the prior Last Return Date when reopening a saved LeaveRecord or CombinedLeaveTransaction.
 * Prefers the stored returnFromLastLeaveDate; otherwise inspects prior LeaveClosure records
 * strictly excluding this leaveId and closures after this leaveStartDate. Returns '' if none.
 */
export function getLastReturnDateForSavedRecord(
  record: LeaveRecord | CombinedLeaveTransaction,
  closures: LeaveClosure[]
): string {
  const stored = (record as any).returnFromLastLeaveDate;
  if (typeof stored === 'string' && stored.trim().length > 0) {
    return parseDateToISO(stored) || stored.trim();
  }

  const startIso = parseDateToISO(record.leaveStartDate) || record.leaveStartDate || '';
  const priorClosures = (closures || []).filter((c) => {
    if (!c || c.leaveId === record.leaveId) return false;
    const retIso = parseDateToISO(c.actualReturnDate);
    if (!retIso) return false;
    if (startIso && retIso > startIso) return false;
    return true;
  });

  return getLatestClosureReturnDate(record.employeeId, priorClosures);
}

export function buildSavedRecordBreakdownGroup(
  record: LeaveRecord | CombinedLeaveTransaction,
  leaveTypes: LeaveType[]
): {
  cardLeaves: { totalDays: number; items: Array<{ key: string; label: string }> };
  monthlyOff: { totalDays: number; items: Array<{ key: string; label: string }> };
  gazetted: { totalDays: number; items: Array<{ key: string; label: string }> };
  islamic: { totalDays: number; items: Array<{ key: string; label: string; isCarriedForward?: boolean }> };
} {
  const items =
    'selectedLeaveTypes' in record && Array.isArray(record.selectedLeaveTypes)
      ? record.selectedLeaveTypes
      : 'leaveTypes' in record && Array.isArray(record.leaveTypes)
      ? record.leaveTypes
      : [];

  const cardItems: Array<{ key: string; label: string }> = [];
  let cardTotal = 0;

  const moItems: Array<{ key: string; label: string }> = [];
  let moTotal = 0;

  const gazItems: Array<{ key: string; label: string }> = [];
  let gazTotal = 0;

  const islItems: Array<{ key: string; label: string; isCarriedForward?: boolean }> = [];
  let islTotal = 0;

  items.forEach((rawItem: any, idx: number) => {
    const days = Number(rawItem?.days ?? rawItem?.deductedDays ?? 0);
    if (days <= 0) return;

    const ltId = String(rawItem.leaveTypeId || '');
    const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
    const category = rawItem.category || lt?.category || '';
    const name = rawItem.leaveTypeName || lt?.leaveTypeName || ltId;

    if (ltId === 'LT-MO' || ltId.startsWith('LT-MO') || category === 'Monthly Off') {
      moTotal += days;
      if (Array.isArray(rawItem.consumedEntitlements) && rawItem.consumedEntitlements.length > 0) {
        const counts: Record<string, number> = {};
        rawItem.consumedEntitlements.forEach((tok: string) => {
          counts[tok] = (counts[tok] || 0) + 1;
        });
        Object.entries(counts).forEach(([tok, count]) => {
          moItems.push({ key: `${tok}-${idx}`, label: `${tok} (${count}d)` });
        });
      } else {
        moItems.push({ key: `${ltId}-${idx}`, label: `${name} (${days}d)` });
      }
      return;
    }

    if (
      category === 'Gazetted Leaves' ||
      ltId.startsWith('LT-GZ') ||
      ltId.startsWith('GZ-')
    ) {
      gazTotal += days;
      gazItems.push({
        key: `${ltId}-${idx}`,
        label: `${name}${rawItem.eventDate ? ` (${rawItem.eventDate})` : ` (${days}d)`}`,
      });
      return;
    }

    if (
      category === 'Islamic Holidays' ||
      category === 'Eid Leaves' ||
      ltId.includes('ISL') ||
      ltId.includes('EID')
    ) {
      islTotal += days;
      islItems.push({
        key: `${ltId}-${idx}`,
        isCarriedForward: Boolean(rawItem.isCarriedForward),
        label: `${name}: +${days}d`,
      });
      return;
    }

    cardTotal += days;
    cardItems.push({
      key: `${ltId}-${idx}`,
      label: `${name}: +${days}d`,
    });
  });

  return {
    cardLeaves: { totalDays: cardTotal, items: cardItems },
    monthlyOff: { totalDays: moTotal, items: moItems },
    gazetted: { totalDays: gazTotal, items: gazItems },
    islamic: { totalDays: islTotal, items: islItems },
  };
}

