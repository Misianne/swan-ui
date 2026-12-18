import { siteWrite } from '../write-policy.ts'
import { captureOpsRequest } from './session-requests.ts'

export async function readOpsResponse<T>(response:Response, fallback:string, onResult?:(status:number,message?:string)=>void): Promise<T> {
  // The status alone is enough to suspend a private page. Do not wait for a
  // slow error document, which might also be cancelled when the page unmounts.
  if (response.status === 401) onResult?.(401)
  const result: unknown = await response.json().catch(() => null)
  const message = result && typeof result === 'object' && 'error' in result && result.error
  const detail = typeof message === 'string' && message.trim() ? message : undefined
  if (response.status !== 401) onResult?.(response.status, detail)
  if (!response.ok) throw new Error(detail ?? fallback)
  if (result === null) throw new Error(fallback)
  return result as T
}

export function opsFetch(path:string, init:RequestInit) {
  const options = init.method && init.method !== 'GET' ? { ...init, ...siteWrite } : init
  return fetch(path, options).catch(() => { throw new Error('连接失败，请检查网络后重试') })
}

export async function request<T>(path:string, data?:unknown, account?:string): Promise<T> {
  const result = captureOpsRequest(path, account)
  const response = await opsFetch(path, {
    cache:'no-store', mode:'same-origin', redirect:'error',
    ...(data === undefined ? {} : {method:'PATCH', body:JSON.stringify(data),
      headers:{'Content-Type':'application/json','X-Swan-Account':account ?? ''}}),
  })
  return readOpsResponse<T>(response, '服务暂时不可用', result)
}

export function createAdminSessionGuard<T>(
  fetchSession: () => Promise<{ user: T | null }>,
  onUser: (user: T | null) => void,
  onFatalError: (failed: boolean) => void,
) {
  let seq = 0
  let ready = false
  let alive = true
  let pending:Promise<void>|undefined
  let challenged = 0
  function invalidate() {
    seq += 1
    pending = undefined
    ready = false
  }
  async function read(id:number) {
    try {
      let session = await fetchSession()
      if (!alive || id !== seq) return
      // A navigation check may already be in flight when an admin API reports
      // 401. Its signed-out result is sufficient. An earlier signed-in result
      // needs fresh confirmation before showing any private content again.
      if (challenged === id && session.user !== null) {
        session = await fetchSession()
        if (!alive || id !== seq) return
      }
      pending = undefined
      ready = true
      onUser(session.user)
      onFatalError(false)
    } catch {
      if (!alive || id !== seq) return
      pending = undefined
      if (!ready) onFatalError(true)
    }
  }
  return {
    invalidate,
    challenge() {
      ready = false
      if (pending) challenged = seq
    },
    set(next: T | null) {
      if (!alive) return
      invalidate()
      ready = true
      onUser(next)
      onFatalError(false)
    },
    check(join = false) {
      if (!alive) return Promise.resolve()
      if (join && pending) return pending
      const task = read(++seq)
      pending = task
      void task.then(() => { if (pending === task) pending = undefined })
      return task
    },
    dispose() {
      alive = false
      invalidate()
    },
  }
}
