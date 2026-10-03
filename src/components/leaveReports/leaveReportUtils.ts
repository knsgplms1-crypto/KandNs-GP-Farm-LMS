import * as XLSX from 'xlsx';
import { FinancialYear, LeaveRecord, EmployeeQuota, LeaveType, Employee } from '../../types';
import { getFinancialYearFromDate as baseGetFY } from '../../utils/leaveCalculations';

export interface MonthOption {
  value: string; // '01' - '12'
  name: string;
  orderInFY: number; // 1 for July, 12 for June
}

export const FY_MONTHS: MonthOption[] = [
  { value: '07', name: 'July', orderInFY: 1 },
  { value: '08', name: 'August', orderInFY: 2 },
  { value: '09', name: 'September', orderInFY: 3 },
  { value: '10', name: 'October', orderInFY: 4 },
  { value: '11', name: 'November', orderInFY: 5 },
  { value: '12', name: 'December', orderInFY: 6 },
  { value: '01', name: 'January', orderInFY: 7 },
  { value: '02', name: 'February', orderInFY: 8 },
  { value: '03', name: 'March', orderInFY: 9 },
  { value: '04', name: 'April', orderInFY: 10 },
  { value: '05', name: 'May', orderInFY: 11 },
  { value: '06', name: 'June', orderInFY: 12 },
];

export const getFinancialYearFromDate = baseGetFY;

export const getMonthDateRangeForFY = (fyId: string, monthValue: string): { start: string; end: string } => {
  // Extract base start year from fyId, e.g. "FY-2026-27" -> 2026
  let startYear = 2026;
  const match = fyId.match(/FY-(\d{4})/);
  if (match) {
    startYear = parseInt(match[1], 10);
  }
  const m = parseInt(monthValue, 10);
  const actualYear = m >= 7 ? startYear : startYear + 1;
  const monthPadded = String(m).padStart(2, '0');
  const daysInMonth = new Date(actualYear, m, 0).getDate();

  return {
    start: `${actualYear}-${monthPadded}-01`,
    end: `${actualYear}-${monthPadded}-${String(daysInMonth).padStart(2, '0')}`,
  };
};

export const formatNumber = (num: number | undefined | null): number => {
  if (num === undefined || num === null || isNaN(num)) return 0;
  return Math.round(num * 100) / 100;
};

export interface ExcelExportOptions {
  reportTitle: string;
  subTitle?: string;
  appliedFilters: { label: string; value: string }[];
  columns: { header: string; key: string; width?: number; align?: 'left' | 'right' | 'center' }[];
  rows: Record<string, any>[];
  totalsRow?: Record<string, any>;
  subtotalsRows?: { label: string; data: Record<string, any> }[];
  fileName: string;
}

export const exportReportToExcel = ({
  reportTitle,
  subTitle,
  appliedFilters,
  columns,
  rows,
  totalsRow,
  fileName,
}: ExcelExportOptions) => {
  // Build a 2D array of cells for precise presentation
  const worksheetData: any[][] = [];

  // 1. Company / Title Block
  worksheetData.push(["K&N's GP POULTRY FARM MANAGEMENT SYSTEM"]);
  worksheetData.push([reportTitle.toUpperCase()]);
  if (subTitle) {
    worksheetData.push([subTitle]);
  }
  worksheetData.push([`Generated On: ${new Date().toLocaleString()} (PKT)`]);

  // 2. Applied Filters summary
  if (appliedFilters && appliedFilters.length > 0) {
    const filterText = appliedFilters
      .filter((f) => f.value && f.value !== 'ALL' && f.value !== 'All')
      .map((f) => `${f.label}: ${f.value}`)
      .join('  |  ');
    worksheetData.push([filterText ? `Active Filters: ${filterText}` : 'Active Filters: All Records (No Specific Filter)']);
  }
  worksheetData.push([]); // Spacer row

  // 3. Header Row
  const headerRow = columns.map((col) => col.header);
  worksheetData.push(headerRow);

  // 4. Data Rows
  rows.forEach((row) => {
    const rowValues = columns.map((col) => {
      const val = row[col.key];
      if (val === undefined || val === null) return '';
      return val;
    });
    worksheetData.push(rowValues);
  });

  // 5. Total Row
  if (totalsRow) {
    worksheetData.push([]); // Spacer before totals
    const totalValues = columns.map((col, idx) => {
      if (idx === 0) return 'TOTAL / SUMMARY';
      const val = totalsRow[col.key];
      if (val !== undefined && val !== null) return val;
      return '';
    });
    worksheetData.push(totalValues);
  }

  // Build worksheet
  const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);

  // Set column widths
  const colWidths = columns.map((col, idx) => {
    let maxLen = col.header.length;
    rows.forEach((r) => {
      const val = String(r[col.key] ?? '');
      if (val.length > maxLen) maxLen = val.length;
    });
    return { wch: Math.min(Math.max(maxLen + 3, col.width || 12), 50) };
  });
  worksheet['!cols'] = colWidths;

  // Build workbook & trigger download
  const workbook = XLSX.utils.book_new();
  const safeSheetName = reportTitle.slice(0, 30).replace(/[:\\/?*\[\]]/g, '');
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName || 'Report');

  const cleanFileName = (fileName || reportTitle).replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(workbook, `${cleanFileName}_${new Date().toISOString().split('T')[0]}.xlsx`);
};
