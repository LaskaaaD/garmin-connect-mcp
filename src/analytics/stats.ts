/**
 * Descriptive statistics. Inputs may contain nulls (missing days); they are ignored, never
 * treated as zero. Methods are documented in docs/metrics-reference.md.
 */

export function values(input: readonly (number | null | undefined)[]): number[] {
  return input.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

export function mean(input: readonly (number | null | undefined)[]): number | null {
  const v = values(input);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
}

/** Quantile with linear interpolation between closest ranks (type 7, as in R and NumPy). */
export function quantile(input: readonly (number | null | undefined)[], q: number): number | null {
  const v = values(input).sort((a, b) => a - b);
  if (v.length === 0 || q < 0 || q > 1) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = v[lo] ?? 0;
  const b = v[hi] ?? 0;
  return a + (b - a) * (pos - lo);
}

export function median(input: readonly (number | null | undefined)[]): number | null {
  return quantile(input, 0.5);
}

/** Sample standard deviation (n − 1). Null for fewer than two values. */
export function stdev(input: readonly (number | null | undefined)[]): number | null {
  const v = values(input);
  if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((acc, x) => acc + (x - m) ** 2, 0) / (v.length - 1));
}

export function min(input: readonly (number | null | undefined)[]): number | null {
  const v = values(input);
  // A loop instead of Math.min(...v): spreading very long arrays throws a RangeError.
  return v.length === 0 ? null : v.reduce((a, b) => (b < a ? b : a));
}

export function max(input: readonly (number | null | undefined)[]): number | null {
  const v = values(input);
  return v.length === 0 ? null : v.reduce((a, b) => (b > a ? b : a));
}

export function sum(input: readonly (number | null | undefined)[]): number | null {
  const v = values(input);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0);
}

/** Trailing moving average over `window` points; null where the window has no values. */
export function movingAverage(input: readonly (number | null)[], window: number): (number | null)[] {
  return input.map((_, i) => mean(input.slice(Math.max(0, i - window + 1), i + 1)));
}

export function roundTo(value: number | null, decimals = 2): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export interface Summary {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
  stdev: number | null;
  p25: number | null;
  p75: number | null;
}

export function summarize(input: readonly (number | null | undefined)[], decimals = 2): Summary {
  return {
    count: values(input).length,
    mean: roundTo(mean(input), decimals),
    median: roundTo(median(input), decimals),
    min: roundTo(min(input), decimals),
    max: roundTo(max(input), decimals),
    stdev: roundTo(stdev(input), decimals),
    p25: roundTo(quantile(input, 0.25), decimals),
    p75: roundTo(quantile(input, 0.75), decimals),
  };
}
