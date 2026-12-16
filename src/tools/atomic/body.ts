import * as z from 'zod';
import {
  BODY_UNITS,
  normalizeWeight,
  normalizeWeightGoals,
  normalizeWeightRange,
  type WeightEntry,
} from '../../domain/body.js';
import { weightEntries, weightGoals, weightRange } from '../../garmin/endpoints/health.js';
import { daysInput, defineTool, endDateInput, rawDetailInput, startDateInput } from '../define-tool.js';
import { detailOf, limitRecords, rawEnvelope } from './helpers.js';

export const getWeight = defineTool({
  name: 'get_weight',
  title: 'Weight and body composition',
  toolset: 'body',
  description: {
    purpose:
      'Weight and body composition (BMI, body fat, body water, bone and muscle mass) from Garmin Connect.',
    useWhen:
      'you need weigh-ins (view=entries) or Garmin daily weight summaries with the range average (view=summary).',
    doNotUseWhen: 'you need weight goals (use get_weight_goals).',
    returns:
      'entries: every weigh-in; summary: latest weight per day, min/max per day and the average over the range.',
    units: 'kilograms; percent for body fat and water.',
    limits: 'default 30 days; at most 364 days per call.',
    missingData:
      'days without a weigh-in are absent. If a mass value looks like grams it is converted and a warning is added.',
    related: 'get_weight_goals',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(364, 30),
      view: z.enum(['entries', 'summary']).optional().describe('entries (default) or summary.'),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const range = ctx.range(args, 30, 364);
    const period = ctx.period(range);
    if (args.view === 'summary') {
      const result = await ctx.call(weightRange, range);
      if (detail === 'raw') return rawEnvelope(ctx, 'get_weight', period, result.raw);
      const data = result.data ? normalizeWeightRange(result.data, n) : null;
      return ctx.envelope({
        tool: 'get_weight',
        status: data && data.days.length > 0 ? 'ok' : 'no_data',
        period,
        detail,
        data,
        units: BODY_UNITS,
        normalize: n,
      });
    }
    const result = await ctx.call(weightEntries, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_weight', period, result.raw);
    const entries = (result.data ?? [])
      .map((w) => normalizeWeight(w, n))
      .filter((w): w is WeightEntry => w !== null);
    entries.sort((a, b) =>
      (a.measuredAt ?? a.calendarDate ?? '').localeCompare(b.measuredAt ?? b.calendarDate ?? ''),
    );
    const limited = limitRecords(entries, ctx.deps.policy.maxRecords, 'data.entries');
    return ctx.envelope({
      tool: 'get_weight',
      status: entries.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: { entries: limited.items, latest: entries.at(-1) ?? null },
      units: BODY_UNITS,
      normalize: n,
      truncated: limited.truncated,
    });
  },
});

export const getWeightGoals = defineTool({
  name: 'get_weight_goals',
  title: 'Weight goals',
  toolset: 'body',
  description: {
    purpose: 'Effective weight goals and weekly weight goal ranges set in Garmin Connect.',
    useWhen: 'you need the target weight or goal range for a period.',
    doNotUseWhen: 'you need measured weight (use get_weight).',
    returns: 'goals and goal ranges.',
    units: 'kilograms (converted from the grams documented by the API).',
    limits: 'default 30 days; up to GARMIN_MAX_HISTORY_DAYS.',
    related: 'get_weight',
  },
  input: (config) =>
    z.strictObject({
      startDate: startDateInput,
      endDate: endDateInput,
      days: daysInput(366, 30),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const range = ctx.range(args, 30);
    const period = ctx.period(range);
    const result = await ctx.call(weightGoals, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_weight_goals', period, result.raw);
    const data = result.data ? normalizeWeightGoals(result.data) : { goals: [], ranges: [] };
    return ctx.envelope({
      tool: 'get_weight_goals',
      status: data.goals.length + data.ranges.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: { '*Kg': 'kilograms' },
    });
  },
});
