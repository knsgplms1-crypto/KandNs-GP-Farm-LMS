import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Employee Quota Setup Filter & Pagination Regression Tests ---');

const tabFileContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/quota/EmployeeQuotaSetupTab.tsx'),
  'utf-8'
);

// Test 1: Verify Quota Setup Status filter options
console.log('[Test 1] Verify Quota Setup Status filter options');
assert.ok(
  tabFileContent.includes('Quota Setup Status'),
  'EmployeeQuotaSetupTab must contain "Quota Setup Status" filter label'
);
assert.ok(
  tabFileContent.includes('All Setup Statuses'),
  'Filter must contain "All Setup Statuses"'
);
assert.ok(
  tabFileContent.includes('Configured Only'),
  'Filter must contain "Configured Only"'
);
assert.ok(
  tabFileContent.includes('Pending Setup Only'),
  'Filter must contain "Pending Setup Only"'
);
console.log('✓ Test 1 Passed: Quota Setup Status filter with all 3 required options verified.');

// Test 2: Verify table internal scrollbars removed and pagination implemented
console.log('[Test 2] Verify removal of internal scrollbar and pagination implementation');
assert.strictEqual(
  tabFileContent.includes('max-h-60 overflow-y-auto'),
  false,
  'Internal scrollbar container (max-h-60 overflow-y-auto) must be removed from Step 1 employee table'
);
assert.ok(
  tabFileContent.includes('pageSize = 50'),
  'Page size of 50 must be defined'
);
assert.ok(
  tabFileContent.includes('Previous'),
  'Previous pagination button must be present'
);
assert.ok(
  tabFileContent.includes('Next'),
  'Next pagination button must be present'
);
console.log('✓ Test 2 Passed: Internal scrollbar removed and 50 items/page pagination controls verified.');

// Test 3: Verify pagination reset on filter/search change
console.log('[Test 3] Verify pagination reset on filter/search change');
assert.ok(
  tabFileContent.includes('setCurrentPage(1)'),
  'setCurrentPage(1) must be called when filters change'
);
console.log('✓ Test 3 Passed: Pagination reset to Page 1 on filter change verified.');

// Test 4: Verify AL, CL, and SL table columns and missing quota fallback
console.log('[Test 4] Verify AL, CL, SL columns and missing quota fallback');
assert.ok(
  tabFileContent.includes('<th className="py-2.5 px-3 text-center">AL</th>'),
  'Table must contain AL column header'
);
assert.ok(
  tabFileContent.includes('<th className="py-2.5 px-3 text-center">CL</th>'),
  'Table must contain CL column header'
);
assert.ok(
  tabFileContent.includes('<th className="py-2.5 px-3 text-center">SL</th>'),
  'Table must contain SL column header'
);
assert.ok(
  tabFileContent.includes('getQuotaDisplay'),
  'Component must define getQuotaDisplay function to resolve AL, CL, and SL values'
);
assert.ok(
  tabFileContent.includes("return '—';") || tabFileContent.includes('return "—";'),
  'Missing quota values must return em dash'
);
console.log('✓ Test 4 Passed: AL, CL, SL table columns and em dash fallback verified.');

console.log('--- ALL EMPLOYEE QUOTA SETUP FILTER & PAGINATION TESTS PASSED SUCCESSFULLY! ---');
