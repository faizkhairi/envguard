/**
 * Detect secret-shaped values in example env files (.env.example,
 * .env.sample, .env.template). Example files are committed, so they should
 * only ever hold placeholders.
 *
 * Two kinds of check run on each value:
 *   1. Well-known token shapes (AWS, GitHub, Slack, Stripe, Google, npm,
 *      SendGrid, JSON Web Tokens, private keys, passwords in URLs).
 *   2. Long, high-entropy strings that look randomly generated.
 *
 * Values that look like placeholders are never flagged, and a value can be
 * skipped with a trailing "# envguard-ignore-secret" comment.
 */

export interface SecretShape {
  id: string
  label: string
  pattern: RegExp
  /**
   * Decides whether a match is a real secret rather than a placeholder.
   * Defaults to: the matched text is not a placeholder.
   */
  isReal?: (match: RegExpExecArray, value: string) => boolean
}

/**
 * True when the text after a private key header (up to its END line) is
 * base64 key material: lines of base64 characters only, at least 16
 * characters in all, mixing upper case, lower case and digits. Header lines
 * such as "Proc-Type: 4,ENCRYPTED" are skipped. Line breaks may be real or
 * written as \n.
 */
function hasKeyMaterial(match: RegExpExecArray, value: string): boolean {
  let body = value.slice(match.index + match[0].length)
  const end = body.indexOf('-----END')
  if (end !== -1) body = body.slice(0, end)
  const lines = body
    .split(/\\r\\n|\\n|\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.includes(':'))
  if (lines.length === 0) return false
  if (!lines.every((l) => /^[A-Za-z0-9+/]+={0,2}$/.test(l))) return false
  const joined = lines.join('')
  return (
    joined.length >= 16 &&
    /[A-Z]/.test(joined) &&
    /[a-z]/.test(joined) &&
    /[0-9]/.test(joined) &&
    !isPlaceholder(joined)
  )
}

// Passwords in a URL that are placeholders or local defaults
const URL_PASSWORD_PLACEHOLDERS = new Set(['password', 'passwd', 'pass', 'pwd', 'secret', 'changeme'])

/** True when the password in scheme://user:pass@host is not a placeholder. */
function isRealUrlPassword(match: RegExpExecArray): boolean {
  const user = match[1]
  const password = match[2]
  if (password === '' || password === user) return false
  if (URL_PASSWORD_PLACEHOLDERS.has(password.toLowerCase())) return false
  if (password.startsWith('$') || password.startsWith('%')) return false // $VAR, ${VAR}, %VAR%
  return !isPlaceholder(password)
}

export const SECRET_SHAPES: SecretShape[] = [
  {
    id: 'aws-access-key-id',
    label: 'an AWS access key ID',
    pattern: /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/,
  },
  {
    id: 'github-token',
    label: 'a GitHub token',
    pattern: /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}/,
  },
  {
    id: 'github-fine-grained-token',
    label: 'a GitHub fine-grained token',
    pattern: /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{22,}/,
  },
  {
    id: 'slack-token',
    label: 'a Slack token',
    pattern: /(?<![A-Za-z0-9])(?:xox[baprs]|xapp)-[A-Za-z0-9-]{10,}/,
  },
  {
    id: 'stripe-live-key',
    label: 'a Stripe live secret key',
    pattern: /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{20,}/,
  },
  {
    id: 'google-api-key',
    label: 'a Google API key',
    pattern: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/,
  },
  {
    id: 'npm-token',
    label: 'an npm access token',
    pattern: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/,
  },
  {
    id: 'sendgrid-api-key',
    label: 'a SendGrid API key',
    pattern: /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/,
  },
  {
    id: 'jwt',
    label: 'a JSON Web Token',
    pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/,
  },
  {
    id: 'private-key',
    label: 'a private key',
    pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
    isReal: hasKeyMaterial,
  },
  {
    id: 'url-password',
    label: 'a password in a URL',
    pattern: /[A-Za-z][A-Za-z0-9+.-]*:\/\/([^\s:@/?#]*):([^\s@/?#]*)@[^\s@/?#]/,
    isReal: isRealUrlPassword,
  },
]

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^<.*>$/, // <your-api-key>
  /^\$\{.*\}$/, // ${OTHER_VAR}
  /^\{\{.*\}\}$/, // {{ template }}
  /(?:^|[^A-Za-z0-9])x{3,}(?:[^A-Za-z0-9]|$)/i, // sk_live_xxxx, ghp_XXXX
  /x{6,}/i, // AKIAXXXXXXXXXXXXXXXX
  /\*{3,}/, // ****
  /\.{3,}/, // ...
  /example/i,
  /placeholder/i,
  /change[_-]?me/i,
  /replace/i,
  /dummy/i,
  /fake/i,
  /redacted/i,
  /your[_-]/i, // your_api_key, your-token-here
  /[_-]here(?:[^A-Za-z0-9]|$)/i, // key_here, token-here
  /0123456|1234567|abcdefg/i, // sequential filler
]

/** True when a value is empty or obviously a placeholder. */
export function isPlaceholder(value: string): boolean {
  const v = value.trim()
  if (v === '') return true
  return PLACEHOLDER_PATTERNS.some((p) => p.test(v))
}

/** Shannon entropy in bits per character. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0
  const counts = new Map<string, number>()
  for (const ch of value) counts.set(ch, (counts.get(ch) || 0) + 1)
  let entropy = 0
  for (const count of counts.values()) {
    const p = count / value.length
    entropy -= p * Math.log2(p)
  }
  return entropy
}

const MIN_ENTROPY_LENGTH = 32
const TOKEN_CHARS = /^[A-Za-z0-9+/=_-]+$/
const HEX = /^[0-9a-fA-F]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// A word of three or more lower case letters, optionally capitalised
const WORD = /[A-Z]?[a-z]{3,}/g
// Share of letters that sit in such words, at or above which a value reads
// as words (CamelCase names, bucket names) rather than random characters.
// Measured over 500,000 random base64 strings: at 40 characters the largest
// share was 0.853 and 1 in 10,000 reached 0.778; at 32 characters 1 in
// 10,000 reached 0.828. Word-built values such as
// MyCompanyProdUserUploadsBucketEuWest1 score 0.88 to 1. Shannon entropy
// alone cannot separate the two: random 32 character strings go as low as
// 3.9 bits per character while CamelCase names reach 4.45. With this rule
// isHighEntropySecret misses 0.014% of random 40 character base64 strings
// (it missed 0.102% before, when a digit was also required).
const WORD_SHARE = 0.85

/** Share of a value's letters that sit in words of three or more letters. */
function wordShare(value: string): number {
  const letters = value.replace(/[^A-Za-z]/g, '').length
  if (letters === 0) return 0
  let covered = 0
  for (const match of value.matchAll(WORD)) covered += match[0].length
  return covered / letters
}

// One path segment: a lower case, capitalised or CamelCase word with
// optional trailing digits, or a number; parts may be joined by _ or -.
const SEGMENT_PART = '(?:[0-9]+|[A-Za-z][a-z]*(?:[A-Z][a-z]*)*[0-9]*)'
const PATH_SEGMENT = new RegExp(`^${SEGMENT_PART}(?:[_-]${SEGMENT_PART})*$`)

/**
 * True when a value is a path of three or more "/"-separated segments,
 * each of two or more characters and each a word or a number, such as
 * Uploads/Production/UserAvatars/2024/Thumbnails.
 */
function isWordPath(value: string): boolean {
  const segments = value.split('/').filter((s) => s !== '')
  if (segments.length < 3) return false
  return segments.every((s) => s.length >= 2 && PATH_SEGMENT.test(s))
}

/**
 * True when a value looks like a randomly generated secret: at least 32
 * characters of token characters (letters, digits, + / = _ -), and either
 * hex with entropy of 3.2 bits per character or more, or a mix of upper
 * and lower case letters with entropy of 4.2 bits per character or more
 * that is not built from words. UUIDs are not flagged, nor are paths whose
 * segments are words or numbers, nor values where 85% or more of the
 * letters sit in words of three or more letters (MyCompanyProdUploadsBucket).
 */
export function isHighEntropySecret(value: string): boolean {
  const v = value.trim()
  if (v.length < MIN_ENTROPY_LENGTH) return false
  if (!TOKEN_CHARS.test(v)) return false
  if (UUID.test(v)) return false
  const entropy = shannonEntropy(v)
  if (HEX.test(v)) return entropy >= 3.2
  if (!/[A-Z]/.test(v) || !/[a-z]/.test(v)) return false
  if (entropy < 4.2) return false
  if (isWordPath(v)) return false
  return wordShare(v) < WORD_SHARE
}

/** The upper case words of a variable name: gitCommitSha -> GIT, COMMIT, SHA. */
function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w !== '')
}

/**
 * True when a variable name says it holds a public, non-secret value, so
 * the entropy rule is skipped (known token shapes are still checked).
 * Names are matched by whole words: PUBLIC or PUBLISHABLE anywhere
 * (NEXT_PUBLIC_KEY), a name ending in SITE_KEY (RECAPTCHA_SITE_KEY), or a
 * name whose last word is SHA (or SHA1, SHA256, SHA384, SHA512), COMMIT or
 * ID (GIT_COMMIT_SHA, GOOGLE_SHEET_ID). SHARED_SECRET, COMMITTEE_API_KEY
 * and HMAC_SHA256_SECRET are not public names.
 */
export function isPublicName(name: string): boolean {
  const words = nameWords(name)
  if (words.length === 0) return false
  if (words.some((w) => w === 'PUBLIC' || w === 'PUBLISHABLE')) return true
  const last = words[words.length - 1]
  if (/^(?:SHA(?:1|256|384|512)?|COMMIT|ID)$/.test(last)) return true
  return last === 'KEY' && words[words.length - 2] === 'SITE'
}

// Stripe publishable keys are public by design
const PUBLIC_VALUE = /^pk_(?:test|live)_/

/**
 * Classify a value. Returns a human label for what it looks like (for
 * example "an AWS access key ID"), or undefined when it does not look like
 * a secret. The value itself is never included in the result.
 *
 * For known token shapes, only the matched token is tested for placeholder
 * markers, so a placeholder word elsewhere in the value (for example in a
 * URL) cannot hide a real token.
 */
export function detectSecret(value: string, name = ''): string | undefined {
  for (const shape of SECRET_SHAPES) {
    const match = shape.pattern.exec(value)
    if (!match) continue
    const real = shape.isReal ? shape.isReal(match, value) : !isPlaceholder(match[0])
    if (real) return shape.label
  }
  if (isPlaceholder(value)) return undefined
  if (isPublicName(name) || PUBLIC_VALUE.test(value.trim())) return undefined
  if (isHighEntropySecret(value)) return 'a high-entropy secret'
  return undefined
}
