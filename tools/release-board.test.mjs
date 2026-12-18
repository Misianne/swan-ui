import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { calculate, live, markdown, refresh, replaceBoard, run } from './release-board.mjs'

const repo = 'ithtelab/swan-ui'
const url = 'https://github.com/' + repo + '/issues/337'
const start = '<!-- swan-v1:start -->'
const end = '<!-- swan-v1:end -->'
const original = ['人工排期 $&', start, '先前统计', end, '保留人工验收说明 $1', ''].join('\r\n')
const input = (...issues) => ({
  repository: repo, issues, milestones: [5, 6, 7, 8, 9, 10].map(number => ({
    number, title: '阶段 ' + number, dueOn: '2027-01-' + (number + 10) + 'T00:00:00Z',
  })),
})
const issue = (number, options = {}) => ({
  number, title: '任务 ' + number, milestone: 5, labels: ['v1.0', 'ready'],
  state: 'OPEN', stateReason: null, assignees: [], pullRequests: [], ...options,
})
const pr = (number, options = {}) => ({ number, state: 'OPEN', repository: repo, isDraft: false, ...options })
const closed = { state: 'CLOSED', stateReason: 'COMPLETED' }

test('scope, deduplication, dates, completion evidence and P0 totals', () => {
  const board = calculate(input(
    issue(337), issue(2, { labels: ['总览', 'v1.0'] }), issue(3, { labels: ['P0'] }),
    issue(4, { milestone: null }), issue(5, { milestone: 4 }), issue(6, { milestone: 11 }),
    issue(7, { __typename: 'PullRequest' }), issue(8, { pull_request: {} }),
    issue(9, { ...closed, stateReason: 'NOT_PLANNED' }), issue(10, { ...closed, stateReason: 'DUPLICATE' }),
    issue(11, { ...closed, labels: ['v1.0', 'duplicate'] }), issue(12, { ...closed, labels: ['v1.0', 'wontfix'] }),
    issue(13), issue(13), issue(14, { ...closed, stateReason: null, labels: ['v1.0', 'P0'] }),
    issue(15, { ...closed, milestone: 10, labels: ['v1.0', 'P0'], pullRequests: [pr(100, { state: 'MERGED' })] }),
  ))
  assert.deepEqual(board.issues.map(i => i.number), [13, 14, 15])
  assert.deepEqual(board.counts, {
    total: 3, openP0: 1, ready: 1, claimed: 0, review: 0, verifying: 0, blocked: 0, unknown: 1, done: 1,
  })
  assert.equal(board.milestones.length, 6)
  assert.deepEqual(board.milestones.map(m => m.counts.total), [2, 0, 0, 0, 0, 1])
  assert.equal(board.milestones[5].counts.done, 1)
  assert.equal(board.dueOn, '2027-01-20')
  const text = markdown(board)
  for (const m of board.milestones) assert.ok(text.includes(m.url + ') | ' + m.dueOn))
  assert.match(text, /全部里程碑.*2027-01-20 \| 1 \/ 3 \| 1/)
  assert.match(text, /未认领 1 · 已认领 0 · 待审核 0 · 验收中 0 · 待前置 0 · 待核对 1/)
  assert.match(text, /当前任务 1 项 · 其中 P0 1 项/)
  assert.match(text, /<summary>可认领任务 1 项<\/summary>/)
  assert.match(text, /<details>[\s\S]*\/pull\/100\)[\s\S]*<\/details>/)
  assert.ok(text.indexOf('/issues/14)') < text.indexOf('/issues/13)'))
  assert.deepEqual(calculate(JSON.parse(JSON.stringify(board))), board)
})

test('status precedence, report labels, linked ready PRs, drafts, merges and stale assignment labels', () => {
  const assigned = { assignees: ['alice'] }
  const labels = (...list) => ['v1.0', ...list]
  const board = calculate(input(
    issue(1, { labels: labels('待前置', '验收中'), pullRequests: [pr(21)] }),
    issue(2, { labels: labels('验收中', '待审核'), pullRequests: [pr(22)] }),
    issue(3, { labels: labels('待审核') }),
    issue(4, { ...assigned, pullRequests: [pr(24), pr(24), pr(25, { isDraft: true })] }),
    issue(5, { ...assigned, pullRequests: [pr(26, { isDraft: true })] }),
    issue(6, { ...assigned, pullRequests: [pr(27, { state: 'MERGED' })] }),
    issue(7, { body: 'Closes #7', pullRequests: [pr(28, { repository: 'other/swan-ui' }), pr(29, { state: 'CLOSED' })] }),
    issue(8, { labels: labels('ready', 'claimed') }),
    issue(9, { labels: labels('ready', 'maintainer') }),
    issue(10, { ...assigned, stateReason: 'REOPENED' }),
    issue(11, { ...closed, labels: labels('待前置') }),
    issue(12, { pullRequests: [pr(30, { isDraft: true })] }),
  ))
  assert.deepEqual(board.issues.map(i => i.status), [
    'blocked', 'verifying', 'review', 'review', 'claimed', 'verifying', 'ready',
    'unknown', 'unknown', 'claimed', 'done', 'unknown',
  ])
  assert.equal(board.issues[3].pullRequests.length, 2)
  const text = markdown(board)
  assert.match(text, /#24 就绪.*#25 草稿/)
  assert.match(text, /#27 已合并/)
  assert.match(text, /#29 未合并关闭/)
  assert.match(text, /\[alice\]\(https:\/\/github.com\/alice\)/)
  assert.doesNotMatch(text, /Closes|pull\/28|other\/swan-ui/)
})

test('untrusted data cannot introduce Markdown, mentions, control characters or off-site links', () => {
  const evil = 'a\r\n|![](https://bad.invalid) @admin <img> ［x］\u001b\u202e ' + end
  const data = input(issue(5, { title: evil, url: 'javascript:foo', pullRequests: [pr(20, { url: 'file:bad' })] }))
  data.milestones[0].title = evil
  data.counts = { total: 200 }
  const text = markdown(calculate(data))
  assert.doesNotMatch(text, /@admin|<img>|javascript:|file:|https:\/\/bad|<!--|\u001b|\u202e/)
  assert.match(text, /已完成 0 \/ 1/)
  assert.match(text, /swan-ui\/issues\/5\)/)
  assert.match(text, /swan-ui\/pull\/20\)/)
  assert.throws(() => calculate(input(issue(2, { assignees: ['x](https://bad)'] }))))
  assert.throws(() => calculate(input(issue(3, { pullRequests: [pr('../foo')] }))))
  assert.throws(() => calculate(input(issue(4), issue(4, { title: '冲突' }))), /冲突/)
  assert.throws(() => calculate({ ...input(), milestones: [] }), /里程碑/)
  data.milestones[0].dueOn = '2027-02-30'
  assert.throws(() => calculate(data))
})

test('long boards preserve exact counts and links while keeping complete rows within the issue limit', () => {
  const board = calculate(input(...Array.from({ length: 800 }, (_, i) => issue(1000 + i, { title: '🦢'.repeat(300) }))))
  const text = markdown(board)
  assert.ok(text.length < 48000 && text.isWellFormed())
  assert.match(text, /已完成 0 \/ 800/)
  const shown = text.match(/\/issues\/\d+\)/g).length
  assert.equal(shown + Number(text.match(/另有 (\d+) 项/)[1]), 800)
})

test('the JSON command round-trips offline without gh or a trusted filename', t => {
  const dir = mkdtempSync(join(tmpdir(), 'swan-board-'))
  const file = join(dir, '任务 $&.json')
  const offline = () => assert.fail('unexpected API call')
  const board = calculate(input(issue(1)))
  writeFileSync(file, '\ufeff' + JSON.stringify(board))
  t.after(() => { unlinkSync(file); rmdirSync(dir) })
  assert.deepEqual(JSON.parse(run(['--file', file, '--json'], offline)), board)
  assert.equal(run(['--file', file], offline), markdown(board))
  for (const args of [
    ['--write', '--file', file], ['--file', file, '--check'], ['--json', '--write'],
    ['--write', '--check'], ['--file', '--write'], ['--repo', 'other/name'],
  ]) assert.throws(() => run(args, offline), /node tools\/release-board/)
  writeFileSync(file, 'private-marker')
  assert.throws(() => run(['--file', file], offline), error => !/private-marker|任务/.test(error.message))
})

const connection = nodes => ({ nodes, pageInfo: { hasNextPage: false } })
function page(numbers = [1], total = numbers.length, next = null) {
  const nodes = numbers.map(number => ({
    ...issue(number), milestone: { number: 5 }, labels: connection([{ name: 'v1.0' }, { name: 'ready' }]),
    assignees: connection([]), prs: connection([{ ...pr(80), repository: { nameWithOwner: repo } }]),
  }))
  return { data: { repository: {
    id: 'R_kgDOWVVDOw', nameWithOwner: repo,
    ...Object.fromEntries(input().milestones.map(m => ['m' + m.number, m])),
    issues: { nodes, totalCount: total, pageInfo: { hasNextPage: !!next, endCursor: next } },
  } } }
}
function index(body = original) {
  return { data: {
    viewer: { login: 'ithtelab', id: 'U_kgDOBmd89Q' },
    repository: {
      id: 'R_kgDOWVVDOw', nameWithOwner: repo, viewerPermission: 'ADMIN',
      issue: {
        url, id: 'I_kwDOWVVDO88AAAABptYSBw', number: 337, author: { login: 'ithtelab' },
        state: 'OPEN', updatedAt: '2026-12-18T00:00:00Z', body,
      },
    },
  } }
}

test('reads all issue pages, rejects drift, incomplete results and GitHub errors', () => {
  const cursor = 'cursor" query { other }'
  const calls = []
  const board = live(payload => {
    calls.push(payload.variables.after)
    assert.match(payload.query, /closedByPullRequestsReferences\(first:100, includeClosedPrs:true\)/)
    assert.ok(!payload.query.includes(cursor))
    return calls.length === 1 ? page([1], 2, cursor) : page([2], 2)
  })
  assert.deepEqual(calls, [null, cursor])
  assert.equal(board.counts.review, 2)
  const short = page()
  short.data.repository.issues.nodes[0].prs.pageInfo.hasNextPage = true
  const missing = page()
  delete missing.data.repository.m6
  for (const broken of [
    [short], [missing], [page([1], 2)], [{ ...page(), errors: [{ message: 'failure' }] }],
    [page([1], 2, 'next'), page([1], 2)], [page([1], 2, 'next'), page([2], 3)],
    [page([1], 3, 'next'), page([2], 3, 'next')],
  ]) assert.throws(() => live(() => broken.shift()))
})

test('only the uniquely delimited region changes, including on CRLF input', () => {
  const expected = original.replace('先前统计', '\r\nA\r\nB\r\n')
  assert.equal(replaceBoard(original, 'A\nB'), expected)
  assert.equal(replaceBoard(expected, 'A\nB'), expected)
  for (const body of ['', start, end, end + '\n' + start, original + start, original + end,
    'abc' + start + '\n' + end, start + '\n' + end + 'abc']) {
    assert.throws(() => replaceBoard(body, 'new'), /标记/)
  }
  assert.throws(() => replaceBoard(original, start), /标记/)
  assert.throws(() => replaceBoard(original, 'a'.repeat(64000)), /过长/)
})

// This fake only accepts read queries. Any unexpected write fails the test.
function reads(...responses) {
  return payload => {
    assert.match(payload.query, /^query/)
    assert.ok(responses.length > 0)
    return responses.shift()
  }
}

test('read-only verification detects stale boards and never requires maintainer access', () => {
  const current = index(replaceBoard(original, markdown(live(reads(page())))))
  current.data.viewer.login = 'reader'
  current.data.repository.viewerPermission = 'READ'
  assert.match(run(['--check'], reads(current, page())), /一致/)
  assert.throws(() => run(['--check'], reads(index(), page())), /不一致/)
  assert.equal(JSON.parse(run(['--json'], reads(page()))).counts.review, 1)
  assert.equal(run([], reads(page())), markdown(live(reads(page()))))
})

test('refuses a fork, changed identity, untrusted issue, empty board, failed reads or concurrent edits', () => {
  for (const mutate of [
    d => { d.viewer.login = 'other' }, d => { d.viewer.id = 'other' },
    d => { d.repository.viewerPermission = 'WRITE' }, d => { d.repository.id = 'fork' },
    d => { d.repository.nameWithOwner = 'fork/swan-ui' }, d => { d.repository.issue.url += '1' },
    d => { d.repository.issue.id = 'other' }, d => { d.repository.issue.state = 'CLOSED' },
  ]) {
    const changed = index()
    mutate(changed.data)
    assert.throws(() => refresh(reads(changed), true), /官方/)
    assert.throws(() => refresh(reads(index(), page(), changed), true), /官方/)
  }
  assert.throws(() => refresh(reads(index(), page([])), true), /为空/)
  assert.throws(() => refresh(reads(index(), page([337])), true), /为空/)
  assert.throws(() => refresh(reads(index(), null), true), /错误/)
  assert.throws(() => refresh(reads(index('人工正文'), page()), true), /标记/)
  const edited = index()
  edited.data.repository.issue.updatedAt = '2026-12-18T00:00:01Z'
  for (const changed of [edited, index('新增说明\n' + original)]) {
    assert.throws(() => refresh(reads(index(), page(), changed), true), /编辑/)
  }
})

test('an authorized mock writes just the new body once and skips unchanged results', () => {
  const expected = replaceBoard(original, markdown(live(reads(page()))))
  const read = reads(index(), page(), index())
  const writes = []
  const result = refresh(payload => {
    if (payload.query) return read(payload)
    writes.push(payload)
    return { html_url: url, body: payload.body }
  }, true)
  assert.match(result, /已刷新/)
  assert.deepEqual(writes, [{ body: expected }])
  assert.match(refresh(reads(index(expected), page()), true), /一致/)
  const retry = reads(index(), page(), index())
  let patches = 0
  assert.throws(() => refresh(payload => {
    if (payload.query) return retry(payload)
    patches++
    return {}
  }, true), /未确认/)
  assert.equal(patches, 1)
})
