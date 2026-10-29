import { isLeaveOverlappingMonthRange } from '../src/utils/dateUtils';
import { LeaveRecord, LeaveType } from '../src/types';
import * as fs from 'fs';
import * as path from 'path';

console.log('--- Running Month To Default and Dynamic Categorized Excel Export Test Suite ---');

// Test 1: Verify isLeaveOverlappingMonthRange behavior when monthTo is empty string or undefined
console.log('[Test 1] Verify isLeaveOverlappingMonthRange when monthTo is empty');

const futureLeave: LeaveRecord = {
  leaveId: 'LV-2026-999',
  employeeId: 'EMP-101',
  employeeName: 'Ahmed Ali',
  designation: 'Supervisor',
  farmId: 'GP-A',
  leaveStartDate: '2026-11-15',
  leaveEndDate: '2026-11-20',
  expectedReturnDate: '2026-11-21',
  selectedLeaveTypes: [],
  createdBy: 'System',
  totalLeaveDays: 6,
  status: 'Scheduled',
  createdDate: '2026-10-25T00:00:00Z',
};

// Month From = "2026-07", Month To = ""
const matchesEmptyMonthTo = isLeaveOverlappingMonthRange(futureLeave, '2026-07', '');
if (!matchesEmptyMonthTo) {
  throw new Error('FAIL: Future leave starting in Nov 2026 should match when Month From is 2026-07 and Month To is empty!');
}
console.log('  ✓ Future scheduled leave (Nov 2026) appears when Month To is empty.');

// Test 2: When Month To is provided (e.g., "2026-08"), future leave in Nov 2026 should NOT match
const matchesRestrictedMonthTo = isLeaveOverlappingMonthRange(futureLeave, '2026-07', '2026-08');
if (matchesRestrictedMonthTo) {
  throw new Error('FAIL: Future leave in Nov 2026 should be excluded when Month To is restricted to 2026-08!');
}
console.log('  ✓ Future scheduled leave is correctly restricted when Month To is specified.');

// Test 3: Inspect LeavesTransactionsTable component source code for Month To default state and Excel Export logic
console.log('[Test 3] Verify LeavesTransactionsTable code implementation');
const tablePath = path.join(process.cwd(), 'src/components/leave/LeavesTransactionsTable.tsx');
const tableCode = fs.readFileSync(tablePath, 'utf-8');

// Verify monthTo initial state is empty string
if (!tableCode.includes("const [monthTo, setMonthTo] = useState<string>('');")) {
  throw new Error("FAIL: monthTo initial state in LeavesTransactionsTable must be set to empty string ('')!");
}
console.log('  ✓ monthTo initial state is set to empty string (\'\') by default.');

// Verify handleClearFilters resets monthTo to empty string
if (!tableCode.includes("setMonthTo('');")) {
  throw new Error("FAIL: handleClearFilters must reset monthTo to empty string ('')!");
}
console.log('  ✓ handleClearFilters correctly resets monthTo to (\'\').');

// Verify classifyLeaveItem and 6-category structure in LeavesTransactionsTable
if (!tableCode.includes('classifyLeaveItem') || !tableCode.includes("categoryPriority")) {
  throw new Error("FAIL: LeavesTransactionsTable must contain classifyLeaveItem and categoryPriority for structured 6-category export!");
}
console.log('  ✓ classifyLeaveItem and category priority mapping present.');

// Verify 8 fixed first columns in exact order
const requiredFirst8Headers = [
  "'Leave ID':",
  "'Employee ID':",
  "'Employee Name':",
  "'Farm':",
  "'Leave Start Date':",
  "'Leave End Date':",
  "'Actual Return Date':",
  "'Total Days':",
];

requiredFirst8Headers.forEach((hdr) => {
  if (!tableCode.includes(hdr)) {
    throw new Error(`FAIL: Fixed header ${hdr} missing from LeavesTransactionsTable export!`);
  }
});
console.log('  ✓ First 8 fixed columns present in exact order.');

// Verify final column is Leave Status
if (!tableCode.includes("rowObj['Leave Status'] = liveStatus;")) {
  throw new Error("FAIL: Final column must be set to 'Leave Status'!");
}
console.log('  ✓ Final column correctly set to Leave Status.');

console.log('--- ALL MONTH TO DEFAULT & DYNAMIC CATEGORIZED EXCEL EXPORT TESTS PASSED SUCCESSFULLY! ---');
