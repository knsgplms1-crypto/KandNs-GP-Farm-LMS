import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDefaultPresentAttendance,
  getCalendarDaysForMonth,
  resolveDateAttendanceStatus,
  calculateAttendanceSummaryFromCalendar,
} from '../src/utils/attendanceUtils';
import { Employee, LeaveRecord, LeaveType } from '../src/types';

console.log('=== RUNNING MONTHLY ATTENDANCE CALENDAR ENHANCEMENTS TEST SUITE ===');

let passed = 0;
let failed = 0;

function runAssert(condition: boolean, name: string) {
  if (condition) {
    console.log(`✓ PASSED: ${name}`);
    passed++;
  } else {
    console.error(`✗ FAILED: ${name}`);
    failed++;
  }
}

const mockEmployee: Employee = {
  employeeId: 'EMP-101',
  employeeName: 'Tariq Mahmood',
  designation: 'Farm Supervisor',
  farm: 'GP-01',
  joiningDate: '2026-10-05',
  employeeStatus: 'Active',
  createdDate: '2026-10-01',
};

const mockLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    leaveCode: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 14,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-004',
    leaveTypeName: 'Leave Without Pay',
    leaveCode: 'LWP',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    maximumQuota: 0,
    status: 'Active',
    displayOrder: 2,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-MO-OCT',
    leaveTypeName: 'Monthly Off October',
    leaveCode: 'MO',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 1,
    status: 'Active',
    displayOrder: 3,
    createdDate: '2026-01-01',
  },
];

// Leave transactions in October 2026:
// - AL on 2026-10-10 to 2026-10-12 (days 10, 11)
// - LWP on 2026-10-15 (day 15)
// - MO on 2026-10-20 (day 20)
const mockLeaves: LeaveRecord[] = [
  {
    leaveId: 'LV-101',
    employeeId: 'EMP-101',
    employeeName: 'Tariq Mahmood',
    farmId: 'GP-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2026-10-10',
    expectedReturnDate: '2026-10-12',
    totalLeaveDays: 2,
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 2 }],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-10-01',
  },
  {
    leaveId: 'LV-102',
    employeeId: 'EMP-101',
    employeeName: 'Tariq Mahmood',
    farmId: 'GP-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2026-10-15',
    expectedReturnDate: '2026-10-16',
    totalLeaveDays: 1,
    selectedLeaveTypes: [{ leaveTypeId: 'LT-004', leaveTypeName: 'Leave Without Pay', days: 1 }],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-10-01',
  },
  {
    leaveId: 'LV-103',
    employeeId: 'EMP-101',
    employeeName: 'Tariq Mahmood',
    farmId: 'GP-01',
    designation: 'Farm Supervisor',
    leaveStartDate: '2026-10-20',
    expectedReturnDate: '2026-10-21',
    totalLeaveDays: 1,
    selectedLeaveTypes: [{ leaveTypeId: 'LT-MO-OCT', leaveTypeName: 'Monthly Off October', days: 1, category: 'Monthly Off Leaves' }],
    status: 'Active',
    createdBy: 'PM',
    createdDate: '2026-10-01',
  },
];

// ---------------------------------------------------------------------------
// 1. DEFAULT PRESENT INITIALIZATION & IDEMPOTENCY (PART 3)
// ---------------------------------------------------------------------------
const existingManual = {
  '2026-10-06': 'A',
  '2026-10-07': 'OD',
  '2026-10-28': 'LFT',
};

const initResult = computeDefaultPresentAttendance({
  year: 2026,
  monthNumber: 10,
  employee: mockEmployee,
  leaveRecords: mockLeaves,
  leaveTypes: mockLeaveTypes,
  manualAttendance: existingManual,
  clearedDates: [],
});

// Days 1-4 are Before Joining -> must NOT be marked 'P'
runAssert(initResult.manualAttendance['2026-10-01'] === undefined, 'Before Joining day 1 is not overwritten with P');
runAssert(initResult.manualAttendance['2026-10-04'] === undefined, 'Before Joining day 4 is not overwritten with P');

// Leave days 10, 11 (AL), 15 (LWP), 20 (MO) -> must NOT be marked 'P'
runAssert(initResult.manualAttendance['2026-10-10'] === undefined, 'Card Leave (AL) day 10 is preserved without P');
runAssert(initResult.manualAttendance['2026-10-11'] === undefined, 'Card Leave (AL) day 11 is preserved without P');
runAssert(initResult.manualAttendance['2026-10-15'] === undefined, 'LWP day 15 is preserved without P');
runAssert(initResult.manualAttendance['2026-10-20'] === undefined, 'Monthly Off day 20 is preserved without P');

// Existing manual statuses -> must NOT be overwritten
runAssert(initResult.manualAttendance['2026-10-06'] === 'A', 'Existing manual status A is preserved');
runAssert(initResult.manualAttendance['2026-10-07'] === 'OD', 'Existing manual status OD is preserved');
runAssert(initResult.manualAttendance['2026-10-28'] === 'LFT', 'Existing manual status LFT is preserved');

// Remaining 31 - 4 (BJ) - 4 (Leaves) - 3 (Existing manual) = 20 empty dates -> assigned 'P'
runAssert(initResult.addedCount === 20, `Exactly 20 genuinely empty dates received default P (got ${initResult.addedCount})`);
runAssert(initResult.manualAttendance['2026-10-05'] === 'P', 'Joining day 5 empty card receives default P');
runAssert(initResult.manualAttendance['2026-10-31'] === 'P', 'Month end day 31 empty card receives default P');

// Idempotency check on repeated load
const secondInit = computeDefaultPresentAttendance({
  year: 2026,
  monthNumber: 10,
  employee: mockEmployee,
  leaveRecords: mockLeaves,
  leaveTypes: mockLeaveTypes,
  manualAttendance: initResult.manualAttendance,
  clearedDates: [],
});
runAssert(secondInit.addedCount === 0, 'Repeated calendar load is idempotent (addedCount === 0)');

// ---------------------------------------------------------------------------
// 2. CLEAR FUNCTIONALITY & RELOAD PERSISTENCE (PART 2)
// ---------------------------------------------------------------------------
const afterClearManual = { ...initResult.manualAttendance };
delete afterClearManual['2026-10-18'];
const clearedDates = ['2026-10-18'];

const resolvedClearedDay = resolveDateAttendanceStatus({
  dateStr: '2026-10-18',
  employee: mockEmployee,
  leaveRecords: mockLeaves,
  leaveTypes: mockLeaveTypes,
  manualAttendance: afterClearManual,
});
runAssert(resolvedClearedDay.displayCode === '', 'Cleared date returns to empty/unassigned state (displayCode === "")');
runAssert(resolvedClearedDay.displayLabel === 'Unmarked', 'Cleared date displayLabel is Unmarked');

// Simulate reload after Clear
const afterReloadInit = computeDefaultPresentAttendance({
  year: 2026,
  monthNumber: 10,
  employee: mockEmployee,
  leaveRecords: mockLeaves,
  leaveTypes: mockLeaveTypes,
  manualAttendance: afterClearManual,
  clearedDates,
});
runAssert(afterReloadInit.addedCount === 0, 'Reloading calendar after Clear does not add P back (addedCount === 0)');
runAssert(afterReloadInit.manualAttendance['2026-10-18'] === undefined, 'Cleared date remains empty after reload');

// Summary recalculates cleanly when date is cleared
const summaryAfterClear = calculateAttendanceSummaryFromCalendar({
  year: 2026,
  monthNumber: 10,
  employee: mockEmployee,
  leaveRecords: mockLeaves,
  leaveTypes: mockLeaveTypes,
  manualAttendance: afterReloadInit.manualAttendance,
});
runAssert(summaryAfterClear.p === 19, 'Monthly summary P count updates from 20 to 19 after clearing one P date');
runAssert(summaryAfterClear.al === 2 && summaryAfterClear.lwp === 1 && summaryAfterClear.mo === 1, 'Leave counts remain unaffected after Clear');

// ---------------------------------------------------------------------------
// 3. ARROW KEY NAVIGATION BOUNDARIES WITHIN MONTH GRID (PART 4)
// ---------------------------------------------------------------------------
const { days } = getCalendarDaysForMonth(2026, 10);
function simulateArrowMove(selectedDateStr: string, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'): string {
  const idx = days.findIndex((d) => d.dateStr === selectedDateStr);
  if (idx === -1) return selectedDateStr;
  const delta = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : key === 'ArrowDown' ? 7 : -7;
  const target = idx + delta;
  if (target < 0 || target >= days.length) return selectedDateStr;
  return days[target].dateStr;
}

runAssert(simulateArrowMove('2026-10-01', 'ArrowLeft') === '2026-10-01', 'Left Arrow on first day stays on day 1');
runAssert(simulateArrowMove('2026-10-01', 'ArrowUp') === '2026-10-01', 'Up Arrow on top row stays unchanged');
runAssert(simulateArrowMove('2026-10-01', 'ArrowRight') === '2026-10-02', 'Right Arrow moves from Oct 1 to Oct 2');
runAssert(simulateArrowMove('2026-10-01', 'ArrowDown') === '2026-10-08', 'Down Arrow moves to same weekday row below (Oct 1 -> Oct 8)');
runAssert(simulateArrowMove('2026-10-15', 'ArrowUp') === '2026-10-08', 'Up Arrow moves to row above (Oct 15 -> Oct 8)');
runAssert(simulateArrowMove('2026-10-31', 'ArrowRight') === '2026-10-31', 'Right Arrow on last day stays on Oct 31');
runAssert(simulateArrowMove('2026-10-28', 'ArrowDown') === '2026-10-28', 'Down Arrow past end of month stays unchanged');

// ---------------------------------------------------------------------------
// 4. SOURCE CODE VERIFICATION FOR UI, CONTEXT MENU & SHORTCUTS (PARTS 1, 2, 5, 6, 7, 8)
// ---------------------------------------------------------------------------
const calendarSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/attendance/AttendanceCalendar.tsx'),
  'utf8'
);
const managementSource = fs.readFileSync(
  path.resolve(process.cwd(), 'src/components/attendance/AttendanceManagement.tsx'),
  'utf8'
);

runAssert(!calendarSource.includes('>Date Information<'), 'Date Information popup markup is completely removed from AttendanceCalendar.tsx');
runAssert(!calendarSource.includes('detailModalDay'), 'detailModalDay modal state is completely removed');

// Verify 7 context menu options in exact order
const pIdx = calendarSource.indexOf("menuName: 'Present (P)'");
const aIdx = calendarSource.indexOf("menuName: 'Absent (A)'");
const odIdx = calendarSource.indexOf("menuName: 'Out Duty (OD)'");
const trfIdx = calendarSource.indexOf("menuName: 'Transferred (TRF)'");
const resIdx = calendarSource.indexOf("menuName: 'Resigned (RES)'");
const lftIdx = calendarSource.indexOf("menuName: 'Left (LFT)'");
const clearIdx = calendarSource.indexOf('>Clear<');
runAssert(
  pIdx > 0 && pIdx < aIdx && aIdx < odIdx && odIdx < trfIdx && trfIdx < resIdx && resIdx < lftIdx && lftIdx < clearIdx,
  'Context menu contains all 7 options in exact order: P, A, OD, TRF, RES, LFT, Clear'
);

// Verify Left vs Leave and shortcut mapping
runAssert(calendarSource.includes("l: 'LFT'") && calendarSource.includes("menuName: 'Left (LFT)'"), 'Shortcut L maps strictly to Left (LFT), not Leave');
runAssert(calendarSource.includes("o: 'OD'") && calendarSource.includes("t: 'TRF'") && calendarSource.includes("r: 'RES'"), 'Shortcuts O, T, R map to OD, TRF, RES');
runAssert(calendarSource.includes("e.key === 'Delete'"), 'Delete key maps to Clear');
runAssert(!managementSource.includes('merge: true'), 'AttendanceManagement.tsx saves full AttendanceRecord without merge:true so cleared keys stay deleted in Firestore');

console.log(`\n=== FINAL TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
if (failed > 0) {
  process.exit(1);
}
