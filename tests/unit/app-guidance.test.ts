import { describe, expect, it } from 'vitest';
import { runDoctor } from '../../src/cli/doctor.js';
import { METRICS, OVERVIEW, PRIVACY, LIMITATIONS, WORKFLOWS } from '../../src/mcp/docs.js';
import { INSTRUCTIONS, PROMPTS } from '../../src/mcp/guidance.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { FakeGarmin, TEST_API_KEY } from '../helpers/fake-garmin.js';
import { mountAll } from '../helpers/garmin-routes.js';
import { NOW, testApp } from '../helpers/test-app.js';

describe('tool descriptions', () => {
  it.each(ALL_TOOLS.map((t) => [t.name, t] as const))(
    '%s follows the description template',
    (_name, tool) => {
      const d = tool.description;
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
      expect(d.purpose.length).toBeGreaterThan(20);
      expect(d.useWhen.length).toBeGreaterThan(10);
      expect(d.returns.length).toBeGreaterThan(10);
      expect(tool.title.length).toBeGreaterThan(2);
      if (d.related) {
        const refs = d.related.split(',').map((s) => s.trim());
        for (const ref of refs.filter((r) => /^[a-z_]+$/.test(r) && r !== 'none')) {
          expect(
            ALL_TOOLS.some((t) => t.name === ref),
            `${tool.name} relates to ${ref}`,
          ).toBe(true);
        }
      }
    },
  );

  it('tool names are unique', () => {
    expect(new Set(ALL_TOOLS.map((t) => t.name)).size).toBe(ALL_TOOLS.length);
  });
});

describe('agent guidance', () => {
  it('keeps instructions short and covers the key rules', () => {
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(2048);
    for (const phrase of [/composite/i, /status/i, /untrusted/i, /medical/i, /garmin:\/\/docs/])
      expect(INSTRUCTIONS).toMatch(phrase);
  });

  it('prompts reference existing tools and workflows', () => {
    for (const p of PROMPTS) {
      expect(
        ALL_TOOLS.some((t) => t.name === p.tool),
        p.name,
      ).toBe(true);
      expect(WORKFLOWS[p.workflow], p.name).toBeDefined();
    }
  });

  it('documentation contains no secrets, personal data or tool names that do not exist', () => {
    const docs = [
      OVERVIEW,
      METRICS,
      PRIVACY,
      LIMITATIONS,
      INSTRUCTIONS,
      ...Object.values(WORKFLOWS).map((w) => w.text),
    ].join('\n');
    expect(docs).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}|@[a-z0-9-]+\.(com|pl|org)|ApiKey [A-Za-z0-9]/);
    const names = new Set(ALL_TOOLS.map((t) => t.name));
    for (const m of docs.matchAll(
      /\b(get_[a-z0-9_]+|search_activities|compare_periods|export_activity_file)\b/g,
    )) {
      expect(names.has(m[1]!), m[1]).toBe(true);
    }
  });

  it('creates a server with resources and prompts without a key', () => {
    const t = testApp({ withKey: false });
    expect(() => t.app.createServer()).not.toThrow();
    expect(t.app.lastRegistration()?.enabled).toContain('get_capabilities');
  });
});

describe('user time zone', () => {
  it('uses the Garmin user settings when no time zone is configured', async () => {
    const t = testApp({ env: { GARMIN_TIMEZONE: undefined } });
    mountAll(t.garmin);
    t.garmin.on('/userprofile-service/userprofile/settings', { timeZone: 'America/New_York' });
    const env = await t.data('get_sleep', { date: '2026-03-14' });
    expect(env['period']).toMatchObject({
      timezone: 'America/New_York',
      timezoneSource: 'garmin_user_settings',
    });
    await t.data('get_hrv', { date: '2026-03-14' });
    expect(t.garmin.calls('/userprofile-service/userprofile/settings')).toHaveLength(1);
  });

  it('falls back to the system time zone and warns', async () => {
    const t = testApp({ env: { GARMIN_TIMEZONE: undefined } });
    mountAll(t.garmin);
    t.garmin.on('/userprofile-service/userprofile/settings', () => new Response('', { status: 500 }));
    const env = await t.data('get_sleep', { date: '2026-03-14' });
    expect(env['period']).toMatchObject({ timezone: 'UTC', timezoneSource: 'system_fallback' });
    expect(env['dataQuality'].warnings.join()).toMatch(/timezone_fallback/);
    // A failure is not retried for a while.
    await t.data('get_sleep', { date: '2026-03-13' });
    expect(t.garmin.calls('/userprofile-service/userprofile/settings').length).toBeLessThanOrEqual(3);
  });

  it('falls back when the settings have no usable time zone', async () => {
    const t = testApp({ env: { GARMIN_TIMEZONE: undefined } });
    mountAll(t.garmin);
    t.garmin.on('/userprofile-service/userprofile/settings', { timeZone: 'Not/AZone' });
    const env = await t.data('get_sleep', { date: '2026-03-14' });
    expect(env['period'].timezoneSource).toBe('system_fallback');
    expect(t.logs.join('')).toMatch(/no usable time zone/);
  });

  it('uses the fallback for a cancelled caller without breaking the shared lookup', async () => {
    const t = testApp({ env: { GARMIN_TIMEZONE: undefined } });
    let release: (r: Response) => void = () => undefined;
    t.garmin.on(
      '/userprofile-service/userprofile/settings',
      () => new Promise<Response>((r) => (release = r)),
    );
    const user = t.app.deps.user;
    const controller = new AbortController();
    const cancelled = user.resolve(controller.signal);
    const waiting = user.resolve();
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    expect((await cancelled).source).toBe('system_fallback');
    release(
      new Response(JSON.stringify({ timeZone: 'Asia/Tokyo' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(await waiting).toEqual({ timezone: 'Asia/Tokyo', source: 'garmin_user_settings' });
    const aborted = new AbortController();
    aborted.abort();
    expect((await user.resolve(aborted.signal)).timezone).toBe('Asia/Tokyo');
  });

  it('computes "today" in the user time zone', async () => {
    // 23:30 UTC on 14 March is already 15 March in Warsaw.
    const t = testApp({ now: Date.parse('2026-03-14T23:30:00Z') });
    mountAll(t.garmin);
    const env = await t.data('get_morning_briefing', {});
    expect(env['period'].date).toBe('2026-03-15');
    expect(NOW).toBeGreaterThan(0);
  });
});

describe('doctor', () => {
  const run = async (env: Record<string, string>, checkConnection = false, garmin?: FakeGarmin) => {
    const lines: string[] = [];
    const code = await runDoctor(
      { env, out: (l) => lines.push(l), ...(garmin ? { fetch: garmin.fetch } : {}) },
      { checkConnection },
    );
    return { code, text: lines.join('\n') };
  };

  it('reports configuration without revealing the key', async () => {
    const { code, text } = await run({ GARMIN_API_KEY: TEST_API_KEY });
    expect(code).toBe(0);
    expect(text).toMatch(/api key: set \(from GARMIN_API_KEY\)/);
    expect(text).not.toContain(TEST_API_KEY);
  });

  it('fails on invalid configuration', async () => {
    const { code, text } = await run({ GARMIN_REGION: 'mars' });
    expect(code).toBe(1);
    expect(text).toMatch(/INVALID/);
  });

  it('checks the connection with an injected API', async () => {
    const garmin = mountAll(new FakeGarmin(() => Date.now()));
    expect((await run({ GARMIN_API_KEY: TEST_API_KEY }, true, garmin)).text).toMatch(/connection: OK/);
    const bad = await run({ GARMIN_API_KEY: 'bad-key-0000000000' }, true, garmin);
    expect(bad.code).toBe(1);
    expect(bad.text).toMatch(/GARMIN_KEY_INVALID_OR_EXPIRED/);
    expect(bad.text).not.toContain('bad-key-0000000000');
    expect((await run({}, true)).text).toMatch(/skipped/);
  });
});
