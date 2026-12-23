import { describe, it, before, after } from 'node:test'
import * as assert from 'node:assert/strict'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

// Runs the "Run envguard" step script from action.yml with bash, against a
// stub envguard that records the arguments it was given.

const ACTION_YML = resolve(__dirname, '../action.yml')

/** The run: block of the step with id "run", dedented. */
function runStepScript(): string {
  const lines = readFileSync(ACTION_YML, 'utf-8').split(/\r?\n/)
  const idLine = lines.findIndex((l) => l.trim() === 'id: run')
  assert.ok(idLine >= 0, 'step with id run not found')
  const runLine = lines.findIndex((l, i) => i > idLine && l.trim() === 'run: |')
  assert.ok(runLine >= 0, 'run block not found')
  const indent = lines[runLine].indexOf('run:') + 2
  const body: string[] = []
  for (let i = runLine + 1; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim() !== '' && line.length - line.trimStart().length < indent) break
    body.push(line.slice(indent))
  }
  return body.join('\n') + '\n'
}

// On Windows, only run when a POSIX bash is named explicitly (the default
// bash on PATH can be WSL's).
const BASH = process.platform === 'win32' ? process.env.ENVGUARD_TEST_BASH : 'bash'
const skip = BASH ? false : 'set ENVGUARD_TEST_BASH to a POSIX bash to run this on Windows'

const posix = (p: string): string => p.replace(/\\/g, '/')

describe('action.yml run step', { skip }, () => {
  let tmp: string
  let actionPath: string
  let workspace: string
  let script: string

  before(() => {
    tmp = mkdtempSync(join(tmpdir(), 'envguard-action-'))
    actionPath = join(tmp, 'action')
    mkdirSync(join(actionPath, 'dist'), { recursive: true })
    writeFileSync(
      join(actionPath, 'dist', 'cli.js'),
      [
        "require('fs').writeFileSync(process.env.ARGV_OUT, JSON.stringify(process.argv.slice(2)))",
        "console.log(JSON.stringify({ version: '2.1.0', runs: [{ results: [] }] }))",
        '',
      ].join('\n')
    )
    workspace = join(tmp, 'workspace')
    mkdirSync(workspace)
    // Files a glob would expand to
    writeFileSync(join(workspace, 'a.txt'), '')
    writeFileSync(join(workspace, 'b.txt'), '')
    script = join(tmp, 'run-step.sh')
    writeFileSync(script, runStepScript())
  })

  after(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  function runStep(args: string): { status: number | null; stdout: string; argv?: string[] } {
    const argvOut = join(tmp, 'argv.json')
    rmSync(argvOut, { force: true })
    const output = join(tmp, 'github-output')
    writeFileSync(output, '')
    const res = spawnSync(BASH as string, [posix(script)], {
      cwd: workspace,
      encoding: 'utf-8',
      env: {
        ...process.env,
        ARGV_OUT: argvOut,
        GITHUB_OUTPUT: posix(output),
        ENVGUARD_ACTION_PATH: posix(actionPath),
        ENVGUARD_PATH: '.',
        ENVGUARD_ARGS: args,
        ENVGUARD_SARIF_FILE: 'out/envguard.sarif',
        ENVGUARD_FAIL_ON_FINDINGS: 'false',
        ENVGUARD_VERSION: 'source',
      },
    })
    const argv = existsSync(argvOut) ? (JSON.parse(readFileSync(argvOut, 'utf-8')) as string[]) : undefined
    return { status: res.status, stdout: res.stdout + res.stderr, argv }
  }

  it('passes no extra arguments when args is empty', () => {
    const res = runStep('')
    assert.equal(res.status, 0, res.stdout)
    assert.deepEqual(res.argv, ['.', '--format', 'sarif'])
  })

  it('splits args into words without expanding globs', () => {
    const res = runStep('--include-builtins  *.txt')
    assert.equal(res.status, 0, res.stdout)
    assert.deepEqual(res.argv, ['.', '--format', 'sarif', '--include-builtins', '*.txt'])
  })

  for (const args of ['--format json', '--format=text', '--include-builtins --json']) {
    it(`fails with a clear error when args holds "${args}"`, () => {
      const res = runStep(args)
      assert.equal(res.status, 1)
      assert.match(res.stdout, /::error::The args input must not contain --format or --json/)
      assert.equal(res.argv, undefined, 'envguard must not run')
    })
  }
})
