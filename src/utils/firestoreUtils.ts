import { Firestore, WriteBatch, writeBatch } from 'firebase/firestore';
import { auth } from '../firebase';

/**
 * Utility to retry Firestore operations with exponential backoff
 * when bandwidth or resource limits are reached per Firestore
 * "Ramping up traffic" and "Handling Resource-Exhausted" guidelines.
 */
export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  maxRetries = 6,
  initialDelayMs = 1500
): Promise<T> {
  let delay = initialDelayMs;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      const errCode = String(err?.code || '').toLowerCase();
      const errMsg = String(err?.message || err || '').toLowerCase();
      const isResourceExhausted =
        errCode.includes('resource-exhausted') ||
        errCode.includes('unavailable') ||
        errCode.includes('deadline-exceeded') ||
        errMsg.includes('resource-exhausted') ||
        errMsg.includes('maximum bandwidth') ||
        errMsg.includes('bandwidth') ||
        errMsg.includes('backoff delay') ||
        errMsg.includes('overloading the backend') ||
        errMsg.includes('quota exceeded');

      if (isResourceExhausted && attempt < maxRetries - 1) {
        // Jittered backoff to prevent thundering herd and allow Firestore token bucket to recover
        const jitter = Math.floor(Math.random() * 500);
        const waitTime = delay + jitter;
        console.warn(
          `[FIRESTORE BACKOFF] Resource exhausted or throttled, retrying in ${waitTime}ms (attempt ${attempt + 1}/${maxRetries})...`
        );
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        delay = Math.min(delay * 2, 16000);
        continue;
      }
      throw err;
    }
  }
  return fn();
}

/**
 * Commits a list of batch operations in paced chunks to prevent exceeding
 * Firestore maximum bandwidth for writes (e.g. 500/50/5 rule).
 */
export async function commitChunkedOperations(
  db: Firestore,
  operations: Array<(batch: WriteBatch) => void>,
  chunkSize = 20,
  interChunkDelayMs = 200
): Promise<number> {
  if (operations.length === 0) return 0;

  let processed = 0;
  for (let i = 0; i < operations.length; i += chunkSize) {
    const chunkOps = operations.slice(i, i + chunkSize);
    const batch = writeBatch(db);

    for (const op of chunkOps) {
      op(batch);
    }

    await withExponentialBackoff(() => batch.commit());
    processed += chunkOps.length;

    // Small pacing delay between chunks to avoid write bursts
    if (i + chunkSize < operations.length && interChunkDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, interChunkDelayMs));
    }
  }

  return processed;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function logFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  currentUser?: {
    uid?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerData?: Array<{ providerId?: string | null; email?: string | null }>;
  } | null
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId ?? null,
          email: provider.email ?? null,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId ?? null,
          email: provider.email ?? null,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

