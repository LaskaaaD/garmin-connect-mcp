/**
 * Configuration from environment variables. Only the variables listed here are read; the
 * rest of the environment is ignored. The API key can come from exactly one source.
 */
import { isAbsolute } from 'node:path';
import { isValidTimeZone } from '../time/timezone.js';
import type { LogLevel } from '../logging/logger.js';
import { DEFAULT_TOOLSETS, isToolset, TOOLSETS, type Toolset } from './toolsets.js';

export type Region = 'global' | 'cn';
export type ApiKeySource = 'GARMIN_API_KEY' | 'GARMIN_PERSONAL_API_KEY' | 'GARMIN_API_KEY_FILE';

export interface Config {
  apiKey: { value: string; source: ApiKeySource } | null;
  region: Region;
  timezone: string | null;
  toolsets: ReadonlySet<Toolset>;
  toolsAllow: ReadonlySet<string> | null;
  toolsDeny: ReadonlySet<string>;
  enableSensitiveHealth: boolean;
  allowLocation: boolean;
  allowProfileDetails: boolean;
  allowFreeText: boolean;
  allowRaw: boolean;
  exportDir: string | null;
  maxHistoryDays: number;
  maxRecords: number;
  maxResponseChars: number;
  maxFileBytes: number;
  cacheEnabled: boolean;
  requestsPerSecond: number;
  maxConcurrency: number;
  httpTimeoutMs: number;
  /** Deadline for one tool call; composite tools return partial results when it passes. */
  toolTimeoutMs: number;
  logLevel: LogLevel;
  /** Non-fatal problems (unknown variables, ignored settings). Never contains secret values. */
  warnings: string[];
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Invalid configuration:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

export const KNOWN_VARIABLES = [
  'GARMIN_API_KEY',
  'GARMIN_PERSONAL_API_KEY',
  'GARMIN_API_KEY_FILE',
  'GARMIN_REGION',
  'GARMIN_TIMEZONE',
  'GARMIN_TOOLSETS',
  'GARMIN_TOOLS_ALLOW',
  'GARMIN_TOOLS_DENY',
  'GARMIN_ENABLE_SENSITIVE_HEALTH',
  'GARMIN_ALLOW_LOCATION',
  'GARMIN_ALLOW_PROFILE_DETAILS',
  'GARMIN_ALLOW_FREE_TEXT',
  'GARMIN_ALLOW_RAW',
  'GARMIN_EXPORT_DIR',
  'GARMIN_MAX_HISTORY_DAYS',
  'GARMIN_MAX_RECORDS',
  'GARMIN_MAX_RESPONSE_CHARS',
  'GARMIN_MAX_FILE_BYTES',
  'GARMIN_CACHE_ENABLED',
  'GARMIN_REQUESTS_PER_SECOND',
  'GARMIN_MAX_CONCURRENCY',
  'GARMIN_HTTP_TIMEOUT_MS',
  'GARMIN_TOOL_TIMEOUT_MS',
  'GARMIN_LOG_LEVEL',
] as const;

const MAX_KEY_LENGTH = 4096;
const MAX_KEY_FILE_BYTES = 8192;
const TOOL_NAME = /^[a-z][a-z0-9_]{1,63}$/;

export type Env = Readonly<Record<string, string | undefined>>;

export interface LoadConfigDeps {
  readFile: (path: string) => string;
  fileSize: (path: string) => number;
}

export function loadConfig(env: Env, deps: LoadConfigDeps): Config {
  const problems: string[] = [];
  const warnings: string[] = [];
  const get = (name: (typeof KNOWN_VARIABLES)[number]): string | undefined => {
    const raw = env[name];
    if (raw === undefined) return undefined;
    const trimmed = raw.trim();
    return trimmed === '' ? undefined : trimmed;
  };

  for (const name of Object.keys(env)) {
    if (!name.startsWith('GARMIN_')) continue;
    if ((KNOWN_VARIABLES as readonly string[]).includes(name)) continue;
    if (name === 'GARMIN_PERSONAL_API_BASE_URL') {
      warnings.push(
        'GARMIN_PERSONAL_API_BASE_URL is ignored: sending the API key to a custom host is not supported. Use GARMIN_REGION=global|cn.',
      );
    } else {
      warnings.push(`Unknown variable ${name} is ignored (check for a typo).`);
    }
  }

  // --- API key -------------------------------------------------------------------------
  let apiKey: Config['apiKey'] = null;
  const keyA = get('GARMIN_API_KEY');
  const keyB = get('GARMIN_PERSONAL_API_KEY');
  const keyFile = get('GARMIN_API_KEY_FILE');
  if (keyFile !== undefined && (keyA !== undefined || keyB !== undefined)) {
    problems.push('Set either GARMIN_API_KEY_FILE or an API key variable, not both.');
  } else if (keyA !== undefined && keyB !== undefined && keyA !== keyB) {
    problems.push(
      'GARMIN_API_KEY and GARMIN_PERSONAL_API_KEY are both set to different values. Keep only one.',
    );
  } else if (keyFile !== undefined) {
    if (!isAbsolute(keyFile)) {
      problems.push('GARMIN_API_KEY_FILE must be an absolute path.');
    } else {
      try {
        if (deps.fileSize(keyFile) > MAX_KEY_FILE_BYTES) {
          problems.push('GARMIN_API_KEY_FILE is too large to be an API key file.');
        } else {
          const value = deps.readFile(keyFile).trim();
          const keyProblem = validateKey(value);
          if (keyProblem) problems.push(`GARMIN_API_KEY_FILE: ${keyProblem}`);
          else apiKey = { value, source: 'GARMIN_API_KEY_FILE' };
        }
      } catch {
        problems.push('GARMIN_API_KEY_FILE could not be read.');
      }
    }
  } else {
    const value = keyA ?? keyB;
    if (value !== undefined) {
      const source: ApiKeySource = keyA !== undefined ? 'GARMIN_API_KEY' : 'GARMIN_PERSONAL_API_KEY';
      const keyProblem = validateKey(value);
      if (keyProblem) problems.push(`${source}: ${keyProblem}`);
      else apiKey = { value, source };
    }
  }

  // --- Region and time zone --------------------------------------------------------------
  let region: Region = 'global';
  const regionRaw = get('GARMIN_REGION');
  if (regionRaw !== undefined) {
    if (regionRaw === 'global' || regionRaw === 'cn') region = regionRaw;
    else problems.push('GARMIN_REGION must be "global" or "cn".');
  }

  let timezone: string | null = null;
  const tzRaw = get('GARMIN_TIMEZONE');
  if (tzRaw !== undefined) {
    if (isValidTimeZone(tzRaw)) timezone = tzRaw;
    else problems.push('GARMIN_TIMEZONE must be a valid IANA time zone, for example Europe/Warsaw.');
  }

  // --- Toolsets and tool filters ---------------------------------------------------------
  const toolsets = new Set<Toolset>(DEFAULT_TOOLSETS);
  const toolsetsRaw = get('GARMIN_TOOLSETS');
  if (toolsetsRaw !== undefined && toolsetsRaw !== 'default') {
    toolsets.clear();
    const names = toolsetsRaw === 'all' ? [...TOOLSETS] : splitList(toolsetsRaw);
    for (const name of names) {
      if (isToolset(name)) toolsets.add(name);
      else
        problems.push(
          `GARMIN_TOOLSETS contains an unknown toolset ${echo(name)}. Known: ${TOOLSETS.join(', ')}.`,
        );
    }
  }

  const enableSensitiveHealth = parseBool(
    get('GARMIN_ENABLE_SENSITIVE_HEALTH'),
    false,
    'GARMIN_ENABLE_SENSITIVE_HEALTH',
    problems,
  );
  if (enableSensitiveHealth) toolsets.add('sensitive_health');

  let exportDir: string | null = null;
  const exportRaw = get('GARMIN_EXPORT_DIR');
  if (exportRaw !== undefined) {
    if (isAbsolute(exportRaw)) {
      exportDir = exportRaw;
      toolsets.add('files');
    } else {
      problems.push('GARMIN_EXPORT_DIR must be an absolute path.');
    }
  }

  const toolsAllowRaw = get('GARMIN_TOOLS_ALLOW');
  const toolsAllow =
    toolsAllowRaw === undefined
      ? null
      : new Set(parseToolNames(toolsAllowRaw, 'GARMIN_TOOLS_ALLOW', problems));
  const toolsDenyRaw = get('GARMIN_TOOLS_DENY');
  const toolsDeny = new Set(
    toolsDenyRaw === undefined ? [] : parseToolNames(toolsDenyRaw, 'GARMIN_TOOLS_DENY', problems),
  );

  // --- Flags and limits ------------------------------------------------------------------
  const config: Config = {
    apiKey,
    region,
    timezone,
    toolsets,
    toolsAllow,
    toolsDeny,
    enableSensitiveHealth,
    allowLocation: parseBool(get('GARMIN_ALLOW_LOCATION'), false, 'GARMIN_ALLOW_LOCATION', problems),
    allowProfileDetails: parseBool(
      get('GARMIN_ALLOW_PROFILE_DETAILS'),
      false,
      'GARMIN_ALLOW_PROFILE_DETAILS',
      problems,
    ),
    allowFreeText: parseBool(get('GARMIN_ALLOW_FREE_TEXT'), false, 'GARMIN_ALLOW_FREE_TEXT', problems),
    allowRaw: parseBool(get('GARMIN_ALLOW_RAW'), false, 'GARMIN_ALLOW_RAW', problems),
    exportDir,
    maxHistoryDays: parseInt(
      get('GARMIN_MAX_HISTORY_DAYS'),
      366,
      1,
      3660,
      'GARMIN_MAX_HISTORY_DAYS',
      problems,
    ),
    maxRecords: parseInt(get('GARMIN_MAX_RECORDS'), 100, 1, 1000, 'GARMIN_MAX_RECORDS', problems),
    maxResponseChars: parseInt(
      get('GARMIN_MAX_RESPONSE_CHARS'),
      40_000,
      2_000,
      500_000,
      'GARMIN_MAX_RESPONSE_CHARS',
      problems,
    ),
    maxFileBytes: parseInt(
      get('GARMIN_MAX_FILE_BYTES'),
      50 * 1024 * 1024,
      1024,
      // Equal to the hard per-download limit in the endpoint registry; a larger value would be ignored.
      50 * 1024 * 1024,
      'GARMIN_MAX_FILE_BYTES',
      problems,
    ),
    cacheEnabled: parseBool(get('GARMIN_CACHE_ENABLED'), true, 'GARMIN_CACHE_ENABLED', problems),
    requestsPerSecond: parseNumber(
      get('GARMIN_REQUESTS_PER_SECOND'),
      2,
      0.1,
      20,
      'GARMIN_REQUESTS_PER_SECOND',
      problems,
    ),
    maxConcurrency: parseInt(get('GARMIN_MAX_CONCURRENCY'), 3, 1, 10, 'GARMIN_MAX_CONCURRENCY', problems),
    httpTimeoutMs: parseInt(
      get('GARMIN_HTTP_TIMEOUT_MS'),
      10_000,
      1_000,
      120_000,
      'GARMIN_HTTP_TIMEOUT_MS',
      problems,
    ),
    toolTimeoutMs: parseInt(
      get('GARMIN_TOOL_TIMEOUT_MS'),
      45_000,
      5_000,
      600_000,
      'GARMIN_TOOL_TIMEOUT_MS',
      problems,
    ),
    logLevel: parseLogLevel(get('GARMIN_LOG_LEVEL'), problems),
    warnings,
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

function validateKey(value: string): string | null {
  if (value.length === 0) return 'the API key is empty.';
  if (value.length > MAX_KEY_LENGTH) return 'the API key is too long.';
  // Printable ASCII without whitespace: also rejects pasted quotes with newlines etc.
  if (!/^[\x21-\x7e]+$/.test(value)) return 'the API key contains whitespace or non-printable characters.';
  return null;
}

/**
 * Quotes a configuration value in an error message only if it looks like a name. Anything
 * else (for example an API key pasted into the wrong variable) is not printed.
 */
export function echo(value: string): string {
  return /^[A-Za-z0-9_.-]{1,40}$/.test(value) ? `"${value}"` : '(value not shown)';
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseToolNames(raw: string, name: string, problems: string[]): string[] {
  const names = splitList(raw);
  for (const tool of names) {
    if (!TOOL_NAME.test(tool)) problems.push(`${name} contains an invalid tool name ${echo(tool)}.`);
  }
  return names;
}

function parseBool(raw: string | undefined, fallback: boolean, name: string, problems: string[]): boolean {
  if (raw === undefined) return fallback;
  const value = raw.toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(value)) return true;
  if (['false', '0', 'no', 'off'].includes(value)) return false;
  problems.push(`${name} must be true or false.`);
  return fallback;
}

function parseNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
  problems: string[],
): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    problems.push(`${name} must be a number between ${min} and ${max}.`);
    return fallback;
  }
  return value;
}

function parseInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
  problems: string[],
): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) {
    problems.push(`${name} must be a whole number between ${min} and ${max}.`);
    return fallback;
  }
  return parseNumber(raw, fallback, min, max, name, problems);
}

function parseLogLevel(raw: string | undefined, problems: string[]): LogLevel {
  if (raw === undefined) return 'warn';
  const value = raw.toLowerCase();
  if (value === 'error' || value === 'warn' || value === 'info' || value === 'debug') return value;
  problems.push('GARMIN_LOG_LEVEL must be one of error, warn, info, debug.');
  return 'warn';
}
