import assert from 'node:assert/strict'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { foundation } from '../../../prototype/src/community-store.mjs'
import { openOperations } from '../../../prototype/src/operations.mjs'
import { opsRoles, requiredPermission } from '../../../prototype/src/ops-roles.mjs'
import { support } from '../../../prototype/src/support.mjs'
import { files, serve } from '../postgres/inventory.mjs'
import { readBatch, sealBatch, verifiedRestore } from '../postgres/migrate.mjs'
import { replayRoles } from '../postgres/role-replay.mjs'

export const queries = {
  thread: "SELECT * FROM ops.feedback WHERE id='thread'",
  audit: "SELECT * FROM ops.audit WHERE target='thread' ORDER BY id",
  notes: "SELECT * FROM ops.feedback_notes WHERE thread='thread' ORDER BY id",
  mail: "SELECT * FROM ops.inbox WHERE target='#feedback=thread' ORDER BY id",
}

function snapshot(db) {
  const state = {}
  for (const [name, sql] of Object.entries(queries)) {
    const stmt = db.prepare(sql)
    stmt.setReadBigInts(true)
    state[name] = stmt.all().map(row => Object.fromEntries(Object.entries(row).map(
      ([key, value]) => [key, typeof value === 'bigint' ? String(value) : value])))
  }
  return state
}

// The input is always the current in-memory trial. Keep the recovery payload
// detached from mutable row objects and bind it to the verified import batch.
const sign = (payload, key) => createHmac('sha256', key).update('ops-gate/v1\n').update(payload).digest()
export function seal(batch, assigned, final, started, key) {
  const payload = JSON.stringify({ batch, assigned, final, started })
  return { payload, signature: sign(payload, key) }
}

// PostgreSQL sequences have gaps after the deliberately aborted inserts.
// Check ordering and wall clocks, compare every other field, then retain
// the committed PostgreSQL IDs and timestamps during recovery.
function comparable(state, started) {
  const rows = structuredClone(state)
  function stamp(record, field) {
    const n = Number(record[field])
    assert(Number.isSafeInteger(n) && n >= started && n <= Date.now() + 1000)
    delete record[field]
  }
  stamp(rows.thread[0], 'updated')
  if (rows.thread[0].waiting !== null) stamp(rows.thread[0], 'waiting')
  for (const [items, baseline, clock] of [[rows.audit, 40, 'time'], [rows.notes.slice(1), 2, 'sent'], [rows.mail, 11, 'sent']]) {
    let previous = baseline
    for (const item of items) {
      const id = Number(item.id)
      assert(Number.isSafeInteger(id) && id > previous)
      previous = id
      delete item.id
      stamp(item, clock)
    }
  }
  return rows
}

function reference(db, roles, feedback, { assigned, final, started }) {
  const winner = assigned.thread[0].assigned
  assert(['chief', 'staff'].includes(winner))
  const other = winner === 'chief' ? 'staff' : 'chief'
  function attempt(account, action, revision, status) {
    const actor = db.prepare('SELECT id,name FROM main.accounts WHERE id=?').get(account)
    const input = { id: 'thread', action, revision, message: '已复核并记录。' }
    function apply() {
      roles.require(actor, requiredPermission('PATCH', '/api/admin/feedback', input))
      return feedback(actor, input, new URLSearchParams(), true)
    }
    if (status === 200) assert.deepEqual(apply(), { ok: true, id: 'thread' })
    else assert.throws(apply, { status })
  }
  db.exec('SAVEPOINT reference')
  attempt(winner, 'claim', 1, 200)
  attempt(other, 'claim', 1, 409)
  attempt(other, 'reply', 2, 409)
  assert.deepEqual(comparable(snapshot(db), started), comparable(assigned, started))
  attempt(winner, 'reply', 2, 200)
  attempt(winner, 'reply', 2, 409)
  assert.deepEqual(comparable(snapshot(db), started), comparable(final, started))
  db.exec('ROLLBACK TO reference; RELEASE reference')
}

function replay(db, roles, feedback, batch, { payload, signature }, key) {
  assert(timingSafeEqual(signature, sign(payload, key)))
  const delta = JSON.parse(payload)
  assert.equal(delta.batch, batch)
  const { assigned, final } = delta
  db.exec('BEGIN IMMEDIATE')
  try {
    assert(!db.prepare('SELECT 1 FROM main.sessions LIMIT 1').get())
    if (isDeepStrictEqual(snapshot(db), final)) return 0
    reference(db, roles, feedback, delta)
    for (const [i, state] of [assigned, final].entries()) {
      const { assigned: handler, status, updated, waiting } = state.thread[0]
      const changed = db.prepare(`UPDATE ops.feedback SET assigned=?,status=?,updated=?,waiting=?,revision=revision+1
        WHERE id='thread' AND revision=?`).run(handler, status, updated, waiting, i + 1)
      assert.equal(changed.changes, 1)
      const a = state.audit[i]
      db.prepare('INSERT INTO ops.audit(id,actorId,actor,action,target,detail,time) VALUES(?,?,?,?,?,?,?)')
        .run(a.id, a.actorId, a.actor, a.action, a.target, a.detail, a.time)
      if (i === 1) {
        const n = final.notes[1], m = final.mail[0]
        db.prepare('INSERT INTO ops.feedback_notes(id,thread,staff,message,sent) VALUES(?,?,?,?,?)')
          .run(n.id, n.thread, n.staff, n.message, n.sent)
        db.prepare('INSERT INTO ops.inbox(id,owner,kind,label,text,target,sent,opened) VALUES(?,?,?,?,?,?,?,?)')
          .run(m.id, m.owner, m.kind, m.label, m.text, m.target, m.sent, m.opened)
      }
      assert.deepEqual(snapshot(db), state)
    }
    db.exec('COMMIT')
    return 2
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK')
  }
}

export async function recover(dir, source, batch, { role, signed, expected }, key) {
  source.restore(dir)
  const baseline = verifiedRestore(source, batch, dir)
  const digest = () => readBatch({ ...source, staged: dir }).digest
  const db = new DatabaseSync(join(dir, files.main))
  try {
    const ops = openOperations({ db, file: join(dir, files.ops) })
    assert.equal(replayRoles(db, batch.digest, role, key), 1)
    assert.equal(replayRoles(db, batch.digest, role, key), 0)
    const check = (ok, _, status = 400) => {
      if (!ok) throw Object.assign(Error('reference rejected'), { status })
    }
    const ctx = foundation({ db, ops, check })
    const roles = opsRoles(ctx)
    ctx.role = actor => roles.require(actor, 'dashboard.read')
    const feedback = support(ctx)
    const apply = data => replay(db, roles, feedback, batch.digest, data, key)
    const before = digest()
    assert.throws(() => apply({ ...signed, payload: signed.payload + ' ' }))
    // Node queues the notification before updating the thread. Recovery
    // writes the final status first, so the fault affects only the replay.
    db.exec(`CREATE TEMP TRIGGER stop_mail BEFORE INSERT ON ops.inbox
      WHEN (SELECT status FROM feedback WHERE id='thread')='replied'
      BEGIN SELECT RAISE(ABORT,'mail interrupted'); END`)
    assert.throws(() => apply(signed), /mail interrupted/)
    db.exec('DROP TRIGGER temp.stop_mail')
    assert.equal(digest(), before)
    assert.equal(apply(signed), 2)
    const committed = digest()
    assert.notEqual(committed, before)
    assert.equal(apply(signed), 0)
    assert.equal(digest(), committed)
  } finally { db.close() }

  // Restores revoke spare invitation capacity on their own clocks. Check the
  // local row is untouched since verifiedRestore, then use the import clock.
  const { tables } = readBatch({ ...source, staged: dir })
  const i = tables.findIndex(t => t.name === 'invitation_batches')
  assert.deepEqual(tables[i].expected, baseline.tables[i].expected)
  tables[i] = batch.tables[i]
  assert.equal(sealBatch(tables).digest, expected)

  await serve(dir, async origin => {
    async function call(path, cookie, body) {
      const response = await fetch(origin + '/api/' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { origin, 'content-type': 'application/json', ...cookie && { cookie } }, body: JSON.stringify(body),
      })
      assert.equal(response.status, 200)
      return { body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
    }
    assert.equal((await call('me', source.cookie)).body.user, null)
    const login = await call('login', null, source.login)
    assert(login.cookie && login.cookie !== source.cookie && login.body.user.id === source.user.id)
    const { selected } = (await call('feedback?item=thread', login.cookie)).body
    assert.equal(selected.revision, 3)
    assert.equal(selected.status, 'replied')
    assert.equal(selected.messages.length, 2)
    assert.equal(selected.messages[1].message, '已复核并记录。')
    assert(!Object.hasOwn(selected, 'handler'))
    const { items } = (await call('inbox', login.cookie)).body
    assert.equal(items.filter(row => row.target === '#feedback=thread' && row.opened === null).length, 1)
  })
}
