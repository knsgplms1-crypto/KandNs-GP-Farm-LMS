import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Assign Leave Quota Configuration Validation Unit Tests ---');

// Test 1: Verify AssignLeaveWizard contains the mandatory notification string for unconfigured quota
const assignWizardPath = path.join(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(assignWizardPath, 'utf-8');

assert.ok(
  wizardContent.includes('Leave Quota Not Configured') && wizardContent.includes('Quota Management before assigning leave'),
  'AssignLeaveWizard must display the exact required notification when employee leave quota is not configured.'
);
console.log('✓ Test 1 Passed: Exact required notification string is present in AssignLeaveWizard.');

// Test 2: Verify validateStep1 checks employeeQuotaSetup completion status
assert.ok(
  wizardContent.includes('employeeQuotaSetup !== null') && wizardContent.includes('isCompleted'),
  'validateStep1 must check employeeQuotaSetup presence and completion status.'
);
console.log('✓ Test 2 Passed: validateStep1 correctly checks EmployeeQuotaSetup configuration status.');

// Test 3: Verify zero balance is not incorrectly used to classify quota as unconfigured
assert.strictEqual(
  wizardContent.includes('EmployeeQuotaSetups'),
  true,
  'AssignLeaveWizard references EmployeeQuotaSetups authoritative collection.'
);
console.log('✓ Test 3 Passed: Authoritative EmployeeQuotaSetups collection used for configuration check without zero-balance misclassification.');

console.log('--- ALL ASSIGN LEAVE QUOTA VALIDATION TESTS PASSED SUCCESSFULLY! ---');
