/**
 * Period comparison and coverage helpers.
 */
import { mean, roundTo, values } from './stats.js';

export interface PeriodComparison {
  periodA: { mean: number | null; count: number };
  periodB: { mean: number | null; count: number };
  difference: number | null;
  differencePercent: number | null;
  status: 'ok' | 'insufficient_data';
}

/** Compares means; each period needs at least `minSamples` values. */
export function comparePeriods(
  a: readonly (number | null)[],
  b: readonly (number | null)[],
  minSamples = 3,
): PeriodComparison {
  const ma = mean(a);
  const mb = mean(b);
  const ca = values(a).length;
  const cb = values(b).length;
  const ok = ca >= minSamples && cb >= minSamples && ma !== null && mb !== null;
  return {
    periodA: { mean: roundTo(ma), count: ca },
    periodB: { mean: roundTo(mb), count: cb },
    difference: ok ? roundTo(mb - ma) : null,
    differencePercent: ok && ma !== 0 ? roundTo(((mb - ma) / Math.abs(ma)) * 100) : null,
    status: ok ? 'ok' : 'insufficient_data',
  };
}

export interface Coverage {
  daysWithData: number;
  expectedDays: number;
  ratio: number | null;
}

export function coverage(daysWithData: number, expectedDays: number): Coverage {
  return {
    daysWithData,
    expectedDays,
    ratio: expectedDays === 0 ? null : roundTo(daysWithData / expectedDays, 3),
  };
}

/** Aligns values keyed by date to a full list of dates (missing days become null). */
export function alignByDate<T>(
  dates: readonly string[],
  items: readonly T[],
  dateOf: (item: T) => string | null,
  valueOf: (item: T) => number | null,
): (number | null)[] {
  const map = new Map<string, number | null>();
  for (const item of items) {
    const d = dateOf(item);
    if (d !== null) map.set(d, valueOf(item));
  }
  return dates.map((d) => map.get(d) ?? null);
}

export interface ActivityTypeSummary {
  type: string;
  count: number;
  durationSeconds: number;
  distanceMeters: number;
  trainingLoad: number | null;
}

export function summarizeByType(
  activities: readonly {
    type: string | null;
    durationSeconds: number | null;
    distanceMeters: number | null;
    trainingLoad: number | null;
  }[],
): ActivityTypeSummary[] {
  const map = new Map<string, ActivityTypeSummary>();
  for (const a of activities) {
    const type = a.type ?? 'unknown';
    const entry = map.get(type) ?? {
      type,
      count: 0,
      durationSeconds: 0,
      distanceMeters: 0,
      trainingLoad: null,
    };
    entry.count += 1;
    entry.durationSeconds += a.durationSeconds ?? 0;
    entry.distanceMeters += a.distanceMeters ?? 0;
    if (a.trainingLoad !== null) entry.trainingLoad = (entry.trainingLoad ?? 0) + a.trainingLoad;
    map.set(type, entry);
  }
  return [...map.values()]
    .map((e) => ({
      ...e,
      distanceMeters: Math.round(e.distanceMeters),
      durationSeconds: Math.round(e.durationSeconds),
      trainingLoad: roundTo(e.trainingLoad, 1),
    }))
    .sort((x, y) => y.durationSeconds - x.durationSeconds);
}
