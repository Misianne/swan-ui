type Rejection = 401 | 403 | 409
type Scope = {
  account: string
  rejected: (status: Rejection, readError?: string) => void
}

// Only the mounted admin shell owns this subscription. A request keeps the
// original subscription even when the same account signs in a second time.
let current: Scope | undefined

export function watchOpsRequests(account: string, rejected: Scope['rejected']) {
  const scope = { account, rejected }
  current = scope
  return () => { if (current === scope) current = undefined }
}

export function captureOpsRequest(path: string, account?: string, signal?: AbortSignal) {
  if (!path.startsWith('/api/admin/')) return
  const scope = current
  const stale = () => {
    if (signal?.aborted || scope !== current || (scope && account !== undefined && scope.account !== account)) {
      throw new DOMException('运营会话已改变', 'AbortError')
    }
  }
  stale()
  return (status: number, message?: string) => {
    stale()
    if (status !== 401 && status !== 403 && status !== 409) return
    if (scope) {
      const readError = account === undefined && status === 403
        ? message?.trim() || '当前身份无权查看此内容。' : undefined
      scope.rejected(status, readError)
    } else if (typeof window !== 'undefined') window.dispatchEvent(new Event('swan-role-check'))
  }
}
