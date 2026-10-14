import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  LeaveRecord,
  LeaveClosure,
  CombinedLeaveTransaction,
} from '../../../types';
import { exportReportToExcel, FY_MONTHS, getFinancialYearFromDate } from '../leaveReportUtils';
import { formatDate } from '../../../utils/dateUtils';
import { DateInput } from '../../common/DateInput';
import {
  CheckCircle2,
  Download,
  RotateCcw,
  Filter,
  Clock,
  AlertCircle,
  Building2,
  Users,
} from 'lucide-react';

interface LeaveClosureReturnReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  leaveClosures: LeaveClosure[];
  leaveRecords: LeaveRecord[];
  transactions: CombinedLeaveTransaction[];
  isPM: boolean;
  userFarmId: string;
}

export const LeaveClosureReturnReport: React.FC<LeaveClosureReturnReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  leaveClosures,
  leaveRecords,
  transactions,
  isPM,
  userFarmId,
}) => {
  // Filters
  const [filterFY, setFilterFY] = useState<string>('ALL');
  const [filterMonth, setFilterMonth] = useState<string>('ALL');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterReturnStatus, setFilterReturnStatus] = useState<string>('ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');

  const handleResetFilters = () => {
    setFilterFY('ALL');
    setFilterMonth('ALL');
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterReturnStatus('ALL');
    setFilterEmpQuery('');
  };

  // Build unified closure rows by cross-referencing closures and leave records/transactions
  const closureRows = useMemo(() => {
    // Map transactions / leave records for fast lookup
    const txnMap = new Map<string, CombinedLeaveTransaction>();
    transactions.forEach((t) => txnMap.set(t.leaveId, t));

    const recMap = new Map<string, LeaveRecord>();
    leaveRecords.forEach((r) => recMap.set(r.leaveId, r));

    const empMap = new Map<string, Employee>();
    employees.forEach((e) => empMap.set(e.employeeId, e));

    return leaveClosures
      .filter((c) => {
        const txn = txnMap.get(c.leaveId);
        const rec = recMap.get(c.leaveId);
        const emp = empMap.get(c.employeeId);
        const farmId = rec?.farmId || txn?.farm || emp?.farm || '';
        const designation = rec?.designation || txn?.designation || emp?.designation || '';

        // Role farm restriction
        if (!isPM && userFarmId && farmId !== userFarmId) return false;
        if (filterFarm !== 'ALL' && farmId !== filterFarm) return false;

        // FY filter
        const fy = getFinancialYearFromDate(c.actualReturnDate || c.closureDate || c.leaveStartDate);
        if (filterFY !== 'ALL' && fy !== filterFY) return false;

        // Month filter
        if (filterMonth !== 'ALL') {
          const date = c.actualReturnDate || c.closureDate;
          const month = date ? date.split('-')[1] : '';
          if (month !== filterMonth) return false;
        }

        // Date range
        const checkDate = c.actualReturnDate || c.closureDate;
        if (filterDateFrom && checkDate < filterDateFrom) return false;
        if (filterDateTo && checkDate > filterDateTo) return false;

        // Designation
        if (filterDesignation !== 'ALL' && designation !== filterDesignation) return false;

        // Return status
        if (filterReturnStatus !== 'ALL' && c.returnStatus !== filterReturnStatus) return false;

        // Leave type filter
        if (filterLeaveType !== 'ALL') {
          const hasLt = rec?.selectedLeaveTypes?.some((s) => s.leaveTypeId === filterLeaveType) ||
            txn?.leaveTypes?.some((s) => s.leaveTypeId === filterLeaveType);
          if (!hasLt) return false;
        }

        // Search query
        if (filterEmpQuery.trim()) {
          const q = filterEmpQuery.toLowerCase().trim();
          const matchId = c.employeeId.toLowerCase().includes(q);
          const matchName = (rec?.employeeName || txn?.employeeName || emp?.employeeName || '').toLowerCase().includes(q);
          const matchLeaveId = c.leaveId.toLowerCase().includes(q);
          if (!matchId && !matchName && !matchLeaveId) return false;
        }

        return true;
      })
      .map((c) => {
        const txn = txnMap.get(c.leaveId);
        const rec = recMap.get(c.leaveId);
        const emp = empMap.get(c.employeeId);

        const empName = rec?.employeeName || txn?.employeeName || emp?.employeeName || 'Staff Member';
        const farmId = rec?.farmId || txn?.farm || emp?.farm || '';
        const designation = rec?.designation || txn?.designation || emp?.designation || '';
        const totalDays = rec?.totalLeaveDays || txn?.totalLeaveDays || 0;

        const typesStr = rec?.selectedLeaveTypes?.map((s) => `${s.leaveTypeName}: ${s.days}d`).join(', ') ||
          txn?.leaveTypes?.map((s) => `${s.leaveTypeName}: ${s.days}d`).join(', ') || 'Standard';

        // Calculate early or late difference in days
        let diffDays = 0;
        if (c.expectedReturnDate && c.actualReturnDate) {
          const expected = new Date(c.expectedReturnDate).getTime();
          const actual = new Date(c.actualReturnDate).getTime();
          diffDays = Math.round((actual - expected) / (1000 * 60 * 60 * 24));
        }

        return {
          returnId: c.returnId,
          leaveId: c.leaveId,
          employeeId: c.employeeId,
          employeeName: empName,
          farm: farmId,
          designation,
          leaveStartDate: c.leaveStartDate,
          expectedReturnDate: c.expectedReturnDate,
          actualReturnDate: c.actualReturnDate,
          leaveTypesBreakdown: typesStr,
          totalLeaveDays: totalDays,
          returnStatus: c.returnStatus,
          diffDays,
          overdueDays: c.overdueDays || (c.returnStatus === 'Late' ? Math.max(diffDays, 0) : 0),
          unusedDaysRestored: c.unusedDaysRestored || (c.returnStatus === 'Early' ? Math.abs(Math.min(diffDays, 0)) : 0),
          closedBy: c.closedBy || 'Supervisor',
          closureDate: c.closureDate || c.actualReturnDate,
          remarks: c.remarks || '',
        };
      });
  }, [
    leaveClosures,
    transactions,
    leaveRecords,
    employees,
    filterFY,
    filterMonth,
    filterDateFrom,
    filterDateTo,
    filterFarm,
    filterDesignation,
    filterLeaveType,
    filterReturnStatus,
    filterEmpQuery,
    isPM,
    userFarmId,
  ]);

  // Totals calculation
  const totals = useMemo(() => {
    let sumTotalDays = 0;
    let sumRestoredDays = 0;
    let sumOverdueDays = 0;
    let onTimeCount = 0;
    let earlyCount = 0;
    let lateCount = 0;

    closureRows.forEach((r) => {
      sumTotalDays += r.totalLeaveDays;
      sumRestoredDays += r.unusedDaysRestored;
      sumOverdueDays += r.overdueDays;

      if (r.returnStatus === 'On Time') onTimeCount += 1;
      else if (r.returnStatus === 'Early') earlyCount += 1;
      else if (r.returnStatus === 'Late') lateCount += 1;
    });

    return {
      closureCount: closureRows.length,
      sumTotalDays,
      sumRestoredDays,
      sumOverdueDays,
      onTimeCount,
      earlyCount,
      lateCount,
    };
  }, [closureRows]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Return ID', key: 'returnId', width: 14 },
      { header: 'Leave ID', key: 'leaveId', width: 14 },
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Start Date', key: 'leaveStartDate', width: 14 },
      { header: 'Expected Return', key: 'expectedReturnDate', width: 14 },
      { header: 'Actual Return', key: 'actualReturnDate', width: 14 },
      { header: 'Leave Type Breakdown', key: 'leaveTypesBreakdown', width: 25 },
      { header: 'Total Leave Days', key: 'totalLeaveDays', width: 16, align: 'right' as const },
      { header: 'Return Status', key: 'returnStatus', width: 14 },
      { header: 'Days Difference', key: 'diffDays', width: 14, align: 'right' as const },
      { header: 'Restored Days', key: 'unusedDaysRestored', width: 14, align: 'right' as const },
      { header: 'Overdue Days', key: 'overdueDays', width: 14, align: 'right' as const },
      { header: 'Closed By', key: 'closedBy', width: 18 },
      { header: 'Closure Date', key: 'closureDate', width: 14 },
      { header: 'Remarks', key: 'remarks', width: 25 },
    ];

    const rows = closureRows.map((r) => ({
      returnId: r.returnId,
      leaveId: r.leaveId,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      farm: r.farm,
      designation: r.designation,
      leaveStartDate: formatDate(r.leaveStartDate),
      expectedReturnDate: formatDate(r.expectedReturnDate),
      actualReturnDate: formatDate(r.actualReturnDate),
      leaveTypesBreakdown: r.leaveTypesBreakdown,
      totalLeaveDays: r.totalLeaveDays,
      returnStatus: r.returnStatus,
      diffDays: r.diffDays > 0 ? `+${r.diffDays}d` : r.diffDays < 0 ? `${r.diffDays}d` : '0d',
      unusedDaysRestored: r.unusedDaysRestored,
      overdueDays: r.overdueDays,
      closedBy: r.closedBy,
      closureDate: formatDate(r.closureDate),
      remarks: r.remarks,
    }));

    const totalsRow: Record<string, any> = {
      returnId: 'TOTAL',
      leaveId: '',
      employeeId: '',
      employeeName: `Count: ${totals.closureCount} Closures`,
      farm: '',
      designation: '',
      leaveStartDate: '',
      expectedReturnDate: '',
      actualReturnDate: '',
      leaveTypesBreakdown: '',
      totalLeaveDays: totals.sumTotalDays,
      returnStatus: '',
      diffDays: '',
      unusedDaysRestored: totals.sumRestoredDays,
      overdueDays: totals.sumOverdueDays,
      closedBy: '',
      closureDate: '',
      remarks: '',
    };

    exportReportToExcel({
      reportTitle: 'Leave Closure / Return Report',
      subTitle: 'Institutional log of leave closures, actual employee returns, restored balances, and overdue days',
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Month', value: filterMonth !== 'ALL' ? (FY_MONTHS.find((m) => m.value === filterMonth)?.name || filterMonth) : 'ALL' },
        { label: 'Date Range', value: filterDateFrom || filterDateTo ? `${filterDateFrom || 'Start'} to ${filterDateTo || 'End'}` : 'ALL' },
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Return Status', value: filterReturnStatus },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Employee Query', value: filterEmpQuery },
      ],
      columns,
      rows,
      totalsRow,
      fileName: 'Leave_Closure_Return_Report',
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <CheckCircle2 className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">10. Leave Closure / Return Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Official record of employee duty resumes, verifying punctual vs early vs late arrivals, balance restoration, and penalty overdues.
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
          <span className="text-[11px] font-medium text-slate-500 block">Total Completed Returns</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.closureCount}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">On-Time Returns</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.onTimeCount}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Early Returns (Restored Days)</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">
            {totals.earlyCount} ({totals.sumRestoredDays}d)
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Late Returns (Overdue Days)</span>
          <span className="text-lg font-mono font-bold text-rose-600 mt-0.5 block">
            {totals.lateCount} ({totals.sumOverdueDays}d)
          </span>
        </div>
      </div>

      {/* Filters Bar */}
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
              <option value="ALL">All Financial Years</option>
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Return Status</label>
            <select
              value={filterReturnStatus}
              onChange={(e) => setFilterReturnStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Return Statuses</option>
              <option value="On Time">On Time</option>
              <option value="Early">Early (Unused Days Restored)</option>
              <option value="Late">Late (Overdue Days)</option>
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

          <div className="sm:col-span-2 flex items-center gap-2">
            <div className="w-1/2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Date Range: From</label>
              <DateInput
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none"
              />
            </div>
            <div className="w-1/2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">To</label>
              <DateInput
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none"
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
                <th className="px-3 py-3 whitespace-nowrap">Return ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Emp ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                <th className="px-3 py-3 whitespace-nowrap">Actual Return</th>
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Days</th>
                <th className="px-3 py-3 whitespace-nowrap">Return Status</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Restored</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Overdue</th>
                <th className="px-3 py-3 whitespace-nowrap">Closed By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {closureRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-slate-400">
                    No closed leave / return records found matching the filter criteria.
                  </td>
                </tr>
              ) : (
                closureRows.map((r) => (
                  <tr key={r.returnId || r.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">{r.leaveId}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-500 text-[11px] whitespace-nowrap">{r.returnId}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {r.employeeId}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{r.employeeName}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.farm}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(r.leaveStartDate)}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(r.expectedReturnDate)}</td>
                    <td className="px-3 py-2.5 font-mono font-bold text-slate-900 whitespace-nowrap">{formatDate(r.actualReturnDate)}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.totalLeaveDays}d
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                          r.returnStatus === 'On Time'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : r.returnStatus === 'Early'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {r.returnStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-blue-700 whitespace-nowrap">
                      {r.unusedDaysRestored > 0 ? `+${r.unusedDaysRestored}d` : '0d'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-rose-600 whitespace-nowrap">
                      {r.overdueDays > 0 ? `${r.overdueDays}d` : '0d'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 text-[11px] whitespace-nowrap">{r.closedBy}</td>
                  </tr>
                ))
              )}
            </tbody>

            {/* TOTALS */}
            {closureRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={4}>
                    TOTAL ({totals.closureCount} Closed Leaves)
                  </td>
                  <td className="px-3 py-3" colSpan={4}>
                    —
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-white">{totals.sumTotalDays}d</td>
                  <td className="px-3 py-3"></td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">+{totals.sumRestoredDays}d</td>
                  <td className="px-3 py-3 text-right font-mono text-rose-300">{totals.sumOverdueDays}d</td>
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
