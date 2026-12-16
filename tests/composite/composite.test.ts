import { describe, expect, it } from 'vitest';
import { mountAll, ROUTES } from '../helpers/garmin-routes.js';
import { testApp, type TestApp } from '../helpers/test-app.js';

const COMPOSITES: [string, Record<string, unknown>][] = [
  ['get_morning_briefing', {}],
  ['get_daily_briefing', { date: '2026-03-14' }],
  ['get_recovery_overview', {}],
  ['get_training_overview', { days: 14, includeRecovery: true }],
  ['get_health_trends', { days: 28 }],
  // Yesterday: a complete day, so day-total metrics are compared too.
  ['get_personal_baseline', { windowDays: 28, date: '2026-03-14' }],
  [
    'compare_periods',
    {
      periodA: { startDate: '2026-02-01', endDate: '2026-02-14' },
      periodB: { startDate: '2026-02-15', endDate: '2026-02-28' },
    },
  ],
  ['get_sleep_analysis', { days: 14 }],
  ['get_data_availability', { days: 14 }],
];

const fresh = (env: Record<string, string> = {}): TestApp => {
  const t = testApp({ env });
  mountAll(t.garmin);
  return t;
};

describe.each(COMPOSITES)('%s', (tool, args) => {
  it('builds a complete report from healthy data', async () => {
    const t = fresh();
    const env = await t.data(tool, args);
    expect(env['status']).toBe('ok');
    expect(env['reportType']).toBeTypeOf('string');
    expect(env['disclaimer']).toMatch(/not medical advice/i);
    expect(env['period'].timezone).toBe('Europe/Warsaw');
    for (const [name, section] of Object.entries(env['sections'] as Record<string, { status: string }>)) {
      expect(['ok', 'no_data', 'insufficient_data'], name).toContain(section.status);
    }
    expect(JSON.stringify(env)).not.toMatch(/52\.2297|jane\.doe|Secret Street/);
  });

  it('survives a failing endpoint with a partial report', async () => {
    const t = fresh();
    for (const route of [ROUTES.hrvDaily, ROUTES.hrvRange, ROUTES.sleepRange])
      t.garmin.on(route, () => new Response('', { status: 500 }));
    const result = await t.call(tool, args);
    if (result.isError) {
      // A report of which no part could be built is a tool error carrying the upstream code.
      expect(JSON.parse(result.content[0]?.text ?? '{}').error.code).toBe('UPSTREAM_UNAVAILABLE');
      return;
    }
    const env = result.structuredContent as Record<string, any>;
    expect(['ok', 'partial', 'no_data']).toContain(env['status']);
    if (env['status'] === 'partial') {
      expect(env['dataQuality'].endpointErrors.length).toBeGreaterThan(0);
      expect(JSON.stringify(env['dataQuality'].endpointErrors)).toMatch(/UPSTREAM_UNAVAILABLE/);
    }
  });
});

describe('composite behaviour', () => {
  it('morning briefing compares against the personal baseline and reports freshness', async () => {
    const t = fresh();
    const env = await t.data('get_morning_briefing', {});
    expect(env['period']).toMatchObject({ date: '2026-03-15', complete: false });
    expect(env['sections'].sleep.data.calendarDate).toBe('2026-03-15');
    expect(env['baselineComparison']).toMatchObject({ source: 'derived', windowDays: 28 });
    const hrv = env['baselineComparison'].metrics.hrv_last_night;
    expect(hrv).toMatchObject({ status: 'ok', current: 48 });
    expect(hrv.sampleCount).toBeGreaterThanOrEqual(14);
    expect(env['freshness'].lastDeviceSyncAt).toBe('2026-03-15T07:50:00+01:00');
    expect(env['freshness'].possiblyStale).toBe(false);
  });

  it('flags stale data when the device has not synced', async () => {
    const t = fresh();
    t.advance(10 * 3600 * 1000); // 18:00 UTC, last sync 06:50 UTC
    const env = await t.data('get_morning_briefing', {});
    expect(env['freshness'].possiblyStale).toBe(true);
  });

  it('reports missing sleep without inventing values', async () => {
    const t = fresh();
    t.garmin.on(ROUTES.sleepDaily, () => new Response(null, { status: 204 }));
    const env = await t.data('get_morning_briefing', {});
    expect(env['sections'].sleep.status).toBe('no_data');
    expect(env['baselineComparison'].metrics.sleep_score.current).toBeNull();
    expect(env['dataQuality'].missingMetrics).toContain('sleep');
  });

  it('returns an error when every source fails with auth errors', async () => {
    const t = testApp({ env: { GARMIN_API_KEY: 'unknown-key-000000000' } });
    mountAll(t.garmin);
    const result = await t.call('get_morning_briefing', {});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/GARMIN_KEY_INVALID_OR_EXPIRED/);
  });

  it('deduplicates upstream calls across parallel briefings', async () => {
    const t = fresh();
    await Promise.all(Array.from({ length: 5 }, () => t.call('get_morning_briefing', {})));
    const single = fresh();
    await single.call('get_morning_briefing', {});
    expect(t.garmin.dataRequests().length).toBe(single.garmin.dataRequests().length);
    expect(single.garmin.dataRequests().length).toBeLessThanOrEqual(10);
  });

  it('never includes reproductive health data in composite reports', async () => {
    const t = fresh({ GARMIN_ENABLE_SENSITIVE_HEALTH: 'true' });
    for (const [tool, args] of COMPOSITES) await t.call(tool, args);
    expect(t.garmin.calls(/periodichealth/)).toHaveLength(0);
  });

  it('compare_periods computes differences per metric', async () => {
    const t = fresh();
    const env = await t.data('compare_periods', {
      periodA: { startDate: '2026-02-01', endDate: '2026-02-14' },
      periodB: { startDate: '2026-02-15', endDate: '2026-02-28' },
      metrics: ['steps', 'resting_heart_rate'],
    });
    const steps = env['sections'].steps.data;
    expect(steps.status).toBe('ok');
    expect(steps.periodB.mean).toBeGreaterThan(steps.periodA.mean);
  });

  it('health trends detect an increasing step count', async () => {
    const t = fresh();
    const env = await t.data('get_health_trends', { days: 28, metrics: ['steps'] });
    expect(env['sections'].steps.data.trend.direction).toBe('increasing');
  });

  it('health trends refuse ranges shorter than 14 days', async () => {
    const t = fresh();
    const result = await t.call('get_health_trends', { days: 7 });
    expect(result.isError).toBe(true);
  });

  it('sleep analysis reports regularity', async () => {
    const t = fresh();
    const env = await t.data('get_sleep_analysis', { days: 14 });
    expect(env['sections'].regularity.data).toMatchObject({ status: 'ok', bedtime: { meanClock: '23:30' } });
  });

  it('training overview groups by sport and pages through activities', async () => {
    const t = fresh();
    const env = await t.data('get_training_overview', { days: 14 });
    const types = env['sections'].bySport.data.map((x: { type: string }) => x.type).sort();
    expect(types).toEqual(['cycling', 'running']);
    expect(env['sections'].recovery).toBeUndefined();
  });

  it('data availability reports coverage per metric', async () => {
    const t = fresh();
    t.garmin.on(ROUTES.hrvRange, { hrvSummaries: [] });
    const env = await t.data('get_data_availability', { days: 14 });
    expect(JSON.stringify(env['sections'])).toMatch(/"ratio":0\b|"ratio":0,/);
  });
});
