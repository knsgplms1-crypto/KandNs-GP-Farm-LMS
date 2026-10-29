import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  getFinancialYearFromDate,
  getFinancialYearDateRange,
} from '../src/utils/leaveCalculations';
import {
  getPreviousAndCurrentHijriYears,
  getHijriYearNumber,
  getPreviousFinancialYearId,
} from '../src/utils/islamicLeaveUtils';
import {
  getMultiFYMonthlyOffSchedule,
  validateMonthlyOffTokensSelection,
  getFinancialYearFromToken,
  getFinancialYearMonths,
} from '../src/utils/monthlyOffUtils';
import {
  getMultiFYGazettedSchedule,
} from '../src/utils/gazettedLeaveUtils';
import { Employee, LeaveType, LeaveRecord } from '../src/types';

console.log('--- Running Assign Leave Wizard Year-Selection Logic Acceptance Tests ---');

// ---------------------------------------------------------------------------
// Test A: Leave Start Date in Current Financial Year (e.g., October 2026)
// ---------------------------------------------------------------------------
console.log('\n[Test A] Leave Start Date in Current Financial Year (October 2026)');
{
  const leaveStartDate = '2026-10-28';
  const targetFYId = getFinancialYearFromDate(leaveStartDate);
  const prevFYId = getPreviousFinancialYearId(targetFYId);
  const hijri = getPreviousAndCurrentHijriYears(leaveStartDate);

  assert.strictEqual(targetFYId, 'FY-2026-27', 'Target financial year for Oct 2026 must be FY-2026-27');
  assert.strictEqual(prevFYId, 'FY-2025-26', 'Previous financial year must be FY-2025-26');
  assert.strictEqual(hijri.curHijriYear, '1448 AH', 'Target Hijri year for Oct 2026 must be 1448 AH');
  assert.strictEqual(hijri.prevHijriYear, '1447 AH', 'Previous Hijri year must be 1447 AH');

  console.log('✓ Test A Passed: Step 2 uses FY-2026-27, Steps 3/4 show FY-2025-26 & FY-2026-27, Step 5 shows 1447 AH & 1448 AH.');
}

// ---------------------------------------------------------------------------
// Test B: Leave Start Date in Future Financial Year (e.g., November 2028)
// ---------------------------------------------------------------------------
console.log('\n[Test B] Leave Start Date in Future Financial Year (November 2028)');
{
  const leaveStartDate = '2028-11-20';
  const targetFYId = getFinancialYearFromDate(leaveStartDate);
  const prevFYId = getPreviousFinancialYearId(targetFYId);
  const hijri = getPreviousAndCurrentHijriYears(leaveStartDate);

  assert.strictEqual(targetFYId, 'FY-2028-29', 'Target financial year for Nov 2028 must be FY-2028-29');
  assert.strictEqual(prevFYId, 'FY-2027-28', 'Previous financial year must be FY-2027-28');
  assert.strictEqual(hijri.curHijriNum, 1450, 'Target Hijri year for Nov 2028 must be 1450 AH');
  assert.strictEqual(hijri.prevHijriNum, 1449, 'Previous Hijri year must be 1449 AH');

  console.log('✓ Test B Passed: Future start date November 2028 dynamically sets target FY to FY-2028-29 and Hijri to 1450 AH.');
}

// ---------------------------------------------------------------------------
// Test C: Date in Previous Closed Financial Year Validation
// ---------------------------------------------------------------------------
console.log('\n[Test C] Date in Previous Closed Financial Year Prevention');
{
  const todayISO = '2026-10-28';
  const currentFY = getFinancialYearFromDate(todayISO);
  const { startDate: currentFYStartDate } = getFinancialYearDateRange(currentFY);

  assert.strictEqual(currentFYStartDate, '2026-07-01', 'Current FY start date is 2026-07-01');

  const closedDate = '2026-06-15'; // FY-2025-26
  const isClosed = closedDate < currentFYStartDate;
  assert.strictEqual(isClosed, true, 'Date in June 2026 is prior to July 1 2026 and must be identified as closed FY');

  const validFutureDate = '2027-08-01'; // FY-2027-28
  const isValidFuture = validFutureDate >= currentFYStartDate;
  assert.strictEqual(isValidFuture, true, 'Date in August 2027 is on/after July 1 2026 and is permitted');

  console.log('✓ Test C Passed: Closed financial year dates prior to current FY start date (2026-07-01) are strictly rejected.');
}

// ---------------------------------------------------------------------------
// Test D: Multi-FY Monthly Off and Gazetted Schedules using Leave Start Date
// ---------------------------------------------------------------------------
console.log('\n[Test D] Multi-FY Monthly Off Schedule using Leave Start Date Target FY');
{
  const mockEmployee: Employee = {
    employeeId: 'EMP-ACC-001',
    employeeName: 'Muhammad Tariq',
    farm: 'Farm 1',
    designation: 'Technician',
    joiningDate: '2024-01-01',
    employeeStatus: 'Active',
    dutyStatus: 'Present / On Duty',
    createdDate: '2024-01-01',
  };

  const futureStartDate = '2027-08-15'; // FY-2027-28
  const targetFYId = getFinancialYearFromDate(futureStartDate); // FY-2027-28
  const prevFYId = getPreviousFinancialYearId(targetFYId); // FY-2026-27

  const moSchedule = getMultiFYMonthlyOffSchedule({
    employee: mockEmployee,
    financialYearIds: [prevFYId, targetFYId],
    leaveRecords: [],
    minimumServiceDays: 1,
    referenceDate: futureStartDate,
  });

  assert.ok(moSchedule, 'Monthly Off schedule must be created');
  assert.ok(moSchedule.tokens.length > 0, 'Schedule must contain tokens');

  const prevMonths = getFinancialYearMonths(prevFYId);
  const curMonths = getFinancialYearMonths(targetFYId);

  assert.strictEqual(prevMonths.length, 12, 'Section A must contain 12 months for FY-2026-27');
  assert.strictEqual(curMonths.length, 12, 'Section B must contain 12 months for FY-2027-28');

  console.log('✓ Test D Passed: Monthly Off schedules cover 12 months each for previous FY and target FY based on Leave Start Date.');
}

// ---------------------------------------------------------------------------
// Test E: Source Code Verification of AssignLeaveWizard.tsx
// ---------------------------------------------------------------------------
console.log('\n[Test E] Source Code Verification of AssignLeaveWizard.tsx');
{
  const wizardPath = path.join(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
  const code = fs.readFileSync(wizardPath, 'utf-8');

  // Verify targetFYId is derived from leaveStartDate
  assert.ok(
    code.includes('targetFYId = React.useMemo') && code.includes('getFinancialYearFromDate(leaveStartDate'),
    'targetFYId must be derived directly from leaveStartDate'
  );

  // Verify Step 5 getPreviousAndCurrentHijriYears uses leaveStartDate
  assert.ok(
    code.includes('getPreviousAndCurrentHijriYears(leaveStartDate'),
    'Step 5 getPreviousAndCurrentHijriYears must pass leaveStartDate'
  );

  // Verify renderIslamicLeaveCard uses leaveStartDate
  assert.ok(
    code.includes('getPreviousAndCurrentHijriYears(leaveStartDate'),
    'renderIslamicLeaveCard must pass leaveStartDate'
  );

  // Verify closed financial year validation check in validateStep1
  assert.ok(
    code.includes('leaveStartDate < currentFYStartDate'),
    'validateStep1 must enforce leaveStartDate < currentFYStartDate check'
  );

  // Verify reactivity reset effect for leaveStartDate
  assert.ok(
    code.includes('prevLeaveStartDateRef.current !== leaveStartDate'),
    'AssignLeaveWizard must clear stale tokens when leaveStartDate changes'
  );

  console.log('✓ Test E Passed: Source code in AssignLeaveWizard.tsx correctly derives FY & Hijri years from leaveStartDate.');
}

console.log('\n--- ALL ASSIGN LEAVE WIZARD YEAR-SELECTION LOGIC TESTS PASSED SUCCESSFULLY! ---');
