export type FeedbackRecoveryDecision =
  | { kind: 'clampPage'; nextPage: number }
  | { kind: 'item'; id: string }
  | { kind: 'empty' }

export function pickFeedbackRecoveryTarget(input: {
  items: ReadonlyArray<{ id: string }>
  preferredNextId?: string
  preferredPrevId?: string
  page: number
  perPage: number
  total: number
}): FeedbackRecoveryDecision {
  const { items, preferredNextId, preferredPrevId, page, perPage, total } = input
  if (total > 0 && items.length === 0 && page > 1) {
    const safePerPage = Math.max(1, perPage || 1)
    const maxPage = Math.max(1, Math.ceil(total / safePerPage))
    return { kind: 'clampPage', nextPage: Math.max(1, Math.min(page - 1, maxPage)) }
  }
  if (items.length > 0) {
    if (preferredNextId && items.some(row => row.id === preferredNextId)) {
      return { kind: 'item', id: preferredNextId }
    }
    if (preferredPrevId && items.some(row => row.id === preferredPrevId)) {
      return { kind: 'item', id: preferredPrevId }
    }
    return { kind: 'item', id: items[0].id }
  }
  return { kind: 'empty' }
}

export function shouldRestoreFeedbackFocus(
  activeElement: Element | Node | null | undefined,
  paneElement: Pick<Node, 'contains'> | null | undefined,
  bodyElement: Element | Node | null | undefined,
): boolean {
  if (!activeElement || activeElement === bodyElement) return true
  if (paneElement && typeof paneElement.contains === 'function' && paneElement.contains(activeElement)) return true
  return false
}
