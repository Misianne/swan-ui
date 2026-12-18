export type SignInIssue =
  | 'badName'
  | 'badPassword'
  | 'invalid'
  | 'taken'
  | 'forbidden'
  | 'rateLimited'
  | 'unavailable'
  | 'disabled'
  | 'closed'
  | 'code'

export function responseIssue(status: number, error?: string): SignInIssue {
  if (status === 429) return 'rateLimited'
  if (status === 403 && error?.includes('邀请码')) return 'code'
  if (status === 403 && error?.includes('注册')) return 'closed'
  if (status === 403 && error?.includes('停用')) return 'disabled'
  if (status === 401) return 'invalid'
  if (status === 409) return 'taken'
  if (status === 403) return 'forbidden'
  if (status === 400 && error?.startsWith('用户名')) return 'badName'
  if (status === 400 && error?.startsWith('密码')) return 'badPassword'
  return 'unavailable'
}

export function normalizeInvitation(raw?: string | null): string {
  return typeof raw === 'string' ? raw.normalize('NFKC').trim() : ''
}

export async function readSignInResponse(response: {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}): Promise<{ ok: true; data: unknown } | { ok: false; issue: SignInIssue }> {
  if (response.status === 429) {
    return { ok: false, issue: 'rateLimited' }
  }
  const data = await response.json()
  if (!response.ok) {
    const error = data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
      ? (data as { error: string }).error
      : undefined
    return { ok: false, issue: responseIssue(response.status, error) }
  }
  return { ok: true, data }
}
