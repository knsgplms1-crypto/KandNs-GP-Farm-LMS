import React from 'react';
import { LeaveType, LeaveBalance, SelectedLeaveTypeAllocation, LeaveExtension } from '../types';
import { getMonthTokenDisplayName } from '../utils/monthlyOffUtils';

export interface LeaveBreakdownRow {
  leaveTypeId: string;
  leaveTypeName: string;
  assignedDays: number;
  extendedDays: number;
  totalDays: number;
  availableBalance: number | 'Unlimited' | string;
  consumedEntitlements?: string[];
}

export interface LeaveBreakdownTableProps {
  selectedLeaveTypes?: SelectedLeaveTypeAllocation[];
  extensions?: LeaveExtension[] | any[];
  leaveTypes?: LeaveType[];
  employeeBalances?: LeaveBalance[] | { [ltId: string]: LeaveBalance };
}

export function computeLeaveBreakdownRows(
  selectedLeaveTypes: SelectedLeaveTypeAllocation[] = [],
  extensions: any[] = [],
  leaveTypes: LeaveType[] = [],
  employeeBalances: LeaveBalance[] | { [ltId: string]: LeaveBalance } = []
): LeaveBreakdownRow[] {
  const map: Record<string, { leaveTypeId: string; leaveTypeName: string; assignedDays: number; extendedDays: number; consumedEntitlements?: string[] }> = {};

  // 1. Process original assigned leave types
  if (selectedLeaveTypes && Array.isArray(selectedLeaveTypes)) {
    for (const slt of selectedLeaveTypes) {
      if (slt.days > 0) {
        map[slt.leaveTypeId] = {
          leaveTypeId: slt.leaveTypeId,
          leaveTypeName: slt.leaveTypeName || slt.leaveTypeId,
          assignedDays: slt.days,
          extendedDays: 0,
          consumedEntitlements: Array.isArray(slt.consumedEntitlements) ? slt.consumedEntitlements : undefined,
        };
      }
    }
  }

  // 2. Process all extension records
  if (extensions && Array.isArray(extensions)) {
    for (const ext of extensions) {
      const list = ext.extensionLeaveTypes || ext.selectedLeaveTypes || [];
      if (Array.isArray(list)) {
        for (const elt of list) {
          if (elt.days > 0) {
            const existing = map[elt.leaveTypeId];
            if (existing) {
              existing.extendedDays += elt.days;
              if (Array.isArray(elt.consumedEntitlements) && elt.consumedEntitlements.length > 0) {
                existing.consumedEntitlements = [
                  ...(existing.consumedEntitlements || []),
                  ...elt.consumedEntitlements,
                ];
              }
            } else {
              map[elt.leaveTypeId] = {
                leaveTypeId: elt.leaveTypeId,
                leaveTypeName: elt.leaveTypeName || elt.leaveTypeId,
                assignedDays: 0,
                extendedDays: elt.days,
                consumedEntitlements: Array.isArray(elt.consumedEntitlements) ? elt.consumedEntitlements : undefined,
              };
            }
          }
        }
      }
    }
  }

  // 3. Map to final LeaveBreakdownRow array with balance lookup
  const rows: LeaveBreakdownRow[] = Object.values(map).map((item) => {
    const ltConfig = leaveTypes.find((l) => l.leaveTypeId === item.leaveTypeId);
    let balObj: LeaveBalance | undefined;

    if (Array.isArray(employeeBalances)) {
      balObj = employeeBalances.find((b) => b.leaveTypeId === item.leaveTypeId);
    } else if (employeeBalances && typeof employeeBalances === 'object') {
      balObj = employeeBalances[item.leaveTypeId];
    }

    const isUnlimited = ltConfig?.quotaType === 'Unlimited' || (balObj && balObj.totalQuota >= 999999);
    const availableBalance = isUnlimited
      ? 'Unlimited'
      : balObj
      ? balObj.remaining
      : 0;

    return {
      leaveTypeId: item.leaveTypeId,
      leaveTypeName: item.leaveTypeName,
      assignedDays: item.assignedDays,
      extendedDays: item.extendedDays,
      totalDays: item.assignedDays + item.extendedDays,
      availableBalance,
      consumedEntitlements: item.consumedEntitlements,
    };
  });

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
    return <div className="text-xs text-slate-400 italic py-1">No leave type allocations recorded.</div>;
  }

  return (
    <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white shadow-2xs">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
          <tr>
            <th className="px-3 py-2 font-bold">Leave Type</th>
            <th className="px-3 py-2 text-right font-bold">Assigned Leave</th>
            <th className="px-3 py-2 text-right font-bold text-amber-700">Extended Leave</th>
            <th className="px-3 py-2 text-right font-bold text-blue-700">Total Leave</th>
            <th className="px-3 py-2 text-right font-bold text-emerald-700">Available Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 font-sans">
          {rows.map((row) => (
            <tr key={row.leaveTypeId} className="hover:bg-slate-50/80 transition">
              <td className="px-3 py-2">
                <span className="font-semibold text-slate-900 block">{row.leaveTypeName}</span>
                {row.consumedEntitlements && row.consumedEntitlements.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {row.consumedEntitlements.map((tok) => (
                      <span
                        key={tok}
                        className="inline-block px-1.5 py-0.2 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200"
                      >
                        {getMonthTokenDisplayName(tok)}
                      </span>
                    ))}
                  </div>
                )}
              </td>
              <td className="px-3 py-2 text-right font-mono font-medium text-slate-700">{row.assignedDays}d</td>
              <td className="px-3 py-2 text-right font-mono font-bold text-amber-700">
                {row.extendedDays > 0 ? `+${row.extendedDays}d` : '0d'}
              </td>
              <td className="px-3 py-2 text-right font-mono font-bold text-blue-700">{row.totalDays}d</td>
              <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                {typeof row.availableBalance === 'number' ? `${row.availableBalance}d` : row.availableBalance}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
