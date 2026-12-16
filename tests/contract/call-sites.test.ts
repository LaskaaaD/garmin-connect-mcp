/**
 * The registry's `tools` list of every endpoint must match the tools that really call it,
 * because the first entry (the owning atomic tool) decides what GARMIN_TOOLS_DENY blocks
 * in composite reports. Call sites are recorded by running every tool against the fake API.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { allEndpoints } from '../../src/garmin/registry.js';
import { ToolContext } from '../../src/tools/context.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { mountAll } from '../helpers/garmin-routes.js';
import { testApp } from '../helpers/test-app.js';

const ARGS: Record<string, Record<string, unknown>[]> = {
  get_activity: [{ activityId: '1000', includeWorkouts: true }],
  export_activity_file: [{ activityId: '1000' }],
  get_daily_summary: [{ date: '2026-03-14' }, { days: 7 }],
  get_sleep: [{ date: '2026-03-14' }, { days: 7 }],
  get_hrv: [{ date: '2026-03-14' }, { days: 7 }],
  get_weight: [{ days: 7 }, { days: 7, view: 'summary' }],
  get_menstrual_cycle: [{}, { view: 'day' }],
  get_training_overview: [{}, { includeRecovery: true }],
  compare_periods: [
    {
      periodA: { startDate: '2026-02-01', endDate: '2026-02-14' },
      periodB: { startDate: '2026-02-15', endDate: '2026-02-28' },
      metrics: ['steps', 'hrv_last_night', 'sleep_score', 'weight', 'stress'],
    },
  ],
  get_health_trends: [
    {
      days: 28,
      metrics: ['steps', 'hrv_last_night', 'sleep_score', 'weight', 'stress', 'resting_heart_rate'],
    },
  ],
  get_personal_baseline: [
    { metrics: ['steps', 'hrv_last_night', 'sleep_score', 'weight', 'stress', 'resting_heart_rate'] },
  ],
};

const exportDir = mkdtempSync(join(tmpdir(), 'garmin-mcp-callsites-'));

afterAll(() => {
  rmSync(exportDir, { recursive: true, force: true });
});

describe('registry tools lists', () => {
  it('match the tools that call each endpoint', async () => {
    const observed = new Map<string, Set<string>>();
    let current = '';
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original = ToolContext.prototype.call;
    vi.spyOn(ToolContext.prototype, 'call').mockImplementation(function (
      this: ToolContext,
      endpoint,
      params,
    ) {
      const set = observed.get(endpoint.id) ?? new Set<string>();
      set.add(current);
      observed.set(endpoint.id, set);
      return original.call(this, endpoint, params as never);
    });
    const env = {
      GARMIN_ENABLE_SENSITIVE_HEALTH: 'true',
      GARMIN_TOOLSETS: 'all',
      GARMIN_EXPORT_DIR: exportDir,
    };
    for (const tool of ALL_TOOLS) {
      const t = testApp({ env });
      mountAll(t.garmin);
      current = tool.name;
      for (const args of ARGS[tool.name] ?? [{}]) {
        const result = await t.call(tool.name, args);
        // The fake API serves no activity file; the export fails with NOT_FOUND.
        if (tool.name !== 'export_activity_file')
          expect(result.isError, `${tool.name}: ${result.content[0]?.text ?? ''}`).toBeFalsy();
      }
    }
    // The file download goes through the gateway's download path, not ToolContext.call.
    observed.set('activity.file', new Set(['export_activity_file']));
    const mismatches = allEndpoints
      .map((e) => ({
        id: e.id,
        registry: [...e.tools].sort(),
        callers: [...(observed.get(e.id) ?? [])].sort(),
      }))
      .filter((m) => JSON.stringify(m.registry) !== JSON.stringify(m.callers));
    expect(mismatches).toEqual([]);
  });
});
