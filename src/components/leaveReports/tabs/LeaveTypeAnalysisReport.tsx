import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  LeaveRecord,
  LeaveClosure,
} from '../../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { calculateEmployeeMonthlyOffTokens } from '../../../utils/leaveCalculations';
import {
  calculateEmployeeGazettedEntitlements,
  isGazettedCategory,
} from '../../../utils/gazettedLeaveUtils';
import { exportReportToExcel } from '../leaveReportUtils';
import {
  Layers,
  Search,
  Download,
  RotateCcw,
  Filter,
  Coins,
  CheckCircle2,
  TrendingUp,
} from 'lucide-react';

interface LeaveTypeAnalysisReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  quotas: EmployeeQuota[];
  leaveRecords: LeaveRecord[];
  leaveClosures: LeaveClosure[];
  isPM: boolean;
  userFarmId: string;
}

export const LeaveTypeAnalysisReport: React.FC<LeaveTypeAnalysisReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  quotas,
  leaveRecords,
  leaveClosures,
  isPM,
  userFarmId,
}) => {
  // Filters
  const [filterFY, setFilterFY] = useState<string>('FY-2026-27');
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterCategory('ALL');
    setFilterLeaveType('ALL');
    setFilterEmpQuery('');
  };

  // Build active leave per leave type
  const activeDaysByType = useMemo(() => {
    const map = new Map<string, number>();
    leaveRecords.forEach((rec) => {
      if (rec.status === 'Active' || rec.status === 'Scheduled') {
        if (!isPM && userFarmId && rec.farmId !== userFarmId) return;
        if (filterFarm !== 'ALL' && rec.farmId !== filterFarm) return;
        if (filterDesignation !== 'ALL' && rec.designation !== filterDesignation) return;

        rec.selectedLeaveTypes?.forEach((slt) => {
          map.set(slt.leaveTypeId, (map.get(slt.leaveTypeId) || 0) + (slt.days || 0));
        });
      }
    });
    return map;
  }, [leaveRecords, filterFarm, filterDesignation, isPM, userFarmId]);

  // Build restored days per leave type
  const restoredDaysByType = useMemo(() => {
    const map = new Map<string, number>();
    leaveClosures.forEach((c) => {
      if (c.unusedDaysRestored > 0) {
        const rec = leaveRecords.find((r) => r.leaveId === c.leaveId);
        if (rec) {
          if (!isPM && userFarmId && rec.farmId !== userFarmId) return;
          if (filterFarm !== 'ALL' && rec.farmId !== filterFarm) return;
          if (filterDesignation !== 'ALL' && rec.designation !== filterDesignation) return;

          if (rec.selectedLeaveTypes?.length === 1) {
            const ltId = rec.selectedLeaveTypes[0].leaveTypeId;
            map.set(ltId, (map.get(ltId) || 0) + c.unusedDaysRestored);
          }
        }
      }
    });
    return map;
  }, [leaveClosures, leaveRecords, filterFarm, filterDesignation, isPM, userFarmId]);

  // Filtered and aggregated Leave Type rows
  const analysisRows = useMemo(() => {
    // Filter base quotas
    const scopedQuotas = quotas.filter((q) => {
      if (q.financialYearId !== filterFY) return false;
      if (!isPM && userFarmId && q.farmId !== userFarmId) return false;
      if (filterFarm !== 'ALL' && q.farmId !== filterFarm) return false;
      if (filterDesignation !== 'ALL' && q.designation !== filterDesignation) return false;

      if (filterEmpQuery.trim()) {
        const qStr = filterEmpQuery.toLowerCase().trim();
        if (!q.employeeId.toLowerCase().includes(qStr) && !q.employeeName.toLowerCase().includes(qStr)) {
          return false;
        }
      }

      return true;
    });

    return leaveTypes
      .filter((lt) => {
        if (filterCategory !== 'ALL' && lt.category !== filterCategory) return false;
        if (filterLeaveType !== 'ALL' && lt.leaveTypeId !== filterLeaveType) return false;
        return true;
      })
      .map((lt) => {
        const quotasForType = scopedQuotas.filter((q) => q.leaveTypeId === lt.leaveTypeId);
        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
        const isGaz = isGazettedCategory(lt);
        const isUnlimited = !isMonthlyOff && !isGaz && lt.quotaType === 'Unlimited';

        let totalAssigned = 0;
        let totalUsed = 0;
        let totalRemaining = 0;
        let mappedCount = quotasForType.length;

        if (isMonthlyOff && quotasForType.length === 0) {
          const scopedEmployees = employees.filter((emp) => {
            if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
            if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
            if (filterDesignation !== 'ALL' && emp.designation !== filterDesignation) return false;
            if (filterEmpQuery.trim()) {
              const qStr = filterEmpQuery.toLowerCase().trim();
              if (!emp.employeeId.toLowerCase().includes(qStr) && !emp.employeeName.toLowerCase().includes(qStr)) {
                return false;
              }
            }
            return true;
          });

          scopedEmployees.forEach((emp) => {
            const moSchedule = calculateEmployeeMonthlyOffTokens({
              employee: emp,
              financialYearId: filterFY,
              leaveRecords,
              minimumServiceDays: lt.minimumServiceDays ?? 1,
            });
            totalAssigned += moSchedule.totalEarned;
            totalUsed += moSchedule.totalConsumed;
            totalRemaining += moSchedule.totalAvailable;
          });
          mappedCount = scopedEmployees.length;
        } else if (isGaz && quotasForType.length === 0) {
          const scopedEmployees = employees.filter((emp) => {
            if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
            if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
            if (filterDesignation !== 'ALL' && emp.designation !== filterDesignation) return false;
            if (filterEmpQuery.trim()) {
              const qStr = filterEmpQuery.toLowerCase().trim();
              if (!emp.employeeId.toLowerCase().includes(qStr) && !emp.employeeName.toLowerCase().includes(qStr)) {
                return false;
              }
            }
            return true;
          });

          scopedEmployees.forEach((emp) => {
            const gazSchedule = calculateEmployeeGazettedEntitlements({
              employee: emp,
              financialYearId: filterFY,
              leaveRecords,
              leaveTypes,
              minimumServiceDays: lt.minimumServiceDays ?? 1,
            });
            const ent = gazSchedule.entitlements.find((e) => e.leaveTypeId === lt.leaveTypeId);
            if (ent) {
              if (ent.state === 'EARNED_AVAILABLE' || ent.state === 'CONSUMED') totalAssigned += 1;
              if (ent.state === 'CONSUMED') totalUsed += 1;
              if (ent.state === 'EARNED_AVAILABLE') totalRemaining += 1;
            }
          });
          mappedCount = scopedEmployees.length;
        } else {
          quotasForType.forEach((q) => {
            if (!isUnlimited) {
              totalAssigned += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
              totalRemaining += q.remaining || 0;
            }
            totalUsed += q.used || 0;
          });
        }

        const activeDays = activeDaysByType.get(lt.leaveTypeId) || 0;
        const restoredDays = restoredDaysByType.get(lt.leaveTypeId) || 0;

        const utilRate = totalAssigned > 0 ? Math.round((totalUsed / totalAssigned) * 1000) / 10 : 0;

        return {
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: lt.category,
          quotaType: lt.quotaType,
          totalAssigned: isUnlimited ? 'Unlimited' : totalAssigned,
          numericAssigned: totalAssigned,
          totalUsed,
          activeDays,
          restoredDays,
          totalRemaining: isUnlimited ? 'Unlimited' : totalRemaining,
          numericRemaining: totalRemaining,
          utilRate,
          mappedEmployeesCount: mappedCount,
        };
      });
  }, [
    leaveTypes,
    quotas,
    filterFY,
    filterFarm,
    filterDesignation,
    filterCategory,
    filterLeaveType,
    filterEmpQuery,
    isPM,
    userFarmId,
    activeDaysByType,
    restoredDaysByType,
  ]);

  // Overall Totals
  const totals = useMemo(() => {
    let sumAssigned = 0;
    let sumUsed = 0;
    let sumActive = 0;
    let sumRestored = 0;
    let sumRemaining = 0;

    analysisRows.forEach((r) => {
      sumAssigned += r.numericAssigned;
      sumUsed += r.totalUsed;
      sumActive += r.activeDays;
      sumRestored += r.restoredDays;
      sumRemaining += r.numericRemaining;
    });

    const overallUtil = sumAssigned > 0 ? Math.round((sumUsed / sumAssigned) * 1000) / 10 : 0;

    return {
      typeCount: analysisRows.length,
      sumAssigned,
      sumUsed,
      sumActive,
      sumRestored,
      sumRemaining,
      overallUtil,
    };
  }, [analysisRows]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Leave Type ID', key: 'leaveTypeId', width: 14 },
      { header: 'Leave Type Name', key: 'leaveTypeName', width: 22 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Quota Type', key: 'quotaType', width: 14 },
      { header: 'Assigned Quota (Days)', key: 'totalAssigned', width: 18, align: 'right' as const },
      { header: 'Used Leave (Days)', key: 'totalUsed', width: 16, align: 'right' as const },
      { header: 'Active Leave (Days)', key: 'activeDays', width: 16, align: 'right' as const },
      { header: 'Restored Days', key: 'restoredDays', width: 14, align: 'right' as const },
      { header: 'Remaining Balance (Days)', key: 'totalRemaining', width: 20, align: 'right' as const },
      { header: 'Utilization Rate (%)', key: 'utilRate', width: 16, align: 'right' as const },
      { header: 'Mapped Employees', key: 'mappedEmployeesCount', width: 16, align: 'right' as const },
    ];

    const rows = analysisRows.map((r) => ({
      leaveTypeId: r.leaveTypeId,
      leaveTypeName: r.leaveTypeName,
      category: r.category,
      quotaType: r.quotaType,
      totalAssigned: r.totalAssigned,
      totalUsed: r.totalUsed,
      activeDays: r.activeDays,
      restoredDays: r.restoredDays,
      totalRemaining: r.totalRemaining,
      utilRate: `${r.utilRate}%`,
      mappedEmployeesCount: r.mappedEmployeesCount,
    }));

    const totalsRow: Record<string, any> = {
      leaveTypeId: 'TOTAL',
      leaveTypeName: `Count: ${totals.typeCount} Leave Types`,
      category: '',
      quotaType: '',
      totalAssigned: totals.sumAssigned,
      totalUsed: totals.sumUsed,
      activeDays: totals.sumActive,
      restoredDays: totals.sumRestored,
      totalRemaining: totals.sumRemaining,
      utilRate: `${totals.overallUtil}%`,
      mappedEmployeesCount: '',
    };

    exportReportToExcel({
      reportTitle: 'Leave Type Analysis Report',
      subTitle: `Category and leave-type comparative performance and utilization for ${filterFY}`,
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Category', value: filterCategory },
        { label: 'Leave Type', value: filterLeaveType },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Leave_Type_Analysis_${filterFY}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Layers className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">6. Leave Type Analysis Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Comparative analysis of leave consumption across all leave types (Card Leaves, Monthly Offs, Gazetted & Eid holidays).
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
          <span className="text-[11px] font-medium text-slate-500 block">Leave Types Analyzed</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.typeCount}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Assigned (Days)</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{totals.sumAssigned}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Used (Days)</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.sumUsed}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Remaining (Days)</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.sumRemaining}d</span>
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
                <th className="px-3.5 py-3 whitespace-nowrap">Leave Type ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Leave Type Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Category</th>
                <th className="px-3 py-3 whitespace-nowrap">Quota Type</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Assigned Quota</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-amber-700 font-bold">Used (Days)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Active (Days)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-600">Restored</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">Remaining</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Utilization %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {analysisRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    No leave type records match the selected filter.
                  </td>
                </tr>
              ) : (
                analysisRows.map((r) => (
                  <tr key={r.leaveTypeId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                      {r.leaveTypeId}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{r.leaveTypeName}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.category}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          r.quotaType === 'Unlimited'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {r.quotaType}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                      {r.totalAssigned}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                      {r.totalUsed}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-600 whitespace-nowrap">
                      {r.activeDays > 0 ? `${r.activeDays}d` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-emerald-600 whitespace-nowrap">
                      {r.restoredDays > 0 ? `+${r.restoredDays}d` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {r.totalRemaining}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.quotaType === 'Unlimited' ? '—' : `${r.utilRate}%`}
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {/* TOTALS */}
            {analysisRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={4}>
                    TOTAL ({totals.typeCount} Leave Types)
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">{totals.sumAssigned}d</td>
                  <td className="px-3 py-3 text-right font-mono text-amber-300">{totals.sumUsed}d</td>
                  <td className="px-3 py-3 text-right font-mono text-rose-300">{totals.sumActive}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-300">{totals.sumRestored}d</td>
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
