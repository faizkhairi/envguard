# Changelog

All notable changes to this project are documented in this file.

## 1.1.1

### Fixed

- `${VAR}` was read as an env var reference in every scanned file, so a JavaScript or TypeScript template literal such as `` `Field "${P}" used` `` (common in generated code) was reported as a MISSING variable `P`. The `${VAR}` pattern is now read in `.yml`, `.yaml` and `.toml` files only, which keeps Docker Compose coverage. This applies to every other scanned language too: a `${VAR}` inside `.java`, `.kt`, `.rs`, `.rb`, `.go` or `.py` source (for example a Spring `@Value("${DB_URL}")` placeholder) is no longer read as an env var reference.
- A commented-out assignment in `.env.example`, `.env.sample` or `.env.template` (`# GITHUB_CLIENT_ID=""`, `#STRIPE_SECRET_KEY=`), the usual way to document an optional variable, now documents that key: it is no longer reported as MISSING or UNDOCUMENTED, and it is never reported as UNUSED. A line counts only when it is `#`, optional spaces, then an upper case key followed directly by `=`; prose comments do not count. The SECRET check now also reads the values of commented-out assignments.

## 1.1.0

### Added

- `--format sarif` writes the audit as a SARIF 2.1.0 log for GitHub code scanning and other SARIF tools. `--format json` and `--format text` are also accepted; `--json` still works.
- SECRET check: `.env.example`, `.env.sample` and `.env.template` files are checked for values shaped like real secrets (AWS access key IDs, GitHub, Slack, Stripe live, Google API, npm and SendGrid tokens, JSON Web Tokens, private keys with real key material, passwords in URLs, and long high-entropy strings that are not built from words). Placeholders such as `your_api_key_here`, `<token>` and `xxx` are not flagged, and the flagged value is never printed. A line ending in `# envguard-ignore-secret` is skipped. The check reads every assignment line of the example files, including lowercase keys, `export KEY=` lines, duplicates and multiline quoted values.
- A composite GitHub Action (`action.yml`) that runs envguard, writes a SARIF file and outputs its path for `github/codeql-action/upload-sarif`. It needs envguard 1.1.0 or later.
- Findings now carry a `locations` array (file relative to the audited directory, and the line when known) in `--json` output and the programmatic API. The JSON summary gains a `secret` count.
- Programmatic API: `reportSARIF`, `toSARIF`, `findExampleFiles`, `detectSecret`, `isPlaceholder` and `isHighEntropySecret`. `audit()` takes an optional fourth `options` argument with `exampleFiles`.

### Changed

- Exit code `1` is now also returned when a SECRET finding is reported (before, only MISSING findings returned `1`).
- An unknown `--format` value exits with code `2` and an error on stderr.
- A directory that does not exist exits with code `2` and an error on stderr. Before, it was reported as a clean audit.
- An unknown option prints a warning on stderr. It is still ignored and does not change the exit code.
- A tab before `#` now starts an inline comment, as a space does.

### Fixed

- A quoted value followed by an inline comment (`KEY="value" # note`) kept its quotes, and a `#` inside a quoted value (`KEY="a # b"`) cut the value short. A quoted value now ends at a closing quote that is followed by the end of the line or by an inline comment; quotes inside the value (`KEY='it's here'`) are kept as before.
- The README's programmatic API example imported from `envguard` instead of `@faizkhairi/envguard`.
