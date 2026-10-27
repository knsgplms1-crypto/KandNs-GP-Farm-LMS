import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  EmployeeQuotaSetup,
} from '../src/types';
import { calculateEmployeeMonthlyOffTokens, validateMonthlyOffTokensSelection } from '../src/utils/monthlyOffUtils';
import { calculateEmployeeGazettedEntitlements, validateGazettedEntitlementsSelection } from '../src/utils/gazettedLeaveUtils';
import { calculateEmployeeIslamicSchedule } from '../src/utils/islamicLeaveUtils';
import { isQuotaBasedLeaveType } from '../src/utils/leaveCalculations';

console.log('--- Running Steps 3, 4, 5 Quota Dependency Fix Unit Tests ---');

// Mock Data
const mockEmployee: Employee = {
  employeeId: 'EMP-999',
  employeeName: 'Tariq Mahmood',
  farm: 'Farm Beta',
  designation: 'Supervisor',
  joiningDate: '2024-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  monthlyOffEligible: true,
  gazettedEligible: true,
  islamicEligible: true,
  createdDate: '2024-01-01',
};

const cardLeaveType: LeaveType = {
  leaveTypeId: 'LT-001',
  leaveTypeName: 'Annual Leave',
  leaveCode: 'AL',
  category: 'Card Leaves',
  quotaType: 'Standard',
  maximumQuota: 14,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2026-07-01',
};

const gazettedLeaveType: LeaveType = {
  leaveTypeId: 'LT-GAZ-PAKISTAN-DAY',
  leaveTypeName: 'Pakistan Day',
  leaveCode: 'PAK-DAY',
  category: 'Gazetted Leaves',
  quotaType: 'Standard',
  maximumQuota: 1,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 20,
  createdDate: '2026-07-01',
};

const islamicLeaveType: LeaveType = {
  leaveTypeId: 'LT-ISL-EID_UL_FITR',
  leaveTypeName: 'Eid-ul-Fitr',
  leaveCode: 'EUF',
  category: 'Islamic Holidays',
  quotaType: 'Standard',
  maximumQuota: 5,
  minimumServiceDays: 1,
  status: 'Active',
  displayOrder: 30,
  createdDate: '2026-07-01',
};

// Card Leave quota setup with EMPTY monthlyOffMonths and EMPTY gazettedHolidayIds
const emptyMonthlyOffAndGazettedQuotaSetup: EmployeeQuotaSetup = {
  id: 'EMP-999_FY-2026-27',
  employeeId: 'EMP-999',
  employeeName: 'Tariq Mahmood',
  farmId: 'Farm Beta',
  designation: 'Supervisor',
  financialYearId: 'FY-2026-27',
  isCompleted: true,
  status: 'Completed',
  basicQuotas: {
    'LT-001': 14,
  },
  monthlyOffMonths: [], // Empty!
  gazettedHolidayIds: [], // Empty!
  islamicHolidays: {},
  totalEntitlementDays: 14,
  createdDate: '2026-07-01',
  createdBy: 'System',
  lastUpdated: '2026-07-01',
};

// Test 1: Card Leave is correctly identified as quota-based
console.log('[Test 1] Card Leave Quota Identification');
assert.strictEqual(isQuotaBasedLeaveType(cardLeaveType), true, 'Card Leave must be quota-based');
assert.strictEqual(isQuotaBasedLeaveType(gazettedLeaveType), false, 'Gazetted Leave must NOT be quota-based');
assert.strictEqual(isQuotaBasedLeaveType(islamicLeaveType), false, 'Islamic Holiday must NOT be quota-based');
console.log('✓ Test 1 Passed: Quota-based classification is preserved for Card Leave and excluded for Steps 3, 4, 5.');

// Test 2: Monthly Off for July 2026 succeeds even when Card Leave quota setup has empty monthlyOffMonths
console.log('[Test 2] Monthly Off July 2026 Assignment Without Card Leave Setup Requirement');
const moSchedule = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [],
  minimumServiceDays: 1,
});

const julyToken = moSchedule.tokens.find((t) => t.token === '2026-07');
assert.ok(julyToken, 'July 2026 token should exist');
assert.strictEqual(julyToken.state, 'EARNED_AVAILABLE', 'July 2026 token state must be EARNED_AVAILABLE');
assert.strictEqual(julyToken.isServiceEligible, true, 'Employee should be service eligible for July 2026');

const moVal = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07'],
  schedule: moSchedule,
  requestedDays: 1,
});
assert.strictEqual(moVal.valid, true, 'Validation for July 2026 Monthly Off selection must pass');
console.log('✓ Test 2 Passed: Monthly Off July 2026 is EARNED_AVAILABLE and valid without Card Leave setup dependency.');

// Test 3: Eligible Gazetted Leave succeeds without Card Leave quota setup requirement
console.log('[Test 3] Gazetted Leave Assignment Without Card Leave Setup Requirement');
const gazSchedule = calculateEmployeeGazettedEntitlements({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  gazettedLeaveTypes: [gazettedLeaveType],
  holidayEvents: [{
    eventId: 'EV-PAK-DAY',
    leaveTypeId: 'LT-GAZ-PAKISTAN-DAY',
    eventName: 'Pakistan Day',
    year: 2027,
    eventDate: '2027-03-23',
    category: 'Gazetted Leaves',
    status: 'Active',
    financialYearId: 'FY-2026-27',
    createdDate: '2026-07-01',
  }],
  leaveRecords: [],
});

const pakDayEnt = gazSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GAZ-PAKISTAN-DAY');
assert.ok(pakDayEnt, 'Pakistan Day entitlement should exist');
assert.strictEqual(pakDayEnt.state, 'EARNED_AVAILABLE', 'Pakistan Day entitlement state must be EARNED_AVAILABLE');

const gazVal = validateGazettedEntitlementsSelection({
  requestedTokens: [pakDayEnt.token],
  schedule: gazSchedule,
  requestedDays: 1,
});
assert.strictEqual(gazVal.valid, true, 'Validation for Pakistan Day Gazetted Leave must pass');
console.log('✓ Test 3 Passed: Gazetted Leave is EARNED_AVAILABLE and valid without Card Leave setup dependency.');

// Test 4: Eligible Islamic Holiday succeeds without Card Leave quota setup requirement
console.log('[Test 4] Islamic Holiday Assignment Without Card Leave Setup Requirement');
const islSchedule = calculateEmployeeIslamicSchedule({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  islamicLeaveTypes: [islamicLeaveType],
  holidayEvents: [{
    eventId: 'FY-2026-27_EID_UL_FITR',
    financialYearId: 'FY-2026-27',
    holidayKey: 'EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    category: 'Islamic Holidays',
    declaredDays: 5,
    eventDates: ['2027-03-30', '2027-03-31'],
    startDate: '2027-03-30',
    endDate: '2027-04-03',
    status: 'Active',
    createdDate: '2026-07-01',
  }],
  leaveRecords: [],
  quotaSetup: emptyMonthlyOffAndGazettedQuotaSetup,
});

const eidEnt = islSchedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR');
assert.ok(eidEnt, 'Eid-ul-Fitr entitlement should exist');
assert.strictEqual(eidEnt.entitledDays, 5, 'Eid-ul-Fitr entitledDays should be 5 from event');
assert.strictEqual(eidEnt.state, 'EARNED_AVAILABLE', 'Eid-ul-Fitr entitlement state must be EARNED_AVAILABLE');
console.log('✓ Test 4 Passed: Islamic Holiday Eid-ul-Fitr has 5 days available and is EARNED_AVAILABLE without Card Leave setup dependency.');

// Test 5: Duplicate Monthly Off assignment remains blocked
console.log('[Test 5] Duplicate Monthly Off Prevention');
const existingRecord: LeaveRecord = {
  leaveId: 'LV-2026-000001',
  employeeId: 'EMP-999',
  employeeName: 'Tariq Mahmood',
  farmId: 'Farm Beta',
  designation: 'Supervisor',
  leaveStartDate: '2026-07-05',
  expectedReturnDate: '2026-07-06',
  totalLeaveDays: 1,
  selectedLeaveTypes: [{
    leaveTypeId: 'LT-MO-JUL',
    leaveTypeName: 'Jul Off',
    days: 1,
    category: 'Monthly Off Leaves',
    consumedEntitlements: ['2026-07'],
  }],
  status: 'Active',
  createdBy: 'System',
  createdDate: '2026-07-05',
};

const moScheduleConsumed = calculateEmployeeMonthlyOffTokens({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [existingRecord],
});

const julyTokenConsumed = moScheduleConsumed.tokens.find((t) => t.token === '2026-07');
assert.ok(julyTokenConsumed);
assert.strictEqual(julyTokenConsumed.state, 'CONSUMED', 'July 2026 token state must be CONSUMED when already used');

const duplicateMoVal = validateMonthlyOffTokensSelection({
  requestedTokens: ['2026-07'],
  schedule: moScheduleConsumed,
  requestedDays: 1,
});
assert.strictEqual(duplicateMoVal.valid, false, 'Duplicate selection of consumed July 2026 token must fail validation');
console.log('✓ Test 5 Passed: Duplicate Monthly Off assignment correctly blocked when already consumed.');

// Test 6: Ineligible employee restrictions continue to be enforced
console.log('[Test 6] Profile Eligibility Restrictions Enforcement');
const ineligibleEmployee: Employee = {
  ...mockEmployee,
  monthlyOffEligible: false,
  gazettedEligible: false,
  islamicEligible: false,
};

const moIneligibleSchedule = calculateEmployeeMonthlyOffTokens({
  employee: ineligibleEmployee,
  financialYearId: 'FY-2026-27',
  leaveRecords: [],
});
const juneToken = moIneligibleSchedule.tokens.find((t) => t.token === '2026-07');
assert.strictEqual(juneToken?.state, 'LOCKED', 'Monthly Off should be LOCKED for ineligible employee');

const gazIneligibleSchedule = calculateEmployeeGazettedEntitlements({
  employee: ineligibleEmployee,
  financialYearId: 'FY-2026-27',
  gazettedLeaveTypes: [gazettedLeaveType],
  leaveRecords: [],
});
const gazIneligibleEnt = gazIneligibleSchedule.entitlements.find((e) => e.leaveTypeId === 'LT-GAZ-PAKISTAN-DAY');
assert.strictEqual(gazIneligibleEnt?.state, 'LOCKED', 'Gazetted Leave should be LOCKED for ineligible employee');

const islIneligibleSchedule = calculateEmployeeIslamicSchedule({
  employee: ineligibleEmployee,
  financialYearId: 'FY-2026-27',
  islamicLeaveTypes: [islamicLeaveType],
  leaveRecords: [],
});
const islIneligibleEnt = islIneligibleSchedule.currentFyEntitlements.find((e) => e.leaveTypeId === 'LT-ISL-EID_UL_FITR');
assert.strictEqual(islIneligibleEnt?.state, 'LOCKED', 'Islamic Holiday should be LOCKED for ineligible employee');

console.log('✓ Test 6 Passed: Ineligible profile status correctly locks Monthly Off, Gazetted, and Islamic Holiday categories.');

console.log('--- ALL STEPS 3, 4, 5 QUOTA FIX TESTS PASSED SUCCESSFULLY! ---');
