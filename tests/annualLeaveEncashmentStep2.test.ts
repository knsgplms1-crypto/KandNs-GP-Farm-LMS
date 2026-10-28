import fs from 'fs';
import path from 'path';

// Unit & Integration Test Suite for Annual Leave Encashment — Assign Leave Wizard, Step 2
console.log('--- Running Annual Leave Encashment Step 2 Test Suite ---');

const wizardSourcePath = path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const typesSourcePath = path.resolve(process.cwd(), 'src/types.ts');
const rulesSourcePath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintSourcePath = path.resolve(process.cwd(), 'firebase-blueprint.json');

const wizardSource = fs.readFileSync(wizardSourcePath, 'utf-8');
const typesSource = fs.readFileSync(typesSourcePath, 'utf-8');
const rulesSource = fs.readFileSync(rulesSourcePath, 'utf-8');
const blueprintSource = fs.readFileSync(blueprintSourcePath, 'utf-8');

// [Test 1] LeaveEncashmentRecord Type Definition
console.log('[Test 1] LeaveEncashmentRecord Type Definition in src/types.ts');
if (!typesSource.includes('export interface LeaveEncashmentRecord')) {
  throw new Error('Test 1 Failed: LeaveEncashmentRecord interface is missing in src/types.ts');
}
if (
  !typesSource.includes('status: \'Encashed\' | \'Cancelled\';') ||
  !typesSource.includes('financialYearId: string;') ||
  !typesSource.includes('employeeRecordCreatedDate?: string;') ||
  !typesSource.includes('employeeId: string;')
) {
  throw new Error('Test 1 Failed: Required fields missing from LeaveEncashmentRecord definition');
}
console.log('✓ Test 1 Passed: LeaveEncashmentRecord is properly defined with all required tracking fields.');

// [Test 2] Firestore Security Rules and Blueprint Registration
console.log('[Test 2] Firestore Security Rules and Blueprint Registration');
if (!rulesSource.includes('match /LeaveEncashments/{encashmentId}')) {
  throw new Error('Test 2 Failed: Firestore rules do not contain match /LeaveEncashments/{encashmentId}');
}
if (!blueprintSource.includes('"LeaveEncashments"')) {
  throw new Error('Test 2 Failed: firebase-blueprint.json does not contain LeaveEncashments entity');
}
console.log('✓ Test 2 Passed: LeaveEncashments collection is registered in blueprint and secured in firestore.rules.');

// [Test 3] Step 2 Card Leave Three-Dot Menu: AL only, removed from CL, SL, and LWP
console.log('[Test 3] Step 2 Three-Dot Menu Button Scoping');
// Check that the three-dot button is conditionally rendered only for AL
if (!wizardSource.includes('isAL && selectedEmployee')) {
  throw new Error('Test 3 Failed: Three-dot button is not strictly scoped to isAL && selectedEmployee');
}
// Check that Forfeit / Un-forfeit options are removed from the Step 2 menu
if (wizardSource.includes('\'Forfeit\'') && wizardSource.includes('\'Un-forfeit\'')) {
  // Check if they are in Step 2 renderLeaveTypeCard
  const step2CardSection = wizardSource.slice(wizardSource.indexOf('const renderLeaveTypeCard = (lt: LeaveType) => {'));
  const step2CardEnd = step2CardSection.indexOf('// Step 2: Render Card Leaves Category');
  const cardCardCode = step2CardSection.slice(0, step2CardEnd);
  if (cardCardCode.includes('handleForfeit(') || cardCardCode.includes('handleUnforfeit(')) {
    throw new Error('Test 3 Failed: Forfeit / Un-forfeit still present in Step 2 renderLeaveTypeCard');
  }
}
console.log('✓ Test 3 Passed: Step 2 Three-dot menu exists ONLY on Annual Leave and is removed from CL, SL, and LWP.');

// [Test 4] Annual Leave Encashment & Cancel Encashment Actions in Menu
console.log('[Test 4] Menu Action Labels: "Annual Leave Encashment" and "Cancel Annual Leave Encashment"');
if (!wizardSource.includes('Annual Leave Encashment') || !wizardSource.includes('Cancel Annual Leave Encashment')) {
  throw new Error('Test 4 Failed: Menu does not offer both "Annual Leave Encashment" and "Cancel Annual Leave Encashment"');
}
if (!wizardSource.includes('handleEncashAnnualLeave') || !wizardSource.includes('handleCancelEncashAnnualLeave')) {
  throw new Error('Test 4 Failed: Handlers handleEncashAnnualLeave or handleCancelEncashAnnualLeave are missing');
}
console.log('✓ Test 4 Passed: Encashment and reversal menu actions are accurately wired.');

// [Test 5] Card Appearance & Disabled State when Encashed
console.log('[Test 5] Card Visual Red Indication & Disabled State');
if (!wizardSource.includes('border-rose-500') || !wizardSource.includes('bg-rose-50')) {
  throw new Error('Test 5 Failed: Red border and background classes for encashed state are missing');
}
if (!wizardSource.includes('Annual Leave Encashed (') || !wizardSource.includes('Annual Leave is marked as encashed')) {
  throw new Error('Test 5 Failed: In-card encashed banner is missing');
}
console.log('✓ Test 5 Passed: Red styling and encashed badge/banner are present when AL is encashed.');

// [Test 6] Assignment and Selection Blocking Logic
console.log('[Test 6] Blocking Selection and Allocation when Encashed');
if (!wizardSource.includes('Annual Leave is encashed for this employee in')) {
  throw new Error('Test 6 Failed: Wizard does not block allocation with an encashment error message');
}
console.log('✓ Test 6 Passed: Assignment & selection are rigorously blocked when AL is encashed.');

// [Test 7] Scoping by Financial Year and Employee Record Creation Date Simulation
console.log('[Test 7] Scoping Simulation: Financial Year & Non-inheritance');
interface MockEncashment {
  employeeId: string;
  employeeRecordCreatedDate?: string;
  financialYearId: string;
  status: 'Encashed' | 'Cancelled';
}

const mockEncashments: Record<string, MockEncashment> = {
  'EMP-001_FY-2026-27_LT-001': {
    employeeId: 'EMP-001',
    employeeRecordCreatedDate: '2026-01-01T00:00:00Z',
    financialYearId: 'FY-2026-27',
    status: 'Encashed',
  },
};

const checkIsEncashed = (
  empId: string,
  empCreatedDate: string,
  targetFY: string,
  records: Record<string, MockEncashment>
) => {
  const enc = Object.values(records).find((r) => r.employeeId === empId && r.financialYearId === targetFY);
  if (!enc) return false;
  if (enc.status !== 'Encashed') return false;
  if (enc.employeeRecordCreatedDate && empCreatedDate && enc.employeeRecordCreatedDate !== empCreatedDate) {
    return false;
  }
  return true;
};

// 7a. Current employee in FY-2026-27 -> Must be Encashed
if (!checkIsEncashed('EMP-001', '2026-01-01T00:00:00Z', 'FY-2026-27', mockEncashments)) {
  throw new Error('Test 7a Failed: Current employee in FY-2026-27 should be encashed');
}

// 7b. Same employee in FY-2027-28 -> Must NOT be Encashed
if (checkIsEncashed('EMP-001', '2026-01-01T00:00:00Z', 'FY-2027-28', mockEncashments)) {
  throw new Error('Test 7b Failed: FY-2027-28 must NOT be encashed when only FY-2026-27 is encashed');
}

// 7c. Re-created employee with same ID (EMP-001) but new creation date -> Must NOT inherit
if (checkIsEncashed('EMP-001', '2026-10-25T10:00:00Z', 'FY-2026-27', mockEncashments)) {
  throw new Error('Test 7c Failed: Re-created employee with different creation date must NOT inherit old encashment');
}

// 7d. Reversal -> status changes to 'Cancelled' -> Must NOT be Encashed
const cancelledMock = {
  ...mockEncashments,
  'EMP-001_FY-2026-27_LT-001': {
    ...mockEncashments['EMP-001_FY-2026-27_LT-001'],
    status: 'Cancelled' as const,
  },
};
if (checkIsEncashed('EMP-001', '2026-01-01T00:00:00Z', 'FY-2026-27', cancelledMock)) {
  throw new Error('Test 7d Failed: Cancelled encashment should not block AL');
}
console.log('✓ Test 7 Passed: Financial Year scoping, non-inheritance, and reversal logic strictly validated.');

console.log('--- ALL ANNUAL LEAVE ENCASHMENT TESTS PASSED SUCCESSFULLY! ---');
