/**
 * Client-side request pacing. Garmin does not document rate limits for the Personal API,
 * so the defaults are conservative and configurable (GARMIN_REQUESTS_PER_SECOND,
 * GARMIN_MAX_CONCURRENCY). This is a courtesy limit, not a documented quota.
 */
import type { Clock, Sleep } from '../time/clock.js';

export class TokenBucket {
  readonly #ratePerMs: number;
  readonly #capacity: number;
  #tokens: number;
  #updatedAt: number;
  #queue: Promise<void> = Promise.resolve();

  constructor(
    requestsPerSecond: number,
    burst: number,
    private readonly clock: Clock,
    private readonly sleep: Sleep,
  ) {
    this.#ratePerMs = requestsPerSecond / 1000;
    this.#capacity = Math.max(1, burst);
    this.#tokens = this.#capacity;
    this.#updatedAt = clock.now();
  }

  /** Waits until a token is available. Requests are served in FIFO order. */
  acquire(signal?: AbortSignal): Promise<void> {
    const next = this.#queue.then(() => this.#take(signal));
    // Keep the chain alive even if this waiter is aborted.
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #take(signal?: AbortSignal): Promise<void> {
    for (;;) {
      this.#refill();
      if (this.#tokens >= 1) {
        this.#tokens -= 1;
        return;
      }
      const waitMs = Math.ceil((1 - this.#tokens) / this.#ratePerMs);
      await this.sleep(waitMs, signal);
    }
  }

  #refill(): void {
    const now = this.clock.now();
    const elapsed = Math.max(0, now - this.#updatedAt);
    this.#tokens = Math.min(this.#capacity, this.#tokens + elapsed * this.#ratePerMs);
    this.#updatedAt = now;
  }
}

export class Semaphore {
  #available: number;
  readonly #waiters: (() => void)[] = [];

  constructor(max: number) {
    this.#available = Math.max(1, max);
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (this.#available > 0) {
      this.#available -= 1;
      return this.#releaser();
    }
    await new Promise<void>((resolve, reject) => {
      const waiter = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = (): void => {
        const index = this.#waiters.indexOf(waiter);
        if (index >= 0) this.#waiters.splice(index, 1);
        reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      this.#waiters.push(waiter);
    });
    return this.#releaser();
  }

  #releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.#waiters.shift();
      if (next) next();
      else this.#available += 1;
    };
  }
}

/** Combined concurrency + rate limiter used for every upstream request. */
export class RequestLimiter {
  readonly #bucket: TokenBucket;
  readonly #semaphore: Semaphore;

  constructor(options: { requestsPerSecond: number; maxConcurrency: number; clock: Clock; sleep: Sleep }) {
    this.#bucket = new TokenBucket(
      options.requestsPerSecond,
      Math.max(1, Math.ceil(options.requestsPerSecond * 2)),
      options.clock,
      options.sleep,
    );
    this.#semaphore = new Semaphore(options.maxConcurrency);
  }

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.#semaphore.acquire(signal);
    try {
      await this.#bucket.acquire(signal);
      return await task();
    } finally {
      release();
    }
  }
}
