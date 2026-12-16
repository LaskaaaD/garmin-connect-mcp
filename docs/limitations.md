# Limitations

## Not available in the Personal API

Garmin Morning Report, Training Readiness, Training Status, acute/chronic training load, Recovery Time, Garmin Coach and training plans, scheduled (future) workouts, Race Predictor, Endurance Score, Hill Score, device lists, blood pressure, skin temperature, personal record lists, gear, badges, golf and courses. `get_capabilities` lists these so agents can say so instead of estimating them.

Available and worth knowing: Sleep Need (`sleepNeed`, `nextSleepNeed`), Garmin's HRV status and baseline, Body Battery at wake and charged during sleep, per-activity Training Effect and training load, time in heart rate zones, SpO2 (daily averages; the altitude acclimation fields of that endpoint are not exposed by this server), respiration, and body composition.

## Data and timing

- Only data synced from the watch to Garmin Connect is visible. `freshness.lastDeviceSyncAt` and `possiblyStale` help detect this.
- Today is incomplete; daily totals change until the day ends (`period.complete: false`).
- Garmin assigns a night's sleep to the date you woke up.
- Devices differ in what they measure. The server reports "not measured" only where Garmin says so (for example `deviceRemCapable: false`).

## Unverified API details

These are not stated in Garmin's API documentation and need confirmation on a live account (`npm run smoke:live`):

- Units of sleep need, HRV (milliseconds by convention), VO2 max (ml/kg/min by convention), several running dynamics fields, bone and muscle mass.
- Weight entries are documented in kilograms, while weight goals use grams. Values of 1000 or more are treated as grams and converted, with a warning.
- Maximum range per request for HRV, wellness activities and VO2 max (28 days assumed) and weight goals (364 days assumed).
- Rate limits are not documented. The default is 2 requests per second and 3 concurrent requests.

## Derived metrics

Baselines, trends, comparisons and regularity are simple, documented statistics (see [metrics-reference.md](metrics-reference.md)). They describe the user's own history. They are not clinical measures and not Garmin metrics.

## Product

- stdio transport only; no remote HTTP transport.
- No persistent storage; the cache lives as long as the process.
- Activity files are saved as downloaded (usually a ZIP containing a FIT file); FIT parsing is not included.
