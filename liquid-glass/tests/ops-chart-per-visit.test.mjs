import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { buildAnalyticsCsv, resolveAnalyticsScope } from '../src/site/ops/analytics-scope.ts'

const source = readFileSync(new URL('../src/site/ops/chart.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'chart.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(
  code.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  + '\n;globalThis.__opsChart = { Performance, readMetric, plotValueText, defaultPlotIndex, emptyPlotMessage };',
)

function textOf(node, { mode = 'all' } = {}) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(child => textOf(child, { mode })).join('')
  if (mode === 'visible') {
    if (node.className === 'sr-only') return ''
    if (node.type === 'GlassCounter') {
      return new Intl.NumberFormat(node.locales, node.format).format(node.value)
    }
  }
  if (mode === 'spoken') {
    if (node['aria-hidden'] === true || node['aria-hidden'] === 'true') return ''
    if (node.type === 'GlassCounter') {
      return new Intl.NumberFormat(node.locales, node.format).format(node.value)
    }
  }
  return textOf(node.children, { mode })
}

function makeSeries(count, startDate, overrides = {}) {
  const [year, month, day] = startDate.split('-').map(Number)
  const base = Date.UTC(year, month - 1, day)
  return Array.from({ length: count }, (_, idx) => {
    const d = new Date(base + idx * 86400000)
    const iso = d.toISOString().slice(0, 10)
    const patch = overrides[idx] || {}
    return {
      day: iso,
      views: patch.views ?? 0,
      starts: patch.starts ?? 0,
      mobile: patch.mobile ?? 0,
    }
  })
}

function makeScope(count, startDate, overrides = {}, prior = null) {
  const series = makeSeries(count, startDate, overrides)
  const totals = series.reduce(
    (acc, item) => ({
      views: acc.views + item.views,
      starts: acc.starts + item.starts,
      mobile: acc.mobile + item.mobile,
    }),
    { views: 0, starts: 0, mobile: 0 },
  )
  return { ...totals, series, prior }
}

function mountPerformance(initialScope, initialDrill = false) {
  let scope = initialScope
  let drill = initialDrill
  const states = new Map()
  let activeOwner = 'root'
  let cursor = 0
  let rootTree = null
  let rafQueue = []
  let rafId = 0

  function hookSlot() {
    const list = states.get(activeOwner) || []
    if (!states.has(activeOwner)) states.set(activeOwner, list)
    return { list, index: cursor++ }
  }

  function useState(initial) {
    const { list, index } = hookSlot()
    if (!(index in list)) list[index] = typeof initial === 'function' ? initial() : initial
    const owner = activeOwner
    return [list[index], next => {
      const target = states.get(owner)
      target[index] = typeof next === 'function' ? next(target[index]) : next
    }]
  }

  function useRef(initial) {
    return useState({ current: initial })[0]
  }

  function expand(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.flat(Infinity).map(expand).filter(v => v !== null)
    if (typeof node.type === 'function') {
      const prevOwner = activeOwner
      const prevCursor = cursor
      const fnName = node.type.name || 'anon'
      activeOwner = `${prevOwner}/${fnName}`
      cursor = 0
      const rendered = node.type(node)
      const expanded = expand(rendered)
      activeOwner = prevOwner
      cursor = prevCursor
      return expanded
    }
    return {
      ...node,
      children: (node.children || []).flat(Infinity).map(expand).filter(v => v !== null),
    }
  }

  const context = {
    memo: fn => fn,
    useState,
    useMemo: fn => fn(),
    useRef,
    useEffect: () => {},
    useId: () => ':ops:',
    HugeiconsIcon: 'HugeiconsIcon',
    ChartLineData01Icon: 'ChartLineData01Icon',
    ViewIcon: 'ViewIcon',
    Layers01Icon: 'Layers01Icon',
    ChartBarLineIcon: 'ChartBarLineIcon',
    GlassCounter: 'GlassCounter',
    GlassTabs: 'GlassTabs',
    requestAnimationFrame: fn => {
      const id = ++rafId
      rafQueue.push({ id, fn })
      return id
    },
    cancelAnimationFrame: id => {
      rafQueue = rafQueue.filter(item => item.id !== id)
    },
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      return { type, ...(props || {}), children: flat }
    },
    fragment: 'fragment',
  }

  script.runInNewContext(context)

  function walk(node, predicate, out = []) {
    if (!node || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      for (const child of node) walk(child, predicate, out)
      return out
    }
    if (predicate(node)) out.push(node)
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, predicate, out)
    }
    return out
  }

  function render(nextScope = scope, nextDrill = drill) {
    scope = nextScope
    drill = nextDrill
    activeOwner = 'root'
    cursor = 0
    rootTree = expand(context.element(context.__opsChart.Performance, { scope, drill }))
    return rootTree
  }

  render()

  const byClass = name => walk(rootTree, el => typeof el.className === 'string' && el.className.split(' ').includes(name))[0]
  const allByClass = name => walk(rootTree, el => typeof el.className === 'string' && el.className.split(' ').includes(name))
  const scoreButtons = () => byClass('op-scores').children
  const metricButton = index => scoreButtons()[index]
  const cardReading = index => {
    const btn = metricButton(index)
    const strong = walk(btn, el => el.type === 'strong')[0]
    const delta = walk(btn, el => el.className === 'op-delta')[0]
    return {
      title: textOf(btn.children[0], { mode: 'visible' }),
      visible: textOf(strong, { mode: 'visible' }),
      spoken: textOf(strong, { mode: 'spoken' }),
      hasDelta: Boolean(delta),
    }
  }
  const tooltipRows = () => {
    const pop = byClass('op-pop')
    if (!pop) return null
    const date = textOf(pop.children[0], { mode: 'visible' })
    const rows = pop.children.slice(1).map(row => {
      const valueNode = walk(row, el => el.type === 'b')[0]
      return {
        visible: textOf(valueNode, { mode: 'visible' }),
        spoken: textOf(valueNode, { mode: 'spoken' }),
        label: textOf(row, { mode: 'visible' }),
      }
    })
    return { date, rows }
  }
  const probeHasDot = () => {
    const probe = byClass('op-probe')
    if (!probe) return false
    return probe.children.some(child => child && child.type === 'i')
  }
  const press = key => {
    let prevented = false
    byClass('ops-plot').onKeyDown({ key, preventDefault() { prevented = true } })
    render()
    return prevented
  }
  const flushRaf = () => {
    const queue = rafQueue
    rafQueue = []
    for (const item of queue) item.fn()
    render()
  }

  return {
    helpers: context.__opsChart,
    render,
    byClass,
    allByClass,
    walk: predicate => walk(rootTree, predicate),
    metricButton,
    cardReading,
    tooltipRows,
    probeHasDot,
    press,
    flushRaf,
    selectMetric(index) {
      metricButton(index).onClick()
      render()
    },
    setPlotType(value) {
      byClass('op-plot-types').onValueChange(value)
      render()
    },
  }
}

test('readMetric 精确区分无样本、有浏览无起点、真实 0 与正常非零四种合成情况', () => {
  const { helpers } = mountPerformance(makeScope(7, '2026-12-01'))
  const { readMetric, plotValueText } = helpers

  // 1. 无样本（views=0, starts=0）
  const empty = { ...readMetric({ views: 0, starts: 0, mobile: 0 }, 'depth', false) }
  assert.deepEqual(empty, { status: 'empty', value: null, display: '—', spoken: '暂无样本' })
  assert.equal(plotValueText('2026-12-07', '次均浏览页数', empty), '12/07 次均浏览页数 暂无样本')
  assert.doesNotMatch(empty.display, /0/)
  assert.doesNotMatch(empty.spoken, /0/)

  // 2. 有浏览无起点（views>0, starts=0）
  const noStarts = { ...readMetric({ views: 9, starts: 0, mobile: 2 }, 'depth', false) }
  assert.deepEqual(noStarts, { status: 'no-starts', value: null, display: '—', spoken: '暂无访问起点' })
  assert.equal(plotValueText('2026-12-07', '次均浏览页数', noStarts), '12/07 次均浏览页数 暂无访问起点')
  assert.doesNotMatch(noStarts.display, /0/)
  assert.doesNotMatch(noStarts.spoken, /0/)

  // 3. 真实 0（views=0, starts>0；及计数型指标值为 0）
  const trueZero = { ...readMetric({ views: 0, starts: 3, mobile: 0 }, 'depth', false) }
  assert.deepEqual(trueZero, { status: 'zero', value: 0, display: '0.00', spoken: '0.00' })
  assert.equal(plotValueText('2026-12-07', '次均浏览页数', trueZero), '12/07 次均浏览页数 0.00')

  const viewsZero = { ...readMetric({ views: 0, starts: 0, mobile: 0 }, 'views', false) }
  assert.deepEqual(viewsZero, { status: 'zero', value: 0, display: '0', spoken: '0' })

  const drillMobileZero = { ...readMetric({ views: 5, starts: 0, mobile: 0 }, 'depth', true) }
  assert.deepEqual(drillMobileZero, { status: 'zero', value: 0, display: '0', spoken: '0' })

  // 4. 正常非零（views>0, starts>0）
  const normal = { ...readMetric({ views: 5, starts: 2, mobile: 1 }, 'depth', false) }
  assert.deepEqual(normal, { status: 'value', value: 2.5, display: '2.50', spoken: '2.50' })
  assert.equal(plotValueText('2026-12-07', '次均浏览页数', normal), '12/07 次均浏览页数 2.50')
})

test('四种合成情况在摘要卡片、图表浮层、上期对比与键盘读屏文案中完全一致，且有浏览无起点绝不报 0', () => {
  // 场景 A：整段无样本
  const emptyChart = mountPerformance(makeScope(7, '2026-12-01'))
  emptyChart.selectMetric(2)
  assert.deepEqual(emptyChart.cardReading(2), {
    title: '次均浏览页数',
    visible: '—',
    spoken: '暂无样本',
    hasDelta: false,
  })
  assert.equal(textOf(emptyChart.byClass('op-empty'), { mode: 'visible' }), '当前周期暂无记录')
  assert.equal(emptyChart.byClass('ops-plot')['aria-valuetext'], '12/01 次均浏览页数 暂无样本')
  emptyChart.press('End')
  assert.equal(emptyChart.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 暂无样本')
  assert.equal(emptyChart.probeHasDot(), false)
  assert.equal(emptyChart.tooltipRows().rows[0].visible, '—')
  assert.equal(emptyChart.tooltipRows().rows[0].spoken, '暂无样本')

  // 场景 B：整段有浏览无起点（末日有浏览量但无访问起点，上期末日也无访问起点）
  const priorNoStarts = makeScope(7, '2026-11-24', { 6: { views: 4, starts: 0, mobile: 1 } })
  const noStartsChart = mountPerformance(
    makeScope(7, '2026-12-01', { 6: { views: 7, starts: 0, mobile: 2 } }, priorNoStarts),
  )
  noStartsChart.selectMetric(2)
  assert.deepEqual(noStartsChart.cardReading(2), {
    title: '次均浏览页数',
    visible: '—',
    spoken: '暂无访问起点',
    hasDelta: false,
  })
  assert.equal(textOf(noStartsChart.byClass('op-empty'), { mode: 'visible' }), '当前周期没有访问起点')
  assert.equal(noStartsChart.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 暂无访问起点')
  noStartsChart.press('End')
  assert.equal(noStartsChart.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 暂无访问起点')
  assert.equal(noStartsChart.probeHasDot(), false)
  const popB = noStartsChart.tooltipRows()
  assert.equal(popB.date, '2026-12-07')
  assert.equal(popB.rows[0].visible, '—')
  assert.equal(popB.rows[0].spoken, '暂无访问起点')
  assert.equal(popB.rows[1].visible, '—')
  assert.equal(popB.rows[1].spoken, '暂无访问起点')
  assert.doesNotMatch(popB.rows[0].visible, /0/)
  assert.doesNotMatch(popB.rows[0].spoken, /0/)

  // 场景 C：整段真实 0（有访问起点 starts>0，views=0）
  const priorNormal = makeScope(7, '2026-11-24', { 6: { views: 6, starts: 3, mobile: 1 } })
  const trueZeroChart = mountPerformance(
    makeScope(7, '2026-12-01', { 6: { views: 0, starts: 2, mobile: 0 } }, priorNormal),
  )
  trueZeroChart.selectMetric(2)
  assert.deepEqual(trueZeroChart.cardReading(2), {
    title: '次均浏览页数',
    visible: '0.00',
    spoken: '0.00',
    hasDelta: true,
  })
  assert.equal(trueZeroChart.byClass('op-empty'), undefined)
  assert.equal(trueZeroChart.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 0.00')
  trueZeroChart.press('End')
  assert.equal(trueZeroChart.probeHasDot(), true)
  const popC = trueZeroChart.tooltipRows()
  assert.equal(popC.rows[0].visible, '0.00')
  assert.equal(popC.rows[0].spoken, '0.00')
  assert.equal(popC.rows[1].visible, '2.00')
  assert.equal(popC.rows[1].spoken, '2.00')

  // 场景 D：混合周期（单周期内同时包含 4 种合成日：0 无样本、1 真实 0、2 正常非零、6 有浏览无起点）
  const mixedPrior = makeScope(7, '2026-11-24', {
    0: { views: 0, starts: 0, mobile: 0 },
    1: { views: 0, starts: 2, mobile: 0 },
    2: { views: 8, starts: 4, mobile: 2 },
    6: { views: 5, starts: 0, mobile: 1 },
  })
  const mixedScope = makeScope(7, '2026-12-01', {
    0: { views: 0, starts: 0, mobile: 0 },
    1: { views: 0, starts: 2, mobile: 0 },
    2: { views: 10, starts: 4, mobile: 3 },
    6: { views: 6, starts: 0, mobile: 1 },
  }, mixedPrior)
  const mixed = mountPerformance(mixedScope)
  mixed.selectMetric(2)
  // 摘要：(10+6)/(2+4) = 16/6 = 2.67
  assert.deepEqual(mixed.cardReading(2), {
    title: '次均浏览页数',
    visible: '2.67',
    spoken: '2.67',
    hasDelta: true,
  })
  assert.equal(mixed.byClass('op-empty'), undefined)

  // 按 End 落在末日（有浏览无起点）：浮层与读屏绝不能报 0
  assert.equal(mixed.press('End'), true)
  assert.equal(mixed.byClass('ops-plot')['aria-valuenow'], 7)
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 暂无访问起点')
  assert.equal(mixed.probeHasDot(), false)
  assert.equal(mixed.tooltipRows().rows[0].visible, '—')
  assert.equal(mixed.tooltipRows().rows[0].spoken, '暂无访问起点')
  assert.equal(mixed.tooltipRows().rows[1].visible, '—')
  assert.equal(mixed.tooltipRows().rows[1].spoken, '暂无访问起点')

  // 按 Home 落在首日（无样本）
  assert.equal(mixed.press('Home'), true)
  assert.equal(mixed.byClass('ops-plot')['aria-valuenow'], 1)
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/01 次均浏览页数 暂无样本')
  assert.equal(mixed.probeHasDot(), false)
  assert.equal(mixed.tooltipRows().rows[0].visible, '—')
  assert.equal(mixed.tooltipRows().rows[0].spoken, '暂无样本')

  // ArrowRight 到第 2 天（真实 0）
  assert.equal(mixed.press('ArrowRight'), true)
  assert.equal(mixed.byClass('ops-plot')['aria-valuenow'], 2)
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/02 次均浏览页数 0.00')
  assert.equal(mixed.probeHasDot(), true)
  assert.equal(mixed.tooltipRows().rows[0].visible, '0.00')
  assert.equal(mixed.tooltipRows().rows[0].spoken, '0.00')

  // ArrowRight 到第 3 天（正常非零 2.50）
  assert.equal(mixed.press('ArrowRight'), true)
  assert.equal(mixed.byClass('ops-plot')['aria-valuenow'], 3)
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/03 次均浏览页数 2.50')
  assert.equal(mixed.probeHasDot(), true)
  assert.equal(mixed.tooltipRows().rows[0].visible, '2.50')
  assert.equal(mixed.tooltipRows().rows[0].spoken, '2.50')

  // ArrowLeft 返回第 2 天（真实 0）
  assert.equal(mixed.press('ArrowLeft'), true)
  assert.equal(mixed.byClass('ops-plot')['aria-valuenow'], 2)
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/02 次均浏览页数 0.00')

  // 柱状图模式下缺失日不画柱形，真实 0 / 正常非零正常保留浮层与读屏
  mixed.setPlotType('bars')
  mixed.press('End')
  assert.equal(mixed.byClass('ops-plot')['aria-valuetext'], '12/07 次均浏览页数 暂无访问起点')
  const lastBarGroup = mixed.walk(el => el.type === 'g' && el.id === 'opsbar6')[0]
  assert.equal(lastBarGroup.children.length, 0)
  const normalBarGroup = mixed.walk(el => el.type === 'g' && el.id === 'opsbar2')[0]
  assert.equal(normalBarGroup.children.length, 2)

  // Escape 关闭浮层并清除键盘选中态
  mixed.press('Escape')
  assert.equal(mixed.byClass('op-pop'), undefined)
})

test('7 / 30 / 90 天切换清除旧焦点与旧读数，并完整保留悬停、聚焦、方向键与 Escape 交互', () => {
  const scope7 = makeScope(7, '2026-12-11', { 6: { views: 8, starts: 0, mobile: 2 } })
  const scope30 = makeScope(30, '2026-11-18', { 29: { views: 15, starts: 5, mobile: 4 } })
  const scope90 = makeScope(90, '2026-09-19', {
    0: { views: 0, starts: 2, mobile: 0 },
    89: { views: 11, starts: 0, mobile: 3 },
  })

  const chart = mountPerformance(scope7)
  chart.selectMetric(2)

  // 7 天聚焦与鼠标悬停到末日（有浏览无起点）
  chart.byClass('ops-plot').onFocus()
  chart.render()
  assert.equal(chart.byClass('ops-plot')['aria-valuemax'], 7)
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 7)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '12/17 次均浏览页数 暂无访问起点')
  assert.equal(chart.tooltipRows().rows[0].visible, '—')

  // 切到 30 天：旧浮层与旧索引立刻清除，读数切到 30 天峰值日（3.00）
  chart.render(scope30)
  assert.equal(chart.byClass('op-pop'), undefined)
  assert.equal(chart.byClass('ops-plot')['aria-valuemax'], 30)
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 30)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '12/17 次均浏览页数 3.00')

  // 在 30 天内悬停第 15 天（无样本）
  const plot30 = chart.byClass('ops-plot')
  plot30.onPointerMove({
    pointerType: 'mouse',
    clientX: 350,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 700 }) },
  })
  chart.flushRaf()
  assert.ok(chart.byClass('op-pop'))
  assert.equal(chart.tooltipRows().rows[0].visible, '—')
  assert.equal(chart.tooltipRows().rows[0].spoken, '暂无样本')

  // 切到 90 天：不残留 30 天的浮层与索引
  chart.render(scope90)
  assert.equal(chart.byClass('op-pop'), undefined)
  assert.equal(chart.byClass('ops-plot')['aria-valuemax'], 90)
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 1)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '09/19 次均浏览页数 0.00')

  // 90 天按 End 查看第 90 天（有浏览无起点），再按 Home 查看第 1 天（真实 0），Escape 关闭
  chart.press('End')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 90)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '12/17 次均浏览页数 暂无访问起点')
  assert.equal(chart.tooltipRows().rows[0].visible, '—')
  chart.press('Home')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 1)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '09/19 次均浏览页数 0.00')
  assert.equal(chart.tooltipRows().rows[0].visible, '0.00')
  chart.press('Escape')
  assert.equal(chart.byClass('op-pop'), undefined)

  // 切回 7 天：干净恢复 7 天状态
  chart.render(scope7)
  assert.equal(chart.byClass('op-pop'), undefined)
  assert.equal(chart.byClass('ops-plot')['aria-valuemax'], 7)
  assert.equal(chart.byClass('ops-plot')['aria-valuetext'], '12/17 次均浏览页数 暂无访问起点')

  // ArrowUp / ArrowDown、首尾边界钳制、鼠标移出清除与失焦清除
  chart.press('Home')
  chart.press('ArrowLeft')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 1)
  chart.press('ArrowUp')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 2)
  chart.press('ArrowDown')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 1)
  chart.press('End')
  chart.press('ArrowRight')
  assert.equal(chart.byClass('ops-plot')['aria-valuenow'], 7)
  chart.byClass('ops-plot').onPointerLeave({ pointerType: 'touch' })
  chart.render()
  assert.ok(chart.byClass('op-pop'))
  chart.byClass('ops-plot').onPointerLeave({ pointerType: 'mouse' })
  chart.render()
  assert.equal(chart.byClass('op-pop'), undefined)
  chart.press('End')
  chart.byClass('ops-plot').onBlur()
  chart.render()
  assert.equal(chart.byClass('op-pop'), undefined)

  // 单页下钻（drill=true）时第 3 项为“移动端浏览量”，starts=0 时 mobile=0 仍按真实 0 显示
  const drillChart = mountPerformance(makeScope(7, '2026-12-11', { 6: { views: 5, starts: 0, mobile: 0 } }), true)
  drillChart.selectMetric(2)
  assert.deepEqual(drillChart.cardReading(2), {
    title: '移动端浏览量',
    visible: '0',
    spoken: '0',
    hasDelta: false,
  })
  drillChart.press('End')
  assert.equal(drillChart.byClass('ops-plot')['aria-valuetext'], '12/17 移动端浏览量 0')
  assert.equal(drillChart.tooltipRows().rows[0].visible, '0')
  assert.equal(drillChart.tooltipRows().rows[0].spoken, '0')
})

test('有浏览无起点不改变原始统计汇总与 CSV 导出字段和数值', () => {
  const scope7 = makeScope(7, '2026-12-11', {
    5: { views: 4, starts: 2, mobile: 1 },
    6: { views: 6, starts: 0, mobile: 2 },
  })
  const stats = { ...scope7, top: [] }
  const resolved = resolveAnalyticsScope(stats, undefined, '7', {})
  assert.equal(resolved.canExport, true)
  assert.equal(resolved.scope.views, 10)
  assert.equal(resolved.scope.starts, 2)
  assert.equal(resolved.scope.mobile, 3)

  const csv = buildAnalyticsCsv(resolved.scope, resolved.label)
  assert.equal(csv.filename, '天鹅UI-全站-2026-12-11.csv')
  const lines = csv.content.split('\r\n')
  assert.equal(lines[0], '\uFEFF日期,浏览量,访问起点,宽屏端浏览量,移动端浏览量')
  assert.equal(lines[6], '2026-12-16,4,2,3,1')
  assert.equal(lines[7], '2026-12-17,6,0,4,2')
})
