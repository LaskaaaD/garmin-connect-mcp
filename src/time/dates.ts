/**
 * Calendar date arithmetic on plain YYYY-MM-DD strings. Dates are converted to an integer
 * "day number" (days since 1970-01-01 in the proleptic Gregorian calendar), which avoids
 * every time zone and DST pitfall: a calendar date has no time zone.
 */

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export type IsoDate = string;

/** True for a well-formed string that names a real calendar day (leap years included). */
export function isValidIsoDate(value: string): boolean {
  return toDayNumber(value) !== null;
}

/** Day number for a valid date, or null when the string is malformed or not a real day. */
export function toDayNumber(value: string): number | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return Math.round(ms / MS_PER_DAY);
}

export function fromDayNumber(dayNumber: number): IsoDate {
  return new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
}

function mustDay(value: IsoDate): number {
  const day = toDayNumber(value);
  if (day === null) throw new RangeError(`Invalid calendar date: ${value}`);
  return day;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(mustDay(date) + days);
}

/** Number of days from `start` to `end` (end - start). */
export function diffDays(start: IsoDate, end: IsoDate): number {
  return mustDay(end) - mustDay(start);
}

/** Inclusive number of calendar days in a range. */
export function rangeLength(start: IsoDate, end: IsoDate): number {
  return diffDays(start, end) + 1;
}

export function compareDates(a: IsoDate, b: IsoDate): number {
  return mustDay(a) - mustDay(b);
}

export function eachDay(start: IsoDate, end: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let day = mustDay(start); day <= mustDay(end); day++) out.push(fromDayNumber(day));
  return out;
}

/** Day of week, 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: IsoDate): number {
  return new Date(mustDay(date) * MS_PER_DAY).getUTCDay();
}
