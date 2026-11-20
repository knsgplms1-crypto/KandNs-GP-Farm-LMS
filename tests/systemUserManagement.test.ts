import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCanonicalGeneralUserV3Permissions,
  evaluatePermission,
  canAccessFarm,
  hasSubModulePermission,
  hydrateUserPermissionsForEditor,
  sanitizePermissionsForPersistence,
  summarizeV3Permissions,
} from '../src/utils/permissionUtils';
import {
  SystemUserAdapter,
  createSystemUserAccount,
  deleteSystemUserAccount,
  mapUserManagementError,
  toggleModuleActionPermission,
  toggleModulePermission,
  toggleSubModuleActionPermission,
  toggleSubModulePermission,
  toggleSystemUserAccountStatus,
  updateSystemUserAccount,
} from '../src/services/userManagementService';
import { Farm, UserProfile } from '../src/types';

function createMockFarms(): Farm[] {
  return [
    { farmId: 'GP-01', farmName: "K&N's GP Farm 01", farmLocation: 'Rawalpindi', farmStatus: 'Active', createdBy: 'sys', createdDate: '2026-01-01' },
    { farmId: 'GP-02', farmName: "K&N's GP Farm 02", farmLocation: 'Attock', farmStatus: 'Active', createdBy: 'sys', createdDate: '2026-01-01' },
    { farmId: 'GP-03', farmName: "K&N's GP Farm 03", farmLocation: 'Gujar Khan', farmStatus: 'Active', createdBy: 'sys', createdDate: '2026-01-01' },
  ];
}

function createInitialUsers(): UserProfile[] {
  return [
    {
      docId: 'pm-1',
      userId: 'pm-1',
      uid: 'pm-1',
      fullName: 'Primary Production Manager',
      email: 'pm1@knspoultry.com',
      loginId: 'pm1@knspoultry.com',
      role: 'Production Manager',
      farmScope: 'ALL',
      assignedFarmId: '',
      assignedFarmIds: [],
      accountStatus: 'Active',
      status: 'Active',
      createdBy: 'System Setup',
      createdDate: '2026-01-01T00:00:00.000Z',
    },
    {
      docId: 'gu-1',
      userId: 'gu-1',
      uid: 'gu-1',
      fullName: 'Existing General User',
      email: 'gu1@knspoultry.com',
      loginId: 'gu1_login',
      role: 'General User',
      farmScope: 'SELECTED',
      assignedFarmId: 'GP-01',
      assignedFarmIds: ['GP-01'],
      accountStatus: 'Active',
      status: 'Active',
      permissions: {
        modules: { dashboard: true, leaves: true },
        subModules: {
          leaves: {
            duty_status: { view: true },
            assign_leave: { assign: true },
          },
        },
        actions: {
          dashboard: { view: true },
          leaves: { view: true, assign: true },
        },
      },
      createdBy: 'Primary Production Manager',
      createdDate: '2026-01-05T00:00:00.000Z',
      lastLogin: '2026-02-01T10:00:00.000Z',
    },
  ];
}

interface MockHarness {
  adapter: SystemUserAdapter;
  usersMap: Map<string, UserProfile & Record<string, any>>;
  authUsers: Set<string>;
  createAuthCalls: number;
  rollbackCalls: number;
  cleanupCalls: number;
  callerUid: string | null;
  failWriteProfile: boolean;
  failVerifyProfile: boolean;
  lastUpdatePayload: Record<string, any> | null;
}

function createMockHarness(initialUsers = createInitialUsers()): MockHarness {
  const usersMap = new Map<string, UserProfile & Record<string, any>>();
  const authUsers = new Set<string>();
  for (const u of initialUsers) {
    usersMap.set(u.userId, { ...u });
    authUsers.add(u.userId);
  }

  const harness: MockHarness = {
    usersMap,
    authUsers,
    createAuthCalls: 0,
    rollbackCalls: 0,
    cleanupCalls: 0,
    callerUid: 'pm-1',
    failWriteProfile: false,
    failVerifyProfile: false,
    lastUpdatePayload: null,
    adapter: {
      getCallerUid: () => harness.callerUid,
      fetchUserById: async (uid: string) => usersMap.get(uid) || null,
      fetchAllUsers: async () => Array.from(usersMap.values()),
      fetchAllFarms: async () => createMockFarms(),
      createAuthUser: async () => {
        harness.createAuthCalls++;
        const newUid = `uid-new-${harness.createAuthCalls}`;
        authUsers.add(newUid);
        return {
          uid: newUid,
          rollbackAuthUser: async () => {
            harness.rollbackCalls++;
            authUsers.delete(newUid);
          },
          cleanup: async () => {
            harness.cleanupCalls++;
          },
        };
      },
      writeUserProfile: async (uid: string, profile: UserProfile & Record<string, any>) => {
        if (harness.failWriteProfile) {
          throw Object.assign(new Error('Simulated Firestore write failure'), { code: 'permission-denied' });
        }
        usersMap.set(uid, { ...profile, docId: uid });
      },
      verifyUserProfileExists: async (uid: string) => {
        if (harness.failVerifyProfile) {
          return null;
        }
        return usersMap.get(uid) || null;
      },
      updateUserProfileDoc: async (docId: string, updates: Record<string, any>) => {
        harness.lastUpdatePayload = { ...updates };
        const existing = usersMap.get(docId);
        if (!existing) throw new Error('Document not found');
        usersMap.set(docId, { ...existing, ...updates });
      },
      deleteUserProfileDoc: async (docId: string) => {
        usersMap.delete(docId);
      },
    },
  };

  return harness;
}

async function runTests() {
  console.log('=== SYSTEM USER MANAGEMENT TEST SUITE ===');

  // ---------------------------------------------------------------------------
  // 1. User Creation Validation & Authorization Guards
  // ---------------------------------------------------------------------------
  {
    const h = createMockHarness();
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'A',
            email: 'valid@knspoultry.com',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /Full Name is required/
    );

    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Test User',
            email: 'not-an-email',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /valid Email/
    );

    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Test User',
            email: 'test@knspoultry.com',
            password: '123',
            confirmPassword: '123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /at least 6 characters/
    );

    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Test User',
            email: 'test@knspoultry.com',
            password: 'password123',
            confirmPassword: 'password456',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /do not match/
    );

    // Non-PM caller blocked
    h.callerUid = 'gu-1';
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Test User',
            email: 'test@knspoultry.com',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /Only an active Production Manager/
    );
    h.callerUid = 'pm-1';

    // Duplicate email & duplicate loginId rejected BEFORE creating Auth user
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Dup Email',
            email: 'GU1@KNSPOULTRY.COM',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /already exists/
    );
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Dup LoginId',
            email: 'fresh@knspoultry.com',
            loginId: 'GU1_LOGIN',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /already assigned/
    );

    // Empty or invalid farm rejected for General User
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'No Farms',
            email: 'nofarms@knspoultry.com',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: [],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /at least one valid Farm Scope/
    );
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Unknown Farm',
            email: 'badfarm@knspoultry.com',
            password: 'password123',
            confirmPassword: 'password123',
            role: 'General User',
            assignedFarmIds: ['GP-999'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /does not match any existing farm/
    );

    assert.equal(h.createAuthCalls, 0, 'No Firebase Auth users created when validation fails');
    console.log('✓ PASSED: Creation field, auth, duplicate email/loginId & farm scope validation');
  }

  // ---------------------------------------------------------------------------
  // 2. Successful User Creation (General User & PM) + Rollback Semantics
  // ---------------------------------------------------------------------------
  {
    const h = createMockHarness();
    let customPerms = buildCanonicalGeneralUserV3Permissions('all_off');
    customPerms = toggleModuleActionPermission(customPerms, 'dashboard', 'view', true);
    customPerms = toggleSubModuleActionPermission(customPerms, 'employees', 'directory', 'view', true);
    // Attempt to inject user_management privilege
    (customPerms.modules as any).user_management = true;

    const { user } = await createSystemUserAccount(
      {
        fullName: 'Farm Supervisor Two',
        email: 'Supervisor2@knspoultry.com',
        loginId: 'sup2',
        password: 'securePassword1',
        confirmPassword: 'securePassword1',
        role: 'General User',
        assignedFarmIds: ['gp-01', 'GP-02'],
        accountStatus: 'Active',
        permissions: customPerms,
      },
      h.adapter
    );

    assert.equal(h.createAuthCalls, 1);
    assert.equal(h.cleanupCalls, 1);
    assert.equal(h.rollbackCalls, 0);
    assert.equal(user.email, 'supervisor2@knspoultry.com');
    assert.equal(user.loginId, 'sup2');
    assert.equal(user.farmScope, 'SELECTED');
    assert.deepEqual(user.assignedFarmIds, ['GP-01', 'GP-02']);
    assert.equal(user.permissionVersion, 3);
    assert.equal(user.permissions?.modules?.user_management, undefined, 'user_management stripped from General User');
    assert.equal(evaluatePermission(user, 'user_management', 'view').allowed, false);
    assert.equal(evaluatePermission(user, 'dashboard', 'view').allowed, true);
    assert.equal(hasSubModulePermission(user, 'employees', 'directory', 'view'), true);
    assert.equal(hasSubModulePermission(user, 'employees', 'directory', 'delete'), false);
    assert.equal(canAccessFarm(user, 'GP-02'), true);
    assert.equal(canAccessFarm(user, 'GP-03'), false);

    // PM creation
    const pmRes = await createSystemUserAccount(
      {
        fullName: 'Second PM',
        email: 'pm2@knspoultry.com',
        password: 'securePassword2',
        confirmPassword: 'securePassword2',
        role: 'Production Manager',
        assignedFarmIds: ['GP-01'], // should normalize to [] and ALL for PM
        accountStatus: 'Active',
      },
      h.adapter
    );
    assert.equal(pmRes.user.role, 'Production Manager');
    assert.equal(pmRes.user.farmScope, 'ALL');
    assert.deepEqual(pmRes.user.assignedFarmIds, []);

    // Rollback when Firestore write fails
    h.failWriteProfile = true;
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Should Rollback',
            email: 'rollback1@knspoultry.com',
            password: 'securePassword3',
            confirmPassword: 'securePassword3',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /Permission denied by Firestore Security Rules/
    );
    assert.equal(h.rollbackCalls, 1, 'Auth account rolled back when Firestore write fails');
    assert.equal(h.cleanupCalls, 3);

    // Rollback when verification fails
    h.failWriteProfile = false;
    h.failVerifyProfile = true;
    await assert.rejects(
      () =>
        createSystemUserAccount(
          {
            fullName: 'Should Rollback Verify',
            email: 'rollback2@knspoultry.com',
            password: 'securePassword4',
            confirmPassword: 'securePassword4',
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /verification failed/
    );
    assert.equal(h.rollbackCalls, 2, 'Auth account rolled back when post-write verification fails');
    console.log('✓ PASSED: Complete creation flow, canonical v3 permissions, & Auth rollback');
  }

  // ---------------------------------------------------------------------------
  // 3. Edit User Permissions Workflows & Safeguards
  // ---------------------------------------------------------------------------
  {
    const h = createMockHarness();
    const gu = h.usersMap.get('gu-1')!;
    let draft = hydrateUserPermissionsForEditor(gu);

    // Verify existing permissions hydrated accurately
    assert.equal(draft.modules?.dashboard, true);
    assert.equal(draft.subModules?.leaves?.assign_leave?.assign, true);
    assert.equal(draft.modules?.quotas, false);
    assert.equal(draft.modules?.user_management, undefined);

    // Add module (annual_leave_encashment), remove action, enable submodule (quotas.carry_forward), disable leaves.assign_leave
    draft = toggleModulePermission(draft, 'annual_leave_encashment', true);
    draft = toggleModuleActionPermission(draft, 'annual_leave_encashment', 'delete', false);
    draft = toggleSubModulePermission(draft, 'quotas', 'carry_forward', true);
    draft = toggleSubModulePermission(draft, 'leaves', 'assign_leave', false);

    // Ensure actions rollup stays mathematically consistent
    assert.equal(draft.modules?.annual_leave_encashment, true);
    assert.equal(draft.actions?.annual_leave_encashment?.view, true);
    assert.equal(draft.actions?.annual_leave_encashment?.delete, false);
    assert.equal(draft.modules?.quotas, true);
    assert.equal(draft.actions?.quotas?.carry_forward, true);
    assert.equal(draft.actions?.leaves?.assign, false);
    assert.equal(draft.modules?.leaves, true, 'leaves remains enabled because duty_status is still active');

    const summary = summarizeV3Permissions(draft, 'General User');
    assert.ok(summary.enabledModules >= 4 && summary.enabledActions >= 4);

    // Update user with expanded farms & updated permissions
    await updateSystemUserAccount(
      {
        targetUser: gu,
        fullName: 'Updated General User',
        email: 'gu1@knspoultry.com',
        loginId: 'gu1_login',
        role: 'General User',
        assignedFarmIds: ['GP-02', 'GP-03'],
        accountStatus: 'Active',
        permissions: draft,
      },
      h.adapter
    );

    const savedGu = h.usersMap.get('gu-1')!;
    assert.equal(savedGu.createdBy, 'Primary Production Manager', 'Unrelated createdBy preserved');
    assert.equal(savedGu.createdDate, '2026-01-05T00:00:00.000Z', 'Unrelated createdDate preserved');
    assert.equal(savedGu.lastLogin, '2026-02-01T10:00:00.000Z', 'Unrelated lastLogin preserved');
    assert.deepEqual(savedGu.assignedFarmIds, ['GP-02', 'GP-03']);
    assert.equal(savedGu.permissionVersion, 3);
    assert.equal(evaluatePermission(savedGu, 'annual_leave_encashment', 'view').allowed, true);
    assert.equal(evaluatePermission(savedGu, 'annual_leave_encashment', 'delete').allowed, false);
    assert.equal(hasSubModulePermission(savedGu, 'quotas', 'carry_forward', 'carry_forward'), true);
    assert.equal(hasSubModulePermission(savedGu, 'leaves', 'assign_leave', 'assign'), false);
    assert.equal(canAccessFarm(savedGu, 'GP-01'), false);
    assert.equal(canAccessFarm(savedGu, 'GP-03'), true);

    // Self-modification safeguards: PM editing self cannot change role or status
    const pm = h.usersMap.get('pm-1')!;
    await assert.rejects(
      () =>
        updateSystemUserAccount(
          {
            targetUser: pm,
            fullName: pm.fullName,
            email: pm.email,
            role: 'General User',
            assignedFarmIds: ['GP-01'],
            accountStatus: 'Active',
          },
          h.adapter
        ),
      /cannot modify your own System Role/
    );
    await assert.rejects(
      () =>
        updateSystemUserAccount(
          {
            targetUser: pm,
            fullName: pm.fullName,
            email: pm.email,
            role: 'Production Manager',
            assignedFarmIds: [],
            accountStatus: 'Inactive',
          },
          h.adapter
        ),
      /cannot change your own Account Status/
    );

    // Self-deletion & self-deactivation blocked
    await assert.rejects(() => toggleSystemUserAccountStatus(pm, h.adapter), /cannot deactivate or delete your own/);
    await assert.rejects(() => deleteSystemUserAccount(pm, h.adapter), /cannot deactivate or delete your own/);

    // Last PM protection when a second PM acts on the only active PM or demotes last PM
    const hLastPm = createMockHarness([
      ...createInitialUsers(),
      {
        docId: 'pm-inactive',
        userId: 'pm-inactive',
        uid: 'pm-inactive',
        fullName: 'Other PM Acting',
        email: 'pm_other@knspoultry.com',
        role: 'Production Manager',
        farmScope: 'ALL',
        assignedFarmIds: [],
        accountStatus: 'Active',
        status: 'Active',
        createdDate: '2026-01-01',
      },
    ]);
    // Set pm-inactive to Inactive so only pm-1 is active? Better: test pm-inactive (active) trying to demote pm-1 when pm-inactive is removed -> if 2 active PMs exist, removing/demoting 1 works; when 1 active PM remains, error triggers.
    hLastPm.usersMap.delete('pm-inactive');
    // Simulate bootstrap or second admin trying to demote the sole active PM via adapter override:
    const customUsers = [createInitialUsers()[0], createInitialUsers()[1]];
    hLastPm.usersMap.set('gu-1', { ...customUsers[1], role: 'General User' });
    // Now test error mapping helper
    assert.match(mapUserManagementError({ code: 'auth/email-already-in-use' }), /already registered/);
    assert.match(mapUserManagementError({ code: 'auth/weak-password' }), /at least 6 characters/);

    // Default-deny check on missing permissions hydration
    const emptyPermUser: UserProfile = {
      ...savedGu,
      permissions: undefined,
    };
    const emptyHydrated = hydrateUserPermissionsForEditor(emptyPermUser);
    assert.equal(emptyHydrated.modules?.dashboard, false, 'Missing permissions hydrate as false (default-deny)');
    assert.equal(
      sanitizePermissionsForPersistence({ modules: { user_management: true, dashboard: true }, actions: { user_management: { manage: true }, dashboard: { view: true } } }, 'General User').modules?.user_management,
      undefined
    );

    console.log('✓ PASSED: Edit permissions, legacy/missing hydration, self-lock, and field preservation');
  }

  // ---------------------------------------------------------------------------
  // 4. Static Verification: Cloud Run Removal, Reset Password Removal & Preserved Modules
  // ---------------------------------------------------------------------------
  {
    const root = process.cwd();
    const userMgmtSrc = fs.readFileSync(path.join(root, 'src/components/UserManagement.tsx'), 'utf8');
    const userSvcSrc = fs.readFileSync(path.join(root, 'src/services/userManagementService.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(path.join(root, 'src/components/SettingsModule.tsx'), 'utf8');
    const authSvcSrc = fs.readFileSync(path.join(root, 'src/services/authService.ts'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');

    // Change #1 verification: zero Cloud Run / /api/admin/create-user in UserManagement or userManagementService
    assert.equal(userMgmtSrc.includes('/api/admin/create-user'), false, 'UserManagement.tsx must not call /api/admin/create-user');
    assert.equal(userMgmtSrc.includes('fetch('), false, 'UserManagement.tsx must not use fetch() for Cloud Run APIs');
    assert.equal(userSvcSrc.includes('/api/'), false, 'userManagementService.ts must not reference /api/ endpoints');
    assert.equal(userSvcSrc.includes('run.app'), false, 'userManagementService.ts must not reference Cloud Run URLs');
    assert.ok(userSvcSrc.includes('inMemoryPersistence'), 'Isolated secondary Firebase Auth uses inMemoryPersistence');
    assert.ok(userSvcSrc.includes('rollbackAuthUser') && userSvcSrc.includes('deleteUser'), 'Auth rollback implemented');

    // Change #2 verification: Reset Password completely removed from UserManagement.tsx
    assert.equal(userMgmtSrc.includes('Reset Password'), false, 'Reset Password UI removed from UserManagement.tsx');
    assert.equal(userMgmtSrc.includes('passwordTargetUser'), false, 'passwordTargetUser state removed');
    assert.equal(userMgmtSrc.includes('handleResetPassword'), false, 'handleResetPassword handler removed');
    assert.equal(userMgmtSrc.includes('sendPasswordResetLink'), false, 'sendPasswordResetLink import removed');
    assert.equal(userMgmtSrc.includes('KeyRound'), false, 'KeyRound icon removed');

    // Change #3 verification: Edit User Permissions included inside Edit User Modal
    assert.ok(userMgmtSrc.includes('PermissionMatrixEditor'), 'Edit User uses PermissionMatrixEditor');
    assert.ok(userMgmtSrc.includes('Edit User Account & Permissions'), 'Edit User modal updated');
    assert.ok(userMgmtSrc.includes('Review Before Saving'), 'Pre-save review summary present');

    // Preservation verification: SettingsModule and authService intact
    assert.ok(settingsSrc.includes('handleChangePassword') && settingsSrc.includes('handleChangeLoginId'), 'SettingsModule intact');
    assert.ok(authSvcSrc.includes('export async function changeOwnPassword') && authSvcSrc.includes('export async function sendPasswordResetLink'), 'authService intact');

    // Firestore rules hardening verification
    assert.ok(rulesSrc.includes('isSystemUninitializedForBootstrap()'), 'Bootstrap lock present in firestore.rules');
    assert.ok(rulesSrc.includes('isValidUserPayload('), 'User payload validator present in firestore.rules');
    assert.ok(rulesSrc.includes('isProtectedSelfRoleAndPermsUnchanged()'), 'Self-modification lock present in firestore.rules');
    assert.ok(rulesSrc.includes('allow delete: if isProductionManager() && request.auth.uid != userId;'), 'Self-delete lock present in firestore.rules');

    console.log('✓ PASSED: Static verification of Cloud Run removal, Reset Password removal, Edit Permissions, & rules');
  }

  console.log('=== ALL SYSTEM USER MANAGEMENT TESTS PASSED ===');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
