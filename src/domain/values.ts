/**
 * Small, pure value helpers used by normalizers. Missing data stays null: nothing here ever
 * turns a missing value into 0.
 */
import { formatWithOffset } from '../time/timezone.js';

/** Rounds to a fixed number of decimals; null stays null. */
export function round(value: number | null | undefined, decimals = 0): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Garmin uses negative numbers as "no measurement" markers in several series (for example
 * stress -1/-2 and Body Battery gaps). Values below `min` become null.
 */
export function measured(value: number | null | undefined, min = 0): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value < min) return null;
  return value;
}

/** A value on a bounded scale, such as 0–100. Out-of-range values become null. */
export function scaled(value: number | null | undefined, min: number, max: number): number | null {
  const v = measured(value, min);
  return v === null || v > max ? null : v;
}

export function secondsFromMillis(value: number | null | undefined): number | null {
  const v = measured(value);
  return v === null ? null : Math.round(v / 1000);
}

/** A positive integer identifier (activity id). */
export function identifier(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : null;
}

const ISO_LOCAL = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Local wall-clock time without offset ("YYYY-MM-DDTHH:mm:ss").
 * Garmin "*Local" epoch values are local wall time encoded as if it were UTC.
 */
export function localWallTime(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return new Date(value).toISOString().slice(0, 19);
  }
  const match = ISO_LOCAL.exec(value.trim());
  if (!match) return null;
  const time = match[2]?.length === 5 ? `${match[2]}:00` : match[2];
  return `${match[1]}T${time}`;
}

/** Instant formatted in the user's time zone with an explicit offset. Input: epoch ms (UTC) or ISO UTC without offset. */
export function instant(value: number | string | null | undefined, timeZone: string): string | null {
  if (value === null || value === undefined) return null;
  let ms: number;
  if (typeof value === 'number') {
    ms = value;
  } else {
    const wall = localWallTime(value);
    if (wall === null) {
      const parsed = Date.parse(value);
      if (Number.isNaN(parsed)) return null;
      ms = parsed;
    } else {
      ms = Date.parse(`${wall}Z`);
    }
  }
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return formatWithOffset(ms, timeZone);
}

export function epochMillis(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const wall = localWallTime(value);
  const ms = wall === null ? Date.parse(value) : Date.parse(`${wall}Z`);
  return Number.isNaN(ms) ? null : ms;
}

/** A calendar date from a string or a ConnectDate object. */
export function calendarDate(
  value: string | { date: string | null; localDate: string | null } | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === 'string' ? value : (value.localDate ?? value.date);
  if (raw === null) return null;
  const candidate = raw.trim().slice(0, 10);
  return ISO_DATE.test(candidate) ? candidate : null;
}

/** An enum-like code from Garmin (for example "BALANCED"). Anything else is dropped. */
export function code(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return /^[A-Za-z0-9_.-]{1,80}$/.test(trimmed) ? trimmed : null;
}

/** An IANA time zone identifier such as "America/Chicago" (also "UTC", "Etc/GMT+5"). */
export function timeZoneId(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return /^[A-Za-z][A-Za-z0-9_+-]{0,40}(?:\/[A-Za-z0-9_+-]{1,40}){0,2}$/.test(trimmed) ? trimmed : null;
}

/**
 * Body mass values. The spec documents DateWeightDTO masses in kilograms, while Garmin has
 * historically used grams. Values of 1000 or more are treated as grams and converted.
 */
export function massKg(value: number | null | undefined, warnings: Set<string>): number | null {
  const v = measured(value);
  if (v === null || v === 0) return null;
  if (v >= 1000) {
    warnings.add('mass_unit_inferred_grams: a mass value looked like grams and was converted to kilograms');
    return round(v / 1000, 2);
  }
  return round(v, 2);
}

/** Drops null/undefined properties so compact summaries stay small. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (v !== null && v !== undefined) out[key] = v;
  }
  return out as Partial<T>;
}
