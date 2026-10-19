import React, { useState, useRef, useEffect } from 'react';
import {
  Employee,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
} from '../../types';
import {
  getCalendarDaysForMonth,
  resolveDateAttendanceStatus,
  ResolvedAttendanceDay,
  WEEKDAY_COLUMNS,
} from '../../utils/attendanceUtils';
import { formatDate } from '../../utils/dateUtils';
import { resolveMonthlyOffMetadata } from '../../utils/monthlyOffUtils';
import {
  Info,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  Calendar,
  X,
  User,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';

/**
 * Resolves authoritative leave details or holiday event name to display below the leave code.
 */
function getLeaveDetailsText(resolved: ResolvedAttendanceDay): string {
  if (!resolved.isLeave) {
    if (resolved.displayCode === 'Before Joining') {
      return 'Before Joining';
    }
    return '';
  }

  // 1. Gazetted & Islamic Holidays (GL)
  if (resolved.displayCode === 'GL') {
    if (resolved.eventLabel && resolved.eventLabel !== 'Gazetted Leave' && resolved.eventLabel !== 'Islamic Holiday') {
      return resolved.eventLabel;
    }
    if (resolved.leaveTypeName && resolved.leaveTypeName !== 'Gazetted Leave' && resolved.leaveTypeName !== 'Islamic Holiday') {
      return resolved.leaveTypeName;
    }
    return '';
  }

  // 2. Monthly Off (MO)
  if (resolved.displayCode === 'MO') {
    if (resolved.eventLabel && resolved.eventLabel !== 'Monthly Off') {
      return resolved.eventLabel;
    }
    if (resolved.leaveTypeName && resolved.leaveTypeName !== 'Monthly Off') {
      return resolved.leaveTypeName;
    }
    const candidate =
      resolved.leaveRecord?.selectedLeaveTypes?.[0]?.leaveTypeId ||
      resolved.combinedTxn?.leaveTypes?.[0]?.leaveTypeId ||
      '';
    const meta = resolveMonthlyOffMetadata(candidate);
    if (meta) {
      return `${meta.monthName.slice(0, 3)} Off`;
    }
    return 'Monthly Off';
  }

  // 3. Card Leaves: AL, CL, SL, LWP
  if (resolved.displayCode === 'AL') {
    return 'Annual Leave';
  }
  if (resolved.displayCode === 'CL') {
    return 'Casual Leave';
  }
  if (resolved.displayCode === 'SL') {
    return 'Sick Leave';
  }
  if (resolved.displayCode === 'LWP') {
    return 'Leave Without Pay';
  }

  // Any other leave
  return resolved.leaveTypeName || resolved.displayLabel || '';
}

interface AttendanceCalendarProps {
  year: number;
  monthNumber: number;
  monthName: string;
  financialYearId: string;
  employee: Employee;
  leaveRecords: LeaveRecord[];
  combinedTransactions?: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents?: GazettedHolidayEvent[];
  islamicEvents?: IslamicHolidayEvent[];
  manualAttendance: Record<string, 'P' | 'A'>;
  onMarkAttendance?: (dateStr: string, status: 'P' | 'A' | '') => void;
  readOnly?: boolean;
}

export const AttendanceCalendar: React.FC<AttendanceCalendarProps> = ({
  year,
  monthNumber,
  monthName,
  financialYearId,
  employee,
  leaveRecords,
  combinedTransactions = [],
  leaveTypes,
  holidayEvents = [],
  islamicEvents = [],
  manualAttendance,
  onMarkAttendance,
  readOnly = false,
}) => {
  // Calendar Grid Days
  const { days, leadingBlankCount } = React.useMemo(() => {
    return getCalendarDaysForMonth(year, monthNumber);
  }, [year, monthNumber]);

  // Context Menu State
  const [contextMenu, setContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    dateStr: string;
    resolved: ResolvedAttendanceDay;
  } | null>(null);

  // Cell Details Modal State
  const [detailModalDay, setDetailModalDay] = useState<ResolvedAttendanceDay | null>(null);

  // Long-press timer for mobile press-and-hold
  const touchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);

  // Close context menu on window click or scroll
  useEffect(() => {
    const handleClose = () => {
      if (contextMenu?.visible) {
        setContextMenu(null);
      }
    };
    window.addEventListener('click', handleClose);
    window.addEventListener('scroll', handleClose, true);
    return () => {
      window.removeEventListener('click', handleClose);
      window.removeEventListener('scroll', handleClose, true);
    };
  }, [contextMenu]);

  // Handle right-click (desktop)
  const handleCellContextMenu = (e: React.MouseEvent, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();

    if (readOnly) {
      setDetailModalDay(resolved);
      return;
    }

    const clickX = e.clientX;
    const clickY = e.clientY;
    const menuWidth = 190;
    const menuHeight = 160;
    const adjustedX = clickX + menuWidth > window.innerWidth ? window.innerWidth - menuWidth - 10 : clickX;
    const adjustedY = clickY + menuHeight > window.innerHeight ? window.innerHeight - menuHeight - 10 : clickY;

    setContextMenu({
      visible: true,
      x: adjustedX,
      y: adjustedY,
      dateStr: resolved.dateStr,
      resolved,
    });
  };

  // Mobile Touch Handlers (Press-and-hold)
  const handleTouchStart = (e: React.TouchEvent, resolved: ResolvedAttendanceDay) => {
    if (readOnly) return;
    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };

    touchTimerRef.current = setTimeout(() => {
      const clickX = touch.clientX;
      const clickY = touch.clientY;
      const menuWidth = 190;
      const menuHeight = 160;
      const adjustedX = clickX + menuWidth > window.innerWidth ? window.innerWidth - menuWidth - 10 : clickX;
      const adjustedY = clickY + menuHeight > window.innerHeight ? window.innerHeight - menuHeight - 10 : clickY;

      setContextMenu({
        visible: true,
        x: adjustedX,
        y: adjustedY,
        dateStr: resolved.dateStr,
        resolved,
      });
      if (navigator.vibrate) {
        navigator.vibrate(40);
      }
    }, 500);
  };

  const handleTouchEnd = () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchStartPosRef.current.x);
    const dy = Math.abs(touch.clientY - touchStartPosRef.current.y);
    // If finger moves more than 10px, cancel long-press
    if (dx > 10 || dy > 10) {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
    }
  };

  // Open Details Modal safely (never triggers context menu)
  const handleOpenDetails = (e: React.MouseEvent, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    setDetailModalDay(resolved);
  };

  // Context Menu Action Handlers
  const handleMarkPresent = (dateStr: string) => {
    setContextMenu(null);
    onMarkAttendance?.(dateStr, 'P');
  };

  const handleMarkAbsent = (dateStr: string) => {
    setContextMenu(null);
    onMarkAttendance?.(dateStr, 'A');
  };

  const handleClearMarking = (dateStr: string) => {
    setContextMenu(null);
    onMarkAttendance?.(dateStr, '');
  };

  return (
    <div className="space-y-4">
      {/* Calendar Header / Period Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
            Monthly Attendance Calendar
          </span>
          <h2 className="text-lg font-bold text-slate-900">
            {monthName} {year} <span className="text-xs font-medium text-slate-500">({financialYearId})</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Employee: <strong className="text-slate-800">{employee.employeeName}</strong> ({employee.employeeId}) •{' '}
            Joining: <span className="font-mono text-slate-700">{formatDate(employee.joiningDate)}</span>
          </p>
        </div>

        {/* Legend pills */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="px-2 py-0.5 rounded-md font-bold bg-emerald-500 text-white shadow-2xs">P (Present)</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-rose-500 text-white shadow-2xs">A (Absent)</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-yellow-200 text-yellow-950 border border-yellow-400">AL</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-orange-200 text-orange-950 border border-orange-400">CL</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-sky-200 text-sky-950 border border-sky-400">SL</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-slate-300 text-slate-900 border border-slate-400">LWP</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-pink-200 text-pink-950 border border-pink-400">MO</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-[#78350f] text-white">GL (Gazetted)</span>
          <span className="px-2 py-0.5 rounded-md font-bold bg-purple-600 text-white">GL (Islamic)</span>
        </div>
      </div>

      {/* Helper instruction notice */}
      {!readOnly && (
        <div className="px-4 py-2 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-center justify-between text-xs text-blue-900">
          <span className="flex items-center gap-1.5 font-medium">
            <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              <strong>Right-click</strong> (desktop) or <strong>press and hold</strong> (mobile) on any cell to mark <strong>Present</strong> or <strong>Absent</strong>. Click any cell to view full details.
            </span>
          </span>
        </div>
      )}

      {/* Weekday Columns Header (Monday to Sunday) */}
      <div className="bg-slate-900 text-white rounded-t-2xl grid grid-cols-7 border-b border-slate-800 text-center font-bold text-xs py-2.5 shadow-sm">
        {WEEKDAY_COLUMNS.map((wName) => (
          <div key={wName} className="truncate px-1">
            <span className="hidden sm:inline">{wName}</span>
            <span className="sm:hidden">{wName.slice(0, 3)}</span>
          </div>
        ))}
      </div>

      {/* Monthly Days Grid */}
      <div className="bg-slate-100 p-2 rounded-b-2xl border border-slate-200 shadow-sm">
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {/* Leading blank offset cells for Day 1 alignment */}
          {Array.from({ length: leadingBlankCount }).map((_, i) => (
            <div
              key={`blank-${i}`}
              className="min-h-[85px] sm:min-h-[105px] bg-slate-200/50 border border-dashed border-slate-300/60 rounded-xl"
            />
          ))}

          {/* Actual Month Days */}
          {days.map((day) => {
            const resolved = resolveDateAttendanceStatus({
              dateStr: day.dateStr,
              employee,
              leaveRecords,
              combinedTransactions,
              leaveTypes,
              holidayEvents,
              islamicEvents,
              manualAttendance,
            });

            const detailsText = getLeaveDetailsText(resolved);

            return (
              <div
                key={day.dateStr}
                onClick={(e) => handleOpenDetails(e, resolved)}
                onContextMenu={(e) => handleCellContextMenu(e, resolved)}
                onTouchStart={(e) => handleTouchStart(e, resolved)}
                onTouchEnd={handleTouchEnd}
                onTouchMove={handleTouchMove}
                className={`relative min-h-[85px] sm:min-h-[105px] rounded-xl p-1.5 sm:p-2 border transition-all select-none flex flex-col justify-between shadow-2xs group cursor-pointer ${resolved.bgColorClass}`}
              >
                {/* Top Row: Date Number at Top-Left Corner */}
                <div className="flex items-start justify-between leading-none">
                  <span className="text-xs sm:text-sm font-extrabold tracking-tight">
                    {day.dayNumber}
                  </span>
                </div>

                {/* Center: Leave Code Centered, with Leave Details Directly Below */}
                <div className="flex-1 flex flex-col items-center justify-center text-center my-auto px-0.5">
                  {resolved.displayCode === 'Before Joining' ? (
                    <span className="text-[10px] sm:text-xs font-bold text-slate-500 bg-white/70 px-1.5 py-0.5 rounded border border-slate-300 block">
                      BJ
                    </span>
                  ) : resolved.displayCode ? (
                    <span className="text-base sm:text-lg font-extrabold tracking-tight leading-tight block">
                      {resolved.displayCode}
                    </span>
                  ) : null}

                  {detailsText && (
                    <span
                      title={detailsText}
                      className="text-[9px] sm:text-[10px] font-semibold leading-tight text-center line-clamp-2 px-0.5 opacity-90 mt-0.5 break-words"
                    >
                      {detailsText}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Desktop / Mobile Context Menu */}
      {contextMenu && contextMenu.visible && (
        <div
          style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
          className="fixed z-50 w-48 bg-white border border-slate-300 rounded-2xl shadow-2xl p-1.5 text-xs text-slate-800 space-y-1 animate-fadeIn"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between">
            <span className="font-bold text-slate-900">{formatDate(contextMenu.dateStr)}</span>
            <button
              onClick={() => setContextMenu(null)}
              className="text-slate-400 hover:text-slate-600 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Action 1: View Details */}
          <button
            type="button"
            onClick={(e) => handleOpenDetails(e, contextMenu.resolved)}
            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center gap-2 cursor-pointer font-medium text-slate-700"
          >
            <Info className="w-3.5 h-3.5 text-blue-600" />
            <span>View Details</span>
          </button>

          {/* Action 2: Present (Only if permitted) */}
          {contextMenu.resolved.canManualMark ? (
            <>
              <button
                type="button"
                onClick={() => handleMarkPresent(contextMenu.dateStr)}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-emerald-50 text-emerald-800 flex items-center gap-2 cursor-pointer font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Mark Present (P)</span>
              </button>

              <button
                type="button"
                onClick={() => handleMarkAbsent(contextMenu.dateStr)}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-rose-50 text-rose-800 flex items-center gap-2 cursor-pointer font-semibold"
              >
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
                <span>Mark Absent (A)</span>
              </button>

              {manualAttendance[contextMenu.dateStr] && (
                <button
                  type="button"
                  onClick={() => handleClearMarking(contextMenu.dateStr)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center gap-2 cursor-pointer font-medium border-t border-slate-100 mt-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Clear Marking</span>
                </button>
              )}
            </>
          ) : (
            <div className="px-2.5 py-2 text-[11px] text-amber-700 bg-amber-50 rounded-lg">
              Manual marking is disabled because an active Leave Transaction covers this date.
            </div>
          )}
        </div>
      )}

      {/* Date Details Modal */}
      {detailModalDay && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-slate-200 animate-fadeIn">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Calendar className="w-5 h-5 text-blue-600" />
                <h3 className="font-bold text-slate-900 text-base">Date Information</h3>
              </div>
              <button
                onClick={() => setDetailModalDay(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="space-y-4 text-xs">
              {/* Employee & Date Snapshot */}
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Employee ID:</span>
                  <span className="font-mono font-bold text-slate-900">{employee.employeeId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Employee Name:</span>
                  <span className="font-bold text-slate-900">{employee.employeeName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Date:</span>
                  <span className="font-bold text-blue-700">{formatDate(detailModalDay.dateStr)}</span>
                </div>
              </div>

              {/* Exact Information breakdown */}
              {detailModalDay.isLeave ? (
                /* LEAVE DETAILS */
                <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-blue-950">Leave Type:</span>
                    <span className="font-bold text-blue-900">{detailModalDay.leaveTypeName}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-blue-950">Short Code:</span>
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-blue-300 text-blue-800">
                      {detailModalDay.displayCode}
                    </span>
                  </div>
                  {detailModalDay.eventLabel && (
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-blue-950">Event Name:</span>
                      <span className="font-bold text-indigo-700">{detailModalDay.eventLabel}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-blue-950">Transaction Status:</span>
                    <span className="font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px]">
                      {detailModalDay.leaveStatus || 'Active'}
                    </span>
                  </div>
                  {detailModalDay.leaveRecord?.leaveId && (
                    <div className="flex items-center justify-between pt-2 border-t border-blue-200/60 text-[11px] text-slate-500">
                      <span>Leave Pass ID:</span>
                      <span className="font-mono font-semibold text-slate-700">
                        {detailModalDay.leaveRecord.leaveId}
                      </span>
                    </div>
                  )}
                </div>
              ) : detailModalDay.displayCode === 'P' || detailModalDay.displayCode === 'A' ? (
                /* PRESENT OR ABSENT */
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Attendance Status:</span>
                    <span
                      className={`font-bold px-2.5 py-1 rounded-full text-white ${
                        detailModalDay.displayCode === 'P' ? 'bg-emerald-600' : 'bg-rose-600'
                      }`}
                    >
                      {detailModalDay.displayLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Short Code:</span>
                    <span className="font-mono font-bold text-slate-900">{detailModalDay.displayCode}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 pt-1">
                    Marked manually by authorized user in muster roll.
                  </div>
                </div>
              ) : detailModalDay.isBeforeJoining ? (
                /* BEFORE JOINING */
                <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-2 text-amber-900">
                  <div className="font-bold flex items-center gap-1.5 text-amber-950">
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                    <span>Before Joining</span>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    This date precedes the employee's official joining date ({formatDate(employee.joiningDate)}). You can still mark Present or Absent through the context menu if authorized.
                  </p>
                </div>
              ) : (
                /* EMPTY DATE - EXACT REQUIRED MESSAGE */
                <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl text-center space-y-2">
                  <Clock className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="text-slate-600 font-medium">
                    No details available. Please mark attendance or wait for a leave record.
                  </p>
                </div>
              )}
            </div>

            {/* Close Button */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setDetailModalDay(null)}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
