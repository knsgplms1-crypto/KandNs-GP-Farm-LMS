import { checkComprehensiveLeaveOverlap, checkLeaveDateOverlap } from '../src/utils/dateUtils';

function runLeaveOverlapRegressionTests() {
  console.log('=== RUNNING LEAVE OVERLAP REGRESSION TEST SUITE ===');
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

  const employeeId = 'EMP-001';
  const otherEmployeeId = 'EMP-999';

  const existingTransactionOct = {
    leaveId: 'LV-2026-000001',
    employeeId: EMP_ID(employeeId),
    leaveStartDate: '2026-10-16',
    leaveEndDate: '2026-10-17',
    totalLeaveDays: 2,
    status: 'Approved',
  };

  function EMP_ID(id: string) { return id; }

  // Scenario A: Existing leave 16-17 Oct 2026. New leave 1 July 2026. Expected: No overlap.
  const resA = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-07-01',
    totalDays: 1,
    records: [],
    closures: [],
    extensions: [],
    transactions: [existingTransactionOct],
    leaveTypes: [],
  });
  assert(resA === null, 'Scenario A: Existing Oct leave does not cause false overlap for July leave request');

  // Scenario B: Existing leave 16-17 Oct 2026. New leave 17-18 Oct 2026. Expected: Overlap.
  const resB = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-17',
    totalDays: 2,
    records: [],
    closures: [],
    extensions: [],
    transactions: [existingTransactionOct],
    leaveTypes: [],
  });
  assert(resB !== null && resB.actualStartDate === '2026-10-16', 'Scenario B: Intersecting leave request (17-18 Oct) correctly detects overlap');

  // Scenario C: Existing leave 16-17 Oct 2026. New leave 18-19 Oct 2026. Expected: No overlap.
  const resC = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-18',
    totalDays: 2,
    records: [],
    closures: [],
    extensions: [],
    transactions: [existingTransactionOct],
    leaveTypes: [],
  });
  assert(resC === null, 'Scenario C: Non-overlapping consecutive leave request starting on 18 Oct is allowed');

  // Scenario D: Existing leave has no closure record. New request overlaps its dates. Expected: Overlap.
  const resD = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-16',
    totalDays: 1,
    records: [],
    closures: [], // No closure record
    extensions: [],
    transactions: [existingTransactionOct],
    leaveTypes: [],
  });
  assert(resD !== null, 'Scenario D: Overlapping leave without closure record correctly triggers overlap detection');

  // Scenario E: Existing leave has a closure record. New request overlaps its dates. Expected: Overlap.
  const closureRec = {
    leaveId: 'LV-2026-000001',
    employeeId,
    actualReturnDate: '2026-10-18',
  };
  const resE = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-16',
    totalDays: 1,
    records: [],
    closures: [closureRec],
    extensions: [],
    transactions: [existingTransactionOct],
    leaveTypes: [],
  });
  assert(resE !== null, 'Scenario E: Overlapping leave with a closure record correctly triggers overlap detection');

  // Scenario F: Multiple existing transactions exist. Only one conflicts with new date range. Expected: Detect specific conflict.
  const existingTransactionAug = {
    leaveId: 'LV-2026-000000',
    employeeId,
    leaveStartDate: '2026-08-01',
    leaveEndDate: '2026-08-05',
    totalLeaveDays: 5,
    status: 'Approved',
  };
  const resF = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-08-03',
    totalDays: 1,
    records: [],
    closures: [],
    extensions: [],
    transactions: [existingTransactionAug, existingTransactionOct],
    leaveTypes: [],
  });
  assert(resF !== null && resF.actualStartDate === '2026-08-01', 'Scenario F: Multiple transactions correctly identifies specific conflicting transaction (August leave)');

  // Scenario G: Existing transaction belongs to another employee. Expected: No overlap.
  const otherEmployeeTxn = {
    leaveId: 'LV-2026-999999',
    employeeId: otherEmployeeId,
    leaveStartDate: '2026-10-16',
    leaveEndDate: '2026-10-17',
    totalLeaveDays: 2,
    status: 'Approved',
  };
  const resG = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-16',
    totalDays: 2,
    records: [],
    closures: [],
    extensions: [],
    transactions: [otherEmployeeTxn],
    leaveTypes: [],
  });
  assert(resG === null, 'Scenario G: Transactions belonging to another employee do not cause overlap');

  // Scenario H: Existing transaction belongs to previous Financial Year. Expected: Check actual dates, not excluded by FY.
  const prevFYTxn = {
    leaveId: 'LV-2025-000001',
    employeeId,
    leaveStartDate: '2026-05-10',
    leaveEndDate: '2026-05-12',
    totalLeaveDays: 3,
    status: 'Approved',
  };
  const resH = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-05-11',
    totalDays: 1,
    records: [],
    closures: [],
    extensions: [],
    transactions: [prevFYTxn],
    leaveTypes: [],
  });
  assert(resH !== null, 'Scenario H: Previous FY transaction is checked by actual dates and correctly triggers overlap');

  // Scenario I: Existing transaction is cancelled or rejected. Expected: Follow lifecycle rules, no false conflict.
  const cancelledTxn = {
    leaveId: 'LV-2026-000002',
    employeeId,
    leaveStartDate: '2026-10-16',
    leaveEndDate: '2026-10-17',
    totalLeaveDays: 2,
    status: 'Cancelled',
  };
  const resI = checkComprehensiveLeaveOverlap({
    employeeId,
    leaveStartDate: '2026-10-16',
    totalDays: 2,
    records: [],
    closures: [],
    extensions: [],
    transactions: [cancelledTxn],
    leaveTypes: [],
  });
  assert(resI === null, 'Scenario I: Cancelled/rejected transactions are ignored and do not cause overlap');

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runLeaveOverlapRegressionTests();
