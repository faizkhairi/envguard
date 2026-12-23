/**
 * Detect secret-shaped values in example env files (.env.example,
 * .env.sample, .env.template). Example files are committed, so they should
 * only ever hold placeholders.
 *
 * Two kinds of check run on each value:
 *   1. Well-known token shapes (AWS, GitHub, Slack, Stripe, Google, npm,
 *      private key headers).
 *   2. Long, high-entropy strings that look randomly generated.
 *
 * Values that look like placeholders are never flagged, and a value can be
 * skipped with a trailing "# envguard-ignore-secret" comment.
 */

export interface SecretShape {
  id: string
  label: string
  pattern: RegExp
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
    pattern: /(?<![A-Za-z0-9])xox[baprs]-[A-Za-z0-9-]{10,}/,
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
    id: 'private-key',
    label: 'a private key',
    pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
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

/**
 * True when a value looks like a randomly generated secret: at least 32
 * characters of token characters (letters, digits, + / = _ -), and either
 * hex with entropy of 3.2 bits per character or more, or a mix of upper
 * case, lower case and digits with entropy of 4.2 bits per character or
 * more. UUIDs are not flagged.
 */
export function isHighEntropySecret(value: string): boolean {
  const v = value.trim()
  if (v.length < MIN_ENTROPY_LENGTH) return false
  if (!TOKEN_CHARS.test(v)) return false
  if (UUID.test(v)) return false
  const entropy = shannonEntropy(v)
  if (HEX.test(v)) return entropy >= 3.2
  if (!/[A-Z]/.test(v) || !/[a-z]/.test(v) || !/[0-9]/.test(v)) return false
  return entropy >= 4.2
}

// Names of variables that usually hold public, non-secret identifiers. The
// entropy rule skips them; known token shapes are still checked.
const PUBLIC_NAME = /PUBLIC|PUBLISHABLE|SITE_KEY|SHA|COMMIT/i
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
    // A private key header is never a placeholder itself; judge the whole value
    const candidate = shape.id === 'private-key' ? value : match[0]
    if (!isPlaceholder(candidate)) return shape.label
  }
  if (isPlaceholder(value)) return undefined
  if (PUBLIC_NAME.test(name) || PUBLIC_VALUE.test(value.trim())) return undefined
  if (isHighEntropySecret(value)) return 'a high-entropy secret'
  return undefined
}
