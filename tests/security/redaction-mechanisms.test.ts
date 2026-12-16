/**
 * Each redaction mechanism tested on its own, so one mechanism cannot hide a gap in another
 * (exact secrets, credential schemes, JWT pattern, sensitive keys, depth limit), plus the
 * wiring from the API key and token into the redactor and into tool output.
 */
import { describe, expect, it } from 'vitest';
import { Redactor } from '../../src/security/redact.js';
import { json, makeJwt, TEST_API_KEY } from '../helpers/fake-garmin.js';
import { mountAll, ROUTES } from '../helpers/garmin-routes.js';
import { testApp } from '../helpers/test-app.js';

describe('redaction mechanisms in isolation', () => {
  it('masks Authorization values without any registered secret', () => {
    const r = new Redactor();
    expect(r.redactString('Authorization: Token opaque123456')).not.toContain('opaque123456');
    expect(r.redactString('{"authorization":"abc12345"}')).not.toContain('abc12345');
  });

  it('masks credential schemes in any letter case', () => {
    const r = new Redactor();
    for (const text of [
      'ApiKey abc-def.ghi_jkl',
      'Bearer opaque-token.value',
      'bearer opaque-token.value',
      'APIKEY abc-def.ghi_jkl',
    ]) {
      const out = r.redactString(text);
      expect(out, text).not.toMatch(/abc-def|ghi_jkl|opaque-token|token\.value/);
    }
  });

  it('masks every occurrence of a registered secret and its URL-encoded form', () => {
    const r = new Redactor();
    r.addSecret('k3y-xyz!');
    expect(r.redactString('a k3y-xyz! b k3y-xyz!')).toBe('a [REDACTED] b [REDACTED]');
    r.addSecret('sec ret/+=value');
    expect(r.redactString(`q=${encodeURIComponent('sec ret/+=value')}`)).toBe('q=[REDACTED]');
    r.addSecret('short7!');
    expect(r.redactString('short7!')).toBe('short7!');
  });

  it('masks JWTs without any registered secret', () => {
    const r = new Redactor();
    const jwt = makeJwt(2_000_000_000);
    expect(r.redactString(`token was ${jwt}.`)).not.toContain(jwt.split('.')[1]);
  });

  it('masks values of sensitive keys in all common spellings', () => {
    const r = new Redactor();
    const keys = [
      'Cookie',
      'set-cookie',
      'access_token',
      'ACCESS-TOKEN',
      'refresh_token',
      'apiKey',
      'x-api-key',
      'client_secret',
      'apiToken',
      'password',
    ];
    const out = JSON.stringify(r.redactValue(Object.fromEntries(keys.map((k) => [k, `opaque-${k}`]))));
    for (const k of keys) expect(out, k).not.toContain(`opaque-${k}`);
    expect(r.redactValue({ calendarDate: '2026-03-14', steps: 10 })).toEqual({
      calendarDate: '2026-03-14',
      steps: 10,
    });
  });

  it('does not return deeply nested content unredacted', () => {
    const r = new Redactor();
    r.addSecret('opaque-secret-value');
    let value: unknown = { leaf: 'opaque-secret-value' };
    for (let i = 0; i < 25; i++) value = { next: value };
    expect(JSON.stringify(r.redactValue(value))).not.toContain('opaque-secret-value');
  });
});

describe('redaction wiring', () => {
  it('registers the API key and the access token as exact secrets', async () => {
    const t = testApp();
    mountAll(t.garmin);
    expect(t.app.deps.redactor.redactString(TEST_API_KEY)).toBe('[REDACTED]');
    await t.call('get_sleep', { date: '2026-03-14' });
    const token = t.garmin.requests.find((r) => r.headers.get('authorization')?.startsWith('Bearer '));
    const value = token?.headers.get('authorization')?.slice('Bearer '.length) ?? '';
    expect(value.length).toBeGreaterThan(10);
    // Checked against the exact-secret mechanism only: the JWT and scheme patterns do not
    // match a bare token surrounded by letters.
    expect(t.app.deps.redactor.redactString(`x${value}x`)).not.toContain(value);
  });

  it('masks secrets and sensitive keys in raw tool output', async () => {
    const t = testApp({ env: { GARMIN_ALLOW_RAW: 'true' } });
    mountAll(t.garmin);
    t.garmin.on(ROUTES.settings, () =>
      json({ timeZone: 'Europe/Warsaw', password: 'opaque-pass', echo: `key ${TEST_API_KEY}` }),
    );
    const result = await t.call('get_user_settings', { detail: 'raw' });
    const text = result.content[0]?.text ?? '';
    expect(text).not.toContain('opaque-pass');
    expect(text).not.toContain(TEST_API_KEY);
    expect(JSON.stringify(result.structuredContent)).not.toContain(TEST_API_KEY);
  });
});
