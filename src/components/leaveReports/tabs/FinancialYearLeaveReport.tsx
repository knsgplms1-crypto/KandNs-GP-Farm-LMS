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
import { exportReportToExcel } from '../leaveReportUtils';
import {
  Calendar,
  Search,
  Download,
  RotateCcw,
  Filter,
  Layers,
  Coins,
  History,
  CheckCircle2,
} from 'lucide-react';

interface FinancialYearLeaveReportProps {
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

export const FinancialYearLeaveReport: React.FC<FinancialYearLeaveReportProps> = ({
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
  const [selectedFYId, setSelectedFYId] = useState<string>('FY-2026-27');
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');

  const handleResetFilters = () => {
    setSelectedFYId('FY-2026-27');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterCategory('ALL');
    setFilterEmpQuery('');
  };

  const currentFY = financialYears.find((f) => f.id === selectedFYId);

  // Active leaves map for selected FY
  const activeDaysMap = useMemo(() => {
    const map = new Map<string, number>();
    leaveRecords.forEach((rec) => {
      if (rec.status === 'Active' || rec.status === 'Scheduled') {
        rec.selectedLeaveTypes?.forEach((slt) => {
          const key = `${rec.employeeId}_${slt.leaveTypeId}`;
          map.set(key, (map.get(key) || 0) + (slt.days || 0));
        });
      }
    });
    return map;
  }, [leaveRecords]);

  // Restored days map for selected FY
  const restoredDaysMap = useMemo(() => {
    const map = new Map<string, number>();
    leaveClosures.forEach((c) => {
      if (c.unusedDaysRestored > 0) {
        const rec = leaveRecords.find((r) => r.leaveId === c.leaveId);
        if (rec && rec.selectedLeaveTypes?.length === 1) {
          const ltId = rec.selectedLeaveTypes[0].leaveTypeId;
          const key = `${c.employeeId}_${ltId}`;
          map.set(key, (map.get(key) || 0) + c.unusedDaysRestored);
        }
      }
    });
    return map;
  }, [leaveClosures, leaveRecords]);

  // Quotas in selected Financial Year
  const fyQuotas = useMemo(() => {
    return quotas.filter((q) => {
      if (q.financialYearId !== selectedFYId) return false;
      if (!isPM && userFarmId && q.farmId !== userFarmId) return false;
      if (filterFarm !== 'ALL' && q.farmId !== filterFarm) return false;
      if (filterDesignation !== 'ALL' && q.designation !== filterDesignation) return false;
      if (filterLeaveType !== 'ALL' && q.leaveTypeId !== filterLeaveType) return false;
      if (filterCategory !== 'ALL' && q.category !== filterCategory) return false;

      if (filterEmpQuery.trim()) {
        const query = filterEmpQuery.toLowerCase().trim();
        const matchId = q.employeeId.toLowerCase().includes(query);
        const matchName = q.employeeName.toLowerCase().includes(query);
        if (!matchId && !matchName) return false;
      }

      return true;
    });
  }, [
    quotas,
    selectedFYId,
    filterFarm,
    filterDesignation,
    filterLeaveType,
    filterCategory,
    filterEmpQuery,
    isPM,
    userFarmId,
  ]);

  // Numeric totals
  const totals = useMemo(() => {
    let openingTotal = 0;
    let carryForwardTotal = 0;
    let adjustmentsTotal = 0;
    let assignedTotal = 0;
    let usedTotal = 0;
    let activeTotal = 0;
    let restoredTotal = 0;
    let closingTotal = 0;

    fyQuotas.forEach((q) => {
      const active = activeDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;
      const restored = restoredDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;

      if (q.quotaType !== 'Unlimited') {
        openingTotal += q.originalQuota || 0;
        carryForwardTotal += q.carryForward || 0;
        adjustmentsTotal += q.adjustments || 0;
        assignedTotal += (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);
        closingTotal += q.remaining || 0;
      }
      usedTotal += q.used || 0;
      activeTotal += active;
      restoredTotal += restored;
    });

    return {
      recordCount: fyQuotas.length,
      openingTotal,
      carryForwardTotal,
      adjustmentsTotal,
      assignedTotal,
      usedTotal,
      activeTotal,
      restoredTotal,
      closingTotal,
    };
  }, [fyQuotas, activeDaysMap, restoredDaysMap]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Leave Type', key: 'leaveTypeName', width: 18 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Opening Balance (Days)', key: 'opening', width: 18, align: 'right' as const },
      { header: 'Carry Forward (Days)', key: 'carryForward', width: 18, align: 'right' as const },
      { header: 'Adjustments (Days)', key: 'adjustments', width: 18, align: 'right' as const },
      { header: 'Total Entitled / Assigned', key: 'assigned', width: 20, align: 'right' as const },
      { header: 'Used Leave (Days)', key: 'used', width: 16, align: 'right' as const },
      { header: 'Active Leave (Days)', key: 'active', width: 16, align: 'right' as const },
      { header: 'Restored Days', key: 'restored', width: 14, align: 'right' as const },
      { header: 'Closing Remaining Balance', key: 'closing', width: 22, align: 'right' as const },
    ];

    const rows = fyQuotas.map((q) => {
      const isUnlimited = q.quotaType === 'Unlimited';
      const active = activeDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;
      const restored = restoredDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;
      const assigned = isUnlimited
        ? 'Unlimited'
        : (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);

      return {
        employeeId: q.employeeId,
        employeeName: q.employeeName,
        farm: q.farmId,
        designation: q.designation,
        financialYear: q.financialYearId,
        leaveTypeName: q.leaveTypeName,
        category: q.category,
        opening: isUnlimited ? 'Unlimited' : q.originalQuota || 0,
        carryForward: isUnlimited ? 0 : q.carryForward || 0,
        adjustments: isUnlimited ? 0 : q.adjustments || 0,
        assigned,
        used: q.used || 0,
        active,
        restored,
        closing: isUnlimited ? 'Unlimited' : q.remaining || 0,
      };
    });

    const totalsRow: Record<string, any> = {
      employeeId: 'TOTAL',
      employeeName: `Count: ${totals.recordCount} Quota Records`,
      farm: '',
      designation: '',
      financialYear: selectedFYId,
      leaveTypeName: '',
      category: '',
      opening: totals.openingTotal,
      carryForward: totals.carryForwardTotal,
      adjustments: totals.adjustmentsTotal,
      assigned: totals.assignedTotal,
      used: totals.usedTotal,
      active: totals.activeTotal,
      restored: totals.restoredTotal,
      closing: totals.closingTotal,
    };

    exportReportToExcel({
      reportTitle: `Financial Year Leave Report - ${currentFY?.yearName || selectedFYId}`,
      subTitle: `Official annual audit report covering 1 July (${currentFY?.startDate || '2026-07-01'}) to 30 June (${currentFY?.endDate || '2027-06-30'})`,
      appliedFilters: [
        { label: 'Financial Year', value: selectedFYId },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Leave Category', value: filterCategory },
        { label: 'Employee Query', value: filterEmpQuery },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Financial_Year_Leave_Report_${selectedFYId}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Calendar className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">9. Financial Year Leave Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Annual statutory leave report for Financial Year ({currentFY?.yearName || selectedFYId}: 1 July to 30 June), preserving strict year-wise balance segregation.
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
          <span className="text-[11px] font-medium text-slate-500 block">Financial Year</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{currentFY?.yearName || selectedFYId}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Entitled Pool</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.assignedTotal}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Used in FY</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.usedTotal}d</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Closing Balance</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.closingTotal}d</span>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
          <Filter className="w-3.5 h-3.5 text-blue-600" />
          <span>Filters</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Select Financial Year</label>
            <select
              value={selectedFYId}
              onChange={(e) => setSelectedFYId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterEmpQuery}
                onChange={(e) => setFilterEmpQuery(e.target.value)}
                placeholder="Search..."
                className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
                <th className="px-3 py-3 whitespace-nowrap">Leave Type</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Opening</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Carry Fwd</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">Adjust</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700 font-bold">Entitled/Assigned</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-amber-700 font-bold">Used in FY</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Active</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-600">Restored</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">Closing Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {fyQuotas.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-slate-400">
                    No quota records found for Financial Year {selectedFYId}.
                  </td>
                </tr>
              ) : (
                fyQuotas.map((q) => {
                  const isUnlimited = q.quotaType === 'Unlimited';
                  const active = activeDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;
                  const restored = restoredDaysMap.get(`${q.employeeId}_${q.leaveTypeId}`) || 0;
                  const assigned = isUnlimited
                    ? '∞'
                    : (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0);

                  return (
                    <tr key={q.id || `${q.employeeId}_${q.leaveTypeId}`} className="hover:bg-slate-50/80 transition">
                      <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">{q.employeeId}</td>
                      <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{q.employeeName}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{q.farmId}</td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{q.designation}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">{q.leaveTypeName}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        {isUnlimited ? '∞' : q.originalQuota}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        {isUnlimited ? '0' : q.carryForward || 0}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                        {isUnlimited ? '0' : q.adjustments || 0}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-blue-700 whitespace-nowrap">
                        {assigned}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                        {q.used || 0}d
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-600 whitespace-nowrap">
                        {active > 0 ? `${active}d` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-medium text-emerald-600 whitespace-nowrap">
                        {restored > 0 ? `+${restored}d` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                        {isUnlimited ? '∞' : `${q.remaining}d`}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* TOTALS */}
            {fyQuotas.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={5}>
                    TOTAL ({totals.recordCount} Quotas in {selectedFYId})
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-300">{totals.openingTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-slate-300">{totals.carryForwardTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-slate-300">{totals.adjustmentsTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">{totals.assignedTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-amber-300">{totals.usedTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-rose-300">{totals.activeTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-300">{totals.restoredTotal}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-400">{totals.closingTotal}d</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
