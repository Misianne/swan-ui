import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { reconcileDraftAfterSubmit } from '../src/site/space/challenge-submit-state.ts'
import { DEFAULT_LOCALE, localeFromParam, localizedPath } from '../src/site/i18n.ts'

async function mountChallengeDetail(overrides = {}) {
  const path = new URL('../src/site/space/challenges.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'challenges.tsx', { jsx: { runtime: 'automatic' } })
  const slots = []
  const effects = []
  let index = 0

  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  }

  function useEffect(setup, deps) {
    const i = index++
    const old = slots[i]
    if (old && deps?.every((v, j) => v === old.deps[j])) return
    effects.push(() => {
      old?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }

  const jsx = (type, props) => ({ type, props })
  const scope = {
    DEFAULT_LOCALE,
    localeFromParam,
    localizedPath,
    brand: () => 'Swan UI',
    dashboardPath: () => '/dashboard',
    reconcileDraftAfterSubmit,
    useState,
    useEffect,
    useLayoutEffect: useEffect,
    useRef: value => useState(() => ({ current: value }))[0],
    memo: x => x,
    useMemo: fn => fn(),
    useCallback: fn => fn,
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
    ApiIssue: class ApiIssue extends Error {},
    notifyPublication: () => {},
    useData: () => ({ data: undefined }),
    window: {
      setInterval: () => 1,
      clearInterval() {},
      scrollTo() {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
    },
    document: { title: '' },
    ...overrides,
  }

  const source = code
    .replace(/^import .*;$/gm, line => {
      for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
        const key = name.trim().split(' as ').at(-1)
        if (!(key in scope)) scope[key] = key
      }
      return ''
    })
    .replace(/^export /gm, '')

  const component = runInNewContext(source + '\nChallengeDetail', scope)

  function render(props) {
    index = 0
    const view = component(props)
    for (const run of effects.splice(0)) run()
    return view
  }

  return { render }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

function makeChallenge(id, title) {
  const now = Date.now()
  return {
    id,
    slug: id,
    state: 'open',
    title,
    summary: 'summary',
    prompt: 'prompt',
    rule: 'rule',
    starts: now - 3600_000,
    ends: now + 3600_000,
    entries: [],
    entryCount: 0,
    picks: 0,
    theme: 'tide',
  }
}

function makeDesk(accountId) {
  return {
    user: { id: accountId, name: accountId, role: 'member' },
    works: [
      { id: 'work-A', title: '作品 A', published: true, status: 'published', hidden: false, category: 'cards', kind: 'component', updated: 1 },
      { id: 'work-B', title: '作品 B', published: true, status: 'published', hidden: false, category: 'cards', kind: 'component', updated: 2 },
      { id: 'work-C', title: '作品 C', published: true, status: 'published', hidden: false, category: 'cards', kind: 'component', updated: 3 },
    ],
    challengeEntries: [],
  }
}

function getFormControls(view) {
  const form = elements(view).find(n => n.type === 'form')
  const select = elements(form).find(n => n.type === 'SwanSelect')
  const textarea = elements(form).find(n => n.type === 'textarea')
  const submitBtn = elements(form).find(n => n.type === 'GlassButton' && n.props.type === 'submit')
  const feedback = elements(view).find(n => n.type === 'p' && (n.props.role === 'status' || n.props.role === 'alert'))
  return { form, select, textarea, submitBtn, feedback }
}

test('真实 ChallengeDetail：挑战 1 提交 A 延迟期间切至挑战 2 不被禁用，后退回挑战 1 改选 C 并填相同附言，老请求成功不清空 C 与附言', async () => {
  const requests = []
  let resolveFirst
  const { render } = await mountChallengeDetail({
    api: (_url, body, account) => {
      requests.push({ body, account })
      return new Promise(resolve => { resolveFirst = resolve })
    },
  })

  const ch1 = makeChallenge('ch-1', '挑战 1')
  const ch2 = makeChallenge('ch-2', '挑战 2')
  const desk = makeDesk('u1')
  const workIndex = new Map()
  const props1 = { locale: 'zh', challenge: ch1, workIndex, desk, data: desk, reload: async () => {}, onBack: () => {} }
  const props2 = { locale: 'zh', challenge: ch2, workIndex, desk, data: desk, reload: async () => {}, onBack: () => {} }

  // 1. 挑战 1 选 A 并填写附言，发起投稿（请求挂起）
  let view = render(props1)
  view = render(props1)
  let ctl = getFormControls(view)
  ctl.select.props.onValueChange('work-A')
  ctl.textarea.props.onChange({ target: { value: '相同附言内容' }, currentTarget: { value: '相同附言内容' } })
  view = render(props1)
  ctl = getFormControls(view)
  const submitPromise = ctl.form.props.onSubmit({ preventDefault() {} })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].body.challenge, 'ch-1')
  assert.equal(requests[0].body.work, 'work-A')
  assert.equal(requests[0].body.note, '相同附言内容')

  // 2. 切到挑战 2：提交按钮不得被挑战 1 的旧请求禁用
  view = render(props2)
  view = render(props2)
  ctl = getFormControls(view)
  assert.equal(ctl.submitBtn.props.disabled, false, '切到挑战 2 后提交按钮不应被挑战 1 的旧请求禁用')

  // 3. 后退回挑战 1，改选 C 并重新填写和 A 完全相同的附言
  view = render(props1)
  view = render(props1)
  ctl = getFormControls(view)
  ctl.select.props.onValueChange('work-C')
  ctl.textarea.props.onChange({ target: { value: '相同附言内容' }, currentTarget: { value: '相同附言内容' } })
  view = render(props1)

  // 4. 放行挑战 1 的老请求（A）：因为请求代次已过期，C 的选择和相同附言必须完整保留
  resolveFirst({ ok: true })
  await submitPromise
  view = render(props1)
  ctl = getFormControls(view)
  assert.equal(ctl.select.props.value, 'work-C')
  assert.equal(ctl.textarea.props.value, '相同附言内容')
})

test('真实 ChallengeDetail：挑战 1 提交 A 失败后退回来回切换，旧失败响应不显示旧错误；同代次 A 延迟改选 C 保留 C 与新附言', async () => {
  let rejectOld
  let resolveSame
  let callIndex = 0
  const requests = []
  const { render } = await mountChallengeDetail({
    api: (_url, body, account) => {
      requests.push({ body, account })
      callIndex++
      if (callIndex === 1) return new Promise((_r, reject) => { rejectOld = reject })
      return new Promise(resolve => { resolveSame = resolve })
    },
  })

  const ch1 = makeChallenge('ch-1', '挑战 1')
  const ch2 = makeChallenge('ch-2', '挑战 2')
  const desk = makeDesk('u1')
  const workIndex = new Map()
  const props1 = { locale: 'zh', challenge: ch1, workIndex, desk, data: desk, reload: async () => {}, onBack: () => {} }
  const props2 = { locale: 'zh', challenge: ch2, workIndex, desk, data: desk, reload: async () => {}, onBack: () => {} }

  // 1. 挑战 1 提交 A -> 切到挑战 2 -> 切回挑战 1 -> 旧请求失败，不显示旧错误
  let view = render(props1)
  view = render(props1)
  let ctl = getFormControls(view)
  ctl.select.props.onValueChange('work-A')
  ctl.textarea.props.onChange({ target: { value: 'A 的附言' }, currentTarget: { value: 'A 的附言' } })
  view = render(props1)
  const p1 = getFormControls(view).form.props.onSubmit({ preventDefault() {} })
  render(props2)
  render(props1)
  rejectOld(new Error('network fail'))
  await p1
  view = render(props1)
  assert.equal(getFormControls(view).feedback, undefined, '旧代次失败响应不得显示旧错误')

  // 2. 同代次：提交 A（延迟），改选 C 并写新附言，且禁止重复提交；A 成功后保留 C 与新附言
  view = render(props1)
  ctl = getFormControls(view)
  ctl.select.props.onValueChange('work-A')
  ctl.textarea.props.onChange({ target: { value: 'A 的附言' }, currentTarget: { value: 'A 的附言' } })
  view = render(props1)
  const p2 = getFormControls(view).form.props.onSubmit({ preventDefault() {} })
  // 重复提交应被同步拦截
  await getFormControls(view).form.props.onSubmit({ preventDefault() {} })
  assert.equal(requests.length, 2)

  // 发送期间改选 C 并写入新附言
  view = render(props1)
  ctl = getFormControls(view)
  ctl.select.props.onValueChange('work-C')
  ctl.textarea.props.onChange({ target: { value: 'C 的新附言' }, currentTarget: { value: 'C 的新附言' } })
  view = render(props1)

  resolveSame({ ok: true })
  await p2
  view = render(props1)
  ctl = getFormControls(view)
  assert.equal(ctl.select.props.value, 'work-C')
  assert.equal(ctl.textarea.props.value, 'C 的新附言')
})

test('reconcileDraftAfterSubmit：同代次未修改清空、不同代次忽略', () => {
  assert.deepEqual(
    reconcileDraftAfterSubmit(
      { challengeId: 'ch-1', accountId: 'u1', work: 'work-A', note: '附言', epoch: 1 },
      { challengeId: 'ch-1', accountId: 'u1', work: 'work-A', note: '附言', epoch: 1 },
    ),
    { sameContext: true, nextWork: '', nextNote: '' },
  )
  assert.deepEqual(
    reconcileDraftAfterSubmit(
      { challengeId: 'ch-1', accountId: 'u1', work: 'work-A', note: '附言', epoch: 1 },
      { challengeId: 'ch-1', accountId: 'u1', work: 'work-C', note: '附言', epoch: 3 },
    ),
    { sameContext: false, nextWork: 'work-C', nextNote: '附言' },
  )
})
