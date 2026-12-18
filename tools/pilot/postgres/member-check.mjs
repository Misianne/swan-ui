import assert from 'node:assert/strict'
import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { migration } from './001.mjs'
import { isolated, sha256 } from './inventory.mjs'
import { buildMemberRunner } from './member-runner.mjs'
import { withPostgres } from './postgres.mjs'

let stage = 'isolation'
const secret = () => randomBytes(32).toString('hex')
const token = () => randomBytes(32).toString('base64url')
const derive = (password, salt) => scryptSync(password, salt, 64, { N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024 })

// Use migration 001 directly in a fresh embedded cluster. No application
// listener, source database, imported user, mail transport or persistent DSN.
async function seed(db, id, password) {
  await db.query(migration)
  const salt = randomBytes(16)
  await db.query(`INSERT INTO main.accounts VALUES
    ($1,'member342','Member342',$2,$3,'{"saved":["trial"]}'),
    ('outside','outside342','Outside342',$4,$5,'{}')`,
  [id, salt, derive(password, salt), randomBytes(16), randomBytes(64)])
  await db.query("INSERT INTO ops.people(id) VALUES ($1),('outside')", [id])
  await db.query("INSERT INTO ops.settings VALUES (1,0,0,'',1)")
  await db.query("INSERT INTO main.sessions VALUES ($1,$2,'outside')", [sha256(token()), Date.now()+600_000])
  await db.query("INSERT INTO ops.emails VALUES ('outside','outside@example.test',1)")
  await db.query('CREATE TABLE public.trial_gate (id text PRIMARY KEY)')
}

// Re-create two sessions and an offline recovery digest only when a previous
// transition revoked them. Later checks compare the entire writable image.
async function authorize(db, id, fixture) {
  fixture.token = token()
  const now = Date.now()
  await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3),($4,$2,$3)',
    [sha256(fixture.token), now+600_000, id, sha256(token())])
  await recovery(db, id)
}

async function recovery(db, id) {
  const now = Date.now()
  await db.query('INSERT INTO ops.member_recovery VALUES ($1,$2,$3,$4,$5)',
    [id, randomBytes(32), now, now+600_000, randomUUID()])
}

async function evidence(db) {
  const rows = async sql => (await db.query(sql)).rows
  return {
    accounts: await rows('SELECT * FROM main.accounts ORDER BY id'),
    sessions: await rows('SELECT * FROM main.sessions ORDER BY digest'),
    people: await rows('SELECT * FROM ops.people ORDER BY id'),
    settings: await rows('SELECT * FROM ops.settings'),
    emails: await rows('SELECT * FROM ops.emails ORDER BY owner'),
    recovery: await rows('SELECT * FROM ops.member_recovery ORDER BY owner'),
    requests: await rows('SELECT * FROM ops.deletion_requests ORDER BY owner'),
    secrets: await rows('SELECT * FROM ops.deletion_secrets ORDER BY owner'),
    audit: await rows('SELECT * FROM ops.audit ORDER BY id'),
    inbox: await rows('SELECT * FROM ops.inbox ORDER BY id'),
  }
}

// Compare all previous rows, including the other synthetic account. Only the
// expected events and credential/session changes can differ after a commit.
function verifyEvents(before, after, id, actions, labels, started) {
  const audit = after.audit.slice(before.audit.length)
  const inbox = after.inbox.slice(before.inbox.length)
  assert.deepEqual(audit.map(row => row.action), actions)
  assert.deepEqual(inbox.map(row => row.label), labels)
  for (const row of audit) {
    assert(row.actorId === id && row.actor === 'Member342' && Number(row.time) >= started)
    assert(!/\d{6}|@|[a-zA-Z0-9_-]{32}/.test(row.detail + row.target))
  }
  for (const row of inbox) {
    assert(row.owner === id && row.kind === 'account' && row.target === '#security' && Number(row.sent) >= started)
    assert(!/\d{6}|@|[a-zA-Z0-9_-]{32}/.test(row.text))
  }
  before.audit.push(...audit)
  before.inbox.push(...inbox)
}

async function rehearse(db, open) {
  stage = 'migration'
  const id = randomUUID()
  const fixture = { password: secret(), next: secret() }
  await seed(db, id, fixture.password)
  await authorize(db, id, fixture)
  stage = 'member privileges'
  const { run, user } = await open(db, id)
  async function unchanged(scenario, input = fixture) {
    stage = scenario
    const before = await evidence(db)
    await run(scenario, input)
    assert.deepEqual(await evidence(db), before)
  }
  async function fault(scenario, table, field) {
    // New rows must fail at COMMIT, after the business logic has run. The
    // identity sequence proves the insert was reached even after rollback.
    stage = scenario
    const sequence = async () => (await db.query('SELECT last_value,is_called FROM ops.' + table + '_id_seq')).rows[0]
    const prior = await sequence()
    await db.query(`ALTER TABLE ops.${table} ADD CONSTRAINT stop_trial FOREIGN KEY ("${field}")
      REFERENCES public.trial_gate(id) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
    try {
      await unchanged(scenario)
      assert.notDeepEqual(await sequence(), prior)
    } finally { await db.query('ALTER TABLE ops.' + table + ' DROP CONSTRAINT stop_trial') }
  }
  async function change(scenario, actions, labels, verify) {
    stage = scenario
    const before = await evidence(db)
    const started = Date.now()
    await run(scenario, fixture)
    const after = await evidence(db)
    verifyEvents(before, after, id, actions, labels, started)
    before.recovery = before.recovery.filter(row => row.owner !== id)
    if (scenario !== 'bind') before.sessions = before.sessions.filter(row => row.account !== id)
    verify(before, after, started)
    assert.deepEqual(after, before)
  }
  const account = image => image.accounts.find(row => row.id === id)
  const person = image => image.people.find(row => row.id === id)
  const bump = (image, n) => { image.settings[0].revision = String(Number(image.settings[0].revision)+n) }

  await unchanged('denied')
  await fault('mailRollback', 'audit', 'actorId')
  await change('bind', ['发送邮箱验证码', '验证绑定邮箱'], ['邮箱验证成功'], (before, after, started) => {
    const row = after.emails.find(item => item.owner === id)
    assert.equal(row.address, 'member342@example.test')
    assert(Number(row.verified) >= started && Number(row.verified) <= Date.now())
    before.emails.unshift(row)
  })
  await recovery(db, id)
  await db.query('UPDATE ops.people SET disabled=1 WHERE id=$1', [id])
  await unchanged('inactive')
  await db.query('UPDATE ops.people SET disabled=0 WHERE id=$1', [id])
  await db.query(`INSERT INTO ops.staff_access VALUES ($1,'["reviewer"]',1,'outside',1)`, [id])
  await unchanged('inactive')
  await db.query('DELETE FROM ops.staff_access WHERE account=$1', [id])
  await fault('passwordRollback', 'inbox', 'owner')
  for (const [scenario, action] of [['password', '修改账号密码'], ['reset', '通过邮箱重设密码']]) {
    if (scenario === 'reset') await unchanged('expiredCode')
    await change(scenario, [action], ['密码已更新'], (before, after) => {
      const original = account(before), current = account(after)
      assert.equal(current.salt.length, 16)
      assert.notDeepEqual(current.salt, original.salt)
      assert.notDeepEqual(current.password_hash, original.password_hash)
      original.salt = current.salt
      original.password_hash = derive(fixture.next, current.salt)
    })
    fixture.password = fixture.next
    fixture.next = secret()
    await authorize(db, id, fixture)
  }

  stage = 'pending settlement'
  await db.query("INSERT INTO ops.settlements(id,seller,amount,sent,state,note) VALUES ('hold',$1,1,1,'pending','')", [id])
  await unchanged('blocked')
  await db.query("DELETE FROM ops.settlements WHERE id='hold'")
  const active = await evidence(db)
  await change('close', ['发送注销验证码', '预约注销账号'], [], (before, after, started) => {
    const request = after.requests[0]
    assert.match(request.deletion, /^[a-f0-9]{32}$/)
    assert.equal(request.token_hash.length, 32)
    assert(Number(request.requested) >= started && Number(request.requested) <= Date.now())
    before.requests.push({ owner: id, deletion: request.deletion, requested: request.requested,
      due: String(Number(request.requested)+86_400_000), token_hash: request.token_hash,
      login: 'member342', name: 'Member342', role: 'user', person_existed: '1', previous_disabled: '0' })
    before.secrets.push({ owner: id, password_hash: account(before).password_hash })
    assert.equal(account(after).password_hash.length, 64)
    assert.notDeepEqual(account(after).password_hash, account(before).password_hash)
    account(before).password_hash = account(after).password_hash
    person(before).disabled = '1'
    bump(before, 1)
  })

  // The original proof never leaves Go. Set a fresh synthetic proof so a
  // matching token must fail both after expiry and after a deferred erasure.
  const pending = (await evidence(db)).requests[0]
  const expired = { ...fixture, token: token() }
  await db.query('UPDATE ops.deletion_requests SET due=1,token_hash=$2 WHERE owner=$1',
    [id, Buffer.from(sha256(expired.token), 'hex')])
  await unchanged('expiredClose', expired)
  await db.query('UPDATE ops.deletion_requests SET requested=$2,due=$3 WHERE owner=$1',
    [id, Date.now()-25*3_600_000, Date.now()+3_600_000])
  await unchanged('expiredClose', expired)
  await db.query('UPDATE ops.deletion_requests SET requested=$2,due=$3,token_hash=$4 WHERE owner=$1',
    [id, pending.requested, pending.due, pending.token_hash])
  await change('restore', ['请求发送撤销注销验证码', '取消注销账号'], ['注销已撤销'], before => {
    account(before).password_hash = account(active).password_hash
    person(before).disabled = '0'
    before.requests = []
    before.secrets = []
    bump(before, 1)
  })

  // Also cover accounts without a matching people row. A temporary disabled
  // placeholder must disappear when restoring with the independent token.
  await authorize(db, id, fixture)
  assert.equal((await db.query('DELETE FROM ops.people WHERE id=$1', [id])).rowCount, 1)
  await change('tokenRestore', ['发送注销验证码', '预约注销账号', '取消注销账号'], ['注销已撤销'], before => bump(before, 2))
  stage = 'seal'
  await db.query('ALTER ROLE ' + user + ' NOLOGIN')
  assert.equal((await db.query('SELECT 1 FROM pg_stat_activity WHERE usename=$1', [user])).rowCount, 0)
  return { restrictedRole: true, simulatedMail: true, bind: true, disabledAndStaffDenied: true, password: true, resetWinners: 1,
    wrongExpiredReplay: true, sessionsRevoked: true, blockedClosure: true, graceHours: 24,
    expiredClosure: true, emailRestore: true, tokenRestore: true, mailRollback: true, passwordRollback: true }
}

const report = console.error
console.error = () => {}
try {
  const summary = await isolated(async root => {
    stage = 'build'
    const open = buildMemberRunner(root)
    stage = 'temporary cluster'
    const result = await withPostgres(root, db => rehearse(db, open))
    stage = 'cleanup'
    return result
  })
  console.log(JSON.stringify(summary))
} catch (error) {
  const location = Number.isInteger(error?.testLine) ? ' (Go test line ' + error.testLine + ')' : ''
  report('Member exercise failed during ' + stage + location)
  process.exitCode = 1
} finally { console.error = report }
