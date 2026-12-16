/**
 * Downloads the Garmin Connect Personal API OpenAPI document from the public Swagger docs page
 * into .cache/garmin-openapi.json (gitignored). No API key or account is needed.
 *
 *   npm run api:spec:fetch
 *   npm run api:spec:fetch -- --bundle-file <saved bundle.js>   (offline extraction)
 *   npm run api:spec:fetch -- --spec-file <openapi.json>        (use a spec you saved yourself)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CACHE_FILE,
  extractSpecFromBundle,
  operations,
  SITE_ORIGIN,
  SWAGGER_PAGE,
  type OpenApiDocument,
} from './lib/spec.js';

const ALLOWED_ORIGIN = new URL(SITE_ORIGIN).origin;
const MAX_BYTES = 20 * 1024 * 1024;

async function get(url: string): Promise<string> {
  const u = new URL(url, SITE_ORIGIN);
  if (u.origin !== ALLOWED_ORIGIN) throw new Error(`Refusing to fetch from ${u.origin}.`);
  const res = await fetch(u, {
    redirect: 'error',
    headers: { 'user-agent': 'garmin-connect-mcp-spec-check' },
  });
  if (!res.ok) throw new Error(`GET ${u.pathname} failed with HTTP ${String(res.status)}.`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error(`${u.pathname} is unexpectedly large.`);
  return text;
}

async function findBundleUrl(): Promise<string> {
  const pageData = JSON.parse(
    await get('/page-data/gc-developer-program/personal/swagger-docs/page-data.json'),
  ) as { componentChunkName?: string };
  const chunk = pageData.componentChunkName;
  if (!chunk || !/^[\w-]+$/.test(chunk)) throw new Error('page-data.json has no componentChunkName.');
  const html = await get(SWAGGER_PAGE);
  const inHtml = new RegExp(`/${chunk}-[0-9a-f]+\\.js`).exec(html);
  if (inHtml) return inHtml[0];
  const map = JSON.parse(await get('/chunk-map.json')) as Record<string, string[]>;
  const fromMap = map[chunk]?.find((f) => f.endsWith('.js'));
  if (!fromMap) throw new Error(`Could not locate the bundle for ${chunk}.`);
  return fromMap;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  let doc: OpenApiDocument;
  const specFile = flag('--spec-file');
  const bundleFile = flag('--bundle-file');
  if (specFile) doc = JSON.parse(readFileSync(specFile, 'utf8')) as OpenApiDocument;
  else if (bundleFile) doc = extractSpecFromBundle(readFileSync(bundleFile, 'utf8'));
  else {
    const bundle = await findBundleUrl();
    process.stderr.write(`bundle: ${bundle}\n`);
    doc = extractSpecFromBundle(await get(bundle));
  }
  mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, `${JSON.stringify(doc, null, 2)}\n`);
  const ops = operations(doc);
  process.stdout.write(
    `Saved ${doc.info.title} ${doc.info.version} (OpenAPI ${doc.openapi}, ${String(ops.length)} operations) to ${path.relative(process.cwd(), CACHE_FILE)}\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`api:spec:fetch failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
