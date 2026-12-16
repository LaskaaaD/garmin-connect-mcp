/**
 * Helpers for the Garmin Personal API OpenAPI document. The document is published only inside
 * the JavaScript bundle of Garmin's Swagger docs page, as `JSON.parse('<string literal>')`.
 * It is downloaded to .cache/ (gitignored) and never committed.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SWAGGER_PAGE = 'https://developer.garmin.com/gc-developer-program/personal/swagger-docs/';
export const SITE_ORIGIN = 'https://developer.garmin.com';
export const CACHE_FILE = path.resolve('.cache', 'garmin-openapi.json');

export interface ParameterSchema {
  type?: string;
  enum?: unknown[];
  items?: { type?: string; enum?: unknown[] };
}
export interface OpenApiParameter {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  $ref?: string;
  schema?: ParameterSchema;
}
export interface OpenApiOperation {
  summary?: string;
  description?: string;
  parameters?: OpenApiParameter[];
  responses?: Record<string, { content?: Record<string, { schema?: SchemaRef }> }>;
}
export interface SchemaRef {
  $ref?: string;
  type?: string;
  items?: SchemaRef;
  properties?: Record<string, unknown>;
}
export interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  servers?: { url: string }[];
  paths: Record<string, Record<string, OpenApiOperation | OpenApiParameter[]>>;
  components?: { parameters?: Record<string, OpenApiParameter>; schemas?: Record<string, unknown> };
}

/** Decodes a JavaScript single-quoted string literal body starting at `start`. */
export function decodeJsStringLiteral(source: string, start: number): string {
  let out = '';
  let i = start;
  for (;;) {
    const c = source[i];
    if (c === undefined) throw new Error('Unterminated string literal in bundle.');
    if (c === "'") return out;
    if (c !== '\\') {
      out += c;
      i += 1;
      continue;
    }
    const n = source[i + 1];
    const simple: Record<string, string> = {
      n: '\n',
      t: '\t',
      r: '\r',
      b: '\b',
      f: '\f',
      v: '\v',
      '0': '\0',
    };
    if (n === 'u') {
      out += String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
      i += 6;
    } else if (n === 'x') {
      out += String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16));
      i += 4;
    } else if (n === '\n') {
      i += 2; // line continuation
    } else if (n !== undefined) {
      out += simple[n] ?? n;
      i += 2;
    } else {
      throw new Error('Dangling escape in bundle.');
    }
  }
}

/** Extracts the embedded OpenAPI document from a bundle's source text. */
export function extractSpecFromBundle(js: string): OpenApiDocument {
  const marker = "JSON.parse('{";
  let from = 0;
  for (;;) {
    const at = js.indexOf(marker, from);
    if (at < 0) throw new Error('No embedded OpenAPI document found in the bundle.');
    const text = decodeJsStringLiteral(js, at + "JSON.parse('".length);
    if (text.includes('"openapi"')) {
      const doc = JSON.parse(text) as OpenApiDocument;
      if (typeof doc.openapi !== 'string' || typeof doc.paths !== 'object') {
        throw new Error('Embedded JSON is not an OpenAPI document.');
      }
      return doc;
    }
    from = at + marker.length;
  }
}

export function loadSpec(file: string = CACHE_FILE): OpenApiDocument {
  if (!existsSync(file)) {
    throw new Error(`No spec at ${file}. Run "npm run api:spec:fetch" first, or pass --spec-file <path>.`);
  }
  return JSON.parse(readFileSync(file, 'utf8')) as OpenApiDocument;
}

export interface SpecOperationInfo {
  method: string;
  path: string;
  params: string[];
  paramDetails: OpenApiParameter[];
  response: string;
  responseSchema: SchemaRef | undefined;
  text: string;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function schemaName(s: SchemaRef | undefined): string | null {
  if (!s) return null;
  if (s.$ref) return s.$ref.split('/').at(-1) ?? null;
  if (s.type === 'array') {
    const inner = schemaName(s.items);
    return inner === null ? null : `${inner}[]`;
  }
  return s.type ?? null;
}

/** Flattens the document into one entry per operation. */
export function operations(doc: OpenApiDocument): SpecOperationInfo[] {
  const resolve = (p: OpenApiParameter): OpenApiParameter =>
    p.$ref ? (doc.components?.parameters?.[p.$ref.split('/').at(-1) ?? ''] ?? p) : p;
  const out: SpecOperationInfo[] = [];
  for (const [p, item] of Object.entries(doc.paths)) {
    const shared = Array.isArray(item['parameters']) ? item['parameters'] : [];
    for (const method of METHODS) {
      const op = item[method] as OpenApiOperation | undefined;
      if (!op || Array.isArray(op)) continue;
      const details = [...shared, ...(op.parameters ?? [])].map(resolve);
      const params = details.map((x) => x.name);
      const ok = op.responses?.['200'] ?? op.responses?.['201'];
      const contents = Object.entries(ok?.content ?? {});
      const first = contents[0];
      const named = first ? schemaName(first[1].schema) : null;
      const response = named === null || named === 'string' ? (first?.[0] ?? 'none') : named;
      out.push({
        method: method.toUpperCase(),
        path: p,
        params: [...new Set(params)].sort(),
        paramDetails: details,
        response,
        responseSchema: first?.[1].schema,
        text: [
          op.summary ?? '',
          op.description ?? '',
          ...(op.parameters ?? []).map((x) => x.description ?? ''),
        ].join(' '),
      });
    }
  }
  return out.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`));
}

/** Range limits stated in descriptions, for example "maximum 31 days" or "1 year". */
export function statedRangeLimit(text: string): number | null {
  const days =
    /(?:max(?:imum)?|up to|no more than|cannot exceed|at most|limit(?:ed)? (?:of|to))[^.]{0,60}?(\d{1,3})\s*days?/i.exec(
      text,
    );
  if (days?.[1]) return Number(days[1]);
  if (/(?:max(?:imum)?|up to|at most)[^.]{0,40}?\b(?:1|one)\s*year/i.test(text)) return 365;
  return null;
}
