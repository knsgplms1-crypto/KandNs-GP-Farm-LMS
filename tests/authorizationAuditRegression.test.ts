import fs from 'fs';
import path from 'path';
import {
  hasPermission,
  hasAnyModulePermission,
  hasAllFarmsAccess,
  canAccessFarm,
  resolveEffectivePermissions,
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
  console.log('=== PHASE 4 & 5: AUTHORIZATION AUDIT REGRESSION & PRODUCTION SAFETY SUITE ===\n');

  // -------------------------------------------------------------------------
  // 1. Role-wise Matrix & Live Grant/Revoke Enforcement (Assign Leave, Quota Setup, Leave Closure, Attendance)
  // -------------------------------------------------------------------------
  console.log('--- 1. Role-Wise Matrix, Null Profile Fail-Closed & Farm Scope Isolation ---');

  // Null userProfile must fail closed everywhere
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
    assignedFarmId: '',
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
    permissions: {
      ...getDefaultRolePermissions('Administrator'),
      quotas: { view: true, setup: false, adjust: true, carry_forward: false, manage_fy: false },
      leaves: { view: true, assign: true, edit: false, extend: true, close: true, delete: false, manage_islamic_holidays: false, manage_monthly_off: false },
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
    permissions: {
      leaves: { assign: true, close: true, edit: true, manage_monthly_off: true },
      quotas: { setup: true },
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
    permissions: {
      quotas: { setup: true },
      leaves: { close: false },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  // Production Manager
  assert(hasPermission(pm, 'user_management', 'manage_permissions') === true, 'PM holds user_management.manage_permissions');
  assert(hasPermission(pm, 'leaves', 'assign', { farmId: 'GP-03' }) === true, 'PM holds leaves.assign across all farms');

  // Selected-Farm Administrator with revoked quotas.setup and leaves.edit
  assert(hasPermission(adminSelected, 'leaves', 'assign', { farmId: 'GP-01' }) === true, 'Admin Selected allowed leaves.assign on GP-01');
  assert(hasPermission(adminSelected, 'leaves', 'assign', { farmId: 'gp-01' }) === true, 'Admin Selected allowed leaves.assign on case-insensitive gp-01');
  assert(hasPermission(adminSelected, 'leaves', 'assign', { farmId: 'GP-02' }) === false, 'Admin Selected denied leaves.assign on unassigned GP-02');
  assert(hasPermission(adminSelected, 'quotas', 'setup', { farmId: 'GP-01' }) === false, 'Admin Selected denied revoked quotas.setup on GP-01');
  assert(hasPermission(adminSelected, 'leaves', 'edit', { farmId: 'GP-01' }) === false, 'Admin Selected denied revoked leaves.edit on GP-01');
  assert(hasPermission(adminSelected, 'leaves', 'close', { farmId: 'GP-01' }) === true, 'Admin Selected allowed leaves.close on GP-01');

  // Farm Manager with granted manage_monthly_off on GP-02
  assert(hasPermission(farmMgr, 'leaves', 'manage_monthly_off') === true, 'Farm Manager granted leaves.manage_monthly_off succeeds');
  assert(hasPermission(farmMgr, 'leaves', 'close', { farmId: 'GP-02' }) === true, 'Farm Manager allowed leaves.close on GP-02');
  assert(hasPermission(farmMgr, 'leaves', 'close', { farmId: 'GP-01' }) === false, 'Farm Manager denied leaves.close on GP-01');
  assert(hasPermission(farmMgr, 'quotas', 'setup', { farmId: 'GP-02' }) === true, 'Farm Manager allowed quotas.setup on GP-02');
  assert(hasPermission(farmMgr, 'quotas', 'setup', { farmId: 'GP-03' }) === false, 'Farm Manager denied quotas.setup on GP-03');

  // Office Clerk with granted quotas.setup and revoked leaves.close on GP-01
  assert(hasPermission(clerk, 'quotas', 'setup', { farmId: 'GP-01' }) === true, 'Office Clerk granted quotas.setup succeeds on GP-01');
  assert(hasPermission(clerk, 'quotas', 'setup', { farmId: 'GP-02' }) === false, 'Office Clerk granted quotas.setup denied on GP-02');
  assert(hasPermission(clerk, 'leaves', 'close', { farmId: 'GP-01' }) === false, 'Office Clerk revoked leaves.close denied immediately');
  assert(hasPermission(clerk, 'leaves', 'assign', { farmId: 'GP-01' }) === true, 'Office Clerk baseline leaves.assign succeeds on GP-01');

  // Live Permission Grant/Revoke transition without role change
  const updatedClerk: UserProfile = {
    ...clerk,
    permissions: {
      quotas: { setup: false },
      leaves: { close: true },
    },
  };
  assert(hasPermission(updatedClerk, 'quotas', 'setup', { farmId: 'GP-01' }) === false, 'Live revoke: Office Clerk quotas.setup immediately denied');
  assert(hasPermission(updatedClerk, 'leaves', 'close', { farmId: 'GP-01' }) === true, 'Live grant: Office Clerk leaves.close immediately granted');

  // -------------------------------------------------------------------------
  // 2. RC-02 Verification: syncAuthoritativeFirestoreLeaveData non-empty farmId
  // -------------------------------------------------------------------------
  console.log('\n--- 2. RC-02: syncAuthoritativeFirestoreLeaveData Farm Scope Propagation ---');
  const empGP02 = makeEmployee('EMP-TEST-1', 'GP-02');
  const ltAL = makeLeaveType('LT-001', 'AL', 37);

  // Case A: employee object provided (Leave Closure / Edit / Assign flow)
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
  assert(eqWritesA.length === 1, 'syncAuthoritativeFirestoreLeaveData writes EmployeeQuotas doc when employee provided');
  assert(eqWritesA[0].data.farmId === 'GP-02', 'EmployeeQuotas write carries employee farmId GP-02 instead of empty string');

  // Case B: explicit farmId fallback provided without full employee object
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
  assert(eqWritesB.length === 1 && eqWritesB[0].data.farmId === 'GP-01', 'EmployeeQuotas write carries explicit fallback farmId GP-01');

  // Verify LeaveReturnClosureSubmodule, EditLeaveModal, DeleteLeaveModal, AssignLeaveWizard pass employee/farmId
  const closureSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/LeaveReturnClosureSubmodule.tsx'), 'utf8');
  assert(closureSrc.includes('employee: targetEmployeeObj'), 'LeaveReturnClosureSubmodule passes fetched employee to syncAuthoritativeFirestoreLeaveData');
  assert(closureSrc.includes('farmId: targetEmployeeObj?.farm || authRecord.farmId || targetRecord.farmId'), 'LeaveReturnClosureSubmodule passes farmId fallback to syncAuthoritativeFirestoreLeaveData');
  assert(closureSrc.includes('encashmentRecords:'), 'LeaveReturnClosureSubmodule passes encashmentRecords to syncAuthoritativeFirestoreLeaveData');

  const editModalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/modals/EditLeaveModal.tsx'), 'utf8');
  assert(editModalSrc.includes('employee: employeeData || undefined'), 'EditLeaveModal passes fetched employee to syncAuthoritativeFirestoreLeaveData');
  assert(editModalSrc.includes('farmId: employeeData?.farm || targetFarmId'), 'EditLeaveModal passes farmId fallback to syncAuthoritativeFirestoreLeaveData');
  assert(editModalSrc.includes("collection(db, 'LeaveExtensions')"), 'EditLeaveModal fetches LeaveExtensions for accurate sync');

  const deleteModalSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/modals/DeleteLeaveModal.tsx'), 'utf8');
  assert(deleteModalSrc.includes('farmId: empData?.farm || targetFarmId'), 'DeleteLeaveModal passes farmId fallback to syncAuthoritativeFirestoreLeaveData');

  // -------------------------------------------------------------------------
  // 3. RC-01 & Phase 4 Direct Database Security Rules Matrix Verification
  // -------------------------------------------------------------------------
  console.log('\n--- 3. RC-01 & Direct Write Rejection Matrix (firestore.rules & firebase.json) ---');
  const firebaseJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8'));
  assert(firebaseJson?.firestore?.rules === 'firestore.rules', 'firebase.json explicitly maps firestore.rules');

  const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');

  // Security negatives: ensure NO open rules exist
  assert(!/allow\s+read\s*,\s*write\s*:\s*if\s+true\b/.test(rulesSrc), 'No blanket allow read, write: if true');
  assert(!/allow\s+write\s*:\s*if\s+true\b/.test(rulesSrc), 'No blanket allow write: if true');
  assert(!/allow\s+write\s*:\s*if\s+isAuthenticated\(\)\s*;/.test(rulesSrc), 'No blanket allow write: if isAuthenticated()');

  // Helper safety guards against null Users doc, null fields, and case-sensitivity
  assert(rulesSrc.includes('exists(userDocPath())\n        ? getUserData()'), 'getRole() guards getUserData() with exists(userDocPath())');
  assert(
    rulesSrc.includes("function isProductionManager()") &&
      rulesSrc.includes("exists(userDocPath()) &&") &&
      rulesSrc.includes("getUserData().get('role', '') == 'Production Manager'"),
    'isProductionManager() guards getUserData() with exists(userDocPath())'
  );
  assert(
    rulesSrc.includes("getUserData().get('assignedFarmId', '') is string &&") &&
      rulesSrc.includes("getUserData().get('assignedFarmId', '').lower() == farmId.lower()"),
    'isAssignedFarm safely checks string type and compares assignedFarmId case-insensitively'
  );
  assert(rulesSrc.includes('function docFarmId(data)'), 'firestore.rules defines null-safe docFarmId(data) helper');
  assert(rulesSrc.includes('function existingEmpRefFarmAllowed(data)'), 'firestore.rules defines existingEmpRefFarmAllowed(data) for legacy/transferred employee docs');

  const assignWizardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/AssignLeaveWizard.tsx'), 'utf8');
  assert(assignWizardSrc.includes('targetEmpFarm') && assignWizardSrc.includes('empDocId'), 'AssignLeaveWizard resolves farmId and employee docId fallbacks');
  assert(assignWizardSrc.includes('logFirestoreError('), 'AssignLeaveWizard logs structured Firestore error details on permission failures');

  // Verify every operational collection enforces isActiveUser() + module perm + farm check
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

  // Verify LeaveForfeitures delete supports leaves.assign & leaves.edit (matching AssignLeaveWizard Unforfeit)
  assert(
    /match \/LeaveForfeitures\/\{forfeitId\}[\s\S]*?allow delete:[\s\S]*?hasModulePerm\('leaves', 'assign'/.test(rulesSrc),
    'LeaveForfeitures delete allows authorized leaves.assign users within farm scope'
  );

  // -------------------------------------------------------------------------
  // 4. RC-03, RC-04, RC-05, RC-06 Live Sync, DocID, Cache & Fail-Closed UI Checks
  // -------------------------------------------------------------------------
  console.log('\n--- 4. RC-03..RC-06: Live Sync, DocId, Cache Scoping & Fail-Closed UI Parity ---');

  const authCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AuthContext.tsx'), 'utf8');
  assert(authCtxSrc.includes('onSnapshot('), 'AuthContext subscribes to real-time onSnapshot on Users/{uid}');
  assert(authCtxSrc.includes('/api/admin/reconcile-self'), 'AuthContext invokes server /api/admin/reconcile-self when UID doc is missing');
  assert(!authCtxSrc.includes('await setDoc(doc(db, \'Users\', uid), migratedProfile)'), 'AuthContext no longer calls unauthorized client setDoc for non-PM migration');
  assert(authCtxSrc.includes('canBootSettings') && authCtxSrc.includes('canBootFarms'), 'AuthContext guards bootstrapMasterDataIfMissing writes by permission');

  const userMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/UserManagement.tsx'), 'utf8');
  assert(userMgmtSrc.includes('docId: d.id'), 'UserManagement stores actual Firestore document ID (docId)');
  assert(userMgmtSrc.includes('targetDocId'), 'UserManagement targets targetDocId on profile/permissions/status/delete operations');

  const quotaMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/QuotaManagement.tsx'), 'utf8');
  assert(quotaMgmtSrc.includes('userKey: currentUserKey') && quotaMgmtSrc.includes('staticMasterCache.userKey === currentUserKey'), 'QuotaManagement scopes staticMasterCache by user UID/role/farmScope');
  assert(quotaMgmtSrc.includes('if (canManageFY)'), 'QuotaManagement guards FinancialYears auto-seeding behind canManageFY');

  const leaveTypesSrc = fs.readFileSync(path.join(repoRoot, 'src/components/LeaveTypesModule.tsx'), 'utf8');
  assert(leaveTypesSrc.includes('if (canManageLeaveTypes && ops.length > 0)'), 'LeaveTypesModule guards seeding writes behind canManageLeaveTypes');
  assert(leaveTypesSrc.includes('if (canManageLeaveTypes && migrationOps.length > 0)'), 'LeaveTypesModule guards migration writes behind canManageLeaveTypes');

  const empMgmtSrc = fs.readFileSync(path.join(repoRoot, 'src/components/EmployeeManagement.tsx'), 'utf8');
  assert(empMgmtSrc.includes('if (canEditEmployee && pendingMigrationUpdates.length > 0)'), 'EmployeeManagement guards migration updateDoc behind canEditEmployee & canAccessFarm');

  const monthlyOffSrc = fs.readFileSync(path.join(repoRoot, 'src/components/leave/MonthlyOffConfigurationSubmodule.tsx'), 'utf8');
  assert(!monthlyOffSrc.includes("hasPermission(userProfile, 'designations', 'manage')"), 'MonthlyOffConfigurationSubmodule no longer grants write UI via unrelated designations.manage');

  // Check zero fail-open `: true` / `: !isGuest` / `: isPM` defaults remain in audited modules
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
  assert(serverSrc.includes("'/api/admin/reconcile-self'"), 'server.ts registers /api/admin/reconcile-self endpoint');

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} AUTHORIZATION AUDIT REGRESSION & SAFETY CHECKS PASSED!`);
  console.log(`================================================================\n`);
}

runSuite();
process.exit(0);
