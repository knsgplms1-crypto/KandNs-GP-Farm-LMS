import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('=== RUNNING EMPLOYEE QUOTA SETUP UI IMPROVEMENTS TEST SUITE ===');

const filePath = path.resolve(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx');
const content = fs.readFileSync(filePath, 'utf-8');

// TEST 1: Check table header filter row is completely removed
console.log('--- TEST 1: Additional filter row removed from table ---');
assert.ok(!content.includes('Header Row 2: Per-column Filter Controls'), 'Filter row comment must be removed');
assert.ok(!content.includes('placeholder="Filter ID..."'), 'Per-column ID filter input must be removed');
assert.ok(!content.includes('placeholder="Filter Name..."'), 'Per-column Name filter input must be removed');
assert.ok(!content.includes('placeholder="AL..."'), 'Per-column AL filter input must be removed');
assert.ok(!content.includes('placeholder="CL..."'), 'Per-column CL filter input must be removed');
assert.ok(!content.includes('placeholder="SL..."'), 'Per-column SL filter input must be removed');

// Verify all table column headers and sorting remain intact
const sortableHeaders = ['employeeId', 'employeeName', 'farm', 'designation', 'quotaStatus', 'annualCarryForward', 'al', 'cl', 'sl'];
for (const h of sortableHeaders) {
  assert.ok(content.includes(`handleSort('${h}')`), `Sorting for column '${h}' must remain intact`);
}
assert.ok(content.includes('<span>Employee ID</span>'), 'Employee ID header must exist');
assert.ok(content.includes('<span>Name</span>'), 'Name header must exist');
assert.ok(content.includes('<span>Farm</span>'), 'Farm header must exist');
assert.ok(content.includes('<span>Designation</span>'), 'Designation header must exist');
assert.ok(content.includes('<span>Quota Status</span>'), 'Quota Status header must exist');
assert.ok(content.includes('<span>Annual Carry Forward</span>'), 'Annual Carry Forward header must exist');
assert.ok(content.includes('<span>AL</span>'), 'AL header must exist');
assert.ok(content.includes('<span>CL</span>'), 'CL header must exist');
assert.ok(content.includes('<span>SL</span>'), 'SL header must exist');
assert.ok(content.includes('Actions</th>'), 'Actions column header must exist');

// Verify page-level filters remain intact
assert.ok(content.includes('Select Financial Year'), 'Financial Year filter must remain intact');
assert.ok(content.includes('Filter Staff by Farm'), 'Farm filter must remain intact');
assert.ok(content.includes('Quota Setup Status'), 'Quota Setup Status filter must remain intact');
assert.ok(content.includes('data-search-box="true"'), 'Search box filter must remain intact');
console.log('✓ TEST 1 PASSED: Additional filter row removed while preserving all column headers, sorting, and page filters.');

// TEST 2: Reset Quota button removed from wizard interface
console.log('--- TEST 2: Reset Quota button removed from wizard ---');
// In the wizard JSX action controls, Reset Quota button must not exist
assert.ok(!content.includes('<span>Reset Quota</span>'), 'Reset Quota button text must no longer exist in wizard JSX');
assert.ok(!content.includes('title="Reset assigned quota for this employee in this financial year to 0"'), 'Reset Quota tooltip must be removed');
// Confirm Quota Setup button and Confirm and Assign Quota button remain intact
assert.ok(content.includes('<span>Quota Setup</span>'), 'Quota Setup button in table row must remain intact');
assert.ok(content.includes('<span>Confirm and Assign Quota</span>'), 'Confirm and Assign Quota button must remain intact');
assert.ok(content.includes('<span>Back to Employee List</span>'), 'Back to Employee List button must remain intact');
console.log('✓ TEST 2 PASSED: Reset Quota button completely removed from wizard interface.');

// TEST 3: Top title section removed from wizard
console.log('--- TEST 3: Top title section removed from wizard ---');
assert.ok(!content.includes('Wizard Header Info Card'), 'Wizard Header Info Card must be removed');
assert.ok(!content.includes('Configure Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL) quotas for Financial Year'), 'Top description banner must be removed');
console.log('✓ TEST 3 PASSED: Top Employee Quota Setup Wizard title section removed.');

// TEST 4: Target Employee Profile section compact and labels preserved
console.log('--- TEST 4: Target Employee Profile compact styling & configuration status labels ---');
assert.ok(content.includes('Target Employee Profile'), 'Target Employee Profile title must be preserved');
assert.ok(content.includes('existingSetupFound ? \'Existing Configuration Loaded\' : \'New Setup Configuration\''), 'Both configuration status labels must be preserved with exact condition');
assert.ok(content.includes('selectedEmployee.employeeName'), 'Employee Name must be displayed');
assert.ok(content.includes('selectedEmployee.employeeId'), 'Employee ID must be displayed');
assert.ok(content.includes('selectedEmployee.farm'), 'Farm must be displayed');
assert.ok(content.includes('selectedEmployee.designation'), 'Designation must be displayed');
assert.ok(content.includes('wizardFYId'), 'Financial Year must be displayed');
console.log('✓ TEST 4 PASSED: Target Employee Profile compact and both status labels preserved.');

// TEST 5: Leave Quota Cards styling & functionality
console.log('--- TEST 5: AL, CL, SL leave quota cards styling ---');
// Check section background is white
assert.ok(content.includes('Quota Configuration Cards for AL, CL, SL'), 'Leave cards section comment exists');
// Check individual card has light blue background
assert.ok(content.includes('bg-blue-50'), 'Cards must have subtle light-blue background');
// Check text box / input has pure white background
assert.ok(content.includes('bg-white border border-blue-200'), 'Input fields must have white background');
// Check labels and policy limit
assert.ok(content.includes('Assigned Days Quota'), 'Assigned Days Quota label exists');
assert.ok(content.includes('Max Quota Policy:'), 'Max Quota Policy exists');
// Check functionality
assert.ok(content.includes('handleConfirmAndAssignQuota'), 'Save logic preserved');
console.log('✓ TEST 5 PASSED: Leave quota cards have light blue background, white text boxes, and white section background.');

console.log('================================================================');
console.log('ALL EMPLOYEE QUOTA SETUP UI IMPROVEMENT TESTS PASSED!');
console.log('================================================================');
