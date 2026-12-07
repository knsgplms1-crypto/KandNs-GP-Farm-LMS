import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  validateEmployeeJoiningDateForFY,
  type JoiningDateFYValidationDetails,
} from '../src/components/quota/quotaUtils';
import type { FinancialYear } from '../src/types';

console.log('=== RUNNING EMPLOYEE QUOTA SETUP VALIDATION & JOINING DATE FY TEST SUITE ===\n');

const sampleFinancialYears: FinancialYear[] = [
  {
    id: 'FY-2024-25',
    yearName: 'FY 2024-25',
    startDate: '2024-07-01',
    endDate: '2025-06-30',
    status: 'Closed',
    createdBy: 'System Default',
    createdDate: '2024-07-01T00:00:00.000Z',
  },
  {
    id: 'FY-2025-26',
    yearName: 'FY 2025-26',
    startDate: '2025-07-01',
    endDate: '2026-06-30',
    status: 'Closed',
    createdBy: 'System Default',
    createdDate: '2025-07-01T00:00:00.000Z',
  },
  {
    id: 'FY-2026-27',
    yearName: 'FY 2026-27',
    startDate: '2026-07-01',
    endDate: '2027-06-30',
    status: 'Current',
    isDefault: true,
    createdBy: 'System Default',
    createdDate: '2026-07-01T00:00:00.000Z',
  },
  {
    id: 'FY-2027-28',
    yearName: 'FY 2027-28',
    startDate: '2027-07-01',
    endDate: '2028-06-30',
    status: 'Upcoming',
    createdBy: 'System Default',
    createdDate: '2027-07-01T00:00:00.000Z',
  },
  {
    id: 'FY-2028-29',
    yearName: 'FY 2028-29',
    startDate: '2028-07-01',
    endDate: '2029-06-30',
    status: 'Upcoming',
    createdBy: 'System Default',
    createdDate: '2028-07-01T00:00:00.000Z',
  },
];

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
  joiningDetails?: JoiningDateFYValidationDetails;
}

function validateEmployeeQuotaSetup(
  emp: TestEmployee,
  selectedFYId: string,
  fys: FinancialYear[] = sampleFinancialYears
): QuotaValidationResult {
  // Validation 1: Payroll Status (Block Daily Wager; Allow Casual & Permanent)
  const payrollStatus = (emp.payrollStatus || '').trim().toLowerCase();
  if (payrollStatus === 'daily wager' || payrollStatus === 'dailywager') {
    return {
      allowed: false,
      blockedByValidation: 1,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage:
        "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager.",
    };
  }

  // Validation 2: Date of Joining vs Selected Financial Year
  if (!emp.joiningDate || !emp.joiningDate.trim()) {
    return {
      allowed: false,
      blockedByValidation: 2,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage:
        "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
    };
  }

  const joiningResult = validateEmployeeJoiningDateForFY(emp.joiningDate, selectedFYId, fys);
  if (!joiningResult.allowed) {
    return {
      allowed: false,
      blockedByValidation: 2,
      warningTitle: joiningResult.warningTitle,
      warningMessage: joiningResult.warningMessage,
      joiningDetails: joiningResult.joiningDetails,
    };
  }

  return { allowed: true };
}

// -----------------------------------------------------------------------------
// SECTION A: PRESERVED EXISTING VALIDATIONS (DAILY WAGER, CASUAL, PERMANENT, MISSING DOJ)
// -----------------------------------------------------------------------------
console.log('--- TEST SECTION A: PRESERVED VALIDATIONS ---');

const resDailyWager = validateEmployeeQuotaSetup(
  { employeeId: 'E1', payrollStatus: 'Daily Wager', joiningDate: '2025-07-01' },
  'FY-2025-26'
);
assert.strictEqual(resDailyWager.allowed, false);
assert.strictEqual(resDailyWager.blockedByValidation, 1);
assert.strictEqual(resDailyWager.warningTitle, 'Quota Setup Not Allowed');
assert.strictEqual(
  resDailyWager.warningMessage,
  "Quota setup cannot be performed for this employee because the employee's Payroll Status is Daily Wager."
);
assert.strictEqual(resDailyWager.joiningDetails, undefined);
console.log('✓ Daily Wager status blocked at Validation 1 with unchanged message.');

const resMissingDOJ = validateEmployeeQuotaSetup(
  { employeeId: 'E2', payrollStatus: 'Permanent', joiningDate: '' },
  'FY-2026-27'
);
assert.strictEqual(resMissingDOJ.allowed, false);
assert.strictEqual(resMissingDOJ.blockedByValidation, 2);
assert.strictEqual(
  resMissingDOJ.warningMessage,
  "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid."
);
console.log('✓ Missing Date of Joining blocked with unchanged message.');

const resCasual = validateEmployeeQuotaSetup(
  { employeeId: 'E3', payrollStatus: 'Casual', joiningDate: '2025-07-01' },
  'FY-2025-26'
);
assert.strictEqual(resCasual.allowed, true);
console.log('✓ Casual employee allowed.');

const resPermanent = validateEmployeeQuotaSetup(
  { employeeId: 'E4', payrollStatus: 'Permanent', joiningDate: '2025-11-15' },
  'FY-2025-26'
);
assert.strictEqual(resPermanent.allowed, true);
console.log('✓ Permanent employee joining mid-year allowed.');

// -----------------------------------------------------------------------------
// SECTION B: PRIMARY BUG FIX & ALL ACCEPTANCE TEST CASES (SECTION 10)
// -----------------------------------------------------------------------------
console.log('\n--- TEST SECTION B: ACCEPTANCE TEST CASES 1–5 ---');

// Test Case 1 — Primary Bug Fix (Joining Date: 03 March 2026 -> Joining FY: FY 2025-26)
for (const dojInput of ['2026-03-03', '03/03/2026']) {
  const tc1Fy2425 = validateEmployeeQuotaSetup(
    { employeeId: 'EMP-TC1', payrollStatus: 'Permanent', joiningDate: dojInput },
    'FY-2024-25'
  );
  assert.strictEqual(tc1Fy2425.allowed, false, `TC1 (${dojInput}): FY-2024-25 must NOT be allowed`);
  assert.strictEqual(tc1Fy2425.warningTitle, 'Quota Setup Not Allowed');
  assert.ok(tc1Fy2425.joiningDetails, 'TC1: Ineligible FY must include dynamic joiningDetails');
  assert.strictEqual(tc1Fy2425.joiningDetails.joiningDateDisplay, '03 March 2026');
  assert.strictEqual(tc1Fy2425.joiningDetails.selectedFYLabel, 'FY 2024-25');
  assert.strictEqual(tc1Fy2425.joiningDetails.eligibleFromFYLabel, 'FY 2025-26');
  assert.ok(tc1Fy2425.joiningDetails.reason.includes('FY 2025-26'));
  assert.ok(tc1Fy2425.joiningDetails.instruction.includes('FY 2025-26'));

  for (const allowedFY of ['FY-2025-26', 'FY-2026-27', 'FY-2027-28', 'FY-2028-29']) {
    const res = validateEmployeeQuotaSetup(
      { employeeId: 'EMP-TC1', payrollStatus: 'Permanent', joiningDate: dojInput },
      allowedFY
    );
    assert.strictEqual(res.allowed, true, `TC1 (${dojInput}): ${allowedFY} MUST be allowed`);
    assert.strictEqual(res.joiningDetails, undefined, `TC1 (${dojInput}): ${allowedFY} must not show warning`);
  }
}
console.log('✓ Test Case 1 Passed: 03 March 2026 -> FY 2024-25 blocked (with dynamic warning), FY 2025-26 / 2026-27 / 2027-28 / 2028-29 allowed.');

// Test Case 2 — Joining Date: 15 August 2025 -> Joining FY: FY 2025-26
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC2', payrollStatus: 'Casual', joiningDate: '2025-08-15' }, 'FY-2024-25').allowed,
  false
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC2', payrollStatus: 'Casual', joiningDate: '2025-08-15' }, 'FY-2025-26').allowed,
  true
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC2', payrollStatus: 'Casual', joiningDate: '2025-08-15' }, 'FY-2026-27').allowed,
  true
);
console.log('✓ Test Case 2 Passed: 15 August 2025 -> FY 2024-25 blocked, FY 2025-26 & 2026-27 allowed.');

// Test Case 3 — Joining Date: 30 June 2026 (Last day of FY 2025-26)
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC3', payrollStatus: 'Permanent', joiningDate: '2026-06-30' }, 'FY-2024-25').allowed,
  false
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC3', payrollStatus: 'Permanent', joiningDate: '2026-06-30' }, 'FY-2025-26').allowed,
  true
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC3', payrollStatus: 'Permanent', joiningDate: '2026-06-30' }, 'FY-2026-27').allowed,
  true
);
console.log('✓ Test Case 3 Passed: 30 June 2026 -> FY 2025-26 & 2026-27 allowed.');

// Test Case 4 — Joining Date: 01 July 2026 (First day of FY 2026-27)
const tc4Blocked = validateEmployeeQuotaSetup(
  { employeeId: 'EMP-TC4', payrollStatus: 'Permanent', joiningDate: '2026-07-01' },
  'FY-2025-26'
);
assert.strictEqual(tc4Blocked.allowed, false);
assert.strictEqual(tc4Blocked.joiningDetails?.joiningDateDisplay, '01 July 2026');
assert.strictEqual(tc4Blocked.joiningDetails?.selectedFYLabel, 'FY 2025-26');
assert.strictEqual(tc4Blocked.joiningDetails?.eligibleFromFYLabel, 'FY 2026-27');
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC4', payrollStatus: 'Permanent', joiningDate: '2026-07-01' }, 'FY-2026-27').allowed,
  true
);
console.log('✓ Test Case 4 Passed: 01 July 2026 -> FY 2025-26 blocked (with dynamic FY 2026-27 warning), FY 2026-27 allowed.');

// Test Case 5 — Joining Date: 10 January 2027 (Mid FY 2026-27)
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC5', payrollStatus: 'Casual', joiningDate: '2027-01-10' }, 'FY-2025-26').allowed,
  false
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC5', payrollStatus: 'Casual', joiningDate: '2027-01-10' }, 'FY-2026-27').allowed,
  true
);
assert.strictEqual(
  validateEmployeeQuotaSetup({ employeeId: 'EMP-TC5', payrollStatus: 'Casual', joiningDate: '2027-01-10' }, 'FY-2027-28').allowed,
  true
);
console.log('✓ Test Case 5 Passed: 10 January 2027 -> FY 2025-26 blocked, FY 2026-27 & 2027-28 allowed.');

// -----------------------------------------------------------------------------
// SECTION C: CODE INSPECTION OF EmployeeQuotaSetupTab.tsx
// -----------------------------------------------------------------------------
console.log('\n--- TEST SECTION C: CODE STRUCTURE INSPECTION ---');

const filePath = path.resolve(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx');
const content = fs.readFileSync(filePath, 'utf-8');

assert.ok(content.includes('VALIDATION 1 — EMPLOYEE PAYROLL STATUS'), 'Validation 1 section exists');
assert.ok(content.includes("employee's Payroll Status is Daily Wager"), 'Validation 1 message preserved');
assert.ok(content.includes('VALIDATION 2 — DATE OF JOINING VS. SELECTED FINANCIAL YEAR'), 'Validation 2 section exists');
assert.ok(content.includes('validateEmployeeJoiningDateForFY'), 'Uses validateEmployeeJoiningDateForFY helper');
assert.ok(content.includes('validationWarning.joiningDetails'), 'Renders structured dynamic joiningDetails warning');
assert.ok(!content.includes('getPreviousFYALBalance'), 'Previous FY AL balance helper remains removed');

console.log('✓ Code structure inspection passed.');
console.log('\n================================================================');
console.log('ALL EMPLOYEE QUOTA SETUP JOINING DATE FY TESTS PASSED!');
console.log('================================================================\n');
