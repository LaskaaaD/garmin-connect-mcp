/**
 * User settings needed to interpret data. The display name is personal data and is only
 * returned with GARMIN_ALLOW_PROFILE_DETAILS=true.
 */
import type { NormalizeContext } from './context.js';
import { normalizeGarminTimeZone } from '../time/timezone.js';
import { code, timeZoneId } from './values.js';

export function normalizeUserSettings(
  s: {
    displayName: string | null;
    preferredLocale: string | null;
    measurementSystem: string | null;
    timeZone: string | null;
    hydrationMeasurementUnit: string | null;
    glucoseMeasurementUnit: string | null;
    wheelchairModeEnabled: boolean | null;
    firstDayOfWeek: { dayName: string | null; dayId: number | null } | null;
    availableTrainingDays: (string | { dayName: string | null })[] | null;
    preferredLongTrainingDays: (string | { dayName: string | null })[] | null;
  },
  ctx: NormalizeContext,
) {
  const days = (list: (string | { dayName: string | null })[] | null) =>
    (list ?? [])
      .map((d) => code(typeof d === 'string' ? d : d.dayName))
      .filter((d): d is string => d !== null);
  const out: Record<string, unknown> = {
    timeZone: normalizeGarminTimeZone(s.timeZone),
    timeZoneRaw: timeZoneId(s.timeZone),
    measurementSystem: code(s.measurementSystem),
    preferredLocale: code(s.preferredLocale),
    hydrationUnit: code(s.hydrationMeasurementUnit),
    glucoseUnit: code(s.glucoseMeasurementUnit),
    firstDayOfWeek: code(s.firstDayOfWeek?.dayName),
    wheelchairMode: s.wheelchairModeEnabled,
    availableTrainingDays: days(s.availableTrainingDays),
    preferredLongTrainingDays: days(s.preferredLongTrainingDays),
  };
  if (ctx.allowProfileDetails) out['displayName'] = ctx.text.take('data.displayName', s.displayName);
  return out;
}
