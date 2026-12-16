/**
 * Catalog of daily metrics used by trends, baselines and period comparisons, and a loader
 * that fetches only the upstream ranges the requested metrics need.
 */
import * as z from 'zod';
import { createContext } from '../../domain/context.js';
import { normalizeWeight } from '../../domain/body.js';
import { normalizeHrv } from '../../domain/recovery.js';
import { hasSleep, normalizeSleep } from '../../domain/sleep.js';
import { normalizeSummaryV2 } from '../../domain/wellness.js';
import { hrvRange, sleepRange, summaryRange, weightEntries } from '../../garmin/endpoints/health.js';
import { eachDay, type IsoDate } from '../../time/dates.js';
import type { ToolContext } from '../context.js';
import type { Section } from '../../domain/envelope.js';
import type { Report } from './report.js';

type Source = 'summary' | 'sleep' | 'hrv' | 'weight';

interface MetricDef {
  source: Source;
  unit: string;
  description: string;
  /**
   * overnight: known once the night is over (sleep, HRV, resting heart rate).
   * day_total: accumulates during the day, so today's value is incomplete until midnight.
   * point: a single measurement (weight).
   */
  kind: 'overnight' | 'day_total' | 'point';
}

export const METRICS = {
  resting_heart_rate: {
    source: 'summary',
    unit: 'bpm',
    description: 'Resting heart rate (Garmin)',
    kind: 'overnight',
  },
  hrv_last_night: {
    source: 'hrv',
    unit: 'ms',
    description: 'Overnight HRV average (Garmin)',
    kind: 'overnight',
  },
  sleep_score: { source: 'sleep', unit: 'score 0–100', description: 'Garmin sleep score', kind: 'overnight' },
  sleep_duration: { source: 'sleep', unit: 'seconds', description: 'Total sleep time', kind: 'overnight' },
  deep_sleep: { source: 'sleep', unit: 'seconds', description: 'Deep sleep time', kind: 'overnight' },
  rem_sleep: { source: 'sleep', unit: 'seconds', description: 'REM sleep time', kind: 'overnight' },
  stress: {
    source: 'summary',
    unit: 'Garmin stress 0–100',
    description: 'Average daily stress',
    kind: 'day_total',
  },
  steps: { source: 'summary', unit: 'steps', description: 'Daily steps', kind: 'day_total' },
  active_kcal: { source: 'summary', unit: 'kcal', description: 'Active calories', kind: 'day_total' },
  intensity_minutes: {
    source: 'summary',
    unit: 'minutes',
    description:
      'Moderate plus twice the vigorous intensity minutes, as counted toward the Garmin intensity minutes goal',
    kind: 'day_total',
  },
  body_battery_high: {
    source: 'summary',
    unit: 'Body Battery 0–100',
    description: 'Highest Body Battery of the day',
    kind: 'day_total',
  },
  body_battery_charged: {
    source: 'summary',
    unit: 'Body Battery points',
    description: 'Body Battery charged during the day',
    kind: 'day_total',
  },
  respiration: {
    source: 'summary',
    unit: 'breaths/min',
    description: 'Average respiration',
    kind: 'day_total',
  },
  spo2: { source: 'summary', unit: 'percent', description: 'Average Pulse Ox', kind: 'day_total' },
  weight: { source: 'weight', unit: 'kg', description: 'Latest weight of the day', kind: 'point' },
} as const satisfies Record<string, MetricDef>;

/** Metrics whose value for an unfinished day is incomplete. */
export function isDayTotal(metric: MetricKey): boolean {
  return METRICS[metric].kind === 'day_total';
}

export const PARTIAL_DAY_WARNING =
  'partial_day: today is not over, so today’s values of day-total metrics (steps, stress, calories, intensity minutes, Body Battery, respiration, SpO2) are incomplete and were left out of comparisons and trends';

export type MetricKey = keyof typeof METRICS;
export const METRIC_KEYS = Object.keys(METRICS) as MetricKey[];
export const metricInput = z.enum(METRIC_KEYS as [MetricKey, ...MetricKey[]]);

export const DEFAULT_TREND_METRICS: MetricKey[] = [
  'resting_heart_rate',
  'hrv_last_night',
  'sleep_score',
  'sleep_duration',
  'stress',
  'steps',
  'body_battery_high',
];

export interface MetricSeries {
  dates: IsoDate[];
  series: Partial<Record<MetricKey, (number | null)[]>>;
  failedSources: Source[];
}

/** The section to show for a metric whose upstream source failed, if it did. */
export function metricFailure(report: Report, metric: MetricKey): Section | undefined {
  return report.sourceFailure(METRICS[metric].source);
}

/**
 * Replaces today's value of day-total metrics with null when `today` is in the series, and
 * adds the partial-day warning. Trends and period comparisons must not mix an unfinished day
 * with complete days.
 */
export function dropIncompleteToday(series: MetricSeries, today: IsoDate, report: Report): void {
  const idx = series.dates.indexOf(today);
  if (idx < 0) return;
  let dropped = false;
  for (const [key, values] of Object.entries(series.series) as [MetricKey, (number | null)[]][]) {
    if (isDayTotal(key) && values[idx] !== null && values[idx] !== undefined) {
      values[idx] = null;
      dropped = true;
    }
  }
  if (dropped) report.warnings.add(PARTIAL_DAY_WARNING);
}

/**
 * Loads one value per day for each metric. Each upstream source is loaded once; a failing
 * source is recorded on `report` (section name `source:<name>`) and its metrics are absent.
 */
export async function loadMetricSeries(
  ctx: ToolContext,
  metrics: readonly MetricKey[],
  range: { startDate: IsoDate; endDate: IsoDate },
  report: Report,
): Promise<MetricSeries> {
  const dates = eachDay(range.startDate, range.endDate);
  const sources = new Set(metrics.map((m) => METRICS[m].source));
  const byDate = new Map<string, Partial<Record<MetricKey, number | null>>>();
  const put = (date: string | null, key: MetricKey, value: number | null) => {
    if (date === null) return;
    const row = byDate.get(date) ?? {};
    row[key] = value;
    byDate.set(date, row);
  };
  const n = createContext({ timezone: ctx.tz.timezone });
  const failed: Source[] = [];

  const loaders: Record<Source, () => Promise<void>> = {
    summary: async () => {
      const r = await ctx.call(summaryRange, range);
      for (const raw of r.data?.data ?? []) {
        const d = normalizeSummaryV2(raw);
        if (!d) continue;
        put(d.calendarDate, 'resting_heart_rate', d.restingHeartRateBpm);
        put(d.calendarDate, 'stress', d.avgStressLevel);
        put(d.calendarDate, 'steps', d.steps);
        put(d.calendarDate, 'active_kcal', d.activeKcal);
        const im =
          d.moderateIntensityMinutes === null && d.vigorousIntensityMinutes === null
            ? null
            : (d.moderateIntensityMinutes ?? 0) + 2 * (d.vigorousIntensityMinutes ?? 0);
        put(d.calendarDate, 'intensity_minutes', im);
        put(d.calendarDate, 'body_battery_high', d.bodyBatteryHighest);
        put(d.calendarDate, 'body_battery_charged', d.bodyBatteryCharged);
        put(d.calendarDate, 'respiration', d.avgRespirationBrpm);
        put(d.calendarDate, 'spo2', d.avgSpO2Percent);
      }
    },
    sleep: async () => {
      const r = await ctx.call(sleepRange, range);
      for (const raw of r.data ?? []) {
        if (!hasSleep(raw)) continue;
        const s = normalizeSleep(raw, n, 'x');
        if (!s) continue;
        put(s.calendarDate, 'sleep_score', s.sleepScore);
        put(s.calendarDate, 'sleep_duration', s.durationSeconds);
        put(s.calendarDate, 'deep_sleep', s.deepSleepSeconds);
        put(s.calendarDate, 'rem_sleep', s.remSleepSeconds);
      }
    },
    hrv: async () => {
      const r = await ctx.call(hrvRange, { fromDate: range.startDate, toDate: range.endDate });
      for (const raw of r.data?.hrvSummaries ?? []) {
        const h = normalizeHrv(raw);
        if (h) put(h.calendarDate, 'hrv_last_night', h.lastNightAvgMs);
      }
    },
    weight: async () => {
      const r = await ctx.call(weightEntries, range);
      const entries = (r.data ?? []).map((w) => normalizeWeight(w, n)).filter((w) => w !== null);
      entries.sort((a, b) => (a.measuredAt ?? '').localeCompare(b.measuredAt ?? ''));
      for (const w of entries) put(w.calendarDate, 'weight', w.weightKg);
    },
  };

  await Promise.all(
    [...sources].map(async (source) => {
      try {
        await loaders[source]();
      } catch (error) {
        failed.push(source);
        report.failSource(source, error);
      }
    }),
  );
  for (const w of n.warnings) report.warnings.add(w);

  const series: MetricSeries['series'] = {};
  for (const m of metrics) {
    if (failed.includes(METRICS[m].source)) continue;
    series[m] = dates.map((d) => byDate.get(d)?.[m] ?? null);
  }
  return { dates, series, failedSources: failed };
}

export function metricUnits(metrics: readonly MetricKey[]): Record<string, string> {
  return Object.fromEntries(metrics.map((m) => [m, `${METRICS[m].unit}. ${METRICS[m].description}.`]));
}
