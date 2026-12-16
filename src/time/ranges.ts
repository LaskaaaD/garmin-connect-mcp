/** Date range validation and chunking for endpoints with documented maximum range lengths. */
import { addDays, compareDates, isValidIsoDate, rangeLength, type IsoDate } from './dates.js';

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

export type RangeProblem =
  | { kind: 'invalid_date'; field: 'start' | 'end' }
  | { kind: 'reversed' }
  | { kind: 'too_long'; days: number; maxDays: number };

export function checkRange(range: DateRange, maxDays: number): RangeProblem | null {
  if (!isValidIsoDate(range.start)) return { kind: 'invalid_date', field: 'start' };
  if (!isValidIsoDate(range.end)) return { kind: 'invalid_date', field: 'end' };
  if (compareDates(range.start, range.end) > 0) return { kind: 'reversed' };
  const days = rangeLength(range.start, range.end);
  if (days > maxDays) return { kind: 'too_long', days, maxDays };
  return null;
}

/**
 * Splits an inclusive range into consecutive, non-overlapping inclusive chunks of at most
 * `maxDays` days. Chunks are returned oldest first.
 */
export function chunkRange(range: DateRange, maxDays: number): DateRange[] {
  if (!Number.isInteger(maxDays) || maxDays < 1) throw new RangeError('maxDays must be a positive integer');
  const total = rangeLength(range.start, range.end);
  if (total < 1) throw new RangeError('Range end is before start');
  const chunks: DateRange[] = [];
  let cursor = range.start;
  while (compareDates(cursor, range.end) <= 0) {
    const candidateEnd = addDays(cursor, maxDays - 1);
    const end = compareDates(candidateEnd, range.end) > 0 ? range.end : candidateEnd;
    chunks.push({ start: cursor, end });
    cursor = addDays(end, 1);
  }
  return chunks;
}

/** The `days`-long inclusive range that ends on `end`. */
export function trailingRange(end: IsoDate, days: number): DateRange {
  return { start: addDays(end, -(days - 1)), end };
}
