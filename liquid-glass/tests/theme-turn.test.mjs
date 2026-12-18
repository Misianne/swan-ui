import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { BAR } from '../src/site/head-script.ts'
import { LOCALES, THEME_KEY } from '../src/site/i18n.ts'

// Exercise the site's real switch and inspect the options handed to the kit.
const source = readFileSync(new URL('../src/site/theme.ts', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'theme.ts')
const script = code.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  .replace(/import\(["']@\/components\/liquid-glass\/glass-sweep["']\)/, 'loadSweep()')
const flush = () => new Promise(resolve => setImmediate(resolve))

function fixture(path, mode) {
  const turns = [], themes = [], store = new Map()
  const control = { isConnected:true, getBoundingClientRect:() => ({ left:10, right:42, top:5, bottom:37 }) }
  const root = {
    style:{}, hasAttribute:key => key === 'data-sweep',
    setAttribute(key, value) { if (key === 'data-theme') themes.push(value) },
  }
  let imports = 0, click
  function loadSweep() {
    imports++
    if (mode === 'offline') return Promise.reject(new Error('offline'))
    return Promise.resolve({
      sweepFrom(button, from) {
        assert.equal(button, control)
        assert.equal(from, 'center')
        return { at:{ x:26, y:21 }, above:4, span:333, keep:control }
      },
      sweepPage(options) { turns.push(options); return mode !== 'no-webgl' },
    })
  }
  const location = new URL(path, 'https://example.invalid')
  const env = {
    AbortController, BAR, LOCALES, THEME_KEY, location, loadSweep,
    document:{
      documentElement:root, querySelectorAll:() => [], hidden:mode === 'hidden',
      startViewTransition:mode === 'no-transition' ? undefined : () => {},
      addEventListener(type, listener, { signal }) {
        assert.equal(type, 'click')
        click = listener
        signal.addEventListener('abort', () => { click = undefined })
      },
    },
    window:{ matchMedia:() => ({ matches:mode === 'reduced' }) },
    ResizeObserver:class { observe() {} },
    localStorage:{ setItem:(key, value) => store.set(key, value) },
  }
  const { turnTheme, setTheme, warmTheme } = runInNewContext(script + '\n({ turnTheme, setTheme, warmTheme })', env)
  return {
    control, turns, themes, store, location, warmTheme, setTheme,
    press:(theme = 'dark') => turnTheme(theme, control),
    frozenClick:x => click?.({ target:root, clientX:x, clientY:21 }),
    imports:() => imports,
  }
}

test('五语首页使用完整光带和开关中心，交接前不改主题，两个方向使用对应调色板', async () => {
  for (const path of ['/', '/?lang=zh#editors', 'file:///preview.html#/ja?view=home#editors',
    ...LOCALES.flatMap(locale => ['/' + locale, '/' + locale + '/'])]) {
    const h = fixture(path)
    for (const theme of ['dark', 'light']) {
      const previous = h.themes.length
      h.press(theme)
      await flush()
      const turn = h.turns.at(-1)
      assert.equal(h.themes.length, previous)
      assert.deepEqual(turn.at, { x:26, y:21 })
      assert.equal(turn.above, 4)
      assert.equal(turn.from, 'top')
      assert.equal(turn.colors, null)
      assert.ok(!('span' in turn) && !('keep' in turn))
      const { palette, ...tune } = turn.tune
      assert.deepEqual(tune, {
        look:'band', gather:620, hold:1, strike:1, snap:440, release:220, run:2700,
        tight:28, curve:0.12, alpha:1.1, brightness:1.15, dim:1.15, swell:0.15, tones:0, soft:1.2, dusk:0.09,
      }, path)
      assert.deepEqual([...palette.a], theme === 'dark' ? [0.6845, 0.4668, 0.5485] : [0.2145, 0.5587, 0.8347])
      turn.change()
      assert.equal(h.store.get(THEME_KEY), theme)
    }
  }
})

test('文档、组件、工作台和运营页保留局部快速切换，导入中已导航时取当前页面', async () => {
  for (const path of ['/docs', '/tr/docs/', '/components', '/admin', '/dashboard?lang=en', '/unknown', 'file:///preview.html#/en/components']) {
    const h = fixture('/')
    h.press()
    h.location.href = new URL(path, h.location).href
    await flush()
    const { span, tune } = h.turns[0]
    assert.equal(span, 210)
    assert.deepEqual([tune.gather, tune.hold, tune.strike, tune.snap, tune.release, tune.run, tune.ramp, tune.rippleRun],
      [64, 0.35, 0.35, 56, 155, 500, 65, 320], path)
  }
})

test('减动、不可见或无视图过渡时同步切换，加载失败及无 WebGL 时也释放下一次切换', async () => {
  for (const mode of ['reduced', 'hidden', 'no-transition', 'offline', 'no-webgl']) {
    const h = fixture('/', mode)
    h.warmTheme()
    h.press()
    if (['reduced', 'hidden', 'no-transition'].includes(mode)) {
      assert.equal(h.imports(), 0)
      assert.equal(h.store.get(THEME_KEY), 'dark')
    }
    await flush()
    h.press('light')
    await flush()
    assert.deepEqual(h.themes, ['dark', 'light'], mode)
  }
})

test('异步导入、聚拢和交接期均保留连点，只计入原按钮的点击，迟到的回调不覆盖显式切换', async () => {
  const h = fixture('/')
  h.press()
  h.press()
  await flush()
  h.press()
  h.frozenClick(26)
  h.frozenClick(100)
  assert.equal(h.imports(), 1)
  assert.deepEqual(h.themes, [])
  h.turns[0].change()
  assert.deepEqual(h.themes, ['dark', 'light', 'dark', 'light'])
  h.press()
  await flush()
  h.setTheme('light')
  h.turns[1].change()
  assert.equal(h.store.get(THEME_KEY), 'light')
})
