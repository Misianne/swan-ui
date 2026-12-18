export type DismissFocusPlan =
  | { kind: 'item'; id: string }
  | { kind: 'undo' }
  | { kind: 'restoreAll' }
  | { kind: 'toggle' }

/**
 * Determine where keyboard focus should land after dismissing a recommendation card.
 * - Middle item: prefer the next visible item; if dismissing the last item with
 *   earlier items remaining, move to the previous visible item.
 * - List becomes empty: fall back to the undo / restore-all / preference toggle control.
 */
export function planFocusAfterDismiss(
  visibleIds: readonly string[],
  dismissedIndex: number,
  options: { hasUndo: boolean; hasRestoreAll: boolean },
): DismissFocusPlan {
  if (dismissedIndex >= 0 && dismissedIndex < visibleIds.length) {
    const next = visibleIds[dismissedIndex + 1]
    if (next) return { kind: 'item', id: next }
    const prev = visibleIds[dismissedIndex - 1]
    if (prev) return { kind: 'item', id: prev }
  }
  if (options.hasUndo) return { kind: 'undo' }
  if (options.hasRestoreAll) return { kind: 'restoreAll' }
  return { kind: 'toggle' }
}

export function shouldManageDismissFocus(params: {
  pendingSourceId: string
  currentSourceId: string
  personalizationEnabled: boolean
  focusOutsideSection: boolean
}): boolean {
  if (params.pendingSourceId !== params.currentSourceId) return false
  if (!params.personalizationEnabled) return false
  if (params.focusOutsideSection) return false
  return true
}
