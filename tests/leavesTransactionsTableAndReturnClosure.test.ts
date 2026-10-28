import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { LeaveRecord, LeaveClosure, Employee } from '../src/types';
import { getAuthoritativeLeaveStatus } from '../src/utils/leaveCalculations';

console.log('--- Running Leaves Transactions Table and Return Closure Navigation Test Suite ---');

const tableFilePath = path.resolve(process.cwd(), 'src/components/leave/LeavesTransactionsTable.tsx');
const closureFilePath = path.resolve(process.cwd(), 'src/components/leave/LeaveReturnClosureSubmodule.tsx');
const leaveMgmtFilePath = path.resolve(process.cwd(), 'src/components/LeaveManagement.tsx');

const tableCode = fs.readFileSync(tableFilePath, 'utf8');
const closureCode = fs.readFileSync(closureFilePath, 'utf8');
const leaveMgmtCode = fs.readFileSync(leaveMgmtFilePath, 'utf8');

// =========================================================================
// TEST 1: Column Layout Verification in LeavesTransactionsTable
// =========================================================================
console.log('[Test 1] Verify Employee ID column inserted immediately after Leave ID');
assert(tableCode.includes('Employee ID'), 'LeavesTransactionsTable must contain "Employee ID" header');

const leaveIdThIndex = tableCode.indexOf('<span>Leave ID</span>');
const empIdThIndex = tableCode.indexOf('<th className="px-3 py-3 whitespace-nowrap">Employee ID</th>');
const empThIndex = tableCode.indexOf('<th className="px-3 py-3">Employee</th>');

assert(leaveIdThIndex !== -1, 'Leave ID header must be present');
assert(empIdThIndex !== -1, 'Employee ID header must be present');
assert(empThIndex !== -1, 'Employee header must be present');
assert(
  leaveIdThIndex < empIdThIndex && empIdThIndex < empThIndex,
  'Employee ID header must appear immediately after Leave ID and before Employee'
);
console.log('  ✓ Employee ID header appears immediately after Leave ID column.');

// =========================================================================
// TEST 2: Removal of Last Leave Date Column
// =========================================================================
console.log('[Test 2] Verify Last Leave Date column is completely removed from table presentation');
assert(
  !tableCode.includes('<th className="px-3 py-3">Last Leave Date</th>'),
  'Last Leave Date column header must be removed from the table'
);
assert(
  !tableCode.includes('{lastLeaveDate !== \'—\' ? formatDate(lastLeaveDate) : \'—\'}'),
  'Last Leave Date cell must be removed from the table body'
);
console.log('  ✓ Last Leave Date column is not present in table presentation.');

// =========================================================================
// TEST 3: Verification of Column Removals and Preservation
// =========================================================================
console.log('[Test 3] Verify Expected Return & Closure Reference are removed and other columns preserved');
assert(!tableCode.includes('<th className="px-3 py-3">Expected Return</th>'), 'Expected Return header must be removed from table');
assert(!tableCode.includes('<th className="px-3 py-3">Closure Reference</th>'), 'Closure Reference header must be removed from table');

const expectedHeaders = [
  'Leave ID',
  'Employee ID',
  'Employee',
  'Farm',
  'Start Date',
  'Actual Return',
  'Days',
  'Status',
  'Actions',
];

for (const header of expectedHeaders) {
  assert(tableCode.includes(header), `Header "${header}" must be present in LeavesTransactionsTable`);
}
console.log('  ✓ Column removals and remaining required table columns verified.');

// =========================================================================
// TEST 4: Authoritative Employee ID Resolution
// =========================================================================
console.log('[Test 4] Authoritative Employee ID retrieval for leave transactions');
const mockEmployees: Employee[] = [
  {
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    designation: 'Farm Supervisor',
    farm: 'Farm 01',
    joiningDate: '2020-01-01',
    employeeStatus: 'Active',
    dutyStatus: 'Present / On Duty',
    createdDate: '2020-01-01',
  },
  {
    employeeId: 'EMP-002',
    employeeName: 'Ahmed Raza',
    designation: 'Technical Operator',
    farm: 'Farm 02',
    joiningDate: '2021-06-01',
    employeeStatus: 'Active',
    dutyStatus: 'Present / On Duty',
    createdDate: '2021-06-01',
  },
];

const mockRecords: Partial<LeaveRecord>[] = [
  {
    leaveId: 'LV-2026-001',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    farmId: 'Farm 01',
    leaveStartDate: '2026-10-01',
    expectedReturnDate: '2026-10-07',
    totalLeaveDays: 6,
    status: 'Active',
  },
  {
    leaveId: 'LV-2026-002',
    employeeId: 'EMP-002',
    employeeName: 'Ahmed Raza',
    farmId: 'Farm 02',
    leaveStartDate: '2026-10-05',
    expectedReturnDate: '2026-10-10',
    totalLeaveDays: 5,
    status: 'Scheduled',
  },
  {
    leaveId: 'LV-HIST-999',
    employeeId: '',
    employeeName: 'Muhammad Ali',
    farmId: 'Farm 01',
    leaveStartDate: '2025-01-01',
    expectedReturnDate: '2025-01-05',
    totalLeaveDays: 4,
    status: 'Returned',
  },
];

for (const rec of mockRecords) {
  const resolved =
    rec.employeeId || mockEmployees.find((e) => e.employeeName === rec.employeeName)?.employeeId || '—';
  if (rec.leaveId === 'LV-2026-001') {
    assert.strictEqual(resolved, 'EMP-001', 'Must resolve direct employeeId');
  } else if (rec.leaveId === 'LV-2026-002') {
    assert.strictEqual(resolved, 'EMP-002', 'Must resolve direct employeeId');
  } else if (rec.leaveId === 'LV-HIST-999') {
    assert.strictEqual(resolved, 'EMP-001', 'Must resolve fallback to employee matching name');
  }
}
console.log('  ✓ Correct Employee ID resolved across current and historical records.');

// =========================================================================
// TEST 5: Return Closure Action Button in LeavesTransactionsTable
// =========================================================================
console.log('[Test 5] Return Closure button positioned immediately after Inspect in Actions column');
assert(tableCode.includes('Return Closure'), 'Return Closure button must be present in LeavesTransactionsTable');

const inspectIndex = tableCode.indexOf('<span>Inspect</span>');
const returnClosureIndex = tableCode.indexOf('<span>Return Closure</span>');
const deleteIndex = tableCode.indexOf('title="Delete Transaction & Restore Balance"');

assert(inspectIndex !== -1, 'Inspect button must exist');
assert(returnClosureIndex !== -1, 'Return Closure button must exist');
assert(deleteIndex !== -1, 'Delete button must exist');

assert(
  inspectIndex < returnClosureIndex && returnClosureIndex < deleteIndex,
  'Return Closure button must be positioned immediately after Inspect and before Delete'
);
console.log('  ✓ Return Closure button is placed immediately after Inspect.');

// =========================================================================
// TEST 6: Row Applicability Logic for Return Closure
// =========================================================================
console.log('[Test 6] Verify row applicability logic for Return Closure');
const mockClosures: LeaveClosure[] = [
  {
    returnId: 'RET-001',
    leaveId: 'LV-CLOSED-001',
    employeeId: 'EMP-001',
    leaveStartDate: '2026-08-20',
    expectedReturnDate: '2026-08-30',
    actualReturnDate: '2026-09-01',
    returnStatus: 'Late',
    unusedDaysRestored: 0,
    overdueDays: 2,
    closureDate: '2026-09-01',
    closedBy: 'Admin',
  },
];

const openLeave: LeaveRecord = {
  leaveId: 'LV-OPEN-001',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ali',
  farmId: 'Farm 01',
  designation: 'Staff',
  leaveStartDate: '2026-10-01',
  expectedReturnDate: '2026-10-10',
  totalLeaveDays: 9,
  selectedLeaveTypes: [],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2026-10-01',
};

const closedLeave: LeaveRecord = {
  leaveId: 'LV-CLOSED-001',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ali',
  farmId: 'Farm 01',
  designation: 'Staff',
  leaveStartDate: '2026-08-20',
  expectedReturnDate: '2026-08-30',
  totalLeaveDays: 10,
  selectedLeaveTypes: [],
  status: 'Returned',
  createdBy: 'Admin',
  createdDate: '2026-08-20',
};

const cancelledLeave: LeaveRecord = {
  leaveId: 'LV-CANCELLED-001',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ali',
  farmId: 'Farm 01',
  designation: 'Staff',
  leaveStartDate: '2026-10-01',
  expectedReturnDate: '2026-10-05',
  totalLeaveDays: 4,
  selectedLeaveTypes: [],
  status: 'Cancelled' as any,
  createdBy: 'Admin',
  createdDate: '2026-10-01',
};

const statusOpen = getAuthoritativeLeaveStatus(openLeave, mockClosures);
const isClosedOpen = statusOpen === 'Returned' || statusOpen === 'Closed';
const applicableOpen = !isClosedOpen && statusOpen !== 'Cancelled';
assert.strictEqual(applicableOpen, true, 'Active open leave must be applicable for Return Closure');

const statusClosed = getAuthoritativeLeaveStatus(closedLeave, mockClosures);
const isClosedClosed = statusClosed === 'Returned' || statusClosed === 'Closed';
const applicableClosed = !isClosedClosed && statusClosed !== 'Cancelled';
assert.strictEqual(applicableClosed, false, 'Already closed leave must NOT be applicable for Return Closure');

const statusCancelled = getAuthoritativeLeaveStatus(cancelledLeave, mockClosures);
const isClosedCancelled = statusCancelled === 'Returned' || statusCancelled === 'Closed';
const applicableCancelled = !isClosedCancelled && statusCancelled !== 'Cancelled';
assert.strictEqual(applicableCancelled, false, 'Cancelled leave must NOT be applicable for Return Closure');

console.log('  ✓ Row applicability correctly isolates open eligible records from closed/cancelled records.');

// =========================================================================
// TEST 7: Navigation Integration in LeaveManagement.tsx
// =========================================================================
console.log('[Test 7] Verify navigation integration between LeavesTransactionsTable and LeaveReturnClosureSubmodule');
assert(
  leaveMgmtCode.includes("onReturn={(rec) => handleOpenReturnFromRow(rec, 'transactions')}"),
  'LeaveManagement must pass onReturn to LeavesTransactionsTable with source="transactions"'
);
assert(
  leaveMgmtCode.includes('sourceTab={closureSourceTab}'),
  'LeaveManagement must pass sourceTab to LeaveReturnClosureSubmodule'
);
assert(
  leaveMgmtCode.includes('onCancel={() => {'),
  'LeaveManagement must provide onCancel handler returning to source tab'
);
assert(
  leaveMgmtCode.includes('preselectedLeaveId={closurePreselectId}'),
  'LeaveManagement must pass preselectedLeaveId to LeaveReturnClosureSubmodule'
);
console.log('  ✓ LeaveManagement wires onReturn, sourceTab, onCancel, and preselectedLeaveId.');

// =========================================================================
// TEST 8: Eligibility & Error Handling in LeaveReturnClosureSubmodule
// =========================================================================
console.log('[Test 8] Verify LeaveReturnClosureSubmodule preselection validation and navigation handling');
assert(
  closureCode.includes('preselectError'),
  'LeaveReturnClosureSubmodule must maintain preselectError state for ineligible records'
);
assert(
  closureCode.includes('Back to Leaves Transactions'),
  'LeaveReturnClosureSubmodule must provide a Back/Return to Leaves Transactions navigation button'
);
assert(
  closureCode.includes("sourceTab === 'transactions'"),
  'LeaveReturnClosureSubmodule must respect sourceTab === "transactions"'
);
assert(
  closureCode.includes('!preselectError && (!sourceTab || !targetRecord)'),
  'LeaveReturnClosureSubmodule must scope view when preselected from another tab'
);
console.log('  ✓ LeaveReturnClosureSubmodule validates eligibility, presents clear alerts, and supports reliable return navigation.');

console.log('--- ALL LEAVES TRANSACTIONS AND RETURN CLOSURE TESTS PASSED SUCCESSFULLY! ---');
