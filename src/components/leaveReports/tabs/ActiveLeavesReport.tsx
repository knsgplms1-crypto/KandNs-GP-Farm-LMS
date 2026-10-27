import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  LeaveRecord,
  CombinedLeaveTransaction,
} from '../../../types';
import { exportReportToExcel } from '../leaveReportUtils';
import { formatDate } from '../../../utils/dateUtils';
import {
  Clock,
  Download,
  RotateCcw,
  Filter,
  UserCheck,
  AlertCircle,
  Building2,
  Users,
  Layers,
  Calendar,
} from 'lucide-react';

interface ActiveLeavesReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  leaveRecords: LeaveRecord[];
  transactions: CombinedLeaveTransaction[];
  isPM: boolean;
  userFarmId: string;
}

export const ActiveLeavesReport: React.FC<ActiveLeavesReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  leaveRecords,
  transactions,
  isPM,
  userFarmId,
}) => {
  // Filters
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');

  const handleResetFilters = () => {
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterCategory('ALL');
    setFilterStatus('ALL');
    setFilterEmpQuery('');
  };

  const todayStr = new Date().toISOString().split('T')[0];

  // Scoped employees (for Duty / Leave counts)
  const scopedEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
      if (filterDesignation !== 'ALL' && emp.designation !== filterDesignation) return false;
      return true;
    });
  }, [employees, filterFarm, filterDesignation, isPM, userFarmId]);

  // Active leave records (Status Active, Scheduled, Overdue)
  const activeLeaveRows = useMemo(() => {
    return transactions
      .filter((txn) => {
        // Must be unreturned / active status
        const isActiveState = txn.status === 'Active' || txn.status === 'Scheduled' || txn.status === 'Overdue' || txn.status === 'Extended';
        if (!isActiveState) return false;

        // Role farm restriction
        if (!isPM && userFarmId && txn.farm !== userFarmId) return false;
        if (filterFarm !== 'ALL' && txn.farm !== filterFarm) return false;
        if (filterDesignation !== 'ALL' && txn.designation !== filterDesignation) return false;

        // Leave type filter
        if (filterLeaveType !== 'ALL') {
          const hasLt = txn.leaveTypes?.some((lt) => lt.leaveTypeId === filterLeaveType);
          if (!hasLt) return false;
        }

        // Category filter
        if (filterCategory !== 'ALL') {
          const matchingTypes = leaveTypes.filter((lt) => lt.category === filterCategory).map((lt) => lt.leaveTypeId);
          const hasCategory = txn.leaveTypes?.some((lt) => matchingTypes.includes(lt.leaveTypeId));
          if (!hasCategory) return false;
        }

        // Status filter
        if (filterStatus !== 'ALL' && txn.status !== filterStatus) return false;

        // Search query
        if (filterEmpQuery.trim()) {
          const q = filterEmpQuery.toLowerCase().trim();
          const matchId = txn.employeeId.toLowerCase().includes(q);
          const matchName = txn.employeeName.toLowerCase().includes(q);
          const matchLeaveId = txn.leaveId.toLowerCase().includes(q);
          if (!matchId && !matchName && !matchLeaveId) return false;
        }

        return true;
      })
      .map((txn) => {
        // Calculate days completed so far
        const start = new Date(txn.leaveStartDate);
        const today = new Date(todayStr);
        let daysCompleted = 0;
        if (today >= start) {
          const diffTime = today.getTime() - start.getTime();
          daysCompleted = Math.floor(diffTime / (1000 * 60 * 60 * 24)) + 1;
        }
        const total = txn.totalLeaveDays || 1;
        const clampedCompleted = Math.min(Math.max(daysCompleted, 0), total);
        const daysRemaining = Math.max(total - clampedCompleted, 0);

        // Formatted types string
        const typesStr = txn.leaveTypes?.map((c) => `${c.leaveTypeName}: ${c.days}d`).join(', ') || 'General';

        return {
          leaveId: txn.leaveId,
          employeeId: txn.employeeId,
          employeeName: txn.employeeName,
          farm: txn.farm,
          designation: txn.designation,
          leaveStartDate: txn.leaveStartDate,
          expectedReturnDate: txn.expectedReturnDate,
          leaveTypesBreakdown: typesStr,
          totalLeaveDays: total,
          daysCompleted: clampedCompleted,
          daysRemaining,
          status: txn.status,
          relief: txn.relief || 'Not Required',
          sanctioned: txn.sanctioned || 'Sanctioned',
        };
      });
  }, [
    transactions,
    filterFarm,
    filterDesignation,
    filterLeaveType,
    filterCategory,
    filterStatus,
    filterEmpQuery,
    isPM,
    userFarmId,
    leaveTypes,
    todayStr,
  ]);

  // Overall Totals & KPI Counters
  const totals = useMemo(() => {
    let totalDays = 0;
    let totalCompleted = 0;
    let totalRemaining = 0;

    activeLeaveRows.forEach((r) => {
      totalDays += r.totalLeaveDays;
      totalCompleted += r.daysCompleted;
      totalRemaining += r.daysRemaining;
    });

    const totalEmployees = scopedEmployees.length;
    const employeesOnLeave = scopedEmployees.filter(
      (e) => (e.dutyStatus || (e.employeeStatus as string)) === 'On Leave' || (e.dutyStatus || (e.employeeStatus as string)) === 'Overdue'
    ).length;
    const employeesOnDuty = scopedEmployees.filter(
      (e) => (e.dutyStatus || (e.employeeStatus as string)) === 'Present / On Duty' || (e.dutyStatus || (e.employeeStatus as string)) === 'Present/Active'
    ).length;
    const overdueCount = activeLeaveRows.filter((r) => r.status === 'Overdue').length;

    return {
      activeRecordsCount: activeLeaveRows.length,
      totalDays,
      totalCompleted,
      totalRemaining,
      totalEmployees,
      employeesOnLeave,
      employeesOnDuty,
      overdueCount,
    };
  }, [activeLeaveRows, scopedEmployees]);

  // Export to Excel
  const handleExportExcel = () => {
    const columns = [
      { header: 'Leave ID', key: 'leaveId', width: 14 },
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Leave Start Date', key: 'leaveStartDate', width: 14 },
      { header: 'Expected Return Date', key: 'expectedReturnDate', width: 16 },
      { header: 'Leave Types Breakdown', key: 'leaveTypesBreakdown', width: 25 },
      { header: 'Total Leave Days', key: 'totalLeaveDays', width: 16, align: 'right' as const },
      { header: 'Days Completed', key: 'daysCompleted', width: 14, align: 'right' as const },
      { header: 'Days Remaining', key: 'daysRemaining', width: 14, align: 'right' as const },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Relief Status', key: 'relief', width: 16 },
      { header: 'Sanction Status', key: 'sanctioned', width: 16 },
    ];

    const rows = activeLeaveRows.map((r) => ({
      leaveId: r.leaveId,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      farm: r.farm,
      designation: r.designation,
      leaveStartDate: formatDate(r.leaveStartDate),
      expectedReturnDate: formatDate(r.expectedReturnDate),
      leaveTypesBreakdown: r.leaveTypesBreakdown,
      totalLeaveDays: r.totalLeaveDays,
      daysCompleted: r.daysCompleted,
      daysRemaining: r.daysRemaining,
      status: r.status,
      relief: r.relief,
      sanctioned: r.sanctioned,
    }));

    const totalsRow: Record<string, any> = {
      leaveId: 'TOTAL',
      employeeId: '',
      employeeName: `Count: ${totals.activeRecordsCount} Active Leaves`,
      farm: '',
      designation: '',
      leaveStartDate: '',
      expectedReturnDate: '',
      leaveTypesBreakdown: '',
      totalLeaveDays: totals.totalDays,
      daysCompleted: totals.totalCompleted,
      daysRemaining: totals.totalRemaining,
      status: '',
      relief: '',
      sanctioned: '',
    };

    exportReportToExcel({
      reportTitle: 'Active Leaves Report',
      subTitle: `Employees currently on active or scheduled leave as of ${todayStr}`,
      appliedFilters: [
        { label: 'Farm', value: filterFarm },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Category', value: filterCategory },
        { label: 'Status', value: filterStatus },
        { label: 'Employee Query', value: filterEmpQuery },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Active_Leaves_Report_${todayStr}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Clock className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">5. Active Leaves Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Real-time roster of employees currently on sanctioned leave, tracking departure date, expected return, elapsed days, and overdue status.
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
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.totalEmployees}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Employees On Duty</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">{totals.employeesOnDuty}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Employees Currently On Leave</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.activeRecordsCount}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Overdue Leave Cases</span>
          <span className="text-lg font-mono font-bold text-rose-600 mt-0.5 block">{totals.overdueCount}</span>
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
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Active Statuses</option>
              <option value="Active">Active</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Overdue">Overdue</option>
              <option value="Extended">Extended</option>
            </select>
          </div>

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
                <th className="px-3.5 py-3 whitespace-nowrap">Leave ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Emp ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                <th className="px-3 py-3 whitespace-nowrap">Designation</th>
                <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                <th className="px-3 py-3 whitespace-nowrap">Leave Type(s)</th>
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Days</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700">Elapsed Days</th>
                <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700">Days Left</th>
                <th className="px-3 py-3 whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {activeLeaveRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-slate-400">
                    No active leave records found matching the filter criteria.
                  </td>
                </tr>
              ) : (
                activeLeaveRows.map((r) => (
                  <tr key={r.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">{r.leaveId}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {r.employeeId}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">{r.employeeName}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.farm}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{r.designation}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(r.leaveStartDate)}</td>
                    <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {formatDate(r.expectedReturnDate)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{r.leaveTypesBreakdown}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {r.totalLeaveDays}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                      {r.daysCompleted}d
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-emerald-700 whitespace-nowrap">
                      {r.daysRemaining}d
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          r.status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : r.status === 'Overdue'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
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
            {activeLeaveRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={5}>
                    TOTAL ({totals.activeRecordsCount} Active Leaves)
                  </td>
                  <td className="px-3 py-3" colSpan={3}>
                    —
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-white">{totals.totalDays}d</td>
                  <td className="px-3 py-3 text-right font-mono text-blue-300">{totals.totalCompleted}d</td>
                  <td className="px-3 py-3 text-right font-mono text-emerald-400">{totals.totalRemaining}d</td>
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
