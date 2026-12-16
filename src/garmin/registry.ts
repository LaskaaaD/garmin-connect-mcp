/**
 * Endpoint registry: the single source of truth for every Garmin operation this server knows.
 * Tests check that every documented operation is either implemented or explicitly excluded,
 * and the API coverage document is generated from this list.
 */
import {
  activityDetailEndpoint,
  activityFile,
  activitySearch,
  activityTypes,
  activityWorkouts,
  wellnessActivities,
} from './endpoints/activity.js';
import {
  bodyBatteryDaily,
  fitnessAge,
  heartRateDaily,
  heartRateZones,
  hrvDaily,
  hrvRange,
  hydrationDaily,
  menstrualDay,
  menstrualSummary,
  nutritionDaily,
  sleepDaily,
  sleepRange,
  spo2Daily,
  stepsDaily,
  stressDaily,
  summaryDaily,
  summaryRange,
  userSettings,
  vo2MaxDaily,
  weightEntries,
  weightGoals,
  weightRange,
} from './endpoints/health.js';
import type { EndpointDefinition } from './endpoints/types.js';

export const endpoints = {
  activityTypes,
  activityDetail: activityDetailEndpoint,
  activityWorkouts,
  activitySearch,
  activityFile,
  wellnessActivities,
  heartRateZones,
  fitnessAge,
  weightGoals,
  hrvDaily,
  hrvRange,
  vo2MaxDaily,
  nutritionDaily,
  menstrualSummary,
  menstrualDay,
  sleepDaily,
  sleepRange,
  userSettings,
  hydrationDaily,
  stepsDaily,
  stressDaily,
  summaryDaily,
  summaryRange,
  weightEntries,
  weightRange,
  bodyBatteryDaily,
  spo2Daily,
  heartRateDaily,
} as const;

export type EndpointKey = keyof typeof endpoints;

export const allEndpoints: readonly EndpointDefinition[] = Object.values(endpoints);

/** Operations documented by Garmin that are intentionally not exposed. Currently none. */
export const excludedOperations: readonly { method: string; path: string; reason: string }[] = [];

/** The token endpoint is documented on the Personal API page, not in the OpenAPI spec. */
export const tokenOperation = {
  method: 'POST',
  path: '/personalapitoken-service/personal-api/personal-api-key/token',
  source: 'https://developer.garmin.com/gc-developer-program/personal/personal-api/',
} as const;
