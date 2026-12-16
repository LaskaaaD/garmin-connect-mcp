/**
 * Sleep timing regularity using circular statistics, so bedtimes around midnight
 * (23:30 and 00:30) average to 00:00 instead of 12:00.
 */
import { roundTo } from './stats.js';

const MINUTES_PER_DAY = 1440;
export const MIN_REGULARITY_NIGHTS = 7;

/** Minutes after local midnight from "YYYY-MM-DDTHH:mm:ss". */
export function minutesOfDay(localWallTime: string | null): number | null {
  if (localWallTime === null) return null;
  const m = /T(\d{2}):(\d{2})/.exec(localWallTime);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export interface CircularSummary {
  meanMinutes: number;
  meanClock: string;
  /** Circular standard deviation in minutes. */
  stdevMinutes: number;
  count: number;
}

export function circularSummary(minutes: readonly (number | null)[]): CircularSummary | null {
  const v = minutes.filter((m): m is number => m !== null);
  if (v.length === 0) return null;
  let s = 0;
  let c = 0;
  for (const m of v) {
    const a = (m / MINUTES_PER_DAY) * 2 * Math.PI;
    s += Math.sin(a);
    c += Math.cos(a);
  }
  s /= v.length;
  c /= v.length;
  const r = Math.min(1, Math.sqrt(s * s + c * c));
  let angle = Math.atan2(s, c);
  if (angle < 0) angle += 2 * Math.PI;
  const meanMinutes = Math.round((angle / (2 * Math.PI)) * MINUTES_PER_DAY) % MINUTES_PER_DAY;
  // r can round to exactly 1, where -2·ln(r) is -0; clamp so the result is never negative.
  const sdRadians = r === 0 ? Math.PI : Math.sqrt(Math.max(0, -2 * Math.log(r)));
  return {
    meanMinutes,
    meanClock: `${String(Math.floor(meanMinutes / 60)).padStart(2, '0')}:${String(meanMinutes % 60).padStart(2, '0')}`,
    stdevMinutes: (roundTo((sdRadians / (2 * Math.PI)) * MINUTES_PER_DAY, 1) ?? 0) + 0,
    count: v.length,
  };
}

export interface SleepRegularity {
  status: 'ok' | 'insufficient_data';
  nights: number;
  bedtime: CircularSummary | null;
  wakeTime: CircularSummary | null;
}

export function sleepRegularity(
  nights: readonly { sleepStartLocal: string | null; sleepEndLocal: string | null }[],
): SleepRegularity {
  const starts = nights.map((n) => minutesOfDay(n.sleepStartLocal));
  const ends = nights.map((n) => minutesOfDay(n.sleepEndLocal));
  const count = starts.filter((s) => s !== null).length;
  if (count < MIN_REGULARITY_NIGHTS)
    return { status: 'insufficient_data', nights: count, bedtime: null, wakeTime: null };
  return { status: 'ok', nights: count, bedtime: circularSummary(starts), wakeTime: circularSummary(ends) };
}
