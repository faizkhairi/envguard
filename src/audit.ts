import { relative, sep } from 'path'
import { ScanResult } from './scanner'
import { EnvFile } from './parser'
import { detectSecret } from './secrets'

export type IssueType = 'secret' | 'missing' | 'unused' | 'undocumented' | 'empty'

export interface IssueLocation {
  /** Path relative to the audited directory, with forward slashes */
  file: string
  /** 1-based line number, when known */
  line?: number
}

export interface AuditIssue {
  type: IssueType
  variable: string
  detail: string
  /** Where the issue is. For missing vars, every file that references it. */
  locations?: IssueLocation[]
}

export interface AuditOptions {
  /**
   * Example env files to check for secret-shaped values. Defaults to the
   * example file passed to audit().
   */
  exampleFiles?: EnvFile[]
}

export interface AuditResult {
  issues: AuditIssue[]
  summary: {
    codeVars: number
    envVars: number
    exampleVars: number
    missing: number
    unused: number
    undocumented: number
    empty: number
    secret: number
  }
}

function toPosix(path: string): string {
  return path.split(sep).join('/').replace(/\\/g, '/')
}

function envLocation(file: EnvFile, varName: string): IssueLocation[] {
  const line = file.lines?.get(varName)
  return [line === undefined ? { file: file.name } : { file: file.name, line }]
}

/**
 * Audit environment variables for issues.
 *
 * - missing: referenced in code but not in .env.example
 * - unused: in .env.example but never referenced in code
 * - undocumented: in .env but not in .env.example
 *
 * A commented-out assignment in .env.example ("# KEY=" or "#KEY=value")
 * documents KEY as optional: KEY is neither missing nor undocumented, and
 * it is never reported as unused.
 * - empty: defined in .env but with no value
 * - secret: an example env file holds a value shaped like a real secret
 */
export function audit(
  scan: ScanResult,
  primaryEnv: EnvFile | undefined,
  exampleEnv: EnvFile | undefined,
  options: AuditOptions = {}
): AuditResult {
  const issues: AuditIssue[] = []

  const codeVars = new Set(scan.codeRefs.keys())
  const envVars = primaryEnv?.vars ?? new Map<string, string>()
  const exampleVars = exampleEnv?.vars ?? new Map<string, string>()
  const commentedVars = exampleEnv?.commented ?? new Set<string>()
  const documented = (varName: string): boolean => exampleVars.has(varName) || commentedVars.has(varName)

  // Missing: referenced in code but not in .env.example
  if (exampleEnv) {
    for (const varName of codeVars) {
      if (!documented(varName)) {
        const files = scan.codeRefs.get(varName) || []
        const issue: AuditIssue = {
          type: 'missing',
          variable: varName,
          detail: `Referenced in ${files.length} file(s) but not in ${exampleEnv.name}`,
        }
        const locs = scan.locations?.get(varName)
        if (scan.root !== undefined && locs && locs.length > 0) {
          const root = scan.root
          issue.locations = locs
            .map((l) => ({ file: toPosix(relative(root, l.file)), line: l.line }))
            .sort((a, b) => a.file.localeCompare(b.file))
        }
        issues.push(issue)
      }
    }
  }

  // Unused: in .env.example but never referenced in code. Commented-out
  // assignments are left out: they document optional variables.
  if (exampleEnv) {
    for (const varName of exampleVars.keys()) {
      if (!codeVars.has(varName)) {
        issues.push({
          type: 'unused',
          variable: varName,
          detail: `Defined in ${exampleEnv.name} but never referenced in code`,
          locations: envLocation(exampleEnv, varName),
        })
      }
    }
  }

  // Undocumented: in .env but not in .env.example
  if (primaryEnv && exampleEnv) {
    for (const varName of envVars.keys()) {
      if (!documented(varName)) {
        issues.push({
          type: 'undocumented',
          variable: varName,
          detail: `Defined in ${primaryEnv.name} but not documented in ${exampleEnv.name}`,
          locations: envLocation(primaryEnv, varName),
        })
      }
    }
  }

  // Empty: defined in .env but with no value
  if (primaryEnv) {
    for (const [varName, value] of envVars.entries()) {
      if (value === '') {
        issues.push({
          type: 'empty',
          variable: varName,
          detail: `Defined in ${primaryEnv.name} but has no value`,
          locations: envLocation(primaryEnv, varName),
        })
      }
    }
  }

  // Secret: an example env file holds a value shaped like a real secret
  const exampleFiles = options.exampleFiles ?? (exampleEnv ? [exampleEnv] : [])
  for (const file of exampleFiles) {
    // Every assignment line when the file was read with them (lowercase
    // keys, export lines, duplicates, multiline values); otherwise the
    // parsed variables.
    const entries =
      file.assignments ??
      [...file.vars.entries()].map(([key, value]) => ({
        key,
        value,
        line: file.lines?.get(key),
        ignoreSecret: file.ignoreSecret?.has(key) ?? false,
      }))
    for (const { key, value, line, ignoreSecret } of entries) {
      if (ignoreSecret) continue
      const kind = detectSecret(value, key)
      if (kind) {
        issues.push({
          type: 'secret',
          variable: key,
          detail: `Value in ${file.name} looks like ${kind}; example files should hold placeholders`,
          locations: [line === undefined ? { file: file.name } : { file: file.name, line }],
        })
      }
    }
  }

  // Sort: secret first, then missing, unused, undocumented, empty
  const order: Record<IssueType, number> = { secret: 0, missing: 1, unused: 2, undocumented: 3, empty: 4 }
  issues.sort((a, b) => order[a.type] - order[b.type] || a.variable.localeCompare(b.variable))

  return {
    issues,
    summary: {
      codeVars: codeVars.size,
      envVars: envVars.size,
      exampleVars: exampleVars.size,
      missing: issues.filter((i) => i.type === 'missing').length,
      unused: issues.filter((i) => i.type === 'unused').length,
      undocumented: issues.filter((i) => i.type === 'undocumented').length,
      empty: issues.filter((i) => i.type === 'empty').length,
      secret: issues.filter((i) => i.type === 'secret').length,
    },
  }
}
