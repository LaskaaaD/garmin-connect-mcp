/**
 * Resolves the user's time zone, which defines "today" and how Garmin calendar dates are read.
 * Order: GARMIN_TIMEZONE, then Garmin user settings, then the process time zone (flagged).
 */
import type { Clock } from '../time/clock.js';
import type { IsoDate } from '../time/dates.js';
import { localDate, normalizeGarminTimeZone, systemTimeZone } from '../time/timezone.js';
import type { Logger } from '../logging/logger.js';
import { userSettings } from './endpoints/health.js';
import type { Gateway } from './gateway.js';

export type TimeZoneSource = 'config' | 'garmin_user_settings' | 'system_fallback';

export interface ResolvedTimeZone {
  timezone: string;
  source: TimeZoneSource;
}

export interface UserContextOptions {
  configuredTimeZone: string | null;
  clock: Clock;
  logger: Logger;
  /** Injected for tests. */
  systemTimeZone?: () => string;
}

const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

export class UserContext {
  readonly #o: UserContextOptions;
  #gateway: Gateway | null = null;
  #resolved: ResolvedTimeZone | null = null;
  #failedAt: number | null = null;
  #inflight: Promise<ResolvedTimeZone> | null = null;

  constructor(options: UserContextOptions) {
    this.#o = options;
    if (options.configuredTimeZone)
      this.#resolved = { timezone: options.configuredTimeZone, source: 'config' };
  }

  attach(gateway: Gateway): void {
    this.#gateway = gateway;
  }

  /** Best-known time zone without any network call. */
  current(): ResolvedTimeZone {
    return this.#resolved ?? this.#fallback();
  }

  /** Today's date in the best-known time zone (no network call). */
  today(): IsoDate {
    return localDate(this.#o.clock.now(), this.current().timezone);
  }

  async resolve(signal?: AbortSignal): Promise<ResolvedTimeZone> {
    if (this.#resolved) return this.#resolved;
    const gateway = this.#gateway;
    if (!gateway?.hasApiKey) return this.#fallback();
    if (this.#failedAt !== null && this.#o.clock.now() - this.#failedAt < RETRY_AFTER_FAILURE_MS)
      return this.#fallback();
    this.#inflight ??= this.#load(gateway).finally(() => {
      this.#inflight = null;
    });
    if (!signal) return this.#inflight;
    const shared = this.#inflight;
    return new Promise<ResolvedTimeZone>((resolve, reject) => {
      const onAbort = (): void => {
        resolve(this.#fallback());
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      shared.then(resolve, reject).finally(() => {
        signal.removeEventListener('abort', onAbort);
      });
    });
  }

  async #load(gateway: Gateway): Promise<ResolvedTimeZone> {
    try {
      const result = await gateway.call(userSettings, {});
      const tz = normalizeGarminTimeZone(result.data?.timeZone ?? null);
      if (tz) {
        this.#resolved = { timezone: tz, source: 'garmin_user_settings' };
        return this.#resolved;
      }
      this.#o.logger.warn('Garmin user settings have no usable time zone; using the system time zone.');
    } catch (error) {
      this.#o.logger.warn(
        'Could not read the time zone from Garmin user settings; using the system time zone.',
        {
          code: error instanceof Error && 'code' in error ? String(error.code) : 'unknown',
        },
      );
    }
    this.#failedAt = this.#o.clock.now();
    return this.#fallback();
  }

  #fallback(): ResolvedTimeZone {
    return { timezone: (this.#o.systemTimeZone ?? systemTimeZone)(), source: 'system_fallback' };
  }
}
