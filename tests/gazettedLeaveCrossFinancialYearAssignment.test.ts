import assert from 'node:assert';
import { Employee, LeaveRecord, LeaveType, GazettedHolidayEvent } from '../src/types';
import {
  calculateEmployeeGazettedEntitlements,
  getMultiFYGazettedSchedule,
  validateGazettedEntitlementsSelection,
  getGazettedEntitlementToken,
  getPreviousFinancialYearId,
} from '../src/utils/gazettedLeaveUtils';

console.log('--- Running Step 4 Gazetted Leaves Cross Financial Year Assignment Test Suite ---');

const mockEmployee: Employee = {
  employeeId: 'EMP-GZ-TEST-001',
  employeeName: 'Zubair Ahmed',
  farm: 'GP Farm B',
  designation: 'Poultry Officer',
  joiningDate: '2024-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2024-01-01',
};

const gazettedLeaveType: LeaveType = {
  leaveTypeId: 'LT-GZ-28MAY',
  leaveTypeName: 'Youm-e-Takbeer (28 May)',
  category: 'Gazetted Leaves',
  quotaType: 'Standard',
  maximumQuota: 1,
  minimumServiceDays: 1,
  displayOrder: 1,
  status: 'Active',
  createdDate: '2024-01-01',
};

const augustHolidayType: LeaveType = {
  leaveTypeId: 'LT-GZ-14AUG',
  leaveTypeName: 'Independence Day (14 August)',
  category: 'Gazetted Leaves',
  quotaType: 'Standard',
  maximumQuota: 1,
  minimumServiceDays: 1,
  displayOrder: 2,
  status: 'Active',
  createdDate: '2024-01-01',
};

const curFYId = 'FY-2026-27';
const prevFYId = 'FY-2025-26';

// Test A — Previous Financial Year
console.log('\n[Test A] Previous Financial Year selection ("FY-2025-26_LT-GZ-28MAY")');
{
  const multiFYSchedule = getMultiFYGazettedSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    gazettedLeaveTypes: [gazettedLeaveType, augustHolidayType],
    leaveRecords: [],
  });

  const prevToken = getGazettedEntitlementToken(prevFYId, 'LT-GZ-28MAY'); // "FY-2025-26_LT-GZ-28MAY"
  assert.strictEqual(prevToken, 'FY-2025-26_LT-GZ-28MAY');

  const prevEnt = multiFYSchedule.entitlements.find((e) => e.token === prevToken);
  assert.ok(prevEnt, 'Token FY-2025-26_LT-GZ-28MAY must exist in multi-FY schedule');
  assert.strictEqual(prevEnt?.financialYearId, prevFYId, 'Token must be associated with FY-2025-26');
  assert.strictEqual(prevEnt?.eventDate, '2026-05-28', 'Event date must be 2026-05-28');

  const valResult = validateGazettedEntitlementsSelection({
    requestedTokens: [prevToken],
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(valResult.valid, true, `Previous FY selection must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test A Passed: Token "FY-2025-26_LT-GZ-28MAY" validated against FY-2025-26.');
}

// Test B — Current Financial Year
console.log('\n[Test B] Current Financial Year selection ("FY-2026-27_LT-GZ-14AUG")');
{
  const multiFYSchedule = getMultiFYGazettedSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    gazettedLeaveTypes: [gazettedLeaveType, augustHolidayType],
    leaveRecords: [],
  });

  const curToken = getGazettedEntitlementToken(curFYId, 'LT-GZ-14AUG'); // "FY-2026-27_LT-GZ-14AUG"
  const valResult = validateGazettedEntitlementsSelection({
    requestedTokens: [curToken],
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(valResult.valid, true, `Current FY selection must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test B Passed: Current FY Gazetted Holiday selection remains fully functional.');
}

// Test C — Mixed Financial Years
console.log('\n[Test C] Mixed Financial Years Selection (Previous FY + Current FY together)');
{
  const multiFYSchedule = getMultiFYGazettedSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    gazettedLeaveTypes: [gazettedLeaveType, augustHolidayType],
    leaveRecords: [],
  });

  const prevToken = getGazettedEntitlementToken(prevFYId, 'LT-GZ-28MAY'); // FY-2025-26_LT-GZ-28MAY
  const curToken = getGazettedEntitlementToken(curFYId, 'LT-GZ-14AUG');   // FY-2026-27_LT-GZ-14AUG

  const valResult = validateGazettedEntitlementsSelection({
    requestedTokens: [prevToken, curToken],
    schedule: multiFYSchedule,
    requestedDays: 2,
  });

  assert.strictEqual(valResult.valid, true, `Mixed FY selection must be valid, got error: ${valResult.errorMessage}`);
  console.log('✓ Test C Passed: Eligible Gazetted Holidays from both FY-2025-26 and FY-2026-27 can be assigned together in one operation.');
}

// Test D — Invalid Configuration
console.log('\n[Test D] Invalid Configuration Token Handling');
{
  const multiFYSchedule = getMultiFYGazettedSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    gazettedLeaveTypes: [gazettedLeaveType],
    leaveRecords: [],
  });

  const invalidToken = 'FY-2025-26_LT-GZ-NONEXISTENT';
  const valResult = validateGazettedEntitlementsSelection({
    requestedTokens: [invalidToken],
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(valResult.valid, false, 'Invalid token must be rejected');
  assert.ok(valResult.errorMessage?.includes('not configured'), 'Error message must specify not configured');
  console.log('✓ Test D Passed: Invalid holiday tokens continue to be rejected with a clear validation message.');
}

// Test E — Duplicate Prevention
console.log('\n[Test E] Duplicate Assignment Prevention');
{
  const existingRecord: LeaveRecord = {
    leaveId: 'LV-2026-GZ-001',
    employeeId: 'EMP-GZ-TEST-001',
    employeeName: 'Zubair Ahmed',
    farmId: 'GP Farm B',
    designation: 'Poultry Officer',
    leaveStartDate: '2026-05-28',
    expectedReturnDate: '2026-05-29',
    totalLeaveDays: 1,
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-GZ-28MAY',
        leaveTypeName: 'Youm-e-Takbeer (28 May)',
        days: 1,
        consumedEntitlements: ['FY-2025-26_LT-GZ-28MAY'],
      },
    ],
    status: 'Active',
    createdBy: 'Admin',
    createdDate: '2026-05-28',
  };

  const multiFYSchedule = getMultiFYGazettedSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, curFYId],
    gazettedLeaveTypes: [gazettedLeaveType],
    leaveRecords: [existingRecord],
  });

  const prevToken = 'FY-2025-26_LT-GZ-28MAY';
  const ent = multiFYSchedule.entitlements.find((e) => e.token === prevToken);
  assert.strictEqual(ent?.state, 'CONSUMED', 'Assigned token must have state CONSUMED');

  const valResult = validateGazettedEntitlementsSelection({
    requestedTokens: [prevToken],
    schedule: multiFYSchedule,
    requestedDays: 1,
  });

  assert.strictEqual(valResult.valid, false, 'Consuming already assigned token must be rejected');
  assert.ok(valResult.errorMessage?.includes('already been consumed'), 'Error message must note duplicate consumption');
  console.log('✓ Test E Passed: Already consumed Gazetted Holidays are strictly blocked from duplicate assignment.');
}

console.log('\n--- ALL STEP 4 GAZETTED LEAVES CROSS FINANCIAL YEAR TESTS PASSED SUCCESSFULLY! ---');
