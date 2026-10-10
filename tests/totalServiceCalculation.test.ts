import assert from 'node:assert';
import { calculateTotalService } from '../src/utils/serviceCalculator';

console.log('--- Running Total Service Calculation Test Suite ---');

// Test 1: Standard past date calculation (Years, Months, Days format)
console.log('[Test 1] Standard past date calculation');
const targetDate = new Date(2026, 9, 10); // Oct 10, 2026

// Joining date: 5 years, 3 months, 12 days before Oct 10, 2026
// Oct 10, 2026 - 5 years = Oct 10, 2021
// - 3 months = July 10, 2021
// - 12 days = June 28, 2021 (June has 30 days: 30 - 28 = 2 days in June + 10 in July = 12 days)
const res1 = calculateTotalService('2021-06-28', '2026-10-10');
assert.strictEqual(res1, '5 Years, 3 Months, 12 Days', `Expected '5 Years, 3 Months, 12 Days', got '${res1}'`);
console.log('✓ Test 1 Passed:', res1);

// Test 2: 2 Years, 0 Months, 5 Days
console.log('[Test 2] Zero months formatting');
// Oct 10, 2026 - 2 years = Oct 10, 2024
// - 5 days = Oct 5, 2024
const res2 = calculateTotalService('2024-10-05', '2026-10-10');
assert.strictEqual(res2, '2 Years, 0 Months, 5 Days', `Expected '2 Years, 0 Months, 5 Days', got '${res2}'`);
console.log('✓ Test 2 Passed:', res2);

// Test 3: 0 Years, 8 Months, 15 Days
console.log('[Test 3] Zero years formatting');
// Oct 10, 2026 - 8 months = Feb 10, 2026
// - 15 days: with Sep having 30 days: 30 - 25 = 5 days in Sep + 10 in Oct = 15 days -> Jan 25, 2026
const res3 = calculateTotalService('2026-01-25', '2026-10-10');
assert.strictEqual(res3, '0 Years, 8 Months, 15 Days', `Expected '0 Years, 8 Months, 15 Days', got '${res3}'`);
console.log('✓ Test 3 Passed:', res3);

// Test 4: 0 Years, 0 Months, 20 Days
console.log('[Test 4] Zero years and zero months formatting');
// Oct 10, 2026 - 20 days:
// Sep has 30 days: Sep 20, 2026 to Oct 10, 2026 = 20 days
const res4 = calculateTotalService('2026-09-20', '2026-10-10');
assert.strictEqual(res4, '0 Years, 0 Months, 20 Days', `Expected '0 Years, 0 Months, 20 Days', got '${res4}'`);
console.log('✓ Test 4 Passed:', res4);

// Test 5: Same day joining (0 Years, 0 Months, 0 Days)
console.log('[Test 5] Same day joining');
const res5 = calculateTotalService('2026-10-10', '2026-10-10');
assert.strictEqual(res5, '0 Years, 0 Months, 0 Days', `Expected '0 Years, 0 Months, 0 Days', got '${res5}'`);
console.log('✓ Test 5 Passed:', res5);

// Test 6: Future joining date displays 'Not Started'
console.log('[Test 6] Future joining date');
const res6 = calculateTotalService('2028-05-15', '2026-10-10');
assert.strictEqual(res6, 'Not Started', `Expected 'Not Started', got '${res6}'`);
console.log('✓ Test 6 Passed: Future date returns Not Started');

// Test 7: Missing or invalid joining date displays 'N/A'
console.log('[Test 7] Missing and invalid joining dates');
assert.strictEqual(calculateTotalService(''), 'N/A', "Empty string should return 'N/A'");
assert.strictEqual(calculateTotalService(undefined), 'N/A', "Undefined should return 'N/A'");
assert.strictEqual(calculateTotalService('invalid-date'), 'N/A', "Invalid date string should return 'N/A'");
assert.strictEqual(calculateTotalService('2026-99-99'), 'N/A', "Malformed date should return 'N/A'");
console.log('✓ Test 7 Passed: Invalid/missing dates return N/A');

// Test 8: DD/MM/YYYY input support
console.log('[Test 8] DD/MM/YYYY input support');
const res8 = calculateTotalService('05/10/2024', '2026-10-10');
assert.strictEqual(res8, '2 Years, 0 Months, 5 Days', `Expected '2 Years, 0 Months, 5 Days', got '${res8}'`);
console.log('✓ Test 8 Passed: DD/MM/YYYY input accurately calculated');

// Test 9: Leap year calculation
console.log('[Test 9] Leap year month-end calculations');
// 2024 was leap year (Feb 29)
const res9 = calculateTotalService('2024-02-29', '2025-02-28');
assert.strictEqual(res9, '0 Years, 11 Months, 30 Days', `Expected '0 Years, 11 Months, 30 Days', got '${res9}'`);
console.log('✓ Test 9 Passed:', res9);

// Test 10: Dynamic current date calculation when no target date passed
console.log('[Test 10] Dynamic current date calculation');
const dynamicRes = calculateTotalService('2020-01-01');
assert.ok(dynamicRes.includes('Years') || dynamicRes.includes('Year'), 'Dynamic result should contain Year(s)');
assert.ok(dynamicRes.includes('Months') || dynamicRes.includes('Month'), 'Dynamic result should contain Month(s)');
assert.ok(dynamicRes.includes('Days') || dynamicRes.includes('Day'), 'Dynamic result should contain Day(s)');
console.log('✓ Test 10 Passed: Dynamic calculation produced:', dynamicRes);

console.log('--- ALL TOTAL SERVICE CALCULATION TESTS PASSED! ---');
