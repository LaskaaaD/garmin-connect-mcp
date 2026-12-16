/**
 * Error model. Messages are fixed, safe strings: upstream response bodies, headers and
 * secret values are never copied into an error.
 */

export type ErrorCode =
  | 'GARMIN_KEY_MISSING'
  | 'GARMIN_KEY_INVALID_OR_EXPIRED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'UPSTREAM_BAD_REQUEST'
  | 'NOT_ACCEPTABLE'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'UPSTREAM_INVALID_RESPONSE'
  | 'RESPONSE_TOO_LARGE'
  | 'REDIRECT_BLOCKED'
  | 'HOST_NOT_ALLOWED'
  | 'ABORTED'
  | 'VALIDATION_ERROR'
  | 'RANGE_TOO_LARGE'
  | 'DISABLED_BY_POLICY'
  | 'EXPORT_FAILED'
  | 'INTERNAL_ERROR';

export interface GarminErrorOptions {
  status?: number;
  retryable?: boolean;
  retryAfterMs?: number;
  endpointId?: string;
  cause?: unknown;
}

export class GarminError extends Error {
  readonly code: ErrorCode;
  readonly status: number | undefined;
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;
  readonly endpointId: string | undefined;

  constructor(code: ErrorCode, message: string, options: GarminErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GarminError';
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.endpointId = options.endpointId;
  }
}

export const KEY_HELP =
  'Create or renew a Personal API key at https://connect.garmin.com/app/settings/personalApiToken and update the configured key.';

export function keyMissingError(): GarminError {
  return new GarminError(
    'GARMIN_KEY_MISSING',
    `No Garmin Personal API key is configured. Set GARMIN_API_KEY (or GARMIN_API_KEY_FILE) in the MCP client configuration. ${KEY_HELP}`,
  );
}

/** Maps an upstream HTTP status to an error. Never includes the response body. */
export function errorForStatus(status: number, endpointId: string, retryAfterMs?: number): GarminError {
  const base = { status, endpointId };
  if (status === 400)
    return new GarminError(
      'UPSTREAM_BAD_REQUEST',
      'Garmin rejected the request parameters (HTTP 400).',
      base,
    );
  if (status === 401)
    return new GarminError('UNAUTHORIZED', 'Garmin rejected the access token (HTTP 401).', base);
  if (status === 403) {
    return new GarminError(
      'FORBIDDEN',
      'Garmin denied access to this data (HTTP 403). The feature may not be available for this account.',
      base,
    );
  }
  if (status === 404) return new GarminError('NOT_FOUND', 'Garmin found no such resource (HTTP 404).', base);
  if (status === 406)
    return new GarminError(
      'NOT_ACCEPTABLE',
      'Garmin cannot produce the requested content type (HTTP 406).',
      base,
    );
  if (status === 429) {
    return new GarminError('RATE_LIMITED', 'Garmin rate limit reached (HTTP 429). Retry later.', {
      ...base,
      retryable: true,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    });
  }
  if (status >= 500) {
    return new GarminError('UPSTREAM_UNAVAILABLE', `Garmin returned a server error (HTTP ${status}).`, {
      ...base,
      retryable: status === 502 || status === 503 || status === 504,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    });
  }
  return new GarminError(
    'UPSTREAM_INVALID_RESPONSE',
    `Garmin returned an unexpected status (HTTP ${status}).`,
    base,
  );
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) ||
    (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
  );
}

export function toGarminError(error: unknown, endpointId?: string): GarminError {
  if (error instanceof GarminError) return error;
  const extra = endpointId === undefined ? {} : { endpointId };
  if (isAbortError(error)) return new GarminError('ABORTED', 'The request was cancelled.', extra);
  return new GarminError('INTERNAL_ERROR', 'An unexpected internal error occurred.', extra);
}
