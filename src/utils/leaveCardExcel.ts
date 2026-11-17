import * as XLSX from 'xlsx';
import { EmployeeLeaveCardModel } from './leaveCardUtils';

export function buildLeaveCardFilename(employeeId: string): string {
  const safeId = String(employeeId || 'Employee')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_');
  return `Leave_Card_${safeId || 'Employee'}.xlsx`;
}

function formatQuotaCellForExcel(
  cell: { assigned: number; remaining: number | null } | null
): string {
  if (!cell) return '—';
  const remText = cell.remaining !== null ? String(cell.remaining) : '—';
  return `Assigned: ${cell.assigned}\nRemaining: ${remText}`;
}

/**
 * Builds the SheetJS Workbook for an Employee Leave Card.
 * Kept pure so unit tests can inspect exact sheet rows, columns, and numeric/multiline values.
 */
export function buildLeaveCardWorkbook(model: EmployeeLeaveCardModel): XLSX.WorkBook {
  const rows: Array<Array<string | number>> = [];
  const rowLineCounts: number[] = [];
  const merges: XLSX.Range[] = [];

  const pushRow = (cells: Array<string | number>, maxLines = 1) => {
    rows.push(cells);
    rowLineCounts.push(Math.max(1, maxLines));
  };

  // Document Title
  pushRow(['Leave Card']);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } });

  // Section One: Employee Information (2-row side-by-side layout)
  pushRow([
    'Employee ID',
    model.employeeInfo.employeeId,
    'Employee Name',
    model.employeeInfo.employeeName,
  ]);
  pushRow([
    'Designation',
    model.employeeInfo.designation,
    'Joining Date',
    model.employeeInfo.joiningDateDisplay,
  ]);
  pushRow([]);

  if (model.sections.length === 0) {
    pushRow(['No Leave Transactions Found for This Employee.']);
  } else {
    for (const section of model.sections) {
      // Financial Year Heading
      const headingRowIdx = rows.length;
      pushRow([`Financial Year: ${section.financialYearDisplay}`]);
      merges.push({ s: { r: headingRowIdx, c: 0 }, e: { r: headingRowIdx, c: 8 } });

      // Nine-Column Transaction Table Header (Repeated for every FY)
      pushRow([
        'Start Date',
        'End Date',
        'AL',
        'CL',
        'SL',
        'LWP',
        'MO',
        'GL',
        'Islamic Holidays',
      ]);

      // Chronological Transaction Rows (Oldest Start Date -> Newest Start Date)
      for (const txn of section.transactions) {
        const alText = formatQuotaCellForExcel(txn.al);
        const clText = formatQuotaCellForExcel(txn.cl);
        const slText = formatQuotaCellForExcel(txn.sl);
        const lwpVal: string | number = txn.lwp !== null ? txn.lwp : '—';
        const moText = txn.mo.length > 0 ? txn.mo.join('\n') : '—';
        const glText = txn.gl.length > 0 ? txn.gl.join('\n') : '—';
        const islamicText = txn.islamicHolidays.length > 0 ? txn.islamicHolidays.join('\n') : '—';

        const maxLines = Math.max(
          txn.al ? 2 : 1,
          txn.cl ? 2 : 1,
          txn.sl ? 2 : 1,
          txn.mo.length || 1,
          txn.gl.length || 1,
          txn.islamicHolidays.length || 1
        );

        pushRow(
          [
            txn.startDateDisplay,
            txn.endDateDisplay,
            alText,
            clText,
            slText,
            lwpVal,
            moText,
            glText,
            islamicText,
          ],
          maxLines
        );
      }

      pushRow([]);

      // Financial Year Summary Heading & Table
      pushRow([`Financial Year Summary (${section.financialYearDisplay})`]);
      pushRow(['Leave Type', 'Opening Balance', 'Total Assigned', 'Closing Balance']);

      for (const sumRow of section.summary) {
        pushRow([
          sumRow.leaveTypeLabel,
          sumRow.openingBalance !== null ? sumRow.openingBalance : '—',
          sumRow.totalAssigned,
          sumRow.closingBalance !== null ? sumRow.closingBalance : '—',
        ]);
      }

      pushRow([]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Apply clean column widths across all 9 columns
  ws['!cols'] = [
    { wch: 24 }, // Start Date / Leave Type in summary
    { wch: 16 }, // End Date / Opening Balance
    { wch: 16 }, // AL / Total Assigned
    { wch: 16 }, // CL / Closing Balance
    { wch: 16 }, // SL
    { wch: 12 }, // LWP
    { wch: 16 }, // MO
    { wch: 18 }, // GL
    { wch: 38 }, // Islamic Holidays
  ];

  // Apply row heights scaled for multiline wrapped cells
  ws['!rows'] = rowLineCounts.map((lines) =>
    lines > 1 ? { hpt: Math.max(22, lines * 16 + 6) } : { hpt: 20 }
  );

  if (merges.length > 0) {
    ws['!merges'] = merges;
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Leave Card');
  return wb;
}

/**
 * Generates and downloads Leave_Card_<EmployeeID>.xlsx.
 */
export function exportLeaveCardToExcel(model: EmployeeLeaveCardModel): string {
  const wb = buildLeaveCardWorkbook(model);
  const filename = buildLeaveCardFilename(model.employeeInfo.employeeId);
  XLSX.writeFile(wb, filename);
  return filename;
}
