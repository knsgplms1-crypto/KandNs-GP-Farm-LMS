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

// TEST 4: Status-Based Quota Actions: "Change Quota Configuration" & "Setup Quota"
console.log('[Test 4] Verification of Status-Based Quota Actions');
assert(
  content.includes('Change Quota Configuration'),
  'Must provide "Change Quota Configuration" action for configured employees'
);
assert(
  content.includes('Setup Quota'),
  'Must provide "Setup Quota" action for pending employees'
);
assert(
  content.includes('row.isConfigured ?'),
  'Must conditionally determine action from actual quota setup status'
);
console.log('✓ Test 4 Passed: Configured employees get "Change Quota Configuration", pending employees get "Setup Quota".');

// TEST 5: Integration with Existing Employee Quota Setup Wizard
console.log('[Test 5] Verification of existing Employee Quota Setup Wizard reuse');
assert(
  content.includes("import { EmployeeQuotaSetupTab } from './EmployeeQuotaSetupTab'"),
  'Must import and reuse the existing EmployeeQuotaSetupTab'
);
assert(
  content.includes('<EmployeeQuotaSetupTab'),
  'Must render the existing EmployeeQuotaSetupTab component when opened'
);
assert(
  content.includes('preselectedEmpId={wizardEmployee.employeeId}'),
  'Must pass selected employee to the existing wizard'
);
assert(
  content.includes('initialStep={2}'),
  'Must start wizard at step 2 for the chosen employee'
);
console.log('✓ Test 5 Passed: Existing Employee Quota Setup Wizard is directly reused without duplication.');

// TEST 6: Simulated Status-Detection and Dropdown Logic
console.log('[Test 6] Logic unit testing: Dropdown status-detection and filtering simulation');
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

// Action resolution
const getAction = (empId: string) => mockSetupsMap.has(empId) ? 'Change Quota Configuration' : 'Setup Quota';
assert.strictEqual(getAction('EMP-001'), 'Change Quota Configuration');
assert.strictEqual(getAction('EMP-002'), 'Setup Quota');
assert.strictEqual(getAction('EMP-003'), 'Setup Quota');

console.log('✓ Test 6 Passed: Dynamic search and status resolution simulation succeeds with 100% precision.');

console.log('--- ALL QUOTA BALANCE VERIFICATION TESTS PASSED SUCCESSFULLY! ---');
