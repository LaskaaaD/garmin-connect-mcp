import type { DetailLevel } from '../../domain/context.js';
import type { Envelope, Period } from '../../domain/envelope.js';
import { GarminError } from '../../garmin/errors.js';
import type { ToolContext } from '../context.js';

export const RAW_UNITS = { raw: 'unprocessed Garmin response; see the Garmin API documentation for units' };

/** Envelope for detail=raw. Only reachable when GARMIN_ALLOW_RAW=true (the input schema enforces it). */
export function rawEnvelope(
  ctx: ToolContext,
  tool: string,
  period: Period | undefined,
  raw: unknown,
): Envelope {
  return ctx.envelope({
    tool,
    status: raw === null || (Array.isArray(raw) && raw.length === 0) ? 'no_data' : 'ok',
    ...(period ? { period } : {}),
    detail: 'raw',
    data: { raw },
    units: RAW_UNITS,
    warnings: [
      'raw_mode: fields are not filtered for privacy and may include personal, location and free-text data; the GARMIN_ALLOW_LOCATION, GARMIN_ALLOW_PROFILE_DETAILS and GARMIN_ALLOW_FREE_TEXT settings do not apply',
    ],
    // Raw payloads are not sanitized: every string in them is untrusted.
    untrustedTextFields: raw === null ? [] : ['data.raw'],
  });
}

/** True for a range request; throws when `date` is combined with range parameters. */
export function isRangeRequest(args: {
  startDate?: string | undefined;
  endDate?: string | undefined;
  days?: number | undefined;
  date?: string | undefined;
}): boolean {
  const range = args.startDate !== undefined || args.endDate !== undefined || args.days !== undefined;
  if (range && args.date !== undefined) {
    throw new GarminError('VALIDATION_ERROR', 'Use either date or startDate/endDate/days, not both.');
  }
  return range;
}

export function detailOf(value: DetailLevel | undefined): DetailLevel {
  return value ?? 'summary';
}

/**
 * Limits a list to GARMIN_MAX_RECORDS and reports the cut. `items` must be sorted oldest
 * first: the most recent records are kept, because they are the ones agents usually need.
 */
export function limitRecords<T>(items: readonly T[], max: number, path: string) {
  if (items.length <= max) return { items: [...items], truncated: [] };
  return {
    items: items.slice(-max),
    truncated: [{ path, originalCount: items.length, returnedCount: max, reason: 'record_limit' as const }],
  };
}
