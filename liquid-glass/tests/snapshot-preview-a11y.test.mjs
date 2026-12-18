import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES, brand, GLASS_PROJECT } from '../src/site/i18n.ts'
import { UI } from '../src/site/ui.ts'

const labelsSource = readFileSync(new URL('../src/site/collection/labels.ts', import.meta.url), 'utf8')
const { code: labelsCode } = await transformWithOxc(labelsSource, 'labels.ts')
const labels = runInNewContext(
  labelsCode.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nlabels',
  { LOCALES, brand, GLASS_PROJECT },
)

const sourcePath = new URL('../src/site/collection/snapshot-preview.tsx', import.meta.url)
const rawSource = readFileSync(sourcePath, 'utf8')
const { code } = await transformWithOxc(rawSource, 'snapshot-preview.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const compiled = code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nSnapshotPreview'

function walk(node, ancestors = []) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(child => walk(child, ancestors))
  return [
    { node, ancestors },
    ...(node.children ?? []).flatMap(child => walk(child, [...ancestors, node])),
  ]
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return String(node)
}

function liveRegionsOf(tree) {
  return walk(tree).filter(({ node }) =>
    node.props?.role === 'alert' ||
    node.props?.role === 'status' ||
    node.props?.['aria-live'] != null,
  )
}

function visibleAndAccessible(entry) {
  for (const el of [...entry.ancestors, entry.node]) {
    assert.notEqual(el.props?.['aria-hidden'], true)
    assert.notEqual(el.props?.['aria-hidden'], 'true')
    assert.notEqual(el.props?.hidden, true)
    assert.equal(el.props?.['aria-busy'], undefined, 'live region 及其祖先不得设置 aria-busy 以免抑制播报')
  }
  assert.equal(entry.node.props?.tabIndex, undefined, 'live region 不应可聚焦')
  assert.equal(entry.node.props?.autoFocus, undefined, 'live region 不得自动抢焦')
}

function createHarness() {
  const timers = new Map()
  const observers = []
  let nextTimer = 1
  const focusedBefore = { tag: 'A', id: 'back-link' }
  const doc = {
    body: { tag: 'BODY' },
    activeElement: focusedBefore,
  }
  const win = Object.assign(new EventTarget(), {
    matchMedia: () => ({ matches: false }),
    setTimeout(fn, ms) {
      const id = nextTimer++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
  })

  class SyntheticIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback
      this.options = options
      this.targets = new Set()
      this.disconnected = false
      observers.push(this)
    }
    observe(target) { this.targets.add(target) }
    disconnect() { this.targets.clear(); this.disconnected = true }
    emit(isIntersecting, target) {
      if (this.disconnected) return
      this.callback([{ isIntersecting, target }], this)
    }
  }

  // Compile a dedicated module instance per harness so the module-level queue stays isolated per test.
  const hooks = {
    useState: null,
    useEffect: null,
    useRef: null,
  }
  const scope = {
    window: win,
    document: doc,
    IntersectionObserver: SyntheticIntersectionObserver,
    fetch: () => Promise.resolve({ ok: true, json: async () => ({}) }),
    UI,
    labels,
    useViewport() {},
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    fragment: 'fragment',
    element: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: initial => hooks.useState(initial),
    useEffect: (setup, deps) => hooks.useEffect(setup, deps),
    useRef: initial => hooks.useRef(initial),
  }
  const SnapshotPreview = runInNewContext(compiled, scope)

  function mount(initialProps) {
    const slots = []
    const pending = []
    const cardEl = new EventTarget()
    const hostEl = { closest: selector => (selector === '.sw-card' ? cardEl : null) }
    let cursor = 0
    let dirty = false
    let tree = null
    let currentProps = initialProps
    let currentFrameKey = null
    let currentFrameWindow = null

    function bindHooks() {
      hooks.useState = initial => {
        const i = cursor++
        if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
        return [
          slots[i].value,
          next => {
            const value = typeof next === 'function' ? next(slots[i].value) : next
            if (!Object.is(value, slots[i].value)) {
              slots[i].value = value
              dirty = true
            }
          },
        ]
      }
      hooks.useRef = initial => {
        const i = cursor++
        return (slots[i] ??= { current: initial })
      }
      hooks.useEffect = (setup, deps) => {
        const i = cursor++
        const prev = slots[i]
        if (!prev || !deps || deps.some((dep, j) => !Object.is(dep, prev.deps[j]))) {
          slots[i] = { deps, cleanup: prev?.cleanup }
          pending.push(() => {
            prev?.cleanup?.()
            slots[i].cleanup = setup()
          })
        }
      }
    }

    function attachRefs(root) {
      const nodes = walk(root).map(entry => entry.node)
      const hostNode = nodes.find(node => node.props?.className === 'sw-render')
      if (hostNode?.props?.ref) hostNode.props.ref.current = hostEl
      const iframeNode = nodes.find(node => node.type === 'iframe')
      if (iframeNode) {
        const key = String(iframeNode.props.key ?? '')
        if (!currentFrameWindow || currentFrameKey !== key) {
          currentFrameKey = key
          currentFrameWindow = { frameKey: key, postMessage() {} }
        }
        if (iframeNode.props.ref) iframeNode.props.ref.current = { contentWindow: currentFrameWindow }
      } else {
        currentFrameKey = null
        currentFrameWindow = null
      }
    }

    function render(nextProps = currentProps) {
      currentProps = { ...currentProps, ...nextProps }
      let rounds = 0
      do {
        assert(++rounds < 10, 'effects should settle')
        dirty = false
        cursor = 0
        bindHooks()
        tree = SnapshotPreview(currentProps)
        attachRefs(tree)
        for (const run of pending.splice(0)) run()
      } while (dirty)
      return tree
    }

    render(initialProps)

    return {
      hostEl,
      cardEl,
      get tree() { return tree },
      get frameWindow() { return currentFrameWindow },
      render,
      iframes() {
        return walk(tree).map(e => e.node).filter(n => n.type === 'iframe')
      },
      alerts() {
        return walk(tree).filter(({ node }) => node.props?.role === 'alert')
      },
      statuses() {
        return walk(tree).filter(({ node }) => node.props?.role === 'status')
      },
      liveRegions() {
        return liveRegionsOf(tree)
      },
      button(label) {
        return walk(tree)
          .map(e => e.node)
          .find(n => (n.type === 'GlassButtonGroupItem' || n.type === 'GlassButton') && textOf(n) === label)
      },
      sendFrameMessage(data, origin = 'null') {
        assert.ok(currentFrameWindow, '当前应存在活动 iframe 以发送 postMessage')
        const event = new Event('message')
        Object.defineProperty(event, 'source', { value: currentFrameWindow })
        Object.defineProperty(event, 'origin', { value: origin })
        Object.defineProperty(event, 'data', { value: data })
        win.dispatchEvent(event)
        return render()
      },
      intersect(isIntersecting) {
        for (const obs of observers) {
          if (obs.targets.has(hostEl)) obs.emit(isIntersecting, hostEl)
        }
        return render()
      },
      unmount() {
        for (const slot of slots) slot?.cleanup?.()
      },
    }
  }

  function flushTimers(minMs = 0) {
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.ms >= minMs) {
        timers.delete(id)
        entry.fn()
      }
    }
  }

  return { doc, focusedBefore, mount, flushTimers, timers }
}

const EXPECTED = {
  zh: {
    loading: '正在渲染…',
    ready: '预览已就绪',
    noSource: '原包未提供源码',
    utility: '仅包含工具或依赖，未提供独立界面',
    runtime: '组件运行出错',
    timeout: '渲染超时',
    viewCode: '查看源码',
    retryOrCode: '可以重试或查看源码',
    retryOnly: '可以重试',
  },
  en: {
    loading: 'Rendering…',
    ready: 'Preview ready',
    noSource: 'No source included',
    utility: 'No standalone view in this package',
    runtime: 'Demo failed to run',
    timeout: 'Preview timed out',
    viewCode: 'View code',
    retryOrCode: 'You can retry or view code',
    retryOnly: 'You can retry',
  },
  ja: {
    loading: '描画中…',
    ready: 'プレビューの準備ができました',
    noSource: 'ソースなし',
    utility: '単体で表示できる画面がありません',
    runtime: '実行エラー',
    timeout: 'タイムアウト',
    viewCode: 'コードを表示',
    retryOrCode: '再試行するかコードを表示できます',
    retryOnly: '再試行できます',
  },
  ko: {
    loading: '불러오는 중…',
    ready: '미리보기가 준비되었습니다',
    noSource: '소스 파일 없음',
    utility: '독립 실행 화면이 없습니다',
    runtime: '실행 오류',
    timeout: '시간 초과',
    viewCode: '코드 보기',
    retryOrCode: '재시도하거나 코드 보기를 선택할 수 있습니다',
    retryOnly: '재시도할 수 있습니다',
  },
  tr: {
    loading: 'Yükleniyor…',
    ready: 'Önizleme hazır',
    noSource: 'Kaynak dosyası yok',
    utility: 'Bağımsız görünüm yok',
    runtime: 'Çalıştırma hatası',
    timeout: 'Zaman aşımı',
    viewCode: 'Kodu göster',
    retryOrCode: 'Yeniden deneyebilir veya kodu gösterebilirsiniz',
    retryOnly: 'Yeniden deneyebilirsiniz',
  },
}

function makeItem(overrides = {}) {
  return {
    id: '21st-0123456789abcdef0123',
    title: 'Glass Card',
    category: 'blocks',
    author: 'tester',
    tags: [],
    image: false,
    count: 1,
    tile: null,
    ...overrides,
  }
}

test('缺入口（missing entry）：无源码与工具包缺独立界面均向辅助技术发出单一不重复 alert，不抢焦', () => {
  for (const locale of LOCALES) {
    const exp = EXPECTED[locale]

    // 1a. 无源码（count = 0）：立即可见 alert，无多余 iframe，不虚报不存在的操作按钮
    const h1 = createHarness()
    const noSource = h1.mount({ item: makeItem({ count: 0 }), locale, openCode: () => {} })
    assert.equal(noSource.tree.props['data-state'], 'failed')
    assert.equal(noSource.iframes().length, 0)
    assert.equal(noSource.alerts().length, 1)
    assert.equal(noSource.statuses().length, 1)
    visibleAndAccessible(noSource.alerts()[0])
    visibleAndAccessible(noSource.statuses()[0])
    assert.equal(noSource.alerts()[0].node.props['aria-atomic'], 'true')
    assert.equal(textOf(noSource.alerts()[0].node), exp.noSource)
    assert.equal(textOf(noSource.statuses()[0].node), '', '错误态下礼貌状态区必须为空，避免重复播报')
    assert.equal(noSource.button(labels(locale).retry), undefined)
    assert.equal(noSource.button(exp.viewCode), undefined)
    assert.equal(h1.doc.activeElement, h1.focusedBefore)
    noSource.unmount()

    // 1b. 有源码但缺独立界面入口（utility）：loading -> utility alert（含重试与查看源码提示）
    const h2 = createHarness()
    let openedCode = 0
    const utility = h2.mount({ item: makeItem({ count: 2 }), locale, openCode: () => { openedCode++ } })
    assert.equal(utility.iframes().length, 1)
    assert.equal(utility.iframes()[0].props.sandbox, 'allow-scripts')
    assert.equal(utility.iframes()[0].props.referrerPolicy, 'no-referrer')
    assert.equal(utility.alerts().length, 0)
    assert.equal(utility.statuses().length, 1)
    assert.equal(textOf(utility.statuses()[0].node), exp.loading)

    utility.sendFrameMessage({ type: 'swan:unavailable', reason: 'utility' })
    assert.equal(utility.tree.props['data-state'], 'failed')
    assert.equal(utility.iframes().length, 0)
    assert.equal(utility.alerts().length, 1)
    assert.equal(utility.statuses().length, 1)
    const alertText = textOf(utility.alerts()[0].node)
    assert.ok(alertText.includes(exp.utility), `${locale} alert 应包含缺入口错误文案`)
    assert.ok(alertText.includes(exp.retryOrCode), `${locale} alert 应告知重试与查看源码可选操作`)
    assert.equal(textOf(utility.statuses()[0].node), '', '错误态下礼貌状态区必须为空')
    assert.equal(h2.doc.activeElement, h2.focusedBefore, '进入缺入口错误态不得自动抢焦')

    // 键盘可操作按钮：查看源码可用
    const viewCodeBtn = utility.button(exp.viewCode)
    const retryBtn = utility.button(labels(locale).retry)
    assert.ok(retryBtn && viewCodeBtn)
    viewCodeBtn.props.onClick()
    assert.equal(openedCode, 1)
    utility.unmount()
  }
})

test('运行失败（runtime error）：五语精准播报错误与可选操作、不重复播报、不抢焦，无 openCode 时仅提示重试', () => {
  for (const locale of LOCALES) {
    const exp = EXPECTED[locale]
    const h = createHarness()
    let codeClicks = 0
    const detail = h.mount({ item: makeItem(), locale, openCode: () => { codeClicks++ } })

    // 初始加载态：保留原沙盒约束，只有 1 个活跃礼貌通知
    const iframe = detail.iframes()[0]
    assert.ok(iframe)
    assert.equal(iframe.props.sandbox, 'allow-scripts')
    assert.equal(iframe.props.referrerPolicy, 'no-referrer')
    assert.equal(iframe.props.tabIndex, 0)
    assert.equal(detail.liveRegions().length, 1)
    assert.equal(detail.statuses()[0].node.props['aria-live'], 'polite')
    assert.equal(detail.statuses()[0].node.props['aria-atomic'], 'true')
    assert.equal(textOf(detail.statuses()[0].node), exp.loading)

    // 收到运行失败消息
    detail.sendFrameMessage({ type: 'swan:unavailable', reason: 'runtime' })
    assert.equal(detail.tree.props['data-state'], 'failed')
    assert.equal(detail.iframes().length, 0)
    assert.equal(detail.alerts().length, 1)
    assert.equal(detail.statuses().length, 1)
    const nonEmptyLive = detail.liveRegions().filter(({ node }) => textOf(node).trim().length > 0)
    assert.equal(nonEmptyLive.length, 1, '同一错误只能有一处非空动态通知')
    assert.equal(nonEmptyLive[0].node.props.role, 'alert')
    visibleAndAccessible(nonEmptyLive[0])
    const alertText = textOf(nonEmptyLive[0].node)
    assert.ok(alertText.includes(exp.runtime))
    assert.ok(alertText.includes(exp.retryOrCode))
    assert.equal(h.doc.activeElement, h.focusedBefore, '运行失败不得自动抢焦')
    assert.equal(walk(detail.tree).some(({ node }) => node.props?.autoFocus), false)

    // 验证查看源码按钮可用
    const viewCodeBtn = detail.button(exp.viewCode)
    assert.ok(viewCodeBtn)
    viewCodeBtn.props.onClick()
    assert.equal(codeClicks, 1)
    detail.unmount()

    // 未提供 openCode 时只渲染重试按钮且提示匹配
    const hRetryOnly = createHarness()
    const retryOnly = hRetryOnly.mount({ item: makeItem(), locale })
    retryOnly.sendFrameMessage('swan:unavailable')
    const alertOnly = textOf(retryOnly.alerts()[0].node)
    assert.ok(alertOnly.includes(exp.runtime))
    assert.ok(alertOnly.includes(exp.retryOnly))
    assert.ok(!alertOnly.includes(exp.retryOrCode))
    assert.ok(retryOnly.button(labels(locale).retry))
    assert.equal(retryOnly.button(exp.viewCode), undefined)
    retryOnly.unmount()
  }
})

test('超时（timeout）与键盘点击重试 → 加载中 → 恢复成功：完整覆盖五语状态转换、沙盒保留且绝不抢焦', () => {
  for (const locale of LOCALES) {
    const exp = EXPECTED[locale]
    const h = createHarness()
    const detail = h.mount({ item: makeItem(), locale, openCode: () => {} })

    // 1. 触发 15s 超时
    assert.equal(h.timers.size, 1)
    h.flushTimers(15000)
    detail.render()
    assert.equal(detail.tree.props['data-state'], 'failed')
    assert.equal(detail.iframes().length, 0)
    assert.equal(detail.alerts().length, 1)
    const timeoutAlert = textOf(detail.alerts()[0].node)
    assert.ok(timeoutAlert.includes(exp.timeout))
    assert.ok(timeoutAlert.includes(exp.retryOrCode))
    assert.equal(textOf(detail.statuses()[0].node), '')
    assert.equal(h.doc.activeElement, h.focusedBefore, '超时失败不得自动抢焦')

    // 2. 模拟用户通过键盘聚焦并触发重试按钮
    const retryBtn = detail.button(labels(locale).retry)
    assert.ok(retryBtn)
    const keyboardFocus = { tag: 'BUTTON', label: labels(locale).retry }
    h.doc.activeElement = keyboardFocus
    retryBtn.props.onClick()
    detail.render()

    assert.equal(detail.tree.props['data-state'], 'loading')
    assert.equal(detail.alerts().length, 0, '进入重试加载态后应移除旧 alert')
    assert.equal(detail.statuses().length, 1)
    assert.equal(textOf(detail.statuses()[0].node), exp.loading, '点击重试后礼貌状态区应播报正在渲染')
    const retriedIframe = detail.iframes()[0]
    assert.ok(retriedIframe)
    assert.equal(retriedIframe.props.key, 1)
    assert.equal(retriedIframe.props.sandbox, 'allow-scripts')
    assert.equal(retriedIframe.props.referrerPolicy, 'no-referrer')
    assert.equal(h.doc.activeElement, keyboardFocus, '点击重试进入加载态不得自动抢焦')

    // 3. 预览恢复成功（收到 swan:ready）
    detail.sendFrameMessage('swan:ready')
    assert.equal(detail.tree.props['data-state'], 'ready')
    assert.equal(detail.alerts().length, 0)
    assert.equal(detail.statuses().length, 1)
    assert.equal(textOf(detail.statuses()[0].node), exp.ready, '重试恢复成功后礼貌状态区应播报已就绪')
    assert.equal(detail.iframes().length, 1)
    assert.equal(detail.iframes()[0].props['data-playing'], true)
    assert.equal(detail.iframes()[0].props.sandbox, 'allow-scripts')
    assert.equal(h.doc.activeElement, keyboardFocus, '恢复成功后不得自动抢焦')

    detail.unmount()
  }
})

test('带静态封面图的详情预览：失败 → 重试加载中（封面图重现）→ 恢复成功，全程状态播报完整不丢失', () => {
  const h = createHarness()
  const detail = h.mount({ item: makeItem({ image: true }), locale: 'zh', openCode: () => {} })

  // 初始带封面加载：即使 hasCover=true，礼貌状态区依然播报正在渲染
  assert.equal(detail.alerts().length, 0)
  assert.equal(detail.statuses().length, 1)
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.loading)

  // 运行失败：隐藏封面图，切换为单一 alert
  detail.sendFrameMessage({ type: 'swan:unavailable', reason: 'runtime' })
  assert.equal(detail.alerts().length, 1)
  assert.equal(textOf(detail.statuses()[0].node), '')

  // 重试加载中：即使封面图重新覆盖，礼貌状态区依然从空切回“正在渲染…”
  detail.button(labels('zh').retry).props.onClick()
  detail.render()
  assert.equal(detail.alerts().length, 0)
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.loading)

  // 恢复成功：礼貌状态区播报“预览已就绪”
  detail.sendFrameMessage('swan:ready')
  assert.equal(detail.alerts().length, 0)
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.ready)
  assert.equal(h.doc.activeElement, h.focusedBefore)
  detail.unmount()
})

test('组件墙列表模式（多张卡片）：0 个多余 iframe、0 个 live region 重复播报', () => {
  const h = createHarness()
  const cards = [
    // 1. 带静态 tile 封面
    h.mount({ tile: true, locale: 'zh', item: makeItem({ id: '21st-00000000000000000001', tile: 'abc123' }) }),
    // 2. 带 image 封面
    h.mount({ tile: true, locale: 'en', item: makeItem({ id: '21st-00000000000000000002', image: true, tile: null }) }),
    // 3. 已知运行失败（无封面）
    h.mount({ tile: true, locale: 'zh', item: makeItem({ id: '21st-00000000000000000003', issue: 'runtime', tile: null }) }),
    // 4. 已知缺入口 utility（无封面）
    h.mount({ tile: true, locale: 'ja', item: makeItem({ id: '21st-00000000000000000004', issue: 'utility', tile: null }) }),
    // 5. 原包无源码（无封面）
    h.mount({ tile: true, locale: 'ko', item: makeItem({ id: '21st-00000000000000000005', count: 0, tile: null }) }),
    // 6. 无封面且无历史失败记录，进入视口后会按原队列尝试运行并失败/超时
    h.mount({ tile: true, locale: 'tr', item: makeItem({ id: '21st-00000000000000000006', tile: null }) }),
  ]

  // 初始未进入视口：6 张卡片合计 0 个 iframe、0 个 live region
  assert.equal(cards.reduce((sum, c) => sum + c.iframes().length, 0), 0, '列表冷启动不得创建额外 iframe')
  assert.equal(cards.reduce((sum, c) => sum + c.liveRegions().length, 0), 0, '列表模式绝不得渲染任何 live region')

  // 全部滚动进入视口
  for (const card of cards) card.intersect(true)

  // 前 5 张（有封面 / 已知失败 / 无源码）仍为 0 个 iframe
  for (let i = 0; i < 5; i++) {
    assert.equal(cards[i].iframes().length, 0, `卡片 #${i + 1} 不应创建多余 iframe`)
    assert.equal(cards[i].liveRegions().length, 0, `卡片 #${i + 1} 不应包含任何 live region`)
  }
  // 第 6 张无封面可执行卡片按原策略运行 1 个 sandbox iframe，且仍 0 live region
  assert.equal(cards[5].iframes().length, 1)
  assert.equal(cards[5].iframes()[0].props.sandbox, 'allow-scripts')
  assert.equal(cards[5].liveRegions().length, 0, '列表卡片加载态不得带有 role="status" 或 aria-live')

  // 第 6 张卡片运行失败后：卸载 iframe，仍为 0 live region，且不渲染详情操作按钮
  cards[5].sendFrameMessage({ type: 'swan:unavailable', reason: 'runtime' })
  assert.equal(cards[5].tree.props['data-state'], 'failed')
  assert.equal(cards[5].iframes().length, 0)
  assert.equal(cards.reduce((sum, c) => sum + c.liveRegions().length, 0), 0, '列表卡片失败态绝不得渲染任何 live region')
  assert.equal(cards[5].button(labels('tr').retry), undefined)
  assert.equal(h.doc.activeElement, h.focusedBefore)

  for (const card of cards) card.unmount()
})

test('连续失败后再重试恢复（runtime → 重试 → timeout → 重试 → ready）每次错误均生成独立 alert 且不重复播报', () => {
  const h = createHarness()
  const detail = h.mount({ item: makeItem(), locale: 'zh', openCode: () => {} })

  detail.sendFrameMessage({ type: 'swan:unavailable', reason: 'runtime' })
  assert.equal(detail.alerts().length, 1)
  assert.equal(detail.alerts()[0].node.props.key, '0:runtime')
  assert.ok(textOf(detail.alerts()[0].node).includes(EXPECTED.zh.runtime))
  assert.equal(textOf(detail.statuses()[0].node), '')

  // 第一次重试 -> 加载中
  detail.button(labels('zh').retry).props.onClick()
  detail.render()
  assert.equal(detail.alerts().length, 0)
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.loading)

  // 再次失败（超时）-> 新 key alert 挂载，礼貌区清空
  h.flushTimers(15000)
  detail.render()
  assert.equal(detail.alerts().length, 1)
  assert.equal(detail.alerts()[0].node.props.key, '1:timeout')
  assert.ok(textOf(detail.alerts()[0].node).includes(EXPECTED.zh.timeout))
  assert.equal(textOf(detail.statuses()[0].node), '')

  // 第二次重试 -> 恢复成功
  detail.button(labels('zh').retry).props.onClick()
  detail.render()
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.loading)
  detail.sendFrameMessage('swan:ready')
  assert.equal(detail.alerts().length, 0)
  assert.equal(textOf(detail.statuses()[0].node), EXPECTED.zh.ready)
  assert.equal(h.doc.activeElement, h.focusedBefore)
  detail.unmount()
})

test('详情 Viewer 无首图且无文件时仅播报一条对应语言的空态', async () => {
  const source = readFileSync(new URL('../src/site/collection/snapshot-detail.tsx', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, 'snapshot-detail.tsx', {
    jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
  })
  const Viewer = runInNewContext(code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nViewer', {
    UI,
    useState: value => [value, () => {}],
    element: (type, props, ...children) => ({ type, props, children }),
  })
  const expected = {
    zh: '此条目没有源文件。', en: 'This item has no source files.', ja: 'ソースファイルはありません。',
    ko: '소스 파일이 없습니다.', tr: 'Bu öğenin kaynak dosyası yok.',
  }
  for (const locale of LOCALES) {
    const tree = Viewer({ locale, item: makeItem({ count: 0, image: false, files: [] }) })
    const live = liveRegionsOf(tree)
    assert.equal(live.length, 1, locale)
    visibleAndAccessible(live[0])
    assert.equal(live[0].node.props.role, 'alert')
    assert.equal(live[0].node.props['aria-live'], undefined)
    assert.equal(textOf(live[0].node), expected[locale])
  }
})

test('snapshot-preview.tsx 不含 UTF-8 BOM', () => {
  assert.equal(rawSource.startsWith('\uFEFF'), false)
})
