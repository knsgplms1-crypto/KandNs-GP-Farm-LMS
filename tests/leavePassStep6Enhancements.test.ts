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
import {
  buildLeavePassPdfFilename,
  generateLeavePassPdfDocument,
  LEAVE_PASS_BREAKDOWN_COLORS,
} from '../src/utils/leavePassPdf';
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
  const pdfUtilSrc = readFileSync(resolve(process.cwd(), 'src/utils/leavePassPdf.ts'), 'utf-8');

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

  // LeavePassDocument checks (on-screen only, standardized breakdown colors + #000000 borders, Download PDF button)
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
  assert(passDocSrc.includes('Download PDF'), 'LeavePassDocument renders Download PDF button');
  assert(!passDocSrc.includes('window.print'), 'LeavePassDocument must not call window.print()');
  assert(!passDocSrc.includes('LeavePassPrintPortal'), 'Two-copy print portal must be removed');
  assert(
    !passDocSrc.includes('Signature of Individual') &&
      !passDocSrc.includes('Signature of Supervisor') &&
      !passDocSrc.includes('Signature of Incharge'),
    'Signature section must NOT be rendered in on-screen UI'
  );
  assert(
    passDocSrc.includes('LEAVE_PASS_BREAKDOWN_COLORS'),
    'LeavePassDocument must use shared LEAVE_PASS_BREAKDOWN_COLORS'
  );
  assert(
    !passDocSrc.includes('text-slate-400') &&
      !passDocSrc.includes('text-slate-500') &&
      !passDocSrc.includes('text-gray-400') &&
      !passDocSrc.includes('text-gray-500'),
    'No light grey text utility classes in LeavePassDocument'
  );

  // Exact standardized breakdown palette & #000000 borders
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.background, '#E3F2FD');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.background, '#FFF8D6');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.gazetted.background, '#E8F5E9');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.islamic.background, '#FDE8E7');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.border, '#000000');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.border, '#000000');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.gazetted.border, '#000000');
  assert.equal(LEAVE_PASS_BREAKDOWN_COLORS.islamic.border, '#000000');

  // All 3 preview locations wired to direct PDF download without window.print()
  assert(wizardSrc.includes('downloadLeavePassPdf'), 'Wizard Step 6 uses downloadLeavePassPdf');
  assert(!wizardSrc.includes('window.print'), 'Wizard Step 6 must not call window.print()');
  assert(!wizardSrc.includes('LeavePassPrintPortal'), 'Wizard Step 6 must not mount print portal');

  assert(viewModalSrc.includes('LeavePassDocument'), 'ViewLeaveModal renders LeavePassDocument for Leave Without Closure & Leave Transactions');
  assert(viewModalSrc.includes('downloadLeavePassPdf'), 'ViewLeaveModal uses downloadLeavePassPdf');
  assert(viewModalSrc.includes('onDownloadPdf={handleDownloadPdf}'), 'ViewLeaveModal passes handleDownloadPdf to LeavePassDocument');
  assert(!viewModalSrc.includes('Download PDF'), 'ViewLeaveModal must not render duplicate header Download PDF button');
  assert(!viewModalSrc.includes('window.print'), 'ViewLeaveModal must not call window.print()');
  assert(!viewModalSrc.includes('LeavePassPrintPortal'), 'ViewLeaveModal must not mount print portal');

  assert(editModalSrc.includes('bookNo: cleanBookNo'), 'EditLeaveModal preserves/updates bookNo on edit');
  assert(editModalSrc.includes('serialNo: cleanSerialNo'), 'EditLeaveModal preserves/updates serialNo on edit');

  // PDF utility signature & formatting checks
  assert(pdfUtilSrc.includes('Signature of Individual'), 'PDF generator includes Signature of Individual');
  assert(pdfUtilSrc.includes('Signature of Supervisor'), 'PDF generator includes Signature of Supervisor');
  assert(pdfUtilSrc.includes('Signature of Incharge'), 'PDF generator includes Signature of Incharge');
  console.log('✓ PASSED: Breakdown colors/borders, screen absence of signatures, and Direct PDF wiring verified');

  // 5. PDF Filename Formatting & Sanitization Tests
  assert.equal(
    buildLeavePassPdfFilename('EMP001', '2026-11-20', '2026-11-25'),
    'EMP001_2026-11-20_to_2026-11-25.pdf'
  );
  assert.equal(
    buildLeavePassPdfFilename('EMP/01:A*', '20/11/2026', '25/11/2026'),
    'EMP-01-A_2026-11-20_to_2026-11-25.pdf'
  );
  const filenameWithNoBookSerial = buildLeavePassPdfFilename('EMP-101', '2026-05-01', '2026-05-11');
  assert(!filenameWithNoBookSerial.includes('BK-42') && !filenameWithNoBookSerial.includes('SN-108'));
  console.log('✓ PASSED: Automatic PDF filename generation & sanitization verified');

  // 6. Single-Copy A4 Portrait Vector PDF Generation Tests
  const doc = generateLeavePassPdfDocument({
    employeeId: 'EMP-101',
    employeeName: 'Ali Khan',
    farm: 'GP-01',
    designation: 'Supervisor',
    financialYearId: '2026-2027',
    lastReturnDate: '2026-01-09',
    leaveStartDate: '2026-11-20',
    leaveEndDate: '2026-11-25',
    expectedReturnDate: '2026-11-26',
    totalDurationDays: 6,
    remarks: 'Approved family visit leave',
    bookNo: 'BK-42',
    serialNo: 'SN-108',
    breakdown: {
      cardLeaves: { totalDays: 2, items: [{ key: 'al', label: 'AL (2)' }] },
      monthlyOff: { totalDays: 2, items: [{ key: 'mo-1', label: 'November 2026 (2)' }] },
      gazetted: { totalDays: 1, items: [{ key: 'gaz-1', label: 'Iqbal Day (1)' }] },
      islamic: { totalDays: 1, items: [{ key: 'isl-1', label: 'Eid-ul-Fitr (1)' }] },
    },
    balanceDetails: [
      { code: 'AL', leaveTypeName: 'Annual Leave', opening: 18, assigned: 2, closing: 16 },
      { code: 'CL', leaveTypeName: 'Casual Leave', opening: 7, assigned: 0, closing: 7 },
      { code: 'SL', leaveTypeName: 'Sick Leave', opening: 10, assigned: 0, closing: 10 },
    ],
  });

  assert.equal(doc.getNumberOfPages(), 1, 'Generated PDF must be strictly single-page (1 copy)');
  assert(Math.abs(doc.internal.pageSize.getWidth() - 210) < 0.5, 'PDF width must be A4 Portrait (210mm)');
  assert(Math.abs(doc.internal.pageSize.getHeight() - 297) < 0.5, 'PDF height must be A4 Portrait (297mm)');

  const rawPage1: unknown = doc.internal.pages[1];
  const pageStream = Array.isArray(rawPage1) ? rawPage1.join('\n') : String(rawPage1 || '');
  for (const expectedText of [
    'Leave Pass',
    'BK-42',
    'SN-108',
    'EMP-101',
    'Ali Khan',
    'Card Leaves',
    'Monthly Off Leaves',
    'Gazetted Leaves',
    'Islamic Holidays',
    'BALANCE DETAILS',
    'Signature of Individual',
    'Signature of Supervisor',
    'Signature of Incharge',
  ]) {
    assert(pageStream.includes(expectedText), `PDF stream must include "${expectedText}"`);
  }

  const pdfBytes = doc.output('arraybuffer');
  const headerStr = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
  assert.equal(headerStr, '%PDF-', 'PDF binary output must start with %PDF- signature');

  // Extreme payload stress test (many items + long remarks still fits on 1 A4 page)
  const heavyDoc = generateLeavePassPdfDocument({
    employeeId: 'EMP-999',
    employeeName: 'Muhammad Abdullah Khan',
    farm: 'GP-05',
    designation: 'Senior Farm Supervisor',
    financialYearId: '2026-2027',
    lastReturnDate: '2026-01-15',
    leaveStartDate: '2026-11-01',
    leaveEndDate: '2026-11-30',
    expectedReturnDate: '2026-12-01',
    totalDurationDays: 30,
    remarks: 'Extended annual leave combined with accumulated monthly offs, gazetted public holidays, and Islamic holiday credits.',
    bookNo: 'BK-999',
    serialNo: 'SN-8888',
    breakdown: {
      cardLeaves: {
        totalDays: 18,
        items: [
          { key: 'al', label: 'AL (12)' },
          { key: 'cl', label: 'CL (4)' },
          { key: 'sl', label: 'SL (2)' },
        ],
      },
      monthlyOff: {
        totalDays: 6,
        items: Array.from({ length: 6 }, (_, i) => ({ key: `mo-${i}`, label: `Month ${i + 1} 2026 (1)` })),
      },
      gazetted: {
        totalDays: 3,
        items: Array.from({ length: 3 }, (_, i) => ({ key: `gz-${i}`, label: `National Holiday ${i + 1} (1)` })),
      },
      islamic: {
        totalDays: 3,
        items: Array.from({ length: 3 }, (_, i) => ({ key: `is-${i}`, label: `Islamic Event ${i + 1} (1)` })),
      },
    },
    balanceDetails: [
      { code: 'AL', leaveTypeName: 'Annual Leave', opening: 20, assigned: 12, closing: 8 },
      { code: 'CL', leaveTypeName: 'Casual Leave', opening: 10, assigned: 4, closing: 6 },
      { code: 'SL', leaveTypeName: 'Sick Leave', opening: 12, assigned: 2, closing: 10 },
    ],
  });
  assert.equal(heavyDoc.getNumberOfPages(), 1, 'Heavy payload PDF must still fit on strictly 1 A4 Portrait page');
  console.log('✓ PASSED: Single-copy A4 Portrait vector PDF generation & content verified');

  console.log('=== ALL STEP 6 LEAVE PASS ENHANCEMENT TESTS PASSED! ===');
}

runSuite();
