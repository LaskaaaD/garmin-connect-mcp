import { describe, expect, it } from 'vitest';
import { MemoryCache } from '../../src/cache/memory-cache.js';
import { RequestLimiter, Semaphore, TokenBucket } from '../../src/garmin/rate-limit.js';
import { backoffDelay, parseRetryAfter } from '../../src/garmin/retry.js';
import {
  errorForStatus,
  GarminError,
  isAbortError,
  keyMissingError,
  toGarminError,
} from '../../src/garmin/errors.js';
import { raceAbort } from '../../src/util/abort.js';

function fakeTime() {
  let now = 0;
  return {
    clock: { now: () => now },
    sleep: async (ms: number) => {
      now += ms;
    },
    advance: (ms: number) => (now += ms),
  };
}

describe('retry helpers', () => {
  it('computes full-jitter backoff within bounds', () => {
    expect(backoffDelay(0, () => 0.5)).toBe(150);
    expect(backoffDelay(1, () => 1)).toBeLessThanOrEqual(600);
    expect(backoffDelay(10, () => 0.999)).toBeLessThanOrEqual(4000);
    expect(backoffDelay(3, () => 0)).toBe(0);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('5', 0)).toBe(5000);
    expect(parseRetryAfter(null, 0)).toBeUndefined();
    expect(parseRetryAfter('soon', 0)).toBeUndefined();
    const now = Date.parse('2026-03-15T08:00:00Z');
    expect(parseRetryAfter('Sun, 15 Mar 2026 08:00:10 GMT', now)).toBe(10_000);
    expect(parseRetryAfter('Sun, 15 Mar 2026 07:00:00 GMT', now)).toBe(0);
  });
});

describe('rate limiting', () => {
  it('token bucket allows a burst then paces requests', async () => {
    const t = fakeTime();
    const bucket = new TokenBucket(2, 2, t.clock, t.sleep);
    await bucket.acquire();
    await bucket.acquire();
    const before = t.clock.now();
    await bucket.acquire();
    expect(t.clock.now() - before).toBeGreaterThanOrEqual(499);
  });

  it('semaphore limits concurrency and supports abort', async () => {
    const s = new Semaphore(1);
    const release = await s.acquire();
    const controller = new AbortController();
    const waiting = s.acquire(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow();
    release();
    const again = await s.acquire();
    again();
  });

  it('runs tasks with bounded concurrency', async () => {
    const t = fakeTime();
    const limiter = new RequestLimiter({
      requestsPerSecond: 100,
      maxConcurrency: 2,
      clock: t.clock,
      sleep: t.sleep,
    });
    let active = 0;
    let peak = 0;
    const task = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return 1;
    };
    const results = await Promise.all(Array.from({ length: 6 }, () => limiter.run(task)));
    expect(results).toEqual([1, 1, 1, 1, 1, 1]);
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe('MemoryCache', () => {
  it('expires entries by TTL and reports age', () => {
    const t = fakeTime();
    const cache = new MemoryCache<string>(t.clock, 10, 1000);
    cache.set('a', 'A', 100, 1);
    t.advance(50);
    expect(cache.get('a')).toEqual({ value: 'A', ageMs: 50 });
    t.advance(60);
    expect(cache.get('a')).toBeNull();
  });

  it('evicts least recently used entries by count and size', () => {
    const t = fakeTime();
    const cache = new MemoryCache<string>(t.clock, 2, 100);
    cache.set('a', 'A', 1000, 10);
    cache.set('b', 'B', 1000, 10);
    cache.get('a');
    cache.set('c', 'C', 1000, 10);
    expect(cache.get('b')).toBeNull();
    expect(cache.get('a')).not.toBeNull();
    cache.set('big', 'X', 1000, 95);
    expect(cache.get('a')).toBeNull();
    cache.set('huge', 'Y', 1000, 1000);
    expect(cache.get('huge')).toBeNull();
    cache.clear();
    expect(cache.get('big')).toBeNull();
  });
});

describe('errors and abort helpers', () => {
  it('classifies errors', () => {
    expect(errorForStatus(429, 'x', 1000)).toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
      retryAfterMs: 1000,
    });
    expect(errorForStatus(502, 'x').retryable).toBe(true);
    expect(errorForStatus(500, 'x').retryable).toBe(false);
    expect(keyMissingError().message).toMatch(/GARMIN_API_KEY/);
    expect(toGarminError(new Error('boom: secret')).message).not.toContain('secret');
    expect(toGarminError(new DOMException('x', 'AbortError')).code).toBe('ABORTED');
    expect(isAbortError(new Error('x'))).toBe(false);
    const g = new GarminError('NOT_FOUND', 'x');
    expect(toGarminError(g)).toBe(g);
  });

  it('races a promise against an abort signal', async () => {
    await expect(raceAbort(Promise.resolve(1), undefined)).resolves.toBe(1);
    const c = new AbortController();
    const pending = raceAbort(new Promise(() => undefined), c.signal);
    c.abort();
    await expect(pending).rejects.toThrow();
    await expect(raceAbort(Promise.resolve(1), c.signal)).rejects.toThrow();
  });
});
