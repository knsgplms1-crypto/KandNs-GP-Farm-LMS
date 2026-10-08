import { Firestore, WriteBatch, writeBatch } from 'firebase/firestore';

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

