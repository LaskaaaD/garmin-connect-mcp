/**
 * In-memory stand-in for the Garmin Personal API used by every test. No network access.
 * Routes match the URL pathname exactly or by regular expression.
 */
import type { FetchLike } from '../../src/garmin/http.js';

export const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
/** Synthetic key used only in tests. It is not a real Garmin key. */
export const TEST_API_KEY = 'test-personal-api-key-000000000000';

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  host: string;
  /** The caller's abort signal, for responders that simulate a hanging upstream. */
  signal?: AbortSignal;
}

export type Responder = (req: RecordedRequest, count: number) => Response | Promise<Response>;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function base64url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

/** A syntactically valid, unsigned test JWT. */
export function makeJwt(expSeconds: number | null, subject = 'synthetic-user'): string {
  const payload: Record<string, unknown> = { sub: subject, iat: 1 };
  if (expSeconds !== null) payload['exp'] = expSeconds;
  return `${base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64url(JSON.stringify(payload))}.c2lnbmF0dXJl`;
}

export class FakeGarmin {
  readonly requests: RecordedRequest[] = [];
  readonly #routes: { match: string | RegExp; respond: Responder }[] = [];
  readonly #counts = new Map<string, number>();
  readonly now: () => number;
  tokenCounter = 0;

  constructor(now: () => number) {
    this.now = now;
    this.on(TOKEN_PATH, (req: RecordedRequest) => {
      if (req.method !== 'POST' || req.headers.get('authorization') !== `ApiKey ${TEST_API_KEY}`) {
        return new Response('', { status: 401 });
      }
      this.tokenCounter += 1;
      return new Response(
        `${makeJwt(Math.floor(this.now() / 1000) + 24 * 3600, `t${String(this.tokenCounter)}`)}\n`,
        {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        },
      );
    });
  }

  /** Registers a route. A non-function value is returned as JSON 200. Later routes win. */
  on(match: string | RegExp, respond: unknown): this {
    if (respond instanceof Response)
      throw new Error('Pass a responder function or a plain value, not a Response.');
    const responder: Responder = typeof respond === 'function' ? (respond as Responder) : () => json(respond);
    this.#routes.unshift({ match, respond: responder });
    return this;
  }

  /** Requests to a path, excluding the token endpoint unless asked. */
  calls(match: string | RegExp): RecordedRequest[] {
    return this.requests.filter((r) => (typeof match === 'string' ? r.path === match : match.test(r.path)));
  }

  dataRequests(): RecordedRequest[] {
    return this.requests.filter((r) => r.path !== TOKEN_PATH);
  }

  readonly fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const req: RecordedRequest = {
      method: init.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init.headers),
      host: url.host,
      ...(init.signal ? { signal: init.signal } : {}),
    };
    this.requests.push(req);
    if (init.signal?.aborted) throw init.signal.reason;
    const route = this.#routes.find((r) =>
      typeof r.match === 'string' ? r.match === url.pathname : r.match.test(url.pathname),
    );
    if (!route) return new Response('not found', { status: 404 });
    const key = String(route.match);
    const count = (this.#counts.get(key) ?? 0) + 1;
    this.#counts.set(key, count);
    return route.respond(req, count);
  };
}
