import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { host, port, sha256 } from './inventory.mjs'

const hex = n => randomBytes(n).toString('hex')
const login = () => ({ User: 'desk_' + hex(12), Secret: hex(32) })
const member = () => ({ ...login(), ID: randomUUID(), Digest: sha256(randomBytes(32)), Board: hex(10) })

// All SQL interpolation below comes from this module's random fixture.
// The test binary gets no database address, connection environment or files.
export function buildDeskRunner(root) {
  const exe = join(root, process.platform === 'win32' ? 'desk.test.exe' : 'desk.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keep.test(name)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/deskwrite'], {
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
    cwd: fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url)),
    windowsHide: true, stdio: 'ignore', timeout: 120_000,
  })
  const A = member(), B = member(), Guest = login()
  const run = (Scenario, Token = '') => new Promise((resolve, reject) => {
    const fail = () => reject(Error('desk exercise failed'))
    const child = execFile(exe, ['-test.run=^TestDeskHandoff$', '-test.timeout=25s'], {
      cwd: root, env: { SWAN_DESK_EXERCISE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
      windowsHide: true, encoding: 'utf8', maxBuffer: 4096, timeout: 27_000,
    }, (error, output, stderr) => {
      if (!error && !stderr && /^DESK_OK\r?\nPASS\r?\n$/.test(output)) return resolve()
      const line = /handoff_test\.go:(\d{1,4}):/.exec(output)
      if (line) return reject(Object.assign(Error('desk exercise failed'), { testLine: Number(line[1]) }))
      fail()
    })
    child.stdin.on('error', fail)
    child.stdin.end(JSON.stringify({ A, B, Guest, Scenario, Token }))
  })
  return { A, B, run, grant: db => restrict(db, [A, B], Guest) }
}

async function restrict(db, members, guest) {
  await db.query(`
    REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
    ALTER TABLE main.accounts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE main.sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.people ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.project_boards ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.project_board_items ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.project_board_sections ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ops.audit ENABLE ROW LEVEL SECURITY;`)
  for (const { User: user, Secret: secret } of [...members, guest]) {
    assert.match(user, /^desk_[a-f0-9]{24}$/)
    assert.match(secret, /^[a-f0-9]{64}$/)
    await db.query(`CREATE ROLE ${user} LOGIN PASSWORD '${secret}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
      GRANT USAGE ON SCHEMA main,ops TO ${user};
      GRANT SELECT(id) ON main.accounts TO ${user};
      GRANT SELECT(id,disabled) ON ops.people TO ${user};
      GRANT SELECT(owner,title,description,theme,visibility,share_token,updated) ON ops.project_boards TO ${user}`)
  }
  for (const { User: u, ID: id, Board: board } of members) {
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    assert.match(board, /^[a-f0-9]{20}$/)
    const mine = `board IN (SELECT id FROM ops.project_boards WHERE owner='${id}')`
    await db.query(`
      GRANT SELECT(name,state),UPDATE(state) ON main.accounts TO ${u};
      GRANT SELECT(digest,account,expires) ON main.sessions TO ${u};
      GRANT SELECT(id,revision,cover_ref), UPDATE(title,cover_ref,visibility,share_token,revision,updated)
        ON ops.project_boards TO ${u};
      GRANT SELECT(board,item,section_id) ON ops.project_board_items TO ${u};
      GRANT SELECT(id,board) ON ops.project_board_sections TO ${u};
      GRANT INSERT("actorId",actor,action,target,detail,time) ON ops.audit TO ${u};
      CREATE POLICY ${u} ON main.accounts TO ${u} USING (id='${id}') WITH CHECK (id='${id}' AND json_typeof(state)='object');
      CREATE POLICY ${u} ON main.sessions FOR SELECT TO ${u} USING (account='${id}');
      CREATE POLICY ${u} ON ops.people FOR SELECT TO ${u} USING (id='${id}');
      CREATE POLICY ${u} ON ops.project_boards TO ${u} USING (owner='${id}')
        WITH CHECK (owner='${id}' AND ((visibility='private' AND share_token IS NULL)
          OR (visibility='public' AND share_token ~ '^[a-f0-9]{48}$')));
      CREATE POLICY ${u} ON ops.project_board_items FOR SELECT TO ${u} USING (${mine});
      CREATE POLICY ${u} ON ops.project_board_sections FOR SELECT TO ${u} USING (${mine});
      CREATE POLICY ${u} ON ops.audit FOR INSERT TO ${u} WITH CHECK (
        "actorId"='${id}' AND actor=(SELECT name FROM main.accounts WHERE id='${id}') AND detail=''
        AND action IN ('board.save','board.share','board.unshare') AND target='${board}');`)
  }
  const g = guest.User
  await db.query(`
    CREATE POLICY shared ON ops.project_boards FOR SELECT TO ${g}
      USING (visibility='public' AND share_token=current_setting('swan.desk_token',true));
    CREATE POLICY shared ON main.accounts FOR SELECT TO ${g}
      USING (id IN (SELECT owner FROM ops.project_boards));
    CREATE POLICY shared ON ops.people FOR SELECT TO ${g}
      USING (id IN (SELECT owner FROM ops.project_boards));`)
  for (const role of [...members, guest]) await verify(role)
}

async function verify({ User: user, Secret: password, ID: id, Board: board }) {
  const db = new Client({ host, port, user, password, database: 'postgres', ssl: false, connectionTimeoutMillis: 4000 })
  try {
    await db.connect()
    await db.query('BEGIN')
    const forbidden = [
      'CREATE TEMP TABLE forbidden(id int)', 'CREATE TABLE public.forbidden(id int)',
      'SELECT login FROM main.accounts', 'SELECT password_hash FROM main.accounts',
      'UPDATE main.accounts SET name=name WHERE false', 'DELETE FROM main.accounts WHERE false',
      'UPDATE main.sessions SET expires=0 WHERE false', 'DELETE FROM main.sessions WHERE false',
      'UPDATE ops.people SET disabled=1 WHERE false', 'SELECT code FROM ops.works',
      'SELECT note FROM ops.project_board_items', 'SELECT note FROM ops.project_board_sections',
      'UPDATE ops.project_boards SET owner=owner WHERE false', 'DELETE FROM ops.project_boards WHERE false',
      'SELECT action FROM ops.audit', 'DELETE FROM ops.audit WHERE false', 'SELECT text FROM ops.inbox',
    ]
    if (id) {
      assert.deepEqual((await db.query('SELECT id FROM main.accounts')).rows, [{ id }])
      assert.deepEqual((await db.query('SELECT id FROM ops.project_boards')).rows, [{ id: board }])
      assert.equal((await db.query('UPDATE main.accounts SET state=state WHERE id<>$1', [id])).rowCount, 0)
      assert.equal((await db.query('UPDATE ops.project_boards SET title=title WHERE owner<>$1', [id])).rowCount, 0)
      forbidden.push(`INSERT INTO ops.audit("actorId",actor,action,target,detail,time) VALUES ('x','x','board.save','x','',1)`)
    } else {
      assert.equal((await db.query('SELECT share_token FROM ops.project_boards')).rowCount, 0)
      forbidden.push('SELECT state FROM main.accounts', 'SELECT digest FROM main.sessions',
        'SELECT id FROM ops.project_boards', 'UPDATE ops.project_boards SET title=title WHERE false')
    }
    for (const sql of forbidden) {
      await db.query('SAVEPOINT denied')
      await assert.rejects(db.query(sql), { code: '42501' })
      await db.query('ROLLBACK TO SAVEPOINT denied')
    }
    await db.query('ROLLBACK')
  } finally { await db.end() }
}
