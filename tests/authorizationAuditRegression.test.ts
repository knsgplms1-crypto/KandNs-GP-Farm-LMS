import fs from 'fs';
import path from 'path';
import {
  hasPermission,
  hasSubModulePermission,
  canAccessFarm,
  sanitizePermissionsForPersistence,
  getDefaultRolePermissions,
} from '../src/utils/permissionUtils';
import { syncAuthoritativeFirestoreLeaveData } from '../src/utils/leaveCalculations';
import { Employee, LeaveType, UserProfile } from '../src/types';
import { db } from '../src/firebase';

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

function makeLeaveType(id: string, name: string, maxQuota: number): LeaveType {
  return {
    leaveTypeId: id,
    leaveTypeName: name,
    leaveCode: name,
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: maxQuota,
    maxAllowedPerRequest: maxQuota,
    allowCarryForward: name === 'AL',
    maximumCarryForward: name === 'AL' ? 10 : 0,
    minimumServiceDays: name === 'AL' ? 365 : 1,
    status: 'Active',
    displayOrder: 1,
    createdDate: '2026-01-01T00:00:00.000Z',
  };
}

function makeEmployee(id: string, farm: string): Employee {
  return {
    employeeId: id,
    employeeName: `Test Emp ${id}`,
    designation: 'Farm Worker',
    farm,
    joiningDate: '2020-01-01',
    payrollStatus: 'Permanent',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    dutyStatus: 'Present on Duty',
    createdDate: '2020-01-01T00:00:00.000Z',
  };
}

function createMockWriteBatch() {
  const writes: Array<{ path: string; data: any }> = [];
  const batch: any = {
    set(docRef: any, data: any) {
      writes.push({ path: docRef.path || String(docRef), data });
      return batch;
    },
    update(docRef: any, data: any) {
      writes.push({ path: docRef.path || String(docRef), data });
      return batch;
    },
    delete(docRef: any) {
      writes.push({ path: docRef.path || String(docRef), data: { __deleted: true } });
      return batch;
    },
  };
  return { batch, writes };
}

function runSuite() {
  const repoRoot = process.cwd();
  console.log('=== AUTHORIZATION AUDIT REGRESSION & PRODUCTION SAFETY SUITE (v2) ===\n');

  // -------------------------------------------------------------------------
  // 1. Role-wise Matrix & Live Grant/Revoke Enforcement (Default Deny + Submodule Scope)
  // -------------------------------------------------------------------------
  console.log('--- 1. Role-Wise Matrix, Null Profile Fail-Closed & Submodule Isolation ---');

  assert(hasPermission(null, 'leaves', 'assign') === false, 'Fail-closed: null user denied leaves.assign');
  assert(hasPermission(null, 'leaves', 'close') === false, 'Fail-closed: null user denied leaves.close');
  assert(hasPermission(null, 'leaves', 'edit') === false, 'Fail-closed: null user denied leaves.edit');
  assert(hasPermission(null, 'leaves', 'delete') === false, 'Fail-closed: null user denied leaves.delete');
  assert(hasPermission(null, 'quotas', 'setup') === false, 'Fail-closed: null user denied quotas.setup');
  assert(hasPermission(null, 'quotas', 'carry_forward') === false, 'Fail-closed: null user denied quotas.carry_forward');
  assert(hasPermission(null, 'quotas', 'manage_fy') === false, 'Fail-closed: null user denied quotas.manage_fy');
  assert(canAccessFarm(null, 'GP-01') === false, 'Fail-closed: null user denied GP-01 access');

  const pm: UserProfile = {
    userId: 'pm-test',
    uid: 'pm-test',
    fullName: 'Test PM',
    email: 'pm.test@knsgp.com',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  const adminSelected: UserProfile = {
    userId: 'admin-sel-test',
    uid: 'admin-sel-test',
    fullName: 'Test Admin Selected',
    email: 'admin.sel@knsgp.com',
    role: 'Administrator',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      quotas: {
        actions: { view: true, setup: false, adjust: true, carry_forward: false, manage_fy: false },
        subModules: {
          quota_dashboard: { view: true },
          employee_quota_setup: { view: true, setup: false, adjust: true },
          carry_forward: { view: false, carry_forward: false },
          financial_years: { view: false, manage_fy: false },
        },
      },
      leaves: {
        actions: { view: true, assign: true, edit: false, extend: true, close: true, delete: false, manage_islamic_holidays: false, manage_monthly_off: false },
        subModules: {
          duty_status: { view: true },
          assign_leave: { assign: true },
          leave_balances: { view: true },
          active_leaves: { view: true, edit: false, extend: true, close: true, delete: false },
          leave_transactions: { view: true, close: true, delete: false },
          leave_closure: { close: true },
          islamic_holidays: { manage_islamic_holidays: false },
          monthly_off_config: { manage_monthly_off: false },
        },
      },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  const farmMgr: UserProfile = {
    userId: 'fm-test',
    uid: 'fm-test',
    fullName: 'Test FM',
    email: 'fm.test@knsgp.com',
    role: 'Farm Manager',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-02',
    assignedFarmIds: ['GP-02'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      leaves: {
        actions: { assign: true, close: true, edit: true, manage_monthly_off: true },
        subModules: {
          duty_status: { view: false },
          assign_leave: { assign: true },
          leave_balances: { view: false },
          active_leaves: { view: false, edit: true, extend: false, close: true, delete: false },
          leave_transactions: { view: false, close: true, delete: false },
          leave_closure: { close: true },
          islamic_holidays: { manage_islamic_holidays: false },
          monthly_off_config: { manage_monthly_off: true },
        },
      },
      quotas: {
        actions: { setup: true },
        subModules: {
          quota_dashboard: { view: false },
          employee_quota_setup: { view: false, setup: true, adjust: false },
          carry_forward: { view: false, carry_forward: false },
          financial_years: { view: false, manage_fy: false },
        },
      },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  const clerk: UserProfile = {
    userId: 'oc-test',
    uid: 'oc-test',
    fullName: 'Test OC',
    email: 'oc.test@knsgp.com',
    role: 'Office Clerk',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      quotas: {
        actions: { setup: true },
        subModules: {
          quota_dashboard: { view: false },
          employee_quota_setup: { view: true, setup: true, adjust: false },
          carry_forward: { view: false, carry_forward: false },
          financial_years: { view: false, manage_fy: false },
        },
      },
      leaves: {
        actions: { assign: true, close: false },
        subModules: {
          duty_status: { view: false },
          assign_leave: { assign: true },
          leave_balances: { view: false },
          active_leaves: { view: false, edit: false, extend: false, close: false, delete: false },
          leave_transactions: { view: false, close: false, delete: false },
          leave_closure: { close: false },
          islamic_holidays: { manage_islamic_holidays: false },
          monthly_off_config: { manage_monthly_off: false },
        },
      },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  // Production Manager
  assert(hasPermission(pm, 'user_management', 'manage_permissions') === true, 'PM holds user_management.manage_permissions');
  assert(hasSubModulePermission(pm, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-03' }) === true, 'PM holds leaves.assign across all farms');

  // Selected-Farm Administrator
  assert(hasSubModulePermission(adminSelected, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-01' }) === true, 'Admin Selected allowed leaves.assign on GP-01');
  assert(hasSubModulePermission(adminSelected, 'leaves', 'assign_leave', 'assign', { farmId: 'gp-01' }) === true, 'Admin Selected allowed leaves.assign on case-insensitive gp-01');
  assert(hasSubModulePermission(adminSelected, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-02' }) === false, 'Admin Selected denied leaves.assign on unassigned GP-02');
  assert(hasSubModulePermission(adminSelected, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-01' }) === false, 'Admin Selected denied revoked quotas.setup');
  assert(hasSubModulePermission(adminSelected, 'leaves', 'active_leaves', 'edit', { farmId: 'GP-01' }) === false, 'Admin Selected denied revoked leaves.edit');
  assert(hasSubModulePermission(adminSelected, 'leaves', 'leave_closure', 'close', { farmId: 'GP-01' }) === true, 'Admin Selected allowed leaves.close on GP-01');

  // Farm Manager
  assert(hasSubModulePermission(farmMgr, 'leaves', 'monthly_off_config', 'manage_monthly_off') === true, 'FM granted monthly_off_config works');
  assert(hasSubModulePermission(farmMgr, 'leaves', 'leave_closure', 'close', { farmId: 'GP-02' }) === true, 'FM allowed leave_closure on GP-02');
  assert(hasSubModulePermission(farmMgr, 'leaves', 'leave_closure', 'close', { farmId: 'GP-01' }) === false, 'FM denied leave_closure on GP-01');
  assert(hasSubModulePermission(farmMgr, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-02' }) === true, 'FM allowed quotas.setup on GP-02');
  assert(hasSubModulePermission(farmMgr, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-03' }) === false, 'FM denied quotas.setup on GP-03');

  // Office Clerk
  assert(hasSubModulePermission(clerk, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-01' }) === true, 'Clerk granted quotas.setup works on GP-01');
  assert(hasSubModulePermission(clerk, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-02' }) === false, 'Clerk quotas.setup denied on GP-02');
  assert(hasSubModulePermission(clerk, 'leaves', 'leave_closure', 'close', { farmId: 'GP-01' }) === false, 'Clerk revoked leaves.close denied');
  assert(hasSubModulePermission(clerk, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-01' }) === true, 'Clerk explicitly granted leaves.assign works on GP-01');

  // Live Permission Grant/Revoke transition without role change
  const updatedClerk: UserProfile = {
    ...clerk,
    permissions: sanitizePermissionsForPersistence(
      {
        quotas: { subModules: { employee_quota_setup: { view: true, setup: false, adjust: false } } },
        leaves: { subModules: { leave_closure: { close: true } } },
      },
      'Office Clerk'
    ),
  };
  assert(hasSubModulePermission(updatedClerk, 'quotas', 'employee_quota_setup', 'setup', { farmId: 'GP-01' }) === false, 'Live revoke: Clerk quotas.setup immediately denied');
  assert(hasSubModulePermission(updatedClerk, 'leaves', 'leave_closure', 'close', { farmId: 'GP-01' }) === true, 'Live grant: Clerk leaves.close immediately granted');

  // Ensure default PM baseline resolves all true
  assert(getDefaultRolePermissions('Production Manager').employees.view === true, 'PM default matrix enabled');

  // -------------------------------------------------------------------------
  // 2. RC-02 Verification: syncAuthoritativeFirestoreLeaveData non-empty farmId
  // -------------------------------------------------------------------------
  console.log('\n--- 2. RC-02: syncAuthoritativeFirestoreLeaveData Farm Scope Propagation ---');
  const empGP02 = makeEmployee('EMP-TEST-1', 'GP-02');
  const ltAL = makeLeaveType('LT-001', 'AL', 37);

  const { batch: batchA, writes: writesA } = createMockWriteBatch();
  syncAuthoritativeFirestoreLeaveData({
    batch: batchA,
    db,
    employeeId: 'EMP-TEST-1',
    employee: empGP02,
    financialYearId: 'FY-2026-27',
    leaveRecords: [],
    extensions: [],
    closures: [],
    leaveTypes: [ltAL],
    holidayEvents: [],
    quotas: [],
    userName: 'Test Admin',
  });
  const eqWritesA = writesA.filter((w) => w.path.startsWith('EmployeeQuotas/'));
  assert(eqWritesA.length === 1 && eqWritesA[0].data.farmId === 'GP-02', 'EmployeeQuotas write carries employee farmId GP-02');

  const { batch: batchB, writes: writesB } = createMockWriteBatch();
  syncAuthoritativeFirestoreLeaveData({
    batch: batchB,
    db,
    employeeId: 'EMP-TEST-2',
    farmId: 'GP-01',
    financialYearId: 'FY-2026-27',
    leaveRecords: [],
    extensions: [],
    closures: [],
    leaveTypes: [ltAL],
    holidayEvents: [],
    quotas: [],
    userName: 'Test Clerk',
  });
  const eqWritesB = writesB.filter((w) => w.path.startsWith('EmployeeQuotas/'));
  assert(eqWritesB.length === 1 && eqWritesB[0].data.farmId === 'GP-01', 'EmployeeQuotas write carries fallback farmId GP-01');

  const closureSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/LeaveReturnClosureSubmodule.tsx'), 'utf8');
  assert(closureSrc.includes('employee: targetEmployeeObj'), 'LeaveReturnClosureSubmodule passes fetched employee to syncAuthoritativeFirestoreLeaveData');
  assert(closureSrc.includes('farmId: targetEmployeeObj?.farm || authRecord.farmId || targetRecord.farmId'), 'LeaveReturnClosureSubmodule passes farmId fallback');
  assert(closureSrc.includes('encashmentRecords:'), 'LeaveReturnClosureSubmodule passes encashmentRecords');

  const editModalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/modals/EditLeaveModal.tsx'), 'utf8');
  assert(editModalSrc.includes('employee: employeeData || undefined'), 'EditLeaveModal passes fetched employee');
  assert(editModalSrc.includes('farmId: employeeData?.farm || targetFarmId'), 'EditLeaveModal passes farmId fallback');
  assert(editModalSrc.includes("collection(db, 'LeaveExtensions')"), 'EditLeaveModal fetches LeaveExtensions');

  const deleteModalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/modals/DeleteLeaveModal.tsx'), 'utf8');
  assert(deleteModalSrc.includes('farmId: empData?.farm || targetFarmId'), 'DeleteLeaveModal passes farmId fallback');

  // -------------------------------------------------------------------------
  // 3. Direct Database Security Rules Matrix Verification (Strict Default Deny v2)
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Hardened Firestore Security Rules Verification ---');
  const firebaseJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8'));
  assert(firebaseJson?.firestore?.rules === 'firestore.rules', 'firebase.json explicitly maps firestore.rules');

  const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
  assert(!/allow\s+read\s*,\s*write\s*:\s*if\s+true\b/.test(rulesSrc), 'No blanket allow read, write: if true');
  assert(!/allow\s+write\s*:\s*if\s+true\b/.test(rulesSrc), 'No blanket allow write: if true');
  assert(!/allow\s+write\s*:\s*if\s+isAuthenticated\(\)\s*;/.test(rulesSrc), 'No blanket allow write: if isAuthenticated()');
  assert(!rulesSrc.includes('function roleDefault'), 'No roleDefault permissive fallback in firestore.rules');
  const operationalSection = rulesSrc.slice(rulesSrc.indexOf('match /Employees/{employeeDocId}'));
  assert(!/allow\s+read\s*:\s*if\s+isActiveUser\(\)\s*;/.test(operationalSection), 'No blanket allow read: if isActiveUser() across operational collections in firestore.rules');

  assert(
    rulesSrc.includes('function isProductionManager()') &&
      rulesSrc.includes('exists(userDocPath()) &&') &&
      rulesSrc.includes("getUserData().get('role', '') == 'Production Manager'"),
    'isProductionManager() guards getUserData() with exists(userDocPath())'
  );
  assert(
    rulesSrc.includes("getUserData().get('assignedFarmId', '') is string &&") &&
      rulesSrc.includes("getUserData().get('assignedFarmId', '').lower() == farmId.lower()"),
    'isAssignedFarm safely checks string type and compares assignedFarmId case-insensitively'
  );
  assert(rulesSrc.includes('function docFarmId(data)'), 'firestore.rules defines null-safe docFarmId(data)');
  assert(rulesSrc.includes('function existingEmpRefFarmAllowed(data)'), 'firestore.rules defines existingEmpRefFarmAllowed(data)');
  assert(rulesSrc.includes('function hasSubModulePerm(mod, sub, act)'), 'firestore.rules defines hasSubModulePerm(mod, sub, act)');

  const assignWizardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/AssignLeaveWizard.tsx'), 'utf8');
  assert(assignWizardSrc.includes('targetEmpFarm') && assignWizardSrc.includes('empDocId'), 'AssignLeaveWizard resolves farmId and employee docId fallbacks');
  assert(assignWizardSrc.includes('logFirestoreError('), 'AssignLeaveWizard logs structured Firestore error details');

  const requiredProtectedCollections = [
    'Employees',
    'LeaveBalances',
    'LeaveRecords',
    'LeaveExtensions',
    'LeaveClosures',
    'FarmTransferHistory',
    'LeaveForfeitures',
    'LeaveEncashments',
    'EmployeeQuotas',
    'EmployeeQuotaSetups',
    'EmployeeQuotaSetup',
    'QuotaAdjustments',
    'CarryForwardRecords',
    'AttendanceRecords',
  ];
  for (const colName of requiredProtectedCollections) {
    const regex = new RegExp(`match \\/${colName}\\/\\{[^}]+\\}[\\s\\S]*?isActiveUser\\(\\)`);
    assert(regex.test(rulesSrc), `Collection ${colName} enforces isActiveUser()`);
  }

  assert(
    /match \/LeaveForfeitures\/\{forfeitId\}[\s\S]*?allow delete:[\s\S]*?hasSubModulePerm\('leaves', 'assign_leave', 'assign'\)/.test(rulesSrc),
    'LeaveForfeitures delete allows authorized leaves.assign_leave.assign users within farm scope'
  );

  // -------------------------------------------------------------------------
  // 4. Live Sync, DocID, Cache Scoping, Unscoped-Scan Removal & Fail-Closed UI Checks
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Live Sync, DocId, Active-Farm Cache Scoping & Fail-Closed UI Parity ---');

  const authCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AuthContext.tsx'), 'utf8');
  assert(authCtxSrc.includes('onSnapshot('), 'AuthContext subscribes to real-time onSnapshot on Users/{uid}');
  assert(authCtxSrc.includes('/api/admin/reconcile-self'), 'AuthContext invokes server /api/admin/reconcile-self');
  assert(!authCtxSrc.includes("await setDoc(doc(db, 'Users', uid), migratedProfile)"), 'AuthContext never executes unauthorized client setDoc for non-PM migration');
  assert(authCtxSrc.includes('canBootSettings') && authCtxSrc.includes('canBootFarms'), 'AuthContext guards bootstrap writes by permission');
  assert(authCtxSrc.includes('selectedFarmId') && authCtxSrc.includes('farmContextVersion'), 'AuthContext exposes active farm switcher state');

  const userMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/UserManagement.tsx'), 'utf8');
  assert(userMgmtSrc.includes('docId: d.id'), 'UserManagement stores actual Firestore document ID');
  assert(userMgmtSrc.includes('targetDocId'), 'UserManagement targets targetDocId on user updates/deletes');

  const quotaMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/QuotaManagement.tsx'), 'utf8');
  assert(quotaMgmtSrc.includes('userKey: currentUserKey') && quotaMgmtSrc.includes('staticMasterCache.userKey === currentUserKey'), 'QuotaManagement scopes cache by user & selectedFarmId');
  assert(quotaMgmtSrc.includes('if (canManageFY)'), 'QuotaManagement guards FinancialYears auto-seeding behind canManageFY');

  const leaveTypesSrc = fs.readFileSync(path.join(repoRoot, 'src/components/LeaveTypesModule.tsx'), 'utf8');
  assert(leaveTypesSrc.includes('if (canManageLeaveTypes && ops.length > 0)'), 'LeaveTypesModule guards seeding writes');
  assert(leaveTypesSrc.includes('if (canManageLeaveTypes && migrationOps.length > 0)'), 'LeaveTypesModule guards migration writes');

  const empMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/EmployeeManagement.tsx'), 'utf8');
  assert(
    empMgmtSrc.includes('if (canEditEmployee && pendingMigrationUpdates.length > 0)') &&
      empMgmtSrc.includes('isInActiveFarmScope(userProfile, selectedFarmId, m.farm)'),
    'EmployeeManagement guards migration updateDoc behind canEditEmployee & isInActiveFarmScope'
  );

  const monthlyOffSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/MonthlyOffConfigurationSubmodule.tsx'), 'utf8');
  assert(!monthlyOffSrc.includes("hasPermission(userProfile, 'designations', 'manage')"), 'MonthlyOffConfigurationSubmodule does not grant write via designations.manage');

  const loginSrc = fs.readFileSync(path.join(repoRoot, 'src/components/LoginPage.tsx'), 'utf8');
  assert(!loginSrc.includes('getDocs(usersRef)'), 'LoginPage no longer performs unscoped getDocs(usersRef) scan on Users collection');

  const failOpenChecks = [
    { file: 'src/components/leave/AssignLeaveWizard.tsx', forbidden: ': true;' },
    { file: 'src/components/leave/LeaveReturnClosureSubmodule.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/leave/modals/EditLeaveModal.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/leave/modals/DeleteLeaveModal.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/leave/ActiveLeavesTable.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/leave/LeavesTransactionsTable.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/quota/CarryForwardTab.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/quota/EmployeeQuotaSetupTab.tsx', forbidden: ': !isGuest;' },
    { file: 'src/components/quota/FinancialYearTab.tsx', forbidden: ': isPM;' },
  ];
  for (const chk of failOpenChecks) {
    const content = fs.readFileSync(path.join(repoRoot, chk.file), 'utf8');
    assert(!content.includes(chk.forbidden), `Fail-closed check: ${chk.file} contains no "${chk.forbidden}" fallback`);
  }

  const serverSrc = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
  assert(serverSrc.includes("'/api/admin/reconcile-self'"), 'server.ts registers /api/admin/reconcile-self');
  assert(serverSrc.includes('sanitizePermissionsForPersistence') || fs.readFileSync(path.join(repoRoot, 'server/adminService.ts'), 'utf8').includes('permissionVersion'), 'Backend enforces permissionVersion & strict permission sanitization');

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} AUTHORIZATION AUDIT REGRESSION & SAFETY CHECKS PASSED!`);
  console.log(`================================================================\n`);
}

runSuite();
process.exit(0);
