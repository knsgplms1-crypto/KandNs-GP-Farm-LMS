import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Quota Management Module Removal & Renumbering Verification Suite ---');

const qmFilePath = path.resolve(process.cwd(), 'src/components/QuotaManagement.tsx');
const qmContent = fs.readFileSync(qmFilePath, 'utf8');

const dashboardFilePath = path.resolve(process.cwd(), 'src/components/quota/QuotaDashboardTab.tsx');
const dashboardContent = fs.readFileSync(dashboardFilePath, 'utf8');

// TEST 1: Complete removal of Quota Balance from QuotaManagement navigation & imports
console.log('[Test 1] Verification of complete removal of Quota Balance from QuotaManagement');
assert(
  !qmContent.includes('BalanceAndHistoryTab'),
  'QuotaManagement must not import or render BalanceAndHistoryTab'
);
assert(
  !qmContent.includes('<span>3. Quota Balance</span>') && !qmContent.includes('Quota Balance'),
  'QuotaManagement navigation must not contain Quota Balance tab or banner title'
);
assert(
  !qmContent.includes("activeTab === 'balance'"),
  'QuotaManagement activeTab state must not support balance'
);
console.log('✓ Test 1 Passed: Quota Balance module completely removed from navigation, imports, and active state.');

// TEST 2: Exact renumbering and navigation order of remaining 4 Quota Management modules
console.log('[Test 2] Verification of exact renumbering for remaining Quota Management modules');
assert(
  qmContent.includes('<span>1. Dashboard</span>'),
  'Module 1 must be 1. Dashboard'
);
assert(
  qmContent.includes('<span>2. Employee Quota Setup</span>'),
  'Module 2 must be 2. Employee Quota Setup'
);
assert(
  qmContent.includes('<span>3. Carry Forward</span>'),
  'Module 3 must be 3. Carry Forward'
);
assert(
  qmContent.includes('<span>4. Financial Year Management</span>'),
  'Module 4 must be 4. Financial Year Management'
);

const dashIdx = qmContent.indexOf('<span>1. Dashboard</span>');
const setupIdx = qmContent.indexOf('<span>2. Employee Quota Setup</span>');
const cfIdx = qmContent.indexOf('<span>3. Carry Forward</span>');
const fyIdx = qmContent.indexOf('<span>4. Financial Year Management</span>');

assert(
  dashIdx < setupIdx && setupIdx < cfIdx && cfIdx < fyIdx,
  'Navigation tabs must appear strictly in order: 1. Dashboard -> 2. Employee Quota Setup -> 3. Carry Forward -> 4. Financial Year Management'
);
console.log('✓ Test 2 Passed: Exactly 4 Quota Management modules renumbered correctly in order.');

// TEST 3: Dashboard Card B navigation updated
console.log('[Test 3] Verification of Quota Dashboard tab navigation');
assert(
  !dashboardContent.includes("onNavigateTab('balance')"),
  'QuotaDashboardTab must not attempt navigation to balance tab'
);
assert(
  dashboardContent.includes("onNavigateTab('setup', { filter: 'configured' })") ||
  dashboardContent.includes("onNavigateTab('setup',"),
  'Card B in QuotaDashboardTab must navigate to Employee Quota Setup'
);
console.log('✓ Test 3 Passed: Quota Operations Dashboard card navigation cleanly rewired.');

console.log('--- ALL QUOTA MANAGEMENT MODULE REMOVAL TESTS PASSED SUCCESSFULLY! ---');
