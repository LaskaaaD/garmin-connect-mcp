/**
 * Manual live smoke test with YOUR OWN Garmin Personal API key. Never runs in CI.
 *
 * It calls each read endpoint once for a recent day and prints only the shape of the
 * responses: the outcome, which fields are present and their JSON types, and the order of
 * magnitude of weight values (to confirm kilograms vs grams). Array lengths are shown only as
 * 0, 1 or "many", and map keys that are not plain identifiers are hidden. It never prints or
 * saves values, names, notes, locations, ids or tokens, and it writes no files.
 *
 *   GARMIN_API_KEY_FILE=/absolute/path/to/key npm run smoke:live -- --yes
 *
 * Options:
 *   --include-sensitive  also call the menstrual cycle endpoints
 *   --include-file       also download the newest activity file (kept in memory, not saved;
 *                        only its size bucket and format are printed)
 *   --briefing           also run get_morning_briefing and print only its statuses and
 *                        warning codes
 *
 * Run it in your own terminal, not through an AI assistant: anything printed is sent to the
 * model when an assistant runs it. Read the output before sharing it anywhere.
 */
import { createApp } from '../src/app.js';
import { endpoints } from '../src/garmin/registry.js';
import { detectFormat } from '../src/security/export-fs.js';
import { executeTool } from '../src/tools/define-tool.js';
import { ALL_TOOLS } from '../src/tools/index.js';
import type { EndpointDefinition } from '../src/garmin/endpoints/types.js';
import { toGarminError } from '../src/garmin/errors.js';
import { addDays } from '../src/time/dates.js';

const args = process.argv.slice(2);
if (!args.includes('--yes')) {
  process.stderr.write(
    'smoke:live calls the Garmin Personal API with your key and prints only response shapes.\nRe-run with --yes to continue.\n',
  );
  process.exit(2);
}
const includeSensitive = args.includes('--include-sensitive');
const includeFile = args.includes('--include-file');
const briefing = args.includes('--briefing');

const app = createApp({ env: process.env, stderr: { write: () => true } });
if (!app.config.apiKey) {
  process.stderr.write(
    'No API key configured (GARMIN_API_KEY, GARMIN_PERSONAL_API_KEY or GARMIN_API_KEY_FILE).\n',
  );
  process.exit(1);
}

const today = app.deps.user.today();
const day = addDays(today, -1);
const week = { start: addDays(today, -7), end: day };

/** 0, 1 or many: exact counts (activities, weigh-ins) are personal data too. */
const count = (n: number) => (n === 0 ? '0' : n === 1 ? '1' : 'many');
/** Field names are printed; keys that look like data (dates, ids) are not. */
const safeKey = (k: string) => (/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(k) ? k : '<key>');

function shape(value: unknown, depth = 0): string {
  if (value === null) return 'null';
  if (Array.isArray(value))
    return depth > 1
      ? `array(${count(value.length)})`
      : `array(${count(value.length)})<${value.length ? shape(value[0], depth + 1) : 'empty'}>`;
  if (typeof value === 'object') {
    if (depth > 1) return 'object';
    const keys = [...new Set(Object.keys(value).map(safeKey))].sort();
    const entries = Object.entries(value as Record<string, unknown>);
    return `{${keys
      .slice(0, 40)
      .map((k) => `${k}:${shape(entries.find(([key]) => safeKey(key) === k)?.[1], depth + 1)}`)
      .join(', ')}${keys.length > 40 ? ', …' : ''}}`;
  }
  return typeof value;
}

function magnitude(n: unknown): string {
  if (typeof n !== 'number') return 'n/a';
  if (n >= 1000) return '>=1000 (grams likely)';
  if (n >= 20) return '20–999 (kilograms likely)';
  return '<20';
}

const plan: [EndpointDefinition, Record<string, unknown>][] = [
  [endpoints.activityTypes, {}],
  [endpoints.activitySearch, { start: 0, limit: 1 }],
  [endpoints.wellnessActivities, { fromDate: week.start, untilDate: week.end }],
  [endpoints.heartRateZones, {}],
  [endpoints.fitnessAge, { calendarDate: day }],
  [endpoints.weightGoals, { startDate: addDays(today, -90), endDate: day }],
  [endpoints.hrvDaily, { calendarDate: day }],
  [endpoints.hrvRange, { fromDate: week.start, toDate: week.end }],
  [endpoints.vo2MaxDaily, { startDate: addDays(today, -28), endDate: day }],
  [endpoints.nutritionDaily, { date: day }],
  [endpoints.sleepDaily, { date: today }],
  [endpoints.sleepRange, { startDate: week.start, endDate: week.end }],
  [endpoints.userSettings, {}],
  [endpoints.hydrationDaily, { startDate: week.start, endDate: week.end }],
  [endpoints.stepsDaily, { startDate: week.start, endDate: week.end }],
  [endpoints.stressDaily, { startDate: week.start, endDate: week.end }],
  [endpoints.summaryDaily, { calendarDate: day }],
  [endpoints.summaryRange, { startDate: week.start, endDate: week.end }],
  [endpoints.weightEntries, { startDate: addDays(today, -90), endDate: day }],
  [endpoints.weightRange, { startDate: addDays(today, -90), endDate: day }],
  [endpoints.bodyBatteryDaily, { startDate: day, endDate: day }],
  [endpoints.spo2Daily, { calendarDate: day }],
  [endpoints.heartRateDaily, { date: day }],
];
if (includeSensitive) {
  plan.push(
    [endpoints.menstrualSummary, { calendarDate: day }],
    [endpoints.menstrualDay, { calendarDate: day, todayDate: today }],
  );
}

async function main(): Promise<void> {
  process.stdout.write(
    `smoke:live — ${String(plan.length)} endpoints, day ${day}. Shapes only, no values.\n\n`,
  );
  let failures = 0;
  for (const [endpoint, input] of plan) {
    try {
      const result = await app.deps.gateway.call(endpoint, input as never);
      process.stdout.write(
        `${endpoint.id}: ok${result.data === null ? ' (no content)' : ''}\n  raw: ${shape(result.raw)}\n`,
      );
      if (endpoint.id === 'weight.entries' && Array.isArray(result.raw)) {
        const first = result.raw[0] as Record<string, unknown> | undefined;
        process.stdout.write(`  weight magnitude: ${magnitude(first?.['weight'])}\n`);
      }
    } catch (error) {
      failures += 1;
      reportFailure(endpoint.id, error);
    }
  }
  let total = plan.length;

  // Endpoints that need an activity id: the newest activity from the search, never printed.
  const search = await app.deps.gateway
    .call(endpoints.activitySearch, { start: 0, limit: 1 })
    .catch(() => null);
  const activityId = (search?.raw as { activityId?: unknown }[] | null)?.[0]?.activityId;
  if (typeof activityId !== 'number') {
    process.stdout.write('activity.detail, activity.workouts, activity.file: skipped (no activity found)\n');
  } else {
    const byId: [EndpointDefinition, Record<string, unknown>][] = [
      [endpoints.activityDetail, { activityId }],
      [endpoints.activityWorkouts, { activityId }],
    ];
    total += byId.length;
    for (const [endpoint, input] of byId) {
      if (!(await probe(endpoint, input))) failures += 1;
    }
    if (includeFile) {
      total += 1;
      try {
        const bytes = await app.deps.gateway.download(
          endpoints.activityFile,
          { activityId },
          50 * 1024 * 1024,
        );
        const size = bytes === null ? 'no content' : bytes.byteLength < 1024 * 1024 ? '<1 MB' : '>=1 MB';
        process.stdout.write(
          `activity.file: ok (${size}, format ${bytes ? (detectFormat(bytes) ?? 'unknown') : 'n/a'}; not saved)\n`,
        );
      } catch (error) {
        failures += 1;
        reportFailure(endpoints.activityFile.id, error);
      }
    }
  }

  if (briefing) {
    const tool = ALL_TOOLS.find((t) => t.name === 'get_morning_briefing');
    if (tool) {
      const result = await executeTool(tool, {}, app.deps, undefined);
      if (result.isError) {
        const code = (JSON.parse(result.content[0]?.text ?? '{}') as { error?: { code?: string } }).error
          ?.code;
        process.stdout.write(`\nget_morning_briefing: tool error ${code ?? 'unknown'}\n`);
      } else {
        const env = result.structuredContent as {
          status: string;
          sections?: Record<string, { status: string; errorCode?: string }>;
          dataQuality: { warnings: string[]; endpointErrors: { code: string }[] };
          freshness?: { possiblyStale?: boolean };
        };
        process.stdout.write(`\nget_morning_briefing: status ${env.status}\n`);
        for (const [name, section] of Object.entries(env.sections ?? {})) {
          process.stdout.write(
            `  ${name}: ${section.status}${section.errorCode ? ` (${section.errorCode})` : ''}\n`,
          );
        }
        const codes = [...new Set(env.dataQuality.warnings.map((w) => w.split(':')[0]))];
        process.stdout.write(`  warning codes: ${codes.join(', ') || 'none'}\n`);
        process.stdout.write(`  possiblyStale: ${String(env.freshness?.possiblyStale ?? 'n/a')}\n`);
      }
    }
  }

  process.stdout.write(
    `\n${String(total - failures)}/${String(total)} endpoints answered. Upstream requests: ${String(app.deps.gateway.upstreamRequestCount)}.\n`,
  );
  process.exitCode = failures === 0 ? 0 : 1;
}

async function probe(endpoint: EndpointDefinition, input: Record<string, unknown>): Promise<boolean> {
  try {
    const result = await app.deps.gateway.call(endpoint, input as never);
    process.stdout.write(
      `${endpoint.id}: ok${result.data === null ? ' (no content)' : ''}\n  raw: ${shape(result.raw)}\n`,
    );
    return true;
  } catch (error) {
    reportFailure(endpoint.id, error);
    return false;
  }
}

function reportFailure(id: string, error: unknown): void {
  const e = toGarminError(error);
  process.stdout.write(`${id}: FAILED ${e.code}${e.status ? ` (HTTP ${String(e.status)})` : ''}\n`);
}

void main();
