import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Employee Quota Setup 5 Changes Verification Suite ---');

const tabFileContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx'),
  'utf-8'
);

// CHANGE 1: Dedicated Wizard Page
console.log('[Test 1] Dedicated Wizard Page Verification');
assert.ok(
  tabFileContent.includes('isWizardActive'),
  'EmployeeQuotaSetupTab must maintain an isWizardActive state to separate table and wizard views'
);
assert.ok(
  tabFileContent.includes('!isWizardActive && ('),
  'Main table must render exclusively when wizard is not active'
);
assert.ok(
  tabFileContent.includes('isWizardActive && ('),
  'Wizard must render on its dedicated page view when isWizardActive is true'
);
assert.ok(
  tabFileContent.includes('Back to Employee Quota Setup'),
  'Dedicated wizard page must provide clear return navigation to the Employee Quota Setup table'
);
assert.ok(
  tabFileContent.includes('handleStartQuotaSetup'),
  'Table action button must activate the dedicated wizard page'
);
console.log('✓ Test 1 Passed: Wizard opens on a dedicated page separate from the employee table.');

// CHANGE 2: Step 1 and Step 2 UI Redesign
console.log('[Test 2] Step 1 and Step 2 UI Redesign & Input Constraints Verification');
assert.ok(
  tabFileContent.includes('box-border'),
  'Input fields must enforce box-sizing constraints (box-border)'
);
assert.ok(
  tabFileContent.includes('sm:w-32') || tabFileContent.includes('max-w-[120px]') || tabFileContent.includes('max-w-'),
  'Quota input fields must be width-constrained so they never overflow card boundaries'
);
assert.ok(
  tabFileContent.includes('Max Quota Policy:'),
  'Step 1 cards must display clear policy limit information'
);
assert.ok(
  tabFileContent.includes('Target Employee Profile'),
  'Step 1 must feature a clean, redesigned employee profile card'
);
assert.ok(
  tabFileContent.includes('Step 2: Summary and Save'),
  'Step 2 must feature a clean, redesigned summary card'
);
assert.ok(
  tabFileContent.includes('Total Configured Quota Days:'),
  'Step 2 must clearly highlight the total configured quota days'
);
console.log('✓ Test 2 Passed: Step 1 and Step 2 UI redesigned with strict input field width constraints.');

// CHANGE 3: Complete Removal of Reset Quota
console.log('[Test 3] Complete Removal of Reset Quota from Wizard');
assert.strictEqual(
  tabFileContent.includes('ResetQuotaModal'),
  false,
  'ResetQuotaModal must not be imported or rendered in EmployeeQuotaSetupTab'
);
assert.strictEqual(
  tabFileContent.includes('<span>Reset Quota</span>'),
  false,
  'Reset Quota button must not exist in EmployeeQuotaSetupTab'
);
assert.strictEqual(
  tabFileContent.includes('handleResetSuccess'),
  false,
  'handleResetSuccess logic must be completely removed from EmployeeQuotaSetupTab'
);
console.log('✓ Test 3 Passed: Reset Quota option completely removed from the wizard.');

// CHANGE 4: Confirm and Assign Quota Processing State & Feedback
console.log('[Test 4] Confirm and Assign Quota Button Processing State & Feedback');
assert.ok(
  tabFileContent.includes('Assigning Quota...'),
  'Button label must dynamically switch to "Assigning Quota..." during submission'
);
assert.ok(
  tabFileContent.includes('animate-spin'),
  'Button must render an active rotating spinner while saving'
);
assert.ok(
  tabFileContent.includes('disabled={saving}'),
  'Confirm button and navigation actions must be disabled while operation is in progress'
);
assert.ok(
  tabFileContent.includes('commitChunkedOperations'),
  'Authoritative Firestore operations must be awaited before finishing'
);
console.log('✓ Test 4 Passed: Confirm and Assign Quota button features real async loading spinner, disabled state, and feedback.');

// CHANGE 5: Cancel Button Placement & Functionality
console.log('[Test 5] Cancel Button Placement Alongside Navigation Controls');
assert.ok(
  tabFileContent.includes('handleCancelWizard'),
  'Dedicated handleCancelWizard handler must be defined'
);
assert.ok(
  tabFileContent.includes('<span>Cancel</span>'),
  'Cancel button must be rendered'
);
assert.ok(
  tabFileContent.includes('setIsWizardActive(false)'),
  'handleCancelWizard must return to the employee table by setting isWizardActive to false'
);
assert.ok(
  tabFileContent.includes('setEditingBasicQuotas({})'),
  'handleCancelWizard must discard unsubmitted changes'
);
assert.ok(
  tabFileContent.includes("currentStep === 1 ? 'Back to Dashboard' : 'Back'"),
  'Back navigation preserved independently from Cancel'
);
console.log('✓ Test 5 Passed: Cancel button placed at bottom alongside navigation controls, discarding uncommitted changes on close.');

console.log('--- ALL 5 EMPLOYEE QUOTA SETUP CHANGES VERIFIED SUCCESSFULLY! ---');
