import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { openGeneration } from '../../../prototype/src/generation.mjs'

export const draft = { id: 'sw-' + 'a'.repeat(20), version: 2, format: 'code',
  code: 'export default function App(){return <button>Fixture</button>}' }
export const source = { id: 'sw-' + 'b'.repeat(20), published: 17,
  summary: { kind: 'component', format: 'code', license: 'MIT', origin: 'original',
    ai: true, price: 0, title: 'Fixture', credit: 'Author' }, code: 'button { border-radius: 20px }' }

// Exercise the original mock on an independent in-memory SQLite database.
// Compile is a fixed response. No compiler, save, network or provider exists.
export async function generationBaseline() {
  const db = new DatabaseSync(':memory:')
  db.exec("ATTACH DATABASE ':memory:' AS ops; CREATE TABLE ops.people(id TEXT PRIMARY KEY)")
  const actor = { id: randomUUID() }
  db.prepare('INSERT INTO ops.people VALUES(?)').run(actor.id)
  let now = Date.UTC(2026, 0, 1, 10), attempts = 0, service
  const check = (ok, _, status = 400) => {
    if (!ok) throw Object.assign(Error('mock rejected'), { status })
  }
  try {
    service = openGeneration({
      db, enabled: true, now: () => now, stepMs: 0, check,
      studio: {
        privateWork: (user, id) => { assert(user === actor && id === draft.id); return draft },
        compile: async (user, _, options) => {
          assert(user === actor && options.validateOnly && !options.signal.aborted)
          return ++attempts === 1 ? { issue: { kind: 'syntax', line: 1 } } : { deps: [] }
        },
      },
      publishing: {
        visible: id => id === source.id,
        creation: id => { assert.equal(id, source.id); return { ...source.summary, ...source } },
      },
    })
    const call = (body, task) => service.handle(() => actor, body, new URLSearchParams(task ? { task } : {}))
    const input = () => ({ action: 'start', key: randomUUID(), id: draft.id, version: draft.version,
      source: source.id, edition: source.published, goal: 'controls', locale: 'zh' })
    const observations = []
    const record = (v, phase, task = v.task) => {
      assert.equal(v.phase, phase)
      assert.equal(v.task, task)
      observations.push({ phase, reason: v.reason || '', usage: v.usage })
      return task
    }
    const start = (q = input()) => record(call(q), 'queued')
    async function finish(task, phase) {
      for (let i = 0; i < 100; i++) {
        const v = call(null, task)
        if (!['queued', 'generating', 'compiling'].includes(v.phase)) return record(v, phase, task)
        await delay(5)
      }
      throw Error('mock did not finish')
    }

    const q = input(), first = start(q)
    record(call(q), 'queued', first)
    assert.throws(() => call({ ...q, goal: 'focus' }), { status: 409 })
    for (let n = 0; n < 2; n++) record(call({ action: 'cancel', task: first }), 'cancelled', first)
    record(call(q), 'cancelled', first)
    const timed = start()
    now += 15_000
    record(call(null, timed), 'failed', timed)
    const bad = input(), failed = start(bad)
    await finish(failed, 'failed')
    record(call(bad), 'failed', failed)
    const retry = start()
    await finish(retry, 'ready')
    record(call(null, retry), 'ready', retry)
    now += 300_000
    record(call(null, retry), 'expired', retry)
    const last = start()
    await finish(last, 'ready')
    record(call({ action: 'reject', task: last }), 'rejected', last)
    assert.equal(attempts, 3)
    assert.equal(db.prepare('SELECT count(*) AS n FROM ops.generation_usage').get().n, 5)
    return observations
  } finally {
    service?.close()
    db.close()
  }
}
