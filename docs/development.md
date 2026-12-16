# Development

## Setup

```sh
npm ci
npm run build
npm run check      # format, lint, typecheck, unit tests with coverage, docs, API coverage, integration tests
```

Node.js 22.12+ is required. No Garmin key is needed for development or tests.

## Scripts

| Script                        | Purpose                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                 | Run the server from source (stdio).                                                                                                            |
| `npm test`                    | Unit, contract, security, composite and robustness tests.                                                                                      |
| `npm run test:integration`    | Spawns the server over stdio with a synthetic Garmin API.                                                                                      |
| `npm run test:coverage`       | Tests with coverage thresholds (90% lines, 85% branches; 95% for auth, HTTP, security and policy).                                             |
| `npm run docs:generate`       | Regenerates `docs/api-coverage.md`, `docs/tools.md`, `docs/metrics-reference.md` and the README tool table. `docs:check` verifies them in CI.  |
| `npm run api:coverage`        | Offline check that every documented operation maps to a tool.                                                                                  |
| `npm run api:spec:fetch`      | Downloads Garmin's public OpenAPI document to `.cache/` (gitignored; never commit it).                                                         |
| `npm run api:diff`            | Compares the downloaded spec with the registry and reports drift.                                                                              |
| `npm run verify:release`      | Builds, packs, scans the package for secrets and personal data, installs it in a clean directory and runs an MCP handshake. Publishes nothing. |
| `npm run check:licenses`      | Checks production dependency licenses.                                                                                                         |
| `npm run smoke:live -- --yes` | Manual check against your own account. Prints response shapes only, never values. Never run in CI.                                             |

## Test data

All fixtures are synthetic and written by hand from the public schemas. They include deliberate traps (GPS coordinates, an e-mail-like display name, prompt-injection text, negative "no reading" values, unknown fields) that privacy and normalization tests must catch. **Never add real Garmin responses, keys or tokens to the repository**, not even "anonymized" ones.

## Adding or changing an endpoint

1. Run `npm run api:spec:fetch && npm run api:diff` to see what changed.
2. Add or update the definition in `src/garmin/endpoints/` (strict params, lenient schema, range limit with its source, data classes, toolset, notes) and register it in `src/garmin/registry.ts`.
3. Add a normalizer in `src/domain/` that builds the output from an allowlist of fields.
4. Map it to a tool (new or existing) and add synthetic fixtures and tests (contract tests pick it up automatically).
5. Classify privacy: anything personal, location or sensitive must be behind the matching flag.
6. Run `npm run docs:generate` and `npm run check`.

New upstream endpoints never become tools automatically.

## Code conventions

- TypeScript strict mode, ESM, no `any` in `src/`.
- Code, comments, docs, test names and CLI messages in English.
- `console` is forbidden in `src/`; use the logger (stderr).
- Pure layers (`domain/`, `analytics/`, `time/`) do no I/O.
- Errors that reach users go through `GarminError` with a safe message.
