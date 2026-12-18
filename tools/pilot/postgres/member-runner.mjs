import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { host, port } from './inventory.mjs'

const api = fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url))
const hex = size => randomBytes(size).toString('hex')

export function buildMemberRunner(root) {
  const exe = join(root, process.platform === 'win32' ? 'member.test.exe' : 'member.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => keep.test(name)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/memberlife'], {
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
    cwd: api, stdio: 'ignore', windowsHide: true, timeout: 120_000,
  })
  return async function open(db, id) {
    const user = 'member_' + hex(12), password = hex(32)
    await grant(db, user, password, id)
    await verifyGrants(user, password, id)
    // Codes and cancellation tokens stay inside the test. Only a fixed success
    // marker or a source line number can get back to the caller.
    const run = (scenario, fixture) => new Promise((resolve, reject) => {
      const fail = () => reject(Error('member exercise failed'))
      const child = execFile(exe, ['-test.run=^TestMemberHandoff$', '-test.timeout=30s'], {
        cwd: root, env: { SWAN_MEMBER_EXERCISE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
        windowsHide: true, timeout: 32_000, encoding: 'utf8', maxBuffer: 4096,
      }, (error, output, stderr) => {
        if (!error && !stderr && /^MEMBER_OK\r?\nPASS\r?\n$/.test(output)) return resolve()
        const line = /handoff_test\.go:(\d{1,4}):/.exec(output)
        if (line) return reject(Object.assign(Error('member exercise failed'), { testLine: Number(line[1]) }))
        fail()
      })
      child.stdin.on('error', fail)
      child.stdin.end(JSON.stringify({
        User: user, Secret: password, Scenario: scenario, ID: id,
        Token: fixture.token, Password: fixture.password, Next: fixture.next,
      }))
    })
    return { run, user }
  }
}

async function grant(db, user, password, id) {
  // The only interpolated values are generated inside this disposable cluster.
  assert.match(user, /^member_[a-f0-9]{24}$/)
  assert.match(password, /^[a-f0-9]{64}$/)
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  const member = `id='${id}' AND NOT EXISTS (SELECT 1 FROM ops.staff_access WHERE account='${id}')`
  await db.query(`
    CREATE ROLE ${user} LOGIN PASSWORD '${password}'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
    REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
    GRANT USAGE ON SCHEMA main,ops TO ${user};
    GRANT SELECT(id,login,name,salt,password_hash), UPDATE(salt,password_hash) ON main.accounts TO ${user};
    GRANT SELECT(digest,expires,account), DELETE ON main.sessions TO ${user};
    GRANT SELECT(id,role,disabled,xmin), INSERT(id,disabled), UPDATE(disabled), DELETE ON ops.people TO ${user};
    GRANT SELECT(account) ON ops.staff_access TO ${user};
    GRANT SELECT(id,revision), UPDATE(revision) ON ops.settings TO ${user};
    GRANT SELECT(owner,address,verified,xmin), INSERT(owner,address,verified), UPDATE(address,verified)
      ON ops.emails TO ${user};
    GRANT SELECT, INSERT, DELETE ON ops.deletion_requests,ops.deletion_secrets TO ${user};
    GRANT SELECT(owner), DELETE ON ops.member_recovery TO ${user};
    GRANT INSERT("actorId",actor,action,target,detail,time) ON ops.audit TO ${user};
    GRANT INSERT(owner,kind,label,text,target,sent) ON ops.inbox TO ${user};
    GRANT SELECT(id,buyer,seller,state,cut) ON ops.orders TO ${user};
    GRANT SELECT("orderId","refundCut","requestedCut") ON ops.market_orders_extra TO ${user};
    GRANT SELECT(seller,state,amount) ON ops.settlements TO ${user};
    GRANT SELECT(id,owner,status) ON ops.works TO ${user};
    GRANT SELECT(owner,status) ON ops.badges TO ${user};
    GRANT SELECT(owner,state) ON ops.challenge_entries,ops.public_collections TO ${user};
    GRANT SELECT(closed,owner,reviewer,work) ON ops.cases TO ${user};
    GRANT SELECT(closed,reporter,work) ON ops.reports TO ${user};

    ALTER TABLE ops.people ENABLE ROW LEVEL SECURITY;
    CREATE POLICY observe ON ops.people FOR SELECT TO ${user} USING (id='${id}');
    CREATE POLICY disable ON ops.people FOR INSERT TO ${user}
      WITH CHECK (${member} AND role='user' AND disabled=1);
    CREATE POLICY restore ON ops.people FOR UPDATE TO ${user} USING (${member} AND role='user');
    CREATE POLICY remove_placeholder ON ops.people FOR DELETE TO ${user}
      USING (${member} AND role='user' AND disabled=1 AND EXISTS (
        SELECT 1 FROM ops.deletion_requests WHERE owner='${id}' AND person_existed=0));
    ALTER TABLE main.accounts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY credentials ON main.accounts TO ${user}
      USING (${member} AND NOT EXISTS (SELECT 1 FROM ops.people WHERE id='${id}' AND role<>'user'))
      WITH CHECK (${member} AND octet_length(salt)=16 AND octet_length(password_hash)=64);
    ALTER TABLE main.sessions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY sessions ON main.sessions TO ${user} USING (account='${id}');
    ALTER TABLE ops.emails ENABLE ROW LEVEL SECURITY;
    CREATE POLICY reserved_address ON ops.emails FOR SELECT TO ${user} USING (owner='outside');
    CREATE POLICY emails ON ops.emails TO ${user} USING (owner='${id}')
      WITH CHECK (owner='${id}' AND address LIKE '%@example.test' AND verified>0);
    ALTER TABLE ops.member_recovery ENABLE ROW LEVEL SECURITY;
    CREATE POLICY revoke ON ops.member_recovery TO ${user} USING (owner='${id}');
    ALTER TABLE ops.deletion_requests ENABLE ROW LEVEL SECURITY;
    CREATE POLICY pending ON ops.deletion_requests TO ${user} USING (owner='${id}')
      WITH CHECK (owner='${id}' AND role='user' AND octet_length(token_hash)=32 AND due=requested+86400000);
    ALTER TABLE ops.deletion_secrets ENABLE ROW LEVEL SECURITY;
    CREATE POLICY escrow ON ops.deletion_secrets TO ${user} USING (owner='${id}')
      WITH CHECK (owner='${id}' AND octet_length(password_hash)=64);
    ALTER TABLE ops.audit ENABLE ROW LEVEL SECURITY;
    CREATE POLICY record ON ops.audit FOR INSERT TO ${user} WITH CHECK ("actorId"='${id}');
    ALTER TABLE ops.inbox ENABLE ROW LEVEL SECURITY;
    CREATE POLICY notify ON ops.inbox FOR INSERT TO ${user} WITH CHECK (owner='${id}' AND kind='account');
  `)
}

async function verifyGrants(user, password, id) {
  const restricted = new Client({ host, port, user, password, ssl: false, database: 'postgres', connectionTimeoutMillis: 4000 })
  try {
    await restricted.connect()
    await restricted.query('BEGIN')
    for (const sql of [
      'CREATE TEMP TABLE forbidden(id int)', 'CREATE TABLE public.forbidden(id int)',
      'SELECT state FROM main.accounts', 'SELECT digest FROM ops.member_recovery',
      'SELECT roles FROM ops.staff_access', 'SELECT detail FROM ops.audit', 'SELECT text FROM ops.inbox',
      'SELECT note FROM ops.orders', 'SELECT code FROM ops.works', 'SELECT settings FROM ops.preferences',
      'UPDATE main.accounts SET login=login WHERE false', 'DELETE FROM main.accounts WHERE false',
      'UPDATE main.sessions SET expires=1 WHERE false', 'INSERT INTO main.sessions DEFAULT VALUES',
      "UPDATE ops.people SET role='owner' WHERE false", 'UPDATE ops.settings SET registration=1 WHERE false',
      'DELETE FROM ops.staff_access WHERE false', 'DELETE FROM ops.emails WHERE false',
      'UPDATE ops.deletion_requests SET due=0 WHERE false', 'DELETE FROM ops.audit WHERE false',
      "INSERT INTO ops.emails VALUES ('forbidden','forbidden@example.test',1)",
    ]) {
      await restricted.query('SAVEPOINT denied')
      await assert.rejects(restricted.query(sql), { code: '42501' })
      await restricted.query('ROLLBACK TO SAVEPOINT denied')
    }
    assert.deepEqual((await restricted.query('SELECT id FROM main.accounts')).rows, [{ id }])
    assert.equal((await restricted.query("DELETE FROM main.sessions WHERE account='outside'")).rowCount, 0)
    assert.equal((await restricted.query("UPDATE ops.people SET disabled=1 WHERE id='outside'")).rowCount, 0)
    assert.equal((await restricted.query('DELETE FROM ops.people')).rowCount, 0)
    await restricted.query('ROLLBACK')
  } finally { await restricted.end() }
}
