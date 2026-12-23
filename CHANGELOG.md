# Changelog

All notable changes to this project are documented in this file.

## Unreleased

### Added

- `--format sarif` writes the audit as a SARIF 2.1.0 log for GitHub code scanning and other SARIF tools. `--format json` and `--format text` are also accepted; `--json` still works.
- SECRET check: `.env.example`, `.env.sample` and `.env.template` files are checked for values shaped like real secrets (AWS access key IDs, GitHub, Slack, Stripe live, Google API and npm tokens, private key headers, and long high-entropy strings). Placeholders such as `your_api_key_here`, `<token>` and `xxx` are not flagged, and the flagged value is never printed. A line ending in `# envguard-ignore-secret` is skipped.
- A composite GitHub Action (`action.yml`) that runs envguard, writes a SARIF file and outputs its path for `github/codeql-action/upload-sarif`.
- Findings now carry a `locations` array (file relative to the audited directory, and the line when known) in `--json` output and the programmatic API. The JSON summary gains a `secret` count.
- Programmatic API: `reportSARIF`, `toSARIF`, `findExampleFiles`, `detectSecret`, `isPlaceholder` and `isHighEntropySecret`. `audit()` takes an optional fourth `options` argument with `exampleFiles`.

### Changed

- Exit code `1` is now also returned when a SECRET finding is reported (before, only MISSING findings returned `1`).
- An unknown `--format` value exits with code `2` and an error on stderr.
- A directory that does not exist exits with code `2` and an error on stderr. Before, it was reported as a clean audit.

### Fixed

- A quoted value followed by an inline comment (`KEY="value" # note`) kept its quotes, and a `#` inside a quoted value (`KEY="a # b"`) cut the value short. A quoted value now ends at its closing quote.
- The README's programmatic API example imported from `envguard` instead of `@faizkhairi/envguard`.
