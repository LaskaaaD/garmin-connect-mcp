/**
 * Partial-failure-tolerant report assembly. Each section runs independently; a failing
 * endpoint marks only its own section and never fails the whole report.
 */
import type { NormalizeContext } from '../../domain/context.js';
import {
  overallStatus,
  sectionFromError,
  type EndpointErrorInfo,
  type Envelope,
  type Period,
  type Section,
  type SectionStatus,
} from '../../domain/envelope.js';
import { GarminError, toGarminError } from '../../garmin/errors.js';
import type { ToolContext } from '../context.js';
import { internalErrorFields } from '../define-tool.js';

export class Report {
  readonly sections: Record<string, Section> = {};
  readonly endpointErrors: EndpointErrorInfo[] = [];
  readonly missing = new Set<string>();
  readonly warnings = new Set<string>();
  /** Unexpected (non-Garmin) errors, kept for the stderr log only. */
  readonly internalErrors: unknown[] = [];
  readonly #sourceFailures = new Map<string, Section>();

  /** Runs `build`; data null or undefined means no_data. */
  async add(
    name: string,
    build: () => Promise<unknown>,
    source: 'garmin' | 'derived' = 'garmin',
  ): Promise<void> {
    try {
      const data = await build();
      if (data === null || data === undefined) {
        this.set(name, { status: 'no_data', source });
      } else {
        this.set(name, { status: 'ok', source, data });
      }
    } catch (error) {
      this.fail(name, error);
    }
  }

  set(name: string, section: Section): void {
    this.sections[name] = section;
    if (section.status === 'no_data' || section.status === 'insufficient_data') this.missing.add(name);
  }

  /** Marks a section as failed. */
  fail(name: string, error: unknown): void {
    this.sections[name] = this.#record(name, error);
  }

  /**
   * Records a failed shared upstream source (for example the daily summaries used by several
   * metrics). It appears in dataQuality.endpointErrors as `source:<name>`; the sections that
   * depend on it use `sourceFailure()`.
   */
  failSource(source: string, error: unknown): void {
    this.#sourceFailures.set(source, this.#record(`source:${source}`, error));
  }

  /** The section to show for data whose shared source failed, if it did. */
  sourceFailure(source: string): Section | undefined {
    const s = this.#sourceFailures.get(source);
    return s ? { ...s } : undefined;
  }

  #record(name: string, error: unknown): Section {
    const garmin = toGarminError(error);
    // A cancelled call is not a section failure: the whole call was cancelled.
    if (garmin.code === 'ABORTED') throw garmin;
    // Data turned off by the configuration is not an error.
    if (garmin.code === 'DISABLED_BY_POLICY') return sectionFromError(error);
    if (!(error instanceof GarminError)) this.internalErrors.push(error);
    this.endpointErrors.push({
      section: name,
      code: garmin.code,
      retryable: garmin.retryable,
      ...(garmin.retryAfterMs === undefined
        ? {}
        : { retryAfterSeconds: Math.ceil(garmin.retryAfterMs / 1000) }),
    });
    return sectionFromError(error);
  }

  status(name: string): SectionStatus | undefined {
    return this.sections[name]?.status;
  }

  /** If every section failed for the same auth reason, surface it as a tool error instead. */
  assertNotAllAuthFailures(): void {
    const all = Object.values(this.sections);
    if (all.length > 0 && all.every((s) => s.status === 'auth_error')) {
      const code = all[0]?.errorCode ?? 'UNAUTHORIZED';
      throw new GarminError(code, all[0]?.reason ?? 'Garmin rejected the credentials.');
    }
  }
}

export const COMPOSITE_DISCLAIMER =
  'Aggregated by this MCP server from Garmin Connect data. It is not a Garmin report (for example not the Garmin Morning Report) and not medical advice.';

export interface CompositeEnvelopeInput {
  tool: string;
  reportType: string;
  period: Period;
  units: Record<string, string>;
  baselineComparison?: unknown;
  normalize?: NormalizeContext;
  extraFreshness?: { lastDeviceSyncAt?: string | null; syncAgeMinutes?: number; possiblyStale?: boolean };
}

/** Builds the envelope for a composite report and derives the overall status from its sections. */
export function compositeEnvelope(ctx: ToolContext, report: Report, input: CompositeEnvelopeInput): Envelope {
  for (const error of report.internalErrors) {
    ctx.deps.logger.error('section failed with an internal error', {
      tool: input.tool,
      ...internalErrorFields(error, ctx.deps),
    });
  }
  report.assertNotAllAuthFailures();
  return ctx.envelope({
    tool: input.tool,
    reportType: input.reportType,
    disclaimer: COMPOSITE_DISCLAIMER,
    status: overallStatus(Object.values(report.sections)),
    period: input.period,
    sections: report.sections,
    ...(input.baselineComparison === undefined ? {} : { baselineComparison: input.baselineComparison }),
    units: input.units,
    ...(input.normalize ? { normalize: input.normalize } : {}),
    missingMetrics: [...report.missing].sort(),
    warnings: [...report.warnings],
    endpointErrors: report.endpointErrors,
    ...(input.extraFreshness ? { extraFreshness: input.extraFreshness } : {}),
  });
}
