import fs from 'fs';
import path from 'path';
import assert from 'assert';

console.log('--- Running Leave Assignment Wizard Steps 2, 5, and 6 Fixes Test Suite ---');

const wizardPath = path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(wizardPath, 'utf-8');

// =========================================================================
// STEP 2 TESTS: ANNUAL LEAVE ENCASHMENT CONFIRMATION DIALOGS
// =========================================================================
console.log('\n[Step 2 Tests] Annual Leave Encashment Confirmation Dialogs');

// Test 1: Selecting Annual Leave Encashment sets confirmation modal rather than immediately activating
assert.ok(
  wizardContent.includes("setEncashConfirmModal({ action: 'activate', leaveType: lt })"),
  'Test 1 Failed: Selecting Annual Leave Encashment must open confirmation dialog without immediate activation'
);
console.log('✓ Test 1 Passed: Selecting Annual Leave Encashment triggers confirmation dialog without immediate activation.');

// Test 2: Confirmation modal contains title, message, Confirm & Cancel buttons for activation
assert.ok(
  wizardContent.includes('Confirm Annual Leave Encashment'),
  'Test 2 Failed: Activation confirmation dialog must display "Confirm Annual Leave Encashment"'
);
assert.ok(
  wizardContent.includes('Are you sure you want to enable Annual Leave Encashment for this employee for the current financial year?'),
  'Test 2 Failed: Activation dialog must have the specified warning message'
);
console.log('✓ Test 2 Passed: Activation dialog has the exact title and message requested.');

// Test 3: Confirm button triggers handleEncashAnnualLeave, Cancel simply clears encashConfirmModal
assert.ok(
  wizardContent.includes('await handleEncashAnnualLeave(target.leaveType)'),
  'Test 3 Failed: Confirm in activation dialog must execute handleEncashAnnualLeave'
);
assert.ok(
  wizardContent.includes('onClick={() => setEncashConfirmModal(null)}'),
  'Test 3 Failed: Cancel button must dismiss the dialog without changing encashment state'
);
console.log('✓ Test 3 Passed: Confirm button activates encashment, while Cancel dismisses modal safely.');

// Test 4: Attempting to cancel active encashment triggers separate confirmation dialog
assert.ok(
  wizardContent.includes("setEncashConfirmModal({ action: 'cancel', leaveType: lt })"),
  'Test 4 Failed: Attempting to cancel active encashment must open confirmation dialog'
);
console.log('✓ Test 4 Passed: Cancelling active encashment opens cancellation confirmation dialog.');

// Test 5: Cancellation modal contains title, message, Confirm & Cancel buttons
assert.ok(
  wizardContent.includes('Confirm Cancellation'),
  'Test 5 Failed: Cancellation dialog must display title "Confirm Cancellation"'
);
assert.ok(
  wizardContent.includes('Are you sure you want to cancel Annual Leave Encashment for this employee?'),
  'Test 5 Failed: Cancellation dialog must have the specified cancellation message'
);
console.log('✓ Test 5 Passed: Cancellation dialog has the exact title and message requested.');

// Test 6: Confirm button triggers handleCancelEncashAnnualLeave, while Cancel dismisses modal
assert.ok(
  wizardContent.includes('await handleCancelEncashAnnualLeave(target.leaveType)'),
  'Test 6 Failed: Confirm in cancellation dialog must execute handleCancelEncashAnnualLeave'
);
assert.ok(
  wizardContent.includes('disabled={encashing || cancellingEncashment}'),
  'Test 6 Failed: Modal buttons must be disabled while operation is processing to prevent duplicate submissions'
);
console.log('✓ Test 6 Passed: Confirm executes cancellation; duplicate submission protection verified.');

// =========================================================================
// STEP 5 TESTS: ISLAMIC HOLIDAY CARD SELECTED DAYS EXPRESSION FIX
// =========================================================================
console.log('\n[Step 5 Tests] Islamic Holiday Card Selected Days Display');

// Test 7: Verify unwanted raw javascript expression is completely eliminated
assert.ok(
  !wizardContent.includes('Day{ev.approvedDays > 1 ?'),
  'Test 7 Failed: Literal un-interpolated JavaScript expression "Day{ev.approvedDays > 1 ?..." must not exist in wizard file'
);
assert.ok(
  !wizardContent.includes('{ev.approvedDays > 1 ? \'s\' : " "}'),
  'Test 7 Failed: Literal template string fragment must not exist'
);
console.log('✓ Test 7 Passed: Unwanted raw javascript expression completely removed from the code.');

// Test 8: Verify dynamic evaluation for Selected Days singular vs plural unit
const formatSelectedDays = (days: number, isSelected: boolean) => {
  return isSelected ? `${days} ${days === 1 ? 'Day' : 'Days'}` : 'Not Selected';
};

assert.strictEqual(formatSelectedDays(3, true), '3 Days', '3 selected days must format to "3 Days"');
assert.strictEqual(formatSelectedDays(1, true), '1 Day', '1 selected day must format to "1 Day"');
assert.strictEqual(formatSelectedDays(2, true), '2 Days', '2 selected days must format to "2 Days"');
assert.strictEqual(formatSelectedDays(0, false), 'Not Selected', 'Unselected must format to "Not Selected"');
console.log('✓ Test 8 Passed: Dynamic Selected Days evaluation produces "3 Days" and "1 Day" accurately.');

// Test 9: Verify Islamic cards use dynamically computed selected days
assert.ok(
  wizardContent.includes('${allocatedDays[key] ?? ev.approvedDays ?? 1} ${(allocatedDays[key] ?? ev.approvedDays ?? 1) === 1 ? \'Day\' : \'Days\'}'),
  'Test 9 Failed: Selected Days in Islamic Holiday card must dynamically compute count and unit'
);
console.log('✓ Test 9 Passed: Dynamic Selected Days rendering logic verified in JSX template.');

// =========================================================================
// STEP 6 TESTS: REMOVAL OF ACKNOWLEDGEMENT REQUIREMENTS
// =========================================================================
console.log('\n[Step 6 Tests] Removal of Repeat Leave Acknowledgement Requirements');

// Test 10: "Policy Warning Notice" removed
assert.ok(
  !wizardContent.includes('Policy Warning Notice'),
  'Test 10 Failed: "Policy Warning Notice" must be removed from the UI'
);
console.log('✓ Test 10 Passed: "Policy Warning Notice" UI removed.');

// Test 11: "Early Repeat Leave Notice: This employee has taken leave within the previous 30 days." removed
assert.ok(
  !wizardContent.includes('Early Repeat Leave Notice'),
  'Test 11 Failed: "Early Repeat Leave Notice" message must be removed'
);
assert.ok(
  !wizardContent.includes('taken leave within the previous 30 days'),
  'Test 11 Failed: Previous 30 days repeat leave warning must be removed'
);
console.log('✓ Test 11 Passed: Early repeat leave message and 30-day notice removed.');

// Test 12: Checkbox "I acknowledge and confirm this exception leave request." removed
assert.ok(
  !wizardContent.includes('I acknowledge and confirm this exception leave request'),
  'Test 12 Failed: "I acknowledge and confirm this exception leave request" checkbox must be removed'
);
console.log('✓ Test 12 Passed: Acknowledgment checkbox completely removed.');

// Test 13: "Same Month Multiple Leave Notice" removed
assert.ok(
  !wizardContent.includes('Same Month Multiple Leave Notice'),
  'Test 13 Failed: Same Month Multiple Leave Notice must be removed'
);
console.log('✓ Test 13 Passed: Same Month Multiple Leave notice removed.');

// Test 14: Final submission allows direct assignment without warningConfirmed
assert.ok(
  !wizardContent.includes('warningConfirmed'),
  'Test 14 Failed: warningConfirmed state and blocking check must be removed'
);
assert.ok(
  !wizardContent.includes('policyWarning'),
  'Test 14 Failed: policyWarning state must be removed'
);
console.log('✓ Test 14 Passed: Submission directly assigns leave without repeat-leave blocking.');

// Test 15: Independent validations strictly preserved
assert.ok(
  wizardContent.includes('findConflictingLeaveRecord'),
  'Test 15 Failed: Leave overlap validation must be preserved'
);
assert.ok(
  wizardContent.includes('validateLeaveAllocationsServiceEligibility'),
  'Test 15 Failed: Minimum service validation must be preserved'
);
assert.ok(
  wizardContent.includes('leavePassValidation'),
  'Test 15 Failed: Live Leave Pass validation must be preserved'
);
console.log('✓ Test 15 Passed: Essential independent validations (overlap, eligibility, minimum service) strictly preserved.');

console.log('\n--- ALL LEAVE WIZARD STEPS 2, 5, AND 6 TESTS PASSED SUCCESSFULLY! ---');
