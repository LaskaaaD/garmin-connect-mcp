/**
 * `garmin-connect-mcp doctor`: checks the configuration without starting the MCP server.
 * Never prints secret values. With --check-connection it requests an access token and the
 * activity type list (reference data, no personal data) to verify the key.
 */
import { createApp } from '../app.js';
import { ConfigError } from '../config/env.js';
import { activityTypes } from '../garmin/endpoints/activity.js';
import { toGarminError } from '../garmin/errors.js';
import type { FetchLike } from '../garmin/http.js';
import { VERSION } from '../version.js';

export interface DoctorIo {
  env: Readonly<Record<string, string | undefined>>;
  out: (line: string) => void;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: FetchLike;
}

export async function runDoctor(io: DoctorIo, options: { checkConnection: boolean }): Promise<number> {
  const { out } = io;
  out(`garmin-connect-mcp ${VERSION} doctor`);
  out(`node ${process.versions.node}`);
  let app;
  try {
    app = createApp({ env: io.env, stderr: { write: () => true }, ...(io.fetch ? { fetch: io.fetch } : {}) });
  } catch (error) {
    if (error instanceof ConfigError) {
      out('configuration: INVALID');
      for (const p of error.problems) out(`  - ${p}`);
      return 1;
    }
    throw error;
  }
  const { config } = app;
  out('configuration: OK');
  out(
    `api key: ${config.apiKey ? `set (from ${config.apiKey.source})` : 'NOT SET (data tools will return GARMIN_KEY_MISSING)'}`,
  );
  out(`region: ${config.region}`);
  out(
    `time zone: ${config.timezone ?? 'not set (will use Garmin user settings, then the system time zone)'}`,
  );
  out(`toolsets: ${[...config.toolsets].sort().join(', ')}`);
  out(
    `privacy: location=${String(config.allowLocation)} profileDetails=${String(config.allowProfileDetails)} freeText=${String(config.allowFreeText)} raw=${String(config.allowRaw)} sensitiveHealth=${String(config.enableSensitiveHealth)} export=${config.exportDir ? 'on' : 'off'}`,
  );
  app.createServer();
  const reg = app.lastRegistration();
  out(`tools enabled: ${String(reg?.enabled.length ?? 0)}; disabled: ${String(reg?.disabled.length ?? 0)}`);
  for (const w of config.warnings) out(`warning: ${w}`);

  if (!options.checkConnection) {
    out('connection: not checked (run "doctor --check-connection" to request a Garmin access token)');
    return 0;
  }
  if (!config.apiKey) {
    out('connection: skipped (no API key)');
    return 1;
  }
  try {
    const result = await app.deps.gateway.call(activityTypes, {});
    out(
      `connection: OK (token issued; reference request returned ${String(result.data?.length ?? 0)} activity types)`,
    );
    return 0;
  } catch (error) {
    const e = toGarminError(error);
    out(`connection: FAILED ${e.code}: ${app.deps.redactor.redactString(e.message)}`);
    return 1;
  }
}
