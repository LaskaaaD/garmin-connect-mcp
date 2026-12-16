<p align="center">
  <img src="docs/assets/banner.svg" alt="@laskaaad/garmin-connect-mcp architecture banner" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.12" />
  <img src="https://img.shields.io/badge/License-Apache%202.0-0094E8?style=flat-square" alt="Apache-2.0 License" />
  <img src="https://img.shields.io/badge/MCP-stdio%20%7C%20read--only-0B111A?style=flat-square" alt="MCP stdio read-only" />
  <img src="https://img.shields.io/badge/Live%20API-26%2F28%20verified-22C55E?style=flat-square" alt="26/28 live API endpoints verified" />
</p>

# @laskaaad/garmin-connect-mcp

Unofficial, read-only, privacy-first [Model Context Protocol](https://modelcontextprotocol.io) server for the **official Garmin Connect Personal API**. It runs locally over stdio with your own Personal API key and gives AI agents structured, documented access to your sleep, HRV, Body Battery, stress, activities, training and body data.

> **Not affiliated with Garmin.** This is an independent open source project. It is not endorsed by, sponsored by or affiliated with Garmin Ltd. or its subsidiaries. "Garmin" and "Garmin Connect" are trademarks of their owners and are used only to describe compatibility.
>
> **Not a medical device and not medical advice.** It is not intended to diagnose, treat, cure, monitor or prevent any disease or condition. Values are estimates from consumer wearables and statistics derived from them. Do not change medication or treatment based on them; ask a qualified professional. In an emergency, contact your local emergency services.

## Why this server

- **Official API only.** It uses the Garmin Connect Personal API with a key you create in Garmin Connect. No username/password login, no cookies, no reverse engineering.
- **Agent-first output.** Every tool returns one documented JSON envelope with status, per-section status, data quality, freshness and units. Missing data is `null`, never `0`.
- **Composite reports.** Morning briefing, recovery overview, training overview, trends, baselines and period comparisons tolerate partial failures and label what is derived.
- **Privacy by default.** Output is built from an allowlist of fields. GPS, profile details, free-text notes and reproductive health data are off unless you enable them.
- **Local and read-only.** No HTTP server, no open ports, no telemetry. HTTPS only to the two documented Garmin hosts. Two runtime dependencies.
- **Complete coverage of the documented API.** All 28 operations of the Personal API 1.0.0 are implemented and checked against Garmin's published spec. 26 of 28 operations have been verified against the live Garmin Connect Personal API with `smoke:live`; the 2 menstrual cycle endpoints remain verified against the published spec and synthetic fixtures (see [API coverage](docs/api-coverage.md)).

## Important: where your data goes

The server runs on your computer, but **the MCP client decides what happens to tool results**. If you use it with a cloud-hosted model (for example in Claude Desktop or Claude Code), the health data returned by tools is sent to that model provider. "Local-first" describes this server, not your whole agent setup. Read [docs/privacy.md](docs/privacy.md).

## Requirements

- Node.js 22.12 or newer (22, 24 and 26 are tested).
- A Garmin Connect account and a **Personal API key** created at Garmin Connect → Settings → Personal API Token (`connect.garmin.com/app/settings/personalApiToken`). You accept Garmin's Personal API terms when you create it. Keys expire after the period you choose (30, 90, 180 days or one year) and are shown only once.
- An MCP client that supports stdio servers.

**Personal use only.** Each person creates their own Personal API key and accepts Garmin's terms for it. Do not share keys, and do not run this server as a service for other people or for commercial purposes: the Personal API is for an individual's own data. Apps for many users belong in the Garmin Connect Developer Program.

## Quick start

1. **Store the key in a file only you can read** (recommended; keeps it out of client config files and shell history).

   macOS / Linux:

   ```sh
   mkdir -p ~/.config/garmin-connect-mcp
   (umask 077; printf 'Garmin Personal API key: '; stty -echo; IFS= read -r KEY; stty echo; echo
    [ -n "$KEY" ] && printf '%s' "$KEY" > ~/.config/garmin-connect-mcp/api-key; unset KEY)
   ```

   This works in bash and zsh (the macOS default) and does not echo the key.

   Windows (PowerShell):

   ```powershell
   $dir = "$env:APPDATA\garmin-connect-mcp"; New-Item -ItemType Directory -Force $dir | Out-Null
   $secure = Read-Host "Garmin Personal API key" -AsSecureString
   [Net.NetworkCredential]::new('', $secure).Password | Set-Content -NoNewline -Encoding ascii "$dir\api-key"
   icacls "$dir\api-key" /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
   ```

2. **Check the setup** (prints configuration facts, never the key):

   macOS / Linux:

   ```sh
   GARMIN_API_KEY_FILE="$HOME/.config/garmin-connect-mcp/api-key" npx -y @laskaaad/garmin-connect-mcp doctor --check-connection
   ```

   Windows (PowerShell):

   ```powershell
   $env:GARMIN_API_KEY_FILE = "$env:APPDATA\garmin-connect-mcp\api-key"
   npx -y @laskaaad/garmin-connect-mcp doctor --check-connection
   ```

3. **Add it to your MCP client.** Claude Code (the server name comes first, then `-e`, then `--` and the command):

   macOS / Linux:

   ```sh
   claude mcp add garmin --transport stdio -e GARMIN_API_KEY_FILE="$HOME/.config/garmin-connect-mcp/api-key" -- npx -y @laskaaad/garmin-connect-mcp
   ```

   Windows (PowerShell; quote `'--'` so PowerShell passes it on):

   ```powershell
   claude mcp add garmin --transport stdio -e GARMIN_API_KEY_FILE="$env:APPDATA\garmin-connect-mcp\api-key" '--' npx -y '@laskaaad/garmin-connect-mcp'
   ```

   Other clients: [Claude Desktop](docs/integrations/claude-desktop.md), [Claude Code](docs/integrations/claude-code.md), [any MCP client](docs/integrations/generic-mcp-client.md).

4. Ask your agent: _"Give me my morning briefing"_ or _"How did my training and sleep look this week?"_

> The package is not published yet. Until it is, build from source: `git clone`, `npm ci`, `npm run build`, then use `node /path/to/garmin-connect-mcp/dist/index.js` instead of `npx -y @laskaaad/garmin-connect-mcp`.

Do not put the key on the command line or in shell history. If you prefer an environment variable, set `GARMIN_API_KEY` in your client's `env` configuration, and keep that file private.

## Tools

Start with composite tools; use atomic tools for depth. Full reference: [docs/tools.md](docs/tools.md).

<!-- tools:start -->

| Tool                      | Toolset          | Default | Purpose                                                                                                                                                                                                                                                        |
| ------------------------- | ---------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_capabilities`        | composite        | yes     | Describes this Garmin MCP instance: enabled and disabled tools with reasons, privacy settings, limits, and Garmin features the Personal API does not provide.                                                                                                  |
| `get_morning_briefing`    | composite        | yes     | One call for the start of the day: last night’s sleep, overnight HRV, Body Battery at wake and charged during sleep, resting heart rate, yesterday’s activity and load, and how today compares with the user’s own recent baseline.                            |
| `get_daily_briefing`      | composite        | yes     | The day so far (or a full past day): steps, calories, intensity minutes, stress, Body Battery, resting heart rate, activities, plus the preceding night’s sleep and HRV.                                                                                       |
| `get_recovery_overview`   | composite        | yes     | Recovery signals in one place: overnight HRV and Garmin HRV status, sleep over the last nights, resting heart rate, stress and Body Battery, each compared with the user’s own baseline.                                                                       |
| `get_training_overview`   | composite        | yes     | Training over a period (default the last 7 days): sessions, time, distance and Garmin training load by sport, Training Effect, time in heart rate zones, intensity minutes, latest VO2 max and optional recovery context.                                      |
| `get_health_trends`       | composite        | yes     | Direction and size of change for daily health metrics over a period (resting heart rate, HRV, sleep, stress, steps, Body Battery, weight and more).                                                                                                            |
| `get_sleep_analysis`      | composite        | yes     | Sleep patterns over several nights: averages, stage proportions, bedtime and wake time regularity, and the best and worst nights.                                                                                                                              |
| `get_personal_baseline`   | composite        | yes     | The user’s own typical range (median and interquartile range) for daily metrics, and where a given day falls within it.                                                                                                                                        |
| `compare_periods`         | composite        | yes     | Compares daily metric averages between two date ranges (for example this week versus last week, or before and after a change).                                                                                                                                 |
| `get_data_availability`   | composite        | yes     | Shows which kinds of data exist for recent days (sleep, HRV, resting heart rate, steps, stress, Body Battery, SpO2, respiration, weight) and the latest date with data for each.                                                                               |
| `get_sleep`               | sleep            | yes     | Garmin sleep data: duration, stages, sleep score, timing, Garmin sleep need (unit not documented), and overnight SpO2, respiration and stress averages.                                                                                                        |
| `get_hrv`                 | recovery         | yes     | Garmin overnight HRV: last-night average, 7-day average, Garmin HRV status and Garmin's own baseline range.                                                                                                                                                    |
| `get_body_battery`        | recovery         | yes     | Garmin Body Battery per day: charged and drained points, highest, lowest and latest level; detailed adds Garmin's events and a downsampled level series.                                                                                                       |
| `get_stress`              | recovery         | yes     | Garmin daily stress: overall stress level and time spent at rest, low, medium and high stress.                                                                                                                                                                 |
| `get_daily_heart_rate`    | recovery         | yes     | Garmin all-day heart rate for one date: resting, minimum, maximum and 7-day resting average; detailed adds a downsampled time series.                                                                                                                          |
| `get_spo2`                | recovery         | yes     | Garmin Pulse Ox (SpO2) summary for one date: average, lowest, latest, sleep average and 7-day average.                                                                                                                                                         |
| `get_daily_summary`       | wellness         | yes     | Garmin daily summary: steps, distance, calories, intensity minutes, resting heart rate, stress, Body Battery (including at wake and charged during sleep), SpO2, respiration, hydration and last device sync time.                                             |
| `get_steps`               | wellness         | yes     | Garmin daily step totals, step goal and distance for a range of days.                                                                                                                                                                                          |
| `get_hydration`           | wellness         | yes     | Logged fluid intake and hydration goal per day.                                                                                                                                                                                                                |
| `get_wellness_activities` | wellness         | yes     | Garmin wellness activity summaries (for example health monitoring sessions) with min/max/avg of heart rate, stress, respiration, SpO2 and HRV.                                                                                                                 |
| `search_activities`       | activities       | yes     | Searches recorded activities (workouts) with Garmin filters: dates, activity type, distance, duration, elevation, power and more. Text search is available only with GARMIN_ALLOW_FREE_TEXT=true, because Garmin also matches it against private descriptions. |
| `get_activity`            | activities       | yes     | Full details of one activity: summary metrics, training effect and load, running dynamics, power, optional splits and the structured workout it followed.                                                                                                      |
| `get_activity_types`      | activities       | yes     | Reference list of Garmin activity type keys and their parent types.                                                                                                                                                                                            |
| `get_vo2_max`             | performance      | yes     | Garmin VO2 max estimates per day (generic/running, cycling and rowing).                                                                                                                                                                                        |
| `get_fitness_age`         | performance      | yes     | Garmin Fitness Age as of a date, the achievable Fitness Age and the components behind it.                                                                                                                                                                      |
| `get_heart_rate_zones`    | performance      | yes     | The user's heart rate zone configuration per sport, with the resting, threshold and maximum heart rate used.                                                                                                                                                   |
| `get_weight`              | body             | yes     | Weight and body composition (BMI, body fat, body water, bone and muscle mass) from Garmin Connect.                                                                                                                                                             |
| `get_weight_goals`        | body             | yes     | Effective weight goals and weekly weight goal ranges set in Garmin Connect.                                                                                                                                                                                    |
| `get_nutrition`           | nutrition        | yes     | Food log totals for one day from Garmin Connect: calories, carbohydrates, protein and fat, goals, and per-meal totals.                                                                                                                                         |
| `get_user_settings`       | profile          | yes     | Garmin Connect settings needed to interpret data: time zone, measurement system, locale, units and training days.                                                                                                                                              |
| `get_menstrual_cycle`     | sensitive_health | opt-in  | Menstrual cycle tracking from Garmin Connect: cycle summary for a date, or the day view with logged data.                                                                                                                                                      |
| `export_activity_file`    | files            | opt-in  | Downloads the original activity file (usually a FIT file inside a ZIP) and saves it in GARMIN_EXPORT_DIR.                                                                                                                                                      |

<!-- tools:end -->

Resources: `garmin://docs/overview`, `garmin://docs/metrics`, `garmin://docs/privacy`, `garmin://docs/limitations`, `garmin://docs/capabilities` and `garmin://docs/workflows/{morning-briefing,training-analysis,recovery,daily-planning,weekly-review}`.

Prompts: `morning-briefing`, `weekly-review`, `training-analysis`, `recovery-check`, `daily-planning-summary`.

## Example response (synthetic data, shortened)

```json
{
  "schemaVersion": "1.0",
  "tool": "get_morning_briefing",
  "status": "partial",
  "period": {
    "date": "2026-03-15",
    "timezone": "America/Chicago",
    "timezoneSource": "config",
    "complete": false
  },
  "freshness": {
    "lastDeviceSyncAt": "2026-03-15T06:50:00-05:00",
    "syncAgeMinutes": 70,
    "possiblyStale": false
  },
  "sections": {
    "sleep": { "status": "ok", "source": "garmin", "data": { "sleepScore": 82, "durationSeconds": 27000 } },
    "hrv": { "status": "upstream_error", "errorCode": "UPSTREAM_UNAVAILABLE" }
  },
  "baselineComparison": {
    "source": "derived",
    "windowDays": 28,
    "metrics": {
      "sleep_score": { "current": 82, "median": 77, "p25": 73, "p75": 80, "position": "above_typical_range" }
    }
  },
  "dataQuality": {
    "missingMetrics": ["hrv"],
    "warnings": [],
    "endpointErrors": [{ "section": "hrv", "code": "UPSTREAM_UNAVAILABLE", "retryable": true }]
  },
  "untrustedTextFields": []
}
```

## Configuration

All configuration uses environment variables. The most important ones:

| Variable                                                                          | Default             | Purpose                                                       |
| --------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------- |
| `GARMIN_API_KEY_FILE`                                                             | –                   | Absolute path to a file containing the key (recommended).     |
| `GARMIN_API_KEY` / `GARMIN_PERSONAL_API_KEY`                                      | –                   | The key itself. Use only one source.                          |
| `GARMIN_REGION`                                                                   | `global`            | `cn` for accounts in China (`personal.connectapi.garmin.cn`). |
| `GARMIN_TIMEZONE`                                                                 | Garmin user setting | IANA time zone for "today" and date ranges.                   |
| `GARMIN_TOOLSETS`                                                                 | all non-sensitive   | Comma-separated toolsets, `all` or `default`.                 |
| `GARMIN_TOOLS_ALLOW` / `GARMIN_TOOLS_DENY`                                        | –                   | Tool-level allow and deny lists.                              |
| `GARMIN_ENABLE_SENSITIVE_HEALTH`                                                  | `false`             | Enables the menstrual cycle tool.                             |
| `GARMIN_ALLOW_LOCATION`, `GARMIN_ALLOW_PROFILE_DETAILS`, `GARMIN_ALLOW_FREE_TEXT` | `false`             | Return GPS/places, profile details, notes and descriptions.   |
| `GARMIN_ALLOW_RAW`                                                                | `false`             | Allow `detail: "raw"` (unnormalized upstream data).           |
| `GARMIN_EXPORT_DIR`                                                               | –                   | Enables `export_activity_file` into this absolute directory.  |

Limits, cache, rate limiting and logging: [docs/configuration.md](docs/configuration.md). Copy [.env.example](.env.example) as a template; never commit a real key.

## Using it with several agents

Run separate MCP instances with different configurations: for example a "day planner" with `GARMIN_TOOLSETS=composite`, and a "training coach" with `GARMIN_TOOLSETS=composite,activities,performance`. Disabled tools are not registered at all. MCP annotations such as `readOnlyHint` are hints for clients, not a security boundary; the configuration is. See [docs/agent-guide.md](docs/agent-guide.md).

## Documentation

- [Agent guide](docs/agent-guide.md): response contract, statuses, workflows
- [Tools](docs/tools.md) and [metrics reference](docs/metrics-reference.md)
- [API coverage](docs/api-coverage.md) (28/28 operations implemented and spec-checked; live verification pending)
- [Configuration](docs/configuration.md), [privacy](docs/privacy.md), [security](docs/security.md), [limitations](docs/limitations.md), [troubleshooting](docs/troubleshooting.md)
- [Architecture](docs/architecture.md), [development](docs/development.md), [releasing](docs/releasing.md)

## Limitations

The Personal API does not provide Garmin's Morning Report, Training Readiness, Training Status, acute/chronic load, Recovery Time, scheduled workouts, Race Predictor, device lists, blood pressure or skin temperature. The server says so instead of estimating them. Garmin does not document rate limits; the server limits itself. Some units are not documented by Garmin and are labelled as such. Details: [docs/limitations.md](docs/limitations.md).

## Contributing and security

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Never include real Garmin data or keys in issues, tests or pull requests. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE).
