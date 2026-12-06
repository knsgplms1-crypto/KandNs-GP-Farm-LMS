import React, { useEffect, useState, useCallback } from 'react';
import { ArrowLeft, Download, AlertCircle, RefreshCw, Calendar } from 'lucide-react';
import { Employee } from '../../types';
import {
  buildEmployeeLeaveCardModel,
  EmployeeLeaveCardModel,
  fetchEmployeeLeaveCardData,
  LeaveCardQuotaCell,
} from '../../utils/leaveCardUtils';
import { exportLeaveCardToPdf } from '../../utils/leaveCardPdf';
import { formatDate } from '../../utils/dateUtils';

interface LeaveCardPageProps {
  employee: Employee;
  onBack: () => void;
}

const TXN_ROW_SEPARATOR_CELL_CLASS =
  'border-b-[4px]! border-b-[#000000]! border-solid!';

const SECONDARY_COL_TYPOGRAPHY =
  'font-sans not-italic text-xs font-semibold text-slate-800 text-left tabular-nums';

const SECONDARY_COL_EMPTY_TYPOGRAPHY =
  'font-sans not-italic text-xs font-semibold text-slate-300 text-left select-none';

const QuotaTransactionCellView: React.FC<{ cell: LeaveCardQuotaCell }> = ({ cell }) => {
  const openingValue = cell.opening !== null ? cell.opening : cell.closing;
  const showAssigned = cell.isAssigned && cell.assigned !== null;

  return (
    <div className="inline-flex flex-col items-stretch justify-center py-0.5 min-w-[92px] w-full max-w-[116px] mx-auto">
      {/* 1. Opening Balance — Blue (Always visible) */}
      <div
        className="min-h-[18px] flex items-center justify-between gap-2 px-0.5"
        title="Historical opening balance immediately before this transaction"
      >
        <span className="text-[10px] font-semibold text-blue-600 leading-none">
          Opening
        </span>
        <span className="text-blue-700 font-bold text-xs leading-none tabular-nums font-mono">
          {openingValue !== null ? openingValue : '—'}
        </span>
      </div>

      {/* 2. First Horizontal Separator Line (Always Visible) */}
      <span className="w-full border-t border-slate-300 my-1 block" aria-hidden="true" />

      {/* 3. Assigned — Green, slightly larger font (Dash when not assigned in this transaction) */}
      <div
        className="min-h-[22px] flex items-center justify-between gap-2 px-0.5"
        title={showAssigned ? 'Leave days assigned in this transaction' : 'Not assigned in this transaction'}
      >
        <span className="text-[10px] font-semibold text-emerald-700 leading-none">
          Assigned
        </span>
        <span className="text-emerald-700 font-extrabold text-[15px] leading-none tabular-nums font-mono">
          {showAssigned ? cell.assigned : '—'}
        </span>
      </div>

      {/* 4. Second Horizontal Separator Line (Always Visible) */}
      <span className="w-full border-t border-slate-300 my-1 block" aria-hidden="true" />

      {/* 5. Closing Balance — Always visible inside Red circular border */}
      <div
        className="min-h-[26px] flex items-center justify-between gap-2 px-0.5"
        title="Historical closing balance immediately after this transaction"
      >
        <span className="text-[10px] font-semibold text-red-600 leading-none">
          Closing
        </span>
        <span className="inline-flex items-center justify-center min-w-[26px] h-[26px] px-1 rounded-full border-[1.5px] border-red-500 text-red-600 font-extrabold text-xs leading-none tabular-nums font-mono bg-red-50/40">
          {cell.closing !== null ? cell.closing : ''}
        </span>
      </div>
    </div>
  );
};

export const LeaveCardPage: React.FC<LeaveCardPageProps> = ({ employee, onBack }) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [cardModel, setCardModel] = useState<EmployeeLeaveCardModel | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  const loadLeaveCard = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCardModel(null);

    try {
      const raw = await fetchEmployeeLeaveCardData(employee);
      const model = buildEmployeeLeaveCardModel(raw);
      setCardModel(model);
    } catch (err: any) {
      console.error('Failed to load employee Leave Card:', err);
      setError(
        err?.message ||
          'Unable to load complete leave history and quota balances for this employee. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, [employee]);

  useEffect(() => {
    loadLeaveCard();
  }, [loadLeaveCard]);

  // Scroll to top cleanly when opening standalone Leave Card page
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [employee.employeeId]);

  const handleDownloadPdf = async () => {
    if (loading || error || !cardModel || exporting) return;
    setExporting(true);
    try {
      await exportLeaveCardToPdf(cardModel);
    } finally {
      setExporting(false);
    }
  };

  // Initial employee display directly from the clicked DB row while detailed history loads
  const empInfo = cardModel?.employeeInfo || {
    employeeId: employee.employeeId || '—',
    employeeName: employee.employeeName || '—',
    designation: employee.designation || '—',
    joiningDateDisplay: employee.joiningDate ? formatDate(employee.joiningDate) : '—',
  };

  const canExport = !loading && !error && Boolean(cardModel) && !exporting;

  return (
    <div className="space-y-6 pb-8">
      {/* ===================================================================== */}
      {/* TOP HEADER: LEFT (Back) | CENTER (Leave Card) | RIGHT (Download PDF) */}
      {/* ===================================================================== */}
      <header className="bg-white border border-slate-300 rounded-xl px-4 py-3.5 sm:px-6 shadow-2xs">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          {/* LEFT: Back Button */}
          <div className="justify-self-start">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer shadow-2xs"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Back</span>
            </button>
          </div>

          {/* CENTER: Page Title */}
          <h1 className="justify-self-center text-center text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight whitespace-nowrap">
            Leave Card
          </h1>

          {/* RIGHT: Download PDF Button */}
          <div className="justify-self-end">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={!canExport}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl border border-emerald-700 disabled:border-emerald-300 transition cursor-pointer shadow-xs whitespace-nowrap"
              title={
                loading
                  ? 'Please wait until Leave Card data finishes loading'
                  : error
                  ? 'Export disabled due to data load error'
                  : `Download Leave_Card_${empInfo.employeeId}.pdf`
              }
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>{exporting ? 'Exporting...' : 'Download PDF'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* SECTION ONE: EMPLOYEE INFORMATION (Compact Two-Row Side-by-Side)      */}
      {/* ===================================================================== */}
      <section
        aria-label="Employee Information"
        className="bg-white border border-slate-300 rounded-xl px-5 py-3.5 shadow-2xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
          {/* ROW 1: Employee ID | Employee Name */}
          <div className="flex items-baseline gap-2.5 border-b border-slate-100 pb-2">
            <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] min-w-[115px] shrink-0">
              Employee ID
            </span>
            <span className="font-mono font-extrabold text-slate-900 text-sm">
              {empInfo.employeeId}
            </span>
          </div>

          <div className="flex items-baseline gap-2.5 border-b border-slate-100 pb-2">
            <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] min-w-[115px] shrink-0">
              Employee Name
            </span>
            <span className="font-bold text-slate-900 text-sm">
              {empInfo.employeeName}
            </span>
          </div>

          {/* ROW 2: Designation | Joining Date */}
          <div className="flex items-baseline gap-2.5 pt-0.5">
            <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] min-w-[115px] shrink-0">
              Designation
            </span>
            <span className="font-semibold text-slate-800 text-xs sm:text-sm">
              {empInfo.designation}
            </span>
          </div>

          <div className="flex items-baseline gap-2.5 pt-0.5">
            <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] min-w-[115px] shrink-0">
              Joining Date
            </span>
            <span className="font-mono font-bold text-slate-900 text-xs sm:text-sm">
              {empInfo.joiningDateDisplay}
            </span>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* LOADING / ERROR / EMPTY STATES                                        */}
      {/* ===================================================================== */}
      {loading && (
        <div className="bg-white border border-slate-300 rounded-xl p-10 text-center space-y-3 shadow-2xs">
          <div className="w-9 h-9 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-bold text-slate-800">Loading Leave Card History...</p>
          <p className="text-xs text-slate-500">
            Reconstructing Financial Year transactions, historical remaining balances, and summaries.
          </p>
        </div>
      )}

      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xs">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-rose-900">Unable to Load Leave Card</h2>
              <p className="text-xs text-rose-700 mt-0.5">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadLeaveCard}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl transition cursor-pointer shrink-0 self-start sm:self-center"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {!loading && !error && cardModel && cardModel.sections.length === 0 && (
        <div className="bg-white border border-slate-300 rounded-xl p-10 text-center shadow-2xs">
          <p className="text-sm font-bold text-slate-700">
            No Leave Transactions Found for This Employee.
          </p>
        </div>
      )}

      {/* ===================================================================== */}
      {/* FINANCIAL YEAR-WISE DYNAMIC SECTIONS (Newest FY first)                */}
      {/* ===================================================================== */}
      {!loading && !error && cardModel && cardModel.sections.length > 0 && (
        <div className="space-y-6">
          {cardModel.sections.map((section) => {
            const alEncashedNote =
              section.summary.find((s) => s.key === 'AL')?.encashedDays || 0;

            return (
              <section
                key={section.financialYearId}
                className="bg-white border border-slate-300 rounded-xl p-4 sm:p-5 shadow-2xs space-y-5"
              >
                {/* Bold Financial Year Heading */}
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
                    <Calendar className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Financial Year {section.financialYearDisplay}</span>
                  </h2>
                  <span className="text-xs font-semibold text-slate-500">
                    {section.transactions.length}{' '}
                    {section.transactions.length === 1 ? 'Transaction' : 'Transactions'}
                  </span>
                </div>

                {/* Nine-Column Transaction Table */}
                <div className="border border-[#000000] rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold uppercase text-[11px] tracking-wider">
                          <th className="px-3 py-2.5 text-left whitespace-nowrap border-r border-r-[#666666] border-t-0!">
                            Start Date
                          </th>
                          <th className="px-3 py-2.5 text-left whitespace-nowrap border-r border-r-[#666666] border-t-0!">
                            End Date
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[106px]">
                            AL
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[106px]">
                            CL
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[106px]">
                            SL
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[64px]">
                            LWP
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[105px]">
                            MO
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-r border-r-[#666666] border-t-0! min-w-[120px]">
                            GL
                          </th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap border-t-0! min-w-[200px]">
                            Islamic Holidays
                          </th>
                        </tr>
                      </thead>
                      <tbody className="text-slate-800">
                        {section.transactions.map((txn) => (
                          <tr
                            key={txn.leaveId}
                            className="hover:bg-slate-50/80 transition align-middle border-b-[4px]! border-b-[#000000]! border-solid!"
                          >
                            {/* 1. Start Date */}
                            <td className={`px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap border-r border-r-[#666666] ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.startDateDisplay}
                            </td>

                            {/* 2. End Date */}
                            <td className={`px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap border-r border-r-[#666666] ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.endDateDisplay}
                            </td>

                            {/* 3. AL */}
                            <td className={`px-3 py-2 text-center border-r border-r-[#666666] ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              <QuotaTransactionCellView cell={txn.al} />
                            </td>

                            {/* 4. CL */}
                            <td className={`px-3 py-2 text-center border-r border-r-[#666666] ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              <QuotaTransactionCellView cell={txn.cl} />
                            </td>

                            {/* 5. SL */}
                            <td className={`px-3 py-2 text-center border-r border-r-[#666666] ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              <QuotaTransactionCellView cell={txn.sl} />
                            </td>

                            {/* 6. LWP */}
                            <td className={`px-3 py-2.5 text-left border-r border-r-[#666666] align-top! ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.lwp !== null ? (
                                <span className={SECONDARY_COL_TYPOGRAPHY}>
                                  {txn.lwp}
                                </span>
                              ) : (
                                <span className={SECONDARY_COL_EMPTY_TYPOGRAPHY}>—</span>
                              )}
                            </td>

                            {/* 7. MO */}
                            <td className={`px-3 py-2.5 text-left border-r border-r-[#666666] align-top! ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.mo.length > 0 ? (
                                <div className={`space-y-0.5 whitespace-nowrap ${SECONDARY_COL_TYPOGRAPHY}`}>
                                  {txn.mo.map((line, idx) => (
                                    <div key={`${txn.leaveId}-mo-${idx}`}>{line}</div>
                                  ))}
                                </div>
                              ) : (
                                <span className={SECONDARY_COL_EMPTY_TYPOGRAPHY}>—</span>
                              )}
                            </td>

                            {/* 8. GL */}
                            <td className={`px-3 py-2.5 text-left border-r border-r-[#666666] align-top! ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.gl.length > 0 ? (
                                <div className={`space-y-0.5 whitespace-nowrap ${SECONDARY_COL_TYPOGRAPHY}`}>
                                  {txn.gl.map((line, idx) => (
                                    <div key={`${txn.leaveId}-gl-${idx}`}>{line}</div>
                                  ))}
                                </div>
                              ) : (
                                <span className={SECONDARY_COL_EMPTY_TYPOGRAPHY}>—</span>
                              )}
                            </td>

                            {/* 9. Islamic Holidays */}
                            <td className={`px-3 py-2.5 text-left align-top! ${TXN_ROW_SEPARATOR_CELL_CLASS}`}>
                              {txn.islamicHolidays.length > 0 ? (
                                <div className={`space-y-0.5 ${SECONDARY_COL_TYPOGRAPHY}`}>
                                  {txn.islamicHolidays.map((line, idx) => (
                                    <div key={`${txn.leaveId}-isl-${idx}`}>{line}</div>
                                  ))}
                                </div>
                              ) : (
                                <span className={SECONDARY_COL_EMPTY_TYPOGRAPHY}>—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Financial Year Summary Table */}
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Financial Year Summary ({section.financialYearDisplay})
                    </h3>
                    {alEncashedNote > 0 && (
                      <span className="text-[11px] font-medium text-slate-500">
                        AL Closing Balance reflects {alEncashedNote} encashed day{alEncashedNote === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold uppercase text-[11px] tracking-wider">
                            <th className="px-4 py-2.5 text-left border-r border-slate-200">
                              Leave Type
                            </th>
                            <th className="px-4 py-2.5 text-right border-r border-slate-200">
                              Opening Balance
                            </th>
                            <th className="px-4 py-2.5 text-right border-r border-slate-200">
                              Total Assigned
                            </th>
                            <th className="px-4 py-2.5 text-right">
                              Closing Balance
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 text-slate-800">
                          {section.summary.map((row) => (
                            <tr key={row.key} className="hover:bg-slate-50/70 transition">
                              <td className="px-4 py-2.5 font-bold text-slate-900 border-r border-slate-100">
                                {row.leaveTypeLabel}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 border-r border-slate-100 tabular-nums">
                                {row.openingBalanceDisplay}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-700 border-r border-slate-100 tabular-nums">
                                {row.totalAssigned}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                                {row.closingBalanceDisplay}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* ===================================================================== */}
      {/* BOTTOM BACK BUTTON (Identical navigation action to Top Back Button)   */}
      {/* ===================================================================== */}
      <div className="pt-2 flex items-center justify-start">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer shadow-2xs"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Back</span>
        </button>
      </div>
    </div>
  );
};
