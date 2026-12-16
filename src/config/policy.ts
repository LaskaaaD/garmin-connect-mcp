/**
 * Privacy and access policy derived from the configuration. Access control is per MCP
 * instance (process): it never depends on what a model claims about its identity.
 * Tools that the policy disables are not registered at all, so clients never see them.
 */
import type { Config } from './env.js';
import type { Toolset } from './toolsets.js';

export type DataClass = 'reference' | 'health' | 'personal' | 'location' | 'sensitive';

export interface ToolDecision {
  enabled: boolean;
  reason: string | null;
}

export interface Policy {
  readonly allowLocation: boolean;
  readonly allowProfileDetails: boolean;
  readonly allowFreeText: boolean;
  readonly allowRaw: boolean;
  readonly maxHistoryDays: number;
  readonly maxRecords: number;
  readonly maxResponseChars: number;
  decide(toolName: string, toolset: Toolset, options?: { alwaysOn?: boolean }): ToolDecision;
}

export function createPolicy(config: Config): Policy {
  return {
    allowLocation: config.allowLocation,
    allowProfileDetails: config.allowProfileDetails,
    allowFreeText: config.allowFreeText,
    allowRaw: config.allowRaw,
    maxHistoryDays: config.maxHistoryDays,
    maxRecords: config.maxRecords,
    maxResponseChars: config.maxResponseChars,

    decide(toolName, toolset, options) {
      if (config.toolsDeny.has(toolName)) return { enabled: false, reason: 'listed in GARMIN_TOOLS_DENY' };
      if (options?.alwaysOn) return { enabled: true, reason: null };
      if (config.toolsAllow !== null && !config.toolsAllow.has(toolName)) {
        return { enabled: false, reason: 'not listed in GARMIN_TOOLS_ALLOW' };
      }
      if (toolset === 'sensitive_health' && !config.enableSensitiveHealth) {
        return {
          enabled: false,
          reason: 'sensitive health data requires GARMIN_ENABLE_SENSITIVE_HEALTH=true',
        };
      }
      if (toolset === 'files' && config.exportDir === null) {
        return { enabled: false, reason: 'file export requires GARMIN_EXPORT_DIR' };
      }
      if (!config.toolsets.has(toolset)) {
        return { enabled: false, reason: `toolset "${toolset}" is not enabled in GARMIN_TOOLSETS` };
      }
      return { enabled: true, reason: null };
    },
  };
}
