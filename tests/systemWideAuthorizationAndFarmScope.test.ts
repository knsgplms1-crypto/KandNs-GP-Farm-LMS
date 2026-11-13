import fs from 'fs';
import path from 'path';
import {
  CANONICAL_MODULE_REGISTRY,
  getDefaultRolePermissions,
  resolveEffectivePermissions,
  hasPermission,
  hasAnyModulePermission,
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
  canAccessFarm,
  filterByAccessibleFarm,
  getAccessibleFarms,
} from '../src/utils/permissionUtils';
import {
  buildFirestoreFields,
  parseFirestoreFields,
} from '../server/adminService';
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
    throw new Error(`Test assertion failed: ${testName}`);
  }
}

function makeFarm(farmId: string, farmName: string): Farm {
  return {
    farmId,
    farmName,
    farmLocation: 'Lahore',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
  };
}

function runSuite() {
  console.log('=== SYSTEM-WIDE AUTHORIZATION, FARM SCOPE & PERMISSION MATRIX TESTS ===\n');

  const allFarms: Farm[] = [
    makeFarm('GP-01', 'GP Farm 01'),
    makeFarm('GP-02', 'GP Farm 02'),
    makeFarm('GP-03', 'GP Farm 03'),
  ];

  // -------------------------------------------------------------------------
  // SCENARIO A: Administrator with All Farms
  // -------------------------------------------------------------------------
  console.log('--- SCENARIO A: Administrator with All Farms ---');
  const adminAllFarms: UserProfile = {
    userId: 'admin-all',
    uid: 'admin-all',
    fullName: 'Admin All Farms',
    email: 'admin.all@knsgp.com',
    role: 'Administrator',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(adminAllFarms) === true, 'Administrator with farmScope=ALL has All Farms access');
  assert(getUserAssignedFarmIds(adminAllFarms).length === 0, 'All-Farms Administrator normalizes assignedFarmIds to empty');
  assert(canAccessFarm(adminAllFarms, 'GP-01') === true, 'All-Farms Admin accesses GP-01');
  assert(canAccessFarm(adminAllFarms, 'GP-02') === true, 'All-Farms Admin accesses GP-02');
  assert(canAccessFarm(adminAllFarms, 'GP-03') === true, 'All-Farms Admin accesses GP-03');
  assert(canAccessFarm(adminAllFarms, 'ALL') === true, 'All-Farms Admin accesses ALL sentinel');
  assert(getAccessibleFarms(adminAllFarms, allFarms).length === 3, 'All-Farms Admin sees all 3 farms');

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    if (mod.moduleId === 'user_management') {
      for (const act of mod.availableActions) {
        assert(
          hasPermission(adminAllFarms, mod.moduleId, act.key) === false,
          `All-Farms Admin denied user_management.${act.key}`
        );
      }
    } else {
      for (const act of mod.availableActions) {
        assert(
          hasPermission(adminAllFarms, mod.moduleId, act.key) === true,
          `All-Farms Admin default enables ${mod.moduleId}.${act.key}`
        );
      }
    }
  }

  // Legacy All-Farms Admin with empty assignedFarmIds & no farmScope property
  const legacyAdminAllFarms: UserProfile = {
    ...adminAllFarms,
    farmScope: undefined,
    assignedFarmId: '',
    assignedFarmIds: [''],
  };
  assert(hasAllFarmsAccess(legacyAdminAllFarms) === true, 'Legacy Admin with empty/blank assignedFarmIds retains All Farms access');

  // -------------------------------------------------------------------------
  // SCENARIO B: Administrator with Multiple Selected Farms
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO B: Administrator with Multiple Selected Farms ---');
  const adminMultiFarm: UserProfile = {
    userId: 'admin-multi',
    uid: 'admin-multi',
    fullName: 'Admin Multi Farm',
    email: 'admin.multi@knsgp.com',
    role: 'Administrator',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(adminMultiFarm) === false, 'Multi-farm Selected Admin does NOT have All Farms access');
  assert(getUserAssignedFarmIds(adminMultiFarm).join(',') === 'GP-01,GP-02', 'Multi-farm Admin preserves both selected farms');
  assert(canAccessFarm(adminMultiFarm, 'GP-01') === true, 'Multi-farm Admin accesses GP-01');
  assert(canAccessFarm(adminMultiFarm, 'gp-02') === true, 'Multi-farm Admin accesses GP-02 case-insensitively');
  assert(canAccessFarm(adminMultiFarm, 'GP-03') === false, 'Multi-farm Admin is denied GP-03');
  assert(canAccessFarm(adminMultiFarm, 'ALL') === false, 'Multi-farm Admin is denied ALL sentinel');
  assert(
    getAccessibleFarms(adminMultiFarm, allFarms).map((f) => f.farmId).join(',') === 'GP-01,GP-02',
    'Multi-farm Admin getAccessibleFarms returns only GP-01 and GP-02'
  );
  assert(
    hasPermission(adminMultiFarm, 'employees', 'transfer', { farmId: 'GP-02' }) === true,
    'Multi-farm Admin can transfer within assigned farm GP-02'
  );
  assert(
    hasPermission(adminMultiFarm, 'employees', 'transfer', { farmId: 'GP-03' }) === false,
    'Multi-farm Admin cannot transfer in unassigned farm GP-03'
  );

  // -------------------------------------------------------------------------
  // SCENARIO C: Administrator with Only One Selected Farm (and fail-closed edge case)
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO C: Administrator with Single Selected Farm ---');
  const adminSingleFarm: UserProfile = {
    userId: 'admin-single',
    uid: 'admin-single',
    fullName: 'Admin Single Farm',
    email: 'admin.single@knsgp.com',
    role: 'Administrator',
    farmScope: 'SELECTED',
    assignedFarmId: '',
    assignedFarmIds: ['GP-02'],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(adminSingleFarm) === false, 'Single-farm Admin does NOT have All Farms access');
  assert(canAccessFarm(adminSingleFarm, 'GP-02') === true, 'Single-farm Admin accesses GP-02');
  assert(canAccessFarm(adminSingleFarm, 'GP-01') === false, 'Single-farm Admin is denied GP-01');
  assert(canAccessFarm(adminSingleFarm, 'GP-03') === false, 'Single-farm Admin is denied GP-03');

  const misconfiguredSelectedAdmin: UserProfile = {
    ...adminSingleFarm,
    farmScope: 'SELECTED',
    assignedFarmId: '',
    assignedFarmIds: [],
  };
  assert(hasAllFarmsAccess(misconfiguredSelectedAdmin) === false, 'Selected-farm Admin with empty list fails closed (no All Farms)');
  assert(canAccessFarm(misconfiguredSelectedAdmin, 'GP-01') === false, 'Selected-farm Admin with empty list cannot access GP-01');

  // -------------------------------------------------------------------------
  // SCENARIO D: Farm Manager with Assigned Permissions
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO D: Farm Manager with Assigned Permissions ---');
  const farmManager: UserProfile = {
    userId: 'fm-01',
    uid: 'fm-01',
    fullName: 'Farm Manager',
    email: 'fm01@knsgp.com',
    role: 'Farm Manager',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    permissions: {
      farms: { add: true },
      employees: { delete: false, export: false },
      attendance: { actions: { settings: true, finalize: false } } as any,
      quotas: { manage_fy: true },
      leaves: { manage_islamic_holidays: true },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(farmManager) === false, 'Farm Manager never has All Farms access');
  assert(canAccessFarm(farmManager, 'GP-01') === true, 'Farm Manager accesses GP-01');
  assert(canAccessFarm(farmManager, 'GP-02') === false, 'Farm Manager denied GP-02');
  assert(hasPermission(farmManager, 'farms', 'add') === true, 'Farm Manager granted farms.add override works');
  assert(hasPermission(farmManager, 'employees', 'delete', { farmId: 'GP-01' }) === false, 'Farm Manager revoked employees.delete override works');
  assert(hasPermission(farmManager, 'employees', 'export') === false, 'Farm Manager revoked employees.export override works');
  assert(hasPermission(farmManager, 'attendance', 'settings') === true, 'Farm Manager nested actions.settings grant works');
  assert(hasPermission(farmManager, 'attendance', 'finalize') === false, 'Farm Manager nested actions.finalize revoke works');
  assert(hasPermission(farmManager, 'quotas', 'manage_fy') === true, 'Farm Manager granted quotas.manage_fy works');
  assert(hasPermission(farmManager, 'leaves', 'manage_islamic_holidays') === true, 'Farm Manager granted manage_islamic_holidays works');

  // -------------------------------------------------------------------------
  // SCENARIO E: Office Clerk with Assigned Permissions
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO E: Office Clerk with Assigned Permissions ---');
  const officeClerk: UserProfile = {
    userId: 'oc-01',
    uid: 'oc-01',
    fullName: 'Office Clerk',
    email: 'oc01@knsgp.com',
    role: 'Office Clerk',
    assignedFarmId: '',
    assignedFarmIds: ['GP-03'],
    accountStatus: 'Active',
    permissions: {
      employees: { transfer: true },
      annual_leave_encashment: { delete: true },
      quotas: { setup: true, carry_forward: true },
      attendance: { export: false, create: false },
      user_settings: { change_login_id: true },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(officeClerk) === false, 'Office Clerk even with empty assignedFarmId cannot get All Farms access');
  assert(canAccessFarm(officeClerk, 'GP-03') === true, 'Office Clerk accesses assignedFarmIds GP-03');
  assert(canAccessFarm(officeClerk, 'GP-01') === false, 'Office Clerk denied GP-01');
  assert(hasPermission(officeClerk, 'employees', 'transfer', { farmId: 'GP-03' }) === true, 'Office Clerk granted employees.transfer works on GP-03');
  assert(hasPermission(officeClerk, 'employees', 'transfer', { farmId: 'GP-01' }) === false, 'Office Clerk granted employees.transfer denied on GP-01');
  assert(hasPermission(officeClerk, 'annual_leave_encashment', 'delete', { farmId: 'GP-03' }) === true, 'Office Clerk granted annual_leave_encashment.delete works');
  assert(hasPermission(officeClerk, 'quotas', 'setup') === true, 'Office Clerk granted quotas.setup works');
  assert(hasPermission(officeClerk, 'attendance', 'export') === false, 'Office Clerk revoked attendance.export works');
  assert(hasPermission(officeClerk, 'attendance', 'create') === false, 'Office Clerk revoked attendance.create works');
  assert(hasPermission(officeClerk, 'user_settings', 'change_login_id') === true, 'Office Clerk granted user_settings.change_login_id works');

  // -------------------------------------------------------------------------
  // SCENARIO F: Production Manager Granting & Revoking Administrator Permissions
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO F: Production Manager Grant & Revoke on Administrator ---');
  const pmUser: UserProfile = {
    userId: 'pm-01',
    uid: 'pm-01',
    fullName: 'Production Manager',
    email: 'pm@knsgp.com',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: '',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  const adminRevokedByPm: UserProfile = {
    ...adminAllFarms,
    permissions: {
      ...getDefaultRolePermissions('Administrator'),
      backup_restore: { export: false, restore: false },
      website_settings: { manage: false },
      attendance: { ...getDefaultRolePermissions('Administrator').attendance, settings: false, delete: false },
      farms: { ...getDefaultRolePermissions('Administrator').farms, delete: false },
    },
  };

  assert(hasPermission(pmUser, 'user_management', 'manage_permissions') === true, 'PM retains user_management.manage_permissions');
  assert(hasAllFarmsAccess(pmUser) === true, 'PM retains All Farms access');
  assert(hasPermission(adminRevokedByPm, 'backup_restore', 'restore') === false, 'PM revoke of Admin backup_restore.restore enforced');
  assert(hasAnyModulePermission(adminRevokedByPm, 'backup_restore') === false, 'Admin with all backup_restore actions revoked has no module access');
  assert(hasPermission(adminRevokedByPm, 'website_settings', 'manage') === false, 'PM revoke of Admin website_settings.manage enforced');
  assert(hasPermission(adminRevokedByPm, 'attendance', 'settings') === false, 'PM revoke of Admin attendance.settings enforced');
  assert(hasPermission(adminRevokedByPm, 'attendance', 'delete') === false, 'PM revoke of Admin attendance.delete enforced');
  assert(hasPermission(adminRevokedByPm, 'attendance', 'view') === true, 'Admin retains non-revoked attendance.view');

  // -------------------------------------------------------------------------
  // SCENARIO G & H: Administrator Self-Escalation Blocked & User Management Exclusive to PM
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO G & H: Self-Modification & User Management Exclusivity ---');
  const escalatedAdmin: UserProfile = {
    ...adminSingleFarm,
    permissions: {
      user_management: {
        view: true,
        create: true,
        edit: true,
        manage_permissions: true,
        reset_password: true,
        toggle_status: true,
        delete: true,
      },
    },
  };

  const resolvedAdminPerms = resolveEffectivePermissions(escalatedAdmin);
  for (const act of Object.keys(resolvedAdminPerms['user_management'])) {
    assert(
      resolvedAdminPerms['user_management'][act] === false,
      `resolveEffectivePermissions forces user_management.${act} = false for Administrator`
    );
    assert(
      hasPermission(escalatedAdmin, 'user_management', act) === false,
      `hasPermission denies user_management.${act} even if injected on Administrator`
    );
  }
  assert(hasAnyModulePermission(escalatedAdmin, 'user_management') === false, 'hasAnyModulePermission denies user_management for Administrator');
  assert(hasAnyModulePermission(farmManager, 'user_management') === false, 'hasAnyModulePermission denies user_management for Farm Manager');
  assert(hasAnyModulePermission(officeClerk, 'user_management') === false, 'hasAnyModulePermission denies user_management for Office Clerk');

  // Inactive user check
  const inactiveAdmin: UserProfile = { ...adminAllFarms, accountStatus: 'Inactive', status: 'Inactive' };
  assert(hasPermission(inactiveAdmin, 'dashboard', 'view') === false, 'Inactive Administrator is denied all permissions');

  // -------------------------------------------------------------------------
  // SCENARIO I: Cross-Farm Data Isolation Across Collections
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO I: Cross-Farm Data Isolation ---');
  const sampleRecords = [
    { id: '1', farmId: 'GP-01' },
    { id: '2', farmId: 'GP-02' },
    { id: '3', farmId: 'GP-03' },
  ];
  assert(filterByAccessibleFarm(sampleRecords, adminAllFarms, (r) => r.farmId).length === 3, 'All-Farms Admin receives all 3 farm records');
  assert(
    filterByAccessibleFarm(sampleRecords, adminMultiFarm, (r) => r.farmId).map((r) => r.id).join(',') === '1,2',
    'Multi-Farm Admin receives only GP-01 & GP-02 records'
  );
  assert(
    filterByAccessibleFarm(sampleRecords, adminSingleFarm, (r) => r.farmId).map((r) => r.id).join(',') === '2',
    'Single-Farm Admin receives only GP-02 record'
  );
  assert(
    filterByAccessibleFarm(sampleRecords, officeClerk, (r) => r.farmId).map((r) => r.id).join(',') === '3',
    'Office Clerk receives only GP-03 record'
  );

  // -------------------------------------------------------------------------
  // SCENARIO J: REST Fallback Serialization & Persistence Roundtrip + Static Security Audits
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO J: REST Serialization Roundtrip & Security Rules Verification ---');
  const roundtripInput = {
    userId: 'admin-multi',
    role: 'Administrator',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
    emptyList: [],
    permissions: {
      employees: { view: true, add: true, delete: false, transfer: true },
      attendance: { view: true, settings: false, finalize: true },
      user_management: { view: false, create: false },
    },
    numericCount: 42,
    decimalVal: 3.5,
    nullField: null,
  };

  const firestoreWire = buildFirestoreFields(roundtripInput);
  assert(Array.isArray(firestoreWire.assignedFarmIds?.arrayValue?.values), 'buildFirestoreFields serializes non-empty array as arrayValue');
  assert(Array.isArray(firestoreWire.emptyList?.arrayValue?.values), 'buildFirestoreFields serializes empty array cleanly');
  assert(Boolean(firestoreWire.permissions?.mapValue?.fields?.employees?.mapValue?.fields?.delete), 'buildFirestoreFields serializes nested permission maps cleanly');

  const roundtripOutput = parseFirestoreFields(firestoreWire);
  assert(
    Array.isArray(roundtripOutput.assignedFarmIds) &&
      roundtripOutput.assignedFarmIds.length === 2 &&
      roundtripOutput.assignedFarmIds[0] === 'GP-01' &&
      roundtripOutput.assignedFarmIds[1] === 'GP-02',
    'parseFirestoreFields restores assignedFarmIds array identically'
  );
  assert(Array.isArray(roundtripOutput.emptyList) && roundtripOutput.emptyList.length === 0, 'parseFirestoreFields restores empty array cleanly');
  assert(roundtripOutput.permissions?.employees?.view === true, 'parseFirestoreFields restores nested boolean true');
  assert(roundtripOutput.permissions?.employees?.delete === false, 'parseFirestoreFields restores nested boolean false');
  assert(roundtripOutput.permissions?.attendance?.settings === false, 'parseFirestoreFields restores attendance.settings false');
  assert(roundtripOutput.numericCount === 42, 'parseFirestoreFields restores integers cleanly');
  assert(roundtripOutput.decimalVal === 3.5, 'parseFirestoreFields restores floats cleanly');
  assert(roundtripOutput.nullField === null, 'parseFirestoreFields restores nulls cleanly');

  // Verify critical security fixes remain intact on disk
  const repoRoot = process.cwd();
  const createViewSrc = fs.readFileSync(path.join(repoRoot, 'src/components/attendance/CreateViewAttendance.tsx'), 'utf8');
  assert(!createViewSrc.includes('const canEditFormula = true'), 'CreateViewAttendance no longer hardcodes canEditFormula = true');

  const encashSrc = fs.readFileSync(path.join(repoRoot, 'src/components/encashment/AnnualLeaveEncashmentModule.tsx'), 'utf8');
  assert(!encashSrc.includes("userProfile?.role !== 'Office Clerk'"), 'AnnualLeaveEncashmentModule no longer hardcodes Office Clerk delete block');

  const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
  assert(rulesSrc.includes('function hasAllFarmsAccess()'), 'firestore.rules defines hasAllFarmsAccess()');
  assert(rulesSrc.includes('function hasModulePerm(mod, act, defaultVal)'), 'firestore.rules defines hasModulePerm()');
  assert(
    rulesSrc.includes("hasOnly(['lastLogin', 'lastUpdated', 'lastPasswordChange'])"),
    'firestore.rules restricts non-PM self-updates on Users to timestamp fields only'
  );
  assert(
    !rulesSrc.includes("getUserData().get('assignedFarmId', '') == ''"),
    'firestore.rules no longer has empty assignedFarmId All-Farms bypass vulnerability'
  );
  assert(
    !rulesSrc.includes('match /LeaveEncashments/{encashmentId} {\n      allow read, write: if isAuthenticated();'),
    'firestore.rules no longer leaves LeaveEncashments wide open to any authenticated write'
  );
  assert(
    rulesSrc.includes("affectedKeys().hasOnly(['dutyStatus', 'employeeStatus', 'lastUpdated'])"),
    'firestore.rules allows dutyStatus updates alongside leave workflow permissions'
  );
  assert(
    /match \/EmployeeQuotas\/\{quotaId\}[\s\S]*?allow create:[\s\S]*?hasModulePerm\('leaves', 'assign'/.test(rulesSrc),
    'firestore.rules allows EmployeeQuotas creation during leave assignment'
  );
  assert(
    rulesSrc.includes('exists(userDocPath())\n        ? getUserData()'),
    'firestore.rules guards getRole() with exists(userDocPath()) before reading Users/{uid}'
  );

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} SYSTEM-WIDE AUTHORIZATION & FARM SCOPE TESTS PASSED!`);
  console.log(`================================================================\n`);
}

runSuite();
