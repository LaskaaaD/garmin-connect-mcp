/**
 * Gateway: the only way tools reach Garmin. For a registry endpoint and validated params it
 * splits long ranges into documented chunks, serves from the in-memory cache, de-duplicates
 * concurrent identical requests, authorizes the request and validates the response.
 */
import type * as z from 'zod';
import type { Region } from '../config/env.js';
import { MemoryCache } from '../cache/memory-cache.js';
import type { Logger } from '../logging/logger.js';
import { buildUrl } from '../security/url-policy.js';
import type { Clock } from '../time/clock.js';
import { diffDays, type IsoDate } from '../time/dates.js';
import { chunkRange, checkRange } from '../time/ranges.js';
import { raceAbort } from '../util/abort.js';
import { authorizedRequest, type TokenManager } from './auth.js';
import type { EndpointDefinition } from './endpoints/types.js';
import { GarminError } from './errors.js';
import type { HttpClient } from './http.js';

export interface CallOptions {
  signal?: AbortSignal | undefined;
  /** Skip the cache for this call (the fresh result is cached). */
  bypassCache?: boolean;
}

export interface CallResult<T> {
  /** Validated data, or null when Garmin returned no content. */
  data: T | null;
  /** The unvalidated upstream body (used only by the opt-in raw detail level). */
  raw: unknown;
  /** Epoch ms when the oldest contributing response was fetched from Garmin. */
  fetchedAt: number;
  fromCache: boolean;
  requests: number;
}

interface RawResult {
  body: unknown;
  fetchedAt: number;
  fromCache: boolean;
}

export interface GatewayOptions {
  http: HttpClient;
  tokens: TokenManager;
  region: Region;
  clock: Clock;
  logger: Logger;
  cacheEnabled: boolean;
  /** Today's date in the user's time zone (for cache TTLs). */
  today: () => IsoDate;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export class Gateway {
  readonly #o: GatewayOptions;
  readonly #cache: MemoryCache<unknown>;
  readonly #inflight = new Map<string, Promise<RawResult>>();
  #upstreamRequests = 0;

  constructor(options: GatewayOptions) {
    this.#o = options;
    this.#cache = new MemoryCache(options.clock);
  }

  get upstreamRequestCount(): number {
    return this.#upstreamRequests;
  }

  get hasApiKey(): boolean {
    return this.#o.tokens.hasApiKey;
  }

  async call<P extends z.ZodType, S extends z.ZodType>(
    endpoint: EndpointDefinition<P, S>,
    input: z.input<P>,
    options: CallOptions = {},
  ): Promise<CallResult<z.output<S>>> {
    const parsed = endpoint.params.safeParse(input);
    if (!parsed.success) {
      throw new GarminError('VALIDATION_ERROR', `Invalid parameters for ${endpoint.id}.`, {
        endpointId: endpoint.id,
      });
    }
    const params = parsed.data;
    const pieces = this.#split(endpoint, params);
    const results: RawResult[] = [];
    // Chunks run sequentially: long histories should not burst the upstream API.
    for (const piece of pieces) {
      results.push(await this.#fetchRaw(endpoint, piece, options));
    }

    const validated: z.output<S>[] = [];
    for (const result of results) {
      if (result.body === null) continue;
      const check = endpoint.schema.safeParse(result.body);
      if (!check.success) {
        throw new GarminError('UPSTREAM_INVALID_RESPONSE', 'Garmin returned data in an unexpected format.', {
          endpointId: endpoint.id,
        });
      }
      validated.push(check.data);
    }

    let data: z.output<S> | null = null;
    if (validated.length === 1) data = validated[0] ?? null;
    else if (validated.length > 1) {
      if (!endpoint.merge)
        throw new GarminError('INTERNAL_ERROR', 'Chunked endpoint has no merge function.', {
          endpointId: endpoint.id,
        });
      data = endpoint.merge(validated);
    }

    return {
      data,
      raw: results.length === 1 ? results[0]?.body : results.map((r) => r.body),
      fetchedAt: Math.min(...results.map((r) => r.fetchedAt)),
      fromCache: results.every((r) => r.fromCache),
      requests: results.filter((r) => !r.fromCache).length,
    };
  }

  /** Downloads a binary endpoint. Never cached. */
  async download<P extends z.ZodType>(
    endpoint: EndpointDefinition<P>,
    input: z.input<P>,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null> {
    if (endpoint.response.kind !== 'binary')
      throw new GarminError('INTERNAL_ERROR', 'Not a binary endpoint.');
    const parsed = endpoint.params.safeParse(input);
    if (!parsed.success)
      throw new GarminError('VALIDATION_ERROR', `Invalid parameters for ${endpoint.id}.`, {
        endpointId: endpoint.id,
      });
    const body = await this.#request(
      endpoint,
      parsed.data,
      signal,
      Math.min(maxBytes, endpoint.response.maxBytes),
    );
    return body instanceof Uint8Array ? body : null;
  }

  #split<P extends z.ZodType>(endpoint: EndpointDefinition<P>, params: z.output<P>): z.output<P>[] {
    const range = endpoint.range;
    if (!range) return [params];
    const record = params as Record<string, unknown>;
    const start = record[range.startKey];
    const end = record[range.endKey];
    if (typeof start !== 'string' || typeof end !== 'string') return [params];
    const problem = checkRange({ start, end }, Number.MAX_SAFE_INTEGER);
    if (problem)
      throw new GarminError('VALIDATION_ERROR', 'Invalid date range.', { endpointId: endpoint.id });
    return chunkRange({ start, end }, range.maxDays).map((chunk) => ({
      ...record,
      [range.startKey]: chunk.start,
      [range.endKey]: chunk.end,
    })) as z.output<P>[];
  }

  async #fetchRaw<P extends z.ZodType>(
    endpoint: EndpointDefinition<P>,
    params: z.output<P>,
    options: CallOptions,
  ): Promise<RawResult> {
    const key = `${endpoint.id}:${canonical(params)}`;
    const useCache = this.#o.cacheEnabled && endpoint.cacheClass !== 'none';
    if (useCache && !options.bypassCache) {
      const hit = this.#cache.get(key);
      if (hit) return { body: hit.value, fetchedAt: this.#o.clock.now() - hit.ageMs, fromCache: true };
    }
    let shared = this.#inflight.get(key);
    if (!shared) {
      // The shared request is not tied to any single caller's signal.
      shared = this.#request(endpoint, params, undefined, endpoint.response.maxBytes)
        .then((body) => {
          const fetchedAt = this.#o.clock.now();
          if (useCache) {
            const ttl = this.#ttl(endpoint, params);
            this.#cache.set(key, body, ttl, approximateSize(body));
          }
          return { body, fetchedAt, fromCache: false };
        })
        .finally(() => {
          this.#inflight.delete(key);
        });
      this.#inflight.set(key, shared);
    }
    return raceAbort(shared, options.signal);
  }

  async #request<P extends z.ZodType>(
    endpoint: EndpointDefinition<P>,
    params: z.output<P>,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<unknown> {
    const parts = endpoint.toRequest(params);
    const url = buildUrl(this.#o.region, endpoint.path, parts.pathParams, parts.query);
    this.#upstreamRequests += 1;
    const response = await authorizedRequest(this.#o.http, this.#o.tokens, signal, (token) => ({
      endpointId: endpoint.id,
      method: endpoint.method,
      url,
      headers: { Authorization: `Bearer ${token}`, Accept: endpoint.response.accept.join(', ') },
      responseKind: endpoint.response.kind,
      acceptedContentTypes: endpoint.response.accept,
      maxBytes,
      retry: 'idempotent',
      signal,
    }));
    return response.body;
  }

  /** Cache lifetime: reference data 24 h; older days 6 h; yesterday 15 min; today and future 5 min. */
  #ttl<P extends z.ZodType>(endpoint: EndpointDefinition<P>, params: z.output<P>): number {
    if (endpoint.cacheClass === 'reference') return 24 * HOUR;
    const newest = newestDate(params);
    if (newest === null) return 5 * MINUTE;
    const age = diffDays(newest, this.#o.today());
    if (age >= 3) return 6 * HOUR;
    if (age >= 1) return 15 * MINUTE;
    return 5 * MINUTE;
  }
}

function canonical(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}

function newestDate(params: unknown): IsoDate | null {
  if (params === null || typeof params !== 'object') return null;
  let newest: IsoDate | null = null;
  for (const value of Object.values(params as Record<string, unknown>)) {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && (newest === null || value > newest))
      newest = value;
  }
  return newest;
}

function approximateSize(body: unknown): number {
  if (body instanceof Uint8Array) return body.byteLength;
  try {
    return body === undefined ? 0 : JSON.stringify(body).length * 2;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}
