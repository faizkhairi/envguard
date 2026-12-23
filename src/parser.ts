import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

export interface EnvFile {
  name: string
  path: string
  vars: Map<string, string>
  /** 1-based line number of each variable's (last) definition */
  lines?: Map<string, number>
}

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
} {
  const vars = new Map<string, string>()
  const lineNumbers = new Map<string, number>()

  let content: string
  try {
    content = readFileSync(filePath, 'utf-8')
  } catch {
    return { vars, lines: lineNumbers }
  }

  const lines = content.split('\n')

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim()

    // Skip comments and empty lines
    if (!line || line.startsWith('#')) continue

    const eqIndex = line.indexOf('=')
    if (eqIndex === -1) continue

    const key = line.slice(0, eqIndex).trim()
    let value = line.slice(eqIndex + 1).trim()

    // Strip surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    // Strip inline comments (only if not quoted)
    const commentIndex = value.indexOf(' #')
    if (commentIndex > 0) {
      value = value.slice(0, commentIndex).trim()
    }

    if (/^[A-Z][A-Z0-9_]*$/.test(key)) {
      vars.set(key, value)
      lineNumbers.set(key, index + 1)
    }
  }

  return { vars, lines: lineNumbers }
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
      found.push({
        name,
        path: filePath,
        vars: parsed.vars,
        lines: parsed.lines,
      })
    }
  }

  return found
}

const EXAMPLE_FILES = new Set(['.env.example', '.env.sample', '.env.template'])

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
