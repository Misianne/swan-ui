import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { check } from '../migration-map/check.mjs'
import { verifyRuntime } from './site.mjs'

const inventory = check()
const guide = name => readFileSync(new URL('../../../docs/backend/' + name + '.md', import.meta.url), 'utf8')
const rows = document => document.split(/\r?\n/).filter(line => line.startsWith('| `'))
  .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))

function register(document, recovery) {
  const owners = new Map(rows(recovery).map(([name, owner]) => [name, owner]))
  const tasks = rows(document)
  assert.deepEqual(tasks.map(([name]) => name).sort(), inventory.tasks.map(t => '`' + t.name + '`').sort())
  const timing = {}
  for (const row of tasks) {
    assert.equal(row.length, 7)
    assert(row.every(Boolean))
    const [name, executor, modes, , timeout, owner] = row
    const key = name.slice(1, -1)
    assert.match(executor, /\bNode\b/)
    assert.equal(modes, inventory.site.tasks[key] + ' / ' + inventory.site.checkTasks[key])
    assert.equal(owner, owners.get(name))
    const numbers = timeout.match(/\d+(?:\.\d+)?/g) ?? []
    const limits = timeout.match(/\d+(?:\.\d+)?\s*(?:days|天|min|s|h)/g) ?? []
    assert.equal(limits.length, numbers.length)
    if (!limits.length) assert.match(timeout, /无.*时限|no .*timeout/i)
    timing[name] = limits.map(value => value.replace('天', 'days').replaceAll(' ', ''))
  }
  return timing
}

test('both registers cover every task once, preserve actual site modes and agree with recovery owners and deadlines', () => {
  assert.deepEqual(register(guide('runtime-gate'), guide('recovery-drill')),
    register(guide('runtime-gate.en'), guide('recovery-drill.en')))
  assert.deepEqual(inventory.site.methods.filter(m => m.handler === 'go').map(m => m.method + ' ' + m.path).sort(),
    ['GET /api/gallery', 'GET /api/popular', 'GET /api/roadmap'])
  assert.equal(inventory.site.methods.filter(m => m.handler === 'node').length, 116)
  assert(inventory.domains.every(domain => domain.owner === 'Node'))
})

test('missing, duplicated or reassigned tasks and blank stop points fail review', () => {
  const document = guide('runtime-gate.en')
  const recovery = guide('recovery-drill.en')
  const row = document.split(/\r?\n/).find(line => line.startsWith('| `mock job expiry`'))
  const cells = row.split('|')
  for (const changed of ['', row + '\n' + row, row.replace('disabled / node', 'node / node'),
    row.replace('15 s', '15'), cells.with(4, ' ').join('|'), cells.with(5, ' ').join('|'),
    cells.with(6, ' Other ').join('|'), cells.with(7, ' ').join('|')]) {
    assert.throws(() => register(document.replace(row, changed), recovery))
  }
  assert.notDeepEqual(register(document.replace(row, row.replace('15 s', '15 min')), recovery), register(document, recovery))
})

test('the site rehearsal rejects external, shared and reserved addresses before any request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network access'))
  const site = 'http://127.0.0.1:54321'
  for (const other of [site, 'https://example.invalid', 'http://127.0.0.1:4186', 'http://127.0.0.1:4196',
    'http://127.0.0.1:4556', 'http://127.0.0.1:54322/path']) {
    await assert.rejects(verifyRuntime(site, other), { code: 'RUNTIME_LOCAL' })
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('HTTP 200 alone cannot satisfy readiness or substitute the wrong health handler', async t => {
  const fetchStatic = globalThis.fetch
  const site = 'http://127.0.0.1:21001'
  let fault = 'ready'
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const { origin, pathname } = new URL(url)
    if (pathname === '/' || pathname.startsWith('/assets/')) return fetchStatic(url, options)
    assert.equal(origin, site)
    const ok = fault !== 'ready' || pathname !== '/readyz'
    // Deliberately label Node's public health endpoint as a Go probe.
    return new Response(options.method === 'HEAD' ? null : JSON.stringify({ ok }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-swan-handler': 'go' },
    })
  })
  const run = () => verifyRuntime(site, 'http://127.0.0.1:21002')
  await assert.rejects(run(), { code: 'RUNTIME_READY' })
  fault = 'handler'
  await assert.rejects(run(), { code: 'RUNTIME_PROBE' })
})

test('cleanup refuses production and caller-provided arguments before isolated setup', () => {
  for (const [mode, args] of [['production', []], ['test', ['--url=forbidden']]]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./cleanup.mjs', import.meta.url)), ...args], {
      windowsHide: true, encoding: 'utf8', timeout: 5000, env: { NODE_ENV: mode, SystemRoot: process.env.SystemRoot },
    })
    assert.equal(result.status, 1)
    assert.deepEqual(JSON.parse(result.stderr), { ok: false, stage: 'isolation' })
    assert.equal(result.stdout, '')
  }
})
