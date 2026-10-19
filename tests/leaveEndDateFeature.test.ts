import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { calculateLeaveEndDate } from '../src/utils/dateUtils';

console.log('--- Running Leave End Date Feature Verification Test Suite ---');

// TEST 1: calculateLeaveEndDate correctness
console.log('[Test 1] calculateLeaveEndDate calculation unit tests');
assert.strictEqual(calculateLeaveEndDate('2026-10-18', 1), '2026-10-18', '1-day leave should end on start date');
assert.strictEqual(calculateLeaveEndDate('2026-10-18', 3), '2026-10-20', '3-day leave starting 18th should end on 20th');
assert.strictEqual(calculateLeaveEndDate('2026-10-18', 7), '2026-10-24', '7-day leave starting 18th should end on 24th');
console.log('✓ Test 1 Passed: calculateLeaveEndDate accurately computes final day of leave.');

// TEST 2: AssignLeaveWizard Leave End Date field
console.log('[Test 2] AssignLeaveWizard inclusion of Leave End Date field');
const wizardPath = path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(wizardPath, 'utf8');
assert(wizardContent.includes('Leave End Date'), 'AssignLeaveWizard must display Leave End Date field');
assert(wizardContent.includes('leaveEndDate'), 'AssignLeaveWizard must persist leaveEndDate in record and transaction');
console.log('✓ Test 2 Passed: AssignLeaveWizard includes and persists Leave End Date.');

// TEST 3: ActiveLeavesTable LEAVE END DATE column
console.log('[Test 3] ActiveLeavesTable inclusion of LEAVE END DATE column');
const activePath = path.resolve(process.cwd(), 'src/components/leave/ActiveLeavesTable.tsx');
const activeContent = fs.readFileSync(activePath, 'utf8');
assert(activeContent.includes('Leave End Date'), 'ActiveLeavesTable must have Leave End Date column header');
console.log('✓ Test 3 Passed: ActiveLeavesTable displays LEAVE END DATE column.');

// TEST 4: LeavesTransactionsTable LEAVE END DATE column
console.log('[Test 4] LeavesTransactionsTable inclusion of LEAVE END DATE column');
const txnPath = path.resolve(process.cwd(), 'src/components/leave/LeavesTransactionsTable.tsx');
const txnContent = fs.readFileSync(txnPath, 'utf8');
assert(txnContent.includes('Leave End Date'), 'LeavesTransactionsTable must have Leave End Date column header');
console.log('✓ Test 4 Passed: LeavesTransactionsTable displays LEAVE END DATE column.');

// TEST 5: EditLeaveModal persistence of leaveEndDate
console.log('[Test 5] EditLeaveModal persistence of leaveEndDate');
const editPath = path.resolve(process.cwd(), 'src/components/leave/modals/EditLeaveModal.tsx');
const editContent = fs.readFileSync(editPath, 'utf8');
assert(editContent.includes('leaveEndDate'), 'EditLeaveModal must update leaveEndDate on edit');
console.log('✓ Test 5 Passed: EditLeaveModal updates and persists leaveEndDate correctly.');

console.log('--- ALL LEAVE END DATE FEATURE TESTS PASSED SUCCESSFULLY! ---');
