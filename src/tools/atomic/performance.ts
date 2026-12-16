import * as z from 'zod';
import {
  FITNESS_AGE_UNITS,
  HR_ZONE_UNITS,
  normalizeFitnessAge,
  normalizeHrZones,
  normalizeVo2Max,
  VO2_UNITS,
  type Vo2MaxDay,
} from '../../domain/performance.js';
import { fitnessAge, heartRateZones, vo2MaxDaily } from '../../garmin/endpoints/health.js';
import {
  dateInput,
  daysInput,
  defineTool,
  endDateInput,
  rawDetailInput,
  startDateInput,
} from '../define-tool.js';
import { detailOf, limitRecords, rawEnvelope } from './helpers.js';

export const getVo2Max = defineTool({
  name: 'get_vo2_max',
  title: 'VO2 max',
  toolset: 'performance',
  description: {
    purpose: 'Garmin VO2 max estimates per day (generic/running, cycling and rowing).',
    useWhen: 'you need VO2 max values or their recent history.',
    doNotUseWhen: 'you need race predictions or training status (not available in the Personal API).',
    returns: 'one row per day with an estimate.',
    units: 'ml/kg/min (unit not stated in the API spec).',
    limits:
      'default 30 days; up to GARMIN_MAX_HISTORY_DAYS (split into 28-day requests, an unverified limit).',
    related: 'get_fitness_age, get_training_overview',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 30),
      sport: z
        .array(z.string().regex(/^[A-Z_]{2,40}$/))
        .max(10)
        .optional()
        .describe('FIT sport names to filter, for example RUNNING or CYCLING.'),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const range = ctx.range(args, 30);
    const period = ctx.period(range);
    const result = await ctx.call(vo2MaxDaily, { ...range, ...(args.sport ? { sport: args.sport } : {}) });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_vo2_max', period, result.raw);
    const days = (result.data ?? []).map(normalizeVo2Max).filter((d): d is Vo2MaxDay => d !== null);
    days.sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(days, ctx.deps.policy.maxRecords, 'data.days');
    return ctx.envelope({
      tool: 'get_vo2_max',
      status: days.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: { days: limited.items, latest: days.at(-1) ?? null },
      units: VO2_UNITS,
      truncated: limited.truncated,
    });
  },
});

export const getFitnessAge = defineTool({
  name: 'get_fitness_age',
  title: 'Fitness Age',
  toolset: 'performance',
  description: {
    purpose: 'Garmin Fitness Age as of a date, the achievable Fitness Age and the components behind it.',
    useWhen: 'you need the current Fitness Age or what drives it.',
    doNotUseWhen: 'you need VO2 max history (use get_vo2_max).',
    returns: 'Fitness Age with components; chronologicalAge only with GARMIN_ALLOW_PROFILE_DETAILS=true.',
    units: 'years.',
    missingData: 'invalidReason explains why Garmin could not compute a value.',
    related: 'get_vo2_max',
  },
  input: (config) => z.strictObject({ date: dateInput, ...rawDetailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const date = ctx.date(args.date);
    const period = ctx.period({ date });
    const result = await ctx.call(fitnessAge, { calendarDate: date });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_fitness_age', period, result.raw);
    const first = result.data?.[0];
    const data = first ? normalizeFitnessAge(first, n) : null;
    return ctx.envelope({
      tool: 'get_fitness_age',
      status: data && data.fitnessAge !== null ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: FITNESS_AGE_UNITS,
      normalize: n,
    });
  },
});

export const getHeartRateZones = defineTool({
  name: 'get_heart_rate_zones',
  title: 'Heart rate zones',
  toolset: 'performance',
  description: {
    purpose:
      "The user's heart rate zone configuration per sport, with the resting, threshold and maximum heart rate used.",
    useWhen: 'you need to interpret time in zones or plan intensity by heart rate.',
    doNotUseWhen: 'you need the time spent in zones for an activity (use get_activity).',
    returns: 'zone floors per sport.',
    units: 'beats per minute.',
    related: 'get_activity, get_training_overview',
  },
  input: (config) => z.strictObject({ ...rawDetailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const result = await ctx.call(heartRateZones, { generateDefaults: true });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_heart_rate_zones', undefined, result.raw);
    const zones = (result.data ?? []).map(normalizeHrZones);
    return ctx.envelope({
      tool: 'get_heart_rate_zones',
      status: zones.length > 0 ? 'ok' : 'no_data',
      detail,
      data: { zones },
      units: HR_ZONE_UNITS,
    });
  },
});
