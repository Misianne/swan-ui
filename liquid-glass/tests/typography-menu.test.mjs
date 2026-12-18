import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { FONT_FAMILIES, FONT_KEY, FONT_SIZES, FONT_SIZE_KEY, LOCALES, fontFamilyFrom, fontSizeFrom } from '../src/site/i18n.ts'
import { headScript } from '../src/site/head-script.ts'
import { UI } from '../src/site/ui.ts'

const source = readFileSync(new URL('../src/site/typography-menu.tsx', import.meta.url), 'utf8')

// Exercise the panel's real options without loading the SDK, the glass engine or the session.
async function fixture(font = 'default', size = 'default', width = 1280) {
  const state = { font, size }
  const picks = []
  const { code } = await transformWithOxc(source.slice(source.indexOf('const FONT_PREVIEW')), 'typography-menu.tsx', {
    jsx: { runtime: 'classic', pragma: 'element' },
  })
  const scope = {
    React: { Fragment: 'fragment' },
    window: { matchMedia: (query) => ({ matches: width <= Number(query.match(/(\d+)px/)[1]) }) },
    element: (type, props, ...children) => {
      const view = { ...props, children }
      // Components are called as the renderer would; host elements stay in the tree.
      return typeof type === 'function' ? type(view) : { type, ...view }
    },
    useId: () => 'pref',
    useRef: (value) => ({ current: value }),
    useSyncExternalStore: (_subscribe, read) => read(),
    useFontFamily: () => [state.font, (next) => { state.font = next; picks.push(['font', next]) }],
    useFontSize: () => [state.size, (next) => { state.size = next; picks.push(['size', next]) }],
    GlassDropdownMenuContent: 'menu-content',
    GlassDropdownMenuItem: 'menu-item',
    GlassDropdownMenuSeparator: 'menu-separator',
    GlassDropdownMenuTrigger: 'menu-trigger',
    GlassButtonGroupItem: 'group-item',
    GlassButtonGroupSeparator: 'group-separator',
    LOCALES,
    FONT_FAMILIES,
    FONT_SIZES,
    UI,
  }
  const { TypographyPanel, PreferenceTriggers } = runInNewContext(
    code.replace(/^export /gm, '') + '\n({ TypographyPanel, PreferenceTriggers })', scope)
  return { render: (locale) => TypographyPanel({ locale }), triggers: PreferenceTriggers, state, picks }
}

const kids = (node) => (node && typeof node === 'object' && Array.isArray(node.children) ? node.children.flat(Infinity) : [])

function collect(node, pick, found = []) {
  for (const child of kids(node)) {
    if (!child || typeof child !== 'object') continue
    if (pick(child)) found.push(child)
    collect(child, pick, found)
  }
  return found
}

function text(node) {
  if (typeof node === 'string') return node
  return kids(node).map(text).join('')
}

test('语言和字体共用玻璃分隔线，收起字体时不残留多余竖线', async () => {
  const controls = (panel, workspace = false) => collect(
    panel.triggers({ locale: 'zh', workspace }),
    (node) => node.type === 'group-separator' || node.type === 'menu-trigger',
  ).map((node) => node.payload || node.type)
  const wide = await fixture('default', 'default', 441)
  assert.deepEqual(controls(wide), ['language', 'group-separator', 'type'])
  assert.deepEqual(controls(wide, true), ['language', 'group-separator', 'type', 'group-separator'])
  const narrow = await fixture('default', 'default', 440)
  assert.deepEqual(controls(narrow), ['language'])
})

const radios = (group) => collect(group, (node) => node.role === 'radio')
const nameOf = (radio) => text(collect(radio, (node) => node.type === 'span' && !node.role)[0])

test('五语面板给出两组互斥选项，每组恰有一个选中且只有一个 Tab 停靠点', async () => {
  for (const locale of LOCALES) {
    for (const [font, size] of [['default', 'default'], ['serif', 'comfortable'], ['mono', 'compact']]) {
      const panel = await fixture(font, size)
      const groups = collect(panel.render(locale), (node) => node.role === 'radiogroup')
      assert.deepEqual(groups.map((group) => group['aria-label']), [UI[locale].typography.font, UI[locale].typography.size], locale)
      assert.deepEqual(radios(groups[0]).map((radio) => radio['aria-checked']), FONT_FAMILIES.map((item) => item === font), locale)
      assert.deepEqual(radios(groups[1]).map((radio) => radio['aria-checked']), FONT_SIZES.map((item) => item === size), locale)
      for (const group of groups) {
        const items = radios(group)
        assert.equal(items.filter((radio) => radio['aria-checked']).length, 1, locale)
        assert.equal(items.filter((radio) => radio.tabIndex === 0).length, 1, locale)
        assert.equal(items.every((radio) => radio.tabIndex === 0 || radio.tabIndex === -1), true, locale)
      }
    }
  }
})

test('每个字体选项保留真实字体预览与五语名称，长文本允许换行', async () => {
  for (const locale of LOCALES) {
    const panel = await fixture()
    const [fonts, sizes] = collect(panel.render(locale), (node) => node.role === 'radiogroup')
    assert.deepEqual(radios(fonts).map(nameOf), FONT_FAMILIES.map((item) => UI[locale].typography.fonts[item]), locale)
    const previews = radios(fonts).map((radio) => collect(radio, (node) => node.style !== undefined)[0])
    assert.equal(previews[0], undefined, locale)
    for (const preview of previews.slice(1)) assert.match(preview.style.fontFamily, /sans-serif|serif|monospace/, locale)
    assert.deepEqual(radios(sizes).map(nameOf), FONT_SIZES.map((item) => UI[locale].typography.sizes[item]), locale)
  }
  // The shared row carries the wrap, the focus ring and the press wash; no lens or canvas.
  assert.match(source, /optionRow =\s*'[^']*\[overflow-wrap:anywhere\][^']*'/)
  assert.match(source, /focus-visible:ring-2 focus-visible:ring-\[#3291FF\]/)
  assert.match(source, /active:bg-current\/15/)
  assert.match(source, /selected \? 'bg-current\/10' : 'hover:bg-current\/5'/)
  assert.doesNotMatch(source, /GlassLens|GlassTabs|GlassLayer|<canvas|backdrop-blur|autoFocus/)
})

test('点击与方向键都只切换一组的一个选项，Home/End 到两端，其他键不拦截', async () => {
  const panel = await fixture('default', 'default')
  const [fonts, sizes] = collect(panel.render('en'), (node) => node.role === 'radiogroup')
  const fontItems = radios(fonts)
  fontItems[2].onClick()
  assert.deepEqual(panel.picks, [['font', 'serif']])
  // A fresh render reads the stored preference back, as a reload does.
  const [reloaded] = collect(panel.render('en'), (node) => node.role === 'radiogroup')
  assert.deepEqual(radios(reloaded).map((radio) => radio['aria-checked']), FONT_FAMILIES.map((item) => item === 'serif'))

  const key = (name) => ({ key: name, nativeEvent: {}, defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
  const focused = []
  fontItems.forEach((item, index) => item.ref({ focus: () => focused.push(index) }))
  const forward = key('ArrowRight')
  fontItems.at(-1).onKeyDown(forward)
  assert.equal(forward.defaultPrevented, true)
  assert.equal(panel.state.font, FONT_FAMILIES[0])
  fontItems[0].onKeyDown(key('ArrowUp'))
  assert.equal(panel.state.font, FONT_FAMILIES.at(-1))
  fontItems[1].onKeyDown(key('End'))
  assert.equal(panel.state.font, FONT_FAMILIES.at(-1))
  fontItems[2].onKeyDown(key('Home'))
  assert.equal(panel.state.font, FONT_FAMILIES[0])
  const ignored = key('a')
  fontItems[1].onKeyDown(ignored)
  assert.equal(ignored.defaultPrevented, false)
  assert.equal(panel.state.font, FONT_FAMILIES[0])
  assert.deepEqual(focused, [0, fontItems.length - 1, fontItems.length - 1, 0])

  radios(sizes)[2].onClick()
  assert.deepEqual(panel.picks.at(-1), ['size', 'comfortable'])
})

test('不拦截组合键、输入法或已经处理的按键，也不写入偏好或移动焦点', async () => {
  const panel = await fixture()
  for (const group of collect(panel.render('zh'), (node) => node.role === 'radiogroup')) {
    const items = radios(group)
    for (const item of items) item.ref({ focus: () => assert.fail('focus moved') })
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
      for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented', 'isComposing']) {
        items[0].onKeyDown({ key, [flag]: true, nativeEvent: { isComposing: flag === 'isComposing' },
          preventDefault: () => assert.fail(`${flag} + ${key}`) })
      }
    }
  }
  assert.deepEqual(panel.picks, [])
})

// The stored key and <html data-*> are what a reload reads before paint.
test('切换后写入共享存储与根属性，刷新时按同一键恢复，回到默认则清除', async () => {
  const typography = readFileSync(new URL('../src/site/typography.ts', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(
    typography.replace(/^import[\s\S]*?from '[^']*'\n/gm, '').replace(/^export \{[\s\S]*?\}\n/gm, ''),
    'typography.ts',
  )
  const attrs = new Map()
  const store = new Map()
  const html = {
    style: {},
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: (name) => attrs.delete(name),
  }
  const scope = {
    document: { documentElement: html, addEventListener() {} },
    location: { pathname: '/dashboard' },
    matchMedia: () => ({ matches: false }),
    sessionStorage: { getItem: () => null },
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) },
    window: { addEventListener() {} },
    useSyncExternalStore: (_subscribe, read) => read(),
    FONT_FAMILIES,
    FONT_SIZES,
    FONT_KEY,
    FONT_SIZE_KEY,
    fontFamilyFrom,
    fontSizeFrom,
  }
  const api = runInNewContext(code.replace(/^export /gm, '') + '\n({ setFontFamily, setFontSize, useFontFamily, useFontSize })', scope)
  api.setFontFamily('serif')
  api.setFontSize('comfortable')
  assert.equal(attrs.get('data-font'), 'serif')
  assert.equal(attrs.get('data-font-size'), 'comfortable')
  assert.equal(store.get(FONT_KEY), 'serif')
  assert.equal(store.get(FONT_SIZE_KEY), 'comfortable')
  // Exercise the actual before-paint script on an empty document.
  attrs.clear()
  runInNewContext(headScript(), scope)
  assert.equal(api.useFontFamily()[0], 'serif')
  assert.equal(api.useFontSize()[0], 'comfortable')
  api.setFontFamily('default')
  api.setFontSize('default')
  assert.equal(attrs.has('data-font'), false)
  assert.equal(attrs.has('data-font-size'), false)
  assert.equal(store.has(FONT_KEY), false)
  assert.equal(store.has(FONT_SIZE_KEY), false)
  runInNewContext(headScript(), scope)
  assert.equal(api.useFontFamily()[0], 'default')
  assert.equal(api.useFontSize()[0], 'default')
})
