import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('a missing compiler installation or an extra argument cannot produce a local pass', async t => {
  // Use an empty checkout shape. Never move or hide installed packages.
  const root = await mkdtemp(join(tmpdir(), 'swan-gate-test-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const dir = join(root, 'tools/pilot/preview-gate')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'run.mjs')
  await copyFile(new URL('./run.mjs', import.meta.url), file)
  for (const [args, failedStage] of [[[], 'compiler-dependencies'], [['--enable'], 'arguments']]) {
    const child = spawnSync(process.execPath, [file, ...args], {
      cwd: root, windowsHide: true, timeout: 10000, encoding: 'utf8',
      env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
    })
    assert.equal(child.status, 1)
    assert.deepEqual(JSON.parse(child.stdout), {
      local: 'failed', controlledEnvironment: 'unverified', externalPreview: 'blocked', failedStage,
    })
  }
})
