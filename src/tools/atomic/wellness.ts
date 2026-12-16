import * as z from 'zod';
import { coverage } from '../../analytics/compare.js';
import { sum } from '../../analytics/stats.js';
import {
  normalizeHydration,
  normalizeSteps,
  normalizeSummaryV1,
  normalizeSummaryV2,
  normalizeWellnessActivity,
  SUMMARY_UNITS,
  WELLNESS_ACTIVITY_UNITS,
  type DailySummaryRow,
} from '../../domain/wellness.js';
import { wellnessActivities } from '../../garmin/endpoints/activity.js';
import { hydrationDaily, stepsDaily, summaryDaily, summaryRange } from '../../garmin/endpoints/health.js';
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

export const getDailySummary = defineTool({
  name: 'get_daily_summary',
  title: 'Daily summary',
  toolset: 'wellness',
  description: {
    purpose:
      'Garmin daily summary: steps, distance, calories, intensity minutes, resting heart rate, stress, Body Battery (including at wake and charged during sleep), SpO2, respiration, hydration and last device sync time.',
    useWhen: 'you need the all-day picture for one date, or day-by-day totals for a range.',
    doNotUseWhen:
      'you want a ready briefing with sleep and HRV (use get_morning_briefing or get_daily_briefing).',
    returns: 'one date: full summary with lastSyncAt; a range: one compact row per day with data.',
    units:
      'distance meters; energy kilocalories; heart rate bpm; stress and Body Battery on Garmin 0–100 scales.',
    limits:
      'ranges up to GARMIN_MAX_HISTORY_DAYS (split into 365-day requests). Today is incomplete until the day ends.',
    related: 'get_daily_briefing, get_steps, get_body_battery, get_health_trends',
  },
  input: (config) =>
    z.strictObject({
      date: dateInput,
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 7),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    if (!isRangeRequest(args)) {
      const date = ctx.date(args.date);
      const period = ctx.period({ date });
      const result = await ctx.call(summaryDaily, { calendarDate: date });
      if (detail === 'raw') return rawEnvelope(ctx, 'get_daily_summary', period, result.raw);
      const data = result.data ? normalizeSummaryV1(result.data, n) : null;
      return ctx.envelope({
        tool: 'get_daily_summary',
        status: data ? 'ok' : 'no_data',
        period,
        detail,
        data,
        units: SUMMARY_UNITS,
        normalize: n,
        missingMetrics: data ? [] : ['daily_summary'],
        extraFreshness: { lastDeviceSyncAt: data?.lastSyncAt ?? null },
      });
    }
    const range = ctx.range(args, 7);
    const period = ctx.period(range);
    const result = await ctx.call(summaryRange, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_daily_summary', period, result.raw);
    const days = (result.data?.data ?? [])
      .map(normalizeSummaryV2)
      .filter((d): d is DailySummaryRow => d !== null);
    days.sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_daily_summary',
      status: days.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: {
        days: limited.items,
        coverage: coverage(days.length, diffDays(range.startDate, range.endDate) + 1),
      },
      units: SUMMARY_UNITS,
      truncated: limited.truncated,
    });
  },
});

export const getSteps = defineTool({
  name: 'get_steps',
  title: 'Steps',
  toolset: 'wellness',
  description: {
    purpose: 'Garmin daily step totals, step goal and distance for a range of days.',
    useWhen: 'you need step counts per day.',
    doNotUseWhen: 'you need other daily totals too (use get_daily_summary with a range).',
    returns: 'one row per day plus the total over the range.',
    units: 'steps; distance in meters.',
    limits: 'default 7 days; up to GARMIN_MAX_HISTORY_DAYS (split into 28-day requests).',
    related: 'get_daily_summary, get_health_trends',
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
    const result = await ctx.call(stepsDaily, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_steps', period, result.raw);
    const days = (result.data ?? [])
      .map(normalizeSteps)
      .sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const withData = days.filter((d) => d.steps !== null);
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_steps',
      status: withData.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: { days: limited.items, totalSteps: sum(days.map((d) => d.steps)) },
      units: { steps: 'steps', distanceMeters: 'meters', totalSteps: 'derived sum over days with data' },
      truncated: limited.truncated,
    });
  },
});

export const getHydration = defineTool({
  name: 'get_hydration',
  title: 'Hydration',
  toolset: 'wellness',
  description: {
    purpose: 'Logged fluid intake and hydration goal per day.',
    useWhen: 'you need hydration logs for a range of days.',
    doNotUseWhen: 'the user does not log hydration in Garmin Connect (values will be empty).',
    returns: 'one row per day.',
    units: 'milliliters.',
    limits: 'default 7 days; up to GARMIN_MAX_HISTORY_DAYS (split into 31-day requests).',
    missingData: 'days without logged intake have intakeMl null; this does not mean the user drank nothing.',
    related: 'get_daily_summary, get_nutrition',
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
    const result = await ctx.call(hydrationDaily, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_hydration', period, result.raw);
    const days = (result.data ?? [])
      .map(normalizeHydration)
      .sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_hydration',
      status: days.some((d) => d.intakeMl !== null) ? 'ok' : 'no_data',
      period,
      detail,
      data: { days: limited.items },
      units: { '*Ml': 'milliliters' },
      truncated: limited.truncated,
    });
  },
});

export const getWellnessActivities = defineTool({
  name: 'get_wellness_activities',
  title: 'Wellness activities',
  toolset: 'wellness',
  description: {
    purpose:
      'Garmin wellness activity summaries (for example health monitoring sessions) with min/max/avg of heart rate, stress, respiration, SpO2 and HRV.',
    useWhen: 'you need recorded health monitoring sessions for a range of days.',
    doNotUseWhen: 'you are looking for workouts (use search_activities).',
    returns: 'list of sessions.',
    units:
      'heart rate bpm; stress 0–100; respiration breaths/min; SpO2 percent; HRV ms (unit not stated in the spec).',
    limits:
      'default 7 days; up to GARMIN_MAX_HISTORY_DAYS (split into 28-day requests, an unverified limit).',
    related: 'search_activities, get_hrv',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 7),
      detail: detailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const range = ctx.range(args, 7);
    const period = ctx.period(range);
    const result = await ctx.call(wellnessActivities, {
      fromDate: range.startDate,
      untilDate: range.endDate,
    });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_wellness_activities', period, result.raw);
    const items = (result.data ?? [])
      .map((a, i) => normalizeWellnessActivity(a, n, `data.sessions[${String(i)}]`))
      .sort((a, b) =>
        `${a.calendarDate ?? ''}${a.startLocal ?? ''}`.localeCompare(
          `${b.calendarDate ?? ''}${b.startLocal ?? ''}`,
        ),
      );
    const limited = limitRecords(items, ctx.deps.policy.maxRecords, 'data.sessions');
    return ctx.envelope({
      tool: 'get_wellness_activities',
      status: items.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: { sessions: limited.items },
      units: WELLNESS_ACTIVITY_UNITS,
      normalize: n,
      truncated: limited.truncated,
    });
  },
});
