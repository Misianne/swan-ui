// The test parent owns a fresh cluster. The API child receives only a
// short-lived reader via its own pipe. No URL, shell or caller-provided path.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function buildService(backend, root) {
  const binary = join(root, process.platform === 'win32' ? 'pilot.exe' : 'pilot');
  execFileSync('go', ['-C', 'apps/api', 'build', '-buildvcs=false', '-mod=readonly', '-o', binary, './cmd/swan-pilot'], {
    cwd: backend, windowsHide: true, stdio: 'ignore', timeout: 120_000,
    env: { ...process.env, GOENV: 'off', GOWORK: 'off', GOPROXY: 'off', GOTOOLCHAIN: 'local' },
  });
  return binary;
}

function requester(port) {
  return async (path, status = 200, preview = false) => {
    const response = await fetch('http://127.0.0.1:' + port + path, {
      method: preview ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: preview ? { 'X-Swan-Pilot': 'preview-v1' } : {},
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    const body = await response.json();
    if (status !== 200) assert.deepEqual(body, { ok: false });
    return body;
  };
}

async function trial(db, request) {
  // Exercise the partial index and visibility boundary without copying the site.
  await db.query(`INSERT INTO swan.resources
    (id,title,revision,source_tsx,is_public,allow_preview,approved_revision)
    SELECT 'sample-' || lpad(n::text,5,'0'), 'Sample ' || n, 1, 'export default () => null',
      n % 2 = 0, n % 3 <> 0, CASE WHEN n % 5 <> 0 THEN 1 END
    FROM generate_series(1,10000) AS series(n)`);
  await db.query('ANALYZE swan.resources');
  const visible = ['alpha'];
  for (let n = 1; n <= 10000; n++) {
    if (n % 2 === 0 && n % 3 && n % 5) visible.push('sample-' + String(n).padStart(5, '0'));
  }
  const samples = [];
  const begin = performance.now();
  const batch = await Promise.allSettled(Array.from({ length: 8 }, async (_, worker) => {
    for (let i = 0; i < 20; i++) {
      const offset = ((i * 8 + worker) * 24) % visible.length;
      const start = performance.now();
      const { items } = await request('/pilot/catalog?limit=24&offset=' + offset);
      samples.push(performance.now() - start);
      assert.deepEqual(items.map(row => row.id), visible.slice(offset, offset + 24));
      for (const item of items) assert.deepEqual(Object.keys(item).sort(), ['id', 'revision', 'title']);
    }
  }));
  assert(batch.every(result => result.status === 'fulfilled'));
  assert.equal(samples.length, 160);
  const elapsed = performance.now() - begin;
  samples.sort((a,b) => a-b);
  console.log('Catalog verified: 10003 rows, 8 clients, 160 requests, p50=%s ms p95=%s ms, total=%s ms',
    samples[79].toFixed(2), samples[151].toFixed(2), elapsed.toFixed(2));
  // Revoke only the original release, leave the other samples unaffected.
  await db.query("UPDATE swan.resources SET is_public = false WHERE id = 'alpha'");
  await request('/pilot/preview/alpha', 404, true);
  const { items } = await request('/pilot/catalog?limit=1');
  assert.equal(items[0].id, visible[1]);
}

async function manual(port, input, closed, stop, site) {
  const base = 'http://127.0.0.1:' + port;
  console.log(site ? '天鹅 UI · 整站联调 · 临时演示账号和数据' : '天鹅 UI · 本机只读演练 · 仅合成数据');
  if (site) console.log('SWAN_SITE_URL=' + base);
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  console.log(curl + ' --noproxy "*" ' + base + '/pilot/catalog');
  console.log(curl + ' --noproxy "*" -X POST -H "X-Swan-Pilot: preview-v1" ' + base + '/pilot/preview/alpha');
  console.log('按回车退出并清理临时数据库。最迟 10 分钟后自动退出。');
  if (stop.aborted || input.readableEnded) return;
  const lines = createInterface({ input, terminal: false });
  try {
    await Promise.race([once(lines, 'line'), once(lines, 'close'), once(stop, 'abort'), closed]);
  } finally {
    lines.close();
    input.pause();
  }
}

export async function checkService(options) {
  const suite = options.site && await (await import('./site.mjs')).startSite(options.publisher, options.actionChecks);
  try {
    await runService(options, suite);
  } finally {
    if (suite) await suite.close();
  }
}

async function runService({ db, binary, port, login, backend, interactive, stop, writerName, benchmark, actionChecks }, suite) {
  stop.throwIfAborted();
  const app = spawn(binary, [], {
    cwd: backend, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(path|systemroot|pathext|windir|temp|tmp|tmpdir)$/i.test(k))),
  });
  const kill = () => app.kill();
  const closed = once(app, 'close').then(([code]) => code);
  const logs = createInterface({ input: app.stdout });
  const ready = Promise.withResolvers();
  const startup = setTimeout(() => ready.reject(new Error('startup deadline')), 20_000);
  process.once('exit', kill);
  let unsafe = false;
  logs.on('line', line => {
    try {
      if ([login.user, login.password, suite?.config?.key, 'Swan sample', 'alpha', 'preview-v1', 'offset='].some(s => s && line.includes(s))) unsafe = true;
      const record = JSON.parse(line);
      if (record.msg === 'listening' && Number.isInteger(record.port) && record.port > 0 && record.port < 65536) {
        ready.resolve(record.port);
      }
    } catch { unsafe = true; }
  });
  app.stdin.on('error', () => ready.reject(new Error('input unavailable')));
  try {
    app.stdin.write(JSON.stringify({ port, user: login.user, pass: login.password, ...suite?.config }) + '\n');
    const apiPort = await Promise.race([ready.promise, closed.then(() => { throw new Error('unexpected exit'); })]);
    clearTimeout(startup);
    const request = requester(apiPort);
    await request('/livez');
    await request('/readyz');
    if (benchmark) {
      assert(suite && !interactive && !actionChecks);
      await suite.benchmark(apiPort, stop);
      return;
    }
    if (suite) await suite.verify(apiPort);
    else assert.deepEqual(await request('/api/roadmap'), [{ name: '试点', status: 'active' }]);
    if (suite && actionChecks) {
      const { verifyFailures } = await import('./gallery.mjs');
      await verifyFailures(db, apiPort, login.user, writerName);
    }
    await request('/pilot/catalog?limit=101', 400);
    const listing = await request('/pilot/catalog');
    assert.deepEqual(listing.items, [{ id: 'alpha', title: 'Alpha', revision: 1 }]);
    await request('/pilot/preview/beta', 404, true);
    await request('/pilot/preview/gamma', 404, true);
    const preview = await request('/pilot/preview/alpha', 200, true);
    assert.equal(preview.revision, 1);
    assert(preview.artifact.code.includes('Swan sample'));
    if (interactive) await manual(apiPort, process.stdin, closed, stop, !!suite);
    else if (!suite) await trial(db, request);
  } finally {
    clearTimeout(startup);
    app.stdin.end();
    const watchdog = setTimeout(kill, 12_000);
    try {
      const code = await closed;
      assert.equal(code, 0);
      assert(!unsafe);
    } finally {
      clearTimeout(watchdog);
      process.off('exit', kill);
      logs.close();
    }
  }
}
