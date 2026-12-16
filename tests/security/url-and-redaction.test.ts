import { describe, expect, it } from 'vitest';
import { GarminError } from '../../src/garmin/errors.js';
import { createLogger } from '../../src/logging/logger.js';
import { Redactor } from '../../src/security/redact.js';
import { ALLOWED_HOSTS, assertAllowedUrl, baseUrl, buildUrl } from '../../src/security/url-policy.js';
import { makeJwt } from '../helpers/fake-garmin.js';

describe('URL policy', () => {
  it('builds URLs only on the allowlisted hosts', () => {
    expect(baseUrl('global')).toBe('https://personal.connectapi.garmin.com');
    expect(baseUrl('cn')).toBe('https://personal.connectapi.garmin.cn');
    const url = buildUrl(
      'global',
      '/hrv-service/hrv/{calendarDate}',
      { calendarDate: '2026-03-15' },
      { a: 'x y', list: ['A', 'B'], skip: undefined },
    );
    expect(url.href).toBe(
      'https://personal.connectapi.garmin.com/hrv-service/hrv/2026-03-15?a=x+y&list=A&list=B',
    );
  });

  it.each([
    '1/../../x',
    '..',
    'http://evil.invalid',
    '12%2F34',
    '1 2',
    'ą',
    '../etc/passwd',
    '1?x=1',
    '1#f',
    'a'.repeat(65),
  ])('rejects unsafe path parameter %j', (value) => {
    expect(() =>
      buildUrl('global', '/activity-service/activity/{activityId}', { activityId: value }),
    ).toThrow(GarminError);
  });

  it('rejects bad templates and parameter mismatches', () => {
    expect(() => buildUrl('global', '/a/../b', {})).toThrow();
    expect(() => buildUrl('global', '//evil.invalid/x', {})).toThrow();
    expect(() => buildUrl('global', '/a/{id}', {})).toThrow();
    expect(() => buildUrl('global', '/a', { extra: '1' })).toThrow();
  });

  it.each([
    'http://personal.connectapi.garmin.com/x',
    'https://evil.invalid/x',
    'https://personal.connectapi.garmin.com.evil.invalid/x',
    'https://personal.connectapi.garmin.com:8443/x',
    'https://user:pass@personal.connectapi.garmin.com/x',
    'https://personal.connectapi.garmin.com/x#frag',
    // Look-alikes that a suffix or prefix check would let through.
    'https://evil-personal.connectapi.garmin.com/x',
    'https://xpersonal.connectapi.garmin.com/x',
    'https://connectapi.garmin.com/x',
    'https://garmin.com/x',
    'https://sub.personal.connectapi.garmin.com/x',
    'https://personal.connectapi.garmin.cn.evil.invalid/x',
  ])('blocks %s', (href) => {
    expect(() => assertAllowedUrl(new URL(href))).toThrow(GarminError);
  });

  it('allows exactly the two documented Personal API hosts', () => {
    expect(new Set(Object.values(ALLOWED_HOSTS))).toEqual(
      new Set(['personal.connectapi.garmin.com', 'personal.connectapi.garmin.cn']),
    );
    for (const host of Object.values(ALLOWED_HOSTS)) {
      expect(() => assertAllowedUrl(new URL(`https://${host}/x`))).not.toThrow();
    }
  });
});

describe('Redactor', () => {
  const key = 'synthetic-api-key-abcdef';
  const jwt = makeJwt(2_000_000_000);

  it('removes registered secrets, credential schemes and JWTs from strings', () => {
    const r = new Redactor();
    r.addSecret(key);
    r.addSecret('short');
    const text = `key=${key} Authorization: Bearer ${jwt} ApiKey ${key} token ${jwt} short`;
    const out = r.redactString(text);
    expect(out).not.toContain(key);
    expect(out).not.toContain(jwt);
    expect(out).toContain('short');
    r.removeSecret(key);
    expect(r.redactString(key)).toBe(key);
  });

  it('masks sensitive keys in nested values', () => {
    const r = new Redactor();
    const out = r.redactValue({
      headers: { Authorization: 'x', 'api-key': 'y' },
      list: [{ token: 'z', ok: 1 }],
      password: 'p',
    });
    expect(JSON.stringify(out)).not.toMatch(/"x"|"y"|"z"|"p"/);
    expect(out).toMatchObject({ list: [{ ok: 1 }] });
  });

  it('logs JSON lines to the sink with redaction, also at debug level', () => {
    const lines: string[] = [];
    const r = new Redactor();
    r.addSecret(key);
    const logger = createLogger({
      level: 'debug',
      redactor: r,
      sink: { write: (l) => lines.push(l) },
      now: () => new Date(0),
    });
    logger.debug('request', { header: `ApiKey ${key}`, endpoint: 'sleep.daily' });
    logger.info(`token ${jwt}`);
    const all = lines.join('');
    expect(all).not.toContain(key);
    expect(all).not.toContain(jwt);
    for (const line of lines) expect(() => JSON.parse(line) as unknown).not.toThrow();
  });

  it('respects the log level', () => {
    const lines: string[] = [];
    const logger = createLogger({ level: 'warn', sink: { write: (l) => lines.push(l) } });
    logger.info('hidden');
    logger.debug('hidden');
    logger.warn('shown');
    logger.error('shown');
    expect(lines).toHaveLength(2);
  });
});
