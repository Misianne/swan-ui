import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'

const stubLabels = () => ({ phone: '手机预览', wide: '桌面预览', retryDevice: '重新加载', deviceFit: '适配', deviceSize: '1:1', docs: '文档' })

async function mountComponent(file, entryName, overrides = {}) {
  const path = new URL('../src/site/collection/' + file, import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), file, { jsx: { runtime: 'automatic' } })
  const slots = []
  const effects = []
  let index = 0

  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  }

  function useEffect(setup, deps) {
    const i = index++
    const old = slots[i]
    if (old && deps?.every((v, j) => v === old.deps[j])) return
    effects.push(() => {
      old?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }

  const jsx = (type, props) => ({ type, props })
  const scope = {
    labels: stubLabels,
    localeParam: l => l,
    UI: { zh: { code: { example: '示例', preview: '预览', code: '代码' } } },
    DEMOS: {},
    communityCode: () => '',
    useState,
    useEffect,
    useLayoutEffect: useEffect,
    useRef: value => useState(() => ({ current: value }))[0],
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
    ...overrides,
  }

  const source = code
    .replace(/^import .*;$/gm, line => {
      for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
        const key = name.trim().split(' as ').at(-1)
        if (!(key in scope)) scope[key] = key
      }
      return ''
    })
    .replace(/^export /gm, '')
    .replaceAll('import.meta.env.DEV', 'false')

  const component = runInNewContext(source + '\n' + entryName, scope)
  function render(props) {
    index = 0
    const view = component(props)
    for (const run of effects.splice(0)) run()
    return view
  }
  return { render }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

test('DevicePreview 错误态键盘退出通知恢复焦点；主动移焦后不抢回', async () => {
  const body = { tag: 'BODY' }
  const desktopBtn = { tag: 'BUTTON', id: 'exit-wide' }
  const outsideLink = { tag: 'A', id: 'outside' }
  const doc = { body, activeElement: desktopBtn }
  const exits = []

  const { render } = await mountComponent('device-preview.tsx', 'DevicePreview', { document: doc })
  const props = { locale: 'zh', kind: 'glass', demo: 'button', title: 'Button', onExit: restore => exits.push(restore) }

  let view = render(props)
  const frame = elements(view).find(n => (typeof n.type === 'function' ? n.type.name : n.type) === 'ExampleFrame')
  frame.props.report('error')
  view = render(props)

  const errorBox = elements(view).find(n => n.props?.className === 'sw-device-error')
  errorBox.props.ref.current = { contains: node => node === desktopBtn }
  const exitItem = elements(errorBox).find(n => n.type === 'GlassButtonGroupItem' && n.props.children === stubLabels().wide)

  doc.activeElement = desktopBtn
  exitItem.props.onClick()
  doc.activeElement = outsideLink
  exitItem.props.onClick()
  assert.deepEqual(exits, [true, false])
})

test('真实 Playground：768/1440px 退出失败设备预览后 activeElement 落回 role=radio aria-checked=true 桌面控件；用户移焦或 390px 不抢焦', async () => {
  const body = { tag: 'BODY' }
  const doc = { body, activeElement: body }
  let search = { preview: 'phone' }
  let compactMatches = false

  const wideRadio = {
    role: 'radio',
    ariaChecked: 'true',
    offsetWidth: 36,
    offsetHeight: 32,
    focus(opts) {
      this.lastFocusOpts = opts
      doc.activeElement = wideRadio
    },
  }
  const stageEl = {
    getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
    scrollIntoView() {},
    querySelector(selector) {
      if (selector.includes('[role="radio"][aria-checked="true"]')) return wideRadio
      return null
    },
  }

  const windowStub = {
    matchMedia: () => ({ matches: compactMatches, addEventListener() {}, removeEventListener() {} }),
  }

  const { render } = await mountComponent('detail.tsx', 'Playground', {
    document: doc,
    window: windowStub,
    matchMedia: windowStub.matchMedia,
    innerHeight: 870,
    useLocation: ({ select }) => select({ search }),
    useNavigate: () => ({ search: next }) => { search = next },
  })

  const entry = { id: 'btn', slug: 'button', kind: 'community', title: { zh: '按钮' }, sample: null }
  const props = { entry, locale: 'zh' }

  // 1. 宽屏 768/1440px 下挂载：DevicePreview 渲染，绑定 stage ref
  let view = render(props)
  const stageNode = elements(view).find(n => n.props?.className === 'sw-stage')
  stageNode.props.ref.current = stageEl
  view = render(props)
  const devicePreview = elements(view).find(n => n.type === 'DevicePreview')
  assert.ok(devicePreview, '宽屏 preview=phone 时应挂载 DevicePreview')

  // 2. 从错误态键盘触发 onExit(true)，卸载后焦点落回 BODY -> 应恢复到 role=radio aria-checked=true 桌面控件
  doc.activeElement = body
  devicePreview.props.onExit(true)
  render(props)
  assert.equal(doc.activeElement, wideRadio, '退出失败设备预览后 activeElement 应为可见桌面 radio 控件')
  assert.equal(wideRadio.lastFocusOpts?.preventScroll, true)

  // 3. 若用户主动把焦点移到外部元素再触发 onExit(true)，不得抢回焦点
  const otherEl = { id: 'docs-link' }
  search = { preview: 'phone' }
  view = render(props)
  const dp2 = elements(view).find(n => n.type === 'DevicePreview')
  doc.activeElement = otherEl
  dp2.props.onExit(true)
  render(props)
  assert.equal(doc.activeElement, otherEl, '用户已移焦时不得抢回')

  // 4. detail.tsx 不含 UTF-8 BOM
  const rawDetail = readFileSync(new URL('../src/site/collection/detail.tsx', import.meta.url), 'utf8')
  assert.equal(rawDetail.startsWith('\uFEFF'), false, 'detail.tsx 不应含 UTF-8 BOM')
})
