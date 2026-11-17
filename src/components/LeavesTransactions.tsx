import React, { useState, useMemo, useEffect } from 'react';
import { CombinedLeaveTransaction, Employee, Farm, LeaveType } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../utils/permissionUtils';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import {
  formatDate,
  formatMonthYearDisplay,
  getCurrentMonthYearToken,
  isLeaveOverlappingMonthRange,
} from '../utils/dateUtils';
import {
  getFinancialYearFromDate,
  getFinancialYearDateRange,
} from '../utils/leaveCalculations';
import { MonthYearPicker } from './common/MonthYearPicker';
import {
  FileText,
  Download,
  Printer,
  Calendar,
  Layers,
  CheckCircle2,
  Clock,
  RotateCcw,
  AlertCircle,
  Eye,
  X,
  User,
  Building2,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Tag,
  CheckSquare,
  Shield,
  Copy,
  Check,
} from 'lucide-react';

interface LeavesTransactionsProps {
  transactions: CombinedLeaveTransaction[];
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  isPM: boolean;
  userFarmId: string;
  onRefresh?: () => void;
  loading?: boolean;
}

export const LeavesTransactions: React.FC<LeavesTransactionsProps> = ({
  transactions,
  employees,
  farms,
  leaveTypes,
  isPM,
  userFarmId,
  onRefresh,
  loading = false,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const effectiveScope = userProfile ? getEffectiveFarmScopeIds(userProfile, selectedFarmId) : (isPM ? 'ALL' : (userFarmId ? [userFarmId] : []));
  const effectiveAllFarms = effectiveScope === 'ALL';
  const assignedFarmIds = effectiveScope === 'ALL' ? [] : effectiveScope;
  const defaultFarmFilter = effectiveAllFarms || assignedFarmIds.length !== 1 ? 'ALL' : assignedFarmIds[0];
  const accessibleFarms = useMemo(
    () => (userProfile ? filterByActiveFarmScope(getAccessibleFarms(userProfile, farms), userProfile, selectedFarmId, (f) => f.farmId) : farms),
    [userProfile, selectedFarmId, farms]
  );

  // Default Month From to July of the currently active Financial Year and Month To to current calendar month
  const defaultCurrentMonth = useMemo(() => getCurrentMonthYearToken(), []);
  const defaultFinancialYearJuly = useMemo(() => {
    const todayIso = new Date().toISOString().split('T')[0];
    const fyId = getFinancialYearFromDate(todayIso);
    const { startDate } = getFinancialYearDateRange(fyId);
    return startDate.slice(0, 7);
  }, []);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [filterFarm, setFilterFarm] = useState(defaultFarmFilter);
  const [filterLeaveType, setFilterLeaveType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterSanctioned, setFilterSanctioned] = useState('ALL');
  const [filterRelief, setFilterRelief] = useState('ALL');
  const [monthFrom, setMonthFrom] = useState<string>(defaultFinancialYearJuly);
  const [monthTo, setMonthTo] = useState<string>(defaultCurrentMonth);

  useEffect(() => {
    setFilterFarm(defaultFarmFilter);
  }, [defaultFarmFilter]);

  // Month range validity
  const isInvalidMonthRange = Boolean(monthFrom && monthTo && monthFrom > monthTo);

  // Pagination & Sorting - Default sortField = 'leaveId', sortOrder = 'desc'
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 12;
  const [sortField, setSortField] = useState<keyof CombinedLeaveTransaction>('leaveId');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Selected Combined Leave for Modal View
  const [selectedTxn, setSelectedTxn] = useState<CombinedLeaveTransaction | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyLeaveId = (id: string) => {
    if (!id) return;
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Filter and Sort
  const filteredTransactions = useMemo(() => {
    return transactions.filter((txn) => {
      // 1. Farm restriction based on user role and active farm scope
      if (userProfile ? !isInActiveFarmScope(userProfile, selectedFarmId, txn.farm) : (!isPM && userFarmId && txn.farm !== userFarmId)) {
        return false;
      }
      if (filterFarm !== 'ALL' && txn.farm !== filterFarm) {
        return false;
      }

      // 2. Search query (Leave ID, Employee ID, Employee Name, Designation, Farm)
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchLeaveId = txn.leaveId?.toLowerCase().includes(q);
        const matchEmpId = txn.employeeId?.toLowerCase().includes(q);
        const matchEmpName = txn.employeeName?.toLowerCase().includes(q);
        const matchDesignation = txn.designation?.toLowerCase().includes(q);
        const matchFarm = txn.farm?.toLowerCase().includes(q);
        if (!matchLeaveId && !matchEmpId && !matchEmpName && !matchDesignation && !matchFarm) {
          return false;
        }
      }

      // 3. Leave Type Filter (Searching any Leave Type matches the parent Combined Leave)
      if (filterLeaveType !== 'ALL') {
        const hasType = txn.leaveTypes?.some(
          (lt) => lt.leaveTypeId === filterLeaveType || lt.leaveTypeName?.toLowerCase() === filterLeaveType.toLowerCase()
        );
        if (!hasType) return false;
      }

      // 4. Leave Status Filter
      const hasClosure = Boolean(
        txn.returnDetails ||
        txn.status === 'Returned' ||
        (txn.status as string) === 'Closed' ||
        txn.actualReturnDate
      );
      const todayStr = new Date().toISOString().split('T')[0];
      let liveStatus: string = txn.status;
      if (hasClosure) {
        liveStatus = 'Returned';
      } else if (txn.status !== 'Cancelled') {
        if (txn.leaveStartDate && todayStr < txn.leaveStartDate) {
          liveStatus = 'Scheduled';
        } else if (txn.expectedReturnDate && todayStr > txn.expectedReturnDate) {
          liveStatus = 'Overdue';
        } else {
          liveStatus = 'Active';
        }
      }

      if (filterStatus !== 'All' && filterStatus !== 'ALL') {
        if (filterStatus === 'Without Closure') {
          if (hasClosure) return false;
        } else if (filterStatus === 'Scheduled') {
          if (liveStatus !== 'Scheduled') return false;
        } else if (filterStatus === 'Active') {
          if (liveStatus !== 'Active') return false;
        } else if (filterStatus === 'Overdue') {
          if (liveStatus !== 'Overdue') return false;
        } else if (filterStatus === 'Return' || filterStatus === 'Returned') {
          if (!hasClosure) return false;
        }
      }

      // 5. Sanctioned Filter
      if (filterSanctioned !== 'ALL' && txn.sanctioned !== filterSanctioned) {
        return false;
      }

      // 6. Relief Filter
      if (filterRelief !== 'ALL' && txn.relief !== filterRelief) {
        return false;
      }

      // 7. Month Range Filter (Overlap Check)
      if (isInvalidMonthRange) {
        return false;
      }
      if (monthFrom && monthTo) {
        if (!isLeaveOverlappingMonthRange(txn, monthFrom, monthTo)) {
          return false;
        }
      }

      return true;
    }).sort((a, b) => {
      let valA: any = a[sortField];
      let valB: any = b[sortField];

      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
      if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [
    transactions,
    searchTerm,
    filterFarm,
    filterLeaveType,
    filterStatus,
    filterSanctioned,
    filterRelief,
    monthFrom,
    monthTo,
    isInvalidMonthRange,
    sortField,
    sortOrder,
    userProfile,
    isPM,
    userFarmId,
  ]);

  // Pagination calculation
  const totalPages = Math.ceil(filteredTransactions.length / pageSize) || 1;
  const paginatedList = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredTransactions.slice(start, start + pageSize);
  }, [filteredTransactions, currentPage, pageSize]);

  const handleSort = (field: keyof CombinedLeaveTransaction) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setFilterFarm(defaultFarmFilter);
    setFilterLeaveType('ALL');
    setFilterStatus('All');
    setFilterSanctioned('ALL');
    setFilterRelief('ALL');
    setMonthFrom(defaultFinancialYearJuly);
    setMonthTo(defaultCurrentMonth);
    setCurrentPage(1);
    setSortField('leaveId');
    setSortOrder('desc');
  };

  // Export to CSV
  const handleExportCSV = () => {
    if (filteredTransactions.length === 0) return;

    const headers = [
      'Leave ID',
      'Employee ID',
      'Employee Name',
      'Farm',
      'Designation',
      'Leave Start Date',
      'Leave End Date',
      'Leave Types Breakdown',
      'Total Leave Days',
      'Relief Status',
      'Sanctioned Status',
      'Expected Return Date',
      'Actual Return Date',
      'Leave Status',
      'Assigned By / Created By',
      'Transaction Date',
      'Transaction Time',
      'Remarks',
    ];

    const rows = filteredTransactions.map((t) => {
      const typesStr = t.leaveTypes?.map((c) => `${c.leaveTypeName}: ${c.days}d`).join(' | ') || '';
      return [
        `"${t.leaveId}"`,
        `"${t.employeeId}"`,
        `"${t.employeeName}"`,
        `"${t.farm}"`,
        `"${t.designation}"`,
        `"${formatDate(t.leaveStartDate)}"`,
        `"${formatDate(t.leaveEndDate || t.expectedReturnDate)}"`,
        `"${typesStr}"`,
        t.totalLeaveDays,
        `"${t.relief || 'Relief Not Required'}"`,
        `"${t.sanctioned || 'Sanctioned'}"`,
        `"${formatDate(t.expectedReturnDate)}"`,
        `"${t.actualReturnDate ? formatDate(t.actualReturnDate) : '—'}"`,
        `"${t.status}"`,
        `"${t.assignedBy || ''}"`,
        `"${formatDate(t.transactionDate)}"`,
        `"${t.transactionTime || ''}"`,
        `"${(t.remarks || '').replace(/"/g, '""')}"`,
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Combined_Leaves_Transactions_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Status badge helper
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Active':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            Active
          </span>
        );
      case 'Scheduled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <Clock className="w-3 h-3 text-blue-500" />
            Scheduled
          </span>
        );
      case 'Extended':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <RotateCcw className="w-3 h-3 text-amber-500" />
            Extended
          </span>
        );
      case 'Overdue':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <AlertCircle className="w-3 h-3 text-rose-500" />
            Overdue
          </span>
        );
      case 'Returned':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-300">
            <CheckCircle2 className="w-3 h-3 text-slate-500" />
            Returned
          </span>
        );
      case 'Cancelled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <X className="w-3 h-3 text-rose-500" />
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
            {status}
          </span>
        );
    }
  };

  // Sanction badge helper
  const getSanctionBadge = (sanctioned: string = 'Sanctioned') => {
    switch (sanctioned) {
      case 'Sanctioned':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <ShieldCheck className="w-3 h-3 text-emerald-600" />
            Sanctioned
          </span>
        );
      case 'Pending':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
            <Clock className="w-3 h-3 text-amber-500" />
            Pending
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
            <X className="w-3 h-3 text-rose-500" />
            Rejected
          </span>
        );
      case 'Cancelled':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
            Cancelled
          </span>
        );
      default:
        return <span className="text-[10px] text-slate-600">{sanctioned}</span>;
    }
  };

  // Relief badge helper
  const getReliefBadge = (relief: string = 'Relief Arranged') => {
    if (relief === 'Relief Arranged') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
          Arranged
        </span>
      );
    }
    if (relief === 'Relief Required') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
          Required
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
        Not Required
      </span>
    );
  };

  // Summary Metrics
  const totalCombinedLeaves = filteredTransactions.length;
  const totalDaysAssigned = filteredTransactions.reduce((acc, t) => acc + (t.totalLeaveDays || 0), 0);
  const activeLeavesCount = filteredTransactions.filter((t) => t.status === 'Active' || t.status === 'Scheduled').length;
  const sanctionedCount = filteredTransactions.filter((t) => t.sanctioned === 'Sanctioned' || !t.sanctioned).length;

  return (
    <div className="space-y-5">
      {/* Top Banner & Action Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
                <FileText className="w-4 h-4 text-blue-600" />
              </span>
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  Leaves Transactions
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                    {filteredTransactions.length} Combined Leaves
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  One combined leave per Leave ID with integrated multi-leave type breakdown, relief status, and sanction tracking.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCSV}
              disabled={filteredTransactions.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={filteredTransactions.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Ledger</span>
            </button>
          </div>
        </div>

        {/* Snapshot Metric Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="p-3 bg-slate-50/90 rounded-xl border border-slate-200/80">
            <span className="text-[11px] text-slate-500 font-medium block">Combined Leave Records</span>
            <span className="text-lg font-mono font-bold text-slate-900">{totalCombinedLeaves}</span>
          </div>
          <div className="p-3 bg-blue-50/70 rounded-xl border border-blue-200/70">
            <span className="text-[11px] text-blue-700 font-medium block">Total Days Combined</span>
            <span className="text-lg font-mono font-bold text-blue-700">{totalDaysAssigned} Days</span>
          </div>
          <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200/70">
            <span className="text-[11px] text-emerald-700 font-medium block">Active / Scheduled</span>
            <span className="text-lg font-mono font-bold text-emerald-700">{activeLeavesCount}</span>
          </div>
          <div className="p-3 bg-slate-50/90 rounded-xl border border-slate-200/80">
            <span className="text-[11px] text-slate-500 font-medium block">Sanctioned / Approved</span>
            <span className="text-lg font-mono font-bold text-slate-800">{sanctionedCount}</span>
          </div>
        </div>
      </div>

      {/* Search & Comprehensive Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* 1. Global Search (Leave ID, Emp ID, Emp Name) */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Search Leave ID / Emp ID / Name
            </label>
            <div className="relative">
              <input
                type="text"
                data-search-box="true"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search LV-2026-..., EMP-001, Ali..."
                className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>

          {/* 2. Farm Filter */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
            <select
              value={filterFarm}
              disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
              onChange={(e) => {
                setFilterFarm(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
            >
              {(effectiveAllFarms || accessibleFarms.length > 1) && (
                <option value="ALL">{effectiveAllFarms ? 'All GP Farms' : 'All Assigned Farms'}</option>
              )}
              {accessibleFarms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          {/* 3. Leave Type Filter (Matches any included leave type) */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Contains Leave Type</label>
            <select
              value={filterLeaveType}
              onChange={(e) => {
                setFilterLeaveType(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Leave Types</option>
              {leaveTypes.map((lt, idx) => (
                <option key={`${lt.leaveTypeId}-${idx}`} value={lt.leaveTypeId}>
                  {lt.leaveTypeName} ({lt.category})
                </option>
              ))}
            </select>
          </div>

          {/* 4. Leave Status Filter */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Status</label>
            <select
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="All">All</option>
              <option value="Without Closure">Without Closure</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Active">Active</option>
              <option value="Overdue">Overdue</option>
              <option value="Return">Return</option>
            </select>
          </div>

          {/* 5. Month Range */}
          <div className="flex gap-2">
            <div className="w-1/2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month From</label>
              <MonthYearPicker
                value={monthFrom}
                onChange={(val) => {
                  setMonthFrom(val);
                  setCurrentPage(1);
                }}
                data-testid="month-from-picker-combined"
                placeholder="Month From"
              />
            </div>
            <div className="w-1/2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month To</label>
              <MonthYearPicker
                value={monthTo}
                onChange={(val) => {
                  setMonthTo(val);
                  setCurrentPage(1);
                }}
                data-testid="month-to-picker-combined"
                placeholder="Month To"
              />
            </div>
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

        {/* Secondary filters row (Sanctioned & Relief) & Clear */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 font-medium">Sanctioned:</span>
              <select
                value={filterSanctioned}
                onChange={(e) => {
                  setFilterSanctioned(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none"
              >
                <option value="ALL">All Sanction States</option>
                <option value="Sanctioned">Sanctioned</option>
                <option value="Pending">Pending</option>
                <option value="Rejected">Rejected</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 font-medium">Relief:</span>
              <select
                value={filterRelief}
                onChange={(e) => {
                  setFilterRelief(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none"
              >
                <option value="ALL">All Relief States</option>
                <option value="Relief Arranged">Relief Arranged</option>
                <option value="Relief Required">Relief Required</option>
                <option value="Relief Not Required">Relief Not Required</option>
              </select>
            </div>
          </div>

          {(searchTerm ||
            filterFarm !== defaultFarmFilter ||
            filterLeaveType !== 'ALL' ||
            filterStatus !== 'All' ||
            filterSanctioned !== 'ALL' ||
            filterRelief !== 'ALL' ||
            monthFrom !== defaultFinancialYearJuly ||
            monthTo !== defaultCurrentMonth) && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 underline cursor-pointer"
            >
              Clear All Filters
            </button>
          )}
        </div>
      </div>

      {/* Main Combined Leaves Transactions Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider select-none">
                <th
                  onClick={() => handleSort('leaveId')}
                  className="px-2.5 py-2.5 font-semibold cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                >
                  <div className="flex items-center gap-1">
                    <span>Leave ID</span>
                    {sortField === 'leaveId' && <span>{sortOrder === 'asc' ? '↑' : '↓'}</span>}
                  </div>
                </th>
                <th
                  onClick={() => handleSort('employeeId')}
                  className="px-2.5 py-2.5 font-semibold cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                >
                  <div className="flex items-center gap-1">
                    <span>Emp ID</span>
                    {sortField === 'employeeId' && <span>{sortOrder === 'asc' ? '↑' : '↓'}</span>}
                  </div>
                </th>
                <th
                  onClick={() => handleSort('employeeName')}
                  className="px-2.5 py-2.5 font-semibold cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                >
                  <div className="flex items-center gap-1">
                    <span>Employee Name</span>
                    {sortField === 'employeeName' && <span>{sortOrder === 'asc' ? '↑' : '↓'}</span>}
                  </div>
                </th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Farm</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Designation</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Start Date</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">End Date</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Leave Type(s)</th>
                <th
                  onClick={() => handleSort('totalLeaveDays')}
                  className="px-2.5 py-2.5 font-semibold cursor-pointer hover:bg-slate-100 transition text-right whitespace-nowrap"
                >
                  <div className="flex items-center justify-end gap-1">
                    <span>Total Days</span>
                    {sortField === 'totalLeaveDays' && <span>{sortOrder === 'asc' ? '↑' : '↓'}</span>}
                  </div>
                </th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Relief</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Sanctioned</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Expected Return</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Status</th>
                <th className="px-2.5 py-2.5 font-semibold whitespace-nowrap">Assigned By</th>
                <th className="px-2.5 py-2.5 font-semibold text-center whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-normal text-slate-800">
              {isInvalidMonthRange ? (
                <tr>
                  <td colSpan={15} className="py-12 text-center text-slate-500">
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
              ) : paginatedList.length === 0 ? (
                <tr>
                  <td colSpan={15} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <FileText className="w-8 h-8 text-slate-300" />
                      <p className="text-sm font-medium text-slate-600">No combined leave transactions found.</p>
                      <p className="text-xs text-slate-400">
                        Assign leaves in "Assign Leave" to automatically generate combined leave transactions with a single Leave ID.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedList.map((txn) => {
                  return (
                    <tr
                      key={txn.leaveId}
                      className="hover:bg-blue-50/40 transition group cursor-pointer"
                      onClick={() => setSelectedTxn(txn)}
                    >
                      {/* 1. Leave ID - Simple plain text without Copy icon or button */}
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span className="font-mono font-bold text-slate-900">
                          {txn.leaveId}
                        </span>
                      </td>

                      {/* 2. Employee ID */}
                      <td className="px-2.5 py-2 font-mono font-semibold text-slate-700 whitespace-nowrap">
                        {txn.employeeId}
                      </td>

                      {/* 3. Employee Name */}
                      <td className="px-2.5 py-2 font-bold text-slate-900 whitespace-nowrap">
                        {txn.employeeName}
                      </td>

                      {/* 4. Farm */}
                      <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium border border-slate-200">
                          {txn.farm}
                        </span>
                      </td>

                      {/* 5. Designation */}
                      <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                        {txn.designation}
                      </td>

                      {/* 6. Start Date */}
                      <td className="px-2.5 py-2 text-slate-700 font-mono whitespace-nowrap">
                        {formatDate(txn.leaveStartDate)}
                      </td>

                      {/* 7. End Date */}
                      <td className="px-2.5 py-2 text-slate-700 font-mono whitespace-nowrap">
                        {formatDate(txn.leaveEndDate || txn.expectedReturnDate)}
                      </td>

                      {/* 8. Combined Leave Type(s) Tags */}
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          {txn.leaveTypes && txn.leaveTypes.length > 0 ? (
                            txn.leaveTypes.map((child, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-medium text-slate-800"
                              >
                                {child.leaveTypeName}: <strong className="ml-1 text-blue-600">{child.days}d</strong>
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      </td>

                      {/* 9. Total Days */}
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-blue-700 whitespace-nowrap">
                        {txn.totalLeaveDays} Days
                      </td>

                      {/* 10. Relief */}
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {getReliefBadge(txn.relief)}
                      </td>

                      {/* 11. Sanctioned */}
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {getSanctionBadge(txn.sanctioned)}
                      </td>

                      {/* 12. Expected Return */}
                      <td className="px-2.5 py-2 text-emerald-700 font-mono font-semibold whitespace-nowrap">
                        {txn.expectedReturnDate}
                      </td>

                      {/* 13. Status */}
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {getStatusBadge(txn.status)}
                      </td>

                      {/* 14. Assigned By */}
                      <td className="px-2.5 py-2 text-slate-600 text-[11px] whitespace-nowrap">
                        {txn.assignedBy || 'Staff'}
                      </td>

                      {/* 15. Actions */}
                      <td className="px-2.5 py-2 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedTxn(txn)}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-blue-600 hover:text-white text-slate-600 transition cursor-pointer"
                          title="View Combined Leave Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div>
            Showing <strong className="text-slate-800">{filteredTransactions.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}</strong> to{' '}
            <strong className="text-slate-800">{Math.min(currentPage * pageSize, filteredTransactions.length)}</strong> of{' '}
            <strong className="text-slate-800">{filteredTransactions.length}</strong> combined leave transactions
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-xs font-semibold px-2">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ============================================================= */}
      {/* TRANSACTION DETAILS MODAL (ONE Leave ID = Complete Details) */}
      {/* ============================================================= */}
      {selectedTxn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-8">
            {/* Modal Top Header */}
            <div className="bg-slate-900 p-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-600 flex items-center justify-center font-bold text-white shadow-sm">
                  <FileText className="w-5 h-5 text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-blue-300 font-medium">Combined Leave Transaction</span>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">
                      {selectedTxn.leaveId}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyLeaveId(selectedTxn.leaveId)}
                      title={`Copy Leave ID ${selectedTxn.leaveId}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition cursor-pointer ${
                        copiedId === selectedTxn.leaveId
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700'
                      }`}
                    >
                      {copiedId === selectedTxn.leaveId ? (
                        <>
                          <Check className="w-3 h-3 text-white" />
                          <span className="text-[10px]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span className="text-[10px]">Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <h3 className="text-base font-bold text-white mt-0.5">
                    {selectedTxn.employeeName} ({selectedTxn.employeeId}) · {selectedTxn.farm}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                  title="Print Leave Voucher"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTxn(null)}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {/* Summary Status Bar */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px]">Leave ID (Primary)</span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="font-mono font-bold text-blue-600 text-sm">{selectedTxn.leaveId}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyLeaveId(selectedTxn.leaveId)}
                      title={`Copy Leave ID ${selectedTxn.leaveId}`}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold transition cursor-pointer ${
                        copiedId === selectedTxn.leaveId
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-300'
                      }`}
                    >
                      {copiedId === selectedTxn.leaveId ? (
                        <>
                          <Check className="w-2.5 h-2.5 text-white" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-2.5 h-2.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Overall Leave Status</span>
                  <div className="mt-0.5">{getStatusBadge(selectedTxn.status)}</div>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Sanction Status</span>
                  <div className="mt-0.5">{getSanctionBadge(selectedTxn.sanctioned)}</div>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Relief Arrangement</span>
                  <div className="mt-0.5">{getReliefBadge(selectedTxn.relief)}</div>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Total Leave Days</span>
                  <span className="font-mono font-bold text-blue-700 text-sm">{selectedTxn.totalLeaveDays} Days</span>
                </div>
                <div>
                  <span className="text-[#0F2C59] font-bold block text-[10px]">Book No</span>
                  <span className="font-mono font-bold text-black text-xs">{selectedTxn.bookNo || '—'}</span>
                </div>
                <div>
                  <span className="text-[#0F2C59] font-bold block text-[10px]">Serial No</span>
                  <span className="font-mono font-bold text-black text-xs">{selectedTxn.serialNo || '—'}</span>
                </div>
              </div>

              {/* 1. Employee Information */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
                  <User className="w-3.5 h-3.5 text-blue-600" />
                  Employee Information
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Employee ID</span>
                    <span className="font-mono font-bold text-slate-900">{selectedTxn.employeeId}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Employee Name</span>
                    <span className="font-semibold text-slate-900">{selectedTxn.employeeName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Assigned Farm</span>
                    <span className="font-medium text-slate-800">{selectedTxn.farm}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Designation</span>
                    <span className="font-medium text-slate-800">{selectedTxn.designation}</span>
                  </div>
                </div>
              </div>

              {/* 2. Leave Schedule Dates */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
                  <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                  Leave Schedule & Durations
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Leave Start Date</span>
                    <span className="font-mono font-semibold text-slate-900">{formatDate(selectedTxn.leaveStartDate)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Leave End Date</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatDate(selectedTxn.leaveEndDate || selectedTxn.expectedReturnDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Expected Return Date</span>
                    <span className="font-mono font-bold text-emerald-700">{formatDate(selectedTxn.expectedReturnDate)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Actual Return Date</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {selectedTxn.actualReturnDate ? formatDate(selectedTxn.actualReturnDate) : 'Not yet returned'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 3. Leave Type Breakdown (Parent-Child Breakdown under SAME Leave ID) */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    Leave Type Breakdown (Under Leave ID: {selectedTxn.leaveId})
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Combined Total: <strong className="text-blue-600 font-mono">{selectedTxn.totalLeaveDays} Days</strong>
                  </span>
                </div>

                <LeaveBreakdownTable
                  selectedLeaveTypes={selectedTxn.leaveTypes?.map((c) => ({
                    leaveTypeId: c.leaveTypeId,
                    leaveTypeName: c.leaveTypeName,
                    days: c.days,
                    previousBalance: c.previousBalance,
                    deductedDays: c.deductedDays,
                    remainingBalance: c.remainingBalance,
                    consumedEntitlements: (c as any).consumedEntitlements,
                  }))}
                  extensions={selectedTxn.extensionDetails}
                  leaveTypes={leaveTypes}
                />
              </div>

              {/* 4. Administrative & Audit Information */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-100 pb-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  Administrative & Audit Information
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Relief Status</span>
                    <span className="font-semibold text-slate-800">{selectedTxn.relief || 'Relief Arranged'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Sanction Status</span>
                    <span className="font-semibold text-slate-800">{selectedTxn.sanctioned || 'Sanctioned'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Assigned / Created By</span>
                    <span className="font-semibold text-slate-800">{selectedTxn.assignedBy || 'Authorized Staff'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Transaction Date</span>
                    <span className="font-mono text-slate-700">{selectedTxn.transactionDate}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">Transaction Time</span>
                    <span className="font-mono text-slate-700">{selectedTxn.transactionTime || '—'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[11px]">System Timestamp</span>
                    <span className="font-mono text-slate-600 text-[10px]">{selectedTxn.createdDate}</span>
                  </div>

                  {selectedTxn.remarks && (
                    <div className="sm:col-span-3">
                      <span className="text-slate-500 block text-[11px]">Leave Remarks / Reason</span>
                      <p className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 text-xs mt-1 italic">
                        "{selectedTxn.remarks}"
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 5. Extension History (if applicable) */}
              {selectedTxn.extensionDetails && selectedTxn.extensionDetails.length > 0 && (
                <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2 text-xs">
                  <h4 className="text-xs font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600" />
                    Extension Records (Attached to Leave ID: {selectedTxn.leaveId})
                  </h4>
                  {selectedTxn.extensionDetails.map((ext, idx) => (
                    <div key={idx} className="p-2.5 bg-white border border-amber-200 rounded-xl flex justify-between items-center text-xs">
                      <div>
                        <span className="font-mono font-bold text-amber-800">{ext.extensionId}</span>
                        <span className="text-slate-600 ml-2">
                          New Expected Return: <strong className="font-mono text-slate-900">{ext.newEndDate}</strong>
                        </span>
                      </div>
                      <span className="font-bold text-amber-700 font-mono">+{ext.extensionDays} Days</span>
                    </div>
                  ))}
                </div>
              )}

              {/* 6. Return / Closure Information (if applicable) */}
              {selectedTxn.returnDetails && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 text-xs">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Leave Closure & Return Details
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Return ID</span>
                      <span className="font-mono font-bold text-slate-800">{selectedTxn.returnDetails.returnId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Actual Return Date</span>
                      <span className="font-mono font-semibold text-slate-800">{selectedTxn.returnDetails.actualReturnDate}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Return Status</span>
                      <span className="font-bold text-emerald-700">{selectedTxn.returnDetails.returnStatus}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Restored Days</span>
                      <span className="font-mono font-bold text-blue-700">+{selectedTxn.returnDetails.restoredDays} d</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedTxn(null)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold rounded-xl transition cursor-pointer shadow-sm"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Temporary Floating Toast Feedback */}
      {copiedId && (
        <div className="fixed bottom-6 right-6 z-60 bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-semibold animate-bounce border border-slate-700">
          <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
            <Check className="w-3 h-3" />
          </div>
          <span>
            Leave ID <strong className="font-mono text-emerald-300">{copiedId}</strong> Copied to Clipboard
          </span>
        </div>
      )}
    </div>
  );
};
