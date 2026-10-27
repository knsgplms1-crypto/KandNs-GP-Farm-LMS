import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  LeaveRecord,
} from '../../../types';
import { exportReportToExcel } from '../leaveReportUtils';
import {
  Building2,
  Download,
  RotateCcw,
  Filter,
  Users,
  Coins,
  Clock,
  UserCheck,
} from 'lucide-react';

interface FarmWiseLeaveReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  quotas: EmployeeQuota[];
  leaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
}

export const FarmWiseLeaveReport: React.FC<FarmWiseLeaveReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  quotas,
  leaveRecords,
  isPM,
  userFarmId,
}) => {
  // Filters
  const [filterFY, setFilterFY] = useState<string>('FY-2026-27');
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
  };

  // Scope farms according to user role
  const scopedFarms = useMemo(() => {
    let list = isPM ? farms : farms.filter((f) => f.farmId === userFarmId);
    if (filterFarm !== 'ALL') {
      list = list.filter((f) => f.farmId === filterFarm);
    }
    return list;
  }, [farms, isPM, userFarmId, filterFarm]);

  // Aggregate farm metrics
  const farmRows = useMemo(() => {
    return scopedFarms.map((f) => {
      // Employees in this farm (matching designation filter)
      const farmEmployees = employees.filter((e) => {
        if (e.farm !== f.farmId) return false;
        if (filterDesignation !== 'ALL' && e.designation !== filterDesignation) return false;
        return true;
      });

      const totalEmployees = farmEmployees.length;
      const onDuty = farmEmployees.filter(
        (e) => (e.dutyStatus || (e.employeeStatus as string)) === 'Present / On Duty' || (e.dutyStatus || (e.employeeStatus as string)) === 'Present/Active'
      ).length;
      const onLeave = farmEmployees.filter(
        (e) => (e.dutyStatus || (e.employeeStatus as string)) === 'On Leave' || (e.dutyStatus || (e.employeeStatus as string)) === 'Overdue'
      ).length;

      // Quotas in this farm & FY
      const farmQuotas = quotas.filter((q) => {
        if (q.farmId !== f.farmId) return false;
        if (q.financialYearId !== filterFY) return false;
        if (filterDesignation !== 'ALL' && q.designation !== filterDesignation) return false;
        if (filterLeaveType !== 'ALL' && q.leaveTypeId !== filterLeaveType) return false;
        return true;
      });

      let totalAssigned = 0;
      let totalUsed = 0;
      let totalRemaining = 0;

      farmQuotas.forEach((q) => {
        if (q.quotaType !== 'Unlimited') {
          totalAssigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
          totalRemaining += q.remaining || 0;
        }
        totalUsed += q.used || 0;
      });

      // Active leave days
      let activeDays = 0;
      leaveRecords.forEach((rec) => {
        if (rec.farmId === f.farmId && (rec.status === 'Active' || rec.status === 'Scheduled')) {
          if (filterDesignation !== 'ALL' && rec.designation !== filterDesignation) return;
          rec.selectedLeaveTypes?.forEach((slt) => {
            if (filterLeaveType !== 'ALL' && slt.leaveTypeId !== filterLeaveType) return;
            activeDays += slt.days || 0;
          });
        }
      });

      const utilRate = totalAssigned > 0 ? Math.round((totalUsed / totalAssigned) * 1000) / 10 : 0;

      return {
        farmId: f.farmId,
        farmName: f.farmName,
        farmLocation: f.farmLocation || 'GP Site',
        totalEmployees,
        onDuty,
        onLeave,
        totalAssigned,
        totalUsed,
        activeDays,
        totalRemaining,
        utilRate,
      };
    });
  }, [
    scopedFarms,
    employees,
    quotas,
    leaveRecords,
    filterFY,
    filterDesignation,
    filterLeaveType,
  ]);

  // Overall Totals
  const totals = useMemo(() => {
    let sumEmps = 0;
    let sumOnDuty = 0;
    let sumOnLeave = 0;
    let sumAssigned = 0;
    let sumUsed = 0;
    let sumActive = 0;
    let sumRemaining = 0;

    farmRows.forEach((r) => {
      sumEmps += r.totalEmployees;
      sumOnDuty += r.onDuty;
      sumOnLeave += r.onLeave;
      sumAssigned += r.totalAssigned;
      sumUsed += r.totalUsed;
      sumActive += r.activeDays;
      sumRemaining += r.totalRemaining;
    });

    const overallUtil = sumAssigned > 0 ? Math.round((sumUsed / sumAssigned) * 1000) / 10 : 0;

    return {
      farmCount: farmRows.length,
      sumEmps,
      sumOnDuty,
      sumOnLeave,
      sumAssigned,
      sumUsed,
      sumActive,
      sumRemaining,
      overallUtil,
    };
  }, [farmRows]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Farm ID', key: 'farmId', width: 14 },
      { header: 'Farm Name', key: 'farmName', width: 22 },
      { header: 'Location', key: 'farmLocation', width: 18 },
      { header: 'Total Employees', key: 'totalEmployees', width: 16, align: 'right' as const },
      { header: 'On Duty', key: 'onDuty', width: 14, align: 'right' as const },
      { header: 'On Leave', key: 'onLeave', width: 14, align: 'right' as const },
      { header: 'Assigned Quota (Days)', key: 'totalAssigned', width: 20, align: 'right' as const },
      { header: 'Used Leave (Days)', key: 'totalUsed', width: 18, align: 'right' as const },
      { header: 'Active Leave (Days)', key: 'activeDays', width: 18, align: 'right' as const },
      { header: 'Remaining Balance (Days)', key: 'totalRemaining', width: 22, align: 'right' as const },
      { header: 'Utilization Rate (%)', key: 'utilRate', width: 18, align: 'right' as const },
    ];

    const rows = farmRows.map((r) => ({
      farmId: r.farmId,
      farmName: r.farmName,
      farmLocation: r.farmLocation,
      totalEmployees: r.totalEmployees,
      onDuty: r.onDuty,
      onLeave: r.onLeave,
      totalAssigned: r.totalAssigned,
      totalUsed: r.totalUsed,
      activeDays: r.activeDays,
      totalRemaining: r.totalRemaining,
      utilRate: `${r.utilRate}%`,
    }));

    const totalsRow: Record<string, any> = {
      farmId: 'TOTAL',
      farmName: `Count: ${totals.farmCount} GP Farms`,
      farmLocation: '',
      totalEmployees: totals.sumEmps,
      onDuty: totals.sumOnDuty,
      onLeave: totals.sumOnLeave,
      totalAssigned: totals.sumAssigned,
      totalUsed: totals.sumUsed,
      activeDays: totals.sumActive,
      totalRemaining: totals.sumRemaining,
      utilRate: `${totals.overallUtil}%`,
    };

    exportReportToExcel({
      reportTitle: 'Farm-wise Leave Management Report',
      subTitle: `GP Farm comparative duty rosters, leave consumption, and quota balances for ${filterFY}`,
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Farm_Wise_Leave_Report_${filterFY}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Building2 className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">7. Farm-wise Leave Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Enterprise farm-level dashboard showing on-duty vs on-leave headcount, allocated leave pools, and total days consumed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetFilters}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            <span>Reset Filters</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl shadow-sm transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Excel</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Staff Across Farms</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.sumEmps}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Employees On Duty</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.sumOnDuty}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Employees On Leave</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.sumOnLeave}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Leave Days Taken</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{totals.sumUsed}d</span>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
          <Filter className="w-3.5 h-3.5 text-blue-600" />
          <span>Filters</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
            <select
              value={filterFY}
              onChange={(e) => setFilterFY(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
            <select
              value={filterFarm}
              disabled={!isPM}
              onChange={(e) => setFilterFarm(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-100"
            >
              {isPM && <option value="ALL">All GP Farms</option>}
              {farms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Designation</label>
            <select
              value={filterDesignation}
              onChange={(e) => setFilterDesignation(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Designations</option>
              {designations.map((d) => (
                <option key={d.designationId} value={d.designationName}>
                  {d.designationName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type</label>
            <select
              value={filterLeaveType}
              onChange={(e) => setFilterLeaveType(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Leave Types</option>
              {leaveTypes.map((lt) => (
                <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                  {lt.leaveTypeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <th className="px-3.5 py-3 whitespace-nowrap">Farm ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Location</th>
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Staff</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">On Duty</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-amber-700 font-bold">On Leave</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Assigned Quota</th>
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Used (Days)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Active (Days)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">Remaining Pool</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Utilization %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {farmRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    No farm records match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                farmRows.map((r) => (
                  <tr key={r.farmId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">{r.farmId}</td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{r.farmName}</td>
                    <td className="px-3 py-2.5 text-slate-500 text-[11px] whitespace-nowrap">{r.farmLocation}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.totalEmployees}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {r.onDuty}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                      {r.onLeave}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                      {r.totalAssigned}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.totalUsed}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-600 whitespace-nowrap">
                      {r.activeDays > 0 ? `${r.activeDays}d` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {r.totalRemaining}d
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.utilRate}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {/* TOTALS */}
            {farmRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={3}>
                    TOTAL ({totals.farmCount} GP Farms)
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-white">{totals.sumEmps}</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-300">{totals.sumOnDuty}</td>
                  <td className="px-3 py-3 text-right font-mono text-amber-300">{totals.sumOnLeave}</td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">{totals.sumAssigned}d</td>
                  <td className="px-3 py-3 text-right font-mono text-white">{totals.sumUsed}d</td>
                  <td className="px-3 py-3 text-right font-mono text-rose-300">{totals.sumActive}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-400">{totals.sumRemaining}d</td>
                  <td className="px-3.5 py-3 text-right font-mono text-white">{totals.overallUtil}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
