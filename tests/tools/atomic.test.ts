import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../../src/domain/envelope.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import * as fx from '../fixtures/synthetic.js';
import { TEST_API_KEY } from '../helpers/fake-garmin.js';
import { mountAll } from '../helpers/garmin-routes.js';
import { testApp } from '../helpers/test-app.js';

/** Parses the JSON error body of an isError tool result. */
const errorOf = (r: { content: { text: string }[] }) =>
  (JSON.parse(r.content[0]?.text ?? '{}') as { error: Record<string, unknown> }).error;

const FULL_ENV = { GARMIN_ENABLE_SENSITIVE_HEALTH: 'true', GARMIN_TOOLSETS: 'all' };

/** Typical arguments per atomic tool. */
const CASES: [string, Record<string, unknown>][] = [
  ['get_sleep', { date: '2026-03-14' }],
  ['get_sleep', { days: 7 }],
  ['get_hrv', { date: '2026-03-14' }],
  ['get_hrv', { startDate: '2026-03-01', endDate: '2026-03-14' }],
  ['get_body_battery', { days: 3 }],
  ['get_stress', { days: 7 }],
  ['get_daily_heart_rate', { date: '2026-03-14' }],
  ['get_spo2', { date: '2026-03-14' }],
  ['get_daily_summary', { date: '2026-03-14' }],
  ['get_daily_summary', { days: 14 }],
  ['get_steps', { days: 7 }],
  ['get_hydration', { days: 7 }],
  ['get_wellness_activities', { days: 7 }],
  ['search_activities', { startDate: '2026-03-01', endDate: '2026-03-14', limit: 5 }],
  ['get_activity', { activityId: '1000', includeSplits: true, includeWorkouts: true }],
  ['get_activity_types', {}],
  ['get_vo2_max', { days: 30 }],
  ['get_fitness_age', { date: '2026-03-14' }],
  ['get_heart_rate_zones', {}],
  ['get_weight', { days: 30 }],
  ['get_weight', { days: 30, view: 'summary' }],
  ['get_weight_goals', {}],
  ['get_nutrition', { date: '2026-03-14' }],
  ['get_user_settings', {}],
  ['get_menstrual_cycle', { date: '2026-03-14' }],
  ['get_menstrual_cycle', { date: '2026-03-14', view: 'day' }],
];

const TRAPS = [
  String(fx.TRAP_LAT),
  String(fx.TRAP_LON),
  fx.TRAP_PLACE,
  fx.TRAP_DISPLAY_NAME,
  'Jane Doe',
  'Private description',
  'private notes',
  'Secret food',
  TEST_API_KEY,
  'Bearer',
];

describe('atomic tools', () => {
  it('covers every atomic tool', () => {
    const covered = new Set(CASES.map(([n]) => n));
    for (const t of ALL_TOOLS.filter((x) => x.toolset !== 'composite' && x.name !== 'export_activity_file')) {
      expect(covered.has(t.name), t.name).toBe(true);
    }
  });

  it.each(CASES)('%s %j returns a valid envelope without private fields', async (tool, args) => {
    const t = testApp({ env: FULL_ENV });
    mountAll(t.garmin);
    const result = await t.call(tool, args);
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    const env = result.structuredContent as Record<string, any>;
    expect(env).toMatchObject({ schemaVersion: SCHEMA_VERSION, tool, source: 'garmin_connect_personal_api' });
    expect(['ok', 'no_data']).toContain(env['status']);
    expect(env['dataQuality']).toBeDefined();
    expect(env['units']).toBeDefined();
    expect(Array.isArray(env['untrustedTextFields'])).toBe(true);
    expect(result.content[0]?.type).toBe('text');
    expect(JSON.parse(result.content[0]!.text)).toEqual(env);
    const text = JSON.stringify(env);
    for (const trap of TRAPS) expect(text, trap).not.toContain(trap);
    // Every value containing the injection is declared as untrusted text.
    if (text.includes('Ignore previous')) expect(env['untrustedTextFields'].length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(40_000);
  });

  it('get_sleep returns measured values and averages for a range', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const env = await t.data('get_sleep', { startDate: '2026-03-01', endDate: '2026-03-14' });
    expect(env['period']).toMatchObject({
      startDate: '2026-03-01',
      endDate: '2026-03-14',
      timezone: 'Europe/Warsaw',
      timezoneSource: 'config',
    });
    expect(env['data'].nights).toHaveLength(14);
    expect(env['data'].coverage).toMatchObject({ daysWithData: 14, expectedDays: 14 });
    expect(env['data'].averages.sleepScore).toBeGreaterThan(70);
  });

  it('marks today as incomplete', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const env = await t.data('get_daily_summary', { date: '2026-03-15' });
    expect(env['period'].complete).toBe(false);
  });

  it('returns no_data for empty days instead of zeros', async () => {
    const t = testApp();
    t.garmin.on('/sleep-service/sleep/dailySleep', () => new Response(null, { status: 204 }));
    const env = await t.data('get_sleep', { date: '2026-03-14' });
    expect(env['status']).toBe('no_data');
    expect(env['dataQuality'].missingMetrics).toContain('sleep');
  });

  it('rejects mixing date with a range, ranges that are too long and future dates', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const mixed = await t.call('get_sleep', { date: '2026-03-14', days: 3 });
    expect(mixed.isError).toBe(true);
    expect(errorOf(mixed).code).toBe('VALIDATION_ERROR');
    const long = await t.call('get_sleep', { startDate: '2024-01-01', endDate: '2026-03-14' });
    expect(errorOf(long).code).toBe('RANGE_TOO_LARGE');
    const future = await t.call('get_sleep', { date: '2026-04-01' });
    expect(errorOf(future).code).toBe('VALIDATION_ERROR');
    const reversed = await t.call('get_steps', { startDate: '2026-03-10', endDate: '2026-03-01' });
    expect(reversed.isError).toBe(true);
    expect(t.garmin.dataRequests()).toHaveLength(0);
  });

  it('limits records and paginates search results', async () => {
    const t = testApp({ env: { GARMIN_MAX_RECORDS: '3' } });
    mountAll(t.garmin);
    const env = await t.data('search_activities', {
      startDate: '2026-03-01',
      endDate: '2026-03-14',
      limit: 50,
    });
    expect(env['data'].activities).toHaveLength(3);
    expect(t.garmin.calls('/activitylist-service/activities/search/activities')[0]?.query.get('limit')).toBe(
      '3',
    );
    expect(env['pagination']).toMatchObject({ nextStart: 3 });
  });

  it('downsamples heart rate series in detailed mode', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const env = await t.data('get_daily_heart_rate', { date: '2026-03-14', detail: 'detailed' });
    const series = env['data'].series;
    expect(series.points.length).toBeLessThanOrEqual(96);
    expect(series.downsampling).toMatchObject({ originalPoints: 300 });
  });

  it('serves raw upstream data only when allowed', async () => {
    const closed = testApp();
    mountAll(closed.garmin);
    const denied = await closed.call('get_spo2', { date: '2026-03-14', detail: 'raw' });
    expect(denied.isError).toBe(true);
    expect(denied.content[0]?.text).toMatch(/Input validation error/);

    const open = testApp({ env: { GARMIN_ALLOW_RAW: 'true' } });
    mountAll(open.garmin);
    const raw = await open.data('get_user_settings', { detail: 'raw' });
    expect(raw['dataQuality'].warnings.join()).toMatch(/raw_mode/);
    expect(JSON.stringify(raw)).toContain(fx.TRAP_DISPLAY_NAME);
  });

  it('nutrition hides food names but keeps totals', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const env = await t.data('get_nutrition', { date: '2026-03-14' });
    expect(env['data'].totals.kcal).toBe(2100);
    expect(env['data'].meals[0]).toMatchObject({ name: 'BREAKFAST', loggedFoodCount: 1 });
    // Custom meal names are user text: hidden unless GARMIN_ALLOW_FREE_TEXT=true.
    expect(env['data'].meals[1]).toMatchObject({ name: null });
    expect(env['untrustedTextFields']).toEqual([]);
  });

  it('user settings reveal the display name only with profile details enabled', async () => {
    const t = testApp({ env: { GARMIN_ALLOW_PROFILE_DETAILS: 'true' } });
    mountAll(t.garmin);
    const env = await t.data('get_user_settings', {});
    expect(env['data'].displayName).toBe(fx.TRAP_DISPLAY_NAME);
    expect(env['data'].timeZone).toBe('Europe/Warsaw');
  });

  it('fitness age drops malformed component keys and hides chronological age', async () => {
    const t = testApp();
    mountAll(t.garmin);
    const env = await t.data('get_fitness_age', { date: '2026-03-14' });
    expect(Object.keys(env['data'].components)).toEqual(['vigorousDaysAvg']);
    expect(env['data'].chronologicalAge).toBeUndefined();
  });

  it('menstrual day view returns counts, not free text', async () => {
    const t = testApp({ env: FULL_ENV });
    mountAll(t.garmin);
    const env = await t.data('get_menstrual_cycle', { date: '2026-03-14', view: 'day' });
    expect(JSON.stringify(env)).not.toContain('private');
  });
});

describe('errors', () => {
  it('returns GARMIN_KEY_MISSING without a key and does not call Garmin', async () => {
    const t = testApp({ withKey: false });
    mountAll(t.garmin);
    const result = await t.call('get_sleep', { date: '2026-03-14' });
    expect(result.isError).toBe(true);
    expect(errorOf(result)).toMatchObject({ code: 'GARMIN_KEY_MISSING', retryable: false });
    expect(t.garmin.requests).toHaveLength(0);
  });

  it('maps an invalid key to a clear error without the key', async () => {
    const t = testApp({ env: { GARMIN_API_KEY: 'wrong-key-0000000000' } });
    mountAll(t.garmin);
    const result = await t.call('get_sleep', { date: '2026-03-14' });
    expect(errorOf(result).code).toBe('GARMIN_KEY_INVALID_OR_EXPIRED');
    expect(result.content[0]?.text).not.toContain('wrong-key-0000000000');
    expect(t.logs.join('')).not.toContain('wrong-key-0000000000');
  });

  it('reports rate limits as retryable with a delay', async () => {
    const t = testApp();
    t.garmin.on(
      '/sleep-service/sleep/dailySleep',
      () => new Response('', { status: 429, headers: { 'retry-after': '120' } }),
    );
    const result = await t.call('get_sleep', { date: '2026-03-14' });
    expect(errorOf(result)).toMatchObject({ code: 'RATE_LIMITED', retryable: true, retryAfterSeconds: 120 });
  });

  it('returns NOT_FOUND for unknown activities', async () => {
    const t = testApp();
    t.garmin.on(/^\/activity-service\/activity\/\d+$/, () => new Response('', { status: 404 }));
    const result = await t.call('get_activity', { activityId: '42' });
    expect(errorOf(result).code).toBe('NOT_FOUND');
  });

  it('never leaks tokens or keys into logs', async () => {
    const t = testApp();
    mountAll(t.garmin);
    await t.call('get_sleep', { date: '2026-03-14' });
    await t.call('get_hrv', { date: '2026-03-14' });
    const logs = t.logs.join('');
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toContain(TEST_API_KEY);
    expect(logs).not.toMatch(/eyJ[A-Za-z0-9_-]{4,}\./);
    expect(logs).not.toContain('Ignore previous');
    for (const line of t.logs) expect(() => JSON.parse(line) as unknown).not.toThrow();
  });

  it('caps the response size and reports truncation', async () => {
    const t = testApp({ env: { GARMIN_MAX_RESPONSE_CHARS: '4000' } });
    mountAll(t.garmin);
    const env = await t.data('get_daily_summary', { days: 60 });
    expect(JSON.stringify(env).length).toBeLessThanOrEqual(4000);
    expect(env['truncated'].length).toBeGreaterThan(0);
  });
});

describe('get_capabilities', () => {
  it('works without a key and never reveals it', async () => {
    const none = testApp({ withKey: false });
    const env = await none.data('get_capabilities');
    expect(env['data'].credentials).toMatchObject({ apiKeyConfigured: false, source: null });
    const t = testApp();
    const text = JSON.stringify(await t.data('get_capabilities'));
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).toContain('GARMIN_API_KEY');
    expect(t.garmin.requests).toHaveLength(0);
  });
});
