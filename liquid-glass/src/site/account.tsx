import { useHydrated } from '@tanstack/react-router'
import { siteWrite } from './write-policy.ts'
import { Suspense, lazy, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { GlassButton, GlassButtonGroupItem } from '@/components/liquid-glass'
import { LOCALE_KEY, SWAN_ORIGIN, localizedPath, type Locale } from './i18n'
const SignIn=lazy(()=>import('./sign-in').then(({SignIn})=>({default:SignIn})))
import { usePublication } from './publication'
import { createAccountSessionController, type AccountProfile, type SessionNotice } from './account-session'

const labels = {
  zh: ['登录', '工作台', '收藏', '已收藏', '保存失败，请重试'],
  en: ['Sign in', 'Workspace', 'Save', 'Saved', 'Could not save. Please retry.'],
  ko: ['로그인', '작업 공간', '저장', '저장됨', '저장하지 못했습니다. 다시 시도하세요.'],
  ja: ['ログイン', 'マイページ', '保存', '保存済み', '保存できませんでした。再試行してください。'],
  tr: ['Giriş', 'Panelim', 'Kaydet', 'Kaydedildi', 'Kaydedilemedi. Tekrar deneyin.'],
}
export type Profile = AccountProfile
type Account = {
  profile: Profile | null
  enter: (continuation?: (signed: Profile) => void) => void
  change: (operation: 'visit' | 'bookmark', slug: string, signed?:Profile) => Promise<void>
}
const Context = createContext<Account | null>(null)
export const useAccount = () => useContext(Context)!

export function SwanAccount({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [profile, setProfileState] = useState<Profile | null>(null)
  const profileRef = useRef<Profile | null>(null)
  const [open, setOpen] = useState<false | true | SessionNotice>(false)
  const version = useRef(0)
  // Shared by all renders. Ordinary profile updates keep in-flight writes valid.
  const authGeneration = useRef(0)
  const afterSignIn = useRef<((signed: Profile)=>void) | undefined>(undefined)
  function updateProfile(next: Profile | null) {
    profileRef.current = next
    setProfileState(next)
  }
  useEffect(() => {
    if (location.protocol === 'file:') return
    async function refresh() {
      const request = ++version.current
      const url = new URL(location.href)
      const show = url.searchParams.get('login') === '1'
      if (show) {
        url.searchParams.delete('login')
        history.replaceState(history.state, '', url)
      }
      const data = await fetch('/api/me', { cache: 'no-store' })
        .then(response => response.ok ? response.json() : null).catch(() => null)
      if (version.current !== request) return
      if (profileRef.current?.user.id !== data?.user?.id) authGeneration.current++
      updateProfile(data?.user ? data : null)
      if (show && data?.user) location.replace('/dashboard')
      else if (show) setOpen(true)
    }
    const check = (e: PageTransitionEvent) => { if (e.persisted) void refresh() }
    void refresh()
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', refresh)
    return () => {
      version.current++
      authGeneration.current++
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  function openSignInDialog(continuation?: (signed: Profile) => void, reason?: SessionNotice) {
    afterSignIn.current = continuation
    try { localStorage.setItem(LOCALE_KEY, locale) } catch {}
    if (location.protocol === 'file:') {
      location.assign(SWAN_ORIGIN + localizedPath('/', locale) + '?login=1')
      return
    }
    setOpen(reason ?? true)
  }

  function enter(continuation?: (signed:Profile)=>void) {
    const active = profileRef.current
    if (location.protocol === 'file:') {
      openSignInDialog(continuation)
    } else if (active && continuation) {
      afterSignIn.current = undefined
      continuation(active)
    } else if (active) {
      afterSignIn.current = undefined
      location.assign('/dashboard')
    } else {
      openSignInDialog(continuation)
    }
  }

  const sessionController = createAccountSessionController({
    getProfile: () => profileRef.current,
    setProfile: next => {
      if (!next) version.current++ // Discard /api/me requests started before expiry.
      updateProfile(next)
    },
    openSignIn: openSignInDialog,
    async patchState(accountId, action, slug) {
      const response = await fetch('/api/state', {
        ...siteWrite,
        method: 'PATCH', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Swan-Account': accountId },
        body: JSON.stringify({ [action]: slug }),
      })
      if (response.status === 401 || response.status === 409 || !response.ok) {
        return { status: response.status, ok: response.ok }
      }
      const result: Profile = await response.json()
      return { status: response.status, ok: true, profile: result }
    },
  }, authGeneration)

  function change(operation: 'visit' | 'bookmark', slug: string, signed?: Profile) {
    return sessionController.change(operation, slug, signed)
  }

  return <Context.Provider value={{ profile, enter, change }}>
    {children}
    {open && <Suspense fallback={null}><SignIn locale={locale} notice={open===true ? undefined : open} onClose={() => {
      authGeneration.current++
      afterSignIn.current=undefined
      setOpen(false)
    }}
      onSuccess={data=>{
        const follow=afterSignIn.current
        if (profileRef.current) authGeneration.current++
        if (!follow) { location.replace('/dashboard');return }
        afterSignIn.current=undefined
        version.current++
        updateProfile(data)
        setOpen(false)
        follow(data)
      }} /></Suspense>}
  </Context.Provider>
}

export function AccountButton({ locale }: { locale: Locale }) {
  const { profile, enter } = useContext(Context)!
  const title = labels[locale][profile ? 1 : 0]
  return <GlassButton size="sm" material="tinted" tempo="quick" onClick={()=>enter()} aria-label={title}
    className="bg-surface text-foreground px-2! min-[375px]:px-3! sm:px-4!">{title}</GlassButton>
}

export function OperationsLink({ locale, className }: { locale: Locale; className: string }) {
  const role = useContext(Context)?.profile?.user.role
  if (role !== 'owner' && role !== 'editor') return null
  return <a href="/admin" className={className}>
    {{ zh: '运营管理', en: 'Administration', ko: '운영 관리', ja: '運営管理', tr: 'Yönetim' }[locale]}
  </a>
}

export function SaveComponent({ slug, locale, title, recordVisit = true, grouped = false }: {
  slug: string
  locale: Locale
  title?: string
  recordVisit?: boolean
  grouped?: boolean
}) {
  const { profile, enter, change } = useContext(Context)!
  const hydrated = useHydrated()
  const hidden = usePublication().hidden.has(slug)
  const [failed, setFailed] = useState(false)
  const [pending,setPending]=useState(false)
  const saved = !!profile?.state.saved.includes(slug)
  const user = profile?.user.id
  const last = useRef('')
  useEffect(() => {
    if (!hidden && recordVisit && user && last.current !== user + slug) {
      last.current = user + slug
      void change('visit', slug).catch(() => { last.current = '' })
    }
  }, [user, slug, change, recordVisit, hidden])
  if (hidden) return null
  const hint = labels[locale][saved ? 3 : 2]
  const action = saved ? { zh: '取消收藏', en: 'Unsave', ko: '저장 취소', ja: '保存を解除', tr: 'Kaydedilenlerden kaldır' }[locale] : hint
  // In a toolbar the item shares its lens. On a card it remains a plain icon button.
  const Bookmark = grouped || !recordVisit ? GlassButtonGroupItem : GlassButton
  return <>
    {failed && <span role="alert" className={grouped
      ? 'absolute right-0 top-full mt-1 w-max max-w-[min(80vw,16rem)] rounded-xl bg-surface px-3 py-2 text-caption text-wrap text-kind-removed shadow-sm'
      : 'text-caption'}>{labels[locale][4]}</span>}
    <Bookmark data-swan-hint={hint} aria-label={title ? `${action} · ${title}` : hint}
      aria-pressed={saved} aria-busy={pending} disabled={!hydrated||pending}
      className={grouped?'w-8 p-0!':'size-8! p-0! hover:bg-muted'}
      onClick={async () => {
        setFailed(false)
        const save=async (signed:Profile)=>{
          setPending(true)
          try { await change('bookmark', slug, signed) } catch { setFailed(true) } finally { setPending(false) }
        }
        if (!profile) return enter(data=>{ if(!data.state.saved.includes(slug)) void save(data) })
        await save(profile)
      }}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.6L5 21Z" />
      </svg>
    </Bookmark>
  </>
}
