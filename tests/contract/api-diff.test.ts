/**
 * Tests the drift check itself. A synthetic OpenAPI document is generated from the registry
 * (no Garmin text is stored in the repository); each mutation must be reported.
 */
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { diffSpec } from '../../scripts/lib/diff.js';
import type { OpenApiDocument, OpenApiOperation, OpenApiParameter } from '../../scripts/lib/spec.js';
import type { EndpointDefinition } from '../../src/garmin/endpoints/types.js';
import { allEndpoints, excludedOperations } from '../../src/garmin/registry.js';

interface Json {
  type?: string;
  enum?: unknown[];
  properties?: Record<string, Json>;
  items?: Json;
  required?: string[];
  anyOf?: Json[];
}

function props(s: Json): string[] {
  if (s.items) return props(s.items);
  if (s.anyOf) return s.anyOf.flatMap(props);
  return Object.keys(s.properties ?? {});
}

function syntheticSpec(endpoints: readonly EndpointDefinition[]): OpenApiDocument {
  const schemas: Record<string, unknown> = {};
  const paths: OpenApiDocument['paths'] = {};
  for (const e of endpoints) {
    const ours = z.toJSONSchema(e.params, { io: 'input', unrepresentable: 'any' }) as Json;
    const parameters: OpenApiParameter[] = e.spec.params.map((name) => {
      const inPath = e.spec.path.includes(`{${name}}`);
      const mine = ours.properties?.[name] ?? {};
      return {
        name,
        in: inPath ? 'path' : 'query',
        required: inPath || (ours.required?.includes(name) ?? false),
        schema: {
          ...(mine.type ? { type: mine.type } : {}),
          ...(mine.enum ? { enum: mine.enum } : {}),
        },
      };
    });
    let content: Record<string, { schema: Record<string, unknown> }>;
    if (e.response.kind === 'json') {
      const name = e.spec.response.replace(/\[\]$/, '');
      const fields = props(z.toJSONSchema(e.schema, { io: 'output', unrepresentable: 'any' }) as Json);
      // Several endpoints can return the same DTO: the synthetic schema holds all their fields.
      const known = (schemas[name] as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
      schemas[name] = {
        type: 'object',
        properties: { ...known, ...Object.fromEntries(fields.map((f) => [f, {}])) },
      };
      const ref = { $ref: `#/components/schemas/${name}` };
      content = {
        'application/json': { schema: e.spec.response.endsWith('[]') ? { type: 'array', items: ref } : ref },
      };
    } else {
      content = { [e.spec.response]: { schema: { type: 'string' } } };
    }
    const op: OpenApiOperation = { parameters, responses: { '200': { content } } };
    paths[e.spec.path] = { ...(paths[e.spec.path] ?? {}), [e.spec.method.toLowerCase()]: op };
  }
  return {
    openapi: '3.0.1',
    info: { title: 'synthetic', version: '0' },
    servers: [
      { url: 'https://personal.connectapi.garmin.com' },
      { url: 'https://personal.connectapi.garmin.cn' },
    ],
    paths,
    components: { schemas },
  };
}

const run = (doc: OpenApiDocument) =>
  diffSpec({ doc, endpoints: allEndpoints, excluded: excludedOperations });

function operation(doc: OpenApiDocument, path: string, method = 'get'): OpenApiOperation {
  return doc.paths[path]?.[method] as OpenApiOperation;
}

function param(doc: OpenApiDocument, path: string, name: string): OpenApiParameter {
  const found = operation(doc, path).parameters?.find((p) => p.name === name);
  if (!found) throw new Error(`no parameter ${name}`);
  return found;
}

const SEARCH = '/activitylist-service/activities/search/activities';

describe('api:diff', () => {
  it('reports nothing for a spec that matches the registry', () => {
    expect(run(syntheticSpec(allEndpoints))).toEqual([]);
  });

  it('reports a parameter that became required', () => {
    const doc = syntheticSpec(allEndpoints);
    param(doc, SEARCH, 'sortBy').required = true;
    expect(run(doc).join('\n')).toMatch(/sortBy is required in the spec/);
  });

  it('reports new enum values', () => {
    const doc = syntheticSpec(allEndpoints);
    const p = param(doc, SEARCH, 'sortOrder');
    p.schema = { type: 'string', enum: ['asc', 'desc', 'random'] };
    expect(run(doc).join('\n')).toMatch(/sortOrder has new values in the spec: random/);
  });

  it('reports a changed parameter type', () => {
    const doc = syntheticSpec(allEndpoints);
    param(doc, SEARCH, 'minDistance').schema = { type: 'string' };
    expect(run(doc).join('\n')).toMatch(/minDistance type number here, string in the spec/);
  });

  it('reports server hosts that are added or removed', () => {
    const doc = syntheticSpec(allEndpoints);
    doc.servers = [{ url: 'https://personal.connectapi.garmin.com' }, { url: 'https://api.example.invalid' }];
    const out = run(doc).join('\n');
    expect(out).toMatch(/new host api\.example\.invalid/);
    expect(out).toMatch(/personal\.connectapi\.garmin\.cn is no longer listed/);
  });

  it('reports fields the registry reads but the spec no longer defines', () => {
    const doc = syntheticSpec(allEndpoints);
    const schema = (doc.components?.schemas?.['DailySleepDTO'] ?? {}) as {
      properties: Record<string, unknown>;
    };
    delete schema.properties['sleepTimeSeconds'];
    expect(run(doc).join('\n')).toMatch(/sleep\.daily: the registry reads fields .*sleepTimeSeconds/);
  });

  it('reports new and removed operations and parameters', () => {
    const doc = syntheticSpec(allEndpoints);
    doc.paths['/new-service/thing'] = { get: { responses: {} } };
    delete doc.paths['/hrv-service/hrv/{calendarDate}'];
    operation(doc, SEARCH).parameters?.push({ name: 'newFilter', in: 'query' });
    const out = run(doc).join('\n');
    expect(out).toMatch(/NEW operation in spec: GET \/new-service\/thing/);
    expect(out).toMatch(/REMOVED from spec: GET \/hrv-service\/hrv\/\{calendarDate\}/);
    expect(out).toMatch(/activity\.search: new parameters newFilter/);
  });
});
