import * as z from 'zod';
import { activityId, arr, connectDate, isoDate, num, str, topArray } from './schema.js';
import { activityDetail, activityWorkout, summarizedActivity } from './shapes.js';
import { defineEndpoint, JSON_RESPONSE, VERIFIED_AT } from './types.js';

const typeKey = z
  .string()
  .regex(/^[a-z0-9_]{1,64}$/, 'Use an activity type key such as running or road_cycling.');
const fieldName = z.string().regex(/^[A-Za-z0-9_]{1,64}$/);
const nonNegInt = z.number().int().min(0).max(10_000_000_000);

export const activityTypes = defineEndpoint({
  id: 'activity.types',
  method: 'GET',
  path: '/activity-service/activity/activityTypes/simple',
  tag: 'Activity',
  summary: 'All activity types supported by Garmin, in a simplified format (key and parent key).',
  params: z.strictObject({}),
  toRequest: () => ({ pathParams: {}, query: {} }),
  response: JSON_RESPONSE,
  schema: topArray(z.object({ key: str, parent: str })),
  sensitivity: ['reference'],
  cacheClass: 'reference',
  toolset: 'activities',
  tools: ['get_activity_types'],
  spec: {
    method: 'GET',
    path: '/activity-service/activity/activityTypes/simple',
    params: [],
    response: 'SimpleActivityTypeDTO[]',
  },
  notes: ['Sorted alphabetically by parent key, then activity type key.'],
  verifiedAt: VERIFIED_AT,
});

export const activityDetailEndpoint = defineEndpoint({
  id: 'activity.detail',
  method: 'GET',
  path: '/activity-service/activity/{activityId}',
  tag: 'Activity',
  summary: 'Activity summary, metadata, measurements and split summaries for one activity.',
  params: z.strictObject({ activityId }),
  toRequest: (p) => ({ pathParams: { activityId: p.activityId }, query: {} }),
  response: JSON_RESPONSE,
  schema: activityDetail,
  sensitivity: ['health', 'personal', 'location'],
  cacheClass: 'daily',
  toolset: 'activities',
  tools: ['get_activity'],
  spec: {
    method: 'GET',
    path: '/activity-service/activity/{activityId}',
    params: ['activityId'],
    response: 'ActivitySummaryDTO',
  },
  notes: [
    'Units per spec: distance m, durations s, speed m/s, elevation m, heart rate bpm, power W, temperature °C, stride length cm, ground contact time ms.',
    'Contains start/end coordinates, location name, user description and images: filtered by the privacy policy.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const activityWorkouts = defineEndpoint({
  id: 'activity.workouts',
  method: 'GET',
  path: '/activity-service/activity/{activityId}/workouts',
  tag: 'Activity',
  summary: 'Structured workouts performed during an activity (empty array when none).',
  params: z.strictObject({ activityId }),
  toRequest: (p) => ({ pathParams: { activityId: p.activityId }, query: {} }),
  response: JSON_RESPONSE,
  schema: topArray(activityWorkout),
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'activities',
  tools: ['get_activity'],
  spec: {
    method: 'GET',
    path: '/activity-service/activity/{activityId}/workouts',
    params: ['activityId'],
    response: 'ActivityWorkoutDTO[]',
  },
  notes: [
    'Step durations: seconds for TIME, meters for DISTANCE. Exercise weight in kilograms when available.',
    'Step notes are user free text.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const activitySearchParams = z.strictObject({
  start: z
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(0)
    .describe('Index of the first result (pagination; use pagination.nextStart).'),
  limit: z.number().int().min(1).max(100).default(20).describe('Results per page, 1–100 (default 20).'),
  startDate: isoDate.optional().describe('Earliest activity start date (local), YYYY-MM-DD.'),
  endDate: isoDate.optional().describe('Latest activity start date (local), YYYY-MM-DD.'),
  activityType: typeKey
    .optional()
    .describe('Parent activity type key, for example running or cycling (see get_activity_types).'),
  activitySubType: typeKey.optional().describe('Garmin activity subtype key, for example trail_running.'),
  excludedActivitySubType: z.array(typeKey).max(20).optional().describe('Subtype keys to leave out.'),
  eventType: z
    .string()
    .regex(/^[A-Za-z_]{1,40}$/)
    .optional()
    .describe('Garmin event type key, for example race or training.'),
  search: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('Text to find in activity names (Garmin also matches descriptions).'),
  sortBy: z
    .string()
    .regex(/^[A-Za-z]{1,40}$/)
    .optional()
    .describe('Activity field to sort by, for example name, distance or duration (default startLocal).'),
  sortOrder: z.enum(['asc', 'desc']).optional().describe('asc or desc (default: newest first).'),
  favorite: z
    .union([z.literal(-1), z.literal(0), z.literal(1)])
    .optional()
    .describe('1 only favorites, 0 only non-favorites, -1 all.'),
  excludeChildren: z
    .boolean()
    .optional()
    .describe('Leave out the legs of multisport activities (Garmin default true).'),
  minDistance: nonNegInt.optional().describe('Minimum distance in meters.'),
  maxDistance: nonNegInt.optional().describe('Maximum distance in meters.'),
  minDuration: nonNegInt.optional().describe('Minimum timer duration in seconds.'),
  maxDuration: nonNegInt.optional().describe('Maximum timer duration in seconds.'),
  minElapsedDuration: nonNegInt.optional().describe('Minimum elapsed duration in seconds.'),
  maxElapsedDuration: nonNegInt.optional().describe('Maximum elapsed duration in seconds.'),
  minElevation: nonNegInt.optional().describe('Minimum elevation gain in meters.'),
  maxElevation: nonNegInt.optional().describe('Maximum elevation gain in meters.'),
  minAvgPower: nonNegInt.optional().describe('Minimum average power in watts.'),
  lowerMaxDepth: nonNegInt.optional().describe('Dives: lower bound of the maximum depth, in centimeters.'),
  upperMaxDepth: nonNegInt.optional().describe('Dives: upper bound of the maximum depth, in centimeters.'),
  minBottomTime: nonNegInt.optional().describe('Dives: minimum bottom time in seconds.'),
  maxBottomTime: nonNegInt.optional().describe('Dives: maximum bottom time in seconds.'),
  decoDive: z.boolean().optional().describe('Dives: true for decompression dives only.'),
  requiredField: z
    .array(fieldName)
    .max(20)
    .optional()
    .describe('Only activities where all these fields have a value, for example averageHR.'),
  upperLatitude: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe('Bounding box north edge (needs GARMIN_ALLOW_LOCATION).'),
  lowerLatitude: z.number().min(-90).max(90).optional().describe('Bounding box south edge.'),
  leftLongitude: z.number().min(-180).max(180).optional().describe('Bounding box west edge.'),
  rightLongitude: z.number().min(-180).max(180).optional().describe('Bounding box east edge.'),
});

export const activitySearch = defineEndpoint({
  id: 'activity.search',
  method: 'GET',
  path: '/activitylist-service/activities/search/activities',
  tag: 'Activity',
  summary: 'Searches activities with filters and returns paginated activity summaries.',
  params: activitySearchParams,
  toRequest: (p) => ({ pathParams: {}, query: { ...p } }),
  response: JSON_RESPONSE,
  schema: topArray(summarizedActivity),
  sensitivity: ['health', 'personal', 'location'],
  cacheClass: 'daily',
  toolset: 'activities',
  tools: ['search_activities', 'get_morning_briefing', 'get_daily_briefing', 'get_training_overview'],
  spec: {
    method: 'GET',
    path: '/activitylist-service/activities/search/activities',
    params: [
      'start',
      'limit',
      'favorite',
      'sortOrder',
      'excludeChildren',
      'sortBy',
      'search',
      'activityType',
      'activitySubType',
      'eventType',
      'minDistance',
      'maxDistance',
      'minDuration',
      'maxDuration',
      'minElevation',
      'maxElevation',
      'startDate',
      'endDate',
      'upperLatitude',
      'rightLongitude',
      'lowerLatitude',
      'leftLongitude',
      'lowerMaxDepth',
      'upperMaxDepth',
      'decoDive',
      'minElapsedDuration',
      'maxElapsedDuration',
      'minBottomTime',
      'maxBottomTime',
      'minAvgPower',
      'excludedActivitySubType',
      'requiredField',
    ],
    response: 'SummarizedActivityDTO[]',
  },
  notes: [
    'Pagination: start (zero-based offset, default 0), limit (Garmin default 99; this server caps at 100 and defaults to 20).',
    'Distances m, durations s, elevation m, power W, dive depth cm. Dates filter on local start time.',
    'Results contain owner names, profile image URLs, likes, start/end coordinates and descriptions: filtered by the privacy policy.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const activityFile = defineEndpoint({
  id: 'activity.file',
  method: 'GET',
  path: '/download-service/files/activity/{activityId}',
  tag: 'Activity',
  summary: 'Original activity file (ZIP archive, usually containing a FIT file).',
  params: z.strictObject({ activityId }),
  toRequest: (p) => ({ pathParams: { activityId: p.activityId }, query: {} }),
  response: {
    kind: 'binary',
    accept: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
    maxBytes: 50 * 1024 * 1024,
    noContentMeansNoData: true,
  },
  schema: z.instanceof(Uint8Array),
  sensitivity: ['health', 'personal', 'location'],
  cacheClass: 'none',
  toolset: 'files',
  tools: ['export_activity_file'],
  spec: {
    method: 'GET',
    path: '/download-service/files/activity/{activityId}',
    params: ['activityId'],
    response: 'application/x-zip-compressed',
  },
  notes: [
    'Binary. Usually contains full GPS tracks. Disabled unless GARMIN_EXPORT_DIR is set; never sent into the model context.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const wellnessActivities = defineEndpoint({
  id: 'wellness.activities',
  method: 'GET',
  path: '/wellnessactivity-service/activity/summary/range/{fromDate}/{untilDate}',
  tag: 'Activity',
  summary:
    'Wellness activity summaries (for example health monitoring sessions) for an inclusive date range.',
  params: z.strictObject({ fromDate: isoDate, untilDate: isoDate }),
  toRequest: (p) => ({ pathParams: { fromDate: p.fromDate, untilDate: p.untilDate }, query: {} }),
  range: { startKey: 'fromDate', endKey: 'untilDate', maxDays: 28, source: 'unverified' },
  response: JSON_RESPONSE,
  schema: topArray(
    z.object({
      activityName: str,
      notes: str,
      wellnessActivityType: str,
      calendarDate: connectDate,
      startTimestampLocal: connectDate,
      endTimestampLocal: connectDate,
      startTimestampGMT: connectDate,
      endTimestampGMT: connectDate,
      summaryTypeDataList: arr(z.object({ summaryType: str, minValue: num, maxValue: num, avgValue: num })),
      timeInZoneList: arr(z.object({ zoneNumber: num, millisInZone: num, zoneLowBoundary: num })),
    }),
  ),
  merge: (parts) => parts.flat(),
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'wellness',
  tools: ['get_wellness_activities'],
  spec: {
    method: 'GET',
    path: '/wellnessactivity-service/activity/summary/range/{fromDate}/{untilDate}',
    params: ['fromDate', 'untilDate'],
    response: 'WellnessActivitySummaryDTO[]',
  },
  notes: [
    'Range limit is not documented; this server requests at most 28 days per call (unverified).',
    'wellnessActivityType is UNKNOWN or HEALTH_MONITORING. Summary types: HEART_RATE, WRIST_HEART_RATE, STRESS, RESPIRATION, SPO2, RMSSD_HRV, SDRR_HRV.',
    'Time in zone is reported in milliseconds.',
  ],
  verifiedAt: VERIFIED_AT,
});
