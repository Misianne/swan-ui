import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'

async function mountScroll({
  viewportHeight = 800,
  scrollHeight = 4000,
  trackHeight = 760,
  trackTop = 20,
  scrollTop = 0,
} = {}) {
  const source = readFileSync(new URL('../src/site/controls/scroll.tsx', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, 'scroll.tsx', {
    jsx: { runtime: 'classic', pragma: 'element' },
  })

  let now = 1000
  let nextTimerId = 1
  let nextFrameId = 1
  const timers = new Map()
  const frames = new Map()
  const windowListeners = new Map()
  const trackListeners = new Map()
  const scrollCalls = []
  const capturedPointers = []
  const observedTargets = []
  let resizeCallback = null
  let observerDisconnected = false
  const mutationObservers = []
  const mutationObservations = []

  const counts = {
    rootClientHeight: 0,
    pageScrollHeight: 0,
    trackClientHeight: 0,
    trackRect: 0,
    thumbRect: 0,
    toggleAttribute: 0,
    hasAttribute: 0,
    heightWrites: 0,
    transformWrites: 0,
    setTimeout: 0,
    clearTimeout: 0,
  }

  const state = {
    viewportHeight,
    scrollHeight,
    trackHeight,
    trackTop,
    scrollTop,
    thumbTop: trackTop,
    thumbHeightPx: 152,
  }

  function add(map, type, fn) {
    if (!map.has(type)) map.set(type, new Set())
    map.get(type).add(fn)
  }
  function remove(map, type, fn) {
    map.get(type)?.delete(fn)
  }
  function emit(map, type, event = {}) {
    for (const fn of [...(map.get(type) ?? [])]) fn(event)
  }

  let heightValue = ''
  let transformValue = ''
  const thumb = {
    dataset: {},
    style: {
      get height() { return heightValue },
      set height(value) { counts.heightWrites++; heightValue = value },
      get transform() { return transformValue },
      set transform(value) { counts.transformWrites++; transformValue = value },
    },
    getBoundingClientRect() {
      counts.thumbRect++
      return {
        top: state.thumbTop,
        bottom: state.thumbTop + state.thumbHeightPx,
        height: state.thumbHeightPx,
      }
    },
  }

  const attributes = new Set()
  const track = {
    firstElementChild: thumb,
    dataset: {},
    get clientHeight() {
      counts.trackClientHeight++
      return state.trackHeight
    },
    hasAttribute(name) {
      counts.hasAttribute++
      return attributes.has(name)
    },
    toggleAttribute(name, force) {
      counts.toggleAttribute++
      const next = force === undefined ? !attributes.has(name) : Boolean(force)
      if (next) attributes.add(name)
      else attributes.delete(name)
      return next
    },
    getBoundingClientRect() {
      counts.trackRect++
      return { top: state.trackTop, bottom: state.trackTop + state.trackHeight, height: state.trackHeight }
    },
    setPointerCapture(id) {
      capturedPointers.push(id)
    },
    addEventListener(type, fn) { add(trackListeners, type, fn) },
    removeEventListener(type, fn) { remove(trackListeners, type, fn) },
  }

  const root = {
    dataset: {},
    get clientHeight() {
      counts.rootClientHeight++
      return state.viewportHeight
    },
  }

  const page = {
    get scrollHeight() {
      counts.pageScrollHeight++
      return state.scrollHeight
    },
    get scrollTop() {
      return state.scrollTop
    },
  }

  const body = { tagName: 'BODY' }
  const document = { documentElement: root, scrollingElement: page, body }

  class FakeResizeObserver {
    constructor(cb) { resizeCallback = cb }
    observe(target) { observedTargets.push(target) }
    disconnect() { observerDisconnected = true }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb
      this.targets = []
      this.disconnected = false
      mutationObservers.push(this)
    }
    observe(target, options) {
      this.targets.push({ target, options })
      mutationObservations.push({ target, options })
      if (target === body) {
        assert.ok(options.subtree && options.childList && options.attributes)
        assert.ok(options.attributeFilter.includes('style'))
      } else if (target === root) {
        assert.equal(options.subtree, undefined)
        assert.equal(options.attributes, true)
        assert.ok(Array.isArray(options.attributeFilter))
        assert.ok(options.attributeFilter.includes('class'))
        assert.ok(options.attributeFilter.includes('style'))
      } else {
        assert.fail('unexpected mutation target')
      }
    }
    disconnect() { this.disconnected = true }
  }

  const setTimeoutFn = (cb, delay = 0) => {
    counts.setTimeout++
    const id = nextTimerId++
    timers.set(id, { cb, at: now + Math.max(0, delay) })
    return id
  }
  const clearTimeoutFn = (id) => {
    if (!id) return
    counts.clearTimeout++
    timers.delete(id)
  }
  const requestAnimationFrameFn = (cb) => {
    const id = nextFrameId++
    frames.set(id, cb)
    return id
  }
  const cancelAnimationFrameFn = (id) => {
    frames.delete(id)
  }

  const windowObj = {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    addEventListener(type, fn) { add(windowListeners, type, fn) },
    removeEventListener(type, fn) { remove(windowListeners, type, fn) },
    scrollTo(options) {
      scrollCalls.push(options)
      state.scrollTop = options.top
    },
  }

  let cleanup = null
  const scope = {
    performance: { now: () => now },
    Math,
    document,
    window: windowObj,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame: requestAnimationFrameFn,
    cancelAnimationFrame: cancelAnimationFrameFn,
    clearTimeout: clearTimeoutFn,
    useRef: () => ({ current: track }),
    useEffect: (fn) => { cleanup = fn() },
    element: (type, props, ...children) => ({ type, props, children }),
  }

  const SwanScroll = runInNewContext(
    code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nSwanScroll',
    scope,
  )
  SwanScroll()

  function flushFrames() {
    const pending = [...frames.entries()]
    frames.clear()
    for (const [, cb] of pending) cb(now)
  }

  function advanceTime(ms) {
    const target = now + ms
    while (true) {
      let earliest = null
      for (const [id, entry] of timers.entries()) {
        if (entry.at <= target && (!earliest || entry.at < earliest.entry.at)) {
          earliest = { id, entry }
        }
      }
      if (!earliest) break
      now = earliest.entry.at
      timers.delete(earliest.id)
      earliest.entry.cb()
    }
    now = target
  }

  function resetCounts() {
    for (const key of Object.keys(counts)) counts[key] = 0
  }

  function dispatchMutation(collect) {
    for (const observer of mutationObservers) {
      if (observer.disconnected) continue
      const records = collect(observer)
      if (records?.length) observer.cb(records)
    }
  }

  return {
    state,
    counts,
    root,
    track,
    thumb,
    attributes,
    scrollCalls,
    capturedPointers,
    observedTargets,
    mutationObservations,
    windowListeners,
    trackListeners,
    resetCounts,
    flushFrames,
    advanceTime,
    fireScroll(top) {
      if (top !== undefined) state.scrollTop = top
      emit(windowListeners, 'scroll')
    },
    fireResize() {
      emit(windowListeners, 'resize')
    },
    firePageshow() {
      emit(windowListeners, 'pageshow')
    },
    fireBlur() {
      emit(windowListeners, 'blur')
    },
    fireResizeObserver() {
      resizeCallback?.([])
    },
    mutate(...targets) {
      dispatchMutation(observer => observer.targets.some(({ target }) => target === body)
        ? targets.map(target => ({ target }))
        : null)
    },
    mutateAttribute(target, attributeName) {
      dispatchMutation(observer => observer.targets.flatMap(({ target: scope, options }) => {
        if (!options.attributes || !options.attributeFilter) return []
        if (scope === root) {
          return target === root && options.attributeFilter.includes(attributeName)
            ? [{ target, attributeName }]
            : []
        }
        const matches = target === body || (options.subtree && target !== root)
        return matches && options.attributeFilter.includes(attributeName)
          ? [{ target, attributeName }]
          : []
      }))
    },
    fireContentEvent(type, target) { emit(windowListeners, type, { target }) },
    observesMutations: () => mutationObservers.some(observer => !observer.disconnected && observer.targets.length),
    observesMutationTarget: target => mutationObservations.some(entry => entry.target === target),
    fireTrack(type, event) {
      emit(trackListeners, type, event)
    },
    unmount() {
      cleanup?.()
    },
    isDisconnected: () => observerDisconnected && mutationObservers.every(observer => observer.disconnected),
    pendingFrameCount: () => frames.size,
    pendingTimerCount: () => timers.size,
  }
}

test('连续滚动帧不再读取布局几何属性，并节流隐藏定时器', async () => {
  const env = await mountScroll({
    viewportHeight: 800,
    scrollHeight: 4000,
    trackHeight: 760,
    scrollTop: 0,
  })

  // Initial mount measures once: size = round(760 * 800 / 4000) = 152, travel = 608.
  assert.equal(env.counts.rootClientHeight, 1)
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.counts.trackClientHeight, 1)
  assert.equal(env.thumb.style.height, '152px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,0.00px,0)')
  assert.equal(env.attributes.has('data-empty'), false)
  assert.equal(env.root.dataset.swanScroll, '')

  env.resetCounts()

  // Simulate 60 scroll events over 600ms with 20 animation frames.
  for (let i = 1; i <= 60; i++) {
    env.advanceTime(10)
    env.fireScroll((3200 * i) / 60)
    if (i % 3 === 0) env.flushFrames()
  }

  // Zero layout reads and zero redundant attribute/height writes during pure scrolling.
  assert.equal(env.counts.rootClientHeight, 0)
  assert.equal(env.counts.pageScrollHeight, 0)
  assert.equal(env.counts.trackClientHeight, 0)
  assert.equal(env.counts.trackRect, 0)
  assert.equal(env.counts.toggleAttribute, 0)
  assert.equal(env.counts.hasAttribute, 0)
  assert.equal(env.counts.heightWrites, 0)
  assert.equal(env.counts.transformWrites, 20)
  assert.equal(env.thumb.style.transform, 'translate3d(0,608.00px,0)')
  assert.equal(env.track.dataset.moving, '')

  // Only one timeout created during the entire 600ms scroll burst; zero clearTimeout churn.
  assert.equal(env.counts.setTimeout, 1)
  assert.equal(env.counts.clearTimeout, 0)

  // Still moving before 920ms has elapsed since the last scroll event.
  env.advanceTime(919)
  assert.equal(env.track.dataset.moving, '')
  assert.equal(env.counts.setTimeout, 2)

  // Hidden exactly 920ms after the last scroll event.
  env.advanceTime(1)
  assert.equal('moving' in env.track.dataset, false)
  assert.equal(env.pendingTimerCount(), 0)

  env.unmount()
})

test('只有溢出区增减时，在滚动停止后合并校准一次，回到真实底部', async () => {
  const env = await mountScroll({ viewportHeight: 800, scrollHeight: 4000, trackHeight: 760 })
  env.resetCounts()
  // An absolutely positioned child expands the scroll area but neither
  // observed box changes. The user never passes the cached upper bound.
  env.state.scrollHeight = 8000
  env.fireScroll(1200)
  env.flushFrames()
  env.advanceTime(919)
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(1)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.thumb.style.height, '76px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,114.00px,0)')
  // Removing that child at the bottom clamps scrollTop. The new value is
  // below the old maximum, so only a final geometry check can detect it.
  env.fireScroll(7200)
  env.flushFrames()
  env.state.scrollHeight = 4000
  env.fireScroll(3200)
  env.flushFrames()
  env.advanceTime(920)
  assert.equal(env.pendingFrameCount(), 1)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 2)
  assert.equal(env.thumb.style.height, '152px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,608.00px,0)')
  env.fireScroll(120)
  env.advanceTime(920)
  env.fireResizeObserver()
  assert.equal(env.pendingFrameCount(), 1)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 3)
  env.fireScroll(40)
  env.advanceTime(920)
  env.unmount()
  assert.equal(env.pendingFrameCount(), 0)
  assert.equal(env.pendingTimerCount(), 0)
})

test('页面静止时溢出区出现、增高和收回，轨道同步显示、定位及隐藏', async () => {
  const env = await mountScroll({ scrollHeight: 800 })
  const content = {}
  assert.ok(env.attributes.has('data-empty'))
  env.resetCounts()
  env.mutate(env.track, env.thumb)
  env.fireContentEvent('transitionend', env.thumb)
  assert.equal(env.pendingTimerCount(), 0)
  env.state.scrollHeight = 4000
  env.mutate(env.thumb, content)
  for (let i = 0; i < 60; i++) env.mutate(content)
  assert.equal(env.counts.setTimeout, 1)
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.attributes.has('data-empty'), false)
  assert.equal(env.thumb.style.height, '152px')

  env.fireScroll(1200)
  env.advanceTime(920)
  env.flushFrames()
  env.state.scrollHeight = 8000
  env.mutate(content)
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.thumb.style.height, '76px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,114.00px,0)')
  env.fireScroll(0)
  env.advanceTime(920)
  env.flushFrames()
  env.state.scrollHeight = 800
  env.mutate(content)
  env.advanceTime(500)
  env.flushFrames()
  assert.ok(env.attributes.has('data-empty'))
  assert.equal(env.pendingTimerCount(), 0)
  env.unmount()
})

test('页面静止时 data-state 与根节点白名单属性触发溢出复查，轨道不反复触发自身且卸载释放监听', async () => {
  const env = await mountScroll({ viewportHeight: 800, scrollHeight: 800, trackHeight: 760 })
  const content = {}
  assert.ok(env.attributes.has('data-empty'))
  assert.ok(env.observesMutationTarget(env.root))
  const rootObservation = env.mutationObservations.find(entry => entry.target === env.root)
  assert.equal(rootObservation.options.subtree, undefined)
  assert.ok(rootObservation.options.attributeFilter.includes('data-state'))
  assert.ok(!rootObservation.options.attributeFilter.includes('title'))
  const bodyObservation = env.mutationObservations.find(entry => entry.options.subtree)
  assert.ok(bodyObservation.options.attributeFilter.includes('data-state'))
  assert.ok(!bodyObservation.options.attributeFilter.includes('title'))
  env.resetCounts()

  // 白名单之外的属性不触发复查。
  env.state.scrollHeight = 4000
  env.mutateAttribute(content, 'title')
  assert.equal(env.counts.setTimeout, 0)
  assert.equal(env.pendingTimerCount(), 0)

  // [data-state=open] 出现：连续 60 次变更合并为一次受限延迟复查，静止期间不读取布局。
  for (let i = 0; i < 60; i++) env.mutateAttribute(content, 'data-state')
  assert.equal(env.counts.setTimeout, 1)
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(159)
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(1)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.attributes.has('data-empty'), false)
  assert.equal(env.thumb.style.height, '152px')

  // 滚动后恢复静止，供后续静止变更验证滑块位置。
  env.fireScroll(1200)
  env.advanceTime(920)
  env.flushFrames()
  env.resetCounts()

  // html.className 切换使绝对定位内容撑高。
  env.state.scrollHeight = 8000
  env.mutateAttribute(env.root, 'class')
  assert.equal(env.counts.setTimeout, 1)
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(160)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.thumb.style.height, '76px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,114.00px,0)')

  // html.style 变化使溢出区收回。
  env.resetCounts()
  env.state.scrollHeight = 800
  env.mutateAttribute(env.root, 'style')
  env.advanceTime(160)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.ok(env.attributes.has('data-empty'))

  // 轨道、滑块自身样式以及组件写入根节点的 data-swan-* 均不触发复查，避免自循环。
  env.resetCounts()
  env.mutateAttribute(env.track, 'style')
  env.mutateAttribute(env.thumb, 'style')
  env.mutateAttribute(env.root, 'data-swan-scroll')
  env.mutateAttribute(env.root, 'data-swan-dragging')
  assert.equal(env.counts.setTimeout, 0)
  assert.equal(env.counts.pageScrollHeight, 0)
  assert.equal(env.pendingTimerCount(), 0)

  // 卸载释放两类观察器与监听，之后的属性变更不再调度或读取布局。
  env.unmount()
  assert.equal(env.observesMutations(), false)
  assert.equal(env.isDisconnected(), true)
  assert.equal(env.pendingTimerCount(), 0)
  assert.equal(env.pendingFrameCount(), 0)
  for (const set of env.windowListeners.values()) assert.equal(set.size, 0)
  for (const set of env.trackListeners.values()) assert.equal(set.size, 0)
  env.resetCounts()
  env.state.scrollHeight = 4000
  env.mutateAttribute(content, 'data-state')
  env.mutateAttribute(env.root, 'class')
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 0)
  assert.equal(env.counts.setTimeout, 0)
})

test('溢出复查复用滚动结束与尺寸更新，不在滚动期间测量或在卸载后继续调度', async () => {
  const env = await mountScroll()
  const content = {}
  env.resetCounts()
  env.mutate(content)
  env.fireScroll(100)
  env.mutate(content)
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 0)
  env.advanceTime(420)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)

  env.fireContentEvent('load', content)
  env.fireResizeObserver()
  env.flushFrames()
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 2)
  env.state.scrollHeight = 8000
  env.fireContentEvent('transitionend', content)
  env.advanceTime(500)
  env.flushFrames()
  assert.equal(env.thumb.style.height, '76px')
  env.mutate(content)
  assert.equal(env.pendingTimerCount(), 1)
  env.unmount()
  assert.equal(env.observesMutations(), false)
  assert.equal(env.pendingTimerCount(), 0)
  assert.equal(env.pendingFrameCount(), 0)
})

test('内容尺寸变更、越界滚动自愈与零高度视口均保持准确状态', async () => {
  const env = await mountScroll({
    viewportHeight: 800,
    scrollHeight: 4000,
    trackHeight: 760,
    scrollTop: 1600,
  })
  assert.equal(env.thumb.style.transform, 'translate3d(0,304.00px,0)')
  env.resetCounts()

  // ResizeObserver updates cached geometry on the next frame.
  env.state.scrollHeight = 8000
  env.fireResizeObserver()
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  assert.equal(env.thumb.style.height, '76px')
  // travel = 760 - 76 = 684; ratio = 1600 / 7200 = 2/9; 684 * 2/9 = 152.00
  assert.equal(env.thumb.style.transform, 'translate3d(0,152.00px,0)')

  // Scroll past cached max without ResizeObserver triggers self-healing remeasure once.
  env.resetCounts()
  env.state.scrollHeight = 9600
  env.fireScroll(8800)
  env.flushFrames()
  assert.equal(env.counts.pageScrollHeight, 1)
  // size = round(760 * 800 / 9600) = 63; travel = 697; ratio = 8800 / 8800 = 1
  assert.equal(env.thumb.style.height, '63px')
  assert.equal(env.thumb.style.transform, 'translate3d(0,697.00px,0)')

  // Shrink below viewport height marks data-empty.
  env.state.scrollHeight = 700
  env.state.scrollTop = 0
  env.fireResizeObserver()
  env.flushFrames()
  assert.equal(env.attributes.has('data-empty'), true)

  // Zero-size viewport does not produce NaNpx.
  env.state.viewportHeight = 0
  env.state.scrollHeight = 0
  env.state.trackHeight = 0
  env.fireResize()
  env.flushFrames()
  assert.equal(env.thumb.style.height, '0px')
  assert.equal(env.attributes.has('data-empty'), true)

  env.unmount()
})

test('拖拽滑块复用缓存轨道起点、缩放时同步刷新并在结束或卸载时清理状态', async () => {
  const env = await mountScroll({
    viewportHeight: 800,
    scrollHeight: 4000,
    trackHeight: 760,
    trackTop: 20,
    scrollTop: 0,
  })
  env.resetCounts()

  let prevented = false
  env.fireTrack('pointerdown', {
    button: 0,
    pointerId: 7,
    pointerType: 'mouse',
    clientY: 40, // inside thumb [20, 172], grip = 20
    preventDefault() { prevented = true },
  })
  assert.equal(prevented, true)
  assert.equal(env.counts.trackRect, 1)
  assert.deepEqual(env.capturedPointers, [7])
  assert.equal(env.root.dataset.swanDragging, '')
  assert.equal(env.thumb.dataset.position, '0%')

  // Repeated pointermove events reuse cached trackTop with zero getBoundingClientRect calls.
  for (let step = 1; step <= 20; step++) {
    env.fireTrack('pointermove', {
      pointerId: 7,
      clientY: 40 + step * 15,
    })
  }
  assert.equal(env.counts.trackRect, 1)
  // Last clientY = 340, trackTop = 20, grip = 20 => y = 300; top = 3200 * (300 / 608)
  const expectedTop = 3200 * (300 / 608)
  assert.ok(Math.abs(env.scrollCalls.at(-1).top - expectedTop) < 1e-6)

  // Scroll event triggered by drag updates thumb position label without re-reading layout.
  env.resetCounts()
  env.fireScroll()
  env.flushFrames()
  assert.equal(env.counts.rootClientHeight, 0)
  assert.equal(env.counts.pageScrollHeight, 0)
  assert.equal(env.thumb.dataset.position, '49%')

  // Resize during drag refreshes cached trackTop so pointer coordinates remain aligned.
  env.state.trackTop = 50
  env.fireResizeObserver()
  env.flushFrames()
  assert.equal(env.counts.trackRect, 1)
  env.fireTrack('pointermove', { pointerId: 7, clientY: 70 }) // y = 70 - 50 - 20 = 0
  assert.equal(env.scrollCalls.at(-1).top, 0)

  env.fireTrack('lostpointercapture')
  assert.equal('swanDragging' in env.root.dataset, false)
  assert.equal('position' in env.thumb.dataset, false)

  // Unmount removes moving/scroll state, listeners, timers and observer.
  env.fireScroll(100)
  assert.equal(env.track.dataset.moving, '')
  env.unmount()
  assert.equal('swanScroll' in env.root.dataset, false)
  assert.equal('moving' in env.track.dataset, false)
  assert.equal(env.isDisconnected(), true)
  assert.equal(env.pendingFrameCount(), 0)
  assert.equal(env.pendingTimerCount(), 0)
  for (const set of env.windowListeners.values()) assert.equal(set.size, 0)
  for (const set of env.trackListeners.values()) assert.equal(set.size, 0)
})
