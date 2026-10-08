import React, { useState, useMemo } from 'react';
import { CombinedLeaveTransaction, Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { formatDate, formatDateRange } from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus } from '../../utils/leaveCalculations';
import { DateInput } from '../common/DateInput';
import {
  History,
  Search,
  Printer,
  Copy,
  Check,
  Eye,
  Edit3,
  RotateCcw,
  Trash2,
  Calendar,
  Building2,
  Filter,
  X,
  Clock,
} from 'lucide-react';

interface LeaveHistoryTableProps {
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
  onEdit: (record: LeaveRecord) => void;
  onExtend: (record: LeaveRecord) => void;
  onDelete: (record: LeaveRecord) => void;
}

export const LeaveHistoryTable: React.FC<LeaveHistoryTableProps> = ({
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
  onEdit,
  onExtend,
  onDelete,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;

  const handleCopyId = (leaveId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard?.writeText(leaveId);
    setCopiedId(leaveId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setFarmFilter(isPM ? 'ALL' : userFarmId || 'ALL');
    setStatusFilter('ALL');
    setLeaveTypeFilter('ALL');
    setCategoryFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setCurrentPage(1);
  };

  // Filtered dataset
  const filteredList = useMemo(() => {
    return leaveRecords.filter((rec) => {
      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);

      // 1. Farm scope
      if (!isPM && userFarmId && rec.farmId !== userFarmId) return false;
      if (farmFilter !== 'ALL' && rec.farmId !== farmFilter) return false;

      // 2. Status
      if (statusFilter !== 'ALL' && liveStatus !== statusFilter) return false;

      // 3. Search query
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchId = rec.leaveId?.toLowerCase().includes(q);
        const matchEmpId = rec.employeeId?.toLowerCase().includes(q);
        const matchEmpName = rec.employeeName?.toLowerCase().includes(q);
        const matchDesig = rec.designation?.toLowerCase().includes(q);
        const matchFarm = rec.farmId?.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchEmpName && !matchDesig && !matchFarm) {
          return false;
        }
      }

      // 4. Leave Type filter
      if (leaveTypeFilter !== 'ALL') {
        const hasLt = rec.selectedLeaveTypes?.some((s) => s.leaveTypeId === leaveTypeFilter);
        if (!hasLt) return false;
      }

      // 5. Category filter
      if (categoryFilter !== 'ALL') {
        const hasCat = rec.selectedLeaveTypes?.some((s) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === s.leaveTypeId);
          return lt && lt.category === categoryFilter;
        });
        if (!hasCat) return false;
      }

      // 6. Date Range
      if (dateFrom && rec.leaveStartDate < dateFrom) return false;
      if (dateTo && rec.leaveStartDate > dateTo) return false;

      return true;
    });
  }, [
    leaveRecords,
    searchTerm,
    farmFilter,
    statusFilter,
    leaveTypeFilter,
    categoryFilter,
    dateFrom,
    dateTo,
    isPM,
    userFarmId,
    leaveTypes,
  ]);

  const totalPages = Math.ceil(filteredList.length / pageSize) || 1;
  const paginatedList = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredList.slice(start, start + pageSize);
  }, [filteredList, currentPage, pageSize]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-blue-600" />
              Leave History & Records
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                {filteredList.length} Records
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete operational archive of all completed, active, and returned leaves. Row-level actions available directly.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Archive</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / ID</label>
            <div className="relative">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search by ID, Name, Leave ID..."
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>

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
              {isPM && <option value="ALL">All GP Farms</option>}
              {farms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="Returned">Returned / Closed</option>
              <option value="Active">Active</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Overdue">Overdue</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>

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
                  {lt.leaveTypeName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Date Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 text-[11px]">From:</span>
              <DateInput
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs w-36"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500 text-[11px]">To:</span>
              <DateInput
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs w-36"
              />
            </div>
          </div>

          {(searchTerm ||
            farmFilter !== (isPM ? 'ALL' : userFarmId || 'ALL') ||
            statusFilter !== 'ALL' ||
            leaveTypeFilter !== 'ALL' ||
            categoryFilter !== 'ALL' ||
            dateFrom ||
            dateTo) && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 underline cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold">
                  <th className="px-3.5 py-3">Leave ID</th>
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Farm</th>
                  <th className="px-3 py-3">Duration</th>
                  <th className="px-3 py-3 text-right">Days</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Assigned By</th>
                  <th className="px-3.5 py-3 text-right">Row Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {paginatedList.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 italic">
                      No leave history records found matching criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedList.map((rec) => {
                    const isClosed = rec.status === 'Returned' || (rec.status as string) === 'Cancelled';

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

                        {/* 2. Employee */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {rec.employeeId} · {rec.designation}
                          </div>
                        </td>

                        {/* 3. Farm */}
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{rec.farmId}</td>

                        {/* 4. Duration */}
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {formatDateRange(rec.leaveStartDate, rec.expectedReturnDate)}
                        </td>

                        {/* 5. Total Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          {rec.totalLeaveDays}d
                        </td>

                        {/* 6. Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              rec.status === 'Returned'
                                ? 'bg-slate-100 text-slate-700 border-slate-300'
                                : rec.status === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : (rec.status as string) === 'Cancelled'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {rec.status}
                          </span>
                        </td>

                        {/* 7. Assigned By */}
                        <td className="px-3 py-2.5 text-slate-500 text-[11px] whitespace-nowrap">
                          {rec.createdBy || 'Staff'}
                        </td>

                        {/* 8. Row Actions */}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => onView(rec)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
                            title="View Record"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {!isGuest && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEdit(rec)}
                                className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition cursor-pointer"
                                title="Edit / Update Record"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>

                              {!isClosed && (
                                <button
                                  type="button"
                                  onClick={() => onExtend(rec)}
                                  className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold transition cursor-pointer"
                                  title="Extend Leave"
                                >
                                  Extend
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => onDelete(rec)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                                title="Delete & Restore Balance"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span>
                Page {currentPage} of {totalPages} ({filteredList.length} records)
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
