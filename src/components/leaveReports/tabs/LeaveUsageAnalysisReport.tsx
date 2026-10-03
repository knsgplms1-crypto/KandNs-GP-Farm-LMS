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
import { exportReportToExcel, FY_MONTHS, getFinancialYearFromDate } from '../leaveReportUtils';
import {
  TrendingUp,
  Search,
  Download,
  RotateCcw,
  Filter,
  Layers,
  Building2,
  Users,
  Calendar,
  Percent,
} from 'lucide-react';

interface LeaveUsageAnalysisReportProps {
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

export const LeaveUsageAnalysisReport: React.FC<LeaveUsageAnalysisReportProps> = ({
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
  // Dimension mode
  const [groupBy, setGroupBy] = useState<'employee' | 'farm' | 'designation' | 'leaveType'>('employee');

  // Filters
  const [filterFY, setFilterFY] = useState<string>('FY-2026-27');
  const [filterMonth, setFilterMonth] = useState<string>('ALL');
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterMonth('ALL');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterCategory('ALL');
    setSearchQuery('');
  };

  // Base filtered quotas
  const baseScopedQuotas = useMemo(() => {
    return quotas.filter((q) => {
      if (q.financialYearId !== filterFY) return false;
      if (!isPM && userFarmId && q.farmId !== userFarmId) return false;
      if (filterFarm !== 'ALL' && q.farmId !== filterFarm) return false;
      if (filterDesignation !== 'ALL' && q.designation !== filterDesignation) return false;
      if (filterLeaveType !== 'ALL' && q.leaveTypeId !== filterLeaveType) return false;
      if (filterCategory !== 'ALL' && q.category !== filterCategory) return false;
      return true;
    });
  }, [
    quotas,
    filterFY,
    filterFarm,
    filterDesignation,
    filterLeaveType,
    filterCategory,
    isPM,
    userFarmId,
  ]);

  // Aggregate rows based on selected grouping dimension
  const analysisRows = useMemo(() => {
    interface AggItem {
      id: string;
      title: string;
      subTitle?: string;
      extraInfo?: string;
      assigned: number;
      used: number;
      active: number;
      remaining: number;
      recordsCount: number;
    }

    const map = new Map<string, AggItem>();

    if (groupBy === 'employee') {
      baseScopedQuotas.forEach((q) => {
        if (searchQuery.trim()) {
          const s = searchQuery.toLowerCase().trim();
          if (!q.employeeId.toLowerCase().includes(s) && !q.employeeName.toLowerCase().includes(s)) {
            return;
          }
        }

        const key = q.employeeId;
        const current = map.get(key) || {
          id: q.employeeId,
          title: q.employeeName,
          subTitle: q.employeeId,
          extraInfo: `${q.farmId} · ${q.designation}`,
          assigned: 0,
          used: 0,
          active: 0,
          remaining: 0,
          recordsCount: 0,
        };

        if (q.quotaType !== 'Unlimited') {
          current.assigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
          current.remaining += q.remaining || 0;
        }
        current.used += q.used || 0;
        current.recordsCount += 1;
        map.set(key, current);
      });
    } else if (groupBy === 'farm') {
      baseScopedQuotas.forEach((q) => {
        const key = q.farmId;
        const farmObj = farms.find((f) => f.farmId === q.farmId);
        const current = map.get(key) || {
          id: q.farmId,
          title: farmObj?.farmName || q.farmId,
          subTitle: q.farmId,
          extraInfo: farmObj?.farmLocation || 'GP Farm',
          assigned: 0,
          used: 0,
          active: 0,
          remaining: 0,
          recordsCount: 0,
        };

        if (q.quotaType !== 'Unlimited') {
          current.assigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
          current.remaining += q.remaining || 0;
        }
        current.used += q.used || 0;
        current.recordsCount += 1;
        map.set(key, current);
      });
    } else if (groupBy === 'designation') {
      baseScopedQuotas.forEach((q) => {
        const key = q.designation;
        const current = map.get(key) || {
          id: q.designation,
          title: q.designation,
          subTitle: 'Designation',
          extraInfo: 'K&N GP Farms',
          assigned: 0,
          used: 0,
          active: 0,
          remaining: 0,
          recordsCount: 0,
        };

        if (q.quotaType !== 'Unlimited') {
          current.assigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
          current.remaining += q.remaining || 0;
        }
        current.used += q.used || 0;
        current.recordsCount += 1;
        map.set(key, current);
      });
    } else if (groupBy === 'leaveType') {
      baseScopedQuotas.forEach((q) => {
        const key = q.leaveTypeId;
        const current = map.get(key) || {
          id: q.leaveTypeId,
          title: q.leaveTypeName,
          subTitle: q.category,
          extraInfo: q.quotaType,
          assigned: 0,
          used: 0,
          active: 0,
          remaining: 0,
          recordsCount: 0,
        };

        if (q.quotaType !== 'Unlimited') {
          current.assigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
          current.remaining += q.remaining || 0;
        }
        current.used += q.used || 0;
        current.recordsCount += 1;
        map.set(key, current);
      });
    }

    return Array.from(map.values()).sort((a, b) => b.used - a.used);
  }, [baseScopedQuotas, groupBy, farms, searchQuery]);

  // Overall Totals
  const totals = useMemo(() => {
    let sumAssigned = 0;
    let sumUsed = 0;
    let sumRemaining = 0;

    analysisRows.forEach((r) => {
      sumAssigned += r.assigned;
      sumUsed += r.used;
      sumRemaining += r.remaining;
    });

    const overallUtilization = sumAssigned > 0 ? (sumUsed / sumAssigned) * 100 : 0;

    return {
      count: analysisRows.length,
      sumAssigned,
      sumUsed,
      sumRemaining,
      overallUtilization: Math.round(overallUtilization * 10) / 10,
    };
  }, [analysisRows]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'ID / Code', key: 'id', width: 14 },
      { header: 'Dimension Entity', key: 'title', width: 25 },
      { header: 'Category / Scope', key: 'subTitle', width: 18 },
      { header: 'Details', key: 'extraInfo', width: 22 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Assigned Quota (Days)', key: 'assigned', width: 18, align: 'right' as const },
      { header: 'Used Leave (Days)', key: 'used', width: 18, align: 'right' as const },
      { header: 'Remaining Balance (Days)', key: 'remaining', width: 18, align: 'right' as const },
      { header: 'Utilization Rate (%)', key: 'utilizationRate', width: 18, align: 'right' as const },
    ];

    const rows = analysisRows.map((r) => {
      const util = r.assigned > 0 ? Math.round((r.used / r.assigned) * 1000) / 10 : 0;
      return {
        id: r.id,
        title: r.title,
        subTitle: r.subTitle,
        extraInfo: r.extraInfo,
        financialYear: filterFY,
        assigned: r.assigned,
        used: r.used,
        remaining: r.remaining,
        utilizationRate: `${util}%`,
      };
    });

    const totalsRow: Record<string, any> = {
      id: 'TOTAL',
      title: `Count: ${totals.count} Entities`,
      subTitle: '',
      extraInfo: '',
      financialYear: filterFY,
      assigned: totals.sumAssigned,
      used: totals.sumUsed,
      remaining: totals.sumRemaining,
      utilizationRate: `${totals.overallUtilization}%`,
    };

    exportReportToExcel({
      reportTitle: `Leave Usage Analysis (By ${groupBy.toUpperCase()})`,
      subTitle: `Multi-dimensional leave consumption and quota utilization analysis for ${filterFY}`,
      appliedFilters: [
        { label: 'Dimension Group', value: `By ${groupBy}` },
        { label: 'Financial Year', value: filterFY },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Category', value: filterCategory },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Leave_Usage_Analysis_${groupBy}_${filterFY}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <TrendingUp className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">4. Leave Usage Analysis Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Analyze leave utilization percentages, consumption velocity, and quota exhaustion across employees, farms, designations, and leave types.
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

      {/* Dimension Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-500 mr-2">Analysis Dimension:</span>
        {[
          { id: 'employee', label: 'By Employee', icon: Users },
          { id: 'farm', label: 'By Farm', icon: Building2 },
          { id: 'designation', label: 'By Designation', icon: Layers },
          { id: 'leaveType', label: 'By Leave Type', icon: Layers },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = groupBy === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setGroupBy(tab.id as any)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Entities Analyzed</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.count}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Assigned Leave Quota</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{totals.sumAssigned}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Leaves Used</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.sumUsed}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Overall Utilization Rate</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">
            {totals.overallUtilization}%
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
          <Filter className="w-3.5 h-3.5 text-blue-600" />
          <span>Filters</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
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
                  {lt.leaveTypeName} ({lt.category})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Category</label>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Categories</option>
              <option value="Card Leaves">Card Leaves</option>
              <option value="Monthly Off Leaves">Monthly Off Leaves</option>
              <option value="Gazetted Leaves">Gazetted Leaves</option>
              <option value="Islamic Holidays">Islamic Holidays</option>
              <option value="Eid Leaves">Eid Leaves</option>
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
                <th className="px-3.5 py-3 whitespace-nowrap">ID / Code</th>
                <th className="px-3 py-3 whitespace-nowrap">Entity Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Details / Scope</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Assigned Quota</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-amber-700 font-bold">Used (Days)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">Remaining</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Utilization Rate</th>
                <th className="px-3.5 py-3 whitespace-nowrap w-44">Utilization Gauge</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {analysisRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    No records found for the selected analysis criteria.
                  </td>
                </tr>
              ) : (
                analysisRows.map((r) => {
                  const util = r.assigned > 0 ? Math.round((r.used / r.assigned) * 1000) / 10 : 0;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">{r.id}</td>
                      <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{r.title}</td>
                      <td className="px-3 py-2.5 text-slate-500 text-[11px] whitespace-nowrap">
                        {r.extraInfo || r.subTitle}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                        {r.assigned}d
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                        {r.used}d
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                        {r.remaining}d
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {util}%
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                          <div
                            className={`h-full rounded-full transition-all ${
                              util > 80 ? 'bg-rose-500' : util > 50 ? 'bg-amber-500' : 'bg-blue-600'
                            }`}
                            style={{ width: `${Math.min(util, 100)}%` }}
                          ></div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* TOTALS */}
            {analysisRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={3}>
                    TOTAL ({totals.count} Entities)
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">{totals.sumAssigned}d</td>
                  <td className="px-3 py-3 text-right font-mono text-amber-300">{totals.sumUsed}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-400">{totals.sumRemaining}d</td>
                  <td className="px-3.5 py-3 text-right font-mono text-white">{totals.overallUtilization}%</td>
                  <td className="px-3.5 py-3"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
