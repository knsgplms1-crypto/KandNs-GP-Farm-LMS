import assert from 'node:assert';
import { Employee, LeaveRecord } from '../src/types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../src/constants';
import {
  calculateEmployeeMonthlyOffTokens,
  getMultiFYMonthlyOffSchedule,
  validateMonthlyOffTokensSelection,
  getFinancialYearFromToken,
  getFinancialYearMonths,
} from '../src/utils/monthlyOffUtils';

console.log('--- Running Step 3 Monthly Off Cross Financial Year Assignment Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-MO-TEST-001',
  employeeName: 'Shahid Khan',
  farm: 'GP Farm A',
  designation: 'Poultry Supervisor',
  joiningDate: '2024-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2024-01-01',
};

const curFYId = 'FY-2026-27';
const prevFYId = 'FY-2025-26';

// Test 1: Financial Year resolution from token
console.log('\n[Test 1] Token to Financial Year Resolution');
{
  assert.strictEqual(getFinancialYearFromToken('2025-07'), 'FY-2025-26', 'July 2025 must map to FY-2025-26');
  assert.strictEqual(getFinancialYearFromToken('2026-03'), 'FY-2025-26', 'March 2026 must map to FY-2025-26');
  assert.strictEqual(getFinancialYearFromToken('2026-05'), 'FY-2025-26', 'May 2026 must map to FY-2025-26');
  assert.strictEqual(getFinancialYearFromToken('2026-06'), 'FY-2025-26', 'June 2026 must map to FY-2025-26');
  assert.strictEqual(getFinancialYearFromToken('2026-07'), 'FY-2026-27', 'July 2026 must map to FY-2026-27');
  assert.strictEqual(getFinancialYearFromToken('2027-01'), 'FY-2026-27', 'January 2027 must map to FY-2026-27');
  assert.strictEqual(
    getFinancialYearFromToken('CF_FY-2025-26_FY-2026-27_LT-MO'),
    'FY-2025-26',
    'CF token must resolve source FY-2025-26'
  );
  console.log('✓ Test 1 Passed: Every entitlement token accurately maps to its correct Financial Year.');
}

// Test A — Previous Financial Year only
console.log('\n[Test A] Previous Financial Year only selection (March 2026 and June 2026)');
{
  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  const prevTokens = ['2026-03', '2026-06'];
  const valResult = validateMonthlyOffTokensSelection({
    requestedTokens: prevTokens,
    schedule: multiFYSchedule,
    requestedDays: 2,
  });

  assert.strictEqual(valResult.valid, true, `Previous FY selection must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test A Passed: Eligible Previous FY cards (March 2026, June 2026) are validated against FY-2025-26.');
}

// Test B — Current Financial Year only
console.log('\n[Test B] Current Financial Year only selection (July 2026)');
{
  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  const curTokens = ['2026-07'];
  const valResult = validateMonthlyOffTokensSelection({
    requestedTokens: curTokens,
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(valResult.valid, true, `Current FY selection must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test B Passed: Existing Current FY behavior remains intact.');
}

// Test C — Both Financial Years together
console.log('\n[Test C] Simultaneous Selection Across Both Financial Years');
{
  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  const combinedTokens = ['2025-07', '2026-03', '2026-05', '2026-06', '2026-07'];
  const valResult = validateMonthlyOffTokensSelection({
    requestedTokens: combinedTokens,
    schedule: multiFYSchedule,
    requestedDays: 5,
  });

  assert.strictEqual(valResult.valid, true, `Combined selection across Previous FY and Current FY must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test C Passed: Simultaneous selection across Previous FY and Current FY is fully supported in a single operation.');
}

// Test D — Different combinations
console.log('\n[Test D] Various Mixed Combinations');
{
  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  const combo1 = ['2025-08', '2027-01'];
  const res1 = validateMonthlyOffTokensSelection({
    requestedTokens: combo1,
    schedule: multiFYSchedule,
    requestedDays: 2,
  });
  assert.strictEqual(res1.valid, true, 'Aug 2025 + Jan 2027 must be valid');

  const combo2 = ['2026-01', '2026-02', '2026-11'];
  const res2 = validateMonthlyOffTokensSelection({
    requestedTokens: combo2,
    schedule: multiFYSchedule,
    requestedDays: 3,
  });
  assert.strictEqual(res2.valid, true, 'Jan 2026 + Feb 2026 + Nov 2026 must be valid');

  console.log('✓ Test D Passed: Multiple varied mixed combinations pass validation without cross-year errors.');
}

// Test E — Financial Year boundary (June 2026 and July 2026)
console.log('\n[Test E] Financial Year Boundary Validation (June 2026 & July 2026)');
{
  assert.strictEqual(getFinancialYearFromToken('2026-06'), 'FY-2025-26', 'June 2026 is FY-2025-26');
  assert.strictEqual(getFinancialYearFromToken('2026-07'), 'FY-2026-27', 'July 2026 is FY-2026-27');

  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
  });

  const boundaryTokens = ['2026-06', '2026-07'];
  const resBoundary = validateMonthlyOffTokensSelection({
    requestedTokens: boundaryTokens,
    schedule: multiFYSchedule,
    requestedDays: 2,
  });
  assert.strictEqual(resBoundary.valid, true, 'June 2026 + July 2026 must be valid');

  console.log('✓ Test E Passed: Boundary months June 2026 (FY-2025-26) and July 2026 (FY-2026-27) retain their distinct FYs.');
}

// Test F — Duplicate prevention across multi-FY selections
console.log('\n[Test F] Duplicate Prevention and Consumption Lock');
{
  const existingRecord: LeaveRecord = {
    leaveId: 'LV-2026-EXISTING-001',
    employeeId: 'EMP-MO-TEST-001',
    employeeName: 'Shahid Khan',
    farmId: 'GP Farm A',
    designation: 'Poultry Supervisor',
    leaveStartDate: '2026-03-10',
    expectedReturnDate: '2026-03-11',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
        leaveTypeName: 'Mar Off',
        days: 1,
        consumedEntitlements: ['2026-03'],
      },
    ],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-03-01',
  };

  const multiFYSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    leaveRecords: [existingRecord],
    minimumServiceDays: 1,
  });

  const attemptConsumedToken = validateMonthlyOffTokensSelection({
    requestedTokens: ['2026-03'],
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(attemptConsumedToken.valid, false, 'Consuming already assigned 2026-03 must be blocked');
  assert.ok(attemptConsumedToken.errorMessage?.includes('already been consumed'), 'Error must specify already consumed');

  const attemptDuplicateInBatch = validateMonthlyOffTokensSelection({
    requestedTokens: ['2026-07', '2026-07'],
    schedule: multiFYSchedule,
    requestedDays: 2,
  });

  assert.strictEqual(attemptDuplicateInBatch.valid, false, 'Duplicate tokens in same request must be blocked');

  console.log('✓ Test F Passed: Duplicate assignment prevention strictly enforces single-consumption rule.');
}

// Test G — Dynamic Month Generation
console.log('\n[Test G] Dynamic Month Generation');
{
  const prevMonths = getFinancialYearMonths(prevFYId);
  const curMonths = getFinancialYearMonths(curFYId);

  assert.strictEqual(prevMonths.length, 12, 'Prev FY must have 12 months');
  assert.strictEqual(curMonths.length, 12, 'Cur FY must have 12 months');
  assert.strictEqual(prevMonths[0], '2025-07', 'First month of FY-2025-26 is 2025-07');
  assert.strictEqual(prevMonths[11], '2026-06', 'Last month of FY-2025-26 is 2026-06');
  assert.strictEqual(curMonths[0], '2026-07', 'First month of FY-2026-27 is 2026-07');
  assert.strictEqual(curMonths[11], '2027-06', 'Last month of FY-2026-27 is 2027-06');

  console.log('✓ Test G Passed: Financial Year months generated dynamically without hardcoded constants.');
}

console.log('\n--- ALL STEP 3 MONTHLY OFF CROSS FINANCIAL YEAR TESTS PASSED SUCCESSFULLY! ---');
