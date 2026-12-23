# envguard

Zero-dependency CLI to audit environment variables -- find missing, unused, and undocumented env vars across your codebase.

## Install

```bash
npm install -g @faizkhairi/envguard
```

## Usage

```bash
envguard                      # Audit current directory
envguard ./my-project         # Audit a specific project
envguard --json               # Output as JSON (for CI pipelines)
envguard --format sarif > envguard.sarif   # SARIF 2.1.0 for code scanning
```

## What It Checks

| Type | Meaning |
|------|---------|
| **MISSING** | Referenced in code but not in `.env.example` |
| **UNUSED** | In `.env.example` but never referenced in code |
| **UNDOCUMENTED** | In `.env` but not documented in `.env.example` |
| **EMPTY** | Defined in `.env` but has no value |
| **SECRET** | `.env.example`, `.env.sample` or `.env.template` holds a value shaped like a real secret |

## Secret values in example files

Example env files are committed, so they should only hold placeholders. envguard checks every `.env.example`, `.env.sample` and `.env.template` in the audited directory and reports a **SECRET** finding when a value:

- matches a well-known token shape:

  | Shape | Pattern |
  |-------|---------|
  | AWS access key ID | `AKIA` or `ASIA` followed by 16 upper case letters or digits |
  | GitHub token | `ghp_`, `gho_`, `ghu_`, `ghs_` or `ghr_` followed by 36 or more letters or digits |
  | GitHub fine-grained token | `github_pat_` followed by 22 or more characters |
  | Slack token | `xoxb-`, `xoxa-`, `xoxp-`, `xoxr-` or `xoxs-` followed by 10 or more characters |
  | Stripe live key | `sk_live_` or `rk_live_` followed by 20 or more letters or digits |
  | Google API key | `AIza` followed by 35 characters |
  | npm token | `npm_` followed by 36 letters or digits |
  | Private key | a `-----BEGIN ... PRIVATE KEY-----` header |

- or looks randomly generated: 32 or more characters of letters, digits and `+ / = _ -`, and either hex with at least 3.2 bits of entropy per character, or a mix of upper case, lower case and digits with at least 4.2 bits per character. UUIDs, Stripe publishable keys (`pk_test_`, `pk_live_`) and variables whose name contains `PUBLIC`, `PUBLISHABLE`, `SITE_KEY`, `SHA` or `COMMIT` are not checked by this rule, since they usually hold public identifiers. The token shapes above are still checked for them.

To keep false positives low, values that look like placeholders are never flagged: empty values, `<...>`, `${...}`, `{{...}}`, runs of `xxx`, `***` or `...`, and values containing `example`, `placeholder`, `changeme`, `replace`, `dummy`, `fake`, `redacted`, `your_` or `_here`, or a sequential run such as `1234567` or `abcdefg`. So `your_api_key_here`, `sk_live_xxxxxxxx` and the AWS documentation key `AKIAIOSFODNN7EXAMPLE` pass. For the token shapes, only the matched token is tested, so a word like `example` elsewhere in a URL does not hide a real token.

To skip a value you know is not a secret, end its line with a comment:

```bash
CACHE_BUSTER=9f2c7a4e1b8d3f6a0c5e9b2d7f4a1c8e # envguard-ignore-secret
```

envguard never prints the value it flagged. `.env` itself is not checked, since it is meant to hold real values and should not be committed. To fix a finding, replace the value with a placeholder and rotate the secret if it was real.

## Example Output

```
envguard - Environment Variable Audit

  Scanned: 12 vars in code, 10 in .env, 8 in .env.example

  MISSING (2)
    x SMTP_HOST        Referenced in 1 file(s) but not in .env.example
    x STRIPE_SECRET     Referenced in 3 file(s) but not in .env.example

  UNUSED (1)
    ! LEGACY_API_KEY    Defined in .env.example but never referenced in code

  UNDOCUMENTED (1)
    ? DEBUG_MODE        Defined in .env but not documented in .env.example

  EMPTY (1)
    - JWT_SECRET        Defined in .env but has no value

  5 issue(s) found
```

## Supported Patterns

Detects env var references across languages and frameworks:

| Pattern | Example |
|---------|---------|
| `process.env.VAR` | Node.js, Next.js, NestJS |
| `process.env['VAR']` | Node.js bracket notation |
| `import.meta.env.VAR` | Vite, Nuxt, Astro |
| `Deno.env.get('VAR')` | Deno |
| `os.environ['VAR']` | Python |
| `os.getenv('VAR')` | Python |
| `os.Getenv("VAR")` | Go |
| `${VAR}` | Docker, YAML, shell |

## Scanned File Types

`.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` `.vue` `.svelte` `.astro` `.py` `.rb` `.go` `.rs` `.java` `.kt` `.yaml` `.yml` `.toml`

## Options

```
--format <format>    Output format: text (default), json or sarif
--json               Same as --format json
--include-builtins   Include built-in vars (NODE_ENV, PATH, etc.)
-h, --help           Show help
-v, --version        Show version
```

## Exit Codes

| Code | Meaning |
|------|---------|
| `0` | No issues, or only warnings (UNUSED, UNDOCUMENTED, EMPTY) |
| `1` | MISSING variables or SECRET values found |
| `2` | Invalid arguments, for example an unknown `--format` or a directory that does not exist |

## CI Integration

envguard exits with code `1` when missing variables or secret-shaped example values are found, making it easy to add to CI pipelines:

```yaml
# GitHub Actions
- run: npx @faizkhairi/envguard
```

```yaml
# GitLab CI
test:env:
  script: npx @faizkhairi/envguard
```

## SARIF and GitHub Code Scanning

`--format sarif` writes a [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) log to stdout. Each finding kind is a rule (`envguard/secret`, `envguard/missing`, `envguard/unused`, `envguard/undocumented`, `envguard/empty`). Each result has the file and, when known, the line. Paths are relative to the repository root (the nearest parent directory with a `.git` entry), with forward slashes and percent-encoding, so no machine paths end up in the file. Levels: SECRET and MISSING are `error`, UNUSED and UNDOCUMENTED are `warning`, EMPTY is `note`. Exit codes are the same as for the other formats.

```bash
npx @faizkhairi/envguard --format sarif > envguard.sarif
```

### GitHub Action

This repository is also a composite GitHub Action. It runs envguard, writes a SARIF file and exposes its path as the `sarif-file` output, ready for `github/codeql-action/upload-sarif`:

```yaml
name: envguard

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  envguard:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write # upload-sarif needs this
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1

      - name: Audit env vars
        id: envguard
        # Pin to the full commit SHA of an envguard release tag
        uses: faizkhairi/envguard@<release-commit-sha> # vX.Y.Z
        with:
          path: .

      - name: Upload SARIF to code scanning
        uses: github/codeql-action/upload-sarif@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4.39.7
        with:
          sarif_file: ${{ steps.envguard.outputs.sarif-file }}
          category: envguard
```

Findings then show up under the repository's **Security > Code scanning** tab and as annotations on pull requests.

| Input | Default | Meaning |
|-------|---------|---------|
| `path` | `.` | Directory to audit, relative to the workspace |
| `args` | | Extra envguard options, for example `--include-builtins` |
| `sarif-file` | `envguard.sarif` | Where to write the SARIF file |
| `fail-on-findings` | `false` | Fail the step when envguard exits `1`. The SARIF file is written first either way |
| `version` | | envguard version to run from npm. Empty runs the version matching the action's ref. `source` builds and runs the action's own checked-out code |

| Output | Meaning |
|--------|---------|
| `sarif-file` | Path of the SARIF file that was written |
| `exit-code` | envguard's exit code (`0` or `1`) |

By default the step passes and code scanning reports the findings. To also fail the job, set `fail-on-findings: 'true'` and give the upload step `if: ${{ !cancelled() }}` so the SARIF is still uploaded. The action needs Node.js 18 or later on the runner (GitHub-hosted runners have it) and runs envguard with `npx`, so it needs access to the npm registry unless `version: source` is set.

## Programmatic API

```typescript
import { scanDirectory, discoverEnvFiles, findExampleFile, findPrimaryEnv, audit, reportSARIF } from '@faizkhairi/envguard'

const scan = scanDirectory('./my-project')
const envFiles = discoverEnvFiles('./my-project')
const result = audit(scan, findPrimaryEnv(envFiles), findExampleFile(envFiles))

console.log(result.summary)    // { missing: 2, unused: 1, ... }
console.log(result.issues)     // [{ type: 'missing', variable: 'SMTP_HOST', ... }]
console.log(reportSARIF(result)) // SARIF 2.1.0 JSON string
```

## License

MIT
