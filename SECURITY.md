# Security policy

## Supported versions

Security fixes are released for the latest minor version.

## Reporting a vulnerability

Please report vulnerabilities **privately** using GitHub's "Report a vulnerability" button (Security → Advisories) in this repository. Do not open a public issue.

Include the affected version, a description, steps to reproduce and the impact. **Do not include real API keys, tokens or health data**; use synthetic examples. If a real key was exposed, revoke it in Garmin Connect (Settings → Personal API Token) before reporting.

We aim to acknowledge reports within 7 days and to agree on a disclosure timeline with you.

## Scope

In scope: leaks of keys or tokens, requests to hosts other than the documented Garmin hosts, bypasses of privacy flags or tool policy, writes outside the export directory, prompt-injection paths that make the server itself act, denial of service through crafted input.

Out of scope: behaviour of MCP clients or models, Garmin's own services, and issues that require a compromised local machine.

The security model is described in [docs/security.md](docs/security.md).
