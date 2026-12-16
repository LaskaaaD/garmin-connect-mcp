/**
 * Table-driven contract tests over every endpoint in the registry (28/28 documented operations).
 */
import { describe, expect, it } from 'vitest';
import { allEndpoints, endpoints, excludedOperations } from '../../src/garmin/registry.js';
import type { EndpointDefinition } from '../../src/garmin/endpoints/types.js';
import { GarminError } from '../../src/garmin/errors.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { addDays, rangeLength } from '../../src/time/dates.js';
import { json, TOKEN_PATH } from '../helpers/fake-garmin.js';
import { testApp } from '../helpers/test-app.js';

/** Minimal valid logical input per endpoint. */
const INPUT: Record<string, Record<string, unknown>> = {
  'activity.types': {},
  'activity.detail': { activityId: 123 },
  'activity.workouts': { activityId: 123 },
  'activity.search': { start: 0, limit: 10 },
  'activity.file': { activityId: 123 },
  'wellness.activities': { fromDate: '2026-03-01', untilDate: '2026-03-07' },
  hrZones: {},
  fitnessAge: { calendarDate: '2026-03-14' },
  'weight.goals': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'hrv.daily': { calendarDate: '2026-03-14' },
  'hrv.range': { fromDate: '2026-03-01', toDate: '2026-03-07' },
  'vo2max.daily': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'nutrition.daily': { date: '2026-03-14' },
  'menstrual.summary': { calendarDate: '2026-03-14' },
  'menstrual.dayview': { calendarDate: '2026-03-14', todayDate: '2026-03-15' },
  'sleep.daily': { date: '2026-03-14' },
  'sleep.range': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'profile.settings': {},
  'hydration.daily': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'steps.daily': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'stress.daily': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'summary.daily': { calendarDate: '2026-03-14' },
  'summary.range': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'weight.entries': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'weight.range': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'bodyBattery.daily': { startDate: '2026-03-01', endDate: '2026-03-07' },
  'spo2.daily': { calendarDate: '2026-03-14' },
  'heartRate.daily': { date: '2026-03-14' },
};

const jsonEndpoints = allEndpoints.filter((e) => e.response.kind === 'json');
const isArraySchema = (e: EndpointDefinition) => e.spec.response.endsWith('[]');
/** A body with only unknown fields: lenient schemas must accept it (forward compatibility). */
const unknownOnly = (e: EndpointDefinition) => (isArraySchema(e) ? [{ futureField: 1 }] : { futureField: 1 });
const pathPattern = (template: string) => new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`);

describe('registry completeness', () => {
  it('covers all 28 documented operations with unique ids and paths', () => {
    expect(allEndpoints).toHaveLength(28);
    expect(excludedOperations).toHaveLength(0);
    expect(new Set(allEndpoints.map((e) => e.id)).size).toBe(28);
    expect(new Set(allEndpoints.map((e) => `${e.method} ${e.path}`)).size).toBe(28);
    expect(Object.keys(INPUT).sort()).toEqual(allEndpoints.map((e) => e.id).sort());
  });

  it('maps every endpoint to existing tools and every data tool to endpoints', () => {
    const toolNames = new Set(ALL_TOOLS.map((t) => t.name));
    const covered = new Set<string>();
    for (const e of allEndpoints) {
      expect(e.tools.length, e.id).toBeGreaterThan(0);
      for (const t of e.tools) {
        expect(toolNames.has(t), `${e.id} -> ${t}`).toBe(true);
        covered.add(t);
      }
    }
    const atomic = ALL_TOOLS.filter((t) => t.toolset !== 'composite');
    for (const t of atomic) expect(covered.has(t.name), t.name).toBe(true);
  });
});

describe.each(allEndpoints.map((e) => [e.id, e] as const))('endpoint %s', (_id, e) => {
  it('has a consistent definition', () => {
    expect(e.method).toBe('GET');
    expect(e.spec.method).toBe('GET');
    expect(e.spec.path).toBe(e.path);
    expect(e.path).toMatch(/^\/[a-zA-Z0-9/{}._-]+$/);
    expect(e.sensitivity.length).toBeGreaterThan(0);
    expect(e.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(e.summary.length).toBeGreaterThan(10);
    if (e.range) {
      expect(e.merge, 'range endpoints need a merge function').toBeTypeOf('function');
      expect(e.range.maxDays).toBeGreaterThan(0);
    }
    if (e.sensitivity.includes('sensitive')) expect(e.toolset).toBe('sensitive_health');
    // Every parameter the server can send is documented in the spec.
    const sent = e.toRequest(e.params.parse(INPUT[e.id]));
    for (const name of [...Object.keys(sent.pathParams), ...Object.keys(sent.query)]) {
      expect(e.spec.params, `${e.id}: ${name}`).toContain(name);
    }
  });

  it('rejects unknown and malformed parameters', () => {
    expect(e.params.safeParse({ ...INPUT[e.id], notAParam: 1 }).success).toBe(false);
    const dateKey = Object.keys(INPUT[e.id] ?? {}).find((k) => /date/i.test(k));
    if (dateKey) expect(e.params.safeParse({ ...INPUT[e.id], [dateKey]: '2026-02-30' }).success).toBe(false);
    if ('activityId' in (INPUT[e.id] ?? {})) {
      for (const bad of ['1/../x', -1, 1.5, 'abc'])
        expect(e.params.safeParse({ activityId: bad }).success).toBe(false);
    }
  });

  if (e.response.kind === 'json') {
    it('sends an authorized GET to the documented path and accepts unknown fields', async () => {
      const t = testApp();
      t.garmin.on(pathPattern(e.path), unknownOnly(e));
      const result = await t.app.deps.gateway.call(e, INPUT[e.id] as never);
      expect(result.data).not.toBeNull();
      const [req] = t.garmin.dataRequests();
      expect(req).toBeDefined();
      expect(req!.method).toBe('GET');
      expect(req!.host).toBe('personal.connectapi.garmin.com');
      expect(req!.path).toMatch(pathPattern(e.path));
      expect(req!.headers.get('authorization')).toMatch(/^Bearer ey/);
      expect(req!.headers.get('accept')).toBe('application/json');
      expect(t.garmin.calls(TOKEN_PATH)).toHaveLength(1);
    });

    it('treats 204 and empty bodies as no data', async () => {
      const t = testApp();
      t.garmin.on(pathPattern(e.path), () => new Response(null, { status: 204 }));
      expect((await t.app.deps.gateway.call(e, INPUT[e.id] as never)).data).toBeNull();
    });

    it('rejects a body of the wrong shape without echoing it', async () => {
      const t = testApp();
      t.garmin.on(pathPattern(e.path), isArraySchema(e) ? { secretShape: 'leak-me' } : ['leak-me']);
      const error = (await t.app.deps.gateway
        .call(e, INPUT[e.id] as never)
        .catch((x: unknown) => x)) as GarminError;
      expect(error).toBeInstanceOf(GarminError);
      expect(error.code).toBe('UPSTREAM_INVALID_RESPONSE');
      expect(error.message).not.toContain('leak-me');
    });
  }
});

describe('range chunking', () => {
  const ranged = jsonEndpoints.filter((e) => e.range);

  it.each(ranged.map((e) => [e.id, e] as const))(
    '%s splits long ranges into upstream-sized requests',
    async (_id, e) => {
      const r = e.range!;
      const start = '2025-01-01';
      const days = Math.min(r.maxDays * 2 + 3, 800);
      const end = addDays(start, days - 1);
      const t = testApp({ env: { GARMIN_MAX_HISTORY_DAYS: '3660' } });
      t.garmin.on(pathPattern(e.path), unknownOnly(e));
      const input = { ...INPUT[e.id], [r.startKey]: start, [r.endKey]: end };
      const result = await t.app.deps.gateway.call(e, input as never);
      const requests = t.garmin.dataRequests();
      expect(requests).toHaveLength(Math.ceil(days / r.maxDays));
      expect(result.requests).toBe(requests.length);
      // Each request stays within the documented limit.
      for (const req of requests) {
        const dates = [req.path, ...req.query.values()].flatMap((v) => v.match(/\d{4}-\d{2}-\d{2}/g) ?? []);
        expect(dates.length).toBe(2);
        expect(rangeLength(dates[0]!, dates[1]!)).toBeLessThanOrEqual(r.maxDays);
      }
    },
  );
});

describe('gateway cache and deduplication', () => {
  it('deduplicates concurrent identical calls and caches the result', async () => {
    const t = testApp();
    t.garmin.on('/sleep-service/sleep/dailySleep', { calendarDate: '2026-03-10', sleepTimeSeconds: 100 });
    const calls = await Promise.all(
      Array.from({ length: 5 }, () => t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' })),
    );
    expect(t.garmin.dataRequests()).toHaveLength(1);
    expect(calls.every((c) => c.data !== null)).toBe(true);
    const again = await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' });
    expect(again.fromCache).toBe(true);
    expect(t.garmin.dataRequests()).toHaveLength(1);
    const bypass = await t.app.deps.gateway.call(
      endpoints.sleepDaily,
      { date: '2026-03-10' },
      { bypassCache: true },
    );
    expect(bypass.fromCache).toBe(false);
    expect(t.garmin.dataRequests()).toHaveLength(2);
  });

  it('expires today data quickly and older data slowly', async () => {
    const t = testApp();
    t.garmin.on('/sleep-service/sleep/dailySleep', { calendarDate: 'x', sleepTimeSeconds: 100 });
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-15' });
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-01' });
    t.advance(6 * 60_000);
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-15' });
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-01' });
    expect(t.garmin.dataRequests().map((r) => r.query.get('date'))).toEqual([
      '2026-03-15',
      '2026-03-01',
      '2026-03-15',
    ]);
  });

  it('does not cache when disabled and does not cache errors', async () => {
    const t = testApp({ env: { GARMIN_CACHE_ENABLED: 'false' } });
    t.garmin.on('/sleep-service/sleep/dailySleep', (_r: unknown, n: number) =>
      n === 1 ? new Response('', { status: 404 }) : json({ sleepTimeSeconds: 1 }),
    );
    await expect(t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' })).rejects.toThrow();
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' });
    await t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' });
    expect(t.garmin.dataRequests()).toHaveLength(3);
  });

  it('cancels one waiting caller without cancelling the shared request', async () => {
    const t = testApp();
    let release: (r: Response) => void = () => undefined;
    t.garmin.on('/sleep-service/sleep/dailySleep', () => new Promise<Response>((r) => (release = r)));
    const controller = new AbortController();
    const first = t.app.deps.gateway.call(
      endpoints.sleepDaily,
      { date: '2026-03-10' },
      { signal: controller.signal },
    );
    const second = t.app.deps.gateway.call(endpoints.sleepDaily, { date: '2026-03-10' });
    await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await expect(first).rejects.toThrow();
    release(json({ sleepTimeSeconds: 5 }));
    await expect(second).resolves.toMatchObject({ data: { sleepTimeSeconds: 5 } });
  });

  it('downloads binary files without caching', async () => {
    const t = testApp();
    t.garmin.on(
      /\/download-service\/files\/activity\/\d+$/,
      () =>
        new Response(new Uint8Array([0x50, 0x4b, 3, 4, 1]), {
          status: 200,
          headers: { 'content-type': 'application/x-zip-compressed' },
        }),
    );
    const a = await t.app.deps.gateway.download(endpoints.activityFile, { activityId: 5 }, 1024);
    await t.app.deps.gateway.download(endpoints.activityFile, { activityId: 5 }, 1024);
    expect(a).toBeInstanceOf(Uint8Array);
    expect(t.garmin.dataRequests()).toHaveLength(2);
    expect(t.garmin.dataRequests()[0]?.headers.get('accept')).toMatch(/zip/);
    await expect(
      t.app.deps.gateway.download(endpoints.sleepDaily as never, { date: '2026-03-10' }, 10),
    ).rejects.toThrow();
  });
});
