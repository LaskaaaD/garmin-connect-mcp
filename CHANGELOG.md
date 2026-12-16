# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/). The response envelope has its own `schemaVersion`; breaking changes to it bump the major version.

## [Unreleased]

### Fixed

- `fitnessAge` now accepts both a single `FitnessAgeDTO` object (returned by the live Garmin Personal API) and an array of objects.

Changes from the pre-release audit. None of them has been verified against the live API.

### Fixed

- Today's incomplete daily totals (steps, stress, calories, intensity minutes, Body Battery, respiration, SpO2) are no longer compared with full days in trends, baselines, period comparisons and the recovery overview; such comparisons report `day_in_progress` and a `partial_day` warning.
- Days without uploaded wellness data (`includesWellnessData: false`) no longer return Garmin's zeros as measurements.
- Recovery signals are `insufficient_data` instead of `ok` when no metric could be compared, and list the metrics that were not compared and why.
- The daily briefing flags data as possibly stale when the last sync is older than six hours; both briefings report `syncAgeMinutes` and a `stale_sync` warning.
- A briefing section without any values is `no_data` instead of `ok`.
- Record limits keep the most recent rows (they kept the oldest), mark the result `partial` and add a `record_limit` warning; composite activity lists respect `GARMIN_MAX_RECORDS`.
- Response size budgeting counts the truncation report and shortens lists proportionally; date-ordered lists keep their newest entries.
- `untrustedTextFields` lists the paths where untrusted text really appears in the final response (the morning briefing pointed to a path that did not exist).
- Wellness activity start and end times are read from ConnectTimestamp objects (they were always null).
- Activity and user-settings time zones with a "/" (IANA names) are no longer dropped.
- Workout step targets are decoded (heart rate bpm + 100, power watts + 1000, otherwise percentages) and returned with their unit.
- Units documented in the spec for running dynamics, temperature and sweat loss are now stated.
- Pagination of `search_activities` no longer stops early when Garmin returns items that fail validation.
- A rejected Personal API key is not sent to Garmin again for two minutes.
- After HTTP 429, upstream requests pause for Retry-After (at most five minutes) instead of continuing.
- Every tool call has a time limit (`GARMIN_TOOL_TIMEOUT_MS`, default 45 s); composite reports return the sections finished by then. The default HTTP timeout is now 10 s.
- Unexpected internal errors are labelled `internal_error` (not `upstream_error`) and logged with a redacted cause; cancelled calls no longer appear as failed sections.
- A composite report in which no section could be built is a tool error with the upstream error code.
- `get_capabilities` no longer contacts Garmin to look up the time zone.

### Security and privacy

- `GARMIN_TOOLS_DENY` also keeps the denied tool's data out of composite reports (`disabled_by_policy`). Documentation now explains that toolsets and the allow list only hide tools.
- `search_activities` rejects location sort and filter fields without `GARMIN_ALLOW_LOCATION`, offers the text search only with `GARMIN_ALLOW_FREE_TEXT` (Garmin also searches private descriptions), and applies `GARMIN_MAX_HISTORY_DAYS` and the future-date check.
- Custom meal names are returned only with `GARMIN_ALLOW_FREE_TEXT`, as documented.
- Raw mode marks the whole payload as untrusted text and states that the privacy flags do not apply to it.
- The text sanitizer also removes Unicode tag characters, variation selectors, soft hyphens and other invisible format characters.
- Redaction: case-insensitive credential schemes, URL-encoded secrets, and sensitive keys such as `refresh_token`, `x-api-key` and `client_secret`.
- `export_activity_file` no longer returns the absolute file path; `GARMIN_MAX_FILE_BYTES` is limited to the 50 MiB that is actually enforced.
- One tool call can cause at most 80 upstream requests.
- Configuration errors do not echo values that do not look like names.
- The capabilities resource is not registered when `get_capabilities` is denied.
- Release workflow: no dependency cache and no install scripts in the release build; the API drift workflow runs only by hand. `docs/releasing.md` describes the environment and tag protection. `zod` is pinned; `.npmrc` is ignored by git.
- ESLint layering rules now also forbid process, file-system and network modules in the pure layers and direct `fetch` or URL building in tools.

### Changed

- `tools/list` is about 40% smaller (about 43,000 instead of 71,000 characters with the default tools): no repeated output schema, no `detail` parameter on tools without a detailed variant, no repeated missing-data sentence; every `search_activities` parameter is described.
- Server instructions and `garmin://docs/overview` describe all composite tools, every status value, the warning codes and what to do after a rate limit.
- `intensityMinutesGoal` in the daily summary is renamed to `weeklyIntensityMinutesGoal` (Garmin's goal is weekly).
- `get_morning_briefing` keys `baselineComparison.metrics` by metric id (`hrv_last_night`, `sleep_score`, `sleep_duration`, `resting_heart_rate`) instead of field names, like the other composite tools and the `metrics` input of `get_health_trends`; the units of each metric are listed in `units`.
- `api:diff` also compares required flags, parameter types, enum values, server hosts and top-level response fields; it has its own tests. `docs/api-coverage.md` separates implemented, spec-checked, synthetic-tested and live-verified operations.
- The registry's endpoint-to-tool mapping is derived from a test of the real call sites.
- `smoke:live` also checks activity details, workouts, the file download (`--include-file`, not saved) and the morning briefing statuses (`--briefing`), and no longer prints exact counts.
- README: working `claude mcp add` commands for macOS/Linux and Windows, a key prompt that works in zsh, a personal-use statement and a fuller medical disclaimer.

## [0.1.0] - not yet released

### Added

- MCP server over stdio for the Garmin Connect Personal API 1.0.0, covering all 28 documented operations.
- Personal API key authentication with in-memory access tokens (single-flight refresh, one retry on HTTP 401).
- 20 atomic tools, 9 composite tools and `get_capabilities`; opt-in `get_menstrual_cycle` and `export_activity_file`.
- Unified response envelope with section statuses, data quality, freshness, units and untrusted-text markers.
- Deterministic analytics: baselines (median and IQR), trends (OLS with a minimum sample size), period comparison, coverage and sleep regularity (circular statistics).
- Privacy controls: field allowlists, location/profile/free-text/raw flags, toolsets and tool allow/deny lists.
- Server instructions, documentation resources and prompts for agents.
- `doctor` command for configuration and connection checks.
- In-memory cache with request deduplication, rate limiting, retries with backoff and response size budgets.
- Endpoint registry with API drift detection against Garmin's published OpenAPI document.
