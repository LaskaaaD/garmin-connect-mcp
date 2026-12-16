/**
 * Daily summaries (v1 flat, v2 nested), steps, hydration and wellness activities.
 */
import type { SummaryV1, SummaryV2 } from '../garmin/endpoints/shapes.js';
import type { NormalizeContext } from './context.js';
import {
  calendarDate,
  code,
  epochMillis,
  instant,
  localWallTime,
  measured,
  round,
  scaled,
  secondsFromMillis,
} from './values.js';

export interface DailySummary {
  calendarDate: string | null;
  steps: number | null;
  stepGoal: number | null;
  distanceMeters: number | null;
  floorsAscended: number | null;
  totalKcal: number | null;
  activeKcal: number | null;
  restingKcal: number | null;
  moderateIntensityMinutes: number | null;
  vigorousIntensityMinutes: number | null;
  /** Garmin's intensity minutes goal is weekly, not daily. */
  weeklyIntensityMinutesGoal: number | null;
  restingHeartRateBpm: number | null;
  lastSevenDaysAvgRestingHeartRateBpm: number | null;
  minHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  avgStressLevel: number | null;
  maxStressLevel: number | null;
  stressQualifier: string | null;
  bodyBattery: {
    atWake: number | null;
    chargedDuringSleep: number | null;
    highest: number | null;
    lowest: number | null;
    mostRecent: number | null;
    charged: number | null;
    drained: number | null;
  };
  avgSpO2Percent: number | null;
  lowestSpO2Percent: number | null;
  avgWakingRespirationBrpm: number | null;
  hydrationMl: number | null;
  hydrationGoalMl: number | null;
  highlyActiveSeconds: number | null;
  activeSeconds: number | null;
  sedentarySeconds: number | null;
  sleepingSeconds: number | null;
  isJetLagDay: boolean | null;
  lastSyncAt: string | null;
}

/** Normalizes the flat v1 daily summary (single date). */
export function normalizeSummaryV1(s: SummaryV1, ctx: NormalizeContext): DailySummary | null {
  const hasWellness = s.includesWellnessData !== false;
  const out: DailySummary = {
    calendarDate: s.calendarDate,
    steps: measured(s.totalSteps),
    stepGoal: measured(s.dailyStepGoal),
    distanceMeters: round(measured(s.totalDistanceMeters)),
    floorsAscended: round(measured(s.floorsAscended), 1),
    totalKcal: round(measured(s.totalKilocalories)),
    activeKcal: round(measured(s.activeKilocalories)),
    restingKcal: round(measured(s.bmrKilocalories)),
    moderateIntensityMinutes: measured(s.moderateIntensityMinutes),
    vigorousIntensityMinutes: measured(s.vigorousIntensityMinutes),
    weeklyIntensityMinutesGoal: measured(s.intensityMinutesGoal),
    restingHeartRateBpm: measured(s.restingHeartRate, 1),
    lastSevenDaysAvgRestingHeartRateBpm: measured(s.lastSevenDaysAvgRestingHeartRate, 1),
    minHeartRateBpm: measured(s.minHeartRate, 1),
    maxHeartRateBpm: measured(s.maxHeartRate, 1),
    avgStressLevel: scaled(s.averageStressLevel, 0, 100),
    maxStressLevel: scaled(s.maxStressLevel, 0, 100),
    stressQualifier: code(s.stressQualifier),
    bodyBattery: {
      atWake: scaled(s.bodyBatteryAtWakeTime, 0, 100),
      chargedDuringSleep: measured(s.bodyBatteryDuringSleep),
      highest: scaled(s.bodyBatteryHighestValue, 0, 100),
      lowest: scaled(s.bodyBatteryLowestValue, 0, 100),
      mostRecent: scaled(s.bodyBatteryMostRecentValue, 0, 100),
      charged: measured(s.bodyBatteryChargedValue),
      drained: measured(s.bodyBatteryDrainedValue),
    },
    avgSpO2Percent: round(scaled(s.averageSpo2, 1, 100), 1),
    lowestSpO2Percent: round(scaled(s.lowestSpo2, 1, 100), 1),
    avgWakingRespirationBrpm: round(measured(s.avgWakingRespirationValue, 1), 1),
    hydrationMl: round(measured(s.hydrationValueInML)),
    hydrationGoalMl: round(measured(s.hydrationGoalInML)),
    highlyActiveSeconds: measured(s.highlyActiveSeconds),
    activeSeconds: measured(s.activeSeconds),
    sedentarySeconds: measured(s.sedentarySeconds),
    sleepingSeconds: measured(s.sleepingSeconds),
    isJetLagDay: s.isJetLagDay,
    lastSyncAt: instant(epochMillis(s.lastSyncTimestampGMT), ctx.timezone),
  };
  if (!hasWellness) {
    // Garmin reports zeros for days without uploaded wellness data (watch not worn or not
    // synced). Those zeros are not measurements, so they become null.
    return withoutWearData(out);
  }
  return out;
}

/** Clears every value that needs a worn device; keeps goals, hydration logs and the sync time. */
function withoutWearData(s: DailySummary): DailySummary | null {
  const cleared: DailySummary = {
    ...s,
    steps: null,
    distanceMeters: null,
    floorsAscended: null,
    totalKcal: null,
    activeKcal: null,
    restingKcal: null,
    moderateIntensityMinutes: null,
    vigorousIntensityMinutes: null,
    restingHeartRateBpm: null,
    minHeartRateBpm: null,
    maxHeartRateBpm: null,
    avgStressLevel: null,
    maxStressLevel: null,
    stressQualifier: null,
    bodyBattery: {
      atWake: null,
      chargedDuringSleep: null,
      highest: null,
      lowest: null,
      mostRecent: null,
      charged: null,
      drained: null,
    },
    avgSpO2Percent: null,
    lowestSpO2Percent: null,
    avgWakingRespirationBrpm: null,
    highlyActiveSeconds: null,
    activeSeconds: null,
    sedentarySeconds: null,
    sleepingSeconds: null,
  };
  return cleared.hydrationMl === null && cleared.lastSyncAt === null ? null : cleared;
}

export interface DailySummaryRow {
  calendarDate: string | null;
  steps: number | null;
  stepGoal: number | null;
  distanceMeters: number | null;
  totalKcal: number | null;
  activeKcal: number | null;
  moderateIntensityMinutes: number | null;
  vigorousIntensityMinutes: number | null;
  restingHeartRateBpm: number | null;
  avgStressLevel: number | null;
  bodyBatteryHighest: number | null;
  bodyBatteryLowest: number | null;
  bodyBatteryCharged: number | null;
  bodyBatteryDrained: number | null;
  avgRespirationBrpm: number | null;
  avgSpO2Percent: number | null;
  hydrationMl: number | null;
}

/** Normalizes one day of the nested v2 summaries (range endpoint). */
export function normalizeSummaryV2(s: SummaryV2): DailySummaryRow | null {
  if (s.includesWellnessData === false) {
    // No uploaded wellness data for this day: Garmin's zeros are not measurements.
    const hydrationMl = round(measured(s.hydration?.consumedInFractionalMl));
    if (hydrationMl === null) return null;
    return {
      calendarDate: s.calendarDate,
      steps: null,
      stepGoal: measured(s.movement?.steps?.goal),
      distanceMeters: null,
      totalKcal: null,
      activeKcal: null,
      moderateIntensityMinutes: null,
      vigorousIntensityMinutes: null,
      restingHeartRateBpm: null,
      avgStressLevel: null,
      bodyBatteryHighest: null,
      bodyBatteryLowest: null,
      bodyBatteryCharged: null,
      bodyBatteryDrained: null,
      avgRespirationBrpm: null,
      avgSpO2Percent: null,
      hydrationMl,
    };
  }
  const row: DailySummaryRow = {
    calendarDate: s.calendarDate,
    steps: measured(s.movement?.steps?.value),
    stepGoal: measured(s.movement?.steps?.goal),
    distanceMeters: round(measured(s.movement?.steps?.distanceInMeters)),
    totalKcal: round(measured(s.calories?.burnedTotal)),
    activeKcal: round(measured(s.calories?.burnedActive)),
    moderateIntensityMinutes: measured(s.intensityMinutes?.moderate),
    vigorousIntensityMinutes: measured(s.intensityMinutes?.vigorous),
    restingHeartRateBpm: measured(s.heartRate?.restingValue, 1),
    avgStressLevel: scaled(s.stress?.avgLevel, 0, 100),
    bodyBatteryHighest: scaled(s.bodyBattery?.maxValue, 0, 100),
    bodyBatteryLowest: scaled(s.bodyBattery?.minValue, 0, 100),
    bodyBatteryCharged: measured(s.bodyBattery?.chargedValue),
    bodyBatteryDrained: measured(s.bodyBattery?.drainedValue),
    avgRespirationBrpm: round(measured(s.respiration?.avgValue, 1), 1),
    avgSpO2Percent: round(scaled(s.pulseOx?.avgValue, 1, 100), 1),
    hydrationMl: round(measured(s.hydration?.consumedInFractionalMl)),
  };
  const hasData = Object.entries(row).some(([key, value]) => key !== 'calendarDate' && value !== null);
  return hasData ? row : null;
}

export const SUMMARY_UNITS = {
  steps: 'steps',
  distanceMeters: 'meters',
  '*Kcal': 'kilocalories',
  '*Minutes': 'minutes',
  '*Bpm': 'beats per minute',
  '*StressLevel': 'Garmin stress scale, 0–100',
  bodyBattery: 'Garmin Body Battery scale, 0–100 (charged/drained/chargedDuringSleep are points)',
  '*SpO2Percent': 'percent',
  '*Brpm': 'breaths per minute',
  '*Ml': 'milliliters',
  '*Seconds': 'seconds',
  lastSyncAt: 'ISO 8601 with the user time zone offset',
};

// ---- Steps and hydration ------------------------------------------------------------------

export interface StepsDay {
  calendarDate: string | null;
  steps: number | null;
  goal: number | null;
  distanceMeters: number | null;
}

export function normalizeSteps(d: {
  calendarDate: string | null;
  totalSteps: number | null;
  totalDistance: number | null;
  stepGoal: number | null;
}): StepsDay {
  return {
    calendarDate: d.calendarDate,
    steps: measured(d.totalSteps),
    goal: measured(d.stepGoal),
    distanceMeters: round(measured(d.totalDistance)),
  };
}

export interface HydrationDay {
  calendarDate: string | null;
  intakeMl: number | null;
  goalMl: number | null;
}

export function normalizeHydration(d: {
  calendarDate: string | null;
  valueInML: number | null;
  goalInML: number | null;
}): HydrationDay {
  return {
    calendarDate: d.calendarDate,
    intakeMl: round(measured(d.valueInML)),
    goalMl: round(measured(d.goalInML)),
  };
}

// ---- Wellness activities ------------------------------------------------------------------

export interface WellnessActivity {
  calendarDate: string | null;
  type: string | null;
  name: string | null;
  startLocal: string | null;
  endLocal: string | null;
  metrics: Record<string, { min: number | null; max: number | null; avg: number | null }>;
  timeInZones?: { zone: number | null; seconds: number | null; lowBoundary: number | null }[];
  notes?: string | null;
}

type ConnectDateValue = string | { date: string | null; localDate: string | null } | null;

export function normalizeWellnessActivity(
  a: {
    activityName: string | null;
    notes: string | null;
    wellnessActivityType: string | null;
    calendarDate: ConnectDateValue;
    startTimestampLocal: ConnectDateValue;
    endTimestampLocal: ConnectDateValue;
    startTimestampGMT?: ConnectDateValue;
    endTimestampGMT?: ConnectDateValue;
    summaryTypeDataList:
      | {
          summaryType: string | null;
          minValue: number | null;
          maxValue: number | null;
          avgValue: number | null;
        }[]
      | null;
    timeInZoneList:
      { zoneNumber: number | null; millisInZone: number | null; zoneLowBoundary: number | null }[] | null;
  },
  ctx: NormalizeContext,
  path: string,
): WellnessActivity {
  // A ConnectTimestamp object carries the timestamp in `date`; `localDate` is only the
  // calendar date and has no time of day.
  const stamp = (v: ConnectDateValue | undefined) =>
    v === null || v === undefined ? null : typeof v === 'string' ? v : v.date;
  const wall = (local: ConnectDateValue, gmt: ConnectDateValue | undefined) => {
    const fromLocal = localWallTime(stamp(local));
    if (fromLocal !== null) return fromLocal;
    const at = instant(stamp(gmt), ctx.timezone);
    return at === null ? null : at.slice(0, 19);
  };
  const metrics: WellnessActivity['metrics'] = {};
  for (const item of a.summaryTypeDataList ?? []) {
    const key = code(item.summaryType);
    if (key) metrics[key] = { min: item.minValue, max: item.maxValue, avg: round(item.avgValue, 1) };
  }
  const out: WellnessActivity = {
    calendarDate: calendarDate(a.calendarDate),
    type: code(a.wellnessActivityType),
    name: ctx.text.take(`${path}.name`, a.activityName),
    startLocal: wall(a.startTimestampLocal, a.startTimestampGMT),
    endLocal: wall(a.endTimestampLocal, a.endTimestampGMT),
    metrics,
  };
  if (ctx.detail !== 'summary') {
    out.timeInZones = (a.timeInZoneList ?? []).map((z) => ({
      zone: z.zoneNumber,
      seconds: secondsFromMillis(z.millisInZone),
      lowBoundary: z.zoneLowBoundary,
    }));
  }
  if (ctx.allowFreeText) out.notes = ctx.text.take(`${path}.notes`, a.notes, 500);
  return out;
}

export const WELLNESS_ACTIVITY_UNITS = {
  'metrics.HEART_RATE / WRIST_HEART_RATE': 'beats per minute',
  'metrics.STRESS': 'Garmin stress scale, 0–100',
  'metrics.RESPIRATION': 'breaths per minute',
  'metrics.SPO2': 'percent',
  'metrics.RMSSD_HRV / SDRR_HRV': 'milliseconds (unit not stated in the API spec)',
  'timeInZones[].seconds': 'seconds',
};
