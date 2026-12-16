/**
 * Helpers for upstream (Garmin response) schemas.
 *
 * Upstream schemas are deliberately lenient: they list only fields this server uses, every
 * field is optional, and a field with an unexpected type becomes null instead of failing the
 * whole response. Unknown fields are stripped. This keeps the server working when Garmin adds
 * or changes fields, while the output allowlist guarantees new fields never leak.
 */
import * as z from 'zod';
import { isValidIsoDate } from '../../time/dates.js';

/** Optional, nullable field that falls back to null on a type mismatch. */
export function opt<T extends z.ZodType>(schema: T) {
  return schema
    .nullable()
    .optional()
    .transform((value) => value ?? null)
    .catch(null);
}

export const num = opt(z.number());
export const str = opt(z.string().max(20_000));
export const bool = opt(z.boolean());
/** Timestamps arrive either as epoch milliseconds or as ISO-like strings. */
export const timestamp = opt(z.union([z.number(), z.string().max(64)]));
/** A calendar date as a string, or a ConnectDate/ConnectTimestamp object. */
export const connectDate = opt(
  z.union([
    z.string().max(64),
    z.object({ date: opt(z.string().max(64)), localDate: opt(z.string().max(64)) }),
  ]),
);

export function obj<S extends z.ZodRawShape>(shape: S) {
  return opt(z.object(shape));
}

/** Array whose invalid items are dropped instead of failing the whole array. */
export function arr<T extends z.ZodType>(item: T) {
  return opt(
    z
      .array(z.unknown())
      .max(200_000)
      .transform((items) =>
        items.flatMap((entry) => {
          const parsed = item.safeParse(entry);
          return parsed.success ? [parsed.data] : [];
        }),
      ),
  );
}

/** Top-level array response. Invalid items are dropped; a non-array body fails validation. */
export function topArray<T extends z.ZodType>(item: T) {
  return z
    .array(z.unknown())
    .max(200_000)
    .transform((items) =>
      items.flatMap((entry) => {
        const parsed = item.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      }),
    );
}

/**
 * Top-level array or single object response, normalized to an array.
 * A single object must contain at least one known field from `item` so arbitrary unexpected
 * objects still fail validation.
 */
export function topArrayOrObject<T extends z.ZodRawShape>(item: z.ZodObject<T>) {
  const knownKeys = new Set(Object.keys(item.shape));
  const singleObject = z
    .record(z.string(), z.unknown())
    .refine((raw) => Object.keys(raw).some((k) => knownKeys.has(k)), 'Unexpected object shape.')
    .pipe(item)
    .transform((entry) => [entry]);
  return z.union([topArray(item), singleObject]);
}

export function record<T extends z.ZodType>(item: T) {
  return opt(
    z.record(z.string().max(200), z.unknown()).transform((entries) => {
      const out: Record<string, z.output<T>> = {};
      for (const [key, value] of Object.entries(entries)) {
        const parsed = item.safeParse(value);
        if (parsed.success) out[key] = parsed.data;
      }
      return out;
    }),
  );
}

/** Rows of a column-oriented time series (each row is an array of numbers or nulls). */
export const rows = arr(z.array(z.union([z.number(), z.string(), z.null()])).max(32));

// ---- Input parameter schemas (strict) --------------------------------------------------

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD format.')
  .refine(isValidIsoDate, 'Not a real calendar date.');

/** Garmin activity IDs are positive int64 values. Accepted as a number or a digit string. */
export const activityId = z
  .union([
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    z.string().regex(/^[1-9]\d{0,18}$/, 'Activity IDs are positive integers.'),
  ])
  .transform((value) => String(value));
