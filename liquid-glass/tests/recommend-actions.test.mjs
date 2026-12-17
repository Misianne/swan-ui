import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'

const source = readFileSync(new URL('../src/site/ops/recommend.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'recommend.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

function pick(id, reason = 'purpose', extra = {}) {
  return {
    id,
    title: '作品 ' + id,
    author: '作者',
    source: '21st',
    path: '/components/' + id,
    category: 'controls',
    kind: 'glass',
    reason,
    score: reason === 'pin' ? 0 : 88,
    signals: [26, 19, 15, 0, 12, 16, 0, 0, 0, 0],
    fresh: false,
    featured: false,
    ...extra,
  }
}

function resource(id) {
  return {
    id,
    title: '条目 ' + id,
    author: '作者',
    source: '21st',
    path: '/components/' + id,
    category: 'controls',
    kind: 'glass',
  }
}

function fixture({ owner = true, permissions = [], submitMode = 'resolve' } = {}) {
  let nodes = []
  const slots = []
  const effectDeps = []
  const effectCleanups = []
  const pendingEffects = []
  const frames = []
  const submits = []
  let cursor = 0
  let data = null
  let busy = false
  let issue = null
  let mode = submitMode

  const document = {
    body: { tagName: 'BODY', isConnected: true },
    documentElement: { tagName: 'HTML', isConnected: true },
    activeElement: null,
    getElementById(id) {
      return nodes.find(node => node.id === id) ?? null
    },
  }
  document.activeElement = document.body

  const context = {
    document,
    Promise,
    encodeURIComponent,
    requestAnimationFrame(fn) {
      const id = frames.push(fn)
      return id
    },
    cancelAnimationFrame(id) {
      if (id > 0 && id <= frames.length) frames[id - 1] = null
    },
    memo: fn => fn,
    useId: () => 'rc',
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], next => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next
      }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useEffect(fn, deps) {
      const index = cursor++
      const prev = effectDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      effectDeps[index] = deps
      if (changed) pendingEffects.push({ index, fn })
    },
    useDesk: () => ({
      data,
      busy,
      issue,
      wait: { type: 'wait' },
      retry() {},
      submit(body, notice, done) {
        submits.push({ body, notice, done })
        if (mode === 'resolve') {
          done?.()
          return Promise.resolve()
        }
        if (mode === 'fail') {
          issue = { type: 'issue', text: '保存失败' }
          return Promise.resolve()
        }
        if (mode === 'deferred') {
          let finish
          const promise = new Promise(resolve => { finish = resolve })
          submits.at(-1).complete = (ok = true) => {
            if (ok) done?.()
            else issue = { type: 'issue', text: '保存失败' }
            finish()
          }
          return promise
        }
        return Promise.resolve()
      },
    }),
    useData: () => ({ data: { self: { owner, permissions } } }),
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    SwanSelect: 'SwanSelect',
    Icon: 'Icon',
    DeskSearch: 'DeskSearch',
    Pill: 'Pill',
    ViewLink: 'ViewLink',
    fragment: 'fragment',
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      const node = {
        type,
        ...(props ?? {}),
        children: flat,
        isConnected: true,
        focus() { document.activeElement = this },
      }
      if (props?.ref) props.ref.current = node
      nodes.push(node)
      return node
    },
  }

  script.runInNewContext(context)

  function render(nextData, nextBusy = busy) {
    for (const node of nodes) node.isConnected = false
    data = nextData
    busy = nextBusy
    nodes = []
    cursor = 0
    pendingEffects.length = 0
    context.Recommendations({
      account: 'owner-1',
      owner,
      permissions,
      refresh: 0,
      changed() {},
      notify() {},
    })
    for (const item of pendingEffects.splice(0)) {
      effectCleanups[item.index]?.()
      effectCleanups[item.index] = item.fn() ?? null
    }
  }

  function flushFrames() {
    for (const fn of frames.splice(0)) fn?.()
  }

  function byId(id) {
    return nodes.find(node => node.id === id)
  }

  function byClass(cls) {
    return nodes.filter(node => typeof node.className === 'string' && node.className.split(/\s+/).includes(cls))
  }

  return {
    render,
    flushFrames,
    byId,
    byClass,
    get nodes() { return nodes },
    submits,
    document,
    setMode(next) { mode = next },
  }
}

function makeData({ items = [], excluded = [], unavailable = [] } = {}) {
  return {
    settings: { version: 3, strict: false, window: 14 },
    pool: { eligible: 42, fresh: 6, needsReview: 0 },
    current: resource('cur'),
    results: [],
    items,
    excluded,
    unavailable,
  }
}

test('自动推荐、置顶与已排除行使用独立轻量按钮区分语义，且不新增每行 WebGL 画布', () => {
  const view = fixture()
  view.render(makeData({
    items: [pick('p1', 'pin'), pick('a1', 'purpose')],
    excluded: [resource('e1')],
    unavailable: ['u1'],
  }))

  // Pinned row has restore button separated from exclude button.
  const pinRestore = view.byId('rc-item-p1')
  const pinHide = view.byId('rc-hide-p1')
  assert.ok(pinRestore.className.includes('rc-action-restore'))
  assert.equal(pinRestore['aria-label'], '恢复自动 · 作品 p1')
  assert.equal(pinRestore.type, 'button')
  assert.ok(pinHide.className.includes('rc-action-hide'))
  assert.equal(pinHide['aria-label'], '排除 · 作品 p1')

  // Auto-recommended row has pin button separated from exclude button.
  const autoPin = view.byId('rc-item-a1')
  const autoHide = view.byId('rc-hide-a1')
  assert.ok(autoPin.className.includes('rc-action-pin'))
  assert.equal(autoPin['aria-label'], '置顶 · 作品 a1')
  assert.ok(autoHide.className.includes('rc-action-hide'))

  // Visual separator divides order action from destructive exclude action in every row.
  assert.equal(view.byClass('rc-commands-sep').length, 2)

  // Excluded and unavailable rows use the same restore action styling.
  assert.ok(view.byId('rc-paused-e1').className.includes('rc-action-restore'))
  assert.equal(view.byId('rc-paused-e1')['aria-label'], '恢复自动 · 条目 e1')
  assert.ok(view.byId('rc-paused-u1').className.includes('rc-action-restore'))
  assert.equal(view.byId('rc-paused-u1')['aria-label'], '恢复自动 · u1')

  // Whole-row links and explain buttons keep their original semantics.
  const links = view.nodes.filter(n => n.type === 'a' && n.href === '/components/a1')
  assert.equal(links.length, 1)
  assert.equal(links[0].target, '_blank')
  const explain = view.byClass('rc-explain')
  assert.equal(explain.length, 2)
  assert.equal(explain[0]['aria-expanded'], false)

  // Zero GlassButton / GlassButtonGroup inside recommendation rows or paused rows.
  const rowContainers = [...view.byClass('rc-record'), ...view.byClass('rc-paused')]
  const containsGlass = node => {
    if (!node || typeof node !== 'object') return false
    if (node.type === 'GlassButton' || node.type === 'GlassButtonGroup') return true
    return Array.isArray(node.children) && node.children.some(containsGlass)
  }
  assert.equal(rowContainers.some(containsGlass), false)
})

test('置顶满三项时禁用自动行置顶但保留排除与恢复自动，只读角色不显示写操作', () => {
  const view = fixture()
  view.render(makeData({
    items: [pick('p1', 'pin'), pick('p2', 'pin'), pick('p3', 'pin'), pick('a1', 'purpose')],
    excluded: [resource('e1')],
  }))

  assert.equal(view.byId('rc-item-a1').disabled, true)
  assert.ok(view.byId('rc-item-a1').title.includes('3'))
  assert.equal(view.byId('rc-hide-a1').disabled, false)
  assert.equal(view.byId('rc-item-p1').disabled, false)
  assert.equal(view.byId('rc-paused-e1').disabled, false)

  // Read-only role renders no row write buttons.
  const readonly = fixture({ owner: false, permissions: ['recommend.view'] })
  readonly.render(makeData({
    items: [pick('p1', 'pin'), pick('a1', 'purpose')],
    excluded: [resource('e1')],
  }))
  assert.equal(readonly.byClass('rc-commands').length, 0)
  assert.equal(readonly.byId('rc-item-a1'), undefined)
  assert.equal(readonly.byId('rc-paused-e1'), undefined)
  assert.equal(readonly.byClass('rc-explain').length, 2)
})

test('提交中防止同步连点重复请求，失败后解锁可重试且不抢走焦点', async () => {
  const view = fixture({ submitMode: 'deferred' })
  const initial = makeData({ items: [pick('a1', 'purpose'), pick('a2', 'purpose')] })
  view.render(initial)

  const pinButton = view.byId('rc-item-a1')
  view.document.activeElement = pinButton

  // Synchronous double-click before React re-renders only sends one request.
  pinButton.onClick({ currentTarget: pinButton })
  pinButton.onClick({ currentTarget: pinButton })
  assert.equal(view.submits.length, 1)
  assert.deepEqual({ ...view.submits[0].body }, { action: 'pin', id: 'cur', target: 'a1', version: 3 })

  // Disabling the button makes Chromium drop focus to the document body.
  view.render(initial)
  assert.equal(view.byId('rc-item-a1').disabled, true)
  view.document.activeElement = view.document.body
  view.submits[0].complete(false)
  await Promise.resolve()
  await Promise.resolve()
  view.render(initial)
  view.flushFrames()
  assert.equal(view.document.activeElement, view.byId('rc-item-a1'))

  // Retry succeeds.
  view.setMode('resolve')
  const retryButton = view.byId('rc-item-a1')
  retryButton.onClick({ currentTarget: retryButton })
  assert.equal(view.submits.length, 2)
  await Promise.resolve()
  view.render(initial)
  assert.equal(view.byId('rc-item-a2').disabled, true)
  view.byId('rc-item-a2').onClick({ currentTarget: view.byId('rc-item-a2') })
  assert.equal(view.submits.length, 2)
  view.render(makeData({ items: [pick('a1', 'pin'), pick('a2')] }))
  view.flushFrames()
  assert.equal(view.byId('rc-item-a2').disabled, false)
  assert.equal(view.document.activeElement, view.byId('rc-item-a1'))
})

test('排除或恢复导致当前行消失时，键盘焦点合理落到相邻项、已排除区或顶部入口', async () => {
  // 1. Exclude middle row -> focus moves to next row (skipping disabled pin button when 3 pinned).
  const view = fixture()
  view.render(makeData({
    items: [pick('p1', 'pin'), pick('p2', 'pin'), pick('p3', 'pin'), pick('a1', 'purpose'), pick('a2', 'purpose')],
  }))
  const hideA1 = view.byId('rc-hide-a1')
  view.document.activeElement = hideA1
  hideA1.onClick({ currentTarget: hideA1 })
  await Promise.resolve()
  view.render(makeData({
    items: [pick('p1', 'pin'), pick('p2', 'pin'), pick('p3', 'pin'), pick('a2', 'purpose')],
    excluded: [resource('a1')],
  }))
  view.document.activeElement = view.document.body
  view.flushFrames()
  // a2's pin button is disabled (3 pinned), so focus lands on a2's enabled exclude button.
  assert.equal(view.document.activeElement, view.byId('rc-hide-a2'))

  // 2. Exclude only remaining row -> focus lands on its restore button in excluded section.
  const only = fixture()
  only.render(makeData({ items: [pick('a1', 'purpose')] }))
  const hideOnly = only.byId('rc-hide-a1')
  only.document.activeElement = hideOnly
  hideOnly.onClick({ currentTarget: hideOnly })
  await Promise.resolve()
  only.render(makeData({ items: [], excluded: [resource('a1')] }))
  only.document.activeElement = only.document.body
  only.flushFrames()
  assert.equal(only.document.activeElement, only.byId('rc-paused-a1'))

  // 3. Restore last excluded row -> focus lands on the restored row in items (or root if absent).
  const restore = fixture()
  restore.render(makeData({ items: [], excluded: [resource('e1')] }))
  const restoreBtn = restore.byId('rc-paused-e1')
  restore.document.activeElement = restoreBtn
  restoreBtn.onClick({ currentTarget: restoreBtn })
  await Promise.resolve()
  restore.render(makeData({ items: [pick('e1', 'purpose')], excluded: [] }))
  restore.document.activeElement = restore.document.body
  restore.flushFrames()
  assert.equal(restore.document.activeElement, restore.byId('rc-item-e1'))

  // 4. Restore excluded row when user actively moved focus elsewhere -> do not steal focus.
  const manual = fixture()
  manual.render(makeData({ items: [pick('a1', 'purpose')], excluded: [resource('e1')] }))
  const btn = manual.byId('rc-paused-e1')
  btn.onClick({ currentTarget: btn })
  await Promise.resolve()
  manual.render(makeData({ items: [pick('a1', 'purpose'), pick('e1', 'purpose')], excluded: [] }))
  const other = manual.byId('rc-root')
  manual.document.activeElement = other
  manual.flushFrames()
  assert.equal(manual.document.activeElement, other)
})
