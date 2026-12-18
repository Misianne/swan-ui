import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES, localizedPath } from '../src/site/i18n.ts'
import { copyFor } from '../src/site/space/lex.ts'
import { words } from '../src/site/space/words.ts'

const featureSource = readFileSync(new URL('../src/site/space/feature.tsx', import.meta.url), 'utf8')
const buttonGroupSource = readFileSync(new URL('../src/components/liquid-glass/glass-button-group.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(featureSource, 'feature.tsx', {
  jsx: { runtime: 'automatic' },
})

function createClock() {
  let now = 0
  let nextId = 1
  const pending = new Map()
  const stats = { scheduled: 0, cleared: 0, fired: 0 }

  function setTimeout(fn, delay = 0) {
    const id = nextId++
    stats.scheduled++
    pending.set(id, { id, fn, due: now + Number(delay) })
    return id
  }

  function clearTimeout(id) {
    if (pending.delete(id)) stats.cleared++
  }

  function tick(ms) {
    const target = now + ms
    while (true) {
      let next = null
      for (const timer of pending.values()) {
        if (timer.due <= target && (!next || timer.due < next.due || (timer.due === next.due && timer.id < next.id))) {
          next = timer
        }
      }
      if (!next) break
      now = next.due
      pending.delete(next.id)
      stats.fired++
      next.fn()
    }
    now = target
  }

  return {
    get now() { return now },
    get activeCount() { return pending.size },
    stats,
    setTimeout,
    clearTimeout,
    tick,
  }
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

function mountFeatureIntro({
  locale = 'zh',
  feature = { id: 'spring-glass', title: '春日琉璃', summary: '精选专题说明', tone: 'sea', items: [], starts: 0, ends: 0 },
  active = false,
  origin = 'https://example.test',
  pathname = '/community?tab=picks',
  clipboard,
} = {}) {
  const clock = createClock()
  const slots = []
  const pendingEffects = []
  const stateWrites = []
  const copied = []
  const measures = []
  let index = 0
  let currentProps = { locale, feature, active }
  let mounted = true

  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => {
      const value = typeof next === 'function' ? next(slots[i]) : next
      slots[i] = value
      stateWrites.push({ at: clock.now, value, mounted })
    }]
  }

  function useRef(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = { current: initial }
    return slots[i]
  }

  function useEffect(setup, deps) {
    const i = index++
    const old = slots[i]
    if (old && deps !== undefined && old.deps !== undefined && deps.length === old.deps.length && deps.every((v, j) => Object.is(v, old.deps[j]))) {
      return
    }
    pendingEffects.push(() => {
      old?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }

  const jsx = (type, props) => ({ type, props })
  const defaultClipboard = {
    writeText: async value => {
      copied.push(value)
    },
  }
  const navigatorObj = {
    clipboard: clipboard === undefined ? defaultClipboard : clipboard,
  }

  const scope = {
    useState,
    useRef,
    useEffect,
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    FrameSection: 'FrameSection',
    ResourceCard: 'ResourceCard',
    Icon: 'Icon',
    localizedPath,
    copyFor,
    words,
    measure: event => measures.push({ event, at: clock.now }),
    arranged: () => [],
    useDiscovery: () => ({ data: null }),
    navigator: navigatorObj,
    location: { href: origin + pathname },
    window: {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    },
    URL,
    encodeURIComponent,
  }

  const executable = code
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  const { FeatureIntro, featureUrl } = runInNewContext(`${executable}\n;({ FeatureIntro, featureUrl })`, scope)

  function render(overrides) {
    if (overrides) currentProps = { ...currentProps, ...overrides }
    index = 0
    const tree = FeatureIntro(currentProps)
    for (const run of pendingEffects.splice(0)) run()
    return tree
  }

  function unmount() {
    mounted = false
    for (const slot of slots) {
      if (slot && typeof slot.cleanup === 'function') slot.cleanup()
    }
  }

  function elements(node) {
    if (Array.isArray(node)) return node.flatMap(elements)
    if (!node || typeof node !== 'object' || !node.props) return []
    return [node, ...elements(node.props.children)]
  }

  function getStatusText(tree = render()) {
    const status = elements(tree).find(n => n.type === 'span' && n.props.role === 'status')
    assert.ok(status, '应存在 role="status" 的提示节点')
    return status.props.children ?? ''
  }

  function getShareButton(tree = render()) {
    const button = elements(tree).find(n => n.type === 'GlassButtonGroupItem' && typeof n.props.onClick === 'function')
    assert.ok(button, '应存在可点击的分享专题按钮')
    return button
  }

  function getFeatureLink(tree = render()) {
    const anchor = elements(tree).find(n => n.type === 'a')
    assert.ok(anchor, '应存在专题导航链接')
    return anchor
  }

  return {
    clock,
    copied,
    measures,
    stateWrites,
    navigator: navigatorObj,
    featureUrl,
    render,
    unmount,
    getStatusText,
    getShareButton,
    getFeatureLink,
  }
}

test('第 0ms 成功、第 1500ms 失败：1800ms 与 3299ms 失败提示仍在，3300ms 才消失', async () => {
  let attempt = 0
  const copied = []
  const view = mountFeatureIntro({
    locale: 'zh',
    clipboard: {
      writeText: async value => {
        copied.push(value)
        attempt++
        if (attempt === 1) return
        throw new Error('NotAllowedError')
      },
    },
  })

  // t = 0ms：第 1 次复制成功
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), copyFor('zh').featureCopied)
  assert.equal(view.measures.length, 1)
  assert.equal(view.clock.activeCount, 1)

  // t = 1500ms：第 2 次复制失败（剪贴板拒绝）
  view.clock.tick(1500)
  assert.equal(view.getStatusText(), copyFor('zh').featureCopied)
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), words('zh').failed)
  assert.equal(view.measures.length, 1, '失败不应上报 share 统计')
  assert.equal(view.clock.stats.cleared, 1, '第 2 次发起前应清理第 1 次尚未到期的定时器')
  assert.equal(view.clock.activeCount, 1)

  // t = 1800ms：原第 1 次定时器时间点，绝不得清空第 2 次失败提示
  view.clock.tick(300)
  assert.equal(view.clock.now, 1800)
  assert.equal(view.getStatusText(), words('zh').failed)

  // t = 3299ms：距离第 2 次完成 1799ms，提示仍在
  view.clock.tick(1499)
  assert.equal(view.clock.now, 3299)
  assert.equal(view.getStatusText(), words('zh').failed)

  // t = 3300ms：1500 + 1800ms，第 2 次失败提示准时清空
  view.clock.tick(1)
  assert.equal(view.clock.now, 3300)
  assert.equal(view.getStatusText(), '')
  assert.equal(view.clock.activeCount, 0)
  assert.equal(copied.length, 2)
  view.unmount()
})

test('第 1 次异步响应晚于第 2 次 resolve 时，不会覆盖第 2 次失败结果且不破坏定时器', async () => {
  const first = Promise.withResolvers()
  let call = 0
  const view = mountFeatureIntro({
    locale: 'zh',
    clipboard: {
      writeText: () => {
        call++
        if (call === 1) return first.promise
        return Promise.reject(new Error('Clipboard denied'))
      },
    },
  })

  // t = 0ms：第 1 次复制挂起
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), '')

  // t = 200ms：第 2 次复制快速失败
  view.clock.tick(200)
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), words('zh').failed)
  assert.equal(view.clock.activeCount, 1)

  // t = 500ms：第 1 次复制晚到 resolve
  view.clock.tick(300)
  first.resolve()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), words('zh').failed, '晚到的第 1 次成功不得覆盖第 2 次失败提示')
  assert.equal(view.measures.length, 0, '晚到的旧成功不得上报 share')
  assert.equal(view.clock.activeCount, 1, '第 2 次定时器不得被破坏或重复注册')

  // 到 t = 1999ms 仍在，t = 2000ms (200 + 1800) 准时清空
  view.clock.tick(1499)
  assert.equal(view.clock.now, 1999)
  assert.equal(view.getStatusText(), words('zh').failed)
  view.clock.tick(1)
  assert.equal(view.clock.now, 2000)
  assert.equal(view.getStatusText(), '')
  view.unmount()
})

test('第 1 次异步响应晚于第 2 次 reject 时，不会覆盖第 2 次成功结果且不提前清定时器', async () => {
  const first = Promise.withResolvers()
  let call = 0
  const view = mountFeatureIntro({
    locale: 'en',
    clipboard: {
      writeText: () => {
        call++
        if (call === 1) return first.promise
        return Promise.resolve()
      },
    },
  })

  // t = 0ms：第 1 次复制挂起
  view.getShareButton().props.onClick()
  await flushMicrotasks()

  // t = 200ms：第 2 次复制快速成功
  view.clock.tick(200)
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), copyFor('en').featureCopied)
  assert.equal(view.measures.length, 1)

  // t = 600ms：第 1 次复制晚到 reject
  view.clock.tick(400)
  first.reject(new Error('Late failure'))
  await flushMicrotasks()
  assert.equal(view.getStatusText(), copyFor('en').featureCopied, '晚到的第 1 次失败不得覆盖第 2 次成功提示')
  assert.equal(view.clock.activeCount, 1)

  // t = 1999ms 仍在，t = 2000ms 清空
  view.clock.tick(1399)
  assert.equal(view.getStatusText(), copyFor('en').featureCopied)
  view.clock.tick(1)
  assert.equal(view.getStatusText(), '')
  view.unmount()
})

test('键盘激活原生按钮语义与剪贴板不可用降级提示', async () => {
  // 确认 GlassButtonGroupItem 默认渲染 type="button"（支持 Enter / Space 原生按钮激活）
  assert.match(buttonGroupSource, /export function GlassButtonGroupItem\([^)]*type = 'button'/)

  const view = mountFeatureIntro({
    locale: 'zh',
    clipboard: undefined,
  })
  // 强制移除 navigator.clipboard，模拟非安全上下文 / 剪贴板不可用
  view.navigator.clipboard = undefined

  const button = view.getShareButton()
  assert.equal(button.props.asChild, undefined, '分享按钮应保留原生 button 语义（非 asChild）')
  assert.equal(button.props['aria-label'], copyFor('zh').featureShare)
  assert.equal(button.props['data-swan-hint'], copyFor('zh').featureShare)

  // 模拟键盘 Enter / Space 激活原生 button 触发 click
  const activateByKey = key => {
    assert.ok(key === 'Enter' || key === ' ')
    button.props.onClick({ type: 'click', detail: 0 })
  }

  activateByKey('Enter')
  await flushMicrotasks()
  assert.equal(view.getStatusText(), words('zh').failed)
  assert.equal(view.measures.length, 0)

  view.clock.tick(1000)
  activateByKey(' ')
  await flushMicrotasks()
  assert.equal(view.getStatusText(), words('zh').failed)

  // 第 2 次键盘触发刷新 1800ms 计时（1000 + 1800 = 2800ms）
  view.clock.tick(1799)
  assert.equal(view.getStatusText(), words('zh').failed)
  view.clock.tick(1)
  assert.equal(view.getStatusText(), '')
  view.unmount()
})

test('切换专题时清理定时器、重置提示并丢弃旧专题的晚到响应，不串提示', async () => {
  const copied = []
  let mode = () => Promise.resolve()
  const view = mountFeatureIntro({
    locale: 'zh',
    feature: { id: 'topic-a', title: '专题 A', summary: 'A', tone: 'sea', items: [], starts: 0, ends: 0 },
    clipboard: {
      writeText: value => {
        copied.push(value)
        return mode()
      },
    },
  })

  // 场景 1：专题 A 已有显示中的提示与未到期定时器 -> 切换专题 B
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), copyFor('zh').featureCopied)
  assert.equal(view.clock.activeCount, 1)

  view.render({
    feature: { id: 'topic-b', title: '专题 B', summary: 'B', tone: 'iris', items: [], starts: 0, ends: 0 },
  })
  assert.equal(view.getStatusText(), '', '切换专题后应立即重置提示，不串提示')
  assert.equal(view.clock.activeCount, 0, '切换专题后应清除旧定时器')

  // 场景 2：专题 B 发起复制但 Promise 挂起 -> 切到专题 C -> 专题 B 响应晚到（resolve 与 reject 均应忽略）
  for (const settle of ['resolve', 'reject']) {
    const pending = Promise.withResolvers()
    mode = () => pending.promise
    view.render({
      feature: { id: `topic-b-${settle}`, title: '专题 B', summary: 'B', tone: 'iris', items: [], starts: 0, ends: 0 },
    })
    view.getShareButton().props.onClick()
    await flushMicrotasks()
    assert.equal(copied.at(-1), `https://example.test/community?tab=picks&feature=topic-b-${settle}`)

    view.render({
      feature: { id: `topic-c-${settle}`, title: '专题 C', summary: 'C', tone: 'citrus', items: [], starts: 0, ends: 0 },
    })
    assert.equal(view.getStatusText(), '')

    const measuresBeforeLate = view.measures.length
    if (settle === 'resolve') pending.resolve()
    else pending.reject(new Error('late reject'))
    await flushMicrotasks()
    assert.equal(view.getStatusText(), '', `旧专题的晚到 ${settle} 不得污染新专题提示`)
    assert.equal(view.measures.length, measuresBeforeLate, `旧专题的晚到 ${settle} 不得触发统计`)
    assert.equal(view.clock.activeCount, 0, `旧专题的晚到 ${settle} 不得创建新定时器`)
  }

  // 专题 C 自身复制仍正常工作且深链指向最新专题
  mode = () => Promise.resolve()
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(copied.at(-1), 'https://example.test/community?tab=picks&feature=topic-c-reject')
  assert.equal(view.getStatusText(), copyFor('zh').featureCopied)
  view.clock.tick(1800)
  assert.equal(view.getStatusText(), '')
  view.unmount()
})

test('组件卸载时清理未到期定时器，并忽略卸载后才返回的异步响应', async () => {
  // 场景 1：提示倒计时期间卸载
  const view1 = mountFeatureIntro({ locale: 'zh' })
  view1.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view1.getStatusText(), copyFor('zh').featureCopied)
  assert.equal(view1.clock.activeCount, 1)

  const writesBeforeUnmount = view1.stateWrites.length
  view1.unmount()
  assert.equal(view1.clock.activeCount, 0, '卸载时应清理未到期的定时器')
  view1.clock.tick(3000)
  assert.equal(view1.stateWrites.length, writesBeforeUnmount, '卸载后不应再由定时器更新状态')

  // 场景 2：异步复制在途时卸载，随后 Promise 晚到 resolve / reject
  for (const settle of ['resolve', 'reject']) {
    const pending = Promise.withResolvers()
    const view2 = mountFeatureIntro({
      locale: 'ja',
      clipboard: { writeText: () => pending.promise },
    })
    view2.getShareButton().props.onClick()
    await flushMicrotasks()
    const writes = view2.stateWrites.length
    view2.unmount()

    if (settle === 'resolve') pending.resolve()
    else pending.reject(new Error('late error'))
    await flushMicrotasks()

    assert.equal(view2.stateWrites.length, writes, `卸载后晚到 ${settle} 不得调用 setState`)
    assert.equal(view2.measures.length, 0, `卸载后晚到 ${settle} 不得上报 share`)
    assert.equal(view2.clock.activeCount, 0, `卸载后晚到 ${settle} 不得创建定时器`)
  }
})

test('五语文案与复制出的深链格式保持不变', async () => {
  const feature = { id: 'glass 2026/01', title: 'Glass', summary: 'Summary', tone: 'ink', items: [], starts: 0, ends: 0 }
  const expectedCopy = {
    zh: { share: '分享专题', ok: '链接已复制', fail: '暂时无法完成，请重试' },
    en: { share: 'Share collection', ok: 'Link copied', fail: 'Something went wrong. Try again.' },
    ko: { share: '특집 공유', ok: '링크 복사됨', fail: '다시 시도해 주세요' },
    ja: { share: '特集を共有', ok: 'リンクをコピーしました', fail: 'もう一度お試しください' },
    tr: { share: 'Seçkiyi paylaş', ok: 'Bağlantı kopyalandı', fail: 'Yeniden deneyin' },
  }

  for (const locale of LOCALES) {
    let fail = false
    const copied = []
    const view = mountFeatureIntro({
      locale,
      feature,
      active: false,
      clipboard: {
        writeText: async value => {
          copied.push(value)
          if (fail) throw new Error('denied')
        },
      },
    })

    const expectedPath = localizedPath('/community?tab=picks&feature=' + encodeURIComponent(feature.id), locale)
    const expectedHref = 'https://example.test' + expectedPath
    assert.equal(view.featureUrl(locale, feature.id), expectedPath, locale)
    assert.equal(view.getFeatureLink().props.href, expectedPath, locale)

    const button = view.getShareButton()
    assert.equal(button.props['aria-label'], expectedCopy[locale].share, locale)
    assert.equal(button.props['data-swan-hint'], expectedCopy[locale].share, locale)

    // 成功提示
    button.props.onClick()
    await flushMicrotasks()
    assert.equal(copied.at(-1), expectedHref, locale)
    assert.equal(view.getStatusText(), expectedCopy[locale].ok, locale)

    // 失败提示
    fail = true
    button.props.onClick()
    await flushMicrotasks()
    assert.equal(copied.at(-1), expectedHref, locale)
    assert.equal(view.getStatusText(), expectedCopy[locale].fail, locale)

    // active=true 时返回全部精选的链接不变
    view.render({ active: true })
    assert.equal(view.getFeatureLink().props.href, localizedPath('/community?tab=picks', locale), locale)

    view.clock.tick(1800)
    assert.equal(view.getStatusText(), '', locale)
    view.unmount()
  }
})

test('第二次复制挂起未返回时立即清除上次提示，且切换专题首帧不残留旧提示', async () => {
  const firstFeature = { id: 'feat-pending-a', title: '专题 A', summary: '', tone: 'blue', items: [], starts: 0, ends: 0 }
  const secondFeature = { id: 'feat-pending-b', title: '专题 B', summary: '', tone: 'green', items: [], starts: 0, ends: 0 }
  const pendingSecond = Promise.withResolvers()
  let call = 0

  const view = mountFeatureIntro({
    locale: 'zh',
    feature: firstFeature,
    active: false,
    clipboard: {
      writeText() {
        call += 1
        return call === 1 ? Promise.resolve() : pendingSecond.promise
      },
    },
  })

  // 0ms 首次复制成功
  view.getShareButton().props.onClick()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), '链接已复制')

  // 1500ms 发起第二次复制且 Promise 一直挂起：旧提示应立刻清空，10 秒后也不得滞留
  view.clock.tick(1500)
  view.getShareButton().props.onClick()
  assert.equal(view.getStatusText(), '', '开始新复制请求时应立刻清空上次成功提示')
  assert.equal(view.clock.activeCount, 0, '旧计时器已被清理')

  view.clock.tick(10000)
  assert.equal(view.getStatusText(), '', '第二次复制长期挂起 10 秒后也不应残留旧提示')

  // 让第二次复制成功后再直接渲染切换到专题 B，校验切换后的第一帧（effect 触发前）不带旧提示
  pendingSecond.resolve()
  await flushMicrotasks()
  assert.equal(view.getStatusText(), '链接已复制')

  const firstFrame = view.render({ feature: secondFeature })
  assert.equal(view.getStatusText(firstFrame), '', '切换专题后的首次渲染即应清空旧提示，不依赖 effect 后置补刷')

  view.unmount()
})
