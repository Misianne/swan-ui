import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planFocusAfterDismiss, shouldManageDismissFocus } from '../src/site/collection/related-focus.ts'

test('键盘移除中间项优先落到下一项，移除末尾项落到上一项，清空列表落到撤销/恢复入口', () => {
  // 中间项：移出 b -> 落到 c
  assert.deepEqual(
    planFocusAfterDismiss(['a', 'b', 'c'], 1, { hasUndo: true, hasRestoreAll: true }),
    { kind: 'item', id: 'c' },
  )

  // 首项：移出 a -> 落到 b
  assert.deepEqual(
    planFocusAfterDismiss(['a', 'b', 'c'], 0, { hasUndo: true, hasRestoreAll: true }),
    { kind: 'item', id: 'b' },
  )

  // 末项（仍有前一项）：移出 c -> 落到 b
  assert.deepEqual(
    planFocusAfterDismiss(['a', 'b', 'c'], 2, { hasUndo: true, hasRestoreAll: true }),
    { kind: 'item', id: 'b' },
  )

  // 唯一一项清空：优先落到撤销入口，无撤销时落到全部恢复，再兜底到偏好开关
  assert.deepEqual(
    planFocusAfterDismiss(['only'], 0, { hasUndo: true, hasRestoreAll: true }),
    { kind: 'undo' },
  )
  assert.deepEqual(
    planFocusAfterDismiss(['only'], 0, { hasUndo: false, hasRestoreAll: true }),
    { kind: 'restoreAll' },
  )
  assert.deepEqual(
    planFocusAfterDismiss(['only'], 0, { hasUndo: false, hasRestoreAll: false }),
    { kind: 'toggle' },
  )
})

test('切换作品、关闭个性化或用户已移开焦点时不得抢回焦点', () => {
  // 正常同作品且焦点未移出推荐区
  assert.equal(
    shouldManageDismissFocus({
      pendingSourceId: 'work-1',
      currentSourceId: 'work-1',
      personalizationEnabled: true,
      focusOutsideSection: false,
    }),
    true,
  )

  // 切换到其他作品 -> 不抢回焦点
  assert.equal(
    shouldManageDismissFocus({
      pendingSourceId: 'work-1',
      currentSourceId: 'work-2',
      personalizationEnabled: true,
      focusOutsideSection: false,
    }),
    false,
  )

  // 关闭个性化 -> 不抢回焦点
  assert.equal(
    shouldManageDismissFocus({
      pendingSourceId: 'work-1',
      currentSourceId: 'work-1',
      personalizationEnabled: false,
      focusOutsideSection: false,
    }),
    false,
  )

  // 用户已主动把焦点移到推荐区外部 -> 不抢回焦点
  assert.equal(
    shouldManageDismissFocus({
      pendingSourceId: 'work-1',
      currentSourceId: 'work-1',
      personalizationEnabled: true,
      focusOutsideSection: true,
    }),
    false,
  )
})
