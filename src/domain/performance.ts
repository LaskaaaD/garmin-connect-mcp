/**
 * VO2 max, Fitness Age and heart rate zones.
 */
import type { NormalizeContext } from './context.js';
import { code, measured, round } from './values.js';

type MaxMet = {
  calendarDate: string | null;
  vo2MaxPreciseValue: number | null;
  vo2MaxValue: number | null;
} | null;

export interface Vo2MaxDay {
  calendarDate: string | null;
  generic: number | null;
  cycling: number | null;
  rowing: number | null;
}

export function normalizeVo2Max(item: {
  generic: MaxMet;
  cycling: MaxMet;
  rowing: MaxMet;
}): Vo2MaxDay | null {
  const value = (m: MaxMet) =>
    m === null ? null : round(measured(m.vo2MaxPreciseValue ?? m.vo2MaxValue, 1), 1);
  const out: Vo2MaxDay = {
    calendarDate:
      item.generic?.calendarDate ?? item.cycling?.calendarDate ?? item.rowing?.calendarDate ?? null,
    generic: value(item.generic),
    cycling: value(item.cycling),
    rowing: value(item.rowing),
  };
  return out.generic === null && out.cycling === null && out.rowing === null ? null : out;
}

export const VO2_UNITS = {
  generic: 'ml/kg/min (unit not stated in the API spec)',
  cycling: 'ml/kg/min',
  rowing: 'ml/kg/min',
};

export interface FitnessAgeOut {
  fitnessAge: number | null;
  achievableFitnessAge: number | null;
  previousFitnessAge: number | null;
  lastUpdated: string | null;
  invalidReason: string | null;
  components: Record<
    string,
    { value: number | null; target: number | null; improvement: number | null; stale: boolean | null }
  >;
  chronologicalAge?: number | null;
}

export function normalizeFitnessAge(
  item: {
    chronologicalAge: number | null;
    fitnessAge: number | null;
    achievableFitnessAge: number | null;
    previousFitnessAge: number | null;
    components: Record<
      string,
      {
        value: number | null;
        targetValue: number | null;
        improvementValue: number | null;
        stale: boolean | null;
      }
    > | null;
    lastUpdated: string | null;
    invalidReason: string | null;
  },
  ctx: NormalizeContext,
): FitnessAgeOut {
  const components: FitnessAgeOut['components'] = {};
  for (const [key, c] of Object.entries(item.components ?? {})) {
    const name = code(key);
    if (name)
      components[name] = {
        value: round(c.value, 1),
        target: round(c.targetValue, 1),
        improvement: round(c.improvementValue, 1),
        stale: c.stale,
      };
  }
  const out: FitnessAgeOut = {
    fitnessAge: round(measured(item.fitnessAge), 1),
    achievableFitnessAge: round(measured(item.achievableFitnessAge), 1),
    previousFitnessAge: round(measured(item.previousFitnessAge), 1),
    lastUpdated: item.lastUpdated?.slice(0, 32) ?? null,
    invalidReason: code(item.invalidReason),
    components,
  };
  // The chronological age reveals the user's age (personal data).
  if (ctx.allowProfileDetails) out.chronologicalAge = measured(item.chronologicalAge);
  return out;
}

export const FITNESS_AGE_UNITS = {
  '*Age': 'years',
  components: 'Garmin component values (for example BMI, vigorous days, resting heart rate)',
};

export interface HrZonesOut {
  sport: string | null;
  trainingMethod: string | null;
  restingHeartRateBpm: number | null;
  lactateThresholdHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  zoneFloorsBpm: (number | null)[];
}

export function normalizeHrZones(z: {
  sport: string | null;
  trainingMethod: string | null;
  restingHeartRateUsed: number | null;
  lactateThresholdHeartRateUsed: number | null;
  maxHeartRateUsed: number | null;
  zone1Floor: number | null;
  zone2Floor: number | null;
  zone3Floor: number | null;
  zone4Floor: number | null;
  zone5Floor: number | null;
}): HrZonesOut {
  return {
    sport: code(z.sport),
    trainingMethod: code(z.trainingMethod),
    restingHeartRateBpm: measured(z.restingHeartRateUsed, 1),
    lactateThresholdHeartRateBpm: measured(z.lactateThresholdHeartRateUsed, 1),
    maxHeartRateBpm: measured(z.maxHeartRateUsed, 1),
    zoneFloorsBpm: [z.zone1Floor, z.zone2Floor, z.zone3Floor, z.zone4Floor, z.zone5Floor].map((v) =>
      measured(v, 1),
    ),
  };
}

export const HR_ZONE_UNITS = {
  '*Bpm': 'beats per minute',
  zoneFloorsBpm: 'lower bound of zones 1–5, beats per minute',
};
