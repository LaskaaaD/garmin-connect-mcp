import * as z from 'zod';
import {
  arr,
  bool,
  connectDate,
  isoDate,
  num,
  obj,
  record,
  rows,
  str,
  topArray,
  topArrayOrObject,
} from './schema.js';
import { bodyBatteryReport, dailySleep, dateWeight, hrvSummary, summaryV1, summaryV2 } from './shapes.js';
import { defineEndpoint, JSON_RESPONSE, VERIFIED_AT } from './types.js';

const dateParam = z.strictObject({ date: isoDate });
const rangeParam = z.strictObject({ startDate: isoDate, endDate: isoDate });
const RANGE = { startKey: 'startDate', endKey: 'endDate' } as const;

function dedupeByDate<T>(items: T[], key: (item: T) => string | null): T[] {
  const seen = new Map<string, T>();
  const undated: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (k === null) undated.push(item);
    else seen.set(k, item);
  }
  return [...seen.values(), ...undated];
}

// ---------------------------------------------------------------------------------------
// Sleep
// ---------------------------------------------------------------------------------------

export const sleepDaily = defineEndpoint({
  id: 'sleep.daily',
  method: 'GET',
  path: '/sleep-service/sleep/dailySleep',
  tag: 'Health',
  summary: 'Daily sleep data for one calendar date (the date of waking up).',
  params: dateParam,
  toRequest: (p) => ({ pathParams: {}, query: { date: p.date } }),
  response: JSON_RESPONSE,
  schema: dailySleep,
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'sleep',
  tools: ['get_sleep', 'get_morning_briefing', 'get_daily_briefing'],
  spec: {
    method: 'GET',
    path: '/sleep-service/sleep/dailySleep',
    params: ['date'],
    response: 'DailySleepDTO',
  },
  notes: [
    'Durations in seconds. sleepTimeSeconds excludes naps. Sleep scores are 0–100 with qualifiers EXCELLENT, GOOD, FAIR, POOR, INVALID.',
    'GMT timestamps are documented as UTC milliseconds; local timestamps as local-offset milliseconds.',
    'sleepNeed baseline/actual units are not stated in the spec (unverified).',
    'userNote is user free text.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const sleepRange = defineEndpoint({
  id: 'sleep.range',
  method: 'GET',
  path: '/sleep-service/sleep/dailySleepSummariesByDate',
  tag: 'Health',
  summary: 'Daily sleep summaries for a date range (maximum 31 days per request).',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: {}, query: { startDate: p.startDate, endDate: p.endDate } }),
  range: { ...RANGE, maxDays: 31, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(dailySleep),
  merge: (parts) => dedupeByDate(parts.flat(), (s) => s.calendarDate),
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'sleep',
  tools: [
    'get_sleep',
    'get_sleep_analysis',
    'get_morning_briefing',
    'get_recovery_overview',
    'get_personal_baseline',
    'get_health_trends',
    'compare_periods',
    'get_data_availability',
    'get_training_overview',
  ],
  spec: {
    method: 'GET',
    path: '/sleep-service/sleep/dailySleepSummariesByDate',
    params: ['startDate', 'endDate'],
    response: 'DailySleepDTO[]',
  },
  notes: ['Maximum range 31 days (spec).'],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// HRV, Body Battery, stress, heart rate, SpO2
// ---------------------------------------------------------------------------------------

export const hrvDaily = defineEndpoint({
  id: 'hrv.daily',
  method: 'GET',
  path: '/hrv-service/hrv/{calendarDate}',
  tag: 'Health',
  summary: 'HRV summary and overnight readings for one date. HTTP 204 means no data.',
  params: z.strictObject({ calendarDate: isoDate }),
  toRequest: (p) => ({ pathParams: { calendarDate: p.calendarDate }, query: {} }),
  response: JSON_RESPONSE,
  schema: z.object({
    hrvSummary: obj(hrvSummary.shape),
    hrvReadings: arr(z.object({ hrvValue: num, readingTimeLocal: str, readingTimeGMT: str })),
    sleepStartTimestampLocal: str,
    sleepEndTimestampLocal: str,
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: ['get_hrv', 'get_morning_briefing', 'get_daily_briefing', 'get_recovery_overview'],
  spec: {
    method: 'GET',
    path: '/hrv-service/hrv/{calendarDate}',
    params: ['calendarDate'],
    response: 'HrvChartDTO',
  },
  notes: [
    'HRV values are reported by Garmin without an explicit unit in the spec; Garmin presents HRV in milliseconds.',
    'Status values: NONE, POOR, LOW, UNBALANCED, BALANCED, INVALID. Timestamps are ISO 8601 without offset.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const hrvRange = defineEndpoint({
  id: 'hrv.range',
  method: 'GET',
  path: '/hrv-service/hrv/daily/{fromDate}/{toDate}',
  tag: 'Health',
  summary: 'Daily HRV summaries for a date range. HTTP 204 means no data.',
  params: z.strictObject({ fromDate: isoDate, toDate: isoDate }),
  toRequest: (p) => ({ pathParams: { fromDate: p.fromDate, toDate: p.toDate }, query: {} }),
  range: { startKey: 'fromDate', endKey: 'toDate', maxDays: 28, source: 'unverified' },
  response: JSON_RESPONSE,
  schema: z.object({ hrvSummaries: arr(hrvSummary) }),
  merge: (parts) => ({
    hrvSummaries: dedupeByDate(
      parts.flatMap((p) => p.hrvSummaries ?? []),
      (s) => s.calendarDate,
    ),
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: [
    'get_hrv',
    'get_morning_briefing',
    'get_recovery_overview',
    'get_personal_baseline',
    'get_health_trends',
    'compare_periods',
    'get_data_availability',
    'get_training_overview',
  ],
  spec: {
    method: 'GET',
    path: '/hrv-service/hrv/daily/{fromDate}/{toDate}',
    params: ['fromDate', 'toDate'],
    response: 'HrvDailySummaryDTO',
  },
  notes: ['Range limit is not documented; this server requests at most 28 days per call (unverified).'],
  verifiedAt: VERIFIED_AT,
});

export const bodyBatteryDaily = defineEndpoint({
  id: 'bodyBattery.daily',
  method: 'GET',
  path: '/wellness-service/wellness/bodyBattery/reports/daily',
  tag: 'Health',
  summary: 'Daily Body Battery reports for a date range (maximum 31 days).',
  params: z.strictObject({
    startDate: isoDate,
    endDate: isoDate,
    chunks: z.number().int().min(1).max(96).optional(),
  }),
  toRequest: (p) => ({
    pathParams: {},
    query: { startDate: p.startDate, endDate: p.endDate, chunks: p.chunks },
  }),
  range: { ...RANGE, maxDays: 31, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(bodyBatteryReport),
  merge: (parts) => dedupeByDate(parts.flat(), (r) => r.date),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: ['get_body_battery', 'get_recovery_overview'],
  spec: {
    method: 'GET',
    path: '/wellness-service/wellness/bodyBattery/reports/daily',
    params: ['startDate', 'endDate', 'chunks'],
    response: 'BodyBatteryDailyReportDTO[]',
  },
  notes: [
    'Body Battery is Garmin’s 0–100 scale. chunks divides each day into intervals with min/max readings.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const stressDaily = defineEndpoint({
  id: 'stress.daily',
  method: 'GET',
  path: '/usersummary-service/stats/stress/daily/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'Daily stress statistics for a date range (maximum 28 days).',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: { startDate: p.startDate, endDate: p.endDate }, query: {} }),
  range: { ...RANGE, maxDays: 28, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(z.object({ calendarDate: str, values: record(z.number()) })),
  merge: (parts) => dedupeByDate(parts.flat(), (d) => d.calendarDate),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: ['get_stress'],
  spec: {
    method: 'GET',
    path: '/usersummary-service/stats/stress/daily/{startDate}/{endDate}',
    params: ['startDate', 'endDate'],
    response: 'MultiValueWellnessChartItemDTO[]',
  },
  notes: [
    'values maps overallStressLevel, highStressDuration, mediumStressDuration, lowStressDuration, restStressDuration; durations in seconds.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const heartRateDaily = defineEndpoint({
  id: 'heartRate.daily',
  method: 'GET',
  path: '/wellness-service/wellness/dailyHeartRate',
  tag: 'Health',
  summary: 'Daily heart rate data (summary and time series) for one date.',
  params: dateParam,
  toRequest: (p) => ({ pathParams: {}, query: { date: p.date } }),
  response: JSON_RESPONSE,
  schema: z.object({
    calendarDate: connectDate,
    maxHeartRate: num,
    minHeartRate: num,
    restingHeartRate: num,
    lastSevenDaysAvgRestingHeartRate: num,
    heartRateValueDescriptors: arr(z.object({ index: num, key: str })),
    heartRateValues: rows,
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: ['get_daily_heart_rate'],
  spec: {
    method: 'GET',
    path: '/wellness-service/wellness/dailyHeartRate',
    params: ['date'],
    response: 'DailyHeartRateDTO',
  },
  notes: [
    'Heart rate in beats per minute. The time series is column-oriented (descriptors: timestamp, heartrate).',
  ],
  verifiedAt: VERIFIED_AT,
});

export const spo2Daily = defineEndpoint({
  id: 'spo2.daily',
  method: 'GET',
  path: '/wellness-service/wellness/daily/spo2acclimation/{calendarDate}',
  tag: 'Health',
  summary: 'Daily SpO2 (pulse ox) readings and acclimation data for one date.',
  params: z.strictObject({ calendarDate: isoDate }),
  toRequest: (p) => ({ pathParams: { calendarDate: p.calendarDate }, query: {} }),
  response: JSON_RESPONSE,
  schema: z.object({
    calendarDate: str,
    averageSpO2: num,
    lowestSpO2: num,
    lastSevenDaysAvgSpO2: num,
    latestSpO2: num,
    latestSpO2TimestampLocal: str,
    avgSleepSpO2: num,
  }),
  sensitivity: ['health', 'location'],
  cacheClass: 'daily',
  toolset: 'recovery',
  tools: ['get_spo2'],
  spec: {
    method: 'GET',
    path: '/wellness-service/wellness/daily/spo2acclimation/{calendarDate}',
    params: ['calendarDate'],
    response: 'DailySpO2AndAcclimationDTO',
  },
  notes: [
    'SpO2 values are percentages. Acclimation (monitoring environment altitude) data is not exposed by this server.',
  ],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// Daily summaries, steps, hydration
// ---------------------------------------------------------------------------------------

export const summaryDaily = defineEndpoint({
  id: 'summary.daily',
  method: 'GET',
  path: '/usersummary-service/usersummary/daily',
  tag: 'Health',
  summary:
    'User daily summary for one date (steps, calories, stress, Body Battery, heart rate, SpO2, respiration, hydration).',
  params: z.strictObject({ calendarDate: isoDate }),
  toRequest: (p) => ({ pathParams: {}, query: { calendarDate: p.calendarDate } }),
  response: JSON_RESPONSE,
  schema: summaryV1,
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'wellness',
  tools: ['get_daily_summary', 'get_morning_briefing', 'get_daily_briefing'],
  spec: {
    method: 'GET',
    path: '/usersummary-service/usersummary/daily',
    params: ['calendarDate'],
    response: 'UserDailySummaryDto',
  },
  notes: [
    'Calories in kcal, distance m, durations s, hydration ml, SpO2 %.',
    'bodyBatteryDuringSleep is Garmin’s “Body Battery charged value during sleep”.',
    'Not wrapped by the official Python client.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const summaryRange = defineEndpoint({
  id: 'summary.range',
  method: 'GET',
  path: '/usersummary-service/v2/dailysummaries',
  tag: 'Health',
  summary: 'User daily summaries (grouped v2 format) for a date range of up to one year.',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: {}, query: { startDate: p.startDate, endDate: p.endDate } }),
  range: { ...RANGE, maxDays: 365, source: 'spec' },
  response: JSON_RESPONSE,
  schema: z.object({ data: arr(summaryV2) }),
  merge: (parts) => ({
    data: dedupeByDate(
      parts.flatMap((p) => p.data ?? []),
      (d) => d.calendarDate,
    ),
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'wellness',
  tools: [
    'get_daily_summary',
    'get_morning_briefing',
    'get_recovery_overview',
    'get_training_overview',
    'get_personal_baseline',
    'get_health_trends',
    'compare_periods',
    'get_data_availability',
  ],
  spec: {
    method: 'GET',
    path: '/usersummary-service/v2/dailysummaries',
    params: ['startDate', 'endDate'],
    response: 'ApiDocumentListUserDailySummaryV2DTO',
  },
  notes: [
    'Maximum range “1 year” (spec); this server uses 365 days per request. Durations in ms in the stress group.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const stepsDaily = defineEndpoint({
  id: 'steps.daily',
  method: 'GET',
  path: '/usersummary-service/stats/steps/daily/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'Daily steps for a date range (maximum 28 days).',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: { startDate: p.startDate, endDate: p.endDate }, query: {} }),
  range: { ...RANGE, maxDays: 28, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(z.object({ calendarDate: str, totalSteps: num, totalDistance: num, stepGoal: num })),
  merge: (parts) => dedupeByDate(parts.flat(), (d) => d.calendarDate),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'wellness',
  tools: ['get_steps'],
  spec: {
    method: 'GET',
    path: '/usersummary-service/stats/steps/daily/{startDate}/{endDate}',
    params: ['startDate', 'endDate'],
    response: 'StepsDailyStatDTO[]',
  },
  notes: ['Step distance in meters.'],
  verifiedAt: VERIFIED_AT,
});

export const hydrationDaily = defineEndpoint({
  id: 'hydration.daily',
  method: 'GET',
  path: '/usersummary-service/stats/hydration/daily/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'Daily hydration intake and goal for a date range (maximum 31 days).',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: { startDate: p.startDate, endDate: p.endDate }, query: {} }),
  range: { ...RANGE, maxDays: 31, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(z.object({ calendarDate: str, valueInML: num, goalInML: num })),
  merge: (parts) => dedupeByDate(parts.flat(), (d) => d.calendarDate),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'wellness',
  tools: ['get_hydration'],
  spec: {
    method: 'GET',
    path: '/usersummary-service/stats/hydration/daily/{startDate}/{endDate}',
    params: ['startDate', 'endDate'],
    response: 'UserDailyHydrationDTO[]',
  },
  notes: ['Values in milliliters.'],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// Body composition and goals
// ---------------------------------------------------------------------------------------

export const weightEntries = defineEndpoint({
  id: 'weight.entries',
  method: 'GET',
  path: '/weight-service/weight/all/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'All weight entries for a date range (maximum 364 days).',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: { startDate: p.startDate, endDate: p.endDate }, query: {} }),
  range: { ...RANGE, maxDays: 364, source: 'spec' },
  response: JSON_RESPONSE,
  schema: topArray(dateWeight),
  merge: (parts) => parts.flat(),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'body',
  tools: [
    'get_weight',
    'get_personal_baseline',
    'get_health_trends',
    'compare_periods',
    'get_data_availability',
  ],
  spec: {
    method: 'GET',
    path: '/weight-service/weight/all/{startDate}/{endDate}',
    params: ['startDate', 'endDate'],
    response: 'DateWeightDTO[]',
  },
  notes: [
    'The spec documents weight in kilograms. Units of boneMass and muscleMass are not stated (passed through, unit unverified).',
    'bodyFat and bodyWater are percentages per the range-average schema. Timestamps are epoch milliseconds.',
    'Not wrapped by the official Python client.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const weightRange = defineEndpoint({
  id: 'weight.range',
  method: 'GET',
  path: '/weight-service/weight/range/{startDate}/{endDate}',
  tag: 'Health',
  summary:
    'Garmin weight summary for a date range: daily latest weights, range average and adjacent weights.',
  params: z.strictObject({ startDate: isoDate, endDate: isoDate, includeAll: z.boolean().optional() }),
  toRequest: (p) => ({
    pathParams: { startDate: p.startDate, endDate: p.endDate },
    query: { includeAll: p.includeAll },
  }),
  response: JSON_RESPONSE,
  schema: z.object({
    dailyWeightSummaries: arr(
      z.object({
        summaryDate: str,
        numOfWeightEntries: num,
        minWeight: num,
        maxWeight: num,
        latestWeight: obj(dateWeight.shape),
      }),
    ),
    totalAverage: obj({
      weight: num,
      bmi: num,
      bodyFat: num,
      bodyWater: num,
      boneMass: num,
      muscleMass: num,
    }),
    previousDateWeight: obj(dateWeight.shape),
    nextDateWeight: obj(dateWeight.shape),
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'body',
  tools: ['get_weight'],
  spec: {
    method: 'GET',
    path: '/weight-service/weight/range/{startDate}/{endDate}',
    params: ['startDate', 'endDate', 'includeAll'],
    response: 'WeightRangeDTO',
  },
  notes: [
    'Range limit not documented; this server rejects ranges longer than 364 days for this view (unverified). Not chunked: averages cannot be merged.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const weightGoals = defineEndpoint({
  id: 'weight.goals',
  method: 'GET',
  path: '/goal-service/goal/user/effective/weightgoal/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'Effective weight goals and weight goal ranges for a date interval.',
  params: rangeParam,
  toRequest: (p) => ({ pathParams: { startDate: p.startDate, endDate: p.endDate }, query: {} }),
  range: { ...RANGE, maxDays: 364, source: 'unverified' },
  response: JSON_RESPONSE,
  schema: z.object({
    userGoals: arr(
      z.object({
        userGoalType: str,
        goalValue: num,
        startDate: connectDate,
        endDate: connectDate,
        trackingPeriodType: str,
      }),
    ),
    userGoalRanges: arr(
      z.object({
        lowWeightGoalInGrams: num,
        highWeightGoalInGrams: num,
        startDate: connectDate,
        endDate: connectDate,
        weekNum: num,
      }),
    ),
  }),
  merge: (parts) => ({
    userGoals: parts.flatMap((p) => p.userGoals ?? []),
    userGoalRanges: parts.flatMap((p) => p.userGoalRanges ?? []),
  }),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'body',
  tools: ['get_weight_goals'],
  spec: {
    method: 'GET',
    path: '/goal-service/goal/user/effective/weightgoal/{startDate}/{endDate}',
    params: ['startDate', 'endDate'],
    response: 'UserGoalsRangeDTO',
  },
  notes: [
    'Goal values and ranges are documented in grams. Range limit not documented (364 days per call, unverified).',
  ],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------------------

export const vo2MaxDaily = defineEndpoint({
  id: 'vo2max.daily',
  method: 'GET',
  path: '/metrics-service/metrics/maxmet/daily/{startDate}/{endDate}',
  tag: 'Health',
  summary: 'Daily VO2 max values (generic, cycling, rowing) for a date range.',
  params: z.strictObject({
    startDate: isoDate,
    endDate: isoDate,
    sport: z
      .array(z.string().regex(/^[A-Z_]{2,40}$/, 'Use FIT SDK sport names such as RUNNING or CYCLING.'))
      .max(10)
      .optional(),
  }),
  toRequest: (p) => ({
    pathParams: { startDate: p.startDate, endDate: p.endDate },
    query: { sport: p.sport },
  }),
  range: { ...RANGE, maxDays: 28, source: 'unverified' },
  response: JSON_RESPONSE,
  schema: topArray(
    z.object({
      generic: obj({ calendarDate: str, vo2MaxPreciseValue: num, vo2MaxValue: num }),
      cycling: obj({ calendarDate: str, vo2MaxPreciseValue: num, vo2MaxValue: num }),
      rowing: obj({ calendarDate: str, vo2MaxPreciseValue: num, vo2MaxValue: num }),
    }),
  ),
  merge: (parts) => parts.flat(),
  sensitivity: ['health'],
  cacheClass: 'daily',
  toolset: 'performance',
  tools: ['get_vo2_max', 'get_training_overview'],
  spec: {
    method: 'GET',
    path: '/metrics-service/metrics/maxmet/daily/{startDate}/{endDate}',
    params: ['startDate', 'endDate', 'sport'],
    response: 'MaxMetDTO[]',
  },
  notes: [
    'Unit of VO2 max not stated in the spec (conventionally ml/kg/min). Range limit not documented (28 days per call, unverified).',
  ],
  verifiedAt: VERIFIED_AT,
});

export const fitnessAge = defineEndpoint({
  id: 'fitnessAge',
  method: 'GET',
  path: '/fitnessage-service/fitnessage/v2/{calendarDate}',
  tag: 'Health',
  summary: 'Latest Fitness Age information as of a target date.',
  params: z.strictObject({ calendarDate: isoDate, fullHistoryScan: z.boolean().optional() }),
  toRequest: (p) => ({
    pathParams: { calendarDate: p.calendarDate },
    query: { fullHistoryScan: p.fullHistoryScan },
  }),
  response: JSON_RESPONSE,
  schema: topArrayOrObject(
    z.object({
      chronologicalAge: num,
      fitnessAge: num,
      achievableFitnessAge: num,
      previousFitnessAge: num,
      components: record(
        z.object({
          value: num,
          targetValue: num,
          improvementValue: num,
          potentialAge: num,
          stale: bool,
          lastMeasurementDate: str,
        }),
      ),
      lastUpdated: str,
      invalidReason: str,
    }),
  ),
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'performance',
  tools: ['get_fitness_age'],
  spec: {
    method: 'GET',
    path: '/fitnessage-service/fitnessage/v2/{calendarDate}',
    params: ['calendarDate', 'fullHistoryScan'],
    response: 'FitnessAgeDTO[]',
  },
  notes: [
    'chronologicalAge reveals the user’s age and is filtered unless GARMIN_ALLOW_PROFILE_DETAILS=true.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const heartRateZones = defineEndpoint({
  id: 'hrZones',
  method: 'GET',
  path: '/biometric-service/heartRateZones/v2',
  tag: 'Health',
  summary: "The user's heart rate zone configuration.",
  params: z.strictObject({ generateDefaults: z.boolean().optional() }),
  toRequest: (p) => ({ pathParams: {}, query: { generateDefaults: p.generateDefaults } }),
  response: JSON_RESPONSE,
  schema: topArray(
    z.object({
      sport: str,
      trainingMethod: str,
      restingHeartRateUsed: num,
      lactateThresholdHeartRateUsed: num,
      maxHeartRateUsed: num,
      zone1Floor: num,
      zone2Floor: num,
      zone3Floor: num,
      zone4Floor: num,
      zone5Floor: num,
    }),
  ),
  sensitivity: ['health'],
  cacheClass: 'reference',
  toolset: 'performance',
  tools: ['get_heart_rate_zones'],
  spec: {
    method: 'GET',
    path: '/biometric-service/heartRateZones/v2',
    params: ['generateDefaults'],
    response: 'HeartRateZonesDTO[]',
  },
  notes: ['Zone floors in beats per minute.'],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// Nutrition
// ---------------------------------------------------------------------------------------

const nutritionContent = obj({ calories: num, carbs: num, protein: num, fat: num });

export const nutritionDaily = defineEndpoint({
  id: 'nutrition.daily',
  method: 'GET',
  path: '/nutrition-service/food/logs/{date}',
  tag: 'Health',
  summary: 'Daily nutrition summary: goals, nutrients consumed and meal-by-meal breakdown.',
  params: z.strictObject({
    date: isoDate,
    mealId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  }),
  // Media (food images) is never requested.
  toRequest: (p) => ({
    pathParams: { date: p.date },
    query: { includeGoals: true, includeNutrition: true, includeMedia: false, mealId: p.mealId },
  }),
  response: JSON_RESPONSE,
  schema: z.object({
    mealDate: str,
    dailyNutritionContent: nutritionContent,
    dailyNutritionGoals: obj({ calories: num, carbs: num, protein: num, fat: num, adjustedCalories: num }),
    mealDetails: arr(
      z.object({
        meal: obj({ mealId: num, mealName: str, defaultMealName: str, mealIndex: num }),
        mealNutritionContent: nutritionContent,
        loggedFoods: arr(z.unknown()),
      }),
    ),
  }),
  sensitivity: ['health', 'personal'],
  cacheClass: 'daily',
  toolset: 'nutrition',
  tools: ['get_nutrition'],
  spec: {
    method: 'GET',
    path: '/nutrition-service/food/logs/{date}',
    params: ['includeGoals', 'includeNutrition', 'includeMedia', 'mealId', 'date'],
    response: 'DailyNutritionSummaryDTO',
  },
  notes: [
    'Energy in kilocalories; carbs, protein and fat in grams. The date is interpreted in the user’s local time zone. includeMedia is always false.',
  ],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// Women's health (sensitive, opt-in)
// ---------------------------------------------------------------------------------------

const cycleSummary = z.object({
  currentPhase: num,
  cycleType: str,
  dayInCycle: num,
  daysUntilNextPhase: num,
  lengthOfCurrentPhase: num,
  fertileWindowStart: num,
  lengthOfFertileWindow: num,
  lutealPhaseStart: num,
  periodLength: num,
  predictedCycle: bool,
  predictedCycleLength: num,
  pregnancyCycle: bool,
  numberOfWeek: num,
  startDate: connectDate,
  endDate: connectDate,
  predictedOvulationDate: connectDate,
});

export const menstrualSummary = defineEndpoint({
  id: 'menstrual.summary',
  method: 'GET',
  path: '/periodichealth-service/menstrualcycle/summary/{calendarDate}',
  tag: "Women's Health",
  summary: 'Menstrual cycle summary for a date.',
  params: z.strictObject({ calendarDate: isoDate }),
  toRequest: (p) => ({ pathParams: { calendarDate: p.calendarDate }, query: {} }),
  response: JSON_RESPONSE,
  schema: cycleSummary,
  sensitivity: ['sensitive'],
  cacheClass: 'daily',
  toolset: 'sensitive_health',
  tools: ['get_menstrual_cycle'],
  spec: {
    method: 'GET',
    path: '/periodichealth-service/menstrualcycle/summary/{calendarDate}',
    params: ['calendarDate'],
    response: 'MenstrualCycleSummaryDTO',
  },
  notes: [
    'Special-category health data. Disabled unless GARMIN_ENABLE_SENSITIVE_HEALTH=true; never included in composite reports.',
  ],
  verifiedAt: VERIFIED_AT,
});

export const menstrualDay = defineEndpoint({
  id: 'menstrual.dayview',
  method: 'GET',
  path: '/periodichealth-service/menstrualcycle/dayview/{calendarDate}',
  tag: "Women's Health",
  summary: 'Detailed menstrual cycle day view: logged daily data and the cycle summary for that day.',
  params: z.strictObject({ calendarDate: isoDate, todayDate: isoDate }),
  // Baby movement data is excluded and the analysis block is not requested (data minimization).
  toRequest: (p) => ({
    pathParams: { calendarDate: p.calendarDate },
    query: { todayDate: p.todayDate, reducedResponse: false, skipbm: true, includeAnalysis: false },
  }),
  response: JSON_RESPONSE,
  schema: z.object({
    dayLog: obj({
      flow: str,
      symptoms: arr(z.unknown()),
      moods: arr(z.unknown()),
      ovulationDay: bool,
      notes: str,
    }),
    daySummary: obj(cycleSummary.shape),
  }),
  sensitivity: ['sensitive'],
  cacheClass: 'daily',
  toolset: 'sensitive_health',
  tools: ['get_menstrual_cycle'],
  spec: {
    method: 'GET',
    path: '/periodichealth-service/menstrualcycle/dayview/{calendarDate}',
    params: ['calendarDate', 'todayDate', 'reducedResponse', 'skipbm', 'includeAnalysis'],
    response: 'DetailedMenstrualCycleDayDTO',
  },
  notes: ['Special-category health data. skipbm=true and includeAnalysis=false are always sent.'],
  verifiedAt: VERIFIED_AT,
});

// ---------------------------------------------------------------------------------------
// User profile
// ---------------------------------------------------------------------------------------

export const userSettings = defineEndpoint({
  id: 'profile.settings',
  method: 'GET',
  path: '/userprofile-service/userprofile/settings',
  tag: 'User Profile',
  summary: 'User profile settings needed to interpret data (time zone, measurement system, formats).',
  params: z.strictObject({}),
  toRequest: () => ({ pathParams: {}, query: {} }),
  response: JSON_RESPONSE,
  schema: z.object({
    displayName: str,
    preferredLocale: str,
    measurementSystem: str,
    timeZone: str,
    hydrationMeasurementUnit: str,
    glucoseMeasurementUnit: str,
    wheelchairModeEnabled: bool,
    firstDayOfWeek: obj({ dayName: str, dayId: num }),
    availableTrainingDays: arr(z.union([z.string().max(20), z.object({ dayName: str })])),
    preferredLongTrainingDays: arr(z.union([z.string().max(20), z.object({ dayName: str })])),
  }),
  sensitivity: ['personal'],
  cacheClass: 'reference',
  toolset: 'profile',
  tools: ['get_user_settings'],
  spec: {
    method: 'GET',
    path: '/userprofile-service/userprofile/settings',
    params: [],
    response: 'UserSettingsDTO',
  },
  notes: [
    'displayName is personal data and filtered unless GARMIN_ALLOW_PROFILE_DETAILS=true. timeZone may be a non-IANA value such as "gmt".',
  ],
  verifiedAt: VERIFIED_AT,
});
