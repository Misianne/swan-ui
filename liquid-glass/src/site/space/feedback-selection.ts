export type StaffFeedbackAction = 'claim' | 'release' | 'accept' | 'reply' | 'resolve'
export type FeedbackAction = StaffFeedbackAction | 'follow' | 'close'

// Share the studio account prefix so workspace logout also clears replies.
export function feedbackDraftKey(account: string, staff: boolean, thread: string) {
  return `swan:studio:${account}:feedback:${staff ? 'staff' : 'member'}:${thread}`
}

export type FeedbackDraft = { text: string }

export function createFeedbackDrafts(storage = () => sessionStorage) {
  const memory = new Map<string, FeedbackDraft>()
  const saved = new Map<string, string>()
  return {
    get(key: string) {
      if (!memory.has(key)) {
        try {
          const raw = storage().getItem(key)
          if (!raw) return
          const draft = JSON.parse(raw)
          if (typeof draft?.text !== 'string' || !draft.text.trim() || draft.text.length > 1200) return
          saved.set(key, raw)
          memory.set(key, { text: draft.text })
        } catch { return }
      }
      return memory.get(key)
    },
    set(key: string, draft: FeedbackDraft) {
      memory.set(key, draft)
      try {
        // An older send may finish after the inbox was reopened and edited.
        const raw = JSON.stringify({ id: crypto.randomUUID(), text: draft.text })
        storage().setItem(key, raw)
        saved.set(key, raw)
      } catch { /* Storage blocked or full. Keep editing in memory. */ }
    },
    delete(key: string) {
      memory.delete(key)
      try {
        if (storage().getItem(key) === saved.get(key)) storage().removeItem(key)
      } catch { /* Storage blocked. */ }
      saved.delete(key)
    },
  }
}

// A default selection and a return to the list both have an empty item.
// Track navigation separately so even A → B → A supersedes an old action.
export function createFeedbackNavigation() {
  let version = 0
  return {
    invalidate() { version++ },
    beginAction() {
      const started = ++version
      return () => started === version
    },
  }
}

export function nextStaffSelectionAfterAction(
  currentPicked: string,
  rowId: string,
  action: StaffFeedbackAction,
): { nextPicked: string; needsRetry: boolean } {
  if (action === 'claim' || action === 'release') {
    return {
      nextPicked: rowId,
      needsRetry: currentPicked === rowId,
    }
  }
  return {
    nextPicked: '',
    needsRetry: currentPicked === '',
  }
}

export function buildFeedbackQuery(
  scope: string,
  page: number,
  query: string,
  item: string,
) {
  const params = new URLSearchParams({ scope, page: String(page), q: query })
  if (item) params.set('item', item)
  return params.toString()
}
