export type PendingSiteReturn = {
  id: string
  filterBaseKey?: string
  neighborIds?: string[]
  historyKey?: string
  keyboard: boolean
}

export type FocusableNode = {
  focus: (options?: { preventScroll?: boolean }) => void
  scrollIntoView?: (options?: { block?: 'nearest' | 'start' | 'center' | 'end'; behavior?: 'instant' | 'auto' | 'smooth' }) => void
  getBoundingClientRect?: () => { top: number; bottom: number; height?: number }
}

// Persistent map of keyboard-initiated card opens per history entry, kept separate
// from the one-shot `restoreArmed` flag so Forward -> Back to the same detail still restores focus.
const byHistory = new Map<string, PendingSiteReturn>()
let fallbackEntry: PendingSiteReturn | null = null
let restoreArmed = false

export function rememberSiteReturn(entry: PendingSiteReturn | null): void {
  if (!entry || !entry.keyboard) {
    if (entry?.historyKey) byHistory.delete(entry.historyKey)
    fallbackEntry = null
    restoreArmed = false
    return
  }
  fallbackEntry = entry
  restoreArmed = true
  if (entry.historyKey) {
    byHistory.set(entry.historyKey, entry)
    if (byHistory.size > 32) {
      const oldest = byHistory.keys().next().value
      if (oldest !== undefined) byHistory.delete(oldest)
    }
  }
}

export function armSiteReturn(): void {
  restoreArmed = true
}

export function isSiteReturnArmed(): boolean {
  return restoreArmed
}

export function disarmSiteReturn(): void {
  restoreArmed = false
}

export function peekSiteReturn(historyKey?: string): PendingSiteReturn | null {
  if (historyKey) {
    return byHistory.get(historyKey) ?? null
  }
  return fallbackEntry
}

export function clearSiteReturn(historyKey?: string): void {
  if (historyKey) byHistory.delete(historyKey)
  fallbackEntry = null
  restoreArmed = false
}

export function canRestoreSiteFocus(
  activeElement: unknown,
  bodyElement: unknown,
  rootElement: unknown,
): boolean {
  return !activeElement || activeElement === bodyElement || activeElement === rootElement
}

export function isInViewport(node: FocusableNode | null | undefined, viewportHeight: number): boolean {
  if (!node) return false
  if (typeof node.getBoundingClientRect !== 'function') return true
  const rect = node.getBoundingClientRect()
  const height = rect.height ?? (rect.bottom - rect.top)
  if (height <= 0) return false
  return rect.bottom > 0 && rect.top < viewportHeight
}

export function resolveSiteReturnTarget(input: {
  id: string
  neighborIds?: string[]
  viewportHeight: number
  findCardLink: (id: string) => FocusableNode | null
  findAllCardLinks: () => FocusableNode[]
  findFallbackNodes: () => FocusableNode[]
}): { kind: 'card' | 'neighbor' | 'visible' | 'fallback' | 'none'; node: FocusableNode | null; needsScroll: boolean } {
  const exact = input.findCardLink(input.id)
  if (exact) return { kind: 'card', node: exact, needsScroll: false }

  // 1. Prefer an adjacent neighbor (next / prev) visible in the viewport.
  for (const neighborId of input.neighborIds || []) {
    const neighbor = input.findCardLink(neighborId)
    if (neighbor && isInViewport(neighbor, input.viewportHeight)) {
      return { kind: 'neighbor', node: neighbor, needsScroll: false }
    }
  }

  // 2. Prefer any card link currently visible in the viewport (preserve exact scroll offset).
  const all = input.findAllCardLinks()
  const visibleCard = all.find(node => isInViewport(node, input.viewportHeight))
  if (visibleCard) return { kind: 'visible', node: visibleCard, needsScroll: false }

  // 3. Prefer a visible empty-state / toolbar control (ordered by priority, not DOM order).
  const fallbacks = input.findFallbackNodes()
  const visibleFallback = fallbacks.find(node => isInViewport(node, input.viewportHeight))
  if (visibleFallback) return { kind: 'fallback', node: visibleFallback, needsScroll: false }

  // 4. All candidates are offscreen (e.g. 60 -> 8 or 60 -> 0 after auto page clamp while scrolled down):
  //    scroll the nearest remaining card (or highest-priority fallback) into nearest viewport position.
  if (all.length > 0) {
    return { kind: 'visible', node: all[all.length - 1], needsScroll: true }
  }
  if (fallbacks.length > 0) {
    return { kind: 'fallback', node: fallbacks[0], needsScroll: true }
  }
  return { kind: 'none', node: null, needsScroll: false }
}
