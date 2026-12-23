import { readFileSync, readdirSync, statSync } from 'fs'
import { join, extname } from 'path'

const SCAN_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.vue', '.svelte', '.astro',
  '.py', '.rb', '.go', '.rs', '.java', '.kt',
  '.yaml', '.yml', '.toml',
])

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.output', '.nuxt', '.next',
  'coverage', '.turbo', '.cache', 'vendor', '__pycache__',
])

// Patterns to extract env var names from source code
const ENV_PATTERNS: RegExp[] = [
  // JavaScript/TypeScript: process.env.VAR_NAME or process.env['VAR_NAME'] or process.env["VAR_NAME"]
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /process\.env\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
  // Vite/Nuxt: import.meta.env.VAR_NAME
  /import\.meta\.env\.([A-Z][A-Z0-9_]*)/g,
  // Deno: Deno.env.get('VAR_NAME')
  /Deno\.env\.get\(['"]([A-Z][A-Z0-9_]*)['"]\)/g,
  // Python: os.environ['VAR_NAME'] or os.getenv('VAR_NAME') or os.environ.get('VAR_NAME')
  /os\.environ\[['"]([A-Z][A-Z0-9_]*)['"]\]/g,
  /os\.(?:getenv|environ\.get)\(['"]([A-Z][A-Z0-9_]*)['"]/g,
  // Go: os.Getenv("VAR_NAME")
  /os\.Getenv\(['"]([A-Z][A-Z0-9_]*)['"]\)/g,
]

// Docker Compose, YAML and TOML: ${VAR_NAME}. Only read in these files: in
// JavaScript and TypeScript, ${...} is template literal syntax, not an env var.
const INTERPOLATION_PATTERN = /\$\{([A-Z][A-Z0-9_]*)\}/g
const INTERPOLATION_EXTENSIONS = new Set(['.yaml', '.yml', '.toml'])

// Built-in env vars to ignore (not user-defined)
const BUILTIN_VARS = new Set([
  'NODE_ENV', 'PATH', 'HOME', 'USER', 'SHELL', 'TERM', 'LANG',
  'PWD', 'HOSTNAME', 'PORT', 'HOST', 'CI', 'TZ',
  'npm_lifecycle_event', 'npm_package_name', 'npm_package_version',
])

export interface CodeLocation {
  file: string
  /** 1-based line of the first reference in this file */
  line: number
}

export interface ScanResult {
  /** Env vars referenced in source code, mapped to file locations */
  codeRefs: Map<string, string[]>
  /** The directory that was scanned */
  root?: string
  /** Env vars mapped to the first referencing line in each file */
  locations?: Map<string, CodeLocation[]>
}

export function scanDirectory(dir: string, ignoreBuiltins = true): ScanResult {
  const codeRefs = new Map<string, string[]>()
  const locations = new Map<string, CodeLocation[]>()

  function walk(currentDir: string): void {
    let entries: string[]
    try {
      entries = readdirSync(currentDir)
    } catch {
      return
    }

    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry)) continue
      if (entry.startsWith('.') && entry !== '.env') continue

      const fullPath = join(currentDir, entry)
      let stat
      try {
        stat = statSync(fullPath)
      } catch {
        continue
      }

      if (stat.isDirectory()) {
        walk(fullPath)
      } else if (stat.isFile() && SCAN_EXTENSIONS.has(extname(entry))) {
        scanFile(fullPath, codeRefs, locations)
      }
    }
  }

  walk(dir)

  if (ignoreBuiltins) {
    for (const builtin of BUILTIN_VARS) {
      codeRefs.delete(builtin)
      locations.delete(builtin)
    }
  }

  return { codeRefs, root: dir, locations }
}

function lineAt(lineStarts: number[], offset: number): number {
  let low = 0
  let high = lineStarts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (lineStarts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

function scanFile(
  filePath: string,
  refs: Map<string, string[]>,
  locations: Map<string, CodeLocation[]>
): void {
  let content: string
  try {
    content = readFileSync(filePath, 'utf-8')
  } catch {
    return
  }

  const lineStarts = [0]
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\n') lineStarts.push(i + 1)
  }

  const patterns = INTERPOLATION_EXTENSIONS.has(extname(filePath))
    ? [...ENV_PATTERNS, INTERPOLATION_PATTERN]
    : ENV_PATTERNS

  for (const pattern of patterns) {
    // Reset regex state
    pattern.lastIndex = 0
    let match: RegExpExecArray | null

    while ((match = pattern.exec(content)) !== null) {
      const varName = match[1]
      if (!varName) continue

      const existing = refs.get(varName) || []
      if (!existing.includes(filePath)) {
        existing.push(filePath)
      }
      refs.set(varName, existing)

      const line = lineAt(lineStarts, match.index)
      const locs = locations.get(varName) || []
      const inFile = locs.find((l) => l.file === filePath)
      if (!inFile) {
        locs.push({ file: filePath, line })
      } else if (line < inFile.line) {
        inFile.line = line
      }
      locations.set(varName, locs)
    }
  }
}
