/**
 * Per-call context for tool handlers: time zone, "today", gateway access with freshness
 * tracking, normalization context and envelope construction.
 */
import type * as z from 'zod';
import type { Config } from '../config/env.js';
import type { Policy } from '../config/policy.js';
import { createContext, type DetailLevel, type NormalizeContext } from '../domain/context.js';
import {
  SCHEMA_VERSION,
  SOURCE,
  type Envelope,
  type EnvelopeStatus,
  type Period,
  type Section,
  type Truncation,
} from '../domain/envelope.js';
import type { EndpointDefinition } from '../garmin/endpoints/types.js';
import { GarminError } from '../garmin/errors.js';
import type { CallResult, Gateway } from '../garmin/gateway.js';
import type { ResolvedTimeZone, UserContext } from '../garmin/user-context.js';
import type { Logger } from '../logging/logger.js';
import type { ExportResult } from '../security/export-fs.js';
import type { Redactor } from '../security/redact.js';
import type { Clock } from '../time/clock.js';
import { addDays, compareDates, diffDays, type IsoDate } from '../time/dates.js';
import { formatWithOffset } from '../time/timezone.js';
import { pathsOfValues } from '../domain/text.js';

/** Upper bound of upstream requests one tool call may cause (a 366-day trend needs about 31). */
export const MAX_UPSTREAM_REQUESTS_PER_CALL = 80;

export interface ToolDeps {
  config: Config;
  policy: Policy;
  gateway: Gateway;
  user: UserContext;
  clock: Clock;
  logger: Logger;
  redactor: Redactor;
  /** Writes an exported file; injectable so tests can avoid the real file system. */
  exporter?: ActivityExporter;
}

export type ActivityExporter = (
  dir: string,
  activityId: string,
  bytes: Uint8Array,
  maxBytes: number,
) => Promise<ExportResult>;

export class ToolContext {
  readonly deps: ToolDeps;
  readonly signal: AbortSignal | undefined;
  readonly tz: ResolvedTimeZone;
  readonly today: IsoDate;
  readonly startedAt: number;
  readonly #fetches: { fetchedAt: number; fromCache: boolean }[] = [];
  /** Upstream requests this call may cause at most (range chunks included). */
  #requestBudget = MAX_UPSTREAM_REQUESTS_PER_CALL;

  constructor(deps: ToolDeps, tz: ResolvedTimeZone, today: IsoDate, signal: AbortSignal | undefined) {
    this.deps = deps;
    this.tz = tz;
    this.today = today;
    this.signal = signal;
    this.startedAt = deps.clock.now();
  }

  /**
   * @param resolveTimeZone false for tools that never call Garmin: they use the best-known time
   * zone instead of reading the Garmin user settings.
   */
  static async create(
    deps: ToolDeps,
    signal: AbortSignal | undefined,
    resolveTimeZone = true,
  ): Promise<ToolContext> {
    const tz = resolveTimeZone ? await deps.user.resolve(signal) : deps.user.current();
    const today = deps.user.today();
    return new ToolContext(deps, tz, today, signal);
  }

  async call<P extends z.ZodType, S extends z.ZodType>(
    endpoint: EndpointDefinition<P, S>,
    params: z.input<P>,
  ): Promise<CallResult<z.output<S>>> {
    this.#assertOwnerAllowed(endpoint);
    this.#chargeBudget(endpoint, params);
    const result = await this.deps.gateway.call(endpoint, params, { signal: this.signal });
    this.#fetches.push({ fetchedAt: result.fetchedAt, fromCache: result.fromCache });
    return result;
  }

  /**
   * Every endpoint belongs to one atomic tool (the first entry of `tools`). When that tool is
   * listed in GARMIN_TOOLS_DENY, no other tool (a composite report) may read its data either:
   * the deny list is an explicit "do not expose this data" decision. GARMIN_TOOLS_ALLOW and
   * GARMIN_TOOLSETS only choose which tools are visible and do not restrict composite reports.
   */
  #assertOwnerAllowed(endpoint: EndpointDefinition): void {
    const owner = endpoint.tools[0];
    if (owner !== undefined && this.deps.config.toolsDeny.has(owner)) {
      throw new GarminError(
        'DISABLED_BY_POLICY',
        `This data comes from ${owner}, which is listed in GARMIN_TOOLS_DENY.`,
      );
    }
  }

  /**
   * Counts the requests a call can cause (one per range chunk) against a per-tool-call budget,
   * so a single tool call cannot fan out into hundreds of upstream requests. Cached chunks
   * are counted too: the budget is a bound, not a measurement.
   */
  #chargeBudget(endpoint: EndpointDefinition, params: unknown): void {
    let requests = 1;
    const range = endpoint.range;
    if (range && params !== null && typeof params === 'object') {
      const p = params as Record<string, unknown>;
      const start = p[range.startKey];
      const end = p[range.endKey];
      if (typeof start === 'string' && typeof end === 'string') {
        requests = Math.max(1, Math.ceil((diffDays(start, end) + 1) / range.maxDays));
      }
    }
    this.#requestBudget -= requests;
    if (this.#requestBudget < 0) {
      throw new GarminError(
        'RANGE_TOO_LARGE',
        `This request would need more than ${String(MAX_UPSTREAM_REQUESTS_PER_CALL)} Garmin requests. Use a shorter range or fewer metrics.`,
      );
    }
  }

  normalize(detail: DetailLevel = 'summary'): NormalizeContext {
    const p = this.deps.policy;
    return createContext({
      timezone: this.tz.timezone,
      detail,
      allowLocation: p.allowLocation,
      allowProfileDetails: p.allowProfileDetails,
      allowFreeText: p.allowFreeText,
    });
  }

  /** Whether `date` is today or later in the user's time zone (data may still change). */
  isIncomplete(date: IsoDate): boolean {
    return compareDates(date, this.today) >= 0;
  }

  period(range: { date?: IsoDate; startDate?: IsoDate; endDate?: IsoDate }): Period {
    const last = range.endDate ?? range.date;
    const out: Period = { ...range, timezone: this.tz.timezone, timezoneSource: this.tz.source };
    if (last !== undefined) out.complete = !this.isIncomplete(last);
    return out;
  }

  freshness() {
    const now = this.deps.clock.now();
    if (this.#fetches.length === 0) return { oldestFetchAt: null, cacheAgeSeconds: null };
    const oldest = Math.min(...this.#fetches.map((f) => f.fetchedAt));
    return {
      oldestFetchAt: formatWithOffset(oldest, this.tz.timezone),
      cacheAgeSeconds: Math.max(0, Math.round((now - oldest) / 1000)),
    };
  }

  envelope(input: {
    tool: string;
    status: EnvelopeStatus;
    period?: Period;
    detail?: DetailLevel;
    data?: unknown;
    sections?: Record<string, Section>;
    baselineComparison?: unknown;
    reportType?: string;
    disclaimer?: string;
    units: Record<string, string>;
    normalize?: NormalizeContext;
    missingMetrics?: string[];
    warnings?: string[];
    endpointErrors?: Envelope['dataQuality']['endpointErrors'];
    truncated?: Truncation[];
    pagination?: unknown;
    extraFreshness?: { lastDeviceSyncAt?: string | null; syncAgeMinutes?: number; possiblyStale?: boolean };
    /** Overrides the computed list (raw mode marks the whole payload). */
    untrustedTextFields?: string[];
  }): Envelope {
    const warnings = new Set([...(input.warnings ?? []), ...(input.normalize?.warnings ?? [])]);
    if (this.tz.source === 'system_fallback' && input.period) {
      warnings.add(
        'timezone_fallback: the user time zone could not be determined from configuration or Garmin settings; the system time zone was used',
      );
    }
    const env: Envelope = {
      schemaVersion: SCHEMA_VERSION,
      tool: input.tool,
      source: SOURCE,
      status: input.status,
      fetchedAt: formatWithOffset(this.deps.clock.now(), this.tz.timezone),
      dataQuality: {
        missingMetrics: input.missingMetrics ?? [],
        warnings: [...warnings],
        endpointErrors: input.endpointErrors ?? [],
      },
      units: input.units,
      untrustedTextFields:
        input.untrustedTextFields ??
        (input.normalize
          ? pathsOfValues(
              {
                data: input.data,
                sections: input.sections,
                baselineComparison: input.baselineComparison,
              },
              input.normalize.text.values(),
            )
          : []),
    };
    if (input.reportType) env.reportType = input.reportType;
    if (input.disclaimer) env.disclaimer = input.disclaimer;
    if (input.detail) env.detail = input.detail;
    if (input.period) env.period = input.period;
    env.freshness = { ...this.freshness(), ...(input.extraFreshness ?? {}) };
    if (input.data !== undefined) env.data = input.data;
    if (input.sections) env.sections = input.sections;
    if (input.baselineComparison !== undefined) env.baselineComparison = input.baselineComparison;
    if (input.truncated && input.truncated.length > 0) env.truncated = input.truncated;
    if (input.pagination !== undefined) env.pagination = input.pagination;
    return env;
  }

  // ---- Date handling -------------------------------------------------------------------

  /** Resolves a single date (default today). */
  date(value: IsoDate | undefined): IsoDate {
    const d = value ?? this.today;
    this.#checkNotInFuture(d);
    return d;
  }

  /**
   * Resolves a range from startDate/endDate/days. Defaults: end = today, length = defaultDays.
   * Enforces GARMIN_MAX_HISTORY_DAYS and the per-tool maximum.
   */
  range(
    input: { startDate?: IsoDate | undefined; endDate?: IsoDate | undefined; days?: number | undefined },
    defaultDays: number,
    maxDays?: number,
  ): { startDate: IsoDate; endDate: IsoDate } {
    const endDate =
      input.endDate ??
      (input.startDate && input.days ? addDays(input.startDate, input.days - 1) : this.today);
    const startDate = input.startDate ?? addDays(endDate, -((input.days ?? defaultDays) - 1));
    if (compareDates(startDate, endDate) > 0) {
      throw new GarminError('VALIDATION_ERROR', 'startDate must be on or before endDate.');
    }
    const length = diffDays(startDate, endDate) + 1;
    const limit = Math.min(maxDays ?? Number.MAX_SAFE_INTEGER, this.deps.policy.maxHistoryDays);
    if (length > limit) {
      throw new GarminError(
        'RANGE_TOO_LARGE',
        `The requested range is ${String(length)} days; the maximum for this tool is ${String(limit)} days.`,
      );
    }
    this.#checkNotInFuture(endDate);
    return { startDate, endDate };
  }

  /** Dates more than one day ahead of the user's today are rejected (one day allows for time zone skew). */
  #checkNotInFuture(date: IsoDate): void {
    if (diffDays(this.today, date) > 1)
      throw new GarminError('VALIDATION_ERROR', 'The requested date is in the future.');
  }
}
