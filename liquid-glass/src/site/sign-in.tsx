'use client'

import { siteWrite } from './write-policy.ts'
import { Cancel01Icon, ViewIcon, ViewOffSlashIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import { GlassButton } from '@/components/liquid-glass'
import { GlassDialog, GlassDialogContent, GlassDialogDescription, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { localizedPath,type Locale } from './i18n'
import { Recover } from './space/security'
import { recoveryWords } from './space/recovery'
import { TemporaryPassword, temporaryWords, type TemporaryExit } from './space/temporary-password'
import { readTemporaryLogin, validSignInPassword, type TemporaryLogin } from './space/temporary-login'
import { copyFor } from './space/lex'
import { termsVersion } from './space/policy-version'
import { normalizeInvitation, readSignInResponse, responseIssue, type SignInIssue as Issue } from './sign-in-state'
import { usePublication } from './publication'
import { words } from './space/words'

const copy = {
  zh: {
    invite: '邀请码', invited: '当前仅限邀请注册，请填写站长提供的邀请码。', code: '邀请码无效、已过期或名额已用完。请联系邀请人。',
    disabled: '账号已停用，请联系站点管理员。', closed: '本站暂时关闭了新用户注册。',
    signInTitle: '登录天鹅 UI', createTitle: '创建天鹅 UI 账号',
    signInNote: '登录后，在工作台查看收藏和最近浏览。', createNote: '创建账号，保存喜欢的组件和网站案例。',
    username: '用户名', password: '密码', characters: '个字符', show: '显示密码', hide: '隐藏密码', close: '关闭',
    login: '登录', register: '注册并登录', loggingIn: '正在登录…', registering: '正在创建…',
    newHere: '还没有账号？', hasAccount: '已有账号？', create: '注册账号',
    badName: '用户名需为 2–32 个字符，可用汉字、字母、数字和 _ . @ -。',
    badPassword: '密码需为 8–128 个字符，且不能全为空格。',
    taken: '这个用户名已注册，请登录或更换用户名。', invalid: '用户名或密码不正确。',
    forbidden: '请从天鹅 UI 网站登录。', rateLimited: '操作过于频繁，请稍后再试。', unavailable: '暂时无法连接服务，请稍后再试。',
  },
  en: {
    invite: 'Invitation code', invited: 'Registration is by invitation. Enter the code you received.', code: 'This code is invalid, expired or full. Please contact your host.',
    disabled: 'This account is disabled. Contact the site administrator.', closed: 'Registration is temporarily closed.',
    signInTitle: 'Sign in to Swan UI', createTitle: 'Create a Swan UI account',
    signInNote: 'See your saved items and recent visits in your workspace.', createNote: 'Create an account to save components and websites.',
    username: 'Username', password: 'Password', characters: 'characters', show: 'Show password', hide: 'Hide password', close: 'Close',
    login: 'Sign in', register: 'Create account', loggingIn: 'Signing in…', registering: 'Creating account…',
    newHere: 'New to Swan UI?', hasAccount: 'Already have an account?', create: 'Create account',
    badName: 'Use 2–32 characters. Letters, numbers, and _ . @ - are allowed.',
    badPassword: 'Use 8–128 characters, including at least one non-space character.',
    taken: 'This username is taken. Sign in or choose a different name.', invalid: 'Incorrect username or password.',
    forbidden: 'Sign in from the Swan UI website.', rateLimited: 'Too many attempts. Please wait and try again.', unavailable: 'The service is unavailable. Please try again later.',
  },
  ja: {
    invite: '招待コード', invited: '現在は招待制です。受け取った招待コードを入力してください。', code: 'コードが無効、期限切れ、または定員に達しています。招待者にご確認ください。',
    disabled: 'このアカウントは停止されています。管理者にお問い合わせください。', closed: '新規登録は一時停止中です。',
    signInTitle: 'Swan UI にログイン', createTitle: 'Swan UI のアカウント作成',
    signInNote: 'マイページでお気に入りと閲覧履歴を確認できます。', createNote: 'アカウントを作成して、コンポーネントやサイト事例を保存できます。',
    username: 'ユーザー名', password: 'パスワード', characters: '文字', show: 'パスワードを表示', hide: 'パスワードを隠す', close: '閉じる',
    login: 'ログイン', register: '登録してログイン', loggingIn: 'ログイン中…', registering: '登録中…',
    newHere: '初めての方は', hasAccount: '登録済みの方は', create: '新規登録',
    badName: 'ユーザー名は文字、数字、_ . @ - を使って 2〜32 文字で入力してください。',
    badPassword: 'パスワードは空白以外の文字を含む 8〜128 文字で入力してください。',
    taken: '登録済みの名前です。ログインするか別の名前を選んでください。', invalid: 'ユーザー名またはパスワードが違います。',
    forbidden: 'Swan UI のサイトからログインしてください。', rateLimited: '試行回数が多すぎます。しばらくしてから再試行してください。', unavailable: 'サービスに接続できません。しばらくしてから再試行してください。',
  },
  ko: {
    invite: '초대 코드', invited: '현재 초대받은 분만 가입할 수 있어요. 초대 코드를 입력해 주세요.', code: '코드가 유효하지 않거나 기간 또는 인원 제한을 초과했어요. 초대한 분에게 문의해 주세요.',
    disabled: '계정이 비활성화되었습니다. 관리자에게 문의하세요.', closed: '현재 회원가입이 중단되었습니다.',
    signInTitle: 'Swan UI 로그인', createTitle: 'Swan UI 계정 만들기',
    signInNote: '작업 공간에서 저장한 항목과 최근 본 항목을 확인하세요.', createNote: '계정을 만들어 마음에 드는 컴포넌트와 웹사이트를 저장하세요.',
    username: '사용자 이름', password: '비밀번호', characters: '자', show: '비밀번호 표시', hide: '비밀번호 숨기기', close: '닫기',
    login: '로그인', register: '가입 후 로그인', loggingIn: '로그인 중…', registering: '계정 생성 중…',
    newHere: '계정이 없으신가요?', hasAccount: '이미 계정이 있으신가요?', create: '회원가입',
    badName: '이름은 문자, 숫자, _ . @ - 를 사용해 2~32자로 입력하세요.',
    badPassword: '공백이 아닌 문자를 포함해 8~128자로 입력하세요.',
    taken: '이미 사용 중인 이름입니다. 로그인하거나 다른 이름을 사용하세요.', invalid: '사용자 이름 또는 비밀번호가 올바르지 않습니다.',
    forbidden: 'Swan UI 사이트에서 로그인하세요.', rateLimited: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', unavailable: '서비스에 연결할 수 없습니다. 잠시 후 다시 시도하세요.',
  },
  tr: {
    invite: 'Davet kodu', invited: 'Şu anda yalnızca davetle kayıt olabilirsiniz. Size gönderilen kodu girin.', code: 'Kod geçersiz, süresi dolmuş veya kontenjanı dolu. Davet eden kişiyle görüşün.',
    disabled: 'Bu hesap devre dışı. Site yöneticisiyle iletişime geçin.', closed: 'Yeni kayıtlar geçici olarak kapalı.',
    signInTitle: 'Swan UI’ye giriş yap', createTitle: 'Swan UI hesabı oluştur',
    signInNote: 'Kaydettiklerini ve son görüntülediklerini panelinde gör.', createNote: 'Beğendiğin bileşenleri ve siteleri kaydetmek için hesap oluştur.',
    username: 'Kullanıcı adı', password: 'Parola', characters: 'karakter', show: 'Parolayı göster', hide: 'Parolayı gizle', close: 'Kapat',
    login: 'Giriş yap', register: 'Kaydol ve giriş yap', loggingIn: 'Giriş yapılıyor…', registering: 'Hesap oluşturuluyor…',
    newHere: 'Hesabın yok mu?', hasAccount: 'Zaten hesabın var mı?', create: 'Kaydol',
    badName: 'Kullanıcı adın 2–32 karakter olmalı. Harf, rakam ve _ . @ - kullanabilirsin.',
    badPassword: 'Parolan 8–128 karakter olmalı ve yalnızca boşluklardan oluşmamalı.',
    taken: 'Bu ad zaten kayıtlı. Giriş yap veya başka bir ad seç.', invalid: 'Kullanıcı adı veya parola yanlış.',
    forbidden: 'Swan UI sitesinden giriş yap.', rateLimited: 'Çok fazla deneme yapıldı. Lütfen biraz bekleyip tekrar dene.', unavailable: 'Hizmete ulaşılamıyor. Lütfen daha sonra tekrar dene.',
  },
}

// The dialog already frosts the page. Keep its fields opaque to avoid capturing the backdrop on input.
const signInField = {
  size: 'lg', material: 'tinted', className: 'w-full bg-surface text-foreground border border-border',
  clearable: false, optics: {shadow:.45,shadowOffset:.58,shadowSoftness:1.9},
} as const

const bookmarkNotice = {
  zh: {expired:'登录已过期。请用原账号重新登录，继续刚才的收藏操作。',changed:'当前账号已变更。请用原账号重新登录，继续刚才的收藏操作。'},
  en: {expired:'Your session expired. Sign back in with the same account to finish updating your saved items.',changed:'The account changed. Sign in with the original account to finish updating your saved items.'},
  ja: {expired:'セッションが切れました。元のアカウントで再ログインすると、お気に入りの変更を続けられます。',changed:'アカウントが変わりました。元のアカウントでログインすると、お気に入りの変更を続けられます。'},
  ko: {expired:'로그인이 만료됐어요. 같은 계정으로 다시 로그인하면 즐겨찾기 변경을 계속할 수 있어요.',changed:'계정이 변경됐어요. 원래 계정으로 로그인하면 즐겨찾기 변경을 계속할 수 있어요.'},
  tr: {expired:'Oturumunuz sona erdi. Kaydedilenleri güncellemek için aynı hesapla tekrar giriş yapın.',changed:'Hesap değişti. Kaydedilenleri güncellemek için önceki hesabınızla giriş yapın.'},
} as const

export function SignIn({ locale, notice, onClose, onSuccess }: { locale: Locale; notice?: import('./account-session').SessionNotice; onClose: () => void; onSuccess?: (data: import('./account').Profile) => void }) {
  const t = copy[locale]
  const labels=copyFor(locale)
  const [recover,help]=useState(false)
  const [temporary, setTemporary] = useState<TemporaryLogin>()
  const [returned, setReturned] = useState<TemporaryExit>()
  const { registration, inviteOnly, demo } = usePublication()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [register, setRegister] = useState(false)
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState<Issue | null>(null)
  const username = useRef<HTMLInputElement>(null)
  const secret = useRef<HTMLInputElement>(null)
  const invitation = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const badName = issue === 'badName' || issue === 'taken'
  const badPassword = issue === 'badPassword' || issue === 'invalid'

  useEffect(() => {
    setOpen(true)
  }, [])
  useLayoutEffect(() => () => {
    request.current?.abort()
    temporary?.cancel()
  }, [temporary])

  const leaveTemporary = useCallback((reason:TemporaryExit) => {
    temporary?.cancel()
    setTemporary(undefined)
    setReturned(reason)
  }, [temporary])

  useLayoutEffect(() => {
    if (!returned) return
    if (secret.current) secret.current.value = ''
    username.current?.focus()
  }, [returned])

  function close() {
    request.current?.abort()
    temporary?.cancel()
    setTemporary(undefined)
    setOpen(false)
  }

  function switchMode() {
    if (request.current) return
    setReturned(undefined)
    setVisible(false)
    setIssue(null)
    setRegister(!register)
    username.current?.focus()
  }

  function report(problem: Issue) {
    setIssue(problem)
    if (problem === 'badName' || problem === 'taken') username.current?.focus()
    if (problem === 'badPassword' || problem === 'invalid') secret.current?.focus()
    if (problem === 'code') {
      if (!invitation.current) window.dispatchEvent(new Event('swan-refresh-publication'))
      invitation.current?.focus()
    }
  }

  async function submit(form?:HTMLFormElement) {
    if (!open || request.current || recover || temporary) return
    if (register && (!registration || !form?.reportValidity())) return
    const preview=!form
    if (preview && (!demo || register))return
    const name = preview?'':username.current!.value.normalize('NFKC').trim()
    const password = preview?'':secret.current!.value
    if (!preview&&!/^[\p{L}\p{N}_.@-]{2,32}$/u.test(name)) return report('badName')
    if (!preview&&!validSignInPassword(password,demo,register)) return report('badPassword')

    const controller = new AbortController()
    request.current = controller
    setVisible(false)
    setPending(true)
    setIssue(null)
    setReturned(undefined)
    try {
      const response = await fetch(register ? '/api/register' : '/api/login', {
        method: 'POST', cache:'no-store',
        ...siteWrite,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(preview?{preview:'creator'}:{ name, password, ...(register && { consent: termsVersion }),
          ...(register && inviteOnly && {invitation:normalizeInvitation(invitation.current?.value)}) }),
        signal: controller.signal,
      })
      const parsed = await readSignInResponse(response)
      if (controller.signal.aborted || request.current !== controller) return
      if (!parsed.ok) return report(parsed.issue)
      const challenge = readTemporaryLogin(parsed.data)
      if (challenge) {
        if (secret.current) secret.current.value = ''
        if (register || preview || response.status !== 200 || challenge === 'invalid') {
          if (typeof challenge === 'object') challenge.cancel()
          return report('unavailable')
        }
        if (challenge === 'expired') setReturned('expired')
        else setTemporary(challenge)
        return
      }
      const data = parsed.data as import('./account').Profile | undefined
      if (!data?.user?.id || !data.user.name) return report(responseIssue(response.status))
      if (onSuccess) onSuccess(data)
      else location.replace('/dashboard')
    } catch {
      if (!controller.signal.aborted) report('unavailable')
    } finally {
      if (request.current === controller) {
        request.current = null
        if (!controller.signal.aborted) setPending(false)
      }
    }
  }

  return (
    <GlassDialog
      open={open}
      modal="trap-focus"
      onOpenChange={(next) => next ? setOpen(true) : close()}
      onOpenChangeComplete={(next) => { if (!next) onClose() }}
    >
      <GlassDialogContent className="swan-sign-in" tint={0.88} blur={17} initialFocus={() => username.current}>
        <div className="swan-sign-in-body"><div className="swan-sign-in-content">
          <div className="swan-sign-in-heading">
            <GlassDialogTitle>{temporary ? temporaryWords[locale].title : recover ? labels.reset : register ? t.createTitle : t.signInTitle}</GlassDialogTitle>
            <GlassButton size="sm" material="tinted" tempo="quick" className="size-9! p-0! bg-surface text-foreground" aria-label={t.close}
              onClick={close}>
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
            </GlassButton>
          </div>
          <GlassDialogDescription className="swan-sign-in-note">
            {temporary ? temporaryWords[locale].note : recover ? recoveryWords(locale).methods : register ? inviteOnly ? t.invited : t.createNote : notice ? bookmarkNotice[locale][notice] : t.signInNote}
          </GlassDialogDescription>
          {temporary?<TemporaryPassword locale={locale} login={temporary} finish={leaveTemporary}/>:
          recover?<Recover locale={locale} back={()=>help(false)}/>:<>
          {(returned==='expired'||returned==='changed')&&<p className="swan-sign-in-result" role={returned==='expired'?'alert':'status'}>
            {returned==='expired'?temporaryWords[locale].expired:recoveryWords(locale).changed}
          </p>}
          <form method="post" noValidate aria-busy={pending} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget)}} onInput={() => setIssue(null)}>
            <div>
              <label htmlFor={id + '-name'}>{t.username}</label>
              <GlassInput
                {...signInField} ref={username} id={id + '-name'} name="username"
                required readOnly={pending} spellCheck={false} autoCapitalize="off"
                autoComplete="username" placeholder={'2–32 ' + t.characters}
                aria-invalid={badName} aria-describedby={badName ? id + '-error' : undefined}
              />
            </div>
            <div>
              <div className="swan-password"><label htmlFor={id + '-password'}>{t.password}</label>
                {!register&&<button type="button" className="swan-auth-link" disabled={pending}
                  onClick={()=>{help(true);setIssue(null);setReturned(undefined)}}>{labels.forgot}</button>}</div>
              <GlassInput
                key={register ? 'new' : 'current'}
                {...signInField} ref={secret} id={id + '-password'} name="password"
                required readOnly={pending} type={visible ? 'text' : 'password'}
                autoComplete={register ? 'new-password' : 'current-password'} placeholder={demo&&!register?undefined:'8–128 ' + t.characters}
                spellCheck={false} autoCapitalize="off" autoCorrect="off"
                aria-invalid={badPassword} aria-describedby={badPassword ? id + '-error' : undefined}
                end={
                  <button
                    className="swan-sign-in-eye" type="button" disabled={pending}
                    aria-label={visible ? t.hide : t.show} onClick={() => setVisible(!visible)}
                  >
                    <HugeiconsIcon icon={visible ? ViewOffSlashIcon : ViewIcon} aria-hidden />
                  </button>
                }
              />
            </div>
            {register&&inviteOnly&&<div>
              <label htmlFor={id+'-invite'}>{t.invite}</label>
              <GlassInput {...signInField} ref={invitation} id={id+'-invite'} name="invitation"
                required readOnly={pending} maxLength={64} spellCheck={false} autoCapitalize="characters" autoComplete="off"
                placeholder="XXXXX-XXXXX-XXXXX-XXXXX" aria-invalid={issue==='code'}
                aria-describedby={issue==='code'?id+'-error':undefined}/>
            </div>}
            {register && (
              <div className="swan-consent">
                <input id={id + '-privacy'} required type="checkbox" name="privacy" disabled={pending} aria-labelledby={id + '-privacy-text'} />
                <span id={id + '-privacy-text'}>
                  <label htmlFor={id + '-privacy'}>{labels.consent}</label>{' '}
                  <a target="_blank" rel="noopener" href={localizedPath('/privacy', locale)}>{labels.privacy}</a>
                  {' · '}
                  <a target="_blank" rel="noopener" href={localizedPath('/copyright', locale)}>{labels.rights}</a>
                </span>
              </div>
            )}
            {((register && !registration) || issue) && <p className="swan-sign-in-error" id={id + '-error'} role="alert">{register && !registration ? t.closed : issue && t[issue]}</p>}
            <GlassButton type="submit" size="lg" material="tinted" tempo="quick" className="w-full bg-[#006de2] text-white dark:bg-[#0875e8]" disabled={pending || (register && !registration)}>
              {pending ? (register ? t.registering : t.loggingIn) : (register ? t.register : t.login)}
            </GlassButton>
            {demo&&!register&&<GlassButton type="button" onClick={()=>void submit()} size="lg" tint={0.88} disabled={pending} className="w-full">{words(locale).demo}</GlassButton>}
          </form>
          {(registration || register) && <div className="swan-sign-in-mode">
            {register ? t.hasAccount : t.newHere}
            <button type="button" className="swan-auth-link" disabled={pending}
              onClick={switchMode}>{register ? t.login : t.create}</button>
          </div>}
          </>}
        </div></div>
      </GlassDialogContent>
    </GlassDialog>
  )
}
