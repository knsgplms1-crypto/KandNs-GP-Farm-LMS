import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, CheckCircle2, FileCheck, Layers, Printer, Sparkles } from 'lucide-react';
import { formatDateToDDMonYYYY } from '../../utils/dateUtils';
import { LeavePassBalanceColumn } from '../../utils/leavePassUtils';

export interface LeavePassBreakdownGroup {
  cardLeaves: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  monthlyOff: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  gazetted: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  islamic: {
    totalDays: number;
    items: Array<{ key: string; label: string; isCarriedForward?: boolean }>;
  };
}

export interface LeavePassDocumentProps {
  variant?: 'screen' | 'print';
  employeeId: string;
  employeeName: string;
  farm: string;
  designation: string;
  financialYearId: string;
  lastReturnDate: string; // Strictly from latest LeaveClosure or ''
  leaveStartDate: string;
  leaveEndDate: string;
  expectedReturnDate: string;
  totalDurationDays: number;
  remarks?: string;
  bookNo: string;
  serialNo: string;
  readOnlyBookSerial?: boolean;
  onBookNoChange?: (val: string) => void;
  onSerialNoChange?: (val: string) => void;
  onPrint?: () => void;
  breakdown: LeavePassBreakdownGroup;
  balanceDetails: LeavePassBalanceColumn[];
}

const DARK_BLUE = '#0F2C59';
const BLACK = '#000000';
const OPENING_BLUE = '#1D4ED8';
const ASSIGNED_GREEN = '#15803D';
const CLOSING_RED = '#DC2626';

export const LeavePassDocument: React.FC<LeavePassDocumentProps> = ({
  variant = 'screen',
  employeeId,
  employeeName,
  farm,
  designation,
  financialYearId,
  lastReturnDate,
  leaveStartDate,
  leaveEndDate,
  expectedReturnDate,
  totalDurationDays,
  remarks,
  bookNo,
  serialNo,
  readOnlyBookSerial = false,
  onBookNoChange,
  onSerialNoChange,
  onPrint,
  breakdown,
  balanceDetails,
}) => {
  const isPrint = variant === 'print';
  const formattedLastReturn = lastReturnDate ? formatDateToDDMonYYYY(lastReturnDate) : '';

  const hasAnyBreakdown =
    breakdown.cardLeaves.totalDays > 0 ||
    breakdown.monthlyOff.totalDays > 0 ||
    breakdown.gazetted.totalDays > 0 ||
    breakdown.islamic.totalDays > 0;

  return (
    <div
      className={
        isPrint
          ? 'bg-white rounded-md'
          : 'bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-5'
      }
      style={{
        border: '2px solid #0F172A',
        padding: isPrint ? '3.2mm 4.2mm' : undefined,
        color: BLACK,
      }}
    >
      {/* 1. LEAVE PASS HEADER */}
      <div
        className={
          isPrint
            ? 'flex items-center justify-between gap-3 pb-1.5 mb-1.5'
            : 'flex flex-col md:flex-row md:items-end justify-between gap-4 pb-3.5'
        }
        style={{ borderBottom: '1.5px solid #0F172A' }}
      >
        <div>
          <h3
            className={isPrint ? 'font-extrabold tracking-tight' : 'text-xl font-extrabold tracking-tight'}
            style={{
              color: DARK_BLUE,
              fontSize: isPrint ? '15px' : undefined,
              lineHeight: 1.15,
              margin: 0,
            }}
          >
            Leave Pass
          </h3>
        </div>

        {/* Book No, Serial No, and Print Button */}
        <div
          className={
            isPrint
              ? 'flex items-end gap-3 shrink-0'
              : 'flex flex-wrap items-end gap-3 shrink-0'
          }
        >
          <div className={isPrint ? 'flex items-center gap-1.5' : 'w-36'}>
            <label
              htmlFor={isPrint ? undefined : 'leave-pass-book-no'}
              className="block font-bold"
              style={{
                color: DARK_BLUE,
                fontSize: isPrint ? '10px' : '12px',
                marginBottom: isPrint ? 0 : '4px',
              }}
            >
              Book No
            </label>
            {isPrint || readOnlyBookSerial ? (
              <div
                className="font-mono font-bold flex items-center"
                style={{
                  minWidth: isPrint ? '26mm' : '100%',
                  height: isPrint ? '6mm' : '38px',
                  padding: isPrint ? '0 6px' : '0 10px',
                  border: '1.5px solid #0F172A',
                  borderRadius: isPrint ? '4px' : '10px',
                  backgroundColor: '#FFFFFF',
                  color: BLACK,
                  fontSize: isPrint ? '10.5px' : '13px',
                }}
              >
                {bookNo || ''}
              </div>
            ) : (
              <input
                id="leave-pass-book-no"
                type="text"
                value={bookNo}
                onChange={(e) => onBookNoChange?.(e.target.value)}
                aria-label="Book No"
                className="w-full font-mono font-bold text-black bg-white border border-slate-700 rounded-lg px-2.5 text-xs"
                style={{ color: BLACK, borderColor: '#334155' }}
              />
            )}
          </div>

          <div className={isPrint ? 'flex items-center gap-1.5' : 'w-36'}>
            <label
              htmlFor={isPrint ? undefined : 'leave-pass-serial-no'}
              className="block font-bold"
              style={{
                color: DARK_BLUE,
                fontSize: isPrint ? '10px' : '12px',
                marginBottom: isPrint ? 0 : '4px',
              }}
            >
              Serial No
            </label>
            {isPrint || readOnlyBookSerial ? (
              <div
                className="font-mono font-bold flex items-center"
                style={{
                  minWidth: isPrint ? '26mm' : '100%',
                  height: isPrint ? '6mm' : '38px',
                  padding: isPrint ? '0 6px' : '0 10px',
                  border: '1.5px solid #0F172A',
                  borderRadius: isPrint ? '4px' : '10px',
                  backgroundColor: '#FFFFFF',
                  color: BLACK,
                  fontSize: isPrint ? '10.5px' : '13px',
                }}
              >
                {serialNo || ''}
              </div>
            ) : (
              <input
                id="leave-pass-serial-no"
                type="text"
                value={serialNo}
                onChange={(e) => onSerialNoChange?.(e.target.value)}
                aria-label="Serial No"
                className="w-full font-mono font-bold text-black bg-white border border-slate-700 rounded-lg px-2.5 text-xs"
                style={{ color: BLACK, borderColor: '#334155' }}
              />
            )}
          </div>

          {!isPrint && onPrint && (
            <button
              type="button"
              onClick={onPrint}
              className="inline-flex items-center gap-2 px-4 h-[38px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer print:hidden"
            >
              <Printer className="w-4 h-4" />
              <span>Print</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. EMPLOYEE INFORMATION SECTION (NO HEADING) */}
      <div
        className={
          isPrint
            ? 'grid grid-cols-4 gap-2 mb-1.5 rounded-md'
            : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl p-4'
        }
        style={{
          border: '1.5px solid #475569',
          backgroundColor: '#FFFFFF',
          padding: isPrint ? '1.6mm 2.5mm' : undefined,
        }}
      >
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: isPrint ? '8.5px' : '11px' }}
          >
            Employee ID
          </span>
          <span
            className="font-mono font-bold block mt-0.5"
            style={{ color: BLACK, fontSize: isPrint ? '10.5px' : '14px' }}
          >
            {employeeId || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: isPrint ? '8.5px' : '11px' }}
          >
            Employee Name
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: isPrint ? '10.5px' : '14px' }}
          >
            {employeeName || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: isPrint ? '8.5px' : '11px' }}
          >
            Farm
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: isPrint ? '10.5px' : '14px' }}
          >
            {farm || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: isPrint ? '8.5px' : '11px' }}
          >
            Designation
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: isPrint ? '10.5px' : '14px' }}
          >
            {designation || '—'}
          </span>
        </div>
      </div>

      {/* 3. LEAVE DETAILS SECTION */}
      <div className={isPrint ? 'mb-1.5' : 'space-y-2'}>
        <div
          className={
            isPrint
              ? 'flex items-center gap-1.5 font-extrabold uppercase tracking-wider mb-1'
              : 'flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider'
          }
          style={{ color: DARK_BLUE, fontSize: isPrint ? '9.5px' : '12px' }}
        >
          <Calendar className={isPrint ? 'w-3 h-3' : 'w-3.5 h-3.5'} style={{ color: DARK_BLUE }} />
          <span>Leave Details</span>
        </div>

        <div
          className={
            isPrint
              ? 'grid grid-cols-6 gap-1.5 items-stretch rounded-md'
              : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-stretch rounded-xl p-4'
          }
          style={{
            border: '1.5px solid #475569',
            backgroundColor: '#FFFFFF',
            padding: isPrint ? '1.6mm 2.5mm' : undefined,
          }}
        >
          {/* 1. Financial Year */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: isPrint ? '8px' : '11px' }}
            >
              Financial Year
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: isPrint ? '10px' : '13px' }}
            >
              {financialYearId}
            </span>
          </div>

          {/* 2. Last Return Date (Strictly from LeaveClosure; blank if none) */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: isPrint ? '8px' : '11px' }}
            >
              Last Return Date
            </span>
            <span
              className="font-mono font-bold block mt-0.5 min-h-[16px]"
              style={{ color: BLACK, fontSize: isPrint ? '10px' : '13px' }}
            >
              {formattedLastReturn || '\u00A0'}
            </span>
          </div>

          {/* 3. Leave Start Date (Special Green Highlight Box) */}
          <div
            className={isPrint ? 'rounded px-1.5 py-1 flex flex-col justify-center' : 'rounded-xl px-3 py-2 flex flex-col justify-center'}
            style={{
              backgroundColor: '#E8F5E9',
              border: '2px solid #168044',
            }}
          >
            <span
              className="block font-extrabold uppercase tracking-wide"
              style={{ color: '#075C32', fontSize: isPrint ? '8px' : '11px' }}
            >
              Leave Start Date
            </span>
            <span
              className="font-mono font-extrabold block mt-0.5"
              style={{ color: '#075C32', fontSize: isPrint ? '11px' : '15px' }}
            >
              {formatDateToDDMonYYYY(leaveStartDate)}
            </span>
          </div>

          {/* 4. Leave End Date (Special Green Highlight Box) */}
          <div
            className={isPrint ? 'rounded px-1.5 py-1 flex flex-col justify-center' : 'rounded-xl px-3 py-2 flex flex-col justify-center'}
            style={{
              backgroundColor: '#E8F5E9',
              border: '2px solid #168044',
            }}
          >
            <span
              className="block font-extrabold uppercase tracking-wide"
              style={{ color: '#075C32', fontSize: isPrint ? '8px' : '11px' }}
            >
              Leave End Date
            </span>
            <span
              className="font-mono font-extrabold block mt-0.5"
              style={{ color: '#075C32', fontSize: isPrint ? '11px' : '15px' }}
            >
              {formatDateToDDMonYYYY(leaveEndDate)}
            </span>
          </div>

          {/* 5. Expected Return Date */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: isPrint ? '8px' : '11px' }}
            >
              Expected Return Date
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: isPrint ? '10px' : '13px' }}
            >
              {formatDateToDDMonYYYY(expectedReturnDate)}
            </span>
          </div>

          {/* 6. Total Duration (Days) */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: isPrint ? '8px' : '11px' }}
            >
              Total Duration (Days)
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: isPrint ? '10.5px' : '14px' }}
            >
              {totalDurationDays} Day(s)
            </span>
          </div>

          {remarks && (
            <div
              className={isPrint ? 'col-span-6 pt-1 mt-0.5 flex items-baseline gap-2' : 'sm:col-span-2 lg:col-span-6 pt-2 mt-1'}
              style={{ borderTop: '1px solid #CBD5E1' }}
            >
              <span
                className="font-bold uppercase tracking-wide"
                style={{ color: DARK_BLUE, fontSize: isPrint ? '8px' : '11px' }}
              >
                Remarks{isPrint ? ':' : ''}
              </span>
              <span
                className={isPrint ? 'font-medium' : 'block mt-0.5 font-medium text-xs'}
                style={{ color: BLACK, fontSize: isPrint ? '9.5px' : '13px' }}
              >
                {remarks}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 4. COMPONENT-LEVEL SCHEDULE BREAKDOWN (PRESERVED) */}
      {hasAnyBreakdown && (
        <div
          className={isPrint ? 'mb-1.5 pt-1' : 'space-y-3 pt-2'}
          style={{ borderTop: '1px solid #94A3B8' }}
        >
          <div
            className={
              isPrint
                ? 'flex items-center gap-1.5 font-extrabold uppercase tracking-wider mb-1'
                : 'flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider'
            }
            style={{ color: DARK_BLUE, fontSize: isPrint ? '9.5px' : '12px' }}
          >
            <FileCheck className={isPrint ? 'w-3 h-3' : 'w-3.5 h-3.5'} style={{ color: DARK_BLUE }} />
            <span>Component-Level Schedule Breakdown</span>
          </div>

          <div
            className={
              isPrint
                ? 'grid grid-cols-2 sm:grid-cols-4 gap-1.5'
                : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3'
            }
            style={
              isPrint
                ? {
                    display: 'grid',
                    gridTemplateColumns: `repeat(${
                      [
                        breakdown.cardLeaves.totalDays > 0,
                        breakdown.monthlyOff.totalDays > 0,
                        breakdown.gazetted.totalDays > 0,
                        breakdown.islamic.totalDays > 0,
                      ].filter(Boolean).length || 1
                    }, minmax(0, 1fr))`,
                    gap: '4px',
                  }
                : undefined
            }
          >
            {/* Card Leaves Breakdown */}
            {breakdown.cardLeaves.totalDays > 0 && (
              <div
                className={isPrint ? 'rounded p-1.5 space-y-1' : 'p-3.5 rounded-2xl space-y-2 text-xs'}
                style={{
                  backgroundColor: '#F8FAFF',
                  border: '1px solid #93C5FD',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: isPrint ? '9px' : '12px' }}
                  >
                    <Layers className={isPrint ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} style={{ color: OPENING_BLUE }} />
                    <span>Card Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: '1px solid #93C5FD',
                      fontSize: isPrint ? '8.5px' : '11px',
                    }}
                  >
                    {breakdown.cardLeaves.totalDays} Day(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {breakdown.cardLeaves.items.map((item) => (
                    <span
                      key={item.key}
                      className="px-1.5 py-0.5 bg-white rounded font-semibold"
                      style={{
                        color: BLACK,
                        border: '1px solid #60A5FA',
                        fontSize: isPrint ? '8.5px' : '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Monthly Off Breakdown */}
            {breakdown.monthlyOff.totalDays > 0 && (
              <div
                className={isPrint ? 'rounded p-1.5 space-y-1' : 'p-3.5 rounded-2xl space-y-2 text-xs'}
                style={{
                  backgroundColor: '#F8FAFF',
                  border: '1px solid #93C5FD',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: isPrint ? '9px' : '12px' }}
                  >
                    <Calendar className={isPrint ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} style={{ color: OPENING_BLUE }} />
                    <span>Monthly Off Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: '1px solid #93C5FD',
                      fontSize: isPrint ? '8.5px' : '11px',
                    }}
                  >
                    {breakdown.monthlyOff.totalDays} Day(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {breakdown.monthlyOff.items.map((item) => (
                    <span
                      key={item.key}
                      className="px-1.5 py-0.5 bg-white rounded font-mono font-semibold"
                      style={{
                        color: BLACK,
                        border: '1px solid #60A5FA',
                        fontSize: isPrint ? '8.5px' : '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Gazetted Holidays Breakdown */}
            {breakdown.gazetted.totalDays > 0 && (
              <div
                className={isPrint ? 'rounded p-1.5 space-y-1' : 'p-3.5 rounded-2xl space-y-2 text-xs'}
                style={{
                  backgroundColor: '#F7F7FF',
                  border: '1px solid #A5B4FC',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: isPrint ? '9px' : '12px' }}
                  >
                    <CheckCircle2 className={isPrint ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} style={{ color: DARK_BLUE }} />
                    <span>Gazetted Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: '1px solid #A5B4FC',
                      fontSize: isPrint ? '8.5px' : '11px',
                    }}
                  >
                    {breakdown.gazetted.totalDays} Day(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {breakdown.gazetted.items.map((item) => (
                    <span
                      key={item.key}
                      className="px-1.5 py-0.5 bg-white rounded font-semibold"
                      style={{
                        color: BLACK,
                        border: '1px solid #818CF8',
                        fontSize: isPrint ? '8.5px' : '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Islamic Holidays Breakdown */}
            {breakdown.islamic.totalDays > 0 && (
              <div
                className={isPrint ? 'rounded p-1.5 space-y-1' : 'p-3.5 rounded-2xl space-y-2 text-xs'}
                style={{
                  backgroundColor: '#FCF8FF',
                  border: '1px solid #D8B4FE',
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: isPrint ? '9px' : '12px' }}
                  >
                    <Sparkles className={isPrint ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} style={{ color: '#6B21A8' }} />
                    <span>Islamic Holidays</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: '1px solid #D8B4FE',
                      fontSize: isPrint ? '8.5px' : '11px',
                    }}
                  >
                    {breakdown.islamic.totalDays} Day(s)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {breakdown.islamic.items.map((item) => (
                    <span
                      key={item.key}
                      className="px-1.5 py-0.5 bg-white rounded font-semibold"
                      style={{
                        color: BLACK,
                        border: item.isCarriedForward ? '1px solid #D97706' : '1px solid #C084FC',
                        fontSize: isPrint ? '8.5px' : '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. NEW BALANCE DETAILS SECTION (AL, CL, SL) */}
      <div
        className={isPrint ? 'pt-1.5' : 'space-y-2.5 pt-2'}
        style={{ borderTop: '1px solid #94A3B8' }}
      >
        <div
          className={
            isPrint
              ? 'font-extrabold uppercase tracking-wider mb-1'
              : 'text-xs font-extrabold uppercase tracking-wider'
          }
          style={{ color: DARK_BLUE, fontSize: isPrint ? '9.5px' : '12px' }}
        >
          Balance Details
        </div>

        <div
          className={isPrint ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-1 sm:grid-cols-3 gap-3.5'}
          style={
            isPrint
              ? { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }
              : undefined
          }
        >
          {balanceDetails.map((col) => (
            <div
              key={col.code}
              className={isPrint ? 'rounded-md px-2.5 py-1.5' : 'rounded-xl p-3.5'}
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #475569',
              }}
            >
              <div
                className="font-extrabold text-center pb-1 mb-1.5"
                style={{
                  color: DARK_BLUE,
                  fontSize: isPrint ? '10.5px' : '13px',
                  borderBottom: '1px solid #CBD5E1',
                }}
              >
                {col.code}
              </div>

              <div className={isPrint ? 'space-y-1' : 'space-y-2'}>
                {/* Opening — Blue */}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-bold"
                    style={{ color: OPENING_BLUE, fontSize: isPrint ? '9.5px' : '12px' }}
                  >
                    Opening
                  </span>
                  <span
                    className="font-mono font-extrabold tabular-nums"
                    style={{ color: OPENING_BLUE, fontSize: isPrint ? '10.5px' : '13px' }}
                  >
                    {col.opening}
                  </span>
                </div>

                {/* Assigned — Green */}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-bold"
                    style={{ color: ASSIGNED_GREEN, fontSize: isPrint ? '9.5px' : '12px' }}
                  >
                    Assigned
                  </span>
                  <span
                    className="font-mono font-extrabold tabular-nums"
                    style={{ color: ASSIGNED_GREEN, fontSize: isPrint ? '10.5px' : '13px' }}
                  >
                    {col.assigned}
                  </span>
                </div>

                {/* Closing — Red inside Red circular/oval border */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    className="font-bold"
                    style={{ color: CLOSING_RED, fontSize: isPrint ? '9.5px' : '12px' }}
                  >
                    Closing
                  </span>
                  <span
                    className="inline-flex items-center justify-center font-mono font-extrabold tabular-nums rounded-full"
                    style={{
                      color: CLOSING_RED,
                      border: `2px solid ${CLOSING_RED}`,
                      minWidth: isPrint ? '22px' : '30px',
                      height: isPrint ? '20px' : '28px',
                      padding: isPrint ? '0 5px' : '0 8px',
                      fontSize: isPrint ? '10.5px' : '13px',
                      lineHeight: 1,
                    }}
                  >
                    {col.closing}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. PRINT-ONLY SIGNATURE SECTION (NO HEADING, 3 COLUMNS, HIDDEN ON SCREEN) */}
      {isPrint && (
        <div
          className="leave-pass-print-only grid-cols-3 gap-6"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: '16px',
            marginTop: '2.5mm',
            paddingTop: '1mm',
          }}
        >
          <div className="text-center">
            <div style={{ height: '9mm', borderBottom: '1px solid #000000', marginBottom: '2px' }} />
            <span
              className="font-bold block"
              style={{ color: BLACK, fontSize: '9.5px' }}
            >
              Signature of Individual
            </span>
          </div>
          <div className="text-center">
            <div style={{ height: '9mm', borderBottom: '1px solid #000000', marginBottom: '2px' }} />
            <span
              className="font-bold block"
              style={{ color: BLACK, fontSize: '9.5px' }}
            >
              Signature of Supervisor
            </span>
          </div>
          <div className="text-center">
            <div style={{ height: '9mm', borderBottom: '1px solid #000000', marginBottom: '2px' }} />
            <span
              className="font-bold block"
              style={{ color: BLACK, fontSize: '9.5px' }}
            >
              Signature of Incharge
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

interface LeavePassPrintPortalProps extends Omit<LeavePassDocumentProps, 'variant' | 'onPrint'> {
  active: boolean;
}

export const LeavePassPrintPortal: React.FC<LeavePassPrintPortalProps> = ({ active, ...docProps }) => {
  useEffect(() => {
    if (!active) return;
    document.body.classList.add('leave-pass-print-active');
    return () => {
      document.body.classList.remove('leave-pass-print-active');
    };
  }, [active]);

  if (!active || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div className="leave-pass-print-portal" aria-hidden="true">
      <div className="leave-pass-print-page">
        <div className="leave-pass-print-copy">
          <LeavePassDocument {...docProps} variant="print" readOnlyBookSerial />
        </div>
        <div className="leave-pass-cut-line" />
        <div className="leave-pass-print-copy">
          <LeavePassDocument {...docProps} variant="print" readOnlyBookSerial />
        </div>
      </div>
    </div>,
    document.body
  );
};
