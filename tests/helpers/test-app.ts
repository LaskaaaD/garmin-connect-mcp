/**
 * Builds the full server stack with a fake Garmin API, a controllable clock and captured
 * stderr. Default "now": 2026-03-15 08:00 UTC (09:00 in Europe/Warsaw).
 */
import { createApp, type App } from '../../src/app.js';
import { executeTool, type ToolResult } from '../../src/tools/define-tool.js';
import { ALL_TOOLS } from '../../src/tools/index.js';
import { FakeGarmin, TEST_API_KEY } from './fake-garmin.js';

export const NOW = Date.parse('2026-03-15T08:00:00Z');
export const TODAY = '2026-03-15';

export interface TestApp {
  app: App;
  garmin: FakeGarmin;
  logs: string[];
  advance(ms: number): void;
  now(): number;
  call(tool: string, args?: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult>;
  /** Calls a tool and returns its structured content, failing if it is an error. */
  data(tool: string, args?: Record<string, unknown>): Promise<Record<string, any>>;
}

export function testApp(
  options: { env?: Record<string, string | undefined>; now?: number; withKey?: boolean } = {},
): TestApp {
  let now = options.now ?? NOW;
  const garmin = new FakeGarmin(() => now);
  const logs: string[] = [];
  const env: Record<string, string | undefined> = {
    GARMIN_TIMEZONE: 'Europe/Warsaw',
    GARMIN_LOG_LEVEL: 'debug',
    ...(options.withKey === false ? {} : { GARMIN_API_KEY: TEST_API_KEY }),
    ...options.env,
  };
  const app = createApp({
    env,
    fetch: garmin.fetch,
    clock: { now: () => now },
    sleep: async (ms) => {
      now += ms;
    },
    random: () => 0.5,
    stderr: {
      write: (line: string) => {
        logs.push(line);
        return true;
      },
    },
    systemTimeZone: () => 'UTC',
  });
  const t: TestApp = {
    app,
    garmin,
    logs,
    advance: (ms) => {
      now += ms;
    },
    now: () => now,
    call: async (tool, args = {}, signal) => {
      const spec = ALL_TOOLS.find((s) => s.name === tool);
      if (!spec) throw new Error(`unknown tool ${tool}`);
      // Input validation as the MCP SDK does it.
      const parsed = spec.input(app.config).safeParse(args);
      if (!parsed.success)
        return {
          content: [{ type: 'text', text: `Input validation error: ${parsed.error.message}` }],
          isError: true,
        };
      return executeTool(spec, parsed.data, app.deps, signal);
    },
    data: async (tool, args = {}) => {
      const result = await t.call(tool, args);
      if (result.isError) throw new Error(`tool ${tool} failed: ${result.content[0]?.text ?? ''}`);
      return result.structuredContent as Record<string, any>;
    },
  };
  return t;
}
