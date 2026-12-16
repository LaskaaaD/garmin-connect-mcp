/**
 * All tools in registration order: composite tools first (agents should start there),
 * then atomic tools, then opt-in tools.
 */
import { getActivity, getActivityTypes, searchActivities } from './atomic/activities.js';
import { getWeight, getWeightGoals } from './atomic/body.js';
import { exportActivityFile, getMenstrualCycle, getNutrition, getUserSettings } from './atomic/other.js';
import { getFitnessAge, getHeartRateZones, getVo2Max } from './atomic/performance.js';
import { getBodyBattery, getDailyHeartRate, getHrv, getSpo2, getStress } from './atomic/recovery.js';
import { getSleep } from './atomic/sleep.js';
import { getDailySummary, getHydration, getSteps, getWellnessActivities } from './atomic/wellness.js';
import { createCapabilitiesTool } from './capabilities.js';
import {
  comparePeriodsTool,
  getDataAvailability,
  getHealthTrends,
  getPersonalBaseline,
  getRecoveryOverview,
  getSleepAnalysis,
} from './composite/analysis.js';
import { getDailyBriefing, getMorningBriefing } from './composite/briefings.js';
import { getTrainingOverview } from './composite/training.js';
import type { ToolSpec } from './define-tool.js';

const DATA_TOOLS = [
  getMorningBriefing,
  getDailyBriefing,
  getRecoveryOverview,
  getTrainingOverview,
  getHealthTrends,
  getSleepAnalysis,
  getPersonalBaseline,
  comparePeriodsTool,
  getDataAvailability,
  getSleep,
  getHrv,
  getBodyBattery,
  getStress,
  getDailyHeartRate,
  getSpo2,
  getDailySummary,
  getSteps,
  getHydration,
  getWellnessActivities,
  searchActivities,
  getActivity,
  getActivityTypes,
  getVo2Max,
  getFitnessAge,
  getHeartRateZones,
  getWeight,
  getWeightGoals,
  getNutrition,
  getUserSettings,
  getMenstrualCycle,
  exportActivityFile,
] as unknown as ToolSpec[];

export const capabilitiesTool = createCapabilitiesTool(() => ALL_TOOLS) as unknown as ToolSpec;

export const ALL_TOOLS: readonly ToolSpec[] = [capabilitiesTool, ...DATA_TOOLS];
