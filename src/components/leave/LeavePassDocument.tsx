import React from 'react';
import { Calendar, CheckCircle2, Download, FileCheck, Layers, Sparkles } from 'lucide-react';
import { formatDateToDDMonYYYY } from '../../utils/dateUtils';
import { LeavePassBalanceColumn } from '../../utils/leavePassUtils';
import { LEAVE_PASS_BREAKDOWN_COLORS } from '../../utils/leavePassPdf';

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
  onDownloadPdf?: () => void;
  breakdown: LeavePassBreakdownGroup;
  balanceDetails: LeavePassBalanceColumn[];
}

const DARK_BLUE = '#0F2C59';
const BLACK = '#000000';
const OPENING_BLUE = '#1D4ED8';
const ASSIGNED_GREEN = '#15803D';
const CLOSING_RED = '#DC2626';

export const LeavePassDocument: React.FC<LeavePassDocumentProps> = ({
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
  onDownloadPdf,
  breakdown,
  balanceDetails,
}) => {
  const formattedLastReturn = lastReturnDate ? formatDateToDDMonYYYY(lastReturnDate) : '';

  const hasAnyBreakdown =
    breakdown.cardLeaves.totalDays > 0 ||
    breakdown.monthlyOff.totalDays > 0 ||
    breakdown.gazetted.totalDays > 0 ||
    breakdown.islamic.totalDays > 0;

  return (
    <div
      className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm space-y-5"
      style={{
        border: '2px solid #0F172A',
        color: BLACK,
      }}
    >
      {/* 1. LEAVE PASS HEADER */}
      <div
        className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-3.5"
        style={{ borderBottom: '1.5px solid #0F172A' }}
      >
        <div>
          <h3
            className="text-xl font-extrabold tracking-tight"
            style={{
              color: DARK_BLUE,
              lineHeight: 1.15,
              margin: 0,
            }}
          >
            Leave Pass
          </h3>
        </div>

        {/* Book No, Serial No, and Direct PDF Download Button */}
        <div className="flex flex-wrap items-end gap-3 shrink-0">
          <div className="w-36">
            <label
              htmlFor="leave-pass-book-no"
              className="block font-bold"
              style={{
                color: DARK_BLUE,
                fontSize: '12px',
                marginBottom: '4px',
              }}
            >
              Book No
            </label>
            {readOnlyBookSerial ? (
              <div
                className="font-mono font-bold flex items-center"
                style={{
                  minWidth: '100%',
                  height: '38px',
                  padding: '0 10px',
                  border: '1.5px solid #0F172A',
                  borderRadius: '10px',
                  backgroundColor: '#FFFFFF',
                  color: BLACK,
                  fontSize: '13px',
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

          <div className="w-36">
            <label
              htmlFor="leave-pass-serial-no"
              className="block font-bold"
              style={{
                color: DARK_BLUE,
                fontSize: '12px',
                marginBottom: '4px',
              }}
            >
              Serial No
            </label>
            {readOnlyBookSerial ? (
              <div
                className="font-mono font-bold flex items-center"
                style={{
                  minWidth: '100%',
                  height: '38px',
                  padding: '0 10px',
                  border: '1.5px solid #0F172A',
                  borderRadius: '10px',
                  backgroundColor: '#FFFFFF',
                  color: BLACK,
                  fontSize: '13px',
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

          {onDownloadPdf && (
            <button
              type="button"
              onClick={onDownloadPdf}
              className="inline-flex items-center gap-2 px-4 h-[38px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. EMPLOYEE INFORMATION SECTION (NO HEADING) */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl p-4"
        style={{
          border: '1.5px solid #475569',
          backgroundColor: '#FFFFFF',
        }}
      >
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: '11px' }}
          >
            Employee ID
          </span>
          <span
            className="font-mono font-bold block mt-0.5"
            style={{ color: BLACK, fontSize: '14px' }}
          >
            {employeeId || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: '11px' }}
          >
            Employee Name
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: '14px' }}
          >
            {employeeName || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: '11px' }}
          >
            Farm
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: '14px' }}
          >
            {farm || '—'}
          </span>
        </div>
        <div>
          <span
            className="block font-bold uppercase tracking-wide"
            style={{ color: DARK_BLUE, fontSize: '11px' }}
          >
            Designation
          </span>
          <span
            className="font-bold block mt-0.5 truncate"
            style={{ color: BLACK, fontSize: '14px' }}
          >
            {designation || '—'}
          </span>
        </div>
      </div>

      {/* 3. LEAVE DETAILS SECTION */}
      <div className="space-y-2">
        <div
          className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider"
          style={{ color: DARK_BLUE, fontSize: '12px' }}
        >
          <Calendar className="w-3.5 h-3.5" style={{ color: DARK_BLUE }} />
          <span>Leave Details</span>
        </div>

        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-stretch rounded-xl p-4"
          style={{
            border: '1.5px solid #475569',
            backgroundColor: '#FFFFFF',
          }}
        >
          {/* 1. Financial Year */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: '11px' }}
            >
              Financial Year
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: '13px' }}
            >
              {financialYearId}
            </span>
          </div>

          {/* 2. Last Return Date (Strictly from LeaveClosure; blank if none) */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: '11px' }}
            >
              Last Return Date
            </span>
            <span
              className="font-mono font-bold block mt-0.5 min-h-[16px]"
              style={{ color: BLACK, fontSize: '13px' }}
            >
              {formattedLastReturn || '\u00A0'}
            </span>
          </div>

          {/* 3. Leave Start Date (Special Green Highlight Box) */}
          <div
            className="rounded-xl px-3 py-2 flex flex-col justify-center"
            style={{
              backgroundColor: '#E8F5E9',
              border: '2px solid #168044',
            }}
          >
            <span
              className="block font-extrabold uppercase tracking-wide"
              style={{ color: '#075C32', fontSize: '11px' }}
            >
              Leave Start Date
            </span>
            <span
              className="font-mono font-extrabold block mt-0.5"
              style={{ color: '#075C32', fontSize: '15px' }}
            >
              {formatDateToDDMonYYYY(leaveStartDate)}
            </span>
          </div>

          {/* 4. Leave End Date (Special Green Highlight Box) */}
          <div
            className="rounded-xl px-3 py-2 flex flex-col justify-center"
            style={{
              backgroundColor: '#E8F5E9',
              border: '2px solid #168044',
            }}
          >
            <span
              className="block font-extrabold uppercase tracking-wide"
              style={{ color: '#075C32', fontSize: '11px' }}
            >
              Leave End Date
            </span>
            <span
              className="font-mono font-extrabold block mt-0.5"
              style={{ color: '#075C32', fontSize: '15px' }}
            >
              {formatDateToDDMonYYYY(leaveEndDate)}
            </span>
          </div>

          {/* 5. Expected Return Date */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: '11px' }}
            >
              Expected Return Date
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: '13px' }}
            >
              {formatDateToDDMonYYYY(expectedReturnDate)}
            </span>
          </div>

          {/* 6. Total Duration (Days) */}
          <div className="flex flex-col justify-center">
            <span
              className="block font-bold uppercase tracking-wide"
              style={{ color: DARK_BLUE, fontSize: '11px' }}
            >
              Total Duration (Days)
            </span>
            <span
              className="font-mono font-bold block mt-0.5"
              style={{ color: BLACK, fontSize: '14px' }}
            >
              {totalDurationDays} Day(s)
            </span>
          </div>

          {remarks && (
            <div
              className="sm:col-span-2 lg:col-span-6 pt-2 mt-1"
              style={{ borderTop: '1px solid #CBD5E1' }}
            >
              <span
                className="font-bold uppercase tracking-wide"
                style={{ color: DARK_BLUE, fontSize: '11px' }}
              >
                Remarks
              </span>
              <span
                className="block mt-0.5 font-medium text-xs"
                style={{ color: BLACK, fontSize: '13px' }}
              >
                {remarks}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 4. COMPONENT-LEVEL SCHEDULE BREAKDOWN (STANDARDIZED PASTEL BACKGROUNDS + #000000 BORDERS) */}
      {hasAnyBreakdown && (
        <div
          className="space-y-3 pt-2"
          style={{ borderTop: '1px solid #94A3B8' }}
        >
          <div
            className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider"
            style={{ color: DARK_BLUE, fontSize: '12px' }}
          >
            <FileCheck className="w-3.5 h-3.5" style={{ color: DARK_BLUE }} />
            <span>Component-Level Schedule Breakdown</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Card Leaves (AL / CL / SL) — Light Blue (#E3F2FD) + #000000 Border */}
            {breakdown.cardLeaves.totalDays > 0 && (
              <div
                className="p-3.5 rounded-2xl space-y-2 text-xs"
                style={{
                  backgroundColor: LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.background,
                  border: `1px solid ${LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.border}`,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: '12px' }}
                  >
                    <Layers
                      className="w-3.5 h-3.5"
                      style={{ color: LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.accent }}
                    />
                    <span>Card Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: `1px solid ${BLACK}`,
                      fontSize: '11px',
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
                        border: '1px solid #334155',
                        fontSize: '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Monthly Off Leaves — Light Yellow (#FFF8D6) + #000000 Border */}
            {breakdown.monthlyOff.totalDays > 0 && (
              <div
                className="p-3.5 rounded-2xl space-y-2 text-xs"
                style={{
                  backgroundColor: LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.background,
                  border: `1px solid ${LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.border}`,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: '12px' }}
                  >
                    <Calendar
                      className="w-3.5 h-3.5"
                      style={{ color: LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.accent }}
                    />
                    <span>Monthly Off Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: `1px solid ${BLACK}`,
                      fontSize: '11px',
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
                        border: '1px solid #334155',
                        fontSize: '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Credit / Gazetted Leaves — Light Green (#E8F5E9) + #000000 Border */}
            {breakdown.gazetted.totalDays > 0 && (
              <div
                className="p-3.5 rounded-2xl space-y-2 text-xs"
                style={{
                  backgroundColor: LEAVE_PASS_BREAKDOWN_COLORS.gazetted.background,
                  border: `1px solid ${LEAVE_PASS_BREAKDOWN_COLORS.gazetted.border}`,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: '12px' }}
                  >
                    <CheckCircle2
                      className="w-3.5 h-3.5"
                      style={{ color: LEAVE_PASS_BREAKDOWN_COLORS.gazetted.accent }}
                    />
                    <span>Gazetted Leaves</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: `1px solid ${BLACK}`,
                      fontSize: '11px',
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
                        border: '1px solid #334155',
                        fontSize: '11px',
                      }}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Islamic Holidays — Light Red (#FDE8E7) + #000000 Border */}
            {breakdown.islamic.totalDays > 0 && (
              <div
                className="p-3.5 rounded-2xl space-y-2 text-xs"
                style={{
                  backgroundColor: LEAVE_PASS_BREAKDOWN_COLORS.islamic.background,
                  border: `1px solid ${LEAVE_PASS_BREAKDOWN_COLORS.islamic.border}`,
                }}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="font-bold flex items-center gap-1"
                    style={{ color: DARK_BLUE, fontSize: '12px' }}
                  >
                    <Sparkles
                      className="w-3.5 h-3.5"
                      style={{ color: LEAVE_PASS_BREAKDOWN_COLORS.islamic.accent }}
                    />
                    <span>Islamic Holidays</span>
                  </span>
                  <span
                    className="font-mono font-bold px-1.5 py-0.5 rounded bg-white"
                    style={{
                      color: DARK_BLUE,
                      border: `1px solid ${BLACK}`,
                      fontSize: '11px',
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
                        border: item.isCarriedForward ? '1px solid #B45309' : '1px solid #334155',
                        fontSize: '11px',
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

      {/* 5. BALANCE DETAILS SECTION (AL, CL, SL) */}
      <div
        className="space-y-2.5 pt-2"
        style={{ borderTop: '1px solid #94A3B8' }}
      >
        <div
          className="text-xs font-extrabold uppercase tracking-wider"
          style={{ color: DARK_BLUE, fontSize: '12px' }}
        >
          Balance Details
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {balanceDetails.map((col) => (
            <div
              key={col.code}
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: '#FFFFFF',
                border: '1.5px solid #475569',
              }}
            >
              <div
                className="font-extrabold text-center pb-1 mb-1.5"
                style={{
                  color: DARK_BLUE,
                  fontSize: '13px',
                  borderBottom: '1px solid #CBD5E1',
                }}
              >
                {col.code}
              </div>

              <div className="space-y-2">
                {/* Opening — Blue */}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-bold"
                    style={{ color: OPENING_BLUE, fontSize: '12px' }}
                  >
                    Opening
                  </span>
                  <span
                    className="font-mono font-extrabold tabular-nums"
                    style={{ color: OPENING_BLUE, fontSize: '13px' }}
                  >
                    {col.opening}
                  </span>
                </div>

                {/* Assigned — Green */}
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-bold"
                    style={{ color: ASSIGNED_GREEN, fontSize: '12px' }}
                  >
                    Assigned
                  </span>
                  <span
                    className="font-mono font-extrabold tabular-nums"
                    style={{ color: ASSIGNED_GREEN, fontSize: '13px' }}
                  >
                    {col.assigned}
                  </span>
                </div>

                {/* Closing — Red inside Red circular/oval border */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    className="font-bold"
                    style={{ color: CLOSING_RED, fontSize: '12px' }}
                  >
                    Closing
                  </span>
                  <span
                    className="inline-flex items-center justify-center font-mono font-extrabold tabular-nums rounded-full"
                    style={{
                      color: CLOSING_RED,
                      border: `2px solid ${CLOSING_RED}`,
                      minWidth: '30px',
                      height: '28px',
                      padding: '0 8px',
                      fontSize: '13px',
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
    </div>
  );
};
