import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'

const source = readFileSync(new URL('../src/site/ops/review.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'review.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

function edition(id, extra = {}) {
  return {
    id,
    title: '合成投稿 ' + id,
    description: '用于验证键盘焦点连续性的合成投稿 ' + id,
    origin: 'original',
    kind: 'component',
    category: 'controls',
    credit: '测试作者',
    author: '',
    source: '',
    changes: '',
    license: 'MIT',
    ai: true,
    tags: 'glass',
    format: 'code',
    code: 'export default function Demo() { return <div>unreviewed</div> }',
    creator: 'creator-1',
    published: null,
    picture: true,
    version: 1,
    updated: 1735689600000,
    reason: '',
    status: 'pending',
    ...extra,
  }
}

function makeResults(items, extra = {}) {
  return {
    page: 1,
    items,
    counts: { pending: items.length, rejected: 0, published: 0, reports: 0 },
    ...extra,
  }
}

function fixture({ apiMode = 'resolve', canDecide = true, owner = true } = {}) {
  let nodes = []
  let tree = null
  const frames = []
  const requests = []
  const notices = []
  const listeners = { doc: new Map(), win: new Map() }
  const components = new Map()
  let activeInstance = null
  let pendingEffects = []
  let listData = null
  let listFailed = false
  let itemDetails = new Map()
  let mode = apiMode
  let refreshCount = 0
  let retryCount = 0

  function addMapListener(map, type, fn) {
    if (!map.has(type)) map.set(type, new Set())
    map.get(type).add(fn)
  }
  function removeMapListener(map, type, fn) {
    map.get(type)?.delete(fn)
  }

  const document = {
    body: { tagName: 'BODY', isConnected: true, contains: () => false },
    documentElement: { tagName: 'HTML', isConnected: true, contains: () => false },
    activeElement: null,
    getElementById(id) {
      return nodes.find(node => node.id === id && node.isConnected) ?? null
    },
    addEventListener(type, fn) {
      addMapListener(listeners.doc, type, fn)
    },
    removeEventListener(type, fn) {
      removeMapListener(listeners.doc, type, fn)
    },
    dispatchFocusIn(target) {
      document.activeElement = target
      for (const fn of [...(listeners.doc.get('focusin') ?? [])]) {
        fn({ target })
      }
    },
  }
  document.activeElement = document.body

  const window = {
    addEventListener(type, fn) {
      addMapListener(listeners.win, type, fn)
    },
    removeEventListener(type, fn) {
      removeMapListener(listeners.win, type, fn)
    },
    dispatchFocus() {
      for (const fn of [...(listeners.win.get('focus') ?? [])]) {
        fn({ type: 'focus' })
      }
    },
  }

  const location = { hash: '#review/pending' }

  function getInstance(path, fn) {
    let inst = components.get(path)
    if (!inst || inst.fn !== fn) {
      if (inst) cleanupInstance(inst)
      inst = { path, fn, slots: [], effectDeps: [], effectCleanups: [] }
      components.set(path, inst)
    }
    return inst
  }

  function cleanupInstance(inst) {
    for (const cleanup of inst.effectCleanups) cleanup?.()
    inst.effectCleanups.length = 0
  }

  function renderNode(vnode, path, parent = null) {
    if (vnode === null || vnode === undefined || vnode === false || vnode === true) return null
    if (typeof vnode !== 'object') return vnode
    if (Array.isArray(vnode)) {
      return vnode.map((child, idx) => renderNode(child, `${path}[${idx}]`, parent))
    }
    const { type, props, children } = vnode
    if (type === 'fragment') {
      return children.map((child, idx) => renderNode(child, `${path}.f${idx}`, parent))
    }
    if (typeof type === 'function') {
      const key = props?.key !== undefined ? String(props.key) : '0'
      const compPath = `${path}/${type.name || 'Comp'}#${key}`
      const inst = getInstance(compPath, type)
      inst.seen = true
      const prev = activeInstance
      activeInstance = inst
      inst.cursor = 0
      const out = type({ ...(props ?? {}), children })
      activeInstance = prev
      return renderNode(out, compPath, parent)
    }
    const node = {
      type,
      ...(props ?? {}),
      parent,
      children: [],
      isConnected: true,
      contains(target) {
        let cur = target
        while (cur) {
          if (cur === this) return true
          cur = cur.parent
        }
        return false
      },
      closest(selector) {
        let cur = this
        while (cur) {
          if (selector === 'dialog' && (cur.type === 'Dialog' || cur.type === 'dialog')) return cur
          cur = cur.parent
        }
        return null
      },
      focus() {
        document.activeElement = this
      },
    }
    if (props?.ref) props.ref.current = node
    nodes.push(node)
    node.children = children
      .flat(Infinity)
      .filter(v => v !== false && v !== null && v !== undefined)
      .map((child, idx) => renderNode(child, `${path}.${String(type)}[${idx}]`, node))
      .flat(Infinity)
      .filter(v => v !== null && v !== undefined)
    return node
  }

  const context = {
    document,
    window,
    location,
    Intl,
    Object,
    Promise,
    Error,
    HTMLElement: Object,
    requestAnimationFrame(fn) {
      return frames.push(fn)
    },
    cancelAnimationFrame(id) {
      if (id > 0 && id <= frames.length) frames[id - 1] = null
    },
    memo: fn => fn,
    useId: () => 'rev',
    useCallback(fn, deps) {
      const inst = activeInstance
      const index = inst.cursor++
      const prev = inst.slots[index]
      if (!prev || !deps || deps.length !== prev.deps.length || deps.some((v, i) => !Object.is(v, prev.deps[i]))) {
        inst.slots[index] = { fn, deps }
      }
      return inst.slots[index].fn
    },
    useState(initial) {
      const inst = activeInstance
      const index = inst.cursor++
      if (!(index in inst.slots)) {
        inst.slots[index] = typeof initial === 'function' ? initial() : initial
      }
      return [inst.slots[index], next => {
        inst.slots[index] = typeof next === 'function' ? next(inst.slots[index]) : next
      }]
    },
    useRef(initial) {
      const inst = activeInstance
      const index = inst.cursor++
      if (!(index in inst.slots)) inst.slots[index] = { current: initial }
      return inst.slots[index]
    },
    useEffect(fn, deps) {
      const inst = activeInstance
      const index = inst.cursor++
      const prev = inst.effectDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      inst.effectDeps[index] = deps
      if (changed) pendingEffects.push({ inst, index, fn })
    },
    useData(url) {
      if (!url) return { data: undefined, failed: false, retry() {} }
      if (url.includes('item=')) {
        const id = url.split('item=')[1]
        return { data: itemDetails.get(id), failed: false, retry() {} }
      }
      return { data: listData, failed: listFailed, retry() { retryCount++ } }
    },
    api(url, body, account) {
      const entry = { url, body, account }
      requests.push(entry)
      if (mode === 'resolve') return Promise.resolve({})
      if (mode === 'reject') return Promise.reject(new Error('服务器暂时不可用，请重试'))
      if (mode === 'deferred') {
        return new Promise((resolve, reject) => {
          entry.resolve = (res = {}) => resolve(res)
          entry.reject = (err = new Error('保存失败')) => reject(err)
        })
      }
      return Promise.resolve({})
    },
    words: () => ({
      original: '原创',
      remix: '二创',
      find: '全球收录',
      component: '组件',
      site: '网站',
      inspiration: '灵感',
      reference: '仅参考',
      copyright: '版权',
      broken: '异常',
      unsafe: '不安全',
      other: '其他',
    }),
    categories: { controls: { zh: '交互控件' } },
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    Dialog: 'Dialog',
    Avatar: 'Avatar',
    WorkPreview: 'WorkPreview',
    SourceView: 'SourceView',
    PageTurn: 'PageTurn',
    fragment: 'fragment',
    element(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
  }

  script.runInNewContext(context)

  function render(nextList, { failed = listFailed } = {}) {
    for (const node of nodes) node.isConnected = false
    if (arguments.length > 0) listData = nextList
    listFailed = failed
    nodes = []
    pendingEffects = []
    for (const inst of components.values()) inst.seen = false

    tree = renderNode({
      type: context.Review,
      props: {
        account: 'ops-1',
        owner,
        canDecide,
        refresh: refreshCount,
        changed() { refreshCount++ },
        notify(msg) { notices.push(msg) },
      },
      children: [],
    }, 'root')

    for (const [path, inst] of [...components.entries()]) {
      if (!inst.seen) {
        cleanupInstance(inst)
        components.delete(path)
      }
    }

    for (const eff of pendingEffects.splice(0)) {
      eff.inst.effectCleanups[eff.index]?.()
      eff.inst.effectCleanups[eff.index] = eff.fn() ?? null
    }
    return tree
  }

  function flushFrames() {
    for (const fn of frames.splice(0)) fn?.()
  }

  function byId(id) {
    return nodes.find(node => node.id === id && node.isConnected)
  }

  function byType(type) {
    return nodes.filter(node => node.type === type && node.isConnected)
  }

  function findButton(text) {
    return nodes.find(node =>
      (node.type === 'GlassButtonGroupItem' || node.type === 'GlassButton' || node.type === 'button') &&
      node.isConnected &&
      node.children.join('') === text,
    )
  }

  const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve))

  return {
    render,
    flushFrames,
    flushMicrotasks,
    byId,
    byType,
    findButton,
    setDetail(work) { itemDetails.set(work.id, work) },
    setMode(next) { mode = next },
    get nodes() { return nodes },
    document,
    window,
    requests,
    notices,
    get refreshCount() { return refreshCount },
    get retryCount() { return retryCount },
  }
}

test('退回第一项后焦点落到下一张可用卡片，且未审代码预览不会自动执行', async () => {
  const w1 = edition('w1')
  const w2 = edition('w2')
  const view = fixture()
  view.setDetail(w1)
  view.setDetail(w2)

  const initial = makeResults([w1, w2])
  view.render(initial)

  // 从第一张卡片入口打开审核弹窗
  const card1 = view.byId('rev-card-w1')
  assert.ok(card1)
  view.document.activeElement = card1
  card1.onClick({ currentTarget: card1 })
  view.render(initial)

  // 未审代码投稿必须保留人工启动门禁，不可自动渲染未审 WorkPreview
  assert.equal(view.byType('Dialog').length, 1)
  assert.equal(view.nodes.some(n => n.className === 'or-gate'), true)
  const previewInDialog = view.nodes.filter(n => n.type === 'WorkPreview' && n.closest('dialog'))
  assert.equal(previewInDialog.length, 0)

  // 填写退回原因并二次确认退回
  const textarea = view.byType('textarea')[0]
  textarea.onChange({ target: { value: '请补充来源许可说明' } })
  view.render(initial)
  const rejectBtn = view.findButton('退回修改')
  rejectBtn.onClick({ currentTarget: rejectBtn })
  view.render(initial)
  const confirmBtn = view.findButton('确认退回修改')
  assert.ok(confirmBtn)
  view.document.activeElement = confirmBtn
  confirmBtn.onClick({ currentTarget: confirmBtn })

  await view.flushMicrotasks()
  assert.equal(view.requests.length, 1)
  assert.deepEqual({ ...view.requests[0].body }, {
    id: 'w1',
    ticket: undefined,
    version: 1,
    action: 'reject',
    reason: '请补充来源许可说明',
  })

  // 弹窗关闭后，列表刷新并移除第一项；模拟卡片卸载导致焦点跌落到 body
  view.render(initial)
  assert.equal(view.byType('Dialog').length, 0)
  view.render(makeResults([w2]))
  view.document.activeElement = view.document.body
  view.flushFrames()

  assert.equal(view.document.activeElement, view.byId('rev-card-w2'))
})

test('通过最后一项后焦点落到上一张可用卡片，清空最后一项后聚焦可聚焦空状态说明', async () => {
  const w1 = edition('w1')
  const w2 = edition('w2')
  const view = fixture()
  view.setDetail(w1)
  view.setDetail(w2)

  // 1) 两条投稿，通过最后一项 w2 -> 聚焦上一项 w1
  const two = makeResults([w1, w2])
  view.render(two)
  const card2 = view.byId('rev-card-w2')
  view.document.activeElement = card2
  card2.onClick({ currentTarget: card2 })
  view.render(two)

  const approveBtn = view.findButton('通过审核')
  approveBtn.onClick({ currentTarget: approveBtn })
  view.render(two)
  const confirmApprove = view.findButton('确认通过审核')
  view.document.activeElement = confirmApprove
  confirmApprove.onClick({ currentTarget: confirmApprove })

  await view.flushMicrotasks()
  view.render(two)
  const one = makeResults([w1])
  view.render(one)
  view.document.activeElement = view.document.body
  view.flushFrames()

  assert.equal(view.document.activeElement, view.byId('rev-card-w1'))

  // 2) 清空仅剩的最后一项 w1 -> 聚焦带 tabIndex=-1 的空状态说明容器
  const card1 = view.byId('rev-card-w1')
  card1.onClick({ currentTarget: card1 })
  view.render(one)
  const approveLast = view.findButton('通过审核')
  approveLast.onClick({ currentTarget: approveLast })
  view.render(one)
  const confirmLast = view.findButton('确认通过审核')
  view.document.activeElement = confirmLast
  confirmLast.onClick({ currentTarget: confirmLast })

  await view.flushMicrotasks()
  view.render(one)
  view.render(makeResults([]))
  view.document.activeElement = view.document.body
  view.flushFrames()

  const empty = view.byId('rev-empty')
  assert.ok(empty)
  assert.equal(empty.tabIndex, -1)
  assert.equal(empty.children.join(''), '待审稿件已全部处理')
  assert.equal(view.document.activeElement, empty)
})

test('请求等待期间与刷新等待期间用户主动移焦到外部控件时，绝不抢回焦点', async () => {
  // 场景 A：PATCH 请求等待期间用户主动将焦点移至弹窗/队列外的控件
  const w1 = edition('w1')
  const w2 = edition('w2')
  const viewA = fixture({ apiMode: 'deferred' })
  viewA.setDetail(w1)
  const two = makeResults([w1, w2])
  viewA.render(two)

  const card1 = viewA.byId('rev-card-w1')
  card1.onClick({ currentTarget: card1 })
  viewA.render(two)
  viewA.findButton('通过审核').onClick({ currentTarget: viewA.findButton('通过审核') })
  viewA.render(two)
  const confirmA = viewA.findButton('确认通过审核')
  viewA.document.activeElement = confirmA
  confirmA.onClick({ currentTarget: confirmA })
  viewA.render(two)

  // 请求飞行期间，用户将焦点移到外部控件（如页头刷新按钮）
  const externalControl = { tagName: 'BUTTON', id: 'header-refresh', isConnected: true, contains: () => false }
  viewA.document.dispatchFocusIn(externalControl)

  viewA.requests[0].resolve({})
  await viewA.flushMicrotasks()
  viewA.render(two)
  viewA.render(makeResults([w2]))
  viewA.flushFrames()

  assert.equal(viewA.document.activeElement, externalControl)

  // 场景 B：PATCH 成功后弹窗已关闭、等待列表 GET 刷新返回期间，用户主动将焦点移到状态 Tab / 外部按钮
  const viewB = fixture()
  viewB.setDetail(w1)
  viewB.render(two)

  const card1B = viewB.byId('rev-card-w1')
  card1B.onClick({ currentTarget: card1B })
  viewB.render(two)
  viewB.findButton('通过审核').onClick({ currentTarget: viewB.findButton('通过审核') })
  viewB.render(two)
  const confirmB = viewB.findButton('确认通过审核')
  viewB.document.activeElement = confirmB
  confirmB.onClick({ currentTarget: confirmB })

  await viewB.flushMicrotasks()
  // 弹窗关闭，但新列表尚未到达
  viewB.render(two)
  assert.equal(viewB.byType('Dialog').length, 0)

  const externalTab = { tagName: 'BUTTON', id: 'tab-rejected', isConnected: true, contains: () => false }
  viewB.document.dispatchFocusIn(externalTab)

  // 列表刷新返回后，焦点仍必须留在外部控件上
  viewB.render(makeResults([w2]))
  viewB.flushFrames()
  assert.equal(viewB.document.activeElement, externalTab)
})

test('提交失败时保留已输入的审核意见、保持弹窗打开并将焦点保留在确认按钮上', async () => {
  const w1 = edition('w1')
  const w2 = edition('w2')
  const view = fixture({ apiMode: 'deferred' })
  view.setDetail(w1)

  const two = makeResults([w1, w2])
  view.render(two)
  const card1 = view.byId('rev-card-w1')
  card1.onClick({ currentTarget: card1 })
  view.render(two)

  const textarea = view.byType('textarea')[0]
  textarea.onChange({ target: { value: '请补充原作者链接和协议文本' } })
  view.render(two)

  view.findButton('退回修改').onClick({ currentTarget: view.findButton('退回修改') })
  view.render(two)
  const confirmBtn = view.findButton('确认退回修改')
  view.document.activeElement = confirmBtn
  confirmBtn.onClick({ currentTarget: confirmBtn })
  view.render(two)

  // 模拟请求中按钮被禁用导致焦点短暂跌落到 body
  view.document.activeElement = view.document.body
  view.requests[0].reject(new Error('网络波动，提交失败'))
  await view.flushMicrotasks()
  view.render(two)
  // 模拟 React 重渲染后原 confirmBtn 在 DOM 中保持连接
  confirmBtn.isConnected = true
  view.flushFrames()

  // 弹窗仍打开、审核意见完整保留、显示错误提示、焦点回到确认按钮
  assert.equal(view.byType('Dialog').length, 1)
  assert.equal(view.byType('textarea')[0].value, '请补充原作者链接和协议文本')
  const alertNode = view.nodes.find(n => n.role === 'alert' && n.isConnected)
  assert.ok(alertNode)
  assert.equal(alertNode.children.join(''), '网络波动，提交失败')
  assert.equal(view.findButton('确认退回修改') !== undefined, true)
  assert.equal(view.document.activeElement, confirmBtn)
})

test('等待期间切换状态标签时不抢焦，且只读身份无法看到审核处置按钮', async () => {
  const w1 = edition('w1')
  const w2 = edition('w2')
  const view = fixture({ apiMode: 'deferred' })
  view.setDetail(w1)

  const two = makeResults([w1, w2])
  view.render(two)
  const card1 = view.byId('rev-card-w1')
  card1.onClick({ currentTarget: card1 })
  view.render(two)
  view.findButton('通过审核').onClick({ currentTarget: view.findButton('通过审核') })
  view.render(two)
  const confirmBtn = view.findButton('确认通过审核')
  confirmBtn.onClick({ currentTarget: confirmBtn })
  view.requests[0].resolve({})
  await view.flushMicrotasks()
  view.render(two)

  // 刷新返回前切换状态标签到「已退回」
  const tabs = view.byType('GlassTabs').find(n => n['aria-label'] === '审核状态')
  const tabEl = { tagName: 'BUTTON', id: 'status-tab-rejected', isConnected: true, contains: () => false }
  view.document.activeElement = tabEl
  tabs.onValueChange('rejected')
  view.render(makeResults([w2], { counts: { pending: 0, rejected: 1, published: 1, reports: 0 } }))
  view.flushFrames()

  assert.equal(view.document.activeElement, tabEl)

  // 只读身份（canDecide=false）打开待审弹窗不会出现审核操作栏
  const readonly = fixture({ canDecide: false })
  readonly.setDetail(w1)
  readonly.render(two)
  readonly.byId('rev-card-w1').onClick({ currentTarget: readonly.byId('rev-card-w1') })
  readonly.render(two)
  assert.equal(readonly.findButton('通过审核'), undefined)
  assert.equal(readonly.findButton('退回修改'), undefined)
  assert.equal(readonly.nodes.some(n => n.type === 'textarea' && n.isConnected), false)
})

test('举报队列版本变更单按钮失败后恢复确认按钮焦点，成功后聚焦下一条举报', async () => {
  const r1 = {
    ticket: 'tk-1',
    reason: 'broken',
    id: 'work-1',
    sent: 1735689600000,
    edition: 1,
    note: '页面报错',
    work: { ...edition('work-1'), status: 'published', published: 2 },
  }
  const r2 = {
    ticket: 'tk-2',
    reason: 'other',
    id: 'work-2',
    sent: 1735689660000,
    edition: 1,
    note: '说明缺失',
    work: { ...edition('work-2'), status: 'published', published: 1 },
  }
  const view = fixture({ apiMode: 'deferred' })
  const list = makeResults([r1, r2], { counts: { pending: 0, rejected: 0, published: 0, reports: 2 } })
  view.render(list)

  const card1 = view.byId('rev-card-tk-1')
  card1.onClick({ currentTarget: card1 })
  view.render(list)

  const resolveBtn = view.findButton('关闭举报')
  resolveBtn.onClick({ currentTarget: resolveBtn })
  view.render(list)
  const confirmResolve = view.findButton('确认关闭举报')
  assert.equal(confirmResolve.type, 'GlassButton')
  view.document.activeElement = confirmResolve
  confirmResolve.onClick({ currentTarget: confirmResolve })
  view.render(list)

  // 失败且因按钮 disabled 掉到 body -> 解除 busy 后恢复到确认按钮
  view.document.activeElement = view.document.body
  view.requests[0].reject(new Error('关闭失败'))
  await view.flushMicrotasks()
  view.render(list)
  confirmResolve.isConnected = true
  confirmResolve.disabled = false
  view.flushFrames()
  assert.equal(view.document.activeElement, confirmResolve)

  // 重试成功 -> 焦点落到下一条举报 tk-2
  view.setMode('resolve')
  const retryBtn = view.findButton('确认关闭举报')
  view.document.activeElement = retryBtn
  retryBtn.onClick({ currentTarget: retryBtn })
  await view.flushMicrotasks()
  view.render(list)
  view.render(makeResults([r2], { counts: { pending: 0, rejected: 0, published: 0, reports: 1 } }))
  view.document.activeElement = view.document.body
  view.flushFrames()
  assert.equal(view.document.activeElement, view.byId('rev-card-tk-2'))
})

test('延迟提交期间窗口重获焦先返回仍含旧稿件的列表，提交成功后仍准确移焦并排除旧卡', async () => {
  // 场景 A：单条待审稿件延迟提交期间触发 window.focus 先返回含旧稿件的新对象，随后 PATCH 成功返回空列表 -> 聚焦 .or-empty（非 BODY）
  const w1 = edition('w1')
  const view = fixture({ apiMode: 'deferred' })
  view.setDetail(w1)

  const initial = makeResults([w1])
  view.render(initial)

  const card1 = view.byId('rev-card-w1')
  assert.ok(card1)
  view.document.activeElement = card1
  card1.onClick({ currentTarget: card1 })
  view.render(initial)

  view.findButton('通过审核').onClick({ currentTarget: view.findButton('通过审核') })
  view.render(initial)
  const confirmBtn = view.findButton('确认通过审核')
  assert.ok(confirmBtn)
  view.document.activeElement = confirmBtn
  confirmBtn.onClick({ currentTarget: confirmBtn })
  view.render(initial)

  // PATCH 延迟未返回期间，窗口重新获焦触发刷新并返回仍包含旧稿件 w1 的新列表对象
  view.window.dispatchFocus()
  assert.ok(view.retryCount >= 1)
  const staleAfterFocus = makeResults([edition('w1')])
  assert.notEqual(staleAfterFocus, initial)
  view.render(staleAfterFocus)
  view.flushFrames()
  assert.equal(view.byType('Dialog').length, 1)

  // PATCH 成功返回并关闭弹窗，此时当前列表仍是包含旧稿件的 staleAfterFocus（不能提前消费计划或把焦点落回旧卡）
  view.requests[0].resolve({})
  await view.flushMicrotasks()
  view.render(staleAfterFocus)
  assert.equal(view.byType('Dialog').length, 0)
  view.document.activeElement = view.document.body
  view.flushFrames()
  assert.notEqual(view.document.activeElement, view.byId('rev-card-w1'))

  // 即使提交后仍先收到一次迟到的旧快照（仍含 w1），也不应消费焦点计划
  const lateStale = makeResults([edition('w1')])
  view.render(lateStale)
  view.flushFrames()
  assert.notEqual(view.document.activeElement, view.byId('rev-card-w1'))

  // 真正移除旧稿件后的空列表到达 -> 焦点准确落到 .or-empty，绝不落到 BODY
  view.render(makeResults([]))
  view.document.activeElement = view.document.body
  view.flushFrames()

  const empty = view.byId('rev-empty')
  assert.ok(empty)
  assert.equal(empty.className, 'or-empty')
  assert.notEqual(view.document.activeElement, view.document.body)
  assert.equal(view.document.activeElement, empty)

  // 场景 B：2 条待审稿件，提交第 1 条期间 window.focus 返回仍含第 1 条的新列表，随后刷新仅剩第 2 条 -> 排除旧卡落到第 2 条
  const a1 = edition('a1')
  const a2 = edition('a2')
  const viewB = fixture({ apiMode: 'deferred' })
  viewB.setDetail(a1)

  const initialTwo = makeResults([a1, a2])
  viewB.render(initialTwo)

  const cardA1 = viewB.byId('rev-card-a1')
  viewB.document.activeElement = cardA1
  cardA1.onClick({ currentTarget: cardA1 })
  viewB.render(initialTwo)

  viewB.findButton('通过审核').onClick({ currentTarget: viewB.findButton('通过审核') })
  viewB.render(initialTwo)
  const confirmB = viewB.findButton('确认通过审核')
  viewB.document.activeElement = confirmB
  confirmB.onClick({ currentTarget: confirmB })
  viewB.render(initialTwo)

  // 提交飞行期间窗口重获焦先返回仍含 a1 的新列表对象
  viewB.window.dispatchFocus()
  assert.ok(viewB.retryCount >= 1)
  const staleTwo = makeResults([edition('a1'), edition('a2')])
  viewB.render(staleTwo)
  viewB.flushFrames()

  // PATCH 成功后先在仍含 a1 的列表上关闭弹窗，焦点计划必须等待 a1 真正消失
  viewB.requests[0].resolve({})
  await viewB.flushMicrotasks()
  viewB.render(staleTwo)
  assert.equal(viewB.byType('Dialog').length, 0)
  viewB.document.activeElement = viewB.document.body
  viewB.flushFrames()
  assert.notEqual(viewB.document.activeElement, viewB.byId('rev-card-a1'))

  // 刷新返回仅剩 a2 的列表 -> 排除旧卡 a1，焦点准确落到第 2 条 a2
  viewB.render(makeResults([a2]))
  viewB.document.activeElement = viewB.document.body
  viewB.flushFrames()
  assert.equal(viewB.byId('rev-card-a1'), undefined)
  assert.equal(viewB.document.activeElement, viewB.byId('rev-card-a2'))
})

test('13 条待审进入第 2 页并通过唯一末项回落第 1 页时，焦点落到相邻第 12 条而非第 1 条', async () => {
  const items = Array.from({ length: 13 }, (_, index) => edition('w' + (index + 1)))
  const view = fixture()
  view.setDetail(items[12])

  // 第 1 页渲染 1..12 条，总计 13 条（2 页）
  const page1Before = makeResults(items.slice(0, 12), {
    page: 1,
    counts: { pending: 13, rejected: 0, published: 0, reports: 0 },
  })
  view.render(page1Before)
  const pager = view.byType('PageTurn')[0]
  assert.ok(pager)
  assert.equal(pager.page, 1)
  assert.equal(pager.pages, 2)

  // 翻到第 2 页（仅第 13 条）
  pager.change(2)
  const page2 = makeResults([items[12]], {
    page: 2,
    counts: { pending: 13, rejected: 0, published: 0, reports: 0 },
  })
  view.render(page2)
  const card13 = view.byId('rev-card-w13')
  assert.ok(card13)
  assert.equal(view.byId('rev-card-w12'), undefined)

  // 在第 2 页打开并确认通过第 13 条
  view.document.activeElement = card13
  card13.onClick({ currentTarget: card13 })
  view.render(page2)
  view.findButton('通过审核').onClick({ currentTarget: view.findButton('通过审核') })
  view.render(page2)
  const confirmBtn = view.findButton('确认通过审核')
  assert.ok(confirmBtn)
  view.document.activeElement = confirmBtn
  confirmBtn.onClick({ currentTarget: confirmBtn })

  await view.flushMicrotasks()
  view.render(page2)
  assert.equal(view.byType('Dialog').length, 0)

  // 第 2 页刷新接口回落到第 1 页（1..12 条），触发页码自动同步为 1，并经历 useData 切页加载态后渲染第 1 页
  const page1After = makeResults(items.slice(0, 12), {
    page: 1,
    counts: { pending: 12, rejected: 0, published: 1, reports: 0 },
  })
  view.render(page1After)
  view.document.activeElement = view.document.body
  view.flushFrames()

  view.render(undefined)
  view.document.activeElement = view.document.body
  view.flushFrames()

  view.render(page1After)
  view.document.activeElement = view.document.body
  view.flushFrames()

  const card12 = view.byId('rev-card-w12')
  const card1 = view.byId('rev-card-w1')
  assert.ok(card12)
  assert.ok(card1)
  assert.notEqual(view.document.activeElement, card1)
  assert.equal(view.document.activeElement, card12)
})

