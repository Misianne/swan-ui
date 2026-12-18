import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { host, port } from './inventory.mjs'

const api = fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url))
const hex = size => randomBytes(size).toString('hex')

// Compile just the in-process HTTP test. No caller-supplied DSN, binary or flags.
export function buildSessionRunner(root) {
  const exe = join(root, process.platform === 'win32' ? 'session.test.exe' : 'session.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keep.test(name)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/authsession'], {
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
    cwd: api, stdio: 'ignore', windowsHide: true, timeout: 120_000,
  })
  return async function open(db) {
    const user = 'auth_' + hex(12), password = hex(32)
    await grant(db, user, password)
    await verifyGrants(user, password)
    // Only the anonymous pipe carries ephemeral credentials. Reject diagnostics,
    // unexpected output fields or a skipped Go test, even on a zero exit code.
    const run = (...attempt) => new Promise((resolve, reject) => {
      const fail = () => reject(Error('session exercise failed'))
      const child = execFile(exe, ['-test.run=^TestSessionHandoff$', '-test.timeout=30s'], {
        cwd: root, env: { SWAN_SESSION_EXERCISE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
        windowsHide: true, timeout: 32_000, encoding: 'utf8', maxBuffer: 4096,
      }, (error, output, stderr) => {
        if (error || stderr) return fail()
        try {
          const fragment = /^SESSION_OUTCOMES (\[[^\r\n]+\])\r?\nPASS\r?\n$/.exec(output)
          const results = JSON.parse(fragment[1])
          assert(Array.isArray(results) && results.length === attempt.length)
          for (const result of results) {
            assert.deepEqual(Object.keys(result).sort(), ['Member', 'Status'])
            assert(Number.isInteger(result.Status) && typeof result.Member === 'boolean')
          }
          resolve(results)
        } catch { fail() }
      })
      child.stdin.on('error', fail)
      child.stdin.end(JSON.stringify({ User: user, Secret: password, Attempt: attempt }))
    })
    return { run, user }
  }
}

async function grant(db, user, password) {
  assert.match(user, /^auth_[a-f0-9]{24}$/)
  assert.match(password, /^[a-f0-9]{64}$/)
  await db.query(`
    CREATE ROLE ${user} LOGIN PASSWORD '${password}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
    REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
    GRANT USAGE ON SCHEMA main,ops TO ${user};
    GRANT SELECT(id,login,name,salt,password_hash,state), INSERT(id,login,name,salt,password_hash,state)
      ON main.accounts TO ${user};
    GRANT SELECT(digest,expires,account), INSERT(digest,expires,account), DELETE ON main.sessions TO ${user};
    GRANT SELECT(id,registration) ON ops.settings TO ${user};
    GRANT SELECT(id) ON ops.invitation_gate TO ${user};
    GRANT SELECT(id,digest,expires,capacity,used,revoked), UPDATE(used) ON ops.invitation_batches TO ${user};
    GRANT SELECT(id,role,disabled), INSERT(id,created,"lastLogin"), UPDATE("lastLogin") ON ops.people TO ${user};
    GRANT SELECT(account) ON ops.staff_access TO ${user};
    GRANT SELECT(owner) ON ops.deletion_requests TO ${user};
    GRANT INSERT(owner,version,agreed) ON ops.consents TO ${user};

    ALTER TABLE main.accounts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY member_read ON main.accounts FOR SELECT TO ${user} USING (
      NOT EXISTS (SELECT 1 FROM ops.people p WHERE p.id=accounts.id AND p.role<>'user')
      AND NOT EXISTS (SELECT 1 FROM ops.staff_access s WHERE s.account=accounts.id)
      AND NOT EXISTS (SELECT 1 FROM ops.deletion_requests d WHERE d.owner=accounts.id));
    CREATE POLICY member_signup ON main.accounts FOR INSERT TO ${user}
      WITH CHECK (octet_length(salt)=16 AND octet_length(password_hash)=64);

    ALTER TABLE ops.people ENABLE ROW LEVEL SECURITY;
    CREATE POLICY observe ON ops.people FOR SELECT TO ${user} USING (true);
    CREATE POLICY new_member ON ops.people FOR INSERT TO ${user}
      WITH CHECK (role='user' AND disabled=0 AND EXISTS (SELECT 1 FROM main.accounts a WHERE a.id=people.id));
    CREATE POLICY sign_in ON ops.people FOR UPDATE TO ${user}
      USING (role='user' AND disabled=0 AND EXISTS (SELECT 1 FROM main.accounts a WHERE a.id=people.id));

    ALTER TABLE main.sessions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY observe ON main.sessions FOR SELECT TO ${user}
      USING (EXISTS (SELECT 1 FROM main.accounts a WHERE a.id=sessions.account));
    CREATE POLICY revoke ON main.sessions FOR DELETE TO ${user}
      USING (EXISTS (SELECT 1 FROM main.accounts a WHERE a.id=sessions.account));
    CREATE POLICY issue ON main.sessions FOR INSERT TO ${user} WITH CHECK (
      digest ~ '^[a-f0-9]{64}$' AND EXISTS (
        SELECT 1 FROM main.accounts a JOIN ops.people p ON p.id=a.id
        WHERE a.id=sessions.account AND p.disabled=0));

    ALTER TABLE ops.consents ENABLE ROW LEVEL SECURITY;
    CREATE POLICY agree ON ops.consents FOR INSERT TO ${user}
      WITH CHECK (EXISTS (SELECT 1 FROM main.accounts a WHERE a.id=consents.owner));
    ALTER TABLE ops.invitation_batches ENABLE ROW LEVEL SECURITY;
    CREATE POLICY observe ON ops.invitation_batches FOR SELECT TO ${user} USING (true);
    CREATE POLICY claim ON ops.invitation_batches FOR UPDATE TO ${user}
      USING (revoked IS NULL AND used<capacity AND expires>extract(epoch FROM clock_timestamp())*1000)
      WITH CHECK (revoked IS NULL AND used<=capacity);
  `)
}

async function verifyGrants(user, password) {
  const restricted = new Client({ host, port, user, password, ssl: false, database: 'postgres', connectionTimeoutMillis: 4000 })
  try {
    await restricted.connect()
    await restricted.query('BEGIN')
    for (const sql of [
      'CREATE TEMP TABLE unexpected(id int)', 'CREATE TABLE public.unexpected(id int)',
      'SELECT * FROM ops.member_recovery', 'SELECT * FROM ops.emails', 'SELECT * FROM ops.deletion_secrets',
      'SELECT token_hash FROM ops.deletion_requests', 'SELECT roles FROM ops.staff_access',
      'SELECT detail FROM ops.audit', 'SELECT version FROM ops.consents', 'SELECT revision FROM ops.settings',
      'UPDATE main.accounts SET password_hash=password_hash WHERE false', 'DELETE FROM main.accounts WHERE false',
      'UPDATE main.sessions SET expires=0 WHERE false', 'UPDATE ops.settings SET registration=1 WHERE false',
      'DELETE FROM ops.invitation_gate WHERE false', 'UPDATE ops.invitation_batches SET revoked=0 WHERE false',
      "UPDATE ops.people SET role='owner' WHERE false", 'UPDATE ops.people SET disabled=1 WHERE false',
      'DELETE FROM ops.staff_access WHERE false', 'DELETE FROM ops.consents WHERE false',
      "INSERT INTO main.sessions VALUES (repeat('a',64),4102444800000,'chief')",
    ]) {
      await restricted.query('SAVEPOINT denied')
      await assert.rejects(restricted.query(sql), { code: '42501' })
      await restricted.query('ROLLBACK TO SAVEPOINT denied')
    }
    const visible = await restricted.query('SELECT login FROM main.accounts')
    assert.deepEqual(visible.rows, [{ login: 'pilot56' }])
    const staff = await restricted.query(`UPDATE ops.people SET "lastLogin"=0 WHERE id IN ('chief','staff','retiring')`)
    assert.equal(staff.rowCount, 0)
    const account = await restricted.query(
      'SELECT id,login,name,salt,password_hash,state FROM main.accounts WHERE login=$1', ['pilot56'])
    assert.equal(account.rowCount, 1)
    const id = account.rows[0].id, digest = hex(32)
    await restricted.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [digest, Date.now()+60_000, id])
    const removed = await restricted.query('DELETE FROM main.sessions WHERE digest=$1 RETURNING account', [digest])
    assert.deepEqual(removed.rows, [{ account: id }])
    await restricted.query('ROLLBACK')
  } finally { await restricted.end() }
}
