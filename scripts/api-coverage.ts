/**
 * Offline API coverage check (no network): every documented operation in the registry maps to a
 * registered tool, ids and paths are unique, and the documented operation count is met.
 * When a downloaded spec exists in .cache/, it also confirms every spec operation is covered.
 */
import { existsSync } from 'node:fs';
import { allEndpoints, excludedOperations } from '../src/garmin/registry.js';
import { ALL_TOOLS } from '../src/tools/index.js';
import { CACHE_FILE, loadSpec, operations } from './lib/spec.js';

/** Operations in Garmin Connect Personal API 1.0.0 (verified 2026-12-16). */
const DOCUMENTED_OPERATIONS = 28;

const problems: string[] = [];
const toolNames = new Set(ALL_TOOLS.map((t) => t.name));
const ids = new Set<string>();
const paths = new Set<string>();
for (const e of allEndpoints) {
  if (ids.has(e.id)) problems.push(`duplicate id ${e.id}`);
  ids.add(e.id);
  const k = `${e.method} ${e.path}`;
  if (paths.has(k)) problems.push(`duplicate path ${k}`);
  paths.add(k);
  if (e.tools.length === 0) problems.push(`${e.id} has no tool`);
  for (const t of e.tools) if (!toolNames.has(t)) problems.push(`${e.id} maps to unknown tool ${t}`);
}
const covered = allEndpoints.length + excludedOperations.length;
if (covered !== DOCUMENTED_OPERATIONS) {
  problems.push(`registry covers ${String(covered)} operations, expected ${String(DOCUMENTED_OPERATIONS)}`);
}
if (existsSync(CACHE_FILE)) {
  const ops = operations(loadSpec());
  for (const op of ops) {
    const k = `${op.method} ${op.path}`;
    if (!paths.has(k) && !excludedOperations.some((x) => `${x.method} ${x.path}` === k))
      problems.push(`spec operation not covered: ${k}`);
  }
}

process.stdout.write(
  `API coverage: ${String(allEndpoints.length)}/${String(DOCUMENTED_OPERATIONS)} operations implemented, ${String(excludedOperations.length)} excluded, ${String(ALL_TOOLS.length)} tools.\n`,
);
for (const p of problems) process.stdout.write(`  problem: ${p}\n`);
process.exitCode = problems.length === 0 ? 0 : 1;
