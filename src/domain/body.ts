/**
 * Weight and body composition, and weight goals.
 */
import type { DateWeight } from '../garmin/endpoints/shapes.js';
import type { NormalizeContext } from './context.js';
import { calendarDate, code, epochMillis, instant, massKg, measured, round } from './values.js';

export interface WeightEntry {
  calendarDate: string | null;
  measuredAt: string | null;
  weightKg: number | null;
  bmi: number | null;
  bodyFatPercent: number | null;
  bodyWaterPercent: number | null;
  boneMassKg: number | null;
  muscleMassKg: number | null;
  visceralFat: number | null;
  metabolicAge: number | null;
  physiqueRating: number | null;
}

export function normalizeWeight(w: DateWeight, ctx: NormalizeContext): WeightEntry | null {
  const weightKg = massKg(w.weight, ctx.warnings);
  if (weightKg === null) return null;
  return {
    calendarDate: w.calendarDate,
    measuredAt: instant(epochMillis(w.timestampGMT ?? w.date), ctx.timezone),
    weightKg,
    bmi: round(measured(w.bmi), 1),
    bodyFatPercent: round(measured(w.bodyFat), 1),
    bodyWaterPercent: round(measured(w.bodyWater), 1),
    boneMassKg: massKg(w.boneMass, ctx.warnings),
    muscleMassKg: massKg(w.muscleMass, ctx.warnings),
    visceralFat: measured(w.visceralFat),
    metabolicAge: ctx.allowProfileDetails ? measured(w.metabolicAge) : null,
    physiqueRating: measured(w.physiqueRating),
  };
}

export interface WeightRangeOut {
  days: {
    date: string | null;
    entries: number | null;
    minKg: number | null;
    maxKg: number | null;
    latest: WeightEntry | null;
  }[];
  average: {
    weightKg: number | null;
    bmi: number | null;
    bodyFatPercent: number | null;
    bodyWaterPercent: number | null;
    boneMassKg: number | null;
    muscleMassKg: number | null;
  } | null;
  previous: WeightEntry | null;
  next: WeightEntry | null;
}

export function normalizeWeightRange(
  body: {
    dailyWeightSummaries:
      | {
          summaryDate: string | null;
          numOfWeightEntries: number | null;
          minWeight: number | null;
          maxWeight: number | null;
          latestWeight: DateWeight | null;
        }[]
      | null;
    totalAverage: {
      weight: number | null;
      bmi: number | null;
      bodyFat: number | null;
      bodyWater: number | null;
      boneMass: number | null;
      muscleMass: number | null;
    } | null;
    previousDateWeight: DateWeight | null;
    nextDateWeight: DateWeight | null;
  },
  ctx: NormalizeContext,
): WeightRangeOut {
  const avg = body.totalAverage;
  return {
    days: (body.dailyWeightSummaries ?? []).map((d) => ({
      date: calendarDate(d.summaryDate),
      entries: measured(d.numOfWeightEntries),
      minKg: massKg(d.minWeight, ctx.warnings),
      maxKg: massKg(d.maxWeight, ctx.warnings),
      latest: d.latestWeight ? normalizeWeight(d.latestWeight, ctx) : null,
    })),
    average:
      avg === null
        ? null
        : {
            weightKg: massKg(avg.weight, ctx.warnings),
            bmi: round(measured(avg.bmi), 1),
            bodyFatPercent: round(measured(avg.bodyFat), 1),
            bodyWaterPercent: round(measured(avg.bodyWater), 1),
            boneMassKg: massKg(avg.boneMass, ctx.warnings),
            muscleMassKg: massKg(avg.muscleMass, ctx.warnings),
          },
    previous: body.previousDateWeight ? normalizeWeight(body.previousDateWeight, ctx) : null,
    next: body.nextDateWeight ? normalizeWeight(body.nextDateWeight, ctx) : null,
  };
}

type ConnectDateValue = string | { date: string | null; localDate: string | null } | null;

export function normalizeWeightGoals(body: {
  userGoals:
    | {
        userGoalType: string | null;
        goalValue: number | null;
        startDate: ConnectDateValue;
        endDate: ConnectDateValue;
        trackingPeriodType: string | null;
      }[]
    | null;
  userGoalRanges:
    | {
        lowWeightGoalInGrams: number | null;
        highWeightGoalInGrams: number | null;
        startDate: ConnectDateValue;
        endDate: ConnectDateValue;
        weekNum: number | null;
      }[]
    | null;
}) {
  const kg = (grams: number | null) => {
    const v = measured(grams);
    return v === null || v === 0 ? null : round(v / 1000, 2);
  };
  return {
    goals: (body.userGoals ?? []).map((g) => ({
      type: code(g.userGoalType),
      goalKg: kg(g.goalValue),
      startDate: calendarDate(g.startDate),
      endDate: calendarDate(g.endDate),
    })),
    ranges: (body.userGoalRanges ?? []).map((r) => ({
      lowKg: kg(r.lowWeightGoalInGrams),
      highKg: kg(r.highWeightGoalInGrams),
      startDate: calendarDate(r.startDate),
      endDate: calendarDate(r.endDate),
      week: r.weekNum,
    })),
  };
}

export const BODY_UNITS = {
  '*Kg':
    'kilograms (the API documents weights in kilograms and goals in grams; values that look like grams are converted and flagged)',
  '*Percent': 'percent',
  bmi: 'kg/m²',
  measuredAt: 'ISO 8601 with the user time zone offset',
};
