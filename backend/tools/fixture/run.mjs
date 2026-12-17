import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { checkService, buildService } from './service.mjs';
import { linkPostgresLibraries, removeCluster } from './postgres-files.mjs';

const backend = join(import.meta.dirname, '..', '..');
const host = '127.0.0.1';
const sample = 'export default () => <b>Swan sample</b>';
let step = 'checking arguments';

async function freePort() {
  await using server = createServer();
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
}

function account(prefix) {
  const [user, password] = [prefix + randomBytes(8).toString('hex'), randomBytes(32).toString('hex')];
  return { user, password };
}

function initialize(root, data, initdb, owner, options) {
  const file = join(root, 'init-password');
  const args = ['-D', data, '--no-locale', '--encoding=UTF8', '--auth=scram-sha-256', '-U', owner.user, '--pwfile', file];
  const native = dirname(dirname(initdb));
  if (process.platform === 'win32' && /[^\x00-\x7f]/.test(initdb)) {
    // Windows initdb embeds its ANSI share path in a UTF-8 COPY statement.
    assert.doesNotMatch(root, /[^\x00-\x7f]/, 'Use an ASCII TEMP directory');
    const share = join(root, 'share');
    cpSync(join(native, 'share'), share, { recursive: true });
    args.push('-L', share);
  }
  linkPostgresLibraries(initdb, root, options.env);
  writeFileSync(file, owner.password + '\n', { flag: 'wx', mode: 0o600 });
  try {
    execFileSync(initdb, args, options);
  } finally {
    unlinkSync(file);
  }
}

async function migrate(db, sql) {
  // Submit the entire Goose section, including the dollar-quoted trigger body.
  await db.query('BEGIN');
  try {
    await db.query(sql);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function seedAndCheckRevisions(db) {
  await db.query(`INSERT INTO swan.resources
    (id, title, revision, source_tsx, is_public, allow_preview, approved_revision) VALUES
    ('alpha', 'Alpha', 1, $1, true,  true,  1),
    ('beta',  'Beta',  1, $1, false, true,  1),
    ('gamma', 'Gamma', 1, $1, true,  false, 1)`, [sample]);
  await assert.rejects(db.query("UPDATE swan.resources SET source_tsx = 'changed' WHERE id = 'alpha'"), { code: '23514' });
  await assert.rejects(db.query("UPDATE swan.resources SET title = 'other' WHERE id = 'alpha'"), { code: '23514' });
  await assert.rejects(db.query("UPDATE swan.resources SET revision = 9007199254740992 WHERE id = 'alpha'"), { code: '23514' });
  await assert.rejects(db.query("DELETE FROM swan.resources WHERE id = 'alpha'"), { code: '23514' });
  await db.query('BEGIN');
  try {
    const changed = await db.query("UPDATE swan.resources SET revision = 2, source_tsx = 'changed' WHERE id = 'alpha'");
    assert.equal(changed.rowCount, 1);
    assert.equal((await db.query('SELECT id FROM swan.published_resources')).rowCount, 0);
    await assert.rejects(db.query("UPDATE swan.resources SET revision = 1 WHERE id = 'alpha'"), { code: '23514' });
  } finally {
    await db.query('ROLLBACK');
  }
}

async function checkReader(db, user) {
  const result = await db.query(`SELECT current_user AS login,
      NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND oid <> (SELECT datdba FROM pg_database WHERE datname = current_database())
      AND oid <> (SELECT nspowner FROM pg_namespace WHERE nspname = 'swan')
      AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = 'swan'::regnamespace AND relowner = r.oid)
      AND NOT has_database_privilege(current_database(), 'CREATE, TEMP')
      AND NOT EXISTS (SELECT FROM pg_database WHERE datallowconn AND datname <> current_database()
        AND has_database_privilege(oid, 'CONNECT'))
      AND NOT EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege(oid, 'CREATE'))
      AND NOT has_function_privilege('swan.check_resource_update()', 'EXECUTE')
      AND NOT has_table_privilege('swan.resources', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      AND NOT has_any_column_privilege('swan.resources', 'SELECT, INSERT, UPDATE, REFERENCES')
      AND NOT has_table_privilege('swan.published_resources', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      AND NOT has_any_column_privilege('swan.published_resources', 'INSERT, UPDATE, REFERENCES') AS limited
    FROM pg_roles r WHERE rolname = current_user`);
  assert.deepEqual(result.rows, [{ login: user, limited: true }]);
  assert.deepEqual((await db.query('SELECT * FROM swan.published_resources')).rows, [
    { id: 'alpha', title: 'Alpha', revision: '1', source_tsx: sample },
  ]);
  for (const sql of [
    'SELECT * FROM swan.resources',
    'UPDATE swan.resources SET title = title',
    'DELETE FROM swan.published_resources',
    'CREATE TABLE swan.denied (id int)',
    'CREATE TABLE public.denied (id int)',
    'CREATE TEMP TABLE denied (id int)',
  ]) await assert.rejects(db.query(sql), { code: '42501' });
}

async function readLines(input, handle) {
  for await (const line of createInterface({ input, crlfDelay: Infinity })) await handle(line);
}

async function runPilot(db, port, { user, password }) {
  const dsn = new URL(`postgres://${host}:${port}/postgres?sslmode=disable`);
  Object.assign(dsn, { username: user, password });
  const test = spawn('go', [
    '-C', 'apps/api', 'test', '-buildvcs=false', '-mod=readonly', '-count=1', '-timeout=90s', '-run', '^TestPilotStack$', '-v', './internal/pilot',
  ], {
    cwd: backend, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, GOENV: 'off', GOWORK: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off',
      SWAN_PILOT_DSN: dsn.href, SWAN_PILOT_FIXTURE: '1', SWAN_PILOT_REVOKE: '1',
    },
  });
  let revoked = false;
  let passed = false;
  const print = line => console.log(line.replaceAll(dsn.href, '[fixture]').replaceAll(password, '[redacted]').replaceAll(user, '[reader]'));
  const handle = async line => {
    if (line === 'SWAN_FIXTURE_REVOKE') {
      // One fixed transition. No SQL, identifiers or other input come from Go.
      assert(!revoked);
      const changed = await db.query("UPDATE swan.resources SET allow_preview = false WHERE id = 'alpha' AND allow_preview");
      assert.equal(changed.rowCount, 1);
      assert.equal((await db.query('SELECT id FROM swan.published_resources')).rowCount, 0);
      revoked = true;
      console.log('Fixture revoked preview for alpha. Published view is empty.');
    } else {
      if (/^--- PASS: TestPilotStack \(/.test(line)) passed = true;
      print(line);
    }
  };
  const stopTest = () => test.kill();
  // spawn's built-in timeout stays referenced on ENOENT.
  const timeout = setTimeout(stopTest, 180_000).unref();
  process.prependOnceListener('exit', stopTest);
  try {
    const [[status]] = await Promise.all([
      once(test, 'close'), readLines(test.stdout, handle), readLines(test.stderr, print),
    ]);
    assert.equal(status, 0);
    assert(revoked && passed);
  } finally {
    clearTimeout(timeout);
    process.off('exit', stopTest);
    if (test.exitCode === null) stopTest();
  }
}

async function exercise(db, connect, port, binary, stop) {
  step = 'applying Goose Up';
  const migrations = ['000001_catalog.sql','000002_gallery_release.sql'].map(name => {
    const sql = readFileSync(join(backend, 'apps/api/migrations',name),'utf8');
    const sections = sql.split(/^-- \+goose Down\r?$/m);
    assert.equal(sections.length,2);
    assert.match(sections[0], /^-- \+goose Up\r?\n/);
    return sections;
  });
  for (const [up] of migrations) await migrate(db,up);
  try {
    step = 'checking revision and publication rules';
    await seedAndCheckRevisions(db);
    step = 'checking the reader role';
    const login = account('reader_');
    // Only generated hex and a fixed identifier prefix are interpolated.
    await db.query(`CREATE ROLE ${login.user} LOGIN PASSWORD '${login.password}';
      REVOKE TEMP, CREATE ON DATABASE postgres FROM PUBLIC;
      REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA swan TO ${login.user};
      GRANT SELECT ON swan.published_resources TO ${login.user};`);
    await connect(login, client => checkReader(client, login.user));
    if (binary) {
      step = 'checking the loopback service';
      const mode = process.argv[2];
      const site = ['--check-site', '--site', '--benchmark-site'].includes(mode);
      const run = (publisher, writerName) => checkService({
        db, binary, port, login, backend, stop,
        site, publisher, writerName,
        actionChecks: mode === '--check-site',
        benchmark: mode === '--benchmark-site',
        interactive: mode === '--serve' || mode === '--site',
      });
      if (!site) await run();
      else {
        step = 'checking isolated gallery roles';
        const writer = account('publisher_');
        const { prepareGallery } = await import('./gallery.mjs');
        await prepareGallery({ db, connect, reader:login, writer });
        step = 'checking the PostgreSQL site projection';
        await connect(writer, async client => {
          await client.query("SET statement_timeout='1600ms'; SET lock_timeout='400ms'; SET search_path=pg_catalog");
          await run(client,writer.user);
        });
      }
      return;
    }
    step = 'running TestPilotStack';
    await runPilot(db, port, login);
  } finally {
    const previous = step;
    step = 'applying Goose Down';
    for (const [,down] of migrations.toReversed()) await migrate(db,down);
    assert.equal((await db.query("SELECT to_regnamespace('swan') AS catalog")).rows[0].catalog, null);
    step = previous;
  }
}

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 &&
    ['--serve', '--check-service', '--site', '--check-site', '--benchmark-site'].includes(process.argv[2])));
  assert(!process.argv[2]?.endsWith('site') || process.env.NODE_ENV !== 'production');
  // Allow only platform essentials and build cache locations, before importing pg.
  for (const name of Object.keys(process.env)) {
    if (!/^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache)$/i.test(name)) {
      delete process.env[name];
    }
  }
  step = 'loading bundled PostgreSQL';
  const { Client } = await import('pg');
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const { initdb, pg_ctl } = await import(`@embedded-postgres/${platform}-${process.arch}`);
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'swan-ui-pilot-'));
  const data = join(root, 'pgdata');
  const pid = join(data, 'postmaster.pid');
  // On Windows the server inherits pg_ctl handles. Piped stdio would block until shutdown.
  const options = { cwd: root, env: { ...process.env }, windowsHide: true, stdio: 'ignore', timeout: 45_000 };
  const control = (...args) => execFileSync(pg_ctl, ['-D', data, '-w', '-t', '30', ...args], options);
  function cleanup() {
    const previous = step;
    step = 'stopping the temporary PostgreSQL cluster';
    assert.equal(dirname(root), parent);
    assert.equal(realpathSync(root), root);
    if (existsSync(pid)) control('stop', '-m', 'fast');
    assert(!existsSync(pid));
    step = 'removing the stopped temporary cluster';
    removeCluster(root);
    step = previous;
  }
  const stop = new AbortController();
  const interrupt = () => {
    if (process.argv[2]) stop.abort();
    else process.exit(130);
  };
  process.once('exit', cleanup);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    step = 'building the synthetic loopback service';
    const binary = process.argv[2] && buildService(backend, root);
    stop.signal.throwIfAborted();
    step = 'initializing an empty cluster';
    const owner = account('owner_');
    initialize(root, data, initdb, owner, options);
    const port = await freePort();
    step = 'starting loopback PostgreSQL';
    control('start', '-l', join(root, 'pg.log'), '-o', `-h ${host} -p ${port} -c unix_socket_directories= -c timezone=UTC`);
    const connect = async (login, run) => {
      const db = new Client({ ...login, host, port, database: 'postgres', ssl: false, connectionTimeoutMillis: 5000 });
      try {
        await db.connect();
        await run(db);
      } finally {
        await db.end();
      }
    };
    await connect(owner, async db => {
      const { rows: [server] } = await db.query(`SELECT current_setting('data_directory') AS path,
        current_setting('server_encoding') AS encoding, current_setting('listen_addresses') AS address,
        current_setting('unix_socket_directories') AS sockets, inet_server_port() AS port`);
      assert.equal(realpathSync(server.path), realpathSync(data));
      assert.equal(server.encoding, 'UTF8');
      assert.equal(server.address, host);
      assert.equal(server.sockets, '');
      assert.equal(server.port, port);
      await exercise(db, connect, port, binary, stop.signal);
    });
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    process.off('exit', cleanup);
    cleanup();
  }
}

try {
  await main();
  console.log('Fixture passed. PostgreSQL stopped and temporary cluster removed.');
} catch (error) {
  // PostgreSQL errors can contain SQL, and child process errors can include credentials.
  console.error('Fixture failed while %s (%s).', step, error.code ?? 'unexpected error');
  process.exitCode = 1;
}
