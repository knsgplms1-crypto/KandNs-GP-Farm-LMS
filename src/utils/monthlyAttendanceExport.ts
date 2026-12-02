import ExcelJS from 'exceljs';
import { AttendanceRecord, Employee, Farm, FinancialYear, UserProfile } from '../types';
import {
  FY_MONTHS,
  getCalendarYearForMonth,
  getCurrentAttendancePeriod,
} from './attendanceUtils';
import { isInActiveFarmScope } from './permissionUtils';

export const MONTHLY_ATTENDANCE_HEADERS = [
  'Sr. #',
  'ID',
  'Employee Name',
  'Designation',
  'Working Days',
  'Days Worked',
  'Absent',
  'OFF',
  'GL',
  'CL',
  'SL',
  'AL',
  'LWP',
  'Com',
] as const;

// ExcelJS ARGB constants
export const HEADER_BG_ARGB = 'FFE2EFDA'; // Soft light green fill (#E2EFDA)
export const GRAND_TOTAL_BG_ARGB = 'FFD9E2F3'; // Light blue fill (#D9E2F3)
const BLACK_ARGB = 'FF000000';

const THIN_BLACK_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BLACK_ARGB } },
  left: { style: 'thin', color: { argb: BLACK_ARGB } },
  bottom: { style: 'thin', color: { argb: BLACK_ARGB } },
  right: { style: 'thin', color: { argb: BLACK_ARGB } },
};

export interface MonthlyAttendanceExportRow {
  srNo: number;
  employeeId: string;
  employeeName: string;
  designation: string;
  workingDays: number | null;
  daysWorked: number | null;
  absent: number | null;
  off: number | null;
  gl: number | null;
  cl: number | null;
  sl: number | null;
  al: number | null;
  lwp: number | null;
  com: number | null;
}

export interface MonthlyAttendanceGrandTotals {
  workingDays: number;
  daysWorked: number;
  absent: number;
  off: number;
  gl: number;
  cl: number;
  sl: number;
  al: number;
  lwp: number;
  com: number;
}

export interface MonthlyAttendanceReportMeta {
  isAllFarms: boolean;
  farmName: string;
  farmId: string;
  row2Text: string;
  shortMonth: string;
  calendarYear: number;
  monthYearLabel: string;
  filename: string;
}

function sanitizeFilenameSegment(value: string): string {
  return String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ');
}

export function getShortMonthName(monthName: string): string {
  const clean = String(monthName || '').trim();
  if (!clean) return 'Jan';
  return clean.slice(0, 3);
}

function isAllFarmsToken(value?: string | null): boolean {
  const clean = String(value || '').trim().toUpperCase();
  return !clean || clean === 'ALL' || clean === 'ALL_ASSIGNED' || clean === 'ALL FARMS';
}

/**
 * Resolves the effective Month and Financial Year matching the selected filters
 * (falling back to current period only if a filter has an 'ALL'/empty sentinel).
 */
export function resolveEffectivePeriod(params: {
  filterMonth?: string;
  filterFY?: string;
  currentFYId?: string;
  financialYears?: FinancialYear[];
}): {
  monthName: string;
  financialYearId: string;
  shortMonth: string;
  calendarYear: number;
  monthYearLabel: string;
} {
  const { filterMonth, filterFY, currentFYId, financialYears = [] } = params;
  const currentPeriod = getCurrentAttendancePeriod(new Date(), financialYears);

  const monthName =
    filterMonth && filterMonth !== 'ALL' ? filterMonth : currentPeriod.monthName;
  const financialYearId =
    filterFY && filterFY !== 'ALL'
      ? filterFY
      : currentFYId || currentPeriod.financialYearId;

  const monthMeta =
    FY_MONTHS.find((m) => m.monthName.toLowerCase() === monthName.trim().toLowerCase()) ||
    FY_MONTHS[0];
  const shortMonth = getShortMonthName(monthMeta.monthName);
  const calendarYear = getCalendarYearForMonth(financialYearId, monthMeta.monthNumber);

  return {
    monthName: monthMeta.monthName,
    financialYearId,
    shortMonth,
    calendarYear,
    monthYearLabel: `${shortMonth} ${calendarYear}`,
  };
}

/**
 * Filters AttendanceRecords using ALL selected Attendance Records table filters
 * (Farm, Month, Financial Year, Attendance Status) PLUS the mandatory exact
 * "Finalized" status requirement and active user farm-access restrictions.
 * Deduplicates by record identity to guarantee no duplicate rows or totals.
 */
export function filterEligibleFinalizedRecords(params: {
  attendanceRecords: AttendanceRecord[];
  employees: Employee[];
  userProfile: UserProfile | null | undefined;
  selectedFarmId?: string | null;
  filterFarm?: string;
  filterMonth?: string;
  filterFY?: string;
  filterStatus?: string;
  currentFYId?: string;
  financialYears?: FinancialYear[];
}): AttendanceRecord[] {
  const {
    attendanceRecords,
    employees,
    userProfile,
    selectedFarmId,
    filterFarm,
    filterMonth,
    filterFY,
    filterStatus = 'ALL',
    currentFYId,
    financialYears = [],
  } = params;

  const cleanFilterStatus = String(filterStatus || 'ALL').trim();
  // Both selected Attendance Status filter AND exact "Finalized" requirement must hold together.
  if (cleanFilterStatus !== 'ALL' && cleanFilterStatus !== 'Finalized') {
    return [];
  }

  const cleanFilterFarm = String(filterFarm || 'ALL').trim();
  const isAllFarmsSelected = isAllFarmsToken(cleanFilterFarm);

  // If a single specific farm is selected, verify user is authorized for it.
  if (!isAllFarmsSelected && !isInActiveFarmScope(userProfile, selectedFarmId, cleanFilterFarm)) {
    return [];
  }

  const { monthName: targetMonth, financialYearId: targetFYId } = resolveEffectivePeriod({
    filterMonth,
    filterFY,
    currentFYId,
    financialYears,
  });

  const targetMonthLower = targetMonth.trim().toLowerCase();
  const targetFYLower = targetFYId.trim().toLowerCase();
  const filterFarmLower = cleanFilterFarm.toLowerCase();

  const employeeById = new Map<string, Employee>();
  for (const emp of employees || []) {
    if (emp?.employeeId) {
      employeeById.set(emp.employeeId.trim().toLowerCase(), emp);
    }
  }

  const dedupedByKey = new Map<string, AttendanceRecord>();

  for (const rec of attendanceRecords || []) {
    if (!rec || rec.status !== 'Finalized') {
      continue;
    }

    const emp = rec.employeeId
      ? employeeById.get(rec.employeeId.trim().toLowerCase())
      : undefined;
    const recordFarm = String(rec.farmId || emp?.farm || '').trim();

    // Enforce user authorization / active farm scope
    const isTransferredEmpInScope = Boolean(
      emp && isInActiveFarmScope(userProfile, selectedFarmId, emp.farm)
    );
    if (!isInActiveFarmScope(userProfile, selectedFarmId, recordFarm) && !isTransferredEmpInScope) {
      continue;
    }

    // 1. Farm Filter
    if (!isAllFarmsSelected) {
      if (recordFarm.toLowerCase() !== filterFarmLower) {
        continue;
      }
    }

    // 2. Financial Year Filter
    if (String(rec.financialYearId || '').trim().toLowerCase() !== targetFYLower) {
      continue;
    }

    // 3. Month Filter
    if (String(rec.month || '').trim().toLowerCase() !== targetMonthLower) {
      continue;
    }

    const dedupKey = (
      rec.id || `${rec.employeeId}_${rec.financialYearId}_${rec.month}`
    )
      .trim()
      .toLowerCase();

    if (!dedupedByKey.has(dedupKey)) {
      dedupedByKey.set(dedupKey, rec);
    }
  }

  // Deterministic ordering: Employee ID ascending
  return Array.from(dedupedByKey.values()).sort((a, b) =>
    (a.employeeId || '').localeCompare(b.employeeId || '', undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

/**
 * Resolves Farm Name, Farm ID, Row 2 text, Month, Calendar Year, and Filename
 * dynamically from the selected filters and farm metadata.
 */
export function resolveMonthlyAttendanceReportMeta(params: {
  farms: Farm[];
  availableFarms: Farm[];
  assignedFarm?: Farm | null;
  selectedFarmId?: string | null;
  filterFarm?: string;
  filterMonth?: string;
  filterFY?: string;
  currentFYId?: string;
  financialYears: FinancialYear[];
}): MonthlyAttendanceReportMeta {
  const {
    farms,
    availableFarms,
    assignedFarm,
    selectedFarmId,
    filterFarm,
    filterMonth,
    filterFY,
    currentFYId,
    financialYears,
  } = params;

  const allFarmsPool: Farm[] = [];
  const seenFarmKeys = new Set<string>();
  for (const f of [...(farms || []), ...(availableFarms || []), ...(assignedFarm ? [assignedFarm] : [])]) {
    if (!f?.farmId) continue;
    const key = f.farmId.trim().toLowerCase();
    if (!seenFarmKeys.has(key)) {
      seenFarmKeys.add(key);
      allFarmsPool.push(f);
    }
  }

  const findFarmById = (id?: string | null): Farm | undefined => {
    const clean = String(id || '').trim();
    if (!clean || isAllFarmsToken(clean)) return undefined;
    return allFarmsPool.find((f) => f.farmId.trim().toLowerCase() === clean.toLowerCase());
  };

  const period = resolveEffectivePeriod({
    filterMonth,
    filterFY,
    currentFYId,
    financialYears,
  });

  // Determine effective selected farm filter (respecting explicit filterFarm selection)
  const cleanFilterFarm = String(filterFarm || '').trim();
  const effectiveFarmSelection = cleanFilterFarm
    ? cleanFilterFarm
    : !isAllFarmsToken(selectedFarmId)
    ? String(selectedFarmId).trim()
    : availableFarms && availableFarms.length === 1
    ? availableFarms[0].farmId
    : 'ALL';

  const isAllFarms = isAllFarmsToken(effectiveFarmSelection);

  if (isAllFarms) {
    return {
      isAllFarms: true,
      farmName: 'All Farms',
      farmId: 'ALL',
      row2Text: 'All Farms',
      shortMonth: period.shortMonth,
      calendarYear: period.calendarYear,
      monthYearLabel: period.monthYearLabel,
      filename: `All Farms - Monthly Attendance ${period.shortMonth} ${period.calendarYear}.xlsx`,
    };
  }

  const matchedFarm = findFarmById(effectiveFarmSelection);
  const farmId = matchedFarm?.farmId || effectiveFarmSelection;
  const farmName = matchedFarm?.farmName || farmId;
  const safeFarmName = sanitizeFilenameSegment(farmName) || 'Farm';

  return {
    isAllFarms: false,
    farmName,
    farmId,
    row2Text: `${farmName} Farm GP, Site: ${farmId}`,
    shortMonth: period.shortMonth,
    calendarYear: period.calendarYear,
    monthYearLabel: period.monthYearLabel,
    filename: `${safeFarmName} - Monthly Attendance ${period.shortMonth} ${period.calendarYear}.xlsx`,
  };
}

function toStoredNumberOrNull(val: unknown): number | null {
  return typeof val === 'number' && !Number.isNaN(val) ? val : null;
}

/**
 * Maps Finalized AttendanceRecord entries directly from stored fields without
 * recalculating or inventing missing values, and computes programmatic Grand Totals.
 */
export function buildMonthlyAttendanceRows(
  finalizedRecords: AttendanceRecord[],
  employees: Employee[]
): {
  rows: MonthlyAttendanceExportRow[];
  grandTotals: MonthlyAttendanceGrandTotals;
} {
  const employeeById = new Map<string, Employee>();
  for (const emp of employees || []) {
    if (emp?.employeeId) {
      employeeById.set(emp.employeeId.trim().toLowerCase(), emp);
    }
  }

  const grandTotals: MonthlyAttendanceGrandTotals = {
    workingDays: 0,
    daysWorked: 0,
    absent: 0,
    off: 0,
    gl: 0,
    cl: 0,
    sl: 0,
    al: 0,
    lwp: 0,
    com: 0,
  };

  const rows: MonthlyAttendanceExportRow[] = finalizedRecords.map((rec, idx) => {
    const emp = rec.employeeId
      ? employeeById.get(rec.employeeId.trim().toLowerCase())
      : undefined;
    const summary = rec.monthlySummary;

    const workingDays = toStoredNumberOrNull(summary?.workingDays);
    const daysWorked = toStoredNumberOrNull(summary?.daysWorked);
    const absent = toStoredNumberOrNull(summary?.absent);
    const off = toStoredNumberOrNull(summary?.mo); // OFF maps directly from MO
    const gl = toStoredNumberOrNull(summary?.gl);
    const cl = toStoredNumberOrNull(summary?.cl);
    const sl = toStoredNumberOrNull(summary?.sl);
    const al = toStoredNumberOrNull(summary?.al);
    const lwp = toStoredNumberOrNull(summary?.lwp);
    const com = toStoredNumberOrNull(summary?.com);

    if (workingDays !== null) grandTotals.workingDays += workingDays;
    if (daysWorked !== null) grandTotals.daysWorked += daysWorked;
    if (absent !== null) grandTotals.absent += absent;
    if (off !== null) grandTotals.off += off;
    if (gl !== null) grandTotals.gl += gl;
    if (cl !== null) grandTotals.cl += cl;
    if (sl !== null) grandTotals.sl += sl;
    if (al !== null) grandTotals.al += al;
    if (lwp !== null) grandTotals.lwp += lwp;
    if (com !== null) grandTotals.com += com;

    return {
      srNo: idx + 1,
      employeeId: rec.employeeId ?? '',
      employeeName: rec.employeeName ?? emp?.employeeName ?? '',
      designation: rec.designation || emp?.designation || '',
      workingDays,
      daysWorked,
      absent,
      off,
      gl,
      cl,
      sl,
      al,
      lwp,
      com,
    };
  });

  return { rows, grandTotals };
}

/**
 * Builds a clean, lightweight, single-worksheet .xlsx Workbook matching all layout,
 * border, alignment, color, AutoFit width, and programmatic Grand Total rules.
 */
export function buildMonthlyAttendanceWorkbook(params: {
  meta: MonthlyAttendanceReportMeta;
  rows: MonthlyAttendanceExportRow[];
  grandTotals: MonthlyAttendanceGrandTotals;
}): ExcelJS.Workbook {
  const { meta, rows, grandTotals } = params;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Monthly Attendance');

  // -----------------------------------------------------------------------
  // ROWS 1-4: Report Header Information (Left-aligned, no borders, no fill)
  // -----------------------------------------------------------------------
  const headerLines = [
    "K&N's Poultry Farms",
    meta.row2Text,
    'Monthly Attendance Report',
    `For the Month of: ${meta.monthYearLabel}`,
  ];

  headerLines.forEach((text, i) => {
    const rowNum = i + 1;
    const cell = ws.getCell(rowNum, 1);
    cell.value = text;
    cell.font = {
      name: 'Calibri',
      size: 11,
      bold: rowNum === 1 || rowNum === 3,
      color: { argb: BLACK_ARGB },
    };
    cell.alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getRow(rowNum).height = 20;
  });

  // -----------------------------------------------------------------------
  // ROW 5: Table Headings (14 columns, soft light green fill, bold black text)
  // -----------------------------------------------------------------------
  const HEADING_ROW = 5;
  MONTHLY_ATTENDANCE_HEADERS.forEach((heading, colIdx) => {
    const cell = ws.getCell(HEADING_ROW, colIdx + 1);
    cell.value = heading;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: HEADER_BG_ARGB },
    };
    cell.font = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: BLACK_ARGB },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BLACK_BORDER;
  });
  ws.getRow(HEADING_ROW).height = 22;

  // -----------------------------------------------------------------------
  // ROW 6 ONWARD: Finalized Attendance Data Rows
  // -----------------------------------------------------------------------
  rows.forEach((rowData, idx) => {
    const rowNum = 6 + idx;
    const values: Array<string | number | null> = [
      rowData.srNo,
      rowData.employeeId,
      rowData.employeeName,
      rowData.designation,
      rowData.workingDays,
      rowData.daysWorked,
      rowData.absent,
      rowData.off,
      rowData.gl,
      rowData.cl,
      rowData.sl,
      rowData.al,
      rowData.lwp,
      rowData.com,
    ];

    values.forEach((val, colIdx) => {
      const colNumber = colIdx + 1;
      const cell = ws.getCell(rowNum, colNumber);
      cell.value = val;
      cell.font = {
        name: 'Calibri',
        size: 11,
        color: { argb: BLACK_ARGB },
      };
      // Col 3 (Employee Name) & Col 4 (Designation) are Left aligned; all others Center aligned
      const horizontalAlign = colNumber === 3 || colNumber === 4 ? 'left' : 'center';
      cell.alignment = { horizontal: horizontalAlign, vertical: 'middle' };
      cell.border = THIN_BLACK_BORDER;
    });
    ws.getRow(rowNum).height = 20;
  });

  // -----------------------------------------------------------------------
  // FINAL ROW: Grand Total Row (Columns 1-4 blank, Columns 5-14 numeric totals)
  // -----------------------------------------------------------------------
  const grandTotalRowNum = 6 + rows.length;
  const grandTotalValues: Array<number | null> = [
    null,
    null,
    null,
    null,
    grandTotals.workingDays,
    grandTotals.daysWorked,
    grandTotals.absent,
    grandTotals.off,
    grandTotals.gl,
    grandTotals.cl,
    grandTotals.sl,
    grandTotals.al,
    grandTotals.lwp,
    grandTotals.com,
  ];

  grandTotalValues.forEach((val, colIdx) => {
    const colNumber = colIdx + 1;
    const cell = ws.getCell(grandTotalRowNum, colNumber);
    cell.value = val;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: GRAND_TOTAL_BG_ARGB },
    };
    cell.font = {
      name: 'Calibri',
      size: 11,
      bold: true,
      color: { argb: BLACK_ARGB },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BLACK_BORDER;
  });
  ws.getRow(grandTotalRowNum).height = 22;

  // -----------------------------------------------------------------------
  // AUTOMATIC COLUMN WIDTHS (measured across Row 5 through Grand Total Row)
  // Rows 1-4 sit in Column A and naturally overflow across empty cells B1..N4
  // without artificially inflating the Sr. # column width.
  // -----------------------------------------------------------------------
  const maxLengths = MONTHLY_ATTENDANCE_HEADERS.map((h) => h.length);

  for (const r of rows) {
    const rowStrings = [
      String(r.srNo),
      String(r.employeeId ?? ''),
      String(r.employeeName ?? ''),
      String(r.designation ?? ''),
      r.workingDays !== null ? String(r.workingDays) : '',
      r.daysWorked !== null ? String(r.daysWorked) : '',
      r.absent !== null ? String(r.absent) : '',
      r.off !== null ? String(r.off) : '',
      r.gl !== null ? String(r.gl) : '',
      r.cl !== null ? String(r.cl) : '',
      r.sl !== null ? String(r.sl) : '',
      r.al !== null ? String(r.al) : '',
      r.lwp !== null ? String(r.lwp) : '',
      r.com !== null ? String(r.com) : '',
    ];
    rowStrings.forEach((str, i) => {
      if (str.length > maxLengths[i]) {
        maxLengths[i] = str.length;
      }
    });
  }

  grandTotalValues.forEach((val, i) => {
    if (val !== null) {
      const len = String(val).length;
      if (len > maxLengths[i]) {
        maxLengths[i] = len;
      }
    }
  });

  maxLengths.forEach((contentLen, i) => {
    const colNumber = i + 1;
    const isWideTextCol = colNumber === 2 || colNumber === 3 || colNumber === 4;
    const padding = isWideTextCol ? 4 : 3;
    const minWidth =
      colNumber === 1
        ? 7
        : colNumber === 2
        ? 10
        : colNumber === 3
        ? 18
        : colNumber === 4
        ? 16
        : 7;
    const computedWidth = Math.max(minWidth, contentLen + padding);
    ws.getColumn(colNumber).width = Math.min(computedWidth, 45);
  });

  return wb;
}

/**
 * Generates and downloads the Monthly Attendance .xlsx workbook in the browser.
 */
export async function exportMonthlyAttendanceToExcel(params: {
  meta: MonthlyAttendanceReportMeta;
  rows: MonthlyAttendanceExportRow[];
  grandTotals: MonthlyAttendanceGrandTotals;
}): Promise<string> {
  const wb = buildMonthlyAttendanceWorkbook(params);
  const buffer = await wb.xlsx.writeBuffer();

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = params.meta.filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return params.meta.filename;
}
