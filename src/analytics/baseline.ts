/**
 * Personal baseline: where today's value sits relative to the user's own recent history.
 * This is descriptive, not a health assessment. Method: docs/metrics-reference.md#baseline.
 */
import { quantile, median, roundTo, values } from './stats.js';

export type BaselinePosition = 'below_typical_range' | 'within_typical_range' | 'above_typical_range';

export interface BaselineComparison {
  current: number | null;
  median: number | null;
  p25: number | null;
  p75: number | null;
  sampleCount: number;
  windowDays: number;
  deviationFromMedianPercent: number | null;
  position: BaselinePosition | null;
  /**
   * ok: compared. insufficient_data: too few days with data in the window.
   * no_current_value: no value for the day itself. day_in_progress: the day is not over, so a
   * day-total metric was not compared. source_unavailable: the Garmin data could not be loaded.
   */
  status: 'ok' | 'insufficient_data' | 'no_current_value' | 'day_in_progress' | 'source_unavailable';
}

/** A comparison that was not made, with the reason in `status`. */
export function notCompared(
  windowDays: number,
  status: 'day_in_progress' | 'source_unavailable',
): BaselineComparison {
  return {
    current: null,
    median: null,
    p25: null,
    p75: null,
    sampleCount: 0,
    windowDays,
    deviationFromMedianPercent: null,
    position: null,
    status,
  };
}

/** Minimum samples: at least 7, and at least half of the window. */
export function minimumSamples(windowDays: number): number {
  return Math.max(7, Math.ceil(windowDays / 2));
}

export function compareToBaseline(
  current: number | null,
  history: readonly (number | null)[],
  windowDays: number,
): BaselineComparison {
  const sample = values(history);
  const base: BaselineComparison = {
    current,
    median: null,
    p25: null,
    p75: null,
    sampleCount: sample.length,
    windowDays,
    deviationFromMedianPercent: null,
    position: null,
    status: 'ok',
  };
  if (sample.length < minimumSamples(windowDays)) return { ...base, status: 'insufficient_data' };
  const med = median(sample);
  const p25 = quantile(sample, 0.25);
  const p75 = quantile(sample, 0.75);
  const result: BaselineComparison = { ...base, median: roundTo(med), p25: roundTo(p25), p75: roundTo(p75) };
  if (current === null) return { ...result, status: 'no_current_value' };
  if (med !== null && med !== 0)
    result.deviationFromMedianPercent = roundTo(((current - med) / Math.abs(med)) * 100);
  if (p25 !== null && p75 !== null) {
    result.position =
      current < p25 ? 'below_typical_range' : current > p75 ? 'above_typical_range' : 'within_typical_range';
  }
  return result;
}
