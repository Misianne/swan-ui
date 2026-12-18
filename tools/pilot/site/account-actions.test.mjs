import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { openOperations } from '../../../prototype/src/operations.mjs'
import { openPlatform } from '../../../prototype/src/platform.mjs'
import { authGuard } from '../../../prototype/src/request-guard.mjs'
import { openStudio } from '../../../prototype/src/studio.mjs'
import { routes } from '../migration-map/inventory.mjs'
import { accountActions } from './account-actions.mjs'

const check = (ok, code) => { if (!ok) throw new Error(code) }
const derive = (password, salt) => scryptSync(password, salt, 64,
  { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 })

// Use the real member, approval, recovery, session revocation and demo delivery
// handlers without a listener, a filesystem-backed store or a mail transport.
function fixture(t) {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE accounts(id TEXT PRIMARY KEY, login TEXT UNIQUE, name TEXT, salt BLOB, password_hash BLOB, state TEXT);
    CREATE TABLE sessions(digest TEXT PRIMARY KEY, expires INTEGER, account TEXT);
    INSERT INTO accounts(id,name,login,state) VALUES
      ('author','Author','author','{}'), ('other','Other','other','{}'), ('owner','Owner','owner','{}');
  `)
  function validate(ok, _, status = 400) {
    if (!ok) throw Object.assign(new Error('Rejected'), { status })
  }
  const ops = openOperations({ db, file: ':memory:', check: validate })
  ops.bootstrap('owner')
  const studio = openStudio(db, ops, validate)
  const platform = openPlatform({ db, ops, studio, check: validate, demo: true, guard: authGuard(validate),
    opsFile: ':memory:', autoSources: false, publishing: { lookup: () => new Map() }, rankings: { clear() {} } }, {})
  t.after(() => {
    platform.close()
    db.close()
  })
  const actions = new Set()
  const sessions = []
  function client(id) {
    const session = randomUUID()
    if (id) db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session, Date.now() + 3600000, id)
    const viewer = () => db.prepare(`SELECT a.id,a.name FROM accounts a JOIN sessions s
      ON a.id=s.account WHERE s.digest=? AND s.expires>?`).get(session, Date.now())
    const member = () => {
      const actor = viewer()
      validate(actor && !ops.disabled(actor.id), '', 401)
      return actor
    }
    const request = async (path, data, expected = 200) => {
      const [route, query] = path.split('?')
      const params = new URLSearchParams(query)
      let result, status = 200
      try {
        if (route === '/api/me') {
          const row = viewer()
          result = { user: row ? { ...row, staff: platform.roles.isStaff(id) } : null }
        } else if (route === '/api/login') {
          assert(!id)
          const row = db.prepare('SELECT * FROM accounts WHERE login=?').get(data.name.normalize('NFKC').trim().toLowerCase())
          result = platform.life.temporary.exchange(row, data.password)
          validate(result, '', 401)
        } else if (route === '/api/policy') result = platform.life.policy()
        else if (route === '/api/reset') {
          assert(!id)
          result = await platform.life.reset(data, 'fixture')
        } else if (route === '/api/admin/member') {
          result = await platform.staff(route, member(), data, params, member)
        } else {
          assert.equal(route, '/api/account')
          result = await platform.user(route, member(), data, member, 'fixture', params)
        }
      } catch (error) {
        if (!error.status) throw error
        status = error.status
      }
      assert.equal(status, expected, route + ' ' + (data?.action ?? 'read'))
      if (data?.action && status === 200) actions.add(route + ' ' + data.action)
      return result
    }
    if (id && !['author', 'other', 'owner'].includes(id)) sessions.push(request)
    return Object.assign(request, { id })
  }
  function register(name, password) {
    const id = randomUUID(), salt = randomBytes(16)
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?,?)').run(id, name.toLowerCase(), name, salt, derive(password, salt), '{}')
    ops.signIn(id, true)
    platform.life.consent(id)
    return client(id)
  }
  function login(name, password) {
    const row = db.prepare('SELECT * FROM accounts WHERE login=?').get(name.toLowerCase())
    assert(row && timingSafeEqual(derive(password, row.salt), row.password_hash))
    ops.signIn(row.id, false)
    return client(row.id)
  }
  const clients = { author: client('author'), other: client('other'), owner: client('owner'),
    guest: client(), check, register, login, newClient: client }
  const baseline = () => db.prepare(`SELECT a.id,a.name,a.login,a.state,p.role,p.disabled,
    (SELECT COUNT(*) FROM sessions WHERE account=a.id) sessions FROM accounts a
    LEFT JOIN ops.people p ON p.id=a.id WHERE a.id IN ('author','owner','other') ORDER BY a.id`).all()
  return { clients, actions, baseline, sessions, db }
}

test('all account, reset and administrative member actions succeed for one synthetic account', async t => {
  const { clients, actions, baseline, sessions, db } = fixture(t)
  const before = baseline()
  await accountActions(clients)
  const expected = routes.filter(row => ['/api/account', '/api/reset', '/api/admin/member'].includes(row.path))
    .flatMap(row => row.actions.map(action => row.path + ' ' + action))
  assert.deepEqual(actions, new Set(expected))
  assert(isDeepStrictEqual(before, baseline()))
  assert.equal(db.prepare('SELECT COUNT(*) n FROM accounts').get().n, 4)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops.deletion_requests').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops.deletion_secrets').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops.member_recovery').get().n, 0)
  assert(sessions.slice(0, -1).every(client => client.ended === true))
  assert(!sessions.at(-1).ended)
})

test('a missing demo flag or unavailable simulated delivery blocks registration', async () => {
  for (const policy of [{ email: true }, { demo: false, email: true }, { demo: true, email: false }]) {
    await assert.rejects(accountActions({ guest: async () => ({ version: 'fixture', ...policy }), check,
      register: () => assert.fail('unexpected registration') }), { message: 'ACCOUNT_DEMO' })
  }
})

test('an existing account can never become the target of member changes', async t => {
  const { clients, actions } = fixture(t)
  for (const actor of [clients.author, clients.owner, clients.other]) {
    await assert.rejects(accountActions({ ...clients, register: () => actor }), { message: 'ACCOUNT_NEW' })
  }
  assert.equal(actions.size, 0)
})

test('a missing simulated cancellation code fails the check and still undoes the pending closure', async t => {
  const { clients, baseline, sessions, db } = fixture(t)
  const before = baseline()
  const visitor = clients.newClient()
  clients.newClient = () => async (path, data, status) => {
    const response = await visitor(path, data, status)
    if (data.action === 'cancelCloseCode') delete response.demoCode
    return response
  }
  await assert.rejects(accountActions(clients), { message: 'ACCOUNT_SIMULATED_DELIVERY' })
  assert(isDeepStrictEqual(before, baseline()))
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops.deletion_requests').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops.deletion_secrets').get().n, 0)
  assert.equal(db.prepare('SELECT disabled FROM ops.people WHERE id=?').get(sessions.at(-1).id).disabled, 0)
})
