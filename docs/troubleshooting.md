# Troubleshooting

Start with:

```sh
garmin-connect-mcp doctor                    # configuration only, no network
garmin-connect-mcp doctor --check-connection # also requests an access token
```

`doctor` never prints the key.

| Symptom                            | Cause and fix                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GARMIN_KEY_MISSING`               | No key configured for this MCP instance. Set `GARMIN_API_KEY_FILE` (or `GARMIN_API_KEY`) in the client's `env` block, then restart the client.    |
| `GARMIN_KEY_INVALID_OR_EXPIRED`    | Garmin rejected the key: it expired, was deleted, or was copied incompletely. Create a new key in Garmin Connect → Settings → Personal API Token. |
| `UNAUTHORIZED` after a fresh token | The key was revoked while the server was running. Create a new key.                                                                               |
| `FORBIDDEN`                        | Garmin refused this data for your account.                                                                                                        |
| `RATE_LIMITED`                     | Garmin asked to slow down. Wait `retryAfterSeconds`; lower `GARMIN_REQUESTS_PER_SECOND`.                                                          |
| `RANGE_TOO_LARGE`                  | Shorten the range or raise `GARMIN_MAX_HISTORY_DAYS`.                                                                                             |
| `RESPONSE_TOO_LARGE`               | Use `detail: "summary"`, a shorter range, or raise `GARMIN_MAX_RESPONSE_CHARS`.                                                                   |
| Everything is `no_data` for today  | The watch has not synced. Check `freshness.lastDeviceSyncAt`.                                                                                     |
| Dates seem off by one day          | Set `GARMIN_TIMEZONE`; check `period.timezoneSource`.                                                                                             |
| A tool is missing in the client    | It is disabled by `GARMIN_TOOLSETS`, `GARMIN_TOOLS_ALLOW`/`DENY` or an opt-in flag. `get_capabilities` lists disabled tools and why.              |
| `Configuration error` at start     | The message lists each invalid variable.                                                                                                          |
| Client shows "server disconnected" | Run the command from your client config in a terminal; errors go to stderr. Make sure Node.js 22.12+ is on the client's `PATH`.                   |

## Logs

Set `GARMIN_LOG_LEVEL=debug` to see request outcomes on stderr (endpoint, status, duration, retries). Logs never contain keys, tokens, bodies or health values. Your MCP client decides where stderr goes (for example Claude Desktop's MCP log files).

## Reporting a problem

Open an issue with the server version, Node version, OS, client, the error code and the `doctor` output. Do not include keys, tokens or real health data.
