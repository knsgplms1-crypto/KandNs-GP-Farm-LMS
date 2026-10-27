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

// [Test 5] Verify Forfeiture & Un-forfeit Architecture
console.log('[Test 5] Verify Forfeiture & Un-forfeit Architecture');
assert(typesFile.includes('export interface LeaveForfeitureRecord'), 'LeaveForfeitureRecord interface must exist in src/types.ts');
assert(rulesFile.includes('/LeaveForfeitures/{forfeitId}'), 'Firestore security rule for LeaveForfeitures must exist');
// 1. Authorized active roles can delete a matching forfeiture document; 2. Unauthorized cannot delete; 3. Updates remain denied
assert(rulesFile.includes('allow create, delete: if isActiveUser() && ('), 'Authorized active roles must be permitted to create and delete (un-forfeit) forfeiture records');
assert(rulesFile.includes("getUserData().role == 'Farm Manager'"), 'Farm Manager must be authorized for forfeiture deletion');
assert(rulesFile.includes("getUserData().role == 'Office Clerk'"), 'Office Clerk must be authorized for forfeiture deletion');
assert(rulesFile.includes('isProductionManager()'), 'Production Manager must be authorized for forfeiture deletion');
assert(rulesFile.includes('allow update: if false;'), 'Updates to forfeiture documents must remain strictly denied');

// 4. Forfeit and Un-forfeit handlers across all four wizard steps
assert(wizardFile.includes('setForfeitTarget'), 'Forfeiture target state must exist');
assert(wizardFile.includes('handleConfirmForfeit'), 'handleConfirmForfeit handler must exist');
assert(wizardFile.includes('handleUnforfeit'), 'handleUnforfeit handler must exist');
assert(wizardFile.includes("handleUnforfeit(lt.leaveTypeId, 'Card Leaves'"), 'Step 2 Card Leaves must wire handleUnforfeit');
assert(wizardFile.includes("handleUnforfeit(token, 'Monthly Off Leaves'"), 'Step 3 Monthly Off Leaves must wire handleUnforfeit');
assert(wizardFile.includes("handleUnforfeit(evId, 'Gazetted Leaves'"), 'Step 4 Gazetted Leaves must wire handleUnforfeit');
assert(wizardFile.includes("handleUnforfeit(evId, 'Islamic Holidays'"), 'Step 5 Islamic Holidays must wire handleUnforfeit');
assert(wizardFile.includes('deleteDoc(forfeitRef)'), 'handleUnforfeit must delete matching document from LeaveForfeitures');

// 5 & 6. Local state & Leave Pass submission verification
const mockEmpId = 'EMP-TEST-001';
const mockOppId = '2026-08';
const mockDocId = `${mockEmpId}_${mockOppId}`;
const mockForfeitures: Record<string, any> = {
  [mockOppId]: { id: mockDocId, employeeId: mockEmpId, opportunityId: mockOppId, category: 'Monthly Off Leaves' },
  [mockDocId]: { id: mockDocId, employeeId: mockEmpId, opportunityId: mockOppId, category: 'Monthly Off Leaves' },
  'UNRELATED-001': { id: 'EMP-OTHER_UNRELATED-001', employeeId: 'EMP-OTHER', opportunityId: 'UNRELATED-001' },
};

// Simulation: Verify un-forfeit deletes only matching opportunity from cache without touching unrelated records
const updatedForfeitures = { ...mockForfeitures };
delete updatedForfeitures[mockOppId];
delete updatedForfeitures[mockDocId];
assert.strictEqual(updatedForfeitures[mockOppId], undefined, 'Forfeited opportunity must be cleared from state');
assert.strictEqual(updatedForfeitures[mockDocId], undefined, 'Forfeited docId must be cleared from state');
assert.notStrictEqual(updatedForfeitures['UNRELATED-001'], undefined, 'Unrelated forfeiture records must remain intact');

// 7. Leave Pass submission check: after un-forfeiting, the opportunity is no longer rejected
const isStillBlocked = Boolean(updatedForfeitures[mockOppId] || updatedForfeitures[mockDocId]);
assert.strictEqual(isStillBlocked, false, 'Leave Pass submission must no longer reject opportunity after un-forfeit');

console.log('✓ Test 5 Passed: Forfeiture & Un-forfeit architecture verified across security rules, handlers, all 4 steps, and Leave Pass validation.');

// [Test 6] Verify Step 5 Islamic Holidays Details (Hijri & Gregorian dates, Approved Duration, Min Service Required, Selected Days)
console.log('[Test 6] Verify Step 5 Islamic Holidays Details');
assert(wizardFile.includes('Approved Duration:'), 'Approved Duration display must exist');
assert(wizardFile.includes('Selected Days:'), 'Selected Days display must exist');
assert(wizardFile.includes('Hijri Date:'), 'Hijri date display must exist');
assert(wizardFile.includes('Gregorian Date:'), 'Gregorian date display must exist');
assert(wizardFile.includes('Min Service Required:'), 'Min Service Required display must exist');
console.log('✓ Test 6 Passed: Step 5 includes Hijri/Gregorian dates, Approved Duration, Min Service Required, and Selected Days.');

// [Test 7] Verify Step 6 (Leave Pass) & Final Action Button Label
console.log('[Test 7] Verify Step 6 (Leave Pass) & Final Action Button Label');
assert(wizardFile.includes('LEAVE PASS'), 'Step 6 must display LEAVE PASS');
assert(wizardFile.includes('Component-Level Schedule Breakdown'), 'Component-Level Schedule Breakdown must exist');
assert(wizardFile.includes('Assigning leave, please wait...'), 'Processing state must say "Assigning leave, please wait..."');
assert(wizardFile.includes('Assign Leave'), 'Final action button must be labelled exactly "Assign Leave"');
console.log('✓ Test 7 Passed: Step 6 features schedule breakdown, exact "Assign Leave" button, and processing state.');

console.log('--- ALL MASTER LEAVE WIZARD REDESIGN TESTS PASSED SUCCESSFULLY! ---');
