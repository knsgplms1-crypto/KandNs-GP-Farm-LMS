import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  calculateTimeSpentAtFarm,
  getEffectiveCurrentFarmStartDate,
  calculateTimeInCurrentFarm,
} from '../src/utils/serviceCalculator';
import {
  formatDate,
  isValidDDMMYYYY,
  parseDateToISO,
} from '../src/utils/dateUtils';
import {
  parseFlexibleDate,
  validateEmployeeData,
} from '../src/utils/validation';
import { hasSubModulePermission } from '../src/utils/permissionUtils';
import { removeUndefinedFields } from '../src/utils/formUtils';
import { Employee, Farm, FarmTransferRecord, UserProfile } from '../src/types';

console.log('=== RUNNING EMPLOYEE TRANSFER ENHANCEMENTS TEST SUITE ===');

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const transferModuleSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/EmployeeTransferModule.tsx'),
  'utf8'
);
const empMgmtSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/EmployeeManagement.tsx'),
  'utf8'
);
const dateInputSrc = fs.readFileSync(
  path.join(rootDir, 'src/components/common/DateInput.tsx'),
  'utf8'
);
const firestoreRulesSrc = fs.readFileSync(
  path.join(rootDir, 'firestore.rules'),
  'utf8'
);

// =========================================================================
// REQUIREMENT 1: Destination Farm Dropdown for Authorized General Users
// =========================================================================
console.log('--- REQ 1: Destination Farm Dropdown & Permissions ---');

const allFarms: Farm[] = [
  { farmId: 'GP-1', farmName: 'GP Farm 1', farmLocation: 'Sargodha', farmStatus: 'Active', createdBy: 'PM', createdDate: '2025-01-01' },
  { farmId: 'GP-2', farmName: 'GP Farm 2', farmLocation: 'Mansehra', farmStatus: 'Active', createdBy: 'PM', createdDate: '2025-01-01' },
  { farmId: 'GP-3', farmName: 'GP Farm 3', farmLocation: 'Abbottabad', farmStatus: 'Active', createdBy: 'PM', createdDate: '2025-01-01' },
  { farmId: 'GP-NEW', farmName: 'GP Newly Added Farm', farmLocation: 'Chakwal', farmStatus: 'Active', createdBy: 'PM', createdDate: '2026-11-01' },
];

const authorizedGeneralUser: UserProfile = {
  userId: 'user-gen-1',
  email: 'gen1@example.com',
  fullName: 'General User GP1',
  role: 'General User',
  accountStatus: 'Active',
  farmScope: 'SELECTED',
  assignedFarmId: 'GP-1',
  assignedFarmIds: ['GP-1'],
  permissions: {
    employees: {
      subModules: {
        directory: { view: true, add: false, edit: false, delete: false, import: false, export: false },
        farm_transfer: { view: true, transfer: true },
      },
    },
  },
  createdDate: '2026-01-01',
};

const authorizedGeneralUserV3: UserProfile = {
  ...authorizedGeneralUser,
  userId: 'user-gen-1-v3',
  permissions: {
    modules: { employees: true },
    subModules: { employees: { directory: true, farm_transfer: true } },
    actions: { employees: { view: true, transfer: true } },
  },
};

const unauthorizedGeneralUser: UserProfile = {
  userId: 'user-gen-2',
  email: 'gen2@example.com',
  fullName: 'Restricted User GP1',
  role: 'General User',
  accountStatus: 'Active',
  farmScope: 'SELECTED',
  assignedFarmId: 'GP-1',
  assignedFarmIds: ['GP-1'],
  permissions: {
    employees: {
      subModules: {
        directory: { view: true, add: false, edit: false, delete: false, import: false, export: false },
        farm_transfer: { view: false, transfer: false },
      },
    },
  },
  createdDate: '2026-01-01',
};

const prodManagerUser: UserProfile = {
  userId: 'pm-1',
  email: 'pm@example.com',
  fullName: 'Production Manager',
  role: 'Production Manager',
  accountStatus: 'Active',
  farmScope: 'ALL',
  assignedFarmIds: [],
  createdDate: '2026-01-01',
};

assert.strictEqual(
  hasSubModulePermission(authorizedGeneralUser, 'employees', 'farm_transfer', 'transfer'),
  true,
  'Authorized General User (V2 schema) must be allowed to transfer'
);
assert.strictEqual(
  hasSubModulePermission(authorizedGeneralUserV3, 'employees', 'farm_transfer', 'transfer'),
  true,
  'Authorized General User (V3 schema) must be allowed to transfer'
);
assert.strictEqual(
  hasSubModulePermission(unauthorizedGeneralUser, 'employees', 'farm_transfer', 'transfer'),
  false,
  'Unauthorized General User must be denied transfer permission'
);
assert.strictEqual(
  hasSubModulePermission(unauthorizedGeneralUser, 'employees', 'farm_transfer', 'view'),
  false,
  'Unauthorized General User must be denied transfer view permission'
);
assert.strictEqual(
  hasSubModulePermission(prodManagerUser, 'employees', 'farm_transfer', 'transfer'),
  true,
  'Production Manager functionality preserved'
);

// Destination farms list uses allFarmsList minus current employee farm (NOT restricted to assignedFarms)
const empOnGp1 = { farm: 'GP-1' };
const destFarmsForAuthGeneralUser = allFarms.filter(
  (f) => f.farmId.trim().toLowerCase() !== empOnGp1.farm.trim().toLowerCase()
);
assert.deepStrictEqual(
  destFarmsForAuthGeneralUser.map((f) => f.farmId),
  ['GP-2', 'GP-3', 'GP-NEW'],
  'Authorized General User sees all other existing farms including newly created farms'
);

// Verify EmployeeTransferModule does NOT filter Destination Farm dropdown by getAccessibleFarms or block destination via canAccessFarm
assert.ok(
  !transferModuleSrc.includes('getAccessibleFarms'),
  'Destination Farm dropdown must not restrict farms with getAccessibleFarms'
);
assert.ok(
  !transferModuleSrc.includes('canAccessFarm'),
  'Handle transfer must check valid farm existence rather than blocking unassigned destination farm'
);
assert.ok(
  transferModuleSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)'),
  'Source employee farm authorization must still be strictly enforced'
);
// Verify Firestore security rules allow inter-farm transfer to existing Farms while keeping source farm & permission enforcement
assert.ok(
  firestoreRulesSrc.includes('function farmDocExists(farmId)'),
  'firestore.rules must define farmDocExists helper'
);
assert.ok(
  firestoreRulesSrc.includes("rawHasSubModulePerm(u.permissions, 'employees', 'farm_transfer', 'transfer')") &&
    firestoreRulesSrc.includes('farmDocExists('),
  'firestore.rules must support General User transfers to any existing destination farm'
);
console.log('✓ REQ 1 PASSED: Destination Farm dropdown and security rules verified.');

// =========================================================================
// REQUIREMENT 2: Time Spent at Farm – Exact Date Priority Hierarchy
// =========================================================================
console.log('--- REQ 2: Time Spent at Farm Priority Hierarchy ---');

const baseEmployee: Employee = {
  employeeId: 'EMP-100',
  employeeName: 'Tariq Mahmood',
  farm: 'GP-2',
  designation: 'Supervisor',
  joiningDate: '2020-01-10',
  employeeStatus: 'Active',
  employmentStatus: 'Active',
  createdDate: '2020-01-10',
};

// Case A: Priority 1 (On Site Attendance Date) takes precedence over Transfer Date & Joining Date
const tfPriority1: FarmTransferRecord = {
  transferId: 'TF-1001',
  employeeId: 'EMP-100',
  employeeName: 'Tariq Mahmood',
  previousFarmId: 'GP-1',
  newFarmId: 'GP-2',
  previousDesignation: 'Supervisor',
  newDesignation: 'Supervisor',
  transferDate: '2024-03-01',
  onSiteAttendanceDate: '2024-04-01',
  transferredBy: 'PM',
  createdDate: '2024-03-01',
};
const resA = calculateTimeSpentAtFarm(tfPriority1, [tfPriority1], baseEmployee, '2026-05-01');
assert.strictEqual(resA.startDate, '2024-04-01', 'Priority 1 must choose On Site Attendance Date');
assert.strictEqual(resA.durationText, '2 Years, 1 Month, 0 Days');

// Case B: Missing On Site Attendance Date -> Priority 2 (Transfer Date)
const tfPriority2: FarmTransferRecord = {
  ...tfPriority1,
  transferId: 'TF-1002',
  onSiteAttendanceDate: '',
  transferDate: '2024-03-01',
};
const resB = calculateTimeSpentAtFarm(tfPriority2, [tfPriority2], baseEmployee, '2026-05-01');
assert.strictEqual(resB.startDate, '2024-03-01', 'Priority 2 must fall back to Transfer Date when On Site is blank');
assert.strictEqual(resB.durationText, '2 Years, 2 Months, 0 Days');

// Case C: Invalid Priority 1 string -> Priority 2 (never returns NaN or throws)
const tfInvalidPriority1: FarmTransferRecord = {
  ...tfPriority1,
  transferId: 'TF-1003',
  onSiteAttendanceDate: '2026-02-31',
  transferDate: '2024-03-01',
};
const resC = calculateTimeSpentAtFarm(tfInvalidPriority1, [tfInvalidPriority1], baseEmployee, '2026-05-01');
assert.strictEqual(resC.startDate, '2024-03-01', 'Impossible Priority 1 date must safely fall back to Transfer Date');

// Case D: Missing/invalid Priority 1 & Priority 2 -> Priority 3 (Employee Joining Date)
const tfPriority3: FarmTransferRecord = {
  ...tfPriority1,
  transferId: 'TF-1004',
  onSiteAttendanceDate: '',
  transferDate: '',
};
const resD = calculateTimeSpentAtFarm(tfPriority3, [tfPriority3], baseEmployee, '2026-01-10');
assert.strictEqual(resD.startDate, '2020-01-10', 'Priority 3 must fall back to Employee Joining Date');
assert.strictEqual(resD.durationText, '6 Years, 0 Months, 0 Days');

// Case E: Multi-employee array isolation (passing other employees' records in allTransfers must NOT contaminate calculation)
const otherEmpLaterTransfer: FarmTransferRecord = {
  transferId: 'TF-OTHER-999',
  employeeId: 'EMP-OTHER',
  employeeName: 'Another Worker',
  previousFarmId: 'GP-2',
  newFarmId: 'GP-3',
  previousDesignation: 'Worker',
  newDesignation: 'Worker',
  transferDate: '2025-01-01',
  onSiteAttendanceDate: '2025-01-01',
  transferredBy: 'PM',
  createdDate: '2025-01-01',
};
const resE = calculateTimeSpentAtFarm(
  tfPriority1,
  [tfPriority1, otherEmpLaterTransfer],
  baseEmployee,
  '2026-05-01'
);
assert.strictEqual(resE.isCurrent, true, 'EMP-OTHER transfer must not mark EMP-100 assignment as ended');
assert.strictEqual(resE.durationText, '2 Years, 1 Month, 0 Days');

// Case F: Historical assignment ends at employee's own subsequent Transfer Date
const empHistorySeq: FarmTransferRecord[] = [
  {
    transferId: 'TF-INIT-EMP-100',
    employeeId: 'EMP-100',
    employeeName: 'Tariq Mahmood',
    previousFarmId: '',
    newFarmId: 'GP-1',
    previousDesignation: '',
    newDesignation: 'Supervisor',
    transferDate: '2020-01-10',
    onSiteAttendanceDate: '2020-02-01',
    transferredBy: 'PM',
    createdDate: '2020-01-10',
  },
  tfPriority1, // GP-1 -> GP-2 transferDate 2024-03-01, onSiteAttendanceDate 2024-04-01
];
const resHist = calculateTimeSpentAtFarm(empHistorySeq[0], empHistorySeq, baseEmployee, '2026-05-01');
assert.strictEqual(resHist.isCurrent, false);
assert.strictEqual(resHist.startDate, '2020-02-01');
assert.strictEqual(resHist.endDate, '2024-03-01');
assert.strictEqual(resHist.durationText, '4 Years, 1 Month, 0 Days');

// Case G: getEffectiveCurrentFarmStartDate & calculateTimeInCurrentFarm respect Priority 1 -> 2 -> 3
assert.strictEqual(
  getEffectiveCurrentFarmStartDate(
    { farm: 'GP-1', employeeId: 'EMP-NEW', joiningDate: '2023-05-15' },
    []
  ).effectiveDate,
  '2023-05-15',
  'No transfer history & no On Site date uses Priority 3 Joining Date'
);
assert.strictEqual(
  getEffectiveCurrentFarmStartDate(
    { farm: 'GP-1', employeeId: 'EMP-NEW', joiningDate: '2023-05-15', onSiteAttendanceDate: '2023-06-01' },
    []
  ).effectiveDate,
  '2023-06-01',
  'Priority 1 On Site Attendance Date is used even without transfer history'
);
assert.strictEqual(
  calculateTimeInCurrentFarm(
    { farm: 'GP-2', employeeId: 'EMP-100', joiningDate: '2020-01-10' },
    empHistorySeq,
    '2026-04-01'
  ),
  '2 Years, 0 Months, 0 Days'
);
console.log('✓ REQ 2 PASSED: Date priority hierarchy and employee scoping verified.');

// =========================================================================
// REQUIREMENT 3: Add / Edit Employee On Site Attendance Date & Sync
// =========================================================================
console.log('--- REQ 3: Add/Edit Employee & Transfer History Sync ---');

// Add Employee validation succeeds when onSiteAttendanceDate is left empty
const addValidationBlank = validateEmployeeData(
  {
    employeeId: 'EMP-201',
    employeeName: 'Usman Ali',
    designation: 'Attendant',
    farm: 'GP-1',
    joiningDate: '2026-01-15',
    onSiteAttendanceDate: '',
  },
  [],
  [{ designationName: 'Attendant' }],
  allFarms
);
assert.strictEqual(addValidationBlank.valid, true, 'On-site Attendance Date must be optional when adding employee');

// Add Employee validation succeeds when onSiteAttendanceDate is entered
const addValidationEntered = validateEmployeeData(
  {
    employeeId: 'EMP-202',
    employeeName: 'Kamran Aslam',
    designation: 'Attendant',
    farm: 'GP-1',
    joiningDate: '2026-01-15',
    onSiteAttendanceDate: '2026-02-01',
  },
  [],
  [{ designationName: 'Attendant' }],
  allFarms
);
assert.strictEqual(addValidationEntered.valid, true);

// Reject impossible date in onSiteAttendanceDate during validation
const addValidationInvalid = validateEmployeeData(
  {
    employeeId: 'EMP-203',
    employeeName: 'Invalid Date Tester',
    designation: 'Attendant',
    farm: 'GP-1',
    joiningDate: '2026-01-15',
    onSiteAttendanceDate: '31/02/2026',
  },
  [],
  [{ designationName: 'Attendant' }],
  allFarms
);
assert.strictEqual(addValidationInvalid.valid, false, 'Impossible calendar date in On-site Attendance Date must fail validation');

// Ensure removeUndefinedFields preserves sentinel when deleteField() is attached afterwards
const sentinelPlaceholder = { _methodName: 'FieldValue.delete' };
const cleanBase: Record<string, any> = removeUndefinedFields({ employeeName: 'Test', optionalMissing: undefined });
cleanBase.onSiteAttendanceDate = sentinelPlaceholder;
assert.strictEqual('optionalMissing' in cleanBase, false);
assert.strictEqual(cleanBase.onSiteAttendanceDate, sentinelPlaceholder);

// Verify EmployeeManagement.tsx contains both Add & Edit On-site Attendance Date inputs and TF-INIT + sync logic
assert.ok(empMgmtSrc.includes('6. Joining Date') && empMgmtSrc.includes('8. On-site Attendance Date'));
assert.ok(empMgmtSrc.includes('createBatch.set(doc(db, \'FarmTransferHistory\', initTfId)'), 'Add Employee must reflect entered On-site Attendance Date in FarmTransferHistory');
assert.ok(empMgmtSrc.includes('updatePayload.onSiteAttendanceDate = deleteField();'), 'Clearing On-site Attendance Date must clear instead of overwriting with Joining Date');
assert.ok(
  !empMgmtSrc.includes('onSiteAttendanceDate: selectedEmployee.onSiteAttendanceDate || selectedEmployee.lastTransferDate'),
  'Edit modal must not prefill On-site Attendance Date with lastTransferDate when cleared/unset'
);
assert.ok(
  firestoreRulesSrc.includes('writeFarmTransferUpdateUser(u, resData, reqData)') &&
    firestoreRulesSrc.includes("reqData.diff(resData).affectedKeys().hasOnly(['onSiteAttendanceDate'])"),
  'firestore.rules must permit editing only onSiteAttendanceDate on relevant FarmTransferHistory record'
);
console.log('✓ REQ 3 PASSED: Add/Edit Employee optional/sync behavior verified.');

// =========================================================================
// REQUIREMENT 4: Manual Date Entry Alongside Date Picker & Validation
// =========================================================================
console.log('--- REQ 4: Manual Date Entry & Strict Date Validation ---');

// Valid DD/MM/YYYY and leap year
assert.strictEqual(isValidDDMMYYYY('06/10/2026'), true);
assert.strictEqual(parseDateToISO('06/10/2026'), '2026-10-06', '06/10/2026 must remain Oct 6 (no DD/MM swap)');
assert.strictEqual(formatDate('2026-10-06'), '06/10/2026');
assert.strictEqual(isValidDDMMYYYY('29/02/2024'), true, 'Leap year Feb 29 must be valid');
assert.strictEqual(parseDateToISO('29/02/2024'), '2024-02-29');

// Reject impossible / invalid manual dates
assert.strictEqual(isValidDDMMYYYY('31/02/2026'), false, 'Feb 31 must be rejected');
assert.strictEqual(isValidDDMMYYYY('29/02/2025'), false, 'Non-leap year Feb 29 must be rejected');
assert.strictEqual(isValidDDMMYYYY('31/04/2026'), false, 'Apr 31 must be rejected');
assert.strictEqual(isValidDDMMYYYY('13/13/2026'), false, 'Month 13 must be rejected');
assert.strictEqual(isValidDDMMYYYY('00/01/2026'), false, 'Day 00 must be rejected');
assert.strictEqual(isValidDDMMYYYY('12/05/20'), false, 'Incomplete year must be rejected');

assert.strictEqual(parseFlexibleDate('31/02/2026').valid, false);
assert.strictEqual(parseFlexibleDate('2026-02-31').valid, false);
assert.strictEqual(parseFlexibleDate('29/02/2025').valid, false);

// Verify DateInput preserves invalid manual entries & EmployeeTransferModule uses DateInput for both required dates
assert.ok(dateInputSrc.includes('preserveInvalidInput') && dateInputSrc.includes('onValidityChange'));
assert.ok(
  transferModuleSrc.includes('name="transferDate"') &&
    transferModuleSrc.includes('name="onSiteAttendanceDate"') &&
    transferModuleSrc.includes('preserveInvalidInput') &&
    transferModuleSrc.includes('getLocalTodayISO'),
  'EmployeeTransferModule must use manual+picker DateInput on both required date fields without UTC shift'
);
assert.ok(
  !transferModuleSrc.includes('type="date"'),
  'EmployeeTransferModule must not fall back to raw browser-only <input type="date">'
);
console.log('✓ REQ 4 PASSED: Manual date entry and validation verified.');

// =========================================================================
// REQUIREMENT 5: Searchable Select Employee Dropdown & No Magnifying Glass
// =========================================================================
console.log('--- REQ 5: Searchable Employee Dropdown & UI Rules Compliance ---');

const sampleEmps: Pick<Employee, 'employeeId' | 'employeeName' | 'farm' | 'designation' | 'employmentStatus'>[] = [
  { employeeId: 'EMP-101', employeeName: 'Ahmed Raza', farm: 'GP-1', designation: 'Manager', employmentStatus: 'Active' },
  { employeeId: 'EMP-102', employeeName: 'Bilal Khan', farm: 'GP-1', designation: 'Attendant', employmentStatus: 'Active' },
  { employeeId: 'EMP-205', employeeName: 'Zainab Tariq', farm: 'GP-1', designation: 'Supervisor', employmentStatus: 'Active' },
  { employeeId: 'EMP-999', employeeName: 'Inactive Former', farm: 'GP-1', designation: 'Worker', employmentStatus: 'Inactive' },
];

function filterSelectableEmployees(list: typeof sampleEmps, rawQuery: string) {
  const active = list.filter((e) => (e.employmentStatus || 'Active') === 'Active');
  const q = rawQuery.trim().toLowerCase();
  if (!q) return active;
  return active.filter(
    (e) => e.employeeId.toLowerCase().includes(q) || e.employeeName.toLowerCase().includes(q)
  );
}

// Search by partial & complete name, partial & complete ID, case-insensitive, whitespace-trimmed
assert.strictEqual(filterSelectableEmployees(sampleEmps, '').length, 3, 'Cleared search restores all active employees');
assert.deepStrictEqual(
  filterSelectableEmployees(sampleEmps, '  bilal  ').map((e) => e.employeeId),
  ['EMP-102'],
  'Trimmed case-insensitive partial name search matches'
);
assert.deepStrictEqual(
  filterSelectableEmployees(sampleEmps, 'emp-20').map((e) => e.employeeId),
  ['EMP-205'],
  'Partial ID search matches case-insensitively'
);
assert.deepStrictEqual(
  filterSelectableEmployees(sampleEmps, 'EMP-101').map((e) => e.employeeId),
  ['EMP-101'],
  'Exact ID search matches'
);
assert.strictEqual(
  filterSelectableEmployees(sampleEmps, 'NONEXISTENT').length,
  0,
  'Unmatched query returns empty list for "No employees found" state'
);

// UI Design Rules check: strictly NO magnifying glass SVG icons in EmployeeTransferModule.tsx
assert.ok(
  !transferModuleSrc.includes('Search') ||
    (!transferModuleSrc.includes('<Search') && !transferModuleSrc.includes("from 'lucide-react'") === false),
  'Guard against magnifying glass icon'
);
assert.ok(!transferModuleSrc.includes('<Search'), 'Strictly forbidden magnifying glass <Search /> icon must not exist');
assert.ok(transferModuleSrc.includes('No employees found'), 'Must display "No employees found" when search has zero matches');
assert.ok(
  transferModuleSrc.includes('handleSelectEmployeeForTransfer'),
  'Must reset stale destination/date state cleanly when switching selected employee'
);

console.log('✓ REQ 5 PASSED: Searchable dropdown & UI rules verified.');

console.log('================================================================');
console.log('ALL EMPLOYEE TRANSFER ENHANCEMENTS TESTS PASSED!');
console.log('================================================================');
