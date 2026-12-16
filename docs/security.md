# Security model

To report a vulnerability, see [SECURITY.md](../SECURITY.md).

## Assets

The Personal API key, access tokens, and the user's health, profile and location data.

## Trust boundaries

1. **MCP client and model** (untrusted for policy decisions): sends tool calls; may be influenced by prompt injection.
2. **This server** (trusted): enforces configuration, validates input, minimizes output.
3. **Garmin Personal API** (trusted for data, untrusted for content): returns data that includes human-written text.
4. **Local filesystem**: only the configured export directory and the key file are touched.

## Threats and mitigations

| Threat                                        | Mitigation                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key or token leak                             | Key only from env or an absolute key file; tokens in memory only. A redactor masks `Authorization` values, `ApiKey`/`Bearer` credentials, JWTs and the exact key and token values in every log line and error. `doctor` and `get_capabilities` show only whether a key is set and where from. Debug logging does not disable redaction.                                                           |
| Key sent to another host (exfiltration, SSRF) | Two fixed HTTPS hosts; no base URL override; URLs built only from registry templates with validated, encoded path parameters (activity IDs are digits only); redirects are rejected; no generic HTTP tool.                                                                                                                                                                                        |
| Prompt injection from Garmin data             | Human-written text is length-limited, stripped of control and bidirectional characters, listed in `untrustedTextFields`, and notes/descriptions are off by default. Server instructions tell agents to treat it as data.                                                                                                                                                                          |
| Excessive data exposure                       | Field allowlists, privacy flags, separate opt-in toolsets, size and record limits, no raw mode by default.                                                                                                                                                                                                                                                                                        |
| Reproductive health data                      | Separate tool, not registered by default, never used by composite tools.                                                                                                                                                                                                                                                                                                                          |
| File writes                                   | Only in `GARMIN_EXPORT_DIR` (absolute, existing, not a symlink, resolved with `realpath`). The server chooses the file name (`activity-<digits>.zip` or `.fit`), opens it with `O_EXCL` (and `O_NOFOLLOW` where available) and mode `0600`, enforces a size limit and checks the ZIP/FIT signature. Archives are not extracted, so archive bombs and path traversal inside archives do not apply. |
| Resource exhaustion                           | Input limits, maximum history range, record and response size caps, streaming body size limits, bounded cache, token bucket and concurrency limits, request timeouts, bounded retries with a time budget.                                                                                                                                                                                         |
| Unwanted writes upstream                      | All data operations are GET. The only POST is the token request.                                                                                                                                                                                                                                                                                                                                  |
| Supply chain                                  | Two runtime dependencies (`@modelcontextprotocol/server`, `zod`), lockfile, `npm ci`, Dependabot, license and secret checks on the package contents, provenance-enabled publishing from a protected CI environment.                                                                                                                                                                               |
| Agent with too many permissions               | Each MCP instance exposes only the configured tools; disabled tools are not registered. MCP annotations are hints, not enforcement.                                                                                                                                                                                                                                                               |

## Out of scope

- What MCP clients, models or other connected tools do with returned data.
- Compromise of the user's machine or account.
- Garmin's own handling of data.

## Logging

Logs go to stderr as JSON lines and contain endpoint IDs, HTTP status codes, durations, retry counts and cache outcomes. They never contain request or response bodies, headers, health values or user text. stdout carries only MCP JSON-RPC messages.
