import * as XLSX from 'xlsx';
import {
  buildEmployeeLeaveCardModel,
  getFinancialYearFromStartDate,
  LeaveCardRawData,
} from '../src/utils/leaveCardUtils';
import { buildLeaveCardFilename, buildLeaveCardWorkbook } from '../src/utils/leaveCardExcel';
import {
  CarryForwardRecord,
  Employee,
  EmployeeQuota,
  EmployeeQuotaSetup,
  FinancialYear,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  LeaveClosure,
  LeaveEncashmentRecord,
  LeaveExtension,
  LeaveRecord,
  LeaveType,
} from '../src/types';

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

const leaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    leaveCode: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 14,
    allowCarryForward: true,
    maximumCarryForward: 10,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    leaveCode: 'CL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 10,
    allowCarryForward: false,
    status: 'Active',
    displayOrder: 2,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-003',
    leaveTypeName: 'Sick Leave',
    leaveCode: 'SL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 8,
    allowCarryForward: false,
    status: 'Active',
    displayOrder: 3,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-005',
    leaveTypeName: 'Leave Without Pay',
    leaveCode: 'LWP',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    maximumQuota: 0,
    status: 'Active',
    displayOrder: 4,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    leaveCode: 'MO',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 12,
    status: 'Active',
    displayOrder: 5,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-GZ-14AUG',
    leaveTypeName: '14 August',
    leaveCode: '14AUG',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    status: 'Active',
    displayOrder: 6,
    createdDate: '2024-07-01',
  },
  {
    leaveTypeId: 'LT-ISL-EUF',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EID_UL_FITR',
    category: 'Islamic Holidays',
    quotaType: 'Event-Based',
    maximumQuota: 3,
    status: 'Active',
    displayOrder: 7,
    createdDate: '2024-07-01',
  },
];

const employee: Employee = {
  employeeId: 'EMP-101',
  employeeName: 'Muhammad Tariq',
  designation: 'Flock Supervisor',
  farm: 'FARM-01',
  joiningDate: '2023-03-15',
  employeeStatus: 'Active',
  createdDate: '2023-03-15',
};

const financialYears: FinancialYear[] = [
  { id: 'FY-2026-27', yearName: 'FY 2026–27', startDate: '2026-07-01', endDate: '2027-06-30', status: 'Current', createdBy: 'PM', createdDate: '2026-07-01' },
  { id: 'FY-2025-26', yearName: 'FY 2025–26', startDate: '2025-07-01', endDate: '2026-06-30', status: 'Closed', createdBy: 'PM', createdDate: '2025-07-01' },
  { id: 'FY-2024-25', yearName: 'FY 2024–25', startDate: '2024-07-01', endDate: '2025-06-30', status: 'Closed', createdBy: 'PM', createdDate: '2024-07-01' },
];

const gazettedEvents: GazettedHolidayEvent[] = [
  {
    eventId: 'FY-2026-27_LT-GZ-14AUG',
    leaveTypeId: 'LT-GZ-14AUG',
    eventName: '14 August',
    year: 2026,
    eventDate: '2026-08-14',
    category: 'Gazetted Leaves',
    status: 'Active',
    financialYearId: 'FY-2026-27',
    createdDate: '2026-07-01',
  },
];

const islamicEvents: IslamicHolidayEvent[] = [
  {
    eventId: 'FY-2026-27_EID_UL_FITR',
    financialYearId: 'FY-2026-27',
    hijriYear: '1448 AH',
    holidayKey: 'EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    declaredDays: 3,
    eventDates: ['2027-03-10', '2027-03-11', '2027-03-12'],
    hijriDates: ['1-3 Shawwal'],
    startDate: '2027-03-10',
    endDate: '2027-03-12',
    status: 'Active',
    relatedLeaveTypeId: 'LT-ISL-EUF',
    createdDate: '2026-07-01',
  },
];

// 1. Test Financial Year date boundary detection
const fyJune30 = getFinancialYearFromStartDate('2026-06-30');
const fyJuly01 = getFinancialYearFromStartDate('2026-07-01');
assert(
  fyJune30?.display === '2025–2026' && fyJuly01?.display === '2026–2027',
  'FY boundary 30 June -> 2025–2026, 1 July -> 2026–2027',
  `Got ${fyJune30?.display} / ${fyJuly01?.display}`
);

// 2. Multi-FY Ledger with Carry Forward, Post-CF Reset Zeros, Encashment, Extension, Early Closure, MO, GL, Islamic, LWP
const quotas: EmployeeQuota[] = [
  // FY-2025-26 quotas (note remaining reset to 0 & isClosed: true after CF!)
  {
    id: 'EMP-101_FY-2025-26_LT-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 14,
    adjustments: 0,
    revisedQuota: 14,
    carryForward: 0,
    used: 7,
    encashed: 2,
    remaining: 0,
    isClosed: true,
    createdBy: 'PM',
    createdDate: '2025-07-01',
  },
  {
    id: 'EMP-101_FY-2025-26_LT-002',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2025-26',
    financialYearName: 'FY 2025–26',
    leaveTypeId: 'LT-002',
    leaveTypeName: 'Casual Leave',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 10,
    adjustments: 0,
    revisedQuota: 10,
    carryForward: 0,
    used: 3,
    remaining: 0,
    isClosed: true,
    createdBy: 'PM',
    createdDate: '2025-07-01',
  },
  // FY-2026-27 quotas (CF = 5 from 2025-26, New Quota = 14 -> Combined Opening = 19)
  {
    id: 'EMP-101_FY-2026-27_LT-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026–27',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 14,
    adjustments: 0,
    revisedQuota: 14,
    carryForward: 5,
    used: 6,
    remaining: 13,
    createdBy: 'PM',
    createdDate: '2026-07-01',
  },
  {
    id: 'EMP-101_FY-2026-27_LT-003',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2026-27',
    financialYearName: 'FY 2026–27',
    leaveTypeId: 'LT-003',
    leaveTypeName: 'Sick Leave',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    originalQuota: 8,
    adjustments: 0,
    revisedQuota: 8,
    carryForward: 0,
    used: 2,
    remaining: 6,
    createdBy: 'PM',
    createdDate: '2026-07-01',
  },
];

const quotaSetups: EmployeeQuotaSetup[] = [
  {
    id: 'EMP-101_FY-2025-26',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2025-26',
    isCompleted: true,
    status: 'Completed',
    basicQuotas: { 'LT-001': 14, 'LT-002': 10, 'LT-003': 8 },
    monthlyOffMonths: [],
    gazettedHolidayIds: [],
    islamicHolidays: {},
    totalEntitlementDays: 32,
    createdBy: 'PM',
    createdDate: '2025-07-01',
    lastUpdated: '2025-07-01',
  },
  {
    id: 'EMP-101_FY-2026-27',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    financialYearId: 'FY-2026-27',
    isCompleted: true,
    status: 'Completed',
    basicQuotas: { 'LT-001': 14, 'LT-002': 10, 'LT-003': 8 },
    monthlyOffMonths: [],
    gazettedHolidayIds: [],
    islamicHolidays: {},
    totalEntitlementDays: 32,
    createdBy: 'PM',
    createdDate: '2026-07-01',
    lastUpdated: '2026-07-01',
  },
];

const carryForwardRecords: CarryForwardRecord[] = [
  {
    id: 'EMP-101_FY-2025-26_FY-2026-27_LT-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    previousFinancialYearId: 'FY-2025-26',
    newFinancialYearId: 'FY-2026-27',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    closingBalance: 5,
    carryForwardAllowed: true,
    maximumCarryForward: 10,
    eligibleCarryForward: 5,
    actualCarryForward: 5,
    nonCarriedExpired: 0,
    processingDate: '2026-07-01',
    processedBy: 'PM',
    status: 'Completed',
  },
];

const encashmentRecords: LeaveEncashmentRecord[] = [
  {
    id: 'EMP-101_FY-2025-26',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    leaveTypeId: 'LT-001',
    leaveTypeName: 'Annual Leave',
    financialYearId: 'FY-2025-26',
    encashedDays: 2,
    status: 'Encashed',
    encashedDate: '2026-06-29',
    encashedBy: 'PM',
  },
];

const leaveRecords: LeaveRecord[] = [
  // FY 2025–2026 cross-boundary leave starting 28 June 2026 (must go into 2025–2026, NOT 2026–2027!)
  {
    leaveId: 'LV-2025-002',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    leaveStartDate: '2026-06-28',
    leaveEndDate: '2026-07-02',
    expectedReturnDate: '2026-07-03',
    totalLeaveDays: 5,
    selectedLeaveTypes: [
      { leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 3 },
      { leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 2 },
    ],
    status: 'Returned',
    createdBy: 'PM',
    createdDate: '2026-06-25T09:00:00Z',
  },
  // Earlier FY 2025–2026 leave (intentionally placed later in array to test chronological sorting!)
  {
    leaveId: 'LV-2025-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    leaveStartDate: '2025-09-10',
    leaveEndDate: '2025-09-14',
    expectedReturnDate: '2025-09-15',
    totalLeaveDays: 5,
    selectedLeaveTypes: [
      { leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 4 },
      { leaveTypeId: 'LT-002', leaveTypeName: 'Casual Leave', days: 1 },
    ],
    status: 'Returned',
    createdBy: 'PM',
    createdDate: '2025-09-09T09:00:00Z',
  },
  // FY 2026–2027 Txn 2 (added out-of-order to test sorting)
  {
    leaveId: 'LV-2026-002',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    leaveStartDate: '2027-03-10',
    leaveEndDate: '2027-03-14',
    expectedReturnDate: '2027-03-15',
    totalLeaveDays: 5,
    selectedLeaveTypes: [
      { leaveTypeId: 'LT-003', leaveTypeName: 'Sick Leave', days: 2 },
      {
        leaveTypeId: 'LT-ISL-EUF',
        leaveTypeName: 'Eid-ul-Fitr (1448 AH)',
        days: 3,
        category: 'Islamic Holidays',
        eventName: 'Eid-ul-Fitr',
        eventId: 'FY-2026-27_EID_UL_FITR',
        hijriYear: '1448 AH',
        holidayKey: 'EID_UL_FITR',
        financialYearId: 'FY-2026-27',
      },
    ],
    status: 'Scheduled',
    createdBy: 'PM',
    createdDate: '2027-03-01T10:00:00Z',
  },
  // FY 2026–2027 Txn 1 (with MO, GL, AL, LWP + Extension + Partial Closure restoration)
  {
    leaveId: 'LV-2026-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    leaveStartDate: '2026-08-12',
    leaveEndDate: '2026-08-21',
    expectedReturnDate: '2026-08-22',
    totalLeaveDays: 10,
    selectedLeaveTypes: [
      { leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 5 },
      { leaveTypeId: 'LT-005', leaveTypeName: 'Leave Without Pay', days: 2 },
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Jul 2026 Off',
        days: 1,
        category: 'Monthly Off Leaves',
        consumedEntitlements: ['2026-07'],
      },
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Aug 2026 Off',
        days: 1,
        category: 'Monthly Off Leaves',
        consumedEntitlements: ['2026-08'],
      },
      {
        leaveTypeId: 'LT-GZ-14AUG',
        leaveTypeName: '14 August',
        days: 1,
        category: 'Gazetted Leaves',
        consumedEntitlements: ['FY-2026-27_LT-GZ-14AUG'],
      },
    ],
    status: 'Returned',
    createdBy: 'PM',
    createdDate: '2026-08-10T08:00:00Z',
  },
  // Cancelled leave (MUST BE EXCLUDED)
  {
    leaveId: 'LV-2026-CANCELLED',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    farmId: 'FARM-01',
    designation: 'Flock Supervisor',
    leaveStartDate: '2026-10-01',
    leaveEndDate: '2026-10-05',
    expectedReturnDate: '2026-10-06',
    totalLeaveDays: 5,
    selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 5 }],
    status: 'Cancelled' as any,
    createdBy: 'PM',
    createdDate: '2026-09-25T08:00:00Z',
  },
];

// Extension adds 2 AL days (moves End Date to 2026-08-23), Closure restores 1 AL day (LIFO from extension!) -> net AL = 6
const extensions: LeaveExtension[] = [
  {
    extensionId: 'LV-2026-001_EXT1',
    leaveId: 'LV-2026-001',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    extensionStartDate: '2026-08-22',
    extensionLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 2 }],
    extensionDays: 2,
    totalExtensionDays: 2,
    previousExpectedReturnDate: '2026-08-22',
    newExpectedReturnDate: '2026-08-24',
    createdBy: 'PM',
    createdDate: '2026-08-20',
  },
];

const closures: LeaveClosure[] = [
  {
    returnId: 'RET-2026-001',
    leaveId: 'LV-2026-001',
    employeeId: 'EMP-101',
    leaveStartDate: '2026-08-12',
    expectedReturnDate: '2026-08-24',
    actualReturnDate: '2026-08-23',
    returnStatus: 'Early',
    overdueDays: 0,
    unusedDaysRestored: 1,
    closedBy: 'PM',
    closureDate: '2026-08-23',
  },
];

// Duplicate transaction inside LeavesTransactions with Cancelled status for another deleted leave LV-2024-DEL
const leavesTransactions = [
  {
    leaveId: 'LV-2024-DEL',
    employeeId: 'EMP-101',
    employeeName: 'Muhammad Tariq',
    leaveStartDate: '2024-09-01',
    leaveEndDate: '2024-09-02',
    totalLeaveDays: 2,
    leaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 2 }],
    status: 'Cancelled',
  },
];

const raw: LeaveCardRawData = {
  employee,
  leaveRecords,
  leavesTransactions,
  leaveTransactions: [],
  extensions,
  closures,
  quotas,
  quotaSetups,
  carryForwardRecords,
  quotaAdjustments: [],
  encashmentRecords,
  leaveTypes,
  financialYears,
  gazettedEvents,
  islamicEvents,
};

const model = buildEmployeeLeaveCardModel(raw);

// Assertions on Employee Information
assert(model.employeeInfo.employeeId === 'EMP-101', 'Employee ID preserved');
assert(model.employeeInfo.employeeName === 'Muhammad Tariq', 'Employee Name preserved');
assert(model.employeeInfo.designation === 'Flock Supervisor', 'Designation preserved');
assert(model.employeeInfo.joiningDateDisplay === '15/03/2023', 'Joining Date formatted DD/MM/YYYY');

// Assertions on Dynamic FY sections (2024–2025 has only a Cancelled txn, so MUST NOT render!)
assert(
  model.sections.length === 2,
  'Only Financial Years with >= 1 valid transaction generate sections (cancelled excluded)',
  `Got ${model.sections.length} sections`
);
assert(
  model.sections[0].financialYearDisplay === '2026–2027' &&
    model.sections[1].financialYearDisplay === '2025–2026',
  'Financial Year sections ordered Newest FY first'
);

// FY 2026–2027 assertions
const sec26 = model.sections[0];
assert(
  sec26.transactions.length === 2 &&
    sec26.transactions[0].leaveId === 'LV-2026-001' &&
    sec26.transactions[1].leaveId === 'LV-2026-002',
  'Transactions inside FY sorted chronologically (oldest Start Date first)'
);
assert(
  sec26.transactions[0].endDateDisplay === '23/08/2026',
  'Extended leave End Date derived from extension newExpectedReturnDate minus 1 day',
  `Got ${sec26.transactions[0].endDateDisplay}`
);
assert(
  sec26.transactions[0].al?.assigned === 6 && sec26.transactions[0].al?.remaining === 13,
  'AL txn 1 reconciles base (5) + ext (2) - restored (1) = 6 assigned, Remaining = 19 - 6 = 13',
  `Got assigned=${sec26.transactions[0].al?.assigned}, remaining=${sec26.transactions[0].al?.remaining}`
);
assert(
  sec26.transactions[0].lwp === 2,
  'LWP displays assigned quantity (2)'
);
assert(
  JSON.stringify(sec26.transactions[0].mo) === JSON.stringify(['JUL 2026', 'AUG 2026']),
  'MO lines formatted strictly MMM YYYY on separate lines',
  `Got ${JSON.stringify(sec26.transactions[0].mo)}`
);
assert(
  JSON.stringify(sec26.transactions[0].gl) === JSON.stringify(['14 AUG 2026']),
  'GL lines display actual leave date + English year',
  `Got ${JSON.stringify(sec26.transactions[0].gl)}`
);
assert(
  JSON.stringify(sec26.transactions[1].islamicHolidays) === JSON.stringify(['Eid-ul-Fitr (1-3 Shawwal 1448 AH)']),
  'Islamic Holiday displays Holiday Name + DB Hijri date & year',
  `Got ${JSON.stringify(sec26.transactions[1].islamicHolidays)}`
);

const sum26AL = sec26.summary.find((s) => s.key === 'AL')!;
const sum26SL = sec26.summary.find((s) => s.key === 'SL')!;
const sum26LWP = sec26.summary.find((s) => s.key === 'LWP')!;
assert(
  sum26AL.openingBalance === 19 && sum26AL.totalAssigned === 6 && sum26AL.closingBalance === 13,
  'FY 2026–2027 AL Opening combines CF (5) + Quota (14) = 19, Assigned 6, Closing 13'
);
assert(
  sum26SL.openingBalance === 8 && sum26SL.totalAssigned === 2 && sum26SL.closingBalance === 6,
  'FY 2026–2027 SL Opening 8, Assigned 2, Closing 6'
);
assert(
  sum26LWP.openingBalanceDisplay === '—' && sum26LWP.totalAssigned === 2 && sum26LWP.closingBalanceDisplay === '—',
  'FY 2026–2027 LWP Opening & Closing are "—", Total Assigned = 2'
);
assert(sec26.summary.length === 4, 'FY Summary excludes MO, GL, and Islamic Holidays');

// FY 2025–2026 assertions (Historical ledger, post-CF reset immunity, cross-year Start Date bucketing)
const sec25 = model.sections[1];
assert(
  sec25.transactions.length === 2 &&
    sec25.transactions[0].leaveId === 'LV-2025-001' &&
    sec25.transactions[1].leaveId === 'LV-2025-002',
  'Cross-year leave starting 28 June 2026 bucketed into 2025–2026 chronologically after Sep 2025'
);
assert(
  sec25.transactions[0].al?.assigned === 4 &&
    sec25.transactions[0].al?.remaining === 10 &&
    sec25.transactions[1].al?.assigned === 3 &&
    sec25.transactions[1].al?.remaining === 7,
  'FY 2025–2026 AL steps down chronologically: 14 -> 10 -> 7',
  `Got rem1=${sec25.transactions[0].al?.remaining}, rem2=${sec25.transactions[1].al?.remaining}`
);
const sum25AL = sec25.summary.find((s) => s.key === 'AL')!;
const sum25CL = sec25.summary.find((s) => s.key === 'CL')!;
assert(
  sum25AL.openingBalance === 14 && sum25AL.totalAssigned === 7 && sum25AL.closingBalance === 5,
  'FY 2025–2026 AL Closing Balance = 14 - 7 - 2 (encashed) = 5 (immune to source CF remaining=0 reset!)',
  `Got closing=${sum25AL.closingBalance}`
);
assert(
  sum25AL.closingBalance === sum26AL.openingBalance! - 14,
  'FY 2025–2026 AL Closing Balance (5) reconciles with Carry Forward into FY 2026–2027'
);
assert(
  sum25CL.openingBalance === 10 && sum25CL.totalAssigned === 3 && sum25CL.closingBalance === 7,
  'FY 2025–2026 CL Closing Balance = 7 (not overwritten by post-CF reset 0)'
);

// 3. Zero-transactions empty state test
const emptyModel = buildEmployeeLeaveCardModel({
  ...raw,
  leaveRecords: [],
  leavesTransactions: [],
  leaveTransactions: [],
});
assert(
  emptyModel.sections.length === 0 && emptyModel.employeeInfo.employeeId === 'EMP-101',
  'Zero transactions produces empty sections with populated Employee Info'
);

// 4. Excel Workbook verification
assert(
  buildLeaveCardFilename('EMP-101') === 'Leave_Card_EMP-101.xlsx',
  'Excel filename follows Leave_Card_<EmployeeID>.xlsx'
);
const wb = buildLeaveCardWorkbook(model);
const ws = wb.Sheets['Leave Card'];
const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1 });
const flattenedText = aoa.flat().map((v) => String(v ?? '')).join(' | ');

assert(
  flattenedText.includes('Leave Card') &&
    flattenedText.includes('EMP-101') &&
    flattenedText.includes('Muhammad Tariq') &&
    flattenedText.includes('Financial Year: 2026–2027') &&
    flattenedText.includes('Financial Year: 2025–2026') &&
    flattenedText.includes('JUL 2026\nAUG 2026') &&
    flattenedText.includes('14 AUG 2026') &&
    flattenedText.includes('Eid-ul-Fitr (1-3 Shawwal 1448 AH)'),
  'Excel workbook replicates Employee Info, FY sections newest-first, multiline MO/GL/Islamic cells'
);

const headerRows = aoa.filter(
  (row) => row[0] === 'Start Date' && row[1] === 'End Date' && row[8] === 'Islamic Holidays'
);
assert(headerRows.length === 2, 'Excel repeats 9-column table headers for every Financial Year section');

const numericLwpCell = aoa.find((row) => row[0] === '12/08/2026')?.[5];
assert(typeof numericLwpCell === 'number' && numericLwpCell === 2, 'Excel stores LWP as numeric cell value');

const summaryRow26AL = aoa.find(
  (row, idx) =>
    row[0] === 'Annual Leave (AL)' &&
    idx < aoa.findIndex((r) => String(r[0] || '').includes('2025–2026'))
);
assert(
  Boolean(
    summaryRow26AL &&
      typeof summaryRow26AL[1] === 'number' &&
      summaryRow26AL[1] === 19 &&
      typeof summaryRow26AL[2] === 'number' &&
      summaryRow26AL[2] === 6 &&
      typeof summaryRow26AL[3] === 'number' &&
      summaryRow26AL[3] === 13
  ),
  'Excel FY Summary stores Opening, Total Assigned, and Closing as numeric cell values'
);

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
