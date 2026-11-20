import { initializeApp, getApps, cert, applicationDefault, App } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import fs from 'fs';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

let adminApp: App | null = null;
let adminAuth: Auth | null = null;
let adminDb: Firestore | null = null;
let adminInitError: string | null = null;
let hasConfiguredCredentials = false;
let initializedWithAdc = false;

export function initializeFirebaseAdmin(): { app: App | null; auth: Auth | null; db: Firestore | null; error: string | null } {
  if (hasConfiguredCredentials && adminApp && adminAuth) {
    return { app: adminApp, auth: adminAuth, db: adminDb, error: null };
  }

  try {
    // 1. Check for raw Service Account JSON in environment variables
    const rawSa =
      process.env.FIREBASE_SERVICE_ACCOUNT ||
      process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;

    let saJson: any = null;

    if (rawSa) {
      try {
        saJson = typeof rawSa === 'string' ? JSON.parse(rawSa) : rawSa;
      } catch (parseErr: any) {
        // Check if base64 encoded
        try {
          const decoded = Buffer.from(rawSa, 'base64').toString('utf8');
          saJson = JSON.parse(decoded);
        } catch {
          throw new Error('Failed to parse FIREBASE_SERVICE_ACCOUNT JSON: ' + parseErr.message);
        }
      }
    } else {
      // Check if credentials file path is provided
      const credFilePath = process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT_FILE;
      if (credFilePath && fs.existsSync(credFilePath)) {
        try {
          const fileContent = fs.readFileSync(credFilePath, 'utf8');
          saJson = JSON.parse(fileContent);
        } catch (fileErr: any) {
          console.warn('[FIREBASE ADMIN] Could not read service account file:', fileErr.message);
        }
      }
    }

    if (saJson) {
      const existingApps = getApps();
      adminApp = existingApps.find(a => a.name === 'admin-service-account') || initializeApp({
        credential: cert(saJson),
        projectId: saJson.project_id || firebaseConfig.projectId,
      }, 'admin-service-account');

      adminAuth = getAuth(adminApp);
      try {
        adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
      } catch {
        adminDb = getFirestore(adminApp);
      }
      adminInitError = null;
      hasConfiguredCredentials = true;
      console.log('[FIREBASE ADMIN] Initialized successfully with Service Account credentials.');
      return { app: adminApp, auth: adminAuth, db: adminDb, error: null };
    }

    // 2. Check for separate Client Email and Private Key in environment variables
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || process.env.GOOGLE_CLIENT_EMAIL;
    const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || process.env.GOOGLE_PRIVATE_KEY;
    const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;

    if (clientEmail && privateKeyRaw) {
      const privateKey = privateKeyRaw.replace(/\\n/g, '\n');

      const existingApps = getApps();
      adminApp = existingApps.find(a => a.name === 'admin-service-account') || initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      }, 'admin-service-account');

      adminAuth = getAuth(adminApp);
      try {
        adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
      } catch {
        adminDb = getFirestore(adminApp);
      }
      adminInitError = null;
      hasConfiguredCredentials = true;
      initializedWithAdc = false;
      console.log('[FIREBASE ADMIN] Initialized successfully with FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.');
      return { app: adminApp, auth: adminAuth, db: adminDb, error: null };
    }

    // 3. Optional opt-in Application Default Credentials for dedicated Cloud Run service accounts
    if (process.env.FIREBASE_USE_ADC === 'true') {
      const existingApps = getApps();
      adminApp = existingApps.find(a => a.name === 'admin-service-account') || initializeApp({
        credential: applicationDefault(),
        projectId,
      }, 'admin-service-account');

      adminAuth = getAuth(adminApp);
      try {
        adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
      } catch {
        adminDb = getFirestore(adminApp);
      }
      adminInitError = null;
      hasConfiguredCredentials = true;
      initializedWithAdc = true;
      console.log('[FIREBASE ADMIN] Initialized successfully with Cloud Run Application Default Credentials.');
      return { app: adminApp, auth: adminAuth, db: adminDb, error: null };
    }

    // If no explicit credentials are provided, do not initialize with ambient ADC
    // to prevent project IAM permission mismatch between Cloud Run host and Firebase project.
    adminApp = null;
    adminAuth = null;
    adminDb = null;
    hasConfiguredCredentials = false;
    initializedWithAdc = false;
    return { app: null, auth: null, db: null, error: null };
  } catch (err: any) {
    adminInitError = err.message || String(err);
    console.warn('[FIREBASE ADMIN] Notice: Firebase Admin initialization:', adminInitError);
    return { app: null, auth: null, db: null, error: adminInitError };
  }
}

export function getAdminInstances() {
  return initializeFirebaseAdmin();
}

export function isAdminConfigured(): boolean {
  const { auth } = initializeFirebaseAdmin();
  return !!auth;
}

export function getAdminInitError(): string | null {
  return adminInitError;
}

export function getAdminConfigSummary() {
  const hasSa = !!(
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) ||
    (process.env.FIREBASE_SERVICE_ACCOUNT_FILE && fs.existsSync(process.env.FIREBASE_SERVICE_ACCOUNT_FILE))
  );
  const hasSeparateKeys = !!(process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
  const { auth } = initializeFirebaseAdmin();
  const usesAdc = initializedWithAdc && process.env.FIREBASE_USE_ADC === 'true';

  return {
    isConfigured: !!auth && (hasSa || hasSeparateKeys || usesAdc),
    hasServiceAccountJson: hasSa,
    hasIndividualKeys: hasSeparateKeys,
    usesAdc,
    projectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    status: auth && (hasSa || hasSeparateKeys || usesAdc) ? 'Ready' : 'Pending Credentials Configuration',
  };
}
