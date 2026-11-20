import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  verifyAdminCaller,
  verifyAuthenticatedUser,
  handleCreateUser,
  handleDeleteUser,
  handleChangePassword,
  handleChangeLoginId,
  handleUpdateUser,
  handleUpdatePermissions,
  handleMigrateUserPermissions,
  handleCheckFarmDependencies,
  handleReconcileUsers,
  handleReconcileSelf,
  getAdminStatus,
  handlePublicSearch,
  verifyExportCaller,
  handleExportEmployees,
} from './server/adminService';
import { hasPermission } from './src/utils/permissionUtils';
import { isAdminConfigured, getAdminConfigSummary } from './server/firebaseAdmin';
import {
  autoInitializeIslamicHolidayEventsServer,
  getIslamicHolidayAutoInitStatus,
  startScheduledIslamicHolidayCheck,
  stopScheduledIslamicHolidayCheck,
} from './server/islamicHolidayService';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getPort(): number {
  const portIdx = process.argv.indexOf('--port') !== -1
    ? process.argv.indexOf('--port')
    : process.argv.indexOf('-p');
  if (portIdx !== -1 && process.argv[portIdx + 1]) {
    const parsed = parseInt(process.argv[portIdx + 1], 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  // In AI Studio dev, port 8080 is reserved for the nginx ingress proxy so dev defaults to 3000.
  // In Cloud Run production (NODE_ENV=production), always bind to process.env.PORT (typically 8080).
  if (process.env.PORT) {
    const envPort = parseInt(process.env.PORT, 10);
    if (!isNaN(envPort) && envPort > 0 && (process.env.NODE_ENV === 'production' || process.env.PORT !== '8080')) {
      return envPort;
    }
  }
  return 3000;
}

function getHost(): string {
  const hostIdx = process.argv.indexOf('--host') !== -1
    ? process.argv.indexOf('--host')
    : process.argv.indexOf('-h');
  if (hostIdx !== -1 && process.argv[hostIdx + 1] && !process.argv[hostIdx + 1].startsWith('-')) {
    return process.argv[hostIdx + 1];
  }
  return '0.0.0.0';
}

async function startServer() {
  const app = express();
  const PORT = getPort();
  const HOST = getHost();

  app.set('trust proxy', 1);
  app.use(express.json());

  // Middleware helper to wrap and verify Admin Caller
  const requireAdmin = async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization;
      return await verifyAdminCaller(authHeader);
    } catch (err: any) {
      const status = err?.status || 401;
      res.status(status).json({ success: false, error: err?.message || String(err) });
      return null;
    }
  };

  // 0a. HEALTH CHECK ENDPOINTS (Cloud Run liveness/readiness & Hosting rewrite verification)
  const buildHealthPayload = () => {
    const adminSummary = getAdminConfigSummary();
    return {
      success: true,
      status: 'healthy',
      service: 'kns-gp-lms-api',
      environment: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      firebaseProjectId: adminSummary.projectId,
      firestoreDatabaseId: adminSummary.firestoreDatabaseId,
      firebaseAdminConfigured: adminSummary.isConfigured,
    };
  };

  app.get('/api/health', (req, res) => {
    return res.status(200).json(buildHealthPayload());
  });

  app.get('/healthz', (req, res) => {
    return res.status(200).json(buildHealthPayload());
  });

  // 0b. STATUS ENDPOINT (System Health Check & Admin SDK Verification)
  app.get('/api/admin/status', (req, res) => {
    return res.json(getAdminStatus());
  });

  app.post('/api/admin/status', (req, res) => {
    return res.json(getAdminStatus());
  });

  // 1. CREATE USER ENDPOINT
  app.post('/api/admin/create-user', async (req, res) => {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'Firebase Administrative service is required to enroll users via server.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      });
    }

    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleCreateUser(caller, req.body);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 5b. SELF-PROFILE RECONCILE ENDPOINT (Migrates legacy email-matched Users doc to caller's verified UID)
  app.post('/api/admin/reconcile-self', async (req, res) => {
    try {
      const result = await handleReconcileSelf(req.headers.authorization);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({
        success: false,
        error: err?.message || String(err),
        code: err?.code,
      });
    }
  });

  // 2. DELETE USER ENDPOINT
  app.post('/api/admin/delete-user', async (req, res) => {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'Firebase Administrative service is required to delete accounts via server.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      });
    }

    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleDeleteUser(caller, req.body.targetUid);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 2. CHANGE PASSWORD ENDPOINT
  app.post('/api/admin/change-password', async (req, res) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleChangePassword(caller, req.body.targetUid, req.body.newPassword);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 3. CHANGE LOGIN ID / EMAIL ENDPOINT
  app.post('/api/admin/change-login-id', async (req, res) => {
    let caller;
    try {
      caller = await verifyAuthenticatedUser(req.headers.authorization);
    } catch (err: any) {
      const status = err?.status || 401;
      return res.status(status).json({ success: false, error: err?.message || String(err) });
    }

    try {
      const result = await handleChangeLoginId(
        caller,
        req.body.targetUid || caller.uid,
        req.body.newLoginId,
        req.body.newEmail
      );
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 4. UPDATE USER PROFILE ENDPOINT
  app.post('/api/admin/update-user', async (req, res) => {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'Firebase Administrative service is required to update user via server.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      });
    }

    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleUpdateUser(caller, req.body.targetUid, req.body);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 5. RECONCILE USERS ENDPOINT
  app.post('/api/admin/reconcile-users', async (req, res) => {
    if (!isAdminConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'Firebase Administrative service is required to reconcile users.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      });
    }

    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleReconcileUsers(caller, req.body.action || 'check');
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 5c. ATOMIC PERMISSION MATRIX & FARM SCOPE UPDATE ENDPOINT (PM Only)
  app.post('/api/admin/update-permissions', async (req, res) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleUpdatePermissions(caller, req.body);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 5d. NON-DESTRUCTIVE V2 PERMISSION MIGRATION & BACKUP ENDPOINT (PM Only)
  app.post('/api/admin/migrate-permissions', async (req, res) => {
    const caller = await requireAdmin(req, res);
    if (!caller) return;

    try {
      const result = await handleMigrateUserPermissions(caller, {
        dryRun: req.body?.dryRun === true,
        createBackup: req.body?.createBackup !== false,
      });
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 5e. SAFE FARM DEPENDENCY CHECK ENDPOINT (Farms delete permission)
  app.post('/api/farms/check-dependencies', async (req, res) => {
    let caller;
    try {
      caller = await verifyAuthenticatedUser(req.headers.authorization);
    } catch (err: any) {
      const status = err?.status || 401;
      return res.status(status).json({ success: false, error: err?.message || String(err) });
    }

    try {
      const result = await handleCheckFarmDependencies(caller, req.body?.farmId);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({ success: false, error: err?.message || String(err), code: err?.code });
    }
  });

  // 6. PUBLIC SEARCH / VERIFICATION ENDPOINT
  // Receives user search value (Employee ID), performs isolated lookup, returns minimum public result
  app.all('/api/public/search', async (req, res) => {
    try {
      const queryVal = (req.method === 'POST' ? req.body?.query : req.query?.q || req.query?.query || req.query?.employeeId) || '';
      const result = await handlePublicSearch(queryVal);
      return res.json(result);
    } catch (err: any) {
      console.error('[API PUBLIC SEARCH ERROR]:', err);
      return res.status(500).json({ success: false, error: 'Internal search error.' });
    }
  });

  // 7. SECURE CUSTOMIZABLE EMPLOYEE EXCEL EXPORT ENDPOINT
  app.post('/api/employees/export', async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      const caller = await verifyExportCaller(authHeader);
      const result = await handleExportEmployees(caller, req.body?.filters, req.body?.selectedColumns);

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return res.send(result.buffer);
    } catch (err: any) {
      const status = err?.status || 500;
      return res.status(status).json({
        success: false,
        error: err?.message || String(err),
      });
    }
  });

  // 8. ISLAMIC HOLIDAYS STATUS ENDPOINT
  app.get('/api/islamic-holidays/status', (req, res) => {
    return res.json(getIslamicHolidayAutoInitStatus());
  });

  // 9. ISLAMIC HOLIDAYS AUTO-INITIALIZATION ENDPOINT
  app.post('/api/islamic-holidays/auto-init', async (req, res) => {
    try {
      const caller = await verifyAuthenticatedUser(req.headers.authorization);
      if (!hasPermission(caller.userProfile, 'leaves', 'manage_islamic_holidays')) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: You do not have permission to initialize Islamic holiday events.',
        });
      }
      const targetHNum = req.body?.targetHNum ? parseInt(req.body.targetHNum, 10) : undefined;
      const result = await autoInitializeIslamicHolidayEventsServer(targetHNum);
      return res.json(result);
    } catch (err: any) {
      const status = err?.status || 500;
      console.error('[API ISLAMIC AUTO-INIT ERROR]:', err);
      return res.status(status).json({ success: false, error: err?.message || String(err) });
    }
  });

  // Serve static public view interface (view.html / view)
  app.get(['/view', '/view.html'], (req, res) => {
    const publicViewPath = path.join(__dirname, 'public', 'view.html');
    const distViewPath = path.join(__dirname, 'dist', 'view.html');
    if (fs.existsSync(publicViewPath)) {
      return res.sendFile(publicViewPath);
    }
    if (fs.existsSync(distViewPath)) {
      return res.sendFile(distViewPath);
    }
    return res.status(404).send('Public search view not found.');
  });

  // Ensure unmatched /api/* endpoints always return JSON 404 instead of SPA HTML
  app.all('/api/*', (req, res) => {
    return res.status(404).json({
      success: false,
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });

  // Serve static files or Vite dev middleware
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    const distIndex = path.join(distDir, 'index.html');
    if (fs.existsSync(distIndex)) {
      app.use(express.static(distDir));
      app.get('*', (req, res) => {
        res.sendFile(distIndex);
      });
    } else {
      // Backend-only Cloud Run deployment (frontend served by Firebase Hosting)
      app.get('/', (req, res) => {
        return res.status(200).json({
          success: true,
          service: 'kns-gp-lms-api',
          message: "K&N's GP Poultry Farms LMS API backend is running.",
        });
      });
      app.use((req, res) => {
        return res.status(404).json({
          success: false,
          error: `Route not found on backend API service: ${req.method} ${req.path}`,
        });
      });
    }
  }

  // Start scheduled background verification for automatic Hijri year transition
  startScheduledIslamicHolidayCheck();

  const server = app.listen(PORT, HOST, () => {
    console.log(`Express server running on http://${HOST}:${PORT} (NODE_ENV=${process.env.NODE_ENV || 'development'})`);
  });

  // Align HTTP timeouts with Google Cloud Run / Load Balancer defaults
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 120000;

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use by another process.`);
    } else {
      console.error('Server error:', err);
    }
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`[SERVER] Received ${signal}. Shutting down gracefully...`);
    stopScheduledIslamicHolidayCheck();
    server.close(() => {
      process.exit(0);
    });
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 10000);
    if (forceTimer.unref) forceTimer.unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[FATAL SERVER START ERROR]:', err);
  process.exit(1);
});
