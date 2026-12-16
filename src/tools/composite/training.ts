import * as z from 'zod';
import { summarizeByType } from '../../analytics/compare.js';
import { mean, roundTo, sum } from '../../analytics/stats.js';
import { ACTIVITY_UNITS } from '../../domain/activity.js';
import { normalizeVo2Max, type Vo2MaxDay } from '../../domain/performance.js';
import { vo2MaxDaily } from '../../garmin/endpoints/health.js';
import { addDays } from '../../time/dates.js';
import { daysInput, defineTool, endDateInput, startDateInput } from '../define-tool.js';
import { activitiesInRange, newestRows } from './activities.js';
import { loadMetricSeries, metricUnits, type MetricKey } from './metrics.js';
import { compositeEnvelope, Report } from './report.js';

const MAX_ACTIVITIES = 300;

export const getTrainingOverview = defineTool({
  name: 'get_training_overview',
  title: 'Training overview',
  toolset: 'composite',
  description: {
    purpose:
      'Training over a period (default the last 7 days): sessions, time, distance and Garmin training load by sport, Training Effect, time in heart rate zones, intensity minutes, latest VO2 max and optional recovery context.',
    useWhen: 'the user asks about their training week, volume or load, or wants a weekly training summary.',
    doNotUseWhen:
      'you need a single activity (use get_activity). Garmin Training Status, acute/chronic load and Training Readiness are not available in the Personal API; this report sums per-activity load only.',
    returns:
      'sections: totals, bySport, intensity, activities (compact rows), vo2Max, recovery (with includeRecovery).',
    units: 'seconds, meters, Garmin training load (unitless), Training Effect 0–5.',
    limits: 'default 7 days, up to 90 days; at most 300 activities.',
    related: 'search_activities, get_recovery_overview, compare_periods',
  },
  input: () =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(90, 7),
      includeRecovery: z
        .boolean()
        .optional()
        .describe('Add HRV, sleep and resting heart rate averages for the period (default false).'),
    }),
  run: async (args, ctx) => {
    const range = ctx.range(args, 7, 90);
    const report = new Report();
    const n = ctx.normalize('summary');
    const metrics: MetricKey[] = ['intensity_minutes', 'active_kcal', 'steps'];
    if (args.includeRecovery)
      metrics.push('hrv_last_night', 'sleep_duration', 'sleep_score', 'resting_heart_rate');

    const [series] = await Promise.all([
      loadMetricSeries(ctx, metrics, range, report),
      report.add('activities', async () => {
        const { activities, complete } = await activitiesInRange(
          ctx,
          range,
          n,
          'sections.activities.data.list',
          MAX_ACTIVITIES,
        );
        if (!complete)
          report.warnings.add(
            `activity_limit: only the first ${String(MAX_ACTIVITIES)} activities were included`,
          );
        const zones = [0, 1, 2, 3, 4].map((i) =>
          sum(activities.map((a) => a.timeInHrZonesSeconds?.[i] ?? null)),
        );
        report.set('totals', {
          status: activities.length > 0 ? 'ok' : 'no_data',
          source: 'derived',
          data: {
            sessions: activities.length,
            durationSeconds: sum(activities.map((a) => a.durationSeconds)) ?? 0,
            distanceMeters: roundTo(sum(activities.map((a) => a.distanceMeters)) ?? 0, 0),
            elevationGainMeters: roundTo(sum(activities.map((a) => a.elevationGainMeters)), 0),
            trainingLoadSum: roundTo(sum(activities.map((a) => a.trainingLoad)), 1),
            avgAerobicTrainingEffect: roundTo(mean(activities.map((a) => a.aerobicTrainingEffect)), 1),
            avgAnaerobicTrainingEffect: roundTo(mean(activities.map((a) => a.anaerobicTrainingEffect)), 1),
            timeInHrZonesSeconds: zones.every((z) => z === null) ? null : zones,
            activeDays: new Set(activities.map((a) => a.startLocal?.slice(0, 10)).filter(Boolean)).size,
          },
        });
        report.set('bySport', {
          status: activities.length > 0 ? 'ok' : 'no_data',
          source: 'derived',
          data: summarizeByType(activities),
        });
        return activities.length > 0 ? { list: newestRows(ctx, report, activities, 'activities') } : null;
      }),
      report.add('vo2Max', async () => {
        const r = await ctx.call(vo2MaxDaily, {
          startDate: addDays(range.endDate, -27),
          endDate: range.endDate,
        });
        const days = (r.data ?? []).map(normalizeVo2Max).filter((d): d is Vo2MaxDay => d !== null);
        days.sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
        return days.at(-1) ?? null;
      }),
    ]);

    if (series.series.intensity_minutes) {
      report.set('intensity', {
        status: series.series.intensity_minutes.some((v) => v !== null) ? 'ok' : 'no_data',
        source: 'derived',
        data: {
          intensityMinutesTotal: sum(series.series.intensity_minutes),
          activeKcalTotal: roundTo(sum(series.series.active_kcal ?? []), 0),
          avgDailySteps: roundTo(mean(series.series.steps ?? []), 0),
        },
      });
    }
    if (args.includeRecovery) {
      const avg = (k: MetricKey) => roundTo(mean(series.series[k] ?? []), 1);
      const anyRecovery = ['hrv_last_night', 'sleep_duration', 'resting_heart_rate'].some(
        (k) => series.series[k as MetricKey],
      );
      report.set(
        'recovery',
        anyRecovery
          ? {
              status: 'ok',
              source: 'derived',
              data: {
                avgHrvLastNightMs: avg('hrv_last_night'),
                avgSleepSeconds: avg('sleep_duration'),
                avgSleepScore: avg('sleep_score'),
                avgRestingHeartRateBpm: avg('resting_heart_rate'),
              },
            }
          : { status: 'upstream_error', source: 'derived' },
      );
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_training_overview',
      reportType: 'training_overview',
      period: ctx.period(range),
      units: {
        ...ACTIVITY_UNITS,
        ...metricUnits(metrics),
        trainingLoadSum: 'sum of Garmin per-activity training load (not Garmin acute or chronic load)',
        timeInHrZonesSeconds: 'seconds in heart rate zones 1–5, summed over activities',
        vo2Max: 'ml/kg/min (unit not stated in the API spec)',
      },
      normalize: n,
    });
  },
});
