/**
 * Bounded in-memory LRU cache. Nothing is persisted: the cache disappears with the process.
 * Entries are bounded by count and by approximate size in bytes.
 */
import type { Clock } from '../time/clock.js';

interface Entry<V> {
  value: V;
  storedAt: number;
  expiresAt: number;
  size: number;
}

export interface CacheHit<V> {
  value: V;
  ageMs: number;
}

export class MemoryCache<V> {
  readonly #entries = new Map<string, Entry<V>>();
  #bytes = 0;

  constructor(
    private readonly clock: Clock,
    private readonly maxEntries = 500,
    private readonly maxBytes = 20 * 1024 * 1024,
  ) {}

  get size(): number {
    return this.#entries.size;
  }

  get bytes(): number {
    return this.#bytes;
  }

  get(key: string): CacheHit<V> | null {
    const entry = this.#entries.get(key);
    if (!entry) return null;
    const now = this.clock.now();
    if (entry.expiresAt <= now) {
      this.#delete(key, entry);
      return null;
    }
    // Refresh LRU position.
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return { value: entry.value, ageMs: now - entry.storedAt };
  }

  set(key: string, value: V, ttlMs: number, size: number): void {
    if (ttlMs <= 0 || size > this.maxBytes) return;
    const existing = this.#entries.get(key);
    if (existing) this.#delete(key, existing);
    const now = this.clock.now();
    this.#entries.set(key, { value, storedAt: now, expiresAt: now + ttlMs, size });
    this.#bytes += size;
    while (this.#entries.size > this.maxEntries || this.#bytes > this.maxBytes) {
      const oldest = this.#entries.keys().next();
      if (oldest.done) break;
      const entry = this.#entries.get(oldest.value);
      if (entry) this.#delete(oldest.value, entry);
    }
  }

  clear(): void {
    this.#entries.clear();
    this.#bytes = 0;
  }

  #delete(key: string, entry: Entry<V>): void {
    this.#entries.delete(key);
    this.#bytes -= entry.size;
  }
}
