import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { asyncGlass } from '../scripts/async-glass.ts'

const source = readFileSync(new URL('../src/site/controls/first-glass.ts', import.meta.url), 'utf8')
function runtime(pathname = '/components', file = false, frame = false, idle = true) {
  let id = 0
  const next = new Map()
  const schedule = callback => { next.set(++id, callback); return id }
  const cancel = key => next.delete(key)
  const env = {
    location: { pathname, protocol: file ? 'file:' : 'https:' },
    requestAnimationFrame: schedule, cancelAnimationFrame: cancel, clearTimeout: cancel,
    window: {
      frameElement: frame ? {} : null, setTimeout: schedule,
      requestIdleCallback: idle ? schedule : undefined, cancelIdleCallback: cancel,
    },
  }
  runInNewContext(stripTypeScriptTypes(source).replace(/^export /gm, '') +
    '\nglobalThis.get=catalogGlass', env)
  return { get: env.get, location: env.location, next, step() {
    for (const [key, callback] of [...next]) {
      next.delete(key)
      callback()
    }
  } }
}

test('冷开目录按原时机处理交互，仅合并延迟绘制，保留卸载与重新打开行为', () => {
  for (const route of ['/components', '/components/', '/zh/components', '/en/components', '/ja/components', '/ko/components', '/tr/components/']) {
    const { get, next, step } = runtime(route)
    const log = []
    const engine = {
      add: v => log.push(v), remove: v => log.push('-'+v),
      wake: () => log.push('wake'), light: v => log.push('light '+v),
      lit: () => true, resolveColor: value => value,
    }
    let active
    const init = () => {
      if (!active) log.push('gpu')
      return active ??= engine
    }
    const a = get(init)
    const b = get(init)
    a.add('a')
    b.add('b')
    a.wake()
    assert.equal(a.lit('a'),false)
    assert.equal(next.size, 1)
    step()
    b.remove('b')
    step()
    step()
    assert.deepEqual(log, [])
    step()
    assert.deepEqual(log, ['gpu', 'a'])
    a.light('a')
    a.wake()
    assert.equal(a.lit('a'),true)
    assert.equal(a.resolveColor('black'),'black')
    a.remove('a')
    assert.equal(get(init),engine)
    assert.deepEqual(log, ['gpu', 'a', 'light a', 'wake', '-a'])
    assert.equal(next.size, 0)
  }
})

test('卸载会取消尚未执行的回调，没有空闲 API 时仍能执行一次', () => {
  for (const idle of [true, false]) {
    for (const at of idle ? [0, 1, 2, 3] : [0, 1, 2]) {
      const { get, next, step } = runtime('/components', false, false, idle)
      const view = {}
      let calls = 0
      const engine = get(() => ({add: () => calls++}))
      engine.add(view)
      for (let i = 0; i < at; i++) step()
      engine.remove(view)
      assert.equal(next.size, 0)
      engine.add({})
      step(); step(); step(); step()
      assert.equal(calls, 1)
    }
  }
})

test('冷目录切到详情时同时接手持久页头，返回目录后不再延迟', () => {
  const { get, location, next, step } = runtime()
  const log = []
  const engine = { add: v=>log.push(v), remove: v=>log.push('-'+v) }
  const init = () => engine
  const header = get(init)
  header.add('header')
  step()
  assert.deepEqual(log, [])
  location.pathname = '/components/button'
  get(init).add('detail')
  assert.equal(next.size, 0)
  location.pathname = '/components'
  header.remove('header')
  assert.equal(get(init), engine)
  assert.deepEqual(log, ['header','detail','-header'])
})

test('详情、其他页面、文件预览和子窗口保持正常挂载', () => {
  for (const args of [['/components/switch'], ['/'], ['/docs/components'], ['/admin'], ['/components', true], ['/components', false, true]]) {
    const { get, location, next } = runtime(...args)
    const engine = {}
    assert.equal(get(() => engine),engine)
    location.pathname = '/components'
    assert.equal(get(() => engine),engine)
    assert.equal(next.size, 0)
  }
})

test('无 WebGL 时释放已注册的视图，关闭中的弹层不再收到更新', () => {
  const { get, step } = runtime()
  const drawing = get(() => null)
  const log = []
  const closed = {lost: () => assert.fail('closed')}
  drawing.add(closed)
  drawing.add({lost: () => log.push('lost')})
  drawing.remove(closed)
  step(); step(); step(); step()
  drawing.wake()
  assert.deepEqual(log, ['lost'])
  assert.equal(get(() => null),null)
})

test('首次绘制后尊重上游着色器失败与上下文重建，不能复用失效的引擎', () => {
  const { get, step, next } = runtime()
  let current = { add() {} }
  const upstream = () => current
  get(upstream).add({})
  step(); step(); step(); step()
  assert.equal(get(upstream), current)
  current = null
  assert.equal(get(upstream), null)
  current = { add() {} }
  assert.equal(get(upstream), current)
  assert.equal(next.size, 0)
})

test('仅处理已核对的上游绘制副作用，原始 TSX、SSR 与新版本均不改写', () => {
  for (const file of ['glass-layer.tsx', 'glass-lens.tsx', 'glass-popup.tsx']) {
    const path = '/src/components/liquid-glass/' + file
    const raw = readFileSync(new URL('..'+path,import.meta.url),'utf8')
    const logs = []
    const transform = (name, id, contents) => asyncGlass().transform.call({
      environment:{ name }, warn: note => logs.push(note),
    }, contents, id)
    const code = transform('client', path, raw).code
    assert.equal((code.match(/catalogGlass\(getGlassEngine\)/g) || []).length, file === 'glass-popup.tsx' ? 2 : 1)
    assert.deepEqual(code.match(/^  useEffect.*$/gm), raw.replace(/\r\n/g,'\n').match(/^  useEffect.*$/gm))
    if (file === 'glass-popup.tsx') {
      assert.ok(code.includes("now && !wasOpen && content?.hasAttribute('data-glass-off')"))
      assert.ok(code.includes("if (pendingPaint) delete el.dataset.glassOff"))
    }
    assert.equal(transform('client', path.replaceAll('/', '\\'), raw.replace(/\r?\n/g,'\r\n')).code, code)
    assert.equal(transform('ssr',path,raw),undefined)
    assert.equal(transform('client',path+'?raw',raw),undefined)
    assert.equal(transform('client',path,raw+'\n// changed'),undefined)
    assert.equal(logs.length,1)
  }
})
