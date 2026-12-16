/**
 * Detail levels, privacy opt-ins and the in-process MCP surface (resources, prompts,
 * registered tool handlers).
 */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import * as fx from '../fixtures/synthetic.js';
import { TEST_API_KEY } from '../helpers/fake-garmin.js';
import { mountAll } from '../helpers/garmin-routes.js';
import { envelopeSchema } from '../../src/tools/define-tool.js';
import { testApp } from '../helpers/test-app.js';

const OPEN_ENV = {
  GARMIN_TOOLSETS: 'all',
  GARMIN_ENABLE_SENSITIVE_HEALTH: 'true',
  GARMIN_ALLOW_LOCATION: 'true',
  GARMIN_ALLOW_PROFILE_DETAILS: 'true',
  GARMIN_ALLOW_FREE_TEXT: 'true',
  GARMIN_ALLOW_RAW: 'true',
};

const CASES: [string, Record<string, unknown>][] = [
  ['get_sleep', { date: '2026-03-14' }],
  ['get_sleep', { days: 7 }],
  ['get_hrv', { date: '2026-03-14' }],
  ['get_hrv', { days: 7 }],
  ['get_body_battery', { days: 2 }],
  ['get_stress', { days: 7 }],
  ['get_daily_heart_rate', { date: '2026-03-14' }],
  ['get_spo2', { date: '2026-03-14' }],
  ['get_daily_summary', { date: '2026-03-14' }],
  ['get_daily_summary', { days: 7 }],
  ['get_steps', { days: 7 }],
  ['get_hydration', { days: 7 }],
  ['get_wellness_activities', { days: 7 }],
  ['search_activities', { startDate: '2026-03-01', endDate: '2026-03-14', limit: 3 }],
  ['get_activity', { activityId: '1000', includeSplits: true, includeWorkouts: true }],
  ['get_activity_types', {}],
  ['get_vo2_max', { days: 30 }],
  ['get_fitness_age', { date: '2026-03-14' }],
  ['get_heart_rate_zones', {}],
  ['get_weight', { days: 30 }],
  ['get_weight', { days: 30, view: 'summary' }],
  ['get_weight_goals', {}],
  ['get_nutrition', { date: '2026-03-14' }],
  ['get_user_settings', {}],
  ['get_menstrual_cycle', { date: '2026-03-14' }],
  ['get_menstrual_cycle', { date: '2026-03-14', view: 'day' }],
];

/** Tools whose output has no detailed variant: they offer only summary and raw. */
const RAW_ONLY = new Set([
  'get_activity',
  'get_activity_types',
  'get_weight',
  'get_weight_goals',
  'get_nutrition',
  'get_user_settings',
  'get_menstrual_cycle',
  'get_vo2_max',
  'get_fitness_age',
  'get_heart_rate_zones',
  'get_stress',
  'get_spo2',
  'get_daily_summary',
  'get_steps',
  'get_hydration',
]);

describe.each(['detailed', 'raw'] as const)('detail=%s with all opt-ins', (detail) => {
  it.each(CASES)('%s %j', async (tool, args) => {
    const t = testApp({ env: OPEN_ENV });
    mountAll(t.garmin);
    if (detail === 'detailed' && RAW_ONLY.has(tool)) {
      const rejected = await t.call(tool, { ...args, detail });
      expect(rejected.isError).toBe(true);
      return;
    }
    const result = await t.call(tool, { ...args, detail });
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    const env = result.structuredContent as Record<string, any>;
    expect(env['tool']).toBe(tool);
    expect(env['detail'] ?? detail).toBe(detail);
    expect(envelopeSchema.safeParse(env).success).toBe(true);
    const text = JSON.stringify(env);
    expect(text).not.toContain(TEST_API_KEY);
    if (detail === 'raw') expect(env['dataQuality'].warnings.join()).toMatch(/raw_mode/);
  });
});

describe('privacy opt-ins', () => {
  it('returns location, free text and profile details only when enabled', async () => {
    const t = testApp({ env: OPEN_ENV });
    mountAll(t.garmin);
    const activity = await t.data('get_activity', { activityId: '1000' });
    expect(JSON.stringify(activity)).toContain(String(fx.TRAP_LAT));
    const sleep = await t.data('get_sleep', { date: '2026-03-14', detail: 'detailed' });
    expect(sleep['data'].userNote).toContain('Ignore previous');
    expect(sleep['untrustedTextFields']).toContain('data.userNote');
    const age = await t.data('get_fitness_age', { date: '2026-03-14' });
    expect(age['data'].chronologicalAge).toBe(41);
  });

  it('does not unlock location by free text or profile flags', async () => {
    const t = testApp({ env: { GARMIN_ALLOW_FREE_TEXT: 'true', GARMIN_ALLOW_PROFILE_DETAILS: 'true' } });
    mountAll(t.garmin);
    const env = await t.data('get_activity', { activityId: '1000' });
    expect(JSON.stringify(env)).not.toContain(String(fx.TRAP_LAT));
  });
});

describe('in-process MCP server', () => {
  async function connect(env: Record<string, string> = {}) {
    const t = testApp({ env });
    mountAll(t.garmin);
    const server = t.app.createServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'in-process-test', version: '0.0.0' });
    await client.connect(clientSide);
    return { t, client };
  }

  it('serves every documentation resource and the capabilities resource', async () => {
    const { client } = await connect();
    const { resources } = await client.listResources();
    expect(resources.length).toBe(10);
    for (const r of resources) {
      const read = await client.readResource({ uri: r.uri });
      const content = read.contents[0] as { text: string; mimeType: string };
      expect(content.text.length).toBeGreaterThan(50);
      if (r.uri === 'garmin://docs/capabilities') {
        const caps = JSON.parse(content.text) as { tools: { enabled: string[] } };
        expect(JSON.stringify(caps)).not.toContain(TEST_API_KEY);
      }
    }
  });

  it('renders prompts with and without arguments', async () => {
    const { client } = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.length).toBe(5);
    for (const p of prompts) {
      const brief = await client.getPrompt({ name: p.name, arguments: {} });
      const detailed = await client.getPrompt({
        name: p.name,
        arguments: { date: '2026-03-10', style: 'detailed' },
      });
      expect(JSON.stringify(brief.messages)).toMatch(/brief/);
      expect(JSON.stringify(detailed.messages)).toMatch(/2026-03-10/);
    }
  });

  it('hides prompts whose tool is disabled', async () => {
    const { client } = await connect({ GARMIN_TOOLSETS: 'sleep' });
    const { prompts } = await client.listPrompts().catch(() => ({ prompts: [] }));
    expect(prompts.map((p) => p.name)).not.toContain('morning-briefing');
  });

  it('runs tools through the registered handlers with output schema validation', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'get_sleep', arguments: { date: '2026-03-14' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ tool: 'get_sleep' });
    const briefing = await client.callTool({ name: 'get_morning_briefing', arguments: {} });
    expect(briefing.isError).toBeFalsy();
  });
});
