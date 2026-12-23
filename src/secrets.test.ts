import { describe, it } from 'node:test'
import * as assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { detectSecret, isHighEntropySecret, isPlaceholder, shannonEntropy } from './secrets'
import { discoverEnvFiles, findExampleFile, findExampleFiles } from './parser'
import { audit } from './audit'

// Token-shaped test values are assembled at runtime so this file never holds
// a complete token shape that secret scanners would flag. All are fake.
const AWS_KEY_ID = 'AKIA' + 'Q3V7X2M9K4T8B6N1'
const AWS_TEMP_KEY_ID = 'ASIA' + 'Q3V7X2M9K4T8B6N1'
const GITHUB_PAT = 'ghp' + '_' + 'Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2'
const GITHUB_OAUTH = 'gho' + '_' + 'Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2'
const GITHUB_FINE_GRAINED = 'github' + '_pat_' + '11AQ7RZK40mN3pLx9vT2_wB8cY5sD1fG6hJ4kE7rU2iO9pA3sZ6xC1vB8nM5qW0eR'
const SLACK_BOT = 'xox' + 'b-' + '2849302193-4829301928-Gk3Lm9Np2Qr7St4Vw8Yz1Ab'
const STRIPE_LIVE = 'sk' + '_live_' + '51HqLm9Np2Qr7St4Vw8Yz1AbCd'
const STRIPE_RESTRICTED = 'rk' + '_live_' + '51HqLm9Np2Qr7St4Vw8Yz1AbCd'
const GOOGLE_KEY = 'AI' + 'za' + 'SyB3k9Lm2Np7Qr4St8Vw1Yz6Ab0Cd5Ef3Gh'
const NPM_TOKEN = 'npm' + '_' + 'Aa1Bb2Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2'
const PRIVATE_KEY = '-----BEGIN RSA ' + 'PRIVATE KEY-----\\nMIIEpAIBAAKCAQEA7bq9'
// 40 characters, the shape of an AWS secret access key
const RANDOM_BASE64 = 'q7Rz2Lk9Vb4Xm1Np8Tw3Hs6Yc0Gd5Fj2Ae7Ku9Qo'
const RANDOM_HEX = '9f2c7a4e1b8d3f6a0c5e9b2d7f4a1c8e3b6d0f9a'

describe('detectSecret: known token shapes', () => {
  const cases: Array<[string, string, string]> = [
    ['AWS access key ID', AWS_KEY_ID, 'an AWS access key ID'],
    ['AWS temporary access key ID', AWS_TEMP_KEY_ID, 'an AWS access key ID'],
    ['GitHub personal access token', GITHUB_PAT, 'a GitHub token'],
    ['GitHub OAuth token', GITHUB_OAUTH, 'a GitHub token'],
    ['GitHub fine-grained token', GITHUB_FINE_GRAINED, 'a GitHub fine-grained token'],
    ['Slack bot token', SLACK_BOT, 'a Slack token'],
    ['Stripe live secret key', STRIPE_LIVE, 'a Stripe live secret key'],
    ['Stripe restricted live key', STRIPE_RESTRICTED, 'a Stripe live secret key'],
    ['Google API key', GOOGLE_KEY, 'a Google API key'],
    ['npm token', NPM_TOKEN, 'an npm access token'],
    ['private key header', PRIVATE_KEY, 'a private key'],
    ['token inside a URL', `https://${GITHUB_PAT}@github.com/o/r.git`, 'a GitHub token'],
    // A placeholder word elsewhere in the value must not hide a real token
    ['token in a URL that also says example', `https://${GITHUB_PAT}@github.com/example-org/r.git`, 'a GitHub token'],
  ]
  for (const [name, value, expected] of cases) {
    it(`flags ${name}`, () => {
      assert.equal(detectSecret(value), expected)
    })
  }
})

describe('detectSecret: high-entropy strings', () => {
  it('flags a random 40 character base64 string', () => {
    assert.equal(detectSecret(RANDOM_BASE64), 'a high-entropy secret')
  })

  it('flags a random 40 character hex string', () => {
    assert.equal(detectSecret(RANDOM_HEX), 'a high-entropy secret')
  })

  it('does not flag a random string shorter than 32 characters', () => {
    assert.equal(detectSecret(RANDOM_BASE64.slice(0, 31)), undefined)
  })

  it('does not flag a UUID', () => {
    assert.equal(detectSecret('3f2b8c1e-9a4d-4e7f-b6c2-1d8e5a9f0b3c'), undefined)
  })

  it('does not flag a long lower case slug with digits', () => {
    assert.equal(detectSecret('my-app-production-bucket-2024-eu-west-1'), undefined)
  })

  it('does not flag URLs, paths or sentences', () => {
    assert.equal(detectSecret('postgresql://user:password@localhost:5432/mydb'), undefined)
    assert.equal(detectSecret('/usr/local/share/application/config/settings.json'), undefined)
    assert.equal(detectSecret('Set this to the value from the dashboard 2FA page'), undefined)
  })

  it('computes Shannon entropy', () => {
    assert.equal(shannonEntropy(''), 0)
    assert.equal(shannonEntropy('aaaa'), 0)
    assert.equal(shannonEntropy('abcd'), 2)
  })
})

describe('detectSecret: placeholders are never flagged', () => {
  const placeholders = [
    '',
    'changeme',
    'change-me',
    'your_api_key_here',
    'your-api-key-here',
    '<your-api-key>',
    '${OTHER_VAR}',
    '{{ api_key }}',
    'xxx',
    'example',
    'sk' + '_live_' + 'x'.repeat(24),
    'ghp' + '_' + 'x'.repeat(36),
    'AKIA' + 'X'.repeat(16),
    // AWS documentation example key ID
    'AKIA' + 'IOSFODNN7EXAMPLE',
    'xox' + 'b-your-token-here',
    '-----BEGIN PRIVATE ' + 'KEY-----\\n...\\n-----END PRIVATE KEY-----',
    'sk-' + '*'.repeat(40),
  ]
  for (const value of placeholders) {
    it(`does not flag ${JSON.stringify(value)}`, () => {
      assert.equal(isPlaceholder(value), true)
      assert.equal(detectSecret(value), undefined)
    })
  }

  it('does not flag a long mixed-case placeholder that would pass the entropy test', () => {
    const value = 'your_Signing_Key_9f8A7b6C5d4E3f2G1h0J'
    // Without the placeholder rule this value would be flagged.
    assert.equal(isHighEntropySecret(value), true)
    assert.equal(detectSecret(value), undefined)
  })

  it('does not flag a Stripe publishable key, which is public by design', () => {
    const publishable = 'pk' + '_test_' + 'TYooMQauvdEDq54NiTphI7jx'
    assert.equal(isHighEntropySecret(publishable), true)
    assert.equal(detectSecret(publishable, 'STRIPE_PUBLISHABLE_KEY'), undefined)
  })

  it('skips the entropy rule for public-looking names but still checks token shapes', () => {
    assert.equal(detectSecret(RANDOM_BASE64, 'NEXT_PUBLIC_ANALYTICS_KEY'), undefined)
    assert.equal(detectSecret(RANDOM_BASE64, 'RECAPTCHA_SITE_KEY'), undefined)
    assert.equal(detectSecret(RANDOM_HEX, 'BUILD_COMMIT_SHA'), undefined)
    // Control: the same value under a secret-looking name is flagged
    assert.equal(detectSecret(RANDOM_BASE64, 'API_SECRET'), 'a high-entropy secret')
    // Known shapes are flagged whatever the name
    assert.equal(detectSecret(GITHUB_PAT, 'PUBLIC_GITHUB_TOKEN'), 'a GitHub token')
  })

  it('does not flag a long sequential filler value', () => {
    assert.equal(detectSecret('0123456789abcdef0123456789abcdef'), undefined)
  })
})

describe('audit: secret issues', () => {
  function withExampleFiles(files: Record<string, string>, fn: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), 'envguard-secrets-'))
    try {
      for (const [name, content] of Object.entries(files)) {
        writeFileSync(join(dir, name), content)
      }
      fn(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('reports secret-shaped values with file, line and no value in the detail', () => {
    withExampleFiles(
      { '.env.example': `# comment\nAPI_URL=https://api.local\nAWS_ACCESS_KEY_ID=${AWS_KEY_ID}\nTOKEN=changeme\n` },
      (dir) => {
        const envFiles = discoverEnvFiles(dir)
        const example = findExampleFile(envFiles)
        const result = audit({ codeRefs: new Map() }, undefined, example)
        const secrets = result.issues.filter((i) => i.type === 'secret')
        assert.equal(secrets.length, 1)
        assert.equal(result.summary.secret, 1)
        assert.equal(secrets[0].variable, 'AWS_ACCESS_KEY_ID')
        assert.equal(
          secrets[0].detail,
          'Value in .env.example looks like an AWS access key ID; example files should hold placeholders'
        )
        assert.deepEqual(secrets[0].locations, [{ file: '.env.example', line: 3 }])
        assert.ok(!JSON.stringify(result).includes(AWS_KEY_ID), 'the secret value must not be echoed')
      }
    )
  })

  it('checks every example file when exampleFiles is passed', () => {
    withExampleFiles(
      {
        '.env.example': 'TOKEN=changeme\n',
        '.env.sample': `GITHUB_TOKEN=${GITHUB_PAT}\n`,
        '.env.template': `STRIPE_KEY=${STRIPE_LIVE}\n`,
      },
      (dir) => {
        const envFiles = discoverEnvFiles(dir)
        const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(envFiles), {
          exampleFiles: findExampleFiles(envFiles),
        })
        const secrets = result.issues.filter((i) => i.type === 'secret')
        assert.deepEqual(
          secrets.map((i) => [i.variable, i.locations?.[0].file]),
          [
            ['GITHUB_TOKEN', '.env.sample'],
            ['STRIPE_KEY', '.env.template'],
          ]
        )
      }
    )
  })

  it('flags a quoted secret followed by an inline comment', () => {
    withExampleFiles({ '.env.example': `AWS_SECRET_ACCESS_KEY="${RANDOM_BASE64}" # rotate yearly\n` }, (dir) => {
      const envFiles = discoverEnvFiles(dir)
      const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(envFiles))
      assert.deepEqual(
        result.issues.filter((i) => i.type === 'secret').map((i) => [i.variable, i.locations?.[0].line]),
        [['AWS_SECRET_ACCESS_KEY', 1]]
      )
    })
  })

  it('skips a value whose line ends with # envguard-ignore-secret', () => {
    withExampleFiles(
      {
        '.env.example': [
          `SIGNING_KEY=${RANDOM_BASE64} # envguard-ignore-secret`,
          `QUOTED_KEY="${RANDOM_BASE64}" #envguard-ignore-secret`,
          `OTHER_KEY=${RANDOM_BASE64} # some other comment`,
          '',
        ].join('\n'),
      },
      (dir) => {
        const envFiles = discoverEnvFiles(dir)
        const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(envFiles))
        assert.deepEqual(
          result.issues.filter((i) => i.type === 'secret').map((i) => i.variable),
          ['OTHER_KEY']
        )
      }
    )
  })

  it('does not check .env, which is meant to hold real values', () => {
    withExampleFiles({ '.env': `AWS_ACCESS_KEY_ID=${AWS_KEY_ID}\n`, '.env.example': 'AWS_ACCESS_KEY_ID=\n' }, (dir) => {
      const envFiles = discoverEnvFiles(dir)
      const result = audit({ codeRefs: new Map() }, envFiles[0], findExampleFile(envFiles))
      assert.equal(result.summary.secret, 0)
    })
  })
})
