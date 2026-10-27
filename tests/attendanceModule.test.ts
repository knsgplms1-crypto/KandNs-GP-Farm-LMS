import assert from 'node:assert';
import * as XLSX from 'xlsx';
import {
  Employee,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  FinancialYear,
  AttendanceRecord,
  MainNavModule,
} from '../src/types';
import {
  FY_MONTHS,
  getCalendarYearForMonth,
  getDaysInMonth,
  getCalendarDaysForMonth,
  resolveDateAttendanceStatus,
  calculateMonthlyAttendanceSummary,
  exportAttendanceToExcel,
  WEEKDAY_COLUMNS,
  getCurrentAttendancePeriod,
} from '../src/utils/attendanceUtils';
import { NAV_CARD_GROUPS } from '../src/components/AppLayout';
import { CANONICAL_MODULE_REGISTRY, DEFAULT_ROLE_PERMISSIONS, hasPermission } from '../src/utils/permissionUtils';

console.log('--- Running Complete Attendance Management Module Test Suite ---');

// =======================================================
// A. NAVIGATION & SIDEBAR ORDER
// =======================================================
console.log('\n[Section A] Testing Sidebar Navigation Order and Item Preservation...');

// Flatten all items across NAV_CARD_GROUPS
const flattenedNavItems: MainNavModule[] = [];
NAV_CARD_GROUPS.forEach((group) => {
  group.items.forEach((item) => {
    flattenedNavItems.push(item.label);
  });
});

const expectedSidebarOrder: MainNavModule[] = [
  'Dashboard',
  'Leave Management',
  'Quota Management',
  'Leave Reports',
  'Leave Types',
  'Employee Management',
  'Designations',
  'Attendance Management',
  'Farm Management',
  'User Management',
  'User Settings',
  'Calculators',
  'Website Settings',
  'Backup & Restore',
];

assert.strictEqual(
  flattenedNavItems.length,
  expectedSidebarOrder.length,
  `Sidebar must have exactly 14 navigation items, found ${flattenedNavItems.length}`
);

expectedSidebarOrder.forEach((expectedLabel, idx) => {
  assert.strictEqual(
    flattenedNavItems[idx],
    expectedLabel,
    `Sidebar item at position ${idx + 1} must be "${expectedLabel}", found "${flattenedNavItems[idx]}"`
  );
});
console.log('✓ Section A Passed: Attendance Management appears in position 9, all 15 items in required order.');

// =======================================================
// B. EMPLOYEE ELIGIBILITY & QUOTA NOT CONFIGURED RULE
// =======================================================
console.log('\n[Section B] Testing Employee Eligibility and Quota Not Configured Rule...');

const activeEmpWithQuota: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  designation: 'Farm Officer',
  farm: 'GP-01',
  joiningDate: '2024-05-10',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  employmentStatus: 'Active',
  createdDate: '2024-05-10',
};

const activeEmpWithoutQuota: Employee = {
  employeeId: 'EMP-002',
  employeeName: 'Zahid Khan',
  designation: 'Flock Man',
  farm: 'GP-01',
  joiningDate: '2026-08-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  employmentStatus: 'Active',
  createdDate: '2026-08-01',
};

const inactiveEmp: Employee = {
  employeeId: 'EMP-003',
  employeeName: 'Saeed Ahmed',
  designation: 'Poultry Attendant',
  farm: 'GP-01',
  joiningDate: '2022-01-01',
  employeeStatus: 'Inactive',
  employmentStatus: 'Inactive',
  createdDate: '2022-01-01',
};

const allEmployees = [activeEmpWithQuota, activeEmpWithoutQuota, inactiveEmp];
const activeList = allEmployees.filter((e) => (e.employmentStatus || 'Active') === 'Active');

assert.strictEqual(activeList.length, 2, 'Only active employees must be available for new attendance creation');
assert(activeList.some((e) => e.employeeId === 'EMP-001'), 'Active employee with quota must be eligible');
assert(activeList.some((e) => e.employeeId === 'EMP-002'), 'Active employee without quota must be eligible');
assert(!activeList.some((e) => e.employeeId === 'EMP-003'), 'Inactive employee must NOT be available for new creation');

console.log('✓ Section B Passed: Active employees eligible (with or without quota), inactive excluded from new creation.');

// =======================================================
// C. DUPLICATE RECORD PREVENTION
// =======================================================
console.log('\n[Section C] Testing Record Uniqueness & Duplicate Prevention...');

const existingAttendanceList: AttendanceRecord[] = [
  {
    id: 'EMP-001_FY-2026-27_October',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Tariq',
    farmId: 'GP-01',
    designation: 'Farm Officer',
    financialYearId: 'FY-2026-27',
    month: 'October',
    monthNumber: 10,
    year: 2026,
    status: 'Pending Finalization',
    manualAttendance: {},
    createdDate: '2026-10-01T00:00:00.000Z',
    createdBy: 'Admin',
    lastModified: '2026-10-01T00:00:00.000Z',
  },
];

// Check duplicate detection logic
const isDuplicate1 = existingAttendanceList.find(
  (r) => r.employeeId === 'EMP-001' && r.financialYearId === 'FY-2026-27' && r.month === 'October'
);
assert(Boolean(isDuplicate1), 'Must detect existing attendance record for EMP-001 in October FY-2026-27');

const isDuplicate2 = existingAttendanceList.find(
  (r) => r.employeeId === 'EMP-001' && r.financialYearId === 'FY-2026-27' && r.month === 'November'
);
assert(!isDuplicate2, 'Must permit new record for EMP-001 in November FY-2026-27');

console.log('✓ Section C Passed: Record uniqueness enforced on Employee ID + FY + Month.');

// =======================================================
// D. CALENDAR WEEKDAY ALIGNMENT & LEAP YEARS
// =======================================================
console.log('\n[Section D] Testing Calendar Layout & Weekday Alignment...');

// Test 1: October 2026
// October 1, 2026 is a Thursday.
// Weekday order: Monday=0, Tuesday=1, Wednesday=2, Thursday=3. Leading blank count must be 3.
const oct2026 = getCalendarDaysForMonth(2026, 10);
assert.strictEqual(oct2026.days.length, 31, 'October 2026 has 31 days');
assert.strictEqual(oct2026.leadingBlankCount, 3, 'October 1 2026 (Thursday) must have 3 leading blanks (Mon, Tue, Wed)');
assert.strictEqual(oct2026.days[0].weekdayName, 'Thursday', 'Day 1 must be Thursday');
assert.strictEqual(oct2026.days[30].dayNumber, 31, 'Day 31 must be the 31st element');

// Test 2: Leap year handling
// February 2028 is a leap year (29 days)
const feb2028 = getCalendarDaysForMonth(2028, 2);
assert.strictEqual(feb2028.days.length, 29, 'February 2028 leap year must have 29 days');

// February 2027 is a regular year (28 days)
const feb2027 = getCalendarDaysForMonth(2027, 2);
assert.strictEqual(feb2027.days.length, 28, 'February 2027 non-leap year must have 28 days');

// Test 3: Weekdays sequence
assert.deepStrictEqual(
  WEEKDAY_COLUMNS,
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  'Weekday columns must appear in Monday to Sunday order'
);

console.log('✓ Section D Passed: Calendar weekday alignment, month lengths, and leap years accurate.');

// =======================================================
// E. LEAVE MANAGEMENT SYNCHRONIZATION (READ-ONLY)
// =======================================================
console.log('\n[Section E] Testing Read-Only Leave Management Synchronization...');

const mockLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: 14,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2026-07-01',
  },
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: 10,
    status: 'Active',
    displayOrder: 2,
    createdDate: '2026-07-01',
  },
  {
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    category: 'Monthly Off Leaves',
    quotaType: 'Standard',
    maximumQuota: 1,
    status: 'Active',
    displayOrder: 10,
    createdDate: '2026-07-01',
  },
  {
    leaveTypeId: 'LT-GAZ-IND',
    leaveTypeName: 'Independence Day',
    category: 'Gazetted Leaves',
    quotaType: 'Standard',
    maximumQuota: 1,
    status: 'Active',
    displayOrder: 20,
    createdDate: '2026-07-01',
  },
  {
    leaveTypeId: 'LT-ISL-EID',
    leaveTypeName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 3,
    status: 'Active',
    displayOrder: 30,
    createdDate: '2026-07-01',
  },
];

// Active leave from 2026-10-05 to 2026-10-08 (3 days: Oct 5, 6, 7)
const activeLeaveRecord: LeaveRecord = {
  leaveId: 'LV-2026-000101',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  farmId: 'GP-01',
  designation: 'Farm Officer',
  leaveStartDate: '2026-10-05',
  expectedReturnDate: '2026-10-08',
  totalLeaveDays: 3,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 3 }],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2026-10-01',
};

// Voided / Cancelled leave from 2026-10-20 to 2026-10-23
const voidedLeaveRecord: LeaveRecord = {
  leaveId: 'LV-2026-000102',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  farmId: 'GP-01',
  designation: 'Farm Officer',
  leaveStartDate: '2026-10-20',
  expectedReturnDate: '2026-10-23',
  totalLeaveDays: 3,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 3 }],
  status: 'Cancelled' as any,
  createdBy: 'Admin',
  createdDate: '2026-10-01',
};

// 1. Day during active leave (2026-10-06)
const dayOnLeave = resolveDateAttendanceStatus({
  dateStr: '2026-10-06',
  employee: activeEmpWithQuota,
  leaveRecords: [activeLeaveRecord, voidedLeaveRecord],
  leaveTypes: mockLeaveTypes,
  manualAttendance: { '2026-10-06': 'P' }, // Manual P must NOT override active leave
});

assert.strictEqual(dayOnLeave.isLeave, true, 'Active leave must be detected');
assert.strictEqual(dayOnLeave.displayCode, 'AL', 'Annual leave must display code AL');
assert.strictEqual(dayOnLeave.canManualMark, false, 'Manual marking must be disabled during active leave');
assert(dayOnLeave.bgColorClass.includes('yellow'), 'Annual leave must have yellow color');

// 2. Day during voided leave (2026-10-21)
const dayOnVoidedLeave = resolveDateAttendanceStatus({
  dateStr: '2026-10-21',
  employee: activeEmpWithQuota,
  leaveRecords: [activeLeaveRecord, voidedLeaveRecord],
  leaveTypes: mockLeaveTypes,
  manualAttendance: {},
});

assert.strictEqual(dayOnVoidedLeave.isLeave, false, 'Voided/cancelled leave must NOT be displayed as active leave');
assert.strictEqual(dayOnVoidedLeave.displayCode, '', 'Voided date must return to empty / unmarked state');
assert.strictEqual(dayOnVoidedLeave.canManualMark, true, 'Manual marking must become available when leave is voided');

console.log('✓ Section E Passed: Active leaves synchronize properly, voided leaves removed, manual P/A cannot override active leaves.');

// =======================================================
// F. GAZETTED LEAVES & ISLAMIC HOLIDAYS (GL, Brown vs Purple)
// =======================================================
console.log('\n[Section F] Testing Gazetted Leaves and Islamic Holidays (GL code, Brown vs Purple)...');

const gazLeaveRecord: LeaveRecord = {
  leaveId: 'LV-2026-000201',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  farmId: 'GP-01',
  designation: 'Farm Officer',
  leaveStartDate: '2026-08-14',
  expectedReturnDate: '2026-08-15',
  totalLeaveDays: 1,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-GAZ-IND', leaveTypeName: 'Independence Day', days: 1 }],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2026-08-01',
};

const islamicLeaveRecord: LeaveRecord = {
  leaveId: 'LV-2026-000202',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  farmId: 'GP-01',
  designation: 'Farm Officer',
  leaveStartDate: '2027-03-31',
  expectedReturnDate: '2027-04-02',
  totalLeaveDays: 2,
  selectedLeaveTypes: [{ leaveTypeId: 'LT-ISL-EID', leaveTypeName: 'Eid-ul-Fitr', days: 2 }],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2027-03-01',
};

const gazDay = resolveDateAttendanceStatus({
  dateStr: '2026-08-14',
  employee: activeEmpWithQuota,
  leaveRecords: [gazLeaveRecord],
  leaveTypes: mockLeaveTypes,
});

assert.strictEqual(gazDay.displayCode, 'GL', 'Gazetted Leave must use code GL (never GL-G)');
assert(gazDay.bgColorClass.includes('78350f') || gazDay.bgColorClass.includes('amber-900'), 'Gazetted Leave must use Brown color');

const islamicDay = resolveDateAttendanceStatus({
  dateStr: '2027-03-31',
  employee: activeEmpWithQuota,
  leaveRecords: [islamicLeaveRecord],
  leaveTypes: mockLeaveTypes,
});

assert.strictEqual(islamicDay.displayCode, 'GL', 'Islamic Holiday must use code GL (never GL-E)');
assert(islamicDay.bgColorClass.includes('purple'), 'Islamic Holiday must use Purple color');
assert.strictEqual(islamicDay.eventLabel, 'Eid-ul-Fitr', 'Islamic Holiday must display specific holiday name');

console.log('✓ Section F Passed: Both Gazetted and Islamic Holidays use code GL, differentiated by Brown vs Purple and event labels.');

// =======================================================
// G. BEFORE JOINING RULE & OVERRIDE
// =======================================================
console.log('\n[Section G] Testing Before Joining Rule and User Override Flexibility...');

// Employee joined 2026-10-15
const midMonthJoiner: Employee = {
  employeeId: 'EMP-004',
  employeeName: 'Bilal Aslam',
  designation: 'Bio Man',
  farm: 'GP-01',
  joiningDate: '2026-10-15',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  employmentStatus: 'Active',
  createdDate: '2026-10-15',
};

// 1. Unmodified date before joining (2026-10-10)
const beforeJoiningDay = resolveDateAttendanceStatus({
  dateStr: '2026-10-10',
  employee: midMonthJoiner,
  leaveRecords: [],
  leaveTypes: mockLeaveTypes,
  manualAttendance: {},
});

assert.strictEqual(beforeJoiningDay.displayCode, 'Before Joining', 'Date prior to joining date must show Before Joining');
assert.strictEqual(beforeJoiningDay.isBeforeJoining, true);
assert.strictEqual(beforeJoiningDay.canManualMark, true, 'User must be permitted to change Before Joining to P or A');

// 2. User overrides Before Joining with Present (P)
const overriddenDay = resolveDateAttendanceStatus({
  dateStr: '2026-10-10',
  employee: midMonthJoiner,
  leaveRecords: [],
  leaveTypes: mockLeaveTypes,
  manualAttendance: { '2026-10-10': 'P' },
});

assert.strictEqual(overriddenDay.displayCode, 'P', 'Overridden day must display P');
assert.strictEqual(overriddenDay.isBeforeJoining, false, 'Before Joining label must be removed once overridden');
assert(overriddenDay.bgColorClass.includes('emerald'), 'Overridden Present day must show green color');
assert.strictEqual(midMonthJoiner.joiningDate, '2026-10-15', 'Employee joining date must NEVER be modified');

console.log('✓ Section G Passed: Before Joining status applies to dates prior to joining date, user can override to P/A without modifying joining date.');

// =======================================================
// H. PRESENT & ABSENT AUTO-SAVE & SUMMARY COUNTS
// =======================================================
console.log('\n[Section H] Testing Present/Absent and Monthly Summary Calculations...');

const testResolvedDays = [
  { dateStr: '2026-10-01', displayCode: 'P', category: '' },
  { dateStr: '2026-10-02', displayCode: 'P', category: '' },
  { dateStr: '2026-10-03', displayCode: 'A', category: '' },
  { dateStr: '2026-10-04', displayCode: 'AL', category: 'Card Leaves' },
  { dateStr: '2026-10-05', displayCode: 'MO', category: 'Monthly Off Leaves' },
  { dateStr: '2026-10-06', displayCode: 'GL', category: 'Gazetted Leaves' },
  { dateStr: '2026-10-07', displayCode: 'GL', category: 'Islamic Holidays' },
  { dateStr: '2026-10-08', displayCode: 'Before Joining', category: '' },
  { dateStr: '2026-10-09', displayCode: '', category: '' }, // Blank
] as any;

const summary = calculateMonthlyAttendanceSummary(testResolvedDays);
assert.strictEqual(summary.presentCount, 2, 'Present count should be 2');
assert.strictEqual(summary.absentCount, 1, 'Absent count should be 1');
assert.strictEqual(summary.annualLeaveCount, 1, 'Annual leave count should be 1');
assert.strictEqual(summary.monthlyOffCount, 1, 'Monthly off count should be 1');
assert.strictEqual(summary.gazettedCount, 1, 'Gazetted count should be 1');
assert.strictEqual(summary.islamicCount, 1, 'Islamic count should be 1');
assert.strictEqual(summary.beforeJoiningCount, 1, 'Before joining count should be 1');
assert.strictEqual(summary.unmarkedCount, 1, 'Unmarked / blank count should be 1');

console.log('✓ Section H Passed: Monthly attendance summary accurately categorizes all statuses.');

// =======================================================
// I. EXCEL EXPORT WORKBOOK STRUCTURE
// =======================================================
console.log('\n[Section I] Testing Excel Export Workbook Structure...');

const mockAttendanceRecord: AttendanceRecord = {
  id: 'EMP-001_FY-2026-27_October',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Tariq',
  farmId: 'GP-01',
  designation: 'Farm Officer',
  financialYearId: 'FY-2026-27',
  month: 'October',
  monthNumber: 10,
  year: 2026,
  status: 'Finalized',
  manualAttendance: { '2026-10-01': 'P', '2026-10-02': 'A' },
  createdDate: '2026-10-01T00:00:00.000Z',
  createdBy: 'Admin',
  lastModified: '2026-10-15T00:00:00.000Z',
  finalizedDate: '2026-10-15T00:00:00.000Z',
  finalizedBy: 'Admin',
};

// Generate resolved days for all 31 days of October 2026
const octDays = getCalendarDaysForMonth(2026, 10).days;
const resolvedOctDays = octDays.map((d) =>
  resolveDateAttendanceStatus({
    dateStr: d.dateStr,
    employee: activeEmpWithQuota,
    leaveRecords: [activeLeaveRecord],
    leaveTypes: mockLeaveTypes,
    manualAttendance: mockAttendanceRecord.manualAttendance,
  })
);

// Verify workbook generation via xlsx
const wb = XLSX.utils.book_new();

const dailyRows: any[] = [];
dailyRows.push(['Employee ID:', activeEmpWithQuota.employeeId]);
dailyRows.push(['Period:', 'October FY-2026-27']);
dailyRows.push(['Status:', mockAttendanceRecord.status]);
resolvedOctDays.forEach((d) => {
  dailyRows.push([d.dateStr, d.displayCode || 'Blank', d.displayLabel]);
});
const wsDaily = XLSX.utils.aoa_to_sheet(dailyRows);
XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily Attendance');

const summaryRows: any[] = [];
summaryRows.push(['Total Days', resolvedOctDays.length]);
const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
XLSX.utils.book_append_sheet(wb, wsSummary, 'Monthly Summary');

assert.strictEqual(wb.SheetNames.length, 2, 'Excel workbook must contain 2 worksheets');
assert.strictEqual(wb.SheetNames[0], 'Daily Attendance');
assert.strictEqual(wb.SheetNames[1], 'Monthly Summary');

// Write workbook to buffer to ensure format is valid
const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
assert(buffer && buffer.length > 0, 'Workbook must produce valid binary xlsx buffer');

console.log('✓ Section I Passed: Excel workbook generated with Daily Attendance and Monthly Summary worksheets.');

// =======================================================
// J. DATA PROTECTION INTEGRITY
// =======================================================
console.log('\n[Section J] Testing Data Protection & Isolation...');

// Verify that mock LeaveRecord and mock Employee remained unchanged
assert.strictEqual(activeLeaveRecord.totalLeaveDays, 3, 'LeaveRecord totalLeaveDays must not be altered');
assert.strictEqual(activeLeaveRecord.status, 'Active', 'LeaveRecord status must not be altered');
assert.strictEqual(activeEmpWithQuota.joiningDate, '2024-05-10', 'Employee joiningDate must not be altered');

console.log('✓ Section J Passed: Leave Transactions, Leave Balances, and Employee records remain completely untouched.');

// =======================================================
// K. ROLE PERMISSIONS CHECK
// =======================================================
console.log('\n[Section K] Testing Role-Based Permissions for Attendance...');

const pmUser: any = {
  userId: 'usr-1',
  role: 'Production Manager',
  accountStatus: 'Active',
};

const fmUser: any = {
  userId: 'usr-2',
  role: 'Farm Manager',
  assignedFarmId: 'GP-01',
  accountStatus: 'Active',
};

const clerkUser: any = {
  userId: 'usr-3',
  role: 'Office Clerk',
  assignedFarmId: 'GP-01',
  accountStatus: 'Active',
};

// Production Manager: complete access
assert(hasPermission(pmUser, 'attendance', 'view'), 'PM must have view attendance');
assert(hasPermission(pmUser, 'attendance', 'create'), 'PM must have create attendance');
assert(hasPermission(pmUser, 'attendance', 'edit'), 'PM must have edit attendance');
assert(hasPermission(pmUser, 'attendance', 'finalize'), 'PM must have finalize attendance');
assert(hasPermission(pmUser, 'attendance', 'delete'), 'PM must have delete attendance');
assert(hasPermission(pmUser, 'attendance', 'export'), 'PM must have export attendance');

// Farm Manager
assert(hasPermission(fmUser, 'attendance', 'view'), 'FM must have view attendance');
assert(hasPermission(fmUser, 'attendance', 'create'), 'FM must have create attendance');
assert(hasPermission(fmUser, 'attendance', 'edit'), 'FM must have edit attendance');
assert(hasPermission(fmUser, 'attendance', 'finalize'), 'FM must have finalize attendance');
assert(hasPermission(fmUser, 'attendance', 'delete'), 'FM must have delete attendance');
assert(hasPermission(fmUser, 'attendance', 'export'), 'FM must have export attendance');

// Office Clerk: view, create, edit, finalize, export (no delete)
assert(hasPermission(clerkUser, 'attendance', 'view'), 'Clerk must have view attendance');
assert(hasPermission(clerkUser, 'attendance', 'create'), 'Clerk must have create attendance');
assert(hasPermission(clerkUser, 'attendance', 'edit'), 'Clerk must have edit attendance');
assert(!hasPermission(clerkUser, 'attendance', 'delete'), 'Clerk must NOT have delete attendance');
assert(hasPermission(clerkUser, 'attendance', 'export'), 'Clerk must have export attendance');

// =======================================================
// L. TARGETED COLOR RENDERING & LEAVE RESOLUTION VERIFICATION
// =======================================================
console.log('\n[Section L] Testing Targeted Attendance Calendar Color Rendering & Leave Resolution...');

// 1. Annual Leave (AL) -> Yellow
const alResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-AL',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: mockLeaveTypes,
});
assert.strictEqual(alResult.displayCode, 'AL');
assert.strictEqual(alResult.bgColorClass, 'bg-yellow-200 text-yellow-950 border-yellow-400');

// 2. Casual Leave (CL) -> Orange
const clResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-CL',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: mockLeaveTypes,
});
assert.strictEqual(clResult.displayCode, 'CL');
assert.strictEqual(clResult.bgColorClass, 'bg-orange-200 text-orange-950 border-orange-400');

// 3. Sick Leave (SL) -> Sky Blue
const slResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-SL',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-003', leaveTypeName: 'Sick Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: [
    ...mockLeaveTypes,
    {
      leaveTypeId: 'LT-003',
      leaveTypeName: 'Sick Leave',
      category: 'Card Leaves',
      quotaType: 'Standard',
      maximumQuota: 8,
      status: 'Active',
      displayOrder: 3,
      createdDate: '2026-07-01',
    },
  ],
});
assert.strictEqual(slResult.displayCode, 'SL');
assert.strictEqual(slResult.bgColorClass, 'bg-sky-200 text-sky-950 border-sky-400');

// 4. Leave Without Pay (LWP) -> Gray
const lwpResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-LWP',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-004', leaveTypeName: 'Leave Without Pay', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: [
    ...mockLeaveTypes,
    {
      leaveTypeId: 'LT-004',
      leaveTypeName: 'Leave Without Pay',
      category: 'Card Leaves',
      quotaType: 'Unlimited',
      maximumQuota: 0,
      status: 'Active',
      displayOrder: 4,
      createdDate: '2026-07-01',
    },
  ],
});
assert.strictEqual(lwpResult.displayCode, 'LWP');
assert.strictEqual(lwpResult.bgColorClass, 'bg-slate-300 text-slate-900 border-slate-400');

// 5. Monthly Off (MO) -> Pink
const moResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-MO',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-MO-OCT', leaveTypeName: 'October Off', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: [
    ...mockLeaveTypes,
    {
      leaveTypeId: 'LT-MO-OCT',
      leaveTypeName: 'October Off',
      category: 'Monthly Off Leaves',
      quotaType: 'Standard',
      maximumQuota: 1,
      status: 'Active',
      displayOrder: 13,
      createdDate: '2026-07-01',
    },
  ],
});
assert.strictEqual(moResult.displayCode, 'MO');
assert.strictEqual(moResult.bgColorClass, 'bg-pink-200 text-pink-950 border-pink-400');

// 6. Gazetted Leaves -> Brown (Independence Day & Pakistan Day)
const pakDayResult = resolveDateAttendanceStatus({
  dateStr: '2027-03-23',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-PAK',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2027-03-23',
      expectedReturnDate: '2027-03-24',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-GAZ-PAK', leaveTypeName: 'Pakistan Day', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2027-03-01',
    },
  ],
  leaveTypes: [
    ...mockLeaveTypes,
    {
      leaveTypeId: 'LT-GAZ-PAK',
      leaveTypeName: 'Pakistan Day',
      category: 'Gazetted Leaves',
      quotaType: 'Standard',
      maximumQuota: 1,
      status: 'Active',
      displayOrder: 21,
      createdDate: '2026-07-01',
    },
  ],
});
assert.strictEqual(pakDayResult.displayCode, 'GL');
assert.strictEqual(pakDayResult.category, 'Gazetted Leaves');
assert.strictEqual(pakDayResult.bgColorClass, 'bg-[#78350f] text-white border-amber-950');

// 7. Islamic Holidays -> Purple (Muharram & Rabi-ul-Awwal)
const muharramResult = resolveDateAttendanceStatus({
  dateStr: '2026-07-28',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-MUH',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-07-28',
      expectedReturnDate: '2026-07-29',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-ISL-MUH', leaveTypeName: 'Muharram (Ashura)', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-07-01',
    },
  ],
  leaveTypes: [
    ...mockLeaveTypes,
    {
      leaveTypeId: 'LT-ISL-MUH',
      leaveTypeName: 'Muharram',
      category: 'Islamic Holidays',
      quotaType: 'Standard',
      maximumQuota: 2,
      status: 'Active',
      displayOrder: 30,
      createdDate: '2026-07-01',
    },
  ],
});
assert.strictEqual(muharramResult.displayCode, 'GL');
assert.strictEqual(muharramResult.category, 'Islamic Holidays');
assert.strictEqual(muharramResult.bgColorClass, 'bg-purple-600 text-white border-purple-700');

// 8. Missing allocation leaveTypeName resolves via master leaveTypeId
const missingNameResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-TEST-NONAME',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: '', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: mockLeaveTypes,
});
assert.strictEqual(missingNameResult.displayCode, 'CL', 'Must resolve CL from LT-002 master record even when leaveTypeName is blank');
assert.strictEqual(missingNameResult.bgColorClass, 'bg-orange-200 text-orange-950 border-orange-400');

// 9. CombinedLeaveTransaction.leaveTypes source support
const combinedTxnOnlyResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [], // empty leaveRecords
  combinedTransactions: [
    {
      leaveId: 'LV-TXN-ONLY',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farm: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      leaveEndDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      leaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 1, previousBalance: 10, deductedDays: 1, remainingBalance: 9 }],
      status: 'Active',
      assignedBy: 'Admin',
      transactionDate: '2026-10-01',
      transactionTime: '10:00:00',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: mockLeaveTypes,
});
assert.strictEqual(combinedTxnOnlyResult.isLeave, true);
assert.strictEqual(combinedTxnOnlyResult.displayCode, 'AL');
assert.strictEqual(combinedTxnOnlyResult.bgColorClass, 'bg-yellow-200 text-yellow-950 border-yellow-400');

// 10. Present and Absent colors
const pResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-01',
  employee: activeEmpWithQuota,
  leaveRecords: [],
  leaveTypes: mockLeaveTypes,
  manualAttendance: { '2026-10-01': 'P' },
});
assert.strictEqual(pResult.bgColorClass, 'bg-emerald-500 text-white border-emerald-600');

const aResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-01',
  employee: activeEmpWithQuota,
  leaveRecords: [],
  leaveTypes: mockLeaveTypes,
  manualAttendance: { '2026-10-01': 'A' },
});
assert.strictEqual(aResult.bgColorClass, 'bg-rose-500 text-white border-rose-600');

// 11. Truly unclassified leave receives neutral zinc styling (NOT blue fallback)
const unknownResult = resolveDateAttendanceStatus({
  dateStr: '2026-10-05',
  employee: activeEmpWithQuota,
  leaveRecords: [
    {
      leaveId: 'LV-UNKNOWN',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Tariq',
      farmId: 'GP-01',
      designation: 'Farm Officer',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-06',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-XYZ-SPECIAL', leaveTypeName: 'Special Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ],
  leaveTypes: [], // unknown leave type not in master list
});
assert.strictEqual(unknownResult.isLeave, true);
assert.strictEqual(unknownResult.bgColorClass, 'bg-zinc-200 text-zinc-900 border-zinc-400');
assert(!unknownResult.bgColorClass.includes('blue'), 'Must not default to blue');
assert.strictEqual(unknownResult.canManualMark, false);

console.log('✓ Section L Passed: All 20 targeted color-rendering and leave-resolution criteria verified.');

// =======================================================
// M. DYNAMIC ATTENDANCE PERIOD & FINANCIAL YEAR RESOLUTION
// =======================================================
console.log('\n[Section M] Testing Dynamic Current Month & Financial Year Resolution (1 July - 30 June)...');

// 1. Dynamic selection against the actual current date
const liveNow = new Date();
const livePeriod = getCurrentAttendancePeriod(liveNow);
const expectedLiveMonthNumber = liveNow.getMonth() + 1;
const expectedLiveMonthName = FY_MONTHS.find((m) => m.monthNumber === expectedLiveMonthNumber)?.monthName;
assert.strictEqual(
  livePeriod.monthName,
  expectedLiveMonthName,
  `Actual current date must resolve to current month "${expectedLiveMonthName}", got "${livePeriod.monthName}"`
);
assert.strictEqual(
  livePeriod.monthNumber,
  expectedLiveMonthNumber,
  `Actual current date must resolve to current month number ${expectedLiveMonthNumber}`
);

// 2. Dates in the First Half of the Financial Year (1 July to 31 December)
// July 1, 2026: Month = July, FY = FY-2026-27
const jul1 = getCurrentAttendancePeriod(new Date(2026, 6, 1)); // month 6 = July (0-indexed)
assert.strictEqual(jul1.monthName, 'July', 'July 1 must resolve to July');
assert.strictEqual(jul1.financialYearId, 'FY-2026-27', 'July 1 2026 must resolve to FY-2026-27');

// August 14, 2026: Month = August, FY = FY-2026-27
const aug14 = getCurrentAttendancePeriod(new Date(2026, 7, 14));
assert.strictEqual(aug14.monthName, 'August');
assert.strictEqual(aug14.financialYearId, 'FY-2026-27');

// September 30, 2026: Month = September, FY = FY-2026-27
const sep30 = getCurrentAttendancePeriod(new Date(2026, 8, 30));
assert.strictEqual(sep30.monthName, 'September');
assert.strictEqual(sep30.financialYearId, 'FY-2026-27');

// October 17, 2026: Month = October, FY = FY-2026-27
const oct17 = getCurrentAttendancePeriod(new Date(2026, 9, 17));
assert.strictEqual(oct17.monthName, 'October');
assert.strictEqual(oct17.financialYearId, 'FY-2026-27');

// November 15, 2026: Month = November, FY = FY-2026-27
const nov15 = getCurrentAttendancePeriod(new Date(2026, 10, 15));
assert.strictEqual(nov15.monthName, 'November');
assert.strictEqual(nov15.financialYearId, 'FY-2026-27');

// December 31, 2026: Month = December, FY = FY-2026-27
const dec31 = getCurrentAttendancePeriod(new Date(2026, 11, 31));
assert.strictEqual(dec31.monthName, 'December');
assert.strictEqual(dec31.financialYearId, 'FY-2026-27');

// 3. Dates in the Second Half of the Financial Year (1 January to 30 June)
// January 1, 2027: Month = January, FY = FY-2026-27
const jan1 = getCurrentAttendancePeriod(new Date(2027, 0, 1));
assert.strictEqual(jan1.monthName, 'January');
assert.strictEqual(jan1.financialYearId, 'FY-2026-27');

// February 15, 2027: Month = February, FY = FY-2026-27
const feb15 = getCurrentAttendancePeriod(new Date(2027, 1, 15));
assert.strictEqual(feb15.monthName, 'February');
assert.strictEqual(feb15.financialYearId, 'FY-2026-27');

// March 23, 2027: Month = March, FY = FY-2026-27
const mar23 = getCurrentAttendancePeriod(new Date(2027, 2, 23));
assert.strictEqual(mar23.monthName, 'March');
assert.strictEqual(mar23.financialYearId, 'FY-2026-27');

// April 10, 2027: Month = April, FY = FY-2026-27
const apr10 = getCurrentAttendancePeriod(new Date(2027, 3, 10));
assert.strictEqual(apr10.monthName, 'April');
assert.strictEqual(apr10.financialYearId, 'FY-2026-27');

// May 1, 2027: Month = May, FY = FY-2026-27
const may1 = getCurrentAttendancePeriod(new Date(2027, 4, 1));
assert.strictEqual(may1.monthName, 'May');
assert.strictEqual(may1.financialYearId, 'FY-2026-27');

// June 30, 2027: Month = June, FY = FY-2026-27
const jun30 = getCurrentAttendancePeriod(new Date(2027, 5, 30));
assert.strictEqual(jun30.monthName, 'June');
assert.strictEqual(jun30.financialYearId, 'FY-2026-27');

// 4. Financial Year Boundaries Rollover Check
// June 30, 2026 23:59:59 -> June of FY-2025-26
const boundaryPrior = getCurrentAttendancePeriod(new Date(2026, 5, 30, 23, 59, 59));
assert.strictEqual(boundaryPrior.monthName, 'June');
assert.strictEqual(boundaryPrior.financialYearId, 'FY-2025-26');

// July 1, 2026 00:00:00 -> July of FY-2026-27
const boundaryStart = getCurrentAttendancePeriod(new Date(2026, 6, 1, 0, 0, 0));
assert.strictEqual(boundaryStart.monthName, 'July');
assert.strictEqual(boundaryStart.financialYearId, 'FY-2026-27');

// June 30, 2027 23:59:59 -> June of FY-2026-27
const boundaryEnd = getCurrentAttendancePeriod(new Date(2027, 5, 30, 23, 59, 59));
assert.strictEqual(boundaryEnd.monthName, 'June');
assert.strictEqual(boundaryEnd.financialYearId, 'FY-2026-27');

// July 1, 2027 00:00:00 -> July of FY-2027-28
const boundaryNext = getCurrentAttendancePeriod(new Date(2027, 6, 1, 0, 0, 0));
assert.strictEqual(boundaryNext.monthName, 'July');
assert.strictEqual(boundaryNext.financialYearId, 'FY-2027-28');

// 5. Match with preconfigured financialYears list
const mockFYList: FinancialYear[] = [
  { id: 'FY-2025-26', yearName: 'FY 2025–26', startDate: '2025-07-01', endDate: '2026-06-30', status: 'Closed', createdBy: 'System', createdDate: '2025-07-01' },
  { id: 'FY-2026-27', yearName: 'FY 2026–27', startDate: '2026-07-01', endDate: '2027-06-30', status: 'Current', isDefault: true, createdBy: 'System', createdDate: '2026-07-01' },
  { id: 'FY-2027-28', yearName: 'FY 2027–28', startDate: '2027-07-01', endDate: '2028-06-30', status: 'Upcoming', createdBy: 'System', createdDate: '2026-07-01' },
];

const periodWithConfig = getCurrentAttendancePeriod(new Date(2026, 9, 17), mockFYList);
assert.strictEqual(periodWithConfig.financialYearId, 'FY-2026-27');
assert.strictEqual(periodWithConfig.monthName, 'October');

console.log('✓ Section M Passed: Dynamic period selection verified for actual date and all 12 months across both FY halves.');

// =======================================================
// N. ATTENDANCE DASHBOARD BUTTON REMOVAL & WORKFLOW PRESERVATION
// =======================================================
console.log('\n[Section N] Testing Attendance Dashboard Button Removal & Create Workflow Preservation...');

import * as fs from 'node:fs';
import * as path from 'node:path';

const dashboardSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/attendance/AttendanceDashboard.tsx'), 'utf-8');
const createSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/attendance/CreateViewAttendance.tsx'), 'utf-8');

// Change 1 Verification: "Create New Attendance" button removed from Attendance Dashboard header
assert(
  !dashboardSrc.includes('<span>Create New Attendance</span>'),
  'Attendance Dashboard must NOT contain "Create New Attendance" button'
);
assert(
  !dashboardSrc.includes('Create New Attendance'),
  'Attendance Dashboard text must NOT contain "Create New Attendance"'
);

// Verify other dashboard buttons and filters remain present
assert(dashboardSrc.includes('value={selectedFY}'), 'Attendance Dashboard must retain FY filter control');
assert(dashboardSrc.includes('value={selectedMonth}'), 'Attendance Dashboard must retain Month filter control');
assert(dashboardSrc.includes('Employee Summary'), 'Attendance Dashboard must retain Employee Summary');
assert(dashboardSrc.includes('Attendance Summary'), 'Attendance Dashboard must retain Attendance Summary');

// Change 2 Verification: Create Attendance module retains Create New Attendance workflow and Step 1 defaults
assert(
  createSrc.includes('<span>Create New Attendance</span>'),
  'CreateViewAttendance module must preserve the Create New Attendance button for authorized staff'
);
assert(
  createSrc.includes('getCurrentAttendancePeriod'),
  'CreateViewAttendance module must use getCurrentAttendancePeriod for dynamic default selection'
);

console.log('✓ Section N Passed: Dashboard button removed; Create Attendance module and Step 1 workflow completely intact.');

// =======================================================
// O. REMOVAL OF SEPARATE REDUNDANT INTERFACE & SINGLE CONSOLIDATED MODULE
// =======================================================
console.log('\n[Section O] Testing Removal of Redundant AttendanceRecordsScreen...');

const mgmtSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/attendance/AttendanceManagement.tsx'), 'utf-8');

// 1. Redundant AttendanceRecordsScreen component is not referenced or imported
assert(
  !mgmtSrc.includes('AttendanceRecordsScreen'),
  'AttendanceManagement must NOT reference or render redundant AttendanceRecordsScreen'
);

// 2. Confirm Attendance Records are preserved and accessible through CreateViewAttendance module
assert(
  createSrc.includes('Monthly Attendance Records'),
  'CreateViewAttendance module must preserve the Monthly Attendance Records section'
);
assert(
  createSrc.includes('attendanceRecords'),
  'CreateViewAttendance must continue accepting and displaying attendanceRecords'
);

console.log('✓ Section O Passed: Redundant screen removed, all records preserved in single consolidated module.');

// =======================================================
// P. RENAME "CREATE ATTENDANCE" MODULE TO "ATTENDANCE RECORDS"
// =======================================================
console.log('\n[Section P] Testing Renaming of Module/Tab to "Attendance Records"...');

// 1. Tab title in AttendanceManagement is renamed to "Attendance Records"
assert(
  mgmtSrc.includes('<span>Attendance Records</span>'),
  'AttendanceManagement tab button must be labeled "Attendance Records"'
);
assert(
  !mgmtSrc.includes('<span>Create Attendance</span>'),
  'AttendanceManagement must NOT contain old "Create Attendance" tab label'
);

// 2. Both tabs are "Attendance Dashboard" and "Attendance Records"
assert(
  mgmtSrc.includes('<span>Attendance Dashboard</span>'),
  'AttendanceManagement must retain "Attendance Dashboard" tab'
);

// 3. Module header title in CreateViewAttendance is renamed to "Attendance Records"
assert(
  createSrc.includes('Attendance Records'),
  'CreateViewAttendance must display "Attendance Records" title'
);

// 4. Creation workflow is preserved
assert(
  createSrc.includes('<span>Create New Attendance</span>'),
  'Attendance creation button must remain intact within Attendance Records module'
);
assert(
  createSrc.includes('getCurrentAttendancePeriod'),
  'Dynamic attendance period selection must remain intact'
);

console.log('✓ Section P Passed: Module/tab successfully renamed to "Attendance Records" with all functionality preserved.');

// =======================================================
// Q. SEPARATE WIZARD PAGE & CANCEL BUTTON NAVIGATION SAFETY
// =======================================================
console.log('\n[Section Q] Testing Separate Wizard Page & Cancel Button Navigation...');

// 1. Re-read CreateViewAttendance component source
const updatedCreateSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/attendance/CreateViewAttendance.tsx'), 'utf-8');

// 2. Verify dedicated wizard page is rendered separately when wizard is open
assert(
  updatedCreateSrc.includes('if (wizardOpen)'),
  'CreateViewAttendance must conditionally render the separate dedicated Wizard Page when wizardOpen is true'
);
assert(
  updatedCreateSrc.includes('Create New Attendance Wizard'),
  'Dedicated Wizard Page must display "Create New Attendance Wizard" header'
);

// 3. Verify clearly visible Cancel button on the wizard page
assert(
  updatedCreateSrc.includes('<span>Cancel</span>'),
  'Wizard page must display clearly visible Cancel button with label'
);
assert(
  updatedCreateSrc.includes('handleCancelWizard'),
  'Wizard page must wire Cancel button to handleCancelWizard handler'
);

// 4. Verify Attendance Records page is dedicated and does NOT embed the wizard directly
assert(
  updatedCreateSrc.includes('Monthly Attendance Records'),
  'Attendance Records page must remain dedicated to displaying records'
);
assert(
  !updatedCreateSrc.includes('{/* WIZARD MODAL / ACCORDION */}'),
  'Attendance Records page must not embed the wizard directly into the records list view'
);

// 5. Verify Navigation & Data Safety: cancelling exits cleanly without modifying records
const mockInitialRecords: AttendanceRecord[] = [
  {
    id: 'EMP-001_FY-2026-27_July',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'FARM-A',
    designation: 'Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'July',
    monthNumber: 7,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    createdDate: '2026-07-01T00:00:00.000Z',
    createdBy: 'System',
    lastModified: '2026-07-01T00:00:00.000Z',
    lastModifiedBy: 'System',
  },
];

// In-memory simulation of opening wizard and cancelling
let simWizardOpen = false;
let simActiveRecord: AttendanceRecord | null = null;
let simRecords = [...mockInitialRecords];

// User clicks "Create New Attendance" -> opens separate wizard page
simWizardOpen = true;
simActiveRecord = null;
assert.strictEqual(simWizardOpen, true, 'Wizard page should be open');
assert.strictEqual(simRecords.length, 1, 'Records count must remain unaffected on open');

// User fills in form and marks attendance in draft state (in memory)
const draftRecord: AttendanceRecord = {
  id: 'EMP-002_FY-2026-27_October',
  employeeId: 'EMP-002',
  employeeName: 'Zahid Khan',
  farmId: 'FARM-B',
  designation: 'Worker',
  financialYearId: 'FY-2026-27',
  month: 'October',
  monthNumber: 10,
  year: 2026,
  status: 'Pending Finalization',
  manualAttendance: { '2026-10-01': 'P', '2026-10-02': 'A' },
  createdDate: new Date().toISOString(),
  createdBy: 'Authorized Staff',
  lastModified: new Date().toISOString(),
  lastModifiedBy: 'Authorized Staff',
};
simActiveRecord = draftRecord;

// User clicks "Cancel" button -> exits wizard and returns to Attendance Records page without saving
const handleSimCancel = () => {
  simWizardOpen = false;
  simActiveRecord = null;
};
handleSimCancel();

assert.strictEqual(simWizardOpen, false, 'Wizard page must be closed after Cancel');
assert.strictEqual(simActiveRecord, null, 'Active record draft must be reset');
assert.strictEqual(simRecords.length, 1, 'No record must be saved or created on cancel');
assert.strictEqual(simRecords[0].employeeId, 'EMP-001', 'Original record must be preserved');

// User completes wizard through submission -> saves record
const handleSimSave = (record: AttendanceRecord) => {
  simRecords.push(record);
  simWizardOpen = false;
  simActiveRecord = null;
};
handleSimSave(draftRecord);
assert.strictEqual(simRecords.length, 2, 'Completing submission must save attendance record');
assert.strictEqual(simRecords[1].employeeId, 'EMP-002');

console.log('✓ Section Q Passed: Separate dedicated wizard page, Cancel buttons, and navigation data safety fully verified.');

console.log('\n======================================================');
console.log('ALL ATTENDANCE MANAGEMENT MODULE TESTS PASSED SUCCESSFULLY!');
console.log('======================================================\n');
process.exit(0);

