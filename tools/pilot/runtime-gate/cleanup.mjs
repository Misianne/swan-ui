// Use the signed pair from the recovery drill. The only extra tables and
// triggers are installed in fresh, verified copies after the restore.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { files, frozen, host, isolated } from '../postgres/inventory.mjs'
import { readBatch, verifiedRestore } from '../postgres/migrate.mjs'

let stage = 'isolation'

function openPair(dir) {
  const db = new DatabaseSync(join(dir, files.main))
  try {
    db.prepare('ATTACH DATABASE ? AS ops').run(join(dir, files.ops))
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Keep ownership of the listener until every request, including any delayed
// boundary read, has finished. A failed peer must not leave a late request.
async function settle(requests) {
  const results = await Promise.allSettled(requests)
  const failed = results.find(result => result.status === 'rejected')
  if (failed) throw failed.reason
}

function instrument(dir, mode) {
  using db = openPair(dir)
  const deadline = { timerFirst: 1, requestFirst: 0, boundary: Date.now() + 3000 }[mode]
  assert.equal(db.prepare("UPDATE ops.deletion_requests SET due=? WHERE owner='retiring'").run(deadline).changes, 1)
  // Preserve a control row for each retention query and the original paid
  // order. An empty database alone cannot demonstrate correct cleanup.
  db.exec(`
    INSERT INTO ops.pageviews VALUES(date('now'),'/','desktop',1,1);
    INSERT INTO ops.engagement VALUES(date('now'),'test','counter',1);
    INSERT INTO ops.creator_activity VALUES('sw-11111111111111111111',date('now'),1,NULL);
    INSERT INTO ops.orders
      SELECT 'stale',buyer,seller,sku,title,kind,price,cut,duration,created,NULL,NULL,NULL,NULL,'pending',edition,''
      FROM ops.orders WHERE id='order';
    INSERT INTO ops.market_redemptions
      SELECT 2,code,'stale',buyer,'reserved',discount,NULL,created FROM ops.market_redemptions WHERE orderId='order';
    CREATE TABLE ops.runtime_events (event TEXT NOT NULL) STRICT;
    CREATE TRIGGER ops.order_change AFTER UPDATE OF state ON orders
      BEGIN INSERT INTO runtime_events VALUES('order'); END;
    CREATE TRIGGER ops.coupon_change AFTER UPDATE OF state ON market_redemptions
      BEGIN INSERT INTO runtime_events VALUES('coupon'); END;
    CREATE TRIGGER ops.ledger_change AFTER INSERT ON market_ledger
      BEGIN INSERT INTO runtime_events VALUES('ledger'); END;
  `)
  for (const table of ['deletion_requests', 'creator_activity', 'pageviews', 'engagement']) {
    db.exec(`CREATE TRIGGER ops.count_${table} AFTER DELETE ON ${table}
      BEGIN INSERT INTO runtime_events VALUES('${table}'); END`)
  }
  return { revision: db.prepare('SELECT revision FROM ops.settings WHERE id=1').get().revision, deadline }
}

function inspect(dir, revision) {
  using db = openPair(dir)
  db.exec('PRAGMA query_only=ON')
  for (const schema of ['main', 'ops']) {
    assert.equal(db.prepare('PRAGMA ' + schema + '.integrity_check').get().integrity_check, 'ok')
    assert.equal(db.prepare('PRAGMA ' + schema + '.foreign_key_check').get(), undefined)
  }
  assert.equal(db.prepare('SELECT revision FROM ops.settings WHERE id=1').get().revision, revision + 1)
  for (const query of [
    "main.accounts WHERE id='retiring'", "ops.people WHERE id='retiring'",
    "ops.deletion_requests WHERE owner='retiring'", "ops.deletion_secrets WHERE owner='retiring'",
  ]) assert.equal(db.prepare('SELECT 1 FROM ' + query).get(), undefined)
  for (const table of ['creator_activity', 'pageviews', 'engagement']) {
    const rows = db.prepare('SELECT day FROM ops.' + table).all()
    assert.equal(rows.length, 1)
    assert.notEqual(rows[0].day, '2023-11-14')
  }
  for (const [table, key, states] of [
    ['orders', 'id', ['paid', 'cancelled']], ['market_redemptions', 'orderId', ['used', 'released']],
  ]) assert.deepEqual(db.prepare(`SELECT state FROM ops.${table} ORDER BY ${key}`).all().map(r => r.state), states)
  assert.equal(db.prepare("SELECT count(*) n FROM ops.market_ledger WHERE kind='order-expired' AND orderId='stale'").get().n, 1)
  const events = db.prepare('SELECT event FROM ops.runtime_events ORDER BY event').all().map(row => row.event)
  assert.deepEqual(events, ['coupon', 'creator_activity', 'deletion_requests', 'engagement', 'ledger', 'order', 'pageviews'])
  return events
}

async function exercise(dir, login, mode, deadline) {
  const { createSwanServer } = await import('../../../prototype/server.mjs')
  const server = createSwanServer({
    database: join(dir, files.main), opsFile: join(dir, files.ops), libraryFile: ':memory:', motionFile: ':memory:',
    site: join(dir, 'empty'), dist: dir, demo: true, cookieName: 'swan_demo', publicOrigin: '', autoSources: false,
  })
  try {
    server.listen(0, host)
    await once(server, 'listening')
    const origin = 'http://' + host + ':' + server.address().port
    stage = mode + ' probe'
    // A healthy database cannot make this deliberately empty site ready.
    for (const method of ['GET', 'HEAD']) {
      const res = await fetch(origin + '/api/health', { method, redirect: 'error', signal: AbortSignal.timeout(8000) })
      assert.equal(res.status, 503)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      if (method === 'GET') assert.deepEqual(await res.json(), { ok: false })
      else assert.equal((await res.arrayBuffer()).byteLength, 0)
    }
    const call = async (path, { cookie, body } = {}) => {
      const response = await fetch(origin + '/api/' + path, {
        redirect: 'error', method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(8000),
        headers: { origin, 'content-type': 'application/json', ...(cookie && { cookie }) },
        body: JSON.stringify(body),
      })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const data = await response.json()
      if (path === 'policy') assert(data.demo && data.version)
      if (path === 'market') assert.equal(data.settings.realPayments, false)
      return response.headers.get('set-cookie')?.split(';')[0]
    }
    {
      // No policy reads until the real timer has committed. An overdue
      // positive deadline arms it, whereas zero exercises request cleanup.
      stage = mode + ' timer'
      using db = openPair(dir)
      const pending = db.prepare("SELECT 1 FROM ops.deletion_requests WHERE owner='retiring'")
      const stop = AbortSignal.timeout(5000)
      if (mode === 'timerFirst') {
        while (pending.get()) await delay(10, undefined, { signal: stop })
      } else assert.equal(!!pending.get(), mode !== 'restart')
      if (mode !== 'restart') {
        assert.equal(db.prepare("SELECT state FROM ops.orders WHERE id='stale'").get().state, 'pending')
        assert.equal(db.prepare('SELECT count(*) n FROM ops.runtime_events').get().n, mode === 'timerFirst' ? 4 : 3)
      }
    }
    stage = mode + ' policy'
    if (mode === 'boundary') {
      // Let a real policy read re-arm the live timer, then start requests
      // around its deadline. Do not assume which callback runs first.
      await call('policy')
      assert(Date.now() < deadline)
      await settle([-25, 0, 0, 25].map(async offset => {
        await delay(Math.max(0, deadline + offset - Date.now()))
        await call('policy')
      }))
    }
    await settle(Array.from({ length: 4 }, () => call('policy')))
    stage = mode + ' login'
    const cookie = await call('login', { body: login })
    assert(cookie)
    stage = mode + ' market'
    await settle(Array.from({ length: 4 }, () => call('market', { cookie })))
  } finally {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  }
}

export async function verifyCleanup() {
  assert.equal(process.argv.length, 2)
  assert.notEqual(process.env.NODE_ENV, 'production')
  return isolated(async root => {
    process.env.SWAN_ASSET_MODE = 'local'
    process.env.SWAN_TILE_DIR = join(root, 'tiles')
    stage = 'capture'
    const { capture } = await import('../postgres/source.mjs')
    const source = await capture(root)
    return frozen(root, async () => {
      const batch = readBatch(source)
      const results = {}
      for (const name of ['timerFirst', 'requestFirst', 'boundary']) {
        stage = name + ' restore'
        const dir = join(root, name)
        source.restore(dir)
        verifiedRestore(source, batch, dir)
        const { revision, deadline } = instrument(dir, name)
        await exercise(dir, source.login, name, deadline)
        stage = name + ' committed effects'
        const first = inspect(dir, revision)
        await exercise(dir, source.login, 'restart')
        stage = name + ' restart effects'
        const restarted = inspect(dir, revision)
        assert.deepEqual(restarted, first)
        results[name] = { committed: first, extraAfterRestart: restarted.length - first.length }
      }
      stage = 'staging digest'
      assert.equal(readBatch(source).digest, batch.digest)
      stage = 'cleanup'
      return results
    })
  })
}

if (import.meta.main) {
  const report = console.error
  console.error = () => {}
  try {
    const start = performance.now()
    const results = await verifyCleanup()
    console.log(JSON.stringify({ ok: true, ...results, totalMs: Math.round(performance.now() - start) }))
  } catch {
    report(JSON.stringify({ ok: false, stage }))
    process.exitCode = 1
  } finally {
    console.error = report
  }
}
