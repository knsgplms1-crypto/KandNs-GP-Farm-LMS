import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Employee Transfer Move to All Employees Actions Regression Tests ---');

const appLayoutContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/AppLayout.tsx'),
  'utf-8'
);

const employeeManagementContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/EmployeeManagement.tsx'),
  'utf-8'
);

// Test 1: Verify Employee Transfer link removed from AppLayout / sidebar
console.log('[Test 1] Verify Employee Transfer link removed from sidebar navigation');
assert.strictEqual(
  appLayoutContent.includes('Employee Transfer'),
  false,
  'AppLayout must not contain Employee Transfer menu link'
);
console.log('✓ Test 1 Passed: Separate Employee Transfer link successfully removed from left-side navigation.');

// Test 2: Verify Transfer action button in EmployeeManagement table
console.log('[Test 2] Verify Transfer action button in Employee Management All Employees table');
assert.ok(
  employeeManagementContent.includes('title="Transfer Employee"'),
  'Employee Management table must contain Transfer action button'
);
assert.ok(
  employeeManagementContent.includes('activeSubTab === \'transfer\''),
  'Employee Management must support transfer sub-view'
);
assert.ok(
  employeeManagementContent.includes('EmployeeTransferModule'),
  'Employee Management must render EmployeeTransferModule with preselected employee'
);
console.log('✓ Test 2 Passed: Transfer action button added to All Employees table and opens transfer module for selected employee.');

console.log('--- ALL EMPLOYEE TRANSFER MOVE TESTS PASSED SUCCESSFULLY! ---');
