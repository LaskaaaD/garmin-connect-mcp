/**
 * Tool definition and registration. Every tool:
 *  - is registered only if the instance policy enables it,
 *  - validates input with a strict zod schema,
 *  - returns the shared envelope as structuredContent plus a compact JSON text block,
 *  - reports failures as tool errors with a stable code and a safe message (never upstream bodies).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { Config } from '../config/env.js';
import type { Toolset } from '../config/toolsets.js';
import type { Envelope } from '../domain/envelope.js';
import { fitToBudget } from '../domain/fit.js';
import { GarminError, keyMissingError, toGarminError } from '../garmin/errors.js';
import { isoDate } from '../garmin/endpoints/schema.js';
import { ToolContext, type ToolDeps } from './context.js';

export interface ToolDescription {
  purpose: string;
  useWhen: string;
  doNotUseWhen: string;
  returns: string;
  units?: string;
  limits?: string;
  missingData?: string;
  related?: string;
}

export interface ToolSpec<I extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  toolset: Toolset;
  /** Registered regardless of toolsets and the allow list (still subject to the deny list). */
  alwaysOn?: boolean;
  /** Whether the tool needs a Garmin API key. */
  requiresKey?: boolean;
  description: ToolDescription;
  input: (config: Config) => I;
  /** Local write (export). Data tools are read-only. */
  writesFiles?: boolean;
  run: (args: z.output<I>, ctx: ToolContext) => Promise<Envelope>;
}

export function defineTool<I extends z.ZodObject>(spec: ToolSpec<I>): ToolSpec<I> {
  return spec;
}

export function formatDescription(d: ToolDescription): string {
  const parts = [
    d.purpose,
    `Use when: ${d.useWhen}`,
    `Do not use when: ${d.doNotUseWhen}`,
    `Returns: ${d.returns}`,
    d.units ? `Units: ${d.units}` : null,
    d.limits ? `Limits: ${d.limits}` : null,
    // The general rule (missing values are null, never 0) is in the server instructions.
    d.missingData ? `Missing data: ${d.missingData}` : null,
    d.related ? `Related: ${d.related}` : null,
  ];
  return parts.filter((p): p is string => p !== null).join('\n');
}

// ---- Shared input fragments ---------------------------------------------------------------

export const dateInput = isoDate
  .optional()
  .describe('Calendar date YYYY-MM-DD in the user time zone. Default: today.');
export const startDateInput = isoDate.optional().describe('First day of the range, YYYY-MM-DD (inclusive).');
export const endDateInput = isoDate
  .optional()
  .describe('Last day of the range, YYYY-MM-DD (inclusive). Default: today.');
/** `days` for tools whose range always ends at endDate (they have no startDate). */
export const trailingDaysInput = (min: number, max: number, def: number) =>
  z
    .number()
    .int()
    .min(min)
    .max(max)
    .optional()
    .describe(`Number of days ending at endDate (${String(min)}–${String(max)}, default ${String(def)}).`);

export const daysInput = (max: number, def: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(
      `Number of days ending at endDate (default ${String(def)}). Ignored when startDate and endDate are both set.`,
    );

export function detailInput(config: Config) {
  const levels = config.allowRaw
    ? (['summary', 'detailed', 'raw'] as const)
    : (['summary', 'detailed'] as const);
  return z
    .enum(levels)
    .optional()
    .describe(
      config.allowRaw
        ? 'summary (default, compact), detailed (adds time series and components), raw (unprocessed Garmin response; may include personal data).'
        : 'summary (default, compact) or detailed (adds downsampled time series and components).',
    );
}

/**
 * For tools whose output has no detailed variant: only `raw` (with GARMIN_ALLOW_RAW=true)
 * differs from the default, so without raw mode the parameter is not offered at all.
 */
export function rawDetailInput(config: Config): {
  detail: z.ZodOptional<z.ZodEnum<{ summary: 'summary'; raw: 'raw' }>>;
} {
  if (!config.allowRaw) return {} as never;
  return {
    detail: z
      .enum(['summary', 'raw'])
      .optional()
      .describe('summary (default) or raw (unprocessed Garmin response; may include personal data).'),
  };
}

// ---- Output schema -------------------------------------------------------------------------

/** The envelope every successful tool result follows (checked in tests). */
export const envelopeSchema = z.looseObject({
  schemaVersion: z.string(),
  tool: z.string(),
  source: z.string(),
  status: z.enum(['ok', 'partial', 'no_data', 'error']),
  fetchedAt: z.string(),
  dataQuality: z.looseObject({
    missingMetrics: z.array(z.string()),
    warnings: z.array(z.string()),
    endpointErrors: z.array(z.unknown()),
  }),
  units: z.record(z.string(), z.string()),
  untrustedTextFields: z.array(z.string()),
});

// ---- Registration --------------------------------------------------------------------------

export interface RegistrationReport {
  enabled: string[];
  disabled: { name: string; reason: string }[];
}

export function registerTools(
  server: McpServer,
  specs: readonly ToolSpec[],
  deps: ToolDeps,
): RegistrationReport {
  const report: RegistrationReport = { enabled: [], disabled: [] };
  for (const spec of specs) {
    const decision = deps.policy.decide(spec.name, spec.toolset, { alwaysOn: spec.alwaysOn ?? false });
    if (!decision.enabled) {
      report.disabled.push({ name: spec.name, reason: decision.reason ?? 'disabled' });
      continue;
    }
    report.enabled.push(spec.name);
    const input = spec.input(deps.config);
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: formatDescription(spec.description),
        inputSchema: input,
        // No outputSchema: the envelope is the same for every tool and is described once in
        // the server instructions and garmin://docs/overview. Repeating it on every tool cost
        // about a third of the tools/list size. Results still carry structuredContent.
        annotations: {
          title: spec.title,
          readOnlyHint: !spec.writesFiles,
          destructiveHint: false,
          idempotentHint: !spec.writesFiles,
          openWorldHint: spec.requiresKey !== false,
        },
      },
      async (args, ctx) => executeTool(spec, args, deps, ctx.mcpReq.signal),
    );
  }
  return report;
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** Runs a tool and converts the outcome to an MCP result. Exported for tests. */
export async function executeTool(
  spec: ToolSpec,
  args: unknown,
  deps: ToolDeps,
  signal: AbortSignal | undefined,
): Promise<ToolResult> {
  const started = deps.clock.now();
  // A deadline for the whole call: slow upstream requests are abandoned with UPSTREAM_TIMEOUT
  // so composite tools can still return the sections that finished.
  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort(
      new GarminError(
        'UPSTREAM_TIMEOUT',
        'Garmin did not answer within the tool time limit (GARMIN_TOOL_TIMEOUT_MS).',
        { retryable: true },
      ),
    );
  }, deps.config.toolTimeoutMs);
  timer.unref();
  const callSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  try {
    if (spec.requiresKey !== false && !deps.gateway.hasApiKey) {
      throw keyMissingError();
    }
    const ctx = await ToolContext.create(deps, callSignal, spec.requiresKey !== false);
    const envelope = finalizeStatus(await spec.run(args as never, ctx));
    const { envelope: fitted, fits } = fitToBudget(envelope, deps.policy.maxResponseChars);
    if (!fits) {
      throw new GarminError(
        'RESPONSE_TOO_LARGE',
        'The result is larger than GARMIN_MAX_RESPONSE_CHARS even after shortening. Request a shorter range or the summary detail level.',
      );
    }
    if (fitted.truncated?.some((t) => t.reason === 'response_size_limit')) {
      fitted.dataQuality.warnings.push(
        'response_size_limit: some lists or series were shortened to fit GARMIN_MAX_RESPONSE_CHARS; see truncated',
      );
    }
    deps.logger.debug('tool completed', {
      tool: spec.name,
      status: fitted.status,
      ms: deps.clock.now() - started,
    });
    const redacted = deps.redactor.redactValue(fitted) as Record<string, unknown>;
    return { content: [{ type: 'text', text: JSON.stringify(redacted) }], structuredContent: redacted };
  } catch (caught) {
    const error = toGarminError(caught);
    const level = error.code === 'INTERNAL_ERROR' ? 'error' : 'info';
    deps.logger[level]('tool failed', {
      tool: spec.name,
      code: error.code,
      ms: deps.clock.now() - started,
      ...internalErrorFields(caught, deps),
    });
    const body = {
      error: {
        code: error.code,
        message: deps.redactor.redactString(error.message),
        retryable: error.retryable,
        ...(error.retryAfterMs !== undefined
          ? { retryAfterSeconds: Math.ceil(error.retryAfterMs / 1000) }
          : {}),
      },
    };
    return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Final status rules shared by all tools:
 *  - a list cut by GARMIN_MAX_RECORDS makes an ok result partial and adds a warning;
 *  - a composite report in which no section could be built is a tool error, so agents see
 *    one compact error with its code instead of a report full of failed sections.
 */
function finalizeStatus(envelope: Envelope): Envelope {
  const cuts = (envelope.truncated ?? []).filter((t) => t.reason === 'record_limit');
  if (cuts.length > 0) {
    if (envelope.status === 'ok') envelope.status = 'partial';
    for (const t of cuts) {
      envelope.dataQuality.warnings.push(
        `record_limit: ${t.path} returned the most recent ${String(t.returnedCount)} of ${String(t.originalCount)} records (GARMIN_MAX_RECORDS); request a shorter range for older records`,
      );
    }
  }
  if (envelope.sections && envelope.status === 'error') {
    const first = envelope.dataQuality.endpointErrors[0];
    const section = first ? envelope.sections[first.section] : undefined;
    throw new GarminError(
      first?.code ?? 'INTERNAL_ERROR',
      `No part of the report could be built. ${section?.reason ?? ''}`.trim(),
      {
        retryable: first?.retryable ?? false,
        ...(first?.retryAfterSeconds === undefined ? {} : { retryAfterMs: first.retryAfterSeconds * 1000 }),
      },
    );
  }
  return envelope;
}

/** Diagnostic fields for unexpected (non-Garmin) errors, logged to stderr only and redacted. */
export function internalErrorFields(
  caught: unknown,
  deps: Pick<ToolDeps, 'redactor'>,
): Record<string, string> {
  if (caught instanceof GarminError && caught.code !== 'INTERNAL_ERROR') return {};
  const error = caught instanceof Error ? caught : new Error(String(caught));
  const at = error.stack?.split('\n').find((line) => line.trim().startsWith('at ')) ?? '';
  return {
    errorName: error.name,
    errorMessage: deps.redactor.redactString(error.message).slice(0, 300),
    errorAt: deps.redactor.redactString(at.trim()).slice(0, 300),
  };
}
