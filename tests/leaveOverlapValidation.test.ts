import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkLeaveDateOverlap,
  getRecordActualLeaveEndDate,
  findConflictingLeaveRecord,
  formatDate,
} from '../src/utils/dateUtils';
import { LeaveRecord } from '../src/types';

console.log('--- Running Leave Overlap Validation Acceptance Test Suite ---');

// Mock existing record matching the prompt issue:
// Existing leave:
// Leave Start Date: 26 October 2026
// Actual Leave End Date: 27 October 2026
// Expected Return Date: 28 October 2026
const mockExistingRecord: LeaveRecord = {
  leaveId: 'LV-2026-000001',
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ali',
  farmId: 'FARM-01',
  designation: 'Supervisor',
  leaveStartDate: '2026-10-26',
  leaveEndDate: '2026-10-27',
  expectedReturnDate: '2026-10-28',
  totalLeaveDays: 2,
  selectedLeaveTypes: [],
  status: 'Active',
  createdBy: 'Admin',
  createdDate: '2026-10-25T10:00:00Z',
};

// ACCEPTANCE TEST 1:
// Existing leave: 26–27 October 2026; Expected Return Date: 28 October 2026.
// New leave: 28–30 October 2026.
// Expected result: ALLOWED (No overlap).
console.log('\n[Acceptance Test 1] New leave starting on Expected Return Date (28–30 Oct 2026)');
{
  const overlap = checkLeaveDateOverlap('2026-10-28', '2026-10-30', mockExistingRecord);
  assert.strictEqual(
    overlap.isOverlapping,
    false,
    'Leave from 28-30 Oct must NOT overlap with existing leave ending on 27 Oct'
  );

  const conflict = findConflictingLeaveRecord(
    '2026-10-28',
    '2026-10-30',
    [mockExistingRecord],
    'EMP-001'
  );
  assert.strictEqual(conflict, null, 'findConflictingLeaveRecord must return null (ALLOWED)');
  console.log('✓ Acceptance Test 1 Passed: New leave on 28–30 Oct is ALLOWED without false overlap error.');
}

// ACCEPTANCE TEST 2:
// Existing leave: 26–27 October 2026.
// New leave: 27–29 October 2026.
// Expected result: BLOCKED due to a genuine overlap on 27 October.
console.log('\n[Acceptance Test 2] Genuine overlap on last day of existing leave (27–29 Oct 2026)');
{
  const overlap = checkLeaveDateOverlap('2026-10-27', '2026-10-29', mockExistingRecord);
  assert.strictEqual(
    overlap.isOverlapping,
    true,
    'Leave from 27-29 Oct MUST overlap with existing leave running 26-27 Oct'
  );

  const conflict = findConflictingLeaveRecord(
    '2026-10-27',
    '2026-10-29',
    [mockExistingRecord],
    'EMP-001'
  );
  assert.notStrictEqual(conflict, null, 'findConflictingLeaveRecord must identify the conflict');
  assert.strictEqual(conflict?.actualStartDate, '2026-10-26');
  assert.strictEqual(conflict?.actualEndDate, '2026-10-27');
  console.log('✓ Acceptance Test 2 Passed: Genuinely overlapping leave (27–29 Oct) is BLOCKED.');
}

// ACCEPTANCE TEST 3:
// Existing leave: 26–27 October 2026.
// New leave: 26–28 October 2026.
// Expected result: BLOCKED due to a genuine overlap on 26 and 27 October.
console.log('\n[Acceptance Test 3] Genuine overlap starting on same day as existing leave (26–28 Oct 2026)');
{
  const overlap = checkLeaveDateOverlap('2026-10-26', '2026-10-28', mockExistingRecord);
  assert.strictEqual(
    overlap.isOverlapping,
    true,
    'Leave from 26-28 Oct MUST overlap with existing leave running 26-27 Oct'
  );

  const conflict = findConflictingLeaveRecord(
    '2026-10-26',
    '2026-10-28',
    [mockExistingRecord],
    'EMP-001'
  );
  assert.notStrictEqual(conflict, null, 'findConflictingLeaveRecord must identify the conflict');
  assert.strictEqual(conflict?.actualStartDate, '2026-10-26');
  assert.strictEqual(conflict?.actualEndDate, '2026-10-27');
  console.log('✓ Acceptance Test 3 Passed: Genuinely overlapping leave (26–28 Oct) is BLOCKED.');
}

// ACCEPTANCE TEST 4:
// Step 6 error message displays the actual Leave Start Date and actual Leave End Date
// ("LV-2026-000001: 26/10/2026 to 27/10/2026"), NEVER Expected Return Date ("28/10/2026").
console.log('\n[Acceptance Test 4] Correct conflicting leave dates in error message');
{
  const conflict = findConflictingLeaveRecord(
    '2026-10-27',
    '2026-10-29',
    [mockExistingRecord],
    'EMP-001'
  );
  assert(conflict !== null);
  const expectedMsg =
    'Dates overlap with an existing active leave record (LV-2026-000001: 26/10/2026 to 27/10/2026).';
  assert.strictEqual(conflict.errorMessage, expectedMsg);
  assert(
    !conflict.errorMessage.includes('28/10/2026'),
    'Error message must NOT include Expected Return Date 28/10/2026 as leave end date'
  );
  console.log('✓ Acceptance Test 4 Passed: Error message accurately displays 26/10/2026 to 27/10/2026.');
}

// ACCEPTANCE TEST 5:
// Test backward compatibility when existing record does not have explicit leaveEndDate
// (derived from totalLeaveDays or expectedReturnDate).
console.log('\n[Acceptance Test 5] Derivation of actual leave end date when leaveEndDate is not explicitly stored');
{
  // Record without explicit leaveEndDate, but with leaveStartDate and totalLeaveDays
  const legacyRecordWithDays: Partial<LeaveRecord> = {
    leaveId: 'LV-LEGACY-01',
    employeeId: 'EMP-002',
    leaveStartDate: '2026-10-26',
    expectedReturnDate: '2026-10-28',
    totalLeaveDays: 2,
    status: 'Active',
  };
  const resolvedEnd = getRecordActualLeaveEndDate(legacyRecordWithDays);
  assert.strictEqual(resolvedEnd, '2026-10-27', 'Legacy record should compute 2026-10-27 from 2 days');

  // Record without leaveEndDate and without totalLeaveDays, but with expectedReturnDate
  const legacyRecordWithReturnOnly: Partial<LeaveRecord> = {
    leaveId: 'LV-LEGACY-02',
    employeeId: 'EMP-002',
    leaveStartDate: '2026-10-26',
    expectedReturnDate: '2026-10-28',
    status: 'Active',
  };
  const resolvedEndFromReturn = getRecordActualLeaveEndDate(legacyRecordWithReturnOnly);
  assert.strictEqual(
    resolvedEndFromReturn,
    '2026-10-27',
    'Legacy record should compute 2026-10-27 (day before return date)'
  );
  console.log('✓ Acceptance Test 5 Passed: Legacy records correctly derive actual leave end date.');
}

// ACCEPTANCE TEST 6:
// Ignored record statuses (Returned, Cancelled, Rejected)
console.log('\n[Acceptance Test 6] Returned and Cancelled records do not block new leave');
{
  const returnedRecord: LeaveRecord = {
    ...mockExistingRecord,
    status: 'Returned',
  };
  const cancelledRecord: LeaveRecord = {
    ...mockExistingRecord,
    status: 'Cancelled' as any,
  };

  const returnedConflict = findConflictingLeaveRecord(
    '2026-10-26',
    '2026-10-27',
    [returnedRecord],
    'EMP-001'
  );
  assert.strictEqual(returnedConflict, null, 'Returned record should not trigger overlap block');

  const cancelledConflict = findConflictingLeaveRecord(
    '2026-10-26',
    '2026-10-27',
    [cancelledRecord],
    'EMP-001'
  );
  assert.strictEqual(cancelledConflict, null, 'Cancelled record should not trigger overlap block');
  console.log('✓ Acceptance Test 6 Passed: Returned and Cancelled records are properly ignored.');
}

// ACCEPTANCE TEST 7:
// AssignLeaveWizard source code inspection for Step 6 live validation and submission consistency
console.log('\n[Acceptance Test 7] AssignLeaveWizard Step 6 and submission parity');
{
  const wizardFile = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx'),
    'utf8'
  );

  // Verify findConflictingLeaveRecord is imported and used in both leavePassValidation and validateFullAssignment
  assert(
    wizardFile.includes('findConflictingLeaveRecord'),
    'AssignLeaveWizard must import and use findConflictingLeaveRecord'
  );

  // Verify leavePassValidation checks active records
  const leavePassValidationIdx = wizardFile.indexOf('const leavePassValidation = React.useMemo');
  assert(leavePassValidationIdx !== -1, 'leavePassValidation hook must exist');
  const leavePassValidationEndIdx = wizardFile.indexOf('// Toggle Monthly Off', leavePassValidationIdx);
  const leavePassChunk = wizardFile.substring(leavePassValidationIdx, leavePassValidationEndIdx);
  assert(
    leavePassChunk.includes('findConflictingLeaveRecord'),
    'leavePassValidation must perform overlap check using findConflictingLeaveRecord'
  );

  // Verify validateFullAssignment checks active records using findConflictingLeaveRecord
  const validateFullIdx = wizardFile.indexOf('const validateFullAssignment = async');
  assert(validateFullIdx !== -1, 'validateFullAssignment function must exist');
  const validateFullEndIdx = wizardFile.indexOf('// Policy warnings', validateFullIdx);
  const validateFullChunk = wizardFile.substring(validateFullIdx, validateFullEndIdx);
  assert(
    validateFullChunk.includes('findConflictingLeaveRecord'),
    'validateFullAssignment must perform overlap check using findConflictingLeaveRecord'
  );

  // Verify expectedReturnDate is no longer used as end boundary for overlap
  assert(
    !validateFullChunk.includes('newEnd = new Date(expectedReturnDate).getTime()'),
    'expectedReturnDate must not be used as newEnd in validateFullAssignment'
  );
  assert(
    !validateFullChunk.includes('recEnd = new Date(rec.expectedReturnDate).getTime()'),
    'expectedReturnDate must not be used as recEnd for overlap in validateFullAssignment'
  );

  console.log('✓ Acceptance Test 7 Passed: Step 6 live validation and final submission share identical overlap logic.');
}

console.log('\n--- ALL LEAVE OVERLAP VALIDATION ACCEPTANCE TESTS PASSED! ---');
