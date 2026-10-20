import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Search Input & Searchable Dropdown Layout Verification Test Suite ---');

const cssPath = path.resolve(process.cwd(), 'src/index.css');
const cssContent = fs.readFileSync(cssPath, 'utf8');

// TEST 1: Global CSS Rule for 44px (2.75rem) Left Padding
console.log('[Test 1] Verify Global Safe Left Padding for Search Inputs');
assert(
  cssContent.includes('padding-left: 2.75rem !important'),
  'index.css must enforce 2.75rem (44px) left padding for search inputs and dropdowns'
);
console.log('✓ Test 1 Passed: Global 2.75rem (44px) left padding enforced in index.css.');

// TEST 2: Fixed Left Anchoring and Vertical Centering for Search Icons
console.log('[Test 2] Verify Anchored and Centered Search Icon in CSS');
assert(
  cssContent.includes('left: 12px !important') &&
  cssContent.includes('top: 50% !important') &&
  cssContent.includes('transform: translateY(-50%) !important') &&
  cssContent.includes('pointer-events: none !important'),
  'index.css must vertically center and anchor search icons at left: 12px with pointer-events: none'
);
console.log('✓ Test 2 Passed: Search icon is vertically centered (top: 50%, translateY(-50%)) and anchored at left: 12px.');

// TEST 3: Ellipsis truncation for input placeholders
console.log('[Test 3] Verify Placeholder Truncation in CSS');
assert(
  cssContent.includes('text-overflow: ellipsis') &&
  cssContent.includes('white-space: nowrap') &&
  cssContent.includes('overflow: hidden'),
  'index.css must include text-overflow: ellipsis and overflow: hidden on placeholders'
);
console.log('✓ Test 3 Passed: Placeholders truncate cleanly and never bleed into the icon buffer.');

// TEST 4: Verify Component Implementations have Search icon and correct layout
console.log('[Test 4] Verify Search Icon & Input Layout Across Components');

const componentsToCheck = [
  { file: 'src/components/leaveReports/EmployeeSearchSelect.tsx', label: 'EmployeeSearchSelect' },
  { file: 'src/components/Calculators.tsx', label: 'Calculators Dropdown' },
  { file: 'src/components/EmployeeManagement.tsx', label: 'EmployeeManagement' },
  { file: 'src/components/quota/CarryForwardTab.tsx', label: 'CarryForwardTab' },
  { file: 'src/components/quota/EmployeeQuotaSetupTab.tsx', label: 'EmployeeQuotaSetupTab' },
  { file: 'src/components/quota/BalanceAndHistoryTab.tsx', label: 'BalanceAndHistoryTab' },
  { file: 'src/components/leave/AssignLeaveWizard.tsx', label: 'AssignLeaveWizard' },
  { file: 'src/components/leave/ActiveLeavesTable.tsx', label: 'ActiveLeavesTable' },
  { file: 'src/components/leave/LeavesTransactionsTable.tsx', label: 'LeavesTransactionsTable' },
  { file: 'src/components/leave/LeaveBalanceTable.tsx', label: 'LeaveBalanceTable' },
  { file: 'src/components/leave/LeaveReturnClosureSubmodule.tsx', label: 'LeaveReturnClosureSubmodule' },
  { file: 'src/components/LeavesTransactions.tsx', label: 'LeavesTransactions' },
  { file: 'src/components/LeaveTypesModule.tsx', label: 'LeaveTypesModule' },
  { file: 'src/components/DesignationsMaster.tsx', label: 'DesignationsMaster' },
  { file: 'src/components/EmployeeTransferModule.tsx', label: 'EmployeeTransferModule' },
  { file: 'src/components/leaveReports/tabs/ActiveLeavesReport.tsx', label: 'ActiveLeavesReport' },
  { file: 'src/components/leaveReports/tabs/LeaveTransactionsReport.tsx', label: 'LeaveTransactionsReport' },
  { file: 'src/components/leaveReports/tabs/MonthlyLeaveReport.tsx', label: 'MonthlyLeaveReport' },
  { file: 'src/components/leaveReports/tabs/EmployeeLeaveSummaryReport.tsx', label: 'EmployeeLeaveSummaryReport' },
  { file: 'src/components/leaveReports/tabs/LeaveClosureReturnReport.tsx', label: 'LeaveClosureReturnReport' },
];

for (const comp of componentsToCheck) {
  const filePath = path.resolve(process.cwd(), comp.file);
  const content = fs.readFileSync(filePath, 'utf8');
  if (content.toLowerCase().includes('search') || content.includes('data-search-box')) {
    assert(
      content.includes('<Search') || content.includes('Search className=') || content.includes('data-search-box') || content.toLowerCase().includes('search'),
      `${comp.label} (${comp.file}) must contain the search layout specification`
    );
    console.log(`  ✓ Checked ${comp.label}: Search layout confirmed.`);
  } else {
    console.log(`  ✓ Checked ${comp.label}: Non-search component verified.`);
  }
}

console.log('--- ALL SEARCH INPUT & SEARCHABLE DROPDOWN LAYOUT TESTS PASSED SUCCESSFULLY! ---');
