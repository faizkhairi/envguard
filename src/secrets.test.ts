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

  it('checks the values of commented-out assignments, but not prose comments', () => {
    withExampleFiles(
      {
        '.env.example': [
          '# Generate with: openssl rand -base64 32',
          `# GITHUB_TOKEN="${GITHUB_PAT}"`,
          `#AWS_ACCESS_KEY_ID=${AWS_KEY_ID} # envguard-ignore-secret`,
          '# STRIPE_SECRET_KEY=""',
          `#   export npm_token=${NPM_TOKEN}`,
          'API_URL=https://api.local',
          '',
        ].join('\n'),
      },
      (dir) => {
        const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(discoverEnvFiles(dir)))
        assert.deepEqual(
          result.issues
            .filter((i) => i.type === 'secret')
            .map((i) => [i.variable, i.detail, i.locations]),
          [
            [
              'GITHUB_TOKEN',
              'Value in .env.example looks like a GitHub token; example files should hold placeholders',
              [{ file: '.env.example', line: 2 }],
            ],
            [
              'npm_token',
              'Value in .env.example looks like an npm access token; example files should hold placeholders',
              [{ file: '.env.example', line: 5 }],
            ],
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

// Assembled at runtime, like the values above. All fake.
const b64url = (s: string): string => Buffer.from(s).toString('base64url')
const JWT = [
  b64url('{"alg":"HS256","typ":"JWT"}'),
  b64url('{"sub":"42","iat":1700000000}'),
  'Hq9Zt2Lm7Vb4Xw1Np8Rs3Kd6Yc0Gf5Jj2Ae7Uo9Qi',
].join('.')
const SENDGRID_KEY = 'SG' + '.' + 'Kq7Rz2Lm9Vb4Xw1Np8Ts3H' + '.' + 'Yc0Gd5Fj2Ae7Ku9QoBq3Wm6Zr8Lx1Vn4Pt7Hs2Dk9Gf'
const SLACK_APP = 'xa' + 'pp-1-' + 'A05K9QWERTY-5829301928374-8f3a9c2e7b1d4f6a0c5e9b2d7f4a1c8e'
// 96 bytes of fixed, varied data, base64 encoded like a key body
const KEY_BODY_LINES = Buffer.from(Array.from({ length: 96 }, (_, i) => (i * 37 + 11) % 256))
  .toString('base64')
  .match(/.{1,64}/g) as string[]
const PEM_HEADER = '-----BEGIN PRIVATE ' + 'KEY-----'
const PEM_FOOTER = '-----END PRIVATE ' + 'KEY-----'

// Deterministic pseudo-random generator (mulberry32), so the sample is stable
function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('detectSecret: name exemptions match whole words', () => {
  const secretNames = [
    'SHARED_SECRET',
    'AZURE_SHARED_ACCESS_KEY',
    'SHAREPOINT_CLIENT_SECRET',
    'HMAC_SHA256_SECRET',
    'COMMITTEE_API_KEY',
    'REPUBLIC_API_SECRET',
  ]
  for (const name of secretNames) {
    it(`flags a random value under ${name}`, () => {
      assert.equal(detectSecret(RANDOM_BASE64, name), 'a high-entropy secret')
    })
  }

  const publicNames = ['GIT_COMMIT_SHA', 'NEXT_PUBLIC_KEY', 'RECAPTCHA_SITE_KEY', 'SHA', 'COMMIT', 'next_public_key']
  for (const name of publicNames) {
    it(`does not apply the entropy rule to ${name}`, () => {
      assert.equal(detectSecret(RANDOM_BASE64, name), undefined)
    })
  }
})

describe('detectSecret: word-like values and public ids', () => {
  const wordLike = [
    '/var/lib/MyApp2/Certificates/ServerBundle/Primary',
    'Uploads/Production/UserAvatars/2024/Thumbnails',
    'MyCompanyProdUserUploadsBucketEuWest1',
  ]
  for (const value of wordLike) {
    it(`does not flag ${value}`, () => {
      assert.equal(isHighEntropySecret(value), false)
      assert.equal(detectSecret(value, 'STORAGE_LOCATION'), undefined)
    })
  }

  it('still flags random 40 character base64 and hex values', () => {
    assert.equal(detectSecret(RANDOM_BASE64, 'API_SECRET'), 'a high-entropy secret')
    assert.equal(detectSecret(RANDOM_HEX, 'API_SECRET'), 'a high-entropy secret')
  })

  it('flags every one of 2000 seeded random 40 character base64 values', () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    const next = seededRandom(20261224)
    let missed = 0
    for (let n = 0; n < 2000; n++) {
      let value = ''
      for (let i = 0; i < 40; i++) value += alphabet[Math.floor(next() * 64)]
      if (!isHighEntropySecret(value)) missed++
    }
    assert.equal(missed, 0)
  })

  it('skips the entropy rule for a name whose last word is ID, but not the shape rules', () => {
    assert.equal(detectSecret(RANDOM_BASE64, 'GOOGLE_SHEET_ID'), undefined)
    assert.equal(detectSecret(AWS_KEY_ID, 'CLIENT_ID'), 'an AWS access key ID')
    // ID inside another word does not count
    assert.equal(detectSecret(RANDOM_BASE64, 'IDP_SECRET'), 'a high-entropy secret')
  })
})

describe('detectSecret: more token shapes', () => {
  const positives: Array<[string, string, string]> = [
    ['SendGrid API key', SENDGRID_KEY, 'a SendGrid API key'],
    ['Slack app-level token', SLACK_APP, 'a Slack token'],
    ['JSON Web Token', JWT, 'a JSON Web Token'],
    ['password in a URL', 'postgres://app:' + 'Vq7mK2pX9wL4' + '@db.internal:5432/app', 'a password in a URL'],
    ['short password in a URL', 'redis://:' + 'hunter2' + '@cache:6379', 'a password in a URL'],
  ]
  for (const [name, value, expected] of positives) {
    it(`flags ${name}`, () => {
      assert.equal(detectSecret(value, 'SOME_VALUE'), expected)
    })
  }

  const placeholders = [
    'SG.' + 'x'.repeat(22) + '.' + 'x'.repeat(43),
    'xa' + 'pp-your-token-here',
    [b64url('{"alg":"HS256"}'), b64url('{"sub":"42"}'), 'xxxxxxxxxxxx'].join('.'),
    'postgres://user:password@localhost:5432/app',
    'postgres://user:pass@localhost:5432/app',
    'postgres://user:changeme@localhost:5432/app',
    'postgres://user:<password>@localhost:5432/app',
    'postgres://user:${DB_PASSWORD}@localhost:5432/app',
    'postgres://user:xxx@localhost:5432/app',
    'postgres://user:@localhost:5432/app',
    'postgres://postgres:postgres@localhost:5432/app',
  ]
  for (const value of placeholders) {
    it(`does not flag ${JSON.stringify(value)}`, () => {
      assert.equal(detectSecret(value, 'SOME_VALUE'), undefined)
    })
  }
})

describe('detectSecret: private key bodies', () => {
  it('flags a private key whose body is base64 key material', () => {
    const value = [PEM_HEADER, ...KEY_BODY_LINES, PEM_FOOTER].join('\n')
    assert.equal(detectSecret(value), 'a private key')
  })

  it('does not flag a private key whose body is placeholder text', () => {
    const value = [PEM_HEADER, 'your key body goes here', PEM_FOOTER].join('\n')
    assert.equal(detectSecret(value), undefined)
  })
})

describe('audit: example file lines the parser does not keep', () => {
  function secretsIn(content: string): Array<[string, number | undefined]> {
    const dir = mkdtempSync(join(tmpdir(), 'envguard-lines-'))
    try {
      writeFileSync(join(dir, '.env.example'), content)
      const envFiles = discoverEnvFiles(dir)
      const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(envFiles))
      return result.issues.filter((i) => i.type === 'secret').map((i) => [i.variable, i.locations?.[0].line])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('checks lowercase keys without changing the parsed variables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'envguard-lower-'))
    try {
      writeFileSync(join(dir, '.env.example'), `API_URL=https://api.local\ngithub_token=${GITHUB_PAT}\n`)
      const envFiles = discoverEnvFiles(dir)
      const result = audit({ codeRefs: new Map() }, undefined, findExampleFile(envFiles))
      assert.deepEqual(
        result.issues.filter((i) => i.type === 'secret').map((i) => [i.variable, i.locations?.[0].line]),
        [['github_token', 2]]
      )
      // The missing/unused results still use the parser's key rules
      assert.equal(result.summary.exampleVars, 1)
      assert.deepEqual(
        result.issues.filter((i) => i.type === 'unused').map((i) => i.variable),
        ['API_URL']
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('checks lines that start with export', () => {
    assert.deepEqual(secretsIn(`export AWS_ACCESS_KEY_ID=${AWS_KEY_ID}\n`), [['AWS_ACCESS_KEY_ID', 1]])
  })

  it('checks every duplicate, not only the last definition', () => {
    assert.deepEqual(secretsIn(`API_SECRET=${RANDOM_BASE64}\nAPI_SECRET=changeme\n`), [['API_SECRET', 1]])
  })

  it('does not let doubled quotes hide a token', () => {
    assert.deepEqual(secretsIn(`GITHUB_TOKEN=""${GITHUB_PAT}""\n`), [['GITHUB_TOKEN', 1]])
  })

  it('reads a quoted multiline private key and flags real key material', () => {
    const content = ['APP_NAME=demo', `PRIVATE_KEY="${PEM_HEADER}`, ...KEY_BODY_LINES, `${PEM_FOOTER}"`, ''].join('\n')
    assert.deepEqual(secretsIn(content), [['PRIVATE_KEY', 2]])
  })

  it('does not flag a quoted multiline private key with a placeholder body', () => {
    const content = [`PRIVATE_KEY="${PEM_HEADER}`, 'your key body goes here', `${PEM_FOOTER}"`, 'OTHER=1', ''].join('\n')
    assert.deepEqual(secretsIn(content), [])
  })

  it('reads an unquoted private key header and its body lines', () => {
    const real = [`PRIVATE_KEY=${PEM_HEADER}`, ...KEY_BODY_LINES, PEM_FOOTER, ''].join('\n')
    assert.deepEqual(secretsIn(real), [['PRIVATE_KEY', 1]])
    const placeholder = [`PRIVATE_KEY=${PEM_HEADER}`, 'your key body goes here', PEM_FOOTER, ''].join('\n')
    assert.deepEqual(secretsIn(placeholder), [])
  })

  it('honours envguard-ignore-secret on the first line of a multiline value', () => {
    const content = [`PRIVATE_KEY="${PEM_HEADER} # envguard-ignore-secret`, ...KEY_BODY_LINES, `${PEM_FOOTER}"`, ''].join('\n')
    assert.deepEqual(secretsIn(content), [])
  })

  it('honours envguard-ignore-secret after a tab, and treats a tab before # as a comment', () => {
    const content = [`IGNORED=${GITHUB_PAT}\t# envguard-ignore-secret`, `NOTED=${RANDOM_BASE64}\t# rotate yearly`, ''].join('\n')
    assert.deepEqual(secretsIn(content), [['NOTED', 2]])
  })
})
