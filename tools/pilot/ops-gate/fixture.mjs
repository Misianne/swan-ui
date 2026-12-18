import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { termsVersion } from '../../../prototype/src/community-store.mjs'
import { openOperations } from '../../../prototype/src/operations.mjs'
import { loadBackupKey } from '../../../prototype/src/backup-signing.mjs'
import { pairedBackup } from '../../../prototype/src/paired-backup.mjs'
import { files, isolated } from '../postgres/inventory.mjs'

export function exercise(run) {
  return isolated(async root => {
    const { createSwanServer } = await import('../../../prototype/server.mjs')
    const site = join(root, 'site')
    mkdirSync(site)
    writeFileSync(join(site, 'index.html'), '<title>Operations sample</title>')
    let database = join(root, files.main), opsFile = join(root, files.ops)
    const options = { site, dist: site, demo: true, cookieName: 'swan_demo',
      libraryFile: ':memory:', motionFile: ':memory:', publicOrigin: '', autoSources: false }
    let app, origin
    async function stop() {
      if (!app?.listening) return
      const done = once(app, 'close')
      app.close()
      app.closeAllConnections()
      await done
    }
    async function start() {
      app = createSwanServer({ ...options, database, opsFile })
      app.listen(0, '127.0.0.1')
      await once(app, 'listening')
      origin = 'http://127.0.0.1:' + app.address().port
    }
    async function restore() {
      await stop()
      const snapshot = join(root, randomUUID()), restored = join(root, randomUUID())
      const key = loadBackupKey({ env: { SWAN_BACKUP_HMAC_KEY: randomBytes(32).toString('hex') } })
      const pair = (...args) => pairedBackup(args, { key, strict: true })
      const { batch } = pair('backup', database, opsFile, snapshot)
      assert(pair('verify', snapshot).verification.authentic)
      assert.equal(pair('restore', snapshot, restored).batch, batch)
      database = join(restored, files.main)
      opsFile = join(restored, files.ops)
      await start()
    }
    function client() {
      let cookie
      const c = {
        async send(path, body, extra) {
          const method = body === undefined ? 'GET' : path.startsWith('admin/') ? 'PATCH' : 'POST'
          const response = await fetch(origin + '/api/' + path, {
            method, redirect: 'error', signal: AbortSignal.timeout(15_000),
            headers: { origin, 'content-type': 'application/json', ...cookie && { cookie },
              ...c.id && { 'x-swan-account': c.id }, ...extra },
            body: JSON.stringify(body),
          })
          const issued = response.headers.get('set-cookie')
          if (issued) cookie = issued.split(';')[0]
          if (path.startsWith('admin/')) assert.equal(response.headers.get('cache-control'), 'no-store')
          const data = response.status === 204 ? null : await response.json()
          if (data?.user?.id) c.id = data.user.id
          return { status: response.status, data }
        },
        async call(path, body, status = 200, headers) {
          const result = await c.send(path, body, headers)
          assert.equal(result.status, status, path.split('?')[0] + ' expected ' + status + ', got ' + result.status)
          return result.data
        },
      }
      return c
    }
    async function signup(name) {
      const c = client()
      const auth = { name, password: randomUUID(), consent: termsVersion }
      await c.call('register', auth)
      c.login = () => c.call('login', auth)
      c.account = (action, body = {}, status) => c.call('account', { action, password: auth.password, ...body }, status)
      c.close = status => c.account('close', { confirm: name, understood: true }, status)
      return c
    }
    const inspect = fn => {
      const db = new DatabaseSync(database)
      try {
        db.prepare('ATTACH DATABASE ? AS ops').run(opsFile)
        return fn(db)
      } finally { db.close() }
    }
    const rows = (sql, ...args) => inspect(db => db.prepare(sql).all(...args))
    try {
      await start()
      const owner = await signup('合成站长')
      const db = new DatabaseSync(database)
      try { openOperations({ db, file: opsFile }).bootstrap(owner.id) }
      finally { db.close() }
      await owner.login()
      async function grant(member, roles, previous = 0) {
        await owner.call('admin/roles', { id: member.id, roles, previous })
      }
      async function staff(role) {
        const c = await signup('Gate' + role)
        await grant(c, [role])
        await c.login()
        return c
      }
      return await run({ guest: client(), owner, grant, staff, signup, inspect, rows, restore })
    } finally { await stop() }
  })
}

export async function race(first, second) {
  const results = await Promise.all([first, second])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  return results.findIndex(r => r.status === 200)
}

export const work = { title: '合成卡片', credit: 'Sample studio', description: '演练用卡片',
  code: '<p>sample</p>', category: 'cards', origin: 'original', format: 'html', license: 'MIT', rights: true }
