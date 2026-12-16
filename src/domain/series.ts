/**
 * Column-oriented time series helpers. Garmin returns series as rows of [timestamp, value, ...];
 * this server returns them as { t, v } points with an offset timestamp in the user's time zone.
 */
import { instant } from './values.js';

export interface SeriesPoint {
  /** Timestamp with the user's UTC offset. */
  t: string;
  v: number | null;
}

export interface Downsampling {
  method: 'every_nth_point';
  originalPoints: number;
  returnedPoints: number;
}

export interface Series {
  points: SeriesPoint[];
  downsampling: Downsampling | null;
}

type Row = readonly (number | string | null)[];

/**
 * Converts rows to points. `timestampColumn`/`valueColumn` come from Garmin's descriptors.
 * Values below `minValue` (Garmin's negative "no reading" markers) become null.
 */
export function toSeries(
  rows: readonly Row[] | null,
  timestampColumn: number,
  valueColumn: number,
  timeZone: string,
  maxPoints: number,
  minValue = 0,
): Series {
  const points: SeriesPoint[] = [];
  for (const row of rows ?? []) {
    const ts = row[timestampColumn];
    const raw = row[valueColumn];
    if (typeof ts !== 'number') continue;
    const t = instant(ts, timeZone);
    if (t === null) continue;
    const v = typeof raw === 'number' && Number.isFinite(raw) && raw >= minValue ? raw : null;
    points.push({ t, v });
  }
  points.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return downsample(points, maxPoints);
}

/** Keeps evenly spaced points, always including the first and the last. */
export function downsample<T>(
  points: readonly T[],
  maxPoints: number,
): { points: T[]; downsampling: Downsampling | null } {
  if (points.length <= maxPoints || maxPoints < 2) return { points: [...points], downsampling: null };
  const out: T[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const point = points[Math.round(i * step)];
    if (point !== undefined) out.push(point);
  }
  return {
    points: out,
    downsampling: { method: 'every_nth_point', originalPoints: points.length, returnedPoints: out.length },
  };
}

/** Finds a column index by descriptor key, falling back to a default position. */
export function column(
  descriptors: readonly { key: string | null; index: number | null }[] | null,
  key: string,
  fallback: number,
): number {
  const found = descriptors?.find((d) => d.key?.toLowerCase() === key.toLowerCase());
  return found?.index ?? fallback;
}
