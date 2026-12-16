/**
 * Every tool must degrade gracefully when Garmin returns nothing, sparse objects or fields of
 * the wrong type: no crashes, no invented zeros, and a clear status.
 */
import { describe, expect, it } from 'vitest';
import { allEndpoints } from '../../src/garmin/registry.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { json } from '../helpers/fake-garmin.js';
import { testApp, type TestApp } from '../helpers/test-app.js';

const ENV = {
  GARMIN_TOOLSETS: 'all',
  GARMIN_ENABLE_SENSITIVE_HEALTH: 'true',
  GARMIN_ALLOW_FREE_TEXT: 'true',
  GARMIN_ALLOW_LOCATION: 'true',
  GARMIN_ALLOW_PROFILE_DETAILS: 'true',
};

const ARGS: Record<string, Record<string, unknown>> = {
  get_activity: { activityId: '1' },
  compare_periods: {
    periodA: { startDate: '2026-02-01', endDate: '2026-02-07' },
    periodB: { startDate: '2026-02-08', endDate: '2026-02-14' },
  },
  get_health_trends: { days: 14 },
  get_nutrition: { date: '2026-03-14' },
  get_menstrual_cycle: { date: '2026-03-14', view: 'day' },
};

/** An object (wrong type) for every common field name. */
const wrongTyped = (): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const key of [
    'calendarDate',
    'sleepTimeSeconds',
    'sleepScores',
    'values',
    'data',
    'hrvSummaries',
    'hrvSummary',
    'userGoals',
    'dailyWeightSummaries',
    'mealDetails',
    'dailyNutritionContent',
    'dayLog',
    'daySummary',
    'summaryDTO',
    'activityTypeDTO',
    'splitSummaries',
    'bodyBatteryValuesArray',
    'heartRateValues',
    'timeZone',
    'generic',
    'components',
    'activityId',
    'activityName',
    'distance',
    'duration',
    'totalSteps',
    'weight',
  ]) {
    out[key] = { nested: [1, 'not-a-number'] };
  }
  return out;
};

type Mode = 'empty' | 'sparse' | 'wrong_types' | 'all_null_items';

function mountMode(t: TestApp, mode: Mode) {
  for (const e of allEndpoints) {
    if (e.response.kind !== 'json') continue;
    const array = e.spec.response.endsWith('[]');
    const pattern = new RegExp(`^${e.path.replace(/\{[^}]+\}/g, '[^/]+')}$`);
    t.garmin.on(pattern, () => {
      switch (mode) {
        case 'empty':
          return new Response(null, { status: 204 });
        case 'sparse':
          return json(array ? [] : {});
        case 'all_null_items':
          return json(array ? [{}, null, 'x'] : { calendarDate: null });
        case 'wrong_types':
          return json(array ? [wrongTyped(), wrongTyped()] : wrongTyped());
      }
    });
  }
}

const tools = ALL_TOOLS.filter((t) => t.name !== 'export_activity_file');

describe.each(['empty', 'sparse', 'all_null_items', 'wrong_types'] as const)(
  'upstream returns %s',
  (mode) => {
    it.each(tools.map((t) => [t.name] as const))('%s does not crash', async (name) => {
      const t = testApp({ env: ENV });
      mountMode(t, mode);
      const result = await t.call(name, ARGS[name] ?? {});
      const body = JSON.parse(result.content[0]?.text ?? '{}') as Record<string, any>;
      if (result.isError) {
        // Only documented, safe error codes; never an internal error.
        expect(body['error'].code, result.content[0]?.text).not.toBe('INTERNAL_ERROR');
        return;
      }
      expect(['ok', 'partial', 'no_data', 'error']).toContain(body['status']);
      expect(result.content[0]?.text).not.toContain('not-a-number');
      expect(result.content[0]?.text).not.toContain('nested');
    });
  },
);
