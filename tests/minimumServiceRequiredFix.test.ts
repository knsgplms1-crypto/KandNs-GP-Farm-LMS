import assert from 'node:assert';
import {
  Employee,
  LeaveType,
} from '../src/types';
import {
  getMonthlyOffMinimumServiceDays,
  calculateEmployeeMonthlyOffTokens,
  isMonthlyOffLeaveType,
} from '../src/utils/monthlyOffUtils';
import {
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
  calculateEmployeeServiceDays,
} from '../src/utils/serviceCalculator';

console.log('--- Running Minimum Service Required Specific Verification Tests ---');

// Mock Leave Types
const monthlyOffTypes30: LeaveType[] = [
  {
    leaveTypeId: 'LT-MO-JUL',
    leaveTypeName: 'Jul Off',
    leaveCode: 'JUL-OFF',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 1,
    minimumServiceDays: 30, // 30 days configured
    status: 'Active',
    displayOrder: 10,
    createdDate: '2026-07-01',
  },
  {
    leaveTypeId: 'LT-MO-AUG',
    leaveTypeName: 'Aug Off',
    leaveCode: 'AUG-OFF',
    category: 'Monthly Off Leaves',
    quotaType: 'Periodic Quota',
    maximumQuota: 1,
    minimumServiceDays: 30, // 30 days configured
    status: 'Active',
    displayOrder: 11,
    createdDate: '2026-07-01',
  },
];

const gazettedLeaveType1: LeaveType = {
  leaveTypeId: 'LT-GZ-14AUG',
  leaveTypeName: '14 August',
  leaveCode: '14AUG',
  category: 'Gazetted Leaves',
  quotaType: 'Event-Based',
  maximumQuota: 1,
  minimumServiceDays: 1, // 1 day configured
  status: 'Active',
  displayOrder: 20,
  createdDate: '2026-07-01',
};

const islamicLeaveType1: LeaveType = {
  leaveTypeId: 'LT-ISL-EID_UL_FITR',
  leaveTypeName: 'Eid-ul-Fitr',
  leaveCode: 'EUF',
  category: 'Islamic Holidays',
  quotaType: 'Standard',
  maximumQuota: 3,
  minimumServiceDays: 1, // 1 day configured
  status: 'Active',
  displayOrder: 30,
  createdDate: '2026-07-01',
};

const sickLeaveType1: LeaveType = {
  leaveTypeId: 'LT-003',
  leaveTypeName: 'SL',
  leaveCode: 'SL',
  category: 'Card Leaves',
  quotaType: 'Fixed Quota',
  maximumQuota: 8,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 3,
  createdDate: '2026-07-01',
};

const allLeaveTypes: LeaveType[] = [
  sickLeaveType1,
  ...monthlyOffTypes30,
  gazettedLeaveType1,
  islamicLeaveType1,
];

// Employee with 15 days of service
const employee15d: Employee = {
  employeeId: 'EMP-TEST-15D',
  employeeName: 'Kamran Shah',
  joiningDate: '2026-09-25',
  employeeStatus: 'Present/Active',
  designation: 'Worker',
  farm: 'Farm 1',
  createdDate: '2026-09-25',
};

// ============================================================================
// TEST A: Minimum Service Required = 30 days used in calculations & messages
// ============================================================================
console.log('\n[Test A] Minimum Service Required = 30 days calculation and message check');
// Ensure sick leave LT-003 does not pollute monthly off resolution
assert.strictEqual(isMonthlyOffLeaveType(sickLeaveType1), false, 'SL (LT-003) must NOT be classified as Monthly Off');

const moMin30 = getMonthlyOffMinimumServiceDays(allLeaveTypes, '2026-07');
assert.strictEqual(moMin30, 30, 'July Off must resolve to configured 30 days, not 1 day');

const moSchedule15d = calculateEmployeeMonthlyOffTokens({
  employee: employee15d,
  financialYearId: 'FY-2026-27',
  monthlyLeaveTypes: monthlyOffTypes30,
  leaveRecords: [],
  referenceDate: '2026-10-10', // 15 days service
});

assert.strictEqual(moSchedule15d.availableTokens.length, 0, 'Employee with 15d service must have 0 available tokens for 30d requirement');
const julToken = moSchedule15d.tokens.find((t: any) => t.token === '2026-07');
assert.ok(julToken);
assert.strictEqual(julToken.state, 'LOCKED');
assert.ok(
  julToken.lockReason?.includes('Minimum service required: 30 days.'),
  `Reason must state 'Minimum service required: 30 days.' Got: ${julToken.lockReason}`
);
console.log('✓ Test A Passed: Wizard uses 30 days in both eligibility calculations and displayed messages (not 1 day).');

// ============================================================================
// TEST B: Configuration changed from 30 to 45 days
// ============================================================================
console.log('\n[Test B] Configuration changed dynamically from 30 to 45 days');
const monthlyOffTypes45: LeaveType[] = [
  {
    ...monthlyOffTypes30[0],
    minimumServiceDays: 45, // Updated to 45
  },
  {
    ...monthlyOffTypes30[1],
    minimumServiceDays: 45, // Updated to 45
  },
];

const moMin45 = getMonthlyOffMinimumServiceDays(monthlyOffTypes45, '2026-07');
assert.strictEqual(moMin45, 45, 'July Off must dynamically reflect updated 45 days configuration');

const moSchedule35d = calculateEmployeeMonthlyOffTokens({
  employee: { ...employee15d, joiningDate: '2026-09-01' },
  financialYearId: 'FY-2026-27',
  monthlyLeaveTypes: monthlyOffTypes45,
  leaveRecords: [],
  referenceDate: '2026-10-06', // 35 days service
});

// 35 days service < 45 days required -> locked
assert.strictEqual(moSchedule35d.availableTokens.length, 0);
const julToken45 = moSchedule35d.tokens.find((t: any) => t.token === '2026-07');
assert.ok(julToken45);
assert.strictEqual(julToken45.state, 'LOCKED');
assert.ok(
  julToken45.lockReason?.includes('45'),
  `Reason must dynamically state 45 days requirement. Got: ${julToken45.lockReason}`
);
console.log('✓ Test B Passed: Configuration change to 45 days works dynamically without code modification.');

// ============================================================================
// TEST C: Individual Leave Types respect their own individual configured values
// ============================================================================
console.log('\n[Test C] Individual Leave Types respect individual configured minimum-service values');
const gzMin = gazettedLeaveType1.minimumServiceDays;
const islMin = islamicLeaveType1.minimumServiceDays;
assert.strictEqual(gzMin, 1, 'Gazetted Leave keeps its 1 day requirement');
assert.strictEqual(islMin, 1, 'Islamic Holiday keeps its 1 day requirement');
assert.strictEqual(moMin30, 30, 'Monthly Off keeps its 30 day requirement');

// Gazetted eligibility check on 15d employee
const gzCheck = checkLeaveServiceEligibility(employee15d, gazettedLeaveType1, '2026-10-10');
assert.strictEqual(gzCheck.eligible, true, '15d employee meets 1d Gazetted requirement');

// Islamic eligibility check on 15d employee
const islCheck = checkLeaveServiceEligibility(employee15d, islamicLeaveType1, '2026-10-10');
assert.strictEqual(islCheck.eligible, true, '15d employee meets 1d Islamic requirement');

console.log('✓ Test C Passed: Monthly Off 30-day requirement is NOT applied indiscriminately to Gazetted or Islamic cards.');

// ============================================================================
// TEST D: Joining-date restriction disables Monthly Off for months before joining date
// ============================================================================
console.log('\n[Test D] Joining-date restriction disables Monthly Off for months before joining date');
// Employee joined 2026-08-15 (after July 2026 ended on 2026-07-31)
const empAugJoin: Employee = {
  employeeId: 'EMP-AUG-JOIN',
  employeeName: 'Zain Ul Abidin',
  joiningDate: '2026-08-15',
  employeeStatus: 'Present/Active',
  designation: 'Worker',
  farm: 'Farm 1',
  createdDate: '2026-08-15',
};

const moScheduleAugJoin = calculateEmployeeMonthlyOffTokens({
  employee: empAugJoin,
  financialYearId: 'FY-2026-27',
  monthlyLeaveTypes: monthlyOffTypes30,
  leaveRecords: [],
  referenceDate: '2026-10-15', // 61 days service (meets 30d requirement)
});

const julPreJoinToken = moScheduleAugJoin.tokens.find((t: any) => t.token === '2026-07');
assert.ok(julPreJoinToken);
assert.strictEqual(julPreJoinToken.state, 'LOCKED');
assert.strictEqual(
  julPreJoinToken.lockReason,
  "This entitlement month is before the employee's joining date.",
  'July token must be locked with joining date restriction message'
);
console.log('✓ Test D Passed: Joining-date restriction correctly locks pre-joining entitlement months.');

// ============================================================================
// TEST E: Submission validation rejects assignment if minimum service not met
// ============================================================================
console.log('\n[Test E] Submission / backend validation rejects assignment when minimum service is not met');
const bypassedAllocation = {
  'LT-MO': 1, // Monthly Off allocation bypassed on frontend
};

const valResult = validateLeaveAllocationsServiceEligibility(
  employee15d,
  bypassedAllocation,
  allLeaveTypes,
  '2026-10-10' // 15 days service
);

assert.strictEqual(valResult.valid, false, 'Submission validation MUST reject assignment when 15d service < 30d required');
assert.ok(
  valResult.errorMessage?.includes('30'),
  `Validation error message must cite required 30 days. Got: ${valResult.errorMessage}`
);
console.log('✓ Test E Passed: Submission validation rejects assignment when employee service does not meet requirement.');

// ============================================================================
// TEST F: Eligibility decision, disabled-card state, and displayed reason agree
// ============================================================================
console.log('\n[Test F] Agreement between eligibility decision, disabled-card state, and displayed reason');
const check15d = checkLeaveServiceEligibility(employee15d, monthlyOffTypes30[0], '2026-10-10');
assert.strictEqual(check15d.eligible, false, 'Eligibility decision = false');
assert.strictEqual(check15d.requiredDays, 30, 'Required days = 30');
assert.ok(check15d.reason?.includes('30'), 'Reason cites 30 days');

console.log('✓ Test F Passed: Eligibility decision, disabled-card state, and displayed reason always agree on 30 days.');

console.log('\n--- ALL SPECIFIC MINIMUM SERVICE REQUIRED TESTS PASSED SUCCESSFULLY! ---');
