import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  IslamicHolidayEvent,
} from '../src/types';
import { calculateEmployeeIslamicSchedule, getCanonicalIslamicHolidayKey } from '../src/utils/islamicLeaveUtils';

console.log('--- Running Islamic Holiday Mapping Fix Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ahmad',
  farm: 'Farm Alpha',
  designation: 'Supervisor',
  joiningDate: '2023-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-01',
  islamicEligible: true,
};

const leaveTypeFitr: LeaveType = {
  leaveTypeId: 'LT-ISL-EID_UL_FITR',
  leaveTypeName: 'Eid-ul-Fitr',
  leaveCode: 'EUF',
  category: 'Islamic Holidays',
  quotaType: 'Standard',
  maximumQuota: 5,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2026-01-01',
};

const holidayEventFitr: IslamicHolidayEvent = {
  eventId: 'FY-2026-27_EID_UL_FITR',
  financialYearId: 'FY-2026-27',
  holidayKey: 'EID_UL_FITR',
  eventName: 'Eid-ul-Fitr',
  category: 'Islamic Holidays',
  declaredDays: 3,
  eventDates: ['2027-03-10', '2027-03-11', '2027-03-12'],
  startDate: '2027-03-10',
  endDate: '2027-03-12',
  status: 'Active',
  createdDate: '2026-01-01',
};

// Test 1: Verify getCanonicalIslamicHolidayKey
console.log('Running Test 1: Canonical Key Resolution');
const key = getCanonicalIslamicHolidayKey(leaveTypeFitr);
assert.strictEqual(key, 'EID_UL_FITR', `Expected EID_UL_FITR, got ${key}`);
console.log('✓ Test 1 Passed');

// Test 2: Verify calculateEmployeeIslamicSchedule mapping
console.log('Running Test 2: Islamic Schedule Mapping');
const schedule = calculateEmployeeIslamicSchedule({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  islamicLeaveTypes: [leaveTypeFitr],
  holidayEvents: [holidayEventFitr],
});

const fitrEnt = schedule.currentFyEntitlements.find(e => e.leaveTypeId === 'LT-ISL-EID_UL_FITR');
assert.ok(fitrEnt, 'Entitlement should be found');
assert.strictEqual(fitrEnt.entitledDays, 3, `Expected 3 entitled days, got ${fitrEnt.entitledDays}`);
console.log('✓ Test 2 Passed');
