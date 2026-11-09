import React from 'react';
import { LeaveType, LeaveBalance, SelectedLeaveTypeAllocation, LeaveExtension } from '../types';
import { getMonthTokenDisplayName, getMonthlyOffDisplayName, isMonthlyOffLeaveType } from '../utils/monthlyOffUtils';

export interface LeaveBreakdownRow {
  leaveTypeId: string;
  leaveTypeName: string;
  assignedDays: number;
  openingBalance: number | 'Unlimited' | string;
  closingBalance: number | 'Unlimited' | string;
  currentAvailableBalance: number | 'Unlimited' | string;
  consumedEntitlements?: string[];
  category?: string;
  financialYearId?: string;
  monthYearLabel?: string;
  eventName?: string;
  eventDate?: string;
  hijriDate?: string;
  gregorianDate?: string;
  isCarriedForward?: boolean;
  sourceFinancialYearId?: string;
}

export interface LeaveBreakdownTableProps {
  selectedLeaveTypes?: SelectedLeaveTypeAllocation[];
  extensions?: LeaveExtension[] | any[];
  leaveTypes?: LeaveType[];
  employeeBalances?: LeaveBalance[] | { [ltId: string]: LeaveBalance };
}

export function computeLeaveBreakdownRows(
  selectedLeaveTypes: SelectedLeaveTypeAllocation[] = [],
  _extensions: any[] = [],
  leaveTypes: LeaveType[] = [],
  employeeBalances: LeaveBalance[] | { [ltId: string]: LeaveBalance } = []
): LeaveBreakdownRow[] {
  const rows: LeaveBreakdownRow[] = [];

  if (!selectedLeaveTypes || !Array.isArray(selectedLeaveTypes)) {
    return rows;
  }

  for (const slt of selectedLeaveTypes) {
    if (!slt || slt.days <= 0) continue;

    const ltConfig = leaveTypes.find((l) => l.leaveTypeId === slt.leaveTypeId);
    let balObj: LeaveBalance | undefined;

    if (Array.isArray(employeeBalances)) {
      balObj = employeeBalances.find((b) => b.leaveTypeId === slt.leaveTypeId);
    } else if (employeeBalances && typeof employeeBalances === 'object') {
      balObj = employeeBalances[slt.leaveTypeId];
    }

    const isUnlimited =
      ltConfig?.quotaType === 'Unlimited' ||
      (balObj && balObj.totalQuota >= 999999) ||
      slt.previousBalance === 'Unlimited' ||
      slt.remainingBalance === 'Unlimited';

    // Current live available balance
    const currentAvailableBalance: number | 'Unlimited' | string = isUnlimited
      ? 'Unlimited'
      : balObj
      ? balObj.remaining
      : '—';

    // Opening Balance (Prior to this leave deduction)
    let openingBalance: number | 'Unlimited' | string;
    if (isUnlimited) {
      openingBalance = 'Unlimited';
    } else if (
      slt.previousBalance !== undefined &&
      slt.previousBalance !== null &&
      slt.previousBalance !== '—' &&
      !isNaN(Number(slt.previousBalance))
    ) {
      openingBalance = Number(slt.previousBalance);
    } else if (balObj !== undefined) {
      // Reconstruct Opening Balance from live remaining + assigned days
      openingBalance = balObj.remaining + slt.days;
    } else {
      openingBalance = '—';
    }

    // Closing Balance (Authoritative balance remaining immediately following this deduction)
    let closingBalance: number | 'Unlimited' | string;
    if (isUnlimited) {
      closingBalance = 'Unlimited';
    } else if (
      slt.remainingBalance !== undefined &&
      slt.remainingBalance !== null &&
      slt.remainingBalance !== '—' &&
      !isNaN(Number(slt.remainingBalance))
    ) {
      closingBalance = Number(slt.remainingBalance);
    } else if (typeof openingBalance === 'number') {
      closingBalance = Math.max(0, openingBalance - slt.days);
    } else if (balObj !== undefined) {
      closingBalance = balObj.remaining;
    } else {
      closingBalance = '—';
    }

    const resolvedName = isMonthlyOffLeaveType(slt) || slt.leaveTypeId?.startsWith('LT-MO')
      ? getMonthlyOffDisplayName(slt)
      : (slt.leaveTypeName || ltConfig?.leaveTypeName || slt.leaveTypeId);

    rows.push({
      leaveTypeId: slt.leaveTypeId,
      leaveTypeName: resolvedName,
      assignedDays: slt.days,
      openingBalance,
      closingBalance,
      currentAvailableBalance,
      consumedEntitlements: Array.isArray(slt.consumedEntitlements) ? slt.consumedEntitlements : undefined,
      category: slt.category || (ltConfig ? ltConfig.category : undefined),
      financialYearId: slt.financialYearId,
      monthYearLabel: slt.monthYearLabel,
      eventName: slt.eventName,
      eventDate: slt.eventDate,
      hijriDate: slt.hijriDate,
      gregorianDate: slt.gregorianDate,
      isCarriedForward: slt.isCarriedForward,
      sourceFinancialYearId: slt.sourceFinancialYearId,
    });
  }

  return rows;
}

export const LeaveBreakdownTable: React.FC<LeaveBreakdownTableProps> = ({
  selectedLeaveTypes = [],
  extensions = [],
  leaveTypes = [],
  employeeBalances = [],
}) => {
  const rows = computeLeaveBreakdownRows(selectedLeaveTypes, extensions, leaveTypes, employeeBalances);

  if (rows.length === 0) {
    return <div className="text-xs text-slate-400 italic py-2">No leave type allocations recorded.</div>;
  }

  const totalAssignedDays = rows.reduce((acc, r) => acc + r.assignedDays, 0);

  return (
    <div className="overflow-x-auto border border-slate-200 rounded-2xl bg-white shadow-2xs">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
          <tr>
            <th className="px-3.5 py-2.5 font-bold">Leave Type & Details</th>
            <th className="px-3.5 py-2.5 text-right font-bold text-slate-700">Opening Balance</th>
            <th className="px-3.5 py-2.5 text-right font-bold text-blue-700">Assigned Days</th>
            <th className="px-3.5 py-2.5 text-right font-bold text-emerald-700">Closing Balance</th>
            <th className="px-3.5 py-2.5 text-right font-bold text-slate-500">Current Live Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 font-sans">
          {rows.map((row, idx) => (
            <tr key={`${row.leaveTypeId}-${idx}`} className="hover:bg-slate-50/80 transition">
              <td className="px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-slate-900">{row.leaveTypeName}</span>
                  {row.financialYearId && (
                    <span className="text-[9px] font-mono font-bold bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded border border-slate-200">
                      {row.financialYearId}
                    </span>
                  )}
                  {row.isCarriedForward && (
                    <span className="text-[9px] font-bold bg-amber-50 text-amber-700 px-1.5 py-0.2 rounded border border-amber-200 uppercase tracking-wider">
                      CF from {row.sourceFinancialYearId || 'Prev FY'}
                    </span>
                  )}
                </div>

                {/* Specific component details */}
                {row.monthYearLabel && (
                  <span className="text-[11px] font-medium text-blue-700 block mt-0.5">
                    {row.monthYearLabel}
                  </span>
                )}
                {row.eventDate && (
                  <span className="text-[10px] text-indigo-700 font-mono block mt-0.5">
                    Event Date: {row.eventDate}
                  </span>
                )}
                {/* Islamic Holiday Component Details */}
                {(row.category === 'Islamic Holidays' || row.leaveTypeId?.includes('ISL') || row.leaveTypeName?.toLowerCase().includes('muharram') || row.leaveTypeName?.toLowerCase().includes('rabi') || row.leaveTypeName?.toLowerCase().includes('eid')) ? (
                  <div className="text-[10px] text-purple-700 mt-0.5 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {row.hijriDate && (
                        <span className="font-semibold text-purple-900 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">
                          {row.hijriDate}
                        </span>
                      )}
                      {row.gregorianDate && (
                        <span className="font-mono text-slate-700 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                          English Date: {row.gregorianDate}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    {(row.hijriDate || row.gregorianDate) && (
                      <div className="text-[10px] text-purple-700 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        {row.hijriDate && <span className="font-semibold">{row.hijriDate}</span>}
                        {row.gregorianDate && (
                          <span className="font-mono text-purple-900 bg-purple-50 px-1.5 py-0.2 rounded border border-purple-200">
                            {row.gregorianDate}
                          </span>
                        )}
                      </div>
                    )}

                    {row.consumedEntitlements && row.consumedEntitlements.length > 0 && !row.monthYearLabel && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {row.consumedEntitlements.map((tok) => (
                          <span
                            key={tok}
                            className="inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200 font-mono"
                          >
                            {getMonthTokenDisplayName(tok)}
                          </span>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </td>

              {/* Opening Balance */}
              <td className="px-3.5 py-2.5 text-right font-mono font-medium text-slate-700">
                {typeof row.openingBalance === 'number'
                  ? `${row.openingBalance}d`
                  : row.openingBalance}
              </td>

              {/* Assigned Days */}
              <td className="px-3.5 py-2.5 text-right font-mono font-bold text-blue-700">
                {row.assignedDays}d
              </td>

              {/* Closing Balance */}
              <td className="px-3.5 py-2.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                {typeof row.closingBalance === 'number'
                  ? `${row.closingBalance}d`
                  : row.closingBalance}
              </td>

              {/* Current Live Balance */}
              <td className="px-3.5 py-2.5 text-right font-mono text-slate-500">
                {typeof row.currentAvailableBalance === 'number'
                  ? `${row.currentAvailableBalance}d`
                  : row.currentAvailableBalance}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-slate-50/80 border-t border-slate-200 text-xs font-bold text-slate-800">
          <tr>
            <td className="px-3.5 py-2 text-slate-600">Total Assigned</td>
            <td className="px-3.5 py-2 text-right">—</td>
            <td className="px-3.5 py-2 text-right font-mono text-blue-700 text-sm">
              {totalAssignedDays} Days
            </td>
            <td className="px-3.5 py-2 text-right">—</td>
            <td className="px-3.5 py-2 text-right">—</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
};
