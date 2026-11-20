export class ApiResponseError extends Error {
  status: number;
  code?: string;
  data?: any;

  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export const HTML_FALLBACK_ERROR_MESSAGE =
  'Backend API service is unreachable or incorrectly routed. Expected JSON but received HTML.';

/**
 * Safely parses and validates a JSON API response.
 * - Checks Content-Type header and body prefix to detect HTML SPA fallback pages (even with HTTP 200).
 * - Rejects empty or malformed JSON bodies instead of silently falling back to `{}`.
 * - Verifies HTTP status (`res.ok`) and application-level `success` flag.
 */
export async function parseApiJsonResponse<T extends Record<string, any> = Record<string, any>>(
  res: Response,
  fallbackErrorMessage = 'Request failed'
): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<HTML') ||
    trimmed.startsWith('<')
  ) {
    throw new ApiResponseError(HTML_FALLBACK_ERROR_MESSAGE, res.status, 'HTML_INSTEAD_OF_JSON');
  }

  if (!trimmed) {
    throw new ApiResponseError(
      `${fallbackErrorMessage}: Empty response from server (Server Status ${res.status}).`,
      res.status,
      'EMPTY_RESPONSE'
    );
  }

  if (contentType && !contentType.includes('application/json') && !contentType.includes('+json')) {
    throw new ApiResponseError(
      `${fallbackErrorMessage}: Unexpected response Content-Type "${contentType}" (Server Status ${res.status}).`,
      res.status,
      'INVALID_CONTENT_TYPE'
    );
  }

  let data: any;
  try {
    data = JSON.parse(trimmed);
  } catch {
    throw new ApiResponseError(
      `${fallbackErrorMessage}: Malformed JSON response from server (Server Status ${res.status}).`,
      res.status,
      'MALFORMED_JSON'
    );
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiResponseError(
      `${fallbackErrorMessage}: Unexpected JSON payload structure (Server Status ${res.status}).`,
      res.status,
      'INVALID_JSON_SHAPE'
    );
  }

  if (!res.ok || data.success === false) {
    throw new ApiResponseError(
      data.error || data.message || `${fallbackErrorMessage} (Server Status ${res.status})`,
      res.status,
      data.code,
      data
    );
  }

  return data as T;
}
