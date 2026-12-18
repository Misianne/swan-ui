// Standalone, synthetic only. All listeners and writes are sequential.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { files, frozen, isolated, quote, serve } from './inventory.mjs'
import { importBatch, migrate, readBatch, sealBatch, verifiedRestore } from './migrate.mjs'
import { baseline, checkMigration, preflight } from './recovery-baseline.mjs'

let stage = 'isolation'
const elapsed = start => Math.round(performance.now() - start)

async function trial(db, source, trusted) {
  const { inventory } = source
  stage = 'migration'
  const postgres = (await db.query('SHOW server_version')).rows[0].server_version
  assert.equal(await migrate(db, inventory), true)
  assert.equal(await migrate(db, inventory), false)

  stage = 'batch preflight'
  const batch = readBatch(source)
  const manifest = structuredClone(trusted)
  const load = async (packet, orphan = false) => {
    const checked = preflight(trusted, inventory, packet)
    await checkMigration(db, trusted)
    return importBatch(db, checked, orphan)
  }
  const { tables } = batch
  const rates = tables.findIndex(t => t.name === 'social_rate')
  assert.equal(tables[rates].rows.length, 2)
  const missingRow = tables.with(rates, { ...tables[rates], rows: tables[rates].rows.slice(1) })
  for (const changed of [tables.slice(1), tables.toReversed()]) {
    await assert.rejects(load({ manifest, batch: sealBatch(changed) }), /unexpected table layout/)
  }
  await assert.rejects(load({ manifest, batch: sealBatch(missingRow) }), /baseline mismatch/)
  await assert.rejects(load({ manifest: { ...manifest, format: 2 }, batch }), /baseline mismatch/)

  // migrate() validates 001 itself. Also reject a target containing 001 plus
  // an unknown later version, before either a first import or a retry.
  const packet = { manifest, batch }
  await db.query('BEGIN')
  try {
    await db.query("INSERT INTO public.pilot_migrations VALUES (2,'unknown')")
    await assert.rejects(load(packet), /migration history mismatch/)
    await db.query('DELETE FROM public.pilot_migrations WHERE version=2')
    await db.query("UPDATE public.pilot_migrations SET digest='changed' WHERE version=1")
    await assert.rejects(load(packet), /migration history mismatch/)
  } finally {
    await db.query('ROLLBACK')
  }
  stage = 'import rollback'
  await assert.rejects(load(packet, true), /orphaned records/)
  const all = tables.map(t => 'SELECT 1 FROM ' + quote(t.schema) + '.' + quote(t.name))
  all.push('SELECT 1 FROM public.import_batch')
  assert.equal((await db.query(all.join(' UNION ALL '))).rowCount, 0)

  stage = 'import and retry'
  const first = await load(packet)
  assert.equal(first.applied, true)
  const retry = await load(packet)
  assert.equal(retry.applied, false)
  assert.deepEqual(retry.verification, first.verification)
  const { details, tables: count, rows, digest, links, orphans } = first.verification
  assert.equal(count, trusted.tables.length)
  assert.equal(rows, trusted.tables.reduce((sum, t) => sum + t.rows, 0))
  assert.equal(digest, trusted.digest)
  assert.equal(orphans, 0)
  assert.equal(links, 42)
  assert.deepEqual(details, Object.fromEntries(trusted.tables.map(({ name, ...summary }) => [name, summary])))
  return {
    postgres, tables: count, rows, links, orphans, digest, details,
    rejected: ['missingTable', 'tableOrder', 'resealedMissingRow', 'format', 'unknownMigration', 'sqlDigest'],
    orphanRollback: true, retryApplied: retry.applied,
  }
}

// Read only the current synthetic pair. Reopen for each observation so a
// successful HTTP response alone cannot stand in for a committed transaction.
function inspect(directory) {
  const db = new DatabaseSync(join(directory, files.main), { readOnly: true })
  try {
    db.prepare('ATTACH DATABASE ? AS ops').run(join(directory, files.ops))
    db.exec('PRAGMA query_only=ON')
    const one = sql => db.prepare(sql).get()
    for (const schema of ['main', 'ops']) {
      assert.equal(one('PRAGMA ' + schema + '.integrity_check').integrity_check, 'ok')
      assert.equal(one('PRAGMA ' + schema + '.foreign_key_check'), undefined)
    }
    return { ...one(`SELECT
      (SELECT count(*) FROM main.accounts WHERE id='retiring') AS account,
      (SELECT count(*) FROM ops.people WHERE id='retiring' AND disabled=1) AS disabled,
      (SELECT count(*) FROM ops.deletion_secrets WHERE owner='retiring') AS secret,
      (SELECT count(*) FROM ops.deletion_requests WHERE owner='retiring') AS pending,
      (SELECT revision FROM ops.settings WHERE id=1) AS revision,
      (SELECT count(*) FROM main.sessions) AS sessions,
      (SELECT count(*) FROM ops.inbox WHERE opened IS NOT NULL) AS opened,
      (SELECT count(*) FROM ops.pageviews) + (SELECT count(*) FROM ops.engagement)
        + (SELECT count(*) FROM ops.creator_activity) AS retained`) }
  } finally {
    db.close()
  }
}

function restore(directory, source, batch, interrupt) {
  source.restore(directory)
  verifiedRestore(source, batch, directory)
  const before = inspect(directory)
  assert.deepEqual(before, {
    account: 1, disabled: 1, secret: 1, pending: 1, revision: before.revision, sessions: 0, opened: 0, retained: 3,
  })
  // Set a due job *after* verifying the clean restore. A zero deadline keeps
  // scheduleSweep() idle while still qualifying for the policy read's sweep().
  const db = new DatabaseSync(join(directory, files.ops))
  try {
    assert.equal(db.prepare("UPDATE deletion_requests SET due=0 WHERE owner='retiring'").run().changes, 1)
    if (interrupt) db.exec(`CREATE TRIGGER interrupt AFTER DELETE ON deletion_requests
      BEGIN SELECT RAISE(ABORT,'stop'); END`)
  } finally {
    db.close()
  }
  return before
}

async function call(origin, path, status, cookie, body, id) {
  const response = await fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { origin, connection: 'close', 'content-type': 'application/json',
      ...(cookie && { cookie }), ...(id && { 'X-Swan-Account': id }) },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match(response.headers.get('content-type'), /^application\/json/)
  return { data, session: response.headers.get('set-cookie')?.split(';')[0] }
}

async function recover(root, source, batch) {
  stage = 'interrupted restore'
  const failed = join(root, 'interrupted')
  const start = performance.now()
  const pristine = restore(failed, source, batch, true)
  const initial = { ...pristine, retained: 0 }
  await serve(failed, async origin => {
    assert.deepEqual(inspect(failed), initial)
    const { data } = await call(origin, 'policy', 500)
    assert.deepEqual(Object.keys(data), ['error'])
    assert(!data.error.includes('stop'))
  })
  assert.deepEqual(inspect(failed), initial)
  assert.throws(() => source.restore(failed), /目标已占用/)
  const failedMs = elapsed(start)

  stage = 'fresh restore'
  const directory = join(root, 'recovered')
  const restarted = performance.now()
  assert.deepEqual(restore(directory, source, batch, false), pristine)
  const restoreMs = elapsed(restarted)
  const after = { ...initial, account: 0, disabled: 0, secret: 0, pending: 0, revision: initial.revision + 1 }
  await serve(directory, async origin => {
    stage = 'read-triggered cleanup'
    assert.deepEqual(inspect(directory), initial)
    for (let i = 0; i < 2; i++) {
      const { data } = await call(origin, 'policy', 200)
      assert(data.version && data.email === false)
      assert.deepEqual(inspect(directory), after)
    }

    stage = 'relogin and authorization'
    assert.equal((await call(origin, 'me', 200, source.cookie)).data.user, null)
    await call(origin, 'boards', 401, source.cookie)
    const { session } = await call(origin, 'login', 200, null, source.login)
    assert(session && session !== source.cookie)
    const id = source.user.id
    assert.equal((await call(origin, 'me', 200, session)).data.user.id, id)
    await call(origin, 'admin/roles', 403, session)

    stage = 'private boards and notifications'
    const { boards } = (await call(origin, 'boards', 200, session)).data
    assert.deepEqual(boards.map(b => [b.id, b.visibility, b.sections, b.counts.items]).sort(),
      [['Board', 'private', 1, 1], ['board', 'private', 0, 0]])
    const inbox = (await call(origin, 'inbox', 200, session)).data
    assert.equal(inbox.items.length, 1)
    assert.equal(inbox.unread, 1)
    const mark = () => call(origin, 'inbox', 200, session, { action: 'read', id: inbox.items[0].id }, id)
    const read = (await mark()).data
    assert(read.unread === 0 && read.items[0].opened > 0)
    assert.deepEqual((await mark()).data, read)
    await call(origin, 'logout', 200, session, {}, id)
    await call(origin, 'inbox', 401, session)
  })
  stage = 'reopen'
  assert.deepEqual(inspect(directory), { ...after, opened: 1 })
  assert.deepEqual(inspect(failed), initial)
  return {
    failedMs, restoreMs, recoveryMs: elapsed(restarted), freshDirectories: 2,
    interruptedPolicy: 500, rollback: true, startupRetentionRows: pristine.retained - initial.retained,
    policySweepsCommitted: after.revision - initial.revision, oldSession: 401, relogin: true,
    adminDenied: 403, privateBoards: 2, openedOnce: 1, logout: true,
  }
}

const report = console.error
console.error = () => {}
try {
  const started = performance.now()
  const result = await isolated(async root => {
    const { capture } = await import('./source.mjs')
    const { withPostgres } = await import('./postgres.mjs')
    stage = 'capture'
    const source = await capture(root)
    stage = 'freeze'
    return frozen(root, async () => {
      const batch = readBatch(source)
      const trusted = baseline(source.inventory, batch)
      const importStart = performance.now()
      stage = 'cluster'
      const verification = await withPostgres(root, db => trial(db, source, trusted))
      const importMs = elapsed(importStart)
      const recovery = await recover(root, source, batch)
      stage = 'staging recheck'
      assert.deepEqual(baseline(source.inventory, readBatch(source)), trusted)
      stage = 'cleanup'
      return {
        format: trusted.format, migration: trusted.migration, schema: trusted.schema,
        importMs, verification, recovery,
      }
    })
  })
  console.log(JSON.stringify({ ok: true, ...result, totalMs: elapsed(started) }))
} catch {
  report(JSON.stringify({ ok: false, stage }))
  process.exitCode = 1
} finally {
  console.error = report
}
