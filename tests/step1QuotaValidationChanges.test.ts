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

  // Test 1: Old Step 1 subtitle removed
  assert(
    !wizardContent.includes('Select the employee and specify starting dates and authorization parameters'),
    'Test 1: Old Step 1 subtitle has been completely removed'
  );

  // Test 2: Employee Status removed from Employee Information section while Duty Status remains
  const step1CardMatch = wizardContent.match(/\{\/\* Selected Employee Card \*\/\}([\s\S]*?)\{\/\* Leave Parameters \*\/\}/);
  assert(Boolean(step1CardMatch), 'Test 2: Selected Employee Card section located');
  if (step1CardMatch) {
    const cardSection = step1CardMatch[1];
    assert(
      !cardSection.includes('Employee Status:'),
      'Test 2a: Employee Status field has been removed from Employee Information section'
    );
    assert(
      cardSection.includes('Duty Status:') &&
      cardSection.includes('Assigned Farm:') &&
      cardSection.includes('Designation:') &&
      cardSection.includes('Joining Date:'),
      'Test 2b: Assigned Farm, Designation, Duty Status, and Joining Date fields exist'
    );

    // Test 3: Labels black & bold, Values dark blue (#2563EB) & semi-bold
    assert(
      (cardSection.match(/font-bold text-\[#000000\].*?(Assigned Farm:|Designation:|Duty Status:|Joining Date:)/g) || []).length === 4,
      'Test 3a: All four employee information labels use black (#000000) and bold styling'
    );
    assert(
      (cardSection.match(/font-semibold text-\[#2563EB\]/g) || []).length === 4,
      'Test 3b: All four employee information values use dark blue (#2563EB) and semi-bold styling'
    );

    // Test 4: Assigned Farm displays actual farm name via getEmployeeFarmName
    assert(
      cardSection.includes('getEmployeeFarmName(selectedEmployee)'),
      'Test 4: Assigned Farm displays actual farm name resolved from Farms collection'
    );

    // Test 5: Joining Date displays DD-MMM-YYYY format via formatPeriodDate
    assert(
      cardSection.includes('formatPeriodDate(selectedEmployee.joiningDate)'),
      'Test 5: Joining Date uses DD-MMM-YYYY format (formatPeriodDate)'
    );

    // Test 6: Redesigned Quota Setup & Remaining Balance layout
    assert(
      cardSection.includes('Quota Setup ({targetFYId})') &&
      cardSection.includes('Configured') &&
      cardSection.includes('Remaining Balance:') &&
      cardSection.includes('AL:') &&
      cardSection.includes('CL:') &&
      cardSection.includes('SL:') &&
      cardSection.includes('font-bold text-[#2563EB]'),
      'Test 6: Quota Setup ({targetFYId}), Configured badge, Remaining Balance heading, and AL/CL/SL horizontal row with bold dark blue values exist'
    );

    // Test 7: Dynamic Warning — Leave Quota Not Configured
    const oldWarningMessage = 'Cards Leave quota for Selected financial year of this employee is not configured';
    const oldDesc = "Leave Assignment cannot proceed because the selected employee's quota has not been configured";
    assert(
      !wizardContent.includes(oldWarningMessage) && !wizardContent.includes(oldDesc),
      'Test 7a: Old static warning text and blocking description removed'
    );
    assert(
      cardSection.includes('Leave Quota Not Configured') &&
      cardSection.includes('Leave quota has not been configured for the selected employee for Financial Year ({targetFYId}).'),
      'Test 7b: Dynamic warning heading and Financial Year message exist in Step 1'
    );
  }

  // Test 8: Navigation to Step 2 remains accessible when quota is not configured
  const validateStep1Match = wizardContent.match(/const validateStep1 = \(\) => {([\s\S]*?)};/);
  assert(
    Boolean(validateStep1Match),
    'Test 8a: validateStep1 function located in AssignLeaveWizard.tsx'
  );

  if (validateStep1Match) {
    const validateStep1Body = validateStep1Match[1];
    assert(
      !validateStep1Body.includes('isQuotaConfigured') && !validateStep1Body.includes('Leave Quota Not Configured'),
      'Test 8b: missing-quota validation check is NOT in validateStep1()'
    );
    assert(
      validateStep1Body.includes('selectedEmployee') &&
      validateStep1Body.includes('leaveStartDate') &&
      validateStep1Body.includes('currentFYStartDate') &&
      validateStep1Body.includes('comprehensiveOverlap'),
      'Test 8c: Mandatory-field validations (selected employee, valid start date, FY boundary, overlap) remain intact in validateStep1()'
    );
  }

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runStep1QuotaValidationTests();
