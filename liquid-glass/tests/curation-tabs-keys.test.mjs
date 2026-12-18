import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'

async function loadCurationTabs() {
  const path = new URL('../src/site/space/collections.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'collections.tsx', {
    jsx: { runtime: 'automatic' },
  })
  const focused = []
  const jsx = (type, props) => ({ type, props })
  const root = {
    querySelector: selector => {
      if (selector === '[role="tab"][aria-selected="true"]') {
        return { focus: () => focused.push('selected-tab') }
      }
      return null
    },
  }
  const scope = {
    useRef: () => ({ current: root }),
    useState: v => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: () => {},
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useId: () => 'id',
    memo: x => x,
    requestAnimationFrame: fn => fn(),
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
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
  const CurationTabs = runInNewContext(source + '\nCurationTabs', scope)
  return { CurationTabs, focused }
}

function findTablist(node) {
  if (!node || typeof node !== 'object') return null
  if (node.props?.role === 'tablist') return node
  const children = Array.isArray(node.props?.children) ? node.props.children : [node.props?.children]
  for (const child of children) {
    const found = findTablist(child)
    if (found) return found
  }
  return null
}

function makeKeyEvent(key, index, extra = {}) {
  let prevented = false
  return {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
    keyCode: 0,
    nativeEvent: { isComposing: false },
    target: { dataset: { index: String(index) } },
    preventDefault() { prevented = true },
    get prevented() { return prevented },
    ...extra,
  }
}

test('CurationTabs 保留带修饰键、输入法合成中与已处理事件的浏览器快捷键', async () => {
  const { CurationTabs, focused } = await loadCurationTabs()
  const changes = []
  const options = [
    { value: 'all', label: '全部' },
    { value: 'portfolio', label: '作品集' },
    { value: 'topic', label: '主题' },
  ]
  const view = CurationTabs({
    label: '社区合集',
    value: 'portfolio',
    onChange: v => changes.push(v),
    options,
    idBase: 'co-public-filter',
  })
  const tablist = findTablist(view)
  assert.ok(tablist)

  const blockedCases = [
    makeKeyEvent('ArrowLeft', 1, { altKey: true }),
    makeKeyEvent('ArrowRight', 1, { altKey: true }),
    makeKeyEvent('Home', 1, { ctrlKey: true }),
    makeKeyEvent('End', 1, { ctrlKey: true }),
    makeKeyEvent('ArrowRight', 1, { metaKey: true }),
    makeKeyEvent('ArrowDown', 1, { shiftKey: true }),
    makeKeyEvent('ArrowRight', 1, { nativeEvent: { isComposing: true } }),
    makeKeyEvent('ArrowRight', 1, { keyCode: 229 }),
    makeKeyEvent('ArrowRight', 1, { defaultPrevented: true }),
  ]

  for (const event of blockedCases) {
    tablist.props.onKeyDown(event)
    assert.equal(event.prevented, false, `${event.key} 修饰键/合成态不应 preventDefault`)
  }
  assert.deepEqual(changes, [], '修饰键/合成态/已处理事件不应触发 tab 切换')
  assert.deepEqual(focused, [])
})

test('CurationTabs 裸方向键支持环绕、Home/End 定位正确且焦点与 aria-selected 同步', async () => {
  const { CurationTabs, focused } = await loadCurationTabs()
  const options = [
    { value: 'all', label: '全部' },
    { value: 'open', label: '进行中' },
    { value: 'ended', label: '已结束' },
  ]
  let active = 'all'
  const render = () =>
    CurationTabs({
      label: '挑战筛选',
      value: active,
      onChange: v => { active = v },
      options,
      idBase: 'ch-filter',
    })

  // 首项按 ArrowLeft 环绕到末项
  const e1 = makeKeyEvent('ArrowLeft', 0)
  findTablist(render()).props.onKeyDown(e1)
  assert.equal(e1.prevented, true)
  assert.equal(active, 'ended')

  // 末项按 ArrowRight 环绕回首项
  const e2 = makeKeyEvent('ArrowRight', 2)
  findTablist(render()).props.onKeyDown(e2)
  assert.equal(e2.prevented, true)
  assert.equal(active, 'all')

  // End / Home
  const e3 = makeKeyEvent('End', 0)
  findTablist(render()).props.onKeyDown(e3)
  assert.equal(e3.prevented, true)
  assert.equal(active, 'ended')

  const e4 = makeKeyEvent('Home', 2)
  findTablist(render()).props.onKeyDown(e4)
  assert.equal(e4.prevented, true)
  assert.equal(active, 'all')

  assert.equal(focused.length, 4, '每次裸键切换应同步聚焦选中 tab')
})
