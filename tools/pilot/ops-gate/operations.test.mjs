import assert from 'node:assert/strict'
import test from 'node:test'
import { exercise, race, work } from './fixture.mjs'
import { compareMenu } from './menu.mjs'

test('seven menu projections match the HTTP read surface and a revoked open form cannot write', () =>
  exercise(async ({ owner, signup, staff, grant, rows }) => {
    const member = await signup('合成用户')
    const actors = { owner, member }
    for (const key of ['editor', 'reviewer', 'support', 'finance', 'auditor']) actors[key] = await staff(key)
    for (const [role, actor] of Object.entries(actors)) await compareMenu(role, actor, member)
    const { editor, reviewer, support } = actors
    const id = (await member.call('feedback', { action: 'create', kind: 'idea', title: '卡片', message: '加入示例' })).id
    const path = 'admin/feedback'
    const open = (await support.call(path + '?item=' + id)).selected
    const claim = { action: 'claim', id, revision: open.revision }
    const state = () => rows('SELECT assigned,status,revision FROM ops.feedback WHERE id=?', id)
    const before = state()
    await grant(support, ['auditor'], 1)
    await support.call(path, claim, 401)
    await support.login()
    await support.call(path, claim, 403)
    await reviewer.call(path, claim, 403)
    assert.deepEqual(state(), before)
    assert.equal(rows('SELECT id FROM ops.audit WHERE target=?', id).length, 0)
    const history = rows("SELECT actorId FROM ops.audit WHERE action='变更团队角色' AND target='Gatesupport'")
    assert.equal(history.length, 2)
    assert(history.every(row => row.actorId === owner.id))

    const candidates = [editor, owner]
    const winner = candidates[await race(...candidates.map(c => c.send(path, claim)))]
    const reply = { id, action: 'reply', message: '已加入', revision: 2 }
    await candidates.find(c => c !== winner).call(path, reply, 409)
    await race(winner.send(path, reply), winner.send(path, reply))
    await winner.call(path, reply, 409)
    const [thread] = state()
    assert(thread.assigned === winner.id && thread.status === 'replied' && thread.revision === 3)
    const audit = rows('SELECT actorId,action FROM ops.audit WHERE target=? ORDER BY id', id)
    assert.deepEqual(audit.map(row => row.action), ['接手反馈', '收到运营回复'])
    assert(audit.every(row => row.actorId === winner.id))
    assert.equal(rows('SELECT id FROM ops.feedback_notes WHERE thread=? AND staff=1', id).length, 1)
    const inbox = await member.call('inbox')
    assert.equal(inbox.items.filter(item => item.target === '#feedback=' + id).length, 1)
  }))

test('simultaneous approval and copyright takedown each leave one decision and one notice per recipient', () =>
  exercise(async ({ owner, guest, signup, staff, rows }) => {
    const reviewer = await staff('reviewer'), editor = await staff('editor')
    const author = await signup('演练作者'), claimant = await signup('合成申请人')
    const { id, version } = await author.call('studio', { action: 'submit', work })
    const decision = { action: 'approve', id, version }
    const judges = [reviewer, editor]
    const approver = judges[await race(...judges.map(c => c.send('admin/review', decision)))]
    await owner.call('admin/review', decision, 409)
    const [review] = rows("SELECT actorId FROM ops.audit WHERE action='通过投稿' AND detail=?", id)
    assert(review?.actorId === approver.id)
    assert.equal(rows("SELECT id FROM ops.audit WHERE action='通过投稿'").length, 1)
    const published = await guest.call('community?item=' + id)
    const notice = await claimant.call('rights', { kind: 'copyright', work: id, subject: '核查署名',
      evidence: 'https://proof.example.invalid/sample', detail: '合成举证材料', confirm: true })
    const ticket = notice.items[0].id
    const hide = { action: 'hide', id: ticket, edition: published.published, reason: '检查授权' }
    await owner.call('admin/cases', { ...hide, edition: hide.edition - 1 }, 409)
    const arbiter = judges[await race(...judges.map(c => c.send('admin/cases', hide)))]
    await owner.call('admin/cases', hide, 409)
    await guest.call('community?item=' + id, undefined, 404)
    assert.equal(rows('SELECT id FROM ops.hidden WHERE id=?', id).length, 1)
    assert.equal(rows('SELECT published FROM ops.editions WHERE id=?', id)[0].published, published.published)
    assert.equal(rows('SELECT version FROM ops.works WHERE id=?', id)[0].version, version + 2)
    const audit = rows("SELECT actorId FROM ops.audit WHERE action='处理申诉与版权请求' AND target=?", ticket)
    assert(audit.length === 1 && audit[0].actorId === arbiter.id)
    const { items } = await claimant.call('rights')
    assert.deepEqual(items[0].timeline.map(item => item.state), ['received', 'hidden'])
    assert.deepEqual((await author.call('inbox')).items.map(row => row.label).sort(), ['作品审核通过', '作品已下架'].sort())
    assert.deepEqual((await claimant.call('inbox')).items.map(row => row.label).sort(),
      ['已收到你的请求', '请求已处理 · 下架资源'].sort())

    // Two reviewers can also choose opposite outcomes on the same version.
    // Neither request order is prescribed. All visible effects must agree
    // with the winner, including the absence of an edition after rejection.
    const title = '第二次核对'
    const next = await author.call('studio', { action: 'submit', work: { ...work, title } })
    const position = await race(
      reviewer.send('admin/review', { action: 'approve', id: next.id, version: next.version }),
      editor.send('admin/review', { action: 'reject', id: next.id, version: next.version, reason: '请补充说明' }),
    )
    const accepted = position === 0
    const [result] = rows('SELECT status,version FROM ops.works WHERE id=?', next.id)
    assert.equal(result.status, accepted ? 'published' : 'rejected')
    assert.equal(result.version, next.version + 1)
    assert.equal(rows('SELECT 1 FROM ops.editions WHERE id=?', next.id).length, Number(accepted))
    const log = rows("SELECT actorId,action FROM ops.audit WHERE target=? AND action IN ('通过投稿','退回投稿')", title)
    assert(log.length === 1 && log[0].actorId === judges[position].id)
    assert.equal(log[0].action, accepted ? '通过投稿' : '退回投稿')
    const sent = (await author.call('inbox')).items.filter(row => row.text.startsWith(title))
    assert.deepEqual(sent.map(row => row.label), [accepted ? '作品审核通过' : '作品需要修改'])
  }))
