import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { siteCovers } from '../src/site/collection/site-cover.ts'

const source = readFileSync(new URL('../src/site/collection/site-preview.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'site-preview.tsx', { jsx: { runtime: 'classic', pragma: 'element' } })
const compiled = code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nSitePreview'

const HASH = 'a'.repeat(64)
const VIDEO_ITEM = {
  id: 'demo-motion-site',
  title: 'Synthetic Motion Site',
  category: 'Showcase',
  image: 'https://example.invalid/demo.mp4',
  localImage: `/preview-assets/${HASH}.mp4`,
  html: false,
}

function createEnvironment({
  reducedMotion = false,
  hidden = false,
  focused = true,
  asyncMediaEvents = false,
  hasIntersectionObserver = true,
} = {}) {
  const mediaEvents = []
  const observers = []
  const videos = []
  let timers = new Map()
  let nextTimerId = 1

  const motion = Object.assign(new EventTarget(), { matches: reducedMotion })
  const win = Object.assign(new EventTarget(), {
    matchMedia(query) {
      assert.equal(query, '(prefers-reduced-motion: reduce)')
      return motion
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
  })
  const doc = Object.assign(new EventTarget(), {
    hidden,
    hasFocus() { return focused },
  })

  class SyntheticIntersectionObserver {
    constructor(callback, options = {}) {
      this.callback = callback
      this.options = options
      this.targets = new Set()
      this.disconnected = false
      observers.push(this)
    }
    observe(target) {
      this.targets.add(target)
    }
    unobserve(target) {
      this.targets.delete(target)
    }
    disconnect() {
      this.targets.clear()
      this.disconnected = true
    }
    emit(isIntersecting, target = Array.from(this.targets)[0]) {
      if (this.disconnected || !target) return
      const list = Array.isArray(isIntersecting)
        ? isIntersecting.map(flag => ({ isIntersecting: flag, target }))
        : [{ isIntersecting, target }]
      this.callback(list, this)
    }
  }

  function createVideo(src) {
    const calls = []
    const el = Object.assign(new EventTarget(), {
      tagName: 'VIDEO',
      src,
      paused: true,
      ended: false,
      mounted: true,
      calls,
      play() {
        calls.push('play')
        el.paused = false
        const fire = () => el.dispatchEvent(new Event('play'))
        if (asyncMediaEvents) mediaEvents.push(fire)
        else fire()
        return Promise.resolve()
      },
      pause() {
        calls.push('pause')
        el.paused = true
        const fire = () => el.dispatchEvent(new Event('pause'))
        if (asyncMediaEvents) mediaEvents.push(fire)
        else fire()
      },
      userPause() {
        el.paused = true
        const fire = () => el.dispatchEvent(new Event('pause'))
        if (asyncMediaEvents) mediaEvents.push(fire)
        else fire()
      },
      userPlay() {
        el.paused = false
        const fire = () => el.dispatchEvent(new Event('play'))
        if (asyncMediaEvents) mediaEvents.push(fire)
        else fire()
      },
    })
    videos.push(el)
    return el
  }

  function flushMediaEvents() {
    while (mediaEvents.length) mediaEvents.shift()()
  }

  function flushTimers() {
    const batch = Array.from(timers.entries())
    timers.clear()
    for (const [, entry] of batch) entry.fn()
  }

  function setWindowFocus(next) {
    focused = next
    win.dispatchEvent(new Event(next ? 'focus' : 'blur'))
  }

  function setDocumentHidden(next) {
    doc.hidden = next
    doc.dispatchEvent(new Event('visibilitychange'))
  }

  function setReducedMotion(next) {
    motion.matches = next
    motion.dispatchEvent(new Event('change'))
  }

  function mountPreview({ item = VIDEO_ITEM, locale = 'zh', fit = true, tile = false } = {}) {
    const slots = []
    const pending = []
    const card = new EventTarget()
    const hostNode = { closest: selector => (selector === 'article' ? card : null) }
    let cursor = 0
    let dirty = false
    let tree = null
    let mounted = true
    let currentVideo = null
    let videoKey = null
    let srcLoads = 0
    let currentProps = { item, locale, fit, tile }

    const scope = {
      window: win,
      document: doc,
      IntersectionObserver: hasIntersectionObserver ? SyntheticIntersectionObserver : undefined,
      GlassButton: 'button',
      useViewport() {},
      labels: () => ({ retry: 'Retry' }),
      siteWords: () => ({ concept: 'Concept', previewFailed: 'Failed', loading: 'Loading' }),
      siteCovers,
      element: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useRef(initial) {
        const index = cursor++
        return (slots[index] ??= { current: initial })
      },
      useState(initial) {
        const index = cursor++
        slots[index] ??= { value: initial }
        return [
          slots[index].value,
          next => {
            const value = typeof next === 'function' ? next(slots[index].value) : next
            if (!Object.is(value, slots[index].value)) {
              slots[index].value = value
              dirty = true
            }
          },
        ]
      },
      useEffect(effect, deps) {
        const index = cursor++
        const previous = slots[index]
        if (!previous || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
          slots[index] = { deps, cleanup: previous?.cleanup }
          pending.push(() => {
            previous?.cleanup?.()
            slots[index].cleanup = effect()
          })
        }
      },
    }

    const SitePreview = runInNewContext(compiled, scope)

    function walk(node, list = []) {
      if (!node || typeof node !== 'object') return list
      if (Array.isArray(node)) {
        for (const item of node) walk(item, list)
        return list
      }
      list.push(node)
      for (const child of node.children ?? []) walk(child, list)
      return list
    }

    function attachRefs(root) {
      const nodes = walk(root)
      const hostEl = nodes.find(node => node.props?.className === 'ms-viewport')
      if (hostEl?.props?.ref) hostEl.props.ref.current = hostNode
      const videoNode = nodes.find(node => node.type === 'video')
      if (videoNode) {
        const nextKey = `${videoNode.props.key ?? ''}|${videoNode.props.src ?? ''}`
        if (!currentVideo || videoKey !== nextKey) {
          if (currentVideo) currentVideo.mounted = false
          currentVideo = createVideo(videoNode.props.src)
          videoKey = nextKey
          srcLoads++
        }
        if (videoNode.props.ref) videoNode.props.ref.current = currentVideo
      } else if (currentVideo) {
        currentVideo.mounted = false
        currentVideo = null
        videoKey = null
      }
    }

    function render(nextProps = currentProps) {
      if (!mounted) return null
      currentProps = { ...currentProps, ...nextProps }
      let attempts = 0
      do {
        assert(++attempts < 10, 'effects should settle')
        dirty = false
        cursor = 0
        const wrapper = SitePreview(currentProps)
        tree = typeof wrapper.type === 'function' ? wrapper.type(wrapper.props) : wrapper
        attachRefs(tree)
        const cleanups = pending.splice(0)
        for (const run of cleanups) run()
      } while (dirty)
      return tree
    }

    render()

    return {
      card,
      hostNode,
      render,
      get video() { return currentVideo },
      get srcLoads() { return srcLoads },
      observers: () => observers.filter(obs => !obs.disconnected && obs.targets.has(hostNode)),
      intersect(isIntersecting) {
        for (const obs of observers.filter(o => !o.disconnected && o.targets.has(hostNode))) {
          obs.emit(isIntersecting, hostNode)
        }
        render()
      },
      hoverEnter(pointerType = 'mouse') {
        card.dispatchEvent(Object.assign(new Event('pointerenter'), { pointerType }))
        flushTimers()
        render()
      },
      hoverLeave() {
        card.dispatchEvent(new Event('pointerleave'))
        render()
      },
      unmount() {
        if (!mounted) return
        mounted = false
        for (const slot of slots) slot?.cleanup?.()
        if (currentVideo) currentVideo.mounted = false
      },
    }
  }

  function activePlayers() {
    return videos.filter(v => v.mounted && !v.paused).length
  }

  function listenerCounts(extra = {}) {
    return {
      windowBlur: getEventListeners(win, 'blur').length,
      windowFocus: getEventListeners(win, 'focus').length,
      visibility: getEventListeners(doc, 'visibilitychange').length,
      motion: getEventListeners(motion, 'change').length,
      observers: observers.filter(o => !o.disconnected).length,
      ...(extra.video ? {
        videoPause: getEventListeners(extra.video, 'pause').length,
        videoPlay: getEventListeners(extra.video, 'play').length,
      } : {}),
      ...(extra.card ? {
        cardEnter: getEventListeners(extra.card, 'pointerenter').length,
        cardLeave: getEventListeners(extra.card, 'pointerleave').length,
        cardFocusIn: getEventListeners(extra.card, 'focusin').length,
        cardFocusOut: getEventListeners(extra.card, 'focusout').length,
      } : {}),
    }
  }

  return {
    mountPreview,
    activePlayers,
    listenerCounts,
    setWindowFocus,
    setDocumentHidden,
    setReducedMotion,
    flushMediaEvents,
    flushTimers,
  }
}

test('详情预览离屏暂停、回屏恢复且不重载 src，关闭后彻底清理监听', () => {
  const env = createEnvironment()
  const detail = env.mountPreview({ tile: false })
  const video = detail.video
  assert.ok(video)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, [])
  detail.intersect(true)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play'])
  assert.equal(detail.srcLoads, 1)
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 1,
    windowFocus: 1,
    visibility: 1,
    motion: 1,
    observers: 1,
    videoPause: 1,
    videoPlay: 1,
  })

  // Scroll detail preview 800px offscreen -> auto-pause without unmounting/reloading src
  detail.intersect(false)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])
  assert.equal(detail.srcLoads, 1)

  // Redundant offscreen callback must not emit duplicate pause
  detail.intersect(false)
  assert.deepEqual(video.calls, ['play', 'pause'])

  // Scroll back into viewport -> auto-resume without reloading src
  detail.intersect(true)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])
  assert.equal(detail.srcLoads, 1)

  // Parent re-render (e.g. toggling fit / 1:1) must not duplicate listeners or reload src
  detail.render({ fit: false })
  assert.equal(detail.video, video)
  assert.equal(detail.srcLoads, 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 1,
    windowFocus: 1,
    visibility: 1,
    motion: 1,
    observers: 1,
    videoPause: 1,
    videoPlay: 1,
  })

  // Close preview / unmount -> pause once and remove every listener & observer
  detail.unmount()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause', 'play', 'pause'])
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
  })
})

test('窗口失焦（document.hidden === false）暂停详情与卡片视频，重获焦点按条件恢复', () => {
  const env = createEnvironment({ hidden: false, focused: true })
  const detail = env.mountPreview({ tile: false })
  detail.intersect(true)
  const card = env.mountPreview({ tile: true })

  // Offscreen tile mounts no video until intersecting
  assert.equal(card.video, null)
  assert.equal(env.activePlayers(), 1)

  card.intersect(true)
  assert.ok(card.video)
  assert.equal(card.srcLoads, 1)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(card.video.calls, [])

  // Hover card to start playback (listener count must stay stable without churn)
  const beforeHover = env.listenerCounts({ card: card.card })
  card.hoverEnter('mouse')
  assert.equal(env.activePlayers(), 2)
  assert.deepEqual(card.video.calls, ['play'])
  assert.deepEqual(env.listenerCounts({ card: card.card }), beforeHover)

  // Switch OS window: window blur while document.hidden remains false
  env.setWindowFocus(false)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(detail.video.calls, ['play', 'pause'])
  assert.deepEqual(card.video.calls, ['play', 'pause'])

  // Duplicate blur must not produce duplicate pause calls
  env.setWindowFocus(false)
  assert.deepEqual(detail.video.calls, ['play', 'pause'])
  assert.deepEqual(card.video.calls, ['play', 'pause'])

  // Refocus window: both active previews resume without reloading src
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 2)
  assert.deepEqual(detail.video.calls, ['play', 'pause', 'play'])
  assert.deepEqual(card.video.calls, ['play', 'pause', 'play'])
  assert.equal(detail.srcLoads, 1)
  assert.equal(card.srcLoads, 1)

  // Blur, leave card while blurred, then refocus -> only detail resumes
  env.setWindowFocus(false)
  assert.equal(env.activePlayers(), 0)
  card.hoverLeave()
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(detail.video.calls, ['play', 'pause', 'play', 'pause', 'play'])
  assert.deepEqual(card.video.calls, ['play', 'pause', 'play', 'pause'])

  // Hover card again then scroll card offscreen -> unmounts video and pauses once
  card.hoverEnter('mouse')
  assert.equal(env.activePlayers(), 2)
  const cardVideo = card.video
  card.intersect(false)
  assert.equal(card.video, null)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(cardVideo.calls, ['play', 'pause', 'play', 'pause', 'play', 'pause'])

  detail.unmount()
  card.unmount()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(env.listenerCounts({ video: detail.video, card: card.card }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
    cardEnter: 0,
    cardLeave: 0,
    cardFocusIn: 0,
    cardFocusOut: 0,
  })
})

test('标签页 visibilitychange 与失焦/离屏组合条件严格门控，且已暂停时卸载不重复 pause', () => {
  const env = createEnvironment()
  const detail = env.mountPreview({ tile: false })
  detail.intersect(true)
  const video = detail.video
  assert.equal(env.activePlayers(), 1)

  // Hide tab -> pause once
  env.setDocumentHidden(true)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])

  // Window blur while already hidden -> no duplicate pause
  env.setWindowFocus(false)
  assert.deepEqual(video.calls, ['play', 'pause'])

  // Tab visible again while window is still blurred -> must stay paused
  env.setDocumentHidden(false)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])

  // Window focused -> resumes once
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])

  // Offscreen + blur/focus must stay paused until scrolled back into viewport
  detail.intersect(false)
  assert.equal(env.activePlayers(), 0)
  env.setWindowFocus(false)
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause', 'play', 'pause'])

  // Unmounting while already paused does not emit redundant pause
  detail.unmount()
  assert.deepEqual(video.calls, ['play', 'pause', 'play', 'pause'])
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
  })
})

test('用户手动暂停不被离屏回屏、切窗、切标签覆盖，且兼容异步媒体事件队列', () => {
  const env = createEnvironment({ asyncMediaEvents: true })
  const detail = env.mountPreview({ tile: false })
  detail.intersect(true)
  const video = detail.video
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play'])

  // User clicks Pause on native video controls
  video.userPause()
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)

  // Scroll offscreen -> scroll onscreen: must NOT force play or duplicate pause
  detail.intersect(false)
  detail.intersect(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // Window blur -> focus: must NOT force play
  env.setWindowFocus(false)
  env.setWindowFocus(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // Tab hidden -> visible: must NOT force play
  env.setDocumentHidden(true)
  env.setDocumentHidden(false)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // Toggling reduced-motion on -> off must NOT override manual pause
  env.setReducedMotion(true)
  env.setReducedMotion(false)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // User manually resumes playback -> automatic offscreen pause/resume works again
  video.userPlay()
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)

  // Rapid play -> offscreen pause before queued play event fires (async race test)
  detail.intersect(false)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])

  detail.intersect(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])

  // Rapid offscreen -> onscreen before queued pause event fires must not corrupt userPaused
  detail.intersect(false)
  detail.intersect(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play', 'pause', 'play'])

  // Rapid onscreen -> offscreen before queued play event fires must not falsely mark userPaused
  detail.intersect(false)
  detail.intersect(true)
  detail.intersect(false)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  detail.intersect(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.equal(detail.srcLoads, 1)

  detail.unmount()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
  })
})

test('prefers-reduced-motion: reduce 与初始未聚焦窗口严禁强制自动播放', () => {
  const reduced = createEnvironment({ reducedMotion: true })
  const detail = reduced.mountPreview({ tile: false })
  detail.intersect(true)
  const card = reduced.mountPreview({ tile: true })
  card.intersect(true)
  card.hoverEnter('mouse')
  assert.equal(reduced.activePlayers(), 0)
  assert.deepEqual(detail.video.calls, [])
  assert.deepEqual(card.video.calls, [])

  // Offscreen/onscreen, blur/focus, visibilitychange all stay silent under reduced motion
  detail.intersect(false)
  detail.intersect(true)
  reduced.setWindowFocus(false)
  reduced.setWindowFocus(true)
  reduced.setDocumentHidden(true)
  reduced.setDocumentHidden(false)
  assert.equal(reduced.activePlayers(), 0)
  assert.deepEqual(detail.video.calls, [])
  assert.deepEqual(card.video.calls, [])
  detail.unmount()
  card.unmount()

  // Enabling reduced motion dynamically pauses an active player immediately
  const dynamic = createEnvironment({ reducedMotion: false })
  const live = dynamic.mountPreview({ tile: false })
  live.intersect(true)
  assert.equal(dynamic.activePlayers(), 1)
  dynamic.setReducedMotion(true)
  assert.equal(dynamic.activePlayers(), 0)
  assert.deepEqual(live.video.calls, ['play', 'pause'])
  live.unmount()

  // Unfocused window at initial mount does not auto-play until window gains focus
  const background = createEnvironment({ focused: false })
  const bgDetail = background.mountPreview({ tile: false })
  bgDetail.intersect(true)
  assert.equal(background.activePlayers(), 0)
  assert.deepEqual(bgDetail.video.calls, [])
  background.setWindowFocus(true)
  assert.equal(background.activePlayers(), 1)
  assert.deepEqual(bgDetail.video.calls, ['play'])
  bgDetail.unmount()
  assert.equal(background.activePlayers(), 0)
})

test('详情初次挂载已在屏外时等待首次观察器结论，绝不先 play 再 pause', () => {
  const env = createEnvironment()
  const detail = env.mountPreview({ tile: false })
  const video = detail.video
  assert.ok(video)
  // Before IntersectionObserver delivers its first verdict, never call play()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, [])

  // First IntersectionObserver callback reports offscreen -> play() still never called
  detail.intersect(false)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, [])

  // Window blur/focus while still offscreen must not trigger play() or pause()
  env.setWindowFocus(false)
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, [])

  // Only once scrolled into viewport does playback start exactly once
  detail.intersect(true)
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play'])
  assert.equal(detail.srcLoads, 1)

  detail.unmount()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
  })

  // Fallback when IntersectionObserver is unavailable still auto-plays on mount
  const fallback = createEnvironment({ hasIntersectionObserver: false })
  const fallbackDetail = fallback.mountPreview({ tile: false })
  assert.equal(fallback.activePlayers(), 1)
  assert.deepEqual(fallbackDetail.video.calls, ['play'])
  fallbackDetail.unmount()
  assert.equal(fallback.activePlayers(), 0)
})

test('手动暂停后异步 pause 事件未送达即切走窗口，不误设自动暂停且返回后不自动播放', () => {
  const env = createEnvironment({ asyncMediaEvents: true })
  const detail = env.mountPreview({ tile: false })
  const video = detail.video
  assert.ok(video)
  detail.intersect(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play'])

  // User clicks Pause: el.paused flips to true immediately, async 'pause' stays queued (NOT flushed)
  video.userPause()
  assert.equal(video.paused, true)
  assert.equal(env.activePlayers(), 0)

  // Immediately blur window before the queued 'pause' event is delivered
  env.setWindowFocus(false)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // Deliver the delayed 'pause' event now, then focus window back -> must NOT auto-play
  env.flushMediaEvents()
  env.setWindowFocus(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play'])

  // User manually resumes playback -> normal auto-pause on blur still resumes on focus
  video.userPlay()
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)

  env.setWindowFocus(false)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause'])

  env.setWindowFocus(true)
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 1)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])

  // Even tighter race: userPause -> blur -> focus all BEFORE queued 'pause' event arrives
  video.userPause()
  env.setWindowFocus(false)
  env.setWindowFocus(true)
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])
  env.flushMediaEvents()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(video.calls, ['play', 'pause', 'play'])

  detail.unmount()
  assert.equal(env.activePlayers(), 0)
  assert.deepEqual(env.listenerCounts({ video }), {
    windowBlur: 0,
    windowFocus: 0,
    visibility: 0,
    motion: 0,
    observers: 0,
    videoPause: 0,
    videoPlay: 0,
  })
})
