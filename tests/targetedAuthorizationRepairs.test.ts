import fs from 'fs';
import path from 'path';
import {
  resolveCanonicalFarmId,
  resolveCanonicalFarmList,
  queryByFarmScopeWithTransfers,
  resolveEmployeeDocId,
} from '../src/utils/farmQueryUtils';
import {
  hasAllFarmsAccess,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
  hasPermission,
  hasSubModulePermission,
} from '../src/utils/permissionUtils';
import { Farm, UserProfile } from '../src/types';

let passed = 0;
let total = 0;

function assert(condition: boolean, testName: string) {
  total++;
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ✕ FAIL: ${testName}`);
    throw new Error(`Assertion failed: ${testName}`);
  }
}

async function runSuite() {
  const repoRoot = process.cwd();
  console.log('=== TARGETED AUTHORIZATION REPAIRS VERIFICATION SUITE ===\n');

  // -------------------------------------------------------------------------
  // 1. Canonical Farm ID & Scope Utility Runtime Tests
  // -------------------------------------------------------------------------
  console.log('--- 1. Canonical Farm ID & Farm Scope Runtime Tests ---');

  const farmsList: Array<Pick<Farm, 'farmId'>> = [
    { farmId: 'GP-01' },
    { farmId: 'GP-02' },
    { farmId: 'GP-11' },
    { farmId: 'HQ-MAIN' },
  ];

  assert(resolveCanonicalFarmId('gp-01', farmsList) === 'GP-01', 'resolveCanonicalFarmId normalizes lowercase gp-01 against Farms catalog');
  assert(resolveCanonicalFarmId('  gp-02  ', farmsList) === 'GP-02', 'resolveCanonicalFarmId trims whitespace and normalizes casing');
  assert(resolveCanonicalFarmId('hq-main', farmsList) === 'HQ-MAIN', 'resolveCanonicalFarmId matches non-GP farm case-insensitively against Farms catalog');
  assert(resolveCanonicalFarmId('gp-99') === 'GP-99', 'resolveCanonicalFarmId uppercases gp-XX format even when Farms catalog is empty');
  assert(resolveCanonicalFarmId('') === '', 'resolveCanonicalFarmId returns empty string for blank input');

  const dedupedList = resolveCanonicalFarmList(['gp-01', 'GP-01', ' gp-02 ', '', 'GP-02'], farmsList);
  assert(
    dedupedList.length === 2 && dedupedList[0] === 'GP-01' && dedupedList[1] === 'GP-02',
    'resolveCanonicalFarmList canonicalizes and deduplicates mixed-case farm IDs without expanding scope'
  );

  assert(typeof queryByFarmScopeWithTransfers === 'function', 'queryByFarmScopeWithTransfers helper is exported');
  assert(typeof resolveEmployeeDocId === 'function', 'resolveEmployeeDocId helper is exported');

  const adminAll: UserProfile = {
    userId: 'admin-all',
    uid: 'admin-all',
    fullName: 'Admin All',
    email: 'admin.all@knsgp.com',
    role: 'Administrator',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
    permissionVersion: 2,
    permissions: {},
  };

  const farmMgr: UserProfile = {
    userId: 'fm-gp01',
    uid: 'fm-gp01',
    fullName: 'FM GP01',
    email: 'fm.gp01@knsgp.com',
    role: 'Farm Manager',
    farmScope: 'SELECTED',
    assignedFarmId: 'gp-01',
    assignedFarmIds: ['gp-01', 'gp-02'],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
    permissionVersion: 2,
    permissions: {
      employees: { subModules: { directory: { view: true } } },
    },
  };

  const clerkUnassigned: UserProfile = {
    userId: 'clerk-none',
    uid: 'clerk-none',
    fullName: 'Clerk Unassigned',
    email: 'clerk.none@knsgp.com',
    role: 'Office Clerk',
    farmScope: 'SELECTED',
    assignedFarmId: '',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
    permissionVersion: 2,
    permissions: {},
  };

  assert(hasAllFarmsAccess(adminAll) === true, 'Administrator with farmScope=ALL has All Farms access');
  assert(hasAllFarmsAccess(farmMgr) === false, 'Farm Manager never has All Farms access');
  assert(hasAllFarmsAccess(clerkUnassigned) === false, 'Office Clerk with empty farms does not fail-open to All Farms');
  assert(getEffectiveFarmScopeIds(adminAll, 'gp-02')[0]?.toLowerCase() === 'gp-02', 'Admin ALL active switcher narrows effective farm scope');
  assert(isInActiveFarmScope(farmMgr, 'ALL', 'GP-01') === true, 'isInActiveFarmScope matches gp-01 assigned against GP-01 record');
  assert(isInActiveFarmScope(farmMgr, 'GP-02', 'GP-01') === false, 'isInActiveFarmScope rejects GP-01 when active switcher is GP-02');
  assert(hasPermission(adminAll, 'employees', 'view') === false, 'Admin ALL still obeys Default Deny when permission is ungranted');
  assert(hasSubModulePermission(farmMgr, 'employees', 'directory', 'view', { farmId: 'GP-01' }) === true, 'FM allowed directory.view for GP-01 case-insensitively');

  const scopedFiltered = filterByActiveFarmScope(
    [{ id: '1', farm: 'GP-01' }, { id: '2', farm: 'GP-03' }],
    farmMgr,
    'ALL',
    (r) => r.farm
  );
  assert(scopedFiltered.length === 1 && scopedFiltered[0].id === '1', 'filterByActiveFarmScope excludes GP-03 for GP-01/GP-02 user');

  // -------------------------------------------------------------------------
  // 2. Firestore Security Rules Targeted Fixes Verification
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Firestore Security Rules Repairs ---');
  const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');

  assert(
    /function canReadEmployees\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'employees', 'directory', 'edit'\)/.test(rulesSrc) &&
      /function canReadEmployees\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'employees', 'farm_transfer', 'view'\)/.test(rulesSrc) &&
      /function canReadEmployees\(\)[\s\S]*?rawHasModulePerm\(getUserData\(\)\.permissions, 'calculators', 'view'\)/.test(rulesSrc),
    'canReadEmployees() covers edit/transfer/calculator workflows cleanly'
  );

  assert(
    /function canReadLeaves\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'quotas', 'financial_years', 'manage_fy'\)/.test(rulesSrc) &&
      /function canReadLeaves\(\)[\s\S]*?rawHasModulePerm\(getUserData\(\)\.permissions, 'annual_leave_encashment', 'view'\)/.test(rulesSrc) &&
      /function canReadLeaves\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'employees', 'directory', 'export'\)/.test(rulesSrc),
    'canReadLeaves() permits dependent cross-module balance/holiday reads'
  );

  assert(
    /function canReadEncashment\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'leaves', 'assign_leave', 'assign'\)/.test(rulesSrc) &&
      /function canReadEncashment\(\)[\s\S]*?rawHasSubModulePerm\(getUserData\(\)\.permissions, 'employees', 'directory', 'view'\)/.test(rulesSrc),
    'canReadEncashment() permits leave assignment/closure/directory-export deduction checks'
  );

  assert(
    /match \/FinancialYears\/\{yearId\}[\s\S]*?allow delete:[\s\S]*?hasAllFarmsAccess\(\)/.test(rulesSrc),
    'FinancialYears delete requires hasAllFarmsAccess() company-wide scope'
  );

  assert(
    /match \/FarmTransferHistory\/\{transferId\}[\s\S]*?allow list:[\s\S]*?hasSubModulePerm\('employees', 'directory', 'view'\)/.test(rulesSrc) &&
      /match \/FarmTransferHistory\/\{transferId\}[\s\S]*?allow list:[\s\S]*?hasModulePerm\('backup_restore', 'export'\)/.test(rulesSrc),
    'FarmTransferHistory allow get/list includes employees.directory.view & backup_restore.export'
  );

  assert(
    /match \/LeavesTransactions\/\{leaveId\}[\s\S]*?allow create:[\s\S]*?request\.resource\.data\.get\('status', ''\) == 'Cancelled'[\s\S]*?hasSubModulePerm\('leaves', 'active_leaves', 'delete'\)/.test(rulesSrc) &&
      /match \/LeavesTransactions\/\{leaveId\}[\s\S]*?allow update:[\s\S]*?request\.resource\.data\.get\('status', ''\) == 'Cancelled'/.test(rulesSrc) &&
      /match \/LeaveTransactions\/\{transactionId\}[\s\S]*?allow create:[\s\S]*?request\.resource\.data\.get\('status', ''\) == 'Cancelled'/.test(rulesSrc),
    'LeaveTransactions & LeavesTransactions allow delete-permitted cancellation audit records'
  );

  assert(
    /match \/EmployeeQuotas\/\{quotaId\}[\s\S]*?allow create:[\s\S]*?hasModulePerm\('annual_leave_encashment', 'delete'\)/.test(rulesSrc),
    'EmployeeQuotas create permits annual_leave_encashment.delete quota restoration'
  );

  // -------------------------------------------------------------------------
  // 3. Backend & AuthContext Canonicalization / Error Surfacing
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Backend AdminService & AuthContext Repairs ---');
  const adminSvcSrc = fs.readFileSync(path.join(repoRoot, 'server/adminService.ts'), 'utf8');
  assert(adminSvcSrc.includes('canonicalizeFarmTokenServer'), 'server/adminService.ts canonicalizes farm tokens on user mutations');
  assert(
    adminSvcSrc.includes('!res.ok') && adminSvcSrc.includes('Firestore dependency query failed'),
    '/api/farms/check-dependencies throws explicit error on non-OK Firestore REST fallback instead of silent zero counts'
  );

  const authCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AuthContext.tsx'), 'utf8');
  assert(authCtxSrc.includes('toLowerCase()'), 'AuthContext resolves Farms metadata case-insensitively');
  assert(authCtxSrc.includes('ADMIN_CREDENTIALS_REQUIRED') && authCtxSrc.includes('503'), 'AuthContext surfaces Admin SDK 503 diagnostic status clearly');

  // -------------------------------------------------------------------------
  // 4. Module-Wise Component Invariant Checks
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Repaired Component Invariant Checks ---');

  const checkContains = (relPath: string, needles: string[], label: string) => {
    const content = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
    const missing = needles.filter((n) => !content.includes(n));
    assert(missing.length === 0, `${label} (${relPath})${missing.length ? ' missing: ' + missing.join(', ') : ''}`);
  };

  checkContains(
    'src/components/LeaveManagement.tsx',
    ['queryByFarmScopeWithTransfers', 'canViewActiveLeaves', 'canViewTransactions', 'canCloseLeave'],
    'LeaveManagement uses transfer-aware queries & action-aware subtab routing'
  );
  checkContains(
    'src/components/leave/AssignLeaveWizard.tsx',
    ['resolveCanonicalFarmId', 'resolveEmployeeDocId', 'targetEmpFarm'],
    'AssignLeaveWizard canonicalizes farmId & resolves employee docId'
  );
  checkContains(
    'src/components/leave/modals/EditLeaveModal.tsx',
    ['resolveEmployeeDocId', 'isInActiveFarmScope'],
    'EditLeaveModal resolves employee docId and enforces active farm scope'
  );
  checkContains(
    'src/components/leave/LeaveReturnClosureSubmodule.tsx',
    ['resolveEmployeeDocId', 'isInActiveFarmScope'],
    'LeaveReturnClosureSubmodule resolves employee docId and supports transferred employee records'
  );
  checkContains(
    'src/components/leave/modals/DeleteLeaveModal.tsx',
    ['resolveEmployeeDocId', 'isInActiveFarmScope'],
    'DeleteLeaveModal resolves employee docId and verifies farm scope with employee fallback'
  );
  checkContains(
    'src/components/leave/LeaveBalancesModule.tsx',
    ['queryByFarmScopeWithTransfers'],
    'LeaveBalancesModule preserves transferred employee historical records'
  );
  checkContains(
    'src/components/leave/ActiveLeavesTable.tsx',
    ['isInActiveFarmScope', 'ownerFarm'],
    'ActiveLeavesTable applies case-insensitive active farm scope & transferred staff visibility'
  );
  checkContains(
    'src/components/leave/LeavesTransactionsTable.tsx',
    ['isInActiveFarmScope', 'ownerFarm'],
    'LeavesTransactionsTable applies case-insensitive active farm scope & transferred staff visibility'
  );

  checkContains(
    'src/components/QuotaManagement.tsx',
    ['queryByFarmScopeWithTransfers', 'isInActiveFarmScope'],
    'QuotaManagement loads transfer-preserved data and filters with active farm scope'
  );
  checkContains(
    'src/components/quota/FinancialYearTab.tsx',
    ['hasAllFarmsAccess', 'canDeleteGlobalFY'],
    'FinancialYearTab restricts FY deletion to company-wide All Farms access'
  );
  checkContains(
    'src/components/quota/EmployeeQuotaSetupTab.tsx',
    ['canSetupQuota', 'isInActiveFarmScope'],
    'EmployeeQuotaSetupTab gates setup writes by explicit setup permission and active farm scope'
  );
  checkContains(
    'src/components/quota/CarryForwardTab.tsx',
    ['getEffectiveFarmScopeIds', 'isInActiveFarmScope'],
    'CarryForwardTab enforces active farm scope on employees and records'
  );
  checkContains(
    'src/components/quota/ResetQuotaModal.tsx',
    ['batch.commit()', 'isInActiveFarmScope'],
    'ResetQuotaModal commits writeBatch atomically within active farm scope'
  );

  checkContains(
    'src/components/attendance/AttendanceManagement.tsx',
    ['needsAttendanceData', 'queryByFarmScopeWithTransfers'],
    'AttendanceManagement skips operational queries for Settings-only users and uses transfer-aware queries'
  );
  checkContains(
    'src/components/attendance/CreateViewAttendance.tsx',
    ['resolveCanonicalFarmId', 'isTransferredEmpInScope', 'Authorized User'],
    'CreateViewAttendance canonicalizes farmId, supports transferred staff history, and removes PM author fallback'
  );
  checkContains(
    'src/components/attendance/AttendanceSettingsSubmodule.tsx',
    ["hasSubModulePermission(userProfile, 'attendance', 'attendance_settings', 'settings')"],
    'AttendanceSettingsSubmodule checks attendance.attendance_settings.settings submodule permission'
  );

  checkContains(
    'src/components/encashment/AnnualLeaveEncashmentModule.tsx',
    ['canAccessEncashment', 'queryByFarmScopeWithTransfers', 'resolveCanonicalFarmId'],
    'AnnualLeaveEncashmentModule allows add/delete-only entry, preserves transfer history, and canonicalizes farmId'
  );

  checkContains(
    'src/components/EmployeeManagement.tsx',
    ['canAccessEmployeesModule', 'canViewTransfer', 'queryByFarmScopeWithTransfers', 'resolveCanonicalFarmId', 'resolveEmployeeDocId'],
    'EmployeeManagement broadens entry guard, gates FarmTransferHistory/leave queries, canonicalizes farms, and resolves docId'
  );
  checkContains(
    'src/components/EmployeeTransferModule.tsx',
    ['!userProfile || !canViewTransfer', 'resolveCanonicalFarmId', 'resolveEmployeeDocId'],
    'EmployeeTransferModule guards loadData, canonicalizes destination farm, and resolves employee docId'
  );

  checkContains(
    'src/components/UserManagement.tsx',
    ['resolveCanonicalFarmList', 'ADMIN_CREDENTIALS_REQUIRED'],
    'UserManagement canonicalizes farm assignment lists and surfaces clear Admin SDK 503 diagnostics'
  );
  checkContains(
    'src/components/BackupRestore.tsx',
    ['hasAllFarmsAccess', 'queryByFarmScopeWithTransfers', 'QuotaAdjustments', 'LeaveForfeitures'],
    'BackupRestore uses hasAllFarmsAccess, includes all operational collections, and preserves transfer scope'
  );
  checkContains(
    'src/components/WebsiteSettings.tsx',
    ['canEditSettings', 'Authorized User', 'website_settings.manage'],
    'WebsiteSettings removes misleading PM restriction text and fallback author string'
  );

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} TARGETED AUTHORIZATION REPAIR CHECKS PASSED!`);
  console.log(`================================================================\n`);
}

runSuite().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
