import * as z from 'zod';
import { compareToBaseline, notCompared, type BaselineComparison } from '../../analytics/baseline.js';
import { alignByDate, comparePeriods, coverage } from '../../analytics/compare.js';
import { sleepRegularity } from '../../analytics/sleep-regularity.js';
import { roundTo, summarize } from '../../analytics/stats.js';
import { linearTrend } from '../../analytics/trend.js';
import { normalizeBodyBattery, normalizeHrv } from '../../domain/recovery.js';
import { hasSleep, normalizeSleep, sleepRow, SLEEP_UNITS, type SleepDay } from '../../domain/sleep.js';
import { bodyBatteryDaily, hrvDaily, sleepRange } from '../../garmin/endpoints/health.js';
import { GarminError } from '../../garmin/errors.js';
import { isoDate } from '../../garmin/endpoints/schema.js';
import { addDays, compareDates, diffDays } from '../../time/dates.js';
import {
  dateInput,
  daysInput,
  defineTool,
  endDateInput,
  startDateInput,
  trailingDaysInput,
} from '../define-tool.js';
import type { ToolContext } from '../context.js';
import {
  DEFAULT_TREND_METRICS,
  dropIncompleteToday,
  isDayTotal,
  loadMetricSeries,
  metricFailure,
  metricInput,
  metricUnits,
  METRIC_KEYS,
  PARTIAL_DAY_WARNING,
  type MetricKey,
  type MetricSeries,
} from './metrics.js';
import { compositeEnvelope, Report } from './report.js';

// ---- Recovery overview --------------------------------------------------------------------

export const getRecoveryOverview = defineTool({
  name: 'get_recovery_overview',
  title: 'Recovery overview',
  toolset: 'composite',
  description: {
    purpose:
      'Recovery signals in one place: overnight HRV and Garmin HRV status, sleep over the last nights, resting heart rate, stress and Body Battery, each compared with the user’s own baseline.',
    useWhen: 'the user asks whether they are recovered, run down or ready for a hard session.',
    doNotUseWhen:
      'you only need last night (use get_morning_briefing). This server does not provide Garmin Training Readiness or Training Status (not in the Personal API).',
    returns:
      'sections (hrv, sleepLastNights, bodyBattery, signals) and baselineComparison per metric. No combined readiness score is computed.',
    units: 'milliseconds (HRV), seconds, bpm, Garmin 0–100 scales.',
    limits: 'baseline window 14, 28 (default) or 90 days.',
    related: 'get_morning_briefing, get_personal_baseline, get_health_trends',
  },
  input: () =>
    z.strictObject({
      date: dateInput,
      baselineDays: z
        .union([z.literal(14), z.literal(28), z.literal(90)])
        .optional()
        .describe('Baseline window (default 28).'),
    }),
  run: async (args, ctx) => {
    const date = ctx.date(args.date);
    const windowDays = args.baselineDays ?? 28;
    const report = new Report();
    const n = ctx.normalize('summary');
    const fullRange = { startDate: addDays(date, -windowDays), endDate: date };
    const metrics: MetricKey[] = [
      'hrv_last_night',
      'sleep_score',
      'sleep_duration',
      'resting_heart_rate',
      'stress',
      'body_battery_high',
      'body_battery_charged',
    ];
    const [series] = await Promise.all([
      loadMetricSeries(ctx, metrics, fullRange, report),
      report.add('hrv', async () => {
        const r = await ctx.call(hrvDaily, { calendarDate: date });
        return r.data?.hrvSummary ? normalizeHrv(r.data.hrvSummary) : null;
      }),
      report.add('bodyBattery', async () => {
        const r = await ctx.call(bodyBatteryDaily, { startDate: date, endDate: date });
        const day = (r.data ?? []).map((d) => normalizeBodyBattery(d, n))[0];
        return day && (day.latest !== null || day.charged !== null) ? day : null;
      }),
    ]);
    const comparisons = baselineComparisons(ctx, report, series, metrics, date, windowDays);

    const sleepFailure = metricFailure(report, 'sleep_duration');
    if (sleepFailure) {
      report.set('sleepLastNights', sleepFailure);
    } else {
      const lastIdx = series.dates.length - 1;
      const last7 = series.dates.slice(-7).map((d, i) => ({
        date: d,
        sleepScore: series.series.sleep_score?.[lastIdx - 6 + i] ?? null,
        durationSeconds: series.series.sleep_duration?.[lastIdx - 6 + i] ?? null,
      }));
      report.set(
        'sleepLastNights',
        last7.some((x) => x.durationSeconds !== null)
          ? { status: 'ok', source: 'garmin', data: last7 }
          : { status: 'no_data', source: 'garmin' },
      );
    }
    const entries = Object.entries(comparisons);
    const compared = entries.filter(([, c]) => c.status === 'ok');
    const signals = compared
      .filter(([, c]) => c.position !== null && c.position !== 'within_typical_range')
      .map(([k, c]) => ({ metric: k, position: c.position }));
    const data = {
      outsideTypicalRange: signals,
      compared: compared.map(([k]) => k),
      notCompared: entries
        .filter(([, c]) => c.status !== 'ok')
        .map(([k, c]) => ({ metric: k, reason: c.status })),
      note: 'Descriptive only: values outside the user’s usual range, not a diagnosis or readiness score. Metrics in notCompared were not checked.',
    };
    report.set(
      'signals',
      compared.length > 0
        ? { status: 'ok', source: 'derived', data }
        : { status: 'insufficient_data', source: 'derived', data },
    );

    return compositeEnvelope(ctx, report, {
      tool: 'get_recovery_overview',
      reportType: 'recovery_overview',
      period: ctx.period({ date }),
      baselineComparison: {
        source: 'derived',
        method: 'garmin://docs/metrics#baseline',
        windowDays,
        metrics: comparisons,
      },
      units: { ...metricUnits(metrics), bodyBattery: 'Garmin Body Battery 0–100' },
      normalize: n,
    });
  },
});

// ---- Health trends ------------------------------------------------------------------------

export const getHealthTrends = defineTool({
  name: 'get_health_trends',
  title: 'Health trends',
  toolset: 'composite',
  description: {
    purpose:
      'Direction and size of change for daily health metrics over a period (resting heart rate, HRV, sleep, stress, steps, Body Battery, weight and more).',
    useWhen: 'the user asks whether something is improving or getting worse over weeks or months.',
    doNotUseWhen:
      'you need day-by-day raw values (use the atomic tools) or a comparison of two specific periods (use compare_periods).',
    returns:
      'per metric: summary statistics, linear trend (slope per week, direction), weekly averages and coverage.',
    units: 'per metric, listed in units.',
    limits:
      '14–366 days (default 30). Direction needs at least 10 days with data; otherwise insufficient_data.',
    related: 'compare_periods, get_personal_baseline',
  },
  input: () =>
    z.strictObject({
      metrics: z
        .array(metricInput)
        .min(1)
        .max(METRIC_KEYS.length)
        .optional()
        .describe(`Metrics (default: ${DEFAULT_TREND_METRICS.join(', ')}).`),
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 30),
    }),
  run: async (args, ctx) => {
    const metrics = [...new Set(args.metrics ?? DEFAULT_TREND_METRICS)];
    const range = ctx.range(args, 30);
    if (diffDays(range.startDate, range.endDate) + 1 < 14)
      throw new GarminError('VALIDATION_ERROR', 'Trends need a range of at least 14 days.');
    const report = new Report();
    const series = await loadMetricSeries(ctx, metrics, range, report);
    dropIncompleteToday(series, ctx.today, report);
    for (const m of metrics) {
      const values = series.series[m];
      if (!values) {
        report.set(m, metricFailure(report, m) ?? { status: 'no_data', source: 'derived' });
        continue;
      }
      const weeks: { weekStart: string; mean: number | null; days: number }[] = [];
      for (let i = 0; i < values.length; i += 7) {
        const chunk = values.slice(i, i + 7);
        const s = summarize(chunk);
        weeks.push({ weekStart: series.dates[i] ?? '', mean: s.mean, days: s.count });
      }
      const stats = summarize(values);
      report.set(
        m,
        stats.count === 0
          ? { status: 'no_data', source: 'derived' }
          : {
              status: 'ok',
              source: 'derived',
              data: {
                summary: stats,
                trend: linearTrend(values),
                weekly: weeks,
                coverage: coverage(stats.count, values.length),
              },
            },
      );
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_health_trends',
      reportType: 'health_trends',
      period: ctx.period(range),
      units: {
        ...metricUnits(metrics),
        trend: 'slopePerWeek in metric units per week; method: garmin://docs/metrics#trend',
      },
    });
  },
});

// ---- Personal baseline --------------------------------------------------------------------

export const getPersonalBaseline = defineTool({
  name: 'get_personal_baseline',
  title: 'Personal baseline',
  toolset: 'composite',
  description: {
    purpose:
      'The user’s own typical range (median and interquartile range) for daily metrics, and where a given day falls within it.',
    useWhen:
      'you need to judge whether a value is usual for this person rather than against population norms.',
    doNotUseWhen: 'you need the direction of change (use get_health_trends).',
    returns:
      'per metric: current value (for date), median, p25, p75, sample count, deviation from median and position.',
    units: 'per metric, listed in units.',
    limits:
      'window 7, 14, 28 (default) or 90 days ending the day before date. Needs at least max(7, half the window) days with data.',
    related: 'get_recovery_overview, get_health_trends',
  },
  input: () =>
    z.strictObject({
      date: dateInput,
      windowDays: z
        .union([z.literal(7), z.literal(14), z.literal(28), z.literal(90)])
        .optional()
        .describe('Days before `date` that form the baseline: 7, 14, 28 (default) or 90.'),
      metrics: z
        .array(metricInput)
        .min(1)
        .max(METRIC_KEYS.length)
        .optional()
        .describe(`Metrics to compare (default: ${DEFAULT_TREND_METRICS.join(', ')}).`),
    }),
  run: async (args, ctx) => {
    const date = ctx.date(args.date);
    const windowDays = args.windowDays ?? 28;
    const metrics = [...new Set(args.metrics ?? DEFAULT_TREND_METRICS)];
    const report = new Report();
    const range = { startDate: addDays(date, -windowDays), endDate: date };
    const series = await loadMetricSeries(ctx, metrics, range, report);
    const comparisons = baselineComparisons(ctx, report, series, metrics, date, windowDays);
    for (const m of metrics) {
      const failure = metricFailure(report, m);
      if (failure) {
        report.set(m, failure);
        continue;
      }
      const cmp = comparisons[m] as BaselineComparison;
      report.set(m, {
        status:
          cmp.status === 'ok' ? 'ok' : cmp.status === 'insufficient_data' ? 'insufficient_data' : 'no_data',
        source: 'derived',
        data: cmp,
      });
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_personal_baseline',
      reportType: 'personal_baseline',
      period: ctx.period({ date }),
      units: { ...metricUnits(metrics), method: 'garmin://docs/metrics#baseline' },
    });
  },
});

// ---- Compare periods ----------------------------------------------------------------------

export const comparePeriodsTool = defineTool({
  name: 'compare_periods',
  title: 'Compare two periods',
  toolset: 'composite',
  description: {
    purpose:
      'Compares daily metric averages between two date ranges (for example this week versus last week, or before and after a change).',
    useWhen: 'the user asks how one period compares with another.',
    doNotUseWhen: 'you want a trend over one continuous period (use get_health_trends).',
    returns:
      'per metric: mean and number of days with data in each period, the difference and percent difference (B relative to A).',
    units: 'per metric, listed in units.',
    limits:
      'each period 1–GARMIN_MAX_HISTORY_DAYS days; a period needs at least 3 days with data for a comparison.',
    related: 'get_health_trends, get_training_overview',
  },
  input: () =>
    z.strictObject({
      periodA: z.strictObject({ startDate: isoDate, endDate: isoDate }).describe('Reference period.'),
      periodB: z.strictObject({ startDate: isoDate, endDate: isoDate }).describe('Period compared with A.'),
      metrics: z
        .array(metricInput)
        .min(1)
        .max(METRIC_KEYS.length)
        .optional()
        .describe(`Metrics to compare between the periods (default: ${DEFAULT_TREND_METRICS.join(', ')}).`),
    }),
  run: async (args, ctx) => {
    const metrics = [...new Set(args.metrics ?? DEFAULT_TREND_METRICS)];
    const a = ctx.range(args.periodA, 7);
    const b = ctx.range(args.periodB, 7);
    const report = new Report();
    // One request range covering both periods keeps the request count low.
    const span = {
      startDate: compareDates(a.startDate, b.startDate) <= 0 ? a.startDate : b.startDate,
      endDate: compareDates(a.endDate, b.endDate) >= 0 ? a.endDate : b.endDate,
    };
    const useSpan = diffDays(span.startDate, span.endDate) + 1 <= ctx.deps.policy.maxHistoryDays;
    const [sa, sb] = useSpan
      ? await loadMetricSeries(ctx, metrics, span, report).then((s) => [s, s] as const)
      : await Promise.all([
          loadMetricSeries(ctx, metrics, a, report),
          loadMetricSeries(ctx, metrics, b, report),
        ]);
    dropIncompleteToday(sa, ctx.today, report);
    if (sb !== sa) dropIncompleteToday(sb, ctx.today, report);
    const slice = (s: typeof sa, r: { startDate: string; endDate: string }, m: MetricKey) =>
      alignByDate(
        s.dates.filter((d) => compareDates(d, r.startDate) >= 0 && compareDates(d, r.endDate) <= 0),
        s.dates.map((d, i) => ({ d, v: s.series[m]?.[i] ?? null })),
        (x) => x.d,
        (x) => x.v,
      );
    for (const m of metrics) {
      if (!sa.series[m] || !sb.series[m]) {
        report.set(m, metricFailure(report, m) ?? { status: 'no_data', source: 'derived' });
        continue;
      }
      const cmp = comparePeriods(slice(sa, a, m), slice(sb, b, m));
      report.set(m, {
        status: cmp.status === 'ok' ? 'ok' : 'insufficient_data',
        source: 'derived',
        data: cmp,
      });
    }
    return compositeEnvelope(ctx, report, {
      tool: 'compare_periods',
      reportType: 'period_comparison',
      period: ctx.period(span),
      units: { ...metricUnits(metrics), differencePercent: 'percent change of B relative to A' },
    });
  },
});

// ---- Sleep analysis -----------------------------------------------------------------------

export const getSleepAnalysis = defineTool({
  name: 'get_sleep_analysis',
  title: 'Sleep analysis',
  toolset: 'composite',
  description: {
    purpose:
      'Sleep patterns over several nights: averages, stage proportions, bedtime and wake time regularity, and the best and worst nights.',
    useWhen: 'the user asks about their sleep habits, consistency or whether they get enough sleep.',
    doNotUseWhen: 'you need one night (use get_sleep).',
    returns:
      'sections: summary, stages, regularity (circular statistics; needs 7+ nights), extremes, nights.',
    units: 'seconds; clock times HH:MM local; regularity standard deviation in minutes.',
    limits: '7–90 nights (default 14).',
    related: 'get_sleep, get_health_trends',
  },
  input: () => z.strictObject({ endDate: endDateInput, days: trailingDaysInput(7, 90, 14) }),
  run: async (args, ctx) => {
    const range = ctx.range(args, 14, 90);
    const report = new Report();
    const n = ctx.normalize('summary');
    let nights: SleepDay[] = [];
    await report.add('nights', async () => {
      const r = await ctx.call(sleepRange, range);
      nights = (r.data ?? [])
        .filter(hasSleep)
        .map((d, i) => normalizeSleep(d, n, `sections.nights.data[${String(i)}]`))
        .filter((d): d is SleepDay => d !== null)
        .sort((x, y) => (x.calendarDate ?? '').localeCompare(y.calendarDate ?? ''));
      return nights.length > 0 ? nights.map(sleepRow) : null;
    });
    if (nights.length > 0) {
      const dur = summarize(
        nights.map((x) => x.durationSeconds),
        0,
      );
      report.set('summary', {
        status: 'ok',
        source: 'derived',
        data: {
          nights: nights.length,
          coverage: coverage(nights.length, diffDays(range.startDate, range.endDate) + 1),
          durationSeconds: dur,
          sleepScore: summarize(
            nights.map((x) => x.sleepScore),
            1,
          ),
          awakeSeconds: summarize(
            nights.map((x) => x.awakeSeconds),
            0,
          ),
          nightsUnder7Hours: nights.filter((x) => x.durationSeconds !== null && x.durationSeconds < 7 * 3600)
            .length,
        },
      });
      const total = (k: 'deepSleepSeconds' | 'lightSleepSeconds' | 'remSleepSeconds' | 'awakeSeconds') =>
        nights.reduce((acc, x) => acc + (x[k] ?? 0), 0);
      const all =
        total('deepSleepSeconds') +
        total('lightSleepSeconds') +
        total('remSleepSeconds') +
        total('awakeSeconds');
      report.set('stages', {
        status: all > 0 ? 'ok' : 'no_data',
        source: 'derived',
        data:
          all > 0
            ? {
                deepPercent: roundTo((total('deepSleepSeconds') / all) * 100, 1),
                lightPercent: roundTo((total('lightSleepSeconds') / all) * 100, 1),
                remPercent: roundTo((total('remSleepSeconds') / all) * 100, 1),
                awakePercent: roundTo((total('awakeSeconds') / all) * 100, 1),
              }
            : undefined,
      });
      const reg = sleepRegularity(nights);
      report.set('regularity', {
        status: reg.status === 'ok' ? 'ok' : 'insufficient_data',
        source: 'derived',
        data: reg,
      });
      const scored = nights
        .filter((x) => x.sleepScore !== null)
        .sort((x, y) => (y.sleepScore ?? 0) - (x.sleepScore ?? 0));
      report.set('extremes', {
        status: scored.length > 0 ? 'ok' : 'no_data',
        source: 'derived',
        data:
          scored.length > 0
            ? { best: sleepRow(scored[0] as SleepDay), worst: sleepRow(scored.at(-1) as SleepDay) }
            : undefined,
      });
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_sleep_analysis',
      reportType: 'sleep_analysis',
      period: ctx.period(range),
      units: {
        ...SLEEP_UNITS,
        regularity: 'circular mean clock time (HH:MM) and circular standard deviation in minutes',
        '*Percent': 'percent of time in bed',
      },
      normalize: n,
    });
  },
});

// ---- Data availability --------------------------------------------------------------------

export const getDataAvailability = defineTool({
  name: 'get_data_availability',
  title: 'Data availability',
  toolset: 'composite',
  description: {
    purpose:
      'Shows which kinds of data exist for recent days (sleep, HRV, resting heart rate, steps, stress, Body Battery, SpO2, respiration, weight) and the latest date with data for each.',
    useWhen:
      'results look empty or surprising, or before an analysis, to check what data the user actually has.',
    doNotUseWhen: 'you need the values themselves.',
    returns: 'per metric: days with data, coverage ratio and the latest date with data.',
    limits: '1–90 days (default 14).',
    related: 'get_capabilities',
  },
  input: () => z.strictObject({ endDate: endDateInput, days: trailingDaysInput(1, 90, 14) }),
  run: async (args, ctx) => {
    const range = ctx.range(args, 14, 90);
    const report = new Report();
    const metrics: MetricKey[] = [
      'sleep_duration',
      'hrv_last_night',
      'resting_heart_rate',
      'steps',
      'stress',
      'body_battery_high',
      'spo2',
      'respiration',
      'weight',
    ];
    const series = await loadMetricSeries(ctx, metrics, range, report);
    for (const m of metrics) {
      const values = series.series[m];
      if (!values) {
        report.set(m, metricFailure(report, m) ?? { status: 'no_data', source: 'derived' });
        continue;
      }
      const withData = values
        .map((v, i) => (v === null ? null : series.dates[i]))
        .filter((d): d is string => d !== null && d !== undefined);
      report.set(m, {
        status: withData.length > 0 ? 'ok' : 'no_data',
        source: 'derived',
        data: { ...coverage(withData.length, values.length), latestDate: withData.at(-1) ?? null },
      });
    }
    return compositeEnvelope(ctx, report, {
      tool: 'get_data_availability',
      reportType: 'data_availability',
      period: ctx.period(range),
      units: { ratio: 'share of days in the range with a value' },
    });
  },
});

/**
 * Compares the value on `date` with the days before it, per metric. Day-total metrics are not
 * compared while `date` is still in progress, and metrics whose source failed are reported as
 * source_unavailable instead of being dropped.
 */
function baselineComparisons(
  ctx: ToolContext,
  report: Report,
  series: MetricSeries,
  metrics: readonly MetricKey[],
  date: string,
  windowDays: number,
): Record<string, BaselineComparison> {
  const out: Record<string, BaselineComparison> = {};
  const idx = series.dates.indexOf(date);
  const inProgress = ctx.isIncomplete(date);
  for (const m of metrics) {
    const values = series.series[m];
    if (!values || idx < 0) {
      out[m] = notCompared(windowDays, 'source_unavailable');
    } else if (inProgress && isDayTotal(m)) {
      out[m] = notCompared(windowDays, 'day_in_progress');
      report.warnings.add(PARTIAL_DAY_WARNING);
    } else {
      out[m] = compareToBaseline(values[idx] ?? null, values.slice(0, idx), windowDays);
    }
  }
  return out;
}
