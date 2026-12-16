/**
 * The response contract shared by every data tool. See docs/agent-guide.md.
 */
import type { ErrorCode } from '../garmin/errors.js';
import { GarminError } from '../garmin/errors.js';
import type { DetailLevel } from './context.js';

export const SCHEMA_VERSION = '1.0';
export const SOURCE = 'garmin_connect_personal_api';

export type EnvelopeStatus = 'ok' | 'partial' | 'no_data' | 'error';

export type SectionStatus =
  | 'ok'
  | 'partial'
  | 'no_data'
  | 'disabled_by_policy'
  | 'upstream_error'
  | 'rate_limited'
  | 'auth_error'
  | 'internal_error'
  | 'insufficient_data';

export interface Section {
  status: SectionStatus;
  /** garmin: values reported by Garmin. derived: computed by this server. */
  source?: 'garmin' | 'derived';
  data?: unknown;
  reason?: string;
  errorCode?: ErrorCode;
}

export interface Period {
  date?: string;
  startDate?: string;
  endDate?: string;
  timezone: string;
  timezoneSource: string;
  /** False when the period includes today, which is still in progress. */
  complete?: boolean;
}

export interface Freshness {
  /** When the oldest data in this response was fetched from Garmin. */
  oldestFetchAt: string | null;
  cacheAgeSeconds: number | null;
  lastDeviceSyncAt?: string | null;
  /** Minutes since the last device sync, when known. */
  syncAgeMinutes?: number;
  possiblyStale?: boolean;
}

export interface EndpointErrorInfo {
  /** The section that failed, or `source:<name>` for a shared upstream source. */
  section: string;
  code: ErrorCode;
  retryable: boolean;
  retryAfterSeconds?: number;
}

export interface DataQuality {
  missingMetrics: string[];
  warnings: string[];
  endpointErrors: EndpointErrorInfo[];
}

export interface Truncation {
  path: string;
  originalCount: number;
  returnedCount: number;
  reason: 'response_size_limit' | 'record_limit';
}

export interface Envelope {
  schemaVersion: string;
  tool: string;
  reportType?: string;
  source: string;
  disclaimer?: string;
  status: EnvelopeStatus;
  detail?: DetailLevel;
  period?: Period;
  fetchedAt: string;
  freshness?: Freshness;
  data?: unknown;
  sections?: Record<string, Section>;
  baselineComparison?: unknown;
  dataQuality: DataQuality;
  units: Record<string, string>;
  untrustedTextFields: string[];
  truncated?: Truncation[];
  pagination?: unknown;
}

const STATUS_BY_CODE: Partial<Record<ErrorCode, SectionStatus>> = {
  RATE_LIMITED: 'rate_limited',
  DISABLED_BY_POLICY: 'disabled_by_policy',
  GARMIN_KEY_MISSING: 'auth_error',
  GARMIN_KEY_INVALID_OR_EXPIRED: 'auth_error',
  UNAUTHORIZED: 'auth_error',
  FORBIDDEN: 'auth_error',
  INTERNAL_ERROR: 'internal_error',
};

export function sectionFromError(error: unknown): Section {
  const garmin = error instanceof GarminError ? error : null;
  const errorCode: ErrorCode = garmin?.code ?? 'INTERNAL_ERROR';
  return {
    status: STATUS_BY_CODE[errorCode] ?? 'upstream_error',
    errorCode,
    reason: garmin?.message ?? 'Unexpected error while building this section.',
  };
}

/** Overall status from section statuses: ok if all ok, no_data if nothing usable, partial otherwise. */
export function overallStatus(sections: readonly Section[]): EnvelopeStatus {
  const relevant = sections.filter((s) => s.status !== 'disabled_by_policy');
  if (relevant.length === 0) return 'no_data';
  if (relevant.every((s) => s.status === 'ok')) return 'ok';
  const usable = relevant.some((s) => s.status === 'ok' || s.status === 'partial');
  if (usable) return 'partial';
  if (relevant.every((s) => s.status === 'no_data' || s.status === 'insufficient_data')) return 'no_data';
  return 'error';
}
