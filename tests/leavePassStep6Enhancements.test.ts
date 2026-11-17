import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getLatestClosureReturnDate,
  getLastReturnDateForSavedRecord,
  buildLeavePassBalanceDetails,
  buildSavedRecordBalanceDetails,
  buildSavedRecordBreakdownGroup,
  prepareLeavePassTransactionFields,
} from '../src/utils/leavePassUtils';
import { LeaveClosure, LeaveRecord, LeaveType, LeaveBalance } from '../src/types';

function runSuite() {
  console.log('=== RUNNING STEP 6 LEAVE PASS ENHANCEMENTS TEST SUITE ===');

  // 1. Last Return Date strictly from LeaveClosure
  const closures: LeaveClosure[] = [
    {
      returnId: 'RET-001',
      leaveId: 'LV-2026-000001',
      employeeId: 'EMP-101',
      farmId: 'GP-01',
      leaveStartDate: '2026-01-01',
      expectedReturnDate: '2026-01-10',
      actualReturnDate: '2026-01-09',
      closureDate: '2026-01-10',
      overdueDays: 0,
      unusedDaysRestored: 1,
      returnStatus: 'Early',
      closedBy: 'Manager',
    },
    {
      returnId: 'RET-002',
      leaveId: 'LV-2026-000015',
      employeeId: 'EMP-101',
      farmId: 'GP-01',
      leaveStartDate: '2026-05-01',
      expectedReturnDate: '2026-05-12',
      actualReturnDate: '2026-05-14',
      closureDate: '2026-05-14',
      overdueDays: 2,
      unusedDaysRestored: 0,
      returnStatus: 'Late',
      closedBy: 'Manager',
    },
    {
      returnId: 'RET-999',
      leaveId: 'LV-2026-000099',
      employeeId: 'EMP-202',
      farmId: 'GP-01',
      leaveStartDate: '2026-09-01',
      expectedReturnDate: '2026-09-10',
      actualReturnDate: '2026-09-10',
      closureDate: '2026-09-10',
      overdueDays: 0,
      unusedDaysRestored: 0,
      returnStatus: 'On Time',
      closedBy: 'Manager',
    },
  ];

  assert.equal(
    getLatestClosureReturnDate('EMP-101', closures),
    '2026-05-14',
    'Must select the most recent actualReturnDate from matching employee LeaveClosure'
  );
  assert.equal(
    getLatestClosureReturnDate('EMP-NO-CLOSURE', closures),
    '',
    'Must return blank string when employee has never had a previous LeaveClosure'
  );
  assert.equal(
    getLatestClosureReturnDate('', closures),
    '',
    'Must return blank string for empty employeeId'
  );

  // Saved record prior closure lookup must ignore current record closure & future closures
  const sampleRec: LeaveRecord = {
    leaveId: 'LV-2026-000015',
    employeeId: 'EMP-101',
    employeeName: 'Ali Khan',
    farmId: 'GP-01',
    designation: 'Supervisor',
    leaveStartDate: '2026-05-01',
    leaveEndDate: '2026-05-11',
    expectedReturnDate: '2026-05-12',
    totalLeaveDays: 11,
    selectedLeaveTypes: [],
    status: 'Returned',
    createdBy: 'Manager',
    createdDate: '2026-05-01T00:00:00Z',
  };
  assert.equal(
    getLastReturnDateForSavedRecord(sampleRec, closures),
    '2026-01-09',
    'Reopening LV-2026-000015 must display prior closure RET-001 actualReturnDate, not its own closure'
  );
  console.log('✓ PASSED: Last Return Date strictly resolves latest prior LeaveClosure or blank');

  // 2. Balance Details (AL, CL, SL Opening / Assigned / Closing)
  const sampleTypes: LeaveType[] = [
    {
      leaveTypeId: 'LT-001',
      leaveCode: 'AL',
      leaveTypeName: 'Annual Leave',
      category: 'Card Leaves',
      quotaType: 'Fixed Quota',
      maximumQuota: 20,
      allowCarryForward: true,
      displayOrder: 1,
      status: 'Active',
      createdDate: '2026-01-01',
    },
    {
      leaveTypeId: 'LT-002',
      leaveCode: 'CL',
      leaveTypeName: 'Casual Leave',
      category: 'Card Leaves',
      quotaType: 'Fixed Quota',
      maximumQuota: 10,
      allowCarryForward: false,
      displayOrder: 2,
      status: 'Active',
      createdDate: '2026-01-01',
    },
    {
      leaveTypeId: 'LT-003',
      leaveCode: 'SL',
      leaveTypeName: 'Sick Leave',
      category: 'Card Leaves',
      quotaType: 'Fixed Quota',
      maximumQuota: 12,
      allowCarryForward: false,
      displayOrder: 3,
      status: 'Active',
      createdDate: '2026-01-01',
    },
  ];

  const remainingMap: Record<string, number> = {
    'LT-001': 18,
    'LT-002': 7,
    'LT-003': 10,
  };

  const step6Balances = buildLeavePassBalanceDetails({
    leaveTypes: sampleTypes,
    allocatedDays: { 'LT-001': 5, 'LT-002': 2 },
    getRemainingBalance: (lt) => (lt ? remainingMap[lt.leaveTypeId] ?? 0 : 0),
  });

  assert.deepEqual(
    step6Balances.map((c) => ({ code: c.code, opening: c.opening, assigned: c.assigned, closing: c.closing })),
    [
      { code: 'AL', opening: 18, assigned: 5, closing: 13 },
      { code: 'CL', opening: 7, assigned: 2, closing: 5 },
      { code: 'SL', opening: 10, assigned: 0, closing: 10 },
    ],
    'AL, CL, SL Opening/Assigned/Closing must compute accurately without double deduction'
  );

  // Saved record reconstruction
  const reopenedRec: LeaveRecord = {
    ...sampleRec,
    bookNo: 'BK-42',
    serialNo: 'SN-108',
    returnFromLastLeaveDate: '2026-01-09',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-001',
        leaveTypeName: 'Annual Leave',
        days: 4,
        previousBalance: 18,
        deductedDays: 4,
        remainingBalance: 14,
        category: 'Card Leaves',
      },
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Monthly Off',
        days: 2,
        previousBalance: 4,
        deductedDays: 2,
        remainingBalance: 2,
        consumedEntitlements: ['July 2026', 'August 2026'],
        category: 'Monthly Off',
      },
    ],
  };

  const liveBals: Record<string, LeaveBalance> = {
    'LT-002': {
      employeeId: 'EMP-101',
      leaveTypeId: 'LT-002',
      totalQuota: 10,
      used: 3,
      remaining: 7,
    },
    'LT-003': {
      employeeId: 'EMP-101',
      leaveTypeId: 'LT-003',
      totalQuota: 12,
      used: 0,
      remaining: 12,
    },
  };

  const reopenedBalances = buildSavedRecordBalanceDetails({
    record: reopenedRec,
    leaveTypes: sampleTypes,
    employeeBalances: liveBals,
  });
  assert.equal(reopenedBalances[0].opening, 18);
  assert.equal(reopenedBalances[0].assigned, 4);
  assert.equal(reopenedBalances[0].closing, 14);
  assert.equal(reopenedBalances[1].opening, 7);
  assert.equal(reopenedBalances[1].assigned, 0);
  assert.equal(reopenedBalances[2].opening, 12);

  const reopenedBreakdown = buildSavedRecordBreakdownGroup(reopenedRec, sampleTypes);
  assert.equal(reopenedBreakdown.cardLeaves.totalDays, 4);
  assert.equal(reopenedBreakdown.monthlyOff.totalDays, 2);
  console.log('✓ PASSED: Balance Details (AL/CL/SL) and reopened breakdown computations');

  // 3. Book No & Serial No persistence helper
  assert.deepEqual(prepareLeavePassTransactionFields('  BK-12 ', ' SN-99 '), {
    bookNo: 'BK-12',
    serialNo: 'SN-99',
  });
  assert.deepEqual(prepareLeavePassTransactionFields('   ', ''), {
    bookNo: undefined,
    serialNo: undefined,
  });
  console.log('✓ PASSED: Optional Book No & Serial No transaction payload sanitization');

  // 4. Static UI & Architectural Compliance Checks
  const wizardSrc = readFileSync(resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx'), 'utf-8');
  const passDocSrc = readFileSync(resolve(process.cwd(), 'src/components/leave/LeavePassDocument.tsx'), 'utf-8');
  const viewModalSrc = readFileSync(resolve(process.cwd(), 'src/components/leave/modals/ViewLeaveModal.tsx'), 'utf-8');
  const editModalSrc = readFileSync(resolve(process.cwd(), 'src/components/leave/modals/EditLeaveModal.tsx'), 'utf-8');
  const cssSrc = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf-8');

  // Step 1 must NOT contain Book No or Serial No
  const step1Start = wizardSrc.indexOf('currentStep === 1 &&');
  const step2Start = wizardSrc.indexOf('currentStep === 2 &&');
  assert(step1Start > -1 && step2Start > step1Start);
  const step1Segment = wizardSrc.slice(step1Start, step2Start);
  assert(!step1Segment.includes('Book No'), 'Step 1 must NOT contain Book No');
  assert(!step1Segment.includes('Serial No'), 'Step 1 must NOT contain Serial No');
  console.log('✓ PASSED: Step 1 contains no Book No or Serial No changes');

  // Step 6 saved together on Assign Leave batch
  assert(
    wizardSrc.includes('const passFields = prepareLeavePassTransactionFields(bookNo, serialNo)'),
    'AssignLeaveWizard must save Book No & Serial No together inside handleConfirmAndAssign batch'
  );
  assert(
    wizardSrc.includes('getLatestClosureReturnDate(selectedEmpId, employeeClosures)'),
    'AssignLeaveWizard must resolve Last Return Date strictly via getLatestClosureReturnDate'
  );

  // LeavePassDocument checks
  assert(!passDocSrc.includes('Employee Information'), 'Employee Information heading must be removed');
  assert(!passDocSrc.includes('Quota & Balance Information'), 'Quota & Balance Information must be removed');
  assert(!passDocSrc.includes('Official Pass'), 'Official Pass badge must be removed');
  assert(!passDocSrc.includes('Return From Last Leave'), 'Old Return From Last Leave label must be replaced');
  assert(passDocSrc.includes('Leave Pass'), 'Leave Pass heading present');
  assert(passDocSrc.includes('Book No'), 'Exact Book No label present');
  assert(passDocSrc.includes('Serial No'), 'Exact Serial No label present');
  assert(passDocSrc.includes('Last Return Date'), 'Last Return Date label present');
  assert(passDocSrc.includes('#E8F5E9'), 'Special Start/End Date background #E8F5E9 present');
  assert(passDocSrc.includes('#075C32'), 'Special Start/End Date text #075C32 present');
  assert(passDocSrc.includes('2px solid #168044'), 'Special Start/End Date 2px #168044 border present');
  assert(passDocSrc.includes('Balance Details'), 'Balance Details section present');
  assert(passDocSrc.includes('Signature of Individual'), 'Print-only Signature of Individual present');
  assert(passDocSrc.includes('Signature of Supervisor'), 'Print-only Signature of Supervisor present');
  assert(passDocSrc.includes('Signature of Incharge'), 'Print-only Signature of Incharge present');
  assert(passDocSrc.includes('{isPrint && ('), 'Signature section strictly gated to print variant');
  assert(
    !passDocSrc.includes('text-slate-400') &&
      !passDocSrc.includes('text-slate-500') &&
      !passDocSrc.includes('text-gray-400') &&
      !passDocSrc.includes('text-gray-500'),
    'No light grey text utility classes in LeavePassDocument'
  );

  // ViewLeaveModal & EditLeaveModal checks
  assert(viewModalSrc.includes('LeavePassDocument'), 'ViewLeaveModal renders LeavePassDocument for reopened records');
  assert(viewModalSrc.includes('LeavePassPrintPortal'), 'ViewLeaveModal mounts A4 two-copy print portal');
  assert(editModalSrc.includes('bookNo: cleanBookNo'), 'EditLeaveModal preserves/updates bookNo on edit');
  assert(editModalSrc.includes('serialNo: cleanSerialNo'), 'EditLeaveModal preserves/updates serialNo on edit');

  // A4 Two-Copy Print CSS checks
  assert(cssSrc.includes('size: A4 portrait;'), 'index.css configures A4 portrait @page');
  assert(cssSrc.includes('2px dotted #0f172a'), 'index.css configures horizontal dotted cutting line');
  assert(cssSrc.includes('.leave-pass-print-only'), 'index.css hides print-only block on screen and displays on print');
  console.log('✓ PASSED: All Step 6 UI, reopening, and A4 Two-Copy Print checks verified');

  console.log('=== ALL STEP 6 LEAVE PASS ENHANCEMENT TESTS PASSED! ===');
}

runSuite();
