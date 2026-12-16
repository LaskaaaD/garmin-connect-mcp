/**
 * Sleep normalization. Garmin assigns a night's sleep to the calendar date of waking up.
 */
import type { DailySleep } from '../garmin/endpoints/shapes.js';
import type { NormalizeContext } from './context.js';
import { NOTE_MAX_CHARS } from './text.js';
import { code, compact, epochMillis, instant, localWallTime, measured, round, scaled } from './values.js';

export interface SleepDay {
  calendarDate: string | null;
  sleepScore: number | null;
  sleepScoreQualifier: string | null;
  durationSeconds: number | null;
  deepSleepSeconds: number | null;
  lightSleepSeconds: number | null;
  remSleepSeconds: number | null;
  awakeSeconds: number | null;
  unmeasurableSeconds: number | null;
  napSeconds: number | null;
  sleepStartLocal: string | null;
  sleepEndLocal: string | null;
  sleepStartAt: string | null;
  sleepEndAt: string | null;
  awakeCount: number | null;
  avgSleepStress: number | null;
  avgHeartRateBpm: number | null;
  avgSpO2Percent: number | null;
  lowestSpO2Percent: number | null;
  avgRespirationBrpm: number | null;
  /** Garmin Sleep Need. The API does not document the unit; values are passed through unchanged. */
  sleepNeed: { baseline: number | null; actual: number | null; feedback: string | null } | null;
  nextSleepNeed: { baseline: number | null; actual: number | null; feedback: string | null } | null;
  deviceRemCapable: boolean | null;
  sleepWindowConfirmed: boolean | null;
  scoreFeedback: string | null;
  scoreInsight: string | null;
  /** Detailed level only. */
  scoreComponents?: Record<string, { value: number | null; qualifier: string | null }>;
  userNote?: string | null;
}

/** True when the record carries any measured sleep. */
export function hasSleep(day: DailySleep): boolean {
  return (measured(day.sleepTimeSeconds) ?? 0) > 0;
}

export function normalizeSleep(day: DailySleep, ctx: NormalizeContext, path: string): SleepDay | null {
  if (!hasSleep(day)) return null;
  // The spec does not name the keys of the sleepScores map. "overall" is the key used by
  // Garmin Connect; "totalScore" is accepted as an alternative. Not live-verified.
  const overall = day.sleepScores?.['overall'] ?? day.sleepScores?.['totalScore'] ?? null;
  const remCapable = day.deviceRemCapable;
  const need = (n: DailySleep['sleepNeed']) =>
    n === null
      ? null
      : { baseline: measured(n.baseline), actual: measured(n.actual), feedback: code(n.feedback) };

  const out: SleepDay = {
    calendarDate: day.calendarDate,
    sleepScore: scaled(overall?.value, 0, 100),
    sleepScoreQualifier: code(overall?.qualifierKey),
    durationSeconds: measured(day.sleepTimeSeconds),
    deepSleepSeconds: measured(day.deepSleepSeconds),
    lightSleepSeconds: measured(day.lightSleepSeconds),
    // A device without REM detection reports 0 REM: that is "not measured", not "no REM".
    remSleepSeconds: remCapable === false ? null : measured(day.remSleepSeconds),
    awakeSeconds: measured(day.awakeSleepSeconds),
    unmeasurableSeconds: measured(day.unmeasurableSleepSeconds),
    napSeconds: measured(day.napTimeSeconds),
    sleepStartLocal: localWallTime(day.sleepStartTimestampLocal),
    sleepEndLocal: localWallTime(day.sleepEndTimestampLocal),
    sleepStartAt: instant(epochMillis(day.sleepStartTimestampGMT), ctx.timezone),
    sleepEndAt: instant(epochMillis(day.sleepEndTimestampGMT), ctx.timezone),
    awakeCount: measured(day.awakeCount),
    avgSleepStress: round(scaled(day.avgSleepStress, 0, 100), 1),
    avgHeartRateBpm: round(measured(day.avgHeartRate, 1), 1),
    avgSpO2Percent: round(scaled(day.averageSpO2Value, 1, 100), 1),
    lowestSpO2Percent: round(scaled(day.lowestSpO2Value, 1, 100), 1),
    avgRespirationBrpm: round(measured(day.averageRespirationValue, 1), 1),
    sleepNeed: need(day.sleepNeed),
    nextSleepNeed: need(day.nextSleepNeed),
    deviceRemCapable: remCapable,
    sleepWindowConfirmed: day.sleepWindowConfirmed,
    scoreFeedback: code(day.sleepScoreFeedback),
    scoreInsight: code(day.sleepScoreInsight),
  };
  if (remCapable === false)
    ctx.warnings.add('rem_not_measured: the recording device does not detect REM sleep');

  if (ctx.detail !== 'summary' && day.sleepScores) {
    const components: Record<string, { value: number | null; qualifier: string | null }> = {};
    for (const [key, item] of Object.entries(day.sleepScores)) {
      const name = code(key);
      if (name) components[name] = { value: measured(item.value), qualifier: code(item.qualifierKey) };
    }
    out.scoreComponents = components;
  }
  if (ctx.allowFreeText) out.userNote = ctx.text.take(`${path}.userNote`, day.userNote, NOTE_MAX_CHARS);
  return out;
}

/** Compact per-night row for range views. */
export function sleepRow(day: SleepDay): Partial<SleepDay> {
  return compact({
    calendarDate: day.calendarDate,
    sleepScore: day.sleepScore,
    durationSeconds: day.durationSeconds,
    deepSleepSeconds: day.deepSleepSeconds,
    remSleepSeconds: day.remSleepSeconds,
    awakeSeconds: day.awakeSeconds,
    sleepStartLocal: day.sleepStartLocal,
    sleepEndLocal: day.sleepEndLocal,
    avgSleepStress: day.avgSleepStress,
  });
}

export const SLEEP_UNITS = {
  '*Seconds': 'seconds',
  sleepScore: 'Garmin sleep score, 0–100',
  avgHeartRateBpm: 'beats per minute',
  '*SpO2Percent': 'percent',
  avgRespirationBrpm: 'breaths per minute',
  avgSleepStress: 'Garmin stress scale, 0–100',
  sleepNeed: 'unit not documented by the API; passed through unchanged',
  '*Local': 'local wall-clock time, no offset',
  '*At': 'ISO 8601 with the user time zone offset',
};
