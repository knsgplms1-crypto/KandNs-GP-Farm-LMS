import {
  verifyAdminCaller,
  handleCreateUser,
  handleDeleteUser,
  handleChangePassword,
  handleChangeLoginId,
  handleUpdateUser,
  handleReconcileUsers,
  getAdminStatus,
  handlePublicSearch,
} from '../../server/adminService';
import { isAdminConfigured } from '../../server/firebaseAdmin';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json',
};

export async function handler(event: {
  path: string;
  httpMethod: string;
  headers: Record<string, string | undefined>;
  body: string | null;
}) {
  // Handle preflight OPTIONS request
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: corsHeaders,
      body: '',
    };
  }

  const path = event.path || '';
  const authHeader = event.headers.authorization || event.headers.Authorization;

  // Route matching
  let route = '';
  if (path.includes('create-user')) route = 'create-user';
  else if (path.includes('delete-user')) route = 'delete-user';
  else if (path.includes('change-password')) route = 'change-password';
  else if (path.includes('change-login-id')) route = 'change-login-id';
  else if (path.includes('update-user')) route = 'update-user';
  else if (path.includes('reconcile-users')) route = 'reconcile-users';
  else if (path.includes('status')) route = 'status';
  else if (path.includes('search')) route = 'public-search';

  // 1. Status route (diagnostic check)
  if (route === 'status') {
    const statusData = getAdminStatus();
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify(statusData),
    };
  }

  // 2. Public Search route (isolated public verification, no admin auth required)
  if (route === 'public-search') {
    let q = '';
    if (event.body) {
      try {
        const parsed = JSON.parse(event.body);
        q = parsed.query || '';
      } catch {}
    }
    const searchResult = await handlePublicSearch(q);
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify(searchResult),
    };
  }

  if (route !== 'status' && route !== 'public-search' && route !== 'change-login-id' && route !== 'change-password' && !isAdminConfigured()) {
    return {
      statusCode: 503,
      headers: corsHeaders,
      body: JSON.stringify({
        success: false,
        error: 'Firebase Administrative service is required to perform this action.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      }),
    };
  }

  // Parse body
  let body: any = {};
  if (event.body) {
    try {
      body = JSON.parse(event.body);
    } catch {
      return {
        statusCode: 400,
        headers: corsHeaders,
        body: JSON.stringify({ success: false, error: 'Invalid JSON request body.' }),
      };
    }
  }

  try {
    // Verify caller identity and Production Manager authorization
    const caller = await verifyAdminCaller(authHeader);

    let result: any = null;

    switch (route) {
      case 'create-user':
        result = await handleCreateUser(caller, body);
        break;

      case 'delete-user':
        result = await handleDeleteUser(caller, body.targetUid);
        break;

      case 'change-password':
        result = await handleChangePassword(caller, body.targetUid, body.newPassword);
        break;

      case 'change-login-id':
        result = await handleChangeLoginId(caller, body.targetUid, body.newLoginId, body.newEmail);
        break;

      case 'update-user':
        result = await handleUpdateUser(caller, body.targetUid, body);
        break;

      case 'reconcile-users':
        result = await handleReconcileUsers(caller, body.action || 'check');
        break;

      default:
        return {
          statusCode: 404,
          headers: corsHeaders,
          body: JSON.stringify({ success: false, error: `Unknown admin API endpoint: ${path}` }),
        };
    }

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify(result),
    };
  } catch (err: any) {
    const statusCode = err?.status || 500;
    const errorMessage = err?.message || String(err);
    const errorCode = err?.code || 'ADMIN_API_ERROR';

    console.error(`[NETLIFY ADMIN API ERROR] Route: ${route}, Status: ${statusCode}:`, errorMessage);

    return {
      statusCode,
      headers: corsHeaders,
      body: JSON.stringify({
        success: false,
        error: errorMessage,
        code: errorCode,
      }),
    };
  }
}
