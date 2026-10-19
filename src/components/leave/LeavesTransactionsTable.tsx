import React, { useState, useMemo } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import {
  formatDate,
  formatMonthYearDisplay,
  getCurrentMonthYearToken,
  isLeaveOverlappingMonthRange,
  calculateLeaveEndDate,
} from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus, getFinancialYearFromDate } from '../../utils/leaveCalculations';
import { MonthYearPicker } from '../common/MonthYearPicker';
import {
  History,
  Printer,
  Copy,
  Check,
  Eye,
  Filter,
  X,
  Calendar,
  Building2,
  ChevronLeft,
  ChevronRight,
  Layers,
  FileText,
  User,
  Clock,
  ArrowUpDown,
  CheckCircle2,
  AlertCircle,
  Trash2,
  CheckSquare,
} from 'lucide-react';

interface LeavesTransactionsTableProps {
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures?: LeaveClosure[];
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  onView: (record: LeaveRecord) => void;
  onReturn?: (record: LeaveRecord) => void;
  onDelete: (record: LeaveRecord) => void;
}

export const LeavesTransactionsTable: React.FC<LeavesTransactionsTableProps> = ({
  leaveRecords,
  allExtensions,
  allClosures = [],
  employees,
  farms,
  leaveTypes,
  isPM,
  isGuest,
  userFarmId,
  onView,
  onReturn,
  onDelete,
}) => {
  // Default both filters to current calendar month and year (e.g. "2026-10" / "Oct 2026")
  const defaultCurrentMonth = useMemo(() => getCurrentMonthYearToken(), []);

  // Search and filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [closureStatusFilter, setClosureStatusFilter] = useState<'ALL' | 'Closed' | 'Pending'>('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');
  const [fyFilter, setFyFilter] = useState('ALL');
  const [monthFrom, setMonthFrom] = useState<string>(defaultCurrentMonth);
  const [monthTo, setMonthTo] = useState<string>(defaultCurrentMonth);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Month range validity
  const isInvalidMonthRange = Boolean(monthFrom && monthTo && monthFrom > monthTo);

  // Sorting
  const [sortField, setSortField] = useState<'date' | 'employee' | 'employeeId' | 'days' | 'status'>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Detail Modal for a single transaction
  const [inspectRecord, setInspectRecord] = useState<LeaveRecord | null>(null);

  const handleCopyId = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setFarmFilter(isPM ? 'ALL' : userFarmId || 'ALL');
    setStatusFilter('ALL');
    setClosureStatusFilter('ALL');
    setLeaveTypeFilter('ALL');
    setFyFilter('ALL');
    setMonthFrom(defaultCurrentMonth);
    setMonthTo(defaultCurrentMonth);
    setCurrentPage(1);
  };

  // Unique Financial Years from leave records
  const availableFYs = useMemo(() => {
    const s = new Set<string>();
    leaveRecords.forEach((r) => {
      if (r.leaveStartDate) {
        s.add(getFinancialYearFromDate(r.leaveStartDate));
      }
    });
    return Array.from(s).sort().reverse();
  }, [leaveRecords]);

  // Map of closures keyed by leaveId for quick O(1) lookup
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c.leaveId) map.set(c.leaveId, c);
    });
    return map;
  }, [allClosures]);

  // Extensions grouped by leaveId
  const extensionsMap = useMemo(() => {
    const map = new Map<string, LeaveExtension[]>();
    allExtensions.forEach((ext) => {
      if (ext.leaveId) {
        const arr = map.get(ext.leaveId) || [];
        arr.push(ext);
        map.set(ext.leaveId, arr);
      }
    });
    return map;
  }, [allExtensions]);

  // Filtered dataset across ALL historical transactions
  const filteredRecords = useMemo(() => {
    return leaveRecords.filter((rec) => {
      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
      const closure = closureMap.get(rec.leaveId);
      const isClosed = liveStatus === 'Returned' || liveStatus === 'Closed' || !!closure;

      // 1. Farm scope
      if (!isPM && userFarmId && rec.farmId !== userFarmId) return false;
      if (farmFilter !== 'ALL' && rec.farmId !== farmFilter) return false;

      // 2. Status filter
      if (statusFilter !== 'ALL' && liveStatus !== statusFilter) return false;

      // 3. Closure Status filter
      if (closureStatusFilter === 'Closed' && !isClosed) return false;
      if (closureStatusFilter === 'Pending' && isClosed) return false;

      // 4. Financial Year filter
      if (fyFilter !== 'ALL') {
        const fy = getFinancialYearFromDate(rec.leaveStartDate);
        if (fy !== fyFilter) return false;
      }

      // 5. Leave Type filter
      if (leaveTypeFilter !== 'ALL') {
        const hasLt = rec.selectedLeaveTypes?.some((s) => s.leaveTypeId === leaveTypeFilter);
        if (!hasLt) return false;
      }

      // 6. Month Range Filter (Overlap Check)
      if (isInvalidMonthRange) {
        return false;
      }
      if (monthFrom && monthTo) {
        if (!isLeaveOverlappingMonthRange(rec, monthFrom, monthTo)) {
          return false;
        }
      }

      // 7. Search query
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchId = rec.leaveId?.toLowerCase().includes(q);
        const matchEmpId = rec.employeeId?.toLowerCase().includes(q);
        const matchEmpName = rec.employeeName?.toLowerCase().includes(q);
        const matchDesig = rec.designation?.toLowerCase().includes(q);
        const matchFarm = rec.farmId?.toLowerCase().includes(q);
        const matchClosureId = closure?.returnId?.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchEmpName && !matchDesig && !matchFarm && !matchClosureId) {
          return false;
        }
      }

      return true;
    });
  }, [
    leaveRecords,
    allClosures,
    closureMap,
    isPM,
    userFarmId,
    farmFilter,
    statusFilter,
    closureStatusFilter,
    fyFilter,
    leaveTypeFilter,
    monthFrom,
    monthTo,
    isInvalidMonthRange,
    searchTerm,
  ]);

  // Sorted dataset
  const sortedRecords = useMemo(() => {
    return [...filteredRecords].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'date') {
        const dateA = a.createdDate || a.leaveStartDate || '';
        const dateB = b.createdDate || b.leaveStartDate || '';
        cmp = dateA.localeCompare(dateB);
      } else if (sortField === 'employee') {
        cmp = (a.employeeName || '').localeCompare(b.employeeName || '');
      } else if (sortField === 'employeeId') {
        const idA = a.employeeId || employees.find((e) => e.employeeName === a.employeeName)?.employeeId || '';
        const idB = b.employeeId || employees.find((e) => e.employeeName === b.employeeName)?.employeeId || '';
        cmp = idA.localeCompare(idB);
      } else if (sortField === 'days') {
        cmp = (a.totalLeaveDays || 0) - (b.totalLeaveDays || 0);
      } else if (sortField === 'status') {
        const stA = getAuthoritativeLeaveStatus(a, allClosures);
        const stB = getAuthoritativeLeaveStatus(b, allClosures);
        cmp = stA.localeCompare(stB);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filteredRecords, sortField, sortOrder, allClosures, employees]);

  // Pagination calculation
  const totalRecords = sortedRecords.length;
  const totalPages = Math.ceil(totalRecords / pageSize) || 1;
  const clampedPage = Math.min(currentPage, totalPages);
  const startIndex = (clampedPage - 1) * pageSize;
  const paginatedRecords = sortedRecords.slice(startIndex, startIndex + pageSize);

  const toggleSort = (field: 'date' | 'employee' | 'employeeId' | 'days' | 'status') => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  return (
    <div className="space-y-4">
      {/* Container */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-blue-600" />
              Leaves Transactions
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {totalRecords} Historical Records
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comprehensive audit trail of all persisted leave transactions, extensions, and completed returns.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Audit</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Search */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / Leave ID</label>
              <div className="relative">
                <input
                  type="text"
                  data-search-box="true"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="ID, Name, Leave ID, Closure..."
                  className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>

            {/* Farm Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
              <select
                value={farmFilter}
                disabled={!isPM}
                onChange={(e) => {
                  setFarmFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
              >
                {isPM && <option value="ALL">All Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* Financial Year Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
              <select
                value={fyFilter}
                onChange={(e) => {
                  setFyFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Financial Years</option>
                {availableFYs.map((fy) => (
                  <option key={fy} value={fy}>
                    {fy}
                  </option>
                ))}
              </select>
            </div>

            {/* Leave Type Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type</label>
              <select
                value={leaveTypeFilter}
                onChange={(e) => {
                  setLeaveTypeFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Leave Types</option>
                {leaveTypes.map((lt) => (
                  <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                    {lt.leaveTypeName} ({lt.leaveCode || lt.leaveTypeId})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 border-t border-slate-200/60">
            {/* Status Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Status</label>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Returned">Returned / Closed</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Overdue">Overdue</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>

            {/* Closure Status */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Closure Status</label>
              <select
                value={closureStatusFilter}
                onChange={(e) => {
                  setClosureStatusFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Closure Records</option>
                <option value="Closed">Formally Closed</option>
                <option value="Pending">Open / Pending Closure</option>
              </select>
            </div>

            {/* Month From */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month From</label>
              <MonthYearPicker
                value={monthFrom}
                onChange={(val) => {
                  setMonthFrom(val);
                  setCurrentPage(1);
                }}
                data-testid="month-from-picker"
                placeholder="Month From"
              />
            </div>

            {/* Month To & Clear */}
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month To</label>
                <MonthYearPicker
                  value={monthTo}
                  onChange={(val) => {
                    setMonthTo(val);
                    setCurrentPage(1);
                  }}
                  data-testid="month-to-picker"
                  placeholder="Month To"
                />
              </div>

              <button
                type="button"
                onClick={handleClearFilters}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 rounded-xl text-xs font-semibold transition shrink-0 cursor-pointer h-[34px]"
                title="Reset all filters"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Validation message if Month From is after Month To */}
          {isInvalidMonthRange && (
            <div className="flex items-center justify-between gap-2 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>
                  <strong>Invalid Month Range:</strong> Month From (
                  <span className="font-semibold">{formatMonthYearDisplay(monthFrom)}</span>) cannot be later than
                  Month To (<span className="font-semibold">{formatMonthYearDisplay(monthTo)}</span>).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMonthTo(monthFrom)}
                className="text-xs font-semibold underline text-rose-700 hover:text-rose-900 cursor-pointer shrink-0"
              >
                Set Month To to {formatMonthYearDisplay(monthFrom)}
              </button>
            </div>
          )}
        </div>

        {/* Transactions Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold select-none">
                  <th className="px-3.5 py-3">Leave ID</th>
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => toggleSort('employeeId')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee ID</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('employee')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3">Farm</th>
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('date')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Start Date</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3">Leave End Date</th>
                  <th className="px-3 py-3">Expected Return</th>
                  <th className="px-3 py-3">Actual Return</th>
                  <th
                    className="px-3 py-3 text-right cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('days')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Days</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('status')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Status</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3">Closure Reference</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {isInvalidMonthRange ? (
                  <tr>
                    <td colSpan={12} className="py-12 text-center text-slate-500">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <AlertCircle className="w-8 h-8 text-rose-500" />
                        <p className="text-sm font-semibold text-rose-700">Invalid Month Range</p>
                        <p className="text-xs text-slate-500 max-w-md">
                          Month From ({formatMonthYearDisplay(monthFrom)}) cannot be later than Month To (
                          {formatMonthYearDisplay(monthTo)}). Please adjust the month range to view transactions.
                        </p>
                        <button
                          type="button"
                          onClick={() => setMonthTo(monthFrom)}
                          className="mt-1 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl cursor-pointer transition shadow-xs"
                        >
                          Align Month To with Month From
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : paginatedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-12 text-center text-slate-400 italic">
                      No leave transactions found matching current criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedRecords.map((rec) => {
                    const closure = closureMap.get(rec.leaveId);
                    const linkedExts = extensionsMap.get(rec.leaveId) || [];
                    const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
                    const isClosed = liveStatus === 'Returned' || liveStatus === 'Closed' || !!closure;
                    const isApplicableForReturn =
                      !isGuest &&
                      !isClosed &&
                      liveStatus !== 'Cancelled' &&
                      (isPM || !userFarmId || rec.farmId === userFarmId);

                    const authoritativeEmployeeId =
                      rec.employeeId ||
                      employees.find((e) => e.employeeName === rec.employeeName)?.employeeId ||
                      '—';

                    return (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Leave ID */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                              {rec.leaveId}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleCopyId(rec.leaveId, e)}
                              title={`Copy ${rec.leaveId}`}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                                copiedId === rec.leaveId
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200'
                              }`}
                            >
                              {copiedId === rec.leaveId ? (
                                <Check className="w-2.5 h-2.5" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                            </button>
                          </div>
                        </td>

                        {/* 2. Employee ID */}
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                          {authoritativeEmployeeId}
                        </td>

                        {/* 3. Employee */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {rec.designation}
                          </div>
                        </td>

                        {/* 4. Farm */}
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                          {rec.farmId}
                        </td>

                        {/* 5. Start Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {formatDate(rec.leaveStartDate)}
                        </td>

                        {/* 6. Leave End Date */}
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDate(rec.leaveEndDate || calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays))}
                        </td>

                        {/* 6. Expected Return Date */}
                        <td className="px-3 py-2.5 font-mono font-bold text-emerald-700 whitespace-nowrap">
                          {formatDate(rec.expectedReturnDate)}
                        </td>

                        {/* 7. Actual Return Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {rec.actualReturnDate || closure?.actualReturnDate ? (
                            <span className="font-bold text-slate-900">
                              {formatDate(rec.actualReturnDate || closure?.actualReturnDate)}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Pending</span>
                          )}
                        </td>

                        {/* 8. Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          <div>{rec.totalLeaveDays}d</div>
                          {linkedExts.length > 0 && (
                            <div className="text-[10px] text-amber-700 font-normal">
                              +{linkedExts.reduce((s, e) => s + (e.extensionDays || e.totalExtensionDays || 0), 0)}d ext
                            </div>
                          )}
                        </td>

                        {/* 9. Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              liveStatus === 'Returned' || liveStatus === 'Closed'
                                ? 'bg-slate-100 text-slate-700 border-slate-300'
                                : liveStatus === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : liveStatus === 'Overdue'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : liveStatus === 'Scheduled'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {liveStatus}
                          </span>
                        </td>

                        {/* 10. Closure Reference */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {closure ? (
                            <div className="space-y-0.5">
                              <span className="font-mono text-[10px] font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                {closure.returnId}
                              </span>
                              <div className="text-[9px] text-slate-500 font-mono">
                                {formatDate(closure.closureDate || closure.actualReturnDate)} ({closure.returnStatus})
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 text-[10px] italic">Not Closed</span>
                          )}
                        </td>

                        {/* 11. Actions */}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectRecord(rec);
                              onView(rec);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition cursor-pointer"
                            title="Inspect Transaction Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>

                          {isApplicableForReturn && (
                            <button
                              type="button"
                              onClick={() => onReturn && onReturn(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition cursor-pointer"
                              title="Initiate Leave Return Closure"
                            >
                              <CheckSquare className="w-3.5 h-3.5" />
                              <span>Return Closure</span>
                            </button>
                          )}

                          {!isGuest && (
                            <button
                              type="button"
                              onClick={() => onDelete(rec)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                              title="Delete Transaction & Restore Balance"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination bar */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span>Showing</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>per page</span>
              <span className="text-slate-400">|</span>
              <span className="font-mono font-semibold">
                {totalRecords === 0
                  ? '0 records'
                  : `${startIndex + 1}–${Math.min(startIndex + pageSize, totalRecords)} of ${totalRecords}`}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="p-1.5 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                title="Previous Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 py-1 font-mono font-semibold text-slate-700">
                Page {clampedPage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                title="Next Page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
