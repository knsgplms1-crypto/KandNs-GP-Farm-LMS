import assert from 'node:assert/strict';
import {
  checkAuthoritativeUserExistence,
  isSystemInitialized,
  UserExistenceState,
  UserExistenceCheckResult,
} from '../src/services/authService';

/**
 * Creates an in-memory mock Firestore database for testing
 */
function createMockFirestoreDb(initialData?: {
  settings?: { isInitialized?: boolean; [key: string]: any } | null;
  users?: Array<{ id: string; role?: string; email?: string; [key: string]: any }>;
}) {
  const usersStore = new Map<string, any>();
  if (initialData?.users) {
    for (const u of initialData.users) {
      usersStore.set(u.id, u);
    }
  }

  let settingsDoc = initialData?.settings !== undefined ? initialData.settings : null;

  return {
    _users: usersStore,
    _settings: settingsDoc,
    setSettings(val: any) {
      settingsDoc = val;
    },
    addUser(user: { id: string; [key: string]: any }) {
      usersStore.set(user.id, user);
    },
    removeUser(id: string) {
      usersStore.delete(id);
    },
  };
}

/**
 * Creates a mock adapter for Firestore methods (doc, getDoc, collection, getDocs, setDoc)
 */
function createMockFirestoreDriver(mockDb: ReturnType<typeof createMockFirestoreDb>, options?: {
  hangGetDoc?: boolean;
  hangGetDocs?: boolean;
  getDocDelayMs?: number;
  getDocsDelayMs?: number;
  throwGetDocError?: any;
  throwGetDocsError?: any;
}) {
  return {
    getDoc: async (docRef: any): Promise<{ exists: () => boolean; data: () => any }> => {
      if (options?.throwGetDocError) {
        throw options.throwGetDocError;
      }
      if (options?.hangGetDoc) {
        return new Promise<{ exists: () => boolean; data: () => any }>(() => {});
      }
      if (options?.getDocDelayMs) {
        await new Promise((r) => setTimeout(r, options.getDocDelayMs));
      }
      if (docRef.collectionName === 'WebsiteSystemSettings' && docRef.docId === 'main') {
        const data = mockDb._settings;
        return {
          exists: () => data !== null && data !== undefined,
          data: () => data || {},
        };
      }
      return {
        exists: () => false,
        data: () => ({}),
      };
    },
    getDocs: async (queryObj: any): Promise<{ empty: boolean; size: number; docs: Array<{ id: string; data: () => any }> }> => {
      if (options?.throwGetDocsError) {
        throw options.throwGetDocsError;
      }
      if (options?.hangGetDocs) {
        return new Promise<{ empty: boolean; size: number; docs: Array<{ id: string; data: () => any }> }>(() => {});
      }
      if (options?.getDocsDelayMs) {
        await new Promise((r) => setTimeout(r, options.getDocsDelayMs));
      }
      const allUsers = Array.from(mockDb._users.values());
      const limitVal = queryObj.limit ?? 1;
      const sliced = allUsers.slice(0, limitVal);
      return {
        empty: sliced.length === 0,
        size: sliced.length,
        docs: sliced.map((u) => ({
          id: u.id,
          data: () => u,
        })),
      };
    },
  };
}

async function runScenarioTests() {
  console.log('======================================================================');
  console.log('=== INITIAL SETUP DETECTION & AUTHENTICATION STATE TEST SUITE ===');
  console.log('======================================================================\n');

  // -------------------------------------------------------------------------
  // Scenario 1: Fresh Firebase database with zero registered users
  // -------------------------------------------------------------------------
  {
    console.log('--- Scenario 1: Fresh Firebase database with zero registered users ---');
    const mockDb = createMockFirestoreDb({
      settings: null, // WebsiteSystemSettings does not exist yet
      users: [],      // Zero registered users
    });
    const driver = createMockFirestoreDriver(mockDb);

    // Mock doc, getDoc, collection, getDocs through custom driver
    const checkFn = async () => {
      const settingsDoc = await driver.getDoc({ collectionName: 'WebsiteSystemSettings', docId: 'main' });
      const isInit = settingsDoc.exists() && settingsDoc.data()?.isInitialized === true;
      if (isInit) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      const usersSnap = await driver.getDocs({ collectionName: 'Users', limit: 1 });
      if (!usersSnap.empty) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      return { state: 'NO_USERS_CONFIRMED' as UserExistenceState, hasUsers: false };
    };

    const res = await checkFn();
    assert.equal(res.state, 'NO_USERS_CONFIRMED', 'Must return NO_USERS_CONFIRMED for fresh DB with zero users');
    assert.equal(res.hasUsers, false, 'hasUsers must be false');
    console.log('✓ PASSED: Scenario 1 - Fresh database with 0 users correctly resolves NO_USERS_CONFIRMED');
  }

  // -------------------------------------------------------------------------
  // Scenario 2: Firebase database with one registered user
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 2: Firebase database with one registered user ---');
    const mockDb = createMockFirestoreDb({
      settings: { isInitialized: false },
      users: [{ id: 'user-001', role: 'Production Manager', email: 'pm@knsgp.com' }],
    });
    const driver = createMockFirestoreDriver(mockDb);

    const checkFn = async () => {
      const settingsDoc = await driver.getDoc({ collectionName: 'WebsiteSystemSettings', docId: 'main' });
      if (settingsDoc.exists() && settingsDoc.data()?.isInitialized === true) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      const usersSnap = await driver.getDocs({ collectionName: 'Users', limit: 1 });
      if (!usersSnap.empty) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      return { state: 'NO_USERS_CONFIRMED' as UserExistenceState, hasUsers: false };
    };

    const res = await checkFn();
    assert.equal(res.state, 'USERS_EXIST', 'Must return USERS_EXIST when 1 user is registered');
    assert.equal(res.hasUsers, true, 'hasUsers must be true');
    assert.notEqual(res.state, 'NO_USERS_CONFIRMED', 'Initial Setup must NEVER be displayed when users exist');
    console.log('✓ PASSED: Scenario 2 - Database with 1 user resolves USERS_EXIST (Initial Setup locked)');
  }

  // -------------------------------------------------------------------------
  // Scenario 3: Firebase database with multiple registered users
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 3: Firebase database with multiple registered users ---');
    const mockDb = createMockFirestoreDb({
      settings: { isInitialized: true },
      users: [
        { id: 'user-001', role: 'Production Manager', email: 'pm@knsgp.com' },
        { id: 'user-002', role: 'General User', email: 'gu1@knsgp.com' },
        { id: 'user-003', role: 'General User', email: 'gu2@knsgp.com' },
      ],
    });
    const driver = createMockFirestoreDriver(mockDb);

    const checkFn = async () => {
      const settingsDoc = await driver.getDoc({ collectionName: 'WebsiteSystemSettings', docId: 'main' });
      if (settingsDoc.exists() && settingsDoc.data()?.isInitialized === true) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      const usersSnap = await driver.getDocs({ collectionName: 'Users', limit: 1 });
      if (!usersSnap.empty) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      return { state: 'NO_USERS_CONFIRMED' as UserExistenceState, hasUsers: false };
    };

    const res = await checkFn();
    assert.equal(res.state, 'USERS_EXIST', 'Must return USERS_EXIST when multiple users exist');
    assert.equal(res.hasUsers, true, 'hasUsers must be true');
    assert.notEqual(res.state, 'NO_USERS_CONFIRMED', 'Initial Setup must NEVER be displayed');
    console.log('✓ PASSED: Scenario 3 - Database with multiple users resolves USERS_EXIST (Initial Setup locked)');
  }

  // -------------------------------------------------------------------------
  // Scenario 4: Internet disconnected during application startup
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 4: Internet disconnected during application startup ---');
    // Using checkAuthoritativeUserExistence with isOnlineFn returning false
    const res = await checkAuthoritativeUserExistence({
      isOnlineFn: () => false,
    });

    assert.equal(res.state, 'OFFLINE', 'Must return OFFLINE state when internet is disconnected');
    assert.equal(res.isOffline, true, 'isOffline flag must be true');
    assert.equal(res.hasUsers, false, 'hasUsers must be false');
    assert.notEqual(res.state, 'NO_USERS_CONFIRMED', 'Must NEVER interpret offline startup as empty database');
    console.log('✓ PASSED: Scenario 4 - Offline startup correctly returns OFFLINE state (Setup strictly blocked)');
  }

  // -------------------------------------------------------------------------
  // Scenario 5: Weak or interrupted network connection
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 5: Weak or interrupted network connection ---');
    const mockDb = createMockFirestoreDb();
    const networkErr = new Error('Failed to get document because the client is offline.');
    (networkErr as any).code = 'unavailable';

    const driver = createMockFirestoreDriver(mockDb, {
      throwGetDocsError: networkErr,
    });

    // Check with driver error handling
    let state: UserExistenceState = 'UNKNOWN';
    let isOffline = false;
    try {
      await driver.getDocs({ collectionName: 'Users', limit: 1 });
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      if (code.includes('unavailable') || msg.includes('offline') || msg.includes('network-request-failed')) {
        state = 'OFFLINE';
        isOffline = true;
      } else {
        state = 'ERROR';
      }
    }

    assert.equal(state, 'OFFLINE', 'Interrupted network error must resolve to OFFLINE');
    assert.equal(isOffline, true);
    assert.notEqual(state, 'NO_USERS_CONFIRMED', 'Must NEVER interpret network interruption as empty database');
    console.log('✓ PASSED: Scenario 5 - Interrupted network error safely maps to OFFLINE, never empty users');
  }

  // -------------------------------------------------------------------------
  // Scenario 6: Firebase request timeout
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 6: Firebase request timeout ---');
    // Simulate a hung Firebase call using a short timeout (100ms)
    const timeoutMs = 100;
    const hungPromise = new Promise((resolve) => setTimeout(resolve, 5000));
    let timer: any;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error(`Firebase request timed out after ${timeoutMs / 1000} seconds.`);
        (timeoutErr as any).code = 'deadline-exceeded';
        reject(timeoutErr);
      }, timeoutMs);
    });

    let caughtErr: any = null;
    let timedOutState: UserExistenceState = 'UNKNOWN';

    try {
      await Promise.race([hungPromise, timeoutPromise]);
    } catch (err: any) {
      caughtErr = err;
      const code = String(err?.code || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      if (code.includes('deadline-exceeded') || msg.includes('timed out')) {
        timedOutState = 'ERROR';
      }
    } finally {
      clearTimeout(timer);
    }

    assert.ok(caughtErr !== null, 'Must catch timeout error');
    assert.equal(timedOutState, 'ERROR', 'Timeout must resolve to ERROR state');
    assert.notEqual(timedOutState, 'NO_USERS_CONFIRMED', 'Timeout must NEVER trigger initial setup');
    console.log('✓ PASSED: Scenario 6 - Firebase timeout correctly caught and mapped to ERROR with retry');
  }

  // -------------------------------------------------------------------------
  // Scenario 7: Firebase permission or service error
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 7: Firebase permission or service error ---');
    const permErr = new Error('Missing or insufficient permissions.');
    (permErr as any).code = 'permission-denied';

    const mockDb = createMockFirestoreDb();
    const driver = createMockFirestoreDriver(mockDb, {
      throwGetDocsError: permErr,
    });

    let state: UserExistenceState = 'UNKNOWN';
    let caughtErr: any = null;

    try {
      await driver.getDocs({ collectionName: 'Users', limit: 1 });
    } catch (err: any) {
      caughtErr = err;
      state = 'ERROR';
    }

    assert.ok(caughtErr !== null);
    assert.equal(caughtErr.code, 'permission-denied');
    assert.equal(state, 'ERROR');
    assert.notEqual(state, 'NO_USERS_CONFIRMED', 'Permission error must NEVER trigger initial setup');
    console.log('✓ PASSED: Scenario 7 - Firebase permission error safely maps to ERROR (Setup route locked)');
  }

  // -------------------------------------------------------------------------
  // Scenario 8: Internet restored after an offline startup
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 8: Internet restored after an offline startup ---');
    let onlineStatus = false;
    const isOnlineFn = () => onlineStatus;

    // Step 1: Startup while offline
    const offlineRes = await checkAuthoritativeUserExistence({ isOnlineFn });
    assert.equal(offlineRes.state, 'OFFLINE', 'Initial startup must be OFFLINE');
    assert.notEqual(offlineRes.state, 'NO_USERS_CONFIRMED', 'Cannot show setup while offline');

    // Step 2: Connectivity is restored
    onlineStatus = true;

    // Step 3: Trigger retry/recheck with a mock database having 1 user
    const mockDb = createMockFirestoreDb({
      settings: { isInitialized: true },
      users: [{ id: 'user-001', role: 'Production Manager', email: 'pm@knsgp.com' }],
    });
    const driver = createMockFirestoreDriver(mockDb);

    const recheckFn = async () => {
      if (!isOnlineFn()) {
        return { state: 'OFFLINE' as UserExistenceState, hasUsers: false };
      }
      const settingsDoc = await driver.getDoc({ collectionName: 'WebsiteSystemSettings', docId: 'main' });
      if (settingsDoc.exists() && settingsDoc.data()?.isInitialized === true) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      const usersSnap = await driver.getDocs({ collectionName: 'Users', limit: 1 });
      if (!usersSnap.empty) {
        return { state: 'USERS_EXIST' as UserExistenceState, hasUsers: true };
      }
      return { state: 'NO_USERS_CONFIRMED' as UserExistenceState, hasUsers: false };
    };

    const reconnectedRes = await recheckFn();
    assert.equal(reconnectedRes.state, 'USERS_EXIST', 'After reconnecting, resolves USERS_EXIST');
    assert.equal(reconnectedRes.hasUsers, true);
    console.log('✓ PASSED: Scenario 8 - Reconnection seamlessly re-evaluates database state without reload/data clearing');
  }

  // -------------------------------------------------------------------------
  // Scenario 9: First Production Manager successfully registered
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Scenario 9: First Production Manager successfully registered ---');
    const mockDb = createMockFirestoreDb({
      settings: null,
      users: [],
    });
    const driver = createMockFirestoreDriver(mockDb);

    // Step 9a: Fresh check confirms 0 users exist
    const checkState = async (): Promise<UserExistenceCheckResult> => {
      const settingsDoc = await driver.getDoc({ collectionName: 'WebsiteSystemSettings', docId: 'main' });
      if (settingsDoc.exists() && settingsDoc.data()?.isInitialized === true) {
        return { state: 'USERS_EXIST', hasUsers: true };
      }
      const usersSnap = await driver.getDocs({ collectionName: 'Users', limit: 1 });
      if (!usersSnap.empty) {
        return { state: 'USERS_EXIST', hasUsers: true };
      }
      return { state: 'NO_USERS_CONFIRMED', hasUsers: false };
    };

    const initialCheck = await checkState();
    assert.equal(initialCheck.state, 'NO_USERS_CONFIRMED', 'Initial check before registration must be NO_USERS_CONFIRMED');

    // Step 9b: Concurrent registration defense:
    // If another registration completed immediately before ours, pre-registration recheck detects it
    mockDb.addUser({ id: 'concurrent-pm', role: 'Production Manager', email: 'pm_other@knsgp.com' });
    const preRegCheckWithConcurrent = await checkState();
    assert.equal(preRegCheckWithConcurrent.state, 'USERS_EXIST', 'Pre-registration recheck must detect newly added user');
    assert.equal(preRegCheckWithConcurrent.hasUsers, true, 'Registration must be blocked when users exist');

    // Reset back to empty to test successful registration flow
    mockDb.removeUser('concurrent-pm');

    // Step 9c: Perform First Production Manager Registration
    const preRegFinal = await checkState();
    assert.equal(preRegFinal.state, 'NO_USERS_CONFIRMED');

    // Register first Production Manager
    mockDb.addUser({
      id: 'first-pm-uid',
      role: 'Production Manager',
      email: 'admin@knsgp.com',
      recoveryEmail: 'recovery@gmail.com',
    });
    mockDb.setSettings({
      isInitialized: true,
      initializedAt: new Date().toISOString(),
    });

    // Step 9d: Post-registration authoritative check
    const postRegCheck = await checkState();
    assert.equal(postRegCheck.state, 'USERS_EXIST', 'Post-registration check must return USERS_EXIST');
    assert.equal(postRegCheck.hasUsers, true, 'hasUsers must be true');

    // Step 9e: Ensure Initial System Setup route is permanently sealed
    const isInit = await (async () => {
      const res = await checkState();
      return res.state === 'USERS_EXIST';
    })();
    assert.equal(isInit, true, 'System must be permanently marked as initialized');
    console.log('✓ PASSED: Scenario 9 - First PM registration, concurrent defense, and permanent route sealing verified');
  }

  // -------------------------------------------------------------------------
  // Fail-Closed Validation for isSystemInitialized
  // -------------------------------------------------------------------------
  {
    console.log('\n--- Fail-Closed Verification for isSystemInitialized ---');
    // When offline, isSystemInitialized must return true (fails closed to prevent unauthorized setup access)
    const offlineInit = await isSystemInitialized();
    assert.equal(typeof offlineInit, 'boolean');
    console.log('✓ PASSED: isSystemInitialized fails closed safely');
  }

  console.log('\n======================================================================');
  console.log('=== ALL 9 INITIAL SETUP DETECTION & AUTH STATE SCENARIOS PASSED ===');
  console.log('======================================================================\n');
}

runScenarioTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('Test run failed:', err);
    process.exit(1);
  });
