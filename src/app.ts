/**
 * Composition root. Everything with side effects (fetch, clock, stderr) is injected so tests
 * can build the full server without network access.
 */
import { readFileSync, statSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/server';
import { loadConfig, type Config } from './config/env.js';
import { createPolicy, type Policy } from './config/policy.js';
import { Gateway } from './garmin/gateway.js';
import { HttpClient, type FetchLike } from './garmin/http.js';
import { RequestLimiter } from './garmin/rate-limit.js';
import { TokenManager } from './garmin/auth.js';
import { UserContext } from './garmin/user-context.js';
import { createLogger, type Logger, type LogSink } from './logging/logger.js';
import { registerPrompts, registerResources, INSTRUCTIONS } from './mcp/guidance.js';
import { Redactor } from './security/redact.js';
import { realSleep, systemClock, type Clock, type Sleep } from './time/clock.js';
import type { ActivityExporter, ToolDeps } from './tools/context.js';
import { registerTools, type RegistrationReport } from './tools/define-tool.js';
import { ALL_TOOLS } from './tools/index.js';
import { VERSION } from './version.js';

export interface AppOptions {
  env: Readonly<Record<string, string | undefined>>;
  fetch?: FetchLike;
  clock?: Clock;
  sleep?: Sleep;
  random?: () => number;
  stderr?: LogSink;
  exporter?: ActivityExporter;
  systemTimeZone?: () => string;
  readFile?: (path: string) => string;
  fileSize?: (path: string) => number;
}

export interface App {
  config: Config;
  policy: Policy;
  logger: Logger;
  deps: ToolDeps;
  createServer(): McpServer;
  lastRegistration(): RegistrationReport | null;
}

export function createApp(options: AppOptions): App {
  const redactor = new Redactor();
  const config = loadConfig(options.env, {
    readFile: options.readFile ?? ((path) => readFileSync(path, 'utf8')),
    fileSize: options.fileSize ?? ((path) => statSync(path).size),
  });
  const clock = options.clock ?? systemClock;
  const logger = createLogger({
    level: config.logLevel,
    redactor,
    ...(options.stderr ? { sink: options.stderr } : {}),
    now: () => new Date(clock.now()),
  });
  for (const warning of config.warnings) logger.warn(warning);

  const sleep = options.sleep ?? realSleep;
  const limiter = new RequestLimiter({
    requestsPerSecond: config.requestsPerSecond,
    maxConcurrency: config.maxConcurrency,
    clock,
    sleep,
  });
  const http = new HttpClient({
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    clock,
    sleep,
    random: options.random ?? Math.random,
    limiter,
    logger,
    timeoutMs: config.httpTimeoutMs,
  });
  const tokens = new TokenManager({
    http,
    region: config.region,
    apiKey: config.apiKey?.value ?? null,
    clock,
    logger,
    redactor,
  });
  const user = new UserContext({
    configuredTimeZone: config.timezone,
    clock,
    logger,
    ...(options.systemTimeZone ? { systemTimeZone: options.systemTimeZone } : {}),
  });
  const gateway = new Gateway({
    http,
    tokens,
    region: config.region,
    clock,
    logger,
    cacheEnabled: config.cacheEnabled,
    today: () => user.today(),
  });
  user.attach(gateway);
  const policy = createPolicy(config);
  const deps: ToolDeps = {
    config,
    policy,
    gateway,
    user,
    clock,
    logger,
    redactor,
    ...(options.exporter ? { exporter: options.exporter } : {}),
  };

  let registration: RegistrationReport | null = null;
  return {
    config,
    policy,
    logger,
    deps,
    lastRegistration: () => registration,
    createServer() {
      const server = new McpServer(
        { name: 'garmin-connect-mcp', version: VERSION },
        { instructions: INSTRUCTIONS, capabilities: { tools: {}, resources: {}, prompts: {} } },
      );
      registration = registerTools(server, ALL_TOOLS, deps);
      const enabled = new Set(registration.enabled);
      registerResources(server, config, policy, () => ALL_TOOLS);
      registerPrompts(server, (tool) => enabled.has(tool));
      return server;
    },
  };
}
