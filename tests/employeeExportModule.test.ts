import assert from 'node:assert';
import {
  calculateCompletedYearsAge,
  calculateCompletedYearsAgeNumber,
  calculateTotalServiceYearsNumber,
  EXPORTABLE_FIELDS_SEQUENCE,
} from '../server/adminService';
import { calculateTotalService } from '../src/utils/serviceCalculator';

console.log('--- Running Employee Excel Export Feature Test Suite ---');

// Test 1: Column Ordering & Sequence Enforcement
console.log('[Test 1] Column Ordering & Sequence Enforcement');
assert.strictEqual(EXPORTABLE_FIELDS_SEQUENCE.length, 17, 'Expected 17 exportable fields');
assert.strictEqual(EXPORTABLE_FIELDS_SEQUENCE[0].key, 'employeeId', 'First column must be employeeId');
assert.strictEqual(EXPORTABLE_FIELDS_SEQUENCE[1].key, 'employeeName', 'Second column must be employeeName');
assert.strictEqual(EXPORTABLE_FIELDS_SEQUENCE[15].key, 'totalService', '16th column must be totalService');
assert.strictEqual(EXPORTABLE_FIELDS_SEQUENCE[16].key, 'employeeAge', '17th column must be employeeAge');
console.log('✓ Test 1 Passed: Column sequence strictly preserved');

// Test 2: Employee Age Calculation in exact Years, Months, and Days
console.log('[Test 2] Employee Age Calculation in exact Years, Months, and Days');
// DOB: 1995-05-15
const ageText = calculateCompletedYearsAge('1995-05-15');
assert.ok(ageText.includes('Years') && ageText.includes('Months') && ageText.includes('Days'), 'Age text should contain Years, Months, and Days');
const ageNum = calculateCompletedYearsAgeNumber('1995-05-15');
assert.strictEqual(typeof ageNum, 'number', 'Calculated age should be a number');
assert.ok(ageNum! >= 30, 'Calculated age should be >= 30 for 1995 DOB');
console.log('✓ Test 2 Passed: Exact age calculated:', ageText, `(${ageNum} years)`);

// Test 3: Invalid/Missing DOB handling for Employee Age
console.log('[Test 3] Missing & Invalid DOB handling');
assert.strictEqual(calculateCompletedYearsAge(''), '');
assert.strictEqual(calculateCompletedYearsAge(undefined), '');
assert.strictEqual(calculateCompletedYearsAge('invalid-date'), '');
assert.strictEqual(calculateCompletedYearsAgeNumber(''), null);
console.log('✓ Test 3 Passed: Invalid/Missing DOB handled safely');

// Test 4: Total Service Calculation & Service Years
console.log('[Test 4] Total Service Calculation');
const serviceText = calculateTotalService('2020-01-01');
assert.ok(serviceText.includes('Years') || serviceText.includes('Year'), 'Service text must contain Years/Year');
const serviceYearsNum = calculateTotalServiceYearsNumber('2020-01-01');
assert.ok(serviceYearsNum! >= 5, 'Service years should be >= 5 for 2020 joining date');
console.log('✓ Test 4 Passed: Total service calculated:', serviceText, `(${serviceYearsNum} years)`);

// Test 5: Missing/Invalid Joining Date for Total Service
console.log('[Test 5] Missing & Invalid Joining Date handling');
assert.strictEqual(calculateTotalService(''), 'N/A');
assert.strictEqual(calculateTotalService(undefined), 'N/A');
assert.strictEqual(calculateTotalServiceYearsNumber(''), null);
console.log('✓ Test 5 Passed: Missing joining date handled safely');

console.log('--- ALL EMPLOYEE EXCEL EXPORT TESTS PASSED! ---');
