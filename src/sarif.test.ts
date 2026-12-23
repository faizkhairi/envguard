import { describe, it } from 'node:test'
import * as assert from 'node:assert/strict'
import { resolve } from 'path'
import { scanDirectory } from './scanner'
import { discoverEnvFiles, findExampleFile, findPrimaryEnv } from './parser'
import { audit, AuditResult } from './audit'
import { toSARIF, reportSARIF } from './sarif'

const FIXTURES = resolve(__dirname, '../test/fixtures')
const PKG_VERSION: string = require('../package.json').version

// Loose type for reading the SARIF object in assertions
type Any = any

function fixtureResult(): AuditResult {
  const scan = scanDirectory(FIXTURES)
  const envFiles = discoverEnvFiles(FIXTURES)
  return audit(scan, findPrimaryEnv(envFiles), findExampleFile(envFiles))
}

describe('SARIF output', () => {
  it('has the SARIF 2.1.0 envelope and tool driver', () => {
    const log: Any = toSARIF(fixtureResult())
    assert.equal(log.version, '2.1.0')
    assert.equal(log.$schema, 'https://json.schemastore.org/sarif-2.1.0.json')
    assert.equal(log.runs.length, 1)
    const driver = log.runs[0].tool.driver
    assert.equal(driver.name, 'envguard')
    assert.equal(driver.version, PKG_VERSION)
    assert.equal(driver.informationUri, 'https://github.com/faizkhairi/envguard')
  })

  it('defines one rule per finding kind with a description and help link', () => {
    const rules: Any[] = (toSARIF(fixtureResult()) as Any).runs[0].tool.driver.rules
    assert.deepEqual(
      rules.map((r) => [r.id, r.defaultConfiguration.level, r.helpUri]),
      [
        ['envguard/secret', 'error', 'https://github.com/faizkhairi/envguard#secret-values-in-example-files'],
        ['envguard/missing', 'error', 'https://github.com/faizkhairi/envguard#what-it-checks'],
        ['envguard/unused', 'warning', 'https://github.com/faizkhairi/envguard#what-it-checks'],
        ['envguard/undocumented', 'warning', 'https://github.com/faizkhairi/envguard#what-it-checks'],
        ['envguard/empty', 'note', 'https://github.com/faizkhairi/envguard#what-it-checks'],
      ]
    )
    for (const rule of rules) {
      assert.equal(typeof rule.shortDescription.text, 'string')
      assert.ok(rule.shortDescription.text.length > 0)
    }
    assert.deepEqual(rules[0].properties, { tags: ['security'], 'security-severity': '7.5' })
  })

  it('emits results with ruleId, level, message, relative uri and startLine', () => {
    const log: Any = toSARIF(fixtureResult(), { pathPrefix: 'test/fixtures' })
    const results: Any[] = log.runs[0].results
    const summary = results.map((r) => [
      r.ruleId,
      r.ruleIndex,
      r.level,
      r.message.text,
      r.locations[0].physicalLocation.artifactLocation.uri,
      r.locations[0].physicalLocation.region.startLine,
    ])
    assert.deepEqual(summary, [
      ['envguard/missing', 1, 'error', 'SMTP_HOST: Referenced in 1 file(s) but not in .env.example', 'test/fixtures/app.ts', 8],
      ['envguard/missing', 1, 'error', 'VITE_PUBLIC_URL: Referenced in 1 file(s) but not in .env.example', 'test/fixtures/app.ts', 11],
      ['envguard/unused', 2, 'warning', 'UNUSED_VAR: Defined in .env.example but never referenced in code', 'test/fixtures/.env.example', 5],
      ['envguard/undocumented', 3, 'warning', 'UNDOCUMENTED_SECRET: Defined in .env but not documented in .env.example', 'test/fixtures/.env', 5],
      ['envguard/empty', 4, 'note', 'JWT_SECRET: Defined in .env but has no value', 'test/fixtures/.env', 3],
    ])
    for (const r of results) {
      assert.equal(r.locations[0].physicalLocation.artifactLocation.uriBaseId, '%SRCROOT%')
    }
  })

  it('uses paths relative to the audited directory when there is no prefix', () => {
    const log: Any = toSARIF(fixtureResult())
    const uris = log.runs[0].results.map((r: Any) => r.locations[0].physicalLocation.artifactLocation.uri)
    assert.deepEqual(uris, ['app.ts', 'app.ts', '.env.example', '.env', '.env'])
  })

  it('normalizes a prefix with backslashes, ./ and a trailing slash, and keeps dot directories', () => {
    const uri = (prefix: string): string =>
      (toSARIF(fixtureResult(), { pathPrefix: prefix }) as Any).runs[0].results[0].locations[0].physicalLocation
        .artifactLocation.uri
    assert.equal(uri('packages\\api\\'), 'packages/api/app.ts')
    assert.equal(uri('./packages/api'), 'packages/api/app.ts')
    assert.equal(uri('.'), 'app.ts')
    assert.equal(uri('.config/env'), '.config/env/app.ts')
  })

  it('never contains an absolute machine path', () => {
    const text = reportSARIF(fixtureResult(), { pathPrefix: 'test/fixtures' })
    assert.ok(!text.includes(FIXTURES), 'absolute fixture path leaked')
    assert.ok(!text.includes(FIXTURES.replace(/\\/g, '/')), 'absolute fixture path leaked')
    assert.ok(!/file:\/\//.test(text))
    for (const r of JSON.parse(text).runs[0].results) {
      const uri: string = r.locations[0].physicalLocation.artifactLocation.uri
      assert.ok(!uri.startsWith('/') && !/^[A-Za-z]:/.test(uri) && !uri.includes('\\'), uri)
    }
  })

  it('omits region when the line is unknown and locations when there is no file', () => {
    const result: AuditResult = {
      issues: [
        { type: 'missing', variable: 'A', detail: 'no location' },
        { type: 'unused', variable: 'B', detail: 'file only', locations: [{ file: '.env.example' }] },
      ],
      summary: { codeVars: 0, envVars: 0, exampleVars: 0, missing: 1, unused: 1, undocumented: 0, empty: 0, secret: 0 },
    }
    const results: Any[] = (toSARIF(result) as Any).runs[0].results
    assert.equal(results[0].locations, undefined)
    assert.deepEqual(results[1].locations, [
      { physicalLocation: { artifactLocation: { uri: '.env.example', uriBaseId: '%SRCROOT%' } } },
    ])
  })

  it('percent-encodes each path segment so special characters stay valid URIs', () => {
    const result: AuditResult = {
      issues: [{ type: 'missing', variable: 'A', detail: 'd', locations: [{ file: 'app/[id]/my page#1.ts', line: 2 }] }],
      summary: { codeVars: 1, envVars: 0, exampleVars: 0, missing: 1, unused: 0, undocumented: 0, empty: 0, secret: 0 },
    }
    const loc = (toSARIF(result, { pathPrefix: 'web app' }) as Any).runs[0].results[0].locations[0].physicalLocation
    assert.equal(loc.artifactLocation.uri, 'web%20app/app/%5Bid%5D/my%20page%231.ts')
    assert.deepEqual(loc.region, { startLine: 2 })
  })

  it('gives every rule help text that links to the README', () => {
    const rules: Any[] = (toSARIF(fixtureResult()) as Any).runs[0].tool.driver.rules
    for (const rule of rules) {
      assert.ok(rule.help.text.endsWith(rule.helpUri), rule.id)
      assert.ok(rule.help.markdown.includes(`(${rule.helpUri})`), rule.id)
    }
  })

  it('returns an empty results array when there are no issues', () => {
    const result: AuditResult = {
      issues: [],
      summary: { codeVars: 0, envVars: 0, exampleVars: 0, missing: 0, unused: 0, undocumented: 0, empty: 0, secret: 0 },
    }
    const log: Any = JSON.parse(reportSARIF(result))
    assert.deepEqual(log.runs[0].results, [])
    assert.equal(log.runs[0].tool.driver.rules.length, 5)
  })
})
