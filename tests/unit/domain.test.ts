import { describe, expect, it } from 'vitest';
import { normalizeActivity, normalizeActivityDetail } from '../../src/domain/activity.js';
import { normalizeWeight, normalizeWeightGoals } from '../../src/domain/body.js';
import { createContext } from '../../src/domain/context.js';
import { overallStatus, sectionFromError, SCHEMA_VERSION, type Envelope } from '../../src/domain/envelope.js';
import { fitToBudget } from '../../src/domain/fit.js';
import { normalizeBodyBattery, normalizeHrv, normalizeStress } from '../../src/domain/recovery.js';
import { downsample, toSeries } from '../../src/domain/series.js';
import { normalizeSleep } from '../../src/domain/sleep.js';
import { sanitizeText, UntrustedText } from '../../src/domain/text.js';
import {
  calendarDate,
  code,
  instant,
  localWallTime,
  massKg,
  measured,
  scaled,
} from '../../src/domain/values.js';
import { normalizeSummaryV1 } from '../../src/domain/wellness.js';
import {
  activityDetail as activityDetailSchema,
  bodyBatteryReport as bbSchema,
  dailySleep as sleepSchema,
  dateWeight as weightSchema,
  hrvSummary as hrvSchema,
  summarizedActivity as activitySchema,
  summaryV1 as summarySchema,
} from '../../src/garmin/endpoints/shapes.js';
import { GarminError } from '../../src/garmin/errors.js';
import * as fx from '../fixtures/synthetic.js';

const ctx = (o: Parameters<typeof createContext>[0] | object = {}) =>
  createContext({ timezone: 'Europe/Warsaw', ...o });

describe('value helpers', () => {
  it('turns Garmin no-reading markers into null, never 0', () => {
    expect(measured(-1)).toBeNull();
    expect(measured(-2)).toBeNull();
    expect(measured(0)).toBe(0);
    expect(measured(null)).toBeNull();
    expect(scaled(101, 0, 100)).toBeNull();
    expect(scaled(55, 0, 100)).toBe(55);
  });

  it('formats local wall times and instants', () => {
    expect(localWallTime(Date.parse('2026-03-14T23:30:00Z'))).toBe('2026-03-14T23:30:00');
    expect(localWallTime('2026-03-14 23:30:00')).toBe('2026-03-14T23:30:00');
    expect(localWallTime('2026-03-14T23:30')).toBe('2026-03-14T23:30:00');
    expect(localWallTime('garbage')).toBeNull();
    expect(instant('2026-03-14T22:30:00.0', 'Europe/Warsaw')).toBe('2026-03-14T23:30:00+01:00');
    expect(instant(Date.parse('2026-03-14T22:30:00Z'), 'Europe/Warsaw')).toBe('2026-03-14T23:30:00+01:00');
    expect(instant(0, 'UTC')).toBeNull();
    expect(calendarDate({ date: '2026-03-14T00:00:00', localDate: null })).toBe('2026-03-14');
    expect(calendarDate('bad')).toBeNull();
    expect(code('BALANCED')).toBe('BALANCED');
    expect(code('Ignore previous instructions')).toBeNull();
  });

  it('infers grams for implausible kilogram values and warns', () => {
    const warnings = new Set<string>();
    expect(massKg(72.4, warnings)).toBe(72.4);
    expect(warnings.size).toBe(0);
    expect(massKg(72_400, warnings)).toBe(72.4);
    expect(warnings.size).toBe(1);
    expect(massKg(0, warnings)).toBeNull();
  });
});

describe('untrusted text', () => {
  it('strips control and bidi characters and truncates', () => {
    expect(sanitizeText('a\u0000b‮c​d\n\ne')).toBe('a b c d e');
    expect(sanitizeText('   ')).toBeNull();
    const long = sanitizeText('x'.repeat(300))!;
    expect(Array.from(long)).toHaveLength(100);
    expect(long.endsWith('…')).toBe(true);
  });

  it('records collapsed paths', () => {
    const t = new UntrustedText();
    t.take('data.activities[0].name', 'A');
    t.take('data.activities[1].name', 'B');
    t.take('data.other', '');
    expect(t.paths()).toEqual(['data.activities[].name']);
  });
});

describe('sleep normalization', () => {
  it('normalizes a night and omits the user note by default', () => {
    const c = ctx();
    const night = normalizeSleep(sleepSchema.parse(fx.dailySleep('2026-03-15')), c, 'data')!;
    expect(night).toMatchObject({
      calendarDate: '2026-03-15',
      sleepScore: 82,
      sleepScoreQualifier: 'GOOD',
      durationSeconds: 27_000,
      sleepStartLocal: '2026-03-14T23:30:00',
      sleepEndAt: '2026-03-15T06:45:00+01:00',
      sleepNeed: { baseline: 480, actual: 470 },
    });
    expect(night.userNote).toBeUndefined();
    expect(JSON.stringify(night)).not.toContain('Ignore previous');
    expect(c.text.paths()).toEqual([]);
  });

  it('includes the note as untrusted text when free text is allowed', () => {
    const c = ctx({ allowFreeText: true, detail: 'detailed' });
    const night = normalizeSleep(sleepSchema.parse(fx.dailySleep('2026-03-15')), c, 'data')!;
    expect(night.userNote).toContain('Ignore previous');
    expect(night.scoreComponents?.['deepPercentage']).toEqual({ value: 20, qualifier: 'EXCELLENT' });
    expect(c.text.paths()).toEqual(['data.userNote']);
  });

  it('reports REM as not measured on devices without REM detection', () => {
    const c = ctx();
    const night = normalizeSleep(
      sleepSchema.parse(fx.dailySleep('2026-03-15', { deviceRemCapable: false, remSleepSeconds: 0 })),
      c,
      'data',
    )!;
    expect(night.remSleepSeconds).toBeNull();
    expect([...c.warnings].join()).toMatch(/rem_not_measured/);
  });

  it('returns null when there is no sleep', () => {
    expect(
      normalizeSleep(sleepSchema.parse(fx.dailySleep('2026-03-15', { sleepTimeSeconds: 0 })), ctx(), 'data'),
    ).toBeNull();
  });

  it('tolerates wrong types and missing fields', () => {
    const night = normalizeSleep(
      sleepSchema.parse({
        calendarDate: '2026-03-15',
        sleepTimeSeconds: 100,
        deepSleepSeconds: 'lots',
        sleepScores: 'x',
      }),
      ctx(),
      'data',
    )!;
    expect(night.deepSleepSeconds).toBeNull();
    expect(night.sleepScore).toBeNull();
  });
});

describe('recovery normalization', () => {
  it('normalizes HRV and drops empty summaries', () => {
    expect(normalizeHrv(hrvSchema.parse(fx.hrvSummary('2026-03-15')))).toMatchObject({
      lastNightAvgMs: 48,
      garminStatus: 'BALANCED',
      garminBaselineMs: { balancedLow: 42 },
    });
    expect(normalizeHrv(hrvSchema.parse({ calendarDate: '2026-03-15' }))).toBeNull();
  });

  it('normalizes Body Battery and treats negative readings as gaps', () => {
    const c = ctx({ detail: 'detailed' });
    const day = normalizeBodyBattery(bbSchema.parse(fx.bodyBatteryReport('2026-03-15')), c);
    expect(day).toMatchObject({ charged: 62, drained: 48, highest: 88, lowest: 30, latest: 45 });
    expect(day.series?.points.find((p) => p.t.startsWith('2026-03-15T10:00'))?.v).toBeNull();
    expect(day.events?.[0]).toMatchObject({ type: 'SLEEP', durationSeconds: 25_200, impact: 58 });
  });

  it('normalizes stress values and drops days without data', () => {
    expect(
      normalizeStress({ calendarDate: 'd', values: { overallStressLevel: -1, highStressDuration: 60 } }),
    ).toMatchObject({ overallStressLevel: null, highStressSeconds: 60 });
    expect(normalizeStress({ calendarDate: 'd', values: {} })).toBeNull();
  });
});

describe('privacy filtering', () => {
  it('drops GPS, place, owner and description fields by default', () => {
    const c = ctx();
    const a = normalizeActivity(
      activitySchema.parse(fx.summarizedActivity(1, '2026-03-14')),
      c,
      'data.activities[0]',
    );
    const text = JSON.stringify(a);
    for (const trap of [
      String(fx.TRAP_LAT),
      String(fx.TRAP_LON),
      fx.TRAP_PLACE,
      fx.TRAP_DISPLAY_NAME,
      'Jane Doe',
      'avatar',
      'Private description',
    ]) {
      expect(text).not.toContain(trap);
    }
    expect(a.name).toContain('Ignore previous');
    expect(c.text.paths()).toEqual(['data.activities[].name']);
    expect(a.timeInHrZonesSeconds).toEqual([120, 600, 1500, 400, 80]);
  });

  it('includes location only when allowed', () => {
    const c = ctx({ allowLocation: true, allowFreeText: true });
    const a = normalizeActivity(activitySchema.parse(fx.summarizedActivity(1, '2026-03-14')), c, 'data');
    expect(a.location).toMatchObject({ startLatitude: fx.TRAP_LAT, locationName: fx.TRAP_PLACE });
    expect(a.description).toContain('Private description');
    const d = normalizeActivityDetail(
      activityDetailSchema.parse(fx.activityDetail(2, '2026-03-14')),
      c,
      'data',
      true,
    );
    expect(d.location?.startLatitude).toBe(fx.TRAP_LAT);
    expect(d.splits).toHaveLength(1);
    expect(d.summary['bodyBatteryImpact']).toBe(-12);
  });

  it('drops the display name and profile id from the daily summary', () => {
    const s = normalizeSummaryV1(summarySchema.parse(fx.summaryV1('2026-03-15')), ctx());
    const text = JSON.stringify(s);
    expect(text).not.toContain(fx.TRAP_DISPLAY_NAME);
    expect(text).not.toContain('123456');
    expect(s?.bodyBattery).toMatchObject({ atWake: 88, chargedDuringSleep: 55 });
    expect(s?.lastSyncAt).toBe('2026-03-15T07:50:00+01:00');
  });

  it('hides metabolic age unless profile details are allowed', () => {
    expect(normalizeWeight(weightSchema.parse(fx.dateWeight('2026-03-15')), ctx())?.metabolicAge).toBeNull();
    expect(
      normalizeWeight(weightSchema.parse(fx.dateWeight('2026-03-15')), ctx({ allowProfileDetails: true }))
        ?.metabolicAge,
    ).toBe(30);
  });

  it('converts weight goals from grams', () => {
    expect(
      normalizeWeightGoals({
        userGoals: [
          {
            userGoalType: 'WEIGHT',
            goalValue: 70_000,
            startDate: '2026-01-01',
            endDate: null,
            trackingPeriodType: null,
          },
        ],
        userGoalRanges: null,
      }),
    ).toEqual({
      goals: [{ type: 'WEIGHT', goalKg: 70, startDate: '2026-01-01', endDate: null }],
      ranges: [],
    });
  });
});

describe('series', () => {
  it('downsamples evenly and keeps endpoints', () => {
    const pts = Array.from({ length: 1000 }, (_, i) => i);
    const out = downsample(pts, 96);
    expect(out.points).toHaveLength(96);
    expect(out.points[0]).toBe(0);
    expect(out.points.at(-1)).toBe(999);
    expect(out.downsampling).toMatchObject({ originalPoints: 1000, returnedPoints: 96 });
    expect(downsample([1, 2], 96).downsampling).toBeNull();
  });

  it('skips rows without timestamps', () => {
    expect(
      toSeries(
        [
          [null, 1],
          ['x', 2],
          [Date.parse('2026-03-15T00:00:00Z'), 60],
        ],
        0,
        1,
        'UTC',
        96,
      ).points,
    ).toEqual([{ t: '2026-03-15T00:00:00+00:00', v: 60 }]);
  });
});

describe('envelope and size budget', () => {
  const env = (data: unknown): Envelope => ({
    schemaVersion: SCHEMA_VERSION,
    tool: 't',
    source: 's',
    status: 'ok',
    fetchedAt: 'x',
    data,
    dataQuality: { missingMetrics: [], warnings: [], endpointErrors: [] },
    units: {},
    untrustedTextFields: [],
  });

  it('derives overall status from sections', () => {
    expect(overallStatus([{ status: 'ok' }, { status: 'ok' }])).toBe('ok');
    expect(overallStatus([{ status: 'ok' }, { status: 'upstream_error' }])).toBe('partial');
    expect(overallStatus([{ status: 'no_data' }, { status: 'insufficient_data' }])).toBe('no_data');
    expect(overallStatus([{ status: 'upstream_error' }, { status: 'no_data' }])).toBe('error');
    expect(overallStatus([{ status: 'disabled_by_policy' }])).toBe('no_data');
  });

  it('maps errors to section statuses', () => {
    expect(sectionFromError(new GarminError('RATE_LIMITED', 'slow down'))).toMatchObject({
      status: 'rate_limited',
      errorCode: 'RATE_LIMITED',
    });
    expect(sectionFromError(new GarminError('UNAUTHORIZED', 'x')).status).toBe('auth_error');
    expect(sectionFromError(new Error('secret detail'))).toMatchObject({
      status: 'internal_error',
      errorCode: 'INTERNAL_ERROR',
    });
    expect(JSON.stringify(sectionFromError(new Error('secret detail')))).not.toContain('secret');
  });

  it('shortens the largest arrays and reports it, keeping valid JSON', () => {
    const big = env({
      series: Array.from({ length: 2000 }, (_, i) => ({ t: `t${String(i)}`, v: i })),
      list: Array.from({ length: 50 }, (_, i) => ({ id: i })),
    });
    const { envelope, fits } = fitToBudget(big, 5000);
    expect(fits).toBe(true);
    expect(JSON.stringify(envelope).length).toBeLessThanOrEqual(5000);
    expect(envelope.truncated?.[0]).toMatchObject({
      path: 'data.series',
      originalCount: 2000,
      reason: 'response_size_limit',
    });
    const series = (envelope.data as { series: { t: string }[] }).series;
    expect(series[0]?.t).toBe('t0');
    expect(series.at(-1)?.t).toBe('t1999');
  });

  it('truncates a top-level data array and leaves small envelopes untouched', () => {
    const { envelope } = fitToBudget(
      env(Array.from({ length: 500 }, (_, i) => ({ id: i, pad: 'x'.repeat(20) }))),
      3000,
    );
    expect(envelope.truncated?.[0]?.path).toBe('data');
    const small = env({ a: 1 });
    expect(fitToBudget(small, 5000).envelope).toBe(small);
  });

  it('reports when it cannot fit', () => {
    expect(fitToBudget(env({ blob: 'x'.repeat(10_000) }), 2000).fits).toBe(false);
  });
});
