# Contributing

Thanks for helping! Please read [AGENTS.md](AGENTS.md) for the project rules; they apply to human contributors too.

## Before you start

- For larger changes, open an issue first to discuss the approach.
- This project only uses the official Garmin Connect Personal API as documented by Garmin. Contributions that use unofficial endpoints, login flows or scraping cannot be accepted.

## Development

```sh
npm ci
npm run check
```

See [docs/development.md](docs/development.md) for scripts, test data rules and how to add an endpoint.

## Pull requests

- Keep changes focused and include tests.
- Update generated docs (`npm run docs:generate`) and add a line to `CHANGELOG.md` under "Unreleased".
- **Never include real Garmin data, API keys, tokens, screenshots of personal data or logs from your account**, in code, tests, issues or PR descriptions. Use synthetic data.
- CI must pass. CI never has access to a Garmin key.

## Licensing

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).

## Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
