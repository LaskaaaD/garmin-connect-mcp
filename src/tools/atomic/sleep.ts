import * as z from 'zod';
import { summarize } from '../../analytics/stats.js';
import { coverage } from '../../analytics/compare.js';
import { hasSleep, normalizeSleep, sleepRow, SLEEP_UNITS, type SleepDay } from '../../domain/sleep.js';
import { sleepDaily, sleepRange } from '../../garmin/endpoints/health.js';
import { diffDays } from '../../time/dates.js';
import {
  dateInput,
  daysInput,
  defineTool,
  detailInput,
  endDateInput,
  startDateInput,
} from '../define-tool.js';
import { detailOf, isRangeRequest, limitRecords, rawEnvelope } from './helpers.js';

export const getSleep = defineTool({
  name: 'get_sleep',
  title: 'Sleep',
  toolset: 'sleep',
  description: {
    purpose:
      'Garmin sleep data: duration, stages, sleep score, timing, Garmin sleep need (unit not documented), and overnight SpO2, respiration and stress averages.',
    useWhen: 'you need sleep for one night (date) or a list of nights (startDate/endDate or days).',
    doNotUseWhen:
      'you want a ready morning overview (use get_morning_briefing) or sleep patterns and regularity (use get_sleep_analysis).',
    returns:
      'one night: a SleepDay; a range: one compact row per night with measured sleep plus averages. Garmin assigns a night to the date you woke up.',
    units:
      'durations in seconds; *Local times are local wall clock without offset; sleepNeed unit is not documented by the API.',
    limits: 'ranges up to GARMIN_MAX_HISTORY_DAYS (split into 31-day requests).',
    related: 'get_sleep_analysis, get_morning_briefing, get_hrv',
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
      const result = await ctx.call(sleepDaily, { date });
      if (detail === 'raw') return rawEnvelope(ctx, 'get_sleep', period, result.raw);
      const night = result.data && hasSleep(result.data) ? normalizeSleep(result.data, n, 'data') : null;
      return ctx.envelope({
        tool: 'get_sleep',
        status: night ? 'ok' : 'no_data',
        period,
        detail,
        data: night,
        units: SLEEP_UNITS,
        normalize: n,
        missingMetrics: night ? [] : ['sleep'],
      });
    }
    const range = ctx.range(args, 7);
    const period = ctx.period(range);
    const result = await ctx.call(sleepRange, range);
    if (detail === 'raw') return rawEnvelope(ctx, 'get_sleep', period, result.raw);
    const nights = (result.data ?? [])
      .filter(hasSleep)
      .map((d, i) => normalizeSleep(d, n, `data.nights[${String(i)}]`))
      .filter((d): d is SleepDay => d !== null)
      .sort((a, b) => (a.calendarDate ?? '').localeCompare(b.calendarDate ?? ''));
    const limited = limitRecords(nights, ctx.deps.policy.maxRecords, 'data.nights');
    const expected = diffDays(range.startDate, range.endDate) + 1;
    return ctx.envelope({
      tool: 'get_sleep',
      status: nights.length > 0 ? 'ok' : 'no_data',
      period,
      detail,
      data: {
        nights: detail === 'summary' ? limited.items.map(sleepRow) : limited.items,
        averages: {
          durationSeconds: summarize(
            nights.map((x) => x.durationSeconds),
            0,
          ).mean,
          sleepScore: summarize(
            nights.map((x) => x.sleepScore),
            1,
          ).mean,
          deepSleepSeconds: summarize(
            nights.map((x) => x.deepSleepSeconds),
            0,
          ).mean,
          remSleepSeconds: summarize(
            nights.map((x) => x.remSleepSeconds),
            0,
          ).mean,
        },
        coverage: coverage(nights.length, expected),
      },
      units: { ...SLEEP_UNITS, averages: 'mean over nights with data (derived)' },
      normalize: n,
      truncated: limited.truncated,
    });
  },
});
