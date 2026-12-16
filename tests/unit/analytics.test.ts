import { describe, expect, it } from 'vitest';
import { compareToBaseline, minimumSamples } from '../../src/analytics/baseline.js';
import { alignByDate, comparePeriods, coverage, summarizeByType } from '../../src/analytics/compare.js';
import { circularSummary, minutesOfDay, sleepRegularity } from '../../src/analytics/sleep-regularity.js';
import {
  max,
  mean,
  median,
  min,
  movingAverage,
  quantile,
  roundTo,
  stdev,
  sum,
  summarize,
} from '../../src/analytics/stats.js';
import { linearTrend } from '../../src/analytics/trend.js';

describe('stats', () => {
  it('matches reference values and ignores nulls', () => {
    const v = [2, 4, 4, 4, 5, 5, 7, 9, null];
    expect(mean(v)).toBe(5);
    expect(median(v)).toBe(4.5);
    expect(stdev(v)).toBeCloseTo(2.138, 3); // sample SD
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75); // type 7
    expect(min(v)).toBe(2);
    expect(max(v)).toBe(9);
    expect(sum(v)).toBe(40);
  });

  it('never invents zeros for missing data', () => {
    expect(mean([])).toBeNull();
    expect(mean([null, null])).toBeNull();
    expect(sum([null])).toBeNull();
    expect(stdev([1])).toBeNull();
    expect(quantile([1], 2)).toBeNull();
    expect(summarize([null]).count).toBe(0);
    expect(movingAverage([1, null, 3], 2)).toEqual([1, 1, 3]);
    expect(roundTo(null)).toBeNull();
    expect(roundTo(1.005, 2)).toBeCloseTo(1.0, 1);
  });
});

describe('baseline', () => {
  const history = [40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64, 66];

  it('requires enough samples', () => {
    expect(minimumSamples(7)).toBe(7);
    expect(minimumSamples(28)).toBe(14);
    expect(compareToBaseline(50, history.slice(0, 6), 7).status).toBe('insufficient_data');
  });

  it('positions the current value against the IQR', () => {
    const within = compareToBaseline(53, history, 28);
    expect(within).toMatchObject({
      status: 'ok',
      median: 53,
      position: 'within_typical_range',
      sampleCount: 14,
    });
    expect(compareToBaseline(30, history, 28).position).toBe('below_typical_range');
    expect(compareToBaseline(80, history, 28)).toMatchObject({
      position: 'above_typical_range',
      deviationFromMedianPercent: 50.94,
    });
    expect(compareToBaseline(null, history, 28).status).toBe('no_current_value');
  });

  it('does not divide by zero', () => {
    expect(compareToBaseline(1, Array(14).fill(0), 28).deviationFromMedianPercent).toBeNull();
  });
});

describe('trend', () => {
  it('detects clear increases and decreases', () => {
    const up = Array.from({ length: 28 }, (_, i) => 50 + i * 0.5);
    expect(linearTrend(up)).toMatchObject({ direction: 'increasing', slopePerWeek: 3.5 });
    expect(linearTrend(up.map((x) => -x)).direction).toBe('decreasing');
  });

  it('reports stable for noise and insufficient data for short series', () => {
    const noise = Array.from({ length: 28 }, (_, i) => 50 + (i % 2 === 0 ? 3 : -3));
    expect(linearTrend(noise).direction).toBe('stable');
    expect(linearTrend([1, 2, 3, null, 5]).direction).toBe('insufficient_data');
    expect(linearTrend(Array(12).fill(5)).direction).toBe('stable');
  });
});

describe('sleep regularity', () => {
  it('averages clock times across midnight', () => {
    expect(minutesOfDay('2026-03-15T23:30:00')).toBe(1410);
    expect(minutesOfDay(null)).toBeNull();
    const s = circularSummary([1410, 30])!;
    expect(s.meanClock).toBe('00:00');
    expect(s.stdevMinutes).toBeCloseTo(30, 0);
    expect(circularSummary([])).toBeNull();
  });

  it('needs at least 7 nights', () => {
    const nights = Array.from({ length: 6 }, () => ({
      sleepStartLocal: '2026-03-01T23:00:00',
      sleepEndLocal: '2026-03-02T07:00:00',
    }));
    expect(sleepRegularity(nights).status).toBe('insufficient_data');
    const seven = [...nights, nights[0]!];
    expect(sleepRegularity(seven)).toMatchObject({
      status: 'ok',
      bedtime: { meanClock: '23:00', stdevMinutes: 0 },
      wakeTime: { meanClock: '07:00' },
    });
  });
});

describe('comparisons and coverage', () => {
  it('compares periods with minimum samples', () => {
    expect(comparePeriods([10, 10, 10], [11, 11, 11])).toMatchObject({
      status: 'ok',
      difference: 1,
      differencePercent: 10,
    });
    expect(comparePeriods([10, null], [11, 11, 11]).status).toBe('insufficient_data');
    expect(comparePeriods([0, 0, 0], [1, 1, 1]).differencePercent).toBeNull();
  });

  it('computes coverage and aligns by date', () => {
    expect(coverage(7, 14)).toEqual({ daysWithData: 7, expectedDays: 14, ratio: 0.5 });
    expect(coverage(0, 0).ratio).toBeNull();
    expect(
      alignByDate(
        ['a', 'b', 'c'],
        [
          { d: 'c', v: 3 },
          { d: 'a', v: 1 },
        ],
        (x) => x.d,
        (x) => x.v,
      ),
    ).toEqual([1, null, 3]);
  });

  it('summarizes activities by type', () => {
    const out = summarizeByType([
      { type: 'running', durationSeconds: 100, distanceMeters: 1000, trainingLoad: 10 },
      { type: 'running', durationSeconds: 50, distanceMeters: null, trainingLoad: null },
      { type: null, durationSeconds: 500, distanceMeters: null, trainingLoad: null },
    ]);
    expect(out[0]).toMatchObject({ type: 'unknown', count: 1, trainingLoad: null });
    expect(out[1]).toMatchObject({
      type: 'running',
      count: 2,
      durationSeconds: 150,
      distanceMeters: 1000,
      trainingLoad: 10,
    });
  });
});
