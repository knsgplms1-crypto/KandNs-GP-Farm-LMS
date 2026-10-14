import React, { useState, useMemo } from 'react';
import {
  CombinedLeaveTransaction,
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  LeaveRecord,
} from '../../../types';
import { exportReportToExcel, FY_MONTHS, getFinancialYearFromDate } from '../leaveReportUtils';
import { formatDate } from '../../../utils/dateUtils';
import { DateInput } from '../../common/DateInput';
import {
  FileText,
  Download,
  RotateCcw,
  Calendar,
  Building2,
  Users,
  Layers,
  Filter,
  CheckCircle2,
  Clock,
  AlertCircle,
  Tag,
} from 'lucide-react';

interface LeaveTransactionsReportProps {
  transactions: CombinedLeaveTransaction[];
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  isPM: boolean;
  userFarmId: string;
}

// Helper to get local date strings avoiding timezone offset bugs
const getLocalTodayDateStr = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getLocalFirstDayOfCurrentMonthStr = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
};

export const LeaveTransactionsReport: React.FC<LeaveTransactionsReportProps> = ({
  transactions,
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  isPM,
  userFarmId,
}) => {
  // Filters (Defaults: From Date = 1st of current month, To Date = Today)
  const [filterFY, setFilterFY] = useState<string>('ALL');
  const [filterMonth, setFilterMonth] = useState<string>('ALL');
  const [filterDateFrom, setFilterDateFrom] = useState<string>(() => getLocalFirstDayOfCurrentMonthStr());
  const [filterDateTo, setFilterDateTo] = useState<string>(() => getLocalTodayDateStr());
  const [filterFarm, setFilterFarm] = useState<string>(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterEmpQuery, setFilterEmpQuery] = useState<string>('');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterReturnStatus, setFilterReturnStatus] = useState<string>('ALL');

  const handleResetFilters = () => {
    setFilterFY('ALL');
    setFilterMonth('ALL');
    setFilterDateFrom(getLocalFirstDayOfCurrentMonthStr());
    setFilterDateTo(getLocalTodayDateStr());
    setFilterFarm(isPM ? 'ALL' : userFarmId || 'ALL');
    setFilterEmpQuery('');
    setFilterDesignation('ALL');
    setFilterLeaveType('ALL');
    setFilterCategory('ALL');
    setFilterStatus('ALL');
    setFilterReturnStatus('ALL');
  };

  // Filtered dataset
  const filteredData = useMemo(() => {
    return transactions.filter((txn) => {
      // 1. Role Scope
      if (!isPM && userFarmId && txn.farm !== userFarmId) return false;
      if (filterFarm !== 'ALL' && txn.farm !== filterFarm) return false;

      // 2. Financial Year (derived from leaveStartDate)
      const txnFY = getFinancialYearFromDate(txn.leaveStartDate);
      if (filterFY !== 'ALL' && txnFY !== filterFY) return false;

      // 3. Month Filter (matches month of leaveStartDate)
      if (filterMonth !== 'ALL') {
        const month = txn.leaveStartDate ? txn.leaveStartDate.split('-')[1] : '';
        if (month !== filterMonth) return false;
      }

      // 4. Date Range
      if (filterDateFrom && txn.leaveStartDate < filterDateFrom) return false;
      if (filterDateTo && txn.leaveStartDate > filterDateTo) return false;

      // 5. Employee search (ID or Name)
      if (filterEmpQuery.trim()) {
        const q = filterEmpQuery.toLowerCase().trim();
        const matchId = txn.employeeId.toLowerCase().includes(q);
        const matchName = txn.employeeName.toLowerCase().includes(q);
        const matchLeaveId = txn.leaveId.toLowerCase().includes(q);
        if (!matchId && !matchName && !matchLeaveId) return false;
      }

      // 6. Designation
      if (filterDesignation !== 'ALL' && txn.designation !== filterDesignation) return false;

      // 7. Leave Type
      if (filterLeaveType !== 'ALL') {
        const hasLt = txn.leaveTypes?.some((lt) => lt.leaveTypeId === filterLeaveType);
        if (!hasLt) return false;
      }

      // 8. Leave Category
      if (filterCategory !== 'ALL') {
        const matchingTypes = leaveTypes.filter((lt) => lt.category === filterCategory).map((lt) => lt.leaveTypeId);
        const hasCategory = txn.leaveTypes?.some((lt) => matchingTypes.includes(lt.leaveTypeId));
        if (!hasCategory) return false;
      }

      // 9. Leave Status
      if (filterStatus !== 'ALL' && txn.status !== filterStatus) return false;

      // 10. Return Status
      if (filterReturnStatus !== 'ALL') {
        const retStatus = txn.returnDetails?.returnStatus;
        if (filterReturnStatus === 'Not Returned') {
          if (retStatus) return false;
        } else if (retStatus !== filterReturnStatus) {
          return false;
        }
      }

      return true;
    });
  }, [
    transactions,
    filterFY,
    filterMonth,
    filterDateFrom,
    filterDateTo,
    filterFarm,
    filterEmpQuery,
    filterDesignation,
    filterLeaveType,
    filterCategory,
    filterStatus,
    filterReturnStatus,
    isPM,
    userFarmId,
    leaveTypes,
  ]);

  // Primary active leave types to show column breakdowns if present
  const primaryLeaveTypes = useMemo(() => {
    return leaveTypes.slice(0, 6);
  }, [leaveTypes]);

  // Calculations for Totals Row
  const totals = useMemo(() => {
    let totalDays = 0;
    const typeDaysMap: Record<string, number> = {};

    primaryLeaveTypes.forEach((lt) => {
      typeDaysMap[lt.leaveTypeId] = 0;
    });

    filteredData.forEach((row) => {
      totalDays += row.totalLeaveDays || 0;
      row.leaveTypes?.forEach((lt) => {
        if (typeDaysMap[lt.leaveTypeId] !== undefined) {
          typeDaysMap[lt.leaveTypeId] += lt.days || 0;
        }
      });
    });

    return {
      recordCount: filteredData.length,
      totalDays,
      typeDaysMap,
    };
  }, [filteredData, primaryLeaveTypes]);

  // Excel Export Handler
  const handleExportExcel = () => {
    const columns = [
      { header: 'Leave ID', key: 'leaveId', width: 16 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Leave Start Date', key: 'leaveStartDate', width: 14 },
      { header: 'Expected Return', key: 'expectedReturnDate', width: 14 },
      { header: 'Actual Return', key: 'actualReturnDate', width: 14 },
      ...primaryLeaveTypes.map((lt) => ({
        header: `${lt.leaveTypeName} (Days)`,
        key: `type_${lt.leaveTypeId}`,
        width: 14,
        align: 'right' as const,
      })),
      { header: 'Total Leave Days', key: 'totalLeaveDays', width: 16, align: 'right' as const },
      { header: 'Leave Status', key: 'status', width: 14 },
      { header: 'Return Status', key: 'returnStatus', width: 14 },
      { header: 'Remarks', key: 'remarks', width: 25 },
    ];

    const rows = filteredData.map((row) => {
      const typeDays: Record<string, number> = {};
      primaryLeaveTypes.forEach((lt) => {
        const found = row.leaveTypes?.find((c) => c.leaveTypeId === lt.leaveTypeId);
        typeDays[`type_${lt.leaveTypeId}`] = found ? found.days : 0;
      });

      return {
        leaveId: row.leaveId,
        financialYear: getFinancialYearFromDate(row.leaveStartDate),
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        farm: row.farm,
        designation: row.designation,
        leaveStartDate: formatDate(row.leaveStartDate),
        expectedReturnDate: formatDate(row.expectedReturnDate),
        actualReturnDate: row.actualReturnDate || row.returnDetails?.actualReturnDate ? formatDate(row.actualReturnDate || row.returnDetails?.actualReturnDate) : '—',
        ...typeDays,
        totalLeaveDays: row.totalLeaveDays,
        status: row.status,
        returnStatus: row.returnDetails?.returnStatus || (row.status === 'Returned' ? 'Closed' : 'Active / Pending'),
        remarks: row.remarks || '',
      };
    });

    const totalsRow: Record<string, any> = {
      leaveId: 'TOTAL',
      financialYear: '',
      employeeId: '',
      employeeName: `Count: ${totals.recordCount} Transactions`,
      farm: '',
      designation: '',
      leaveStartDate: '',
      expectedReturnDate: '',
      actualReturnDate: '',
      totalLeaveDays: totals.totalDays,
      status: '',
      returnStatus: '',
      remarks: '',
    };

    primaryLeaveTypes.forEach((lt) => {
      totalsRow[`type_${lt.leaveTypeId}`] = totals.typeDaysMap[lt.leaveTypeId] || 0;
    });

    exportReportToExcel({
      reportTitle: 'Leave Transactions Report',
      subTitle: 'Detailed transaction-level leave records with leave type breakdowns',
      appliedFilters: [
        { label: 'Financial Year', value: filterFY },
        { label: 'Month', value: filterMonth !== 'ALL' ? (FY_MONTHS.find((m) => m.value === filterMonth)?.name || filterMonth) : 'ALL' },
        { label: 'Date Range', value: filterDateFrom || filterDateTo ? `${filterDateFrom || 'Start'} to ${filterDateTo || 'End'}` : 'ALL' },
        { label: 'Farm', value: filterFarm },
        { label: 'Employee Query', value: filterEmpQuery },
        { label: 'Designation', value: filterDesignation },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Category', value: filterCategory },
        { label: 'Status', value: filterStatus },
        { label: 'Return Status', value: filterReturnStatus },
      ],
      columns,
      rows,
      totalsRow,
      fileName: 'Leave_Transactions_Report',
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <FileText className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">1. Leave Transactions Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Comprehensive transaction-level reporting of all combined leave requests, dates, leave-type breakdown, and return status.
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

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Transactions</span>
          <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.recordCount}</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Total Leave Days Taken</span>
          <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">{totals.totalDays} Days</span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Active / Scheduled Leaves</span>
          <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">
            {filteredData.filter((r) => r.status === 'Active' || r.status === 'Scheduled').length}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
          <span className="text-[11px] font-medium text-slate-500 block">Completed / Returned</span>
          <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">
            {filteredData.filter((r) => r.status === 'Returned' || !!r.returnDetails).length}
          </span>
        </div>
      </div>

      {/* Filter Section */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
          <Filter className="w-3.5 h-3.5 text-blue-600" />
          <span>Report Filters</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {/* 1. Financial Year */}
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
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          {/* 2. Month */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month</label>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Months</option>
              {FY_MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {/* 3. Farm */}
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

          {/* 4. Employee Search */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Employee ID / Name / Leave ID</label>
            <div className="relative">
              <input
                type="text"
                data-search-box="true"
                value={filterEmpQuery}
                onChange={(e) => setFilterEmpQuery(e.target.value)}
                placeholder="Search EMP or LV..."
                className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>

          {/* 5. Designation */}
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

          {/* 6. Leave Type */}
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

          {/* 7. Leave Category */}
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

          {/* 8. Leave Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Overdue">Overdue</option>
              <option value="Returned">Returned</option>
              <option value="Extended">Extended</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>

          {/* 9. Return Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Return Status</label>
            <select
              value={filterReturnStatus}
              onChange={(e) => setFilterReturnStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Return Statuses</option>
              <option value="On Time">On Time</option>
              <option value="Early">Early</option>
              <option value="Late">Late</option>
              <option value="Not Returned">Not Returned / Pending</option>
            </select>
          </div>

          {/* 10. Date Range */}
          <div className="sm:col-span-2 lg:col-span-3 flex items-center gap-2">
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

      {/* Main Data Table with Totals */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                <th className="px-3.5 py-3 whitespace-nowrap">Leave ID</th>
                <th className="px-3 py-3 whitespace-nowrap">FY</th>
                <th className="px-3 py-3 whitespace-nowrap">Emp ID</th>
                <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                <th className="px-3 py-3 whitespace-nowrap">Designation</th>
                <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                <th className="px-3 py-3 whitespace-nowrap">Actual Return</th>
                {primaryLeaveTypes.map((lt) => (
                  <th key={lt.leaveTypeId} className="px-3 py-3 text-right whitespace-nowrap text-blue-700">
                    {lt.leaveTypeName}
                  </th>
                ))}
                <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Days</th>
                <th className="px-3 py-3 whitespace-nowrap">Leave Status</th>
                <th className="px-3 py-3 whitespace-nowrap">Return Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              {filteredData.length === 0 ? (
                <tr>
                  <td colSpan={11 + primaryLeaveTypes.length} className="py-12 text-center text-slate-400">
                    No leave transaction records match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                filteredData.map((row) => {
                  const fy = getFinancialYearFromDate(row.leaveStartDate);
                  return (
                    <tr key={row.leaveId} className="hover:bg-slate-50/80 transition">
                      <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                        {row.leaveId}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {fy}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                        {row.employeeId}
                      </td>
                      <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                        {row.employeeName}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {row.farm}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {row.designation}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {formatDate(row.leaveStartDate)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {formatDate(row.expectedReturnDate)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {row.actualReturnDate || row.returnDetails?.actualReturnDate ? formatDate(row.actualReturnDate || row.returnDetails?.actualReturnDate) : '—'}
                      </td>
                      {primaryLeaveTypes.map((lt) => {
                        const child = row.leaveTypes?.find((c) => c.leaveTypeId === lt.leaveTypeId);
                        const days = child ? child.days : 0;
                        return (
                          <td key={lt.leaveTypeId} className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                            {days > 0 ? <strong className="text-blue-700">{days}</strong> : <span className="text-slate-300">0</span>}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {row.totalLeaveDays}d
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            row.status === 'Active'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : row.status === 'Overdue'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : row.status === 'Returned'
                              ? 'bg-slate-100 text-slate-700 border-slate-300'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-[11px] text-slate-600">
                        {row.returnDetails?.returnStatus ? (
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              row.returnDetails.returnStatus === 'On Time'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : row.returnDetails.returnStatus === 'Early'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {row.returnDetails.returnStatus}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* TOTAL / GRAND TOTAL ROW */}
            {filteredData.length > 0 && (
              <tfoot>
                <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                  <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={3}>
                    TOTAL ({totals.recordCount} Records)
                  </td>
                  <td className="px-3 py-3" colSpan={6}>
                    —
                  </td>
                  {primaryLeaveTypes.map((lt) => (
                    <td key={lt.leaveTypeId} className="px-3 py-3 text-right font-mono text-blue-300">
                      {totals.typeDaysMap[lt.leaveTypeId] || 0}d
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right font-mono text-emerald-400 text-sm">
                    {totals.totalDays} Days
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
