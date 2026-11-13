import {
  getDefaultRolePermissions,
  resolveEffectivePermissions,
  hasPermission,
  canAccessFarm,
  CANONICAL_MODULE_REGISTRY,
} from '../src/utils/permissionUtils';
import { UserProfile, SystemRole } from '../src/types';

function runTestSuite() {
  console.log('=== RUNNING ADMINISTRATOR ROLE & PERMISSION MATRIX TEST SUITE ===\n');

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, testName: string) {
    total++;
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✕ FAILED: ${testName}`);
      throw new Error(`Test assertion failed: ${testName}`);
    }
  }

  // --- SCENARIO A: ADMINISTRATOR ROLE & DEFAULT PERMISSIONS & ALL FARMS DEFAULT ---
  console.log('--- SCENARIO A: Administrator Role Implementation & Default Access ---');
  const defaultAdminPerms = getDefaultRolePermissions('Administrator');
  assert(Boolean(defaultAdminPerms['employees']?.['view']), 'Administrator default has employees.view = true');
  assert(Boolean(defaultAdminPerms['employees']?.['transfer']), 'Administrator default has employees.transfer = true');
  assert(Boolean(defaultAdminPerms['leaves']?.['assign']), 'Administrator default has leaves.assign = true');
  assert(Boolean(defaultAdminPerms['attendance']?.['finalize']), 'Administrator default has attendance.finalize = true');
  assert(defaultAdminPerms['user_management']?.['view'] === false, 'Administrator default has user_management.view = false');

  const defaultAdminUser: UserProfile = {
    userId: 'admin-001',
    fullName: 'System Administrator',
    email: 'admin@knsgp.com',
    role: 'Administrator',
    assignedFarmId: '',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  assert(canAccessFarm(defaultAdminUser, 'ALL') === true, 'Default Administrator has company-wide All Farms access');
  assert(canAccessFarm(defaultAdminUser, 'GP-01') === true, 'Default Administrator can access GP-01');
  assert(canAccessFarm(defaultAdminUser, 'GP-02') === true, 'Default Administrator can access GP-02');
  assert(hasPermission(defaultAdminUser, 'employees', 'transfer', { farmId: 'GP-01' }) === true, 'Default Administrator can perform Farm Transfer on GP-01');
  assert(hasPermission(defaultAdminUser, 'user_management', 'view') === false, 'Administrator cannot access User Management module');

  // --- SCENARIO B: ADMINISTRATOR PERMISSION MODIFICATION BY PRODUCTION MANAGER ---
  console.log('\n--- SCENARIO B: Administrator Permission Modification ---');
  const restrictedAdminUser: UserProfile = {
    ...defaultAdminUser,
    permissions: {
      employees: { delete: false, transfer: false },
    },
  };

  assert(hasPermission(restrictedAdminUser, 'employees', 'view') === true, 'Restricted Administrator retains non-revoked permission (employees.view)');
  assert(hasPermission(restrictedAdminUser, 'employees', 'delete') === false, 'PM revoked permission (employees.delete) is strictly enforced as false');
  assert(hasPermission(restrictedAdminUser, 'employees', 'transfer') === false, 'PM revoked permission (employees.transfer) is strictly enforced as false');

  // Restoration
  const restoredAdminUser: UserProfile = {
    ...defaultAdminUser,
    permissions: {
      employees: { delete: true, transfer: true },
    },
  };
  assert(hasPermission(restoredAdminUser, 'employees', 'delete') === true, 'Restored permission (employees.delete) becomes immediately available');
  assert(hasPermission(restoredAdminUser, 'employees', 'transfer') === true, 'Restored permission (employees.transfer) becomes immediately available');

  // --- SCENARIO C: ADMINISTRATOR FARM SCOPE RESTRICTIONS ---
  console.log('\n--- SCENARIO C: Administrator Farm Scope Restrictions ---');
  const farmRestrictedAdmin: UserProfile = {
    ...defaultAdminUser,
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
  };

  assert(canAccessFarm(farmRestrictedAdmin, 'GP-01') === true, 'Farm Restricted Admin can access assigned farm GP-01');
  assert(canAccessFarm(farmRestrictedAdmin, 'GP-02') === true, 'Farm Restricted Admin can access assigned farm GP-02');
  assert(canAccessFarm(farmRestrictedAdmin, 'GP-03') === false, 'Farm Restricted Admin is denied access to unassigned farm GP-03');
  assert(canAccessFarm(farmRestrictedAdmin, 'ALL') === false, 'Farm Restricted Admin is denied company-wide All Farms scope');
  assert(hasPermission(farmRestrictedAdmin, 'employees', 'view', { farmId: 'GP-01' }) === true, 'Farm Restricted Admin has permission on assigned farm GP-01');
  assert(hasPermission(farmRestrictedAdmin, 'employees', 'view', { farmId: 'GP-03' }) === false, 'Farm Restricted Admin is denied permission on unassigned farm GP-03');

  // --- SCENARIO D: USER MANAGEMENT EXCLUSIVITY FOR PRODUCTION MANAGER ---
  console.log('\n--- SCENARIO D: User Management Exclusivity ---');
  const pmUser: UserProfile = {
    userId: 'pm-001',
    fullName: 'Production Manager',
    email: 'pm@knsgp.com',
    role: 'Production Manager',
    assignedFarmId: '',
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  const clerkWithInjectedUmPerms: UserProfile = {
    userId: 'clerk-hack',
    fullName: 'Clerk Injected',
    email: 'clerk@knsgp.com',
    role: 'Office Clerk',
    assignedFarmId: 'GP-01',
    accountStatus: 'Active',
    permissions: {
      user_management: { view: true, create: true, edit: true, delete: true },
    },
    createdDate: new Date().toISOString(),
  };

  assert(hasPermission(pmUser, 'user_management', 'view') === true, 'Production Manager has User Management access');
  assert(hasPermission(defaultAdminUser, 'user_management', 'view') === false, 'Administrator denied User Management access');
  assert(hasPermission(clerkWithInjectedUmPerms, 'user_management', 'view') === false, 'Injected User Management permission on Office Clerk is strictly overridden to false');

  // --- SCENARIO E: OFFICE CLERK FARM TRANSFER GRANT & REVOKE (MANDATORY TEST) ---
  console.log('\n--- SCENARIO E: Office Clerk Farm Transfer Grant & Revoke Enforcement ---');
  const defaultClerk: UserProfile = {
    userId: 'clerk-001',
    fullName: 'Office Clerk 1',
    email: 'clerk1@knsgp.com',
    role: 'Office Clerk',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  assert(hasPermission(defaultClerk, 'employees', 'transfer', { farmId: 'GP-01' }) === false, 'Default Office Clerk cannot execute Farm Transfer');

  // PM grants Farm Transfer to Office Clerk
  const clerkGrantedTransfer: UserProfile = {
    ...defaultClerk,
    permissions: {
      employees: { transfer: true },
    },
  };

  assert(hasPermission(clerkGrantedTransfer, 'employees', 'transfer', { farmId: 'GP-01' }) === true, 'Granted Farm Transfer permission to Office Clerk evaluates as TRUE for assigned farm GP-01');
  assert(hasPermission(clerkGrantedTransfer, 'employees', 'transfer', { farmId: 'GP-02' }) === false, 'Granted Farm Transfer permission to Office Clerk remains strictly bound to assigned farm scope (denied on GP-02)');

  // PM revokes Farm Transfer
  const clerkRevokedTransfer: UserProfile = {
    ...defaultClerk,
    permissions: {
      employees: { transfer: false },
    },
  };

  assert(hasPermission(clerkRevokedTransfer, 'employees', 'transfer', { farmId: 'GP-01' }) === false, 'Revoked Farm Transfer permission on Office Clerk evaluates as FALSE');

  // --- SCENARIO F: FARM MANAGER PERMISSIONS ---
  console.log('\n--- SCENARIO F: Farm Manager Custom Permission Grant & Revoke ---');
  const defaultFarmManager: UserProfile = {
    userId: 'fm-001',
    fullName: 'Farm Manager 1',
    email: 'fm1@knsgp.com',
    role: 'Farm Manager',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  assert(hasPermission(defaultFarmManager, 'farms', 'add') === false, 'Default Farm Manager cannot add farms');

  const fmGrantedAddFarm: UserProfile = {
    ...defaultFarmManager,
    permissions: {
      farms: { add: true },
    },
  };
  assert(hasPermission(fmGrantedAddFarm, 'farms', 'add') === true, 'Granted farms.add permission to Farm Manager evaluates as TRUE');

  const fmRevokedDeleteEmp: UserProfile = {
    ...defaultFarmManager,
    permissions: {
      employees: { delete: false },
    },
  };
  assert(hasPermission(fmRevokedDeleteEmp, 'employees', 'delete', { farmId: 'GP-01' }) === false, 'Explicitly revoked employees.delete on Farm Manager evaluates as FALSE');

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} ADMINISTRATOR ROLE & PERMISSION MATRIX TESTS PASSED SUCCESSFULLY!`);
  console.log(`================================================================\n`);
}

runTestSuite();
