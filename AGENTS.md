# AGENTS.md

Instructions for AI coding agents working on this repository. (For agents that _use_ the MCP server, see [docs/agent-guide.md](docs/agent-guide.md).)

## Project

A read-only MCP server (TypeScript, stdio) for the official Garmin Connect Personal API. Architecture: [docs/architecture.md](docs/architecture.md).

## Commands

- `npm ci` – install
- `npm run build` – compile to `dist/`
- `npm test` – unit, contract, security, composite and robustness tests
- `npm run test:integration` – real server over stdio with a synthetic API
- `npm run check` – everything CI runs
- `npm run docs:generate` – after changing tools, endpoints or metrics docs

## Hard rules

- **No real data or secrets.** Never add real Garmin responses, API keys, tokens or personal data to code, tests, fixtures, docs, examples or logs. Fixtures are synthetic.
- **Official API only.** No username/password login, cookies, internal or undocumented endpoints, or invented parameters, units or formats. Every endpoint is defined in the registry (`src/garmin/endpoints/`) from the published spec.
- **Read-only.** Data operations are GET. The only POST is the token request. No command execution, dynamic code or arbitrary file access.
- **Network.** HTTPS only to `personal.connectapi.garmin.com` / `.cn`; no base URL overrides; no generic HTTP tool; no listening ports; no telemetry.
- **stdout is MCP only.** Use the logger (stderr). `console` is forbidden in `src/`.
- **Privacy by allowlist.** Normalizers build outputs field by field. Personal, location and sensitive data stay behind their flags. Composite tools never use the `sensitive_health` toolset.
- **Missing data is `null`, never `0`.** Unknown units are labelled, not guessed.
- **Layers.** `domain/`, `analytics/` and `time/` stay pure. Tools call the gateway, never the HTTP client.
- **Language.** Code, comments, docs, test names and CLI messages in English.

## Definition of done for a change

`npm run check` passes; new behaviour has tests (including privacy tests for new fields); generated docs are updated; `CHANGELOG.md` has an entry under "Unreleased".
