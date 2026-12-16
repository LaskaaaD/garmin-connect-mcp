/**
 * Low-level HTTP client for Garmin. Responsibilities: host allowlist, timeouts, caller
 * cancellation, blocked redirects, response size limits, content-type checks, bounded
 * retries with backoff and Retry-After, and request pacing. It knows nothing about tokens.
 */
import type { Logger } from '../logging/logger.js';
import { assertAllowedUrl } from '../security/url-policy.js';
import { abortReason, type Clock, type Sleep } from '../time/clock.js';
import { errorForStatus, GarminError, isAbortError } from './errors.js';
import type { RequestLimiter } from './rate-limit.js';
import { backoffDelay, parseRetryAfter } from './retry.js';

export type FetchLike = (input: URL, init: RequestInit) => Promise<Response>;
export type ResponseKind = 'json' | 'text' | 'binary';
export type RetryMode = 'idempotent' | 'token' | 'none';

export interface HttpRequest {
  endpointId: string;
  method: 'GET' | 'POST';
  url: URL;
  headers: Readonly<Record<string, string>>;
  responseKind: ResponseKind;
  /** Lower-case media types accepted for a non-empty body. Empty array: any type. */
  acceptedContentTypes: readonly string[];
  maxBytes: number;
  retry: RetryMode;
  signal?: AbortSignal | undefined;
}

export interface HttpResponse {
  status: number;
  contentType: string | null;
  /** Parsed JSON, a string, bytes, or null for an empty body / HTTP 204. */
  body: unknown;
}

export interface HttpClientOptions {
  fetch: FetchLike;
  clock: Clock;
  sleep: Sleep;
  random: () => number;
  limiter: RequestLimiter;
  logger: Logger;
  timeoutMs: number;
  maxRetries?: number;
  retryBudgetMs?: number;
  maxRetryAfterMs?: number;
}

export class HttpClient {
  readonly #o: Required<HttpClientOptions>;
  /** After a final HTTP 429, requests fail fast until this time (epoch ms). */
  #blockedUntil = 0;

  constructor(options: HttpClientOptions) {
    this.#o = { maxRetries: 2, retryBudgetMs: 15_000, maxRetryAfterMs: 30_000, ...options };
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    assertAllowedUrl(req.url);
    const startedAt = this.#o.clock.now();
    if (startedAt < this.#blockedUntil) {
      throw new GarminError(
        'RATE_LIMITED',
        'Garmin rate limit reached recently (HTTP 429); requests are paused. Retry later.',
        { retryable: true, retryAfterMs: this.#blockedUntil - startedAt, endpointId: req.endpointId },
      );
    }
    const maxAttempts = req.retry === 'none' ? 0 : req.retry === 'token' ? 1 : this.#o.maxRetries;
    for (let attempt = 0; ; attempt++) {
      if (req.signal?.aborted) throw cancelled(req);
      const t0 = this.#o.clock.now();
      try {
        const response = await this.#o.limiter.run(() => this.#once(req), req.signal);
        this.#o.logger.debug('upstream request', {
          endpoint: req.endpointId,
          status: response.status,
          attempt,
          durationMs: this.#o.clock.now() - t0,
        });
        return response;
      } catch (caught) {
        const error = this.#normalize(caught, req);
        this.#o.logger.debug('upstream request failed', {
          endpoint: req.endpointId,
          code: error.code,
          status: error.status ?? null,
          attempt,
        });
        const final =
          !error.retryable ||
          attempt >= maxAttempts ||
          (error.retryAfterMs !== undefined && error.retryAfterMs > this.#o.maxRetryAfterMs);
        const delay = error.retryAfterMs ?? backoffDelay(attempt, this.#o.random);
        if (final || this.#o.clock.now() - startedAt + delay > this.#o.retryBudgetMs) {
          if (error.code === 'RATE_LIMITED') {
            const pause = Math.min(
              error.retryAfterMs ?? DEFAULT_RATE_LIMIT_PAUSE_MS,
              MAX_RATE_LIMIT_PAUSE_MS,
            );
            this.#blockedUntil = Math.max(this.#blockedUntil, this.#o.clock.now() + pause);
          }
          throw error;
        }
        try {
          await this.#o.sleep(delay, req.signal);
        } catch {
          throw cancelled(req);
        }
      }
    }
  }

  #normalize(caught: unknown, req: HttpRequest): GarminError {
    if (caught instanceof GarminError) return caught;
    if (req.signal?.aborted || isAbortError(caught)) return cancelled(req);
    return new GarminError('INTERNAL_ERROR', 'An unexpected internal error occurred.', {
      endpointId: req.endpointId,
    });
  }

  async #once(req: HttpRequest): Promise<HttpResponse> {
    const timeout = new AbortController();
    const timer = setTimeout(() => {
      timeout.abort(
        new GarminError('UPSTREAM_TIMEOUT', 'Garmin did not respond in time.', {
          retryable: true,
          endpointId: req.endpointId,
        }),
      );
    }, this.#o.timeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout.signal]) : timeout.signal;
    try {
      let response: Response;
      try {
        if (signal.aborted) throw signal.reason;
        response = await this.#o.fetch(req.url, {
          method: req.method,
          headers: req.headers,
          redirect: 'manual',
          signal,
        });
      } catch {
        throw this.#transportError(req, timeout.signal);
      }

      const status = response.status;
      if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
        await discard(response);
        throw new GarminError('REDIRECT_BLOCKED', 'Garmin answered with a redirect, which is not followed.', {
          status,
          endpointId: req.endpointId,
        });
      }
      if (status === 204) {
        await discard(response);
        return { status, contentType: null, body: null };
      }
      if (status < 200 || status >= 300) {
        await discard(response);
        throw errorForStatus(
          status,
          req.endpointId,
          parseRetryAfter(response.headers.get('retry-after'), this.#o.clock.now()),
        );
      }

      const contentType = mediaType(response.headers.get('content-type'));
      let bytes: Uint8Array;
      try {
        bytes = await readLimited(response, req.maxBytes, req.endpointId);
      } catch (caught) {
        if (caught instanceof GarminError) throw caught;
        throw this.#transportError(req, timeout.signal);
      }
      if (bytes.byteLength === 0) return { status, contentType, body: null };

      if (
        req.acceptedContentTypes.length > 0 &&
        (contentType === null || !req.acceptedContentTypes.includes(contentType))
      ) {
        throw new GarminError('UPSTREAM_INVALID_RESPONSE', 'Garmin returned an unexpected content type.', {
          status,
          endpointId: req.endpointId,
        });
      }
      return { status, contentType, body: decodeBody(bytes, req) };
    } finally {
      clearTimeout(timer);
    }
  }

  #transportError(req: HttpRequest, timeoutSignal: AbortSignal): GarminError {
    if (timeoutSignal.aborted && !req.signal?.aborted) {
      const reason: unknown = timeoutSignal.reason;
      return reason instanceof GarminError
        ? reason
        : new GarminError('UPSTREAM_TIMEOUT', 'Garmin did not respond in time.', {
            retryable: true,
            endpointId: req.endpointId,
          });
    }
    if (req.signal?.aborted) return cancelled(req);
    return new GarminError('NETWORK_ERROR', 'Could not reach Garmin (network or DNS error).', {
      retryable: true,
      endpointId: req.endpointId,
    });
  }
}

const DEFAULT_RATE_LIMIT_PAUSE_MS = 30_000;
const MAX_RATE_LIMIT_PAUSE_MS = 5 * 60_000;

/**
 * The error for a request whose caller signal fired. A tool deadline aborts with a
 * GarminError (UPSTREAM_TIMEOUT) as its reason, which is kept; anything else is ABORTED.
 */
function cancelled(req: HttpRequest): GarminError {
  const reason = req.signal ? abortReason(req.signal) : null;
  if (reason instanceof GarminError) return reason;
  return new GarminError('ABORTED', 'The request was cancelled.', {
    endpointId: req.endpointId,
    ...(reason ? { cause: reason } : {}),
  });
}

function mediaType(header: string | null): string | null {
  if (header === null) return null;
  const type = header.split(';')[0]?.trim().toLowerCase();
  return type === undefined || type === '' ? null : type;
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore: the body is irrelevant.
  }
}

async function readLimited(response: Response, maxBytes: number, endpointId: string): Promise<Uint8Array> {
  const tooLarge = (): GarminError =>
    new GarminError('RESPONSE_TOO_LARGE', 'The Garmin response exceeded the configured size limit.', {
      endpointId,
    });
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    throw tooLarge();
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function decodeBody(bytes: Uint8Array, req: HttpRequest): unknown {
  if (req.responseKind === 'binary') return bytes;
  const text = new TextDecoder('utf-8').decode(bytes);
  if (req.responseKind === 'text') return text;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GarminError('UPSTREAM_INVALID_RESPONSE', 'Garmin returned a response that is not valid JSON.', {
      endpointId: req.endpointId,
    });
  }
}
