import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import {
  buildEmployeeLeaveCardModel,
  getFinancialYearFromStartDate,
  LeaveCardRawData,
} from '../src/utils/leaveCardUtils';
import { buildLeaveCardFilename, buildLeaveCardWorkbook } from '../src/utils/leaveCardExcel';
import { buildLeaveCardPdfDocument, buildLeaveCardPdfFilename } from '../src/utils/leaveCardPdf';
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
  sec26.transactions[0].al.isAssigned === true &&
    sec26.transactions[0].al.opening === 19 &&
    sec26.transactions[0].al.assigned === 6 &&
    sec26.transactions[0].al.closing === 13,
  'Case A (AL txn 1): Opening=19, Assigned=5+2-1=6, Closing=13',
  `Got ${JSON.stringify(sec26.transactions[0].al)}`
);
assert(
  sec26.transactions[0].cl.isAssigned === false &&
    sec26.transactions[0].cl.opening === null &&
    sec26.transactions[0].cl.assigned === null &&
    sec26.transactions[0].cl.closing === 10,
  'Case B (CL txn 1 not assigned): Opening=null, Assigned=null, Closing=10 (historical balance)',
  `Got ${JSON.stringify(sec26.transactions[0].cl)}`
);
assert(
  sec26.transactions[0].sl.isAssigned === false &&
    sec26.transactions[0].sl.opening === null &&
    sec26.transactions[0].sl.assigned === null &&
    sec26.transactions[0].sl.closing === 8,
  'Case B (SL txn 1 not assigned): Opening=null, Assigned=null, Closing=8 (historical balance)',
  `Got ${JSON.stringify(sec26.transactions[0].sl)}`
);
assert(
  sec26.transactions[1].al.isAssigned === false &&
    sec26.transactions[1].al.opening === null &&
    sec26.transactions[1].al.assigned === null &&
    sec26.transactions[1].al.closing === 13,
  'Case B (AL txn 2 not assigned): Opening=null, Assigned=null, Closing stays 13 immediately after txn 1',
  `Got ${JSON.stringify(sec26.transactions[1].al)}`
);
assert(
  sec26.transactions[1].sl.isAssigned === true &&
    sec26.transactions[1].sl.opening === 8 &&
    sec26.transactions[1].sl.assigned === 2 &&
    sec26.transactions[1].sl.closing === 6,
  'Case A (SL txn 2 assigned): Opening=8, Assigned=2, Closing=6',
  `Got ${JSON.stringify(sec26.transactions[1].sl)}`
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
  sec25.transactions[0].al.isAssigned === true &&
    sec25.transactions[0].al.opening === 14 &&
    sec25.transactions[0].al.assigned === 4 &&
    sec25.transactions[0].al.closing === 10 &&
    sec25.transactions[1].al.isAssigned === true &&
    sec25.transactions[1].al.opening === 10 &&
    sec25.transactions[1].al.assigned === 3 &&
    sec25.transactions[1].al.closing === 7,
  'FY 2025–2026 AL steps down chronologically: (14 - 4 -> 10) then (10 - 3 -> 7)',
  `Got txn1=${JSON.stringify(sec25.transactions[0].al)}, txn2=${JSON.stringify(sec25.transactions[1].al)}`
);
assert(
  sec25.transactions[0].cl.isAssigned === true &&
    sec25.transactions[0].cl.opening === 10 &&
    sec25.transactions[0].cl.assigned === 1 &&
    sec25.transactions[0].cl.closing === 9 &&
    sec25.transactions[1].cl.isAssigned === true &&
    sec25.transactions[1].cl.opening === 9 &&
    sec25.transactions[1].cl.assigned === 2 &&
    sec25.transactions[1].cl.closing === 7,
  'FY 2025–2026 CL steps down chronologically: (10 - 1 -> 9) then (9 - 2 -> 7)',
  `Got cl1=${JSON.stringify(sec25.transactions[0].cl)}, cl2=${JSON.stringify(sec25.transactions[1].cl)}`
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

// 2b. Unestablished historical balance test (no quotas/setup/stored balances -> must remain null, NOT invented!)
// Also test mid-year dated AL encashment before a Case B transaction
const unconfiguredModel = buildEmployeeLeaveCardModel({
  ...raw,
  quotas: [
    {
      id: 'EMP-101_FY-2024-25_LT-001',
      employeeId: 'EMP-101',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      designation: 'Flock Supervisor',
      financialYearId: 'FY-2024-25',
      financialYearName: 'FY 2024–25',
      leaveTypeId: 'LT-001',
      leaveTypeName: 'Annual Leave',
      category: 'Card Leaves',
      quotaType: 'Fixed Quota',
      originalQuota: 14,
      adjustments: 0,
      revisedQuota: 14,
      carryForward: 0,
      used: 0,
      encashed: 3,
      remaining: 11,
      createdBy: 'PM',
      createdDate: '2024-07-01',
    },
  ],
  quotaSetups: [],
  carryForwardRecords: [],
  encashmentRecords: [
    {
      id: 'ENC-2024-1',
      employeeId: 'EMP-101',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      leaveTypeId: 'LT-001',
      leaveTypeName: 'Annual Leave',
      financialYearId: 'FY-2024-25',
      encashedDays: 3,
      status: 'Encashed',
      encashedDate: '2025-01-15',
      encashedBy: 'PM',
    },
  ],
  leaveRecords: [
    {
      leaveId: 'LV-2024-UNCONF',
      employeeId: 'EMP-101',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      designation: 'Flock Supervisor',
      leaveStartDate: '2025-02-01',
      leaveEndDate: '2025-02-02',
      expectedReturnDate: '2025-02-03',
      totalLeaveDays: 2,
      selectedLeaveTypes: [
        { leaveTypeId: 'LT-003', leaveTypeName: 'Sick Leave', days: 2 },
      ],
      status: 'Returned',
      createdBy: 'PM',
      createdDate: '2025-01-25',
    },
  ],
  leavesTransactions: [],
  leaveTransactions: [],
  extensions: [],
  closures: [],
});

assert(
  unconfiguredModel.sections[0].transactions[0].al.isAssigned === false &&
    unconfiguredModel.sections[0].transactions[0].al.opening === null &&
    unconfiguredModel.sections[0].transactions[0].al.assigned === null &&
    unconfiguredModel.sections[0].transactions[0].al.closing === 11,
  'Case B AL reflects mid-year dated encashment (14 - 3 = 11) before transaction start date'
);
assert(
  unconfiguredModel.sections[0].transactions[0].sl.isAssigned === true &&
    unconfiguredModel.sections[0].transactions[0].sl.opening === null &&
    unconfiguredModel.sections[0].transactions[0].sl.assigned === 2 &&
    unconfiguredModel.sections[0].transactions[0].sl.closing === null &&
    unconfiguredModel.sections[0].transactions[0].cl.closing === null,
  'Unestablished historical balances remain null instead of being invented'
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

// 4. Styled ExcelJS .xlsx Workbook Verification (run inside async IIFE)
(async () => {
  assert(
    buildLeaveCardFilename('EMP-101') === 'Leave_Card_EMP-101.xlsx',
    'Excel filename follows Leave_Card_<EmployeeID>.xlsx'
  );

  const wb = buildLeaveCardWorkbook(model);
  const buffer = await wb.xlsx.writeBuffer();

  // Verify round-trip readability in BOTH ExcelJS and SheetJS (Microsoft Excel standard OOXML)
  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(buffer);
  const wsExcelJS = wbRead.getWorksheet('Leave Card')!;
  assert(Boolean(wsExcelJS), 'ExcelJS reloads exported .xlsx worksheet "Leave Card" cleanly');

  // Verify Red circular border PNG overlays exist for every AL/CL/SL Closing sub-cell (4 txns * 3 = 12)
  const images = wsExcelJS.getImages();
  assert(
    images.length === model.totalTransactions * 3,
    `Excel attaches Red circular border overlay to every AL/CL/SL Closing cell (${model.totalTransactions * 3})`,
    `Got ${images.length}`
  );

  // Verify green column header styling on Transaction Table Header Row (Row 6)
  const txnHeaderRow = wsExcelJS.getRow(6);
  const alHeaderCell = txnHeaderRow.getCell(3);
  assert(
    alHeaderCell.value === 'AL' &&
      (alHeaderCell.fill as ExcelJS.FillPattern)?.fgColor?.argb === 'FF15803D' &&
      alHeaderCell.font?.color?.argb === 'FFFFFFFF' &&
      alHeaderCell.font?.bold === true,
    'Excel applies green background and bold white font to column headers'
  );

  // Verify Txn 1 (Rows 7, 8, 9): Col 3 (AL = Case A), Col 4 (CL = Case B)
  const richTextToString = (val: any): string => {
    if (val && typeof val === 'object' && Array.isArray(val.richText)) {
      return val.richText.map((r: any) => r.text).join('');
    }
    return val === null || val === undefined ? '' : String(val);
  };

  // Case A (AL Col 3)
  const alOpenCell = wsExcelJS.getCell(7, 3);
  const alAssgnCell = wsExcelJS.getCell(8, 3);
  const alCloseCell = wsExcelJS.getCell(9, 3);
  const alOpenRich = (alOpenCell.value as ExcelJS.CellRichTextValue)?.richText || [];
  const alAssgnRich = (alAssgnCell.value as ExcelJS.CellRichTextValue)?.richText || [];
  const alCloseRich = (alCloseCell.value as ExcelJS.CellRichTextValue)?.richText || [];

  assert(
    richTextToString(alOpenCell.value) === 'Opening: 19' &&
      alOpenRich[1]?.font?.color?.argb === 'FF1D4ED8' &&
      richTextToString(alAssgnCell.value) === 'Assigned: 6' &&
      alAssgnRich[1]?.font?.color?.argb === 'FF15803D' &&
      (alAssgnRich[1]?.font?.size || 0) > (alOpenRich[1]?.font?.size || 0) &&
      richTextToString(alCloseCell.value) === 'Closing: 13' &&
      alCloseRich[1]?.font?.color?.argb === 'FFDC2626' &&
      alOpenCell.border?.bottom?.color?.argb === 'FF94A3B8' &&
      alAssgnCell.border?.bottom?.color?.argb === 'FF94A3B8',
    'Excel Case A (AL): Blue Opening: 19, separator, larger Green Assigned: 6, separator, Red Closing: 13'
  );

  // Case B (CL Col 4 on Txn 1 — no CL assigned!)
  const clOpenCell = wsExcelJS.getCell(7, 4);
  const clAssgnCell = wsExcelJS.getCell(8, 4);
  const clCloseCell = wsExcelJS.getCell(9, 4);
  assert(
    (clOpenCell.value === null || clOpenCell.value === undefined) &&
      (clAssgnCell.value === null || clAssgnCell.value === undefined) &&
      clOpenCell.border?.bottom?.style === 'thin' &&
      clAssgnCell.border?.bottom?.style === 'thin' &&
      richTextToString(clCloseCell.value) === 'Closing: 10',
    'Excel Case B (CL): Opening & Assigned strictly empty (null), both separator lines visible, Closing: 10 shown'
  );

  // Also parse with SheetJS to verify standard spreadsheet content, 9 headers, numeric LWP & Summary values
  const xlsxWb = XLSX.read(Buffer.from(buffer), { type: 'buffer' });
  const xlsxWs = xlsxWb.Sheets['Leave Card'];
  const aoa = XLSX.utils.sheet_to_json<any[]>(xlsxWs, { header: 1 });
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
    'SheetJS reads Excel workbook Employee Info, FY sections newest-first, multiline MO/GL/Islamic cells cleanly'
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

  // 5. Professional PDF Export Verification (comparing completeness & accuracy against model & Excel)
  assert(
    buildLeaveCardPdfFilename('EMP-101') === 'Leave_Card_EMP-101.pdf',
    'PDF filename follows Leave_Card_<EmployeeID>.pdf'
  );

  // Verify LeaveCardPage UI switched from Download Excel to Download PDF
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const leaveCardPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/leave/LeaveCardPage.tsx'),
    'utf8'
  );
  assert(
    leaveCardPageSrc.includes('Download PDF') &&
      leaveCardPageSrc.includes('exportLeaveCardToPdf') &&
      !leaveCardPageSrc.includes('Download Excel') &&
      !leaveCardPageSrc.includes('exportLeaveCardToExcel'),
    'LeaveCardPage replaces Download Excel button & handler with Download PDF'
  );

  // Build uncompressed PDF for exact stream text verification + normal compressed PDF for byte output
  const pdfDoc = buildLeaveCardPdfDocument(model);
  const pdfBytes = new Uint8Array(pdfDoc.output('arraybuffer'));
  const pdfMagic = String.fromCharCode(...pdfBytes.slice(0, 5));
  assert(pdfMagic === '%PDF-', 'Generated PDF starts with valid %PDF- binary header');
  assert(pdfBytes.length > 2000, `Generated PDF has valid content size (${pdfBytes.length} bytes)`);

  // Inspect PDF page objects & content streams (decompressing FlateDecode or inspecting uncompressed streams)
  const zlib = await import('zlib');
  const rawPdfLatin1 = Buffer.from(pdfBytes).toString('latin1');
  const extractPdfStreamText = (pdfStr: string): string => {
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    const chunks: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = streamRegex.exec(pdfStr)) !== null) {
      const buf = Buffer.from(match[1], 'latin1');
      let rawStream = match[1];
      try {
        rawStream = zlib.inflateSync(buf).toString('latin1');
      } catch {
        // Keep raw uncompressed stream if not zlib-compressed
      }
      const unescaped = rawStream
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
        .replace(/\x96/g, '–')
        .replace(/\x97/g, '—');
      chunks.push(unescaped);
    }
    return chunks.join('\n');
  };

  const normalizedPdfText = extractPdfStreamText(rawPdfLatin1);
  const modelPages = pdfDoc.getNumberOfPages();

  assert(
    normalizedPdfText.includes('Employee Leave Card') &&
      normalizedPdfText.includes('EMP-101') &&
      normalizedPdfText.includes('Muhammad Tariq') &&
      normalizedPdfText.includes('Flock Supervisor') &&
      normalizedPdfText.includes('15/03/2023'),
    'PDF includes complete Employee Information (ID, Name, Designation, Joining Date)'
  );

  assert(
    normalizedPdfText.includes('Financial Year: 2026–2027') &&
      normalizedPdfText.includes('Financial Year: 2025–2026') &&
      normalizedPdfText.includes('Financial Year Summary (2026–2027)') &&
      normalizedPdfText.includes('Financial Year Summary (2025–2026)'),
    'PDF includes all Financial Year banners and Financial Year Summary headings'
  );

  assert(
    normalizedPdfText.includes('Start Date') &&
      normalizedPdfText.includes('End Date') &&
      normalizedPdfText.includes('AL') &&
      normalizedPdfText.includes('CL') &&
      normalizedPdfText.includes('SL') &&
      normalizedPdfText.includes('LWP') &&
      normalizedPdfText.includes('MO') &&
      normalizedPdfText.includes('GL') &&
      normalizedPdfText.includes('Islamic Holidays'),
    'PDF includes all 9 transaction table column headers'
  );

  assert(
    normalizedPdfText.includes('12/08/2026') &&
      normalizedPdfText.includes('23/08/2026') &&
      normalizedPdfText.includes('JUL 2026') &&
      normalizedPdfText.includes('AUG 2026') &&
      normalizedPdfText.includes('14 AUG 2026') &&
      normalizedPdfText.includes('Eid-ul-Fitr (1-3 Shawwal 1448 AH)') &&
      normalizedPdfText.includes('Annual Leave (AL)') &&
      normalizedPdfText.includes('Casual Leave (CL)') &&
      normalizedPdfText.includes('Sick Leave (SL)') &&
      normalizedPdfText.includes('Leave Without Pay (LWP)') &&
      normalizedPdfText.includes('AL Closing Balance reflects 2 encashed days'),
    'PDF preserves all transaction dates, MO, GL, Islamic Holidays, FY Summary labels, and encashment note'
  );

  assert(
    modelPages === 2 &&
      normalizedPdfText.includes('Page 1 of 2') &&
      normalizedPdfText.includes('Page 2 of 2'),
    `PDF includes accurate Page X of Y numbering across ${modelPages} pages`
  );

  // Empty-state PDF test
  const emptyPdfDoc = buildLeaveCardPdfDocument(emptyModel);
  const emptyPdfStream = extractPdfStreamText(
    Buffer.from(emptyPdfDoc.output('arraybuffer')).toString('latin1')
  );
  assert(
    emptyPdfStream.includes('No Leave Transactions Found for This Employee.'),
    'PDF handles zero-transaction employee cleanly'
  );

  // Multi-page pagination test (25 transactions in one FY to trigger multiple pages & repeated headers)
  const manyLeaveRecords: LeaveRecord[] = Array.from({ length: 25 }, (_, i) => {
    const day = String((i % 20) + 1).padStart(2, '0');
    const month = String(((Math.floor(i / 2) % 10) + 7) > 12 ? ((Math.floor(i / 2) % 10) - 5) : (Math.floor(i / 2) % 10) + 7).padStart(2, '0');
    const year = Number(month) >= 7 ? '2026' : '2027';
    return {
      leaveId: `LV-PAGE-${i + 1}`,
      employeeId: 'EMP-101',
      employeeName: 'Muhammad Tariq',
      farmId: 'FARM-01',
      designation: 'Flock Supervisor',
      leaveStartDate: `${year}-${month}-${day}`,
      leaveEndDate: `${year}-${month}-${day}`,
      expectedReturnDate: `${year}-${month}-${day}`,
      totalLeaveDays: 1,
      selectedLeaveTypes: [{ leaveTypeId: 'LT-001', leaveTypeName: 'Annual Leave', days: 1 }],
      status: 'Returned',
      createdBy: 'PM',
      createdDate: `${year}-${month}-${day}T08:00:00Z`,
    };
  });
  const multiPageModel = buildEmployeeLeaveCardModel({
    ...raw,
    leaveRecords: manyLeaveRecords,
    leavesTransactions: [],
    extensions: [],
    closures: [],
  });
  const multiPdfDoc = buildLeaveCardPdfDocument(multiPageModel);
  const totalPdfPages = multiPdfDoc.getNumberOfPages();
  assert(
    totalPdfPages >= 3,
    `Long transaction table paginates cleanly across multiple pages (got ${totalPdfPages} pages)`
  );
  const multiPdfText = extractPdfStreamText(
    Buffer.from(multiPdfDoc.output('arraybuffer')).toString('latin1')
  );
  const repeatedHeaderMatches = multiPdfText.match(/\(Islamic Holidays\) Tj/g) || [];
  assert(
    repeatedHeaderMatches.length >= totalPdfPages - 1,
    `PDF repeats transaction table headers across paginated transaction pages (${repeatedHeaderMatches.length} across ${totalPdfPages} total pages)`
  );
  assert(
    multiPdfText.includes(`Page 1 of ${totalPdfPages}`) &&
      multiPdfText.includes(`Page ${totalPdfPages} of ${totalPdfPages}`) &&
      multiPdfText.includes('Financial Year Summary (2026–2027)'),
    'Multi-page PDF renders accurate Page X of Y numbering and keeps Financial Year Summary intact'
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
})();
