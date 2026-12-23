#!/usr/bin/env node
'use strict'

// Checks the SARIF file the action wrote for the fixture from
// test/make-fixture.js. Usage:
//   node test/check-action-sarif.js <sarif-file> <exit-code> <fixture-dir>

const { readFileSync } = require('fs')
const { EXPECTED, FAKE_AWS_ACCESS_KEY_ID, FAKE_GITHUB_TOKEN } = require('./make-fixture.js')

const [sarifFile, exitCode, fixtureDir] = process.argv.slice(2)
if (!sarifFile || exitCode === undefined || !fixtureDir) {
  console.error('Usage: node test/check-action-sarif.js <sarif-file> <exit-code> <fixture-dir>')
  process.exit(2)
}

const failures = []
const check = (ok, message) => {
  if (!ok) failures.push(message)
}

const text = readFileSync(sarifFile, 'utf8')
const log = JSON.parse(text)
const expectedVersion = require('../package.json').version

check(exitCode === '1', `exit-code output is ${exitCode}, expected 1`)
check(log.version === '2.1.0', `version is ${log.version}`)
const driver = log.runs[0].tool.driver
check(driver.name === 'envguard', `driver.name is ${driver.name}`)
check(driver.version === expectedVersion, `driver.version is ${driver.version}, expected ${expectedVersion}`)

const got = log.runs[0].results.map((r) => ({
  ruleId: r.ruleId,
  variable: r.message.text.split(':')[0],
  file: r.locations[0].physicalLocation.artifactLocation.uri,
  line: r.locations[0].physicalLocation.region.startLine,
  level: r.level,
}))
const want = EXPECTED.map((e) => ({ ...e, file: `${fixtureDir}/${e.file}` }))
check(JSON.stringify(got) === JSON.stringify(want), `results differ:\n got  ${JSON.stringify(got)}\n want ${JSON.stringify(want)}`)

check(!text.includes(process.cwd()), 'SARIF contains the absolute workspace path')
check(!text.includes(FAKE_AWS_ACCESS_KEY_ID) && !text.includes(FAKE_GITHUB_TOKEN), 'SARIF contains a secret value')

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL: ${f}`)
  process.exit(1)
}
console.log(`OK: ${got.length} results match the expected fixture findings`)
