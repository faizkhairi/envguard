#!/usr/bin/env node

import { existsSync, statSync } from 'fs'
import { dirname, join, relative, resolve, sep } from 'path'
import { scanDirectory } from './scanner'
import { discoverEnvFiles, findExampleFile, findExampleFiles, findPrimaryEnv } from './parser'
import { audit } from './audit'
import { reportText, reportJSON } from './reporter'
import { reportSARIF } from './sarif'
import { VERSION } from './version'

const FORMATS = ['text', 'json', 'sarif'] as const
type Format = (typeof FORMATS)[number]

function parseArgs(args: string[]): {
  dir: string
  format: Format
  help: boolean
  version: boolean
  includeBuiltins: boolean
  error?: string
  warnings: string[]
} {
  let dir = '.'
  let format: Format = 'text'
  let help = false
  let version = false
  let includeBuiltins = false
  let error: string | undefined
  const warnings: string[] = []

  const setFormat = (value: string | undefined): void => {
    if (value !== undefined && (FORMATS as readonly string[]).includes(value)) {
      format = value as Format
    } else {
      error = `Invalid --format value: ${value ?? '(none)'}. Use one of: ${FORMATS.join(', ')}`
    }
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    switch (arg) {
      case '--json':
        format = 'json'
        break
      case '--format':
        setFormat(args[++i])
        break
      case '--help':
      case '-h':
        help = true
        break
      case '--version':
      case '-v':
        version = true
        break
      case '--include-builtins':
        includeBuiltins = true
        break
      default:
        if (arg.startsWith('--format=')) {
          setFormat(arg.slice('--format='.length))
        } else if (!arg.startsWith('-')) {
          dir = arg
        } else {
          warnings.push(`ignoring unknown option: ${arg}`)
        }
        break
    }
  }

  return { dir, format, help, version, includeBuiltins, error, warnings }
}

const HELP = `
  envguard - Guard your environment variables

  Usage:
    envguard [directory] [options]

  Options:
    --format <format>    Output format: text (default), json or sarif
    --json               Same as --format json
    --include-builtins   Include built-in vars (NODE_ENV, PATH, etc.)
    -h, --help           Show this help message
    -v, --version        Show version number

  Examples:
    envguard                          Audit current directory
    envguard ./my-project             Audit a specific project
    envguard --json                   Output as JSON (for CI pipelines)
    envguard --format sarif > a.sarif Output SARIF 2.1.0 for code scanning

  What it checks:
    MISSING        Referenced in code but not in .env.example
    UNUSED         In .env.example but never referenced in code
    UNDOCUMENTED   In .env but not documented in .env.example
    EMPTY          Defined in .env but has no value
    SECRET         Example env file holds a value shaped like a real secret

  Exit codes:
    0   No issues (or only warnings)
    1   Missing variables or secret-shaped example values found
    2   Unknown --format value, or the directory does not exist

  Unknown options are ignored with a warning on stderr.
`

/**
 * The nearest ancestor of dir (or dir itself) that holds a .git entry, so
 * SARIF paths are relative to the repository root. Falls back to dir.
 */
function findRepoRoot(dir: string): string {
  let current = dir
  for (;;) {
    if (existsSync(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return dir
    current = parent
  }
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.help) {
    console.log(HELP)
    process.exit(0)
  }

  if (opts.version) {
    console.log(VERSION)
    process.exit(0)
  }

  for (const warning of opts.warnings) console.error(`envguard: ${warning}`)

  if (opts.error) {
    console.error(`envguard: ${opts.error}`)
    process.exit(2)
  }

  const targetDir = resolve(opts.dir)

  // A mistyped path must not look like a clean audit (an empty SARIF upload
  // would close existing code scanning alerts).
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    console.error(`envguard: not a directory: ${opts.dir}`)
    process.exit(2)
  }

  // Scan source files for env var references
  const scanResult = scanDirectory(targetDir, !opts.includeBuiltins)

  // Discover and parse .env files
  const envFiles = discoverEnvFiles(targetDir)
  const primaryEnv = findPrimaryEnv(envFiles)
  const exampleEnv = findExampleFile(envFiles)

  // Run audit
  const result = audit(scanResult, primaryEnv, exampleEnv, {
    exampleFiles: findExampleFiles(envFiles),
  })

  // Output
  if (opts.format === 'sarif') {
    const pathPrefix = relative(findRepoRoot(targetDir), targetDir).split(sep).join('/')
    console.log(reportSARIF(result, { pathPrefix }))
  } else if (opts.format === 'json') {
    console.log(reportJSON(result))
  } else {
    console.log(reportText(result))

    if (!exampleEnv && !primaryEnv) {
      console.log('  \x1b[2mNo .env or .env.example found. Create a .env.example to enable full auditing.\x1b[0m')
      console.log('')
    }
  }

  // Exit with error if missing vars or secret-shaped example values found.
  // exitCode (not exit()) lets piped output flush first.
  if (result.summary.missing > 0 || result.summary.secret > 0) {
    process.exitCode = 1
  }
}

main()
