import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import type { Locale } from '../i18n'
import { copyFor } from './lex'
import { PortalInput } from './portal'
import { recoveryWords } from './recovery'
import { validPassword, type TemporaryLogin } from './temporary-login'

export const temporaryWords = {
  zh: {
    title:'设置新密码', note:'你正在使用临时密码。请先设置新密码，再用新密码登录。',
    until:'请在以下时间前完成', save:'保存新密码', saving:'正在保存…', back:'返回登录',
    expired:'临时凭据已失效。请重新登录，或联系站长获取新的临时密码。',
    different:'请设置一个不同于临时密码的新密码。', unavailable:'无法确认修改结果。请重试，或返回登录并尝试新密码。',
  },
  en: {
    title:'Set a new password', note:'You used a temporary password. Set a new password, then sign in with it.',
    until:'Complete by', save:'Save new password', saving:'Saving…', back:'Back to sign in',
    expired:'This temporary access has expired. Sign in again or ask the site owner for a new temporary password.',
    different:'Choose a password different from the temporary one.', unavailable:'Could not confirm the change. Try again or go back and sign in with your new password.',
  },
  ko: {
    title:'새 비밀번호 설정', note:'임시 비밀번호를 사용했어요. 새 비밀번호를 설정한 후 다시 로그인하세요.',
    until:'변경 기한', save:'새 비밀번호 저장', saving:'저장 중…', back:'로그인으로 돌아가기',
    expired:'임시 인증이 만료되었어요. 다시 로그인하거나 사이트 관리자에게 새 임시 비밀번호를 요청하세요.',
    different:'임시 비밀번호와 다른 비밀번호를 설정하세요.', unavailable:'변경 결과를 확인할 수 없어요. 다시 시도하거나 새 비밀번호로 로그인하세요.',
  },
  ja: {
    title:'新しいパスワードを設定', note:'仮パスワードが使われました。新しいパスワードを設定してから、再度ログインしてください。',
    until:'変更期限', save:'新しいパスワードを保存', saving:'保存中…', back:'ログインに戻る',
    expired:'仮認証が失効しました。再度ログインするか、管理者に仮パスワードの再発行を依頼してください。',
    different:'仮パスワードとは異なるパスワードを設定してください。', unavailable:'変更結果を確認できません。もう一度試すか、新しいパスワードでログインしてください。',
  },
  tr: {
    title:'Yeni parola belirle', note:'Geçici bir parola kullandın. Yeni bir parola belirle ve bu parolayla tekrar giriş yap.',
    until:'Son işlem saati', save:'Yeni parolayı kaydet', saving:'Kaydediliyor…', back:'Girişe dön',
    expired:'Geçici erişim süresi doldu. Tekrar giriş yap veya site sahibinden yeni bir geçici parola iste.',
    different:'Geçici parolandan farklı bir parola belirle.', unavailable:'Değişiklik doğrulanamadı. Tekrar dene veya yeni parolanla giriş yap.',
  },
}

export type TemporaryExit = 'changed' | 'expired' | 'back'

export function TemporaryPassword({locale, login, finish}: {
  locale:Locale
  login:TemporaryLogin
  finish:(reason:TemporaryExit)=>void
}) {
  const t = temporaryWords[locale]
  const c = recoveryWords(locale)
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const [busy, wait] = useState(false)
  const [issue, warn] = useState<'badPassword' | 'mismatch' | 'different' | 'rateLimited' | 'unavailable'>()
  const deadline = new Date(login.expiresAt)
  const badPassword = issue === 'badPassword' || issue === 'different'

  useLayoutEffect(() => {
    const node = form.current!
    const body = node.closest('.swan-sign-in-body')
    if (body) body.scrollTop = 0
    node.querySelector('input')?.focus()
    return () => node.reset()
  }, [])
  useEffect(() => {
    let timer:number
    const check = () => {
      window.clearTimeout(timer)
      const left = login.expiresAt - Date.now()
      if (left <= 0) finish('expired')
      else timer = window.setTimeout(check, Math.min(left, 2147483647))
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pageshow', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pageshow', check)
    }
  }, [login, finish])

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const node = event.currentTarget
    const password = node.querySelector<HTMLInputElement>('[name=password]')!
    const again = node.querySelector<HTMLInputElement>('[name=again]')!
    if (Date.now() >= login.expiresAt) return finish('expired')
    if (!validPassword(password.value)) { warn('badPassword'); password.focus(); return }
    if (password.value !== again.value) { warn('mismatch'); again.focus(); return }
    warn(undefined)
    wait(true)
    const result = await login.change(password.value)
    if (!result) return
    if (result === 'changed' || result === 'expired') return finish(result)
    wait(false)
    warn(result)
    if (result === 'different') password.focus()
  }

  return <form ref={form} method="post" noValidate aria-busy={busy} className="swan-temporary"
    onSubmit={submit} onInput={()=>warn(undefined)}>
    <p className="swan-temporary-deadline">{t.until}{' '}
      <time dateTime={deadline.toISOString()}>{deadline.toLocaleTimeString(locale)}</time>
    </p>
    <div>
      <label htmlFor={id+'-new'}>{copyFor(locale).next}</label>
      <PortalInput id={id+'-new'} size="lg" name="password" type="password" autoComplete="new-password"
        required readOnly={busy} placeholder={c.passwordHint} aria-invalid={badPassword}
        aria-describedby={badPassword?id+'-error':undefined}/>
    </div>
    <div>
      <label htmlFor={id+'-again'}>{c.repeat}</label>
      <PortalInput id={id+'-again'} size="lg" name="again" type="password" autoComplete="new-password"
        required readOnly={busy} aria-invalid={issue==='mismatch'} aria-describedby={issue==='mismatch'?id+'-error':undefined}/>
    </div>
    {issue&&<p id={id+'-error'} role="alert" className="swan-sign-in-error">
      {issue==='different'||issue==='unavailable'?t[issue]:c[issue]}
    </p>}
    <GlassButton type="submit" size="lg" material="tinted" tempo="quick" disabled={busy}
      className="w-full bg-[#006de2] text-white dark:bg-[#0875e8]">{busy?t.saving:t.save}</GlassButton>
    <button type="button" className="swan-auth-link" onClick={()=>finish('back')}>{t.back}</button>
  </form>
}
