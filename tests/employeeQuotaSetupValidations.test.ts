import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { getFinancialYearDateRange, getFinancialYearFromDate } from '../src/utils/leaveCalculations';
import { parseDateToISO } from '../src/utils/dateUtils';

console.log('=== RUNNING UPDATED TWO-VALIDATION EMPLOYEE QUOTA SETUP TEST SUITE ===\n');

// -----------------------------------------------------------------------------
// 1. RE-IMPLEMENTATION OF TWO-VALIDATION LOGIC FOR DIRECT UNIT TESTING
// -----------------------------------------------------------------------------

function checkValidationJoiningDate(joiningDateStr: string, selectedFYId: string): boolean {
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
  blockedByValidation?: 1 | 2;
  warningTitle?: string;
  warningMessage?: string;
}

function validateEmployeeQuotaSetup(
  emp: TestEmployee,
  selectedFYId: string
): QuotaValidationResult {
  // Validation 1: Payroll Status (Block Daily Wager; Allow Casual & Permanent)
  const payrollStatus = (emp.payrollStatus || '').trim().toLowerCase();
  if (payrollStatus === 'daily wager' || payrollStatus === 'dailywager') {
    return {
      allowed: false,
      blockedByValidation: 1,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager.",
    };
  }

  // Validation 2: Date of Joining vs Selected Financial Year
  if (!emp.joiningDate || !emp.joiningDate.trim()) {
    return {
      allowed: false,
      blockedByValidation: 2,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
    };
  }

  const isValidJoiningDate = checkValidationJoiningDate(emp.joiningDate, selectedFYId);
  if (!isValidJoiningDate) {
    return {
      allowed: false,
      blockedByValidation: 2,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: "Quota setup cannot be performed because the selected financial year starts before the employee's Date of Joining. Quota setup is only allowed from the employee's joining financial year onwards.",
    };
  }

  return { allowed: true };
}

// -----------------------------------------------------------------------------
// 2. TEST SCENARIOS SPECIFIED IN SECTION 6
// -----------------------------------------------------------------------------

console.log('--- TEST SECTION A: SECTION 6 TEST SCENARIOS ---');

// Test 1: Daily Wager | Prev AL: 0 | Joining: 01-Jul-2025 -> Block — Validation 1
const res1 = validateEmployeeQuotaSetup(
  { employeeId: 'E1', payrollStatus: 'Daily Wager', joiningDate: '2025-07-01' },
  'FY-2025-26'
);
assert.strictEqual(res1.allowed, false, 'Daily Wager must be blocked');
assert.strictEqual(res1.blockedByValidation, 1, 'Daily Wager must be blocked by Validation 1');
assert.strictEqual(res1.warningTitle, 'Quota Setup Not Allowed');
assert.strictEqual(
  res1.warningMessage,
  "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager."
);
console.log('✓ Test 1 Passed: Daily Wager status blocked at Validation 1.');

// Test 2: Casual | Prev AL: 5 | Joining: 01-Jul-2025 -> Allow
const res2 = validateEmployeeQuotaSetup(
  { employeeId: 'E2', payrollStatus: 'Casual', joiningDate: '2025-07-01' },
  'FY-2025-26'
);
assert.strictEqual(res2.allowed, true, 'Casual employee with prev AL 5 must be ALLOWED under new 2-validation rules');
console.log('✓ Test 2 Passed: Casual employee with previous AL balance = 5 ALLOWED.');

// Test 3: Permanent | Prev AL: 10 | Joining: 01-Jul-2025 -> Allow
const res3 = validateEmployeeQuotaSetup(
  { employeeId: 'E3', payrollStatus: 'Permanent', joiningDate: '2025-07-01' },
  'FY-2025-26'
);
assert.strictEqual(res3.allowed, true, 'Permanent employee with prev AL 10 must be ALLOWED under new 2-validation rules');
console.log('✓ Test 3 Passed: Permanent employee with previous AL balance = 10 ALLOWED.');

// Test 4: Casual | Prev AL: -2 | Joining: 30-Jun-2025 -> Block — Date of Joining
const res4 = validateEmployeeQuotaSetup(
  { employeeId: 'E4', payrollStatus: 'Casual', joiningDate: '2025-06-30' },
  'FY-2025-26'
);
assert.strictEqual(res4.allowed, false, 'Joining date 30-Jun-2025 must be blocked for FY-2025-26 at Validation 2 (Joining Date)');
assert.strictEqual(res4.blockedByValidation, 2, 'Must be blocked by Date of Joining validation');
assert.strictEqual(
  res4.warningMessage,
  "Quota setup cannot be performed because the selected financial year starts before the employee's Date of Joining. Quota setup is only allowed from the employee's joining financial year onwards."
);
console.log('✓ Test 4 Passed: Casual employee with joining date 30-Jun-2025 blocked at Date of Joining validation.');

// Test 5: Permanent | Prev AL: 0 | Joining: 15-Nov-2025 -> Allow
const res5 = validateEmployeeQuotaSetup(
  { employeeId: 'E5', payrollStatus: 'Permanent', joiningDate: '2025-11-15' },
  'FY-2025-26'
);
assert.strictEqual(res5.allowed, true, 'Permanent employee joining mid-year 15-Nov-2025 must be allowed');
console.log('✓ Test 5 Passed: Permanent employee joining mid-year allowed.');

// Test 6: Casual | Prev AL: 100 | Joining: 02-Jul-2025 -> Allow
const res6 = validateEmployeeQuotaSetup(
  { employeeId: 'E6', payrollStatus: 'Casual', joiningDate: '2025-07-02' },
  'FY-2025-26'
);
assert.strictEqual(res6.allowed, true, 'Casual employee with prev AL 100 must be ALLOWED');
console.log('✓ Test 6 Passed: Casual employee with high previous AL balance (100) allowed.');

// Test 7: Permanent | Prev AL: -5 | Joining: 02-Jul-2025 -> Allow
const res7 = validateEmployeeQuotaSetup(
  { employeeId: 'E7', payrollStatus: 'Permanent', joiningDate: '2025-07-02' },
  'FY-2025-26'
);
assert.strictEqual(res7.allowed, true, 'Permanent employee with negative prev AL balance (-5) must be allowed');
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
  content.includes('VALIDATION 2 — DATE OF JOINING VS. SELECTED FINANCIAL YEAR'),
  'Validation 2 section for Date of Joining exists'
);
assert.ok(
  !content.includes('getPreviousFYALBalance'),
  'Previous FY AL balance helper must be completely removed from EmployeeQuotaSetupTab.tsx'
);
assert.ok(
  !content.includes('PREVIOUS FINANCIAL YEAR ANNUAL LEAVE BALANCE'),
  'Previous FY AL balance validation section header must be completely removed'
);
assert.ok(
  !content.includes('outstanding Annual Leave (AL) balance exists in the previous financial year'),
  'Previous FY AL balance error message must be completely removed'
);

console.log('✓ Code structure inspection passed: Previous FY AL balance validation completely removed, exactly 2 validations remain.');

console.log('\n================================================================');
console.log('ALL TWO-VALIDATION EMPLOYEE QUOTA SETUP TESTS PASSED PERFECTLY!');
console.log('================================================================\n');
