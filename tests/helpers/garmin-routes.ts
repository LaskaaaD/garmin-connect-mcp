/**
 * Mounts synthetic responses for every Garmin endpoint on a FakeGarmin. Range endpoints
 * generate one item per requested day, so composite tools see realistic histories.
 */
import { eachDay } from '../../src/time/dates.js';
import * as fx from '../fixtures/synthetic.js';
import { json, type FakeGarmin, type RecordedRequest } from './fake-garmin.js';

const lastTwoDates = (req: RecordedRequest): [string, string] => {
  const m = req.path.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  return [m[0] ?? '', m[1] ?? ''];
};
const q = (req: RecordedRequest, key: string) => req.query.get(key) ?? '';
const pathDate = (req: RecordedRequest) => lastTwoDates(req)[0];

export const ROUTES = {
  sleepDaily: '/sleep-service/sleep/dailySleep',
  sleepRange: '/sleep-service/sleep/dailySleepSummariesByDate',
  hrvDaily: /^\/hrv-service\/hrv\/\d{4}-\d{2}-\d{2}$/,
  hrvRange: /^\/hrv-service\/hrv\/daily\//,
  bodyBattery: '/wellness-service/wellness/bodyBattery/reports/daily',
  stress: /^\/usersummary-service\/stats\/stress\/daily\//,
  heartRate: '/wellness-service/wellness/dailyHeartRate',
  spo2: /^\/wellness-service\/wellness\/daily\/spo2acclimation\//,
  summaryDaily: '/usersummary-service/usersummary/daily',
  summaryRange: '/usersummary-service/v2/dailysummaries',
  steps: /^\/usersummary-service\/stats\/steps\/daily\//,
  hydration: /^\/usersummary-service\/stats\/hydration\/daily\//,
  wellnessActivities: /^\/wellnessactivity-service\/activity\/summary\/range\//,
  activitySearch: '/activitylist-service/activities/search/activities',
  activityDetail: /^\/activity-service\/activity\/\d+$/,
  activityWorkouts: /^\/activity-service\/activity\/\d+\/workouts$/,
  activityTypes: '/activity-service/activity/activityTypes/simple',
  activityFile: /^\/download-service\/files\/activity\/\d+$/,
  vo2max: /^\/metrics-service\/metrics\/maxmet\/daily\//,
  fitnessAge: /^\/fitnessage-service\/fitnessage\/v2\//,
  hrZones: '/biometric-service/heartRateZones/v2',
  weightEntries: /^\/weight-service\/weight\/all\//,
  weightRange: /^\/weight-service\/weight\/range\//,
  weightGoals: /^\/goal-service\/goal\/user\/effective\/weightgoal\//,
  nutrition: /^\/nutrition-service\/food\/logs\//,
  settings: '/userprofile-service/userprofile/settings',
  menstrualSummary: /^\/periodichealth-service\/menstrualcycle\/summary\//,
  menstrualDay: /^\/periodichealth-service\/menstrualcycle\/dayview\//,
} as const;

export function mountAll(garmin: FakeGarmin): FakeGarmin {
  garmin
    .on(ROUTES.sleepDaily, (r: RecordedRequest) => json(fx.dailySleep(q(r, 'date'))))
    .on(ROUTES.sleepRange, (r: RecordedRequest) => json(fx.sleepRange(q(r, 'startDate'), q(r, 'endDate'))))
    .on(ROUTES.hrvDaily, (r: RecordedRequest) =>
      json({
        hrvSummary: fx.hrvSummary(pathDate(r)),
        hrvReadings: [
          {
            hrvValue: 50,
            readingTimeGMT: `${pathDate(r)}T01:00:00.0`,
            readingTimeLocal: `${pathDate(r)}T02:00:00.0`,
          },
        ],
      }),
    )
    .on(ROUTES.hrvRange, (r: RecordedRequest) => json(fx.hrvRange(...lastTwoDates(r))))
    .on(ROUTES.bodyBattery, (r: RecordedRequest) =>
      json(eachDay(q(r, 'startDate'), q(r, 'endDate')).map(fx.bodyBatteryReport)),
    )
    .on(ROUTES.stress, (r: RecordedRequest) =>
      json(
        eachDay(...lastTwoDates(r)).map((d, i) => ({
          calendarDate: d,
          values: { overallStressLevel: 25 + i, restStressDuration: 30_000, highStressDuration: 1_200 },
        })),
      ),
    )
    .on(ROUTES.heartRate, (r: RecordedRequest) =>
      json({
        calendarDate: q(r, 'date'),
        maxHeartRate: 150,
        minHeartRate: 45,
        restingHeartRate: 50,
        lastSevenDaysAvgRestingHeartRate: 51,
        heartRateValueDescriptors: [
          { index: 0, key: 'timestamp' },
          { index: 1, key: 'heartrate' },
        ],
        heartRateValues: Array.from({ length: 300 }, (_, i) => [
          Date.parse(`${q(r, 'date')}T00:00:00Z`) + i * 120_000,
          i % 50 === 0 ? null : 50 + (i % 40),
        ]),
      }),
    )
    .on(ROUTES.spo2, (r: RecordedRequest) =>
      json({ calendarDate: pathDate(r), averageSpO2: 96, lowestSpO2: 89, latestSpO2: 97, avgSleepSpO2: 95 }),
    )
    .on(ROUTES.summaryDaily, (r: RecordedRequest) => json(fx.summaryV1(q(r, 'calendarDate'))))
    .on(ROUTES.summaryRange, (r: RecordedRequest) =>
      json(fx.summaryRange(q(r, 'startDate'), q(r, 'endDate'))),
    )
    .on(ROUTES.steps, (r: RecordedRequest) =>
      json(
        eachDay(...lastTwoDates(r)).map((d, i) => ({
          calendarDate: d,
          totalSteps: 8_000 + i,
          totalDistance: 6_000,
          stepGoal: 8_000,
        })),
      ),
    )
    .on(ROUTES.hydration, (r: RecordedRequest) =>
      json(eachDay(...lastTwoDates(r)).map((d) => ({ calendarDate: d, valueInML: 1_500, goalInML: 2_500 }))),
    )
    .on(ROUTES.wellnessActivities, (r: RecordedRequest) =>
      json([
        {
          activityName: fx.INJECTION,
          notes: 'private notes',
          // Shaped as in the OpenAPI spec: ConnectDate and ConnectTimestamp objects.
          wellnessActivityType: 'HEALTH_MONITORING',
          calendarDate: { date: lastTwoDates(r)[0] },
          startTimestampLocal: { date: `${lastTwoDates(r)[0]}T07:00:00.0`, localDate: lastTwoDates(r)[0] },
          endTimestampLocal: { date: `${lastTwoDates(r)[0]}T07:10:00.0`, localDate: lastTwoDates(r)[0] },
          startTimestampGMT: { date: `${lastTwoDates(r)[0]}T06:00:00.0`, localDate: lastTwoDates(r)[0] },
          endTimestampGMT: { date: `${lastTwoDates(r)[0]}T06:10:00.0`, localDate: lastTwoDates(r)[0] },
          summaryTypeDataList: [{ summaryType: 'HEART_RATE', minValue: 50, maxValue: 70, avgValue: 60 }],
        },
      ]),
    )
    .on(ROUTES.activitySearch, (r: RecordedRequest) => {
      const start = Number(q(r, 'start') || 0);
      const end = q(r, 'endDate') || '2026-03-15';
      const begin = q(r, 'startDate') || '2026-03-01';
      const days = eachDay(begin, end).reverse();
      const all = days
        .filter((_d, i) => i % 2 === 0)
        .map((d, i) =>
          fx.summarizedActivity(
            1000 + i,
            d,
            i % 3 === 1 ? { activityType: { typeKey: 'cycling' }, distance: 30_000 } : {},
          ),
        );
      return json(all.slice(start, start + Number(q(r, 'limit') || 99)));
    })
    .on(ROUTES.activityDetail, (r: RecordedRequest) =>
      json(fx.activityDetail(Number(r.path.split('/').at(-1)), '2026-03-14')),
    )
    // Shaped as ActivityWorkoutDTO in the OpenAPI spec (flat `steps`, encoded targets).
    .on(ROUTES.activityWorkouts, [
      {
        index: 0,
        workoutName: fx.INJECTION,
        sport: 'RUNNING',
        timeCreated: '2026-03-10T08:00:00.0',
        workoutPhrase: 'TEMPO',
        steps: [
          {
            stepIndex: 0,
            intensity: 'WARMUP',
            durationType: 'TIME',
            durationValue: 600,
            targetType: 'HEART_RATE',
            targetValue: 0,
            targetValueLow: 230,
            targetValueHigh: 250,
          },
          {
            stepIndex: 1,
            intensity: 'ACTIVE',
            durationType: 'DISTANCE',
            durationValue: 5000,
            targetType: 'POWER',
            targetValue: 0,
            targetValueLow: 1250,
            targetValueHigh: 1280,
          },
          {
            stepIndex: 2,
            intensity: 'COOLDOWN',
            durationType: 'OPEN',
            targetType: 'HEART_RATE',
            targetValue: 0,
            targetValueLow: 60,
            targetValueHigh: 70,
          },
        ],
      },
    ])
    .on(ROUTES.activityTypes, [
      { key: 'running', parent: null },
      { key: 'trail_running', parent: 'running' },
    ])
    .on(ROUTES.vo2max, (r: RecordedRequest) =>
      json(
        eachDay(...lastTwoDates(r))
          .filter((_d, i) => i % 3 === 0)
          .map((d) => ({
            generic: { calendarDate: d, vo2MaxPreciseValue: 51.3, vo2MaxValue: 51 },
            cycling: null,
            rowing: null,
          })),
      ),
    )
    .on(ROUTES.fitnessAge, [
      {
        chronologicalAge: 41,
        fitnessAge: 35.2,
        achievableFitnessAge: 33,
        previousFitnessAge: 35.5,
        components: {
          vigorousDaysAvg: { value: 2.5, targetValue: 3, stale: false },
          'bad key!': { value: 1 },
        },
        lastUpdated: '2026-03-14T06:00:00.0',
        invalidReason: null,
      },
    ])
    .on(ROUTES.hrZones, [
      {
        sport: 'DEFAULT',
        trainingMethod: 'HR_RESERVE',
        restingHeartRateUsed: 50,
        maxHeartRateUsed: 190,
        zone1Floor: 120,
        zone2Floor: 140,
        zone3Floor: 155,
        zone4Floor: 170,
        zone5Floor: 182,
      },
    ])
    .on(ROUTES.weightEntries, (r: RecordedRequest) =>
      json(
        eachDay(...lastTwoDates(r))
          .filter((_d, i) => i % 7 === 0)
          .map((d, i) => fx.dateWeight(d, 72 + i * 0.1)),
      ),
    )
    .on(ROUTES.weightRange, (r: RecordedRequest) =>
      json({
        dailyWeightSummaries: [
          {
            summaryDate: lastTwoDates(r)[0],
            numOfWeightEntries: 1,
            minWeight: 72,
            maxWeight: 72,
            latestWeight: fx.dateWeight(lastTwoDates(r)[0]),
          },
        ],
        totalAverage: { weight: 72.2, bmi: 22.3 },
        previousDateWeight: null,
      }),
    )
    .on(ROUTES.weightGoals, {
      userGoals: [{ userGoalType: 'WEIGHT', goalValue: 70_000, startDate: '2026-01-01' }],
      userGoalRanges: [],
    })
    .on(ROUTES.nutrition, (r: RecordedRequest) =>
      json({
        mealDate: pathDate(r),
        dailyNutritionContent: { calories: 2_100, carbs: 250, protein: 120, fat: 70 },
        dailyNutritionGoals: { calories: 2_300, carbs: 280, protein: 130, fat: 75, adjustedCalories: 2_400 },
        mealDetails: [
          {
            meal: { mealId: 1, defaultMealName: 'BREAKFAST', mealIndex: 0 },
            mealNutritionContent: { calories: 500 },
            loggedFoods: [{ foodName: 'Secret food' }],
          },
          {
            meal: { mealId: 9, mealName: fx.INJECTION, mealIndex: 4 },
            mealNutritionContent: { calories: 300 },
            loggedFoods: [],
          },
        ],
      }),
    )
    .on(ROUTES.settings, {
      displayName: fx.TRAP_DISPLAY_NAME,
      preferredLocale: 'en',
      measurementSystem: 'metric',
      timeZone: 'Europe/Warsaw',
      firstDayOfWeek: { dayName: 'monday', dayId: 2 },
      availableTrainingDays: ['MONDAY', { dayName: 'WEDNESDAY' }],
    })
    .on(ROUTES.menstrualSummary, (r: RecordedRequest) =>
      json({
        startDate: '2026-03-01',
        dayInCycle: 14,
        cycleLength: 28,
        predictedCycleLength: 28,
        currentPhase: 2,
        currentPhaseType: 'FOLLICULAR',
        pregnancyCycle: false,
        calendarDate: pathDate(r),
      }),
    )
    .on(ROUTES.menstrualDay, (r: RecordedRequest) =>
      json({
        dayLog: { flow: 'LIGHT', symptoms: ['A', 'B'], moods: ['C'], ovulationDay: false, notes: 'private' },
        daySummary: { dayInCycle: 14, calendarDate: pathDate(r) },
      }),
    );
  return garmin;
}
