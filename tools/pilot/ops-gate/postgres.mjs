import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { frozen, isolated, quote } from '../postgres/inventory.mjs'
import { importBatch, migrate, readBatch, sealBatch } from '../postgres/migrate.mjs'
import { withPostgres } from '../postgres/postgres.mjs'
import { buildWriter } from '../postgres/role-writer.mjs'
import { sealRoles } from '../postgres/role-replay.mjs'
import { capture } from '../postgres/source.mjs'
import { buildCandidate } from './candidate.mjs'
import { queries, recover, seal } from './recover.mjs'

let stage = 'isolation'
const digest = () => randomBytes(32).toString('hex')
const row = async (db, sql, params) => (await db.query(sql, params)).rows[0]
async function evidence(db) {
  const state = {}
  for (const [name, sql] of Object.entries(queries)) state[name] = (await db.query(sql)).rows
  return state
}

// Independently compare every imported row to the recovered pair. Preserve
// JSON whitespace, 64-bit integers, binary cells and duplicate rows.
async function terminalDigest(db, batch) {
  const tables = []
  for (const table of batch.tables) {
    const columns = table.columns.map(c => quote(c.name) + (c.type === 'BLOB' ? '' : '::text'))
    const text = 'SELECT ' + columns.join(',') + ' FROM ' + quote(table.schema) + '.' + quote(table.name)
    const { rows } = await db.query({ text, rowMode: 'array' })
    tables.push({ ...table, rows })
  }
  return sealBatch(tables).digest
}

// Release the barrier only after both sessions have actually reached the
// thread lock, or the single in-flight reply is parked at its audit insert.
async function blocked(db, probe, requests, revoke) {
  const table = revoke ? 'ops.audit' : 'ops.feedback'
  await db.query('BEGIN')
  let pending, committed = false
  try {
    await db.query('LOCK TABLE ' + table + ' IN ACCESS EXCLUSIVE MODE')
    pending = probe.run(...requests)
    pending.catch(() => {})
    let waiting = 0
    for (let i = 0; i < 200; i++) {
      await db.query('SELECT pg_stat_clear_snapshot()')
      const { n } = await row(db, `SELECT count(DISTINCT l.pid)::int n
        FROM pg_locks l JOIN pg_stat_activity a USING(pid)
        WHERE NOT l.granted AND l.relation=$1::regclass AND a.usename=$2 AND l.mode=$3`,
        [table, probe.user, revoke ? 'RowExclusiveLock' : 'RowShareLock'])
      waiting = n
      if (waiting === requests.length) break
      await delay(20)
    }
    assert.equal(waiting, requests.length)
    if (revoke) assert.equal((await db.query('DELETE FROM main.sessions WHERE digest=$1', [revoke])).rowCount, 1)
    await db.query('COMMIT')
    committed = true
  } finally {
    if (!committed) await db.query('ROLLBACK')
    if (pending) await pending.catch(() => {})
  }
  return pending
}

async function run(db, source, batch, writer, candidate, key) {
  stage = 'migration'
  await migrate(db, source.inventory)
  const { applied, verification } = await importBatch(db, batch)
  assert(applied && verification.tables === 62 && verification.orphans === 0)
  stage = 'restricted roles'
  const roles = await writer(db)
  const probe = await candidate(db)
  async function session(Account, expires = Date.now() + 300_000) {
    const Digest = digest()
    await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [Digest, expires, Account])
    return { Account, Digest }
  }
  const claim = session => ({ ...session, Action: 'claim', Revision: 1 })
  const chief = await session('chief'), old = await session('staff')
  async function reject(input, expected) {
    const before = await evidence(db)
    assert.deepEqual(await probe.run(input), [expected])
    assert.deepEqual(await evidence(db), before)
  }
  stage = 'initial access'
  await reject(claim(old), 403) // explicit reviewer overrides the legacy editor field
  await reject(claim(await session('chief', 1)), 401)
  await reject({ ...claim(chief), Account: 'staff' }, 409)
  stage = 'role change'
  const before = await row(db, `SELECT p.role AS base, r.roles, r.revision, r.assigned_by, r.assigned_at
    FROM ops.people p JOIN ops.staff_access r ON r.account=p.id WHERE p.id='staff'`)
  const [grant] = await roles.run({ Digest: chief.Digest, Target: 'staff', Previous: 1, Roles: ['support'] })
  assert.equal(grant.Status, 'ok')
  assert(grant.Result.Changed && grant.Result.Revoked === 1)
  await reject(claim(old), 401)
  const event = await row(db, `SELECT j.revision, j.target AS member, j.roles, j.member_revision, a.*
    FROM ops.role_journal j JOIN ops.audit a ON j.audit_id=a.id`)
  // Both audit.target (display name) and journal.target (account) are
  // distinct. The role replay envelope binds those names to the restored DB.
  const { id, actorId, actor, action, target, detail, time } = event
  assert.equal(event.member, 'staff')
  assert.equal(Number(id), grant.Result.AuditID)
  const role = sealRoles(batch.digest, [{
    seq: 1, revision: Number(event.revision), target: event.member,
    before: { base: before.base, access: { roles: before.roles, revision: Number(before.revision),
      assignedBy: before.assigned_by, assignedAt: Number(before.assigned_at) } },
    after: { base: 'user', access: { roles: event.roles, revision: Number(event.member_revision),
      assignedBy: actorId, assignedAt: Number(time) } },
    audit: { id: Number(id), actorId, actor, action, target, detail, time: Number(time) },
  }], key)
  await db.query('ALTER ROLE ' + roles.user + ' NOLOGIN')
  stage = 'claim race'
  const actors = [chief, await session('staff')]
  const started = Date.now()
  const pair = await blocked(db, probe, actors.map(claim))
  assert.deepEqual(pair.toSorted(), [200, 409])
  const winner = actors[pair.indexOf(200)], loser = actors[pair.indexOf(409)]
  const assigned = await evidence(db)
  assert.equal(assigned.thread[0].assigned, winner.Account)
  assert.equal(assigned.thread[0].revision, '2')
  assert.equal(assigned.audit.length, 1)
  assert.equal(assigned.notes.length, 1)
  assert.equal(assigned.mail.length, 0)
  const reply = session => ({ ...session, Action: 'reply', Revision: 2 })
  await reject(claim(winner), 409)
  await reject(reply(loser), 409)
  stage = 'audit failure'
  await db.query('ALTER TABLE ops.audit ADD CONSTRAINT stop_reply CHECK (false) NOT VALID')
  try { await reject(reply(winner), 503) }
  finally { await db.query('ALTER TABLE ops.audit DROP CONSTRAINT stop_reply') }
  stage = 'in-flight revocation'
  const transient = await session(winner.Account)
  assert.deepEqual(await blocked(db, probe, [reply(transient)], transient.Digest), [401])
  assert.deepEqual(await evidence(db), assigned)
  stage = 'reply race'
  assert.deepEqual((await blocked(db, probe, [reply(winner), reply(winner)])).toSorted(), [200, 409])
  await reject(reply(winner), 409)
  const final = await evidence(db)
  assert.equal(final.thread[0].revision, '3')
  assert.equal(final.audit.length, 2)
  assert.equal(final.notes.length, 2)
  assert.equal(final.mail.length, 1)
  await db.query('ALTER ROLE ' + probe.user + ' NOLOGIN')
  assert.equal((await row(db, `SELECT count(*)::int n FROM pg_stat_activity WHERE usename IN ($1,$2)`,
    [probe.user, roles.user])).n, 0)
  stage = 'terminal digest'
  // All business writers have stopped. End the remaining three short-lived
  // test sessions (two current sessions and the deliberately expired one).
  assert.equal((await db.query("DELETE FROM main.sessions WHERE account IN ('chief','staff')")).rowCount, 3)
  return { role, signed: seal(batch.digest, assigned, final, started, key), expected: await terminalDigest(db, batch) }
}

const report = console.error
console.error = () => {}
try {
  const summary = await isolated(async root => {
    const started = performance.now()
    stage = 'build'
    const writer = buildWriter(root), candidate = buildCandidate(root)
    stage = 'capture'
    const source = await capture(root)
    return frozen(root, async () => {
      const batch = readBatch(source), key = randomBytes(32)
      const delta = await withPostgres(root, db => run(db, source, batch, writer, candidate, key))
      stage = 'Node comparison and restore'
      await recover(join(root, 'ops-restored'), source, batch, delta, key)
      stage = 'cleanup'
      return { tables: batch.tables.length, revoked: 1, claimWinners: 1, replyWinners: 1, notifications: 1,
        auditRollback: true, revocationRollback: true, recovered: true, fullReplayDigest: true, retryApplied: 0,
        totalMs: Math.round(performance.now() - started) }
    })
  })
  console.log(JSON.stringify(summary))
} catch {
  report('Operations rehearsal failed during ' + stage)
  process.exitCode = 1
} finally {
  console.error = report
}
