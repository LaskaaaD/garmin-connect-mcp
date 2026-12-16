import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, type Config } from '../../src/config/env.js';
import { createPolicy } from '../../src/config/policy.js';

const KEY = 'synthetic-key-123456';
const noFiles = { readFile: () => '', fileSize: () => 0 };
const load = (env: Record<string, string>, deps = noFiles): Config => loadConfig(env, deps);
const problems = (env: Record<string, string>, deps = noFiles): string[] => {
  try {
    load(env, deps);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
};

describe('loadConfig', () => {
  it('uses safe defaults', () => {
    const c = load({});
    expect(c.apiKey).toBeNull();
    expect(c.region).toBe('global');
    expect(c.toolsets.has('sensitive_health')).toBe(false);
    expect(c.toolsets.has('files')).toBe(false);
    expect(c.allowLocation || c.allowProfileDetails || c.allowFreeText || c.allowRaw).toBe(false);
    expect(c.cacheEnabled).toBe(true);
    expect(c.maxResponseChars).toBe(40_000);
  });

  it('reads the key from either variable, and accepts identical duplicates', () => {
    expect(load({ GARMIN_API_KEY: KEY }).apiKey).toEqual({ value: KEY, source: 'GARMIN_API_KEY' });
    expect(load({ GARMIN_PERSONAL_API_KEY: KEY }).apiKey?.source).toBe('GARMIN_PERSONAL_API_KEY');
    expect(load({ GARMIN_API_KEY: KEY, GARMIN_PERSONAL_API_KEY: KEY }).apiKey?.value).toBe(KEY);
  });

  it('rejects conflicting key sources without echoing the key', () => {
    const p = problems({ GARMIN_API_KEY: KEY, GARMIN_PERSONAL_API_KEY: `${KEY}x` });
    expect(p.join(' ')).toMatch(/different values/);
    expect(p.join(' ')).not.toContain(KEY);
    expect(problems({ GARMIN_API_KEY: KEY, GARMIN_API_KEY_FILE: '/abs/key' }).join(' ')).toMatch(/not both/);
  });

  it('validates the key format', () => {
    expect(problems({ GARMIN_API_KEY: 'has space inside' }).length).toBeGreaterThan(0);
    expect(problems({ GARMIN_API_KEY: 'x'.repeat(5000) }).length).toBeGreaterThan(0);
  });

  it('reads the key file with size and path checks', () => {
    const abs = process.platform === 'win32' ? 'C:\\keys\\garmin.key' : '/keys/garmin.key';
    expect(
      load({ GARMIN_API_KEY_FILE: abs }, { readFile: () => `${KEY}\n`, fileSize: () => 30 }).apiKey,
    ).toEqual({
      value: KEY,
      source: 'GARMIN_API_KEY_FILE',
    });
    expect(problems({ GARMIN_API_KEY_FILE: 'relative/key' }).join(' ')).toMatch(/absolute/);
    expect(
      problems({ GARMIN_API_KEY_FILE: abs }, { readFile: () => KEY, fileSize: () => 100_000 }).join(' '),
    ).toMatch(/too large/);
    expect(
      problems(
        { GARMIN_API_KEY_FILE: abs },
        {
          readFile: () => {
            throw new Error('ENOENT secret path');
          },
          fileSize: () => 10,
        },
      ).join(' '),
    ).toMatch(/could not be read/);
  });

  it('warns about unknown variables and ignores base URL overrides', () => {
    const c = load({
      GARMIN_API_KEYY: 'value-must-not-appear',
      GARMIN_PERSONAL_API_BASE_URL: 'https://evil.invalid',
    });
    expect(c.warnings.join(' ')).toMatch(/GARMIN_API_KEYY/);
    expect(c.warnings.join(' ')).toMatch(/BASE_URL is ignored/);
    expect(c.warnings.join(' ')).not.toContain('value-must-not-appear');
  });

  it('validates region, time zone, toolsets, numbers and booleans', () => {
    expect(load({ GARMIN_REGION: 'cn' }).region).toBe('cn');
    expect(problems({ GARMIN_REGION: 'eu' }).length).toBe(1);
    expect(problems({ GARMIN_TIMEZONE: 'Nowhere/Land' }).length).toBe(1);
    expect(problems({ GARMIN_TOOLSETS: 'sleep,unknown' }).join(' ')).toMatch(/unknown toolset/);
    expect([...load({ GARMIN_TOOLSETS: 'sleep, composite' }).toolsets].sort()).toEqual([
      'composite',
      'sleep',
    ]);
    expect(load({ GARMIN_TOOLSETS: 'all' }).toolsets.size).toBeGreaterThan(9);
    expect(problems({ GARMIN_MAX_RECORDS: '0' }).length).toBe(1);
    expect(problems({ GARMIN_MAX_RECORDS: 'ten' }).length).toBe(1);
    expect(problems({ GARMIN_ALLOW_LOCATION: 'maybe' }).length).toBe(1);
    expect(load({ GARMIN_ALLOW_LOCATION: 'true' }).allowLocation).toBe(true);
    expect(problems({ GARMIN_TOOLS_DENY: 'get_sleep,Bad-Name' }).length).toBe(1);
  });

  it('enables opt-in toolsets only through their dedicated settings', () => {
    expect(load({ GARMIN_ENABLE_SENSITIVE_HEALTH: 'true' }).toolsets.has('sensitive_health')).toBe(true);
    const abs = process.platform === 'win32' ? 'C:\\exports' : '/exports';
    expect(load({ GARMIN_EXPORT_DIR: abs }).toolsets.has('files')).toBe(true);
    expect(problems({ GARMIN_EXPORT_DIR: 'exports' }).length).toBe(1);
  });
});

describe('policy', () => {
  it('applies deny, allow, opt-in and toolset rules in order', () => {
    const p = createPolicy(
      load({ GARMIN_TOOLS_DENY: 'get_sleep', GARMIN_TOOLS_ALLOW: 'get_sleep,get_hrv,get_capabilities' }),
    );
    expect(p.decide('get_sleep', 'sleep').enabled).toBe(false);
    expect(p.decide('get_sleep', 'sleep', { alwaysOn: true }).enabled).toBe(false);
    expect(p.decide('get_hrv', 'recovery').enabled).toBe(true);
    expect(p.decide('get_steps', 'wellness')).toMatchObject({
      enabled: false,
      reason: expect.stringMatching(/ALLOW/),
    });
    expect(p.decide('get_capabilities', 'composite', { alwaysOn: true }).enabled).toBe(true);

    const d = createPolicy(load({}));
    expect(d.decide('get_menstrual_cycle', 'sensitive_health').reason).toMatch(/SENSITIVE/);
    expect(d.decide('export_activity_file', 'files').reason).toMatch(/EXPORT_DIR/);
    expect(createPolicy(load({ GARMIN_TOOLSETS: 'sleep' })).decide('get_hrv', 'recovery').reason).toMatch(
      /toolset/,
    );
  });

  it('does not let GARMIN_TOOLS_ALLOW bypass the sensitive health opt-in', () => {
    const allowOnly = createPolicy(load({ GARMIN_TOOLS_ALLOW: 'get_menstrual_cycle' }));
    expect(allowOnly.decide('get_menstrual_cycle', 'sensitive_health')).toMatchObject({ enabled: false });
    const optedIn = createPolicy(
      load({ GARMIN_TOOLS_ALLOW: 'get_menstrual_cycle', GARMIN_ENABLE_SENSITIVE_HEALTH: 'true' }),
    );
    expect(optedIn.decide('get_menstrual_cycle', 'sensitive_health')).toMatchObject({ enabled: true });
  });
});
