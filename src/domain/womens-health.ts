/**
 * Menstrual cycle data. Special-category health data: only reachable when the operator sets
 * GARMIN_ENABLE_SENSITIVE_HEALTH=true, and never used by composite reports.
 */
import type { NormalizeContext } from './context.js';
import { NOTE_MAX_CHARS } from './text.js';
import { calendarDate, code, measured } from './values.js';

type ConnectDateValue = string | { date: string | null; localDate: string | null } | null;

export interface CycleSummaryIn {
  currentPhase: number | null;
  cycleType: string | null;
  dayInCycle: number | null;
  daysUntilNextPhase: number | null;
  lengthOfCurrentPhase: number | null;
  fertileWindowStart: number | null;
  lengthOfFertileWindow: number | null;
  lutealPhaseStart: number | null;
  periodLength: number | null;
  predictedCycle: boolean | null;
  predictedCycleLength: number | null;
  pregnancyCycle: boolean | null;
  numberOfWeek: number | null;
  startDate: ConnectDateValue;
  endDate: ConnectDateValue;
  predictedOvulationDate: ConnectDateValue;
}

export function normalizeCycleSummary(s: CycleSummaryIn) {
  return {
    cycleType: code(s.cycleType),
    cycleStartDate: calendarDate(s.startDate),
    cycleEndDate: calendarDate(s.endDate),
    dayInCycle: measured(s.dayInCycle),
    currentPhase: measured(s.currentPhase),
    lengthOfCurrentPhaseDays: measured(s.lengthOfCurrentPhase),
    daysUntilNextPhase: measured(s.daysUntilNextPhase),
    periodLengthDays: measured(s.periodLength),
    fertileWindowStartDay: measured(s.fertileWindowStart),
    fertileWindowLengthDays: measured(s.lengthOfFertileWindow),
    lutealPhaseStartDay: measured(s.lutealPhaseStart),
    predictedCycle: s.predictedCycle,
    predictedCycleLengthDays: measured(s.predictedCycleLength),
    predictedOvulationDate: calendarDate(s.predictedOvulationDate),
    pregnancyCycle: s.pregnancyCycle,
    pregnancyWeek: s.pregnancyCycle === true ? measured(s.numberOfWeek) : null,
  };
}

export function normalizeCycleDay(
  body: {
    dayLog: {
      flow: string | null;
      symptoms: unknown[] | null;
      moods: unknown[] | null;
      ovulationDay: boolean | null;
      notes: string | null;
    } | null;
    daySummary: CycleSummaryIn | null;
  },
  ctx: NormalizeContext,
) {
  const log = body.dayLog;
  return {
    log:
      log === null
        ? null
        : {
            flow: code(log.flow),
            ovulationDay: log.ovulationDay,
            symptomCount: log.symptoms?.length ?? 0,
            moodCount: log.moods?.length ?? 0,
            notes: ctx.allowFreeText ? ctx.text.take('data.log.notes', log.notes, NOTE_MAX_CHARS) : undefined,
          },
    summary: body.daySummary ? normalizeCycleSummary(body.daySummary) : null,
  };
}

export const CYCLE_UNITS = { '*Days': 'days', '*Day': 'day number within the cycle', pregnancyWeek: 'weeks' };
