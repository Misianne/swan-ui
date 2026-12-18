import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { pickFeedbackRecoveryTarget, shouldRestoreFeedbackFocus } from '../src/site/space/feedback-focus.ts'
import { words } from '../src/site/space/words.ts'
import { copyFor } from '../src/site/space/lex.ts'
import { DEFAULT_LOCALE, localeFromParam, localizedPath } from '../src/site/i18n.ts'

async function mountFeedback(entryName, overrides = {}) {
  const path = new URL('../src/site/space/feedback.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'feedback.tsx', { jsx: { runtime: 'automatic' } })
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
    words,
    copyFor,
    DEFAULT_LOCALE,
    localeFromParam,
    localizedPath,
    pickFeedbackRecoveryTarget,
    shouldRestoreFeedbackFocus,
    feedbackWords: () => ({
      thread: '反馈', search: '搜索', clear: '清除', none: '无匹配', empty: '暂无',
      waiting: '待处理', replied: '已回复', closed: '已结束', filter: '筛选', draft: '草稿',
      team: '团队', previous: '上一页', next: '下一页', tryAgain: '重试', welcome: '欢迎',
      new: '新建', private: '私密', close: '结束', changed: '已更新，请刷新', refresh: '刷新',
      send: '发送', reply: '回复', resolve: '回复并结束',
    }),
    categories: ['idea', 'bug', 'recommend'],
    buildFeedbackQuery: (s, p, q, i) => `${s}:${p}:${q}:${i}`,
    createFeedbackDrafts: () => {
      const m = new Map()
      return { get: k => m.get(k), set: (k, v) => m.set(k, v), delete: k => m.delete(k) }
    },
    createFeedbackNavigation: () => {
      let v = 0
      return { invalidate() { v++ }, beginAction() { const s = ++v; return () => s === v } }
    },
    feedbackDraftKey: (a, s, id) => `swan:studio:${a}:feedback:${s ? 'staff' : 'member'}:${id}`,
    nextStaffSelectionAfterAction: (cur, id, action) =>
      action === 'claim' || action === 'release'
        ? { nextPicked: id, needsRetry: cur === id }
        : { nextPicked: '', needsRetry: cur === '' },
    shortDate: () => '2026-12-18',
    ApiIssue: class ApiIssue extends Error {
      constructor(message, status) {
        super(message)
        this.status = status
      }
    },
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
    window: {
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      innerHeight: 900,
    },
    location: { hash: '' },
    navigator: { platform: 'Win32', userAgent: 'Mozilla/5.0' },
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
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

  const component = runInNewContext(source + '\n' + entryName, scope)
  function render(props) {
    index = 0
    const view = component(props)
    if (view?.props?.ref && !view.props.ref.current) {
      view.props.ref.current = { style: { setProperty() {} }, getBoundingClientRect: () => ({ top: 0 }) }
    }
    for (const run of effects.splice(0)) run()
    return view
  }
  return { render, ApiIssue: scope.ApiIssue }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

test('有效列表优先恢复到下一条或上一条；末页最后一条结束后回退到合法页码', () => {
  assert.deepEqual(
    pickFeedbackRecoveryTarget({ items: [{ id: 'f1' }, { id: 'f3' }], preferredNextId: 'f3', preferredPrevId: 'f1', page: 1, perPage: 12, total: 2 }),
    { kind: 'item', id: 'f3' },
  )
  assert.deepEqual(
    pickFeedbackRecoveryTarget({ items: [], page: 2, perPage: 12, total: 12 }),
    { kind: 'clampPage', nextPage: 1 },
  )
  assert.deepEqual(
    pickFeedbackRecoveryTarget({ items: [], page: 1, perPage: 12, total: 0 }),
    { kind: 'empty' },
  )
})

test('真实 Conversation：输入框 Ctrl+Enter 提交遇 409 失败后，保留文本且 activeElement 恢复回输入框', async () => {
  const body = { tag: 'BODY' }
  const textareaEl = {
    tag: 'TEXTAREA',
    isConnected: true,
    focus() { doc.activeElement = textareaEl },
  }
  const doc = { body, activeElement: textareaEl }
  let rejectApi
  const draftsMap = new Map()
  const drafts = { get: k => draftsMap.get(k), set: (k, v) => draftsMap.set(k, v), delete: k => draftsMap.delete(k) }

  const { render, ApiIssue } = await mountFeedback('Conversation', {
    document: doc,
    api: () => new Promise((_r, rej) => { rejectApi = rej }),
  })

  const row = { id: 'fb-1', kind: 'bug', title: 'T', status: 'open', revision: 1, updated: Date.now(), mine: true, handler: 'staff1', messages: [] }
  const props = {
    locale: 'zh',
    account: 'staff1',
    staff: { account: 'staff1', owner: true, notify() {}, changed() {} },
    member: { name: 'staff1' },
    row,
    drafts,
    reload() {},
    beginAction: () => () => {},
  }

  let view = render(props)
  const ta = elements(view).find(n => n.type === 'textarea')
  ta.props.ref.current = textareaEl
  ta.props.onChange({ currentTarget: { value: '这是一条待提交回复' }, target: { value: '这是一条待提交回复' } })
  view = render(props)

  // 模拟在输入框按 Ctrl+Enter 提交 -> busy=true 禁用 textarea 导致焦点落回 body -> 409 失败
  doc.activeElement = textareaEl
  elements(view).find(n => n.type === 'textarea').props.onKeyDown({
    key: 'Enter',
    ctrlKey: true,
    nativeEvent: { isComposing: false },
    preventDefault() {},
  })
  view = render(props)
  doc.activeElement = body // disabled textarea drops focus to body
  rejectApi(new ApiIssue('版本冲突', 409))
  await new Promise(r => setTimeout(r, 0))
  view = render(props)

  assert.equal(elements(view).find(n => n.type === 'textarea').props.value, '这是一条待提交回复', '409 失败应保留回复文本')
  assert.equal(doc.activeElement, textareaEl, '409 失败后 activeElement 应恢复到输入框而非停在 body')
})

test('真实 FeedbackDesk：同项自动刷新不从输入框抢焦到 .fb-pane；390px 主动移焦到外部按钮后旧列表分支不抢焦', async () => {
  const body = { tag: 'BODY' }
  const textareaEl = { tag: 'TEXTAREA' }
  const externalBtn = { tag: 'BUTTON', id: 'external' }
  const doc = { body, activeElement: textareaEl }

  let paneFocusCount = 0
  let row1FocusCount = 0
  let paneWidth = 600
  const paneEl = {
    get offsetWidth() { return paneWidth },
    contains: node => node === textareaEl,
    focus() { paneFocusCount++; doc.activeElement = paneEl },
    scrollIntoView() {},
    querySelector: () => null,
  }
  const listEl = {
    offsetWidth: 320,
    scrollTop: 0,
    querySelector(sel) {
      if (sel.includes('fb-1')) return { focus() { row1FocusCount++; doc.activeElement = { id: 'row-1' } } }
      return null
    },
  }

  let currentData = {
    page: 1, total: 2, perPage: 12,
    items: [
      { id: 'fb-1', kind: 'bug', title: 'T1', status: 'open', updated: Date.now(), excerpt: 'e1' },
      { id: 'fb-2', kind: 'bug', title: 'T2', status: 'open', updated: Date.now(), excerpt: 'e2' },
    ],
    selected: { id: 'fb-1', kind: 'bug', title: 'T1', status: 'open', updated: Date.now(), revision: 1, messages: [] },
  }

  const { render } = await mountFeedback('FeedbackDesk', {
    document: doc,
    useData: () => ({ data: currentData, failed: false, retry() {} }),
  })

  const drafts = { get() {}, set() {}, delete() {} }
  const props = {
    locale: 'zh',
    account: 'staff1',
    staff: { account: 'staff1', owner: true, refresh: 0, notify() {}, changed() {} },
    member: { name: 'staff1' },
    start: 'all',
    drafts,
  }

  // 1. 首次挂载并选中 fb-1
  let view = render(props)
  elements(view).find(n => n.props?.className === 'fb-pane').props.ref.current = paneEl
  elements(view).find(n => n.props?.className === 'fb-list').props.ref.current = listEl
  elements(view).find(n => n.type === 'button' && n.props['data-id'] === 'fb-1').props.onClick()
  view = render(props)
  assert.equal(paneFocusCount, 1, '首次切入 fb-1 时聚焦 .fb-pane')

  // 2. 用户焦点移入输入框，随后同项 fb-1 发生自动刷新（data 引用变化）-> 不得把焦点拉回 .fb-pane
  doc.activeElement = textareaEl
  currentData = { ...currentData, selected: { ...currentData.selected } }
  view = render(props)
  assert.equal(paneFocusCount, 1, '同项自动刷新不得把焦点拉回 .fb-pane')
  assert.equal(doc.activeElement, textareaEl)

  // 3. 390px 窄屏（paneWidth=0）：用户在等待结束请求时已主动把焦点移到外部按钮 -> 关闭回列表时旧列表分支不得抢焦
  paneWidth = 0
  const conv = elements(view).find(n => (typeof n.type === 'function' ? n.type.name : n.type) === 'Conversation')
  const finishResolve = conv.props.beginAction('resolve')
  doc.activeElement = externalBtn
  finishResolve()
  render(props)
  assert.equal(row1FocusCount, 0, '用户主动移焦到外部按钮后，旧列表分支不得把焦点拉回即将删除的条目')
  assert.equal(doc.activeElement, externalBtn)
})
