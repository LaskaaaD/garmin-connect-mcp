import { UntrustedText } from './text.js';

export type DetailLevel = 'summary' | 'detailed' | 'raw';

/** Everything a normalizer needs to know about policy and presentation. */
export interface NormalizeContext {
  timezone: string;
  detail: DetailLevel;
  allowLocation: boolean;
  allowProfileDetails: boolean;
  allowFreeText: boolean;
  /** Maximum points per time series at the detailed level. */
  maxSeriesPoints: number;
  text: UntrustedText;
  warnings: Set<string>;
}

export interface NormalizeOptions {
  timezone: string;
  detail?: DetailLevel;
  allowLocation?: boolean;
  allowProfileDetails?: boolean;
  allowFreeText?: boolean;
  maxSeriesPoints?: number;
}

export function createContext(options: NormalizeOptions): NormalizeContext {
  return {
    timezone: options.timezone,
    detail: options.detail ?? 'summary',
    allowLocation: options.allowLocation ?? false,
    allowProfileDetails: options.allowProfileDetails ?? false,
    allowFreeText: options.allowFreeText ?? false,
    maxSeriesPoints: options.maxSeriesPoints ?? 96,
    text: new UntrustedText(),
    warnings: new Set(),
  };
}
