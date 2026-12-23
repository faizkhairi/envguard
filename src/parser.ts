import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

export interface EnvFile {
  name: string
  path: string
  vars: Map<string, string>
  /** 1-based line number of each variable's (last) definition */
  lines?: Map<string, number>
  /** Variables whose line ends with a "# envguard-ignore-secret" comment */
  ignoreSecret?: Set<string>
  /**
   * Every assignment line, for the secret check. Set for example files only.
   * Unlike vars, this keeps lowercase keys, "export KEY=" lines, every
   * duplicate, and the full text of multiline values.
   */
  assignments?: EnvAssignment[]
  /**
   * Upper case keys that appear only in commented-out assignments such as
   * "# KEY=" or "#KEY=value", the usual way to document an optional
   * variable. Set for example files only.
   */
  commented?: Set<string>
}

export interface EnvAssignment {
  /** The key as written, without a leading "export " */
  key: string
  /** The value; a multiline value keeps its line breaks */
  value: string
  /** 1-based line number where the assignment starts */
  line: number
  /** The assignment carries a "# envguard-ignore-secret" comment */
  ignoreSecret: boolean
  /** The assignment is commented out ("# KEY=value") */
  commented?: boolean
}

/**
 * A commented-out assignment: "#", optional spaces or tabs, then an upper
 * case key followed directly by "=" and an optional value. Prose such as
 * "# Generate with: openssl rand -base64 32" does not match.
 */
const COMMENTED_ASSIGNMENT = /^#[ \t]*([A-Z][A-Z0-9_]*)=/

const EXAMPLE_FILES = new Set(['.env.example', '.env.sample', '.env.template'])

const ENV_FILES = [
  '.env',
  '.env.local',
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.development',
  '.env.staging',
  '.env.production',
  '.env.test',
]

/**
 * Parse a .env file into a map of key-value pairs.
 * Handles comments, empty lines, quotes, and multiline values.
 */
export function parseEnvFile(filePath: string): Map<string, string> {
  return parseEnvFileWithLines(filePath).vars
}

/**
 * Parse a .env file and also record the line each variable is defined on.
 */
export function parseEnvFileWithLines(filePath: string): {
  vars: Map<string, string>
  lines: Map<string, number>
  ignoreSecret: Set<string>
  /** Keys found only in commented-out assignments ("# KEY=value") */
  commented: Set<string>
} {
  const vars = new Map<string, string>()
  const lineNumbers = new Map<string, number>()
  const ignoreSecret = new Set<string>()
  const commented = new Set<string>()

  let content: string
  try {
    content = readFileSync(filePath, 'utf-8')
  } catch {
    return { vars, lines: lineNumbers, ignoreSecret, commented }
  }

  const lines = content.split('\n')

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim()

    // Skip comments and empty lines, noting commented-out assignments
    if (!line) continue
    if (line.startsWith('#')) {
      const match = COMMENTED_ASSIGNMENT.exec(line)
      if (match) commented.add(match[1])
      continue
    }

    const eqIndex = line.indexOf('=')
    if (eqIndex === -1) continue

    const key = line.slice(0, eqIndex).trim()
    const { value, comment } = splitValue(line.slice(eqIndex + 1).trim())

    if (/^[A-Z][A-Z0-9_]*$/.test(key)) {
      vars.set(key, value)
      lineNumbers.set(key, index + 1)
      if (/#\s*envguard-ignore-secret\b/.test(comment)) {
        ignoreSecret.add(key)
      } else {
        ignoreSecret.delete(key)
      }
    }
  }

  // A key that is also assigned for real is not "only commented"
  for (const key of vars.keys()) commented.delete(key)

  return { vars, lines: lineNumbers, ignoreSecret, commented }
}

const IGNORE_SECRET = /(?:^|\s)#\s*envguard-ignore-secret\b/

/**
 * The index of the quote that closes a value opened by raw[0], searching
 * from start. A quote only closes the value when it is followed by the end
 * of the line, or by whitespace and then "#" (an inline comment). In double
 * quotes, a backslash escapes the next character. Returns -1 when no quote
 * qualifies.
 */
function closingQuote(raw: string, quote: string, start: number): number {
  for (let i = start; i < raw.length; i++) {
    if (quote === '"' && raw[i] === '\\') {
      i++
      continue
    }
    if (raw[i] === quote && /^(?:\s+#.*)?\s*$/.test(raw.slice(i + 1))) return i
  }
  return -1
}

/** Split an unquoted value at the first inline comment (whitespace then "#"). */
function splitUnquoted(raw: string): { value: string; comment: string } {
  const match = /\s#/.exec(raw)
  if (match && match.index > 0) {
    return { value: raw.slice(0, match.index).trim(), comment: raw.slice(match.index) }
  }
  return { value: raw, comment: '' }
}

/**
 * Split a raw value into the value and any trailing inline comment.
 *
 * A quoted value ends at a closing quote that is followed by the end of the
 * line or by an inline comment, so quotes inside the value (KEY='it's here')
 * are kept. Otherwise the value is read as before: surrounding quotes are
 * stripped when both ends have one, and an inline comment is cut off.
 */
function splitValue(raw: string): { value: string; comment: string } {
  const quote = raw[0]
  if (quote === '"' || quote === "'") {
    const end = closingQuote(raw, quote, 1)
    if (end !== -1) {
      return { value: raw.slice(1, end), comment: raw.slice(end + 1) }
    }
    if (raw.length > 1 && raw.endsWith(quote)) {
      return splitUnquoted(raw.slice(1, -1))
    }
  }
  return splitUnquoted(raw)
}

const PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/
// How far to look for the end of a multiline value
const MAX_MULTILINE = 500

/**
 * Read every assignment in an env file's content, for the secret check.
 *
 * This is deliberately looser than the variable parser: it keeps lowercase
 * keys, lines that start with "export ", and every duplicate. A quoted value
 * with no closing quote on its line runs to the line that closes it, and an
 * unquoted private key header runs to its "-----END" line, so the whole
 * value is checked. A commented-out assignment ("# KEY=value") is read too,
 * since a real secret in a comment is still committed; its value is read
 * from that one line only.
 */
export function readEnvAssignments(content: string): EnvAssignment[] {
  const assignments: EnvAssignment[] = []
  const lines = content.split(/\r?\n/)

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim()
    if (!line) continue
    const commented = line.startsWith('#')
    if (commented) line = line.replace(/^#+[ \t]*/, '')

    const body = line.replace(/^export\s+/, '')
    const eqIndex = body.indexOf('=')
    if (eqIndex === -1) continue
    const key = body.slice(0, eqIndex).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) continue

    const raw = body.slice(eqIndex + 1).trim()
    const start = index
    let { value, comment } = splitValue(raw)
    let ignoreSecret = IGNORE_SECRET.test(comment)

    if (commented) {
      assignments.push({ key, value, line: start + 1, ignoreSecret, commented: true })
      continue
    }

    const quote = raw[0]
    if ((quote === '"' || quote === "'") && closingQuote(raw, quote, 1) === -1 && !(raw.length > 1 && raw.endsWith(quote))) {
      // An open quote: look for the line that closes it
      for (let next = index + 1; next < lines.length && next <= index + MAX_MULTILINE; next++) {
        const end = closingQuote(lines[next], quote, 0)
        if (end === -1) continue
        value = [raw.slice(1), ...lines.slice(index + 1, next), lines[next].slice(0, end)].join('\n')
        // The marker may sit on the first line or after the closing quote
        ignoreSecret = IGNORE_SECRET.test(raw) || IGNORE_SECRET.test(lines[next].slice(end + 1))
        index = next
        break
      }
    } else if (PRIVATE_KEY_HEADER.test(value) && !value.includes('-----END')) {
      // An unquoted private key header: its body follows on the next lines
      for (let next = index + 1; next < lines.length && next <= index + MAX_MULTILINE; next++) {
        if (!lines[next].includes('-----END')) continue
        value = [value, ...lines.slice(index + 1, next + 1).map((l) => l.trim())].join('\n')
        index = next
        break
      }
    }

    assignments.push({ key, value, line: start + 1, ignoreSecret })
  }

  return assignments
}

/** Read every assignment in an env file, for the secret check. */
export function readEnvFileAssignments(filePath: string): EnvAssignment[] {
  try {
    return readEnvAssignments(readFileSync(filePath, 'utf-8'))
  } catch {
    return []
  }
}

/**
 * Discover and parse all .env files in a directory.
 */
export function discoverEnvFiles(dir: string): EnvFile[] {
  const found: EnvFile[] = []

  for (const name of ENV_FILES) {
    const filePath = join(dir, name)
    if (existsSync(filePath)) {
      const parsed = parseEnvFileWithLines(filePath)
      const file: EnvFile = {
        name,
        path: filePath,
        vars: parsed.vars,
        lines: parsed.lines,
        ignoreSecret: parsed.ignoreSecret,
      }
      if (EXAMPLE_FILES.has(name)) {
        file.assignments = readEnvFileAssignments(filePath)
        file.commented = parsed.commented
      }
      found.push(file)
    }
  }

  return found
}

/**
 * Find the "example" env file (.env.example, .env.sample, .env.template).
 */
export function findExampleFile(envFiles: EnvFile[]): EnvFile | undefined {
  return envFiles.find((f) => EXAMPLE_FILES.has(f.name))
}

/**
 * Find every example env file that exists (.env.example, .env.sample, .env.template).
 */
export function findExampleFiles(envFiles: EnvFile[]): EnvFile[] {
  return envFiles.filter((f) => EXAMPLE_FILES.has(f.name))
}

/**
 * Find the primary .env file.
 */
export function findPrimaryEnv(envFiles: EnvFile[]): EnvFile | undefined {
  return envFiles.find((f) => f.name === '.env' || f.name === '.env.local')
}
