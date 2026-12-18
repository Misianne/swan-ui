import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { dateRecords, editDesk, readDesk } from '../../../prototype/src/desk.mjs'
import { projectBoards } from '../../../prototype/src/project-boards.mjs'
import { migration } from './001.mjs'
import { buildDeskRunner } from './desk-runner.mjs'
import { isolated, quote, sha256 } from './inventory.mjs'
import { withPostgres } from './postgres.mjs'

let stage = 'isolation'

async function seed(db, { A, B }) {
  await db.query(migration)
  const state = {
    saved: ['gone', 'kept'], recent: ['gone', 'kept'], resources: ['base'], preferences: { compact: true },
    extension: { untouched: 3 }, _desk: {
      savedAt: { gone: 10 }, recentAt: { gone: 20 }, paused: false, future: [1],
      folders: [{ id: 'folder', name: 'Folder', items: ['gone', 'kept'], color: 'blue' }],
    },
  }
  for (const member of [A, B]) {
    const { ID, Digest, Board } = member
    const item = member === A ? 'kept' : 'other'
    const name = member === A ? 'DeskA' : 'DeskB'
    await db.query('INSERT INTO main.accounts VALUES ($1,$2,$3,$4,$5,$6)',
      [ID, name.toLowerCase(), name, randomBytes(16), randomBytes(64), member === A ? state : { saved: ['other'], recent: [] }])
    await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [Digest, Date.now() + 600_000, ID])
    await db.query('INSERT INTO ops.people(id) VALUES ($1)', [ID])
    await db.query(`INSERT INTO ops.project_boards VALUES ($1,$2,'initial','outline','private',NULL,'mint',$3,1,1,1)`, [Board, ID, item])
    await db.query(`INSERT INTO ops.project_board_sections VALUES ($1,$2,'section','private note',0,1,1)`, [item, Board])
    await db.query(`INSERT INTO ops.project_board_items VALUES ($1,$2,$2,'private note',0,1,1)`, [Board, item])
  }
}

async function evidence(db) {
  const rows = async sql => (await db.query(sql)).rows
  return {
    accounts: await rows('SELECT * FROM main.accounts ORDER BY id'),
    sessions: await rows('SELECT * FROM main.sessions ORDER BY digest'),
    people: await rows('SELECT * FROM ops.people ORDER BY id'),
    boards: await rows('SELECT * FROM ops.project_boards ORDER BY id'),
    sections: await rows('SELECT * FROM ops.project_board_sections ORDER BY id'),
    items: await rows('SELECT * FROM ops.project_board_items ORDER BY board,item'),
    audit: await rows('SELECT * FROM ops.audit ORDER BY id'),
  }
}

// Preserve future metadata that the current Node projection does not expose.
function expectedDesk(state, raw, started, clearing) {
  const edit = (s, action, id, ms) => editDesk(s, { action, id, paused: true }, { valid: () => true }, assert, ms)
  let next
  if (clearing) {
    next = edit(edit(state, 'clear'), 'pause')
  } else {
    const saved = raw._desk.savedAt.new, visited = raw._desk.recentAt.new
    assert(saved >= started && visited >= saved && visited <= Date.now())
    const prior = edit(state, 'save', 'new', saved)
    next = dateRecords(prior, { ...prior, recent: ['new', ...prior.recent] }, { visit: 'new' }, visited)
    next = edit(edit(next, 'unsave', 'gone'), 'forget', 'gone')
  }
  next._desk.future = state._desk.future
  return next
}

// Check only the committed desk and board projection with the original
// Node readers. No sessions or credentials go into the in-memory database.
function nodeReadback(snapshot, { A, B }, token, shared) {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec("ATTACH DATABASE ':memory:' AS ops; CREATE TABLE main.accounts(id TEXT PRIMARY KEY,state TEXT NOT NULL)")
    const get = (sql, ...args) => db.prepare(sql).get(...args)
    const boards = projectBoards({
      db, get, rows: (sql, ...args) => db.prepare(sql).all(...args),
      check: (ok, message, status) => { if (!ok) throw Object.assign(Error('board read rejected'), { status }) },
      active: id => !!get('SELECT 1 FROM main.accounts WHERE id=?', id),
    })
    for (const { id, state } of snapshot.accounts) {
      db.prepare('INSERT INTO main.accounts VALUES (?,?)').run(id, JSON.stringify(state))
    }
    for (const [table, rows] of [['project_boards', snapshot.boards], ['project_board_sections', snapshot.sections],
      ['project_board_items', snapshot.items]]) {
      const keys = Object.keys(rows[0])
      const put = db.prepare('INSERT INTO ops.' + quote(table) + '(' + keys.map(quote).join(',') +
        ') VALUES (' + keys.map(() => '?').join(',') + ')')
      for (const row of rows) put.run(...keys.map(key => row[key]))
    }
    const state = JSON.parse(get('SELECT state FROM main.accounts WHERE id=?', A.ID).state)
    const desk = readDesk(state, { lookup: () => new Map() }, [])
    assert.deepEqual(desk.saved, ['new', 'kept'])
    assert.deepEqual(desk.recent, [])
    assert.deepEqual(desk.folders[0].items, ['kept'])
    assert(desk.paused && desk.savedAt.new > 0 && Object.keys(desk.savedAt).length === 1)
    const detail = boards.handle({ id: A.ID }, null, { board: A.Board })
    assert.equal(detail.revision, shared ? 3 : 6)
    assert.equal(detail.coverRef, 'kept')
    assert.equal(detail.items[0].sectionId, detail.sections[0].id)
    assert.equal(detail.visibility, shared ? 'public' : 'private')
    assert.equal(detail.sharePath, shared ? '/dashboard?board=' + token : '')
    assert.throws(() => boards.handle({ id: B.ID }, null, { board: A.Board }), { status: 404 })
    if (shared) assert.equal(boards.publicView(token).title, detail.title)
    else assert.throws(() => boards.publicView(token), { status: 404 })
  } finally { db.close() }
}

async function interrupt(db, { A, run }) {
  const before = await evidence(db)
  await db.query('BEGIN')
  let pending
  try {
    await db.query('LOCK TABLE ops.audit IN SHARE MODE')
    pending = run('interrupted')
    pending.catch(() => {})
    let waiting = false
    for (let i = 0; i < 160 && !waiting; i++) {
      await db.query('SELECT pg_stat_clear_snapshot()')
      waiting = (await db.query(`SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING(pid)
        WHERE a.usename=$1 AND l.relation='ops.audit'::regclass AND NOT l.granted`, [A.User])).rowCount > 0
      if (!waiting) await delay(20)
    }
    assert(waiting)
    assert.equal((await db.query('DELETE FROM main.sessions WHERE digest=$1', [A.Digest])).rowCount, 1)
    await db.query('COMMIT')
  } catch (error) {
    await db.query('ROLLBACK')
    await pending?.catch(() => {})
    throw error
  }
  await pending
  before.sessions = before.sessions.filter(row => row.digest !== A.Digest)
  assert.deepEqual(await evidence(db), before)
}

async function rehearse(db, trial) {
  const { A, run, grant } = trial
  stage = 'migration'
  await seed(db, trial)
  stage = 'privileges'
  await grant(db)
  const account = snapshot => snapshot.accounts.find(row => row.id === A.ID)
  const board = snapshot => snapshot.boards.find(row => row.id === A.Board)
  async function unchanged(scenario, token) {
    stage = scenario
    const before = await evidence(db)
    await run(scenario, token)
    assert.deepEqual(await evidence(db), before)
  }
  async function desk(scenario) {
    stage = scenario
    const before = await evidence(db), started = Date.now()
    await run(scenario)
    const after = await evidence(db)
    account(before).state = expectedDesk(account(before).state, account(after).state, started, scenario === 'clear')
    assert.deepEqual(after, before)
  }
  async function change(scenario, actions, token) {
    stage = scenario
    const before = await evidence(db), started = Date.now()
    await run(scenario, token)
    const after = await evidence(db), current = board(after), previous = board(before)
    const added = after.audit.slice(before.audit.length)
    assert.deepEqual(added.map(row => row.action), actions)
    for (const row of added) {
      assert(row.actorId === A.ID && row.actor === 'DeskA' && row.target === A.Board && row.detail === '')
      assert(Number(row.time) >= started && Number(row.time) <= Date.now())
    }
    before.audit.push(...added)
    previous.updated = added.at(-1).time
    previous.revision = String(Number(previous.revision) + actions.length)
    if (scenario === 'race') {
      assert(['first', 'second'].includes(current.title))
      previous.title = current.title
    }
    if (scenario === 'share') {
      assert.match(current.share_token, /^[a-f0-9]{48}$/)
      previous.visibility = 'public'
      previous.share_token = current.share_token
    }
    if (scenario === 'unshare') {
      previous.visibility = 'private'
      previous.share_token = null
    }
    assert.deepEqual(after, before)
    return current.share_token
  }
  await unchanged('denied')
  await desk('desk')
  await db.query('UPDATE main.sessions SET expires=1 WHERE digest=$1', [A.Digest])
  await unchanged('expired')
  const renew = async () => {
    A.Digest = sha256(randomBytes(32))
    await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [A.Digest, Date.now() + 600_000, A.ID])
  }
  await renew()
  await unchanged('refresh')
  stage = 'peer'
  const prior = await evidence(db), started = Date.now()
  await run('peer')
  const current = await evidence(db)
  const peer = image => image.accounts.find(row => row.id === trial.B.ID)
  const saved = peer(current).state._desk.savedAt.new
  assert(saved >= started && saved <= Date.now())
  peer(prior).state = editDesk(peer(prior).state, { action: 'save', id: 'new' }, { valid: () => true }, assert, saved)
  assert.deepEqual(current, prior)
  await desk('clear')
  await db.query("UPDATE ops.project_board_items SET section_id='other' WHERE board=$1", [A.Board])
  await unchanged('badReference')
  await db.query("UPDATE ops.project_board_items SET section_id='kept' WHERE board=$1", [A.Board])

  // This failure is deferred to COMMIT, after the board and audit both changed.
  await db.query(`CREATE TABLE public.desk_gate (id text PRIMARY KEY);
    ALTER TABLE ops.audit ADD CONSTRAINT desk_commit FOREIGN KEY (target)
    REFERENCES public.desk_gate(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
  await unchanged('rollback')
  assert.equal((await db.query('SELECT is_called FROM ops.audit_id_seq')).rows[0].is_called, true)
  await db.query('ALTER TABLE ops.audit DROP CONSTRAINT desk_commit')
  await change('race', ['board.save'])

  // A non-transactional counter injects exactly one real SQLSTATE 40001.
  await db.query(`CREATE SEQUENCE public.desk_attempt;
    CREATE FUNCTION public.trial_retry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog AS $$
      BEGIN
        IF nextval('public.desk_attempt')=1 THEN RAISE EXCEPTION SQLSTATE '40001'; END IF;
        RETURN NEW;
      END; $$;
    REVOKE EXECUTE ON FUNCTION public.trial_retry() FROM PUBLIC;
    CREATE TRIGGER trial_retry BEFORE INSERT ON ops.audit FOR EACH ROW EXECUTE FUNCTION public.trial_retry()`)
  const token = await change('share', ['board.share'])
  assert.equal((await db.query('SELECT last_value FROM public.desk_attempt')).rows[0].last_value, '2')
  await db.query('DROP TRIGGER trial_retry ON ops.audit')
  stage = 'node shared'
  nodeReadback(await evidence(db), trial, token, true)
  await db.query('UPDATE ops.people SET disabled=1 WHERE id=$1', [A.ID])
  await unchanged('inactive', token)
  await db.query('UPDATE ops.people SET disabled=0 WHERE id=$1', [A.ID])
  stage = 'revocation at audit'
  await interrupt(db, trial)
  await unchanged('expired')
  await renew()
  await change('unshare', ['board.unshare', 'board.share', 'board.unshare'], token)
  stage = 'node private'
  nodeReadback(await evidence(db), trial, token, false)

  // Even an orphaned public row left by a simulated account erasure must
  // disappear from the guest projection. Use a separate, fresh bearer.
  stage = 'orphan'
  const orphan = randomBytes(24).toString('hex')
  await db.query("UPDATE ops.project_boards SET visibility='public',share_token=$1 WHERE id=$2", [orphan, A.Board])
  await db.query('DELETE FROM main.accounts WHERE id=$1', [A.ID])
  await unchanged('inactive', orphan)
  return { ok: true, members: 2, refresh: true, sessionSwitch: true, unsave: true, forget: true,
    concurrentWinners: 1, auditRollback: true, sessionRollback: true, retryAttempts: 2,
    shareRevoked: true, rotated: true, inactiveHidden: true, orphanHidden: true, sqliteReadback: true }
}

const report = console.error
console.error = () => {}
try {
  const result = await isolated(async root => {
    stage = 'build'
    const trial = buildDeskRunner(root)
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
