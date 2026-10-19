import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  getCurrentMonthYearToken,
  formatMonthYearDisplay,
  parseMonthYearToken,
  getMonthDateBoundaries,
  getLeavePeriodBoundaries,
  isLeaveOverlappingMonthRange,
} from '../src/utils/dateUtils';
import { LeaveRecord } from '../src/types';

console.log('--- Running Month-Based Leave Transactions Filter Test Suite ---');

// =========================================================================
// TEST 1: Default Month & Year Format
// =========================================================================
console.log('[Test 1] Current calendar month & year default selection and "MMM YYYY" display format');
const currentToken = getCurrentMonthYearToken();
assert.match(currentToken, /^\d{4}-\d{2}$/, 'Current token should be in YYYY-MM format');

const displayCurrent = formatMonthYearDisplay(currentToken);
assert.match(displayCurrent, /^[A-Z][a-z]{2}\s\d{4}$/, 'Display should be in MMM YYYY format (e.g. Oct 2026)');

assert.strictEqual(formatMonthYearDisplay('2026-10'), 'Oct 2026');
assert.strictEqual(formatMonthYearDisplay('2026-09'), 'Sep 2026');
assert.strictEqual(formatMonthYearDisplay('2026-11'), 'Nov 2026');
assert.strictEqual(formatMonthYearDisplay('2027-01'), 'Jan 2027');

console.log('✓ Test 1 Passed: Default current month format correctly resolves and displays "MMM YYYY".');

// =========================================================================
// TEST 2: Scenario A - Leave spans two months (Sep into Oct)
// =========================================================================
console.log('[Test 2] Scenario A: Leave period starting in September and extending into October');
const txnScenarioA: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-001',
  leaveStartDate: '2026-09-27',
  expectedReturnDate: '2026-10-03',
  totalLeaveDays: 6,
};

const overlapsScenarioA = isLeaveOverlappingMonthRange(
  txnScenarioA as LeaveRecord,
  '2026-10',
  '2026-10'
);
assert.strictEqual(
  overlapsScenarioA,
  true,
  'Scenario A: 27 Sep - 3 Oct must overlap Oct 2026 because Oct 1 and Oct 2 are leave days'
);
console.log('✓ Test 2 Passed: Scenario A correctly displays transaction overlapping October.');

// =========================================================================
// TEST 3: Scenario B - Leave occurs entirely within selected month
// =========================================================================
console.log('[Test 3] Scenario B: Leave occurring entirely within October');
const txnScenarioB: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-002',
  leaveStartDate: '2026-10-10',
  expectedReturnDate: '2026-10-15',
  totalLeaveDays: 5,
};

const overlapsScenarioB = isLeaveOverlappingMonthRange(
  txnScenarioB as LeaveRecord,
  '2026-10',
  '2026-10'
);
assert.strictEqual(
  overlapsScenarioB,
  true,
  'Scenario B: 10 Oct - 15 Oct must overlap Oct 2026'
);
console.log('✓ Test 3 Passed: Scenario B correctly displays transaction within October.');

// =========================================================================
// TEST 4: Scenario C - Leave ends before selected month
// =========================================================================
console.log('[Test 4] Scenario C: Leave ending before October');
const txnScenarioC: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-003',
  leaveStartDate: '2026-09-20',
  expectedReturnDate: '2026-09-25',
  totalLeaveDays: 5,
};

const overlapsScenarioC = isLeaveOverlappingMonthRange(
  txnScenarioC as LeaveRecord,
  '2026-10',
  '2026-10'
);
assert.strictEqual(
  overlapsScenarioC,
  false,
  'Scenario C: 20 Sep - 25 Sep must NOT overlap Oct 2026'
);
console.log('✓ Test 4 Passed: Scenario C correctly excludes transaction ending before October.');

// =========================================================================
// TEST 5: Scenario D - Leave starts in selected month and extends into next
// =========================================================================
console.log('[Test 5] Scenario D: Leave starting in October and extending into November');
const txnScenarioD: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-004',
  leaveStartDate: '2026-10-29',
  expectedReturnDate: '2026-11-05',
  totalLeaveDays: 7,
};

const overlapsScenarioD = isLeaveOverlappingMonthRange(
  txnScenarioD as LeaveRecord,
  '2026-10',
  '2026-10'
);
assert.strictEqual(
  overlapsScenarioD,
  true,
  'Scenario D: 29 Oct - 5 Nov must overlap Oct 2026 because Oct 29, 30, 31 are leave days'
);
console.log('✓ Test 5 Passed: Scenario D correctly displays transaction extending into November.');

// =========================================================================
// TEST 6: Scenario 5 - Expected Return Date on 1st day of October
// =========================================================================
console.log('[Test 6] Expected Return Date is 1 Oct (duty day, not counted as leave day)');
const txnReturnOnOct1: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-005',
  leaveStartDate: '2026-09-25',
  expectedReturnDate: '2026-10-01',
  totalLeaveDays: 6,
};

const overlapsOct1Return = isLeaveOverlappingMonthRange(
  txnReturnOnOct1 as LeaveRecord,
  '2026-10',
  '2026-10'
);
assert.strictEqual(
  overlapsOct1Return,
  false,
  'Expected Return Date of 1 Oct means last leave day was 30 Sep, so 0 days in Oct'
);
console.log('✓ Test 6 Passed: Expected Return Date on 1 Oct correctly treated as duty day, excluding Oct.');

// =========================================================================
// TEST 7: Scenario 6 - Multi-Month Range (e.g. Sep 2026 to Nov 2026)
// =========================================================================
console.log('[Test 7] Multi-month range filtering (Sep 2026 through Nov 2026)');
// Leave in Sep
assert.strictEqual(
  isLeaveOverlappingMonthRange(txnScenarioC as LeaveRecord, '2026-09', '2026-11'),
  true,
  'Sep leave must be included in Sep-Nov range'
);
// Leave in Oct
assert.strictEqual(
  isLeaveOverlappingMonthRange(txnScenarioB as LeaveRecord, '2026-09', '2026-11'),
  true,
  'Oct leave must be included in Sep-Nov range'
);
// Leave spanning into Nov
assert.strictEqual(
  isLeaveOverlappingMonthRange(txnScenarioD as LeaveRecord, '2026-09', '2026-11'),
  true,
  'Oct-Nov leave must be included in Sep-Nov range'
);
// Leave in Dec (outside range)
const txnDec: Partial<LeaveRecord> = {
  leaveId: 'LV-TEST-DEC',
  leaveStartDate: '2026-12-05',
  expectedReturnDate: '2026-12-10',
  totalLeaveDays: 5,
};
assert.strictEqual(
  isLeaveOverlappingMonthRange(txnDec as LeaveRecord, '2026-09', '2026-11'),
  false,
  'Dec leave must NOT be included in Sep-Nov range'
);
console.log('✓ Test 7 Passed: Multi-month range correctly includes all overlapping periods.');

// =========================================================================
// TEST 8: Invalid Range Protection (Month From > Month To)
// =========================================================================
console.log('[Test 8] Invalid range protection (Month From > Month To)');
assert.strictEqual(
  isLeaveOverlappingMonthRange(txnScenarioB as LeaveRecord, '2026-11', '2026-10'),
  false,
  'When Month From is after Month To, overlap must return false'
);
console.log('✓ Test 8 Passed: Invalid month range (From > To) properly rejected.');

// =========================================================================
// TEST 9: Verification of Component Source Files
// =========================================================================
console.log('[Test 9] Component file verification (renamed labels, controls, MonthYearPicker)');
const tableFilePath = path.resolve(process.cwd(), 'src/components/leave/LeavesTransactionsTable.tsx');
const tableContent = fs.readFileSync(tableFilePath, 'utf8');

assert(tableContent.includes('Month From'), 'LeavesTransactionsTable must label filter as "Month From"');
assert(tableContent.includes('Month To'), 'LeavesTransactionsTable must label filter as "Month To"');
assert(!tableContent.includes('Start Date From'), 'LeavesTransactionsTable must not contain "Start Date From"');
assert(!tableContent.includes('Start Date To'), 'LeavesTransactionsTable must not contain "Start Date To"');
assert(tableContent.includes('MonthYearPicker'), 'LeavesTransactionsTable must use MonthYearPicker component');
assert(tableContent.includes('isLeaveOverlappingMonthRange'), 'LeavesTransactionsTable must use authoritative overlap logic');

// Verify MonthYearPicker component exists
const pickerFilePath = path.resolve(process.cwd(), 'src/components/common/MonthYearPicker.tsx');
assert(fs.existsSync(pickerFilePath), 'MonthYearPicker.tsx component must exist');
const pickerContent = fs.readFileSync(pickerFilePath, 'utf8');
assert(pickerContent.includes('formatMonthYearDisplay'), 'MonthYearPicker must use formatMonthYearDisplay');
assert(pickerContent.includes('MONTH_NAMES_SHORT'), 'MonthYearPicker must map over MONTH_NAMES_SHORT');
assert(pickerContent.includes('handleSelectMonth'), 'MonthYearPicker must provide handleSelectMonth handler');

console.log('✓ Test 9 Passed: LeavesTransactionsTable properly renames filters, mounts MonthYearPicker, and removes obsolete labels.');

console.log('--- ALL MONTH-BASED LEAVE TRANSACTION TESTS PASSED SUCCESSFULLY ---');
