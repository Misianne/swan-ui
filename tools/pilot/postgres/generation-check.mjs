import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { generationBaseline } from './generation-baseline.mjs'
import { changes, fixture } from './generation-fixture.mjs'
import { isolated } from './inventory.mjs'
import { withPostgres } from './postgres.mjs'

let stage = 'isolation', testLine

function build(root) {
  const exe = join(root, process.platform === 'win32' ? 'generation.test.exe' : 'generation.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keep.test(name)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/generationjob'], {
    cwd: fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url)),
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
    windowsHide: true, stdio: 'ignore', timeout: 120_000,
  })
  return exe
}

async function rehearse(root, exe, db, expected) {
  stage = 'projection'
  const members = await fixture(db), checks = await changes(db, members)
  stage = 'go'
  const child = spawn(exe, ['-test.run=^TestGenerationHandoff$', '-test.timeout=25s'], {
    cwd: root, windowsHide: true, timeout: 27_000,
    env: { SWAN_GENERATION_EXERCISE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
  })
  const done = new Promise(resolve => {
    child.once('error', () => resolve(-1))
    child.once('close', resolve)
  })
  let failed = false, matched = false, complete = false, passed = false
  child.stderr.on('data', () => { failed = true })
  child.stdin.on('error', () => { failed = true })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  try {
    // The two ephemeral roles travel only over stdin. The child never sees
    // the cluster owner, a directory, a caller-selected address or SQL.
    child.stdin.write(JSON.stringify({ A: members.A, B: members.B }) + '\n')
    for await (const line of lines) {
      if (!matched && line.startsWith('TRACE ') && line.length <= 4096) {
        stage = 'node comparison'
        assert.deepEqual(JSON.parse(line.slice(6)), expected)
        matched = true
        stage = 'revalidation'
      } else if (matched && !complete && /^STEP [a-z]{1,16}$/.test(line)) {
        await checks.next(line.slice(5))
        child.stdin.write('ok\n')
      } else if (matched && !complete && line === 'GENERATION_OK') {
        await checks.finish()
        complete = true
      } else if (complete && !passed && line === 'PASS') {
        passed = true
      } else {
        const location = /handoff_test\.go:(\d{1,4}):/.exec(line)
        if (location) testLine = Number(location[1])
        failed = true
      }
    }
    assert.equal(await done, 0)
    assert(!failed && matched && complete && passed)
  } finally {
    child.stdin.end()
    if (child.exitCode === null) child.kill()
    await done
  }
  return { ok: true, observations: expected.length, guards: checks.count, readOnly: true, idempotent: true,
    cancelled: true, timeoutRetry: true, failureRetry: true, expired: true, quotaAfterDiscard: true,
    draftUnchanged: true, ledgerUnchanged: true, usageStorage: 'memory' }
}

const report = console.error
console.error = () => {}
try {
  const result = await isolated(async root => {
    stage = 'node baseline'
    const expected = await generationBaseline()
    stage = 'build'
    const exe = build(root)
    stage = 'postgres'
    const summary = await withPostgres(root, db => rehearse(root, exe, db, expected))
    stage = 'cleanup'
    return summary
  })
  console.log(JSON.stringify(result))
} catch {
  report(JSON.stringify({ stage, testLine }))
  process.exitCode = 1
} finally { console.error = report }
