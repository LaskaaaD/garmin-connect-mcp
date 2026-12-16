/**
 * Compares the downloaded Garmin OpenAPI document with the endpoint registry and reports drift:
 * new or removed operations and servers, changed parameters (names, required flags, types,
 * enum values), changed response schemas, fields read but not in the spec, and range limits.
 * Exits with 1 when anything differs. A new endpoint never becomes a tool automatically.
 *
 *   npm run api:diff                     (uses .cache/garmin-openapi.json)
 *   npm run api:diff -- --spec-file x.json
 */
import { appendFileSync } from 'node:fs';
import { allEndpoints, excludedOperations, tokenOperation } from '../src/garmin/registry.js';
import { diffSpec } from './lib/diff.js';
import { loadSpec, operations } from './lib/spec.js';

const args = process.argv.slice(2);
const i = args.indexOf('--spec-file');
const doc = loadSpec(i >= 0 ? args[i + 1] : undefined);
const specOps = operations(doc);
const key = (method: string, path: string) => `${method} ${path}`;

const lines: string[] = [
  `# Garmin Personal API drift report`,
  '',
  `Spec: ${doc.info.title} ${doc.info.version} (OpenAPI ${doc.openapi}), ${String(specOps.length)} operations.`,
  '',
];

const problems = diffSpec({ doc, endpoints: allEndpoints, excluded: excludedOperations });
const inSpec = new Set(specOps.map((o) => key(o.method, o.path)));
if (inSpec.has(key(tokenOperation.method, tokenOperation.path))) {
  lines.push('Note: the token endpoint now appears in the spec; check that its contract is unchanged.', '');
}

if (problems.length === 0) {
  lines.push(`No drift: ${String(allEndpoints.length)} registry entries match the spec.`);
} else {
  lines.push(`## ${String(problems.length)} difference(s)`, '', ...problems.map((p) => `- ${p}`));
}
const report = `${lines.join('\n')}\n`;
process.stdout.write(report);
if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], report);
process.exitCode = problems.length === 0 ? 0 : 1;
