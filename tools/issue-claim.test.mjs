import test from 'node:test'
import assert from 'node:assert/strict'
import { command, processEvent } from './issue-claim.mjs'

const now = Date.parse('2026-12-16T11:00:00Z')
const at = new Date(now).toISOString()
const alice = { login: 'Alice', id: 1, type: 'User' }
const bob = { login: 'Bob', id: 2, type: 'User' }
const bot = { login: 'github-actions[bot]', id: 3, type: 'Bot' }
const comment = (id, user = alice, body = '/claim') => ({ id, user, body, created_at: at, updated_at: at })

function fixture(assignees = [], labels = ['site', assignees.length ? 'claimed' : 'ready']) {
  const issue = { number: 12, state: 'open', locked: false, labels: labels.map(name => ({ name })), assignees }
  const comments = [], calls = []
  const event = c => ({ action: 'created', repository: { full_name: 'ithtelab/swan-ui' }, sender: c.user, issue, comment: c })
  const api = async (method, path, payload) => {
    calls.push([method, path, payload])
    if (method === 'GET') {
      if (path === 'issues/12') return structuredClone(issue)
      if (path.startsWith('issues/12/comments?')) {
        const offset = (Number(new URL('https://test.invalid/' + path).searchParams.get('page')) - 1) * 100
        return comments.slice(offset, offset + 100)
      }
      if (path.startsWith('issues/comments/')) return comments.find(c => c.id === Number(path.split('/').at(-1)))
    }
    if (path === 'issues/12/assignees') {
      assert.equal(payload.assignees.length, 1)
      const name = payload.assignees[0]
      if (method === 'POST') issue.assignees.push([alice, bob].find(u => u.login === name))
      else if (method === 'DELETE') issue.assignees = issue.assignees.filter(u => u.login !== name)
      else assert.fail('unexpected assignment method')
    } else if (path === 'issues/12/labels' && method === 'POST') {
      issue.labels.push(...payload.labels.map(name => ({ name })))
    } else if (path.startsWith('issues/12/labels/') && method === 'DELETE') {
      issue.labels = issue.labels.filter(l => l.name !== path.split('/').at(-1))
    } else if (path === 'issues/12/comments' && method === 'POST') {
      comments.push(comment(comments.at(-1).id + 1, bot, payload.body))
    } else assert.fail(method + ' ' + path)
  }
  const run = (c, request = api) => processEvent(event(c), request, now)
  const send = c => { comments.push(c); return run(c) }
  const state = () => [issue.assignees.map(a => a.login), issue.labels.map(l => l.name)]
  return { issue, comments, calls, api, event, run, send, state }
}

test('只处理整条新留言，不采纳引用、说明、其他账号、机器人、应用或编辑', () => {
  for (const body of ['认领', ' /CLAIM\n', '/claim']) assert.equal(command(comment(1, alice, body)), 'take')
  for (const body of ['释放', ' /Unclaim ']) assert.equal(command(comment(1, alice, body)), 'leave')
  for (const body of ['我来认领', '> /claim', '`/claim`', '    /claim', '\t认领', '/claim @Bob', '/claim\n说明', '/claim\n/unclaim', '认领。', '请释放']) {
    assert.equal(command(comment(1, alice, body)), undefined)
  }
  assert.equal(command(comment(2, bot)), undefined)
  assert.equal(command({ ...comment(3), updated_at: 'later' }), undefined)
  assert.equal(command({ ...comment(4), performed_via_github_app: {} }), undefined)
})

test('拒绝 PR、已关闭、锁定、非源仓库、伪造发言者与非创建事件', async () => {
  const f = fixture()
  const event = f.event(comment(1))
  for (const patch of [{ action: 'edited' }, { repository: { full_name: 'fork/swan-ui' } }, { sender: bob },
    ...[{ pull_request: {} }, { state: 'closed' }, { locked: true }, { number: '12' }].map(v => ({ issue: { ...event.issue, ...v } }))]) {
    assert.deepEqual(await processEvent({ ...event, ...patch }, f.api, now), [])
  }
  assert.deepEqual(f.calls, [])
  f.issue.state = 'closed'
  assert.deepEqual(await processEvent({ ...event, issue: { ...f.issue, state: 'open' } }, f.api, now), [])
  assert.equal(f.calls.length, 1)
})

test('先到者优先，任务启动乱序与重跑不会重复操作，同一排队批次按评论编号处理', async () => {
  const f = fixture()
  const first = comment(10), next = comment(11, bob)
  f.comments.push(next, first)
  assert.deepEqual(await f.run(next), ['take', 'busy'])
  assert.deepEqual(f.state(), [['Alice'], ['site', 'claimed']])
  assert.deepEqual(await f.run(first), [])
  assert.deepEqual(await f.send(comment(18, alice, '认领')), ['already'])
  assert.equal(f.calls.filter(([, path]) => path.endsWith('/assignees')).length, 1)
  assert.deepEqual(await f.send(comment(20, bob, '释放')), ['other'])
  assert.deepEqual(await f.send(comment(22, alice, '/unclaim')), ['leave'])
  assert.deepEqual(f.state(), [[], ['site', 'ready']])
  assert.deepEqual(await f.send(comment(24, bob)), ['take'])
  assert.deepEqual(f.state(), [['Bob'], ['site', 'claimed']])
})

test('新认领与重复认领都提示保护改动、同步主线和新建分支，其他状态不提示', async () => {
  const f = fixture()
  for (const [c, status] of [[comment(10), 'take'], [comment(12), 'already'],
    [comment(14, bob), 'busy'], [comment(16, alice, '释放'), 'leave']]) {
    assert.deepEqual(await f.send(c), [status])
    const { body } = f.comments.at(-1)
    if (status === 'take' || status === 'already') {
      assert.match(body, /先保存本地改动.*仓库根目录.*`npm run sync:check`.*`npm run sync`.*官方 main.*同步成功后再新建分支/)
      assert.ok(body.includes('https://github.com/ithtelab/swan-ui/blob/main/docs/develop.md'))
    } else assert.doesNotMatch(body, /npm run sync/)
  }
})

test('应用代发的完整指令只回复网页操作提示，重复运行不再次留言，也不能释放本人任务', async () => {
  for (const taking of [true, false]) {
    const f = fixture(taking ? [] : [alice])
    const c = { ...comment(7811659670, alice, taking ? '/claim' : '/unclaim'),
      performed_via_github_app: { slug: 'chatgpt-codex-connector' } }
    f.comments.push(c)
    assert.deepEqual(await f.run(c), ['app'])
    assert.match(f.comments.at(-1).body, /应用代发.*未更改.*GitHub 网页.*`\/claim`.*`\/unclaim`/)
    assert.doesNotMatch(f.comments.at(-1).body, /npm run sync/)
    assert.deepEqual(await f.run(c), [])
    assert.deepEqual(f.calls.filter(([m]) => m !== 'GET').map(([, path]) => path), ['issues/12/comments'])
  }
})

test('事件、评论列表或单条评论任一标注应用代发即可阻止指派', async () => {
  for (const source of ['event', 'list', 'live']) {
    const f = fixture()
    const c = comment(10)
    const app = { ...c, performed_via_github_app: {} }
    f.comments.push(source === 'list' ? app : c)
    const result = await f.run(source === 'event' ? app : c, async (method, path, data) => {
      if (path === 'issues/comments/10') return source === 'live' ? app : c
      return f.api(method, path, data)
    })
    assert.deepEqual(result, ['app'])
    assert.deepEqual(f.state(), [[], ['site', 'ready']])
    assert.deepEqual(await f.run(c), [])
  }
})

test('排队的应用提示按留言顺序回执，不抢占或跳过其他人的认领，不回复无效内容', async () => {
  const f = fixture()
  const app = { ...comment(11, bob), performed_via_github_app: {} }
  f.comments.push(app, comment(10), { ...app, id: 12, body: '> /claim' }, { ...app, id: 13, updated_at: 'later' })
  assert.deepEqual(await f.send(comment(14, bob)), ['take', 'app', 'busy'])
  assert.deepEqual(f.state(), [['Alice'], ['site', 'claimed']])
  assert.deepEqual(await f.run(app), [])
})

test('多负责人仅移除本人，不改变其他标签；空标签的新任务可直接认领', async () => {
  const f = fixture([alice, bob], ['site', 'bug', 'claimed'])
  assert.deepEqual(await f.send(comment(10, alice, '/unclaim')), ['shared'])
  assert.deepEqual(f.state(), [['Bob'], ['site', 'bug', 'claimed']])
  const g = fixture([], [])
  await g.send(comment(15))
  assert.deepEqual(g.state(), [['Alice'], ['claimed']])
})

test('合并排队时跳过编辑、删除和过期指令，翻页读取并忽略用户伪造的回执', async () => {
  const f = fixture()
  f.comments.push(...Array.from({ length: 100 }, (_, i) => comment(i + 1, bob, 'discussion')))
  const expired = new Date(now - 3600000).toISOString()
  f.comments.push({ ...comment(101, bob), created_at: expired, updated_at: expired },
    { ...comment(102, bob), updated_at: 'later' }, comment(103, bob, '<!-- swan-claim-v1:999 -->\nOK'), comment(104))
  assert.deepEqual(await f.send(comment(105, bob, '什么是 /claim')), ['take'])
  assert.deepEqual(f.state(), [['Alice'], ['site', 'claimed']])
  assert.deepEqual(await f.run(comment(110, bob, '释放')), [])
  assert.equal(f.comments.at(-1).user.type, 'Bot')
})

test('维护者并发指派时仅回退自己的新增，不覆盖其他负责人', async () => {
  const f = fixture()
  f.comments.push(comment(10))
  assert.deepEqual(await f.run(f.comments[0], async (method, path, data) => {
    if (method === 'POST' && path.endsWith('/assignees')) f.issue.assignees.push(bob)
    return f.api(method, path, data)
  }), ['busy'])
  assert.deepEqual(f.issue.assignees, [bob])
})

test('GitHub 忽略指派请求时，拒绝伪报成功，不修改标签', async () => {
  const f = fixture()
  f.comments.push(comment(10))
  assert.deepEqual(await f.run(f.comments[0], async (method, path, data) => {
    if (method === 'POST' && path.endsWith('/assignees')) return
    return f.api(method, path, data)
  }), ['failed'])
  assert.deepEqual(f.state(), [[], ['site', 'ready']])
  assert.match(f.comments.at(-1).body, /未能确认/)
})

const unavailable = () => Object.assign(new Error('HTTP 503'), { transient: true })

test('读取遇到短暂故障退避两次后恢复，权限与持续故障不无限重试', async () => {
  for (const outcome of ['recover', 'permission', 'outage']) {
    const f = fixture()
    const c = comment(10)
    f.comments.push(c)
    const waits = []
    let attempts = 0
    const run = processEvent(f.event(c), async (...args) => {
      attempts++
      if (outcome === 'permission') throw new Error('HTTP 403')
      if (outcome === 'outage' || attempts <= 2) throw unavailable()
      return f.api(...args)
    }, now, ms => waits.push(ms))
    if (outcome === 'recover') assert.deepEqual(await run, ['take'])
    else {
      await assert.rejects(run, /HTTP/)
      assert.equal(attempts, outcome === 'permission' ? 1 : 3)
      assert.equal(f.calls.length, 0)
    }
    assert.deepEqual(waits, outcome === 'permission' ? [] : [1000, 2000])
  }
})

test('指派、退出、添加和移除标签、回执写入后丢失响应只回读一次，不重复写', async () => {
  for (const taking of [true, false]) {
    const f = fixture(taking ? [] : [alice])
    const c = comment(10, alice, taking ? '/claim' : '/unclaim')
    f.comments.push(c)
    const result = await processEvent(f.event(c), async (method, ...args) => {
      const value = await f.api(method, ...args)
      if (method !== 'GET') throw unavailable()
      return value
    }, now, async () => {})
    assert.deepEqual(result, [taking ? 'take' : 'leave'])
    assert.equal(f.calls.filter(([m]) => m !== 'GET').length, 4)
    assert.equal(f.comments.length, 2)
    assert.deepEqual(f.state(), taking ? [['Alice'], ['site', 'claimed']] : [[], ['site', 'ready']])
  }
})

test('指派未写入才重试，已有他人接手时保留负责人；回执状态不明确时停止', async () => {
  for (const outcome of ['retry', 'occupied', 'receipt']) {
    const f = fixture()
    const c = comment(10)
    f.comments.push(c)
    let attempts = 0
    const run = processEvent(f.event(c), async (method, path, body) => {
      const target = outcome === 'receipt' ? '/comments' : '/assignees'
      if (method === 'POST' && path.endsWith(target) && ++attempts === 1) {
        if (outcome === 'occupied') f.issue.assignees.push(bob)
        throw unavailable()
      }
      return f.api(method, path, body)
    }, now, async () => {})
    if (outcome === 'retry') assert.deepEqual(await run, ['take'])
    else if (outcome === 'occupied') {
      assert.deepEqual(await run, ['failed'])
      assert.deepEqual(f.issue.assignees, [bob])
    } else await assert.rejects(run, /503/)
    assert.equal(attempts, outcome === 'retry' ? 2 : 1)
  }
})
