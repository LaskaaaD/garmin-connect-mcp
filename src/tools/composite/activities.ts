import { activityRow, normalizeActivity, type ActivitySummary } from '../../domain/activity.js';
import type { NormalizeContext } from '../../domain/context.js';
import { activitySearch } from '../../garmin/endpoints/activity.js';
import type { IsoDate } from '../../time/dates.js';
import type { ToolContext } from '../context.js';
import type { Report } from './report.js';

const PAGE = 100;

/**
 * Activities in a date range, newest first. Pages through results up to `maxActivities`.
 * Child activities of multisport sessions are excluded so totals are not counted twice.
 */
export async function activitiesInRange(
  ctx: ToolContext,
  range: { startDate: IsoDate; endDate: IsoDate },
  n: NormalizeContext,
  path: string,
  maxActivities: number,
): Promise<{ activities: ActivitySummary[]; complete: boolean }> {
  const out: ActivitySummary[] = [];
  for (let start = 0; out.length < maxActivities; start += PAGE) {
    const limit = Math.min(PAGE, maxActivities - out.length);
    const result = await ctx.call(activitySearch, { ...range, start, limit, excludeChildren: true });
    const page = result.data ?? [];
    const base = out.length;
    page.forEach((a, i) => out.push(normalizeActivity(a, n, `${path}[${String(base + i)}]`)));
    const received = Array.isArray(result.raw) ? result.raw.length : page.length;
    if (received < limit) return { activities: out, complete: true };
  }
  return { activities: out, complete: false };
}

/**
 * Compact rows of the newest activities, at most GARMIN_MAX_RECORDS. Totals computed from
 * the full list stay complete; a warning names how many rows were left out.
 */
export function newestRows(
  ctx: ToolContext,
  report: Report,
  activities: readonly ActivitySummary[],
  section: string,
): ReturnType<typeof activityRow>[] {
  const max = ctx.deps.policy.maxRecords;
  if (activities.length > max) {
    report.warnings.add(
      `record_limit: sections.${section}.data.list shows the newest ${String(max)} of ${String(activities.length)} activities (GARMIN_MAX_RECORDS); totals include all of them`,
    );
  }
  return activities.slice(0, max).map(activityRow);
}
