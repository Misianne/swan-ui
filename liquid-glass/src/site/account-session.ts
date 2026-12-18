export type AccountProfile = {
  user: { name: string; id: string; role?: 'owner' | 'editor' | 'user' }
  state: { saved: string[]; recent: string[] }
}

export type BookmarkIntent = 'save' | 'unsave'

export type SessionNotice = 'expired' | 'changed'

export type StatePatchAction = 'visit' | BookmarkIntent

export type PendingBookmark = {
  accountId: string
  slug: string
  intent: BookmarkIntent
}

export function bookmarkIntentFor(profile: AccountProfile, slug: string): BookmarkIntent {
  return profile.state.saved.includes(slug) ? 'unsave' : 'save'
}

export function shouldReplayBookmark(
  pending: PendingBookmark,
  signed: AccountProfile,
): boolean {
  if (signed.user.id !== pending.accountId) return false
  const isSaved = signed.state.saved.includes(pending.slug)
  return pending.intent === 'save' ? !isSaved : isSaved
}

export type AccountSessionHost = {
  getProfile: () => AccountProfile | null
  setProfile: (next: AccountProfile | null) => void
  openSignIn: (onSignedIn: (signed: AccountProfile) => void, reason: SessionNotice) => void
  patchState: (
    accountId: string,
    action: StatePatchAction,
    slug: string,
  ) => Promise<{ status: number; ok: boolean; profile?: AccountProfile }>
}

export function createAccountSessionController(
  host: AccountSessionHost,
  authGeneration = { current: 0 },
) {
  async function execute(
    operation: 'visit' | 'bookmark',
    slug: string,
    signed: AccountProfile | null,
    explicitIntent?: BookmarkIntent,
    allowReauth = true,
  ): Promise<void> {
    if (!signed || host.getProfile()?.user.id !== signed.user.id) return
    const accountId = signed.user.id
    const generation = authGeneration.current
    const action: StatePatchAction =
      operation === 'visit'
        ? 'visit'
        : explicitIntent ?? bookmarkIntentFor(signed, slug)

    function currentProfile() {
      const current = host.getProfile()
      return generation === authGeneration.current && current?.user.id === accountId ? current : null
    }

    let response
    try {
      response = await host.patchState(accountId, action, slug)
    } catch (error) {
      if (!currentProfile()) return
      throw error
    }
    const current = currentProfile()
    if (!current) return

    if (response.status === 401 || response.status === 409) {
      // Retire all writes from this session before opening a single recovery dialog.
      const recovery = ++authGeneration.current
      host.setProfile(null)
      if (operation === 'bookmark' && allowReauth) {
        const pending: PendingBookmark = {
          accountId,
          slug,
          intent: action as BookmarkIntent,
        }
        host.openSignIn(nextSigned => {
          if (authGeneration.current !== recovery) return
          authGeneration.current++
          if (!shouldReplayBookmark(pending, nextSigned)) return
          void execute('bookmark', slug, nextSigned, pending.intent, false).catch(() => {})
        }, response.status === 401 ? 'expired' : 'changed')
      }
      return
    }

    if (!response.ok || !response.profile) {
      throw new Error('save')
    }

    const key = operation === 'visit' ? 'recent' : 'saved'
    host.setProfile({
      ...current,
      state: { ...current.state, [key]: response.profile.state[key] },
    })
  }

  return {
    change(operation: 'visit' | 'bookmark', slug: string, signed?: AccountProfile | null) {
      return execute(operation, slug, signed ?? host.getProfile(), undefined, true)
    },
  }
}
