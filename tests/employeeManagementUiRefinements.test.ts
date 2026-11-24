import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('=== RUNNING EMPLOYEE MANAGEMENT UI REFINEMENTS TEST SUITE ===\n');

const empFilePath = path.resolve(process.cwd(), 'src/components/EmployeeManagement.tsx');
const empContent = fs.readFileSync(empFilePath, 'utf-8');

// ============================================================================
// TEST 1: PAGE HEADING & ICON PRESERVATION
// ============================================================================
console.log('--- TEST 1: Verifying Page Heading & SVG Icon Preservation ---');

assert.ok(
  !empContent.includes('Employee Management Module'),
  'Old heading "Employee Management Module" must be removed'
);

assert.ok(
  empContent.includes('<h1 className="text-lg font-extrabold text-slate-900 tracking-tight">Employee Management</h1>'),
  'Updated heading "Employee Management" must preserve existing heading classes and typography'
);

assert.ok(
  empContent.includes('<div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shadow-sm shrink-0">') &&
    empContent.includes('<Users className="w-6 h-6" />'),
  'Existing SVG Users icon and its container styling must be preserved unchanged'
);

console.log('✓ TEST 1 PASSED: Heading updated to "Employee Management" with SVG icon and styling preserved.\n');

// ============================================================================
// TEST 2: PAGE DESCRIPTION REMOVAL
// ============================================================================
console.log('--- TEST 2: Verifying Page Description Removal ---');

assert.ok(
  !empContent.includes("Manage K&N's Grand Parent poultry farm staff records, profiles, and employment statuses."),
  'Page description text must be completely removed'
);

console.log('✓ TEST 2 PASSED: Page description completely removed.\n');

// ============================================================================
// TEST 3: RESPONSIVE & SCALABLE NAVIGATION TABS
// ============================================================================
console.log('--- TEST 3: Verifying Responsive & Scalable Navigation Tabs ---');

assert.ok(
  empContent.includes('flex flex-wrap items-center justify-between gap-4'),
  'Header banner must allow wrapping between heading and tabs on smaller viewports'
);

const navBlockMatch = empContent.match(/<nav[\s\S]*?aria-label="Employee Management navigation"[\s\S]*?<\/nav>/);
assert.ok(navBlockMatch, 'Employee Management navigation <nav> element must exist');
const navBlock = navBlockMatch[0];

assert.ok(
  navBlock.includes('flex flex-wrap items-center gap-2 max-w-full') &&
    !navBlock.includes('overflow-x-auto'),
  'Navigation container must use flex-wrap for multi-row wrapping without horizontal scrolling'
);

assert.ok(
  empContent.includes('employeeNavigationTabs') &&
    empContent.includes("label: 'All Employees'") &&
    empContent.includes("label: 'Add Employee'") &&
    empContent.includes("label: 'Bulk Import'"),
  'Navigation tabs must be driven by a dynamic, scalable employeeNavigationTabs configuration'
);

assert.ok(
  empContent.includes('employeeNavigationTabs') &&
    empContent.includes('.filter((tab) => tab.visible)') &&
    empContent.includes('.map((tab) =>'),
  'Navigation must dynamically filter visible tabs and map them into the responsive layout'
);

assert.ok(
  empContent.includes("bg-blue-600 text-white shadow-sm") &&
    empContent.includes("bg-slate-100 hover:bg-slate-200 text-slate-700") &&
    empContent.includes("px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"),
  'Existing tab button design, colors, typography, active/inactive states, and icons must be preserved'
);

assert.ok(
  empContent.includes('setActiveSubTab(tab.id as EmployeeSubTabId)'),
  'Tab click handler must update activeSubTab dynamically'
);

console.log('✓ TEST 3 PASSED: Navigation tabs are responsive, wrap cleanly on narrow viewports, and support future tabs.\n');

console.log('================================================================');
console.log('ALL EMPLOYEE MANAGEMENT UI REFINEMENT TESTS PASSED!');
console.log('================================================================\n');
