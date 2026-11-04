import React, { useState, useRef, useEffect } from 'react';
import {
  Employee,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  AttendanceCalendarColors,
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
  getAttendanceCardStyle,
  getEffectiveCalendarCardColors,
} from '../../utils/attendanceColorUtils';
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
    if (['P', 'A', 'OD', 'TRF', 'RES', 'LFT'].includes(resolved.displayCode)) {
      return resolved.displayLabel;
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
  manualAttendance: Record<string, 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT' | string>;
  onMarkAttendance?: (dateStr: string, status: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT' | '') => void;
  readOnly?: boolean;
  cardColors?: AttendanceCalendarColors;
}

interface ContextMenuOptionConfig {
  code: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT';
  menuName: string;
  status: string;
  dotColorClass: string;
}

const CONTEXT_MENU_OPTIONS: ContextMenuOptionConfig[] = [
  {
    code: 'P',
    menuName: 'Present (P)',
    status: 'Present',
    dotColorClass: 'bg-emerald-800 border-emerald-900',
  },
  {
    code: 'A',
    menuName: 'Absent (A)',
    status: 'Absent',
    dotColorClass: 'bg-red-600 border-red-700',
  },
  {
    code: 'OD',
    menuName: 'Out Duty (OD)',
    status: 'Out Duty',
    dotColorClass: 'bg-emerald-400 border-emerald-500',
  },
  {
    code: 'TRF',
    menuName: 'Transferred (TRF)',
    status: 'Transferred',
    dotColorClass: 'bg-teal-600 border-teal-700',
  },
  {
    code: 'RES',
    menuName: 'Resigned (RES)',
    status: 'Resigned',
    dotColorClass: 'bg-orange-600 border-orange-700',
  },
  {
    code: 'LFT',
    menuName: 'Left (LFT)',
    status: 'Left',
    dotColorClass: 'bg-slate-700 border-slate-800',
  },
];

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
  cardColors,
}) => {
  // Centralized effective card colors
  const effectiveColors = React.useMemo(() => {
    return getEffectiveCalendarCardColors(cardColors);
  }, [cardColors]);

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

  // Long-press timer and tracking for mobile press-and-hold
  const touchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const isLongPressActiveRef = useRef<boolean>(false);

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

  // Handle right-click (desktop) -> opens 6-option context menu
  const handleCellContextMenu = (e: React.MouseEvent, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();

    if (readOnly) {
      return;
    }

    const clickX = e.clientX;
    const clickY = e.clientY;
    const menuWidth = 210;
    const menuHeight = 280;
    const adjustedX =
      clickX + menuWidth > window.innerWidth ? Math.max(10, window.innerWidth - menuWidth - 10) : clickX;
    const adjustedY =
      clickY + menuHeight > window.innerHeight ? Math.max(10, window.innerHeight - menuHeight - 10) : clickY;

    setContextMenu({
      visible: true,
      x: adjustedX,
      y: adjustedY,
      dateStr: resolved.dateStr,
      resolved,
    });
  };

  // Mobile Touch Handlers (Press-and-hold) -> opens 6-option context menu
  const handleTouchStart = (e: React.TouchEvent, resolved: ResolvedAttendanceDay) => {
    if (readOnly) return;
    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressActiveRef.current = false;

    touchTimerRef.current = setTimeout(() => {
      isLongPressActiveRef.current = true;
      const currentTouch = touchStartPosRef.current;
      const clickX = currentTouch ? currentTouch.x : touch.clientX;
      const clickY = currentTouch ? currentTouch.y : touch.clientY;
      const menuWidth = 210;
      const menuHeight = 280;
      const adjustedX =
        clickX + menuWidth > window.innerWidth ? Math.max(10, window.innerWidth - menuWidth - 10) : clickX;
      const adjustedY =
        clickY + menuHeight > window.innerHeight ? Math.max(10, window.innerHeight - menuHeight - 10) : clickY;

      setContextMenu({
        visible: true,
        x: adjustedX,
        y: adjustedY,
        dateStr: resolved.dateStr,
        resolved,
      });

      if (navigator.vibrate) {
        try {
          navigator.vibrate(40);
        } catch (_) {}
      }
    }, 500);
  };

  const handleTouchEnd = () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;
    // Keep isLongPressActiveRef true momentarily so subsequent click event is swallowed
    if (isLongPressActiveRef.current) {
      setTimeout(() => {
        isLongPressActiveRef.current = false;
      }, 350);
    }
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

  // Normal click / single tap handler -> opens existing Details modal
  const handleCardClick = (e: React.MouseEvent, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();

    // Prevent long-press release from triggering normal tap action
    if (isLongPressActiveRef.current) {
      return;
    }

    setContextMenu(null);
    setDetailModalDay(resolved);
  };

  // Context Menu Status Selection Handler
  const handleSelectStatus = (
    e: React.MouseEvent,
    dateStr: string,
    status: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    onMarkAttendance?.(dateStr, status);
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

        {/* Legend pills showing the exact centralized color system */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {([
            { key: 'P', label: 'P (Present)' },
            { key: 'A', label: 'A (Absent)' },
            { key: 'OD', label: 'OD (Out Duty)' },
            { key: 'TRF', label: 'TRF (Transferred)' },
            { key: 'RES', label: 'RES (Resigned)' },
            { key: 'LFT', label: 'LFT (Left)' },
            { key: 'AL', label: 'AL' },
            { key: 'CL', label: 'CL' },
            { key: 'SL', label: 'SL' },
            { key: 'LWP', label: 'LWP' },
            { key: 'MO', label: 'MO' },
            { key: 'GL_GAZETTED', label: 'GL (Gazetted)' },
            { key: 'GL_ISLAMIC', label: 'GL (Islamic)' },
          ] as const).map((item) => {
            const conf = effectiveColors[item.key];
            return (
              <span
                key={item.key}
                style={{
                  backgroundColor: conf.bgColor,
                  color: conf.textColor,
                  borderColor: conf.borderColor,
                }}
                className="px-2 py-0.5 rounded-md font-bold border shadow-2xs select-none"
              >
                {item.label}
              </span>
            );
          })}
        </div>
      </div>

      {/* Helper instruction notice */}
      {!readOnly && (
        <div className="px-4 py-2 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-center justify-between text-xs text-blue-900">
          <span className="flex items-center gap-1.5 font-medium">
            <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              <strong>Right-click</strong> (desktop) or <strong>press and hold</strong> (mobile) on any cell to open attendance options. <strong>Click or tap</strong> to view details.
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
            const cardStyle = getAttendanceCardStyle(
              resolved.displayCode,
              resolved.category,
              resolved.displayLabel,
              effectiveColors
            );

            return (
              <div
                key={day.dateStr}
                onClick={(e) => handleCardClick(e, resolved)}
                onContextMenu={(e) => handleCellContextMenu(e, resolved)}
                onTouchStart={(e) => handleTouchStart(e, resolved)}
                onTouchEnd={handleTouchEnd}
                onTouchMove={handleTouchMove}
                style={
                  cardStyle.isConfigured
                    ? {
                        backgroundColor: cardStyle.bgColor,
                        color: cardStyle.textColor,
                        borderColor: cardStyle.borderColor,
                      }
                    : undefined
                }
                className={`relative min-h-[85px] sm:min-h-[105px] rounded-xl p-1.5 sm:p-2 border transition-all select-none flex flex-col justify-between shadow-2xs group cursor-pointer ${
                  cardStyle.isConfigured ? '' : resolved.bgColorClass
                }`}
              >
                {/* Top Row: Date Number at Top-Left Corner */}
                <div className="flex items-start justify-between leading-none">
                  <span className="text-xs sm:text-sm font-extrabold tracking-tight">
                    {day.dayNumber}
                  </span>
                </div>

                {/* Center: Attendance / Leave Code Centered, with Details Text Directly Below */}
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

      {/* Desktop / Mobile Context Menu (Exactly 6 options in specified order) */}
      {contextMenu && contextMenu.visible && (
        <>
          {/* Backdrop to close context menu on click or tap outside */}
          <div
            className="fixed inset-0 z-40 bg-transparent"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setContextMenu(null);
            }}
            onTouchStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setContextMenu(null);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />

          <div
            style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
            className="fixed z-50 w-52 bg-white border border-slate-300 rounded-2xl shadow-2xl p-1.5 text-xs text-slate-800 space-y-1 animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between">
              <span className="font-bold text-slate-900">{formatDate(contextMenu.dateStr)}</span>
              <button
                type="button"
                onClick={() => setContextMenu(null)}
                className="text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {contextMenu.resolved.canManualMark ? (
              <div className="space-y-0.5 py-0.5">
                {CONTEXT_MENU_OPTIONS.map((opt) => {
                  const optColor = effectiveColors[opt.code];
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={(e) => handleSelectStatus(e, contextMenu.dateStr, opt.code)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 flex items-center justify-between cursor-pointer font-medium text-slate-800 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0 border"
                          style={{
                            backgroundColor: optColor ? optColor.bgColor : undefined,
                            borderColor: optColor ? optColor.borderColor : undefined,
                          }}
                        />
                        <span className="text-xs font-semibold text-slate-800">{opt.menuName}</span>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-slate-400">{opt.code}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-2.5 py-2 text-[11px] text-amber-700 bg-amber-50 rounded-lg">
                Manual marking is disabled because an active Leave Transaction covers this date.
              </div>
            )}
          </div>
        </>
      )}

      {/* Existing Date Details Modal (Preserved exactly) */}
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
                    {(() => {
                      const leaveBadge = getAttendanceCardStyle(
                        detailModalDay.displayCode,
                        detailModalDay.category,
                        detailModalDay.displayLabel,
                        effectiveColors
                      );
                      return (
                        <span
                          style={
                            leaveBadge.isConfigured
                              ? {
                                  backgroundColor: leaveBadge.bgColor,
                                  color: leaveBadge.textColor,
                                  borderColor: leaveBadge.borderColor,
                                }
                              : undefined
                          }
                          className="font-mono font-bold px-2 py-0.5 rounded border border-blue-300 text-blue-800 shadow-2xs"
                        >
                          {detailModalDay.displayCode}
                        </span>
                      );
                    })()}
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
              ) : ['P', 'A', 'OD', 'TRF', 'RES', 'LFT'].includes(detailModalDay.displayCode) ? (
                /* MANUAL ATTENDANCE (P, A, OD, TRF, RES, LFT) */
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">Attendance Status:</span>
                    {(() => {
                      const manualBadge = getAttendanceCardStyle(
                        detailModalDay.displayCode,
                        detailModalDay.category,
                        detailModalDay.displayLabel,
                        effectiveColors
                      );
                      return (
                        <span
                          style={
                            manualBadge.isConfigured
                              ? {
                                  backgroundColor: manualBadge.bgColor,
                                  color: manualBadge.textColor,
                                  borderColor: manualBadge.borderColor,
                                }
                              : undefined
                          }
                          className="font-bold px-2.5 py-1 rounded-full text-xs shadow-2xs border"
                        >
                          {detailModalDay.displayLabel}
                        </span>
                      );
                    })()}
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
                    This date precedes the employee's official joining date ({formatDate(employee.joiningDate)}). You can still mark attendance through the context menu if authorized.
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
