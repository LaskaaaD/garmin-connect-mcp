# Architecture

```text
MCP client (Claude Code, Claude Desktop, any stdio client)
      │ stdio: JSON-RPC on stdout, logs on stderr
┌─────▼────────────────────────────────────────────────────────────┐
│ mcp/        server instructions, resources, prompts              │
│ tools/      defineTool → policy gate → input validation → run    │
│             → envelope → size budget → redaction                 │
│   atomic/     one tool per metric (date or range)                │
│   composite/  reports built from sections with partial failure   │
├──────────────────────────────────────────────────────────────────┤
│ domain/     normalizers (field allowlists, units, untrusted text)│
│ analytics/  statistics, baselines, trends, regularity            │
│ time/       calendar dates, time zones, range chunking           │
├──────────────────────────────────────────────────────────────────┤
│ garmin/gateway   registry lookup → chunking → cache + dedup      │
│                  → authorized request → response validation     │
│ garmin/http      URL policy, timeout, abort, size limits,        │
│                  redirects blocked, retry, rate limiter          │
│ garmin/auth      token manager (memory, single-flight, 401 once) │
└─────┬────────────────────────────────────────────────────────────┘
      │ HTTPS only to personal.connectapi.garmin.com | .cn
Garmin Connect Personal API
```

Layering is enforced by ESLint: `domain/`, `analytics/` and `time/` are pure (no I/O; type-only imports from `garmin/`); tools never import the HTTP client directly.

## Key components

- **Endpoint registry** (`src/garmin/registry.ts`, `src/garmin/endpoints/`): the single source of truth for the 28 operations: path, strict parameter schema, request mapping, range limit and its source, response kind and limits, lenient response schema, data classes, cache class, toolset, tools, spec reference for drift detection, unit notes and verification date. Docs in [api-coverage.md](api-coverage.md) are generated from it.
- **Gateway** (`src/garmin/gateway.ts`): validates parameters, splits long ranges into the documented request sizes (sequentially), caches results in memory with TTLs by data age, deduplicates identical in-flight requests (each caller can still cancel its own wait), validates responses and merges chunks.
- **Token manager** (`src/garmin/auth.ts`): exchanges the key for a JWT (plain-text response), reads `exp` without verifying the signature, refreshes 10 minutes before expiry, single-flight; on HTTP 401 it refreshes once and retries once.
- **HTTP client** (`src/garmin/http.ts`): injected `fetch`, `AbortSignal` with timeout, streaming size limits, content-type checks, retries for 429/502/503/504 and network errors with full-jitter backoff and `Retry-After`, global token bucket and concurrency semaphore.
- **Normalizers** (`src/domain/`): build output objects field by field; convert units only where documented; turn Garmin's negative "no reading" markers into `null`; mark human-written text as untrusted.
- **Envelope and budget** (`src/domain/envelope.ts`, `fit.ts`): one response contract; oversized responses are shortened by halving the largest arrays (series keep first and last points) and the cuts are reported.
- **Composite reports** (`src/tools/composite/`): each section is built independently; a failing endpoint becomes a section status and an `endpointErrors` entry instead of failing the report.

## Decisions

1. **MCP TypeScript SDK v2** (stable line). Pinned exactly; `serveStdio` supports clients of both protocol eras.
2. **Native fetch** instead of an HTTP library: fewer dependencies, built-in abort support.
3. **No base URL override**: changing the host would send the key elsewhere. Only the two documented regions.
4. **Output allowlists** instead of denylists: new upstream fields never leak by default.
5. **One tool per metric** with `date` or a range; the server picks the daily or range endpoint and chunks.
6. **Per-instance configuration** as access control (toolsets, allow/deny lists); no identities or RBAC.
7. **Environment variables only**; works in every MCP client.
8. **No archive extraction or FIT parsing** in 1.0.
9. **No database, queue or Docker image** in 1.0: a stdio process is short-lived and local.
10. **Agent docs embedded as TypeScript strings** so the package needs no asset files.

## Testing

Unit, contract (table-driven over all 28 registry entries), security, composite, robustness (empty, sparse and wrongly typed upstream data for every tool) and integration tests (a real server process over stdio with an injected synthetic Garmin API). No test uses the network or a real key. See [development.md](development.md).
