import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|playwright_browsers_path|xdg_cache_home)$/i.test(name)))

// Keep credentials, environment overrides and raw test output out of the report.
function run(command, args, extra = {}, cwd = root) {
  const result = spawnSync(command, args, {
    cwd, env: { ...env, ...extra }, windowsHide: true, shell: false, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000, maxBuffer: 2 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) throw new Error('Test process failed')
  return result.stdout.trim()
}

function goChecks() {
  const required = [
    'TestWorkerReuseAndIsolation', 'TestInvalidInputs', 'TestWorkerFailureAndRecovery',
    'TestIdleWorkerRestart', 'TestBoundedQueueAndCancellation', 'TestCancelActiveRevisionAndRetry',
    'TestDeadlineInterruptsBlockedWrite', 'TestParentCancellationReapsIdleWorker',
    'TestCloseInterruptsActiveAndQueued', 'TestCompilerIntegration', 'TestResultValidation',
    'TestPreviewFailsClosed', 'TestAdmissionPrecedesSourceRead',
    'TestPreviewGateDefaultClosed', 'TestPreviewGateRealDelivery',
  ]
  const output = run('go', [
    'test', '-json', '-count=1', '-mod=readonly', '-buildvcs=false', '-timeout=60s',
    '-run', '^(' + required.join('|') + ')$', './internal/compiler', './internal/pilot',
  ], {
    GOPROXY: 'off', GOSUMDB: 'off', GOVCS: '*:off', GOTOOLCHAIN: 'local', GOENV: 'off', GOWORK: 'off',
    CGO_ENABLED: '0', SWAN_PREVIEW_GATE_TEST: '1',
  }, join(root, 'backend/apps/api'))
  const pending = new Set(required)
  for (const line of output.split('\n')) {
    const event = JSON.parse(line)
    if (event.Action === 'skip' || event.Action === 'fail') throw new Error('Incomplete Go checks')
    if (event.Action === 'pass') pending.delete(event.Test)
  }
  if (pending.size) throw new Error('Missing Go checks')
  return required.length
}

function nodeChecks() {
  const files = [
    'backend/services/compiler/compiler.test.mjs',
    'backend/services/compiler/studio-protocol.test.mjs',
    'backend/tools/fixture/studio-process.test.mjs',
    'prototype/tests/compile-studio.test.mjs',
    'prototype/tests/preview-security.test.mjs',
    'tools/pilot/preview-gate/queue.test.mjs',
    'tools/pilot/preview-gate/delivery.test.mjs',
    'tools/pilot/preview-gate/runner.test.mjs',
  ]
  const output = run(process.execPath, [
    '--test', '--test-concurrency=1', '--test-timeout=45000', '--test-reporter=tap', ...files,
  ], {
    // The asset registry scans at import time. Keep it off the site's data path.
    SWAN_ASSET_DIR: join(tmpdir(), 'swan-preview-gate-' + randomUUID()),
    SWAN_ASSET_MODE: 'local',
  })
  const total = Number(/^# tests (\d+)$/m.exec(output)?.[1])
  const passed = Number(/^# pass (\d+)$/m.exec(output)?.[1])
  if (!(total >= files.length && passed === total)) throw new Error('Incomplete Node checks')
  return total
}

function browserChecks() {
  const output = run('python', ['-B', '-X', 'utf8', 'tools/pilot/preview-isolation/run.py'])
  const version = /^PASS Chromium (\d+(?:\.\d+)+) \|/.exec(output)?.[1]
  if (!version) throw new Error('Missing browser checks')
  return version
}

if (import.meta.main) {
  const report = { local: 'failed', controlledEnvironment: 'unverified', externalPreview: 'blocked' }
  let stage = 'arguments'
  try {
    if (process.argv.length !== 2) throw new Error('No arguments accepted')
    stage = 'compiler-dependencies'
    if (!existsSync(join(root, 'backend/services/compiler/node_modules'))) throw new Error('Compiler not installed')
    stage = 'go'
    report.goTests = goChecks()
    stage = 'node'
    report.nodeTests = nodeChecks()
    stage = 'browser'
    report.chromium = browserChecks()
    report.local = 'passed'
  } catch {
    report.failedStage = stage
    process.exitCode = 1
  }
  console.log(JSON.stringify(report))
}
