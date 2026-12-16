import { describe, expect, it } from 'vitest';
import {
  addDays,
  compareDates,
  dayOfWeek,
  diffDays,
  eachDay,
  isValidIsoDate,
  rangeLength,
  toDayNumber,
} from '../../src/time/dates.js';
import { checkRange, chunkRange, trailingRange } from '../../src/time/ranges.js';
import {
  formatWithOffset,
  isValidTimeZone,
  localDate,
  normalizeGarminTimeZone,
  offsetMinutes,
} from '../../src/time/timezone.js';
import { abortReason, realSleep } from '../../src/time/clock.js';

describe('dates', () => {
  it('accepts real calendar dates only', () => {
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-1-01')).toBe(false);
    expect(isValidIsoDate('1899-12-31')).toBe(false);
    expect(isValidIsoDate('2026-01-01T00:00')).toBe(false);
    expect(toDayNumber('not a date')).toBeNull();
  });

  it('does calendar arithmetic across month, year and leap boundaries', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(diffDays('2026-01-01', '2026-03-01')).toBe(59);
    expect(rangeLength('2026-03-01', '2026-03-01')).toBe(1);
    expect(compareDates('2026-03-02', '2026-03-01')).toBeGreaterThan(0);
    expect(eachDay('2026-02-27', '2026-03-02')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
    expect(dayOfWeek('2026-03-15')).toBe(0);
  });

  it('throws on arithmetic with invalid dates', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow();
  });
});

describe('ranges', () => {
  it('validates ranges', () => {
    expect(checkRange({ start: '2026-03-01', end: '2026-03-31' }, 31)).toBeNull();
    expect(checkRange({ start: '2026-03-01', end: '2026-04-01' }, 31)).toMatchObject({ kind: 'too_long' });
    expect(checkRange({ start: '2026-03-02', end: '2026-03-01' }, 31)).toMatchObject({ kind: 'reversed' });
    expect(checkRange({ start: '2026-02-30', end: '2026-03-01' }, 31)).toMatchObject({
      kind: 'invalid_date',
    });
  });

  it.each([
    [31, 365, 12],
    [28, 365, 14],
    [364, 365, 2],
    [365, 365, 1],
  ])('splits a %i-day limit over %i days into %i contiguous chunks without overlap', (max, days, count) => {
    const start = '2025-01-01';
    const end = addDays(start, days - 1);
    const chunks = chunkRange({ start, end }, max);
    expect(chunks).toHaveLength(count);
    expect(chunks[0]?.start).toBe(start);
    expect(chunks.at(-1)?.end).toBe(end);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]?.start).toBe(addDays(chunks[i - 1]!.end, 1));
    for (const c of chunks) expect(rangeLength(c.start, c.end)).toBeLessThanOrEqual(max);
    expect(chunks.reduce((acc, c) => acc + rangeLength(c.start, c.end), 0)).toBe(days);
  });

  it('builds trailing ranges', () => {
    expect(trailingRange('2026-03-15', 7)).toEqual({ start: '2026-03-09', end: '2026-03-15' });
  });
});

describe('time zones', () => {
  it('validates and normalizes Garmin time zone values', () => {
    expect(isValidTimeZone('Europe/Warsaw')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(normalizeGarminTimeZone('gmt')).toBe('UTC');
    expect(normalizeGarminTimeZone(' Europe/Warsaw ')).toBe('Europe/Warsaw');
    expect(normalizeGarminTimeZone('nonsense')).toBeNull();
    expect(normalizeGarminTimeZone(null)).toBeNull();
  });

  it('computes the local date around midnight and DST changes', () => {
    // 23:30 UTC on 14 March is 00:30 on 15 March in Warsaw (UTC+1).
    expect(localDate(Date.parse('2026-03-14T23:30:00Z'), 'Europe/Warsaw')).toBe('2026-03-15');
    expect(localDate(Date.parse('2026-03-14T23:30:00Z'), 'America/New_York')).toBe('2026-03-14');
    expect(offsetMinutes(Date.parse('2026-01-15T12:00:00Z'), 'Europe/Warsaw')).toBe(60);
    expect(offsetMinutes(Date.parse('2026-07-15T12:00:00Z'), 'Europe/Warsaw')).toBe(120);
    // Lord Howe Island has a 30-minute DST shift.
    expect(offsetMinutes(Date.parse('2026-01-15T12:00:00Z'), 'Australia/Lord_Howe')).toBe(660);
    expect(offsetMinutes(Date.parse('2026-07-15T12:00:00Z'), 'Australia/Lord_Howe')).toBe(630);
  });

  it('formats instants with the offset', () => {
    expect(formatWithOffset(Date.parse('2026-03-29T00:30:00Z'), 'Europe/Warsaw')).toBe(
      '2026-03-29T01:30:00+01:00',
    );
    expect(formatWithOffset(Date.parse('2026-03-29T01:30:00Z'), 'Europe/Warsaw')).toBe(
      '2026-03-29T03:30:00+02:00',
    );
    expect(formatWithOffset(Date.parse('2026-03-29T01:30:00Z'), 'UTC')).toBe('2026-03-29T01:30:00+00:00');
  });
});

describe('clock', () => {
  it('sleeps and can be aborted', async () => {
    await realSleep(1);
    const controller = new AbortController();
    const pending = realSleep(10_000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(Error);
    expect(abortReason(undefined)).toBeInstanceOf(Error);
  });
});
