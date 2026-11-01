import React, { useState, useMemo } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { formatDate, calculateLeaveEndDate } from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus } from '../../utils/leaveCalculations';
import {
  Clock,
  Eye,
  RotateCcw,
  Trash2,
  ArrowUpDown,
} from 'lucide-react';

interface ActiveLeavesTableProps {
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
  onEdit?: (record: LeaveRecord) => void;
  onReturn: (record: LeaveRecord) => void;
  onDelete: (record: LeaveRecord) => void;
}

export const ActiveLeavesTable: React.FC<ActiveLeavesTableProps> = ({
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
  onReturn,
  onDelete,
}) => {
  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');

  // Sorting - Leave ID sorting option
  const [sortField, setSortField] = useState<'default' | 'leaveId'>('default');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Closures Map
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c.leaveId) map.set(c.leaveId, c);
    });
    return map;
  }, [allClosures]);

  // Active / Open leaves list
  const activeLeavesList = useMemo(() => {
    return leaveRecords.filter((r) => {
      const liveStatus = getAuthoritativeLeaveStatus(r, allClosures);
      // Strictly exclude Returned, Closed, Cancelled, Rejected
      if (
        liveStatus === 'Returned' ||
        liveStatus === 'Closed' ||
        liveStatus === 'Cancelled' ||
        liveStatus === 'Rejected'
      ) {
        return false;
      }
      if (closureMap.has(r.leaveId)) {
        return false;
      }

      // Farm filter
      if (!isPM && userFarmId && r.farmId !== userFarmId) return false;
      if (farmFilter !== 'ALL' && r.farmId !== farmFilter) return false;

      // Status filter (Active, Scheduled, Overdue)
      if (statusFilter !== 'ALL' && liveStatus !== statusFilter) return false;

      // Leave Type filter
      if (leaveTypeFilter !== 'ALL') {
        const hasLt = r.selectedLeaveTypes?.some((s) => s.leaveTypeId === leaveTypeFilter);
        if (!hasLt) return false;
      }

      // Search term
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const matchId = r.leaveId?.toLowerCase().includes(q);
        const matchEmpId = r.employeeId?.toLowerCase().includes(q);
        const matchEmpName = r.employeeName?.toLowerCase().includes(q);
        const matchDesig = r.designation?.toLowerCase().includes(q);
        const matchFarm = r.farmId?.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchEmpName && !matchDesig && !matchFarm) {
          return false;
        }
      }

      return true;
    });
  }, [leaveRecords, allClosures, closureMap, searchTerm, farmFilter, statusFilter, leaveTypeFilter, isPM, userFarmId]);

  // Sorted list: Default is descending chronological order based on actual Leave Transaction creation/record timestamp
  const sortedLeaves = useMemo(() => {
    return [...activeLeavesList].sort((a, b) => {
      if (sortField === 'leaveId') {
        const idA = String(a.leaveId || '').trim();
        const idB = String(b.leaveId || '').trim();
        const cmp = idA.localeCompare(idB, undefined, { numeric: true, sensitivity: 'base' });
        return sortOrder === 'asc' ? cmp : -cmp;
      }

      // Default chronological sorting: newest creation timestamp first
      const timeA = String(a.createdDate || a.transactionTime || a.leaveId || '').trim();
      const timeB = String(b.createdDate || b.transactionTime || b.leaveId || '').trim();
      const cmp = timeB.localeCompare(timeA, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return cmp;

      // Fallback tie-breaker: Leave ID descending
      const idA = String(a.leaveId || '').trim();
      const idB = String(b.leaveId || '').trim();
      return idB.localeCompare(idA, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [activeLeavesList, sortField, sortOrder]);

  const toggleLeaveIdSort = () => {
    if (sortField === 'leaveId') {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField('leaveId');
      setSortOrder('desc');
    }
  };

  const totalCount = sortedLeaves.length;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              Leaves Without Closure
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {totalCount} Records
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Current operational leaves, scheduled departures, and open overdue leaves awaiting formal closure.
            </p>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Staff / Leave ID</label>
            <div className="relative">
              <input
                type="text"
                data-search-box="true"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by ID, Name, Leave ID..."
                className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
            <select
              value={farmFilter}
              disabled={!isPM}
              onChange={(e) => setFarmFilter(e.target.value)}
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
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Live Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Active Statuses</option>
              <option value="Active">Active</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Overdue">Overdue</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type</label>
            <select
              value={leaveTypeFilter}
              onChange={(e) => setLeaveTypeFilter(e.target.value)}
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

        {/* Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold select-none">
                  {/* Leave ID - Only sortable column */}
                  <th
                    className="px-3.5 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={toggleLeaveIdSort}
                  >
                    <div className="flex items-center gap-1">
                      <span>Leave ID</span>
                      {sortField === 'leaveId' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>
                  <th className="px-3 py-3 whitespace-nowrap">Employee</th>
                  <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                  <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                  <th className="px-3 py-3 whitespace-nowrap">Leave End Date</th>
                  <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                  <th className="px-3 py-3 text-right whitespace-nowrap">Assigned Days</th>
                  <th className="px-3 py-3 whitespace-nowrap">Status</th>
                  <th className="px-3 py-3 whitespace-nowrap">Closure Status</th>
                  <th className="px-3.5 py-3 text-right whitespace-nowrap">Row Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {sortedLeaves.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400 italic">
                      No leave records without closure found matching criteria.
                    </td>
                  </tr>
                ) : (
                  sortedLeaves.map((rec) => {
                    const liveSt = getAuthoritativeLeaveStatus(rec, allClosures);

                    return (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Leave ID - Plain simple text without copy button or icons */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span className="font-mono font-bold text-slate-900">
                            {rec.leaveId}
                          </span>
                        </td>

                        {/* 2. Employee */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {rec.employeeId} · {rec.designation}
                          </div>
                        </td>

                        {/* 3. Farm */}
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                          {rec.farmId}
                        </td>

                        {/* 4. Start Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{formatDate(rec.leaveStartDate)}</td>

                        {/* 5. Leave End Date */}
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDate(rec.leaveEndDate || calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays))}
                        </td>

                        {/* 6. Expected Return */}
                        <td className="px-3 py-2.5 font-mono font-bold text-emerald-700 whitespace-nowrap">
                          {formatDate(rec.expectedReturnDate)}
                        </td>

                        {/* 7. Assigned Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          <div>{rec.totalLeaveDays}d</div>
                        </td>

                        {/* 8. Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              liveSt === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : liveSt === 'Overdue'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : liveSt === 'Scheduled'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {liveSt}
                          </span>
                        </td>

                        {/* 9. Closure Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                              liveSt === 'Overdue'
                                ? 'bg-rose-100 text-rose-800 border-rose-300'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {liveSt === 'Overdue' ? 'Overdue Return' : 'Pending Return'}
                          </span>
                        </td>

                        {/* 10. Row Actions - Exact standardized icon dimensions and visual alignment for all 3 actions */}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => onView(rec)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer inline-flex items-center justify-center"
                            title="View Full Detail"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {!isGuest && (
                            <>
                              <button
                                type="button"
                                onClick={() => onReturn(rec)}
                                className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition cursor-pointer inline-flex items-center justify-center"
                                title="Return Closure"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => onDelete(rec)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer inline-flex items-center justify-center"
                                title="Delete"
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

          {/* Continuous table summary footer (No pagination) */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-700">
              Total Records: <strong className="font-mono text-blue-700">{totalCount}</strong>
            </span>
            <span className="text-[11px] text-slate-400">
              Showing all matching records in single continuous view
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
