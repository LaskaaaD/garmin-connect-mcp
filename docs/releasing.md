# Releasing

Publishing to npm and creating GitHub releases requires an explicit decision by the maintainer. Nothing in this repository publishes automatically on merge.

## One-time setup (maintainer)

1. Choose the npm scope and set `name` in `package.json` (for example `@your-scope/garmin-connect-mcp`), then replace `@laskaaad/garmin-connect-mcp` in the README and docs.
2. Remove `"private": true` from `package.json` when the first release is approved.
3. Configure npm trusted publishing for the repository's `release.yml` workflow (no long-lived npm token in GitHub secrets).
4. Create a protected GitHub environment named `npm-publish`:
   - required reviewers, with "Prevent self-review" turned on when there is more than one maintainer;
   - deployment branches and tags limited to tags matching `v*.*.*`;
   - no environment secrets (trusted publishing uses OIDC).
5. Add a tag ruleset for `v*.*.*`: only maintainers may create tags, and tags cannot be updated or deleted.
6. Enable branch protection, required status checks (CI, security), secret scanning and push protection.
7. In the npm package settings, require two-factor authentication and disallow publishing with tokens once trusted publishing works.

## Before each release

1. Read Garmin's current Personal API terms and brand guidelines; confirm nothing changed that affects the project.
2. Run the `api-drift` workflow by hand (or `npm run api:spec:fetch && npm run api:diff` locally): no unexpected drift.
3. Optional but recommended: the maintainer runs the [live test](#live-test-with-your-own-key) and checks the shapes (do not share the output publicly).
4. Update `CHANGELOG.md`, the version in `package.json` and `src/version.ts` (they must match).
5. `npm run check` and `npm run verify:release` pass locally.
6. Scan the full git history for secrets (for example with gitleaks).

## Live test with your own key

The live test is optional and never runs in CI. It prints endpoint names, outcomes, HTTP status codes and the field names and JSON types of each response; it prints no values and writes no files.

1. In Garmin Connect, create a Personal API key with the shortest expiry offered. Read Garmin's terms yourself before you accept them.
2. Store it in a file without putting it on the command line or in shell history (see the README quick start), for example `$env:APPDATA\garmin-connect-mcp\api-key` on Windows.
3. Run the test in your own terminal. Do not run it through an AI assistant: everything a command prints is sent to the model.

   ```sh
   GARMIN_API_KEY_FILE="$HOME/.config/garmin-connect-mcp/api-key" npm run smoke:live -- --yes --briefing
   ```

   ```powershell
   $env:GARMIN_API_KEY_FILE = "$env:APPDATA\garmin-connect-mcp\api-key"; npm run smoke:live -- --yes --briefing
   ```

   Add `--include-file` to download the newest activity file into memory only, and `--include-sensitive` for the menstrual cycle endpoints.

4. Check: every endpoint `ok` (or `no content` where you have no such data); the weight magnitude line says kilograms or grams as expected; the morning briefing sections are `ok` or `no_data` and `possiblyStale` matches when your watch last synced.
5. Compare field names with `src/garmin/endpoints/*`. Report differences as an issue with field names only, never values.
6. Delete the key in Garmin Connect when you are done; its access tokens stop working too. Delete the key file.

## Release

1. Merge the release commit to `main`.
2. Create and push a signed tag `vX.Y.Z`.
3. The `release` workflow builds, tests, verifies the package, creates an SBOM and checksums, and waits for approval in the `npm-publish` environment.
4. After approval it publishes with provenance and creates a draft GitHub release with the SBOM and checksums attached. Review and publish the draft.

## After a release

- Install from npm in a clean directory and run `npx -y @laskaaad/garmin-connect-mcp --version`.
- Watch issues for regressions. There is no scheduled check of Garmin's API documentation; run the `api-drift` workflow by hand when needed.
