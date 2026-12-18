import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isolated, sha256 } from './inventory.mjs'
import { withPostgres } from './postgres.mjs'
import { fields, project, readback, seed, snapshot } from './studio-baseline.mjs'
import { buildStudioRunner } from './studio-runner.mjs'

let stage = 'isolation'

// Change a prerequisite after the writer has edited its draft and history
// but before the audit row. Only the competing transaction may survive.
async function interrupt(db, { A, B, run }, scenario) {
  stage = scenario
  const expected = await snapshot(db)
  await db.query('BEGIN')
  let pending
  try {
    await db.query('LOCK TABLE ops.audit IN SHARE MODE')
    pending = run(scenario)
    pending.catch(() => {})
    let waiting = false
    for (let i = 0; i < 160 && !waiting; i++) {
      await db.query('SELECT pg_stat_clear_snapshot()')
      waiting = (await db.query(`SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING(pid)
        WHERE a.usename=$1 AND l.relation='ops.audit'::regclass AND NOT l.granted`, [A.User])).rowCount > 0
      if (!waiting) await delay(20)
    }
    assert(waiting)
    if (scenario === 'revoked') {
      assert.equal((await db.query('DELETE FROM main.sessions WHERE digest=$1', [A.Digest])).rowCount, 1)
      expected.sessions = expected.sessions.filter(row => row.digest !== A.Digest)
    } else {
      assert.equal((await db.query('UPDATE ops.editions SET published=203 WHERE id=$1', [B.Work])).rowCount, 1)
      expected.editions.find(row => row.id === B.Work).published = '203'
    }
    await db.query('COMMIT')
  } catch (error) {
    await db.query('ROLLBACK')
    await pending?.catch(() => {})
    throw error
  }
  await pending
  assert.deepEqual(await snapshot(db), expected)
}

async function rehearse(db, trial) {
  const { A, B, run, grant } = trial
  const own = state => state.works.find(row => row.id === A.Work)
  stage = 'migration'
  await seed(db, trial)
  stage = 'privileges'
  await grant(db)
  const baseline = await snapshot(db)
  const approved = project('Approved A')
  const unchanged = async scenario => {
    stage = scenario
    const before = await snapshot(db)
    await run(scenario)
    assert.deepEqual(await snapshot(db), before)
  }
  const change = async (scenario, version, expectedCode, expectedSummary) => {
    stage = scenario
    const before = await snapshot(db), started = Date.now()
    await run(scenario)
    const after = await snapshot(db)
    const draft = own(after), prev = own(before)
    assert.deepEqual(after.editions, baseline.editions)
    assert.deepEqual(after.art, baseline.art)
    assert(Number(draft.updated) >= started && Number(draft.updated) <= Date.now())
    if (scenario === 'race') {
      assert([project('Blue'), project('Green')].includes(draft.code))
      expectedCode = draft.code
    }
    if (scenario === 'prune') {
      assert.equal(after.history.length, 10)
      for (const [i, item] of after.history.entries()) {
        assert.equal(item.id, A.Work)
        assert.equal(item.version, String(17 - i))
        assert.equal(item.code, project(String(16 - i)))
        assert.equal(item.format, 'code')
      }
      before.history = after.history
    } else if (expectedCode !== prev.code) {
      before.history.unshift({ id: A.Work, version: prev.version, updated: prev.updated, format: 'code', code: prev.code })
    }
    Object.assign(prev, { status: version === 5 ? 'pending' : 'draft', version: String(version),
      updated: draft.updated, summary: expectedSummary, code: expectedCode })
    if (version === 5 || version === 6) {
      const last = after.audit.at(-1)
      assert(BigInt(last.id) > 0n)
      before.audit.push({ id: last.id, actorId: A.ID, actor: 'Member A', action: version === 5 ? '提交审核' : '撤回审核',
        target: 'Edited', detail: A.Work + (version === 5 ? ' · 已确认发布权 · MIT' : ''), time: draft.updated })
    }
    assert.deepEqual(after, before)
    if (version !== 2) readback(after, trial, version)
  }
  await unchanged('denied')
  await db.query(`INSERT INTO ops.works SELECT 'sw-'||left(md5(n::text),20),owner,creator,'draft',version,updated,
    reason,summary,code,NULL FROM ops.works CROSS JOIN generate_series(1,49) AS n WHERE id=$1`, [A.Work])
  await unchanged('full')
  await db.query("DELETE FROM ops.works WHERE status='draft' AND owner=$1", [A.ID])
  stage = 'create'
  await run('create')
  const added = await snapshot(db)
  const index = added.works.findIndex(w => w.id !== A.Work && w.id !== B.Work)
  assert(index >= 0)
  const [draft] = added.works.splice(index, 1)
  const edited = fields('Edited', 'Maker A', project('New'))
  assert.deepEqual(draft, { id: draft.id, owner: A.ID, creator: own(baseline).creator, status: 'draft', version: '1',
    updated: draft.updated, reason: '', summary: edited, code: project('New'), cover: null })
  assert.deepEqual(added, baseline)
  await change('race', 2, null, edited)
  await change('restore', 4, approved, { ...edited, title: 'Renamed' })
  await unchanged('invalid')

  // The real public edition differs from B's current private draft.
  const parent = baseline.editions.find(e => e.id === B.Work)
  for (const patch of [{ price: 50 }, { license: 'reference' }, { origin: 'find' }, { license: 'invalid' }]) {
    await db.query('UPDATE ops.editions SET summary=$1 WHERE id=$2', [{ ...parent.summary, ...patch }, B.Work])
    await unchanged('private')
  }
  await db.query('UPDATE ops.editions SET summary=$1 WHERE id=$2', [parent.summary, B.Work])
  await db.query('INSERT INTO ops.hidden VALUES ($1)', [B.Work])
  await unchanged('private')
  await db.query('DELETE FROM ops.hidden WHERE id=$1', [B.Work])
  await db.query('UPDATE ops.people SET disabled=1 WHERE id=$1', [B.ID])
  await unchanged('private')
  await db.query('UPDATE ops.people SET disabled=0 WHERE id=$1', [B.ID])
  const initial = own(await snapshot(db)).summary
  await db.query('UPDATE ops.works SET summary=$1 WHERE id=$2', [{ ...initial, price: 50 }, A.Work])
  await unchanged('paid')
  await db.query('UPDATE ops.works SET summary=$1 WHERE id=$2', [initial, A.Work])
  await db.query("INSERT INTO ops.preferences VALUES ('policy',$1)", [{ requireVerified: true }])
  await unchanged('policy')
  await db.query('INSERT INTO ops.emails VALUES ($1,$2,$3)', [A.ID, 'studio@example.invalid', Date.now()])

  await db.query(`INSERT INTO ops.audit("actorId",actor,action,target,detail,time)
    SELECT $1,'Member A','提交审核','Quota','',$2 FROM generate_series(1,18)`, [A.ID, Date.now()])
  await unchanged('limit')
  await db.query("DELETE FROM ops.audit WHERE target='Quota'")
  await db.query(`INSERT INTO ops.works SELECT 'sw-'||left(md5(n::text),20),owner,creator,'pending',version,updated,
    reason,summary,code,cover FROM ops.works CROSS JOIN generate_series(1,6) AS n WHERE id=$1`, [A.Work])
  await unchanged('limit')
  await db.query("DELETE FROM ops.works WHERE status='pending'")

  await db.query(`CREATE TABLE public.studio_gate(id text PRIMARY KEY);
    ALTER TABLE ops.audit ADD CONSTRAINT studio_commit FOREIGN KEY (target)
    REFERENCES public.studio_gate(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
  await unchanged('rollback')
  await db.query('ALTER TABLE ops.audit DROP CONSTRAINT studio_commit')
  await interrupt(db, trial, 'parent')
  await db.query('UPDATE ops.editions SET published=202 WHERE id=$1', [B.Work])
  await interrupt(db, trial, 'revoked')
  await unchanged('inactive')
  A.Digest = sha256(randomBytes(32))
  await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [A.Digest, 1, A.ID])
  await unchanged('inactive')
  await db.query('UPDATE main.sessions SET expires=$1 WHERE digest=$2', [Date.now() + 600_000, A.Digest])
  await db.query('UPDATE ops.people SET disabled=1 WHERE id=$1', [A.ID])
  await unchanged('disabled')
  await db.query('UPDATE ops.people SET disabled=0 WHERE id=$1', [A.ID])

  await db.query(`CREATE SEQUENCE public.studio_attempt;
    CREATE FUNCTION public.studio_retry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog AS $$
      BEGIN
        IF nextval('public.studio_attempt')=1 THEN RAISE EXCEPTION SQLSTATE '40001'; END IF;
        RETURN NEW;
      END; $$;
    REVOKE EXECUTE ON FUNCTION public.studio_retry() FROM PUBLIC;
    CREATE TRIGGER studio_retry BEFORE INSERT ON ops.audit FOR EACH ROW EXECUTE FUNCTION public.studio_retry()`)
  const remix = { ...fields('Edited', 'Maker A', project('Pending'), {
    origin: 'remix', author: 'Maker B', changes: 'Updated badge', source: '/community?item=' + B.Work,
  }), originalLicense: 'MIT', originalEdition: 202 }
  await change('submit', 5, project('Pending'), remix)
  assert.equal((await db.query('SELECT last_value FROM public.studio_attempt')).rows[0].last_value, '2')
  await db.query('DROP TRIGGER studio_retry ON ops.audit')
  await db.query(`ALTER TABLE ops.audit ADD CONSTRAINT studio_withdraw FOREIGN KEY (target)
    REFERENCES public.studio_gate(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
  await unchanged('withdrawRollback')
  await db.query('ALTER TABLE ops.audit DROP CONSTRAINT studio_withdraw')
  await change('withdraw', 6, project('Pending'), remix)
  await change('prune', 18, project('17'), edited)
  return { ok: true, members: 2, nestedFiles: 3, concurrentWinners: 1, restored: true, history: 10, parentPinned: true,
    pendingIsolated: true, withdrawn: true, editionUnchanged: true, restrictedCodeDenied: true, auditRollback: true,
    withdrawRollback: true, disabledHidden: true, quotaChecks: 3, changedParentRollback: true, sessionRollback: true,
    retryAttempts: 2, sqliteReadbacks: 4 }
}

const report = console.error
console.error = () => {}
try {
  const result = await isolated(async root => {
    stage = 'build'
    const trial = buildStudioRunner(root)
    stage = 'postgres'
    const summary = await withPostgres(root, db => rehearse(db, trial))
    stage = 'cleanup'
    return summary
  })
  console.log(JSON.stringify(result))
} catch (error) {
  report(JSON.stringify({ stage, testLine: error.testLine }))
  process.exitCode = 1
} finally { console.error = report }
