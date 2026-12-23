import { AuditResult, IssueType } from './audit'
import { VERSION } from './version'

const REPO_URL = 'https://github.com/faizkhairi/envguard'

type SarifLevel = 'error' | 'warning' | 'note'

interface RuleDefinition {
  type: IssueType
  id: string
  name: string
  shortDescription: string
  fullDescription: string
  level: SarifLevel
  helpAnchor: string
  security?: boolean
}

/** One rule per issue type, in a fixed order so ruleIndex stays stable. */
export const SARIF_RULES: RuleDefinition[] = [
  {
    type: 'secret',
    id: 'envguard/secret',
    name: 'SecretInExampleEnvFile',
    shortDescription: 'Example env file holds a value shaped like a real secret',
    fullDescription:
      'A committed .env.example, .env.sample or .env.template file holds a value that matches a known token shape or looks randomly generated. Example files should hold placeholders only.',
    level: 'error',
    helpAnchor: 'secret-values-in-example-files',
    security: true,
  },
  {
    type: 'missing',
    id: 'envguard/missing',
    name: 'MissingEnvVar',
    shortDescription: 'Environment variable is referenced in code but not in the example env file',
    fullDescription:
      'The code reads an environment variable that the example env file does not document, so a new setup will not know to set it.',
    level: 'error',
    helpAnchor: 'what-it-checks',
  },
  {
    type: 'unused',
    id: 'envguard/unused',
    name: 'UnusedEnvVar',
    shortDescription: 'Environment variable is in the example env file but never referenced in code',
    fullDescription: 'The example env file documents a variable that no scanned source file reads.',
    level: 'warning',
    helpAnchor: 'what-it-checks',
  },
  {
    type: 'undocumented',
    id: 'envguard/undocumented',
    name: 'UndocumentedEnvVar',
    shortDescription: 'Environment variable is in .env but not documented in the example env file',
    fullDescription: 'The local .env file defines a variable that the example env file does not document.',
    level: 'warning',
    helpAnchor: 'what-it-checks',
  },
  {
    type: 'empty',
    id: 'envguard/empty',
    name: 'EmptyEnvVar',
    shortDescription: 'Environment variable is defined in .env but has no value',
    fullDescription: 'The local .env file defines a variable with an empty value.',
    level: 'note',
    helpAnchor: 'what-it-checks',
  },
]

export interface SarifOptions {
  /**
   * Path of the audited directory relative to the repository root, with
   * forward slashes. Prepended to every artifact URI. Defaults to ''.
   */
  pathPrefix?: string
}

/**
 * Join the prefix and file into a relative URI reference, with forward
 * slashes and each segment percent-encoded (so "app/[id]/page.ts" and
 * paths with spaces stay valid URIs).
 */
function joinUri(prefix: string, file: string): string {
  const clean = prefix.replace(/\\/g, '/').replace(/^(?:\.\/)+|^\.$/, '').replace(/\/+$/, '')
  const path = clean ? `${clean}/${file}` : file
  return path
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/** Build a SARIF 2.1.0 log object for an audit result. */
export function toSARIF(result: AuditResult, options: SarifOptions = {}): Record<string, unknown> {
  const prefix = options.pathPrefix ?? ''

  const rules = SARIF_RULES.map((rule) => {
    const def: Record<string, unknown> = {
      id: rule.id,
      name: rule.name,
      shortDescription: { text: rule.shortDescription },
      fullDescription: { text: rule.fullDescription },
      helpUri: `${REPO_URL}#${rule.helpAnchor}`,
      help: {
        text: `${rule.fullDescription} See ${REPO_URL}#${rule.helpAnchor}`,
        markdown: `${rule.fullDescription} See the [envguard README](${REPO_URL}#${rule.helpAnchor}).`,
      },
      defaultConfiguration: { level: rule.level },
    }
    if (rule.security) {
      def.properties = { tags: ['security'], 'security-severity': '7.5' }
    }
    return def
  })

  const results = result.issues.map((issue) => {
    const ruleIndex = SARIF_RULES.findIndex((r) => r.type === issue.type)
    const rule = SARIF_RULES[ruleIndex]
    const sarifResult: Record<string, unknown> = {
      ruleId: rule.id,
      ruleIndex,
      level: rule.level,
      message: { text: `${issue.variable}: ${issue.detail}` },
    }
    const primary = issue.locations?.[0]
    if (primary) {
      const physicalLocation: Record<string, unknown> = {
        artifactLocation: { uri: joinUri(prefix, primary.file), uriBaseId: '%SRCROOT%' },
      }
      if (primary.line !== undefined) {
        physicalLocation.region = { startLine: primary.line }
      }
      sarifResult.locations = [{ physicalLocation }]
    }
    return sarifResult
  })

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'envguard',
            version: VERSION,
            semanticVersion: VERSION,
            informationUri: REPO_URL,
            rules,
          },
        },
        results,
      },
    ],
  }
}

/** Render an audit result as a SARIF 2.1.0 JSON string. */
export function reportSARIF(result: AuditResult, options: SarifOptions = {}): string {
  return JSON.stringify(toSARIF(result, options), null, 2)
}
