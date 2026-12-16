import * as z from 'zod';
import {
  activityRow,
  ACTIVITY_UNITS,
  normalizeActivity,
  normalizeActivityDetail,
  normalizeWorkout,
} from '../../domain/activity.js';
import { code } from '../../domain/values.js';
import {
  activityDetailEndpoint,
  activitySearch,
  activitySearchParams,
  activityTypes,
  activityWorkouts,
} from '../../garmin/endpoints/activity.js';
import { activityId } from '../../garmin/endpoints/schema.js';
import { GarminError } from '../../garmin/errors.js';
import { compareDates } from '../../time/dates.js';
import { defineTool, detailInput, rawDetailInput } from '../define-tool.js';
import { detailOf, rawEnvelope } from './helpers.js';

/** Field names that carry location data (sort keys, required fields). */
const LOCATION_FIELD = /lat|lon|location|geo|place|polyline|gps/i;
/** Field names that carry free text written by the user. */
const FREE_TEXT_FIELD = /description|note|comment/i;

const BBOX_KEYS = {
  upperLatitude: true,
  lowerLatitude: true,
  leftLongitude: true,
  rightLongitude: true,
} as const;

export const searchActivities = defineTool({
  name: 'search_activities',
  title: 'Search activities',
  toolset: 'activities',
  description: {
    purpose:
      'Searches recorded activities (workouts) with Garmin filters: dates, activity type, distance, duration, elevation, power and more. Text search is available only with GARMIN_ALLOW_FREE_TEXT=true, because Garmin also matches it against private descriptions.',
    useWhen: 'you need a list of workouts, for example the last runs or all rides in a month.',
    doNotUseWhen:
      'you want weekly training totals (use get_training_overview) or full details of one activity (use get_activity).',
    returns:
      'activities newest first by default, with pagination (nextStart is null when there are no more results).',
    units: 'durations seconds; distance and elevation meters; speed m/s; power watts; heart rate bpm.',
    limits:
      'limit 1–100 per page (also capped by GARMIN_MAX_RECORDS). Distances are filtered in meters and durations in seconds.',
    missingData:
      'activity names are user text and listed in untrustedTextFields; location is only returned with GARMIN_ALLOW_LOCATION=true.',
    related: 'get_activity, get_training_overview',
  },
  input: (config) => {
    // Filters and sort keys can reveal data that the output hides: location filters and
    // location sort/required fields need GARMIN_ALLOW_LOCATION, and the text search (which
    // Garmin also matches against descriptions) needs GARMIN_ALLOW_FREE_TEXT.
    const hidden = (field: string) =>
      (!config.allowLocation && LOCATION_FIELD.test(field)) ||
      (!config.allowFreeText && FREE_TEXT_FIELD.test(field));
    const withoutBbox = config.allowLocation ? activitySearchParams : activitySearchParams.omit(BBOX_KEYS);
    const base = config.allowFreeText ? withoutBbox : withoutBbox.omit({ search: true });
    return base.extend({
      sortBy: activitySearchParams.shape.sortBy.refine((v) => v === undefined || !hidden(v), {
        error: 'This sort field is not available with the current privacy settings.',
      }),
      requiredField: activitySearchParams.shape.requiredField.refine(
        (v) => v === undefined || !v.some(hidden),
        { error: 'This field is not available with the current privacy settings.' },
      ),
      detail: detailInput(config),
    });
  },
  run: async (args, ctx) => {
    const { detail: detailArg, ...rawParams } = args as typeof args & {
      detail?: 'summary' | 'detailed' | 'raw';
    };
    const detail = detailOf(detailArg);
    const n = ctx.normalize(detail);
    const params = { ...rawParams, limit: Math.min(rawParams.limit, ctx.deps.policy.maxRecords) };
    if (params.startDate && params.endDate && compareDates(params.startDate, params.endDate) > 0) {
      throw new GarminError('VALIDATION_ERROR', 'startDate must be on or before endDate.');
    }
    // Same history limit and future-date check as every other tool.
    if (params.startDate) ctx.range({ startDate: params.startDate, endDate: params.endDate ?? ctx.today }, 1);
    else if (params.endDate) ctx.range({ startDate: params.endDate, endDate: params.endDate }, 1);
    const period =
      params.startDate || params.endDate
        ? ctx.period({
            ...(params.startDate ? { startDate: params.startDate } : {}),
            ...(params.endDate ? { endDate: params.endDate } : {}),
          })
        : undefined;
    const result = await ctx.call(activitySearch, params);
    if (detail === 'raw') return rawEnvelope(ctx, 'search_activities', period, result.raw);
    const activities = (result.data ?? []).map((a, i) =>
      normalizeActivity(a, n, `data.activities[${String(i)}]`),
    );
    return ctx.envelope({
      tool: 'search_activities',
      status: activities.length > 0 ? 'ok' : 'no_data',
      ...(period ? { period } : {}),
      detail,
      data: { activities: detail === 'summary' ? activities.map(activityRow) : activities },
      pagination: {
        start: params.start,
        limit: params.limit,
        returned: activities.length,
        // Garmin's page size decides whether more results exist; items dropped by validation
        // must not end pagination early.
        nextStart:
          upstreamCount(result.raw, activities.length) >= params.limit ? params.start + params.limit : null,
      },
      units: ACTIVITY_UNITS,
      normalize: n,
    });
  },
});

export const getActivity = defineTool({
  name: 'get_activity',
  title: 'Activity details',
  toolset: 'activities',
  description: {
    purpose:
      'Full details of one activity: summary metrics, training effect and load, running dynamics, power, optional splits and the structured workout it followed.',
    useWhen: 'you have an activityId (from search_activities or get_training_overview) and need its details.',
    doNotUseWhen: 'you need many activities (use search_activities).',
    returns: 'the activity; includeSplits adds split summaries; includeWorkouts adds the workout steps.',
    units:
      'durations seconds; distance meters; speed m/s; power watts; heart rate bpm. Some running dynamics have no documented unit.',
    missingData: 'fields the device did not record are omitted.',
    related: 'search_activities, export_activity_file',
  },
  input: (config) =>
    z.strictObject({
      activityId: activityId.describe('Garmin activity id (digits).'),
      includeSplits: z.boolean().optional().describe('Include split summaries (default false).'),
      includeWorkouts: z.boolean().optional().describe('Include the structured workout (default false).'),
      ...rawDetailInput(config),
    }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const n = ctx.normalize(detail);
    const [main, workouts] = await Promise.all([
      ctx.call(activityDetailEndpoint, { activityId: args.activityId }),
      args.includeWorkouts
        ? ctx.call(activityWorkouts, { activityId: args.activityId })
        : Promise.resolve(null),
    ]);
    if (detail === 'raw')
      return rawEnvelope(ctx, 'get_activity', undefined, {
        activity: main.raw,
        workouts: workouts?.raw ?? null,
      });
    if (!main.data) {
      return ctx.envelope({
        tool: 'get_activity',
        status: 'no_data',
        detail,
        data: null,
        units: ACTIVITY_UNITS,
        missingMetrics: ['activity'],
      });
    }
    const activity = normalizeActivityDetail(main.data, n, 'data', args.includeSplits ?? false);
    const data = {
      ...activity,
      ...(workouts
        ? {
            workouts: (workouts.data ?? []).map((w, i) =>
              normalizeWorkout(w, n, `data.workouts[${String(i)}]`),
            ),
          }
        : {}),
    };
    return ctx.envelope({
      tool: 'get_activity',
      status: 'ok',
      detail,
      data,
      units: ACTIVITY_UNITS,
      normalize: n,
    });
  },
});

export const getActivityTypes = defineTool({
  name: 'get_activity_types',
  title: 'Activity types',
  toolset: 'activities',
  description: {
    purpose: 'Reference list of Garmin activity type keys and their parent types.',
    useWhen: 'you need a valid activityType value for search_activities.',
    doNotUseWhen: 'you need user data; this is reference data only.',
    returns: 'type keys with parent keys.',
    related: 'search_activities',
  },
  input: (config) => z.strictObject({ ...rawDetailInput(config) }),
  run: async (args, ctx) => {
    const detail = detailOf(args.detail);
    const result = await ctx.call(activityTypes, {});
    if (detail === 'raw') return rawEnvelope(ctx, 'get_activity_types', undefined, result.raw);
    const types = (result.data ?? [])
      .map((t) => ({ key: code(t.key), parent: code(t.parent) }))
      .filter((t) => t.key !== null)
      .sort((a, b) => (a.key ?? '').localeCompare(b.key ?? ''));
    return ctx.envelope({
      tool: 'get_activity_types',
      status: types.length > 0 ? 'ok' : 'no_data',
      detail,
      data: { types },
      units: {},
    });
  },
});

/** Number of items Garmin returned, before invalid items were dropped. */
export function upstreamCount(raw: unknown, fallback: number): number {
  return Array.isArray(raw) ? raw.length : fallback;
}
