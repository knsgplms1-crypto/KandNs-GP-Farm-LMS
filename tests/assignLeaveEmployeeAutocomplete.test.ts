import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Assign Leave Step 1 Employee Autocomplete Verification Tests ---');

const wizardPath = path.resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(wizardPath, 'utf8');

// TEST 1: Verify the separate <select> dropdown has been removed from Step 1
console.log('[Test 1] Verify removal of separate permanent employee dropdown');
assert(
  !wizardContent.includes('-- Choose Employee'),
  'The separate permanent employee dropdown (<select> with "-- Choose Employee") must be completely removed from Step 1.'
);
assert(
  !wizardContent.includes('<select\n                  value={selectedEmpId}'),
  'No separate <select> dropdown for selectedEmpId should exist in Step 1.'
);
console.log('✓ Test 1 Passed: The separate dropdown field has been completely removed.');

// TEST 2: Verify integrated autocomplete input and suggestions panel exist
console.log('[Test 2] Verify integrated autocomplete search textbox and suggestions panel');
assert(
  wizardContent.includes('data-search-box="true"'),
  'Search textbox must maintain data-search-box="true" attribute.'
);
assert(
  wizardContent.includes('isSuggestionsOpen && empSearchFilter.trim().length > 0'),
  'Suggestions panel must only be displayed when user has typed in search input.'
);
assert(
  wizardContent.includes('No matching employees found'),
  'Autocomplete must display "No matching employees found" when there are no matches.'
);
console.log('✓ Test 2 Passed: Integrated autocomplete input and conditional suggestions panel exist.');

// TEST 3: Verify keyboard navigation support (ArrowDown, ArrowUp, Enter, Escape)
console.log('[Test 3] Verify keyboard navigation handlers');
assert(
  wizardContent.includes("e.key === 'ArrowDown'") &&
  wizardContent.includes("e.key === 'ArrowUp'") &&
  wizardContent.includes("e.key === 'Enter'") &&
  wizardContent.includes("e.key === 'Escape'"),
  'AssignLeaveWizard must support ArrowUp, ArrowDown, Enter, and Escape for suggestions.'
);
console.log('✓ Test 3 Passed: Keyboard navigation (ArrowDown, ArrowUp, Enter, Escape) is implemented.');

// TEST 4: Verify click outside handling
console.log('[Test 4] Verify click outside listener');
assert(
  wizardContent.includes('handleClickOutside') &&
  wizardContent.includes('setIsSuggestionsOpen(false)'),
  'Click-outside listener must close suggestions panel.'
);
console.log('✓ Test 4 Passed: Outside click listener is implemented.');

// TEST 5: Verify selection retains real employeeId and populates search textbox
console.log('[Test 5] Verify selection retains actual employee ID and populates identifying information');
assert(
  wizardContent.includes('setSelectedEmpId(emp.employeeId)') &&
  wizardContent.includes('setSelectedEmployee(emp)'),
  'Selecting an employee must set selectedEmpId and selectedEmployee with the actual employee ID.'
);
assert(
  wizardContent.includes('setEmpSearchFilter(`${emp.employeeName} (${emp.employeeId})`)'),
  'Selecting an employee must populate the search textbox with employee identifying info.'
);
console.log('✓ Test 5 Passed: Selection populates textbox and retains authoritative employee ID.');

// TEST 6: Simulate autocomplete matching logic (unit testing filtering)
console.log('[Test 6] Simulate autocomplete matching logic for partial matches on name and ID');
const mockEmployees = [
  { employeeId: 'EMP-1001', employeeName: 'Muhammad Ali', farm: 'GP-Farm-01', designation: 'Supervisor' },
  { employeeId: 'EMP-1002', employeeName: 'Tariq Mehmood', farm: 'GP-Farm-02', designation: 'Farm Incharge' },
  { employeeId: 'EMP-2005', employeeName: 'Ali Raza', farm: 'GP-Farm-01', designation: 'Operator' },
  { employeeId: 'EMP-3040', employeeName: 'Sajid Hussain', farm: 'GP-Farm-03', designation: 'Manager' },
];

const filterFn = (query: string, empList: typeof mockEmployees, isPM: boolean, userFarmId: string) => {
  const q = query.trim().toLowerCase();
  const scoped = empList.filter((e) => {
    if (!isPM && userFarmId && e.farm !== userFarmId) return false;
    return true;
  });
  if (!q) return [];
  return scoped.filter((e) => {
    const name = (e.employeeName || '').toLowerCase();
    const id = (e.employeeId || '').toLowerCase();
    const farm = (e.farm || '').toLowerCase();
    const desig = (e.designation || '').toLowerCase();
    return name.includes(q) || id.includes(q) || farm.includes(q) || desig.includes(q);
  });
};

// 6a: Partial match on name
const nameMatches = filterFn('ali', mockEmployees, true, '');
assert.strictEqual(nameMatches.length, 2, 'Should match both Muhammad Ali and Ali Raza');

// 6b: Partial match in the middle of ID
const idMatches = filterFn('002', mockEmployees, true, '');
assert.strictEqual(idMatches.length, 1, 'Should match EMP-1002');
assert.strictEqual(idMatches[0].employeeName, 'Tariq Mehmood');

// 6c: Partial match at start of ID
const prefixMatches = filterFn('emp-2', mockEmployees, true, '');
assert.strictEqual(prefixMatches.length, 1, 'Should match EMP-2005');

// 6d: Farm restrictions for non-PM
const farmScopedMatches = filterFn('ali', mockEmployees, false, 'GP-Farm-01');
assert.strictEqual(farmScopedMatches.length, 2, 'Both Alis are in GP-Farm-01');

const otherFarmMatches = filterFn('tariq', mockEmployees, false, 'GP-Farm-01');
assert.strictEqual(otherFarmMatches.length, 0, 'Tariq is in GP-Farm-02 and user is restricted to GP-Farm-01');

// 6e: Empty query returns empty array (hide panel)
const emptyMatches = filterFn('', mockEmployees, true, '');
assert.strictEqual(emptyMatches.length, 0, 'Empty query yields no suggestions');

console.log('✓ Test 6 Passed: Dynamic partial matching by name, ID, and farm permissions verified.');

console.log('--- ALL ASSIGN LEAVE EMPLOYEE AUTOCOMPLETE TESTS PASSED SUCCESSFULLY! ---');
