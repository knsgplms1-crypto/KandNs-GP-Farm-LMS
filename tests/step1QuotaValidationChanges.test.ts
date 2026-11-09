import { readFileSync } from 'fs';
import { resolve } from 'path';

function runStep1QuotaValidationTests() {
  console.log('=== RUNNING STEP 1 ASSIGN LEAVE WIZARD QUOTA VALIDATION TESTS ===\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName} ${detail ? `(${detail})` : ''}`);
      failed++;
    }
  }

  const wizardPath = resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
  const wizardContent = readFileSync(wizardPath, 'utf-8');

  // Test 1 & 2: Warning message replacement
  const targetWarningMessage = 'Cards Leave quota for Selected financial year of this employee is not configured';
  const oldTitle = '<span>Leave Quota Not Configured</span>';
  const oldDesc = 'Leave Assignment cannot proceed because the selected employee\'s quota has not been configured';

  assert(
    wizardContent.includes(targetWarningMessage),
    'Test 1 & 2: Exact new warning message text exists in AssignLeaveWizard.tsx'
  );
  assert(
    !wizardContent.includes(oldTitle) && !wizardContent.includes(oldDesc),
    'Test 1 & 2: Old warning title and descriptive paragraph have been completely removed from Step 1 UI'
  );

  // Test 2 & 3: Navigation to Step 2 when quota is not configured
  // Check that validateStep1 does NOT block navigation when quota is missing
  const validateStep1Match = wizardContent.match(/const validateStep1 = \(\) => {([\s\S]*?)};/);
  assert(
    Boolean(validateStep1Match),
    'Test 2 & 3: validateStep1 function located in AssignLeaveWizard.tsx'
  );

  if (validateStep1Match) {
    const validateStep1Body = validateStep1Match[1];
    assert(
      !validateStep1Body.includes('isQuotaConfigured') && !validateStep1Body.includes('Leave Quota Not Configured'),
      'Test 2 & 3: missing-quota validation check has been removed from validateStep1()'
    );
    assert(
      validateStep1Body.includes('selectedEmployee') &&
      validateStep1Body.includes('leaveStartDate') &&
      validateStep1Body.includes('currentFYStartDate') &&
      validateStep1Body.includes('comprehensiveOverlap'),
      'Test 4: Unrelated mandatory-field validations (selected employee, valid start date, FY boundary, overlap) remain intact in validateStep1()'
    );
  }

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runStep1QuotaValidationTests();
