import { siteWrite } from '../write-policy.ts'

export function validPassword(value:string) {
  const length = [...value].length
  return !!value.trim() && length >= 8 && length <= 128
}

export function validSignInPassword(value:string, demo:boolean, register:boolean) {
  return validPassword(value) || (demo && !register && value === '123456')
}

export type TemporaryResult = 'changed' | 'expired' | 'different' | 'rateLimited' | 'unavailable'
export type TemporaryLogin = {
  expiresAt:number
  change:(password:string)=>Promise<TemporaryResult | undefined>
  cancel:()=>void
}

// A challenge never becomes an account profile. Only its deadline and actions
// leave this closure, so the grant is never passed to a field or a URL.
export function readTemporaryLogin(data:unknown):TemporaryLogin | 'invalid' | 'expired' | null {
  if (!data || typeof data !== 'object' || !('passwordChangeRequired' in data)) return null
  if (data.passwordChangeRequired === false) return null
  if (data.passwordChangeRequired !== true || !('grant' in data) || typeof data.grant !== 'string' ||
    !data.grant.trim() || !('expiresAt' in data) || typeof data.expiresAt !== 'number' ||
    !Number.isSafeInteger(data.expiresAt) || !Number.isFinite(new Date(data.expiresAt).getTime())) return 'invalid'
  if (data.expiresAt <= Date.now()) return 'expired'
  return temporaryLogin(data.grant, data.expiresAt)
}

function temporaryLogin(grant:string, expiresAt:number):TemporaryLogin {
  let active:AbortController | undefined
  function cancel() {
    grant = ''
    active?.abort()
    active = undefined
  }
  async function change(password:string):Promise<TemporaryResult | undefined> {
    if (!grant || active) return
    if (Date.now() >= expiresAt) { cancel(); return 'expired' }
    if (!validPassword(password)) return 'different'
    const job = active = new AbortController()
    try {
      const response = await fetch('/api/reset', {
        method:'POST', ...siteWrite, signal:job.signal, cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'temporary', grant, password}),
      })
      if (job.signal.aborted) return
      if (Date.now() >= expiresAt || [401,403,409,410].includes(response.status)) {
        cancel()
        return 'expired'
      }
      if (response.status === 429) return 'rateLimited'
      if (response.status === 400) return 'different'
      if (!response.ok) return 'unavailable'
      const result = await response.json()
      if (job.signal.aborted) return
      if (Date.now() >= expiresAt) { cancel(); return 'expired' }
      if (result?.ok !== true) return 'unavailable'
      grant = ''
      return 'changed'
    } catch {
      if (!job.signal.aborted) return 'unavailable'
    } finally {
      if (active === job) active = undefined
    }
  }
  return {expiresAt, change, cancel}
}
