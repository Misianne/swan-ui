import assert from 'node:assert/strict'
import test from 'node:test'
import { reconcile } from './main-sync.mjs'

const main = 'a'.repeat(40)
const old = 'b'.repeat(40)
const next = 'c'.repeat(40)
const repo = { full_name: 'ithtelab/swan-ui', default_branch: 'main' }
const fork = { full_name: 'contributor/swan-ui', default_branch: 'trunk' }
const bot = { login: 'github-actions[bot]', type: 'Bot' }
const marker = '<!-- swan-main-sync:v1 -->\n'
const note = (id, user = bot, body = marker + '旧提示') => ({ id, user, body })
const check = (id, overrides) => ({
  id, event: 'pull_request', head_sha: next, pull_requests: [{ number: 10 }],
  status: 'completed', conclusion: 'success', ...overrides,
})

function pull(number = 10, sha = old) {
  return {
    number, state: 'open', draft: false, mergeable: true, labels: [],
    base: { ref: 'main', sha: main, repo }, head: { ref: 'feature-' + number, sha, repo },
  }
}

// Each read returns a snapshot, so a simulated push never changes an earlier API response.
function fixture(...pulls) {
  const calls = [], writes = [], unexpected = []
  const comments = {}, files = {}
  for (const pr of pulls) {
    comments[pr.number] = []
    files[pr.number] = []
  }
  const f = {
    main, calls, writes, comments, files, runs: [], behind: { [old]: 2, [next]: 0 },
    labels: pr => pr.labels.map(label => label.name).sort(),
    async run(options) {
      const stats = await reconcile(api, { wait: async () => {}, ...options })
      assert.deepEqual(unexpected, [])
      return stats
    },
  }
  let id = 1000
  async function api(path, method = 'GET', payload) {
    calls.push(path)
    if (method !== 'GET') writes.push([method, path, payload])
    f.before?.(path, method)
    const [route, query] = path.split('?')
    const params = new URLSearchParams(query)
    const [, key, part, label] = route.split('/')
    const pr = pulls.find(p => p.number === Number(key))
    function page(rows) {
      const offset = (Number(params.get('page')) - 1) * 100
      return structuredClone(rows.slice(offset, offset + 100))
    }
    if (method === 'GET') {
      if (route === 'git/ref/heads/main') return { object: { sha: f.main } }
      if (path.startsWith('pulls?state=open&base=main&')) return page(pulls)
      if (route.startsWith('compare/' + main + '...')) return { behind_by: f.behind[route.slice(-40)] }
      if (route === 'pulls/' + key) return structuredClone(pr)
      if (route === 'pulls/' + key + '/files') return page(files[key])
      if (route === 'issues/' + key + '/comments') return page(comments[key])
      if (route === 'actions/workflows/contributions.yml/runs') return { workflow_runs: f.runs }
    }
    if (method === 'PUT' && route === 'pulls/' + key + '/update-branch') {
      return { message: 'Updating pull request branch.' } // 202, not proof of an update
    }
    if (method === 'POST' && route === 'issues/' + key + '/labels') {
      return pr.labels.push(...payload.labels.map(name => ({ name })))
    }
    if (method === 'DELETE' && route === 'issues/' + key + '/labels/' + label) {
      pr.labels = pr.labels.filter(l => l.name !== label)
      return
    }
    if (method === 'POST' && route === 'issues/' + key + '/comments') {
      return comments[key].push(note(++id, bot, payload.body))
    }
    if (method === 'PATCH' && route === 'issues/comments/' + part) {
      const comment = Object.values(comments).flat().find(c => c.id === Number(part))
      comment.body = payload.body
      return
    }
    unexpected.push([method, path])
    throw new Error('Unexpected request')
  }
  return f
}

test('同仓更新锁定原提交，202 后等待新版本，重新比较主线并只认可新提交对应的 PR 检查', async () => {
  const pr = pull(), f = fixture(pr)
  f.runs = [check(1, { head_sha: old }), check(2, { event: 'workflow_dispatch' }),
    check(3, { pull_requests: [{ number: 11 }] }), check(4, { conclusion: 'action_required' })]
  let waits = 0
  const stats = await f.run({ wait() { if (++waits === 2) pr.head.sha = next } })
  assert.deepEqual(stats, { open: 1, behind: 0, conflicts: 0, updated: 1, failed: [] })
  assert.deepEqual(f.writes[0], ['PUT', 'pulls/10/update-branch', { expected_head_sha: old }])
  assert.equal(f.writes.filter(([method]) => method === 'PUT').length, 1)
  const after = f.calls.slice(f.calls.indexOf('pulls/10/update-branch') + 1)
  assert.deepEqual(after.slice(0, 2), ['pulls/10', 'pulls/10'])
  assert.ok(after.includes('compare/' + main + '...' + next + '?per_page=1'))
  assert.ok(after.some(path => path.includes('runs?event=pull_request&head_sha=' + next)))
  assert.match(f.comments[10][0].body, /cccccccc[\s\S]*actions\/runs\/4\).*批准/)
  assert.doesNotMatch(f.comments[10][0].body, /已通过/)
  f.writes.length = 0
  assert.deepEqual((await f.run()).failed, [])
  assert.deepEqual(f.writes, [])
})

test('202 后仍读到原提交时保留落后提示，不重复写分支或引用旧 CI', async () => {
  const f = fixture(pull())
  assert.deepEqual(await f.run(), { open: 1, behind: 1, conflicts: 0, updated: 0, failed: [] })
  assert.equal(f.writes.filter(([method]) => method === 'PUT').length, 1)
  assert.ok(!f.calls.some(path => path.startsWith('actions/')))
  assert.match(f.comments[10][0].body, /尚未确认/)
})

for (const status of [403, 404, 409, 422]) {
  test('更新返回 ' + status + ' 时复读 PR，保留本地同步步骤', async () => {
    const pr = pull(), f = fixture(pr)
    f.before = (_, method) => {
      if (method === 'PUT') throw Object.assign(new Error(), { status })
    }
    assert.deepEqual(await f.run(), { open: 1, behind: 1, conflicts: 0, updated: 0, failed: [] })
    assert.equal(f.calls[f.calls.indexOf('pulls/10/update-branch') + 1], 'pulls/10')
    assert.deepEqual(f.labels(pr), ['needs-sync'])
    assert.match(f.comments[10][0].body, /npm run sync.*git push/)
    assert.equal(f.writes.filter(([method]) => method === 'PUT').length, 1)
  })
}

test('草稿、默认分支、归档、删除、未授权 Fork 和未知可合并性均不自动写分支', async () => {
  for (const patch of [
    { draft: true }, { mergeable: null }, { head: { ref: 'main' } },
    { head: { repo: null } }, { head: { repo: { ...repo, archived: true } } },
    { head: { repo: fork }, maintainer_can_modify: false },
    { head: { repo: fork, ref: 'trunk' }, maintainer_can_modify: true },
  ]) {
    const pr = pull()
    const f = fixture({ ...pr, ...patch, head: { ...pr.head, ...patch.head } })
    assert.deepEqual(await f.run(), { open: 1, behind: 1, conflicts: 0, updated: 0, failed: [] })
    assert.ok(!f.writes.some(([method]) => method === 'PUT'))
    assert.match(f.comments[10][0].body, /npm run sync/)
  }
})

test('冲突只维护机器人的标记评论和相关标签，重复检查不写入，解决后清理', async () => {
  const pr = pull(), f = fixture(pr)
  pr.mergeable = null
  pr.labels = [{ name: 'feature' }, { name: 'overlap' }]
  const others = [
    note(1, { ...bot, type: 'User' }), note(2, { ...bot, login: 'another[bot]' }),
    note(3, bot, '引用 ' + marker), note(4, bot, '其他工作流的提示'),
  ]
  f.comments[10] = [...structuredClone(others), ...Array.from({ length: 96 }, (_, i) => note(i + 5, bot, '讨论')), note(101)]
  const result = await f.run({ wait() { pr.mergeable = false } })
  assert.deepEqual(result, { open: 1, behind: 1, conflicts: 1, updated: 0, failed: [] })
  assert.deepEqual(f.labels(pr), ['feature', 'needs-sync', 'sync-conflict'])
  assert.equal(f.comments[10].length, 101)
  assert.match(f.comments[10].at(-1).body, /冲突/)
  assert.deepEqual(f.comments[10].slice(0, 4), others)
  assert.ok(!f.writes.some(([method]) => method === 'PUT'))
  f.writes.length = 0
  await f.run()
  assert.deepEqual(f.writes, [])
  pr.head.sha = next
  pr.mergeable = true
  f.runs = [check(11)]
  await f.run()
  assert.deepEqual(f.labels(pr), ['feature'])
  assert.equal(f.comments[10].length, 101)
  assert.match(f.comments[10].at(-1).body, /已通过.*审核/)
  assert.doesNotMatch(f.comments[10].at(-1).body, /冲突/)
})

test('dirty 状态保守处理，仿冒评论不阻止新增真实提示，重跑不重复创建', async () => {
  const pr = pull(), f = fixture(pr)
  pr.mergeable_state = 'dirty'
  const spoof = note(1, { login: 'someone', type: 'User' })
  f.comments[10].push(structuredClone(spoof))
  assert.equal((await f.run()).conflicts, 1)
  assert.equal((await f.run()).conflicts, 1)
  assert.deepEqual(f.labels(pr), ['needs-sync', 'sync-conflict'])
  assert.deepEqual(f.comments[10][0], spoof)
  assert.equal(f.comments[10].length, 2)
  assert.ok(f.comments[10][1].body.startsWith(marker))
  assert.deepEqual(f.writes.filter(([, path]) => !path.endsWith('/labels')).map(([method, path]) => [method, path]),
    [['POST', 'issues/10/comments']])
})

test('翻页核对重命名前后路径，按路径去重并双向提醒，不回显文件名', async () => {
  const a = pull(10, next), b = pull(11, main), c = pull(12, next)
  const f = fixture(a, b, c)
  const previous = '@everyone\nUntrusted.md'
  f.files[10] = Array.from({ length: 100 }, (_, i) => ({ filename: 'dir/' + i }))
  f.files[10].push({ filename: 'new', previous_filename: previous, status: 'renamed' },
    { filename: 'moved-again', previous_filename: 'new', status: 'renamed' })
  f.files[11] = [{ filename: previous }, { filename: 'new' }]
  f.files[12] = [{ filename: 'unrelated' }]
  await f.run()
  for (const [pr, peer] of [[a, b], [b, a]]) {
    assert.deepEqual(f.labels(pr), ['overlap'])
    const { body } = f.comments[pr.number][0]
    assert.ok(body.includes('/pull/' + peer.number + '/files'))
    assert.match(body, /2 个路径/)
    assert.doesNotMatch(body, /everyone|Untrusted/)
  }
  assert.deepEqual(f.comments[12], [])
  f.files[11] = []
  await f.run()
  for (const pr of [a, b]) {
    assert.deepEqual(f.labels(pr), [])
    assert.equal(f.comments[pr.number].length, 1)
    assert.match(f.comments[pr.number][0].body, /没有检测到/)
  }
})

test('文件清单不完整时提示人工复核，不断言范围无交叉', async () => {
  const pr = pull(10, next), f = fixture(pr)
  pr.changed_files = 2
  f.files[10] = [{ filename: 'only-one' }]
  f.comments[10].push(note(1))
  await f.run()
  assert.match(f.comments[10][0].body, /不完整/)
  assert.doesNotMatch(f.comments[10][0].body, /没有检测到/)
})

test('达到 GitHub 三千文件上限也提示人工复核，不继续请求不存在的页', async () => {
  const f = fixture(pull(10, next))
  f.files[10] = Array.from({ length: 3000 }, (_, i) => ({ filename: 'large/' + i }))
  assert.deepEqual((await f.run()).failed, [])
  assert.equal(f.calls.filter(path => path.startsWith('pulls/10/files?')).length, 30)
  assert.match(f.comments[10][0].body, /不完整/)
})

test('复读当前提交的检查结果，不引用旧运行或重复评论', async () => {
  const f = fixture(pull(10, next))
  f.comments[10].push(note(1))
  for (const [runs, pattern] of [
    [[check(1, { head_sha: old })], /尚未核实/],
    [[check(2, { status: 'in_progress', conclusion: null })], /运行中/],
    [[check(3, { conclusion: 'failure' })], /未通过/],
    [[check(4)], /已通过.*审核/],
  ]) {
    f.runs = runs
    assert.deepEqual((await f.run()).failed, [])
    assert.equal(f.comments[10].length, 1)
    assert.match(f.comments[10][0].body, pattern)
  }
  assert.deepEqual(f.writes.map(([method, path]) => [method, path]), Array(4).fill(['PATCH', 'issues/comments/1']))
})

test('写入前再次确认 Fork 编辑权限及草稿状态', async () => {
  for (const change of [{ draft: true }, { maintainer_can_modify: false }, { mergeable: null }]) {
    const pr = pull()
    pr.head.repo = fork
    pr.maintainer_can_modify = true
    const f = fixture(pr)
    let reads = 0
    f.before = path => {
      if (path === 'pulls/10' && ++reads === 2) Object.assign(pr, change)
    }
    await f.run()
    assert.deepEqual(f.writes, [])
  }
})

test('检查中主线前移、作者推送、关闭 PR 或切换目标后不写过期状态', async () => {
  for (const change of [
    (pr, f) => { f.main = next },
    pr => { pr.head.sha = next },
    pr => { pr.base.sha = next },
    pr => { pr.state = 'closed' },
  ]) {
    const pr = pull(), f = fixture(pr)
    pr.mergeable = null
    const result = await f.run({ wait() { change(pr, f); pr.mergeable = true } })
    assert.deepEqual(result.failed, [])
    assert.deepEqual(f.writes, [])
  }
  const pr = pull(), f = fixture(pr)
  pr.mergeable = false
  f.before = path => { if (path.startsWith('issues/10/comments?')) pr.head.sha = next }
  assert.deepEqual((await f.run()).failed, [])
  assert.deepEqual(f.writes, [])
})

test('422 后换头或 202 后新提交仍落后时，放弃旧快照', async () => {
  for (const rejected of [true, false]) {
    const pr = pull(), f = fixture(pr)
    f.behind[next] = 1
    f.before = (_, method) => {
      if (method !== 'PUT') return
      pr.head.sha = next
      if (rejected) throw Object.assign(new Error(), { status: 422 })
    }
    assert.deepEqual(await f.run(), { open: 1, behind: 0, conflicts: 0, updated: 0, failed: [] })
    assert.deepEqual(f.writes, [['PUT', 'pulls/10/update-branch', { expected_head_sha: old }]])
  }
})

test('主线 SHA 无效时终止，不拼入后续 API 地址', async () => {
  const f = fixture(pull())
  f.main = 'unexpected/path'
  await assert.rejects(f.run(), /main SHA/)
  assert.deepEqual(f.calls, ['git/ref/heads/main'])
})

test('过滤无效 PR，比较数据异常只隔离该项，限流时停止批次', async () => {
  const pr = pull(11)
  pr.mergeable = false
  const f = fixture(pull(10, 'd'.repeat(40)), pr, pull(12, 'invalid'), { ...pull(13), state: 'closed' },
    { ...pull(14), base: { ref: 'other', repo } }, { ...pull(15), base: { ref: 'main', repo: fork } })
  assert.deepEqual(await f.run(), { open: 2, behind: 1, conflicts: 1, updated: 0, failed: [10] })
  assert.ok(f.writes.every(([, path]) => path.startsWith('issues/11/')))
  const limited = fixture(pull(), pull(11))
  limited.before = (_, method) => {
    if (method === 'PUT') throw Object.assign(new Error('rate limit'), { status: 403, limited: true })
  }
  await assert.rejects(limited.run(), /rate limit/)
  assert.equal(limited.writes.length, 1)
})
