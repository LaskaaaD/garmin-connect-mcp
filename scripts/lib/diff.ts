/**
 * Compares a Garmin OpenAPI document with the endpoint registry. Pure function, so the drift
 * check itself is tested (tests/contract/api-diff.test.ts) with synthetic, mutated documents.
 *
 * Checked per operation: presence, parameter names, required flags, parameter types and enum
 * values, the response schema name, top-level response properties the registry reads that the
 * spec does not define, and stated range limits. Checked for the document: the server hosts.
 */
import * as z from 'zod';
import type { EndpointDefinition } from '../../src/garmin/endpoints/types.js';
import { ALLOWED_HOSTS } from '../../src/security/url-policy.js';
import type { OpenApiDocument, SchemaRef } from './spec.js';
import { operations, statedRangeLimit } from './spec.js';

export interface DiffInput {
  doc: OpenApiDocument;
  endpoints: readonly EndpointDefinition[];
  excluded: readonly { method: string; path: string }[];
}

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: string[];
  anyOf?: JsonSchema[];
  $ref?: string;
}

const key = (method: string, path: string) => `${method} ${path}`;

/** JSON-schema type family, so integer and number compare equal. */
function family(type: string | string[] | undefined): string | null {
  const t = Array.isArray(type) ? type.find((x) => x !== 'null') : type;
  if (t === undefined) return null;
  return t === 'integer' ? 'number' : t;
}

function paramSchemas(e: EndpointDefinition): JsonSchema {
  return z.toJSONSchema(e.params, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
}

function resolveSchema(doc: OpenApiDocument, s: SchemaRef | undefined): JsonSchema | undefined {
  if (!s) return undefined;
  const components = (doc.components as { schemas?: Record<string, JsonSchema> } | undefined)?.schemas;
  if (s.$ref) return components?.[s.$ref.split('/').at(-1) ?? ''];
  if (s.type === 'array') return resolveSchema(doc, s.items);
  return s as JsonSchema;
}

/** Top-level property names of an object schema (or of the items of an array schema). */
function topLevelProperties(s: JsonSchema | undefined): string[] | null {
  if (!s) return null;
  if (s.items) return topLevelProperties(s.items);
  if (s.anyOf) {
    for (const option of s.anyOf) {
      const found = topLevelProperties(option);
      if (found) return found;
    }
    return null;
  }
  return s.properties ? Object.keys(s.properties) : null;
}

export function diffSpec({ doc, endpoints, excluded }: DiffInput): string[] {
  const problems: string[] = [];
  const specOps = operations(doc);
  const registry = new Map(endpoints.map((e) => [key(e.spec.method, e.spec.path), e]));
  const excludedKeys = new Set(excluded.map((x) => key(x.method, x.path)));
  const inSpec = new Set(specOps.map((o) => key(o.method, o.path)));

  const servers = ((doc as { servers?: { url: string }[] }).servers ?? []).map((s) => {
    try {
      return new URL(s.url).host;
    } catch {
      return s.url;
    }
  });
  const allowed = Object.values(ALLOWED_HOSTS);
  for (const host of servers) {
    if (!allowed.includes(host)) problems.push(`servers: new host ${host} is not in the URL allowlist`);
  }
  for (const host of allowed) {
    if (servers.length > 0 && !servers.includes(host))
      problems.push(`servers: allowlisted host ${host} is no longer listed in the spec`);
  }

  for (const op of specOps) {
    const k = key(op.method, op.path);
    if (excludedKeys.has(k)) continue;
    const e = registry.get(k);
    if (!e) {
      problems.push(
        `NEW operation in spec: ${k} (response ${op.response}). Add a registry entry or an exclusion with a reason.`,
      );
      continue;
    }
    const documented = [...e.spec.params].sort();
    const added = op.params.filter((p) => !documented.includes(p));
    const removed = documented.filter((p) => !op.params.includes(p));
    if (added.length) problems.push(`${e.id}: new parameters ${added.join(', ')}`);
    if (removed.length) problems.push(`${e.id}: parameters removed from spec ${removed.join(', ')}`);
    if (op.response !== e.spec.response)
      problems.push(`${e.id}: response changed ${e.spec.response} -> ${op.response}`);

    const ours = paramSchemas(e);
    for (const p of op.paramDetails) {
      const mine = ours.properties?.[p.name];
      if (!mine) continue; // logical name differs from the wire name; covered by the name check
      const required = ours.required?.includes(p.name) ?? false;
      if (p.required && !required && p.in !== 'path')
        problems.push(`${e.id}: parameter ${p.name} is required in the spec but optional here`);
      const specFamily = family(p.schema?.type);
      const myFamily = family(mine.type) ?? (mine.enum ? family(typeof mine.enum[0]) : null);
      if (
        specFamily &&
        myFamily &&
        specFamily !== myFamily &&
        !(specFamily === 'array' || myFamily === 'array')
      )
        problems.push(`${e.id}: parameter ${p.name} type ${myFamily} here, ${specFamily} in the spec`);
      const specEnum = p.schema?.enum ?? p.schema?.items?.enum;
      if (specEnum && mine.enum) {
        const missing = specEnum.filter((v) => !mine.enum?.includes(v));
        if (missing.length)
          problems.push(`${e.id}: parameter ${p.name} has new values in the spec: ${missing.join(', ')}`);
      }
    }

    if (e.response.kind === 'json') {
      const specProps = topLevelProperties(resolveSchema(doc, op.responseSchema));
      const mine = topLevelProperties(
        z.toJSONSchema(e.schema, { io: 'output', unrepresentable: 'any' }) as JsonSchema,
      );
      if (specProps && mine) {
        const unknown = mine.filter((p) => !specProps.includes(p));
        if (unknown.length)
          problems.push(`${e.id}: the registry reads fields the spec does not define: ${unknown.join(', ')}`);
      }
    }

    const limit = statedRangeLimit(op.text);
    if (e.range?.source === 'spec' && limit !== null && limit !== e.range.maxDays) {
      problems.push(`${e.id}: range limit changed ${String(e.range.maxDays)} -> ${String(limit)} days`);
    }
    if (e.range?.source === 'unverified' && limit !== null) {
      problems.push(
        `${e.id}: spec now states a ${String(limit)}-day limit (registry value ${String(e.range.maxDays)} is marked unverified)`,
      );
    }
  }
  for (const [k, e] of registry) {
    if (!inSpec.has(k)) problems.push(`REMOVED from spec: ${k} (${e.id}). Its tools may stop working.`);
  }
  return problems;
}
