import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const api = fileURLToPath(new URL('../../../backend/apps/api/', import.meta.url))

// All extra objects live in the disposable cluster, never in migration 001.
async function provision(db, user, secret) {
  await db.query(`
    CREATE ROLE ${user} LOGIN PASSWORD '${secret}' NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
    CREATE FUNCTION ops.feedback_lock() RETURNS bigint LANGUAGE sql
      SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT revision FROM ops.settings WHERE id=1 FOR SHARE
    $$;
    REVOKE ALL ON FUNCTION ops.feedback_lock() FROM PUBLIC;
    CREATE FUNCTION ops.feedback_principal(wanted text)
      RETURNS TABLE(id text, name text, allowed boolean) LANGUAGE sql
      SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT a.id, a.name,
        p.disabled=0 AND NOT EXISTS (SELECT FROM ops.deletion_requests d WHERE d.owner=a.id)
        AND (p.role='owner' OR CASE WHEN r.account IS NULL THEN p.role='editor'
          ELSE json_typeof(r.roles)='array' AND r.roles::jsonb ?| ARRAY['support','editor'] END) AS allowed
      FROM main.sessions s JOIN main.accounts a ON a.id=s.account
      JOIN ops.people p ON p.id=a.id LEFT JOIN ops.staff_access r ON r.account=a.id
      WHERE s.digest=wanted AND s.expires>floor(extract(epoch FROM clock_timestamp())*1000)::bigint
    $$;
    REVOKE ALL ON FUNCTION ops.feedback_principal(text) FROM PUBLIC;
    GRANT USAGE ON SCHEMA main,ops TO ${user};
    GRANT EXECUTE ON FUNCTION ops.feedback_lock(),ops.feedback_principal(text) TO ${user};
    GRANT SELECT(id,owner,title,status,assigned,waiting,revision),
      UPDATE(assigned,status,updated,waiting,revision) ON ops.feedback TO ${user};
    ALTER TABLE ops.feedback ENABLE ROW LEVEL SECURITY;
    CREATE POLICY exercise ON ops.feedback TO ${user} USING (id='thread')
      WITH CHECK (id='thread' AND assigned IN ('chief','staff') AND status IN ('active','replied'));
    GRANT SELECT(thread), INSERT(thread,staff,message,sent) ON ops.feedback_notes TO ${user};
    GRANT SELECT(owner), INSERT(owner,kind,label,text,target,sent) ON ops.inbox TO ${user};
    GRANT INSERT("actorId",actor,action,target,detail,time) ON ops.audit TO ${user};
    ALTER TABLE ops.feedback_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY note ON ops.feedback_notes TO ${user} USING (thread='thread')
      WITH CHECK (thread='thread' AND staff=1);
    ALTER TABLE ops.inbox ENABLE ROW LEVEL SECURITY;
    CREATE POLICY mail ON ops.inbox TO ${user}
      USING (owner=(SELECT owner FROM ops.feedback WHERE id='thread'))
      WITH CHECK (owner=(SELECT owner FROM ops.feedback WHERE id='thread')
        AND kind='feedback' AND target='#feedback=thread');
  `)
}

export function buildCandidate(root) {
  const exe = join(root, process.platform === 'win32' ? 'ops.test.exe' : 'ops.test')
  const keep = /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.test(k)))
  execFileSync('go', ['test', '-c', '-mod=readonly', '-o', exe, './internal/opsprobe'], {
    cwd: api, stdio: 'ignore', windowsHide: true, timeout: 120_000,
    env: { ...env, GOWORK: 'off', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' },
  })
  return async db => {
    const user = 'feedback_' + randomBytes(12).toString('hex')
    const secret = randomBytes(32).toString('hex')
    await provision(db, user, secret)
    const run = (...attempt) => new Promise((resolve, reject) => {
      const fail = () => reject(Error('feedback exercise failed'))
      const child = execFile(exe, ['-test.run=^TestOpsGate$', '-test.timeout=20s'], {
        env: { SWAN_OPS_GATE: '1', ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot } },
        cwd: root, windowsHide: true, timeout: 22_000, maxBuffer: 8192,
      }, (error, stdout, stderr) => {
        if (error || stderr) return fail()
        try {
          const match = /^OPS_STATUS (\[[0-9,]+\])\r?\nPASS\r?\n$/.exec(stdout)
          const results = JSON.parse(match[1])
          assert.equal(results.length, attempt.length)
          resolve(results)
        } catch { fail() }
      })
      child.stdin.on('error', fail)
      child.stdin.end(JSON.stringify({ User: user, Secret: secret, Attempt: attempt }))
    })
    return { user, run }
  }
}
