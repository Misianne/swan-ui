import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES } from '../src/site/i18n.ts'
import { clients, primary, registry, targets } from '../src/site/ai-handoff/handoff.ts'
import { words } from '../src/site/ai-handoff/words.ts'

const source = readFileSync(new URL('../src/site/ai-handoff/panel.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/site/ai-handoff/panel.css', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'panel.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const strip = value => value.replace(/^import .*$/gm, '').replace(/^export /gm, '')

const asset = {
  id: 'glass-button',
  title: 'GlassButton',
  source: 'glass',
  files: ['glass-button/src/index.tsx', 'glass-button/src/style.css'],
  file: 'glass-button/src/index.tsx',
  description: 'A button of liquid glass.',
  path: 'components/glass-button',
  registryPath: '/r/glass-button.json',
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

// A tiny hook runtime: Panel renders into plain element records, so the rows it
// draws, the keys it walks and the presses it locks can be read without a browser.
function open({ locale = 'zh', grouped = false, send, clipboard, image, revoke = false } = {}) {
  const slots = []
  let cursor = 0
  let effects = []
  const calls = { described: 0, sourced: 0, downloaded: [], copied: [], saved: [], done: [] }
  const frames = []
  const anchor = {
    isConnected: true,
    focus() {},
    contains: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ top: 100, left: 100, right: 200, bottom: 140, width: 100, height: 40 }),
  }
  const document = { documentElement: { clientWidth: 1440, clientHeight: 900 }, activeElement: null, body: {} }
  const scope = {
    // Components are called as the renderer would; host elements stay in the tree.
    element: (type, props, ...children) => {
      const view = { ...props, children }
      return typeof type === 'function' ? type(view) : { type, props: view, children }
    },
    // A fragment hands its children straight to the parent, as React does.
    fragment: props => props.children,
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = initial
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    useRef(initial) {
      const index = cursor++
      return (slots[index] ??= { current: initial ?? null })
    },
    useEffect(fn) { effects.push(fn) },
    useLayoutEffect(fn) { effects.push(fn) },
    useMemo(fn) { return fn() },
    Popover: {
      Root: 'PopoverRoot', Anchor: 'PopoverAnchor', Content: 'PopoverContent',
      Portal: props => ({ type: 'PopoverPortal', props: {}, children: props.children }),
    },
    Glyph: 'Glyph',
    Mark: 'Mark',
    localizedPath: path => path,
    PACKAGE_MANAGERS: ['npm', 'pnpm'],
    PM_KEY: 'swan-pm',
    measure() {},
    clients,
    targets,
    primary,
    registry,
    prompt: () => 'PROMPT',
    getCLI: () => 'curl --fail -o swan.tsx "https://example.test/api/ai/file"',
    describe: async () => {
      calls.described++
      if (revoke && calls.described > 1) throw new scope.Unavailable()
      return asset
    },
    source: async (id, locale, path, signal) => { calls.sourced++; return send ? send(signal) : 'export const GlassButton = 1\n' },
    download: (blob, name) => calls.downloaded.push(name),
    preview: async () => new Blob([]),
    Unavailable: class Unavailable extends Error {},
    createLibrary: () => ({ add: value => calls.saved.push(value) }),
    buildLocalLibraryItem: value => value,
    words,
    location: { origin: 'https://example.test' },
    navigator: {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
      clipboard: { writeText: async value => { calls.copied.push(value); if (clipboard) await clipboard(value) }, write: async () => {} },
    },
    window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, localStorage: { getItem: () => null } },
    localStorage: { getItem: () => null },
    requestAnimationFrame: fn => { frames.push(fn) },
    document,
    DOMRect: class DOMRect { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }) } },
    Node: class Node {},
    HTMLElement: class HTMLElement {},
    HTMLTextAreaElement: class HTMLTextAreaElement {},
    CustomEvent: class CustomEvent { constructor(type) { this.type = type } },
    AbortController, Blob,
    setTimeout,
    clearTimeout,
  }
  const Panel = runInNewContext(`${strip(code)}\n;Panel`, scope)
  function render() {
    cursor = 0
    effects = []
    return Panel({
      id: asset.id, title: asset.title, locale, anchor, quick: false, grouped,
      image, example: undefined, panelId: 'panel', initialFocus: undefined,
      interactive() {}, done: message => calls.done.push(message),
    })
  }
  // Mount it once so the first read is already on screen after `settle()`.
  render()
  return {
    calls,
    document,
    frames,
    render,
    HTMLElement: scope.HTMLElement,
    HTMLTextAreaElement: scope.HTMLTextAreaElement,
    async settle() {
      for (const fn of effects) fn()
      await tick()
      await tick()
    },
    // Press a row and let the request it starts come back.
    async press(node, times = 1) {
      for (let index = 0; index < times; index++) node.props.onClick({ stopPropagation() {} })
      await tick()
      await tick()
    },
  }
}

const kids = node => {
  if (Array.isArray(node)) return node.flat(Infinity)
  if (!node || typeof node !== 'object' || !Array.isArray(node.children)) return []
  return node.children.flat(Infinity)
}
function nodes(value, found = []) {
  for (const child of Array.isArray(value) ? value.flat(Infinity) : [value]) {
    if (!child || typeof child !== 'object' || Array.isArray(child)) continue
    found.push(child)
    nodes(kids(child), found)
  }
  return found
}
function text(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (!value || typeof value !== 'object') return ''
  return kids(value).map(text).join('')
}
const find = (tree, type) => nodes(tree).filter(node => node.type === type)
const row = (tree, className) => nodes(tree).find(node => String(node.props?.className ?? '').includes(className))
const content = tree => nodes(tree).find(node => node.type === 'PopoverContent')
const items = group => kids(group).filter(child => child?.type === 'button')
const glyph = node => kids(node).find(child => child?.type === 'Glyph')?.props?.name
const commands = tree => find(tree, 'button').filter(item => item.props.className?.includes('ah-command'))
const files = tree => items(row(tree, 'ah-actions'))

test('两种入口的命令、文件及工具共用普通行，没有玻璃底座、画布或行内分隔线', async () => {
  for (const grouped of [false, true]) {
    const view = open({ grouped })
    await view.settle()
    const tree = view.render()
    const rows = commands(tree)
    assert.deepEqual(rows.map(glyph), ['copy', 'save', 'cli'])
    assert.deepEqual(rows.map(text), [words('zh').quick, words('zh').saveLibrary, words('zh').cli])
    const tools = find(tree, 'button').filter(item => item.props.className?.includes('ah-tool'))
    for (const item of [...rows, files(tree)[0], ...tools]) {
      assert.equal(item.props.type, 'button')
      assert.match(item.props.className, /\bah-option\b/)
      assert.equal(item.props.disabled, false)
    }
    assert.equal(row(tree, 'ah-actions').props.role, 'group')
    assert.equal(row(tree, 'ah-actions').props['aria-label'], words('zh').files)
    assert.doesNotMatch(source, /GlassButton|GlassLayer|<canvas|<hr\b|role="separator"/)
    assert.doesNotMatch(css, /\.ah-actions[^{]*\{[^}]*(?:box-shadow|backdrop-filter|background:)/)
  }
})

test('五语下普通入口和分组入口保留命令顺序与可选预览图操作', async () => {
  for (const locale of LOCALES) {
    for (const grouped of [false, true]) {
      const view = open({ locale, grouped, image: '/preview.png' })
      await view.settle()
      const t = words(locale)
      assert.deepEqual(commands(view.render()).map(text), [t.quick, t.saveLibrary, t.image, t.cli], locale)
    }
  }
})

test('文件操作共用一行，保留文件全路径与独立选择、下载入口', async () => {
  const view = open()
  await view.settle()
  const tree = view.render()
  const [name, choose, download] = files(tree)
  assert.equal(download.props['aria-label'], words('zh').download)
  assert.deepEqual(files(tree).map(glyph), ['code', 'arrow', 'download'])
  assert.equal(name.props.className, 'ah-option')
  assert.equal(name.props.title, `${words('zh').copy} · ${primary(asset)}`)
  assert.equal(name.props['aria-label'], `${words('zh').copy} · ${primary(asset)}`)
  assert.equal(text(kids(name).find(child => child?.type === 'bdi')), 'index.tsx')
  assert.equal(choose.props['data-swan-hint'], words('zh').choose)
  assert.equal(choose.props['aria-label'], words('zh').choose)
  assert.equal(kids(choose).some(child => child?.type === 'Glyph'), true)
  assert.match(css, /\.ah-panel \.ah-actions bdi \{[^}]*text-overflow:ellipsis/)
  assert.match(css, /\.ah-panel \.ah-actions > \.ah-option \{[^}]*min-width:0/)
})

test('选择文件与工具列表保持紧凑的整行选择语义', async () => {
  const view = open()
  await view.settle()
  const tree = view.render()
  const choose = files(tree)
    .find(item => item.props['data-swan-hint'] === words('zh').choose)
  await view.press(choose)
  const listed = view.render()
  const names = nodes(listed).filter(node => String(node.props?.className ?? '').includes('ah-filename'))
  assert.deepEqual(names.map(node => node.type), ['button', 'button'])
  assert.deepEqual(names.map(node => node.props['aria-pressed']), [true, false])
  assert.deepEqual(names.map(node => node.props['data-current']), [true, undefined])
  await view.press(names[1])
  const [selected, , download] = files(view.render())
  assert.equal(text(selected), 'style.css')
  await view.press(download)
  assert.deepEqual(view.calls.downloaded, ['style.css'])

  const tools = nodes(tree).filter(node => String(node.props?.className ?? '').includes('ah-tool'))
  assert.equal(tools.length, targets.length)
  assert.deepEqual(tools.map(node => text(node)), targets.map(target => clients[target].name))
  assert.equal(tools.every(node => node.type === 'button' && !node.props['data-glass-host']), true)
})

test('方向键、Home、End 跳过禁用行并首尾相接，其他键不拦截', async () => {
  const view = open()
  await view.settle()
  const handler = content(view.render()).props.onKeyDownCapture
  const first = { focus() { view.document.activeElement = this } }
  const second = { focus() { view.document.activeElement = this } }
  let selector = ''
  let enabled = [first, second]
  const currentTarget = { querySelectorAll: value => { selector = value; return enabled } }
  const key = (name, target = new view.HTMLElement()) => {
    const event = {
      key: name, defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false,
      target, currentTarget, stopped: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() { this.stopped = true },
    }
    handler(event)
    return event
  }
  key('ArrowDown')
  assert.match(selector, /:not\(:disabled,\[aria-disabled=true\]\)/, 'disabled rows stay out of the walk')
  assert.equal(view.document.activeElement, first, 'the first enabled row takes focus')
  assert.equal(key('ArrowDown').defaultPrevented, true)
  assert.equal(view.document.activeElement, second)
  key('ArrowDown')
  assert.equal(view.document.activeElement, first, 'wraps forward')
  assert.equal(key('ArrowUp').defaultPrevented, true)
  assert.equal(view.document.activeElement, second, 'wraps back')
  key('Home')
  assert.equal(view.document.activeElement, first)
  key('End')
  assert.equal(view.document.activeElement, second)
  // With every row disabled the keys move nothing at all.
  enabled = []
  const empty = key('ArrowDown')
  assert.equal(empty.stopped, true)
  assert.equal(empty.defaultPrevented, true)
  const ignored = key('a')
  assert.equal(ignored.defaultPrevented, false)
  assert.equal(key('ArrowDown', new view.HTMLTextAreaElement()).defaultPrevented, false)
  const file = new view.HTMLElement()
  file.closest = () => null
  assert.equal(key('ArrowRight', file).stopped, false, 'horizontal arrows only move within the file row')
  const third = { focus() { view.document.activeElement = this } }
  file.closest = css => css === '.ah-actions' ? { querySelectorAll: () => [first, second, third] } : null
  view.document.activeElement = first
  assert.equal(key('ArrowLeft', file).stopped, true)
  assert.equal(view.document.activeElement, third, 'wraps to download')
  key('ArrowRight', file)
  assert.equal(view.document.activeElement, first, 'wraps to the filename')
  key('ArrowRight', file)
  assert.equal(view.document.activeElement, second, 'moves to file selection')
  file.closest = () => ({ querySelectorAll: () => [] })
  assert.equal(key('ArrowRight', file).defaultPrevented, true)
  assert.equal(view.document.activeElement, second, 'disabled files cannot take focus')
  assert.equal(key('ArrowLeft', new view.HTMLTextAreaElement()).defaultPrevented, false)
})

test('菜单打开后权限被撤回时阻止复制、保存和下载命令，显示普通重试行', async () => {
  for (const command of ['copy', 'save', 'cli', 'photo']) {
    const view = open({ image: '/preview.png', revoke: true })
    await view.settle()
    await view.press(commands(view.render()).find(item => glyph(item) === command))
    const tree = view.render()
    assert.equal(view.calls.described, 2)
    assert.equal(view.calls.copied.length + view.calls.saved.length + view.calls.downloaded.length, 0)
    assert.equal(text(row(tree, 'ah-notice')), words('zh').blocked)
    assert.deepEqual(commands(tree).map(glyph), ['retry'])
    assert.equal(files(tree).length, 0)
  }
})

test('请求未返回时连点只发出一次，回来后再点才发第二次', async () => {
  let release
  const view = open({ send: () => new Promise(resolve => { release = resolve }) })
  await view.settle()
  const tree = view.render()
  const [copy] = files(tree)
  copy.props.onClick({ stopPropagation() {} })
  copy.props.onClick({ stopPropagation() {} })
  await tick()
  await tick()
  assert.equal(view.calls.sourced, 1, 'one read for two presses')
  // While it runs every row is disabled, so the next press has nothing to reach.
  const waiting = view.render()
  const locked = [...commands(waiting), ...files(waiting)]
  assert.equal(locked.length, 6)
  assert.equal(locked.every(item => item.props.disabled === true), true)
  assert.equal(nodes(waiting).filter(node => String(node.props?.className ?? '').includes('ah-tool')).every(node => node.props.disabled === true), true)
  release('export const GlassButton = 1\n')
  await tick()
  await tick()
  await tick()
  assert.equal(view.calls.done.length, 1)
  assert.equal(view.calls.copied.length, 1)
  copy.props.onClick({ stopPropagation() {} })
  await tick()
  await tick()
  assert.equal(view.calls.sourced, 2)
})

test('剪贴板不可用时转入手动复制并说明原因，不当作失败', async () => {
  const view = open({ clipboard: async () => { throw new Error('blocked') } })
  await view.settle()
  const [copy] = files(view.render())
  copy.props.onClick({ stopPropagation() {} })
  await tick()
  await tick()
  const tree = view.render()
  const field = nodes(tree).find(node => node.type === 'textarea')
  assert.equal(field.props['aria-label'], words('zh').manual)
  assert.equal(field.props.value, 'export const GlassButton = 1\n')
  assert.equal(text(nodes(tree).find(node => node.type === 'p' && String(node.props?.className ?? '').includes('ah-notice'))), words('zh').manual)
  const select = nodes(tree).find(node => node.type === 'button' && glyph(node) === 'copy')
  assert.equal(text(select), words('zh').all)
  assert.equal(select.props.className, 'ah-option ah-command')
  assert.equal(view.calls.done.length, 0, 'the panel stays open on the manual text')
})

test('五语下存入本机库都有已保存标记与说明文字', async () => {
  for (const locale of LOCALES) {
    const view = open({ locale })
    await view.settle()
    const save = nodes(view.render()).find(node => node.type === 'button' && glyph(node) === 'save')
    await view.press(save)
    const tree = view.render()
    const marked = nodes(tree).find(node => node.type === 'button' && glyph(node) === 'check')
    assert.ok(marked, locale)
    assert.equal(marked.props['data-saved'], true, locale)
    assert.equal(text(marked), words(locale).saveLibrary, locale)
    const status = row(tree, 'ah-saved')
    assert.equal(status.props.role, 'status')
    assert.equal(text(status), words(locale).savedLibrary, locale)
    assert.equal(view.calls.saved.length, 1, locale)
  }
})

test('手动复制、预览图与重试落在同一行样式里，裁剪与逐层 Esc 不变', async () => {
  assert.match(css, /\.ah-panel\[data-sheet\] \{\s*width:min\(420px,calc\(100vw - 24px\)\)/)
  assert.match(css, /\.ah-panel \.ah-scroll \{[^}]*max-height:[^}]*overflow-y:auto/s)
  assert.match(css, /\.ah-panel \.ah-option \{[^}]*min-height:var\(--ah-row\)[^}]*overflow-wrap:anywhere/s)
  assert.match(css, /\.ah-option\[data-saved\] > svg:first-child \{[^}]*color:var\(--kind-new\)/)
  // Esc unwinds one layer at a time and hands focus back to the entry.
  assert.match(source, /onEscapeKeyDown=\{e=>\{if\(files\|\|manual\|\|photo\)\{e\.preventDefault\(\);reset\(\)\}\}\}/)
  assert.match(source, /onCloseAutoFocus=\{e=>\{e\.preventDefault\(\);if\(refocus\.current&&anchor\.isConnected\)anchor\.focus/)
  assert.match(source, /onKeyDownCapture=\{keyboard\}/)
})
