/**
 * HRV, Body Battery, stress, daily heart rate and SpO2 normalization.
 */
import type { BodyBatteryReport, HrvSummary } from '../garmin/endpoints/shapes.js';
import type { NormalizeContext } from './context.js';
import { column, toSeries, type Series } from './series.js';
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

// ---- HRV ---------------------------------------------------------------------------------

export interface HrvDay {
  calendarDate: string | null;
  lastNightAvgMs: number | null;
  lastNight5MinHighMs: number | null;
  weeklyAvgMs: number | null;
  garminStatus: string | null;
  garminBaselineMs: {
    lowUpper: number | null;
    balancedLow: number | null;
    balancedUpper: number | null;
  } | null;
  feedback: string | null;
}

export function normalizeHrv(summary: HrvSummary): HrvDay | null {
  const lastNight = measured(summary.lastNightAvg, 1);
  const weekly = measured(summary.weeklyAvg, 1);
  if (lastNight === null && weekly === null) return null;
  const b = summary.baseline;
  return {
    calendarDate: summary.calendarDate,
    lastNightAvgMs: lastNight,
    lastNight5MinHighMs: measured(summary.lastNight5MinHigh, 1),
    weeklyAvgMs: weekly,
    garminStatus: code(summary.status),
    garminBaselineMs:
      b === null
        ? null
        : {
            lowUpper: measured(b.lowUpper, 1),
            balancedLow: measured(b.balancedLow, 1),
            balancedUpper: measured(b.balancedUpper, 1),
          },
    feedback: code(summary.feedbackPhrase),
  };
}

export interface HrvReading {
  t: string;
  v: number | null;
}

export function hrvReadings(
  readings:
    | readonly { hrvValue: number | null; readingTimeLocal: string | null; readingTimeGMT: string | null }[]
    | null,
  ctx: NormalizeContext,
): HrvReading[] {
  const out: HrvReading[] = [];
  for (const r of readings ?? []) {
    const t = instant(r.readingTimeGMT, ctx.timezone) ?? localWallTime(r.readingTimeLocal);
    if (t !== null) out.push({ t, v: measured(r.hrvValue, 1) });
  }
  return out;
}

export const HRV_UNITS = {
  '*Ms': 'milliseconds (Garmin presents HRV in ms; the API spec does not state the unit)',
  garminStatus: 'Garmin HRV status: NONE, POOR, LOW, UNBALANCED, BALANCED or INVALID',
};

// ---- Body Battery --------------------------------------------------------------------------

export interface BodyBatteryDay {
  date: string | null;
  charged: number | null;
  drained: number | null;
  highest: number | null;
  lowest: number | null;
  latest: number | null;
  events?: {
    type: string | null;
    startAt: string | null;
    durationSeconds: number | null;
    impact: number | null;
    feedback: string | null;
  }[];
  series?: Series;
}

export function normalizeBodyBattery(report: BodyBatteryReport, ctx: NormalizeContext): BodyBatteryDay {
  const descriptors = (report.bodyBatteryValueDescriptorDTOList ?? []).map((d) => ({
    key: d.bodyBatteryValueDescriptorKey,
    index: d.bodyBatteryValueDescriptorIndex,
  }));
  const tsCol = column(descriptors, 'timestamp', 0);
  const valueCol = column(descriptors, 'bodyBatteryLevel', 1);
  const values = (report.bodyBatteryValuesArray ?? [])
    .map((row) => row[valueCol])
    .map((v) => (typeof v === 'number' ? scaled(v, 0, 100) : null))
    .filter((v): v is number => v !== null);

  const out: BodyBatteryDay = {
    date: report.date,
    charged: measured(report.charged),
    drained: measured(report.drained),
    // reduce instead of Math.max(...values): spreading very long arrays throws a RangeError.
    highest: values.length > 0 ? values.reduce((a, b) => (b > a ? b : a)) : null,
    lowest: values.length > 0 ? values.reduce((a, b) => (b < a ? b : a)) : null,
    latest: values.at(-1) ?? null,
  };
  if (ctx.detail !== 'summary') {
    out.events = (report.bodyBatteryActivityEvent ?? []).map((e) => ({
      type: code(e.eventType),
      startAt: instant(epochMillis(e.eventStartTimeGmt), ctx.timezone),
      durationSeconds: secondsFromMillis(e.durationInMilliseconds),
      impact: e.bodyBatteryImpact,
      feedback: code(e.shortFeedback),
    }));
    out.series = toSeries(report.bodyBatteryValuesArray, tsCol, valueCol, ctx.timezone, ctx.maxSeriesPoints);
  }
  return out;
}

export const BODY_BATTERY_UNITS = {
  bodyBattery: 'Garmin Body Battery scale, 0–100',
  charged: 'Body Battery points gained',
  drained: 'Body Battery points used',
  'series.points[].v': 'Body Battery level, 0–100',
};

// ---- Stress ---------------------------------------------------------------------------------

export interface StressDay {
  calendarDate: string | null;
  overallStressLevel: number | null;
  restStressSeconds: number | null;
  lowStressSeconds: number | null;
  mediumStressSeconds: number | null;
  highStressSeconds: number | null;
}

export function normalizeStress(item: {
  calendarDate: string | null;
  values: Record<string, number> | null;
}): StressDay | null {
  const v = item.values ?? {};
  const out: StressDay = {
    calendarDate: item.calendarDate,
    overallStressLevel: scaled(v['overallStressLevel'], 0, 100),
    restStressSeconds: measured(v['restStressDuration']),
    lowStressSeconds: measured(v['lowStressDuration']),
    mediumStressSeconds: measured(v['mediumStressDuration']),
    highStressSeconds: measured(v['highStressDuration']),
  };
  const hasData = Object.entries(out).some(([key, value]) => key !== 'calendarDate' && value !== null);
  return hasData ? out : null;
}

export const STRESS_UNITS = {
  overallStressLevel: 'Garmin stress scale, 0–100 (daily average)',
  '*Seconds': 'seconds',
};

// ---- Daily heart rate -------------------------------------------------------------------

export interface HeartRateDay {
  calendarDate: string | null;
  restingBpm: number | null;
  minBpm: number | null;
  maxBpm: number | null;
  lastSevenDaysAvgRestingBpm: number | null;
  series?: Series;
}

export function normalizeHeartRate(
  body: {
    calendarDate: string | { date: string | null; localDate: string | null } | null;
    maxHeartRate: number | null;
    minHeartRate: number | null;
    restingHeartRate: number | null;
    lastSevenDaysAvgRestingHeartRate: number | null;
    heartRateValueDescriptors: { index: number | null; key: string | null }[] | null;
    heartRateValues: (number | string | null)[][] | null;
  },
  ctx: NormalizeContext,
): HeartRateDay | null {
  const out: HeartRateDay = {
    calendarDate: calendarDate(body.calendarDate),
    restingBpm: measured(body.restingHeartRate, 1),
    minBpm: measured(body.minHeartRate, 1),
    maxBpm: measured(body.maxHeartRate, 1),
    lastSevenDaysAvgRestingBpm: measured(body.lastSevenDaysAvgRestingHeartRate, 1),
  };
  if (
    out.restingBpm === null &&
    out.minBpm === null &&
    out.maxBpm === null &&
    (body.heartRateValues ?? []).length === 0
  )
    return null;
  if (ctx.detail !== 'summary') {
    const tsCol = column(body.heartRateValueDescriptors, 'timestamp', 0);
    const hrCol = column(body.heartRateValueDescriptors, 'heartrate', 1);
    out.series = toSeries(body.heartRateValues, tsCol, hrCol, ctx.timezone, ctx.maxSeriesPoints, 1);
  }
  return out;
}

export const HEART_RATE_UNITS = { '*Bpm': 'beats per minute', 'series.points[].v': 'beats per minute' };

// ---- SpO2 ---------------------------------------------------------------------------------

export interface Spo2Day {
  calendarDate: string | null;
  averagePercent: number | null;
  lowestPercent: number | null;
  latestPercent: number | null;
  latestAtLocal: string | null;
  sleepAveragePercent: number | null;
  lastSevenDaysAvgPercent: number | null;
}

export function normalizeSpo2(body: {
  calendarDate: string | null;
  averageSpO2: number | null;
  lowestSpO2: number | null;
  lastSevenDaysAvgSpO2: number | null;
  latestSpO2: number | null;
  latestSpO2TimestampLocal: string | null;
  avgSleepSpO2: number | null;
}): Spo2Day | null {
  const out: Spo2Day = {
    calendarDate: body.calendarDate,
    averagePercent: round(scaled(body.averageSpO2, 1, 100), 1),
    lowestPercent: round(scaled(body.lowestSpO2, 1, 100), 1),
    latestPercent: round(scaled(body.latestSpO2, 1, 100), 1),
    latestAtLocal: localWallTime(body.latestSpO2TimestampLocal),
    sleepAveragePercent: round(scaled(body.avgSleepSpO2, 1, 100), 1),
    lastSevenDaysAvgPercent: round(scaled(body.lastSevenDaysAvgSpO2, 1, 100), 1),
  };
  const any = out.averagePercent ?? out.lowestPercent ?? out.latestPercent ?? out.sleepAveragePercent;
  return any === null ? null : out;
}

export const SPO2_UNITS = {
  '*Percent': 'percent oxygen saturation (pulse oximeter estimate, not a medical measurement)',
};
