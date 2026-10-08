import React, { useState, useMemo } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { formatDate } from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus } from '../../utils/leaveCalculations';
import {
  Search,
  Printer,
  Copy,
  Check,
  Eye,
  Edit3,
  Clock,
  RotateCcw,
  Trash2,
  CheckSquare,
  Building2,
  Calendar,
  AlertCircle,
  Filter,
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
  onEdit: (record: LeaveRecord) => void;
  onExtend: (record: LeaveRecord) => void;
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
  onExtend,
  onReturn,
  onDelete,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyId = (leaveId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard?.writeText(leaveId);
    setCopiedId(leaveId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const activeLeavesList = useMemo(() => {
    return leaveRecords.filter((r) => {
      const liveStatus = getAuthoritativeLeaveStatus(r, allClosures);
      // Exclude returned, closed, cancelled, rejected
      if (liveStatus === 'Returned' || liveStatus === 'Closed' || liveStatus === 'Cancelled' || liveStatus === 'Rejected') return false;

      // Farm filter
      if (!isPM && userFarmId && r.farmId !== userFarmId) return false;
      if (farmFilter !== 'ALL' && r.farmId !== farmFilter) return false;

      // Status filter
      if (statusFilter !== 'ALL' && liveStatus !== statusFilter) return false;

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
  }, [leaveRecords, allClosures, searchTerm, farmFilter, statusFilter, isPM, userFarmId]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              Active & Scheduled Leaves
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {activeLeavesList.length} Active Records
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Current operational leaves. Execute row-level View, Edit, Extension, Closure/Return, or Safe Deletion.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Active</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / Leave ID</label>
            <div className="relative">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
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
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Status</label>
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
                  <th className="px-3 py-3">Start Date</th>
                  <th className="px-3 py-3">Expected Return</th>
                  <th className="px-3 py-3 text-right">Days</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Allocations</th>
                  <th className="px-3.5 py-3 text-right">Row Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {activeLeavesList.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400 italic">
                      No active or scheduled leave transactions found matching criteria.
                    </td>
                  </tr>
                ) : (
                  activeLeavesList.map((rec) => {
                    const linkedExts = allExtensions.filter((e) => e.leaveId === rec.leaveId);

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
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                          {rec.farmId}
                        </td>

                        {/* 4. Start Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{formatDate(rec.leaveStartDate)}</td>

                        {/* 5. Expected Return */}
                        <td className="px-3 py-2.5 font-mono font-bold text-emerald-700 whitespace-nowrap">
                          {formatDate(rec.expectedReturnDate)}
                        </td>

                        {/* 6. Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          {rec.totalLeaveDays}d
                        </td>

                        {/* 7. Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {(() => {
                            const liveSt = getAuthoritativeLeaveStatus(rec, allClosures);
                            return (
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
                            );
                          })()}
                        </td>

                        {/* 8. Allocations Tags */}
                        <td className="px-3 py-2.5 min-w-[180px]">
                          <div className="flex flex-wrap items-center gap-1">
                            {rec.selectedLeaveTypes?.map((s, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-[10px] text-slate-700 font-medium"
                              >
                                {s.leaveTypeName}: <strong>{s.days}d</strong>
                              </span>
                            ))}
                            {linkedExts.length > 0 && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-800 font-bold">
                                +{linkedExts.reduce((sum, e) => sum + (e.extensionDays || e.totalExtensionDays || 0), 0)}d Ext
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 9. Row Actions */}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => onView(rec)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
                            title="View Full Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {!isGuest && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEdit(rec)}
                                className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition cursor-pointer"
                                title="Edit / Update Leave"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => onExtend(rec)}
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold transition cursor-pointer"
                                title="Extend Leave"
                              >
                                Extend
                              </button>

                              <button
                                type="button"
                                onClick={() => onReturn(rec)}
                                className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold transition cursor-pointer"
                                title="Process Return / Closure"
                              >
                                Return
                              </button>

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
        </div>
      </div>
    </div>
  );
};
