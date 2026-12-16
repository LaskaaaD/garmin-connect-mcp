import * as z from 'zod';
import { coverage } from '../../analytics/compare.js';
import { summarize } from '../../analytics/stats.js';
import {
  BODY_BATTERY_UNITS,
  HEART_RATE_UNITS,
  hrvReadings,
  HRV_UNITS,
  normalizeBodyBattery,
  normalizeHeartRate,
  normalizeHrv,
  normalizeSpo2,
  normalizeStress,
  SPO2_UNITS,
  STRESS_UNITS,
  type HrvDay,
  type StressDay,
} from '../../domain/recovery.js';
import {
  bodyBatteryDaily,
  heartRateDaily,
  hrvDaily,
  hrvRange,
  spo2Daily,
  stressDaily,
} from '../../garmin/endpoints/health.js';
import { diffDays } from '../../time/dates.js';
import {
  dateInput,
  daysInput,
  defineTool,
  detailInput,
  endDateInput,
  rawDetailInput,
  startDateInput,
} from '../define-tool.js';
import { detailOf, isRangeRequest, limitRecords, rawEnvelope } from './helpers.js';

export const getHrv = defineTool({
  name: 'get_hrv',
  title: 'Heart rate variability (HRV)',
  toolset: 'recovery',
  description: {
    purpose:
      "Garmin overnight HRV: last-night average, 7-day average, Garmin HRV status and Garmin's own baseline range.",
    useWhen: 'you need HRV values for a night (date) or a series of nights (startDate/endDate or days).',
    doNotUseWhen:
      'you want a combined recovery picture (use get_recovery_overview) or a personal baseline comparison (use get_personal_baseline).',
    returns:
      'one night: HRV summary (detailed adds the overnight readings); a range: one row per night with data.',
    units: 'milliseconds (Garmin presents HRV in ms; the API spec does not state the unit).',
    limits: 'ranges up to GARMIN_MAX_HISTORY_DAYS (split into 28-day requests).',
    missingData: 'nights without HRV are omitted; Garmin returns no content when there is no HRV data.',
    related: 'get_recovery_overview, get_personal_baseline, get_sleep',
  },
  input: (config) =>
    z.strictObject({
      date: dateInput,
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 7),
      detail: detailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    if (!isRangeRequest(args)) {
      const date = ctx.date(args.date);
      const period = ctx.period({ date });
      const result = await ctx.call(hrvDaily, { calendarDate: date });
      if (detail === 'raw') return rawEnvelope(ctx, 'get_hrv', period, result.raw);
      const summary = result.data?.hrvSummary ? normalizeHrv(result.data.hrvSummary) : null;
      const data =
        summary === null
          ? null
          : {
              ...summary,
              ...(detail === 'detailed'
                ? { readings: hrvReadings(result.data?.hrvReadings ?? null, n) }
                : {}),
            };
      return ctx.envelope({
        tool: 'get_hrv',
        status: data ? 'ok' : 'no_data',
        period,
        detail,
        data,
        units: HRV_UNITS,
        normalize: n,
        missingMetrics: data ? [] : ['hrv'],
      });
    }
    const range = ctx.range(args, 7);
    const period = ctx.period(range);
    const result = await ctx.call(hrvRange, { fromDate: range.startDate, toDate: range.endDate });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_hrv', period, result.raw);
    const nights = (result.data?.hrvSummaries ?? []).map(normalizeHrv).filter((x): x is HrvDay => x !== null);
    nights.sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(nights, ctx.deps.policy.maxRecords, 'data.nights');
    return ctx.envelope({
      tool: 'get_hrv',
      status: nights.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: {
        nights: limited.items,
        lastNightAvgMs: summarize(
          nights.map((x) => x.lastNightAvgMs),
          1,
        ),
        coverage: coverage(nights.length, diffDays(range.startDate, range.endDate) + 1),
      },
      units: { ...HRV_UNITS, lastNightAvgMs: 'derived statistics over nights with data, milliseconds' },
      normalize: n,
      truncated: limited.truncated,
    });
  },
});

export const getBodyBattery = defineTool({
  name: 'get_body_battery',
  title: 'Body Battery',
  toolset: 'recovery',
  description: {
    purpose:
      "Garmin Body Battery per day: charged and drained points, highest, lowest and latest level; detailed adds Garmin's events and a downsampled level series.",
    useWhen: 'you need Body Battery for specific days.',
    doNotUseWhen:
      'you only need the wake-up value and overnight charge for today (get_morning_briefing or get_daily_summary include them).',
    returns: 'one entry per day with data.',
    units: 'Garmin Body Battery scale 0–100; charged/drained are points.',
    limits: 'default today only; up to GARMIN_MAX_HISTORY_DAYS (split into 31-day requests).',
    related: 'get_daily_summary, get_recovery_overview, get_stress',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 1),
      detail: detailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const range = ctx.range(args, 1);
    const period = ctx.period(range);
    const result = await ctx.call(bodyBatteryDaily, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_body_battery', period, result.raw);
    const days = (result.data ?? [])
      .map((r) => normalizeBodyBattery(r, n))
      .filter((d) => d.charged !== null || d.latest !== null)
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_body_battery',
      status: days.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: { days: limited.items },
      units: BODY_BATTERY_UNITS,
      normalize: n,
      truncated: limited.truncated,
    });
  },
});

export const getStress = defineTool({
  name: 'get_stress',
  title: 'Stress',
  toolset: 'recovery',
  description: {
    purpose: 'Garmin daily stress: overall stress level and time spent at rest, low, medium and high stress.',
    useWhen: 'you need daily stress values for a range of days.',
    doNotUseWhen: 'you want long-term direction (use get_health_trends).',
    returns: 'one row per day with data, plus the mean stress level over the range.',
    units: 'stress level on Garmin 0–100 scale; durations in seconds.',
    limits: 'default 7 days; up to GARMIN_MAX_HISTORY_DAYS (split into 28-day requests).',
    related: 'get_body_battery, get_health_trends, get_recovery_overview',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 7),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const range = ctx.range(args, 7);
    const period = ctx.period(range);
    const result = await ctx.call(stressDaily, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_stress', period, result.raw);
    const days = (result.data ?? []).map(normalizeStress).filter((d): d is StressDay => d !== null);
    days.sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_stress',
      status: days.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: {
        days: limited.items,
        meanStressLevel: summarize(
          days.map((d) => d.overallStressLevel),
          1,
        ).mean,
      },
      units: { ...STRESS_UNITS, meanStressLevel: 'derived mean over days with data' },
      truncated: limited.truncated,
    });
  },
});

export const getDailyHeartRate = defineTool({
  name: 'get_daily_heart_rate',
  title: 'Daily heart rate',
  toolset: 'recovery',
  description: {
    purpose:
      'Garmin all-day heart rate for one date: resting, minimum, maximum and 7-day resting average; detailed adds a downsampled time series.',
    useWhen: 'you need heart rate over a specific day.',
    doNotUseWhen:
      'you need resting heart rate over many days (use get_daily_summary with a range or get_health_trends).',
    returns: 'heart rate summary for the date.',
    units: 'beats per minute.',
    related: 'get_daily_summary, get_health_trends',
  },
  input: (config) => z.strictObject({ date: dateInput, detail: detailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const date = ctx.date(args.date);
    const period = ctx.period({ date });
    const result = await ctx.call(heartRateDaily, { date });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_daily_heart_rate', period, result.raw);
    const data = result.data ? normalizeHeartRate(result.data, n) : null;
    return ctx.envelope({
      tool: 'get_daily_heart_rate',
      status: data ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: HEART_RATE_UNITS,
      normalize: n,
      missingMetrics: data ? [] : ['heart_rate'],
    });
  },
});

export const getSpo2 = defineTool({
  name: 'get_spo2',
  title: 'Pulse Ox (SpO2)',
  toolset: 'recovery',
  description: {
    purpose:
      'Garmin Pulse Ox (SpO2) summary for one date: average, lowest, latest, sleep average and 7-day average.',
    useWhen: 'you need blood oxygen saturation estimates for a day.',
    doNotUseWhen:
      'you need medical-grade oxygen saturation: wrist Pulse Ox is an estimate and not a medical device.',
    returns: 'SpO2 summary for the date.',
    units: 'percent.',
    missingData: 'many devices measure SpO2 only during sleep or when enabled; missing values are null.',
    related: 'get_sleep, get_daily_summary',
  },
  input: (config) => z.strictObject({ date: dateInput, ...rawDetailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const date = ctx.date(args.date);
    const period = ctx.period({ date });
    const result = await ctx.call(spo2Daily, { calendarDate: date });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_spo2', period, result.raw);
    const data = result.data ? normalizeSpo2(result.data) : null;
    return ctx.envelope({
      tool: 'get_spo2',
      status: data ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: SPO2_UNITS,
      missingMetrics: data ? [] : ['spo2'],
    });
  },
});
