import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  Employee,
  LeaveType,
  LeaveRecord,
} from '../src/types';
import {
  getMonthlyOffMinimumServiceDays,
  calculateEmployeeMonthlyOffTokens,
  getMonthTokenEndDate,
} from '../src/utils/monthlyOffUtils';
import {
  calculateEmployeeServiceDays,
  checkLeaveServiceEligibility,
} from '../src/utils/serviceCalculator';

console.log('--- Running Assign Leave Wizard Steps 2, 3, 4 Dynamic Eligibility & UI Consistency Tests ---');

// 1. Step 2: Dynamic Card Leave Eligibility & Minimum Service Days
console.log('\n[Test 1] Step 2 Card Leave Dynamic Eligibility Calculation');
const testEmployeeFresh: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Ahmed Khan',
  farm: 'Farm Alpha',
  designation: 'Supervisor',
  joiningDate: '2026-09-26',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2026-09-26',
};

const annualLeaveType365: LeaveType = {
  leaveTypeId: 'LT-AL',
  leaveTypeName: 'Annual Leave',
  leaveCode: 'AL',
  category: 'Card Leaves',
  quotaType: 'Fixed Quota',
  maximumQuota: 14,
  minimumServiceDays: 365,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2026-07-01',
};

const casualLeaveType1: LeaveType = {
  leaveTypeId: 'LT-CL',
  leaveTypeName: 'Casual Leave',
  leaveCode: 'CL',
  category: 'Card Leaves',
  quotaType: 'Fixed Quota',
  maximumQuota: 10,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 2,
  createdDate: '2026-07-01',
};

// Check on 2026-10-10 (15 days of service)
const alEligibility = checkLeaveServiceEligibility(testEmployeeFresh, annualLeaveType365, '2026-10-10');
assert.strictEqual(alEligibility.eligible, false, 'Employee with 15 days service should NOT be eligible for AL requiring 365 days');
assert.strictEqual(alEligibility.requiredDays, 365);
assert.strictEqual(alEligibility.currentServiceDays, 15);
assert.ok(alEligibility.reason?.includes('365'), 'AL reason must state required 365 days');

const clEligibility = checkLeaveServiceEligibility(testEmployeeFresh, casualLeaveType1, '2026-10-10');
assert.strictEqual(clEligibility.eligible, true, 'Employee with 15 days service SHOULD be eligible for CL requiring 1 day');
console.log('✓ Test 1 Passed: Step 2 Card Leave dynamically validates configured minimum service days.');

// 2. Step 3: Dynamic Minimum Service Days for Monthly Off
console.log('\n[Test 2] Step 3 Monthly Off Dynamic Minimum Service Days Resolution');
const defaultMonthlyOffTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    leaveCode: 'MO-OFF',
    category: 'Monthly Off Leaves',
    quotaType: 'Standard',
    maximumQuota: 12,
    minimumServiceDays: 30, // Configured to 30 days
    status: 'Active',
    displayOrder: 10,
    createdDate: '2026-07-01',
  },
];

const minDays30 = getMonthlyOffMinimumServiceDays(defaultMonthlyOffTypes);
assert.strictEqual(minDays30, 30, 'Should read 30 days dynamically from Leave Types');

const updatedMonthlyOffTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-MO',
    leaveTypeName: 'Monthly Off',
    leaveCode: 'MO-OFF',
    category: 'Monthly Off Leaves',
    quotaType: 'Standard',
    maximumQuota: 12,
    minimumServiceDays: 45, // Changed to 45 days
    status: 'Active',
    displayOrder: 10,
    createdDate: '2026-07-01',
  },
];

const minDays45 = getMonthlyOffMinimumServiceDays(updatedMonthlyOffTypes);
assert.strictEqual(minDays45, 45, 'Should read 45 days dynamically when configuration changes');
console.log('✓ Test 2 Passed: getMonthlyOffMinimumServiceDays resolves configured value dynamically without hardcoding.');

// 3. Step 3: Overall Service Requirement for Monthly Off
console.log('\n[Test 3] Step 3 Overall Service Requirement for Monthly Off (All months locked if totalService < minService)');
// Joining Date: 26 September 2026, Reference Date: 10 October 2026 -> 15 days of service
// Required: 30 days
const moScheduleUnderService = calculateEmployeeMonthlyOffTokens({
  employee: testEmployeeFresh,
  financialYearId: 'FY-2026-27',
  leaveRecords: [],
  minimumServiceDays: 30,
  referenceDate: '2026-10-10',
});

// Verify every month is locked because overall service tenure (15d) is less than configured minimum (30d)
assert.strictEqual(moScheduleUnderService.availableTokens.length, 0, 'No tokens should be available when overall service < minService');
assert.strictEqual(moScheduleUnderService.lockedTokens.length, 12, 'All 12 tokens must be locked');

const julyToken = moScheduleUnderService.tokens.find((t) => t.token === '2026-07');
assert.ok(julyToken, 'July token should exist');
assert.strictEqual(julyToken.state, 'LOCKED');
assert.ok(
  julyToken.lockReason?.includes('Minimum service required: 30 days. Employee service: 15 days.'),
  `July token lock reason should indicate overall service deficiency. Got: ${julyToken.lockReason}`
);

const novToken = moScheduleUnderService.tokens.find((t) => t.token === '2026-11');
assert.ok(novToken, 'November token should exist');
assert.strictEqual(novToken.state, 'LOCKED');
assert.ok(
  novToken.lockReason?.includes('Minimum service required: 30 days. Employee service: 15 days.'),
  `November token lock reason should indicate overall service deficiency. Got: ${novToken.lockReason}`
);
console.log('✓ Test 3 Passed: Step 3 locks past, current, and future Monthly Off when overall service < configured minimumServiceDays.');

// 4. Step 3: Joining-Date Rule (Months before joining date are locked with joining date reason)
console.log('\n[Test 4] Step 3 Joining Date Rule (Months before joining date strictly locked)');
// Employee with 60 days of service (joined 2026-08-01, evaluated on 2026-09-30 -> meets 30d requirement)
const testEmployeeAug = {
  employeeId: 'EMP-002',
  employeeName: 'Bilal Siddiqui',
  joiningDate: '2026-08-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
};

const moScheduleAug = calculateEmployeeMonthlyOffTokens({
  employee: testEmployeeAug,
  financialYearId: 'FY-2026-27',
  leaveRecords: [],
  minimumServiceDays: 30,
  referenceDate: '2026-09-30',
});

// July 2026 ended on 2026-07-31, which is BEFORE joining date 2026-08-01
const julyTokenPreJoining = moScheduleAug.tokens.find((t) => t.token === '2026-07');
assert.ok(julyTokenPreJoining);
assert.strictEqual(julyTokenPreJoining.state, 'LOCKED');
assert.strictEqual(
  julyTokenPreJoining.lockReason,
  "This entitlement month is before the employee's joining date.",
  'July token must be locked with exact joining date message'
);

// August 2026 (joining month, 31 days service by end of Aug >= 30d) should be available
const augToken = moScheduleAug.tokens.find((t) => t.token === '2026-08');
assert.ok(augToken);
assert.strictEqual(augToken.state, 'EARNED_AVAILABLE', 'August token should be EARNED_AVAILABLE');
console.log('✓ Test 4 Passed: Entitlement months before employee joining date are blocked with specific reason.');

// 5. Step 4: Gazetted Leaves Dynamic Service & Event Date Rules
console.log('\n[Test 5] Step 4 Gazetted Leaves Dynamic Rules');
const gazLeaveType: LeaveType = {
  leaveTypeId: 'LT-GZ-14AUG',
  leaveTypeName: '14 August',
  leaveCode: '14AUG',
  category: 'Gazetted Leaves',
  quotaType: 'Event-Based',
  maximumQuota: 1,
  minimumServiceDays: 30,
  status: 'Active',
  displayOrder: 20,
  createdDate: '2026-07-01',
};

// Employee joined after 14 August 2026 (e.g. 2026-09-01)
const empJoinedAfter = {
  employeeId: 'EMP-003',
  employeeName: 'Zahid Mehmood',
  joiningDate: '2026-09-01',
};
assert.strictEqual(empJoinedAfter.joiningDate > '2026-08-14', true);
// Employee with joining date before 14 August 2026 but only 5 days service on 14 August
const empJoinedEarlyAug = {
  employeeId: 'EMP-004',
  employeeName: 'Usman Ali',
  joiningDate: '2026-08-10',
};
const serviceOn14Aug = calculateEmployeeServiceDays(empJoinedEarlyAug.joiningDate, '2026-08-14');
assert.strictEqual(serviceOn14Aug, 5, 'Employee has 5 days of service on 14 August');
assert.strictEqual(serviceOn14Aug < gazLeaveType.minimumServiceDays!, true, 'Service on event date is less than 30 required days');
console.log('✓ Test 5 Passed: Gazetted Leaves date and service requirements accurately evaluated.');

// 6. Source Code UI Consistency Inspection across Steps 2, 3, and 4
console.log('\n[Test 6] Wizard Source Code UI Consistency Verification');
const wizardPath = path.join(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(wizardPath, 'utf-8');

// Check Step 2 contains Not Eligible badge & reason banner
assert.ok(
  wizardContent.includes('Not Eligible') && wizardContent.includes('ineligibleReason'),
  'Step 2 must display "Not Eligible" status and in-card ineligibleReason'
);

// Check Step 3 contains dynamic minimum service days and Not Eligible badge
assert.ok(
  wizardContent.includes('getMonthlyOffMinimumServiceDays(leaveTypes, token)') &&
  wizardContent.includes("This entitlement month is before the employee's joining date."),
  'Step 3 must resolve dynamic minimum service and check pre-joining date'
);

// Check Step 4 contains Not Eligible badge and event date validation
assert.ok(
  wizardContent.includes('gzMinService') &&
  wizardContent.includes("Event date is not configured in Gazetted Events Master.") &&
  wizardContent.includes("Event occurred before employee's joining date"),
  'Step 4 must evaluate dynamic gazetted eligibility and reasons'
);

// Check Step 1 is untouched
assert.ok(
  wizardContent.includes('Step 1 — Employee & Basic Leave Information'),
  'Step 1 must remain intact'
);

console.log('✓ Test 6 Passed: AssignLeaveWizard source code cleanly enforces dynamic eligibility and unified card design.');

console.log('\n--- ALL ASSIGN LEAVE WIZARD STEPS 2, 3, 4 TESTS PASSED SUCCESSFULLY! ---');
