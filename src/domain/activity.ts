/**
 * Activity normalization. Location (GPS, place names) is returned only when
 * GARMIN_ALLOW_LOCATION=true; descriptions only when GARMIN_ALLOW_FREE_TEXT=true.
 * Activity names are returned but always marked as untrusted text.
 */
import type * as z from 'zod';
import type { ActivityDetail, SummarizedActivity } from '../garmin/endpoints/shapes.js';
import type { activityWorkout } from '../garmin/endpoints/shapes.js';
import type { NormalizeContext } from './context.js';
import { NOTE_MAX_CHARS } from './text.js';
import { code, compact, identifier, instant, localWallTime, measured, round, timeZoneId } from './values.js';

export interface ActivityLocation {
  startLatitude: number | null;
  startLongitude: number | null;
  endLatitude: number | null;
  endLongitude: number | null;
  locationName: string | null;
}

export interface ActivitySummary {
  activityId: number | null;
  name: string | null;
  type: string | null;
  parentTypeId: number | null;
  eventType: string | null;
  startLocal: string | null;
  startAt: string | null;
  durationSeconds: number | null;
  movingDurationSeconds: number | null;
  elapsedDurationSeconds: number | null;
  distanceMeters: number | null;
  elevationGainMeters: number | null;
  elevationLossMeters: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  calories: number | null;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  avgPowerWatts: number | null;
  normalizedPowerWatts: number | null;
  avgCadence: number | null;
  aerobicTrainingEffect: number | null;
  anaerobicTrainingEffect: number | null;
  trainingEffectLabel: string | null;
  trainingLoad: number | null;
  vo2Max: number | null;
  moderateIntensityMinutes: number | null;
  vigorousIntensityMinutes: number | null;
  bodyBatteryImpact: number | null;
  steps: number | null;
  timeInHrZonesSeconds: (number | null)[] | null;
  manual: boolean | null;
  personalRecord: boolean | null;
  description?: string | null;
  location?: ActivityLocation;
}

function locationOf(
  a: {
    startLatitude: number | null;
    startLongitude: number | null;
    endLatitude: number | null;
    endLongitude: number | null;
    locationName?: string | null;
  },
  ctx: NormalizeContext,
  path: string,
): ActivityLocation {
  return {
    startLatitude: a.startLatitude,
    startLongitude: a.startLongitude,
    endLatitude: a.endLatitude,
    endLongitude: a.endLongitude,
    locationName: ctx.text.take(`${path}.location.locationName`, a.locationName ?? null),
  };
}

export function normalizeActivity(
  a: SummarizedActivity,
  ctx: NormalizeContext,
  path: string,
): ActivitySummary {
  const zones = [
    a.hrTimeInZone_1,
    a.hrTimeInZone_2,
    a.hrTimeInZone_3,
    a.hrTimeInZone_4,
    a.hrTimeInZone_5,
  ].map((v) => round(measured(v)));
  const cadence =
    a.averageRunningCadenceInStepsPerMinute ??
    a.averageBikingCadenceInRevPerMinute ??
    a.averageSwimCadenceInStrokesPerMinute;
  const out: ActivitySummary = {
    activityId: identifier(a.activityId),
    name: ctx.text.take(`${path}.name`, a.activityName),
    type: code(a.activityType?.typeKey),
    parentTypeId: a.activityType?.parentTypeId ?? null,
    eventType: code(a.eventType?.typeKey),
    startLocal: localWallTime(a.startTimeLocal),
    startAt: instant(a.startTimeGMT, ctx.timezone),
    durationSeconds: round(measured(a.duration)),
    movingDurationSeconds: round(measured(a.movingDuration)),
    elapsedDurationSeconds: round(measured(a.elapsedDuration)),
    distanceMeters: round(measured(a.distance), 1),
    elevationGainMeters: round(measured(a.elevationGain), 1),
    elevationLossMeters: round(measured(a.elevationLoss), 1),
    avgSpeedMps: round(measured(a.averageSpeed), 3),
    maxSpeedMps: round(measured(a.maxSpeed), 3),
    calories: round(measured(a.calories)),
    avgHeartRateBpm: round(measured(a.averageHR, 1)),
    maxHeartRateBpm: round(measured(a.maxHR, 1)),
    avgPowerWatts: round(measured(a.avgPower)),
    normalizedPowerWatts: round(measured(a.normPower)),
    avgCadence: round(measured(cadence), 1),
    aerobicTrainingEffect: round(measured(a.aerobicTrainingEffect), 1),
    anaerobicTrainingEffect: round(measured(a.anaerobicTrainingEffect), 1),
    trainingEffectLabel: code(a.trainingEffectLabel),
    trainingLoad: round(measured(a.activityTrainingLoad), 1),
    vo2Max: round(measured(a.vO2MaxValue, 1), 1),
    moderateIntensityMinutes: measured(a.moderateIntensityMinutes),
    vigorousIntensityMinutes: measured(a.vigorousIntensityMinutes),
    bodyBatteryImpact: a.differenceBodyBattery,
    steps: measured(a.steps),
    timeInHrZonesSeconds: zones.every((z) => z === null) ? null : zones,
    manual: a.manualActivity ?? a.isManualActivity,
    personalRecord: a.pr ?? a.isPR,
  };
  if (ctx.allowFreeText)
    out.description = ctx.text.take(`${path}.description`, a.description, NOTE_MAX_CHARS);
  if (ctx.allowLocation) out.location = locationOf(a, ctx, path);
  return out;
}

/** Compact list row used when many activities are returned. */
export function activityRow(a: ActivitySummary): Partial<ActivitySummary> {
  return compact({
    activityId: a.activityId,
    name: a.name,
    type: a.type,
    startLocal: a.startLocal,
    durationSeconds: a.durationSeconds,
    distanceMeters: a.distanceMeters,
    avgHeartRateBpm: a.avgHeartRateBpm,
    calories: a.calories,
    aerobicTrainingEffect: a.aerobicTrainingEffect,
    anaerobicTrainingEffect: a.anaerobicTrainingEffect,
    trainingLoad: a.trainingLoad,
  });
}

export interface ActivityDetailOut {
  activityId: number | null;
  name: string | null;
  type: string | null;
  eventType: string | null;
  timeZone: string | null;
  parentId: number | null;
  isMultiSportParent: boolean | null;
  summary: Record<string, number | string | null>;
  splits?: Record<string, number | string | null>[];
  manual: boolean | null;
  personalRecord: boolean | null;
  description?: string | null;
  location?: ActivityLocation;
}

const DETAIL_NUMBERS = [
  ['distance', 'distanceMeters', 1],
  ['duration', 'durationSeconds', 0],
  ['movingDuration', 'movingDurationSeconds', 0],
  ['elapsedDuration', 'elapsedDurationSeconds', 0],
  ['elevationGain', 'elevationGainMeters', 1],
  ['elevationLoss', 'elevationLossMeters', 1],
  ['averageSpeed', 'avgSpeedMps', 3],
  ['averageMovingSpeed', 'avgMovingSpeedMps', 3],
  ['maxSpeed', 'maxSpeedMps', 3],
  ['calories', 'calories', 0],
  ['averageHR', 'avgHeartRateBpm', 0],
  ['maxHR', 'maxHeartRateBpm', 0],
  ['minHR', 'minHeartRateBpm', 0],
  ['averageRunCadence', 'avgRunCadenceSpm', 1],
  ['averageBikeCadence', 'avgBikeCadenceRpm', 1],
  ['averageSwimCadence', 'avgSwimCadenceSpm', 1],
  ['averagePower', 'avgPowerWatts', 0],
  ['maxPower', 'maxPowerWatts', 0],
  ['normalizedPower', 'normalizedPowerWatts', 0],
  ['groundContactTime', 'groundContactTime', 1],
  ['strideLength', 'strideLength', 1],
  ['verticalOscillation', 'verticalOscillation', 1],
  ['verticalRatio', 'verticalRatio', 1],
  ['trainingEffect', 'aerobicTrainingEffect', 1],
  ['anaerobicTrainingEffect', 'anaerobicTrainingEffect', 1],
  ['activityTrainingLoad', 'trainingLoad', 1],
  ['trainingStressScore', 'trainingStressScore', 1],
  ['intensityFactor', 'intensityFactor', 3],
  ['moderateIntensityMinutes', 'moderateIntensityMinutes', 0],
  ['vigorousIntensityMinutes', 'vigorousIntensityMinutes', 0],
  ['recoveryHeartRate', 'recoveryHeartRateBpm', 0],
  ['steps', 'steps', 0],
  ['totalSets', 'totalSets', 0],
  ['totalReps', 'totalReps', 0],
  ['avgRespirationRate', 'avgRespirationBrpm', 1],
  ['avgStress', 'avgStressLevel', 0],
  ['differenceBodyBattery', 'bodyBatteryImpact', 0],
  ['directWorkoutFeel', 'workoutFeel', 0],
  ['directWorkoutRpe', 'workoutRpe', 0],
  ['averageTemperature', 'avgTemperature', 1],
  ['waterEstimated', 'waterEstimated', 0],
] as const;

export function normalizeActivityDetail(
  a: ActivityDetail,
  ctx: NormalizeContext,
  path: string,
  includeSplits: boolean,
): ActivityDetailOut {
  const s = a.summaryDTO;
  const summary: Record<string, number | string | null> = {
    startLocal: localWallTime(s?.startTimeLocal),
    startAt: instant(s?.startTimeGMT, ctx.timezone),
  };
  if (s) {
    const values = s as unknown as Record<string, number | null>;
    for (const [from, to, decimals] of DETAIL_NUMBERS) {
      // bodyBatteryImpact may legitimately be negative.
      const raw = values[from] ?? null;
      summary[to] = from === 'differenceBodyBattery' ? raw : round(measured(raw), decimals);
    }
    summary['trainingEffectLabel'] = code(s.trainingEffectLabel);
    summary['aerobicTrainingEffectMessage'] = code(s.aerobicTrainingEffectMessage);
    summary['anaerobicTrainingEffectMessage'] = code(s.anaerobicTrainingEffectMessage);
  }
  const out: ActivityDetailOut = {
    activityId: identifier(a.activityId),
    name: ctx.text.take(`${path}.name`, a.activityName),
    type: code(a.activityTypeDTO?.typeKey),
    eventType: code(a.eventTypeDTO?.typeKey),
    timeZone: timeZoneId(a.timeZoneUnitDTO?.timeZone),
    parentId: identifier(a.parentId),
    isMultiSportParent: a.isMultiSportParent,
    summary: compact(summary) as Record<string, number | string | null>,
    manual: a.metadataDTO?.manualActivity ?? null,
    personalRecord: a.metadataDTO?.personalRecord ?? null,
  };
  if (includeSplits) {
    out.splits = (a.splitSummaries ?? []).map(
      (sp) =>
        compact({
          splitType: code(sp.splitType),
          count: measured(sp.noOfSplits),
          distanceMeters: round(measured(sp.distance), 1),
          durationSeconds: round(measured(sp.duration)),
          movingDurationSeconds: round(measured(sp.movingDuration)),
          elevationGainMeters: round(measured(sp.elevationGain), 1),
          avgSpeedMps: round(measured(sp.averageSpeed), 3),
          avgHeartRateBpm: round(measured(sp.averageHR, 1)),
          maxHeartRateBpm: round(measured(sp.maxHR, 1)),
          avgPowerWatts: round(measured(sp.averagePower)),
          avgRunCadenceSpm: round(measured(sp.averageRunCadence), 1),
          calories: round(measured(sp.calories)),
        }) as Record<string, number | string | null>,
    );
  }
  if (ctx.allowFreeText)
    out.description = ctx.text.take(`${path}.description`, a.description, NOTE_MAX_CHARS);
  if (ctx.allowLocation && s) {
    out.location = locationOf({ ...s, locationName: a.locationName }, ctx, path);
  }
  return out;
}

type Workout = z.output<typeof activityWorkout>;

export function normalizeWorkout(w: Workout, ctx: NormalizeContext, path: string) {
  return {
    name: ctx.text.take(`${path}.name`, w.workoutName),
    sport: code(w.sport),
    phrase: code(w.workoutPhrase),
    steps: (w.steps ?? []).map((step, i) =>
      compact({
        index: step.stepIndex,
        name: ctx.text.take(`${path}.steps[${String(i)}].name`, step.name),
        intensity: code(step.intensity),
        durationType: code(step.durationType),
        ...decodeStepDuration(code(step.durationType), step.durationValue),
        targetType: code(step.targetType),
        ...decodeStepTarget(code(step.targetType), step.targetValueLow, step.targetValueHigh),
        exerciseCategory: code(step.exerciseCategory),
        exerciseName: code(step.exerciseName),
        weight: step.exerciseWeightValue,
        notes: ctx.allowFreeText
          ? ctx.text.take(`${path}.steps[${String(i)}].notes`, step.notes, NOTE_MAX_CHARS)
          : null,
      }),
    ),
  };
}

export interface DecodedValue {
  value: number | null;
  unit: string | null;
}

/**
 * Decodes Garmin's workout step encoding (WorkoutStepDTO): heart rate is a percentage of
 * maximum heart rate (values up to 100) or bpm + 100 (250 means 150 bpm); power is a
 * percentage of FTP (values up to 1000) or watts + 1000. Speed is m/s, cadence rpm/spm.
 */
export function decodeStepValue(kind: string | null, raw: number | null | undefined): DecodedValue {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return { value: null, unit: null };
  if (kind === null) return { value: raw, unit: null };
  if (kind.startsWith('HEART_RATE') || kind.startsWith('HR_')) {
    return raw > 100
      ? { value: round(raw - 100), unit: 'bpm' }
      : { value: round(raw, 1), unit: 'percent of maximum heart rate' };
  }
  if (kind.startsWith('POWER')) {
    return raw > 1000
      ? { value: round(raw - 1000), unit: 'watts' }
      : { value: round(raw, 1), unit: 'percent of FTP' };
  }
  if (kind === 'SPEED' || kind === 'PACE') return { value: round(raw, 3), unit: 'meters per second' };
  if (kind === 'CADENCE') return { value: round(raw, 1), unit: 'rpm or steps per minute' };
  if (kind === 'TIME') return { value: round(raw), unit: 'seconds' };
  if (kind === 'DISTANCE') return { value: round(raw, 1), unit: 'meters' };
  if (kind === 'REPS') return { value: round(raw), unit: 'repetitions' };
  if (kind.startsWith('REPEAT')) return { value: round(raw), unit: 'step index or repeat count' };
  return { value: raw, unit: null };
}

function decodeStepDuration(durationType: string | null, raw: number | null | undefined) {
  const d = decodeStepValue(durationType, raw);
  return { durationValue: d.value, durationUnit: d.unit };
}

function decodeStepTarget(
  targetType: string | null,
  low: number | null | undefined,
  high: number | null | undefined,
) {
  const l = decodeStepValue(targetType, low);
  const h = decodeStepValue(targetType, high);
  // Both bounds use the same encoding; report one unit when they agree.
  const unit = l.unit === h.unit ? l.unit : (l.unit ?? h.unit);
  return { targetLow: l.value, targetHigh: h.value, targetUnit: unit };
}

export const ACTIVITY_UNITS = {
  '*Seconds': 'seconds',
  '*Meters': 'meters',
  '*Mps': 'meters per second',
  '*Bpm': 'beats per minute',
  '*Watts': 'watts',
  calories: 'kilocalories',
  avgCadence: 'steps/min (running), rev/min (cycling) or strokes/min (swimming)',
  '*TrainingEffect': 'Garmin Training Effect, 0.0–5.0',
  trainingLoad: 'Garmin activity training load (EPOC-based, unitless)',
  vo2Max: 'ml/kg/min (unit not stated in the API spec)',
  timeInHrZonesSeconds: 'seconds in heart rate zones 1–5',
  bodyBatteryImpact: 'Body Battery points (negative = drained)',
  startLocal: 'local wall-clock time, no offset',
  startAt: 'ISO 8601 with the user time zone offset',
  location: 'decimal degrees (only with GARMIN_ALLOW_LOCATION=true)',
  groundContactTime: 'milliseconds',
  strideLength: 'centimeters',
  verticalOscillation: 'centimeters',
  verticalRatio: 'percent (vertical oscillation relative to stride length)',
  avgTemperature: 'degrees Celsius',
  waterEstimated: 'milliliters (estimated sweat loss)',
  intensityFactor: 'unit inconsistent in the API documentation (ratio or percent); not verified',
  'steps[].durationValue, targetLow, targetHigh':
    'decoded from Garmin workout encoding; the unit is given in durationUnit and targetUnit',
};
