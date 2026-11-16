import fs from 'fs';
import path from 'path';
import {
  CANONICAL_MODULE_REGISTRY,
  getDefaultRolePermissions,
  resolveEffectivePermissions,
  resolveFullPermissionMatrix,
  sanitizePermissionsForPersistence,
  evaluatePermission,
  hasPermission,
  hasSubModulePermission,
  hasAnyModulePermission,
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
  canAccessFarm,
  normalizeSelectedFarmId,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
  getAccessibleFarms,
  needsPermissionMigration,
  migrateUserAuthorizationRecord,
} from '../src/utils/permissionUtils';
import { buildCarryForwardExecutionPlan } from '../src/utils/carryForwardUtils';
import { buildFirestoreFields, parseFirestoreFields } from '../server/adminService';
import { Employee, Farm, FinancialYear, LeaveType, UserProfile } from '../src/types';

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
  console.log('=== SYSTEM-WIDE AUTHORIZATION, FARM SCOPE, SUBMODULE & MIGRATION TESTS ===\n');

  const allFarms: Farm[] = [
    makeFarm('GP-01', 'GP Farm 01'),
    makeFarm('GP-02', 'GP Farm 02'),
    makeFarm('GP-03', 'GP Farm 03'),
  ];

  // -------------------------------------------------------------------------
  // SCENARIO A: Unconfigured Administrator with All Farms -> Strict Default Deny
  // -------------------------------------------------------------------------
  console.log('--- SCENARIO A: Unconfigured Administrator with All Farms (Strict Default Deny) ---');
  const adminAllFarmsUnconfigured: UserProfile = {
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

  assert(hasAllFarmsAccess(adminAllFarmsUnconfigured) === true, 'Administrator with farmScope=ALL has All Farms access');
  assert(getUserAssignedFarmIds(adminAllFarmsUnconfigured).length === 0, 'All-Farms Admin normalizes assignedFarmIds to empty');
  assert(canAccessFarm(adminAllFarmsUnconfigured, 'GP-01') === true, 'All-Farms Admin accesses GP-01');
  assert(canAccessFarm(adminAllFarmsUnconfigured, 'GP-02') === true, 'All-Farms Admin accesses GP-02');
  assert(canAccessFarm(adminAllFarmsUnconfigured, 'GP-03') === true, 'All-Farms Admin accesses GP-03');
  assert(canAccessFarm(adminAllFarmsUnconfigured, 'ALL') === true, 'All-Farms Admin accesses ALL sentinel');
  assert(getAccessibleFarms(adminAllFarmsUnconfigured, allFarms).length === 3, 'All-Farms Admin sees all 3 farms');

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    assert(
      hasAnyModulePermission(adminAllFarmsUnconfigured, mod.moduleId) === false,
      `Strict Default Deny: Unconfigured All-Farms Admin has NO access to module ${mod.moduleId}`
    );
    for (const act of mod.availableActions) {
      assert(
        hasPermission(adminAllFarmsUnconfigured, mod.moduleId, act.key) === false,
        `Strict Default Deny: Unconfigured All-Farms Admin denied ${mod.moduleId}.${act.key}`
      );
    }
    if (mod.subModules) {
      for (const sub of mod.subModules) {
        for (const sAct of sub.actions) {
          assert(
            hasSubModulePermission(adminAllFarmsUnconfigured, mod.moduleId, sub.key, sAct) === false,
            `Strict Default Deny: Unconfigured All-Farms Admin denied ${mod.moduleId}.${sub.key}.${sAct}`
          );
        }
      }
    }
  }

  const legacyAdminAllFarms: UserProfile = {
    ...adminAllFarmsUnconfigured,
    farmScope: undefined,
    assignedFarmId: '',
    assignedFarmIds: [''],
  };
  assert(hasAllFarmsAccess(legacyAdminAllFarms) === true, 'Legacy Admin with empty assignedFarmIds retains All Farms access');

  // -------------------------------------------------------------------------
  // SCENARIO B: Administrator with Multiple Selected Farms & Explicit Grants
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO B: Administrator with Multiple Selected Farms & Explicit Grants ---');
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
    permissionVersion: 2,
    permissions: {
      employees: {
        actions: { view: true, transfer: true },
        subModules: {
          directory: { view: true, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: true },
        },
      },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(adminMultiFarm) === false, 'Multi-farm Selected Admin does NOT have All Farms access');
  assert(getUserAssignedFarmIds(adminMultiFarm).join(',') === 'GP-01,GP-02', 'Multi-farm Admin preserves both selected farms');
  assert(canAccessFarm(adminMultiFarm, 'GP-01') === true, 'Multi-farm Admin accesses GP-01');
  assert(canAccessFarm(adminMultiFarm, 'gp-02') === true, 'Multi-farm Admin accesses GP-02 case-insensitively');
  assert(canAccessFarm(adminMultiFarm, 'GP-03') === false, 'Multi-farm Admin denied GP-03');
  assert(canAccessFarm(adminMultiFarm, 'ALL') === false, 'Multi-farm Admin denied ALL sentinel');
  assert(
    getAccessibleFarms(adminMultiFarm, allFarms).map((f) => f.farmId).join(',') === 'GP-01,GP-02',
    'Multi-farm Admin getAccessibleFarms returns only GP-01 and GP-02'
  );
  assert(
    hasSubModulePermission(adminMultiFarm, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-02' }) === true,
    'Multi-farm Admin can transfer within assigned GP-02'
  );
  assert(
    hasSubModulePermission(adminMultiFarm, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-03' }) === false,
    'Multi-farm Admin cannot transfer in unassigned GP-03'
  );
  assert(
    hasSubModulePermission(adminMultiFarm, 'employees', 'directory', 'delete', { farmId: 'GP-01' }) === false,
    'Multi-farm Admin denied non-granted employees.directory.delete'
  );

  // -------------------------------------------------------------------------
  // SCENARIO C: Single Selected Farm Admin & Fail-Closed Misconfiguration
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO C: Single Selected Farm Admin & Fail-Closed Empty Selection ---');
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
  assert(canAccessFarm(adminSingleFarm, 'GP-01') === false, 'Single-farm Admin denied GP-01');

  const misconfiguredSelectedAdmin: UserProfile = {
    ...adminSingleFarm,
    farmScope: 'SELECTED',
    assignedFarmId: '',
    assignedFarmIds: [],
  };
  assert(hasAllFarmsAccess(misconfiguredSelectedAdmin) === false, 'Selected Admin with empty list fails closed');
  assert(canAccessFarm(misconfiguredSelectedAdmin, 'GP-01') === false, 'Selected Admin with empty list denied GP-01');

  // -------------------------------------------------------------------------
  // SCENARIO D: Multi-Farm Farm Manager & Granular Submodule Isolation
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO D: Multi-Farm Farm Manager & Granular Submodule Isolation ---');
  const farmManagerMulti: UserProfile = {
    userId: 'fm-01',
    uid: 'fm-01',
    fullName: 'Farm Manager Multi',
    email: 'fm01@knsgp.com',
    role: 'Farm Manager',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02', 'GP-03'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      farms: { actions: { add: true } },
      employees: {
        actions: { view: true, delete: false, export: false },
        subModules: {
          directory: { view: true, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: false, transfer: false },
        },
      },
      leaves: {
        actions: { assign: true, manage_islamic_holidays: true },
        subModules: {
          duty_status: { view: false },
          assign_leave: { assign: true },
          leave_balances: { view: false },
          active_leaves: { view: false, edit: false, extend: false, close: false, delete: false },
          leave_transactions: { view: false, close: false, delete: false },
          leave_closure: { close: false },
          islamic_holidays: { manage_islamic_holidays: true },
          monthly_off_config: { manage_monthly_off: false },
        },
      },
      quotas: {
        actions: { view: true, manage_fy: true },
        subModules: {
          quota_dashboard: { view: false },
          employee_quota_setup: { view: true, setup: false, adjust: false },
          carry_forward: { view: false, carry_forward: false },
          financial_years: { view: false, manage_fy: true },
        },
      },
      attendance: {
        actions: { view: true, edit: true, settings: true, finalize: false },
        subModules: {
          attendance_dashboard: { view: false },
          create_view_attendance: { view: true, create: false, edit: true, finalize: false, delete: false, export: false },
          attendance_settings: { settings: true },
        },
      },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(farmManagerMulti) === false, 'Multi-farm FM never has All Farms access');
  assert(hasPermission(farmManagerMulti, 'farms', 'add') === true, 'FM granted farms.add works');
  assert(hasSubModulePermission(farmManagerMulti, 'employees', 'directory', 'view', { farmId: 'GP-01' }) === true, 'FM directory.view granted');
  assert(hasSubModulePermission(farmManagerMulti, 'employees', 'directory', 'delete', { farmId: 'GP-01' }) === false, 'FM directory.delete denied');
  assert(hasSubModulePermission(farmManagerMulti, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-01' }) === false, 'FM farm_transfer.transfer denied');
  assert(hasSubModulePermission(farmManagerMulti, 'leaves', 'assign_leave', 'assign', { farmId: 'GP-02' }) === true, 'FM assign_leave.assign granted on GP-02');
  assert(hasSubModulePermission(farmManagerMulti, 'leaves', 'active_leaves', 'view', { farmId: 'GP-02' }) === false, 'FM active_leaves.view isolated and denied');
  assert(hasSubModulePermission(farmManagerMulti, 'leaves', 'islamic_holidays', 'manage_islamic_holidays') === true, 'FM islamic_holidays granted');
  assert(hasSubModulePermission(farmManagerMulti, 'quotas', 'employee_quota_setup', 'view') === true, 'FM employee_quota_setup.view granted');
  assert(hasSubModulePermission(farmManagerMulti, 'quotas', 'employee_quota_setup', 'setup') === false, 'FM employee_quota_setup.setup denied');
  assert(hasSubModulePermission(farmManagerMulti, 'quotas', 'carry_forward', 'carry_forward') === false, 'FM carry_forward denied');
  assert(hasSubModulePermission(farmManagerMulti, 'quotas', 'financial_years', 'manage_fy') === true, 'FM financial_years.manage_fy granted');
  assert(hasSubModulePermission(farmManagerMulti, 'attendance', 'create_view_attendance', 'edit', { farmId: 'GP-03' }) === true, 'FM attendance edit granted');
  assert(hasSubModulePermission(farmManagerMulti, 'attendance', 'create_view_attendance', 'finalize', { farmId: 'GP-03' }) === false, 'FM attendance finalize denied');
  assert(hasSubModulePermission(farmManagerMulti, 'attendance', 'attendance_settings', 'settings') === true, 'FM attendance settings granted');

  // Active Farm Switching verification across GP-01, GP-02, ALL_ASSIGNED, tampered GP-99
  assert(normalizeSelectedFarmId(farmManagerMulti, 'GP-02') === 'GP-02', 'normalizeSelectedFarmId selects GP-02');
  assert(normalizeSelectedFarmId(farmManagerMulti, 'GP-99') === 'GP-01', 'normalizeSelectedFarmId blocks tampered GP-99');
  assert((getEffectiveFarmScopeIds(farmManagerMulti, 'GP-02') as string[]).join(',') === 'GP-02', 'getEffectiveFarmScopeIds isolates GP-02');
  assert((getEffectiveFarmScopeIds(farmManagerMulti, 'ALL_ASSIGNED') as string[]).join(',') === 'GP-01,GP-02,GP-03', 'ALL_ASSIGNED returns all 3 assigned farms');
  assert(getEffectiveFarmScopeIds(farmManagerMulti, 'GP-99').length === 0, 'getEffectiveFarmScopeIds fails closed on tampered farm');

  // -------------------------------------------------------------------------
  // SCENARIO E: Office Clerk Strict Default Deny & Explicit Submodule Grants
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO E: Office Clerk Strict Default Deny & Explicit Submodule Grants ---');
  const officeClerk: UserProfile = {
    userId: 'oc-01',
    uid: 'oc-01',
    fullName: 'Office Clerk',
    email: 'oc01@knsgp.com',
    role: 'Office Clerk',
    farmScope: 'SELECTED',
    assignedFarmId: '',
    assignedFarmIds: ['GP-03'],
    accountStatus: 'Active',
    permissionVersion: 2,
    permissions: {
      employees: {
        actions: { transfer: true },
        subModules: {
          directory: { view: false, add: false, edit: false, delete: false, export: false, import: false },
          farm_transfer: { view: true, transfer: true },
        },
      },
      annual_leave_encashment: { actions: { delete: true } },
      quotas: {
        actions: { setup: true, carry_forward: true },
        subModules: {
          quota_dashboard: { view: false },
          employee_quota_setup: { view: true, setup: true, adjust: false },
          carry_forward: { view: true, carry_forward: true },
          financial_years: { view: false, manage_fy: false },
        },
      },
      attendance: {
        actions: { export: false, create: false },
        subModules: {
          attendance_dashboard: { view: false },
          create_view_attendance: { view: false, create: false, edit: false, finalize: false, delete: false, export: false },
          attendance_settings: { settings: false },
        },
      },
      user_settings: { actions: { change_login_id: true } },
    },
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  assert(hasAllFarmsAccess(officeClerk) === false, 'Office Clerk with empty assignedFarmId never gets All Farms');
  assert(canAccessFarm(officeClerk, 'GP-03') === true, 'Office Clerk accesses assigned GP-03');
  assert(canAccessFarm(officeClerk, 'GP-01') === false, 'Office Clerk denied GP-01');
  assert(hasSubModulePermission(officeClerk, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-03' }) === true, 'Office Clerk farm_transfer granted on GP-03');
  assert(hasSubModulePermission(officeClerk, 'employees', 'farm_transfer', 'transfer', { farmId: 'GP-01' }) === false, 'Office Clerk farm_transfer denied on GP-01');
  assert(hasPermission(officeClerk, 'annual_leave_encashment', 'delete', { farmId: 'GP-03' }) === true, 'Office Clerk encashment.delete granted');
  assert(hasSubModulePermission(officeClerk, 'quotas', 'employee_quota_setup', 'setup') === true, 'Office Clerk quotas.setup granted');
  assert(hasSubModulePermission(officeClerk, 'quotas', 'employee_quota_setup', 'adjust') === false, 'Office Clerk quotas.adjust denied');
  assert(hasSubModulePermission(officeClerk, 'attendance', 'create_view_attendance', 'export') === false, 'Office Clerk attendance.export denied');
  assert(hasPermission(officeClerk, 'user_settings', 'change_login_id') === true, 'Office Clerk user_settings.change_login_id granted');

  // -------------------------------------------------------------------------
  // SCENARIO F: Production Manager Exclusivity & Full Grant + Selective Revoke on Admin
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO F: Production Manager & Admin Full Grant + Selective Revocation ---');
  const pmUser: UserProfile = {
    userId: 'pm-01',
    uid: 'pm-01',
    fullName: 'Production Manager',
    email: 'pm@knsgp.com',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: 'ALL',
    assignedFarmIds: [],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
  };

  const fullGrantForAdmin = sanitizePermissionsForPersistence(getDefaultRolePermissions('Production Manager'), 'Administrator');
  const adminWithFullOperationalMinusSensitive: UserProfile = {
    ...adminAllFarmsUnconfigured,
    permissionVersion: 2,
    permissions: {
      ...fullGrantForAdmin,
      backup_restore: { actions: { export: false, restore: false } },
      website_settings: { actions: { manage: false } },
      attendance: {
        actions: { view: true, create: true, edit: true, finalize: true, delete: false, export: true, settings: false },
        subModules: {
          attendance_dashboard: { view: true },
          create_view_attendance: { view: true, create: true, edit: true, finalize: true, delete: false, export: true },
          attendance_settings: { settings: false },
        },
      },
    },
  };

  assert(hasPermission(pmUser, 'user_management', 'manage_permissions') === true, 'PM holds user_management.manage_permissions');
  assert(hasAllFarmsAccess(pmUser) === true, 'PM holds All Farms access');
  assert(hasPermission(adminWithFullOperationalMinusSensitive, 'backup_restore', 'restore') === false, 'Revoked backup_restore.restore denied');
  assert(hasAnyModulePermission(adminWithFullOperationalMinusSensitive, 'backup_restore') === false, 'Revoked backup_restore has no module access');
  assert(hasPermission(adminWithFullOperationalMinusSensitive, 'website_settings', 'manage') === false, 'Revoked website_settings.manage denied');
  assert(hasSubModulePermission(adminWithFullOperationalMinusSensitive, 'attendance', 'attendance_settings', 'settings') === false, 'Revoked attendance.settings denied');
  assert(hasSubModulePermission(adminWithFullOperationalMinusSensitive, 'attendance', 'create_view_attendance', 'delete') === false, 'Revoked attendance.delete denied');
  assert(hasSubModulePermission(adminWithFullOperationalMinusSensitive, 'attendance', 'create_view_attendance', 'view') === true, 'Retained attendance.view allowed');
  assert(hasPermission(adminWithFullOperationalMinusSensitive, 'user_management', 'view') === false, 'Admin user_management stripped by sanitizePermissionsForPersistence');

  // -------------------------------------------------------------------------
  // SCENARIO G & H: Diagnostic Reasons, Escalation Prevention & Inactive Accounts
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO G & H: Diagnostic Reasons, Escalation Prevention & Inactive Accounts ---');
  assert(evaluatePermission(null, 'dashboard', 'view').reason === 'UNAUTHENTICATED', 'Null profile returns UNAUTHENTICATED');
  const inactiveAdmin: UserProfile = { ...adminWithFullOperationalMinusSensitive, accountStatus: 'Inactive', status: 'Inactive' };
  assert(evaluatePermission(inactiveAdmin, 'dashboard', 'view').reason === 'INACTIVE_ACCOUNT', 'Inactive user returns INACTIVE_ACCOUNT');
  assert(hasAllFarmsAccess(inactiveAdmin) === false, 'Inactive user denied hasAllFarmsAccess');
  assert(canAccessFarm(inactiveAdmin, 'GP-01') === false, 'Inactive user denied GP-01');

  const invalidRoleUser = { ...officeClerk, role: 'Guest' as any };
  assert(evaluatePermission(invalidRoleUser, 'dashboard', 'view').reason === 'INVALID_ROLE', 'Invalid role fails closed');
  assert(evaluatePermission(adminMultiFarm, 'user_management', 'view').reason === 'PM_EXCLUSIVE', 'User management returns PM_EXCLUSIVE');
  assert(
    evaluatePermission(adminMultiFarm, 'employees', 'transfer', { farmId: 'GP-03', subModule: 'farm_transfer' }).reason === 'FARM_SCOPE_DENIED',
    'Out-of-scope farm returns FARM_SCOPE_DENIED'
  );
  assert(
    evaluatePermission(adminMultiFarm, 'employees', 'delete', { farmId: 'GP-01', subModule: 'directory' }).reason === 'SUBMODULE_DENIED',
    'Denied submodule action returns SUBMODULE_DENIED'
  );

  // -------------------------------------------------------------------------
  // SCENARIO I: Active-Farm Data Isolation & CarryForward Permission Enforcement
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO I: Active-Farm Data Isolation & CarryForward Permission Enforcement ---');
  const sampleRecords = [
    { id: '1', farmId: 'GP-01' },
    { id: '2', farmId: 'GP-02' },
    { id: '3', farmId: 'GP-03' },
  ];
  assert(
    filterByActiveFarmScope(sampleRecords, adminAllFarmsUnconfigured, 'ALL', (r) => r.farmId).length === 3,
    'All-Farms Admin with active selection ALL sees all 3 records'
  );
  assert(
    filterByActiveFarmScope(sampleRecords, adminAllFarmsUnconfigured, 'GP-02', (r) => r.farmId).map((r) => r.id).join(',') === '2',
    'All-Farms Admin switched to active GP-02 sees only GP-02 record'
  );
  assert(
    filterByActiveFarmScope(sampleRecords, farmManagerMulti, 'ALL_ASSIGNED', (r) => r.farmId).length === 3,
    '3-farm FM with ALL_ASSIGNED sees all 3 assigned records'
  );
  assert(
    filterByActiveFarmScope(sampleRecords, farmManagerMulti, 'GP-03', (r) => r.farmId).map((r) => r.id).join(',') === '3',
    '3-farm FM switched to active GP-03 sees only GP-03 record'
  );
  assert(
    filterByActiveFarmScope(sampleRecords, officeClerk, 'ALL', (r) => r.farmId).map((r) => r.id).join(',') === '3',
    'Single-farm Office Clerk even with tampered ALL candidate sees only GP-03'
  );

  // CarryForward Permission Enforcement check
  const cfEmp: Employee = {
    employeeId: 'EMP-CF-1',
    employeeName: 'Ali Raza',
    designation: 'Worker',
    farm: 'GP-03',
    joiningDate: '2022-01-01',
    payrollStatus: 'Permanent',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    createdDate: '2022-01-01',
  };
  const cfSrcFy: FinancialYear = { id: 'FY-2025-26', yearName: '2025-26', startDate: '2025-07-01', endDate: '2026-06-30', status: 'Closed', createdBy: 'PM', createdDate: '2025-07-01' };
  const cfTgtFy: FinancialYear = { id: 'FY-2026-27', yearName: '2026-27', startDate: '2026-07-01', endDate: '2027-06-30', status: 'Current', createdBy: 'PM', createdDate: '2026-07-01' };
  const cfLeaveTypes: LeaveType[] = [{ leaveTypeId: 'LT-001', leaveTypeName: 'AL', leaveCode: 'AL', category: 'Card Leaves', quotaType: 'Fixed Quota', maximumQuota: 26, allowCarryForward: true, maximumCarryForward: 10, minimumServiceDays: 365, status: 'Active', displayOrder: 1, createdDate: '2025-07-01' }];

  let blockedWrongActiveFarm = false;
  try {
    buildCarryForwardExecutionPlan({
      employee: cfEmp,
      sourceFY: cfSrcFy,
      targetFY: cfTgtFy,
      leaveTypes: cfLeaveTypes,
      selectedItems: [{ leaveTypeId: 'LT-001' }],
      sourceQuotas: [],
      targetQuotas: [],
      existingCFRecords: [],
      userProfile: officeClerk, // Clerk has carry_forward=true on GP-03...
      selectedFarmId: 'GP-01',  // ...Wait: GP-01 is outside clerk's GP-03 scope -> fail closed!
    });
  } catch (e: any) {
    blockedWrongActiveFarm = String(e.message).includes('Permission Denied');
  }
  assert(blockedWrongActiveFarm, 'buildCarryForwardExecutionPlan blocks when selectedFarmId excludes employee farm');

  // -------------------------------------------------------------------------
  // SCENARIO J: Non-Destructive v2 User Migration & REST Serialization Roundtrip
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO J: User v2 Migration & REST Serialization Roundtrip ---');
  const legacyClerkRecord: UserProfile = {
    userId: 'uid-legacy-oc',
    uid: 'uid-legacy-oc',
    loginId: 'clerk_gp01',
    fullName: 'Legacy Clerk',
    email: 'clerk_gp01@knsgp.local',
    role: 'Office Clerk',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
    accountStatus: 'Active',
    createdDate: '2026-01-01T00:00:00.000Z',
    permissions: {
      employees: { transfer: true },
      user_management: { view: true },
    },
  };
  assert(needsPermissionMigration(legacyClerkRecord) === true, 'v1 user record flagged as needing permission migration');
  const migratedClerk = migrateUserAuthorizationRecord(legacyClerkRecord, 'PM Migration');
  assert(migratedClerk.permissionVersion === 2, 'Migrated clerk receives permissionVersion = 2');
  assert(migratedClerk.userId === 'uid-legacy-oc' && migratedClerk.loginId === 'clerk_gp01', 'Migration preserves UID and loginId');
  assert(migratedClerk.farmScope === 'SELECTED' && migratedClerk.assignedFarmIds?.join(',') === 'GP-01,GP-02', 'Migration normalizes farmScope=SELECTED and preserves multi-farm list');
  const migratedPerms = (migratedClerk.permissions || {}) as Record<string, any>;
  assert(migratedPerms.employees?.subModules?.farm_transfer?.transfer === true, 'Migration preserves explicit v1 boolean override (employees.transfer)');
  assert(migratedPerms.employees?.subModules?.directory?.view === false, 'Migration keeps ungranted actions strictly false');
  assert(migratedPerms.user_management?.actions?.view === false, 'Migration strips injected user_management flag');
  assert(needsPermissionMigration(migratedClerk) === false, 'Migrated record is idempotent (needsPermissionMigration === false)');

  const roundtripInput = {
    userId: 'admin-multi',
    role: 'Administrator',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
    permissionVersion: 2,
    emptyList: [],
    permissions: {
      employees: {
        actions: { view: true, delete: false, transfer: true },
        subModules: {
          directory: { view: true, delete: false },
          farm_transfer: { view: true, transfer: true },
        },
      },
      user_management: { actions: { view: false, create: false } },
    },
    numericCount: 42,
    decimalVal: 3.5,
    nullField: null,
  };

  const firestoreWire = buildFirestoreFields(roundtripInput);
  assert(Array.isArray(firestoreWire.assignedFarmIds?.arrayValue?.values), 'buildFirestoreFields serializes arrayValue');
  assert(Array.isArray(firestoreWire.emptyList?.arrayValue?.values), 'buildFirestoreFields serializes empty array');
  assert(
    Boolean(firestoreWire.permissions?.mapValue?.fields?.employees?.mapValue?.fields?.subModules?.mapValue?.fields?.farm_transfer),
    'buildFirestoreFields serializes nested v2 subModules maps'
  );

  const roundtripOutput = parseFirestoreFields(firestoreWire);
  assert(roundtripOutput.permissionVersion === 2, 'parseFirestoreFields restores permissionVersion integer');
  assert(roundtripOutput.assignedFarmIds?.join(',') === 'GP-01,GP-02', 'parseFirestoreFields restores assignedFarmIds');
  assert(roundtripOutput.permissions?.employees?.subModules?.farm_transfer?.transfer === true, 'parseFirestoreFields restores nested subModules true');
  assert(roundtripOutput.permissions?.employees?.subModules?.directory?.delete === false, 'parseFirestoreFields restores nested subModules false');
  assert(roundtripOutput.decimalVal === 3.5 && roundtripOutput.nullField === null, 'parseFirestoreFields restores float and null cleanly');

  // -------------------------------------------------------------------------
  // SCENARIO K: Deployed firestore.rules & Source Security Verification
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO K: Deployed firestore.rules & Source Security Verification ---');
  const repoRoot = process.cwd();
  const createViewSrc = fs.readFileSync(path.join(repoRoot, 'src/components/attendance/CreateViewAttendance.tsx'), 'utf8');
  assert(!createViewSrc.includes('const canEditFormula = true'), 'CreateViewAttendance no longer hardcodes canEditFormula = true');

  const encashSrc = fs.readFileSync(path.join(repoRoot, 'src/components/encashment/AnnualLeaveEncashmentModule.tsx'), 'utf8');
  assert(!encashSrc.includes("userProfile?.role !== 'Office Clerk'"), 'AnnualLeaveEncashmentModule no longer hardcodes Office Clerk delete block');

  const rulesSrc = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
  assert(!rulesSrc.includes('function roleDefault'), 'firestore.rules completely eliminated roleDefault() permissive fallback');
  const operationalSection = rulesSrc.slice(rulesSrc.indexOf('match /Employees/{employeeDocId}'));
  assert(!/allow\s+read\s*:\s*if\s+isActiveUser\(\)\s*;/.test(operationalSection), 'firestore.rules eliminated blanket allow read: if isActiveUser() across all operational collections');
  assert(rulesSrc.includes('function hasAllFarmsAccess()'), 'firestore.rules defines hasAllFarmsAccess()');
  assert(rulesSrc.includes('function hasModulePerm(mod, act)'), 'firestore.rules defines strict default-deny hasModulePerm(mod, act)');
  assert(rulesSrc.includes('function hasSubModulePerm(mod, sub, act)'), 'firestore.rules defines strict default-deny hasSubModulePerm(mod, sub, act)');
  assert(rulesSrc.includes('function isFarmScoped()') && rulesSrc.includes('function isFarmIdScoped()'), 'firestore.rules defines static-analyzer-safe list farm scope helpers');
  assert(
    rulesSrc.includes("hasOnly(['lastLogin', 'lastUpdated', 'lastPasswordChange'])") &&
      rulesSrc.includes("get('permissionVersion', 1) == resource.data.get('permissionVersion', 1)"),
    'firestore.rules restricts non-PM Users self-updates to timestamps & locks permissionVersion'
  );
  assert(
    rulesSrc.includes('allow list: if isProductionManager() || (request.query.limit != null && request.query.limit <= 1);') &&
      rulesSrc.includes('allow delete: if isProductionManager();'),
    'firestore.rules hardens Users list (limit <= 1) and delete (PM only)'
  );
  assert(
    !rulesSrc.includes("getUserData().get('assignedFarmId', '') == ''"),
    'firestore.rules has no empty assignedFarmId All-Farms bypass vulnerability'
  );
  assert(
    rulesSrc.includes("affectedKeys().hasOnly(['dutyStatus', 'employeeStatus', 'lastUpdated'])"),
    'firestore.rules allows dutyStatus updates alongside leave workflow permissions'
  );
  assert(
    /match \/EmployeeQuotas\/\{quotaId\}[\s\S]*?allow create:[\s\S]*?hasSubModulePerm\('leaves', 'assign_leave', 'assign'\)/.test(rulesSrc),
    'firestore.rules allows EmployeeQuotas creation during leave assignment via v2 submodule rule'
  );
  assert(
    rulesSrc.includes('exists(userDocPath())'),
    'firestore.rules guards getUserData() with exists(userDocPath()) before reading Users/{uid}'
  );

  console.log(`\n================================================================`);
  console.log(`ALL ${passed}/${total} SYSTEM-WIDE AUTHORIZATION & FARM SCOPE TESTS PASSED!`);
  console.log(`================================================================\n`);
}

runSuite();
