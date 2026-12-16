import type * as z from 'zod';
import type { DataClass } from '../../config/policy.js';
import type { Toolset } from '../../config/toolsets.js';
import type { QueryValue } from '../../security/url-policy.js';

export type ApiTag = 'Activity' | 'Health' | "Women's Health" | 'User Profile';
export type CacheClass = 'reference' | 'daily' | 'none';

/** Where a documented fact (for example a range limit) comes from. */
export type FactSource = 'spec' | 'unverified';

export interface RequestParts {
  pathParams: Record<string, string | number>;
  query: Record<string, QueryValue>;
}

export interface RangeSpec {
  /** Names of the start/end date fields in the validated params. */
  startKey: string;
  endKey: string;
  /** Maximum inclusive range length per upstream request. */
  maxDays: number;
  source: FactSource;
}

/** The OpenAPI operation this definition implements, used by the API drift check. */
export interface SpecOperation {
  method: 'GET' | 'POST';
  path: string;
  /** Every parameter name documented for the operation (path and query). */
  params: readonly string[];
  /** Response schema name in the spec, for drift detection. */
  response: string;
}

export interface EndpointDefinition<P extends z.ZodType = z.ZodType, S extends z.ZodType = z.ZodType> {
  id: string;
  method: 'GET';
  path: string;
  tag: ApiTag;
  summary: string;
  /** Strict schema of the logical parameters this server sends. */
  params: P;
  toRequest: (params: z.output<P>) => RequestParts;
  range?: RangeSpec;
  response: {
    kind: 'json' | 'binary';
    accept: readonly string[];
    maxBytes: number;
    noContentMeansNoData: boolean;
  };
  /** Lenient schema of the upstream response (see schema.ts). */
  schema: S;
  /** Combines chunked responses into one value. Required when `range` may produce chunks. */
  merge?: (parts: z.output<S>[]) => z.output<S>;
  /** Data classes this endpoint's raw response contains. */
  sensitivity: readonly DataClass[];
  cacheClass: CacheClass;
  toolset: Toolset;
  tools: readonly string[];
  spec: SpecOperation;
  /** Documented units and caveats, shown in generated API coverage docs. */
  notes: readonly string[];
  verifiedAt: string;
}

export function defineEndpoint<P extends z.ZodType, S extends z.ZodType>(
  definition: EndpointDefinition<P, S>,
): EndpointDefinition<P, S> {
  return definition;
}

export const SPEC_SOURCE = 'Garmin Connect Personal API Swagger docs, OpenAPI 3.0.1, API version 1.0.0';
/**
 * Date of the last comparison of this registry with the public spec (npm run api:diff). It is
 * not a live verification: no endpoint has been confirmed against the real API by this project.
 */
export const VERIFIED_AT = '2026-12-16';
export const JSON_RESPONSE = {
  kind: 'json',
  accept: ['application/json'],
  maxBytes: 5 * 1024 * 1024,
  noContentMeansNoData: true,
} as const;
