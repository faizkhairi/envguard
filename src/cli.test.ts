import { describe, it, before, after } from 'node:test'
import * as assert from 'node:assert/strict'
import { spawnSync } from 'child_process'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// Shared with the action workflow, so both test the same fixture.
const fixture = require('../test/make-fixture.js') as {
  writeSecretFixture: (dir: string) => string
  EXPECTED: Array<{ ruleId: string; variable: string; file: string; line: number; level: string }>
  FAKE_AWS_ACCESS_KEY_ID: string
  FAKE_GITHUB_TOKEN: string
}

const CLI = resolve(__dirname, 'cli.js')
const PKG_VERSION: string = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf-8')).version

function run(args: string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8' })
  return { status: res.status, stdout: res.stdout, stderr: res.stderr }
}

describe('release metadata', () => {
  it('has the same version in package.json, package-lock.json and the top CHANGELOG heading', () => {
    const lock = JSON.parse(readFileSync(resolve(__dirname, '../package-lock.json'), 'utf-8'))
    assert.equal(lock.version, PKG_VERSION)
    assert.equal(lock.packages[''].version, PKG_VERSION)
    const changelog = readFileSync(resolve(__dirname, '../CHANGELOG.md'), 'utf-8')
    assert.equal(/^## (.+)$/m.exec(changelog)?.[1], PKG_VERSION)
  })
})

describe('CLI end to end', () => {
  let tmp: string
  let repo: string
  let project: string

  before(() => {
    tmp = mkdtempSync(join(tmpdir(), 'envguard-cli-'))
    // A fake repository root with the project in a subdirectory
    repo = join(tmp, 'repo')
    mkdirSync(join(repo, '.git'), { recursive: true })
    project = fixture.writeSecretFixture(join(repo, 'services', 'api'))
  })

  after(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  it('writes SARIF with repo-relative paths and exits 1 on secrets and missing vars', () => {
    const res = run(['services/api', '--format', 'sarif'], repo)
    assert.equal(res.status, 1, res.stderr)
    const log = JSON.parse(res.stdout)
    assert.equal(log.version, '2.1.0')
    assert.equal(log.runs[0].tool.driver.version, PKG_VERSION)
    const got = log.runs[0].results.map((r: any) => ({
      ruleId: r.ruleId,
      variable: r.message.text.split(':')[0],
      file: r.locations[0].physicalLocation.artifactLocation.uri,
      line: r.locations[0].physicalLocation.region.startLine,
      level: r.level,
    }))
    assert.deepEqual(got, [
      { ruleId: 'envguard/secret', variable: 'AWS_ACCESS_KEY_ID', file: 'services/api/.env.example', line: 3, level: 'error' },
      { ruleId: 'envguard/secret', variable: 'GITHUB_TOKEN', file: 'services/api/.env.example', line: 4, level: 'error' },
      { ruleId: 'envguard/missing', variable: 'SMTP_HOST', file: 'services/api/app.js', line: 7, level: 'error' },
      { ruleId: 'envguard/unused', variable: 'LEGACY_FLAG', file: 'services/api/.env.example', line: 7, level: 'warning' },
    ])
    // The shared expectation used by the action workflow agrees
    assert.deepEqual(
      got.map((g: any) => ({ ...g, file: g.file.replace('services/api/', '') })),
      fixture.EXPECTED
    )
    // Check the raw path, its JSON-escaped form (Windows backslashes) and a forward slash form
    for (const form of [tmp, JSON.stringify(tmp).slice(1, -1), tmp.replace(/\\/g, '/')]) {
      assert.ok(!res.stdout.includes(form), `absolute path leaked into SARIF: ${form}`)
    }
    assert.ok(!res.stdout.includes(fixture.FAKE_AWS_ACCESS_KEY_ID), 'secret value leaked into SARIF')
    assert.ok(!res.stdout.includes(fixture.FAKE_GITHUB_TOKEN), 'secret value leaked into SARIF')
    assert.equal(res.stderr, '')
  })

  it('accepts --format=sarif and resolves the repo root from inside the project', () => {
    const res = run(['--format=sarif'], project)
    assert.equal(res.status, 1)
    const uris = JSON.parse(res.stdout).runs[0].results.map(
      (r: any) => r.locations[0].physicalLocation.artifactLocation.uri
    )
    assert.equal(uris[0], 'services/api/.env.example')
  })

  it('reports secrets in text and JSON output without printing the value', () => {
    const text = run([project], tmp)
    assert.equal(text.status, 1)
    assert.match(text.stdout, /SECRET/)
    assert.match(text.stdout, /AWS_ACCESS_KEY_ID/)
    assert.ok(!text.stdout.includes(fixture.FAKE_AWS_ACCESS_KEY_ID))

    const json = run([project, '--json'], tmp)
    assert.equal(json.status, 1)
    const parsed = JSON.parse(json.stdout)
    assert.equal(parsed.summary.secret, 2)
    assert.equal(parsed.summary.missing, 1)
  })

  it('exits 0 when there are only warnings, and when there is nothing to report', () => {
    const warnOnly = join(tmp, 'warn-only')
    mkdirSync(warnOnly)
    writeFileSync(join(warnOnly, '.env.example'), 'FEATURE_FLAG=true\n')
    const res = run([warnOnly, '--format', 'sarif'], tmp)
    assert.equal(res.status, 0)
    assert.deepEqual(
      JSON.parse(res.stdout).runs[0].results.map((r: any) => [r.ruleId, r.level]),
      [['envguard/unused', 'warning']]
    )

    const empty = join(tmp, 'empty')
    mkdirSync(empty)
    const clean = run([empty, '--format', 'sarif'], tmp)
    assert.equal(clean.status, 0)
    assert.deepEqual(JSON.parse(clean.stdout).runs[0].results, [])
  })

  it('exits 2 when the directory does not exist, instead of reporting a clean audit', () => {
    const res = run(['does-not-exist', '--format', 'sarif'], tmp)
    assert.equal(res.status, 2)
    assert.equal(res.stdout, '')
    assert.match(res.stderr, /not a directory: does-not-exist/)
  })

  it('warns on stderr about an unknown option and keeps the exit code', () => {
    const dir = join(tmp, 'unknown-option')
    mkdirSync(dir)
    const res = run([dir, '--bogus', '-q', '--format', 'json'], tmp)
    assert.equal(res.status, 0)
    assert.equal(JSON.parse(res.stdout).summary.missing, 0)
    assert.equal(
      res.stderr,
      'envguard: ignoring unknown option: --bogus\nenvguard: ignoring unknown option: -q\n'
    )
  })

  it('rejects an unknown format with exit code 2', () => {
    const res = run(['--format', 'xml'], tmp)
    assert.equal(res.status, 2)
    assert.equal(res.stdout, '')
    assert.match(res.stderr, /Invalid --format value: xml/)
  })
})
