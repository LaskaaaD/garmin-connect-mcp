/**
 * Test-only server entry: the production composition root with a synthetic Garmin API.
 * The production code has no "fake mode"; the fake is injected here through createApp().
 */
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createApp } from '../../src/app.js';
import { FakeGarmin, json, type RecordedRequest } from '../helpers/fake-garmin.js';
import { mountAll } from '../helpers/garmin-routes.js';
import { NOW } from '../helpers/test-app.js';

const startedAt = Date.now();
const clock = { now: () => NOW + (Date.now() - startedAt) };
const garmin = mountAll(new FakeGarmin(clock.now));
// A slow endpoint for cancellation tests: 2026-01-01 never answers until aborted.
garmin.on('/usersummary-service/usersummary/daily', (req: RecordedRequest) =>
  req.query.get('calendarDate') === '2026-01-01'
    ? new Promise<Response>(() => undefined)
    : json({ calendarDate: req.query.get('calendarDate'), totalSteps: 1234 }),
);

const app = createApp({ env: process.env, fetch: garmin.fetch, clock, systemTimeZone: () => 'UTC' });
const handle = serveStdio(() => app.createServer());
process.once('SIGTERM', () => {
  void handle.close().finally(() => process.exit(0));
});
