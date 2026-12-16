import { describe, expect, it, vi } from 'vitest';
import { authorizedRequest, readJwtExpiry, TokenManager } from '../../src/garmin/auth.js';
import { GarminError } from '../../src/garmin/errors.js';
import { HttpClient, type FetchLike, type HttpRequest } from '../../src/garmin/http.js';
import { RequestLimiter } from '../../src/garmin/rate-limit.js';
import { silentLogger } from '../../src/logging/logger.js';
import { Redactor } from '../../src/security/redact.js';
import { buildUrl } from '../../src/security/url-policy.js';
import { FakeGarmin, json, makeJwt, TEST_API_KEY, TOKEN_PATH } from '../helpers/fake-garmin.js';

const START = Date.parse('2026-03-15T08:00:00Z');

function setup(
  fetch?: FetchLike,
  opts: { timeoutMs?: number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> } = {},
) {
  let now = START;
  const clock = { now: () => now };
  const sleeps: number[] = [];
  const sleep =
    opts.sleep ??
    (async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    });
  const garmin = new FakeGarmin(() => now);
  const http = new HttpClient({
    fetch: fetch ?? garmin.fetch,
    clock,
    sleep,
    random: () => 0.5,
    limiter: new RequestLimiter({ requestsPerSecond: 1000, maxConcurrency: 10, clock, sleep }),
    logger: silentLogger,
    timeoutMs: opts.timeoutMs ?? 5_000,
  });
  const redactor = new Redactor();
  const tokens = new TokenManager({
    http,
    region: 'global',
    apiKey: TEST_API_KEY,
    clock,
    logger: silentLogger,
    redactor,
  });
  return { garmin, http, tokens, redactor, sleeps, advance: (ms: number) => (now += ms), clock };
}

const req = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  endpointId: 'test.endpoint',
  method: 'GET',
  url: buildUrl('global', '/test-service/data', {}),
  headers: { Accept: 'application/json' },
  responseKind: 'json',
  acceptedContentTypes: ['application/json'],
  maxBytes: 1024,
  retry: 'idempotent',
  ...overrides,
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return error instanceof GarminError ? error.code : `non-garmin: ${String(error)}`;
  }
}

describe('HttpClient', () => {
  it('parses JSON and treats 204 and empty bodies as no data', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', (_r: unknown, n: number) =>
      n === 1
        ? json({ a: 1 })
        : n === 2
          ? new Response(null, { status: 204 })
          : new Response('', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    expect((await t.http.request(req())).body).toEqual({ a: 1 });
    expect((await t.http.request(req())).body).toBeNull();
    expect((await t.http.request(req())).body).toBeNull();
  });

  it.each([
    [400, 'UPSTREAM_BAD_REQUEST'],
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND'],
    [406, 'NOT_ACCEPTABLE'],
    [418, 'UPSTREAM_INVALID_RESPONSE'],
    [500, 'UPSTREAM_UNAVAILABLE'],
  ])('maps HTTP %i to %s without retrying', async (status, code) => {
    const t = setup();
    t.garmin.on('/test-service/data', () => new Response('{"secret":"upstream body"}', { status }));
    const error = await t.http.request(req()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GarminError);
    expect((error as GarminError).code).toBe(code);
    expect((error as GarminError).message).not.toContain('upstream body');
    expect(t.garmin.calls('/test-service/data')).toHaveLength(1);
  });

  it('retries 503 with backoff and succeeds', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', (_r: unknown, n: number) =>
      n < 3 ? new Response('', { status: 503 }) : json({ ok: true }),
    );
    expect((await t.http.request(req())).body).toEqual({ ok: true });
    expect(t.garmin.calls('/test-service/data')).toHaveLength(3);
    expect(t.sleeps.length).toBe(2);
  });

  it('honors Retry-After seconds for 429 and gives up after the retry limit', async () => {
    const t = setup();
    t.garmin.on(
      '/test-service/data',
      () => new Response('', { status: 429, headers: { 'retry-after': '2' } }),
    );
    expect(await codeOf(t.http.request(req()))).toBe('RATE_LIMITED');
    expect(t.sleeps).toEqual([2000, 2000]);
    expect(t.garmin.calls('/test-service/data')).toHaveLength(3);
  });

  it('does not wait for an excessive Retry-After', async () => {
    const t = setup();
    t.garmin.on(
      '/test-service/data',
      () => new Response('', { status: 429, headers: { 'retry-after': '3600' } }),
    );
    const error = (await t.http.request(req()).catch((e: unknown) => e)) as GarminError;
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryAfterMs).toBe(3_600_000);
    expect(t.sleeps).toEqual([]);
  });

  it('does not retry when retry is none', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', () => new Response('', { status: 503 }));
    expect(await codeOf(t.http.request(req({ retry: 'none' })))).toBe('UPSTREAM_UNAVAILABLE');
    expect(t.garmin.calls('/test-service/data')).toHaveLength(1);
  });

  it('blocks redirects', async () => {
    const t = setup();
    t.garmin.on(
      '/test-service/data',
      () => new Response('', { status: 302, headers: { location: 'https://evil.invalid/' } }),
    );
    expect(await codeOf(t.http.request(req()))).toBe('REDIRECT_BLOCKED');
  });

  it('rejects wrong content types, invalid JSON and oversized bodies', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', (_r: unknown, n: number) =>
      n === 1
        ? new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })
        : n === 2
          ? new Response('{not json', {
              status: 200,
              headers: { 'content-type': 'application/json; charset=utf-8' },
            })
          : json({ big: 'x'.repeat(5000) }),
    );
    expect(await codeOf(t.http.request(req()))).toBe('UPSTREAM_INVALID_RESPONSE');
    expect(await codeOf(t.http.request(req()))).toBe('UPSTREAM_INVALID_RESPONSE');
    expect(await codeOf(t.http.request(req()))).toBe('RESPONSE_TOO_LARGE');
  });

  it('rejects a declared content-length above the limit', async () => {
    const t = setup(
      async () =>
        new Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-length': '999999' },
        }),
    );
    expect(await codeOf(t.http.request(req()))).toBe('RESPONSE_TOO_LARGE');
  });

  it('returns binary bodies', async () => {
    const t = setup();
    t.garmin.on(
      '/test-service/data',
      () =>
        new Response(new Uint8Array([0x50, 0x4b, 3, 4]), {
          status: 200,
          headers: { 'content-type': 'application/x-zip-compressed' },
        }),
    );
    const res = await t.http.request(
      req({ responseKind: 'binary', acceptedContentTypes: ['application/x-zip-compressed'] }),
    );
    expect(res.body).toBeInstanceOf(Uint8Array);
  });

  it('maps network errors and retries them', async () => {
    let n = 0;
    const t = setup(async () => {
      n += 1;
      if (n === 1) throw new TypeError('fetch failed: getaddrinfo ENOTFOUND');
      return json({ ok: 1 });
    });
    expect((await t.http.request(req())).body).toEqual({ ok: 1 });
    const t2 = setup(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await codeOf(t2.http.request(req()))).toBe('NETWORK_ERROR');
  });

  it('times out a hanging request', async () => {
    const hanging: FetchLike = (_u, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const t = setup(hanging, { timeoutMs: 20 });
    expect(await codeOf(t.http.request(req({ retry: 'none' })))).toBe('UPSTREAM_TIMEOUT');
  });

  it('propagates caller cancellation', async () => {
    const controller = new AbortController();
    const hanging: FetchLike = (_u, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const t = setup(hanging);
    const pending = t.http.request(req({ signal: controller.signal }));
    controller.abort();
    expect(await codeOf(pending)).toBe('ABORTED');
    expect(await codeOf(t.http.request(req({ signal: controller.signal })))).toBe('ABORTED');
  });

  it('refuses non-allowlisted URLs before any network call', async () => {
    const fetch = vi.fn<FetchLike>();
    const t = setup(fetch);
    expect(await codeOf(t.http.request(req({ url: new URL('https://evil.invalid/x') })))).toBe(
      'HOST_NOT_ALLOWED',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('TokenManager', () => {
  it('requests a token with the ApiKey header and caches it', async () => {
    const t = setup();
    const a = await t.tokens.getToken();
    const b = await t.tokens.getToken();
    expect(a).toBe(b);
    const call = t.garmin.calls(TOKEN_PATH)[0]!;
    expect(call.method).toBe('POST');
    expect(call.headers.get('authorization')).toBe(`ApiKey ${TEST_API_KEY}`);
    expect(call.headers.get('accept')).toBe('*/*');
    expect(t.tokens.refreshCount).toBe(1);
    expect(t.redactor.redactString(a)).not.toContain(a);
  });

  it('single-flights concurrent refreshes', async () => {
    const t = setup();
    const tokens = await Promise.all(Array.from({ length: 10 }, () => t.tokens.getToken()));
    expect(new Set(tokens).size).toBe(1);
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(1);
  });

  it('refreshes before expiry', async () => {
    const t = setup();
    const first = await t.tokens.getToken();
    t.advance(23 * 3600 * 1000 + 51 * 60 * 1000);
    const second = await t.tokens.getToken();
    expect(second).not.toBe(first);
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(2);
  });

  it('never trusts an exp claim beyond the documented 24 h lifetime', async () => {
    const t = setup();
    t.garmin.on(
      TOKEN_PATH,
      (_r: unknown, n: number) =>
        new Response(makeJwt(Math.floor(START / 1000) + 30 * 24 * 3600, `t${String(n)}`), { status: 200 }),
    );
    const first = await t.tokens.getToken();
    t.advance(25 * 3600 * 1000);
    expect(await t.tokens.getToken()).not.toBe(first);
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(2);
  });

  it('accepts JSON-wrapped tokens and missing exp (24 h fallback)', async () => {
    const t = setup();
    t.garmin.on(
      TOKEN_PATH,
      (_r: unknown, n: number) =>
        new Response(n === 1 ? JSON.stringify({ access_token: makeJwt(null) }) : 'not a token', {
          status: 200,
        }),
    );
    expect(await t.tokens.getToken()).toBe(makeJwt(null));
    t.advance(25 * 3600 * 1000);
    expect(await codeOf(t.tokens.getToken())).toBe('UPSTREAM_INVALID_RESPONSE');
  });

  it.each([400, 401, 403])('maps token HTTP %i to an invalid or expired key', async (status) => {
    const t = setup();
    t.garmin.on(TOKEN_PATH, () => new Response('', { status }));
    const error = (await t.tokens.getToken().catch((e: unknown) => e)) as GarminError;
    expect(error.code).toBe('GARMIN_KEY_INVALID_OR_EXPIRED');
    expect(error.message).not.toContain(TEST_API_KEY);
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(1);
  });

  it('retries the token request once on server errors', async () => {
    const t = setup();
    t.garmin.on(TOKEN_PATH, () => new Response('', { status: 503 }));
    expect(await codeOf(t.tokens.getToken())).toBe('UPSTREAM_UNAVAILABLE');
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(2);
  });

  it('reports a missing key', async () => {
    const t = setup();
    const tokens = new TokenManager({
      http: t.http,
      region: 'global',
      apiKey: null,
      clock: t.clock,
      logger: silentLogger,
      redactor: new Redactor(),
    });
    expect(tokens.hasApiKey).toBe(false);
    expect(await codeOf(tokens.getToken())).toBe('GARMIN_KEY_MISSING');
  });

  it('reads JWT expiry without verifying the signature', () => {
    expect(readJwtExpiry(makeJwt(1_800_000_000))).toBe(1_800_000_000_000);
    expect(readJwtExpiry(makeJwt(null))).toBeNull();
    expect(readJwtExpiry('a.%%%.c')).toBeNull();
  });
});

describe('authorizedRequest', () => {
  const build = (token: string): HttpRequest =>
    req({ headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });

  it('refreshes once after a 401 and retries once', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', (r: { headers: Headers }, n: number) =>
      n === 1
        ? new Response('', { status: 401 })
        : json({ auth: r.headers.get('authorization')?.slice(0, 7) }),
    );
    const res = await authorizedRequest(t.http, t.tokens, undefined, build);
    expect(res.body).toEqual({ auth: 'Bearer ' });
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(2);
    expect(t.garmin.calls('/test-service/data')).toHaveLength(2);
  });

  it('stops after a second 401', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', () => new Response('', { status: 401 }));
    const error = (await authorizedRequest(t.http, t.tokens, undefined, build).catch(
      (e: unknown) => e,
    )) as GarminError;
    expect(error.code).toBe('UNAUTHORIZED');
    expect(error.message).toMatch(/freshly issued/);
    expect(t.garmin.calls('/test-service/data')).toHaveLength(2);
    expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(2);
  });

  it('passes other errors through', async () => {
    const t = setup();
    t.garmin.on('/test-service/data', () => new Response('', { status: 404 }));
    expect(await codeOf(authorizedRequest(t.http, t.tokens, undefined, build))).toBe('NOT_FOUND');
  });
});

describe('edge cases', () => {
  it('stops retrying when cancelled during the backoff wait', async () => {
    const controller = new AbortController();
    const t = setup(undefined, {
      sleep: async () => {
        controller.abort();
        throw new Error('aborted');
      },
    });
    t.garmin.on('/test-service/data', () => new Response('', { status: 503 }));
    expect(await codeOf(t.http.request(req({ signal: controller.signal })))).toBe('ABORTED');
  });

  it('maps a broken response stream to a network error', async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.error(new Error('socket hang up'));
      },
    });
    const t = setup(
      async () => new Response(broken, { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    expect(await codeOf(t.http.request(req({ retry: 'none' })))).toBe('NETWORK_ERROR');
  });

  it('rejects malformed JSON token responses', async () => {
    const t = setup();
    t.garmin.on(TOKEN_PATH, () => new Response('{not json', { status: 200 }));
    expect(await codeOf(t.tokens.getToken())).toBe('UPSTREAM_INVALID_RESPONSE');
    t.garmin.on(TOKEN_PATH, () => new Response(JSON.stringify({ access_token: 42 }), { status: 200 }));
    expect(await codeOf(t.tokens.getToken())).toBe('UPSTREAM_INVALID_RESPONSE');
  });

  it('passes a non-401 error from the retried request through', async () => {
    const t = setup();
    t.garmin.on(
      '/test-service/data',
      (_r: unknown, n: number) => new Response('', { status: n === 1 ? 401 : 404 }),
    );
    const build = (token: string): HttpRequest => req({ headers: { Authorization: `Bearer ${token}` } });
    expect(await codeOf(authorizedRequest(t.http, t.tokens, undefined, build))).toBe('NOT_FOUND');
  });

  it('does not drop a fresh token when a stale one is invalidated', async () => {
    const t = setup();
    const first = await t.tokens.getToken();
    t.tokens.invalidate('some-other-token');
    expect(await t.tokens.getToken()).toBe(first);
  });

  it('maps an unexpected failure to an internal error without details', async () => {
    const t = setup(async () => ({ status: 200 }) as unknown as Response);
    const error = (await t.http.request(req({ retry: 'none' })).catch((e: unknown) => e)) as GarminError;
    expect(error.code).toBe('INTERNAL_ERROR');
  });

  it('cancels a request that is still waiting for a concurrency slot', async () => {
    const clock = { now: () => START };
    const sleep = async () => undefined;
    const hanging: FetchLike = () => new Promise<Response>(() => undefined);
    const http = new HttpClient({
      fetch: hanging,
      clock,
      sleep,
      random: () => 0.5,
      limiter: new RequestLimiter({ requestsPerSecond: 1000, maxConcurrency: 1, clock, sleep }),
      logger: silentLogger,
      timeoutMs: 60_000,
    });
    void http.request(req({ retry: 'none' })).catch(() => undefined);
    const controller = new AbortController();
    const queued = http.request(req({ retry: 'none', signal: controller.signal }));
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    expect(await codeOf(queued)).toBe('ABORTED');
  });
});
