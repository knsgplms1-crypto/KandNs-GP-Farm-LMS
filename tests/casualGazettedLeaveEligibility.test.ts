import { calculateEmployeeGazettedEntitlements, validateGazettedEntitlementsSelection } from '../src/utils/gazettedLeaveUtils';
import { Employee, LeaveType, GazettedHolidayEvent } from '../src/types';

// Mock active Gazetted Leave Types
const mockGazettedLeaveTypes: LeaveType[] = [
  { leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August', leaveCode: '14-AUG', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 1, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-09NOV', leaveTypeName: '9 November', leaveCode: '09-NOV', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 2, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-25DEC', leaveTypeName: '25 December', leaveCode: '25-DEC', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 3, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-05FEB', leaveTypeName: '5 February', leaveCode: '05-FEB', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 4, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-23MAR', leaveTypeName: '23 March', leaveCode: '23-MAR', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 5, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-01MAY', leaveTypeName: '1 May', leaveCode: '01-MAY', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 6, maximumQuota: 1, createdDate: '2026-01-01' },
  { leaveTypeId: 'LT-GZ-28MAY', leaveTypeName: '28 May', leaveCode: '28-MAY', category: 'Gazetted Leaves', status: 'Active', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 7, maximumQuota: 1, createdDate: '2026-01-01' },
];

const mockHolidayEvents: GazettedHolidayEvent[] = [
  { eventId: 'EV-14AUG-26', leaveTypeId: 'LT-GZ-14AUG', financialYearId: 'FY-2026-27', eventDate: '2026-08-14', status: 'Active', eventName: '14 August', year: 2026, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-09NOV-26', leaveTypeId: 'LT-GZ-09NOV', financialYearId: 'FY-2026-27', eventDate: '2026-11-09', status: 'Active', eventName: '9 November', year: 2026, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-25DEC-26', leaveTypeId: 'LT-GZ-25DEC', financialYearId: 'FY-2026-27', eventDate: '2026-12-25', status: 'Active', eventName: '25 December', year: 2026, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-05FEB-27', leaveTypeId: 'LT-GZ-05FEB', financialYearId: 'FY-2026-27', eventDate: '2027-02-05', status: 'Active', eventName: '5 February', year: 2027, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-23MAR-27', leaveTypeId: 'LT-GZ-23MAR', financialYearId: 'FY-2026-27', eventDate: '2027-03-23', status: 'Active', eventName: '23 March', year: 2027, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-01MAY-27', leaveTypeId: 'LT-GZ-01MAY', financialYearId: 'FY-2026-27', eventDate: '2027-05-01', status: 'Active', eventName: '1 May', year: 2027, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
  { eventId: 'EV-28MAY-27', leaveTypeId: 'LT-GZ-28MAY', financialYearId: 'FY-2026-27', eventDate: '2027-05-28', status: 'Active', eventName: '28 May', year: 2027, category: 'Gazetted Leaves', createdDate: '2026-01-01' },
];

console.log('=== RUNNING CASUAL EMPLOYEE ANNUAL GAZETTED LEAVE ELIGIBILITY TEST SUITE ===\n');

const referenceDate = '2026-11-10'; // November 2026
const targetFYId = 'FY-2026-27';

// -------------------------------------------------------------------
// TEST A: Casual Employee
// -------------------------------------------------------------------
console.log('--- TEST A: Casual Employee ---');
const casualEmployee: Partial<Employee> = {
  employeeId: 'EMP-CASUAL-GZ-001',
  employeeName: 'Jane Casual',
  joiningDate: '2026-10-15',
  payrollStatus: 'Casual',
  gazettedEligible: true,
};

const casualSchedule = calculateEmployeeGazettedEntitlements({
  employee: casualEmployee as Employee,
  financialYearId: targetFYId,
  gazettedLeaveTypes: mockGazettedLeaveTypes,
  holidayEvents: mockHolidayEvents,
  leaveRecords: [],
  referenceDate,
});

casualSchedule.entitlements.forEach((ent) => {
  if (ent.state !== 'EARNED_AVAILABLE') {
    throw new Error(`TEST A FAILED: Casual employee entitlement ${ent.leaveTypeName} (${ent.token}) state is ${ent.state}, expected EARNED_AVAILABLE. Lock reason: ${ent.lockReason}`);
  }
  if (!ent.isServiceEligible) {
    throw new Error(`TEST A FAILED: Casual employee entitlement ${ent.leaveTypeName} is marked service ineligible`);
  }
});
console.log('✓ TEST A PASSED: All Gazetted Leave events in FY 2026-27 (including past event 14 August 2026) passed joining-date check for Casual employee.');

// -------------------------------------------------------------------
// TEST B: Daily Wager Employee
// -------------------------------------------------------------------
console.log('\n--- TEST B: Daily Wager Employee ---');
const dailyWagerEmployee: Partial<Employee> = {
  employeeId: 'EMP-DW-GZ-001',
  employeeName: 'Dan Daily',
  joiningDate: '2026-10-15',
  payrollStatus: 'Daily Wager',
  gazettedEligible: true,
};

const dwSchedule = calculateEmployeeGazettedEntitlements({
  employee: dailyWagerEmployee as Employee,
  financialYearId: targetFYId,
  gazettedLeaveTypes: mockGazettedLeaveTypes,
  holidayEvents: mockHolidayEvents,
  leaveRecords: [],
  referenceDate,
});

const dwAug14 = dwSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GZ-14AUG');
if (!dwAug14) throw new Error('TEST B FAILED: 14 August entitlement missing');
if (dwAug14.state !== 'LOCKED') {
  throw new Error(`TEST B FAILED: Daily Wager 14 Aug state is ${dwAug14.state}, expected LOCKED`);
}
if (!dwAug14.lockReason?.includes('Employee joined on')) {
  throw new Error(`TEST B FAILED: Unexpected lock reason: ${dwAug14.lockReason}`);
}
console.log('✓ TEST B PASSED: 14 August 2026 remains LOCKED as Not Eligible for Daily Wager employee.');

// -------------------------------------------------------------------
// TEST C: Permanent Employee
// -------------------------------------------------------------------
console.log('\n--- TEST C: Permanent Employee ---');
const permanentEmployee: Partial<Employee> = {
  employeeId: 'EMP-PERM-GZ-001',
  employeeName: 'Paul Permanent',
  joiningDate: '2026-10-15',
  payrollStatus: 'Permanent',
  gazettedEligible: true,
};

const permSchedule = calculateEmployeeGazettedEntitlements({
  employee: permanentEmployee as Employee,
  financialYearId: targetFYId,
  gazettedLeaveTypes: mockGazettedLeaveTypes,
  holidayEvents: mockHolidayEvents,
  leaveRecords: [],
  referenceDate,
});

const permAug14 = permSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GZ-14AUG');
if (!permAug14) throw new Error('TEST C FAILED: 14 August entitlement missing');
if (permAug14.state !== 'LOCKED') {
  throw new Error(`TEST C FAILED: Permanent 14 Aug state is ${permAug14.state}, expected LOCKED`);
}
if (!permAug14.lockReason?.includes('Employee joined on')) {
  throw new Error(`TEST C FAILED: Unexpected lock reason: ${permAug14.lockReason}`);
}
console.log('✓ TEST C PASSED: 14 August 2026 remains LOCKED as Not Eligible for Permanent employee.');

// -------------------------------------------------------------------
// TEST D: Minimum Service Required Validation
// -------------------------------------------------------------------
console.log('\n--- TEST D: Minimum Service Required Validation ---');
const newCasualEmployee: Partial<Employee> = {
  employeeId: 'EMP-CASUAL-GZ-002',
  employeeName: 'New Casual',
  joiningDate: '2026-11-09', // Joined yesterday (1 day service)
  payrollStatus: 'Casual',
  gazettedEligible: true,
};

const mockGazettedTypesWithHighMinService = mockGazettedLeaveTypes.map((lt) => ({
  ...lt,
  minimumServiceDays: 30, // Requires 30 days service
}));

const casualMinServiceSchedule = calculateEmployeeGazettedEntitlements({
  employee: newCasualEmployee as Employee,
  financialYearId: targetFYId,
  gazettedLeaveTypes: mockGazettedTypesWithHighMinService,
  holidayEvents: mockHolidayEvents,
  leaveRecords: [],
  referenceDate: '2026-11-10',
});

casualMinServiceSchedule.entitlements.forEach((ent) => {
  if (ent.state !== 'LOCKED') {
    throw new Error(`TEST D FAILED: Entitlement ${ent.leaveTypeName} should be LOCKED due to minimum service requirement, got ${ent.state}`);
  }
  if (!ent.lockReason?.includes('Service tenure requirement not met')) {
    throw new Error(`TEST D FAILED: Unexpected lock reason for ${ent.leaveTypeName}: ${ent.lockReason}`);
  }
});
console.log('✓ TEST D PASSED: Minimum Service Required validation is fully enforced for Casual employees when service tenure is insufficient.');

// -------------------------------------------------------------------
// TEST E: Other Existing Validations (Inactive Events & Duplicate Prevention)
// -------------------------------------------------------------------
console.log('\n--- TEST E: Other Existing Validations ---');
const mockInactiveLeaveTypes: LeaveType[] = [
  ...mockGazettedLeaveTypes.filter((lt) => lt.leaveTypeId !== 'LT-GZ-14AUG'),
  { leaveTypeId: 'LT-GZ-14AUG', leaveTypeName: '14 August', leaveCode: '14-AUG', category: 'Gazetted Leaves', status: 'Inactive', quotaType: 'Event-Based', minimumServiceDays: 1, displayOrder: 1, maximumQuota: 1, createdDate: '2026-01-01' },
];

const inactiveSchedule = calculateEmployeeGazettedEntitlements({
  employee: casualEmployee as Employee,
  financialYearId: targetFYId,
  gazettedLeaveTypes: mockInactiveLeaveTypes,
  holidayEvents: mockHolidayEvents,
  leaveRecords: [],
  referenceDate,
});

const inactive14Aug = inactiveSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GZ-14AUG');
if (inactive14Aug && inactive14Aug.state === 'EARNED_AVAILABLE') {
  throw new Error('TEST E FAILED: Inactive leave type was not excluded/locked');
}

const dupValidation = validateGazettedEntitlementsSelection({
  requestedTokens: ['GZ_FY-2026-27_LT-GZ-14AUG', 'GZ_FY-2026-27_LT-GZ-14AUG'],
  schedule: casualSchedule,
  requestedDays: 2,
});
if (dupValidation.valid) {
  throw new Error('TEST E FAILED: Duplicate entitlement tokens were not caught!');
}
console.log('✓ TEST E PASSED: Inactive events and duplicate token selection prevention remain fully operational.');

// -------------------------------------------------------------------
// TEST F: Financial Year Boundaries
// -------------------------------------------------------------------
console.log('\n--- TEST F: Financial Year Boundaries ---');
const fy2526Schedule = calculateEmployeeGazettedEntitlements({
  employee: casualEmployee as Employee,
  financialYearId: 'FY-2025-26',
  gazettedLeaveTypes: mockGazettedLeaveTypes,
  holidayEvents: [
    { eventId: 'EV-14AUG-25', leaveTypeId: 'LT-GZ-14AUG', financialYearId: 'FY-2025-26', eventDate: '2025-08-14', status: 'Active', eventName: '14 August', year: 2025, category: 'Gazetted Leaves', createdDate: '2025-01-01' },
  ],
  leaveRecords: [],
  referenceDate,
});

const fy2526Ent = fy2526Schedule.entitlements.find((e) => e.leaveTypeId === 'LT-GZ-14AUG');
if (!fy2526Ent) throw new Error('TEST F FAILED: FY-2025-26 entitlement missing');
if (fy2526Ent.financialYearId !== 'FY-2025-26') {
  throw new Error(`TEST F FAILED: Unexpected FY ID: ${fy2526Ent.financialYearId}`);
}
console.log('✓ TEST F PASSED: Financial Year boundary controls entitlement evaluation cleanly.');

// -------------------------------------------------------------------
// TEST G: Previous Financial Year Restriction for Casual Employee
// -------------------------------------------------------------------
console.log('\n--- TEST G: Previous Financial Year Restriction for Casual Employee ---');
const prevFYGazettedSchedule = calculateEmployeeGazettedEntitlements({
  employee: casualEmployee as Employee,
  financialYearId: 'FY-2025-26',
  gazettedLeaveTypes: mockGazettedLeaveTypes,
  holidayEvents: [
    { eventId: 'EV-14AUG-25', leaveTypeId: 'LT-GZ-14AUG', financialYearId: 'FY-2025-26', eventDate: '2025-08-14', status: 'Active', eventName: '14 August', year: 2025, category: 'Gazetted Leaves', createdDate: '2025-01-01' },
  ],
  leaveRecords: [],
  referenceDate,
  targetFinancialYearId: targetFYId,
});

const prevFY14Aug = prevFYGazettedSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GZ-14AUG');
if (!prevFY14Aug) throw new Error('TEST G FAILED: FY-2025-26 entitlement missing');
if (prevFY14Aug.state !== 'LOCKED') {
  throw new Error(`TEST G FAILED: FY-2025-26 entitlement should be LOCKED for Casual employee joined in FY 2026-27, but got ${prevFY14Aug.state}`);
}
console.log('✓ TEST G PASSED: Previous Financial Year (FY 2025-26) Gazetted entitlements remain LOCKED as Not Eligible for Casual employees.');

console.log('\n================================================================');
console.log('ALL CASUAL EMPLOYEE GAZETTED LEAVE ELIGIBILITY TESTS PASSED!');
console.log('================================================================\n');

