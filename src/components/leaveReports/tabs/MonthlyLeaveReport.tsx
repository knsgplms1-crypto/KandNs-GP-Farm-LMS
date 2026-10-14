import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  CombinedLeaveTransaction,
} from '../../../types';
import {
  exportReportToExcel,
  FY_MONTHS,
  getMonthDateRangeForFY,
  getFinancialYearFromDate,
} from '../leaveReportUtils';
import { formatDate } from '../../../utils/dateUtils';
import {
  Calendar,
  Download,
  RotateCcw,
  Filter,
  Users,
  Building2,
  Clock,
  Layers,
} from 'lucide-react';

interface MonthlyLeaveReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  transactions: CombinedLeaveTransaction[];
  isPM: boolean;
  userFarmId: string;
}

export const MonthlyLeaveReport: React.FC<MonthlyLeaveReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  transactions,
  isPM,
  userFarmId,
}) => {
  // Filters
  const [filterFY, setFilterFY] = useState<string>('FY-2026-27');
  const [filterMonth, setFilterMonth] = useState<string>('10'); // Default October (current month in 2026)
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterMonth('10');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterEmpQuery('');
  };

  // Month date range
  const monthRange = useMemo(() => {
    return getMonthDateRangeForFY(filterFY, filterMonth);
  }, [filterFY, filterMonth]);

  const currentMonthName = useMemo(() => {
    return FY_MONTHS.find((m) => m.value === filterMonth)?.name || 'October';
  }, [filterMonth]);

  // Primary leave types to show column breakdown
  const primaryLeaveTypes = useMemo(() => {
    return leaveTypes.slice(0, 6);
  }, [leaveTypes]);

  // Filter transactions in this month
  const monthlyTransactions = useMemo(() => {
    return transactions.filter((txn) => {
      // 1. Check if transaction falls within the selected month range
      // Overlap condition: start <= monthEnd && end >= monthStart
      const txnStart = txn.leaveStartDate;
      const txnEnd = txn.leaveEndDate || txn.expectedReturnDate;

      const isWithinMonth = txnStart <= monthRange.end && txnEnd >= monthRange.start;
      if (!isWithinMonth) return false;

      // 2. Role farm restriction
      if (!isPM && userFarmId && txn.farm !== userFarmId) return false;
      if (filterFarm !== 'ALL' && txn.farm !== filterFarm) return false;

      // 3. Designation
      if (filterDesignation !== 'ALL' && txn.designation !== filterDesignation) return false;

      // 4. Leave Type
      if (filterLeaveType !== 'ALL') {
        const hasLt = txn.leaveTypes?.some((lt) => lt.leaveTypeId === filterLeaveType);
        if (!hasLt) return false;
      }

      // 5. Employee search
      if (filterEmpQuery.trim()) {
        const q = filterEmpQuery.toLowerCase().trim();
        const matchId = txn.employeeId.toLowerCase().includes(q);
        const matchName = txn.employeeName.toLowerCase().includes(q);
        const matchLeaveId = txn.leaveId.toLowerCase().includes(q);
        if (!matchId && !matchName && !matchLeaveId) return false;
      }

      return true;
    });
  }, [
    transactions,
    monthRange,
    filterFarm,
    filterDesignation,
    filterLeaveType,
    filterEmpQuery,
    isPM,
    userFarmId,
  ]);

  // Calculate monthly metrics & totals
  const totals = useMemo(() => {
    let sumTotalDays = 0;
    const typeDaysMap: Record<string, number> = {};
    const empSet = new Set<string>();
    const farmSet = new Set<string>();

    primaryLeaveTypes.forEach((lt) => {
      typeDaysMap[lt.leaveTypeId] = 0;
    });

    monthlyTransactions.forEach((txn) => {
      sumTotalDays += txn.totalLeaveDays || 0;
      empSet.add(txn.employeeId);
      farmSet.add(txn.farm);

      txn.leaveTypes?.forEach((lt) => {
        if (typeDaysMap[lt.leaveTypeId] !== undefined) {
          typeDaysMap[lt.leaveTypeId] += lt.days || 0;
        }
      });
    });

    return {
      txnCounts: monthlyTransactions.length,
      uniqueEmployees: empSet.size,
      farmsImpacted: farmSet.size,
      sumTotalDays,
      typeDaysMap,
    };
  }, [monthlyTransactions, primaryLeaveTypes]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Leave ID', key: 'leaveId', width: 14 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Month', key: 'month', width: 12 },
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Start Date', key: 'leaveStartDate', width: 14 },
      { header: 'Expected Return', key: 'expectedReturnDate', width: 14 },
      { header: 'Actual Return', key: 'actualReturnDate', width: 14 },
      ...primaryLeaveTypes.map((lt) => ({
        header: `${lt.leaveTypeName} (Days)`,
        key: `type_${lt.leaveTypeId}`,
        width: 14,
        align: 'right' as const,
      })),
      { header: 'Total Leave Days', key: 'totalLeaveDays', width: 16, align: 'right' as const },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Relief', key: 'relief', width: 14 },
      { header: 'Sanctioned', key: 'sanctioned', width: 14 },
    ];

    const rows = monthlyTransactions.map((txn) => {
      const typeCols: Record<string, number> = {};
      primaryLeaveTypes.forEach((lt) => {
        const found = txn.leaveTypes?.find((c) => c.leaveTypeId === lt.leaveTypeId);
        typeCols[`type_${lt.leaveTypeId}`] = found ? found.days : 0;
      });

      return {
        leaveId: txn.leaveId,
        financialYear: filterFY,
        month: currentMonthName,
        employeeId: txn.employeeId,
        employeeName: txn.employeeName,
        farm: txn.farm,
        designation: txn.designation,
        leaveStartDate: formatDate(txn.leaveStartDate),
        expectedReturnDate: formatDate(txn.expectedReturnDate),
        actualReturnDate: txn.actualReturnDate || txn.returnDetails?.actualReturnDate ? formatDate(txn.actualReturnDate || txn.returnDetails?.actualReturnDate) : '—',
        ...typeCols,
        totalLeaveDays: txn.totalLeaveDays,
        status: txn.status,
        relief: txn.relief || 'Not Required',
        sanctioned: txn.sanctioned || 'Sanctioned',
      };
    });

    const totalsRow: Record<string, any> = {
      leaveId: 'TOTAL',
      financialYear: filterFY,
      month: currentMonthName,
      employeeId: '',
      employeeName: `Count: ${totals.uniqueEmployees} Employees (${totals.txnCounts} txns)`,
      farm: '',
      designation: '',
      leaveStartDate: '',
      expectedReturnDate: '',
      actualReturnDate: '',
      totalLeaveDays: totals.sumTotalDays,
      status: '',
      relief: '',
      sanctioned: '',
    };

    primaryLeaveTypes.forEach((lt) => {
      totalsRow[`type_${lt.leaveTypeId}`] = totals.typeDaysMap[lt.leaveTypeId] || 0;
    });

    exportReportToExcel({
      reportTitle: `Monthly Leave Report - ${currentMonthName} (${filterFY})`,
      subTitle: `Comprehensive monthly leave breakdown covering ${monthRange.start} to ${monthRange.end}`,
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Month', value: currentMonthName },
        { label: 'Date Range in Month', value: `${monthRange.start} to ${monthRange.end}` },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Employee Query', value: filterEmpQuery },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Monthly_Leave_Report_${currentMonthName}_${filterFY}`,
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
            <h2 className="text-base font-bold text-slate-900">8. Monthly Leave Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Examine monthly leave cycles, employee absenteeism schedules, and leave-type quotas consumed within {currentMonthName} ({monthRange.start} to {monthRange.end}).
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
          <span className="text-[11px] font-medium text-slate-500 block">Selected Month</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{currentMonthName}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Staff on Leave in Month</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.uniqueEmployees}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Leave Transactions</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.txnCounts}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Leave Days Taken</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.sumTotalDays}d</span>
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
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month (FY Sequence)</label>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-semibold text-blue-700"
            >
              {FY_MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name} (FY Month #{m.orderInFY})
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
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / Leave ID</label>
            <div className="relative">
              <input
                type="text"
                data-search-box="true"
                value={filterEmpQuery}
                onChange={(e) => setFilterEmpQuery(e.target.value)}
                placeholder="Search..."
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
                <th className="px-3.5 py-3 whitespace-nowrap">Leave ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Emp ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                <th className="px-3 py-3 whitespace-nowrap">Designation</th>
                <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                {primaryLeaveTypes.map((lt) => (
                  <th key={lt.leaveTypeId} className="px-3 py-3 text-right whitespace-nowrap text-blue-700">
                    {lt.leaveTypeName}
                  </th>
                ))}
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Days</th>
                <th className="px-3 py-3 whitespace-nowrap">Status</th>
                <th className="px-3 py-3 whitespace-nowrap">Relief</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {monthlyTransactions.length === 0 ? (
                <tr>
                  <td colSpan={9 + primaryLeaveTypes.length} className="py-12 text-center text-slate-400">
                    No leave records found in {currentMonthName} ({monthRange.start} to {monthRange.end}).
                  </td>
                </tr>
              ) : (
                monthlyTransactions.map((txn) => (
                  <tr key={txn.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                      {txn.leaveId}
                    </td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {txn.employeeId}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{txn.employeeName}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{txn.farm}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{txn.designation}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(txn.leaveStartDate)}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {formatDate(txn.expectedReturnDate)}
                    </td>
                    {primaryLeaveTypes.map((lt) => {
                      const found = txn.leaveTypes?.find((c) => c.leaveTypeId === lt.leaveTypeId);
                      const d = found ? found.days : 0;
                      return (
                        <td key={lt.leaveTypeId} className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                          {d > 0 ? <strong className="text-blue-700">{d}</strong> : <span className="text-slate-300">0</span>}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {txn.totalLeaveDays}d
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          txn.status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : txn.status === 'Returned'
                            ? 'bg-slate-100 text-slate-700 border-slate-300'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {txn.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 text-[11px] whitespace-nowrap">
                      {txn.relief || 'Not Required'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {/* TOTALS */}
            {monthlyTransactions.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={4}>
                    TOTAL ({totals.txnCounts} Transactions · {totals.uniqueEmployees} Employees)
                  </td>
                  <td className="px-3 py-3" colSpan={3}>
                    —
                  </td>
                  {primaryLeaveTypes.map((lt) => (
                    <td key={lt.leaveTypeId} className="px-3 py-3 text-right font-mono text-blue-300">
                      {totals.typeDaysMap[lt.leaveTypeId] || 0}d
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right font-mono text-emerald-400 text-sm">
                    {totals.sumTotalDays}d
                  </td>
                  <td className="px-3 py-3" colSpan={2}></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
