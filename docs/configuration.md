# Configuration

The server reads only the variables listed here. Unknown `GARMIN_*` variables produce a warning (to catch typos); all other environment variables are ignored. Invalid values stop the server with a clear message that never includes secret values. Run `garmin-connect-mcp doctor` to check a configuration.

## API key

| Variable                  | Description                                                                  |
| ------------------------- | ---------------------------------------------------------------------------- |
| `GARMIN_API_KEY_FILE`     | Absolute path to a file that contains only the key (recommended). Max 8 KiB. |
| `GARMIN_API_KEY`          | The key.                                                                     |
| `GARMIN_PERSONAL_API_KEY` | Alias of `GARMIN_API_KEY` (same name as Garmin's Python client).             |

Use exactly one source. If both key variables are set to different values, or a key variable and the key file are both set, the server refuses to start. Without a key the server still starts: `get_capabilities` and documentation work, and data tools return `GARMIN_KEY_MISSING` with setup instructions.

The key is exchanged for a 24-hour access token that is kept in memory only. The key and tokens are never written to disk, logged or returned by tools.

## Region and time

| Variable          | Default  | Description                                                                                                                                                                       |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GARMIN_REGION`   | `global` | `global` → `personal.connectapi.garmin.com`, `cn` → `personal.connectapi.garmin.cn`. Custom base URLs are not supported (a different host would receive your key).                |
| `GARMIN_TIMEZONE` | –        | IANA zone, for example `America/Chicago`. If unset, the time zone from Garmin user settings is used, then the system time zone (reported as `timezoneSource: "system_fallback"`). |

## Tools and privacy

| Variable                         | Default   | Description                                                                                                                                                                                                                                                                             |
| -------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GARMIN_TOOLSETS`                | `default` | Comma-separated: `composite`, `sleep`, `recovery`, `wellness`, `activities`, `performance`, `body`, `nutrition`, `profile`, `sensitive_health`, `files`; or `all` / `default` (everything except `sensitive_health` and `files`). `get_capabilities` is always available unless denied. |
| `GARMIN_TOOLS_ALLOW`             | –         | Only these tools (comma-separated names) are registered. This chooses what the agent sees; composite reports still read the data they need.                                                                                                                                             |
| `GARMIN_TOOLS_DENY`              | –         | These tools are never registered, and composite reports leave out their data (`disabled_by_policy`). Deny wins over allow.                                                                                                                                                              |
| `GARMIN_ENABLE_SENSITIVE_HEALTH` | `false`   | Registers `get_menstrual_cycle`. Never included in composite tools.                                                                                                                                                                                                                     |
| `GARMIN_ALLOW_LOCATION`          | `false`   | Returns GPS coordinates and place names, and enables location filters in `search_activities`.                                                                                                                                                                                           |
| `GARMIN_ALLOW_PROFILE_DETAILS`   | `false`   | Returns display name, chronological age and metabolic age.                                                                                                                                                                                                                              |
| `GARMIN_ALLOW_FREE_TEXT`         | `false`   | Returns notes, descriptions and custom meal names (still marked as untrusted text) and enables the text search of `search_activities`. Activity names are always returned as untrusted text.                                                                                            |
| `GARMIN_ALLOW_RAW`               | `false`   | Accepts `detail: "raw"`: unnormalized upstream JSON (still redacted and size-capped).                                                                                                                                                                                                   |
| `GARMIN_EXPORT_DIR`              | –         | Absolute path to an existing directory (not a symlink). Registers `export_activity_file`.                                                                                                                                                                                               |

Booleans accept `true/false`, `1/0`, `yes/no`, `on/off`.

## Limits

| Variable                    | Default  | Range        | Description                                                                                             |
| --------------------------- | -------- | ------------ | ------------------------------------------------------------------------------------------------------- |
| `GARMIN_MAX_HISTORY_DAYS`   | 366      | 1–3660       | Longest date range a tool accepts.                                                                      |
| `GARMIN_MAX_RECORDS`        | 100      | 1–1000       | Maximum list items per response.                                                                        |
| `GARMIN_MAX_RESPONSE_CHARS` | 40000    | 2000–500000  | Response size cap. Larger results are shortened (series first, then lists) and reported in `truncated`. |
| `GARMIN_MAX_FILE_BYTES`     | 52428800 | 1 KiB–50 MiB | Maximum exported file size. 50 MiB is also this server's hard limit for one download.                   |

## Network, cache and logging

| Variable                     | Default | Description                                                                                                                                 |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GARMIN_CACHE_ENABLED`       | `true`  | In-memory cache for this process only (never on disk). TTL: reference data 24 h, data older than 2 days 6 h, yesterday 15 min, today 5 min. |
| `GARMIN_REQUESTS_PER_SECOND` | 2       | 0.1–20. Garmin does not document rate limits; keep this low.                                                                                |
| `GARMIN_MAX_CONCURRENCY`     | 3       | 1–10 concurrent upstream requests.                                                                                                          |
| `GARMIN_HTTP_TIMEOUT_MS`     | 10000   | 1000–120000 per request.                                                                                                                    |
| `GARMIN_TOOL_TIMEOUT_MS`     | 45000   | 5000–600000. Time limit for one tool call, retries included. A composite report returns the sections finished by then.                      |
| `GARMIN_LOG_LEVEL`           | `warn`  | `error`, `warn`, `info`, `debug`. Logs are JSON lines on stderr. Secrets and health values are never logged, also in debug mode.            |

## Example

See [.env.example](../.env.example). Most MCP clients take these variables in an `env` block of their configuration (see [integrations](integrations/)).
