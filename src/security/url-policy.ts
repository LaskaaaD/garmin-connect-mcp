/**
 * Network allowlist. The server talks to exactly two hosts, over HTTPS, on the default port.
 * URLs are built only from endpoint templates in the registry; agents never supply URLs,
 * hosts or paths. A custom base URL is deliberately unsupported: it would send the API key
 * to an arbitrary host.
 */
import { GarminError } from '../garmin/errors.js';
import type { Region } from '../config/env.js';

export const ALLOWED_HOSTS: Readonly<Record<Region, string>> = {
  global: 'personal.connectapi.garmin.com',
  cn: 'personal.connectapi.garmin.cn',
};

const ALLOWED_HOST_SET = new Set(Object.values(ALLOWED_HOSTS));
const TEMPLATE = /^\/[A-Za-z0-9_\-/{}.]+$/;
const PATH_PARAM = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
/** Path parameter values are restricted to these characters before encoding. */
const SAFE_PATH_VALUE = /^[A-Za-z0-9_-]{1,64}$/;

export function baseUrl(region: Region): string {
  return `https://${ALLOWED_HOSTS[region]}`;
}

export function assertAllowedUrl(url: URL): void {
  if (
    url.protocol !== 'https:' ||
    !ALLOWED_HOST_SET.has(url.hostname) ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== ''
  ) {
    throw new GarminError('HOST_NOT_ALLOWED', 'Refused to contact a host outside the Garmin allowlist.');
  }
}

export type QueryValue = string | number | boolean | readonly (string | number)[] | undefined;

export function buildUrl(
  region: Region,
  template: string,
  pathParams: Readonly<Record<string, string | number>>,
  query: Readonly<Record<string, QueryValue>> = {},
): URL {
  if (!TEMPLATE.test(template) || template.includes('..') || template.includes('//')) {
    throw new GarminError('INTERNAL_ERROR', 'Invalid endpoint path template.');
  }
  const used = new Set<string>();
  const path = template.replace(PATH_PARAM, (_match, name: string) => {
    const value = pathParams[name];
    if (value === undefined) throw new GarminError('INTERNAL_ERROR', 'Missing path parameter.');
    const text = String(value);
    if (!SAFE_PATH_VALUE.test(text)) {
      throw new GarminError('VALIDATION_ERROR', 'A path parameter contains characters that are not allowed.');
    }
    used.add(name);
    return encodeURIComponent(text);
  });
  if (used.size !== Object.keys(pathParams).length) {
    throw new GarminError('INTERNAL_ERROR', 'Unexpected path parameter.');
  }
  const url = new URL(path, baseUrl(region));
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value as readonly (string | number)[]) url.searchParams.append(key, String(item));
    } else {
      url.searchParams.append(key, String(value));
    }
  }
  assertAllowedUrl(url);
  return url;
}
