import { createAdminSessionGuard, opsFetch, readOpsResponse } from './api.ts'
import { watchOpsRequests } from './session-requests.ts'

export type AdminUser = {
  id:string; name:string; role?:string; roles?:string[]; permissions?:string[]; staff?:boolean
}
export type AdminView = {
  version:number
  user?:AdminUser|null
  expired?:boolean
  error?:string
  denied?:string
}

// A role change can leave the account ID intact. Drop the old page, including
// its drafts and cached lists, whenever its effective access changes.
function access(user?:AdminUser|null) {
  if (!user) return user
  return JSON.stringify([user.id, user.role, user.staff,
    user.roles?.slice().sort(), user.permissions?.slice().sort()])
}

export async function readAdminSession() {
  const response = await opsFetch('/api/me', {
    cache:'no-store', mode:'same-origin', redirect:'error', signal:AbortSignal.timeout(12000),
  })
  if (response.status === 401) return { user:null }
  const session = await readOpsResponse<{ user:AdminUser|null }>(response, '无法确认当前身份。')
  const user = session.user
  if (user !== null && (!user || typeof user.id !== 'string' || !user.id ||
      typeof user.name !== 'string' || [user.roles, user.permissions].some(list =>
        list !== undefined && (!Array.isArray(list) || !list.every(item => typeof item === 'string'))))) {
    throw new Error('无法确认当前身份。')
  }
  return session
}

export function createOpsSession(publish:(view:AdminView)=>void, load = readAdminSession) {
  let view:AdminView = { version:0 }
  let unsubscribe:(()=>void)|undefined
  let rejected:string|undefined
  function show(next:AdminView) {
    view = next
    publish(next)
  }
  function block(error?:string) {
    unsubscribe?.()
    unsubscribe = undefined
    show({ version:view.version + 1, expired:Boolean(view.user || view.expired), error })
  }
  const guard = createAdminSessionGuard<AdminUser>(load, user => {
    const identity = access(user)
    // A still-valid /me paired with a persistent 401 must not remount a page
    // that immediately repeats the same request. Wait for an explicit retry.
    if (rejected && rejected === identity) {
      block('登录状态不一致，请重试以确认当前账号。')
      return
    }
    rejected = undefined
    if (identity === access(view.user)) {
      show({ ...view, user })
      return
    }
    unsubscribe?.()
    unsubscribe = user ? watchOpsRequests(user.id, (status, detail) => {
      if (status === 401) {
        rejected = identity ?? undefined
        guard.challenge()
        block()
      } else if (status === 403 && detail) {
        show({ ...view, denied:detail })
      }
      void guard.check(true)
    }) : undefined
    show({ version:view.version + 1, user, expired:!user && Boolean(view.user || view.expired) })
  }, failed => {
    if (failed) block('暂时无法确认账号身份，请检查网络后重试。')
  })
  return {
    check() {
      if (!view.error) return guard.check(true)
    },
    retry() {
      if (!view.error) return
      rejected = undefined
      guard.invalidate()
      block()
      return guard.check(true)
    },
    clearMessage() {
      if (view.denied) show({ ...view, denied:undefined })
    },
    set(version:number, user:AdminUser|null) {
      if (version !== view.version) return
      // Explicit sign-in/out wins over any earlier background check.
      rejected = undefined
      view = { version }
      guard.set(user)
    },
    dispose() {
      unsubscribe?.()
      guard.dispose()
    },
  }
}
