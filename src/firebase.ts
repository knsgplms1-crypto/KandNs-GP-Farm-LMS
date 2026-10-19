import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, getDocFromServer, Firestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import config from '../firebase-applet-config.json';

const app = !getApps().length ? initializeApp(config) : getApp();

export const auth = getAuth(app);

// Initialize Firestore with experimentalForceLongPolling to prevent
// WebChannel stream disconnects ("Could not reach Cloud Firestore backend") in cloud run and iframe proxy environments
let firestoreDb: Firestore;
try {
  firestoreDb = initializeFirestore(app, {
    experimentalForceLongPolling: true,
  }, config.firestoreDatabaseId);
} catch {
  firestoreDb = getFirestore(app, config.firestoreDatabaseId);
}

export const db: Firestore = firestoreDb;
export const storage = getStorage(app);
export const firebaseAppConfig = config;

// Test connection silently per skill guideline without throwing unhandled exceptions
async function testFirestoreConnection() {
  try {
    await getDocFromServer(doc(db, 'WebsiteSystemSettings', 'main'));
  } catch (error) {
    if (error instanceof Error && (error.message.includes('offline') || error.message.includes('unavailable') || (error as any).code === 'unavailable')) {
      console.warn('[FIRESTORE] Connection operating in offline mode or unavailable. Will synchronize when online.');
    }
  }
}
testFirestoreConnection();

export default app;
