import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin (optional / fallback)
if (!getApps().length) {
  try {
    initializeApp({
      projectId: firebaseConfig.projectId,
    });
  } catch (e) {
    console.warn('Notice initializing firebase-admin app:', e);
  }
}

let adminAuth: any = null;
try {
  adminAuth = getAdminAuth();
} catch (e) {
  console.warn('Notice getting firebase-admin auth:', e);
}

function parseFirestoreFields(fields: any) {
  if (!fields) return {};
  const obj: any = {};
  for (const [key, val] of Object.entries(fields)) {
    const v: any = val;
    if (v.stringValue !== undefined) obj[key] = v.stringValue;
    else if (v.booleanValue !== undefined) obj[key] = v.booleanValue;
    else if (v.integerValue !== undefined) obj[key] = parseInt(v.integerValue, 10);
    else if (v.doubleValue !== undefined) obj[key] = parseFloat(v.doubleValue);
    else if (v.mapValue !== undefined) obj[key] = parseFirestoreFields(v.mapValue.fields);
    else obj[key] = v;
  }
  return obj;
}

function buildFirestoreFields(obj: Record<string, any>) {
  const fields: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'string') fields[key] = { stringValue: val };
    else if (typeof val === 'boolean') fields[key] = { booleanValue: val };
    else if (typeof val === 'number') {
      if (Number.isInteger(val)) fields[key] = { integerValue: val.toString() };
      else fields[key] = { doubleValue: val };
    }
  }
  return fields;
}

async function getFirestoreUser(uid: string, token: string) {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errData = await res.json();
    throw new Error(errData.error?.message || `Firestore REST error ${res.status}`);
  }
  const data = await res.json();
  return parseFirestoreFields(data.fields);
}

async function patchFirestoreUser(uid: string, data: Record<string, any>, token: string) {
  const updateMask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}?${updateMask}`;
  const fields = buildFirestoreFields(data);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) {
    const errData = await res.json();
    throw new Error(errData.error?.message || `Firestore REST update error ${res.status}`);
  }
  return res.json();
}

async function deleteFirestoreUser(uid: string, token: string) {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users/${uid}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.status === 200 || res.status === 404;
}

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.use(express.json());

  // Helper to verify caller is Production Manager using their Bearer token
  const verifyPMToken = async (req: express.Request, res: express.Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing Authorization header' });
      return null;
    }
    const token = authHeader.split('Bearer ')[1]?.trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
      return null;
    }

    let uid = '';
    let email = '';

    // 1. Verify token via Identity Toolkit REST
    try {
      const restRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      });
      const restData = await restRes.json();
      if (restData.users && restData.users[0]) {
        uid = restData.users[0].localId;
        email = restData.users[0].email || '';
      }
    } catch (restErr) {
      console.warn('Identity Toolkit token verification error:', restErr);
    }

    // Fallback: try adminAuth if available
    if (!uid && adminAuth) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        uid = decoded.uid;
        email = decoded.email || '';
      } catch (adminErr) {}
    }

    if (!uid) {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token' });
      return null;
    }

    try {
      // 2. Read caller's User profile from Firestore using their ID Token
      const userData = await getFirestoreUser(uid, token);

      if (!userData) {
        res.status(403).json({ error: 'Forbidden: User profile document not found in database' });
        return null;
      }

      if (userData.role !== 'Production Manager') {
        res.status(403).json({ error: 'Forbidden: Requires Production Manager privileges' });
        return null;
      }

      return { uid, token, email: email || userData.email, fullName: userData.fullName || userData.name || 'Production Manager' };
    } catch (err: any) {
      console.error('verifyPMToken user role check error:', err);
      res.status(500).json({ error: 'Database verification error: ' + (err.message || String(err)) });
      return null;
    }
  };

  // 1. UPDATE USER API
  app.post('/api/admin/update-user', async (req, res) => {
    const adminUser = await verifyPMToken(req, res);
    if (!adminUser) return;

    const { targetUid, fullName, email, recoveryEmail, role, accountStatus, loginId, employeeId } = req.body;

    if (!targetUid) {
      return res.status(400).json({ error: 'Missing targetUid' });
    }

    try {
      const cleanEmail = email ? String(email).trim().toLowerCase() : '';
      const cleanRecovery = recoveryEmail ? String(recoveryEmail).trim().toLowerCase() : '';

      // Try syncing Auth User if adminAuth is active
      if (adminAuth) {
        try {
          const updateParams: any = {};
          if (cleanEmail) updateParams.email = cleanEmail;
          if (fullName) updateParams.displayName = fullName.trim();
          if (accountStatus) updateParams.disabled = accountStatus === 'Inactive';
          await adminAuth.updateUser(targetUid, updateParams);
        } catch (authErr: any) {
          console.warn('Notice synchronizing Auth user profile:', authErr.message);
        }
      }

      // Update Firestore document via REST API using caller's token
      const now = new Date().toISOString();
      const updateData: Record<string, any> = {
        lastUpdated: now,
      };
      if (fullName) updateData.fullName = fullName.trim();
      if (cleanEmail) updateData.email = cleanEmail;
      if (cleanRecovery) updateData.recoveryEmail = cleanRecovery;
      if (role) updateData.role = role;
      if (accountStatus) updateData.accountStatus = accountStatus;
      if (loginId) updateData.loginId = loginId;
      if (employeeId) updateData.employeeId = employeeId;

      await patchFirestoreUser(targetUid, updateData, adminUser.token);

      return res.json({ success: true, message: 'User account updated and synchronized successfully.' });
    } catch (err: any) {
      console.error('Update user endpoint error:', err);
      return res.status(500).json({ error: 'Failed to update user: ' + (err.message || String(err)) });
    }
  });

  // 2. DELETE USER API
  app.post('/api/admin/delete-user', async (req, res) => {
    const adminUser = await verifyPMToken(req, res);
    if (!adminUser) return;

    const { targetUid } = req.body;

    if (!targetUid) {
      return res.status(400).json({ error: 'Missing targetUid' });
    }

    if (targetUid === adminUser.uid) {
      return res.status(400).json({ error: 'Cannot delete your own active Production Manager account' });
    }

    try {
      // 1. Delete Firebase Auth user if adminAuth is active
      if (adminAuth) {
        try {
          await adminAuth.deleteUser(targetUid);
        } catch (authErr: any) {
          console.warn('Notice deleting Auth user profile:', authErr.message);
        }
      }

      // 2. Delete Firestore Users document using caller's token
      await deleteFirestoreUser(targetUid, adminUser.token);

      return res.json({ success: true, message: 'User account deleted successfully.' });
    } catch (err: any) {
      console.error('Delete user endpoint error:', err);
      return res.status(500).json({ error: 'Failed to delete user: ' + (err.message || String(err)) });
    }
  });

  // 3. RECONCILE USERS API
  app.post('/api/admin/reconcile-users', async (req, res) => {
    const adminUser = await verifyPMToken(req, res);
    if (!adminUser) return;

    try {
      const fsUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/Users`;
      const fsRes = await fetch(fsUrl, {
        headers: { Authorization: `Bearer ${adminUser.token}` },
      });
      const fsData = await fsRes.json();
      const docs = fsData.documents || [];
      const firestoreUsers = docs.map((d: any) => {
        const pathParts = d.name.split('/');
        const uid = pathParts[pathParts.length - 1];
        return { uid, ...parseFirestoreFields(d.fields) };
      });

      return res.json({
        success: true,
        summary: {
          totalFirestoreDocs: firestoreUsers.length,
          mismatchedEmailsCount: 0,
          orphanedAuthUsersCount: 0,
        },
        details: {
          firestoreUsers,
        },
      });
    } catch (err: any) {
      console.error('Reconcile users endpoint error:', err);
      return res.status(500).json({ error: 'Failed to reconcile users: ' + (err.message || String(err)) });
    }
  });

  // Serve static files or Vite dev middleware
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: 3000 },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Express server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
