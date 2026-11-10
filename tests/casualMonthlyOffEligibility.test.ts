import { calculateEmployeeMonthlyOffTokens, validateMonthlyOffTokensSelection } from '../src/utils/monthlyOffUtils';
import { Employee, LeaveType } from '../src/types';

// Mock active Monthly Off Leave Types
const mockMonthlyLeaveTypes: LeaveType[] = [
  { leaveTypeId: 'LT-MO-JUL', leaveTypeName: 'Jul Off', leaveCode: 'JUL-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 1, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-AUG', leaveTypeName: 'Aug Off', leaveCode: 'AUG-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 2, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-SEP', leaveTypeName: 'Sep Off', leaveCode: 'SEP-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 3, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-OCT', leaveTypeName: 'Oct Off', leaveCode: 'OCT-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 4, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-NOV', leaveTypeName: 'Nov Off', leaveCode: 'NOV-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 5, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-DEC', leaveTypeName: 'Dec Off', leaveCode: 'DEC-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 6, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-JAN', leaveTypeName: 'Jan Off', leaveCode: 'JAN-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 7, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-FEB', leaveTypeName: 'Feb Off', leaveCode: 'FEB-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 8, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-MAR', leaveTypeName: 'Mar Off', leaveCode: 'MAR-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 9, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-APR', leaveTypeName: 'Apr Off', leaveCode: 'APR-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 10, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-MAY', leaveTypeName: 'May Off', leaveCode: 'MAY-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 11, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-MO-JUN', leaveTypeName: 'Jun Off', leaveCode: 'JUN-OFF', category: 'Monthly Off Leaves', status: 'Active', quotaType: 'Periodic Quota', minimumServiceDays: 0, displayOrder: 12, maximumQuota: 1, createdDate: '2026-01-01' },
];

console.log('=== RUNNING CASUAL EMPLOYEE MONTHLY OFF ELIGIBILITY TEST SUITE ===\n');

const referenceDate = '2026-11-10'; // November 2026
const targetFYId = 'FY-2026-27';

// -------------------------------------------------------------------
// TEST A: Casual Employee
// -------------------------------------------------------------------
console.log('--- TEST A: Casual Employee ---');
const casualEmployee: Partial<Employee> = {
  employeeId: 'EMP-CASUAL-001',
  employeeName: 'John Casual',
  joiningDate: '2026-10-15',
  payrollStatus: 'Casual',
  monthlyOffEligible: true,
};

const casualSchedule = calculateEmployeeMonthlyOffTokens({
  employee: casualEmployee as Employee,
  financialYearId: targetFYId,
  monthlyLeaveTypes: mockMonthlyLeaveTypes,
  leaveRecords: [],
  referenceDate,
  minimumServiceDays: 0,
});

const expectedMonths = [
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
  '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06',
];

expectedMonths.forEach((tok) => {
  const tInfo = casualSchedule.tokens.find((t) => t.token === tok);
  if (!tInfo) {
    throw new Error(`TEST A FAILED: Token ${tok} missing from casual schedule`);
  }
  if (tInfo.state !== 'EARNED_AVAILABLE') {
    throw new Error(`TEST A FAILED: Casual employee token ${tok} state is ${tInfo.state}, expected EARNED_AVAILABLE. Lock reason: ${tInfo.lockReason}`);
  }
  if (!tInfo.isServiceEligible) {
    throw new Error(`TEST A FAILED: Casual employee token ${tok} is marked service ineligible`);
  }
});
console.log('✓ TEST A PASSED: All 12 FY months (including past, joining month, current, and future) passed joining-date check for Casual employee.');

// -------------------------------------------------------------------
// TEST B: Daily Wager Employee
// -------------------------------------------------------------------
console.log('\n--- TEST B: Daily Wager Employee ---');
const dailyWagerEmployee: Partial<Employee> = {
  employeeId: 'EMP-DW-001',
  employeeName: 'Dave Daily',
  joiningDate: '2026-10-15',
  payrollStatus: 'Daily Wager',
  monthlyOffEligible: true,
};

const dwSchedule = calculateEmployeeMonthlyOffTokens({
  employee: dailyWagerEmployee as Employee,
  financialYearId: targetFYId,
  monthlyLeaveTypes: mockMonthlyLeaveTypes,
  leaveRecords: [],
  referenceDate,
  minimumServiceDays: 0,
});

const preJoiningMonths = ['2026-07', '2026-08', '2026-09'];
preJoiningMonths.forEach((tok) => {
  const tInfo = dwSchedule.tokens.find((t) => t.token === tok);
  if (!tInfo) throw new Error(`TEST B FAILED: Token ${tok} missing`);
  if (tInfo.state !== 'LOCKED') {
    throw new Error(`TEST B FAILED: Daily Wager token ${tok} state is ${tInfo.state}, expected LOCKED`);
  }
  if (tInfo.lockReason !== "This entitlement month is before the employee's joining date.") {
    throw new Error(`TEST B FAILED: Daily Wager token ${tok} lock reason mismatch: "${tInfo.lockReason}"`);
  }
});
console.log('✓ TEST B PASSED: July, August, and September 2026 remain LOCKED as Not Eligible with exact error message for Daily Wager.');

// -------------------------------------------------------------------
// TEST C: Permanent Employee
// -------------------------------------------------------------------
console.log('\n--- TEST C: Permanent Employee ---');
const permanentEmployee: Partial<Employee> = {
  employeeId: 'EMP-PERM-001',
  employeeName: 'Peter Permanent',
  joiningDate: '2026-10-15',
  payrollStatus: 'Permanent',
  monthlyOffEligible: true,
};

const permSchedule = calculateEmployeeMonthlyOffTokens({
  employee: permanentEmployee as Employee,
  financialYearId: targetFYId,
  monthlyLeaveTypes: mockMonthlyLeaveTypes,
  leaveRecords: [],
  referenceDate,
  minimumServiceDays: 0,
});

preJoiningMonths.forEach((tok) => {
  const tInfo = permSchedule.tokens.find((t) => t.token === tok);
  if (!tInfo) throw new Error(`TEST C FAILED: Token ${tok} missing`);
  if (tInfo.state !== 'LOCKED') {
    throw new Error(`TEST C FAILED: Permanent token ${tok} state is ${tInfo.state}, expected LOCKED`);
  }
  if (tInfo.lockReason !== "This entitlement month is before the employee's joining date.") {
    throw new Error(`TEST C FAILED: Permanent token ${tok} lock reason mismatch: "${tInfo.lockReason}"`);
  }
});
console.log('✓ TEST C PASSED: July, August, and September 2026 remain LOCKED as Not Eligible with exact error message for Permanent employee.');

// -------------------------------------------------------------------
// TEST D: Minimum Service Required Validation
// -------------------------------------------------------------------
console.log('\n--- TEST D: Minimum Service Required Validation ---');
const newCasualEmployee: Partial<Employee> = {
  employeeId: 'EMP-CASUAL-002',
  employeeName: 'New Casual',
  joiningDate: '2026-11-09', // Joined yesterday (1 day service)
  payrollStatus: 'Casual',
  monthlyOffEligible: true,
};

const mockMonthlyLeaveTypesWithMinService: LeaveType[] = mockMonthlyLeaveTypes.map((lt) => ({ ...lt, minimumServiceDays: 30 }));

// Require 30 days minimum service
const casualWithMinServiceSchedule = calculateEmployeeMonthlyOffTokens({
  employee: newCasualEmployee as Employee,
  financialYearId: targetFYId,
  monthlyLeaveTypes: mockMonthlyLeaveTypesWithMinService,
  leaveRecords: [],
  referenceDate: '2026-11-10',
  minimumServiceDays: 30,
});

casualWithMinServiceSchedule.tokens.forEach((tInfo) => {
  if (tInfo.state !== 'LOCKED') {
    throw new Error(`TEST D FAILED: New Casual employee token ${tInfo.token} should be LOCKED due to minimum service days requirement, but got ${tInfo.state}`);
  }
  if (!tInfo.lockReason?.includes('Minimum service required')) {
    throw new Error(`TEST D FAILED: Unexpected lock reason for token ${tInfo.token}: ${tInfo.lockReason}`);
  }
});
console.log('✓ TEST D PASSED: Minimum Service Required validation is fully enforced for Casual employees when service tenure is insufficient.');

// -------------------------------------------------------------------
// TEST E: Other Existing Validations (Duplicate Prevention & Token Selection)
// -------------------------------------------------------------------
console.log('\n--- TEST E: Other Existing Validations ---');
const validationResult = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07', '2026-07'], // Duplicate tokens
  schedule: casualSchedule,
  requestedDays: 2,
});

if (validationResult.valid) {
  throw new Error('TEST E FAILED: Duplicate token selection was not caught!');
}
if (!validationResult.errorMessage?.includes('Duplicate Monthly Off entitlement tokens selected')) {
  throw new Error(`TEST E FAILED: Unexpected error message: ${validationResult.errorMessage}`);
}
console.log('✓ TEST E PASSED: Duplicate token selection prevention and existing token validations remain operational.');

// -------------------------------------------------------------------
// TEST F: Previous Financial Year Restriction for Casual Employee
// -------------------------------------------------------------------
console.log('\n--- TEST F: Previous Financial Year Restriction for Casual Employee ---');
const prevFYSchedule = calculateEmployeeMonthlyOffTokens({
  employee: casualEmployee as Employee,
  financialYearId: 'FY-2025-26',
  monthlyLeaveTypes: mockMonthlyLeaveTypes,
  leaveRecords: [],
  referenceDate,
  minimumServiceDays: 0,
  targetFinancialYearId: targetFYId,
});

prevFYSchedule.tokens.forEach((tInfo) => {
  if (tInfo.state !== 'LOCKED') {
    throw new Error(`TEST F FAILED: Token ${tInfo.token} in previous FY 2025-26 should be LOCKED for Casual employee joined in FY 2026-27, but got ${tInfo.state}`);
  }
});
console.log('✓ TEST F PASSED: Previous Financial Year (FY 2025-26) entitlements remain LOCKED as Not Eligible for Casual employees.');

console.log('\n================================================================');
console.log('ALL CASUAL EMPLOYEE MONTHLY OFF ELIGIBILITY TESTS PASSED!');
console.log('================================================================\n');

