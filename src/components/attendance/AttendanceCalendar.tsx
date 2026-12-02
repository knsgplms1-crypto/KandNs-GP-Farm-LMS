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
  X,
  Eraser,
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
  shortcutsDisabled?: boolean;
}

interface ContextMenuOptionConfig {
  code: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT';
  menuName: string;
  shortcutKey: string;
  status: string;
  dotColorClass: string;
}

const CONTEXT_MENU_OPTIONS: ContextMenuOptionConfig[] = [
  {
    code: 'P',
    menuName: 'Present (P)',
    shortcutKey: 'P',
    status: 'Present',
    dotColorClass: 'bg-emerald-800 border-emerald-900',
  },
  {
    code: 'A',
    menuName: 'Absent (A)',
    shortcutKey: 'A',
    status: 'Absent',
    dotColorClass: 'bg-red-600 border-red-700',
  },
  {
    code: 'OD',
    menuName: 'Out Duty (OD)',
    shortcutKey: 'O',
    status: 'Out Duty',
    dotColorClass: 'bg-emerald-400 border-emerald-500',
  },
  {
    code: 'TRF',
    menuName: 'Transferred (TRF)',
    shortcutKey: 'T',
    status: 'Transferred',
    dotColorClass: 'bg-teal-600 border-teal-700',
  },
  {
    code: 'RES',
    menuName: 'Resigned (RES)',
    shortcutKey: 'R',
    status: 'Resigned',
    dotColorClass: 'bg-orange-600 border-orange-700',
  },
  {
    code: 'LFT',
    menuName: 'Left (LFT)',
    shortcutKey: 'L',
    status: 'Left',
    dotColorClass: 'bg-slate-700 border-slate-800',
  },
];

const KEYBOARD_STATUS_SHORTCUTS: Record<string, 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT'> = {
  p: 'P',
  a: 'A',
  o: 'OD',
  t: 'TRF',
  r: 'RES',
  l: 'LFT',
};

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
  shortcutsDisabled = false,
}) => {
  // Centralized effective card colors
  const effectiveColors = React.useMemo(() => {
    return getEffectiveCalendarCardColors(cardColors);
  }, [cardColors]);

  // Calendar Grid Days
  const { days, leadingBlankCount } = React.useMemo(() => {
    return getCalendarDaysForMonth(year, monthNumber);
  }, [year, monthNumber]);

  // Selected Date Card State
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);
  const calendarContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const isCalendarActiveRef = useRef<boolean>(false);

  // Context Menu State
  const [contextMenu, setContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    dateStr: string;
    resolved: ResolvedAttendanceDay;
  } | null>(null);

  // Long-press timer and tracking for mobile press-and-hold
  const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const isLongPressActiveRef = useRef<boolean>(false);
  const longPressResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear stale selection/context menu when month, year, or employee changes
  useEffect(() => {
    setSelectedDateStr((prev) => {
      if (!prev) return null;
      return days.some((d) => d.dateStr === prev) ? prev : null;
    });
    setContextMenu(null);
  }, [days, employee.employeeId]);

  // Clean up touch timers on unmount
  useEffect(() => {
    return () => {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
      if (longPressResetTimerRef.current) {
        clearTimeout(longPressResetTimerRef.current);
        longPressResetTimerRef.current = null;
      }
    };
  }, []);

  // Track active interaction context (deactivate keyboard shortcuts when user clicks outside calendar)
  useEffect(() => {
    const handleDocumentPointerDown = (e: PointerEvent) => {
      if (
        calendarContainerRef.current &&
        !calendarContainerRef.current.contains(e.target as Node)
      ) {
        isCalendarActiveRef.current = false;
      }
    };
    document.addEventListener('pointerdown', handleDocumentPointerDown);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown);
    };
  }, []);

  // Keep latest props/state in a ref for single-registration keyboard listener
  const latestKeyStateRef = useRef({
    days,
    selectedDateStr,
    readOnly,
    shortcutsDisabled,
    contextMenuVisible: Boolean(contextMenu?.visible),
    employee,
    leaveRecords,
    combinedTransactions,
    leaveTypes,
    holidayEvents,
    islamicEvents,
    manualAttendance,
    onMarkAttendance,
  });
  latestKeyStateRef.current = {
    days,
    selectedDateStr,
    readOnly,
    shortcutsDisabled,
    contextMenuVisible: Boolean(contextMenu?.visible),
    employee,
    leaveRecords,
    combinedTransactions,
    leaveTypes,
    holidayEvents,
    islamicEvents,
    manualAttendance,
    onMarkAttendance,
  };

  // Desktop Keyboard Arrow Navigation & Attendance Shortcuts
  useEffect(() => {
    const isEditableElement = (el: Element | null): boolean => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
        return true;
      }
      if ((el as HTMLElement).isContentEditable) {
        return true;
      }
      return Boolean(el.closest('[contenteditable="true"]'));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const state = latestKeyStateRef.current;

      if (state.shortcutsDisabled) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const targetEl = e.target as Element | null;
      const activeEl = document.activeElement;
      if (isEditableElement(targetEl) || isEditableElement(activeEl)) {
        return;
      }

      if (document.querySelector('[role="dialog"]')) {
        return;
      }

      if (e.key === 'Escape' && state.contextMenuVisible) {
        e.preventDefault();
        setContextMenu(null);
        return;
      }

      if (!state.selectedDateStr) return;

      const isInsideCalendar =
        isCalendarActiveRef.current ||
        Boolean(calendarContainerRef.current && calendarContainerRef.current.contains(activeEl));
      if (!isInsideCalendar) return;

      const currentIdx = state.days.findIndex((d) => d.dateStr === state.selectedDateStr);
      if (currentIdx === -1) return;

      // 1. Arrow Key Navigation (strictly within current displayed month)
      let arrowDelta: number | null = null;
      if (e.key === 'ArrowRight') arrowDelta = 1;
      else if (e.key === 'ArrowLeft') arrowDelta = -1;
      else if (e.key === 'ArrowDown') arrowDelta = 7;
      else if (e.key === 'ArrowUp') arrowDelta = -7;

      if (arrowDelta !== null) {
        e.preventDefault();
        const targetIdx = currentIdx + arrowDelta;
        if (targetIdx >= 0 && targetIdx < state.days.length) {
          const nextDateStr = state.days[targetIdx].dateStr;
          setContextMenu(null);
          setSelectedDateStr(nextDateStr);
          const targetNode = cardRefs.current[nextDateStr];
          if (targetNode) {
            targetNode.focus({ preventScroll: true });
            targetNode.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }
        return;
      }

      // 2. Attendance Status Keyboard Shortcuts (P, A, O, T, R, L, Delete)
      if (state.readOnly) return;

      let mappedStatus: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT' | '' | undefined;
      if (e.key === 'Delete') {
        mappedStatus = '';
      } else {
        mappedStatus = KEYBOARD_STATUS_SHORTCUTS[e.key.toLowerCase()];
      }

      if (mappedStatus === undefined) return;

      e.preventDefault();
      const resolved = resolveDateAttendanceStatus({
        dateStr: state.selectedDateStr,
        employee: state.employee,
        leaveRecords: state.leaveRecords,
        combinedTransactions: state.combinedTransactions,
        leaveTypes: state.leaveTypes,
        holidayEvents: state.holidayEvents,
        islamicEvents: state.islamicEvents,
        manualAttendance: state.manualAttendance,
      });

      if (!resolved.canManualMark) {
        return;
      }

      setContextMenu(null);
      state.onMarkAttendance?.(state.selectedDateStr, mappedStatus);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Close context menu on window click or scroll
  useEffect(() => {
    if (!contextMenu?.visible) return;
    const handleWindowClick = () => {
      if (isLongPressActiveRef.current) return;
      setContextMenu(null);
    };
    const handleWindowScroll = () => {
      if (isLongPressActiveRef.current) return;
      setContextMenu(null);
    };
    window.addEventListener('click', handleWindowClick);
    window.addEventListener('scroll', handleWindowScroll, true);
    return () => {
      window.removeEventListener('click', handleWindowClick);
      window.removeEventListener('scroll', handleWindowScroll, true);
    };
  }, [contextMenu]);

  const computeMenuPosition = (clientX: number, clientY: number) => {
    const menuWidth = 220;
    const menuHeight = 330;
    const adjustedX =
      clientX + menuWidth > window.innerWidth ? Math.max(10, window.innerWidth - menuWidth - 10) : clientX;
    const adjustedY =
      clientY + menuHeight > window.innerHeight ? Math.max(10, window.innerHeight - menuHeight - 10) : clientY;
    return { x: adjustedX, y: adjustedY };
  };

  // Handle right-click (desktop) -> selects card and opens 7-option context menu
  const handleCellContextMenu = (e: React.MouseEvent, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();

    isCalendarActiveRef.current = true;
    setSelectedDateStr(resolved.dateStr);

    if (readOnly || isLongPressActiveRef.current) {
      return;
    }

    const { x, y } = computeMenuPosition(e.clientX, e.clientY);
    setContextMenu({
      visible: true,
      x,
      y,
      dateStr: resolved.dateStr,
      resolved,
    });
  };

  // Mobile Touch Handlers (Press-and-hold) -> opens 7-option context menu
  const handleTouchStart = (e: React.TouchEvent, resolved: ResolvedAttendanceDay) => {
    if (readOnly) return;
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    isLongPressActiveRef.current = false;

    touchTimerRef.current = setTimeout(() => {
      isLongPressActiveRef.current = true;
      isCalendarActiveRef.current = true;
      setSelectedDateStr(resolved.dateStr);

      const currentTouch = touchStartPosRef.current;
      const clickX = currentTouch ? currentTouch.x : touch.clientX;
      const clickY = currentTouch ? currentTouch.y : touch.clientY;
      const { x, y } = computeMenuPosition(clickX, clickY);

      setContextMenu({
        visible: true,
        x,
        y,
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

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;
    // Keep isLongPressActiveRef true momentarily so subsequent synthetic click/contextmenu is swallowed
    if (isLongPressActiveRef.current) {
      if (e.cancelable) {
        e.preventDefault();
      }
      if (longPressResetTimerRef.current) {
        clearTimeout(longPressResetTimerRef.current);
      }
      longPressResetTimerRef.current = setTimeout(() => {
        isLongPressActiveRef.current = false;
        longPressResetTimerRef.current = null;
      }, 400);
    }
  };

  const handleTouchCancel = () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
    touchStartPosRef.current = null;
    isLongPressActiveRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current) return;
    const touch = e.touches[0];
    if (!touch) return;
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

  // Normal click / single tap handler -> selects date card only (Date Information popup disabled)
  const handleCardClick = (e: React.MouseEvent<HTMLDivElement>, resolved: ResolvedAttendanceDay) => {
    e.preventDefault();
    e.stopPropagation();

    // Prevent long-press release from triggering normal tap action or closing menu
    if (isLongPressActiveRef.current) {
      return;
    }

    setContextMenu(null);
    isCalendarActiveRef.current = true;
    setSelectedDateStr(resolved.dateStr);
    e.currentTarget.focus({ preventScroll: true });
  };

  // Context Menu Status Selection Handler (includes Clear via '')
  const handleSelectStatus = (
    e: React.MouseEvent,
    dateStr: string,
    status: 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT' | ''
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    isCalendarActiveRef.current = true;
    setSelectedDateStr(dateStr);
    cardRefs.current[dateStr]?.focus({ preventScroll: true });
    onMarkAttendance?.(dateStr, status);
  };

  return (
    <div ref={calendarContainerRef} className="space-y-4">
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
      </div>

      {/* Helper instruction notice */}
      {!readOnly && (
        <div className="px-4 py-2 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-center justify-between text-xs text-blue-900">
          <span className="flex items-center gap-1.5 font-medium">
            <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>
              <strong>Click or tap</strong> a date card to select it. <strong>Right-click</strong> (desktop),{' '}
              <strong>press and hold</strong> (mobile), or use <strong>arrow keys + shortcuts</strong>{' '}
              (P, A, O, T, R, L, Delete) to update attendance.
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

            const isSelected = selectedDateStr === day.dateStr;

            return (
              <div
                key={day.dateStr}
                ref={(el) => {
                  cardRefs.current[day.dateStr] = el;
                }}
                data-date={day.dateStr}
                data-selected={isSelected ? 'true' : 'false'}
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={(e) => handleCardClick(e, resolved)}
                onContextMenu={(e) => handleCellContextMenu(e, resolved)}
                onTouchStart={(e) => handleTouchStart(e, resolved)}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={handleTouchCancel}
                onTouchMove={handleTouchMove}
                style={{
                  ...(cardStyle.isConfigured
                    ? {
                        backgroundColor: cardStyle.bgColor,
                        color: cardStyle.textColor,
                        borderColor: cardStyle.borderColor,
                      }
                    : undefined),
                  WebkitTouchCallout: 'none',
                  WebkitUserSelect: 'none',
                  userSelect: 'none',
                  touchAction: 'pan-y',
                }}
                className={`relative min-h-[85px] sm:min-h-[105px] rounded-xl p-1.5 sm:p-2 border transition-all select-none flex flex-col justify-between shadow-2xs group cursor-pointer focus:outline-none ${
                  cardStyle.isConfigured ? '' : resolved.bgColorClass
                } ${
                  isSelected
                    ? 'ring-4 ring-blue-600 ring-offset-2 ring-offset-slate-100 shadow-lg z-10 scale-[1.02]'
                    : ''
                }`}
              >
                {/* Top Row: Date Number at Top-Left Corner + Clear Selection Indicator at Top-Right */}
                <div className="flex items-start justify-between leading-none">
                  <span className="text-xs sm:text-sm font-extrabold tracking-tight">
                    {day.dayNumber}
                  </span>
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full bg-blue-600 ring-2 ring-white shadow-xs shrink-0"
                      title="Selected Date"
                    />
                  )}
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

      {/* Desktop / Mobile Context Menu (Exactly 7 options in specified order) */}
      {contextMenu && contextMenu.visible && (
        <>
          {/* Backdrop to close context menu on click or tap outside */}
          <div
            className="fixed inset-0 z-40 bg-transparent"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (isLongPressActiveRef.current) return;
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
            className="fixed z-50 w-56 bg-white border border-slate-300 rounded-2xl shadow-2xl p-1.5 text-xs text-slate-800 space-y-1 animate-fadeIn select-none"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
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
                      <span className="text-[10px] font-mono font-bold text-slate-400">{opt.shortcutKey}</span>
                    </button>
                  );
                })}

                <div className="border-t border-slate-100 my-1 pt-1">
                  <button
                    type="button"
                    onClick={(e) => handleSelectStatus(e, contextMenu.dateStr, '')}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-rose-50 flex items-center justify-between cursor-pointer font-medium text-slate-800 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Eraser className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800">Clear</span>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-slate-400">Del</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="px-2.5 py-2 text-[11px] text-amber-700 bg-amber-50 rounded-lg">
                Manual marking is disabled because an active Leave Transaction covers this date.
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
