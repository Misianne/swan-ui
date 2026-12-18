import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { exercise, work } from './fixture.mjs'

test('three analytics counters respect DNT, GPC, opt-out and the Beijing 90-day boundary through restore', async t => {
  const midnight = Date.parse('2031-01-02T00:00:00+08:00')
  t.mock.timers.enable({ apis: ['Date'], now: midnight - 1 })
  await exercise(async ({ guest, owner, signup, rows, inspect, restore }) => {
    const author = await signup('统计作者')
    const post = await author.call('studio', { action: 'submit', work })
    await owner.call('admin/review', { action: 'approve', id: post.id, version: post.version })
    const tables = ['pageviews', 'engagement', 'creator_activity']
    const counters = () => tables.map(name => rows('SELECT * FROM ops.' + name + ' ORDER BY day'))
    const track = async headers => {
      await guest.call('visit', { path: '/', mobile: false, start: true }, 204, headers)
      await guest.call('engagement', { area: 'components', event: 'found' }, 204, headers)
      await guest.call('work-event', { item: post.id, event: 'view' }, 204, headers)
    }
    await track({ dnt: '1' })
    await track({ 'sec-gpc': '1' })
    assert.deepEqual(counters(), [[], [], []])
    await track()
    const before = counters()
    assert.deepEqual(before.map(([row]) => row.day), Array(3).fill('2031-01-01'))
    assert.deepEqual(before.map(([row]) => row.views ?? row.n), [1, 1, 1])
    assert.deepEqual(before.map(([row]) => Object.keys(row).sort()), [
      ['day', 'device', 'path', 'starts', 'views'], ['area', 'day', 'event', 'n'], ['copies', 'day', 'views', 'work'],
    ])
    const settings = analytics => owner.call('admin/settings', { analytics, registration: true, announcement: '' })
    await settings(false)
    await track()
    assert.deepEqual(counters(), before)
    // The disabled collection path must not clear retained history or
    // extend the lifetime of older rows when the store is reopened.
    inspect(db => {
      for (const date of ['2030-10-04', '2030-10-05']) {
        db.prepare("INSERT INTO ops.pageviews VALUES(?,'/','desktop',2,1)").run(date)
        db.prepare("INSERT INTO ops.engagement VALUES(?,'components','found',2)").run(date)
        db.prepare('INSERT INTO ops.creator_activity VALUES(?,?,2,0)').run(post.id, date)
      }
    })
    t.mock.timers.setTime(midnight)
    await restore()
    assert.equal((await guest.call('publication')).analytics, false)
    await track()
    const after = counters()
    for (const group of after) {
      assert.deepEqual(group.map(row => row.day), ['2030-10-05', '2031-01-01'])
      assert.deepEqual(group.map(row => row.views ?? row.n), [2, 1])
    }
    await owner.login()
    await author.login()
    const engagement = await owner.call('admin/engagement?days=90')
    assert(!engagement.enabled && engagement.start === '2030-10-05' && engagement.end === '2031-01-02')
    const { series, enabled } = await author.call('insights?item=' + post.id + '&days=90')
    assert(!enabled && series.length === 90 && series[0].views === 2 && series.at(-1).views === null)
    await settings(true)
    await track()
    for (const group of counters()) {
      assert.equal(group.at(-1).day, '2031-01-02')
      assert.deepEqual(group.map(row => row.views ?? row.n), [2, 1, 1])
    }
  })
})

test('staff exports only their own material, pending deletion can be cancelled or finalized after restore', () =>
  exercise(async ({ guest, owner, staff, signup, rows, inspect, restore }) => {
    const operator = await staff('support')
    const reporter = await signup('第二位成员')
    const secret = randomUUID(), own = randomUUID()
    const send = (c, message) => c.call('feedback', { action: 'create', kind: 'idea', title: '排版', message })
    const a = await send(operator, own), b = await send(reporter, secret)
    const claim = id => ({ action: 'claim', id, revision: 1 })
    await operator.call('admin/feedback', claim(a.id), 403)
    await operator.call('admin/feedback', claim(b.id))
    await owner.call('admin/feedback', { action: 'reply', id: a.id, revision: 1, message: '已核对' })
    const ticket = (await operator.call('rights', { kind: 'privacy', subject: '导出范围', detail: own, confirm: true })).items[0]
    await operator.close(409)
    await owner.call('admin/cases', { action: 'answer', id: ticket.id, reason: '仅含本人记录' })
    const board = await operator.call('boards', { action: 'create', title: '样本项目板' })
    const shared = await operator.call('boards', { action: 'share', id: board.id, revision: board.revision })
    const token = shared.sharePath.split('=').at(-1)
    assert(/^[a-f0-9]{48}$/.test(token))
    const recovery = await operator.account('recoveryKey')
    assert(recovery.key)
    await operator.account('export', { password: randomUUID() }, 403)
    const data = await operator.account('export')
    assert.deepEqual(data.feedback.map(row => row.id), [a.id])
    assert.deepEqual(data.feedback[0].notes.map(row => row.message), [own, '已核对'])
    assert.deepEqual(data.tickets.map(row => row.id), [ticket.id])
    assert.deepEqual(data.tickets[0].timeline.map(row => row.state), ['received', 'answered'])
    assert.deepEqual(data.projectBoards.map(row => row.id), [board.id])
    const json = JSON.stringify(data)
    for (const value of [reporter.id, owner.id, secret, b.id, token, recovery.key]) assert(!json.includes(value))
    assert(!/"(password_hash|password|salt|assigned|reviewer|handler|cancelToken|share_token|digest|token_hash|demoCode|demoResetCode)":/.test(json))

    const pending = async () => {
      const { signedOut, pending } = await operator.close()
      assert(signedOut && pending.graceHours === 24 && pending.cancelToken.length >= 32)
      await restore()
      assert.equal((await owner.call('me')).user, null)
      assert.equal((await operator.call('me')).user, null)
      assert.equal(rows('SELECT * FROM main.sessions').length, 0)
      assert.equal(rows('SELECT owner FROM ops.member_recovery WHERE owner=?', operator.id).length, 0)
      assert.equal(rows('SELECT owner FROM ops.deletion_secrets WHERE owner=?', operator.id).length, 1)
      await owner.login()
      assert.equal((await owner.call('admin/feedback?scope=all&q=' + a.id)).total, 0)
      return { action: 'cancelClose', token: pending.cancelToken }
    }
    const cancel = await pending()
    assert((await guest.call('reset', cancel)).restored)
    await guest.call('reset', cancel, 400)
    assert.equal((await operator.call('me')).user, null)
    await operator.login()
    assert.equal((await operator.call('admin/feedback?item=' + b.id)).selected.mine, true)
    assert.equal((await operator.account('export')).feedback[0].notes[0].message, own)
    const late = await pending()
    inspect(db => db.prepare('UPDATE ops.deletion_requests SET due=0 WHERE owner=?').run(operator.id))
    await guest.call('policy')
    await guest.call('reset', late, 400)
    for (const [table, field, value] of [
      ['main.accounts', 'id'], ['ops.people', 'id'], ['ops.staff_access', 'account'], ['ops.inbox', 'owner'],
      ['ops.deletion_requests', 'owner'], ['ops.deletion_secrets', 'owner'], ['ops.project_boards', 'owner'],
      ['ops.feedback', 'owner'], ['ops.feedback_notes', 'thread', a.id], ['ops.case_events', 'caseId', ticket.id],
      ['ops.cases', 'owner'], ['ops.audit', 'actorId'],
    ]) assert.equal(rows('SELECT 1 FROM ' + table + ' WHERE ' + field + '=?', value ?? operator.id).length, 0, table)
    const [remaining] = rows('SELECT * FROM ops.feedback WHERE id=?', b.id)
    assert(remaining.owner === reporter.id && remaining.assigned === null && remaining.status === 'open')
    assert.equal(remaining.revision, 3)
    assert.equal(rows("SELECT id FROM ops.audit WHERE actorId='closed' AND action='接手反馈'").length, 1)
    const auditCount = rows('SELECT count(*) n FROM ops.audit')[0].n
    await guest.call('policy')
    assert.equal(rows('SELECT count(*) n FROM ops.audit')[0].n, auditCount)
    assert.equal(rows('SELECT revision FROM ops.feedback WHERE id=?', b.id)[0].revision, 3)
    await restore()
    await guest.call('reset', late, 400)
    assert.equal(rows('SELECT id FROM main.accounts WHERE id=?', operator.id).length, 0)
    assert.equal(rows('SELECT id FROM ops.feedback WHERE id=?', a.id).length, 0)
    assert.equal(rows('SELECT revision FROM ops.feedback WHERE id=?', b.id)[0].revision, 3)
    await reporter.login()
    assert.equal((await reporter.call('feedback')).selected.messages[0].message, secret)
  }))
