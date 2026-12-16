/**
 * Checks the licenses of all production dependencies (what users install with the package)
 * against an allowlist of permissive licenses compatible with Apache-2.0.
 */
import { readFileSync } from 'node:fs';

const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
  'Python-2.0',
]);

interface LockPackage {
  version?: string;
  license?: string;
  dev?: boolean;
  devOptional?: boolean;
  optional?: boolean;
}
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
  packages: Record<string, LockPackage>;
};

const problems: string[] = [];
const seen: string[] = [];
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (path === '' || pkg.dev === true || pkg.devOptional === true) continue;
  const name = path.replace(/^.*node_modules\//, '');
  let license = pkg.license;
  if (!license) {
    try {
      license = (JSON.parse(readFileSync(`${path}/package.json`, 'utf8')) as { license?: string }).license;
    } catch {
      license = undefined;
    }
  }
  const ids = (license ?? 'UNKNOWN').replace(/[()]/g, '').split(/\s+OR\s+/);
  if (!ids.some((id) => ALLOWED.has(id.trim())))
    problems.push(`${name}@${pkg.version ?? '?'}: ${license ?? 'no license field'}`);
  seen.push(`${name}@${pkg.version ?? '?'} ${license ?? '?'}`);
}

process.stdout.write(`Production dependencies: ${String(seen.length)}\n`);
for (const s of seen) process.stdout.write(`  ${s}\n`);
if (problems.length > 0) {
  process.stderr.write(`Licenses not on the allowlist:\n${problems.map((p) => `  ${p}`).join('\n')}\n`);
  process.exitCode = 1;
}
