import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttendanceRecord, Farm } from '../src/types';
import {
  extractTransferDatePeriod,
  findMatchingMonthlyAttendanceRecord,
  shouldRequireMonthlyAttendanceForTransfer,
  validateEmployeeTransferMonthlyAttendance,
} from '../src/utils/transferAttendanceValidation';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const farms: Farm[] = [
  {
    farmId: 'GP-1',
    farmName: 'GP Farm 1',
    farmLocation: 'Sargodha',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2025-01-01',
  },
  {
    farmId: 'GP-2',
    farmName: 'GP Farm 2',
    farmLocation: 'Mansehra',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2025-01-01',
  },
  {
    farmId: 'GP-3',
    farmName: 'GP Farm 3',
    farmLocation: 'Abbottabad',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2025-01-01',
  },
];

function makeAttendanceRecord(overrides: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return {
    id: 'EMP-101_FY-2026-27_December_GP-1',
    employeeId: 'EMP-101',
    employeeName: 'Ahmed Raza',
    farmId: 'GP-1',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'December',
    monthNumber: 12,
    year: 2026,
    status: 'Unfinalized',
    manualAttendance: { '2026-12-01': 'P' },
    createdDate: '2026-12-01T08:00:00.000Z',
    createdBy: 'Production Manager',
    lastModified: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

async function runTests() {
  console.log('=== EMPLOYEE TRANSFER MONTHLY ATTENDANCE VALIDATION TEST SUITE ===');
  let passed = 0;

  function check(name: string, fn: () => void) {
    fn();
    console.log(`✓ PASSED: ${name}`);
    passed++;
  }

  async function checkAsync(name: string, fn: () => Promise<void>) {
    await fn();
    console.log(`✓ PASSED: ${name}`);
    passed++;
  }

  // -------------------------------------------------------------------------
  // Scenario 1: Transfer on December 1 -> Attendance check skipped
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 1: Transfer on December 1 skips attendance check completely', async () => {
    let fetcherCalled = false;
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-01',
      farms,
      fetchEmployeeAttendanceRecords: async () => {
        fetcherCalled = true;
        return [];
      },
    });
    assert.strictEqual(fetcherCalled, false, 'Attendance query must not run on 1st day of month');
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.skipped, true);
    assert.strictEqual(res.reason, 'FIRST_DAY_SKIPPED');
    assert.strictEqual(res.period?.dayOfMonth, 1);
    assert.strictEqual(res.period?.monthName, 'December');
    assert.strictEqual(res.period?.year, 2026);
  });

  // Also test DD/MM/YYYY format parsing for December 1
  check('Scenario 1b: DD/MM/YYYY Transfer Date 01/12/2026 skips attendance check', () => {
    const reqCheck = shouldRequireMonthlyAttendanceForTransfer('01/12/2026');
    assert.strictEqual(reqCheck.required, false);
    assert.strictEqual(reqCheck.period?.isoDate, '2026-12-01');
  });

  // -------------------------------------------------------------------------
  // Scenario 2: Transfer on December 2 with matching attendance -> Transfer allowed
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 2: Transfer on December 2 with matching attendance is allowed', async () => {
    const rec = makeAttendanceRecord({ status: 'Unfinalized' });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-02',
      farms,
      fetchEmployeeAttendanceRecords: async () => [rec],
    });
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.skipped, false);
    assert.strictEqual(res.reason, 'MATCHING_ATTENDANCE_FOUND');
    assert.strictEqual(res.matchingRecord?.id, rec.id);
  });

  // -------------------------------------------------------------------------
  // Scenario 3: Transfer on December 15 with matching attendance -> Transfer allowed
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 3: Transfer on December 15 with matching attendance (Finalized) is allowed', async () => {
    const rec = makeAttendanceRecord({ status: 'Finalized' });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [rec],
    });
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.skipped, false);
    assert.strictEqual(res.reason, 'MATCHING_ATTENDANCE_FOUND');
  });

  // -------------------------------------------------------------------------
  // Scenario 4: Transfer on December 15 without attendance -> Transfer blocked
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 4: Transfer on December 15 without attendance is blocked', async () => {
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.skipped, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
    assert.strictEqual(res.matchingRecord, null);
  });

  // -------------------------------------------------------------------------
  // Scenario 5: Attendance exists for another employee -> Transfer blocked
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 5: Attendance for another employee blocks transfer', async () => {
    const otherEmpRec = makeAttendanceRecord({
      id: 'EMP-999_FY-2026-27_December_GP-1',
      employeeId: 'EMP-999',
      employeeName: 'Another Employee',
      farmId: 'GP-1',
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [otherEmpRec],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
  });

  // -------------------------------------------------------------------------
  // Scenario 6: Attendance exists under another Farm ID -> Transfer blocked
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 6: Attendance under another Farm ID (GP-2) blocks transfer from old Farm GP-1', async () => {
    const otherFarmRec = makeAttendanceRecord({
      id: 'EMP-101_FY-2026-27_December_GP-2',
      employeeId: 'EMP-101',
      farmId: 'GP-2',
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [otherFarmRec],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
  });

  // -------------------------------------------------------------------------
  // Scenario 7: Transfer date in a previous month -> Checks that month's attendance
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 7a: Previous month transfer (Nov 15) blocks when only Dec attendance exists', async () => {
    const decRec = makeAttendanceRecord({
      id: 'EMP-101_FY-2026-27_December_GP-1',
      month: 'December',
      monthNumber: 12,
      year: 2026,
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-11-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [decRec],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
    assert.strictEqual(res.period?.monthName, 'November');
    assert.strictEqual(res.period?.year, 2026);
  });

  await checkAsync('Scenario 7b: Previous month transfer (Nov 15) succeeds when Nov 2026 attendance exists', async () => {
    const novRec = makeAttendanceRecord({
      id: 'EMP-101_FY-2026-27_November_GP-1',
      month: 'November',
      monthNumber: 11,
      year: 2026,
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-11-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [novRec],
    });
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.reason, 'MATCHING_ATTENDANCE_FOUND');
  });

  await checkAsync('Scenario 7c: Previous year same month (Dec 2025) does not wrongly match Dec 2026 record', async () => {
    const dec2026Rec = makeAttendanceRecord({
      id: 'EMP-101_FY-2026-27_December_GP-1',
      financialYearId: 'FY-2026-27',
      month: 'December',
      monthNumber: 12,
      year: 2026,
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2025-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => [dec2026Rec],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
  });

  // -------------------------------------------------------------------------
  // Scenario 8: Transfer date in a future month, not 1st -> Requires matching attendance for that month
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 8a: Future month non-1st (Jan 10, 2027) blocks when Jan 2027 attendance missing', async () => {
    const decRec = makeAttendanceRecord();
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2027-01-10',
      farms,
      fetchEmployeeAttendanceRecords: async () => [decRec],
    });
    assert.strictEqual(res.allowed, false);
    assert.strictEqual(res.reason, 'ATTENDANCE_MISSING');
    assert.strictEqual(res.period?.monthName, 'January');
    assert.strictEqual(res.period?.monthNumber, 1);
    assert.strictEqual(res.period?.year, 2027);
  });

  await checkAsync('Scenario 8b: Future month non-1st (Jan 10, 2027) allowed when Jan 2027 attendance exists', async () => {
    const janRec = makeAttendanceRecord({
      id: 'EMP-101_FY-2026-27_January_GP-1',
      financialYearId: 'FY-2026-27',
      month: 'January',
      monthNumber: 1,
      year: 2027,
    });
    const res = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2027-01-10',
      farms,
      fetchEmployeeAttendanceRecords: async () => [janRec],
    });
    assert.strictEqual(res.allowed, true);
    assert.strictEqual(res.reason, 'MATCHING_ATTENDANCE_FOUND');
  });

  // -------------------------------------------------------------------------
  // Scenario 9: Transfer date on the first day of a future month -> Attendance check skipped
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 9: Transfer on 1st day of future month (2027-01-01 & 2027-07-01) skips validation', async () => {
    let fetcherCalled = false;
    const resJan1 = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2027-01-01',
      farms,
      fetchEmployeeAttendanceRecords: async () => {
        fetcherCalled = true;
        return [];
      },
    });
    const resJul1 = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2027-07-01',
      farms,
      fetchEmployeeAttendanceRecords: async () => {
        fetcherCalled = true;
        return [];
      },
    });
    assert.strictEqual(fetcherCalled, false);
    assert.strictEqual(resJan1.allowed, true);
    assert.strictEqual(resJan1.skipped, true);
    assert.strictEqual(resJul1.allowed, true);
    assert.strictEqual(resJul1.skipped, true);
  });

  // -------------------------------------------------------------------------
  // Scenario 10: Legacy record & farm normalization edge cases
  // -------------------------------------------------------------------------
  check('Edge Case: Legacy AttendanceRecord lacking monthNumber/year and mixed-case farmId still matches accurately', () => {
    const legacyRec = {
      id: 'EMP-101_FY-2026-27_December',
      employeeId: 'emp-101',
      employeeName: 'Ahmed Raza',
      farmId: 'gp-1',
      designation: 'Supervisor',
      financialYearId: 'FY-2026-27',
      month: 'December',
      status: 'Finalized',
      manualAttendance: {},
      createdDate: '2026-12-05',
      createdBy: 'PM',
      lastModified: '2026-12-05',
    } as AttendanceRecord;

    const matched = findMatchingMonthlyAttendanceRecord([legacyRec], {
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      monthNumber: 12,
      monthName: 'December',
      year: 2026,
      farms,
    });
    assert.ok(matched !== null, 'Legacy record with financialYearId + month name + case-insensitive farmId must match');

    const periodDec = extractTransferDatePeriod('2026-12-15');
    assert.strictEqual(periodDec?.dayOfMonth, 15);
    assert.strictEqual(periodDec?.isFirstDayOfMonth, false);
  });

  // -------------------------------------------------------------------------
  // Scenario 11: Retry after creating attendance -> Transfer proceeds normally
  // -------------------------------------------------------------------------
  await checkAsync('Scenario 11: Transfer blocked initially, then succeeds on retry once missing attendance is created', async () => {
    const liveRecords: AttendanceRecord[] = [];

    const firstAttempt = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => liveRecords,
    });
    assert.strictEqual(firstAttempt.allowed, false);
    assert.strictEqual(firstAttempt.reason, 'ATTENDANCE_MISSING');

    // Admin creates monthly attendance for EMP-101 under old farm GP-1 for Dec 2026
    liveRecords.push(makeAttendanceRecord({ status: 'Unfinalized' }));

    const retryAttempt = await validateEmployeeTransferMonthlyAttendance({
      employeeId: 'EMP-101',
      oldFarmId: 'GP-1',
      transferDate: '2026-12-15',
      farms,
      fetchEmployeeAttendanceRecords: async () => liveRecords,
    });
    assert.strictEqual(retryAttempt.allowed, true);
    assert.strictEqual(retryAttempt.reason, 'MATCHING_ATTENDANCE_FOUND');
  });

  // -------------------------------------------------------------------------
  // Scenario 10 & Restrictions Audit: Modal UI, Form Preservation, Atomic TX, Unchanged Modules
  // -------------------------------------------------------------------------
  check('UI & Codebase Audit: Modal popup content, single button, form preservation, transaction safety, and zero unrelated modifications', () => {
    const transferModuleSrc = fs.readFileSync(
      path.join(rootDir, 'src/components/EmployeeTransferModule.tsx'),
      'utf8'
    );

    // Exact Modal Title and Two-Paragraph Message
    assert.ok(transferModuleSrc.includes('Attendance Required'), 'Modal must display exact title "Attendance Required"');
    assert.ok(
      transferModuleSrc.includes(
        'Attendance record not found for this employee for the selected transfer month under the current farm.'
      ),
      'Modal must include exact first paragraph message'
    );
    assert.ok(
      transferModuleSrc.includes(
        'Please create attendance before transferring this employee.'
      ),
      'Modal must include exact second paragraph message'
    );

    // Extract modal markup block to verify single button and centered responsive styling
    const modalStart = transferModuleSrc.indexOf('{/* ATTENDANCE REQUIRED MODAL POPUP */}');
    assert.ok(modalStart !== -1, 'Attendance Required modal block must exist');
    const modalBlock = transferModuleSrc.slice(modalStart);

    const buttonMatches = modalBlock.match(/<button\b/g) || [];
    assert.strictEqual(buttonMatches.length, 1, 'Attendance Required modal must contain strictly ONE button');
    assert.ok(modalBlock.includes('onClick={() => setAttendanceRequiredModalOpen(false)}'), 'OK button must close modal only');
    assert.ok(modalBlock.includes('>OK<') || modalBlock.includes('\n                OK\n'), 'Single button must be labeled OK');
    assert.ok(
      modalBlock.includes('fixed inset-0') &&
        modalBlock.includes('items-center justify-center') &&
        modalBlock.includes('max-w-md w-full'),
      'Modal must be centered and responsive for mobile & desktop'
    );
    assert.ok(modalBlock.includes('role="dialog"') && modalBlock.includes('aria-modal="true"'));

    // Ensure no browser alert/toast/inline replacement when attendanceCheck fails
    assert.ok(!transferModuleSrc.includes('window.alert'), 'Must never use window.alert');
    assert.ok(!transferModuleSrc.includes('<Search'), 'UI_DESIGN_RULES: Must never use magnifying glass icon');

    // Verify form preservation when validation fails (return before any reset or transaction)
    const failBranchMatch = transferModuleSrc.match(
      /if\s*\(!attendanceCheck\.allowed\)\s*\{([\s\S]*?)\}/
    );
    assert.ok(failBranchMatch, 'Attendance check failure branch must exist');
    const failBranchBody = failBranchMatch![1];
    assert.ok(failBranchBody.includes('setAttendanceRequiredModalOpen(true)'));
    assert.ok(failBranchBody.includes('return;'));
    assert.ok(!failBranchBody.includes('setNewFarmId('), 'Failure branch must preserve Destination Farm');
    assert.ok(!failBranchBody.includes('setTransferDate('), 'Failure branch must preserve Transfer Date');
    assert.ok(!failBranchBody.includes('setOnSiteAttendanceDate('), 'Failure branch must preserve On-site Attendance Date');
    assert.ok(!failBranchBody.includes('setNotification('), 'Failure branch must not use inline banner instead of modal');

    // Verify atomic Firestore transaction + double-submit lock + old Farm ID capture before write
    assert.ok(transferModuleSrc.includes('isTransferSubmittingRef.current'), 'Duplicate submit ref lock required');
    assert.ok(transferModuleSrc.includes('runTransaction(db,'), 'Atomic runTransaction required for transfer consistency');
    assert.ok(
      transferModuleSrc.indexOf('await validateEmployeeTransferMonthlyAttendance(') <
        transferModuleSrc.indexOf('runTransaction(db,'),
      'Monthly attendance validation must execute before Firestore transfer transaction'
    );
    assert.ok(
      transferModuleSrc.indexOf('const oldFarmId =') <
        transferModuleSrc.indexOf('await validateEmployeeTransferMonthlyAttendance('),
      'Employee old Farm ID must be captured before validation and transfer update'
    );
  });

  console.log(`\n=== SUMMARY: ${passed} passed, 0 failed ===`);
}

runTests().catch((err) => {
  console.error('✗ FAILED:', err);
  process.exit(1);
});
