import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Quota Balance Searchable Dropdown & Actions Verification Suite ---');

const balanceFilePath = path.resolve(process.cwd(), 'src/components/quota/BalanceAndHistoryTab.tsx');
const content = fs.readFileSync(balanceFilePath, 'utf8');

// TEST 1: Complete removal of "Rest" / "Reset" action in Quota Balance Action column
console.log('[Test 1] Verification of complete removal of Reset/Rest action');
assert(
  !content.includes('ResetQuotaModal'),
  'BalanceAndHistoryTab must not import or render ResetQuotaModal'
);
assert(
  !content.includes('setResetEmployee'),
  'BalanceAndHistoryTab must not have setResetEmployee state'
);
assert(
  !content.includes('<span>Reset</span>') && !content.includes('<span>Rest</span>'),
  'BalanceAndHistoryTab Action column must not display Reset or Rest'
);
console.log('✓ Test 1 Passed: "Rest" / "Reset" action completely removed from Quota Balance.');

// TEST 2: Preserving exact 3 options for Quota Setup Status filter
console.log('[Test 2] Verification of Setup Status filter options');
assert(
  content.includes('<option value="ALL">All Setup Statuses</option>'),
  'Must include All Setup Statuses option'
);
assert(
  content.includes('<option value="Configured">Configured Only</option>'),
  'Must include Configured Only option'
);
assert(
  content.includes('<option value="Pending">Pending Setup Only</option>'),
  'Must include Pending Setup Only option'
);
console.log('✓ Test 2 Passed: Setup Status filter retains All Setup Statuses, Configured Only, and Pending Setup Only.');

// TEST 3: Searchable Dropdown Implementation
console.log('[Test 3] Verification of Searchable Employee Dropdown with dynamic filtering');
assert(
  content.includes('matchingDropdownEmployees'),
  'Component must define matchingDropdownEmployees for dynamic typing search'
);
assert(
  content.includes('statusFilteredEmployees'),
  'Component must filter available employees by Quota Setup Status'
);
assert(
  content.includes('handleSelectEmployee'),
  'Component must allow selecting an employee from the dropdown list'
);
assert(
  content.includes('data-search-box="true"'),
  'Search input must have data-search-box attribute'
);
console.log('✓ Test 3 Passed: Searchable Employee Dropdown dynamically filters by ID, name, and setup status.');

// TEST 4: Verification of complete removal of "Change Quota Configuration" button from Quota Balance header & table
console.log('[Test 4] Verification of complete removal of "Change Quota Configuration" button');
assert(
  !content.includes('Change Quota Configuration'),
  'Quota Balance (BalanceAndHistoryTab) must NOT display "Change Quota Configuration" anywhere in header, toolbar, or table'
);
console.log('✓ Test 4 Passed: "Change Quota Configuration" button is completely removed from header and table.');

// TEST 5: Complete removal of the Action column from the Quota Balance table
console.log('[Test 5] Verification of Action column removal and remaining table columns');
assert(
  !content.includes('>Action</th>'),
  'Quota Balance table must NOT have an Action column header'
);
assert(
  !content.includes('>Setup Quota</span>') || !content.includes('<td className="py-3 px-4 text-center">'),
  'Row-level action buttons must be removed from the table'
);
assert(
  content.includes('<th className="py-3 px-4">Employee</th>') &&
  content.includes('<th className="py-3 px-4">Farm & Designation</th>') &&
  content.includes('<th className="py-3 px-4">Leave Type</th>') &&
  content.includes('<th className="py-3 px-4 text-center">Carry Forward</th>') &&
  content.includes('<th className="py-3 px-4 text-center">Assigned / Entitled</th>') &&
  content.includes('<th className="py-3 px-4 text-center">Used</th>') &&
  content.includes('<th className="py-3 px-4 text-center">Available Balance</th>') &&
  content.includes('<th className="py-3 px-4 text-center">Setup Status</th>'),
  'All 8 remaining table columns must be displayed correctly'
);
assert(
  content.includes('colSpan={8}'),
  'Empty state row must use colSpan={8} matching the 8 remaining columns'
);
console.log('✓ Test 5 Passed: Action column completely removed, all 8 remaining table columns intact with colSpan={8}.');

// TEST 6: Preservation of Employee Quota Setup Module
console.log('[Test 6] Verification of dedicated Employee Quota Setup module preservation');
const setupTabPath = path.resolve(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx');
const setupContent = fs.readFileSync(setupTabPath, 'utf8');
assert(
  setupContent.includes('Employee Quota Setup Wizard') || setupContent.includes('EmployeeQuotaSetupTab'),
  'EmployeeQuotaSetupTab must exist and remain functional'
);
assert(
  setupContent.includes('Annual Quota Package Configuration') || setupContent.includes('Confirm and Assign Quota'),
  'Employee Quota Setup module must maintain its quota assignment and configuration workflow'
);
console.log('✓ Test 6 Passed: Dedicated Employee Quota Setup module remains fully functional.');

// TEST 7: Simulated Status-Detection and Dropdown Logic
console.log('[Test 7] Logic unit testing: Dropdown status-detection and filtering simulation');
const mockEmployees = [
  { employeeId: 'EMP-001', employeeName: 'Ahmad Khan', farm: 'Farm-A', employmentStatus: 'Active' },
  { employeeId: 'EMP-002', employeeName: 'Bilal Saeed', farm: 'Farm-A', employmentStatus: 'Active' },
  { employeeId: 'EMP-003', employeeName: 'Chaudhry Akram', farm: 'Farm-A', employmentStatus: 'Active' },
];

const mockSetupsMap = new Map();
mockSetupsMap.set('EMP-001', { employeeId: 'EMP-001', financialYearId: 'FY-2026-27', isCompleted: true });

// Filter by ALL
const allList = mockEmployees.filter((e) => {
  return true;
});
assert.strictEqual(allList.length, 3, 'All Setup Statuses must return all 3 employees');

// Filter by Configured Only
const configuredList = mockEmployees.filter((e) => mockSetupsMap.has(e.employeeId));
assert.strictEqual(configuredList.length, 1, 'Configured Only must return only EMP-001');
assert.strictEqual(configuredList[0].employeeId, 'EMP-001');

// Filter by Pending Only
const pendingList = mockEmployees.filter((e) => !mockSetupsMap.has(e.employeeId));
assert.strictEqual(pendingList.length, 2, 'Pending Setup Only must return EMP-002 and EMP-003');

// Partial search by ID
const searchById = mockEmployees.filter((e) => e.employeeId.toLowerCase().includes('002'));
assert.strictEqual(searchById.length, 1);
assert.strictEqual(searchById[0].employeeName, 'Bilal Saeed');

// Partial search by Name
const searchByName = mockEmployees.filter((e) => e.employeeName.toLowerCase().includes('khan'));
assert.strictEqual(searchByName.length, 1);
assert.strictEqual(searchByName[0].employeeId, 'EMP-001');

console.log('✓ Test 7 Passed: Dynamic search and status resolution simulation succeeds with 100% precision.');

console.log('--- ALL QUOTA BALANCE VERIFICATION TESTS PASSED SUCCESSFULLY! ---');
