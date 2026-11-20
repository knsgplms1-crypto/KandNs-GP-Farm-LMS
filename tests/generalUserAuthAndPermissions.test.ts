import fs from 'node:fs';
import path from 'node:path';
import {
  buildDefaultGeneralUserPermissionsMap,
  buildProvisionedUserProfile,
  canAccessFarm,
  evaluatePermission,
  filterByAccessibleFarm,
  filterByActiveFarmScope,
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  getUserAssignedFarmIds,
  hasAllFarmsAccess,
  hasAnyModulePermission,
  hasPermission,
  hasSubModulePermission,
  isGeneralUser,
  isInActiveFarmScope,
  isProductionManager,
  normalizeSelectedFarmId,
  resolveFullPermissionMatrix,
} from '../src/utils/permissionUtils';
import { UserProfile } from '../src/types';

function makePmUser(): UserProfile {
  return {
    userId: 'pm-1',
    uid: 'pm-1',
    fullName: 'Master PM',
    email: 'pm@farm.local',
    loginId: 'PM01',
    designation: 'Production Manager',
    role: 'Production Manager',
    farmScope: 'ALL',
    assignedFarmId: '',
    assignedFarmIds: [],
    permissions: {},
    accountStatus: 'Active',
    createdBy: 'System',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
  };
}

function makeGeneralUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: 'gu-1',
    uid: 'gu-1',
    fullName: 'General User One',
    email: 'gu1@farm.local',
    loginId: 'GU01',
    designation: 'General User',
    role: 'General User',
    farmScope: 'SELECTED',
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'GP-02'],
    permissions: {
      modules: {
        dashboard: true,
        employees: true,
        leaves: true,
        quotas: false,
        attendance: true,
        annual_leave_encashment: false,
        farms: false,
        leave_types: false,
        designations: false,
        calculators: true,
        backup_restore: false,
        website_settings: false,
        user_management: false,
      },
      subModules: {
        employees: {
          directory: true,
          farm_transfer: false,
        },
        leaves: {
          duty_status: true,
          assign_leave: true,
          leave_balances: true,
          active_leaves: true,
          leave_transactions: false,
          leave_closure: true,
          islamic_holidays: false,
          monthly_off_config: false,
        },
        quotas: {
          quota_dashboard: true, // Stale true while quotas module is false!
          employee_quota_setup: true,
          carry_forward: false,
          financial_years: false,
        },
        attendance: {
          attendance_dashboard: true,
          create_view_attendance: true,
          attendance_settings: false,
        },
      },
      actions: {
        dashboard: { view: true },
        employees: { view: true, add: true, edit: false, delete: false, transfer: true, export: true, import: false },
        leaves: {
          view: true,
          assign: true,
          edit: false,
          extend: false,
          close: true,
          delete: false,
          manage_islamic_holidays: true, // Stale true while islamic_holidays subModule is false!
          manage_monthly_off: false,
        },
        quotas: { view: true, setup: true, adjust: true, carry_forward: false, manage_fy: false },
        attendance: { view: true, create: true, edit: true, finalize: false, delete: false, export: true, settings: false },
        annual_leave_encashment: { view: false, add: false, delete: false },
        farms: { view: false, add: false, edit: false, delete: false, toggle_status: false },
        leave_types: { view: false, manage: false },
        designations: { view: false, manage: false },
        calculators: { view: true },
        backup_restore: { export: false, restore: false },
        website_settings: { manage: false },
      },
    },
    accountStatus: 'Active',
    createdBy: 'pm-1',
    createdDate: '2026-01-01T00:00:00.000Z',
    lastUpdated: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function runGeneralUserAuthAndPermissionTests() {
  console.log('=== GENERAL USER AUTH, MULTI-FARM SCOPE & CENTRALIZED PERMISSION TEST SUITE ===');
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName}`);
      failed++;
    }
  }

  const rootDir = path.resolve(process.cwd());

  // ---------------------------------------------------------------------------
  // GROUP A: Production Manager Regression
  // ---------------------------------------------------------------------------
  const pm = makePmUser();
  assert(isProductionManager(pm) && !isGeneralUser(pm), 'A1: PM role detection accurate');
  assert(hasAllFarmsAccess(pm), 'A2: PM retains ALL farms access');
  assert(canAccessFarm(pm, 'GP-99'), 'A3: PM can access any farm');
  assert(normalizeSelectedFarmId(pm, '') === 'ALL', 'A4: PM defaults to ALL farm view');
  assert(getEffectiveFarmScopeIds(pm, 'ALL') === 'ALL', 'A5: PM effective farm scope is ALL');
  assert(hasPermission(pm, 'user_management', 'manage'), 'A6: PM retains user_management access');
  assert(hasPermission(pm, 'dashboard', 'view'), 'A7: PM retains dashboard access');

  // ---------------------------------------------------------------------------
  // GROUP B: Multi-Farm Scope (0, 1, 2, 3+ Farms)
  // ---------------------------------------------------------------------------
  const guZero = makeGeneralUser({ assignedFarmId: '', assignedFarmIds: [], farmScope: 'SELECTED' });
  assert(getUserAssignedFarmIds(guZero).length === 0, 'B1: General User with 0 farms resolves empty list (no ALL fallback)');
  assert(normalizeSelectedFarmId(guZero, 'ALL') === '', 'B2: General User with 0 farms normalizes to empty string');
  assert(
    Array.isArray(getEffectiveFarmScopeIds(guZero, 'ALL_ASSIGNED')) &&
      getEffectiveFarmScopeIds(guZero, 'ALL_ASSIGNED').length === 0,
    'B3: General User with 0 farms fails closed on effective scope'
  );
  assert(!canAccessFarm(guZero, 'GP-01'), 'B4: General User with 0 farms denied access to GP-01');
  assert(!isInActiveFarmScope(guZero, 'ALL_ASSIGNED', 'GP-01'), 'B5: General User with 0 farms excluded from active scope');

  const guOne = makeGeneralUser({ assignedFarmId: 'GP-02', assignedFarmIds: ['GP-02'] });
  assert(normalizeSelectedFarmId(guOne, '') === 'GP-02', 'B6: Single-farm General User defaults to assigned GP-02');
  assert(normalizeSelectedFarmId(guOne, 'ALL_ASSIGNED') === 'GP-02', 'B7: Single-farm General User clamps ALL_ASSIGNED to GP-02');
  const effOne = getEffectiveFarmScopeIds(guOne, 'GP-02');
  assert(Array.isArray(effOne) && effOne.length === 1 && effOne[0] === 'GP-02', 'B8: Single-farm effective scope = [GP-02]');
  assert(canAccessFarm(guOne, 'gp-02') && !canAccessFarm(guOne, 'GP-01'), 'B9: Single-farm case-insensitive match & unassigned farm blocked');

  const guTwo = makeGeneralUser({ assignedFarmId: 'GP-01', assignedFarmIds: ['GP-01', 'GP-02'] });
  assert(!hasAllFarmsAccess(guTwo), 'B10: Multi-farm General User never receives company-wide ALL');
  assert(normalizeSelectedFarmId(guTwo, '') === 'ALL_ASSIGNED', 'B11: Two-farm General User defaults to ALL_ASSIGNED');
  assert(normalizeSelectedFarmId(guTwo, 'ALL') === 'ALL_ASSIGNED', 'B12: Two-farm General User converts legacy ALL to ALL_ASSIGNED');
  assert(normalizeSelectedFarmId(guTwo, 'GP-03') === 'ALL_ASSIGNED', 'B13: Two-farm General User clamps unauthorized GP-03 to ALL_ASSIGNED');
  const effTwoAll = getEffectiveFarmScopeIds(guTwo, 'ALL_ASSIGNED');
  assert(
    Array.isArray(effTwoAll) && effTwoAll.join(',') === 'GP-01,GP-02',
    'B14: Two-farm ALL_ASSIGNED effective scope returns [GP-01, GP-02]'
  );
  const effTwoSingle = getEffectiveFarmScopeIds(guTwo, 'GP-02');
  assert(
    Array.isArray(effTwoSingle) && effTwoSingle.length === 1 && effTwoSingle[0] === 'GP-02',
    'B15: Two-farm switching to GP-02 narrows scope to [GP-02]'
  );
  const effTwoUnauth = getEffectiveFarmScopeIds(guTwo, 'GP-03');
  assert(Array.isArray(effTwoUnauth) && effTwoUnauth.length === 0, 'B16: Selecting unassigned farm fails closed with []');

  const guMany = makeGeneralUser({ assignedFarmIds: ['GP-01', 'GP-02', 'GP-03', 'GP-04'] });
  const effMany = getEffectiveFarmScopeIds(guMany, 'ALL_ASSIGNED');
  assert(
    Array.isArray(effMany) && effMany.length === 4 && canAccessFarm(guMany, 'GP-04') && !canAccessFarm(guMany, 'GP-05'),
    'B17: Multi-farm (4 farms) grants GP-01..GP-04 and blocks GP-05'
  );

  // Scoped record filtering & fail-closed empty farmId
  assert(!isInActiveFarmScope(guTwo, 'ALL_ASSIGNED', ''), 'B18: Empty targetFarmId fails closed for General User');
  assert(isInActiveFarmScope(guTwo, 'ALL_ASSIGNED', 'GP-01') && isInActiveFarmScope(guTwo, 'ALL_ASSIGNED', 'GP-02'), 'B19: Assigned farms pass under ALL_ASSIGNED');
  assert(!isInActiveFarmScope(guTwo, 'ALL_ASSIGNED', 'GP-03'), 'B20: Unassigned GP-03 rejected under ALL_ASSIGNED');
  assert(!isInActiveFarmScope(guTwo, 'GP-01', 'GP-02'), 'B21: Switching selector to GP-01 excludes GP-02 records');

  const sampleRecords = [
    { id: '1', farm: 'GP-01' },
    { id: '2', farm: 'gp-02' },
    { id: '3', farm: 'GP-03' },
    { id: '4', farm: '' },
  ];
  const filteredAll = filterByActiveFarmScope(sampleRecords, guTwo, 'ALL_ASSIGNED', (r) => r.farm);
  assert(filteredAll.map((r) => r.id).join(',') === '1,2', 'B22: filterByActiveFarmScope keeps only GP-01 & GP-02 under ALL_ASSIGNED');
  const filteredOne = filterByActiveFarmScope(sampleRecords, guTwo, 'GP-02', (r) => r.farm);
  assert(filteredOne.map((r) => r.id).join(',') === '2', 'B23: filterByActiveFarmScope narrows to GP-02 when GP-02 selected');
  const accessibleRecs = filterByAccessibleFarm(sampleRecords, guTwo, (r) => r.farm);
  assert(accessibleRecs.map((r) => r.id).join(',') === '1,2', 'B24: filterByAccessibleFarm excludes GP-03 & blank farm');
  const farmList = [{ farmId: 'GP-01' }, { farmId: 'GP-02' }, { farmId: 'GP-03' }];
  assert(getAccessibleFarms(guTwo, farmList).map((f) => f.farmId).join(',') === 'GP-01,GP-02', 'B25: getAccessibleFarms filters farm list strictly');

  // ---------------------------------------------------------------------------
  // GROUP C: Centralized Permission Enforcement & Hierarchy
  // ---------------------------------------------------------------------------
  assert(hasPermission(guTwo, 'dashboard', 'view'), 'C1: dashboard.view allowed when explicitly enabled');
  assert(hasAnyModulePermission(guTwo, 'dashboard'), 'C2: hasAnyModulePermission true for dashboard');

  // Module OFF cascade (quotas has stale subModules/actions true, but modules.quotas === false)
  assert(!hasAnyModulePermission(guTwo, 'quotas'), 'C3: Module OFF overrides stale submodules/actions');
  assert(!hasPermission(guTwo, 'quotas', 'view'), 'C4: quotas.view denied when modules.quotas === false');
  assert(!hasSubModulePermission(guTwo, 'quotas', 'quota_dashboard', 'view'), 'C5: quotas.quota_dashboard.view denied when modules.quotas === false');
  assert(!hasSubModulePermission(guTwo, 'quotas', 'employee_quota_setup', 'setup'), 'C6: quotas.employee_quota_setup.setup denied when modules.quotas === false');

  // Submodule rollup & independence
  assert(hasSubModulePermission(guTwo, 'employees', 'directory', 'view'), 'C7: employees.directory.view allowed');
  assert(hasSubModulePermission(guTwo, 'employees', 'directory', 'add'), 'C8: employees.directory.add allowed');
  assert(!hasSubModulePermission(guTwo, 'employees', 'directory', 'edit'), 'C9: employees.directory.edit denied');
  assert(!hasSubModulePermission(guTwo, 'employees', 'farm_transfer', 'transfer'), 'C10: employees.farm_transfer.transfer denied when farm_transfer subModule is false despite stale action');
  assert(!hasPermission(guTwo, 'employees', 'transfer'), 'C11: module+action employees.transfer denied via submodule rollup when farm_transfer subModule is false');

  assert(hasSubModulePermission(guTwo, 'leaves', 'duty_status', 'view'), 'C12: leaves.duty_status.view allowed');
  assert(hasSubModulePermission(guTwo, 'leaves', 'active_leaves', 'view'), 'C13: leaves.active_leaves.view allowed');
  assert(!hasSubModulePermission(guTwo, 'leaves', 'leave_transactions', 'view'), 'C14: leaves.leave_transactions.view denied when leave_transactions subModule is false');
  assert(!hasSubModulePermission(guTwo, 'leaves', 'islamic_holidays', 'manage_islamic_holidays'), 'C15: leaves.islamic_holidays denied despite stale action');
  assert(!hasPermission(guTwo, 'leaves', 'manage_islamic_holidays'), 'C16: module+action leaves.manage_islamic_holidays denied via submodule rollup');
  assert(hasPermission(guTwo, 'leaves', 'view'), 'C17: leaves.view allowed because duty_status & active_leaves are enabled');

  // Farm context check inside evaluatePermission
  assert(evaluatePermission(guTwo, 'employees', 'add', { farmId: 'GP-01' }).allowed, 'C18: evaluatePermission allows authorized farm context GP-01');
  assert(!evaluatePermission(guTwo, 'employees', 'add', { farmId: 'GP-03' }).allowed, 'C19: evaluatePermission rejects unauthorized farm context GP-03');

  // Strict PM-exclusive guard on user_management even if permissions attempt to spoof it
  const guSpoofPm = makeGeneralUser({
    permissions: {
      modules: { user_management: true, dashboard: true },
      subModules: {},
      actions: { user_management: { manage: true }, dashboard: { view: true } },
    },
  });
  const umEval = evaluatePermission(guSpoofPm, 'user_management', 'manage');
  assert(!umEval.allowed && umEval.reason === 'PM_EXCLUSIVE', 'C20: user_management strictly blocked for General User even if present in permissions');

  // Strict Default-Deny on missing/null/empty permissions
  const guNoPerms = makeGeneralUser({ permissions: undefined as any });
  assert(!hasPermission(guNoPerms, 'dashboard', 'view'), 'C21: Missing permissions strictly denied');
  assert(!hasAnyModulePermission(guNoPerms, 'leaves'), 'C22: Missing permissions hasAnyModulePermission strictly denied');
  const guEmptyPerms = makeGeneralUser({ permissions: {} });
  assert(!hasPermission(guEmptyPerms, 'dashboard', 'view'), 'C23: Empty permissions object strictly denied');

  const matrixNoPerms = resolveFullPermissionMatrix(guNoPerms);
  assert(matrixNoPerms.actions['dashboard']?.['view'] === false, 'C24: resolveFullPermissionMatrix defaults all permissions to false when missing');
  const matrixTwo = resolveFullPermissionMatrix(guTwo);
  assert(
    matrixTwo.actions['dashboard']?.['view'] === true &&
      matrixTwo.actions['quotas']?.['view'] === false &&
      matrixTwo.actions['user_management'] === undefined,
    'C25: resolveFullPermissionMatrix enforces v3 hierarchy & excludes user_management'
  );

  // Legacy v2 shape backward compatibility
  const guV2 = makeGeneralUser({
    permissions: {
      dashboard: { actions: { view: true } },
      employees: {
        subModules: {
          directory: { view: true, add: false },
          farm_transfer: { view: false, transfer: false },
        },
      },
    } as any,
  });
  assert(hasPermission(guV2, 'dashboard', 'view'), 'C26: Legacy v2 dashboard.view still supported');
  assert(hasSubModulePermission(guV2, 'employees', 'directory', 'view'), 'C27: Legacy v2 submodule view allowed');
  assert(!hasSubModulePermission(guV2, 'employees', 'directory', 'add'), 'C28: Legacy v2 submodule add denied');

  // ---------------------------------------------------------------------------
  // GROUP D: Account Status, Invalid Roles & Provisioning
  // ---------------------------------------------------------------------------
  const guInactive = makeGeneralUser({ accountStatus: 'Inactive' });
  const inactiveEval = evaluatePermission(guInactive, 'dashboard', 'view');
  assert(!inactiveEval.allowed && inactiveEval.reason === 'INACTIVE_ACCOUNT', 'D1: Inactive General User strictly denied');
  assert(!isGeneralUser(guInactive), 'D2: Inactive user is not treated as active General User');

  const invalidRoleUser = makeGeneralUser({ role: 'Office Clerk' as any, designation: 'Office Clerk' });
  const invalidEval = evaluatePermission(invalidRoleUser, 'dashboard', 'view');
  assert(!invalidEval.allowed && invalidEval.reason === 'INVALID_ROLE', 'D3: Unsupported role Office Clerk fails closed with INVALID_ROLE');

  const provisionedGu = buildProvisionedUserProfile({
    uid: 'u-new',
    fullName: 'New General User',
    email: 'newgu@farm.local',
    loginId: 'NEWGU',
    role: 'General User',
    assignedFarmIds: ['GP-01', 'GP-03'],
    permissions: buildDefaultGeneralUserPermissionsMap(),
  });
  assert(
    provisionedGu.role === 'General User' &&
      provisionedGu.farmScope === 'SELECTED' &&
      provisionedGu.assignedFarmIds?.join(',') === 'GP-01,GP-03',
    'D4: buildProvisionedUserProfile builds General User with SELECTED scope and preserved assignedFarmIds'
  );

  // ---------------------------------------------------------------------------
  // GROUP E: Static Codebase & Firestore Rules Audit
  // ---------------------------------------------------------------------------
  const authServiceSrc = fs.readFileSync(path.join(rootDir, 'src/services/authService.ts'), 'utf8');
  const authContextSrc = fs.readFileSync(path.join(rootDir, 'src/context/AuthContext.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
  const appLayoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/AppLayout.tsx'), 'utf8');
  const dashboardSrc = fs.readFileSync(path.join(rootDir, 'src/components/Dashboard.tsx'), 'utf8');
  const leaveMgmtSrc = fs.readFileSync(path.join(rootDir, 'src/components/LeaveManagement.tsx'), 'utf8');
  const encashSrc = fs.readFileSync(path.join(rootDir, 'src/components/encashment/AnnualLeaveEncashmentModule.tsx'), 'utf8');
  const empMgmtSrc = fs.readFileSync(path.join(rootDir, 'src/components/EmployeeManagement.tsx'), 'utf8');
  const adminSvcSrc = fs.readFileSync(path.join(rootDir, 'server/adminService.ts'), 'utf8');
  const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  const blueprintSrc = fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8');

  const obsoleteWarning = 'Access Denied: The system supports Production Manager accounts only';
  assert(
    !authServiceSrc.includes(obsoleteWarning) &&
      !authContextSrc.includes(obsoleteWarning) &&
      !adminSvcSrc.includes(obsoleteWarning),
    'E1: Obsolete Production-Manager-only warning removed from authService, AuthContext, and server/adminService'
  );
  assert(authServiceSrc.includes("'General User'"), 'E2: authService allows General User login');
  assert(authContextSrc.includes("'General User'"), 'E3: AuthContext hydrates General User profile');
  assert(!appSrc.includes('isProductionManager: true'), 'E4: App.tsx no longer hardcodes isProductionManager: true');
  assert(!appLayoutSrc.includes("'Office Clerk'"), 'E5: AppLayout.tsx removed obsolete Office Clerk fallback');

  const farmQueryUtilsSrc = fs.readFileSync(path.join(rootDir, 'src/utils/farmQueryUtils.ts'), 'utf8');

  assert(
    (dashboardSrc.includes("queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures'") ||
      (dashboardSrc.includes('fetchDashboardOperationalDataOptimized') &&
        farmQueryUtilsSrc.includes("'LeaveClosures'") &&
        farmQueryUtilsSrc.includes('isInActiveFarmScope'))) &&
      leaveMgmtSrc.includes("queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures'") &&
      encashSrc.includes("queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures'") &&
      empMgmtSrc.includes("queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures'"),
    'E6: LeaveClosures scoped across Dashboard (optimized fetch), LeaveManagement, Encashment, and EmployeeManagement'
  );
  assert(
    (dashboardSrc.includes('Promise.allSettled') || farmQueryUtilsSrc.includes('Promise.allSettled')) &&
      dashboardSrc.includes('failedSections'),
    'E7: Dashboard uses partial failure isolation without masking failed metrics as 0'
  );

  assert(
    adminSvcSrc.includes("'General User'") &&
      adminSvcSrc.includes("reqFarmRaw.toUpperCase() === 'ALL_ASSIGNED'") &&
      adminSvcSrc.includes('canAccessFarm(caller.userProfile, cleanFarmId)'),
    'E8: server/adminService supports General User auth/reconcile/update, ALL_ASSIGNED export, and farm dependency scoping'
  );

  assert(
    rulesSrc.includes('isProductionManager') &&
      rulesSrc.includes('hasAllFarmsAccess()') &&
      rulesSrc.includes('match /Farms/{farmId}') &&
      rulesSrc.includes('match /LeaveClosures/{returnId}'),
    'E9: firestore.rules enforces role permissions, PM-only ALL scope, active user Farms read, and scoped LeaveClosures list'
  );

  // ---------------------------------------------------------------------------
  // GROUP F: Leave Assignment Batch & Rules Consistency Regression
  // ---------------------------------------------------------------------------
  const guNestedSub = makeGeneralUser({
    assignedFarmId: 'GP-01',
    assignedFarmIds: ['GP-01', 'Katarian'],
    permissions: {
      modules: { leaves: true, employees: true },
      subModules: {
        leaves: {
          assign_leave: { assign: true },
          duty_status: { view: true },
        },
      },
      actions: {
        leaves: { view: true },
      },
    } as any,
  });
  assert(
    hasSubModulePermission(guNestedSub, 'leaves', 'assign_leave', 'assign'),
    'F1: TS permission engine allows v3 nested-map subModules[leaves][assign_leave][assign]'
  );
  assert(
    canAccessFarm(guNestedSub, 'KATARIAN'),
    'F2: TS farm scope matches mixed-case Katarian in multi-farm assignedFarmIds'
  );
  assert(
    rulesSrc.includes('docFarmId') &&
      rulesSrc.includes('isAssignedFarm') &&
      rulesSrc.includes('optionalFarmAllowed'),
    'F3: firestore.rules includes docFarmId, isAssignedFarm, and optionalFarmAllowed helpers'
  );

  const assignWizardSrc = fs.readFileSync(path.join(rootDir, 'src/components/leave/AssignLeaveWizard.tsx'), 'utf8');
  assert(
    assignWizardSrc.includes("userFarmId !== 'ALL_ASSIGNED'") &&
      assignWizardSrc.includes("getDoc(doc(db, 'LeavesTransactions', candidate))"),
    'F4: AssignLeaveWizard excludes ALL_ASSIGNED from targetEmpFarm fallback and checks LeavesTransactions in generateNextLeaveId'
  );
  assert(
    leaveMgmtSrc.includes('farmId: fd.farmId || d.id'),
    'F5: LeaveManagement falls back to Farms doc.id when farmId property is omitted'
  );

  // ---------------------------------------------------------------------------
  // GROUP G: Delete Leave Queries & Mixed Submodule Rules Regression
  // ---------------------------------------------------------------------------
  const deleteModalSrc = fs.readFileSync(path.join(rootDir, 'src/components/leave/modals/DeleteLeaveModal.tsx'), 'utf8');
  assert(
    !deleteModalSrc.includes("where('leaveId', '=='"),
    'G1: DeleteLeaveModal must not run unscoped where(leaveId) list queries on LeaveExtensions/LeaveClosures'
  );
  assert(
    deleteModalSrc.includes("collection(db, 'LeaveExtensions'), where('employeeId', '==', record.employeeId)") &&
      deleteModalSrc.includes("collection(db, 'LeaveClosures'), where('employeeId', '==', record.employeeId)"),
    'G2: DeleteLeaveModal uses employeeId-scoped queries for LeaveExtensions and LeaveClosures'
  );
  assert(
    deleteModalSrc.includes('remainingRecords.filter(') && deleteModalSrc.includes('empSnap.exists()'),
    'G3: DeleteLeaveModal evaluates otherActive from fresh remainingRecords and guards empSnap.exists()'
  );
  assert(
    rulesSrc.includes('function rawHasSubModulePerm') &&
      rulesSrc.includes('optionalFarmAllowed') &&
      rulesSrc.includes('existingEmpRefFarmAllowed'),
    'G4: firestore.rules supports secure granular permission evaluation and farm scope gating'
  );

  const guDeleteMixed = makeGeneralUser({
    assignedFarmId: 'Katarian',
    assignedFarmIds: ['Katarian'],
    permissions: {
      modules: { leaves: true },
      subModules: {
        leaves: {
          duty_status: false,
          active_leaves: { view: true, delete: true },
          leave_transactions: { view: true, delete: true },
        },
      },
      actions: {
        leaves: { view: true, delete: true },
      },
    } as any,
  });
  assert(
    hasSubModulePermission(guDeleteMixed, 'leaves', 'active_leaves', 'delete') &&
      hasSubModulePermission(guDeleteMixed, 'leaves', 'leave_transactions', 'delete'),
    'G5: TS permission engine allows active_leaves.delete and leave_transactions.delete with mixed boolean+nested-map subModules'
  );

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runGeneralUserAuthAndPermissionTests();
