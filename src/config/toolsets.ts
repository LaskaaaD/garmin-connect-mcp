/** Tool categories. An MCP instance exposes only the toolsets its configuration enables. */
export const TOOLSETS = [
  'composite',
  'sleep',
  'recovery',
  'wellness',
  'activities',
  'performance',
  'body',
  'nutrition',
  'profile',
  'sensitive_health',
  'files',
] as const;

export type Toolset = (typeof TOOLSETS)[number];

/** Toolsets that require an explicit opt-in flag in addition to being listed. */
export const OPT_IN_TOOLSETS: readonly Toolset[] = ['sensitive_health', 'files'];

/** Enabled when GARMIN_TOOLSETS is unset or "default". */
export const DEFAULT_TOOLSETS: readonly Toolset[] = TOOLSETS.filter((t) => !OPT_IN_TOOLSETS.includes(t));

export function isToolset(value: string): value is Toolset {
  return (TOOLSETS as readonly string[]).includes(value);
}
