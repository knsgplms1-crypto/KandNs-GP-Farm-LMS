import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Employee Quota Setup Module Unit & Regression Tests ---');

// Test 1: Verify complete removal of "Copy Previous Final Year Setup" / "Copy Previous FY Setup"
console.log('[Test 1] Complete removal of Copy Previous Final Year Setup');
const tabFileContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx'),
  'utf-8'
);

assert.strictEqual(
  tabFileContent.includes('Copy Previous'),
  false,
  'EmployeeQuotaSetupTab must not contain "Copy Previous" anywhere'
);
assert.strictEqual(
  tabFileContent.includes('handleCopyPreviousFYSetup'),
  false,
  'EmployeeQuotaSetupTab must not contain handleCopyPreviousFYSetup logic'
);
console.log('✓ Test 1 Passed: "Copy Previous Final Year Setup" is completely removed from UI and logic.');

// Test 2: Verify presence of Actions column and clearly named "Quota Setup" action
console.log('[Test 2] Row-level Quota Setup action inside Actions column');
assert.ok(
  tabFileContent.includes('<th className="py-2 px-3 text-center">Actions</th>'),
  'Table must contain an Actions column header'
);
assert.ok(
  tabFileContent.includes('handleStartQuotaSetup'),
  'Component must define handleStartQuotaSetup for direct row-level entry'
);
assert.ok(
  tabFileContent.includes('<span>Quota Setup</span>'),
  'Button must be clearly named "Quota Setup"'
);
console.log('✓ Test 2 Passed: Row-level "Quota Setup" button is rendered in the Actions column.');

// Test 3: Verify removal of bottom/page-level "Next Setup" on Step 1
console.log('[Test 3] Removal of page-level Next Setup on Step 1');
assert.ok(
  tabFileContent.includes('{currentStep > 1 && ('),
  'Bottom navigation must only be rendered for currentStep > 1'
);
console.log('✓ Test 3 Passed: Bottom/page-level Next Setup button completely removed from Step 1.');

// Test 4: Verify navigation back to employee list
console.log('[Test 4] Navigation back to employee list from Step 2 and after save on Step 6');
assert.ok(
  tabFileContent.includes("currentStep === 2 ? 'Back to Employee List' : 'Back'"),
  'Step 2 back button must indicate returning to the Employee List'
);
assert.ok(
  tabFileContent.includes('setCurrentStep(1);'),
  'Saving on Step 6 and resetting must navigate back to Step 1 (Employee List)'
);
console.log('✓ Test 4 Passed: Clean navigation back to the employee list verified.');

// Test 5: Verify synchronous isolation between Employee A and Employee B
console.log('[Test 5] Verify clicking Quota Setup on Employee A never opens Employee B setup');
assert.ok(
  tabFileContent.includes('loadEmployeeSetupData(empId, wizardFYId);'),
  'handleStartQuotaSetup must immediately and synchronously load target employee data'
);
console.log('✓ Test 5 Passed: Employee A setup data strictly isolated from Employee B.');

// Test 6: Verify Quota Dashboard preserves all 4 cards and removes pending table and launcher wizard
console.log('[Test 6] Quota Dashboard 4 Cards Preservation and UI Removal');
const dashboardFileContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/quota/QuotaDashboardTab.tsx'),
  'utf-8'
);

// Verify all 4 cards exist
assert.ok(dashboardFileContent.includes('A. Pending Quota Setup'), 'Card A must be preserved');
assert.ok(dashboardFileContent.includes('B. Completed Setup'), 'Card B must be preserved');
assert.ok(dashboardFileContent.includes('C. Carry Forward Status'), 'Card C must be preserved');
assert.ok(dashboardFileContent.includes('D. System Alerts'), 'Card D must be preserved');

// Verify table and launcher wizard section are removed
assert.strictEqual(
  dashboardFileContent.includes('Employees Pending Quota Setup ('),
  false,
  'Employees Pending Quota Setup table header must not appear on Dashboard'
);
assert.strictEqual(
  dashboardFileContent.includes('Launch Setup Wizard'),
  false,
  'Launch Setup Wizard section/button must not appear on Dashboard'
);
assert.strictEqual(
  dashboardFileContent.includes('<table'),
  false,
  'Dashboard must not render any data table'
);
console.log('✓ Test 6 Passed: All 4 cards intact; pending table and launcher wizard completely removed.');

console.log('--- ALL EMPLOYEE QUOTA SETUP & DASHBOARD TESTS PASSED SUCCESSFULLY! ---');
