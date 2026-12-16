/**
 * get_capabilities: what this instance can and cannot do. Works without a Garmin key and
 * never calls Garmin. Never reveals secret values.
 */
import * as z from 'zod';
import type { Config } from '../config/env.js';
import type { Policy } from '../config/policy.js';
import { SCHEMA_VERSION } from '../domain/envelope.js';
import { VERSION } from '../version.js';
import { defineTool, type ToolSpec } from './define-tool.js';

export const NOT_AVAILABLE_IN_API = [
  'Garmin Morning Report',
  'Training Readiness',
  'Training Status',
  'Acute and chronic training load',
  'Recovery Time',
  'Garmin Coach and training plans',
  'Scheduled (future) workouts and calendar',
  'Endurance Score and Hill Score',
  'Race Predictor',
  'Device list',
  'Blood pressure',
  'Skin temperature',
  'Personal records list',
  'Gear',
  'Badges and challenges',
  'Golf',
  'Courses',
];

export function capabilitiesData(config: Config, policy: Policy, tools: readonly ToolSpec[]) {
  const enabled: { name: string; toolset: string }[] = [];
  const disabled: { name: string; toolset: string; reason: string }[] = [];
  for (const t of tools) {
    const d = policy.decide(t.name, t.toolset, { alwaysOn: t.alwaysOn ?? false });
    if (d.enabled) enabled.push({ name: t.name, toolset: t.toolset });
    else disabled.push({ name: t.name, toolset: t.toolset, reason: d.reason ?? 'disabled' });
  }
  return {
    server: { name: 'garmin-connect-mcp', version: VERSION, schemaVersion: SCHEMA_VERSION, unofficial: true },
    // Named "credentials" (not "apiKey") so the redactor does not mask this non-secret status.
    credentials: { apiKeyConfigured: config.apiKey !== null, source: config.apiKey?.source ?? null },
    region: config.region,
    timezone: { configured: config.timezone },
    toolsets: [...config.toolsets].sort(),
    tools: { enabled, disabled },
    privacy: {
      location: config.allowLocation,
      profileDetails: config.allowProfileDetails,
      freeText: config.allowFreeText,
      rawMode: config.allowRaw,
      sensitiveHealth: config.enableSensitiveHealth,
      fileExport: config.exportDir !== null,
    },
    limits: {
      maxHistoryDays: config.maxHistoryDays,
      maxRecords: config.maxRecords,
      maxResponseChars: config.maxResponseChars,
      requestsPerSecond: config.requestsPerSecond,
      maxConcurrency: config.maxConcurrency,
      cache: config.cacheEnabled,
    },
    notAvailableInGarminPersonalApi: NOT_AVAILABLE_IN_API,
    warnings: config.warnings,
  };
}

export function createCapabilitiesTool(allTools: () => readonly ToolSpec[]) {
  return defineTool({
    name: 'get_capabilities',
    title: 'Server capabilities',
    toolset: 'composite',
    alwaysOn: true,
    requiresKey: false,
    description: {
      purpose:
        'Describes this Garmin MCP instance: enabled and disabled tools with reasons, privacy settings, limits, and Garmin features the Personal API does not provide.',
      useWhen:
        'at the start of a session, when a tool seems missing, or when a user asks for data that may not be available.',
      doNotUseWhen: 'you need user data.',
      returns: 'configuration facts only; never secrets or user data. Works without a Garmin key.',
      related: 'get_data_availability, garmin://docs/capabilities',
    },
    input: () => z.strictObject({}),
    run: (_args, ctx) =>
      Promise.resolve(
        ctx.envelope({
          tool: 'get_capabilities',
          status: 'ok',
          data: capabilitiesData(ctx.deps.config, ctx.deps.policy, allTools()),
          units: {},
        }),
      ),
  });
}
