#!/usr/bin/env node
'use strict'

// Writes a small project whose .env.example holds secret-shaped values, for
// the end-to-end CLI test and the action workflow. The token-shaped values
// are built at runtime so this file never contains a full token shape, and
// the generated fixture is never committed.

const { mkdirSync, writeFileSync } = require('fs')
const { join, resolve } = require('path')

// Fake values: the right shape, but not real credentials.
const FAKE_AWS_ACCESS_KEY_ID = 'AKIA' + 'Z7Q2R4T6V8W3B5N9'
const FAKE_GITHUB_TOKEN = 'ghp' + '_' + 'Zq8mR2vT6yB1nK4pW7sD9fH3jL5cX0gA2eU6'

const APP_JS = [
  '// Fixture app for envguard end-to-end tests',
  'const db = process.env.DATABASE_URL',
  'const awsKey = process.env.AWS_ACCESS_KEY_ID',
  'const ghToken = process.env.GITHUB_TOKEN',
  'const stripe = process.env.STRIPE_SECRET_KEY',
  'const jwt = process.env.JWT_SECRET',
  'const smtp = process.env.SMTP_HOST',
  'module.exports = { db, awsKey, ghToken, stripe, jwt, smtp }',
  '',
].join('\n')

const ENV_EXAMPLE = [
  '# Fixture for envguard tests. The token-shaped values are fake.',
  'DATABASE_URL=postgresql://user:password@localhost:5432/app',
  `AWS_ACCESS_KEY_ID=${FAKE_AWS_ACCESS_KEY_ID}`,
  `GITHUB_TOKEN=${FAKE_GITHUB_TOKEN}`,
  `STRIPE_SECRET_KEY=${'sk' + '_live_' + 'x'.repeat(24)}`,
  'JWT_SECRET=your_jwt_signing_secret_goes_here_at_least_32_chars',
  'LEGACY_FLAG=true',
  '',
].join('\n')

/**
 * Expected findings for the fixture, in envguard's sort order. Paths are
 * relative to the fixture directory.
 */
const EXPECTED = [
  { ruleId: 'envguard/secret', variable: 'AWS_ACCESS_KEY_ID', file: '.env.example', line: 3, level: 'error' },
  { ruleId: 'envguard/secret', variable: 'GITHUB_TOKEN', file: '.env.example', line: 4, level: 'error' },
  { ruleId: 'envguard/missing', variable: 'SMTP_HOST', file: 'app.js', line: 7, level: 'error' },
  { ruleId: 'envguard/unused', variable: 'LEGACY_FLAG', file: '.env.example', line: 7, level: 'warning' },
]

function writeSecretFixture(dir) {
  const target = resolve(dir)
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'app.js'), APP_JS)
  writeFileSync(join(target, '.env.example'), ENV_EXAMPLE)
  return target
}

module.exports = { writeSecretFixture, EXPECTED, FAKE_AWS_ACCESS_KEY_ID, FAKE_GITHUB_TOKEN }

if (require.main === module) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('Usage: node test/make-fixture.js <directory>')
    process.exit(2)
  }
  console.log(`Wrote fixture to ${writeSecretFixture(dir)}`)
}
