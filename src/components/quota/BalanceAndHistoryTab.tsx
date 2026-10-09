import React, { useState, useMemo } from 'react';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  LeaveRecord,
  Farm,
} from '../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import {
  Search,
  Calendar,
  Layers,
  Building2,
  RefreshCw,
  Coins,
  CheckCircle2,
  Clock,
  Filter,
  RotateCcw,
} from 'lucide-react';
import { ResetQuotaModal } from './ResetQuotaModal';

interface BalanceAndHistoryTabProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  leaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
  onRefreshData?: () => void;
  userName?: string;
}

export const BalanceAndHistoryTab: React.FC<BalanceAndHistoryTabProps> = ({
  employees,
  farms,
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  quotaSetups,
  leaveRecords,
  isPM,
  userFarmId,
  onRefreshData,
  userName = 'Production Manager',
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFarm, setSelectedFarm] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [selectedLtId, setSelectedLtId] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Configured' | 'Pending'>('ALL');
  const [resetEmployee, setResetEmployee] = useState<Employee | null>(null);

  // Active employees for this scope
  const activeEmployees = useMemo(() => {
    return employees.filter((e) => {
      if ((e.employmentStatus as string) === 'Inactive') return false;
      if (!isPM && userFarmId && e.farm !== userFarmId) return false;
      if (selectedFarm !== 'ALL' && e.farm !== selectedFarm) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = e.employeeName.toLowerCase().includes(q);
        const matchId = e.employeeId.toLowerCase().includes(q);
        const matchDesig = (e.designation || '').toLowerCase().includes(q);
        if (!matchName && !matchId && !matchDesig) return false;
      }
      return true;
    });
  }, [employees, isPM, userFarmId, selectedFarm, searchQuery]);

  // Setups map for quick status lookup
  const setupsMap = useMemo(() => {
    const map = new Map<string, EmployeeQuotaSetup>();
    quotaSetups.forEach((s) => {
      if (s.financialYearId === selectedFYId && s.isCompleted) {
        map.set(s.employeeId, s);
      }
    });
    return map;
  }, [quotaSetups, selectedFYId]);

  // Quotas for selected FY map: employeeId -> EmployeeQuota[]
  const empQuotasMap = useMemo(() => {
    const map = new Map<string, EmployeeQuota[]>();
    quotas.forEach((q) => {
      if (q.financialYearId === selectedFYId) {
        const list = map.get(q.employeeId) || [];
        list.push(q);
        map.set(q.employeeId, list);
      }
    });
    return map;
  }, [quotas, selectedFYId]);

  // Flatten table rows: For each active employee, show their leave types
  const balanceRows = useMemo(() => {
    const rows: {
      employeeId: string;
      employeeName: string;
      farm: string;
      designation: string;
      leaveTypeId: string;
      leaveTypeName: string;
      category: string;
      quotaType: string;
      openingCarryForward: number;
      assignedEntitled: number;
      used: number;
      availableBalance: number | 'Unlimited';
      isConfigured: boolean;
    }[] = [];

    activeEmployees.forEach((emp) => {
      const hasSetup = setupsMap.has(emp.employeeId);
      const empQuotasList = empQuotasMap.get(emp.employeeId) || [];

      if (statusFilter === 'Configured' && !hasSetup) return;
      if (statusFilter === 'Pending' && hasSetup) return;

      if (!hasSetup && empQuotasList.length === 0) {
        // Employee has not been configured in Employee Quota Setup
        // Show row showing Pending / Not Configured as required by Part 13!
        rows.push({
          employeeId: emp.employeeId,
          employeeName: emp.employeeName,
          farm: emp.farm,
          designation: emp.designation,
          leaveTypeId: '-',
          leaveTypeName: 'All Leave Types',
          category: '-',
          quotaType: 'Standard',
          openingCarryForward: 0,
          assignedEntitled: 0,
          used: 0,
          availableBalance: 0,
          isConfigured: false,
        });
        return;
      }

      // Display configured leave types
      leaveTypes
        .filter((lt) => lt.status === 'Active')
        .forEach((lt) => {
          if (lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID && selectedLtId !== MONTHLY_OFF_LEAVE_TYPE_ID) {
            // Skip legacy summary LT-MO container so individual monthly types are cleanly displayed
            return;
          }
          if (selectedLtId !== 'ALL' && lt.leaveTypeId !== selectedLtId) return;

          const q = empQuotasList.find((item) => item.leaveTypeId === lt.leaveTypeId);
          const isUnlimited = lt.quotaType === 'Unlimited';

          const openingCarryForward = q?.carryForward || 0;
          const assignedEntitled = isUnlimited ? 0 : (q?.revisedQuota ?? q?.originalQuota ?? 0);
          const used = q?.used || 0;
          const availableBalance = isUnlimited ? 'Unlimited' : (q?.remaining ?? Math.max(0, assignedEntitled + openingCarryForward - used));

          // Only show row if it was configured or if filtering for a specific type
          if (hasSetup || q || selectedLtId !== 'ALL') {
            rows.push({
              employeeId: emp.employeeId,
              employeeName: emp.employeeName,
              farm: emp.farm,
              designation: emp.designation,
              leaveTypeId: lt.leaveTypeId,
              leaveTypeName: lt.leaveTypeName,
              category: lt.category,
              quotaType: lt.quotaType,
              openingCarryForward,
              assignedEntitled,
              used,
              availableBalance,
              isConfigured: hasSetup || !!q,
            });
          }
        });
    });

    return rows;
  }, [activeEmployees, setupsMap, empQuotasMap, leaveTypes, selectedLtId, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Top Banner and Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-5 h-5 text-blue-600" />
              <span>Live Quota Balance Ledger</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Authoritative view of active employee entitlements, carry-forward, consumption, and real-time available balances.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">Financial Year:</label>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 cursor-pointer"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.id})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Filter Controls Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee name or ID..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
            />
          </div>

          {/* Farm Filter */}
          {isPM ? (
            <div>
              <select
                value={selectedFarm}
                onChange={(e) => setSelectedFarm(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
              >
                <option value="ALL">All Farms</option>
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              Farm: {userFarmId}
            </div>
          )}

          {/* Leave Type Filter */}
          <div>
            <select
              value={selectedLtId}
              onChange={(e) => setSelectedLtId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
            >
              <option value="ALL">All Leave Types</option>
              {leaveTypes
                .filter((l) => l.status === 'Active')
                .map((lt) => (
                  <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                    {lt.leaveTypeName} ({lt.leaveTypeId})
                  </option>
                ))}
            </select>
          </div>

          {/* Setup Status Filter */}
          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
            >
              <option value="ALL">All Setup Statuses</option>
              <option value="Configured">Configured Only</option>
              <option value="Pending">Pending Setup Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Authoritative Live Balance Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[900px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Farm & Designation</th>
                <th className="py-3 px-4">Leave Type</th>
                <th className="py-3 px-4 text-center">Carry Forward</th>
                <th className="py-3 px-4 text-center">Assigned / Entitled</th>
                <th className="py-3 px-4 text-center">Used</th>
                <th className="py-3 px-4 text-center">Available Balance</th>
                <th className="py-3 px-4 text-center">Setup Status</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {balanceRows.map((row, idx) => {
                const key = `${row.employeeId}_${row.leaveTypeId}_${idx}`;
                return (
                  <tr key={key} className="hover:bg-slate-50/80 transition">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{row.employeeName}</div>
                      <span className="font-mono text-[10px] text-slate-400">{row.employeeId}</span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800 font-semibold">{row.farm}</div>
                      <div className="text-[10px] text-slate-500">{row.designation}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{row.leaveTypeName}</div>
                      <span className="text-[10px] text-slate-400">{row.category}</span>
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-slate-600">
                      {row.isConfigured ? `${row.openingCarryForward}d` : '-'}
                    </td>
                    <td className="py-3 px-4 text-center font-bold text-slate-800">
                      {row.isConfigured
                        ? row.quotaType === 'Unlimited'
                          ? 'Unlimited'
                          : `${row.assignedEntitled}d`
                        : '-'}
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-amber-700">
                      {row.isConfigured ? `${row.used}d` : '-'}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        row.availableBalance === 'Unlimited' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800">
                            Unlimited
                          </span>
                        ) : (
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              (row.availableBalance as number) > 0
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-rose-50 text-rose-800 border border-rose-200'
                            }`}
                          >
                            {row.availableBalance} days
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Configured
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          Pending / Not Configured
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        <button
                          type="button"
                          onClick={() => {
                            const emp = employees.find((e) => e.employeeId === row.employeeId);
                            if (emp) setResetEmployee(emp);
                          }}
                          title={`Reset assigned quota for ${row.employeeName}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[10px] font-bold transition shadow-2xs cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 text-rose-600" />
                          <span>Reset</span>
                        </button>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {balanceRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No quota balance records found for the selected criteria in {selectedFYId}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Controlled Safe Reset Quota Modal */}
      {resetEmployee && (
        <ResetQuotaModal
          isOpen={!!resetEmployee}
          onClose={() => setResetEmployee(null)}
          employee={resetEmployee}
          financialYearId={selectedFYId}
          financialYears={financialYears}
          quotas={quotas}
          quotaSetups={quotaSetups}
          leaveTypes={leaveTypes}
          userName={userName}
          onSuccess={async () => {
            if (onRefreshData) {
              await onRefreshData();
            }
          }}
        />
      )}
    </div>
  );
};
