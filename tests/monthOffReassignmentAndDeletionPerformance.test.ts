import assert from 'assert';
import {
  getFinancialYearFromToken,
  getPreviousFinancialYearId,
  getFinancialYearMonths,
  calculateEmployeeMonthlyOffTokens,
  getMultiFYMonthlyOffSchedule,
  validateMonthlyOffTokensSelection,
  CANONICAL_MONTH_MAPPINGS,
  isMonthlyOffLeaveType,
} from '../src/utils/monthlyOffUtils';
import { getFinancialYearFromDate, getFinancialYearDateRange } from '../src/utils/leaveCalculations';
import { LeaveType, LeaveRecord, Employee, CombinedLeaveTransaction } from '../src/types';

console.log('=== RUNNING MONTH OFF REASSIGNMENT & TRANSACTION DELETION TEST SUITE ===\n');

// ---------------------------------------------------------------------------
// TEST 1: Financial Year Determination and Strict Month Mapping (July-June)
// ---------------------------------------------------------------------------
console.log('Test 1: Financial Year Determination and Strict Month Mapping');

// July 2026 and August 2026 MUST map strictly and exclusively to FY-2026-27
const july2026FY = getFinancialYearFromToken('2026-07');
const august2026FY = getFinancialYearFromToken('2026-08');
assert.strictEqual(july2026FY, 'FY-2026-27', 'July 2026 ("2026-07") must map strictly to FY-2026-27');
assert.strictEqual(august2026FY, 'FY-2026-27', 'August 2026 ("2026-08") must map strictly to FY-2026-27');

// June 2026 and July 2025 MUST map strictly to FY-2025-26
const june2026FY = getFinancialYearFromToken('2026-06');
const july2025FY = getFinancialYearFromToken('2025-07');
assert.strictEqual(june2026FY, 'FY-2025-26', 'June 2026 ("2026-06") must map strictly to FY-2025-26');
assert.strictEqual(july2025FY, 'FY-2025-26', 'July 2025 ("2025-07") must map strictly to FY-2025-26');

// Verify date range determination
assert.strictEqual(getFinancialYearFromDate('2026-07-01'), 'FY-2026-27', '2026-07-01 must be in FY-2026-27');
assert.strictEqual(getFinancialYearFromDate('2026-06-30'), 'FY-2025-26', '2026-06-30 must be in FY-2025-26');
console.log('  ✓ Test 1 passed: Strict single-FY month mappings verified.\n');

// ---------------------------------------------------------------------------
// TEST 2: Canonical 12 Months Always Preserved Despite Partial Master Data
// ---------------------------------------------------------------------------
console.log('Test 2: Canonical 12 Months Always Preserved in calculateEmployeeMonthlyOffTokens');

const mockEmployee: Employee = {
  employeeId: 'EMP-1001',
  employeeName: 'Muhammad Ali',
  farm: 'Farm 1',
  designation: 'Supervisor',
  joiningDate: '2020-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present on Duty',
  createdDate: '2020-01-01',
  monthlyOffEligible: true,
};

// Even if the master data contains only 1 or 2 monthly leave types (e.g. October),
// all 12 canonical months (July through June) MUST be generated and available!
const partialMonthlyLeaveTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-MO-OCT',
    leaveTypeName: 'Monthly Off October',
    leaveCode: 'OCT-OFF',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 1,
    status: 'Active',
    displayOrder: 4,
    createdDate: '2025-01-01',
    minimumServiceDays: 30,
  },
];

const scheduleFY2627 = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  monthlyLeaveTypes: partialMonthlyLeaveTypes,
  leaveRecords: [],
});

assert.strictEqual(scheduleFY2627.tokens.length, 12, 'Schedule must generate all 12 canonical months');
const tokensList = scheduleFY2627.tokens.map((t) => t.token);
assert(tokensList.includes('2026-07'), 'July 2026 ("2026-07") must be present in FY-2026-27 tokens');
assert(tokensList.includes('2026-08'), 'August 2026 ("2026-08") must be present in FY-2026-27 tokens');
assert(tokensList.includes('2026-10'), 'October 2026 ("2026-10") must be present in FY-2026-27 tokens');
assert(tokensList.includes('2027-06'), 'June 2027 ("2027-06") must be present in FY-2026-27 tokens');

// Every token in FY-2026-27 must have financialYearId: 'FY-2026-27'
scheduleFY2627.tokens.forEach((tok) => {
  assert.strictEqual(tok.financialYearId, 'FY-2026-27', `Token ${tok.token} must have financialYearId FY-2026-27`);
});
console.log('  ✓ Test 2 passed: All 12 canonical months preserved and enriched without truncation.\n');

// ---------------------------------------------------------------------------
// TEST 3: Multi-FY Schedule & Validation without Composite Error Strings
// ---------------------------------------------------------------------------
console.log('Test 3: Multi-FY Schedule and validateMonthlyOffTokensSelection');

const multiSchedule = getMultiFYMonthlyOffSchedule({
  employee: mockEmployee,
  financialYearIds: ['FY-2025-26', 'FY-2026-27'],
  monthlyLeaveTypes: partialMonthlyLeaveTypes,
  leaveRecords: [],
});

// Primary financialYearId must NOT be a combined string like "FY-2025-26 & FY-2026-27"
assert.strictEqual(multiSchedule.financialYearId, 'FY-2026-27', 'Primary financialYearId must be FY-2026-27');
assert.strictEqual(multiSchedule.tokens.length, 24, 'Multi-FY schedule across 2 years must contain 24 months');

// Validate selecting July 2026
const valJuly = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07'],
  schedule: multiSchedule,
  requestedDays: 1,
});
assert.strictEqual(valJuly.valid, true, `July 2026 must be valid, but got error: ${valJuly.errorMessage}`);

// Validate selecting August 2026
const valAug = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-08'],
  schedule: multiSchedule,
  requestedDays: 1,
});
assert.strictEqual(valAug.valid, true, `August 2026 must be valid, but got error: ${valAug.errorMessage}`);

// Validate selecting both July 2026 and August 2026
const valBoth = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07', '2026-08'],
  schedule: multiSchedule,
  requestedDays: 2,
});
assert.strictEqual(valBoth.valid, true, `July & August must be valid, but got error: ${valBoth.errorMessage}`);

// Ineligible / Invalid token validation error formatting
const valInvalid = validateMonthlyOffTokensSelection({
  requestedTokens: ['2030-01'],
  schedule: multiSchedule,
  requestedDays: 1,
});
assert.strictEqual(valInvalid.valid, false, 'Invalid token must fail validation');
assert(
  valInvalid.errorMessage?.includes('2030-01'),
  'Error message must reference the invalid token'
);
assert(
  !valInvalid.errorMessage?.includes('&'),
  `Error message must not contain composite "&" string: ${valInvalid.errorMessage}`
);
console.log('  ✓ Test 3 passed: Multi-FY schedule validates tokens cleanly without composite errors.\n');

// ---------------------------------------------------------------------------
// TEST 4: Deleted Leave Records Do Not Consume Tokens
// ---------------------------------------------------------------------------
console.log('Test 4: Deleted and Cancelled Leave Records Do Not Consume Tokens');

const activeLeaveRecord: LeaveRecord = {
  leaveId: 'LR-001',
  employeeId: 'EMP-1001',
  employeeName: 'Muhammad Ali',
  designation: 'Supervisor',
  farmId: 'Farm 1',
  createdBy: 'Admin',
  leaveStartDate: '2026-07-10',
  leaveEndDate: '2026-07-10',
  expectedReturnDate: '2026-07-11',
  totalLeaveDays: 1,
  selectedLeaveTypes: [
    {
      leaveTypeId: 'LT-MO-JUL',
      leaveTypeName: 'Jul Off',
      days: 1,
      category: 'Monthly Off Leaves',
      consumedEntitlements: ['2026-07'],
      financialYearId: 'FY-2026-27',
    },
  ],
  status: 'Active',
  createdDate: '2026-07-01',
};

// With active record, July 2026 is CONSUMED
const schedWithActive = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [activeLeaveRecord],
});
const julActiveToken = schedWithActive.tokens.find((t) => t.token === '2026-07');
assert.strictEqual(julActiveToken?.state, 'CONSUMED', 'Active leave must mark July 2026 as CONSUMED');

// When status is 'Cancelled' or 'Deleted'
const deletedLeaveRecord: LeaveRecord = {
  ...activeLeaveRecord,
  status: 'Deleted' as any,
  sanctioned: 'Cancelled',
};

const cancelledLeaveRecord: LeaveRecord = {
  ...activeLeaveRecord,
  status: 'Cancelled' as any,
  sanctioned: 'Cancelled',
};

const schedWithDeleted = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [deletedLeaveRecord],
});
const julDeletedToken = schedWithDeleted.tokens.find((t) => t.token === '2026-07');
assert.strictEqual(julDeletedToken?.state, 'EARNED_AVAILABLE', 'Deleted leave must NOT consume July 2026 token');
assert(schedWithDeleted.availableTokens.includes('2026-07'), 'July 2026 must be in availableTokens after deletion');

const schedWithCancelled = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [cancelledLeaveRecord],
});
const julCancelledToken = schedWithCancelled.tokens.find((t) => t.token === '2026-07');
assert.strictEqual(julCancelledToken?.state, 'EARNED_AVAILABLE', 'Cancelled leave must NOT consume July 2026 token');
console.log('  ✓ Test 4 passed: Deleted and Cancelled records release tokens to available state.\n');

// ---------------------------------------------------------------------------
// TEST 5: Reassignment Workflow after Forfeit and Deletion (Full Sequence)
// ---------------------------------------------------------------------------
console.log('Test 5: Full Reassignment Workflow after Deletion');

// Step 1: Record existed initially.
// Step 2: Record was deleted and transactions cancelled.
// Step 3: Recalculate schedule across previous and current financial year.
const freshSchedule = getMultiFYMonthlyOffSchedule({
  employee: mockEmployee,
  financialYearIds: ['FY-2025-26', 'FY-2026-27'],
  monthlyLeaveTypes: partialMonthlyLeaveTypes,
  leaveRecords: [], // empty because record was deleted
});

// Step 4: Verify July 2026 and August 2026 are both EARNED_AVAILABLE
const julyToken = freshSchedule.tokens.find((t) => t.token === '2026-07');
const augustToken = freshSchedule.tokens.find((t) => t.token === '2026-08');
assert(julyToken, 'July 2026 token must exist in schedule');
assert(augustToken, 'August 2026 token must exist in schedule');
assert.strictEqual(julyToken?.state, 'EARNED_AVAILABLE', 'July 2026 must be EARNED_AVAILABLE');
assert.strictEqual(augustToken?.state, 'EARNED_AVAILABLE', 'August 2026 must be EARNED_AVAILABLE');

// Step 5: User selects July 2026 in wizard Step 2 / 3, proceeds to Step 6
const step6Validation = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07'],
  schedule: freshSchedule,
  requestedDays: 1,
});

assert.strictEqual(step6Validation.valid, true, `Step 6 validation must succeed for July 2026, but got: ${step6Validation.errorMessage}`);
console.log('  ✓ Test 5 passed: Reassignment succeeds at Step 6 with no validation blocks.\n');

console.log('=== ALL TESTS PASSED SUCCESSFULLY! ===\n');
