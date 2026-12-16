# Privacy

## What this server does

- Runs locally as a child process of your MCP client and talks over stdio. It opens no ports and has no telemetry, analytics or crash reporting.
- Sends HTTPS requests only to `personal.connectapi.garmin.com` (or `.cn`), using your own Personal API key.
- Keeps the access token and cached responses in memory only, for the lifetime of the process.
- Builds every response from an allowlist of fields. New fields added by Garmin are not passed on.
- Writes files only when you configure `GARMIN_EXPORT_DIR` and call `export_activity_file`.

## What this server cannot control

Your MCP client and the model behind it receive the tool results. If the model runs in the cloud, your health data is sent to that provider under their terms. Agents may also pass data to other tools or store it in memory. The server's instructions ask agents not to do this without your consent, but they are instructions, not enforcement. Choose your client, model and other connected tools accordingly.

## Data classes and defaults

| Class           | Examples                                                                         | Default                                                                                                           |
| --------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Reference       | activity types                                                                   | returned                                                                                                          |
| Standard health | sleep, HRV, Body Battery, stress, heart rate, steps, activities' metrics, weight | returned                                                                                                          |
| Personal        | display name, age, metabolic age, notes, descriptions, custom meal names         | removed (`GARMIN_ALLOW_PROFILE_DETAILS`, `GARMIN_ALLOW_FREE_TEXT`); activity names are returned as untrusted text |
| Location        | GPS start/end points, place names, location search filters, activity files       | removed (`GARMIN_ALLOW_LOCATION`); files only with `GARMIN_EXPORT_DIR`                                            |
| Sensitive       | menstrual cycle, pregnancy                                                       | tool not registered (`GARMIN_ENABLE_SENSITIVE_HEALTH`); never in composite reports                                |

Always removed: owner names and profile image URLs, social fields (likes, comments), device identifiers and user profile IDs, individual food names.

## Minimizing what agents see

- Give each agent its own instance with only the toolsets it needs (see [agent-guide.md](agent-guide.md#multiple-agents)).
- Toolsets and `GARMIN_TOOLS_ALLOW` only hide tools. To keep a kind of data out of composite reports as well, list its tool in `GARMIN_TOOLS_DENY` (for example `get_weight` or `search_activities`).
- Prefer composite tools: they return summaries, not raw series.
- Keep `GARMIN_ALLOW_RAW` off: raw mode returns Garmin's unfiltered JSON, and the location, profile and free-text settings do not apply to it.
- Use short date ranges; `GARMIN_MAX_HISTORY_DAYS` caps the ranges agents can request. Composite reports also read up to 91 earlier days internally for baselines (only summaries of them are returned).

## Garmin

Your use of the Personal API is governed by the terms you accepted when you created the key. Delete the key in Garmin Connect to revoke all access immediately; its tokens stop working too.
