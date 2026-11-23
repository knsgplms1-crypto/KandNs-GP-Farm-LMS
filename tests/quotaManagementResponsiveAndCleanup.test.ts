import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('=== RUNNING QUOTA MANAGEMENT UI CLEANUP & RESPONSIVE NAVIGATION TEST SUITE ===\n');

// ============================================================================
// TEST 1: EMPLOYEE QUOTA SETUP INTRODUCTORY SECTION REMOVAL (CHANGE 1)
// ============================================================================
console.log('--- TEST 1: Verifying Employee Quota Setup Introductory Section Removal ---');

const setupFilePath = path.resolve(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx');
const setupContent = fs.readFileSync(setupFilePath, 'utf-8');

// 1.1 Verify exact removed texts
assert.ok(
  !setupContent.includes('<span>Employee Quota Setup</span>'),
  'Introductory heading "Employee Quota Setup" must be removed from EmployeeQuotaSetupTab.tsx'
);
assert.ok(
  !setupContent.includes('Manage and configure Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL) quotas for employees.'),
  'Description text must be completely removed'
);
assert.ok(
  !setupContent.includes('Select an employee and click "Quota Setup" to configure quotas.') &&
  !setupContent.includes('Select an employee and click &quot;Quota Setup&quot; to configure quotas.'),
  'Instructional text must be completely removed'
);
assert.ok(
  !setupContent.includes('{/* Top Banner & Module Info */}'),
  'Top Banner & Module Info container comment must be removed'
);

// 1.2 Verify Filters and Table are preserved
assert.ok(
  setupContent.includes('data-search-box="true"'),
  'Search box filter must be preserved'
);
assert.ok(
  setupContent.includes('Search Employee by Name or ID'),
  'Search employee filter label must be preserved'
);
assert.ok(
  setupContent.includes('Quota Setup Status'),
  'Quota Setup Status filter must be preserved'
);
assert.ok(
  setupContent.includes('Select Financial Year'),
  'Select Financial Year filter must be preserved'
);
assert.ok(
  setupContent.includes('Employees List'),
  'Employees List label must be preserved'
);
assert.ok(
  setupContent.includes('<span>Quota Setup</span>'),
  'Quota Setup buttons in table must be preserved'
);
assert.ok(
  setupContent.includes('handleStartQuotaSetup'),
  'Quota setup handler must be preserved'
);

// 1.3 Verify table headers and sorting preserved
const sortColumns = ['employeeId', 'employeeName', 'farm', 'designation', 'quotaStatus', 'annualCarryForward', 'al', 'cl', 'sl'];
for (const col of sortColumns) {
  assert.ok(
    setupContent.includes(`handleSort('${col}')`),
    `Table column sort handler for '${col}' must be preserved`
  );
}

console.log('✓ TEST 1 PASSED: Introductory section completely removed while filters, table, and actions remain intact.\n');

// ============================================================================
// TEST 2: RESPONSIVE QUOTA MANAGEMENT SUB-MODULE NAVIGATION (CHANGE 2)
// ============================================================================
console.log('--- TEST 2: Verifying Sub-Module Responsive Navigation in QuotaManagement.tsx ---');

const quotaFilePath = path.resolve(process.cwd(), 'src/components/QuotaManagement.tsx');
const quotaContent = fs.readFileSync(quotaFilePath, 'utf-8');

// 2.1 Verify horizontal scroll (overflow-x-auto) is eliminated from sub-module navigation
assert.ok(
  !quotaContent.includes('overflow-x-auto pb-1 border-b border-slate-200'),
  'Horizontal scrolling container (overflow-x-auto) must be removed from sub-module navigation'
);

// 2.2 Verify flex-wrap is applied for multi-row wrapping on mobile screens
assert.ok(
  quotaContent.includes('flex flex-wrap items-center') &&
  quotaContent.includes('border-b border-slate-200'),
  'Navigation container must use flex-wrap with bottom border for responsive multi-row display'
);

// 2.3 Verify all submodules are included dynamically
assert.ok(
  quotaContent.includes('quotaSubModules'),
  'quotaSubModules array must exist for dynamic and scalable sub-module navigation'
);
assert.ok(
  quotaContent.includes("'Employee Quota Setup'"),
  'Employee Quota Setup sub-module label must exist in dynamic config'
);
assert.ok(
  quotaContent.includes("'Carry Forward'"),
  'Carry Forward sub-module label must exist in dynamic config'
);
assert.ok(
  quotaContent.includes("'Financial Year Management'"),
  'Financial Year Management sub-module label must exist in dynamic config'
);

// 2.4 Verify dynamic rendering and active tab highlighting
assert.ok(
  quotaContent.includes('quotaSubModules') &&
  quotaContent.includes('.filter((sub) => sub.visible)') &&
  quotaContent.includes('.map((sub) =>'),
  'Navigation must dynamically filter visible submodules and map them'
);
assert.ok(
  quotaContent.includes("activeTab === sub.id"),
  'Active tab highlighting check must be preserved dynamically'
);
assert.ok(
  quotaContent.includes('bg-blue-600 text-white shadow-xs'),
  'Active tab styling must be preserved'
);
assert.ok(
  quotaContent.includes('text-slate-600 hover:text-slate-900 hover:bg-slate-100'),
  'Inactive tab styling must be preserved'
);

// 2.5 Verify click handling and tab state
assert.ok(
  quotaContent.includes('setActiveTab(sub.id'),
  'Tab click action must update activeTab'
);
assert.ok(
  quotaContent.includes('setNavTargetFilter(null)'),
  'Tab click action must reset navTargetFilter'
);

console.log('✓ TEST 2 PASSED: Navigation is fully responsive with flex-wrap, no horizontal scroll, dynamic scalable architecture, and active highlights preserved.\n');

console.log('================================================================');
console.log('ALL QUOTA MANAGEMENT RESPONSIVE & CLEANUP TESTS PASSED PERFECTLY!');
console.log('================================================================\n');
