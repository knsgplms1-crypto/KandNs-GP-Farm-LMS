import ExcelJS from 'exceljs';
import {
  AttendanceRecord,
  Employee,
  Farm,
  FinancialYear,
  UserProfile,
} from '../src/types';
import {
  MONTHLY_ATTENDANCE_HEADERS,
  HEADER_BG_ARGB,
  GRAND_TOTAL_BG_ARGB,
  filterEligibleFinalizedRecords,
  resolveMonthlyAttendanceReportMeta,
  buildMonthlyAttendanceRows,
  buildMonthlyAttendanceWorkbook,
} from '../src/utils/monthlyAttendanceExport';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`✓ PASSED: ${testName}`);
    passed++;
  } else {
    console.error(`✗ FAILED: ${testName}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

const farms: Farm[] = [
  {
    farmId: '32',
    farmName: 'Katarian',
    farmLocation: 'Katarian Site',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
  {
    farmId: '35',
    farmName: 'Chakri',
    farmLocation: 'Chakri Site',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
  {
    farmId: '40',
    farmName: 'Mandra',
    farmLocation: 'Mandra Site',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
];

const financialYears: FinancialYear[] = [
  {
    id: 'FY-2025-26',
    yearName: 'FY 2025–26',
    startDate: '2025-07-01',
    endDate: '2026-06-30',
    status: 'Closed',
    createdBy: 'PM',
    createdDate: '2025-07-01',
  },
  {
    id: 'FY-2026-27',
    yearName: 'FY 2026–27',
    startDate: '2026-07-01',
    endDate: '2027-06-30',
    status: 'Current',
    createdBy: 'PM',
    createdDate: '2026-07-01',
  },
];

const generalUserMultiFarm: UserProfile = {
  userId: 'u-multi',
  fullName: 'Regional Clerk',
  email: 'regional@example.com',
  role: 'General User',
  farmScope: 'SELECTED',
  assignedFarmId: '32',
  assignedFarmIds: ['32', '35'], // Authorized for 32 & 35, NOT 40
  accountStatus: 'Active',
  createdDate: '2026-07-01',
};

const pmUser: UserProfile = {
  userId: 'u-pm',
  fullName: 'Production Manager',
  email: 'pm@example.com',
  role: 'Production Manager',
  farmScope: 'ALL',
  accountStatus: 'Active',
  createdDate: '2026-07-01',
};

const employees: Employee[] = [
  {
    employeeId: 'EMP-202',
    employeeName: 'Muhammad Imran Khan',
    designation: 'Shed Supervisor',
    farm: '32',
    joiningDate: '2024-01-10',
    employeeStatus: 'Active',
    createdDate: '2024-01-10',
  },
  {
    employeeId: 'EMP-105',
    employeeName: 'Ali Raza',
    designation: 'Poultry Attendant',
    farm: '32',
    joiningDate: '2025-03-01',
    employeeStatus: 'Active',
    createdDate: '2025-03-01',
  },
  {
    employeeId: 'EMP-301',
    employeeName: 'Usman Tariq',
    designation: 'Driver',
    farm: '32',
    joiningDate: '2025-05-01',
    employeeStatus: 'Active',
    createdDate: '2025-05-01',
  },
  {
    employeeId: 'EMP-999',
    employeeName: 'Chakri Staff',
    designation: 'Guard',
    farm: '35',
    joiningDate: '2025-01-01',
    employeeStatus: 'Active',
    createdDate: '2025-01-01',
  },
  {
    employeeId: 'EMP-777',
    employeeName: 'Mandra Staff',
    designation: 'Cook',
    farm: '40',
    joiningDate: '2025-01-01',
    employeeStatus: 'Active',
    createdDate: '2025-01-01',
  },
];

const attendanceRecords: AttendanceRecord[] = [
  // Farm 32, November 2026, FY-2026-27, Finalized
  {
    id: 'EMP-202_FY-2026-27_November',
    employeeId: 'EMP-202',
    employeeName: 'Muhammad Imran Khan',
    farmId: '32',
    designation: 'Shed Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'November',
    monthNumber: 11,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 1,
      p: 24,
      od: 1,
      al: 1,
      cl: 1,
      sl: 0,
      mo: 1,
      gl: 1,
      lwp: 0,
      workingDays: 30,
      daysWorked: 29,
      com: 3,
    },
    createdDate: '2026-11-30',
    createdBy: 'Clerk',
    lastModified: '2026-11-30',
  },
  // Farm 32, November 2025, FY-2025-26, Finalized (Same Month name, DIFFERENT FY!)
  {
    id: 'EMP-105_FY-2025-26_November',
    employeeId: 'EMP-105',
    employeeName: 'Ali Raza',
    farmId: '32',
    designation: 'Poultry Attendant',
    financialYearId: 'FY-2025-26',
    month: 'November',
    monthNumber: 11,
    year: 2025,
    status: 'Finalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 2,
      p: 25,
      od: 0,
      al: 0,
      cl: 2,
      sl: 1,
      mo: 0,
      gl: 0,
      lwp: 0,
      workingDays: 30,
      daysWorked: 28,
      com: 2,
    },
    createdDate: '2025-11-30',
    createdBy: 'Clerk',
    lastModified: '2025-11-30',
  },
  // Farm 32, October 2026, FY-2026-27, Finalized (Different Month!)
  {
    id: 'EMP-105_FY-2026-27_October',
    employeeId: 'EMP-105',
    employeeName: 'Ali Raza',
    farmId: '32',
    designation: 'Poultry Attendant',
    financialYearId: 'FY-2026-27',
    month: 'October',
    monthNumber: 10,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 0,
      p: 28,
      od: 0,
      al: 0,
      cl: 1,
      sl: 1,
      mo: 1,
      gl: 0,
      lwp: 0,
      workingDays: 31,
      daysWorked: 31,
      com: 4,
    },
    createdDate: '2026-10-31',
    createdBy: 'Clerk',
    lastModified: '2026-10-31',
  },
  // Farm 32, November 2026, FY-2026-27, Unfinalized (Non-finalized!)
  {
    id: 'EMP-301_FY-2026-27_November',
    employeeId: 'EMP-301',
    employeeName: 'Usman Tariq',
    farmId: '32',
    designation: 'Driver',
    financialYearId: 'FY-2026-27',
    month: 'November',
    monthNumber: 11,
    year: 2026,
    status: 'Unfinalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 5,
      p: 25,
      od: 0,
      al: 0,
      cl: 0,
      sl: 0,
      mo: 0,
      gl: 0,
      lwp: 0,
      workingDays: 30,
      daysWorked: 25,
      com: 0,
    },
    createdDate: '2026-11-30',
    createdBy: 'Clerk',
    lastModified: '2026-11-30',
  },
  // Farm 35, November 2026, FY-2026-27, Finalized
  {
    id: 'EMP-999_FY-2026-27_November',
    employeeId: 'EMP-999',
    employeeName: 'Chakri Staff',
    farmId: '35',
    designation: 'Guard',
    financialYearId: 'FY-2026-27',
    month: 'November',
    monthNumber: 11,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 0,
      p: 28,
      od: 0,
      al: 0,
      cl: 0,
      sl: 0,
      mo: 1,
      gl: 0,
      lwp: 1,
      workingDays: 30,
      daysWorked: 29,
      com: 4,
    },
    createdDate: '2026-11-30',
    createdBy: 'Clerk',
    lastModified: '2026-11-30',
  },
  // Farm 40, November 2026, FY-2026-27, Finalized (Unauthorized for generalUserMultiFarm)
  {
    id: 'EMP-777_FY-2026-27_November',
    employeeId: 'EMP-777',
    employeeName: 'Mandra Staff',
    farmId: '40',
    designation: 'Cook',
    financialYearId: 'FY-2026-27',
    month: 'November',
    monthNumber: 11,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    monthlySummary: {
      absent: 1,
      p: 27,
      od: 0,
      al: 0,
      cl: 1,
      sl: 0,
      mo: 1,
      gl: 0,
      lwp: 0,
      workingDays: 30,
      daysWorked: 29,
      com: 3,
    },
    createdDate: '2026-11-30',
    createdBy: 'Clerk',
    lastModified: '2026-11-30',
  },
];

async function runTests() {
  // Test 1 — Single Farm With Matching Records
  const singleFarmNov = filterEligibleFinalizedRecords({
    attendanceRecords,
    employees,
    userProfile: generalUserMultiFarm,
    selectedFarmId: 'ALL_ASSIGNED',
    filterFarm: '32',
    filterMonth: 'November',
    filterFY: 'FY-2026-27',
    filterStatus: 'ALL',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    singleFarmNov.length === 1 && singleFarmNov[0].id === 'EMP-202_FY-2026-27_November',
    'Test 1: Single Farm export includes ONLY Finalized records for selected Farm, Month, and FY',
    `Got ${singleFarmNov.map((r) => r.id).join(', ')}`
  );

  // Test 2 — All Farms With Matching Records (and Authorization Check - Test 8)
  const allFarmsNovRegional = filterEligibleFinalizedRecords({
    attendanceRecords,
    employees,
    userProfile: generalUserMultiFarm,
    selectedFarmId: 'ALL_ASSIGNED',
    filterFarm: 'ALL',
    filterMonth: 'November',
    filterFY: 'FY-2026-27',
    filterStatus: 'Finalized',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    allFarmsNovRegional.length === 2 &&
      allFarmsNovRegional.some((r) => r.farmId === '32') &&
      allFarmsNovRegional.some((r) => r.farmId === '35') &&
      !allFarmsNovRegional.some((r) => r.farmId === '40'),
    'Test 2 & 8: All Farms export includes accessible Farms (32 & 35) for selected Month/FY and excludes unauthorized Farm 40',
    `Got ${allFarmsNovRegional.map((r) => r.id).join(', ')}`
  );

  // Test 3 — No Records for Selected Month (December has no records even though Nov & Oct exist)
  const decEmpty = filterEligibleFinalizedRecords({
    attendanceRecords,
    employees,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
    filterFarm: 'ALL',
    filterMonth: 'December',
    filterFY: 'FY-2026-27',
    filterStatus: 'ALL',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    decEmpty.length === 0,
    'Test 3: Selecting December returns 0 records (never falls back to November/October)'
  );

  // Test 4 — Different Financial Years (FY-2025-26 November vs FY-2026-27 November)
  const fy2526Nov = filterEligibleFinalizedRecords({
    attendanceRecords,
    employees,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
    filterFarm: '32',
    filterMonth: 'November',
    filterFY: 'FY-2025-26',
    filterStatus: 'ALL',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    fy2526Nov.length === 1 && fy2526Nov[0].financialYearId === 'FY-2025-26',
    'Test 4: Records from FY-2026-27 are excluded when FY-2025-26 is selected (and vice-versa)'
  );

  // Test 5 — Non-Finalized Records & Status Filter
  const statusUnfinalizedFilter = filterEligibleFinalizedRecords({
    attendanceRecords,
    employees,
    userProfile: pmUser,
    selectedFarmId: 'ALL',
    filterFarm: '32',
    filterMonth: 'November',
    filterFY: 'FY-2026-27',
    filterStatus: 'Unfinalized',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    statusUnfinalizedFilter.length === 0,
    'Test 5: Selecting Unfinalized status filter returns 0 eligible records (never exports non-Finalized or ignores filterStatus)'
  );

  // Test 7 — Filename and Report Heading (Single Farm vs All Farms)
  const singleMeta = resolveMonthlyAttendanceReportMeta({
    farms,
    availableFarms: farms,
    selectedFarmId: 'ALL',
    filterFarm: '32',
    filterMonth: 'November',
    filterFY: 'FY-2026-27',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    singleMeta.filename === 'Katarian - Monthly Attendance Nov 2026.xlsx' &&
      singleMeta.row2Text === 'Katarian Farm GP, Site: 32',
    'Test 7 (Single Farm): Filename and Row 2 format exact',
    `Got filename="${singleMeta.filename}", row2="${singleMeta.row2Text}"`
  );

  const allFarmsMeta = resolveMonthlyAttendanceReportMeta({
    farms,
    availableFarms: farms.slice(0, 2),
    selectedFarmId: 'ALL_ASSIGNED',
    filterFarm: 'ALL',
    filterMonth: 'December',
    filterFY: 'FY-2026-27',
    currentFYId: 'FY-2026-27',
    financialYears,
  });
  assert(
    allFarmsMeta.filename === 'All Farms - Monthly Attendance Dec 2026.xlsx' &&
      allFarmsMeta.row2Text === 'All Farms' &&
      allFarmsMeta.monthYearLabel === 'Dec 2026',
    'Test 7 (All Farms): Filename is "All Farms - Monthly Attendance Dec 2026.xlsx" and Row 2 is exactly "All Farms"',
    `Got filename="${allFarmsMeta.filename}", row2="${allFarmsMeta.row2Text}"`
  );

  // Test 6 — Excel Formatting, 14 Columns (both Single & All Farms), Light Green Row 5, Grand Total, No Formulas
  const { rows: allRows, grandTotals: allTotals } = buildMonthlyAttendanceRows(
    allFarmsNovRegional,
    employees
  );
  const wbAll = buildMonthlyAttendanceWorkbook({
    meta: { ...allFarmsMeta, monthYearLabel: 'Nov 2026' },
    rows: allRows,
    grandTotals: allTotals,
  });

  const buffer = await wbAll.xlsx.writeBuffer();
  const parsedWb = new ExcelJS.Workbook();
  await parsedWb.xlsx.load(buffer);

  assert(parsedWb.worksheets.length === 1, 'Test 6: Workbook has exactly 1 worksheet');
  const ws = parsedWb.worksheets[0];

  assert(ws.getCell(1, 1).value === "K&N's Poultry Farms", 'Test 6: Row 1 exact');
  assert(ws.getCell(2, 1).value === 'All Farms', 'Test 6: Row 2 exact for All Farms');
  assert(ws.getCell(3, 1).value === 'Monthly Attendance Report', 'Test 6: Row 3 exact');
  assert(ws.getCell(4, 1).value === 'For the Month of: Nov 2026', 'Test 6: Row 4 exact');

  const actualHeaders = Array.from({ length: 14 }, (_, idx) => ws.getCell(5, idx + 1).value);
  assert(
    ws.columnCount === 14 &&
      JSON.stringify(actualHeaders) === JSON.stringify([...MONTHLY_ATTENDANCE_HEADERS]),
    'Test 6: All Farms export retains exact 14 columns without Farm Name / Farm ID columns',
    `Got colCount=${ws.columnCount}, headers=${JSON.stringify(actualHeaders)}`
  );

  let row5LightGreenOk = true;
  for (let col = 1; col <= 14; col++) {
    const cell = ws.getCell(5, col);
    const fillArgb = (cell.fill as ExcelJS.FillPattern)?.fgColor?.argb;
    const b = cell.border;
    const hasThinBorders =
      b?.top?.style === 'thin' &&
      b?.left?.style === 'thin' &&
      b?.bottom?.style === 'thin' &&
      b?.right?.style === 'thin';
    if (
      fillArgb !== HEADER_BG_ARGB ||
      !cell.font?.bold ||
      cell.font?.color?.argb !== 'FF000000' ||
      cell.alignment?.horizontal !== 'center' ||
      cell.alignment?.vertical !== 'middle' ||
      !hasThinBorders
    ) {
      row5LightGreenOk = false;
    }
  }
  assert(
    row5LightGreenOk,
    `Test 6: Row 5 headings have light green (${HEADER_BG_ARGB}) fill, bold black font, center alignment, thin black borders`
  );

  // Verify Grand Total Row (Row 8 for 2 data rows)
  const gtRow = 6 + allRows.length;
  const gtNumericValues = Array.from({ length: 10 }, (_, idx) => ws.getCell(gtRow, 5 + idx).value);
  // EMP-202 (30,29,1,1,1,1,0,1,0,3) + EMP-999 (30,29,0,1,0,0,0,0,1,4) = [60,58,1,2,1,1,0,1,1,7]
  assert(
    JSON.stringify(gtNumericValues) === JSON.stringify([60, 58, 1, 2, 1, 1, 0, 1, 1, 7]),
    'Test 6: Grand Total Row sums Columns 5-14 accurately across All Farms rows without formulas',
    `Got ${JSON.stringify(gtNumericValues)}`
  );

  let gtStyleOk = true;
  for (let col = 1; col <= 14; col++) {
    const cell = ws.getCell(gtRow, col);
    const fillArgb = (cell.fill as ExcelJS.FillPattern)?.fgColor?.argb;
    if (col <= 4 && cell.value !== null && cell.value !== undefined && cell.value !== '') {
      gtStyleOk = false;
    }
    if (fillArgb !== GRAND_TOTAL_BG_ARGB || !cell.font?.bold || cell.formula) {
      gtStyleOk = false;
    }
  }
  assert(gtStyleOk, 'Test 6: Grand Total Row has blank cols 1-4, #D9E2F3 fill, bold text, and no formulas');

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
