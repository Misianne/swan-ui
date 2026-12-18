import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { host, port, sha256 } from './inventory.mjs'

const hex = n => randomBytes(n).toString('hex')
const login = () => ({ User: 'studio_' + hex(12), Secret: hex(32) })
const member = () => ({ ...login(), ID: randomUUID(), Digest: sha256(randomBytes(32)), Work: 'sw-' + hex(10) })

export function buildStudioRunner(root) {
  const exe = join(root, process.platform === 'win32' ? 'studio.test.exe' : 'studio.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keep.test(name)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/studiowrite'], {
    cwd: fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url)),
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
    windowsHide: true, stdio: 'ignore', timeout: 120_000,
  })
  const A = member(), B = member(), Guest = login()
  const run = Scenario => new Promise((resolve, reject) => {
    const fail = () => reject(Error('studio exercise failed'))
    const child = execFile(exe, ['-test.run=^TestStudioHandoff$', '-test.timeout=25s'], {
      cwd: root, env: { SWAN_STUDIO_EXERCISE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
      windowsHide: true, encoding: 'utf8', maxBuffer: 4096, timeout: 27_000,
    }, (error, output, stderr) => {
      if (!error && !stderr && /^STUDIO_OK\r?\nPASS\r?\n$/.test(output)) return resolve()
      const line = /handoff_test\.go:(\d{1,4}):/.exec(output)
      if (line) return reject(Object.assign(Error('studio exercise failed'), { testLine: Number(line[1]) }))
      fail()
    })
    child.stdin.on('error', fail)
    child.stdin.end(JSON.stringify({ A, B, Guest, Scenario }))
  })
  return { A, B, run, grant: db => provision(db, [A, B], Guest) }
}

// A writer needs approved attribution, never another member's code.
// Neither the writer nor guest can query the underlying editions table.
async function provision(db, members, guest) {
  await db.query(`
    REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
    CREATE VIEW ops.studio_submission_policy WITH (security_barrier=true) AS
      SELECT EXISTS(SELECT FROM ops.preferences WHERE name='policy'
        AND (settings->'requireVerified')::text IS DISTINCT FROM 'false') AS require_verified;
    CREATE VIEW ops.studio_public_code WITH (security_barrier=true) AS
      SELECT e.id,e.published,e.summary->>'credit' AS credit,e.summary->>'license' AS license,
        coalesce((e.summary->'ai')::text='true',false) AS ai,e.code
      FROM ops.editions e JOIN ops.works w ON w.id=e.id JOIN main.accounts a ON a.id=w.owner
      LEFT JOIN ops.people p ON p.id=w.owner
      WHERE coalesce(p.disabled,0)=0 AND NOT EXISTS(SELECT FROM ops.deletion_requests d WHERE d.owner=w.owner)
        AND NOT EXISTS(SELECT FROM ops.hidden h WHERE h.id=e.id)
        AND e.published BETWEEN 1 AND 9007199254740991 AND e.code<>'' AND e.cover IS NOT NULL
        AND e.summary->>'format'='code' AND e.summary->>'origin' IN ('original','remix')
        AND e.summary->>'credit'<>'' AND e.summary->>'license' IN ('MIT','Apache-2.0','CC BY 4.0','CC0')
        AND (e.summary->'price' IS NULL OR (e.summary->'price')::text='0');
    CREATE VIEW ops.studio_origins WITH (security_barrier=true) AS
      SELECT id,published,credit,license FROM ops.studio_public_code;`)
  for (const table of ['main.accounts', 'main.sessions', 'ops.people', 'ops.deletion_requests', 'ops.profiles', 'ops.emails',
    'ops.works', 'ops.studio_history', 'ops.studio_art', 'ops.audit']) {
    await db.query('ALTER TABLE ' + table + ' ENABLE ROW LEVEL SECURITY')
  }
  for (const { User: u, Secret: secret, ID: id } of [...members, guest]) {
    assert.match(u, /^studio_[a-f0-9]{24}$/)
    assert.match(secret, /^[a-f0-9]{64}$/)
    await db.query(`CREATE ROLE ${u} LOGIN PASSWORD '${secret}' NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
      GRANT USAGE ON SCHEMA main,ops TO ${u}`)
    if (!id) {
      await db.query(`GRANT SELECT(id,published,ai,code) ON ops.studio_public_code TO ${u}`)
      continue
    }
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    await db.query(`
      GRANT SELECT(id,name,xmin) ON main.accounts TO ${u};
      GRANT SELECT(account,digest,expires,xmin) ON main.sessions TO ${u};
      GRANT SELECT(id,disabled,xmin) ON ops.people TO ${u};
      GRANT SELECT(owner) ON ops.deletion_requests TO ${u};
      GRANT SELECT(owner,handle) ON ops.profiles TO ${u};
      GRANT SELECT(owner,verified) ON ops.emails TO ${u};
      GRANT SELECT ON ops.studio_submission_policy,ops.studio_origins,ops.studio_art TO ${u};
      GRANT SELECT,INSERT(id,owner,creator,status,version,updated,reason,summary,code),
        UPDATE(status,version,updated,reason,summary,code) ON ops.works TO ${u};
      GRANT SELECT,INSERT,DELETE ON ops.studio_history TO ${u};
      GRANT SELECT("actorId",action,time),INSERT("actorId",actor,action,target,detail,time) ON ops.audit TO ${u};
      CREATE POLICY ${u} ON main.accounts FOR SELECT TO ${u} USING (id='${id}');
      CREATE POLICY ${u} ON main.sessions FOR SELECT TO ${u} USING (account='${id}');
      CREATE POLICY ${u} ON ops.people FOR SELECT TO ${u} USING (id='${id}');
      CREATE POLICY ${u} ON ops.deletion_requests FOR SELECT TO ${u} USING (owner='${id}');
      CREATE POLICY ${u} ON ops.profiles FOR SELECT TO ${u} USING (owner='${id}');
      CREATE POLICY ${u} ON ops.emails FOR SELECT TO ${u} USING (owner='${id}');
      CREATE POLICY ${u} ON ops.works TO ${u} USING (owner='${id}') WITH CHECK (
        owner='${id}' AND id ~ '^sw-[0-9a-f]{20}$' AND status IN ('draft','pending')
        AND summary->>'format'='code' AND summary->>'origin' IN ('original','remix')
        AND summary->'price' IS NULL AND (status='draft' OR cover IS NOT NULL));
      CREATE POLICY ${u} ON ops.studio_history TO ${u}
        USING (id IN (SELECT id FROM ops.works WHERE owner='${id}'));
      CREATE POLICY ${u} ON ops.studio_art FOR SELECT TO ${u}
        USING (id IN (SELECT id FROM ops.works WHERE owner='${id}'));
      CREATE POLICY own_${u} ON ops.audit FOR SELECT TO ${u}
        USING ("actorId"='${id}' AND action='提交审核');
      CREATE POLICY ${u} ON ops.audit FOR INSERT TO ${u} WITH CHECK (
        "actorId"='${id}' AND actor=(SELECT name FROM main.accounts WHERE id='${id}')
        AND action IN ('提交审核','撤回审核') AND EXISTS (
          SELECT FROM ops.works WHERE id=left(detail,23) AND owner='${id}'
            AND summary->>'title'=target AND updated=time AND xmin=pg_current_xact_id()::xid));`)
  }
  for (const role of [...members, guest]) await verify(role)
}

async function verify({ User: user, Secret: password, ID: id }) {
  const db = new Client({ host, port, user, password, database: 'postgres', ssl: false, connectionTimeoutMillis: 4000 })
  try {
    await db.connect()
    await db.query('BEGIN')
    const denied = [
      'CREATE TEMP TABLE bad(id int)', 'CREATE TABLE public.bad(id int)', 'SELECT login FROM main.accounts',
      'SELECT password_hash FROM main.accounts', 'UPDATE main.sessions SET expires=0 WHERE false',
      'UPDATE ops.people SET disabled=1 WHERE false', 'SELECT address FROM ops.emails', 'SELECT settings FROM ops.preferences',
      'SELECT code FROM ops.editions', 'UPDATE ops.editions SET code=code WHERE false', 'DELETE FROM ops.editions WHERE false',
      'DELETE FROM ops.works WHERE false', 'UPDATE ops.works SET cover=cover WHERE false', 'SELECT detail FROM ops.audit',
      'DELETE FROM ops.audit WHERE false', 'UPDATE ops.works SET owner=owner WHERE false',
    ]
    if (id) {
      assert.deepEqual((await db.query('SELECT owner FROM ops.works')).rows, [{ owner: id }])
      assert.equal((await db.query('UPDATE ops.works SET code=code WHERE owner<>$1', [id])).rowCount, 0)
      denied.push("UPDATE ops.works SET status='published'", 'SELECT code FROM ops.studio_public_code')
    } else {
      assert.equal((await db.query('SELECT id FROM ops.studio_public_code')).rowCount, 2)
      denied.push('SELECT digest FROM main.sessions', 'SELECT code FROM ops.works', 'SELECT code FROM ops.studio_history',
        'SELECT digest FROM ops.studio_art', 'SELECT * FROM ops.studio_origins')
    }
    for (const sql of denied) {
      await db.query('SAVEPOINT denied')
      await assert.rejects(db.query(sql), { code: '42501' })
      await db.query('ROLLBACK TO SAVEPOINT denied')
    }
    await db.query('ROLLBACK')
  } finally { await db.end() }
}
