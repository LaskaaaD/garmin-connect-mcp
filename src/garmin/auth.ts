/**
 * Garmin Personal API authentication.
 *
 * - The API key is exchanged for an access token at the token endpoint
 *   (POST, `Authorization: ApiKey <key>`). The official client reads the body as plain text:
 *   the whole body is the JWT. A JSON body with an `access_token` field is tolerated.
 * - The token is kept in process memory only: never written to disk, logged or returned.
 * - The JWT `exp` claim is read to schedule refreshes. This is NOT a cryptographic
 *   verification of the token; Garmin verifies its own tokens.
 * - Refresh is single-flight: concurrent callers share one token request.
 * - A data request that gets HTTP 401 triggers one refresh and one retry, never more.
 */
import type { Logger } from '../logging/logger.js';
import type { Redactor } from '../security/redact.js';
import { buildUrl } from '../security/url-policy.js';
import type { Region } from '../config/env.js';
import type { Clock } from '../time/clock.js';
import { raceAbort } from '../util/abort.js';
import { GarminError, KEY_HELP, keyMissingError } from './errors.js';
import type { HttpClient, HttpRequest, HttpResponse } from './http.js';

export const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
/** Documented maximum lifetime of an access token (Garmin Personal API FAQ). */
export const DOCUMENTED_TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
const MAX_TOKEN_RESPONSE_BYTES = 16 * 1024;

interface CachedToken {
  value: string;
  expiresAt: number;
}

export interface TokenManagerOptions {
  http: HttpClient;
  region: Region;
  apiKey: string | null;
  clock: Clock;
  logger: Logger;
  redactor: Redactor;
  /** Refresh this long before expiry. Default 10 minutes. */
  refreshMarginMs?: number;
}

/** How long a key rejected by Garmin is not tried again. Restart the server after fixing the key. */
export const REJECTED_KEY_COOLDOWN_MS = 2 * 60_000;

export class TokenManager {
  readonly #o: TokenManagerOptions;
  readonly #margin: number;
  #token: CachedToken | null = null;
  #inflight: Promise<CachedToken> | null = null;
  #refreshCount = 0;
  /** A rejected key stays rejected for a while: every tool call must not ask Garmin again. */
  #rejected: { error: GarminError; at: number } | null = null;

  constructor(options: TokenManagerOptions) {
    this.#o = options;
    this.#margin = options.refreshMarginMs ?? 10 * 60 * 1000;
    options.redactor.addSecret(options.apiKey);
  }

  get hasApiKey(): boolean {
    return this.#o.apiKey !== null;
  }

  /** Number of completed token requests (diagnostics and tests). */
  get refreshCount(): number {
    return this.#refreshCount;
  }

  async getToken(signal?: AbortSignal): Promise<string> {
    const current = this.#token;
    if (current && current.expiresAt - this.#o.clock.now() > this.#margin) return current.value;
    const rejected = this.#rejected;
    if (rejected && this.#o.clock.now() - rejected.at < REJECTED_KEY_COOLDOWN_MS) throw rejected.error;
    if (!this.#inflight) {
      this.#inflight = this.#fetchToken().finally(() => {
        this.#inflight = null;
      });
    }
    const token = await raceAbort(this.#inflight, signal);
    return token.value;
  }

  /** Drops the cached token if it is still the given one (a stale 401 must not drop a fresh token). */
  invalidate(tokenValue: string): void {
    if (this.#token?.value === tokenValue) this.#token = null;
  }

  async #fetchToken(): Promise<CachedToken> {
    const apiKey = this.#o.apiKey;
    if (apiKey === null) throw keyMissingError();
    const request: HttpRequest = {
      endpointId: 'auth.token',
      method: 'POST',
      url: buildUrl(this.#o.region, TOKEN_PATH, {}),
      headers: { Authorization: `ApiKey ${apiKey}`, Accept: '*/*' },
      responseKind: 'text',
      acceptedContentTypes: [],
      maxBytes: MAX_TOKEN_RESPONSE_BYTES,
      retry: 'token',
    };
    let response: HttpResponse;
    try {
      response = await this.#o.http.request(request);
    } catch (caught) {
      if (
        caught instanceof GarminError &&
        (caught.status === 400 || caught.status === 401 || caught.status === 403)
      ) {
        const error = new GarminError(
          'GARMIN_KEY_INVALID_OR_EXPIRED',
          `Garmin did not accept the Personal API key (HTTP ${caught.status}). The key may be expired, deleted or mistyped. ${KEY_HELP}`,
          { status: caught.status, endpointId: 'auth.token' },
        );
        this.#rejected = { error, at: this.#o.clock.now() };
        throw error;
      }
      throw caught;
    }
    const value = extractToken(response.body);
    if (value === null) {
      throw new GarminError(
        'UPSTREAM_INVALID_RESPONSE',
        'The token endpoint returned an unexpected response format.',
        {
          endpointId: 'auth.token',
        },
      );
    }
    this.#o.redactor.addSecret(value);
    this.#rejected = null;
    const now = this.#o.clock.now();
    let expiresAt = readJwtExpiry(value);
    if (expiresAt === null) {
      this.#o.logger.warn('access token has no readable exp claim; assuming the documented 24 h lifetime');
      expiresAt = now + DOCUMENTED_TOKEN_LIFETIME_MS;
    }
    // Never trust an expiry further away than the documented maximum lifetime.
    expiresAt = Math.min(expiresAt, now + DOCUMENTED_TOKEN_LIFETIME_MS);
    if (this.#token) this.#o.redactor.removeSecret(this.#token.value);
    const token = { value, expiresAt };
    this.#token = token;
    this.#refreshCount += 1;
    this.#o.logger.info('access token obtained', { expiresInSeconds: Math.round((expiresAt - now) / 1000) });
    return token;
  }
}

function extractToken(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  const text = body.trim();
  if (JWT.test(text)) return text;
  if (text.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed !== null && typeof parsed === 'object' && 'access_token' in parsed) {
        const candidate = parsed.access_token;
        if (typeof candidate === 'string' && JWT.test(candidate.trim())) return candidate.trim();
      }
    } catch {
      return null;
    }
  }
  return null;
}

/** Reads the `exp` claim (seconds) without verifying the signature. Returns epoch ms or null. */
export function readJwtExpiry(token: string): number | null {
  const payload = token.split('.')[1];
  if (payload === undefined) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (json !== null && typeof json === 'object' && 'exp' in json) {
      const exp = json.exp;
      if (typeof exp === 'number' && Number.isFinite(exp) && exp > 0) return exp * 1000;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Sends an authorized request. On HTTP 401 the token is invalidated, refreshed once and the
 * request is retried once. A second 401 is final.
 */
export async function authorizedRequest(
  http: HttpClient,
  tokens: TokenManager,
  signal: AbortSignal | undefined,
  build: (token: string) => HttpRequest,
): Promise<HttpResponse> {
  const first = await tokens.getToken(signal);
  try {
    return await http.request(build(first));
  } catch (caught) {
    if (!(caught instanceof GarminError) || caught.code !== 'UNAUTHORIZED') throw caught;
    tokens.invalidate(first);
    const second = await tokens.getToken(signal);
    try {
      return await http.request(build(second));
    } catch (retryError) {
      if (retryError instanceof GarminError && retryError.code === 'UNAUTHORIZED') {
        throw new GarminError(
          'UNAUTHORIZED',
          `Garmin rejected a freshly issued access token (HTTP 401). The key may have been revoked. ${KEY_HELP}`,
          { status: 401, endpointId: retryError.endpointId ?? 'unknown' },
        );
      }
      throw retryError;
    }
  }
}
