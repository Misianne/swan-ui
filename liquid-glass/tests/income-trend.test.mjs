import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { flowDays, incomeWords, series, yuan } from '../src/site/space/income-model.ts'
import * as trendHelpers from '../src/site/space/income-trend.ts'

const { resolveTouchMode, stepTrendKey, trendIndexAt, trendMetricLabel, trendSnapshot } = trendHelpers

test('坐标换算覆盖首日、末日、右边缘越界与无效宽度', () => {
  const rect = { left: 100, width: 280 }
  assert.equal(trendIndexAt(100, rect, 7), 0)
  assert.equal(trendIndexAt(60, rect, 7), 0)
  assert.equal(trendIndexAt(139.9, rect, 7), 0)
  assert.equal(trendIndexAt(140, rect, 7), 1)
  assert.equal(trendIndexAt(379.9, rect, 7), 6)
  assert.equal(trendIndexAt(380, rect, 7), 6)
  assert.equal(trendIndexAt(450, rect, 7), 6)
  assert.equal(trendIndexAt(100, rect, 90), 0)
  assert.equal(trendIndexAt(380, rect, 90), 89)
  assert.equal(trendIndexAt(120, { left: 0, width: 0 }, 7), null)
  assert.equal(trendIndexAt(120, rect, 0), null)
  assert.equal(trendIndexAt(Number.NaN, rect, 7), null)
})

test('键盘步进保持首日、末日、左右方向与 Escape 语义', () => {
  assert.equal(stepTrendKey('ArrowRight', null, 7), 0)
  assert.equal(stepTrendKey('ArrowUp', null, 7), 0)
  assert.equal(stepTrendKey('ArrowLeft', null, 7), 6)
  assert.equal(stepTrendKey('ArrowDown', null, 7), 6)
  assert.equal(stepTrendKey('Home', null, 30), 0)
  assert.equal(stepTrendKey('End', null, 90), 89)
  assert.equal(stepTrendKey('ArrowRight', 0, 7), 1)
  assert.equal(stepTrendKey('ArrowRight', 6, 7), 6)
  assert.equal(stepTrendKey('ArrowLeft', 0, 7), 0)
  assert.equal(stepTrendKey('ArrowLeft', 4, 7), 3)
  assert.equal(stepTrendKey('Escape', 4, 7), null)
  assert.equal(stepTrendKey('Enter', 4, 7), undefined)
  assert.equal(stepTrendKey('ArrowRight', null, 0), undefined)
})

test('触控手势区分短按、横向查日轻扫与纵向页面滚动', () => {
  const pending = { id: 1, startX: 100, startY: 200, mode: 'pending' }
  assert.equal(resolveTouchMode(pending, 103, 204), 'pending')
  assert.equal(resolveTouchMode(pending, 110, 203), 'scrub')
  assert.equal(resolveTouchMode(pending, 102, 212), 'scroll')
  assert.equal(resolveTouchMode({ ...pending, mode: 'scroll' }, 200, 200), 'scroll')
  assert.equal(resolveTouchMode({ ...pending, mode: 'scrub' }, 100, 400), 'scrub')
})

test('五语汇总恢复文案齐全，且快照在周期汇总、单日、无交易日和全空状态保持一致', () => {
  for (const locale of ['zh', 'en', 'ko', 'ja', 'tr']) {
    const t = incomeWords(locale)
    assert.ok(t.summary && t.summary.trim().length > 0, locale)
    assert.ok(t.select && t.select.trim().length > 0, locale)
  }

  const now = Date.UTC(2026, 11, 17, 12, 0, 0)
  const rows = flowDays([
    { day: '2026-12-11', paid: 1900, income: 1520, refund: 0, payout: 0 },
    { day: '2026-12-17', paid: 2500, income: 2000, refund: 500, payout: 1000 },
  ], 7, now)
  const totals = series.map(key => rows.reduce((sum, row) => sum + row[key], 0))
  const t = incomeWords('zh')

  const periodSnap = trendSnapshot(rows, totals, null, 2500, t, yuan)
  assert.equal(periodSnap.validIndex, null)
  assert.equal(periodSnap.dateLabel, '12/11 – 12/17')
  assert.deepEqual(periodSnap.amounts, [4400, 1380, 1000])
  assert.equal(periodSnap.valueText, '12/11 – 12/17 销售收入 ¥44.00, 支出 ¥13.80, 已提现 ¥10.00')
  assert.equal(periodSnap.liveText, periodSnap.valueText)

  const zeroSnap = trendSnapshot(rows, totals, 2, 2500, t, yuan)
  assert.equal(zeroSnap.dateLabel, '2026-12-13')
  assert.deepEqual(zeroSnap.amounts, [0, 0, 0])
  assert.equal(zeroSnap.valueText, '2026-12-13 销售收入 ¥0.00, 支出 ¥0.00, 已提现 ¥0.00')
  assert.equal(zeroSnap.liveText, zeroSnap.valueText)

  const emptyRows = flowDays([], 7, now)
  const emptySnap = trendSnapshot(emptyRows, [0, 0, 0], 3, 0, t, yuan)
  assert.equal(emptySnap.validIndex, null)
  assert.equal(emptySnap.dateLabel, '12/11 – 12/17')
  assert.equal(emptySnap.liveText, '12/11 – 12/17 ' + t.empty)
})

// Exercise the Trend component handlers directly in a lightweight React harness.
const source = readFileSync(new URL('../src/site/space/income.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'income.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

function mountTrend(days, locale = 'zh') {
  const slots = []
  let cursor = 0
  let elements = []
  let focused = 0
  const seriesNode = {
    focus() { focused++ },
    getBoundingClientRect: () => ({ left: 0, width: 700 }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
  }
  function useState(initial) {
    const index = cursor++
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
    return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
  }
  const now = Date.UTC(2026, 11, 17, 12, 0, 0)
  const context = {
    ...trendHelpers,
    incomeWords,
    series,
    yuan,
    flowDays: (rows, count) => flowDays(rows, count, now),
    ledger: () => [],
    copyFor: () => ({}),
    words: () => ({ week: '近 7 天', month: '近 30 天', all: '全部', reset: '重置', more: '更多', pending: '待审', rejected: '驳回' }),
    Icon: 'icon',
    GlassButton: 'button',
    GlassTabs: 'tabs',
    GlassInput: 'input',
    useState,
    useMemo: fn => fn(),
    useRef: value => useState({ current: value })[0],
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      const el = { type, ...(props || {}), children: flat }
      if (el.ref && el.className === 'earn-series') el.ref.current = seriesNode
      elements.push(el)
      return el
    },
    fragment: 'fragment',
  }
  script.runInNewContext(context)
  const statement = {
    paid: 0, refunded: 0, shareBeforeRefunds: 0, reversed: 0, fees: 0,
    salesCount: 0, days, entries: [], total: 0,
  }
  function render() {
    cursor = 0
    elements = []
    context.Trend({ locale, statement })
  }
  render()
  const byClass = name => elements.find(el => typeof el.className === 'string' && el.className.split(' ').includes(name))
  const allByClass = name => elements.filter(el => typeof el.className === 'string' && el.className.split(' ').includes(name))
  const legendAmounts = () => {
    const dl = byClass('earn-legend')
    return dl.children.map(row => row.children[1].children.join(''))
  }
  const legendLabels = () => {
    const dl = byClass('earn-legend')
    return dl.children.map(row => row.children[0].children.join(''))
  }
  const assertConsistent = () => {
    const cal = byClass('earn-calendar').children.join('')
    const live = byClass('earn-live').children.join('')
    const slider = byClass('earn-series')
    const labels = legendLabels()
    const values = legendAmounts()
    const expected = cal + ' ' + labels.map((l, i) => l + ' ' + values[i]).join(', ')
    if (slider) {
      assert.equal(slider['aria-valuetext'], expected)
      assert.equal(live, expected)
    }
    return { cal, live, slider, values }
  }
  return {
    render,
    byClass,
    allByClass,
    assertConsistent,
    focused: () => focused,
    seriesNode,
  }
}

test('触屏短按后手指离开（含 pointerleave 与后续合成 click）稳定保留选中日，再次轻点或点恢复按钮回到汇总', () => {
  const chart = mountTrend([
    { day: '2026-12-11', paid: 1900, income: 1520, refund: 0, payout: 0 },
    { day: '2026-12-13', paid: 3800, income: 3040, refund: 200, payout: 500 },
    { day: '2026-12-17', paid: 1900, income: 1520, refund: 0, payout: 0 },
  ])
  const initial = chart.assertConsistent()
  assert.equal(initial.cal, '12/11 – 12/17')
  assert.equal(initial.slider['aria-valuenow'], 0)
  assert.equal(chart.byClass('earn-reset'), undefined)

  // Touch tap on day index 2 (2026-12-13, x=250 in 700px wide 7-day plot)
  const slider = chart.byClass('earn-series')
  const target = chart.seriesNode
  slider.onPointerDown({ pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 250, clientY: 60, currentTarget: target })
  slider.onPointerUp({ pointerType: 'touch', pointerId: 1, clientX: 250, clientY: 60, currentTarget: target })
  slider.onPointerLeave({ pointerType: 'touch', pointerId: 1, currentTarget: target })
  chart.render()
  // Trailing synthetic click must not undo the tap
  chart.allByClass('earn-group')[2].onClick()
  chart.render()

  const afterTap = chart.assertConsistent()
  assert.equal(afterTap.cal, '2026-12-13')
  assert.deepEqual(afterTap.values, ['¥38.00', '¥9.60', '¥5.00'])
  assert.equal(afterTap.slider['aria-valuenow'], 3)
  assert.equal(chart.allByClass('earn-group')[2]['data-active'], true)
  assert.ok(chart.byClass('earn-reset'))

  // Tap reset button via keyboard -> restores period summary and returns focus to slider
  chart.byClass('earn-reset').onClick({ detail: 0 })
  chart.render()
  const restored = chart.assertConsistent()
  assert.equal(restored.cal, '12/11 – 12/17')
  assert.equal(restored.slider['aria-valuenow'], 0)
  assert.equal(chart.byClass('earn-reset'), undefined)
  assert.equal(chart.focused(), 1)

  // Tap zero-transaction day (2026-12-12, index 1, x=150), then tap same day again to unpin
  const s2 = chart.byClass('earn-series')
  s2.onPointerDown({ pointerType: 'touch', isPrimary: true, pointerId: 2, clientX: 150, clientY: 60, currentTarget: target })
  s2.onPointerUp({ pointerType: 'touch', pointerId: 2, clientX: 150, clientY: 60, currentTarget: target })
  chart.render()
  const zeroDay = chart.assertConsistent()
  assert.equal(zeroDay.cal, '2026-12-12')
  assert.deepEqual(zeroDay.values, ['¥0.00', '¥0.00', '¥0.00'])

  const s3 = chart.byClass('earn-series')
  s3.onPointerDown({ pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: 150, clientY: 60, currentTarget: target })
  s3.onPointerUp({ pointerType: 'touch', pointerId: 3, clientX: 150, clientY: 60, currentTarget: target })
  chart.render()
  assert.equal(chart.assertConsistent().cal, '12/11 – 12/17')
})

test('横向轻扫查日保留末次选中日，纵向滑动页面不误选日期，切换周期清空旧选中日', () => {
  const chart = mountTrend([
    { day: '2026-12-11', paid: 1000, income: 800, refund: 0, payout: 0 },
    { day: '2026-12-17', paid: 2000, income: 1600, refund: 0, payout: 400 },
  ])
  const target = chart.seriesNode

  // Vertical swipe (dy > dx) must be treated as page scroll and NOT select a day
  let s = chart.byClass('earn-series')
  s.onPointerDown({ pointerType: 'touch', isPrimary: true, pointerId: 10, clientX: 150, clientY: 50, currentTarget: target })
  s.onPointerMove({ pointerType: 'touch', pointerId: 10, clientX: 152, clientY: 90, currentTarget: target })
  s.onPointerCancel({ pointerType: 'touch', pointerId: 10, currentTarget: target })
  chart.render()
  assert.equal(chart.assertConsistent().cal, '12/11 – 12/17')
  assert.equal(chart.byClass('earn-reset'), undefined)

  // A short vertical swipe can end with pointerup and click instead of pointercancel.
  s = chart.byClass('earn-series')
  const touch = { pointerType: 'touch', isPrimary: true, pointerId: 12, clientX: 350, clientY: 50, currentTarget: target }
  s.onPointerDown(touch)
  s.onPointerMove({ ...touch, clientY: 43 })
  s.onPointerUp({ ...touch, clientY: 43 })
  chart.allByClass('earn-group')[3].onClick()
  chart.render()
  assert.equal(chart.assertConsistent().cal, '12/11 – 12/17')
  assert.equal(chart.byClass('earn-reset'), undefined)

  // Horizontal scrub from day 0 to last day (index 6)
  s = chart.byClass('earn-series')
  s.onPointerDown({ pointerType: 'touch', isPrimary: true, pointerId: 11, clientX: 50, clientY: 60, currentTarget: target })
  s.onPointerMove({ pointerType: 'touch', pointerId: 11, clientX: 650, clientY: 62, currentTarget: target })
  s.onPointerUp({ pointerType: 'touch', pointerId: 11, clientX: 650, clientY: 62, currentTarget: target })
  s.onPointerLeave({ pointerType: 'touch', pointerId: 11, currentTarget: target })
  chart.render()
  const scrubbed = chart.assertConsistent()
  assert.equal(scrubbed.cal, '2026-12-17')
  assert.deepEqual(scrubbed.values, ['¥20.00', '¥4.00', '¥4.00'])
  assert.equal(scrubbed.slider['aria-valuenow'], 7)

  // Switch period to 30 days -> must clear stale selected day
  chart.byClass('earn-period').onValueChange('30')
  chart.render()
  const span30 = chart.assertConsistent()
  assert.equal(span30.cal, '11/18 – 12/17')
  assert.equal(span30.slider['aria-valuemax'], 30)
  assert.equal(span30.slider['aria-valuenow'], 0)
  assert.equal(chart.byClass('earn-reset'), undefined)

  // Switch period to 90 days -> keyboard Home selects first day, End selects last day, Escape clears
  chart.byClass('earn-period').onValueChange('90')
  chart.render()
  let prevented = 0
  const press = key => {
    chart.byClass('earn-series').onKeyDown({ key, preventDefault() { prevented++ } })
    chart.render()
  }
  press('Home')
  assert.equal(chart.assertConsistent().slider['aria-valuenow'], 1)
  press('End')
  assert.equal(chart.assertConsistent().slider['aria-valuenow'], 90)
  press('Escape')
  assert.equal(chart.assertConsistent().slider['aria-valuenow'], 0)
  assert.equal(prevented, 3)
})

test('桌面鼠标悬停预览与离开恢复共存，全空状态不渲染滑块与恢复按钮', () => {
  const chart = mountTrend([
    { day: '2026-12-11', paid: 1000, income: 800, refund: 0, payout: 0 },
  ])
  const target = chart.seriesNode
  chart.byClass('earn-series').onPointerMove({ pointerType: 'mouse', clientX: 40, currentTarget: target })
  chart.render()
  assert.equal(chart.assertConsistent().cal, '2026-12-11')
  assert.equal(chart.byClass('earn-reset'), undefined) // Hover only, not pinned

  chart.byClass('earn-series').onPointerLeave({ pointerType: 'mouse', currentTarget: target })
  chart.render()
  assert.equal(chart.assertConsistent().cal, '12/11 – 12/17')

  // All-empty state
  const empty = mountTrend([])
  assert.equal(empty.byClass('earn-series'), undefined)
  assert.equal(empty.byClass('earn-reset'), undefined)
  assert.ok(empty.byClass('earn-zero'))
  assert.equal(empty.byClass('earn-live').children.join(''), '12/11 – 12/17 ' + incomeWords('zh').empty)
})
