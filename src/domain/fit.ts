/**
 * Keeps responses under GARMIN_MAX_RESPONSE_CHARS without ever cutting JSON in the middle.
 * The largest array is shortened first and every cut is reported in `truncated`:
 *  - time series ({t, v} points) are thinned evenly and keep their first and last points,
 *  - lists of dated rows in ascending date order keep their most recent rows,
 *  - other lists keep their first items (for example activities, which are newest first).
 * The truncation report itself counts towards the budget.
 */
import type { Envelope, Truncation } from './envelope.js';
import { downsample } from './series.js';

interface ArrayRef {
  path: string;
  parent: Record<string, unknown> | unknown[];
  key: string | number;
  array: unknown[];
  size: number;
}

const MAX_ROUNDS = 64;

export function fitToBudget(envelope: Envelope, maxChars: number): { envelope: Envelope; fits: boolean } {
  let text = JSON.stringify(envelope);
  if (text.length <= maxChars) return { envelope, fits: true };

  const copy = structuredClone(envelope);
  const existing: Truncation[] = [...(copy.truncated ?? [])];
  const originalCounts = new Map<string, number>();
  const report = (): Truncation[] => [
    ...existing,
    ...[...originalCounts].map(([path, originalCount]) => {
      const current = lookup(copy, path);
      return {
        path,
        originalCount,
        returnedCount: Array.isArray(current) ? current.length : 0,
        reason: 'response_size_limit' as const,
      };
    }),
  ];

  for (let round = 0; round < MAX_ROUNDS && text.length > maxChars; round += 1) {
    const arrays: ArrayRef[] = [];
    const root = copy as unknown as Record<string, unknown>;
    for (const key of ['data', 'sections', 'baselineComparison']) collect(root[key], key, root, key, arrays);
    const target = arrays.filter((a) => a.array.length > 1).sort((a, b) => b.size - a.size)[0];
    if (!target) break;
    const len = target.array.length;
    // Aim for the size that removes the excess (plus a margin for the truncation report),
    // but always shorten by at least one item and never below one item.
    const excess = text.length - maxChars + 200;
    const proportional = Math.floor((len * (target.size - excess)) / target.size);
    const keep = Math.max(1, Math.min(len - 1, proportional));
    if (!originalCounts.has(target.path)) originalCounts.set(target.path, len);
    (target.parent as Record<string | number, unknown>)[target.key] = shorten(target.array, keep);
    copy.truncated = report();
    text = JSON.stringify(copy);
  }

  const truncated = report();
  if (truncated.length > 0) copy.truncated = truncated;
  return { envelope: copy, fits: JSON.stringify(copy).length <= maxChars };
}

function shorten(array: unknown[], keep: number): unknown[] {
  if (isSeries(array)) return downsample(array, Math.max(2, keep)).points;
  if (isAscendingByDate(array)) return array.slice(-keep);
  return array.slice(0, keep);
}

function collect(
  value: unknown,
  path: string,
  parent: ArrayRef['parent'],
  key: string | number,
  out: ArrayRef[],
): void {
  if (Array.isArray(value)) {
    out.push({ path, parent, key, array: value, size: JSON.stringify(value).length });
    value.forEach((item, index) => {
      collect(item, `${path}[${String(index)}]`, value, index, out);
    });
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      collect(v, `${path}.${k}`, value as Record<string, unknown>, k, out);
    }
  }
}

function isSeries(array: readonly unknown[]): array is { t: string; v: number | null }[] {
  const first = array[0];
  return first !== null && typeof first === 'object' && 't' in first && 'v' in first;
}

function dateOf(item: unknown): string | null {
  if (item === null || typeof item !== 'object') return null;
  const row = item as Record<string, unknown>;
  for (const key of ['calendarDate', 'date', 'weekStart']) {
    const v = row[key];
    if (typeof v === 'string') return v;
  }
  return null;
}

/** Rows that carry a calendar date and are sorted oldest first. */
export function isAscendingByDate(array: readonly unknown[]): boolean {
  const first = dateOf(array[0]);
  const last = dateOf(array.at(-1));
  return first !== null && last !== null && first < last;
}

function lookup(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
