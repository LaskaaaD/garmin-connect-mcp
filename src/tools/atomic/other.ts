/**
 * Nutrition, user settings, the opt-in women's health tool and the opt-in file export.
 */
import * as z from 'zod';
import { normalizeNutrition, NUTRITION_UNITS } from '../../domain/nutrition.js';
import { normalizeUserSettings } from '../../domain/profile.js';
import { CYCLE_UNITS, normalizeCycleDay, normalizeCycleSummary } from '../../domain/womens-health.js';
import { activityFile } from '../../garmin/endpoints/activity.js';
import {
  menstrualDay,
  menstrualSummary,
  nutritionDaily,
  userSettings,
} from '../../garmin/endpoints/health.js';
import { activityId } from '../../garmin/endpoints/schema.js';
import { GarminError } from '../../garmin/errors.js';
import { writeActivityFile } from '../../security/export-fs.js';
import { dateInput, defineTool, rawDetailInput } from '../define-tool.js';
import { detailOf, rawEnvelope } from './helpers.js';

export const getNutrition = defineTool({
  name: 'get_nutrition',
  title: 'Nutrition log',
  toolset: 'nutrition',
  description: {
    purpose:
      'Food log totals for one day from Garmin Connect: calories, carbohydrates, protein and fat, goals, and per-meal totals.',
    useWhen: 'the user logs food in Garmin Connect and you need a day’s intake versus goals.',
    doNotUseWhen: 'you need calories burned (use get_daily_summary).',
    returns: 'daily totals, goals and meals. Individual food names are not returned.',
    units: 'kilocalories; grams for macronutrients.',
    missingData: 'logged=false means nothing was logged that day; it does not mean nothing was eaten.',
    related: 'get_daily_summary, get_hydration',
  },
  input: (config) =>
    z.strictObject({
      date: dateInput,
      mealId: z
        .number()
        .int()
        .positive()
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe('Only this meal (id from a previous result).'),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const date = ctx.date(args.date);
    const period = ctx.period({ date });
    const result = await ctx.call(nutritionDaily, {
      date,
      ...(args.mealId !== undefined ? { mealId: args.mealId } : {}),
    });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_nutrition', period, result.raw);
    const data = result.data ? normalizeNutrition(result.data, n) : null;
    return ctx.envelope({
      tool: 'get_nutrition',
      status: data?.logged ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: NUTRITION_UNITS,
      normalize: n,
    });
  },
});

export const getUserSettings = defineTool({
  name: 'get_user_settings',
  title: 'User settings',
  toolset: 'profile',
  description: {
    purpose:
      'Garmin Connect settings needed to interpret data: time zone, measurement system, locale, units and training days.',
    useWhen: 'you need to know the user’s time zone or preferred unit system.',
    doNotUseWhen: 'you need health data.',
    returns: 'settings; the display name only with GARMIN_ALLOW_PROFILE_DETAILS=true.',
    related: 'get_capabilities',
  },
  input: (config) => z.strictObject({ ...rawDetailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const result = await ctx.call(userSettings, {});
    if (detail === 'raw') return rawEnvelope(ctx, 'get_user_settings', undefined, result.raw);
    const data = result.data ? normalizeUserSettings(result.data, n) : null;
    return ctx.envelope({
      tool: 'get_user_settings',
      status: data ? 'ok' : 'no_data',
      detail,
      data,
      units: {},
      normalize: n,
    });
  },
});

export const getMenstrualCycle = defineTool({
  name: 'get_menstrual_cycle',
  title: 'Menstrual cycle (sensitive, opt-in)',
  toolset: 'sensitive_health',
  description: {
    purpose:
      'Menstrual cycle tracking from Garmin Connect: cycle summary for a date, or the day view with logged data.',
    useWhen: 'the user explicitly asks about their cycle tracking data.',
    doNotUseWhen:
      'for any other question. This is special-category health data: do not combine it with other reports or share it without the user’s explicit request.',
    returns:
      'view=summary (default): cycle summary; view=day: day log (counts only for symptoms and moods) and summary.',
    units: 'days.',
    related: 'none (other tools never include this data)',
  },
  input: (config) =>
    z.strictObject({
      date: dateInput,
      view: z.enum(['summary', 'day']).optional(),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const date = ctx.date(args.date);
    const period = ctx.period({ date });
    if (args.view === 'day') {
      const result = await ctx.call(menstrualDay, { calendarDate: date, todayDate: ctx.today });
      if (detail === 'raw') return rawEnvelope(ctx, 'get_menstrual_cycle', period, result.raw);
      const data = result.data ? normalizeCycleDay(result.data, n) : null;
      return ctx.envelope({
        tool: 'get_menstrual_cycle',
        status: data?.summary || data?.log ? 'ok' : 'no_data',
        period,
        detail,
        data,
        units: CYCLE_UNITS,
        normalize: n,
      });
    }
    const result = await ctx.call(menstrualSummary, { calendarDate: date });
    if (detail === 'raw') return rawEnvelope(ctx, 'get_menstrual_cycle', period, result.raw);
    const data = result.data ? normalizeCycleSummary(result.data) : null;
    return ctx.envelope({
      tool: 'get_menstrual_cycle',
      status: data && data.dayInCycle !== null ? 'ok' : 'no_data',
      period,
      detail,
      data,
      units: CYCLE_UNITS,
    });
  },
});

export const exportActivityFile = defineTool({
  name: 'export_activity_file',
  title: 'Export activity file (opt-in)',
  toolset: 'files',
  writesFiles: true,
  description: {
    purpose:
      'Downloads the original activity file (usually a FIT file inside a ZIP) and saves it in GARMIN_EXPORT_DIR.',
    useWhen: 'the user asks to save the original file of an activity locally.',
    doNotUseWhen: 'you only need activity metrics (use get_activity). The file contains GPS tracks.',
    returns:
      'the saved file name (inside GARMIN_EXPORT_DIR; the full path is not returned), size, SHA-256 and format. Existing files are never overwritten; archives are not extracted.',
    limits: 'GARMIN_MAX_FILE_BYTES (default 50 MB).',
    related: 'get_activity',
  },
  input: () => z.strictObject({ activityId: activityId.describe('Garmin activity id (digits).') }),
  run: async (args, ctx) => {
    const dir = ctx.deps.config.exportDir;
    if (dir === null) throw new GarminError('DISABLED_BY_POLICY', 'File export requires GARMIN_EXPORT_DIR.');
    const maxBytes = ctx.deps.config.maxFileBytes;
    const bytes = await ctx.deps.gateway.download(
      activityFile,
      { activityId: args.activityId },
      maxBytes,
      ctx.signal,
    );
    if (bytes === null) {
      return ctx.envelope({
        tool: 'export_activity_file',
        status: 'no_data',
        data: null,
        units: {},
        missingMetrics: ['activity_file'],
      });
    }
    const saved = await (ctx.deps.exporter ?? writeActivityFile)(dir, args.activityId, bytes, maxBytes);
    // The absolute path is not returned: it usually contains the local user name, and the
    // user already knows the export directory they configured.
    return ctx.envelope({
      tool: 'export_activity_file',
      status: 'ok',
      data: {
        fileName: saved.fileName,
        directory: 'GARMIN_EXPORT_DIR',
        bytes: saved.bytes,
        sha256: saved.sha256,
        format: saved.format,
      },
      units: { bytes: 'bytes' },
    });
  },
});
