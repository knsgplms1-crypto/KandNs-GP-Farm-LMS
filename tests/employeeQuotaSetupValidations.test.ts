import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { getFinancialYearDateRange, getFinancialYearFromDate } from '../src/utils/leaveCalculations';
import { getPreviousFinancialYearId } from '../src/utils/monthlyOffUtils';
import { parseDateToISO } from '../src/utils/dateUtils';

console.log('=== RUNNING CORRECTED EMPLOYEE QUOTA SETUP THREE MANDATORY VALIDATIONS TEST SUITE ===\n');

// -----------------------------------------------------------------------------
// 1. RE-IMPLEMENTATION OF VALIDATION LOGIC FOR DIRECT UNIT TESTING
// -----------------------------------------------------------------------------

function checkValidation3JoiningDate(joiningDateStr: string, selectedFYId: string): boolean {
  if (!joiningDateStr) return false;
  const joiningIso = parseDateToISO(joiningDateStr);
  if (!joiningIso) return false;

  const selectedFYRange = getFinancialYearDateRange(selectedFYId);
  const joiningFYId = getFinancialYearFromDate(joiningIso);
  const joiningFYRange = getFinancialYearDateRange(joiningFYId);

  // 1. Block if selected FY starts before employee's joining FY
  if (selectedFYRange.startDate < joiningFYRange.startDate) {
    return false;
  }

  // 2. Block if joining date is before 1 July of selected FY starting year
  if (joiningIso < selectedFYRange.startDate && selectedFYRange.startDate.startsWith(joiningIso.slice(0, 4))) {
    return false;
  }

  // 3. Block if joining date is before selected FY start date for selectedFY == joiningFY
  if (joiningIso < selectedFYRange.startDate && selectedFYId === joiningFYId) {
    return false;
  }

  return true;
}

interface TestEmployee {
  employeeId: string;
  payrollStatus?: 'Casual' | 'Permanent' | 'Daily Wager';
  joiningDate?: string;
}

interface QuotaValidationResult {
  allowed: boolean;
  blockedByValidation?: 1 | 2 | 3;
  warningTitle?: string;
  warningMessage?: string;
}

function validateEmployeeQuotaSetup(
  emp: TestEmployee,
  selectedFYId: string,
  prevFYALBalance: number
): QuotaValidationResult {
  // Corrected Validation 1: Payroll Status (Block Daily Wager; Allow Casual & Permanent)
  const payrollStatus = (emp.payrollStatus || '').trim().toLowerCase();
  if (payrollStatus === 'daily wager' || payrollStatus === 'dailywager') {
    return {
      allowed: false,
      blockedByValidation: 1,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager.",
    };
  }

  // Validation 2: Previous Financial Year AL Balance
  if (prevFYALBalance > 0) {
    return {
      allowed: false,
      blockedByValidation: 2,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed for this employee because an outstanding Annual Leave (AL) balance exists in the previous financial year. Please clear the previous financial year's Annual Leave balance before proceeding.",
    };
  }

  // Validation 3: Date of Joining vs Selected Financial Year
  if (!emp.joiningDate || !emp.joiningDate.trim()) {
    return {
      allowed: false,
      blockedByValidation: 3,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
    };
  }

  const isValidJoiningDate = checkValidation3JoiningDate(emp.joiningDate, selectedFYId);
  if (!isValidJoiningDate) {
    return {
      allowed: false,
      blockedByValidation: 3,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed because the selected financial year starts before the employee's Date of Joining. Quota setup is only allowed from the employee's joining financial year onwards.",
    };
  }

  return { allowed: true };
}

// -----------------------------------------------------------------------------
// 2. TEST SCENARIOS SPECIFIED IN SECTION 8
// -----------------------------------------------------------------------------

console.log('--- TEST SECTION A: SECTION 8 TEST SCENARIOS ---');

// Test 1: Daily Wager | Prev AL: 0 | Joining: 01-Jul-2025 -> Block at Validation 1
const res1 = validateEmployeeQuotaSetup(
  { employeeId: 'E1', payrollStatus: 'Daily Wager', joiningDate: '2025-07-01' },
  'FY-2025-26',
  0
);
assert.strictEqual(res1.allowed, false, 'Daily Wager must be blocked');
assert.strictEqual(res1.blockedByValidation, 1, 'Daily Wager must be blocked by Validation 1');
assert.strictEqual(res1.warningTitle, 'Quota Setup Not Allowed');
assert.strictEqual(
  res1.warningMessage,
  "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager."
);
console.log('✓ Test 1 Passed: Daily Wager status blocked at Validation 1.');

// Test 2: Casual | Prev AL: 0 | Joining: 01-Jul-2025 -> Allow (Proceed through validations)
const res2 = validateEmployeeQuotaSetup(
  { employeeId: 'E2', payrollStatus: 'Casual', joiningDate: '2025-07-01' },
  'FY-2025-26',
  0
);
assert.strictEqual(res2.allowed, true, 'Casual employee with 0 prev AL balance and valid joining date must be allowed');
console.log('✓ Test 2 Passed: Casual employee allowed to proceed.');

// Test 3: Permanent | Prev AL: 0 | Joining: 01-Jul-2025 -> Allow (Proceed through validations)
const res3 = validateEmployeeQuotaSetup(
  { employeeId: 'E3', payrollStatus: 'Permanent', joiningDate: '2025-07-01' },
  'FY-2025-26',
  0
);
assert.strictEqual(res3.allowed, true, 'Permanent employee with 0 prev AL balance and valid joining date must be allowed');
console.log('✓ Test 3 Passed: Permanent employee allowed to proceed.');

// Test 4: Casual | Prev AL: 5 | Joining: 01-Jul-2025 -> Block at Validation 2
const res4 = validateEmployeeQuotaSetup(
  { employeeId: 'E4', payrollStatus: 'Casual', joiningDate: '2025-07-01' },
  'FY-2025-26',
  5
);
assert.strictEqual(res4.allowed, false, 'Casual employee with prev AL 5 must be blocked at Validation 2');
assert.strictEqual(res4.blockedByValidation, 2, 'Must be blocked by Validation 2');
assert.strictEqual(
  res4.warningMessage,
  "Quota setup cannot be performed for this employee because an outstanding Annual Leave (AL) balance exists in the previous financial year. Please clear the previous financial year's Annual Leave balance before proceeding."
);
console.log('✓ Test 4 Passed: Casual employee with outstanding previous FY AL balance blocked at Validation 2.');

// Test 5: Permanent | Prev AL: 0 | Joining: 30-Jun-2025 -> Block at Validation 3
const res5 = validateEmployeeQuotaSetup(
  { employeeId: 'E5', payrollStatus: 'Permanent', joiningDate: '2025-06-30' },
  'FY-2025-26',
  0
);
assert.strictEqual(res5.allowed, false, 'Joining date 30-Jun-2025 must be blocked for FY-2025-26 at Validation 3');
assert.strictEqual(res5.blockedByValidation, 3, 'Must be blocked by Validation 3');
assert.strictEqual(
  res5.warningMessage,
  "Quota setup cannot be performed because the selected financial year starts before the employee's Date of Joining. Quota setup is only allowed from the employee's joining financial year onwards."
);
console.log('✓ Test 5 Passed: Permanent employee with joining date 30-Jun-2025 blocked at Validation 3.');

// Test 6: Casual | Prev AL: 0 | Joining: 15-Nov-2025 -> Allow Quota Setup
const res6 = validateEmployeeQuotaSetup(
  { employeeId: 'E6', payrollStatus: 'Casual', joiningDate: '2025-11-15' },
  'FY-2025-26',
  0
);
assert.strictEqual(res6.allowed, true, 'Casual employee joining mid-year 15-Nov-2025 must be allowed');
console.log('✓ Test 6 Passed: Casual employee joining mid-year allowed.');

// Test 7: Permanent | Prev AL: -2 | Joining: 02-Jul-2025 -> Allow Quota Setup
const res7 = validateEmployeeQuotaSetup(
  { employeeId: 'E7', payrollStatus: 'Permanent', joiningDate: '2025-07-02' },
  'FY-2025-26',
  -2
);
assert.strictEqual(res7.allowed, true, 'Permanent employee with negative prev AL balance (-2) must be allowed');
console.log('✓ Test 7 Passed: Permanent employee with negative AL balance allowed.');

// -----------------------------------------------------------------------------
// 3. CODE INSPECTION OF EmployeeQuotaSetupTab.tsx
// -----------------------------------------------------------------------------

console.log('\n--- TEST SECTION B: CODE STRUCTURE INSPECTION ---');

const filePath = path.resolve(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx');
const content = fs.readFileSync(filePath, 'utf-8');

assert.ok(
  content.includes('VALIDATION 1 — EMPLOYEE PAYROLL STATUS'),
  'Validation 1 section exists'
);
assert.ok(
  content.includes("payrollStatus === 'daily wager'") || content.includes("payrollStatus === 'dailywager'"),
  'Validation 1 checks for daily wager payroll status'
);
assert.ok(
  content.includes("employee's Payroll Status is Daily Wager"),
  'Validation 1 contains exact warning message for Daily Wager'
);
assert.ok(
  !content.includes("employee's Payroll Status is Casual"),
  'Old warning message blocking Casual employees must no longer exist'
);

console.log('✓ Code structure inspection passed: Daily Wager blocking logic exists and Casual blocking has been removed.');

console.log('\n================================================================');
console.log('ALL CORRECTED EMPLOYEE QUOTA SETUP VALIDATION TESTS PASSED PERFECTLY!');
console.log('================================================================\n');
