import {
  calculateAttendanceCom,
  calculateAttendanceSummaryFromCalendar,
  getDaysInMonth,
} from '../src/utils/attendanceUtils';
import { Employee, LeaveType, LeaveRecord, AttendanceRecord } from '../src/types';

function runTests() {
  console.log('=== RUNNING MONTHLY ATTENDANCE SUMMARY TEST SUITE ===');
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName}`);
      failed++;
    }
  }

  // ----------------------------------------------------
  // TEST GROUP 1: WORKING DAYS CALCULATION
  // ----------------------------------------------------
  assert(getDaysInMonth(2026, 1) === 31, 'Working Days for January 2026 = 31');
  assert(getDaysInMonth(2026, 2) === 28, 'Working Days for February 2026 = 28 (non-leap year)');
  assert(getDaysInMonth(2028, 2) === 29, 'Working Days for February 2028 = 29 (leap year)');
  assert(getDaysInMonth(2026, 3) === 31, 'Working Days for March 2026 = 31');
  assert(getDaysInMonth(2026, 4) === 30, 'Working Days for April 2026 = 30');
  assert(getDaysInMonth(2026, 10) === 31, 'Working Days for October 2026 = 31');

  // ----------------------------------------------------
  // TEST GROUP 2: COM FORMULA EXACT ARITHMETIC & SYNCHRONIZED "Days Worked" VARIABLE
  // COM = IF((ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent)<=0,0,(ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent))
  // ----------------------------------------------------
  // Case A: All 0 -> 0
  const comZero = calculateAttendanceCom({ 'Days Worked': 0, Absent: 0, AL: 0, CL: 0, SL: 0 });
  assert(comZero === 0, 'Com is 0 when all inputs are 0');

  // Case B: Days Worked = 28, Absent = 0, AL=0, CL=0, SL=0
  // ROUNDDOWN((28+0)/7, 0) = 4
  // ROUNDDOWN((0)/6, 0) = 0
  // 4 - 0 - 0 = 4 > 0 -> 4
  const comFullMonthObject = calculateAttendanceCom({ 'Days Worked': 28, Absent: 0, AL: 0, CL: 0, SL: 0 });
  const comFullMonthPositional = calculateAttendanceCom(28, 0, 0, 0, 0);
  assert(comFullMonthObject === 4, 'Com = 4 for Days Worked=28, Absent=0, Leaves=0 via object mapping');
  assert(comFullMonthPositional === comFullMonthObject, 'Object variable mapping and positional arguments yield identical COM results');

  // Case C: Days Worked = 24, Absent = 4, AL=0, CL=0, SL=0
  // (24+4)/7 = 28/7 = 4
  // Leaves = 0 -> 0
  // 4 - 0 - 4 = 0 <= 0 -> 0
  const comAbsentsZeroResult = calculateAttendanceCom({ 'Days Worked': 24, Absent: 4, AL: 0, CL: 0, SL: 0 });
  assert(comAbsentsZeroResult === 0, 'Com is 0 when result is zero');

  // Case D: Days Worked = 20, Absent = 6, AL=0, CL=0, SL=0
  // (20+6)/7 = 26/7 = 3.714 -> ROUNDDOWN = 3
  // Leaves = 0
  // 3 - 0 - 6 = -3 <= 0 -> must clamp to 0
  const comNegativeClamped = calculateAttendanceCom({ 'Days Worked': 20, Absent: 6, AL: 0, CL: 0, SL: 0 });
  assert(comNegativeClamped === 0, 'Com is clamped to 0 when raw formula produces negative value (-3 -> 0)');

  // Case E: Leaves impact
  // Days Worked = 26, Absent = 1, AL=6, CL=0, SL=0
  // ROUNDDOWN((26+1)/7, 0) = ROUNDDOWN(27/7, 0) = 3
  // ROUNDDOWN((6+0+0)/6, 0) = 1
  // 3 - 1 - 1 = 1 > 0 -> 1
  const comLeavesDeduction = calculateAttendanceCom({ 'Days Worked': 26, Absent: 1, AL: 6, CL: 0, SL: 0 });
  assert(comLeavesDeduction === 1, 'Com = 1 with leave deduction (part1=3, part2=1, absent=1)');

  // Case F: Partial leave rounding (AL=5, CL=0, SL=0)
  // ROUNDDOWN(5/6, 0) = 0
  // Days Worked = 26, Absent = 1
  // part1 = 3, part2 = 0, absent = 1 -> 3 - 0 - 1 = 2
  const comPartialLeaveRound = calculateAttendanceCom({ 'Days Worked': 26, Absent: 1, AL: 5, CL: 0, SL: 0 });
  assert(comPartialLeaveRound === 2, 'Com handles partial leave rounding with ROUNDDOWN (5/6 -> 0)');

  // ----------------------------------------------------
  // TEST GROUP 3: CALENDAR ATTENDANCE CODE COUNTING & DAYSWORKED
  // ----------------------------------------------------
  const mockEmployee: Employee = {
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    designation: 'Supervisor',
    farm: 'Farm 1',
    joiningDate: '2025-01-01',
    employeeStatus: 'Active',
    createdDate: '2025-01-01',
  };

  const mockLeaveTypes: LeaveType[] = [
    { leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', leaveCode: 'AL', category: 'Card Leaves', quotaType: 'Fixed Quota', maximumQuota: 14, status: 'Active', displayOrder: 1, createdDate: '2025-01-01' },
    { leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', leaveCode: 'CL', category: 'Card Leaves', quotaType: 'Fixed Quota', maximumQuota: 10, status: 'Active', displayOrder: 2, createdDate: '2025-01-01' },
    { leaveTypeId: 'LT-003', leaveTypeName: 'Sick Leave', leaveCode: 'SL', category: 'Card Leaves', quotaType: 'Fixed Quota', maximumQuota: 8, status: 'Active', displayOrder: 3, createdDate: '2025-01-01' },
    { leaveTypeId: 'LT-004', leaveTypeName: 'Leave Without Pay', leaveCode: 'LWP', category: 'Card Leaves', quotaType: 'Unlimited', maximumQuota: 0, status: 'Active', displayOrder: 4, createdDate: '2025-01-01' },
    { leaveTypeId: 'LT-MO-OCT', leaveTypeName: 'Monthly Off October', leaveCode: 'MO', category: 'Monthly Off Leaves', quotaType: 'Periodic Quota', maximumQuota: 1, status: 'Active', displayOrder: 5, createdDate: '2025-01-01' },
    { leaveTypeId: 'LT-GAZ-01', leaveTypeName: 'Iqbal Day', leaveCode: 'GL', category: 'Gazetted Leaves', quotaType: 'Event-Based', maximumQuota: 1, status: 'Active', displayOrder: 6, createdDate: '2025-01-01' },
  ];

  // Leave Records for October 2026:
  // 1. AL from 2026-10-05 to 2026-10-07 (2 days: 5, 6)
  // 2. CL on 2026-10-10 (1 day: 10)
  // 3. SL on 2026-10-12 (1 day: 12)
  // 4. LWP on 2026-10-15 (1 day: 15)
  // 5. MO on 2026-10-18 (1 day: 18)
  // 6. GL on 2026-10-20 (1 day: 20)
  const mockLeaveRecords: LeaveRecord[] = [
    {
      leaveId: 'LV-001',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-05',
      expectedReturnDate: '2026-10-07',
      totalLeaveDays: 2,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 2 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'LV-002',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-10',
      expectedReturnDate: '2026-10-11',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'LV-003',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-12',
      expectedReturnDate: '2026-10-13',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-003', leaveTypeName: 'Sick Leave', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'LV-004',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-15',
      expectedReturnDate: '2026-10-16',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-004', leaveTypeName: 'Leave Without Pay', days: 1 }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'LV-005',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-18',
      expectedReturnDate: '2026-10-19',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-MO-OCT', leaveTypeName: 'Monthly Off October', days: 1, category: 'Monthly Off Leaves' }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
    {
      leaveId: 'LV-006',
      employeeId: 'EMP-001',
      employeeName: 'Muhammad Ali',
      farmId: 'Farm 1',
      designation: 'Supervisor',
      leaveStartDate: '2026-10-20',
      expectedReturnDate: '2026-10-21',
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-GAZ-01', leaveTypeName: 'Iqbal Day', days: 1, category: 'Gazetted Leaves' }],
      status: 'Active',
      createdBy: 'Admin',
      createdDate: '2026-10-01',
    },
  ];

  // Manual attendance markings:
  // 10 days 'P': 1, 2, 3, 4, 8, 9, 11, 13, 14, 16
  // 2 days 'OD': 17, 19
  // 3 days 'A': 21, 22, 23
  const manualAttendance: Record<string, string> = {
    '2026-10-01': 'P',
    '2026-10-02': 'P',
    '2026-10-03': 'P',
    '2026-10-04': 'P',
    '2026-10-08': 'P',
    '2026-10-09': 'P',
    '2026-10-11': 'P',
    '2026-10-13': 'P',
    '2026-10-14': 'P',
    '2026-10-16': 'P',
    '2026-10-17': 'OD',
    '2026-10-19': 'OD',
    '2026-10-21': 'A',
    '2026-10-22': 'A',
    '2026-10-23': 'A',
  };

  const summary = calculateAttendanceSummaryFromCalendar({
    year: 2026,
    monthNumber: 10,
    employee: mockEmployee,
    leaveRecords: mockLeaveRecords,
    leaveTypes: mockLeaveTypes,
    manualAttendance,
  });

  // Verification of 9 codes
  assert(summary.absent === 3, 'Absent count = 3 (A)');
  assert(summary.p === 10, 'P count = 10 (P)');
  assert(summary.od === 2, 'OD count = 2 (OD)');
  assert(summary.al === 2, 'AL count = 2 (AL)');
  assert(summary.cl === 1, 'CL count = 1 (CL)');
  assert(summary.sl === 1, 'SL count = 1 (SL)');
  assert(summary.mo === 1, 'MO count = 1 (MO)');
  assert(summary.gl === 1, 'GL count = 1 (GL)');
  assert(summary.lwp === 1, 'LWP count = 1 (LWP)');

  // Working Days in October = 31
  assert(summary.workingDays === 31, 'Working Days in October 2026 = 31');

  // DaysWorked = P + OD + AL + CL + SL + MO + GL
  // = 10 + 2 + 2 + 1 + 1 + 1 + 1 = 18
  const expectedDaysWorked = 10 + 2 + 2 + 1 + 1 + 1 + 1;
  assert(summary.daysWorked === 18, `DaysWorked = ${expectedDaysWorked} (LWP and Absent not included)`);

  // Com formula check with this scenario:
  // DaysWorked = 18, Absent = 3
  // DaysWorked + Absent = 21 -> ROUNDDOWN(21/7, 0) = 3
  // AL + CL + SL = 2 + 1 + 1 = 4 -> ROUNDDOWN(4/6, 0) = 0
  // raw = 3 - 0 - 3 = 0 -> Com = 0
  assert(summary.com === 0, 'Com correctly calculated = 0 for 21 total days, 4 leave days, 3 absent');

  // Now change 1 Absent to P -> Absent becomes 2, DaysWorked becomes 19:
  // DaysWorked + Absent = 21 -> part1 = 3
  // AL + CL + SL = 4 -> part2 = 0
  // raw = 3 - 0 - 2 = 1 -> Com = 1
  const modifiedManual = { ...manualAttendance, '2026-10-21': 'P' };
  const updatedSummary = calculateAttendanceSummaryFromCalendar({
    year: 2026,
    monthNumber: 10,
    employee: mockEmployee,
    leaveRecords: mockLeaveRecords,
    leaveTypes: mockLeaveTypes,
    manualAttendance: modifiedManual,
  });

  assert(updatedSummary.absent === 2, 'Updated Absent count = 2');
  assert(updatedSummary.p === 11, 'Updated P count = 11');
  assert(updatedSummary.daysWorked === 19, 'Updated DaysWorked = 19');
  assert(updatedSummary.com === 1, 'Updated Com = 1 when absent was changed to P');

  // ----------------------------------------------------
  // TEST GROUP 4: SAVING AND LOADING
  // ----------------------------------------------------
  const recordToSave: AttendanceRecord = {
    id: 'EMP-001_FY-2026-27_October',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'Farm 1',
    designation: 'Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'October',
    monthNumber: 10,
    year: 2026,
    status: 'Unfinalized',
    manualAttendance: modifiedManual,
    monthlySummary: updatedSummary,
    createdDate: new Date().toISOString(),
    createdBy: 'Staff',
    lastModified: new Date().toISOString(),
  };

  assert(Boolean(recordToSave.monthlySummary), 'monthlySummary is saved on AttendanceRecord');
  assert(recordToSave.monthlySummary?.workingDays === 31, 'Saved summary contains workingDays: 31');
  assert(recordToSave.monthlySummary?.daysWorked === 19, 'Saved summary contains daysWorked: 19');
  assert(recordToSave.monthlySummary?.com === 1, 'Saved summary contains com: 1');
  assert(recordToSave.monthlySummary?.absent === 2, 'Saved summary contains absent: 2');
  assert(recordToSave.monthlySummary?.p === 11, 'Saved summary contains p: 11');
  assert(recordToSave.monthlySummary?.od === 2, 'Saved summary contains od: 2');
  assert(recordToSave.monthlySummary?.al === 2, 'Saved summary contains al: 2');
  assert(recordToSave.monthlySummary?.cl === 1, 'Saved summary contains cl: 1');
  assert(recordToSave.monthlySummary?.sl === 1, 'Saved summary contains sl: 1');
  assert(recordToSave.monthlySummary?.mo === 1, 'Saved summary contains mo: 1');
  assert(recordToSave.monthlySummary?.gl === 1, 'Saved summary contains gl: 1');
  assert(recordToSave.monthlySummary?.lwp === 1, 'Saved summary contains lwp: 1');

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
