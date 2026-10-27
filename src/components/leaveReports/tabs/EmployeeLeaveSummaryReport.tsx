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
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { calculateEmployeeMonthlyOffTokens } from '../../../utils/leaveCalculations';
import { exportReportToExcel } from '../leaveReportUtils';
import {
  Users,
  Download,
  RotateCcw,
  Filter,
  Layers,
  Coins,
  CheckCircle2,
  Clock,
} from 'lucide-react';

interface EmployeeLeaveSummaryReportProps {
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

export const EmployeeLeaveSummaryReport: React.FC<EmployeeLeaveSummaryReportProps> = ({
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
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterEmpQuery('');
    setFilterCategory('ALL');
  };

  // Primary leave types to display as column headers (e.g., AL, CL, SL, LWP, Monthly Off, Gazetted)
  const displayLeaveTypes = useMemo(() => {
    if (filterCategory === 'ALL') {
      return leaveTypes.slice(0, 8);
    }
    return leaveTypes.filter((lt) => lt.category === filterCategory);
  }, [leaveTypes, filterCategory]);

  const currentFY = financialYears.find((f) => f.id === filterFY);

  // Consolidated employee summary calculation
  const summaryRows = useMemo(() => {
    return employees
      .filter((emp) => {
        // Role farm restriction
        if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
        if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
        if (filterDesignation !== 'ALL' && emp.designation !== filterDesignation) return false;

        if (filterEmpQuery.trim()) {
          const q = filterEmpQuery.toLowerCase().trim();
          const matchId = emp.employeeId.toLowerCase().includes(q);
          const matchName = emp.employeeName.toLowerCase().includes(q);
          if (!matchId && !matchName) return false;
        }

        return true;
      })
      .map((emp) => {
        // Get all quotas for this employee in selected FY
        const empQuotas = quotas.filter(
          (q) => q.employeeId === emp.employeeId && q.financialYearId === filterFY
        );

        // Calculate assigned, used, remaining across quotas
        let totalAssigned = 0;
        let totalUsedQuota = 0;
        let totalRemaining = 0;
        let isUnlimitedTotal = false;

        empQuotas.forEach((q) => {
          if (filterCategory !== 'ALL' && q.category !== filterCategory) return;
          if (q.quotaType === 'Unlimited') {
            isUnlimitedTotal = true;
          } else {
            totalAssigned += (q.revisedQuota || q.originalQuota || 0) + (q.carryForward || 0);
            totalRemaining += q.remaining || 0;
          }
          totalUsedQuota += q.used || 0;
        });

        // If Monthly Off exists and is not already in empQuotas, incorporate its dynamic earned schedule
        const hasMoQuota = empQuotas.some((q) => q.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
        const moLt = leaveTypes.find((l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
        let moUsed = 0;

        if (moLt && (filterCategory === 'ALL' || moLt.category === filterCategory)) {
          if (!hasMoQuota) {
            const moSchedule = calculateEmployeeMonthlyOffTokens({
              employee: emp,
              financialYearId: filterFY,
              leaveRecords,
              minimumServiceDays: moLt.minimumServiceDays ?? 1,
            });
            totalAssigned += moSchedule.totalEarned;
            totalUsedQuota += moSchedule.totalConsumed;
            totalRemaining += moSchedule.totalAvailable;
            moUsed = moSchedule.totalConsumed;
          }
        }

        // Calculate Active Leaves (Currently on leave)
        let activeLeaveDays = 0;
        const empLeaves = leaveRecords.filter((rec) => {
          if (rec.employeeId !== emp.employeeId) return false;
          if (rec.status !== 'Active' && rec.status !== 'Scheduled') return false;
          return true;
        });

        empLeaves.forEach((rec) => {
          rec.selectedLeaveTypes?.forEach((slt) => {
            if (filterCategory !== 'ALL') {
              const ltObj = leaveTypes.find((lt) => lt.leaveTypeId === slt.leaveTypeId);
              if (ltObj?.category !== filterCategory) return;
            }
            activeLeaveDays += slt.days || 0;
          });
        });

        // Breakdown per leave type used
        const typeUsage: Record<string, number> = {};
        displayLeaveTypes.forEach((lt) => {
          const matchedQuota = empQuotas.find((q) => q.leaveTypeId === lt.leaveTypeId);
          if (matchedQuota) {
            typeUsage[lt.leaveTypeId] = matchedQuota.used || 0;
          } else if (lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID) {
            typeUsage[lt.leaveTypeId] = moUsed;
          } else {
            typeUsage[lt.leaveTypeId] = 0;
          }
        });

        return {
          employeeId: emp.employeeId,
          employeeName: emp.employeeName,
          farm: emp.farm,
          designation: emp.designation,
          financialYear: filterFY,
          totalAssigned: isUnlimitedTotal ? 'Unlimited' : totalAssigned,
          numericAssigned: totalAssigned,
          totalUsed: totalUsedQuota,
          activeLeaveDays,
          totalRemaining: isUnlimitedTotal ? 'Unlimited' : totalRemaining,
          numericRemaining: totalRemaining,
          typeUsage,
          status: emp.dutyStatus || (emp.employeeStatus as string) || 'Present / On Duty',
        };
      });
  }, [
    employees,
    quotas,
    leaveRecords,
    filterFY,
    filterFarm,
    filterDesignation,
    filterEmpQuery,
    filterCategory,
    isPM,
    userFarmId,
    displayLeaveTypes,
    leaveTypes,
  ]);

  // Overall Totals
  const totals = useMemo(() => {
    let sumAssigned = 0;
    let sumUsed = 0;
    let sumActive = 0;
    let sumRemaining = 0;
    const typeTotalsMap: Record<string, number> = {};

    displayLeaveTypes.forEach((lt) => {
      typeTotalsMap[lt.leaveTypeId] = 0;
    });

    summaryRows.forEach((row) => {
      sumAssigned += row.numericAssigned;
      sumUsed += row.totalUsed;
      sumActive += row.activeLeaveDays;
      sumRemaining += row.numericRemaining;

      displayLeaveTypes.forEach((lt) => {
        typeTotalsMap[lt.leaveTypeId] += row.typeUsage[lt.leaveTypeId] || 0;
      });
    });

    return {
      empCount: summaryRows.length,
      sumAssigned,
      sumUsed,
      sumActive,
      sumRemaining,
      typeTotalsMap,
    };
  }, [summaryRows, displayLeaveTypes]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Total Assigned', key: 'totalAssigned', width: 14, align: 'right' as const },
      ...displayLeaveTypes.map((lt) => ({
        header: `${lt.leaveTypeName} (Used)`,
        key: `used_${lt.leaveTypeId}`,
        width: 14,
        align: 'right' as const,
      })),
      { header: 'Total Used (Days)', key: 'totalUsed', width: 16, align: 'right' as const },
      { header: 'Active Leave (Days)', key: 'activeLeaveDays', width: 16, align: 'right' as const },
      { header: 'Remaining Balance', key: 'totalRemaining', width: 16, align: 'right' as const },
      { header: 'Duty Status', key: 'status', width: 14 },
    ];

    const rows = summaryRows.map((r) => {
      const typeCols: Record<string, any> = {};
      displayLeaveTypes.forEach((lt) => {
        typeCols[`used_${lt.leaveTypeId}`] = r.typeUsage[lt.leaveTypeId] || 0;
      });

      return {
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        farm: r.farm,
        designation: r.designation,
        financialYear: r.financialYear,
        totalAssigned: r.totalAssigned,
        ...typeCols,
        totalUsed: r.totalUsed,
        activeLeaveDays: r.activeLeaveDays,
        totalRemaining: r.totalRemaining,
        status: r.status,
      };
    });

    const totalsRow: Record<string, any> = {
      employeeId: 'TOTAL',
      employeeName: `Count: ${totals.empCount} Employees`,
      farm: '',
      designation: '',
      financialYear: filterFY,
      totalAssigned: totals.sumAssigned,
      totalUsed: totals.sumUsed,
      activeLeaveDays: totals.sumActive,
      totalRemaining: totals.sumRemaining,
      status: '',
    };

    displayLeaveTypes.forEach((lt) => {
      totalsRow[`used_${lt.leaveTypeId}`] = totals.typeTotalsMap[lt.leaveTypeId] || 0;
    });

    exportReportToExcel({
      reportTitle: 'Employee Leave Summary Report',
      subTitle: `Consolidated employee leave quotas, usage, and balances for ${filterFY}`,
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Category', value: filterCategory },
        { label: 'Employee Query', value: filterEmpQuery },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Employee_Leave_Summary_${filterFY}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Users className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">2. Employee Leave Summary Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Consolidated employee leave dossier showing assigned quotas, usage across each leave type, active leaves, and remaining balance.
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
          <span className="text-[11px] font-medium text-slate-500 block">Total Employees</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.empCount}</span>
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
          <span className="text-[11px] font-medium text-slate-500 block">Total Remaining Balance</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.sumRemaining}d</span>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
          <Filter className="w-3.5 h-3.5 text-blue-600" />
          <span>Filters & Scope</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {/* 1. FY */}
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

          {/* 2. Farm */}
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

          {/* 3. Designation */}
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

          {/* 4. Leave Category */}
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

          {/* 5. Employee Search */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee</label>
            <div className="relative">
              <input
                type="text"
                data-search-box="true"
                value={filterEmpQuery}
                onChange={(e) => setFilterEmpQuery(e.target.value)}
                placeholder="Search ID or Name..."
                className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <th className="px-3.5 py-3 whitespace-nowrap">Emp ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                <th className="px-3 py-3 whitespace-nowrap">Designation</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Assigned Quota</th>
                {displayLeaveTypes.map((lt) => (
                  <th key={lt.leaveTypeId} className="px-3 py-3 text-right whitespace-nowrap text-amber-700">
                    {lt.leaveTypeName}
                  </th>
                ))}
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Used</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Active Leave</th>
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-emerald-700">Remaining</th>
                <th className="px-3 py-3 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {summaryRows.length === 0 ? (
                <tr>
                  <td colSpan={7 + displayLeaveTypes.length} className="py-12 text-center text-slate-400">
                    No employee leave summary records match the selected filter.
                  </td>
                </tr>
              ) : (
                summaryRows.map((r) => (
                  <tr key={r.employeeId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                      {r.employeeId}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                      {r.employeeName}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.farm}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.designation}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                      {r.totalAssigned}
                    </td>
                    {displayLeaveTypes.map((lt) => {
                      const val = r.typeUsage[lt.leaveTypeId] || 0;
                      return (
                        <td key={lt.leaveTypeId} className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                          {val > 0 ? <strong className="text-amber-700">{val}</strong> : <span className="text-slate-300">0</span>}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.totalUsed}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-600 whitespace-nowrap">
                      {r.activeLeaveDays > 0 ? `${r.activeLeaveDays}d` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                      {r.totalRemaining}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          r.status === 'Present / On Duty' || r.status === 'Present/Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : r.status === 'On Leave'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {/* TOTALS */}
            {summaryRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={4}>
                    TOTAL ({totals.empCount} Employees)
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">
                    {totals.sumAssigned}d
                  </td>
                  {displayLeaveTypes.map((lt) => (
                    <td key={lt.leaveTypeId} className="px-3 py-3 text-right font-mono text-amber-300">
                      {totals.typeTotalsMap[lt.leaveTypeId] || 0}d
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right font-mono text-white">
                    {totals.sumUsed}d
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-rose-300">
                    {totals.sumActive}d
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-400">
                    {totals.sumRemaining}d
                  </td>
                  <td className="px-3 py-3"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
