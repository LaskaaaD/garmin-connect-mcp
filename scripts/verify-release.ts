/**
 * Release verification (run after `npm run build`). Publishes nothing.
 *  1. Packs the package with `npm pack` into a temporary directory.
 *  2. Checks the file list against an allowlist and scans every packed file for secrets,
 *     tokens, personal paths and e-mail addresses.
 *  3. Installs the tarball into a clean temporary project, runs `--version` and performs an
 *     MCP handshake with the installed binary (no Garmin key, no network).
 *  4. Reports metadata that must be fixed before publishing (for example "private": true).
 */
import { Client } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { VERSION } from '../src/version.js';

const ALLOWED_FILES = [
  /^package\.json$/,
  /^README\.md$/,
  /^LICENSE$/,
  /^NOTICE$/,
  /^CHANGELOG\.md$/,
  /^dist\/[\w/.-]+\.js$/,
];
const SECRET_PATTERNS: [string, RegExp][] = [
  ['JSON Web Token', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/],
  ['ApiKey credential', /ApiKey\s+[A-Za-z0-9_-]{12,}/],
  ['Bearer credential', /Bearer\s+[A-Za-z0-9._-]{20,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['personal path', /[A-Za-z]:\\Users\\[^\\\s"']+|\/Users\/[a-z][^/\s"']*\/|\/home\/[a-z][^/\s"']*\//],
  ['npm token', /npm_[A-Za-z0-9]{30,}/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{30,}/],
];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_ALLOWED = /@example\.(com|org|invalid)$|^noreply@/;

/**
 * Runs npm through node and npm's CLI script, without a shell, so paths with spaces need no
 * quoting on any platform. Inside an npm script npm_execpath points to that script; otherwise
 * the copy bundled with this Node installation is used.
 */
function npmCli(): string {
  const fromEnv = process.env['npm_execpath'];
  if (fromEnv && /\.c?js$/.test(fromEnv)) return fromEnv;
  const prefix = path.dirname(process.execPath);
  const candidates = [
    path.join(prefix, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(prefix, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('Cannot find npm-cli.js; run this script with "npm run verify:release".');
  return found;
}

const run = (_cmd: 'npm', args: string[], cwd: string) =>
  execFileSync(process.execPath, [npmCli(), ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const problems: string[] = [];
const warnings: string[] = [];
const root = process.cwd();
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, unknown> & {
  name: string;
  version: string;
  bin: Record<string, string>;
};
const work = mkdtempSync(path.join(tmpdir(), 'gcm-release-'));

async function main(): Promise<void> {
  // --- metadata -----------------------------------------------------------------------------
  if (pkg.version !== VERSION)
    problems.push(`package.json version ${pkg.version} differs from src/version.ts ${VERSION}`);
  if (pkg['license'] !== 'Apache-2.0') problems.push('license must be Apache-2.0');
  if (pkg['private'] === true)
    warnings.push('"private": true blocks publishing; remove it only when the owner approves a release');
  if (!pkg.name.startsWith('@'))
    warnings.push(`package name "${pkg.name}" is not scoped; set the approved npm scope before publishing`);
  if (readFileSync('README.md', 'utf8').includes('@SCOPE/'))
    warnings.push('README and docs still use the @SCOPE/ placeholder package name');
  const binFile = Object.values(pkg.bin)[0] ?? '';
  if (!readFileSync(binFile, 'utf8').startsWith('#!/usr/bin/env node'))
    problems.push(`${binFile} has no node shebang`);

  // --- pack and inspect -----------------------------------------------------------------------
  const packed = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', work], root)) as {
    filename: string;
    files: { path: string; size: number }[];
    size: number;
  }[];
  const info = packed[0];
  if (!info) throw new Error('npm pack returned nothing');
  for (const f of info.files) {
    if (!ALLOWED_FILES.some((re) => re.test(f.path))) problems.push(`unexpected file in package: ${f.path}`);
    const text = readFileSync(path.join(root, f.path), 'utf8');
    for (const [label, re] of SECRET_PATTERNS)
      if (re.test(text)) problems.push(`${f.path}: looks like it contains a ${label}`);
    for (const email of text.match(EMAIL) ?? []) {
      if (!EMAIL_ALLOWED.test(email))
        problems.push(`${f.path}: contains an e-mail address (${email.replace(/^[^@]+/, '…')})`);
    }
  }
  for (const required of ['README.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'package.json', binFile]) {
    if (!info.files.some((f) => f.path === required)) problems.push(`missing from package: ${required}`);
  }

  // --- install the tarball in a clean project ------------------------------------------------
  const project = path.join(work, 'consumer');
  mkdirSync(project);
  writeFileSync(
    path.join(project, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--ignore-scripts', path.join(work, info.filename)],
    project,
  );
  const installed = path.join(project, 'node_modules', ...pkg.name.split('/'), binFile);
  const version = execFileSync(process.execPath, [installed, '--version'], { encoding: 'utf8' }).trim();
  if (version !== pkg.version) problems.push(`installed binary reports ${version}, expected ${pkg.version}`);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [installed],
    env: { ...getDefaultEnvironment(), GARMIN_LOG_LEVEL: 'error' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'verify-release', version: '0.0.0' });
  await client.connect(transport);
  const tools = (await client.listTools()).tools.length;
  const caps = await client.callTool({ name: 'get_capabilities', arguments: {} });
  const resources = (await client.listResources()).resources.length;
  await client.close();
  if (tools < 20) problems.push(`installed server lists only ${String(tools)} tools`);
  if (caps.isError) problems.push('get_capabilities failed in the installed package');

  process.stdout.write(
    `Packed ${info.filename}: ${String(info.files.length)} files, ${String(Math.round(info.size / 1024))} KiB.\nInstalled and started: ${String(tools)} tools, ${String(resources)} resources.\n`,
  );
}

main()
  .catch((error: unknown) => {
    problems.push(`verification failed: ${error instanceof Error ? error.message : String(error)}`);
  })
  .finally(() => {
    rmSync(work, { recursive: true, force: true });
    for (const w of warnings) process.stdout.write(`warning: ${w}\n`);
    for (const p of problems) process.stderr.write(`problem: ${p}\n`);
    process.stdout.write(
      problems.length === 0
        ? 'Release verification passed (nothing was published).\n'
        : 'Release verification FAILED.\n',
    );
    process.exitCode = problems.length === 0 ? 0 : 1;
  });
