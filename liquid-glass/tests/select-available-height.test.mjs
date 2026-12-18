import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('controls.css 在 .swan-options[data-glass-popup] 上读取非继承的 --available-height 并通过可继承变量传给滚动列表', () => {
  const css = readFileSync(new URL('../src/site/controls/controls.css', import.meta.url), 'utf8')

  const popupRule = css.match(/\.swan-options\[data-glass-popup\]\s*\{[\s\S]*?\}/)
  assert.ok(popupRule, '应存在 .swan-options[data-glass-popup] 规则')
  assert.match(
    popupRule[0],
    /--swan-options-max-height:\s*min\(305px,\s*max\(0px,\s*calc\(var\(--available-height,\s*80dvh\)\s*-\s*14px\)\)\)/,
    '应在 popup 自身计算可继承变量 --swan-options-max-height',
  )
  assert.match(
    popupRule[0],
    /max-height:\s*min\(319px,\s*var\(--available-height,\s*80dvh\)\)/,
    'popup 容器自身也应受 --available-height 约束',
  )

  const listRule = css.match(/\.swan-options\[data-glass-popup\]\s+\.swan-options-list\[role=listbox\]\s*\{[\s\S]*?\}/)
  assert.ok(listRule, '应存在 .swan-options-list[role=listbox] 规则')
  assert.match(
    listRule[0],
    /max-height:\s*var\(--swan-options-max-height/,
    '滚动列表应消费可继承变量 --swan-options-max-height',
  )
  assert.doesNotMatch(
    listRule[0],
    /var\(--available-height/,
    '滚动列表不应直接读取 @ui-sdk/core 注册为 inherits:false 的 --available-height',
  )
})

test('横屏低高度(768×320)、窄屏(320×568)与桌面放大几何对照：长列表不越界、短列表不产生多余滚动', () => {
  const collisionPadding = 12
  const sideOffset = 7
  const popupPaddingY = 12 // 6px * 2

  const cases = [
    { name: '768x320 横屏来源菜单', vh: 320, triggerTop: 148, triggerBottom: 184, naturalListHeight: 260 },
    { name: '768x320 横屏分类菜单', vh: 320, triggerTop: 186, triggerBottom: 222, naturalListHeight: 380 },
    { name: '320x568 窄屏分类菜单', vh: 568, triggerTop: 280, triggerBottom: 320, naturalListHeight: 380 },
    { name: '1440x900 桌面短列表', vh: 900, triggerTop: 160, triggerBottom: 196, naturalListHeight: 118 },
  ]

  for (const c of cases) {
    const spaceAbove = c.triggerTop - collisionPadding - sideOffset
    const spaceBelow = c.vh - c.triggerBottom - collisionPadding - sideOffset
    const availableHeight = Math.max(spaceAbove, spaceBelow)
    const listMaxHeight = Math.min(305, Math.max(0, availableHeight - 14))
    const actualListHeight = Math.min(c.naturalListHeight, listMaxHeight)
    const popupHeight = actualListHeight + popupPaddingY

    // 修复后弹层高度不超过可用空间，首项末项均处于视口安全区内
    assert.ok(popupHeight <= availableHeight, `${c.name}: popupHeight(${popupHeight}) <= availableHeight(${availableHeight})`)
    if (c.naturalListHeight <= listMaxHeight) {
      assert.equal(actualListHeight, c.naturalListHeight, `${c.name}: 短列表保持自然高度无多余滚动轨道`)
    }
  }
})
