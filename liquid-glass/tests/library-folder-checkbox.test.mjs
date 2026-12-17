import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, transformWithOxc } from 'vite'
import { words } from '../src/site/space/words.ts'

// #247 — the archive dialog reuses the kit's glass Checkbox. Load the real component
// in memory (no dev server, no port) so the label/ARIA contract is the shipped one.
const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({
  configFile: false,
  root,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true },
})
test.after(() => server.close())

const { Checkbox } = await server.ssrLoadModule('/src/components/liquid-glass/controls/Checkbox.tsx')
const library = readFileSync(new URL('../src/site/space/library.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/site/space/workspace.css', import.meta.url), 'utf8')

const render = (props) => renderToStaticMarkup(createElement(Checkbox, props))
const text = (html) => html.replace(/<[^>]+>/g, '')
const tags = (html, name) => html.match(new RegExp('<' + name + '\\b[^>]*>', 'g')) ?? []
const declarations = (selector) => {
  const rule = css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}'))
  assert.ok(rule, `missing rule ${selector}`)
  return rule[1]
}
// The row markup exactly as the dialog builds it, up to its closing tag.
const row = library.match(/const include=[\s\S]*?<\/div>\n\s*\}\)\}/)?.[0] ?? ''

test('一行只有一个标签：Checkbox 自带 label 指向方框，名称与数量都在读屏名称里', () => {
  const name = 'A long folder name that wraps instead of being clipped'
  const count = '1,234 项'
  const html = render({ size: 'sm', label: name, description: count, checked: false })
  const label = html.match(/<label for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/)
  const button = html.match(/<button id="([^"]+)"[^>]*>/)

  assert.ok(label && button, 'one <label for> and the checkbox button')
  assert.equal(label[1], button[1], 'the label points at the checkbox, not at the hidden input')
  assert.equal(tags(html, 'label').length, 1, 'no second label around the row')
  // Accessible name = both lines of the component's own label; the long name is not cut.
  assert.ok(text(label[2]).includes(name))
  assert.ok(text(label[2]).includes(count))

  // The form input is a hidden duplicate: aria-hidden, untabbable, no id to steal the label.
  const [input] = tags(html, 'input')
  assert.match(input, /type="checkbox"/)
  assert.match(input, /aria-hidden="true"/)
  assert.match(input, /tabindex="-1"/)
  assert.doesNotMatch(input, /\bid=/)
  assert.doesNotMatch(input, /\bname=/)
  assert.equal(tags(html, 'input').length, 1)
})

test('方框是原生 button，role=checkbox：键盘空格只有这一个焦点停靠点', () => {
  const html = render({ label: 'Design', checked: true })
  const [button] = tags(html, 'button')
  assert.match(button, /type="button"/)
  assert.match(button, /role="checkbox"/)
  assert.match(button, /aria-checked="true"/)
  assert.match(button, /tabindex="0"/)
  // A native button activates once on Space; the kit does not add a second key handler,
  // and the aria-hidden input is out of the tab order.
  assert.equal(tags(html, 'button').length, 1)
})

test('多选态：每行各自 aria-checked，行与行之间的 id 不重复', () => {
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      ...['glass', 'motion', 'type'].map((name, index) =>
        createElement(Checkbox, { key: name, size: 'sm', label: name, description: '3 items', checked: index !== 1 }),
      ),
    ),
  )
  const ids = tags(html, 'button').map((tag) => tag.match(/id="([^"]+)"/)[1])
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 3)
  assert.deepEqual(
    tags(html, 'button').map((tag) => tag.match(/aria-checked="([^"]+)"/)[1]),
    ['true', 'false', 'true'],
  )
})

test('请求中禁用：pending 交给 Checkbox，整行不可点也不可聚焦', () => {
  const html = render({ label: 'Design', description: '0 项', checked: false, disabled: true })
  const [button] = tags(html, 'button')
  assert.match(button, /\bdisabled=""/)
  assert.match(button, /aria-disabled="true"/)
  assert.doesNotMatch(button, /tabindex="0"/)
  assert.match(html, /data-disabled/)
  // The count is still announced while disabled, so an empty folder reads "0 项".
  assert.ok(text(html).includes('0 项'))
})

test('归档弹窗改用 Checkbox：没有第二层 label、裸 input 或行级点击', () => {
  assert.ok(row, 'the folder map renders one row per folder')
  assert.match(row, /<div className="ws-file-row" key=\{f\.id\}>/)
  assert.match(row, /<Checkbox [^>]*size="sm" label=\{f\.name\} description=\{folderCount\(f\.items\.length\)\}/)
  assert.match(row, /checked=\{include\} disabled=\{pending\}/)
  assert.match(row, /onChange=\{next=>void mutate\(\{action:'file',id:modal\.id,folder:f\.id,include:next\}\)\}/)
  // One handler in the row and it is the Checkbox's: no onClick on the wrapper, which would
  // fire a second time when the label forwards the click to the box.
  assert.equal((row.match(/onChange=|onClick=/g) ?? []).length, 1)
  assert.doesNotMatch(row, /<label|<input|type="checkbox"/)
  const file = library.match(/\{modal\.action==='file'\?<>([\s\S]*?)<\/>:<form/)[1]
  assert.doesNotMatch(file, /<input|accent-color/)
})

// Exercise Library's real change handler without a session or a DOM. Keep hook values across
// renders and collect the props (including React keys) passed to each SDK wrapper.
const { code } = await transformWithOxc(library.slice(library.indexOf('type Modal')), 'library.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
function fixture() {
  let cursor, rows, open, request, activeId, alert, folders
  const state = []
  const calls = []
  const desk = {
    folders: [{ id: 'a', name: 'Alpha', items: [] }, { id: 'b', name: 'Beta', items: ['card'] }],
    saved: ['card', 'other'], records: [{ id: 'card' }, { id: 'other' }], recentAt: {},
  }
  const { Library, folderCounter } = runInNewContext(code.replace(/^export /gm, '') + '\n({ Library, folderCounter })', {
    words, Checkbox, ApiIssue: class {}, fragment: 'fragment', Dialog: 'dialog', GlassTabs: 'tabs',
    GlassButton: 'button', Icon: 'icon', Filters: 'filters', Search: 'search',
    memo: (fn) => fn, useMemo: (fn) => fn(), useCallback: (fn) => fn,
    useRef(initial) {
      const i = cursor++
      return state[i] ??= { current: initial }
    },
    useState(initial) {
      const i = cursor++
      if (!(i in state)) state[i] = initial
      return [state[i], (next) => { state[i] = typeof next === 'function' ? next(state[i]) : next }]
    },
    element(type, props, child) {
      if (props?.className === 'ws-folders') folders = props
      if (type === Checkbox) rows.push(props)
      if (props?.dialog) open = props.dialog
      if (props?.role === 'alert') alert = child
    },
  })
  const render = (id = 'card', pending = false) => {
    cursor = 0
    rows = []
    alert = undefined
    if (open && activeId !== id) {
      activeId = id
      open({ action: 'file', id })
    }
    Library({ desk, locale: 'en', pending, recent: false, patch(payload) {
      calls.push({ ...payload })
      request = Promise.withResolvers()
      return request.promise
    } })
    return rows
  }
  render()
  return { render, calls, desk, folderCounter, get folders() { return folders }, get request() { return request }, get alert() { return alert } }
}

test('多行分类拖动按释放位置选中，单行拖动和同一项点击交给原控件', () => {
  const f = fixture()
  const events = []
  const rail = { clientHeight: 48 }
  const tab = name => ({
    parentElement: rail, offsetHeight: 40,
    focus: () => events.push('focus ' + name),
    click: () => events.push('click ' + name),
  })
  const a = tab('A'), b = tab('B')
  const pointer = item => ({
    isPrimary: true, button: 0, target: { closest: () => item },
    stopPropagation: () => events.push('handled'),
  })
  f.folders.onPointerDownCapture(pointer(a))
  f.folders.onPointerUpCapture(pointer(b))
  assert.deepEqual(events, [])
  rail.clientHeight = 92
  f.folders.onPointerDownCapture(pointer(a))
  f.folders.onPointerUpCapture(pointer(a))
  assert.deepEqual(events, ['handled'])
  f.folders.onPointerDownCapture(pointer(a))
  f.render()
  f.folders.onPointerUpCapture(pointer(b))
  assert.deepEqual(events, ['handled', 'handled', 'focus B', 'click B'])
})

test('请求失败或被拒绝时只重置受影响的框，成功后保留组件和服务端值', async () => {
  const f = fixture()
  const initial = f.render()
  assert.deepEqual(initial.map(r => r.checked), [false, true])
  initial[0].onChange(true)
  assert.deepEqual(f.calls, [{ action: 'file', id: 'card', folder: 'a', include: true }])
  const pending = f.render('card', true)
  assert.ok(pending.every(r => r.disabled && r.checked))
  pending[1].onChange(false)
  assert.equal(f.calls.length, 1)
  assert.equal(f.render('other', true)[0].checked, false)
  f.render('card', true)
  f.request.reject(new Error('offline'))
  await new Promise(resolve => setImmediate(resolve))
  const restored = f.render()
  assert.equal(f.alert, words('en').failed)
  assert.deepEqual(restored.map(r => r.checked), [false, true])
  assert.notEqual(restored[0].key, initial[0].key)
  assert.equal(restored[1].key, initial[1].key)
  // No intermediate render: a batched refusal leaves the checked prop unchanged.
  restored[1].onChange(false)
  f.request.resolve(false)
  await new Promise(resolve => setImmediate(resolve))
  const refused = f.render()
  assert.equal(refused[1].checked, true)
  assert.notEqual(refused[1].key, restored[1].key)
  refused[0].onChange(true)
  f.desk.folders[0].items.push('card')
  f.request.resolve(true)
  await new Promise(resolve => setImmediate(resolve))
  const saved = f.render()
  assert.equal(saved[0].key, refused[0].key)
  assert.equal(saved[0].checked, true)
  assert.equal(saved[0].description, '1 item')
  assert.equal(f.alert, undefined)
})

test('五语数量按语言分组，英文单复数分别处理', () => {
  const { folderCounter } = fixture()
  for (const [locale, value] of Object.entries({ zh:'1,234 项', en:'1,234 items', ko:'1,234개', ja:'1,234件', tr:'1.234 öğe' })) {
    assert.equal(folderCounter(locale)(1234), value)
  }
  assert.equal(folderCounter('en')(0), '0 items')
  assert.equal(folderCounter('en')(1), '1 item')
})

test('无 WebGL 时依靠 aria-checked 绘制方框和勾，画布就绪后只显示一层', () => {
  const control = '.ws-file-row [role=checkbox]'
  assert.match(declarations(control + '::before'), /border:1px solid/)
  assert.match(declarations(control + '[aria-checked=true]::after'), /rotate\(-45deg\)/)
  assert.match(declarations(control + ':has(canvas[width])::after'), /content:none/)
  assert.match(declarations(control + ' canvas'), /visibility:hidden/)
  const label = declarations('.ws-file-list .ws-file-row label')
  for (const rule of ['display:flex', 'margin:0', 'gap:0']) assert.ok(label.includes(rule))
})

test('列表滚动、图层与焦点：长列表按需绘制，左侧留出玻璃盖和焦点环空间', () => {
  const list = declarations('.ws-file-list')
  assert.match(list, /max-height:44dvh/)
  assert.match(list, /overflow:auto/)
  assert.match(list, /overscroll-behavior:contain/)
  const line = declarations('.ws-file-list .ws-file-row')
  assert.match(line, /content-visibility:auto/)
  assert.match(line, /contain-intrinsic-size:auto 62px/)
  // 14px inline start: the cap hangs ~7px left of an 18px box, and the focus ring 2px more.
  assert.match(line, /padding:10px 3px 10px 14px/)
  assert.match(declarations('.ws-file-list .ws-file-row label'), /min-width:0/)
  // The old full-row <label> styling is gone with the raw input.
  assert.doesNotMatch(css, /\.ws-file-list label\{[^}]*cursor:pointer/)
  assert.doesNotMatch(css, /\.ws-file-list input\{/)
})
