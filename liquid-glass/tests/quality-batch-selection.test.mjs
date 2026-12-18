import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'

const source = readFileSync(new URL('../src/site/ops/quality.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'quality.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

class ApiIssue extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function makeItem(index, overrides = {}) {
  const id = `q-${String(index).padStart(2, '0')}`
  return {
    id,
    kind: 'metadata',
    kindLabel: '信息缺口',
    subtype: 'source',
    severity: 'medium',
    severityLabel: '中',
    status: 'open',
    statusLabel: '待处理',
    active: true,
    targets: [],
    assignee: null,
    title: `质量事项 ${String(index).padStart(2, '0')}`,
    summary: `质量摘要 ${index}`,
    evidence: { field: 'source', source: 'demo', total: 1, sample: [] },
    version: 1,
    created: 1700000000000 + index * 1000,
    updated: 1700000000000 + index * 1000,
    lastSeen: 1700000000000 + index * 1000,
    deferredUntil: null,
    resolution: '',
    resolvedBy: null,
    resolvedAt: null,
    reviewAgain: false,
    noteCount: 0,
    notes: [],
    ...overrides,
  }
}

function makePageData({
  items,
  total = items.length,
  page = 1,
  size = 12,
  manage = true,
  note = true,
  selected = null,
} = {}) {
  return {
    counts: {
      rowCount: total,
      total,
      active: total,
      unavailable: 0,
      reviewAgain: 0,
      byStatus: { open: total, assigned: 0, deferred: 0, resolved: 0 },
      byKind: { duplicate: 0, metadata: total, preview: 0, accessibility: 0, report: 0 },
      bySeverity: { high: 0, medium: total, low: 0, info: 0 },
    },
    capabilities: { read: true, note, manage, scan: manage },
    self: {
      id: 'owner-1',
      name: '站长',
      owner: true,
      staff: true,
      roles: ['owner'],
      roleLabels: ['站长'],
      permissions: ['*'],
      permissionLabels: ['全部'],
    },
    scan: { id: 1, at: 1700000000000, actor: '站长', resources: 41, added: 41, updated: 0, deactivated: 0, summary: {} },
    coverage: {
      resources: 41,
      duplicates: { candidates: 0, truncated: false, signals: 0 },
      metadataGaps: { source: total, author: 0, license: 0 },
      previews: { checked: 41, failed: 0, byIssue: null },
      accessibility: { automatedChecks: 41, failed: 0, manualRequired: 0, manualDeclared: 0, manualReviewed: 0, wcagCertified: false },
      reports: { complete: true, open: 0, matched: 0, unmatched: 0 },
    },
    staleScan: false,
    items,
    selected: selected ?? items[0] ?? null,
    assignees: [
      { id: 'ed-1', name: '内容编辑', roles: ['editor'], roleLabels: ['内容编辑'] },
    ],
    total,
    page,
    pages: Math.max(1, Math.ceil(total / size)),
    size,
  }
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return Array.isArray(node.children) ? node.children.map(textOf).join('') : ''
}

function createHarness({ resolveQueue, onApi } = {}) {
  const stores = new Map()
  const mounted = new Set()
  const pendingEffects = []
  const requests = []
  const notices = []
  let changes = 0
  let queueRetries = 0
  let detailRetries = 0
  let refreshEpoch = 0
  let activeStore = null
  let cursor = 0
  let tree = null
  let flatNodes = []

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true
    return next.some((value, index) => !Object.is(value, prev[index]))
  }

  function getStore(key) {
    let store = stores.get(key)
    if (!store) {
      store = { states: [], refs: [], memos: [], effects: [], cleanups: [] }
      stores.set(key, store)
    }
    return store
  }

  const windowObj = {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout(fn) { fn(); return 1 },
    clearTimeout() {},
    dispatchEvent() {},
  }

  const context = {
    ApiIssue,
    URLSearchParams,
    Intl,
    Date,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Promise,
    Error,
    Event: class Event { constructor(type) { this.type = type } },
    window: windowObj,
    document: { activeElement: null, body: { style: { overflow: '' } } },
    memo: fn => fn,
    fragment: 'fragment',
    dateTime: () => '2026/12/18 12:00',
    Icon: 'Icon',
    ViewLink: 'ViewLink',
    State: 'State',
    PageTurn: 'PageTurn',
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    GlassInput: 'GlassInput',
    SwanSelect: 'SwanSelect',
    useState(initial) {
      const store = activeStore
      const index = cursor++
      if (!(index in store.states)) {
        store.states[index] = typeof initial === 'function' ? initial() : initial
      }
      return [
        store.states[index],
        next => {
          store.states[index] = typeof next === 'function' ? next(store.states[index]) : next
        },
      ]
    },
    useRef(initial) {
      const store = activeStore
      const index = cursor++
      if (!(index in store.refs)) store.refs[index] = { current: initial }
      return store.refs[index]
    },
    useMemo(factory, deps) {
      const store = activeStore
      const index = cursor++
      const prev = store.memos[index]
      if (!prev || depsChanged(prev.deps, deps)) {
        store.memos[index] = { deps, value: factory() }
      }
      return store.memos[index].value
    },
    useCallback(fn, deps) {
      return context.useMemo(() => fn, deps)
    },
    useEffect(fn, deps) {
      const store = activeStore
      const index = cursor++
      const prev = store.effects[index]
      if (depsChanged(prev, deps)) {
        store.effects[index] = deps
        pendingEffects.push({ store, index, fn })
      }
    },
    useData(url) {
      if (!url) return { data: undefined, failed: false, retry() {} }
      const params = new URL(url, 'https://example.test').searchParams
      const isDetail = params.has('id')
      if (isDetail) {
        const pageData = resolveQueue(params, { retries: queueRetries, epoch: refreshEpoch, isDetail: true })
        const found = pageData?.items?.find(item => item.id === params.get('id')) || pageData?.selected || null
        return {
          data: pageData ? { ...pageData, selected: found } : undefined,
          failed: false,
          retry() { detailRetries++ },
        }
      }
      const data = resolveQueue(params, { retries: queueRetries, epoch: refreshEpoch, isDetail: false })
      return {
        data,
        failed: false,
        retry() { queueRetries++ },
      }
    },
    async api(url, body, account) {
      const payload = JSON.parse(JSON.stringify(body))
      requests.push({ url, body: payload, account })
      if (onApi) return onApi(payload, requests.length)
      return { ok: true }
    },
    element(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
  }

  script.runInNewContext(context)

  function expand(node, path) {
    if (node == null || typeof node === 'boolean' || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((child, idx) => expand(child, `${path}[${idx}]`))
    if (typeof node.type === 'function') {
      const key = `${path}:${node.type.name || 'anon'}:${node.props?.key ?? ''}`
      mounted.add(key)
      const prevStore = activeStore
      const prevCursor = cursor
      activeStore = getStore(key)
      cursor = 0
      const rendered = node.type({ ...node.props, children: node.children })
      activeStore = prevStore
      cursor = prevCursor
      return expand(rendered, key)
    }
    const resolvedChildren = node.children
      .map((child, idx) => expand(child, `${path}/${String(node.type)}[${idx}]`))
      .filter(v => v !== false && v !== null && v !== undefined)
    const instance = {
      tag: node.type,
      ...node.props,
      children: resolvedChildren,
      indeterminate: false,
    }
    if (typeof node.props?.ref === 'function') {
      node.props.ref(instance)
    } else if (node.props?.ref && typeof node.props.ref === 'object') {
      node.props.ref.current = instance
    }
    flatNodes.push(instance)
    return instance
  }

  function renderOnce() {
    mounted.clear()
    flatNodes = []
    pendingEffects.length = 0
    tree = expand(
      context.element(context.Quality, {
        account: 'owner-1',
        refresh: refreshEpoch,
        notify(message) { notices.push(message) },
        changed() { changes++; refreshEpoch++ },
      }),
      'root',
    )
    for (const [key, store] of stores.entries()) {
      if (!mounted.has(key)) {
        for (const cleanup of store.cleanups) cleanup?.()
        stores.delete(key)
      }
    }
    const effects = pendingEffects.splice(0)
    for (const { store, index, fn } of effects) {
      store.cleanups[index]?.()
      store.cleanups[index] = fn() ?? null
    }
    return effects.length > 0
  }

  function render(maxPasses = 6) {
    for (let pass = 0; pass < maxPasses; pass++) {
      const hadEffects = renderOnce()
      if (!hadEffects) break
    }
    return tree
  }

  function find(predicate) {
    return flatNodes.find(predicate)
  }
  function findAll(predicate) {
    return flatNodes.filter(predicate)
  }
  function selectAllInput() {
    const label = find(node => node.tag === 'label' && node.className === 'oq-select-all')
    return label?.children?.find(child => child?.tag === 'input') ?? null
  }
  function rowCheckboxes() {
    return findAll(node => node.tag === 'input' && node.type === 'checkbox' && typeof node['aria-label'] === 'string' && node['aria-label'].startsWith('选择 '))
  }
  function rowCheckbox(title) {
    return find(node => node.tag === 'input' && node.type === 'checkbox' && node['aria-label'] === `选择 ${title}`)
  }
  function batchSection() {
    return find(node => node.tag === 'section' && node.className === 'oq-batch') ?? null
  }
  function batchSubmitButton() {
    return find(node => node.className === 'oq-batch-submit') ?? null
  }
  function batchModeSelect() {
    return find(node => node.tag === 'SwanSelect' && node['aria-label'] === '批量动作') ?? null
  }
  function batchInput() {
    return find(node => node.tag === 'GlassInput' && (node['aria-label'] === '批量备注' || node['aria-label'] === '批量处理结论')) ?? null
  }
  function byId(id) {
    return find(node => node.id === id) ?? null
  }
  function triggerRefresh() {
    const btn = find(node => node['aria-label'] === '刷新质量队列')
    btn.onClick()
    render()
  }
  function renderStandalone(Component, props) {
    flatNodes = []
    return expand(context.element(Component, props), 'standalone')
  }

  async function flushAsync() {
    await new Promise(resolve => setImmediate(resolve))
    render()
  }

  render()

  return {
    context,
    render,
    renderStandalone,
    flushAsync,
    find,
    findAll,
    selectAllInput,
    rowCheckboxes,
    rowCheckbox,
    batchSection,
    batchSubmitButton,
    batchModeSelect,
    batchInput,
    byId,
    triggerRefresh,
    get requests() { return requests },
    get notices() { return notices },
    get changes() { return changes },
    get queueRetries() { return queueRetries },
    get detailRetries() { return detailRetries },
    textOf,
  }
}

test('场景 1：空集（无可操作行 / 选中项全移出 / 降为只读）计数归零且全选禁用或取消', async () => {
  // 1a. 当前页无可操作行（items=[]）
  let currentData = makePageData({ items: [], total: 0 })
  const emptyView = createHarness({ resolveQueue: () => currentData })
  const emptySelectAll = emptyView.selectAllInput()
  assert.ok(emptySelectAll)
  assert.equal(emptySelectAll.checked, false)
  assert.equal(emptySelectAll.indeterminate, false)
  assert.equal(emptySelectAll.disabled, true)
  assert.equal(emptyView.batchSection(), null)
  assert.equal(emptyView.rowCheckboxes().length, 0)

  // 1b. 选中 2 行后普通刷新，原选中项全部移出并新增其他行，随后旧项再回来不幽灵复活
  const q1 = makeItem(1), q2 = makeItem(2), q3 = makeItem(3), q4 = makeItem(4), q5 = makeItem(5)
  currentData = makePageData({ items: [q1, q2, q3], total: 3 })
  const view = createHarness({ resolveQueue: () => currentData })
  view.rowCheckbox(q2.title).onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox(q3.title).onChange({ target: { checked: true } })
  view.render()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))
  assert.equal(view.selectAllInput().indeterminate, true)

  currentData = makePageData({ items: [q1, q4, q5], total: 3 })
  view.triggerRefresh()
  assert.equal(view.batchSection(), null)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, false)
  assert.equal(view.selectAllInput().disabled, false)
  assert.equal(view.rowCheckboxes().some(box => box.checked), false)

  // 旧项 q2 再次回到本页，绝不幽灵复活
  currentData = makePageData({ items: [q1, q2, q5], total: 3 })
  view.triggerRefresh()
  assert.equal(view.batchSection(), null)
  assert.equal(view.rowCheckbox(q2.title).checked, false)

  // 1c. 权限降为无 manage 时清空并隐藏批量栏与勾选框
  view.rowCheckbox(q2.title).onChange({ target: { checked: true } })
  view.render()
  assert.ok(view.batchSection())
  currentData = makePageData({ items: [q1, q2, q5], total: 3, manage: false })
  view.triggerRefresh()
  assert.equal(view.batchSection(), null)
  assert.equal(view.selectAllInput(), null)
  assert.equal(view.rowCheckboxes().length, 0)

  // 1d. BatchActions 收到空 chosen 数组时禁用提交且点击不发出请求
  let called = 0
  view.renderStandalone(view.context.BatchActions, {
    chosen: [],
    canNote: true,
    assignees: [],
    busy: false,
    async request() { called++ },
    cancel() {},
  })
  const submitBtn = view.batchSubmitButton()
  assert.ok(submitBtn)
  assert.equal(submitBtn.disabled, true)
  await submitBtn.onClick()
  assert.equal(called, 0)
})

test('场景 2：部分留存（原选 2 行，刷新后 1 行仍在、1 行移出、新增 1 行）计数变为 1 且绝不勾入新行', async () => {
  const q1 = makeItem(1, { version: 1 })
  const q2 = makeItem(2, { version: 1 })
  const q3 = makeItem(3, { version: 1 })
  const q4 = makeItem(4, { version: 1 })
  let currentData = makePageData({ items: [q1, q2, q3], total: 3 })

  const view = createHarness({ resolveQueue: () => currentData })
  view.rowCheckbox(q1.title).onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox(q2.title).onChange({ target: { checked: true } })
  view.render()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))

  // 刷新后 q1 仍在（版本升级为 2），q2 移出，新增 q4
  const q1v2 = makeItem(1, { version: 2 })
  currentData = makePageData({ items: [q1v2, q3, q4], total: 3 })
  view.triggerRefresh()

  assert.ok(textOf(view.batchSection()).includes('已选择 1 项'))
  assert.equal(textOf(view.batchSubmitButton()), '应用到 1 项')
  assert.equal(view.rowCheckbox(q1v2.title).checked, true)
  assert.equal(view.rowCheckbox(q3.title).checked, false)
  assert.equal(view.rowCheckbox(q4.title).checked, false)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, true)

  // 提交批量操作时仅提交当前留存的交集目标及最新版本号
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.requests.length, 1)
  assert.deepEqual(view.requests[0].body.items, [{ id: 'q-01', version: 2 }])

  // 全选后刷新，新增行不自动勾入，全选框从 checked 退回 indeterminate
  currentData = makePageData({ items: [q1, q2, q3], total: 3 })
  view.triggerRefresh()
  view.selectAllInput().onChange({ target: { checked: true } })
  view.render()
  assert.equal(view.selectAllInput().checked, true)
  assert.equal(view.selectAllInput().indeterminate, false)

  currentData = makePageData({ items: [q1, q2, q4], total: 3 })
  view.triggerRefresh()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))
  assert.equal(view.rowCheckbox(q4.title).checked, false)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, true)

  // 未选行被移出导致交集恰好覆盖全部当前行时，全选框升级为全选态
  currentData = makePageData({ items: [q1, q2], total: 2 })
  view.triggerRefresh()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))
  assert.equal(view.selectAllInput().checked, true)
  assert.equal(view.selectAllInput().indeterminate, false)
})

test('场景 3：整页移除（41 条复现：详情在第 1 行、选第 2 行，409 刷新后第 2 行移出，计数归 0 且禁提陈旧目标）', async () => {
  const all41 = Array.from({ length: 41 }, (_, i) => makeItem(i + 1))
  let dataset = all41

  const view = createHarness({
    resolveQueue(params) {
      const page = Number(params.get('page') || 1)
      const size = Number(params.get('size') || 12)
      const slice = dataset.slice((page - 1) * size, page * size)
      return makePageData({ items: slice, total: dataset.length, page, size })
    },
    async onApi(body) {
      // 模拟批量提交发生 409 冲突：第 2 行 q-02 已被他人处理移出当前列表，剩余 40 条
      assert.deepEqual(body.items, [{ id: 'q-02', version: 1 }])
      dataset = all41.filter(item => item.id !== 'q-02')
      throw new ApiIssue(409, '质量事项已更新，请刷新后再操作。')
    },
  })

  // 确认详情默认停在第 1 行 q-01
  const row1Btn = view.find(node => node.className === 'oq-row-main' && node['aria-current'] === 'true')
  assert.ok(row1Btn)
  assert.ok(textOf(row1Btn).includes('质量事项 01'))

  // 勾选第 2 行 q-02
  view.rowCheckbox('质量事项 02').onChange({ target: { checked: true } })
  view.render()
  assert.ok(textOf(view.batchSection()).includes('已选择 1 项'))
  assert.equal(textOf(view.batchSubmitButton()), '应用到 1 项')
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, true)

  // 点击批量提交 → 触发 409 → 自动 refresh 拉取剩余 40 条（q-01 仍在，q-02 移出，q-13 顶入）
  view.batchSubmitButton().onClick()
  await view.flushAsync()

  assert.equal(view.queueRetries, 1)
  // 详情仍稳稳停在第 1 行 q-01
  const row1After = view.find(node => node.className === 'oq-row-main' && node['aria-current'] === 'true')
  assert.ok(row1After)
  assert.ok(textOf(row1After).includes('质量事项 01'))
  // 第 2 行已移出、新顶入的 q-13 未被勾选、页面 0 行勾选
  assert.equal(view.rowCheckbox('质量事项 02'), undefined)
  assert.equal(view.rowCheckbox('质量事项 13').checked, false)
  assert.equal(view.rowCheckboxes().some(box => box.checked), false)
  // 已选计数归 0（批量操作栏已卸载隐藏）、全选取消、显示冲突提示
  assert.equal(view.batchSection(), null)
  assert.equal(view.batchSubmitButton(), null)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, false)
  assert.equal(view.selectAllInput().disabled, false)
  const alertNode = view.find(node => node.role === 'alert')
  assert.ok(alertNode && textOf(alertNode).includes('质量事项已更新'))
})

test('场景 4：切换筛选与翻页后清空陈旧项，绝不携带旧页选择或扩大到新行', () => {
  const all24 = Array.from({ length: 24 }, (_, i) => makeItem(i + 1, {
    status: i % 2 === 0 ? 'open' : 'resolved',
    statusLabel: i % 2 === 0 ? '待处理' : '已解决',
  }))

  const view = createHarness({
    resolveQueue(params) {
      const status = params.get('status') || 'all'
      const page = Number(params.get('page') || 1)
      const size = Number(params.get('size') || 12)
      const filtered = status === 'all' ? all24 : all24.filter(item => item.status === status)
      const slice = filtered.slice((page - 1) * size, page * size)
      return makePageData({ items: slice, total: filtered.length, page, size })
    },
  })

  // 第 1 页勾选 q-02、q-03
  view.rowCheckbox('质量事项 02').onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox('质量事项 03').onChange({ target: { checked: true } })
  view.render()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))

  // 翻到第 2 页：旧页勾选清空、批量栏消失、第 2 页无勾选行
  const pager = view.find(node => node.tag === 'PageTurn')
  pager.change(2)
  view.render()
  assert.equal(view.batchSection(), null)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, false)
  assert.equal(view.rowCheckbox('质量事项 13').checked, false)

  // 翻回第 1 页：旧勾选不会复活
  view.find(node => node.tag === 'PageTurn').change(1)
  view.render()
  assert.equal(view.batchSection(), null)
  assert.equal(view.rowCheckbox('质量事项 02').checked, false)

  // 重新勾选后切换状态筛选（all -> open）：陈旧项清空且新筛选页无误勾选
  view.rowCheckbox('质量事项 01').onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox('质量事项 02').onChange({ target: { checked: true } })
  view.render()
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))

  const tabs = view.find(node => node.tag === 'GlassTabs' && node['aria-label'] === '快速状态筛选')
  tabs.onValueChange('open')
  view.render()
  assert.equal(view.batchSection(), null)
  assert.equal(view.selectAllInput().checked, false)
  assert.equal(view.selectAllInput().indeterminate, false)
  assert.equal(view.rowCheckboxes().some(box => box.checked), false)
})

test('场景 5：500 暂时失败与网络错误保留当前页合法选择及已填参数，支持直接重试成功', async () => {
  const items = [makeItem(1), makeItem(2), makeItem(3)]
  let attempt = 0
  const view = createHarness({
    resolveQueue: () => makePageData({ items, total: 3 }),
    async onApi() {
      attempt++
      if (attempt === 1) throw new ApiIssue(500, '服务暂时不可用，请稍后重试。')
      if (attempt === 2) throw new Error('Failed to fetch')
      return { ok: true }
    },
  })

  // 勾选 2 项，切换为批量解决并填写结论
  view.rowCheckbox('质量事项 01').onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox('质量事项 02').onChange({ target: { checked: true } })
  view.render()
  view.batchModeSelect().onValueChange('resolve')
  view.render()
  view.batchInput().onValueChange('已核对并完成处置')
  view.render()

  // 第 1 次提交：模拟 500 服务端错误
  view.batchSubmitButton().onClick()
  await view.flushAsync()

  assert.equal(view.queueRetries, 0)
  assert.ok(textOf(view.find(node => node.role === 'alert')).includes('服务暂时不可用'))
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))
  assert.equal(view.rowCheckbox('质量事项 01').checked, true)
  assert.equal(view.rowCheckbox('质量事项 02').checked, true)
  assert.equal(view.selectAllInput().indeterminate, true)
  assert.equal(view.batchModeSelect().value, 'resolve')
  assert.equal(view.batchInput().value, '已核对并完成处置')
  assert.equal(view.batchSubmitButton().disabled, false)

  // 第 2 次提交：模拟网络异常，仍保留合法选择与参数
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.ok(textOf(view.find(node => node.role === 'alert')).includes('质量操作未完成'))
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项'))
  assert.equal(view.batchSubmitButton().disabled, false)

  // 第 3 次直接点击重试：成功提交并清空勾选
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.requests.length, 3)
  assert.deepEqual(view.requests[2].body, {
    action: 'batch',
    op: 'resolve',
    items: [{ id: 'q-01', version: 1 }, { id: 'q-02', version: 1 }],
    resolution: '已核对并完成处置',
  })
  assert.equal(view.batchSection(), null)
  assert.equal(view.changes, 1)
  assert.deepEqual(view.notices, ['已批量处理 2 项质量事项'])
})

test('场景 6：空备注导致批量提交禁用时通过 aria-describedby 提供清晰可访问原因，填备注后解锁且原因清除', async () => {
  const items = [makeItem(1), makeItem(2)]
  const view = createHarness({
    resolveQueue: () => makePageData({ items, total: 2 }),
  })

  view.rowCheckbox('质量事项 01').onChange({ target: { checked: true } })
  view.render()

  // 切换到“补充备注”，初始备注为空
  view.batchModeSelect().onValueChange('note')
  view.render()

  let submit = view.batchSubmitButton()
  assert.equal(submit.disabled, true)
  assert.equal(submit['aria-describedby'], 'oq-batch-note-hint')
  let hint = view.byId('oq-batch-note-hint')
  assert.ok(hint)
  assert.ok(textOf(hint).includes('请先填写批量备注内容'))

  // 仅输入空白字符依然保持禁用与可访问原因
  view.batchInput().onValueChange('   ')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, true)
  assert.equal(submit['aria-describedby'], 'oq-batch-note-hint')
  assert.ok(view.byId('oq-batch-note-hint'))
  await submit.onClick()
  assert.equal(view.requests.length, 0)

  // 填写有效备注后立即解锁并清除 aria-describedby 与原因节点
  view.batchInput().onValueChange('已核对公开来源与许可信息')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, false)
  assert.equal(submit['aria-describedby'], undefined)
  assert.equal(view.byId('oq-batch-note-hint'), null)

  // 清空回空串后再次禁用并恢复可访问原因
  view.batchInput().onValueChange('')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, true)
  assert.equal(submit['aria-describedby'], 'oq-batch-note-hint')
  assert.ok(view.byId('oq-batch-note-hint'))

  // 切回其他动作（如 assign）解锁且原因清除
  view.batchModeSelect().onValueChange('assign')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, false)
  assert.equal(submit['aria-describedby'], undefined)
  assert.equal(view.byId('oq-batch-note-hint'), null)

  // 切回 note 填写备注并实际提交
  view.batchModeSelect().onValueChange('note')
  view.render()
  view.batchInput().onValueChange('复核完毕')
  view.render()
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.requests.length, 1)
  assert.deepEqual(view.requests[0].body, {
    action: 'batch',
    op: 'note',
    items: [{ id: 'q-01', version: 1 }],
    message: '复核完毕',
  })
})

test('场景 7：交叉复测（详情第 1 行、选第 2/4 行批量解决 → 409 刷新后第 1 行移出、第 2 行已解决、第 4 行仍可处理 → 500 保留输入 → 仅提交第 4 行成功）', async () => {
  const initialItems = Array.from({ length: 14 }, (_, i) => makeItem(i + 1, { version: 1 }))
  let dataset = initialItems
  let attempt = 0

  const view = createHarness({
    resolveQueue(params) {
      const page = Number(params.get('page') || 1)
      const size = Number(params.get('size') || 12)
      const slice = dataset.slice((page - 1) * size, page * size)
      return makePageData({ items: slice, total: dataset.length, page, size })
    },
    async onApi(body) {
      attempt++
      if (attempt === 1) {
        assert.equal(body.op, 'resolve')
        assert.deepEqual(body.items, [{ id: 'q-02', version: 1 }, { id: 'q-04', version: 1 }])
        assert.equal(body.resolution, '已人工复核关闭')
        // 模拟 409 刷新后的队列变化：第 1 行移出当前页，第 2 行仍在页内但已被他人解决，第 4 行仍可处理
        dataset = initialItems
          .filter(item => item.id !== 'q-01')
          .map(item => item.id === 'q-02'
            ? makeItem(2, { version: 2, status: 'resolved', statusLabel: '已解决', resolution: '他人已解决' })
            : item)
        throw new ApiIssue(409, '质量事项已更新，请刷新后再操作。')
      }
      // 模拟第 2 次提交遇到 500 暂时失败：必须保留选择与已填处理结论
      if (attempt === 2) {
        assert.deepEqual(body.items, [{ id: 'q-04', version: 1 }])
        assert.equal(body.resolution, '已人工复核关闭')
        throw new ApiIssue(500, '服务暂时不可用，请稍后重试。')
      }
      // 模拟服务端按真实状态校验：若携带已解决事项则再次返回 409
      for (const entry of body.items) {
        const found = dataset.find(item => item.id === entry.id)
        if (!found || found.version !== entry.version || found.status === 'resolved') {
          throw new ApiIssue(409, '该事项已经解决。')
        }
      }
      return { ok: true }
    },
  })

  // 详情默认停在第 1 行 q-01
  const row1Before = view.find(node => node.className === 'oq-row-main' && node['aria-current'] === 'true')
  assert.ok(row1Before && textOf(row1Before).includes('质量事项 01'))

  // 勾选第 2 行 q-02 与第 4 行 q-04，切换为批量解决并填写结论
  view.rowCheckbox('质量事项 02').onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox('质量事项 04').onChange({ target: { checked: true } })
  view.render()
  view.batchModeSelect().onValueChange('resolve')
  view.render()
  view.batchInput().onValueChange('已人工复核关闭')
  view.render()
  assert.equal(textOf(view.batchSubmitButton()), '应用到 2 项')

  // 第 1 次提交触发 409 刷新
  view.batchSubmitButton().onClick()
  await view.flushAsync()

  assert.equal(view.queueRetries, 1)
  // 第 1 行已移出，详情自动落到当前首行 q-02
  assert.equal(view.rowCheckbox('质量事项 01'), undefined)
  const activeAfter409 = view.find(node => node.className === 'oq-row-main' && node['aria-current'] === 'true')
  assert.ok(activeAfter409 && textOf(activeAfter409).includes('质量事项 02'))
  // 保留用户可理解的已选 2 项（q-02、q-04 仍在页内且保持勾选，顶入的 q-13 不被误勾）
  assert.equal(view.rowCheckbox('质量事项 02').checked, true)
  assert.equal(view.rowCheckbox('质量事项 04').checked, true)
  assert.equal(view.rowCheckbox('质量事项 13').checked, false)
  // 明确告知冲突原因与有效范围，计数与提交按钮统一为 1 项，保留已填处理结论
  assert.ok(textOf(view.batchSection()).includes('已选择 2 项（可应用 1 项）'))
  const scopeHint = view.byId('oq-batch-scope-hint')
  assert.ok(scopeHint)
  assert.ok(textOf(scopeHint).includes('已选 2 项中有 1 项不符合当前操作'))
  assert.ok(textOf(scopeHint).includes('已解决的事项不支持重复解决'))
  assert.ok(textOf(scopeHint).includes('仅应用到 1 项'))
  const submitAfter409 = view.batchSubmitButton()
  assert.equal(submitAfter409.disabled, false)
  assert.equal(submitAfter409['aria-describedby'], 'oq-batch-scope-hint')
  assert.equal(textOf(submitAfter409), '应用到 1 项')
  assert.equal(view.batchModeSelect().value, 'resolve')
  assert.equal(view.batchInput().value, '已人工复核关闭')

  // 第 2 次提交遇到 500：保留选择、冲突范围与已填处理结论
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.queueRetries, 1)
  assert.ok(textOf(view.find(node => node.role === 'alert')).includes('服务暂时不可用'))
  assert.equal(view.rowCheckbox('质量事项 02').checked, true)
  assert.equal(view.rowCheckbox('质量事项 04').checked, true)
  assert.equal(view.batchInput().value, '已人工复核关闭')
  assert.equal(textOf(view.batchSubmitButton()), '应用到 1 项')
  assert.equal(view.batchSubmitButton().disabled, false)

  // 第 3 次直接重试：仅提交第 4 行 q-04，不再携带已解决的 q-02，一次成功且零重复 409
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.requests.length, 3)
  assert.deepEqual(view.requests[2].body, {
    action: 'batch',
    op: 'resolve',
    items: [{ id: 'q-04', version: 1 }],
    resolution: '已人工复核关闭',
  })
  assert.equal(view.batchSection(), null)
  assert.equal(view.changes, 1)
  assert.deepEqual(view.notices, ['已批量处理 1 项质量事项'])
})

test('场景 8：全部所选行与当前动作冲突时禁用提交并给出可访问原因，切换兼容动作后立即解锁，且 5 种批量动作与服务端状态校验完全一致', async () => {
  const r1 = makeItem(1, { status: 'resolved', statusLabel: '已解决', version: 2 })
  const r2 = makeItem(2, { status: 'resolved', statusLabel: '已解决', version: 3 })
  const inactiveOpen = makeItem(3, { status: 'open', statusLabel: '待处理', active: false, version: 1 })
  const deferredActive = makeItem(4, { status: 'deferred', statusLabel: '已暂缓', active: true, version: 1 })

  const view = createHarness({
    resolveQueue: () => makePageData({ items: [r1, r2, inactiveOpen, deferredActive], total: 4 }),
  })

  // 勾选两条已解决事项
  view.rowCheckbox(r1.title).onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox(r2.title).onChange({ target: { checked: true } })
  view.render()

  // 默认 assign 模式：已解决事项不可指派 → 禁用并绑定可访问原因
  let submit = view.batchSubmitButton()
  assert.equal(submit.disabled, true)
  assert.equal(textOf(submit), '应用到 0 项')
  assert.equal(submit['aria-describedby'], 'oq-batch-scope-hint')
  assert.ok(textOf(view.byId('oq-batch-scope-hint')).includes('请改选条目或切换批量动作'))
  await submit.onClick()
  assert.equal(view.requests.length, 0)

  // 切换到 resolve：同样全部冲突并禁用
  view.batchModeSelect().onValueChange('resolve')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, true)
  assert.equal(textOf(submit), '应用到 0 项')
  assert.equal(submit['aria-describedby'], 'oq-batch-scope-hint')
  assert.ok(textOf(view.byId('oq-batch-scope-hint')).includes('已解决的事项不支持重复解决'))

  // 切换到 reopen：全部符合，立即解锁且原因清除
  view.batchModeSelect().onValueChange('reopen')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, false)
  assert.equal(textOf(submit), '应用到 2 项')
  assert.equal(submit['aria-describedby'], undefined)
  assert.equal(view.byId('oq-batch-scope-hint'), null)

  // 切换到 note：无行状态限制（仅受空备注约束），填备注后可直接提交
  view.batchModeSelect().onValueChange('note')
  view.render()
  assert.equal(view.byId('oq-batch-scope-hint'), null)
  assert.equal(view.batchSubmitButton().disabled, true)
  assert.equal(view.batchSubmitButton()['aria-describedby'], 'oq-batch-note-hint')
  view.batchInput().onValueChange('补充审计说明')
  view.render()
  submit = view.batchSubmitButton()
  assert.equal(submit.disabled, false)
  assert.equal(textOf(submit), '应用到 2 项')
  assert.equal(submit['aria-describedby'], undefined)

  // 切回 reopen 并提交，确认两条已解决项均被提交
  view.batchModeSelect().onValueChange('reopen')
  view.render()
  view.batchSubmitButton().onClick()
  await view.flushAsync()
  assert.equal(view.requests.length, 1)
  assert.deepEqual(view.requests[0].body, {
    action: 'batch',
    op: 'reopen',
    items: [{ id: 'q-01', version: 2 }, { id: 'q-02', version: 3 }],
  })

  // 核对 active=false 与 deferred 规则与服务端 transitionAllowed 100% 一致
  view.rowCheckbox(inactiveOpen.title).onChange({ target: { checked: true } })
  view.render()
  view.rowCheckbox(deferredActive.title).onChange({ target: { checked: true } })
  view.render()

  // assign: 仅 active && status!=='resolved' -> deferredActive(可) / inactiveOpen(不可)
  view.batchModeSelect().onValueChange('assign')
  view.render()
  assert.equal(textOf(view.batchSubmitButton()), '应用到 1 项')
  assert.equal(view.batchSubmitButton().disabled, false)

  // defer: 仅 active && status∈{open,assigned} -> 二者均不可
  view.batchModeSelect().onValueChange('defer')
  view.render()
  assert.equal(textOf(view.batchSubmitButton()), '应用到 0 项')
  assert.equal(view.batchSubmitButton().disabled, true)
  assert.ok(textOf(view.byId('oq-batch-scope-hint')).includes('仅待处理或已指派的活跃事项可暂缓'))

  // resolve: status∈{open,assigned,deferred}（不要求 active）-> 二者均可
  view.batchModeSelect().onValueChange('resolve')
  view.render()
  assert.equal(textOf(view.batchSubmitButton()), '应用到 2 项')
  assert.equal(view.batchSubmitButton().disabled, false)
  assert.equal(view.byId('oq-batch-scope-hint'), null)

  // reopen: 仅 status==='resolved' -> 二者均不可
  view.batchModeSelect().onValueChange('reopen')
  view.render()
  assert.equal(textOf(view.batchSubmitButton()), '应用到 0 项')
  assert.equal(view.batchSubmitButton().disabled, true)
  assert.ok(textOf(view.byId('oq-batch-scope-hint')).includes('仅已解决事项可重新打开'))
})
