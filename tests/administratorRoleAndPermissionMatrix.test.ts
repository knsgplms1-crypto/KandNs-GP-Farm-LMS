import {
  getDefaultRolePermissions,
  resolveEffectivePermissions,
  resolveFullPermissionMatrix,
  sanitizePermissionsForPersistence,
  hasPermission,
  hasSubModulePermission,
  canAccessFarm,
  hasAllFarmsAccess,
  normalizeSelectedFarmId,
  isInActiveFarmScope,
  CANONICAL_MODULE_REGISTRY,
} from '../src/utils/permissionUtils';
import { UserProfile } from '../src/types';

function runTestSuite() {
  console.log('=== RUNNING ROLE & STRICT DEFAULT DENY PERMISSION MATRIX TEST SUITE ===\n');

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

  // --- SCENARIO A: STRICT DEFAULT DENY BASELINE ACROSS ALL NON-PM ROLES ---
  console.log('--- SCENARIO A: Strict Default Deny Baseline & Farm Scope Independence ---');
  const defaultPmPerms = getDefaultRolePermissions('Production Manager');
  assert(defaultPmPerms['employees']?.['view'] === true, 'PM baseline has employees.view = true');
  assert(defaultPmPerms['user_management']?.['manage_permissions'] === true, 'PM baseline has user_management.manage_permissions = true');

  for (const nonPmRole of ['Administrator', 'Farm Manager', 'Office Clerk'] as const) {
    const baseline = getDefaultRolePermissions(nonPmRole);
    for (const mod of CANONICAL_MODULE_REGISTRY) {
      for (const act of mod.availableActions) {
        assert(
          baseline[mod.moduleId]?.[act.key] === false,
          `${nonPmRole} strict default deny baseline sets ${mod.moduleId}.${act.key} = false`
        );
      }
    }
  }

  const unconfiguredAdminAllFarms: UserProfile = {
    userId: 'admin-001',
    fullName: 'System Administrator',
    email: 'admin@knsgp.com',
    role: 'Administrator',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  assert(hasAllFarmsAccess(unconfiguredAdminAllFarms) === true, 'Unconfigured Admin has All Farms scope');
  assert(canAccessFarm(unconfiguredAdminAllFarms, 'ALL') === true, 'Admin All Farms accesses ALL sentinel');
  assert(canAccessFarm(unconfiguredAdminAllFarms, 'GP-01') === true, 'Admin All Farms accesses GP-01');
  assert(canAccessFarm(unconfiguredAdminAllFarms, 'GP-02') === true, 'Admin All Farms accesses GP-02');
  assert(
    hasPermission(unconfiguredAdminAllFarms, 'employees', 'view', { farmId: 'GP-01' }) === false,
    'ALL farm scope NEVER grants module permissions without explicit grant (employees.view denied)'
  );
  assert(
    hasPermission(unconfiguredAdminAllFarms, 'employees', 'transfer', { farmId: 'GP-01' }) === false,
    'Unconfigured Administrator denied employees.transfer on GP-01'
  );
  assert(
    hasPermission(unconfiguredAdminAllFarms, 'user_management', 'view') === false,
    'Administrator denied User Management access'
  );

  // --- SCENARIO B: EXPLICIT GRANT & SELECTIVE REVOCATION ON ADMINISTRATOR ---
  console.log('\n--- SCENARIO B: Administrator Explicit Grant & Revocation ---');
  const grantedAdminUser: UserProfile = {
    ...unconfiguredAdminAllFarms,
    permissionVersion: 2,
    permissions: {
      employees: {
        actions: { view: true, add: true, edit: true, delete: false, transfer: true },
        subModules: {
          directory: { view: true, add: true, edit: true, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: true },
        },
      },
    },
  };

  assert(hasPermission(grantedAdminUser, 'employees', 'view') === true, 'Explicitly granted employees.view = true');
  assert(hasPermission(grantedAdminUser, 'employees', 'delete') === false, 'Explicitly denied employees.delete = false');
  assert(
    hasSubModulePermission(grantedAdminUser, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-01' }) === true,
    'Granted employees.farm_transfer.transfer = true'
  );
  assert(
    hasPermission(grantedAdminUser, 'leaves', 'assign') === false,
    'Ungranted sibling module leaves.assign remains strictly false'
  );

  const revokedAdminUser: UserProfile = {
    ...grantedAdminUser,
    permissions: {
      employees: {
        actions: { view: true, delete: false, transfer: false },
        subModules: {
          directory: { view: true, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: false },
        },
      },
    },
  };
  assert(hasPermission(revokedAdminUser, 'employees', 'view') === true, 'Retains non-revoked employees.view');
  assert(hasPermission(revokedAdminUser, 'employees', 'transfer') === false, 'Revoked employees.transfer enforced as false');
  assert(
    hasSubModulePermission(revokedAdminUser, 'employees', 'farm_transfer', 'transfer') === false,
    'Revoked submodule farm_transfer.transfer enforced as false'
  );

  // --- SCENARIO C: ADMINISTRATOR FARM SCOPE RESTRICTIONS ---
  console.log('\n--- SCENARIO C: Administrator Farm Scope Restrictions ---');
  const farmRestrictedAdmin: UserProfile = {
    ...grantedAdminUser,
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
  };

  assert(canAccessFarm(farmRestrictedAdmin, 'GP-01') === true, 'Farm Restricted Admin accesses GP-01');
  assert(canAccessFarm(farmRestrictedAdmin, 'GP-02') === true, 'Farm Restricted Admin accesses GP-02');
  assert(canAccessFarm(farmRestrictedAdmin, 'GP-03') === false, 'Farm Restricted Admin denied GP-03');
  assert(canAccessFarm(farmRestrictedAdmin, 'ALL') === false, 'Farm Restricted Admin denied ALL scope');
  assert(
    hasSubModulePermission(farmRestrictedAdmin, 'employees', 'directory', 'view', { farmId: 'GP-01' }) === true,
    'Farm Restricted Admin allowed employees.directory.view on GP-01'
  );
  assert(
    hasSubModulePermission(farmRestrictedAdmin, 'employees', 'directory', 'view', { farmId: 'GP-03' }) === false,
    'Farm Restricted Admin denied employees.directory.view on unassigned GP-03'
  );

  // --- SCENARIO D: USER MANAGEMENT EXCLUSIVITY FOR PRODUCTION MANAGER ---
  console.log('\n--- SCENARIO D: User Management Exclusivity ---');
  const pmUser: UserProfile = {
    userId: 'pm-001',
    fullName: 'Production Manager',
    email: 'pm@knsgp.com',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  const clerkWithInjectedUmPerms: UserProfile = {
    userId: 'clerk-hack',
    fullName: 'Clerk Injected',
    email: 'clerk@knsgp.com',
    role: 'Office Clerk',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    permissions: {
      user_management: { view: true, create: true, edit: true, delete: true, manage_permissions: true },
    },
    createdDate: new Date().toISOString(),
  };

  assert(hasPermission(pmUser, 'user_management', 'view') === true, 'Production Manager has User Management access');
  assert(hasPermission(grantedAdminUser, 'user_management', 'view') === false, 'Administrator denied User Management');
  assert(
    hasPermission(clerkWithInjectedUmPerms, 'user_management', 'view') === false,
    'Injected user_management permissions on Office Clerk strictly overridden to false'
  );

  // --- SCENARIO E: OFFICE CLERK FARM TRANSFER GRANT, SUBMODULE ISOLATION & REVOKE ---
  console.log('\n--- SCENARIO E: Office Clerk Farm Transfer Grant, Submodule Isolation & Revoke ---');
  const defaultClerk: UserProfile = {
    userId: 'clerk-001',
    fullName: 'Office Clerk 1',
    email: 'clerk1@knsgp.com',
    role: 'Office Clerk',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01'],
    accountStatus: 'Active',
    createdDate: new Date().toISOString(),
  };

  assert(
    hasPermission(defaultClerk, 'employees', 'transfer', { farmId: 'GP-01' }) === false,
    'Default Office Clerk cannot execute Farm Transfer'
  );
  assert(
    hasSubModulePermission(defaultClerk, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-01' }) === false,
    'Default Office Clerk cannot assign leaves without explicit grant'
  );

  const clerkGrantedTransferOnly: UserProfile = {
    ...defaultClerk,
    permissionVersion: 2,
    permissions: {
      employees: {
        actions: { transfer: true },
        subModules: {
          directory: { view: false, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: true },
        },
      },
    },
  };

  assert(
    hasSubModulePermission(clerkGrantedTransferOnly, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-01' }) === true,
    'Granted employees.farm_transfer.transfer evaluates true for GP-01'
  );
  assert(
    hasSubModulePermission(clerkGrantedTransferOnly, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-02' }) === false,
    'Granted employees.farm_transfer.transfer strictly denied for unassigned GP-02'
  );
  assert(
    hasSubModulePermission(clerkGrantedTransferOnly, 'employees', 'directory', 'view', { farmId: 'GP-01' }) === false,
    'Submodule isolation: farm_transfer grant does NOT grant employees.directory.view'
  );

  const clerkRevokedTransfer: UserProfile = {
    ...clerkGrantedTransferOnly,
    permissions: {
      employees: {
        actions: { transfer: false },
        subModules: {
          directory: { view: false, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: false },
        },
      },
    },
  };
  assert(
    hasSubModulePermission(clerkRevokedTransfer, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-01' }) === false,
    'Revoked Farm Transfer on Office Clerk evaluates false'
  );

  // --- SCENARIO F: MULTI-FARM FARM MANAGER & ACTIVE FARM SWITCHING ---
  console.log('\n--- SCENARIO F: Multi-Farm Farm Manager & Active Farm Switching ---');
  const fmMultiFarm: UserProfile = {
    userId: 'fm-001',
    fullName: 'Farm Manager Multi',
    email: 'fm1@knsgp.com',
    role: 'Farm Manager',
    farmScope: 'ALL' as any, // Attempted escalation; must always resolve SELECTED for Farm Manager
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02', 'GP-03'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      farms: { actions: { add: true } },
      quotas: {
        actions: { view: true, carry_forward: true },
        subModules: {
          quota_dashboard: { view: false },
          employee_quota_setup: { view: false, setup: false, adjust: false },
          carry_forward: { view: true, carry_forward: true },
          financial_years: { view: false, manage_fy: false },
        },
      },
    },
    createdDate: new Date().toISOString(),
  };

  assert(hasAllFarmsAccess(fmMultiFarm) === false, 'Farm Manager cannot escalate to All Farms scope');
  assert(hasPermission(fmMultiFarm, 'farms', 'add') === true, 'Granted farms.add evaluates true');
  assert(hasSubModulePermission(fmMultiFarm, 'quotas', 'carry_forward', 'carry_forward') === true, 'Granted quotas.carry_forward evaluates true');
  assert(hasSubModulePermission(fmMultiFarm, 'quotas', 'employee_quota_setup', 'setup') === false, 'Ungranted sibling submodule quotas.employee_quota_setup evaluates false');

  assert(normalizeSelectedFarmId(fmMultiFarm, 'GP-02') === 'GP-02', 'Valid active farm GP-02 accepted');
  assert(normalizeSelectedFarmId(fmMultiFarm, 'GP-99') === 'GP-01', 'Unauthorized active farm GP-99 rejected -> GP-01');
  assert(normalizeSelectedFarmId(fmMultiFarm, 'ALL') === 'ALL_ASSIGNED', 'ALL candidate normalized to ALL_ASSIGNED for multi-farm user');
  assert(isInActiveFarmScope(fmMultiFarm, 'GP-02', 'GP-02') === true, 'Active farm GP-02 matches GP-02 record');
  assert(isInActiveFarmScope(fmMultiFarm, 'GP-02', 'GP-01') === false, 'Active farm GP-02 isolates GP-01 record');
  assert(isInActiveFarmScope(fmMultiFarm, 'ALL_ASSIGNED', 'GP-03') === true, 'ALL_ASSIGNED matches assigned GP-03');

  // --- SCENARIO G: MALFORMED / NON-BOOLEAN PERMISSION SANITIZATION ---
  console.log('\n--- SCENARIO G: Malformed & Non-Boolean Permission Sanitization ---');
  const malformedClerk: UserProfile = {
    ...defaultClerk,
    permissions: {
      employees: { view: 'true' as any, add: 1 as any, delete: null as any, edit: {} as any },
      user_management: { view: true, create: true },
      unknown_mod: { hack: true } as any,
    },
  };
  const malformedMatrix = resolveFullPermissionMatrix(malformedClerk);
  assert(malformedMatrix.actions.employees.view === false, 'String "true" rejected under strict === true');
  assert(malformedMatrix.actions.employees.add === false, 'Number 1 rejected under strict === true');
  assert(malformedMatrix.actions.employees.delete === false, 'Null permission rejected');
  assert(malformedMatrix.actions.employees.edit === false, 'Object {} permission rejected');
  assert(malformedMatrix.actions.user_management.view === false, 'Injected user_management stripped');

  const sanitized = sanitizePermissionsForPersistence(malformedClerk.permissions, 'Office Clerk') as Record<string, any>;
  assert(sanitized.employees?.actions?.view === false, 'sanitizePermissionsForPersistence forces non-boolean to false');
  assert(sanitized.user_management?.actions?.view === false, 'sanitizePermissionsForPersistence forces user_management to false');
  assert(!('unknown_mod' in sanitized), 'sanitizePermissionsForPersistence drops unknown modules');

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} ROLE & STRICT DEFAULT DENY MATRIX TESTS PASSED!`);
  console.log(`================================================================\n`);
}

runTestSuite();
