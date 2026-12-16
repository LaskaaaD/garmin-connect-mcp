import * as z from 'zod';
import { compareToBaseline, notCompared } from '../../analytics/baseline.js';
import { summarizeByType } from '../../analytics/compare.js';
import { activityRow, type ActivitySummary } from '../../domain/activity.js';
import { normalizeHrv } from '../../domain/recovery.js';
import { hasSleep, normalizeSleep, sleepRow, type SleepDay } from '../../domain/sleep.js';
import { epochMillis } from '../../domain/values.js';
import { normalizeSummaryV1, type DailySummary } from '../../domain/wellness.js';
import { hrvDaily, sleepDaily, summaryDaily } from '../../garmin/endpoints/health.js';
import { addDays } from '../../time/dates.js';
import { localDate } from '../../time/timezone.js';
import { dateInput, defineTool } from '../define-tool.js';
import { activitiesInRange, newestRows } from './activities.js';
import { loadMetricSeries, metricFailure, metricUnits, type MetricKey } from './metrics.js';
import { compositeEnvelope, Report } from './report.js';

const STALE_SYNC_MS = 6 * 60 * 60 * 1000;

export const BRIEFING_UNITS = {
  '*Seconds': 'seconds',
  '*Ms': 'milliseconds',
  '*Bpm': 'beats per minute',
  sleepScore: 'Garmin sleep score 0–100',
  bodyBattery: 'Garmin Body Battery 0–100 (chargedDuringSleep: points)',
  stressLevel: 'Garmin stress 0–100',
  distanceMeters: 'meters',
  '*Kcal': 'kilocalories',
  '*Local': 'local wall-clock time, no offset',
  baselineComparison:
    'derived: position of the current value within the user’s own recent interquartile range',
};

/** The metrics the morning briefing compares with the user's baseline. */
const BASELINE_METRICS: readonly MetricKey[] = [
  'hrv_last_night',
  'sleep_score',
  'sleep_duration',
  'resting_heart_rate',
];

export const getMorningBriefing = defineTool({
  name: 'get_morning_briefing',
  title: 'Morning briefing',
  toolset: 'composite',
  description: {
    purpose:
      'One call for the start of the day: last night’s sleep, overnight HRV, Body Battery at wake and charged during sleep, resting heart rate, yesterday’s activity and load, and how today compares with the user’s own recent baseline.',
    useWhen: 'the user asks how they slept or recovered, or wants a morning summary to plan the day.',
    doNotUseWhen:
      'you need one specific metric in depth (use the atomic tool) or the day so far (use get_daily_briefing).',
    returns:
      'sections (sleep, hrv, wake, yesterday, recentActivity), each with its own status; baselineComparison (derived); freshness.possiblyStale when the watch may not have synced yet.',
    units: 'seconds, milliseconds (HRV), bpm, Garmin 0–100 scales.',
    limits: 'about 7 Garmin requests; repeated calls are served from cache.',
    missingData:
      'a section with status no_data has no data for that date; check freshness and dataQuality before drawing conclusions.',
    related: 'get_recovery_overview, get_daily_briefing, get_sleep',
  },
  input: () =>
    z.strictObject({
      date: dateInput,
      baselineDays: z
        .union([z.literal(14), z.literal(28)])
        .optional()
        .describe('Baseline window in days (default 28).'),
    }),
  run: async (args, ctx) => {
    const date = ctx.date(args.date);
    const yesterday = addDays(date, -1);
    const windowDays = args.baselineDays ?? 28;
    const baselineRange = { startDate: addDays(date, -windowDays), endDate: yesterday };
    const n = ctx.normalize('summary');
    const report = new Report();
    // Filled in by the section builders below.
    const found: {
      summary: DailySummary | null;
      lastSyncMs: number | null;
      sleep: SleepDay | null;
      hrv: number | null;
    } = {
      summary: null,
      lastSyncMs: null,
      sleep: null,
      hrv: null,
    };

    const [series] = await Promise.all([
      loadMetricSeries(
        ctx,
        [
          'hrv_last_night',
          'sleep_score',
          'sleep_duration',
          'resting_heart_rate',
          'stress',
          'steps',
          'active_kcal',
          'intensity_minutes',
        ],
        baselineRange,
        report,
      ),
      report.add('sleep', async () => {
        const r = await ctx.call(sleepDaily, { date });
        found.sleep = r.data && hasSleep(r.data) ? normalizeSleep(r.data, n, 'sections.sleep.data') : null;
        return found.sleep;
      }),
      report.add('hrv', async () => {
        const r = await ctx.call(hrvDaily, { calendarDate: date });
        const h = r.data?.hrvSummary ? normalizeHrv(r.data.hrvSummary) : null;
        found.hrv = h?.lastNightAvgMs ?? null;
        return h;
      }),
      report.add('wake', async () => {
        const r = await ctx.call(summaryDaily, { calendarDate: date });
        const summary = r.data ? normalizeSummaryV1(r.data, n) : null;
        found.summary = summary;
        found.lastSyncMs = epochMillis(r.data?.lastSyncTimestampGMT ?? null);
        if (!summary) return null;
        const wake = {
          bodyBatteryAtWake: summary.bodyBattery.atWake,
          bodyBatteryChargedDuringSleep: summary.bodyBattery.chargedDuringSleep,
          bodyBatteryMostRecent: summary.bodyBattery.mostRecent,
          restingHeartRateBpm: summary.restingHeartRateBpm,
          lastSevenDaysAvgRestingHeartRateBpm: summary.lastSevenDaysAvgRestingHeartRateBpm,
        };
        // A summary without any wake values is "no data", not "ok" with nulls.
        return Object.values(wake).every((v) => v === null)
          ? null
          : { ...wake, lastSyncAt: summary.lastSyncAt };
      }),
      report.add('recentActivity', async () => {
        const { activities } = await activitiesInRange(
          ctx,
          { startDate: addDays(date, -2), endDate: date },
          n,
          'sections.recentActivity.data.lastActivity',
          30,
        );
        return recentActivitySummary(activities, yesterday);
      }),
    ]);

    // Yesterday's totals come from the baseline range request (no extra call).
    const idx = series.dates.indexOf(yesterday);
    const summaryFailure = metricFailure(report, 'steps');
    if (summaryFailure) {
      report.set('yesterday', summaryFailure);
    } else {
      const pick = (k: 'stress' | 'steps' | 'active_kcal' | 'intensity_minutes') =>
        series.series[k]?.[idx] ?? null;
      const y = {
        date: yesterday,
        stressLevel: pick('stress'),
        steps: pick('steps'),
        activeKcal: pick('active_kcal'),
        intensityMinutes: pick('intensity_minutes'),
      };
      report.set(
        'yesterday',
        y.steps === null && y.stressLevel === null
          ? { status: 'no_data', source: 'garmin' }
          : { status: 'ok', source: 'garmin', data: y },
      );
    }

    const current = {
      hrvLastNightMs: found.hrv,
      sleepScore: found.sleep?.sleepScore ?? null,
      sleepDurationSeconds: found.sleep?.durationSeconds ?? null,
      restingHeartRateBpm: found.summary?.restingHeartRateBpm ?? null,
    };
    const compare = (value: number | null, metric: MetricKey) => {
      const history = series.series[metric];
      return history === undefined || metricFailure(report, metric)
        ? notCompared(windowDays, 'source_unavailable')
        : compareToBaseline(value, history, windowDays);
    };
    const baselineComparison = {
      source: 'derived',
      method: 'garmin://docs/metrics#baseline',
      windowDays,
      window: baselineRange,
      // Keyed by metric id, as in every other composite tool and in get_health_trends input.
      metrics: {
        hrv_last_night: compare(current.hrvLastNightMs, 'hrv_last_night'),
        sleep_score: compare(current.sleepScore, 'sleep_score'),
        sleep_duration: compare(current.sleepDurationSeconds, 'sleep_duration'),
        resting_heart_rate: compare(current.restingHeartRateBpm, 'resting_heart_rate'),
      },
    };

    const isToday = date === ctx.today;
    const stale = staleness(ctx, found.lastSyncMs, isToday, report);
    const possiblyStale = stale.possiblyStale || (isToday && report.status('sleep') === 'no_data');
    if (isToday && report.status('sleep') === 'no_data') {
      report.warnings.add(
        'no_sleep_yet: no sleep is recorded for today yet; the watch may not have synced since waking',
      );
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_morning_briefing',
      reportType: 'morning_briefing',
      period: ctx.period({ date }),
      baselineComparison,
      units: { ...BRIEFING_UNITS, ...metricUnits(BASELINE_METRICS) },
      normalize: n,
      extraFreshness: {
        lastDeviceSyncAt: found.summary?.lastSyncAt ?? null,
        ...(stale.syncAgeMinutes === null ? {} : { syncAgeMinutes: stale.syncAgeMinutes }),
        possiblyStale,
      },
    });
  },
});

/**
 * Whether today's data may be out of date: the last device sync is unknown or older than
 * six hours. Adds a warning naming the sync age. Past days are never stale.
 */
function staleness(
  ctx: { deps: { clock: { now(): number } } },
  lastSyncMs: number | null,
  isToday: boolean,
  report: Report,
): { possiblyStale: boolean; syncAgeMinutes: number | null } {
  const ageMs = lastSyncMs === null ? null : Math.max(0, ctx.deps.clock.now() - lastSyncMs);
  const syncAgeMinutes = ageMs === null ? null : Math.round(ageMs / 60_000);
  if (!isToday) return { possiblyStale: false, syncAgeMinutes };
  if (ageMs === null) {
    report.warnings.add(
      'stale_sync: the time of the last device sync is unknown; today’s values may be incomplete',
    );
    return { possiblyStale: true, syncAgeMinutes };
  }
  if (ageMs > STALE_SYNC_MS) {
    report.warnings.add(
      `stale_sync: the watch last synced ${String(Math.round(ageMs / 3_600_000))} h ago; today’s values may be far from the actual ones`,
    );
    return { possiblyStale: true, syncAgeMinutes };
  }
  return { possiblyStale: false, syncAgeMinutes };
}

function recentActivitySummary(activities: ActivitySummary[], yesterday: string) {
  const dayOf = (a: ActivitySummary) => a.startLocal?.slice(0, 10) ?? null;
  const prev = activities.filter((a) => dayOf(a) === yesterday);
  const last = activities[0];
  return {
    previousDay: {
      date: yesterday,
      count: prev.length,
      durationSeconds: prev.reduce((acc, a) => acc + (a.durationSeconds ?? 0), 0),
      trainingLoad: prev.some((a) => a.trainingLoad !== null)
        ? prev.reduce((acc, a) => acc + (a.trainingLoad ?? 0), 0)
        : null,
      byType: summarizeByType(prev),
    },
    lastActivity: last ? activityRow(last) : null,
    activitiesLast3Days: activities.length,
  };
}

export const getDailyBriefing = defineTool({
  name: 'get_daily_briefing',
  title: 'Daily briefing',
  toolset: 'composite',
  description: {
    purpose:
      'The day so far (or a full past day): steps, calories, intensity minutes, stress, Body Battery, resting heart rate, activities, plus the preceding night’s sleep and HRV.',
    useWhen: 'the user asks how their day is going, or for a summary of a specific past day.',
    doNotUseWhen:
      'it is the start of the day and the user wants recovery context (use get_morning_briefing).',
    returns:
      'sections (day, sleep, hrv, activities). period.complete is false for today: totals are still growing.',
    units: 'meters, kilocalories, minutes, bpm, Garmin 0–100 scales.',
    related: 'get_morning_briefing, get_daily_summary',
  },
  input: () => z.strictObject({ date: dateInput }),
  run: async (args, ctx) => {
    const date = ctx.date(args.date);
    const n = ctx.normalize('summary');
    const report = new Report();
    const sync: { lastSyncAt: string | null; lastSyncMs: number | null } = {
      lastSyncAt: null,
      lastSyncMs: null,
    };
    await Promise.all([
      report.add('day', async () => {
        const r = await ctx.call(summaryDaily, { calendarDate: date });
        const s = r.data ? normalizeSummaryV1(r.data, n) : null;
        sync.lastSyncAt = s?.lastSyncAt ?? null;
        sync.lastSyncMs = epochMillis(r.data?.lastSyncTimestampGMT ?? null);
        return s;
      }),
      report.add('sleep', async () => {
        const r = await ctx.call(sleepDaily, { date });
        const s = r.data && hasSleep(r.data) ? normalizeSleep(r.data, n, 'sections.sleep.data') : null;
        return s ? sleepRow(s) : null;
      }),
      report.add('hrv', async () => {
        const r = await ctx.call(hrvDaily, { calendarDate: date });
        return r.data?.hrvSummary ? normalizeHrv(r.data.hrvSummary) : null;
      }),
      report.add('activities', async () => {
        const { activities } = await activitiesInRange(
          ctx,
          { startDate: date, endDate: date },
          n,
          'sections.activities.data.list',
          50,
        );
        const onDay = activities.filter((a) => a.startLocal === null || a.startLocal.startsWith(date));
        return {
          count: onDay.length,
          byType: summarizeByType(onDay),
          list: newestRows(ctx, report, onDay, 'activities'),
        };
      }),
    ]);
    const isToday = date === localDate(ctx.deps.clock.now(), ctx.tz.timezone);
    const stale = staleness(ctx, sync.lastSyncMs, isToday, report);
    return compositeEnvelope(ctx, report, {
      tool: 'get_daily_briefing',
      reportType: 'daily_briefing',
      period: ctx.period({ date }),
      units: BRIEFING_UNITS,
      normalize: n,
      extraFreshness: {
        lastDeviceSyncAt: sync.lastSyncAt,
        ...(stale.syncAgeMinutes === null ? {} : { syncAgeMinutes: stale.syncAgeMinutes }),
        possiblyStale: stale.possiblyStale,
      },
    });
  },
});
