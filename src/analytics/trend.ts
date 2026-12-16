/**
 * Linear trend over daily values (ordinary least squares on day index). The direction label is
 * a heuristic: "increasing"/"decreasing" only with at least 10 values and a fitted change over
 * the period of at least half a standard deviation; otherwise "stable".
 */
import { roundTo, stdev, values } from './stats.js';

export type TrendDirection = 'increasing' | 'decreasing' | 'stable' | 'insufficient_data';

export interface Trend {
  direction: TrendDirection;
  slopePerWeek: number | null;
  changeOverPeriod: number | null;
  sampleCount: number;
}

export const MIN_TREND_SAMPLES = 10;

/** `series` holds one value (or null) per consecutive day. */
export function linearTrend(series: readonly (number | null)[]): Trend {
  const points: [number, number][] = [];
  series.forEach((v, i) => {
    if (typeof v === 'number' && Number.isFinite(v)) points.push([i, v]);
  });
  const n = points.length;
  if (n < MIN_TREND_SAMPLES)
    return { direction: 'insufficient_data', slopePerWeek: null, changeOverPeriod: null, sampleCount: n };
  const mx = points.reduce((a, [x]) => a + x, 0) / n;
  const my = points.reduce((a, [, y]) => a + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of points) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const span = (points[n - 1]?.[0] ?? 0) - (points[0]?.[0] ?? 0);
  const change = slope * span;
  const sd = stdev(values(series)) ?? 0;
  const direction: TrendDirection =
    sd === 0 || Math.abs(change) < 0.5 * sd ? 'stable' : change > 0 ? 'increasing' : 'decreasing';
  return {
    direction,
    slopePerWeek: roundTo(slope * 7, 3),
    changeOverPeriod: roundTo(change, 2),
    sampleCount: n,
  };
}
