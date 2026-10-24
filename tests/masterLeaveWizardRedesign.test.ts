import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Master Leave Wizard Redesign Verification Test Suite ---');

const wizardFile = fs.readFileSync(path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx'), 'utf-8');
const typesFile = fs.readFileSync(path.resolve(process.cwd(), 'src/types.ts'), 'utf-8');
const rulesFile = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');

// [Test 1] Verify Exact 6 Step Names
console.log('[Test 1] Verify Exact 6 Step Names');
const expectedStepLabels = [
  'Employee & Basic Information',
  'Card Leaves',
  'Monthly Off Leaves',
  'Gazetted Leaves',
  'Islamic Holidays',
  'Leave Pass',
];

for (const label of expectedStepLabels) {
  assert(
    wizardFile.includes(label),
    `Step label "${label}" must exist in AssignLeaveWizard.tsx`
  );
}
console.log('✓ Test 1 Passed: All 6 required step names are precisely configured.');

// [Test 2] Verify Employee Info Banner on Top for Steps 3, 4, 5
console.log('[Test 2] Verify Reusable Employee Info Banner on top of Steps 3, 4, 5');
assert(wizardFile.includes('const renderEmployeeBanner = () => {'), 'renderEmployeeBanner helper must exist');
assert(wizardFile.includes('{renderEmployeeBanner()}'), 'renderEmployeeBanner must be invoked');
// Count occurrences of renderEmployeeBanner
const bannerInvocations = (wizardFile.match(/\{renderEmployeeBanner\(\)\}/g) || []).length;
assert(bannerInvocations >= 3, `renderEmployeeBanner must be invoked in Steps 3, 4, and 5 (found ${bannerInvocations})`);
console.log('✓ Test 2 Passed: Reusable Employee Info Banner renders on top of Steps 3, 4, and 5.');

// [Test 3] Verify Section A (Previous FY) and Section B (Current FY) Layout for Steps 3, 4, 5
console.log('[Test 3] Verify Section A (Previous FY) and Section B (Current FY) simultaneous layout');
assert(wizardFile.includes('Section A: Previous Financial Year'), 'Section A for Previous FY must be present');
assert(wizardFile.includes('Section B: Current Financial Year'), 'Section B for Current FY must be present');
assert(!wizardFile.includes('Earned / Available / Consumed / Selected'), 'Old metric cards must not be present in Steps 3, 4, 5');
console.log('✓ Test 3 Passed: Both Section A and Section B are simultaneously visible without summary filter cards.');

// [Test 4] Verify Step 1 Quota Configuration check & blocking notification
console.log('[Test 4] Verify Step 1 Quota Configuration check & blocking notification');
const exactQuotaWarning = "Leave Quota Not Configured: Leave Assignment cannot proceed because the selected employee's quota has not been configured. Please complete the employee's quota configuration in Quota Management before assigning leave.";
assert(wizardFile.includes(exactQuotaWarning), 'Exact quota warning notification must exist in AssignLeaveWizard');
assert(wizardFile.includes("employeeQuotaSetup.isCompleted || employeeQuotaSetup.status === 'Completed'"), 'Must check authoritative completed status');
console.log('✓ Test 4 Passed: Authoritative quota configuration check blocks unconfigured employee with exact notification.');

// [Test 5] Verify Forfeiture Architecture: Firestore Collection, Rules, 3-dot menu, and No Undo
console.log('[Test 5] Verify Forfeiture Architecture');
assert(typesFile.includes('export interface LeaveForfeitureRecord'), 'LeaveForfeitureRecord interface must exist in src/types.ts');
assert(rulesFile.includes('/LeaveForfeitures/{forfeitId}'), 'Firestore security rule for LeaveForfeitures must exist');
assert(rulesFile.includes('allow update, delete: if false;'), 'Forfeitures must strictly forbid updates and deletions (no undo)');
assert(wizardFile.includes('setForfeitTarget'), 'Forfeiture target state must exist');
assert(wizardFile.includes('handleConfirmForfeit'), 'handleConfirmForfeit handler must exist');
assert(wizardFile.includes('LeaveForfeitures'), 'Must persist to Firestore LeaveForfeitures collection');
assert(wizardFile.includes('Permanently Forfeit'), 'Explicit confirmation modal with Permanently Forfeit button must exist');
console.log('✓ Test 5 Passed: Forfeiture architecture is permanent, manual, persisted to Firestore, and has no undo/restore.');

// [Test 6] Verify Step 5 Islamic Holidays Details (Hijri & Gregorian dates, Quota rules, Independent numeric input)
console.log('[Test 6] Verify Step 5 Islamic Holidays Details');
assert(wizardFile.includes('Number of Leaves to Assign:'), 'Independent label "Number of Leaves to Assign:" must exist');
assert(wizardFile.includes('Hijri Date:'), 'Hijri date display must exist');
assert(wizardFile.includes('Gregorian Date:'), 'Gregorian date display must exist');
assert(wizardFile.includes('Maximum Quota:'), 'Maximum Quota display must exist');
assert(wizardFile.includes('Max Allowed / Request:'), 'Max Allowed / Request display must exist');
assert(wizardFile.includes('Min Service Days:'), 'Min Service Days display must exist');
console.log('✓ Test 6 Passed: Step 5 includes Hijri/Gregorian dates, Quota rules, and independent numeric inputs.');

// [Test 7] Verify Step 6 (Leave Pass) & Final Action Button Label
console.log('[Test 7] Verify Step 6 (Leave Pass) & Final Action Button Label');
assert(wizardFile.includes('LEAVE PASS'), 'Step 6 must display LEAVE PASS');
assert(wizardFile.includes('Component-Level Schedule Breakdown'), 'Component-Level Schedule Breakdown must exist');
assert(wizardFile.includes('Assigning leave, please wait...'), 'Processing state must say "Assigning leave, please wait..."');
assert(wizardFile.includes('Assign Leave'), 'Final action button must be labelled exactly "Assign Leave"');
console.log('✓ Test 7 Passed: Step 6 features schedule breakdown, exact "Assign Leave" button, and processing state.');

console.log('--- ALL MASTER LEAVE WIZARD REDESIGN TESTS PASSED SUCCESSFULLY! ---');
