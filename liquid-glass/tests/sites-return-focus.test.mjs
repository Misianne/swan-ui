import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  armSiteReturn,
  canRestoreSiteFocus,
  clearSiteReturn,
  disarmSiteReturn,
  isSiteReturnArmed,
  peekSiteReturn,
  rememberSiteReturn,
  resolveSiteReturnTarget,
} from '../src/site/collection/site-focus.ts'

function mkNode(label, top, bottom) {
  const focusCalls = []
  const scrollCalls = []
  return {
    label,
    focusCalls,
    scrollCalls,
    getBoundingClientRect: () => ({ top, bottom, height: bottom - top }),
    focus: opts => focusCalls.push(opts),
    scrollIntoView: opts => scrollCalls.push(opts),
  }
}

test('键盘首次返回后，前进到同一详情再后退仍保留历史条目关联并可再次恢复焦点', () => {
  clearSiteReturn('hist-k')
  rememberSiteReturn({
    id: 'site-arc',
    filterBaseKey: '|allSources|allSites|allTopics|all|',
    neighborIds: ['site-next', 'site-prev'],
    historyKey: 'hist-k',
    keyboard: true,
  })

  // 1. 首次返回：armed=true，消费一次性恢复标记但保留 hist-k 关联
  assert.equal(isSiteReturnArmed(), true)
  assert.equal(peekSiteReturn('hist-k')?.id, 'site-arc')
  disarmSiteReturn()
  assert.equal(isSiteReturnArmed(), false)
  assert.equal(peekSiteReturn('hist-k')?.id, 'site-arc', '历史条目与键盘入口的关联应保留')

  // 2. 浏览器前进到同一详情再后退：MotionSites 重新 arm，仍能按 hist-k 恢复原卡
  armSiteReturn()
  assert.equal(isSiteReturnArmed(), true)
  assert.equal(peekSiteReturn('hist-k')?.id, 'site-arc')

  // 3. 若之后改为纯鼠标点击：清除该历史条目关联，不再强行聚焦
  rememberSiteReturn({ id: 'site-arc', historyKey: 'hist-k', keyboard: false })
  assert.equal(peekSiteReturn('hist-k'), null)
  assert.equal(isSiteReturnArmed(), false)
})

test('正常返回保留滚动偏移；60->8 或 60->0 回退节点在屏外时按优先级选可见节点或滚动到最近可见位置', () => {
  const card16 = mkNode('card-16', 240, 480)
  const offscreenCard1 = mkNode('card-1', -3995, -3755)
  const offscreenCard8 = mkNode('card-8', -120, -20)
  const visibleNeighbor17 = mkNode('card-17', 220, 460)
  const offscreenSearch = mkNode('search', -2980, -2940)
  const offscreenEmptyBtn = mkNode('empty-reset', -2600, -2564)

  // 1. 原卡仍在 -> needsScroll=false（保留精确像素滚动偏移）
  const rExact = resolveSiteReturnTarget({
    id: 'site-16',
    neighborIds: ['site-17'],
    viewportHeight: 844,
    findCardLink: id => (id === 'site-16' ? card16 : null),
    findAllCardLinks: () => [offscreenCard1, card16],
    findFallbackNodes: () => [offscreenEmptyBtn, offscreenSearch],
  })
  assert.equal(rExact.kind, 'card')
  assert.equal(rExact.needsScroll, false)

  // 2. 原卡被移除、邻卡在视口内 -> 优先选视口内邻卡且 needsScroll=false
  const rNeighbor = resolveSiteReturnTarget({
    id: 'site-16',
    neighborIds: ['site-17'],
    viewportHeight: 844,
    findCardLink: id => (id === 'site-17' ? visibleNeighbor17 : null),
    findAllCardLinks: () => [offscreenCard1, visibleNeighbor17],
    findFallbackNodes: () => [offscreenEmptyBtn, offscreenSearch],
  })
  assert.equal(rNeighbor.kind, 'neighbor')
  assert.equal(rNeighbor.node, visibleNeighbor17)
  assert.equal(rNeighbor.needsScroll, false)

  // 3. 60 -> 8 自动缩页后 8 张卡都在当前滚动位置上方 -> 选最近卡片并 needsScroll=true（不落到屏外搜索框）
  const rShrink8 = resolveSiteReturnTarget({
    id: 'site-16',
    neighborIds: ['site-17'],
    viewportHeight: 844,
    findCardLink: () => null,
    findAllCardLinks: () => [offscreenCard1, offscreenCard8],
    findFallbackNodes: () => [offscreenEmptyBtn, offscreenSearch],
  })
  assert.equal(rShrink8.kind, 'visible')
  assert.equal(rShrink8.node, offscreenCard8)
  assert.equal(rShrink8.needsScroll, true)

  // 4. 60 -> 0 空态且所有回退控件在屏外 -> 优先空态操作按钮(.sw-none button)而非搜索框，并 needsScroll=true 滚到最近可见位置
  const rShrink0 = resolveSiteReturnTarget({
    id: 'site-16',
    neighborIds: ['site-17'],
    viewportHeight: 844,
    findCardLink: () => null,
    findAllCardLinks: () => [],
    findFallbackNodes: () => [offscreenEmptyBtn, offscreenSearch],
  })
  assert.equal(rShrink0.kind, 'fallback')
  assert.equal(rShrink0.node, offscreenEmptyBtn)
  assert.equal(rShrink0.needsScroll, true)
})

test('motion-sites.tsx 拆分优先级查询与按需 scrollIntoView，并保留主动移焦保护', () => {
  const src = readFileSync(new URL('../src/site/collection/motion-sites.tsx', import.meta.url), 'utf8')
  assert.match(src, /armSiteReturn\(\)/, '从详情返回列表时重新激活一次性恢复标记')
  assert.match(src, /disarmSiteReturn\(\)/, '恢复后仅解除一次性标记，保留历史条目关联')
  assert.match(src, /if \(resolved\.needsScroll\)/, '仅当回退节点在屏外时滚动到最近可见位置')
  assert.match(src, /scrollIntoView\?\.\(\{ block: 'nearest', behavior: 'instant' \}\)/)
  assert.equal(canRestoreSiteFocus({ tag: 'INPUT' }, { tag: 'BODY' }, { tag: 'HTML' }), false)
})
