import React, { useState, useMemo, useEffect } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  filterByActiveFarmScope,
  hasSubModulePermission,
} from '../../utils/permissionUtils';
import {
  buildEmployeeCurrentFarmMap,
  getEmployeeCurrentFarmId,
  isRecordVisibleByCurrentEmployeeFarm,
} from '../../utils/farmQueryHelpers';
import { formatDate, calculateLeaveEndDate } from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus } from '../../utils/leaveCalculations';
import {
  Clock,
  Eye,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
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
  initialStatusFilter?: string;
  filterSyncKey?: number;
  onView: (record: LeaveRecord) => void;
  onEdit?: (record: LeaveRecord) => void;
  onReturn: (record: LeaveRecord) => void;
  onDelete: (record: LeaveRecord) => void;
}

type SortField = 'leaveId' | 'employee' | 'farm' | 'startDate' | 'leaveEndDate' | 'assignedDays' | 'status';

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
  initialStatusFilter = 'ALL',
  filterSyncKey = 0,
  onView,
  onEdit,
  onReturn,
  onDelete,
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
  const canCloseLeaves =
    hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'close') ||
    hasSubModulePermission(userProfile, 'leaves', 'leave_closure', 'close');

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(defaultFarmFilter);
  const [statusFilter, setStatusFilter] = useState(initialStatusFilter || 'ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');

  useEffect(() => {
    setFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter || 'ALL');
    setCurrentPage(1);
  }, [initialStatusFilter, filterSyncKey]);

  // Sorting
  const [sortField, setSortField] = useState<SortField>('leaveId');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Pagination
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 100;

  // Closures Map
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c.leaveId) map.set(c.leaveId, c);
    });
    return map;
  }, [allClosures]);

  const empFarmMap = useMemo(() => buildEmployeeCurrentFarmMap(employees), [employees]);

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

      // Farm scope & Farm filter (strictly authoritative Employee current Farm ID; never historical r.farmId)
      const ownerFarm = getEmployeeCurrentFarmId(r.employeeId, empFarmMap);
      const inScope = isRecordVisibleByCurrentEmployeeFarm(
        r,
        empFarmMap,
        userProfile,
        selectedFarmId,
        { isPM, userFarmId }
      );
      if (!inScope) return false;
      if (farmFilter !== 'ALL' && ownerFarm.toLowerCase() !== farmFilter.toLowerCase()) {
        return false;
      }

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
        const matchFarm = r.farmId?.toLowerCase().includes(q) || ownerFarm.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchEmpName && !matchDesig && !matchFarm) {
          return false;
        }
      }

      return true;
    });
  }, [leaveRecords, allClosures, closureMap, searchTerm, farmFilter, statusFilter, leaveTypeFilter, userProfile, selectedFarmId, isPM, userFarmId, empFarmMap]);

  // Sorted list
  const sortedLeaves = useMemo(() => {
    return [...activeLeavesList].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'leaveId': {
          const idA = String(a.leaveId || '').trim();
          const idB = String(b.leaveId || '').trim();
          cmp = idA.localeCompare(idB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'employee': {
          const nameA = String(a.employeeName || '').trim();
          const nameB = String(b.employeeName || '').trim();
          cmp = nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'farm': {
          const farmA = String(a.farmId || '').trim();
          const farmB = String(b.farmId || '').trim();
          cmp = farmA.localeCompare(farmB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'startDate': {
          const dateA = String(a.leaveStartDate || '').trim();
          const dateB = String(b.leaveStartDate || '').trim();
          cmp = dateA.localeCompare(dateB);
          break;
        }
        case 'leaveEndDate': {
          const dateA = String(a.leaveEndDate || calculateLeaveEndDate(a.leaveStartDate, a.totalLeaveDays) || '').trim();
          const dateB = String(b.leaveEndDate || calculateLeaveEndDate(b.leaveStartDate, b.totalLeaveDays) || '').trim();
          cmp = dateA.localeCompare(dateB);
          break;
        }
        case 'assignedDays': {
          const daysA = Number(a.totalLeaveDays) || 0;
          const daysB = Number(b.totalLeaveDays) || 0;
          cmp = daysA - daysB;
          break;
        }
        case 'status': {
          const stA = getAuthoritativeLeaveStatus(a, allClosures);
          const stB = getAuthoritativeLeaveStatus(b, allClosures);
          cmp = stA.localeCompare(stB);
          break;
        }
        default:
          cmp = 0;
      }

      if (cmp !== 0) {
        return sortOrder === 'asc' ? cmp : -cmp;
      }

      // Default tie-breaker: Leave ID descending
      const idA = String(a.leaveId || '').trim();
      const idB = String(b.leaveId || '').trim();
      return idB.localeCompare(idA, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [activeLeavesList, sortField, sortOrder, allClosures]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'leaveId' ? 'desc' : 'asc');
    }
    setCurrentPage(1);
  };

  const totalCount = sortedLeaves.length;
  const totalPages = Math.ceil(totalCount / pageSize) || 1;
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedLeaves = useMemo(() => {
    const start = (validCurrentPage - 1) * pageSize;
    return sortedLeaves.slice(start, start + pageSize);
  }, [sortedLeaves, validCurrentPage, pageSize]);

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
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search by ID, Name, Leave ID..."
                className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
            <select
              value={farmFilter}
              disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
              onChange={(e) => {
                setFarmFilter(e.target.value);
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
              <option value="Scheduled">Scheduled</option>
              <option value="Overdue">Overdue</option>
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
              {leaveTypes
                .filter((lt, index, self) => index === self.findIndex((t) => t.leaveTypeId === lt.leaveTypeId))
                .map((lt, idx) => (
                  <option key={`${lt.leaveTypeId}-${idx}`} value={lt.leaveTypeId}>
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
                  {/* 1. Leave ID */}
                  <th
                    className="px-3.5 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('leaveId')}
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

                  {/* 2. Employee */}
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('employee')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      {sortField === 'employee' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 3. Farm */}
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('farm')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Farm</span>
                      {sortField === 'farm' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 4. Start Date */}
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('startDate')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Start Date</span>
                      {sortField === 'startDate' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 5. End Date */}
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('leaveEndDate')}
                  >
                    <div className="flex items-center gap-1">
                      <span>End Date</span>
                      {sortField === 'leaveEndDate' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 6. Days */}
                  <th
                    className="px-3 py-3 text-right cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('assignedDays')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Days</span>
                      {sortField === 'assignedDays' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 7. Status */}
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                    onClick={() => handleSort('status')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Status</span>
                      {sortField === 'status' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 8. Row Actions */}
                  <th className="px-3.5 py-3 text-center whitespace-nowrap">Row Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {paginatedLeaves.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 italic">
                      No leave records without closure found matching criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedLeaves.map((rec) => {
                    const liveSt = getAuthoritativeLeaveStatus(rec, allClosures);

                    return (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Leave ID */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span className="font-mono font-bold text-slate-900">
                            {rec.leaveId}
                          </span>
                        </td>

                        {/* 2. Employee */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-blue-700 font-mono">
                            {rec.employeeId}
                          </div>
                          <div className="text-[10px] text-blue-700 font-mono">
                            {rec.designation}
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

                        {/* 6. Assigned Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          <div>{rec.totalLeaveDays}d</div>
                        </td>

                        {/* 7. Status */}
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

                        {/* 8. Row Actions */}
                        <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                          <div className="inline-grid grid-cols-1 gap-1 min-w-[104px]">
                            {/* Button 1: Preview (Blue, Text Only, Stacked Top) */}
                            <button
                              type="button"
                              onClick={() => onView(rec)}
                              className="w-full h-6 px-2.5 py-0.5 leading-none rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition cursor-pointer inline-flex items-center justify-center text-[11px] font-semibold whitespace-nowrap"
                              title="Preview"
                            >
                              <span>Preview</span>
                            </button>

                            {/* Button 2: Return Closure (Green, Text Only, Stacked Below Preview) */}
                            {!isGuest &&
                              canCloseLeaves &&
                              isRecordVisibleByCurrentEmployeeFarm(
                                rec,
                                empFarmMap,
                                userProfile,
                                selectedFarmId,
                                { isPM, userFarmId }
                              ) && (
                              <button
                                type="button"
                                onClick={() => onReturn(rec)}
                                className="w-full h-6 px-2.5 py-0.5 leading-none rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition cursor-pointer inline-flex items-center justify-center text-[11px] font-semibold whitespace-nowrap"
                                title="Return Closure"
                              >
                                <span>Return Closure</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">
                Total Records: <strong className="font-mono text-blue-700">{totalCount}</strong>
              </span>
              {totalCount > 0 && (
                <span className="text-[11px] text-slate-400">
                  (Showing {((validCurrentPage - 1) * pageSize) + 1} - {Math.min(validCurrentPage * pageSize, totalCount)} of {totalCount})
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={validCurrentPage <= 1}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              <span className="font-mono font-bold text-slate-800 text-[11px] px-2 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
                Page {validCurrentPage} of {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={validCurrentPage >= totalPages}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
