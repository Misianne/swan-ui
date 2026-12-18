import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { termsVersion } from '../../../prototype/src/community-store.mjs'
import { frozen, isolated, sha256 } from './inventory.mjs'
import { importBatch, migrate, readBatch } from './migrate.mjs'
import { withPostgres } from './postgres.mjs'
import { buildSessionRunner } from './session-runner.mjs'
import { capture } from './source.mjs'

let stage = 'isolation'
const ok = { Status: 200, Member: true }
const guest = { Status: 200, Member: false }
const token = () => randomBytes(32).toString('base64url')
const age = 14 * 24 * 60 * 60 * 1000

// Keep the full contents of every writable table in memory only. A rejected
// request must preserve prior sessions, credentials and invitation counts.
async function evidence(db) {
  const rows = async sql => (await db.query(sql)).rows
  return {
    accounts: await rows('SELECT * FROM main.accounts ORDER BY id'),
    sessions: await rows('SELECT * FROM main.sessions ORDER BY digest'),
    people: await rows('SELECT * FROM ops.people ORDER BY id'),
    consents: await rows('SELECT * FROM ops.consents ORDER BY owner'),
    batches: await rows('SELECT * FROM ops.invitation_batches ORDER BY id'),
  }
}

function inserted(before, after, key) {
  const added = after.filter(row => !before.some(old => old[key] === row[key]))
  assert.equal(added.length, 1)
  assert.deepEqual(after.filter(row => row !== added[0]), before)
  return added[0]
}

function verifySession(before, after, id, started) {
  const session = inserted(before, after, 'digest')
  assert.equal(session.account, id)
  assert.match(session.digest, /^[a-f0-9]{64}$/)
  const issued = Number(session.expires) - age
  assert(issued >= started && issued <= Date.now())
}

// Verify Go's new account with Node's password derivation and the original
// Node account's state. A successful flow leaves just the final login active.
function verifySignup(before, after, attempts, started, invitationID) {
  const account = inserted(before.accounts, after.accounts, 'id')
  const request = attempts.find(item => item.Name.normalize('NFKC').trim() === account.name)
  assert(request)
  assert.equal(account.login, account.name.toLowerCase())
  assert.match(account.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.deepEqual(account.state, before.accounts.find(row => row.login === 'pilot56').state)
  assert.equal(account.salt.length, 16)
  const expected = scryptSync(request.Password, account.salt, 64, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 })
  assert.deepEqual(account.password_hash, expected)

  const person = inserted(before.people, after.people, 'id')
  assert.equal(person.id, account.id)
  assert.equal(person.role, 'user')
  assert.equal(person.disabled, '0')
  assert(Number(person.created) >= started && Number(person.lastLogin) >= Number(person.created))
  const consent = inserted(before.consents, after.consents, 'owner')
  assert.equal(consent.owner, account.id)
  assert.equal(consent.version, termsVersion)
  assert(Number(consent.agreed) >= started && Number(consent.agreed) <= Date.now())
  verifySession(before.sessions, after.sessions, account.id, started)
  if (invitationID) before.batches.find(row => row.id === invitationID).used = '1'
  assert.deepEqual(after.batches, before.batches)
}

async function issue(db, expires, revoked = null) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const code = Array.from(randomBytes(20), n => alphabet[n % alphabet.length]).join('')
  const id = randomUUID()
  await db.query(`INSERT INTO ops.invitation_batches(id,digest,created,expires,capacity,revoked)
    VALUES ($1,$2,$3,$4,1,$5)`, [id, sha256(code), Date.now()-60_000, expires, revoked])
  return { id, invitation: code.toLowerCase().match(/.{5}/g).join('-') }
}

async function rehearse(db, source, open) {
  stage = 'migration'
  await migrate(db, source.inventory)
  const imported = await importBatch(db, readBatch(source))
  assert(imported.applied && imported.verification.tables === 62 && imported.verification.orphans === 0)
  stage = 'session privileges'
  const { run, user } = await open(db)
  const id = source.user.id
  const login = { Op: 'login', Name: source.login.name, Password: source.login.password }
  const me = Token => ({ Op: 'me', Token })
  async function unchanged(request, Status, Member = false) {
    const before = await evidence(db)
    assert.deepEqual(await run(request), [{ Status, Member }])
    assert.deepEqual(await evidence(db), before)
  }
  async function race(pair, rejected, invitationID) {
    const before = await evidence(db)
    const started = Date.now()
    const replies = await run(...pair)
    assert.deepEqual(replies.sort((a, b) => a.Status - b.Status), [ok, { Status: rejected, Member: false }])
    verifySignup(before, await evidence(db), pair, started, invitationID)
  }

  stage = 'registration policy'
  const valid = await issue(db, Date.now()+600_000)
  const expired = await issue(db, Date.now()-1000)
  const revoked = await issue(db, Date.now()+600_000, Date.now())
  const signup = { Op: 'register', Name: 'Ｐｉｌｏｔ57', Password: randomUUID(), Consent: termsVersion, Invitation: valid.invitation }
  await db.query('UPDATE ops.settings SET registration=0 WHERE id=1')
  assert.equal((await db.query('DELETE FROM ops.invitation_gate')).rowCount, 1)
  await unchanged(signup, 403)
  await db.query('INSERT INTO ops.invitation_gate VALUES (1)')
  await unchanged({ ...signup, Consent: 'stale' }, 400)
  for (const Invitation of ['', expired.invitation, revoked.invitation]) {
    await unchanged({ ...signup, Invitation }, 403)
  }
  await unchanged({ ...signup, Name: login.Name }, 409)

  stage = 'imported credentials'
  await unchanged(me(source.cookie.split('=')[1]), 200)
  await unchanged({ ...login, Password: randomUUID() }, 401)
  await unchanged({ ...login, Name: 'Unknown56' }, 401)
  const prior = token()
  await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [sha256(prior), Date.now()+600_000, id])
  await unchanged(me(prior), 200, true)
  await unchanged(me(sha256(prior)), 200)
  const rotate = { ...login, Token: prior }
  for (const table of ['ops.consents', 'main.sessions']) {
    stage = 'rollback ' + table
    await db.query('ALTER TABLE ' + table + ' ADD CONSTRAINT stop_trial CHECK (false) NOT VALID')
    try {
      await unchanged(signup, 503)
      if (table === 'main.sessions') await unchanged(rotate, 503)
    } finally { await db.query('ALTER TABLE ' + table + ' DROP CONSTRAINT stop_trial') }
  }

  stage = 'login rotation'
  const previous = await evidence(db)
  const signedIn = Date.now()
  assert.deepEqual(await run(rotate), [ok])
  const current = await evidence(db)
  const person = current.people.find(row => row.id === id)
  assert(Number(person.lastLogin) >= signedIn)
  previous.people.find(row => row.id === id).lastLogin = person.lastLogin
  assert.equal(previous.sessions.length, 1)
  assert.notEqual(current.sessions[0].digest, sha256(prior))
  verifySession([], current.sessions, id, signedIn)
  assert.deepEqual(current, { ...previous, sessions: current.sessions })
  await unchanged(me(prior), 200)

  stage = 'suspension'
  const active = token(), stale = token()
  await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3),($4,1,$3)',
    [sha256(active), Date.now()+600_000, id, sha256(stale)])
  await unchanged(me(stale), 200)
  await db.query('UPDATE ops.people SET disabled=1 WHERE id=$1', [id])
  await unchanged(login, 403)
  await unchanged(me(active), 200)
  await db.query('UPDATE ops.people SET disabled=0 WHERE id=$1', [id])
  stage = 'staff membership'
  await db.query(`INSERT INTO ops.staff_access VALUES ($1,'["reviewer"]',1,'chief',$2)`, [id, Date.now()])
  await unchanged(login, 401)
  await unchanged(me(active), 200)
  await db.query('DELETE FROM ops.staff_access WHERE account=$1', [id])
  await unchanged(me(active), 200, true)

  stage = 'logout'
  const logout = { Op: 'logout', Token: active, Account: id }
  await unchanged({ ...logout, Account: '' }, 409)
  await unchanged({ ...logout, Account: randomUUID() }, 409)
  const beforeLogout = await evidence(db)
  assert.deepEqual(await run(logout), [guest])
  beforeLogout.sessions = beforeLogout.sessions.filter(row => row.digest !== sha256(active))
  assert.deepEqual(await evidence(db), beforeLogout)
  await unchanged(me(active), 200)
  await db.query('DELETE FROM main.sessions WHERE digest=$1', [sha256(stale)])

  stage = 'last invitation seat'
  await race([signup, { ...signup, Name: 'Pilot58', Password: randomUUID() }], 403, valid.id)
  await unchanged({ ...signup, Name: 'Pilot59' }, 403)

  stage = 'concurrent normalized names'
  await db.query('DELETE FROM ops.invitation_gate')
  await db.query('UPDATE ops.settings SET registration=1 WHERE id=1')
  const publicSignup = { Op: 'register', Name: 'Ｐｉｌｏｔ60', Password: randomUUID(), Consent: termsVersion }
  await race([publicSignup, { ...publicSignup, Name: 'pilot60', Password: randomUUID() }], 409)

  stage = 'public registration and relogin'
  const flow = { Op: 'flow', Name: '天鹅59', Password: randomUUID() + '🦢', Consent: termsVersion }
  const beforeFlow = await evidence(db)
  const flowStart = Date.now()
  assert.deepEqual(await run(flow), [ok])
  verifySignup(beforeFlow, await evidence(db), [flow], flowStart)

  stage = 'seal'
  await db.query('ALTER ROLE ' + user + ' NOLOGIN')
  assert.equal((await db.query('SELECT 1 FROM pg_stat_activity WHERE usename=$1', [user])).rowCount, 0)
  return { tables: imported.verification.tables, restrictedRole: true, importedLogin: true, rotated: true,
    disabled: true, logout: true, invitationWinners: 1, normalizedNameWinners: 1,
    consentRollback: true, sessionRollback: true, relogin: true }
}

// A disposable local fixture only. Neither child output nor failed SQL,
// assertions, passwords, cookies or invitation values reach the console.
const report = console.error
console.error = () => {}
try {
  const summary = await isolated(async root => {
    stage = 'build'
    const open = buildSessionRunner(root)
    stage = 'capture'
    const source = await capture(root)
    stage = 'temporary cluster'
    const result = await frozen(root, () => withPostgres(root, db => rehearse(db, source, open)))
    stage = 'cleanup'
    return result
  })
  console.log(JSON.stringify(summary))
} catch {
  report('Session exercise failed during ' + stage)
  process.exitCode = 1
} finally { console.error = report }
