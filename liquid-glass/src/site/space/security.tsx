import { SwanSelect } from '@/site/controls/choice'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { localizedPath, type Locale } from '../i18n'
import { copyFor } from './lex'
import { words } from './words'
import { api, ApiIssue, useData, notifyPublication } from './model'
import { clearOtherDrafts } from './lab-draft'
import { Dialog } from './preview'
import { Icon } from './controls'
import { Action, DialogActions, PortalInput, Row, State, fields, useTask, shortDate, type Area, type Policy } from './portal'
import { BackupKey, recoveryWords, type Backup } from './recovery'
import './legal.css'

type Closure={graceHours:number;owner:boolean;canClose:boolean;blockers:{orders:number;payouts:number;reviews:number;cases:number;reports:number;balance:number;earnings:number;debt:number}}
type PendingClose={dueAt:number;graceHours:number;cancelToken:string;name?:string;account?:string}
type Security={address:string;verified:number|null;policy:Policy;sessions:number;recovery:Backup;closure?:Closure;demoResetCode?:string}
type CodeResult={ok?:boolean;demoCode?:string;resend?:number}
type CloseResult={ok:boolean;signedOut?:boolean;pending?:PendingClose}
const PENDING_KEY='swan:pending-close'
const safetyCopy={
  zh:{blockedRow:'存在未结事项，暂不能预约注销',readyRow:'提交后进入 24 小时冷静期，可撤销',blockedTitle:'请先处理以下事项',
    orders:'未完成或退款审核中的订单',payouts:'待复核的结算申请',reviews:'审核中的作品',cases:'未结束的版权、申诉或数据请求',reports:'未结束的举报或来源核查',
    positive:'尚有可结算收益，请先完成结算',negative:'存在待核对的负余额，请联系运营处理',cooling:'提交后立即撤销全部登录并停止公开访问。24 小时冷静期内可用撤销凭证或绑定邮箱验证码恢复，到期后永久删除个人内容并保留去标识财务记录。',coolingBound:'绑定邮箱时还需一次性验证码，未绑定邮箱时使用当前密码与用户名确认。',
    scheduled:'注销已预约',scheduledNote:'账号已停用，公开内容不再可见。冷静期结束前可以撤销。',token:'撤销凭证，仅显示一次，请妥善保存',undoNow:'立即撤销注销',returnLogin:'返回登录页',restored:'账号已恢复，请重新登录。',undoFailed:'撤销失败，请检查凭证是否已过期。',mailUndo:'用邮箱验证码撤销',mailUndoNote:'输入用户名和绑定邮箱，我们会向匹配账号发送一次性撤销码。',name:'用户名',email:'绑定邮箱',sendCancelCode:'发送撤销码',doCancel:'撤销注销',cancelIntro:'冷静期撤销',backToReset:'返回密码找回',copied:'撤销凭证已复制',
    disputesNote:'每项申请都有编号和状态时间线。证据通过公开 HTTPS 链接和文字提交，不接受直接上传文件，本站不承诺固定处理时限。',record:'申请编号',timeline:'处理时间线',noEvents:'等待受理',samePassword:'新密码不能与当前密码相同。',
    states:{open:'处理中',received:'已收到',withdrawn:'已撤回',hidden:'已下架核查',restored:'已恢复上架',answered:'已答复',rejected:'未通过',closed:'已结束'}},
  en:{blockedRow:'Unresolved items prevent scheduling deletion',readyRow:'Starts a 24-hour cancellation period',blockedTitle:'Resolve these items first',
    orders:'Unfinished or pending-refund orders',payouts:'Pending payout review',reviews:'Works awaiting review',cases:'Open rights, appeal or data requests',reports:'Open reports or source checks',
    positive:'Withdrawable earnings remain',negative:'A negative balance needs reconciliation',cooling:'Submitting ends every session and removes public access immediately. You can restore the account during the 24-hour period with the cancellation token or a code sent to the linked email. At expiry, personal content is deleted and financial records are de-identified.',coolingBound:'A linked email adds a one-time code. Without one, the current password and username confirmation are required.',
    scheduled:'Deletion scheduled',scheduledNote:'The account is disabled and public content is hidden. You can cancel before the period ends.',token:'Cancellation token, shown once. Store it safely.',undoNow:'Cancel deletion now',returnLogin:'Return to sign in',restored:'Account restored. Please sign in again.',undoFailed:'Could not cancel. Check whether the token has expired.',mailUndo:'Cancel with an email code',mailUndoNote:'Enter your username and linked email. A one-time cancellation code is sent only when they match a pending deletion.',name:'Username',email:'Linked email',sendCancelCode:'Send cancellation code',doCancel:'Cancel deletion',cancelIntro:'Cancel scheduled deletion',backToReset:'Back to password recovery',copied:'Cancellation token copied',
    disputesNote:'Each request has a reference number and status timeline. Submit evidence as a public HTTPS link plus text because direct file upload is unavailable. No fixed response deadline is promised.',record:'Reference',timeline:'Timeline',noEvents:'Awaiting intake',samePassword:'New password must be different from your current password.',
    states:{open:'In review',received:'Received',withdrawn:'Withdrawn',hidden:'Hidden for review',restored:'Restored',answered:'Answered',rejected:'Declined',closed:'Closed'}},
  ko:{blockedRow:'미해결 항목 때문에 탈퇴를 예약할 수 없습니다',readyRow:'24시간 숙려 기간이 시작됩니다',blockedTitle:'먼저 다음 항목을 처리하세요',
    orders:'미완료 또는 환불 심사 중 주문',payouts:'검토 대기 정산',reviews:'심사 중 작품',cases:'진행 중 권리·이의·데이터 요청',reports:'진행 중 신고 또는 출처 확인',
    positive:'정산 가능 수익이 남아 있습니다',negative:'조정이 필요한 음수 잔액이 있습니다',cooling:'제출하면 모든 세션이 즉시 종료되고 공개 접근이 차단됩니다. 24시간 동안 철회 토큰이나 연결 이메일 코드로 계정을 복구할 수 있습니다. 만료 후 개인 콘텐츠를 삭제하고 재무 기록은 비식별화합니다.',coolingBound:'연결 이메일이 있으면 일회용 코드를 확인합니다. 없으면 현재 비밀번호와 사용자 이름 확인이 필요합니다.',
    scheduled:'탈퇴가 예약되었습니다',scheduledNote:'계정이 비활성화되고 공개 내용이 숨겨졌습니다. 기간이 끝나기 전에 취소할 수 있습니다.',token:'철회 토큰은 한 번만 표시됩니다. 안전하게 보관하세요.',undoNow:'지금 탈퇴 취소',returnLogin:'로그인으로 돌아가기',restored:'계정이 복구되었습니다. 다시 로그인하세요.',undoFailed:'취소하지 못했습니다. 토큰이 만료되었는지 확인하세요.',mailUndo:'이메일 코드로 취소',mailUndoNote:'사용자 이름과 연결 이메일을 입력하세요. 예약된 탈퇴와 일치할 때만 일회용 코드를 보냅니다.',name:'사용자 이름',email:'연결 이메일',sendCancelCode:'취소 코드 보내기',doCancel:'탈퇴 취소',cancelIntro:'예약 탈퇴 취소',backToReset:'비밀번호 재설정으로 돌아가기',copied:'철회 토큰 복사됨',
    disputesNote:'각 요청에는 참조 번호와 진행 시간선이 있습니다. 파일 직접 업로드가 없으므로 공개 HTTPS 증빙 링크와 글로 제출하세요. 고정된 처리 기한은 약속하지 않습니다.',record:'참조 번호',timeline:'처리 시간선',noEvents:'접수 대기',samePassword:'새 비밀번호는 현재 비밀번호와 달라야 합니다.',
    states:{open:'처리 중',received:'접수됨',withdrawn:'철회됨',hidden:'숨김 검토',restored:'복구됨',answered:'답변됨',rejected:'기각됨',closed:'종료됨'}},
  ja:{blockedRow:'未解決の項目があるため退会を予約できません',readyRow:'24 時間の熟慮期間を開始できます',blockedTitle:'先に次の項目を解消してください',
    orders:'未完了または返金審査中の注文',payouts:'精算審査待ち',reviews:'審査中の作品',cases:'未完了の権利・異議・データ申請',reports:'未完了の通報または出所確認',
    positive:'精算可能な収益が残っています',negative:'確認が必要なマイナス残高があります',cooling:'送信すると全セッションが直ちに終了し、公開アクセスが止まります。24 時間は取消トークンまたは連携メールのコードで復元できます。期限後に個人内容を削除し、財務記録を匿名化します。',coolingBound:'連携メールがある場合は使い捨てコードを確認します。ない場合は現在のパスワードとユーザー名の確認が必要です。',
    scheduled:'退会を予約しました',scheduledNote:'アカウントは無効になり、公開内容は非表示です。期間終了前に取り消せます。',token:'取消トークンは一度だけ表示されます。安全に保管してください。',undoNow:'今すぐ退会を取り消す',returnLogin:'ログインへ戻る',restored:'アカウントを復元しました。もう一度ログインしてください。',undoFailed:'取り消せませんでした。トークンの期限を確認してください。',mailUndo:'メールコードで取り消す',mailUndoNote:'ユーザー名と連携メールを入力してください。予約済みの退会と一致した場合だけ使い捨てコードを送ります。',name:'ユーザー名',email:'連携メール',sendCancelCode:'取消コードを送る',doCancel:'退会を取り消す',cancelIntro:'予約済み退会の取消',backToReset:'パスワード再設定へ戻る',copied:'取消トークンをコピーしました',
    disputesNote:'各申請には受付番号と状態の経過があります。ファイル直接アップロードはないため、公開 HTTPS の証拠リンクと文章で送信してください。固定の回答期限は約束しません。',record:'受付番号',timeline:'処理経過',noEvents:'受付待ち',samePassword:'新しいパスワードは現在のパスワードと異なるものにしてください。',
    states:{open:'審査中',received:'受付済み',withdrawn:'取り下げ',hidden:'非公開審査',restored:'復元済み',answered:'回答済み',rejected:'却下',closed:'終了'}},
  tr:{blockedRow:'Çözülmemiş işlemler silme planlamasını engelliyor',readyRow:'24 saatlik iptal süresi başlar',blockedTitle:'Önce şu işlemleri tamamlayın',
    orders:'Tamamlanmamış veya iadesi incelenen siparişler',payouts:'İnceleme bekleyen ödemeler',reviews:'İncelemedeki eserler',cases:'Açık hak, itiraz veya veri talepleri',reports:'Açık bildirim veya kaynak kontrolleri',
    positive:'Çekilebilir kazanç kaldı',negative:'Mutabakat gerektiren eksi bakiye var',cooling:'Gönderildiğinde tüm oturumlar hemen kapanır ve genel erişim durur. 24 saat içinde iptal anahtarı veya bağlı e-posta koduyla hesabı geri alabilirsiniz. Süre bitince kişisel içerik silinir ve mali kayıtlar kimliksizleştirilir.',coolingBound:'Bağlı e-posta tek kullanımlık kod ister. Yoksa mevcut parola ve kullanıcı adı onayı gerekir.',
    scheduled:'Silme planlandı',scheduledNote:'Hesap devre dışı ve genel içerik gizli. Süre bitmeden iptal edebilirsiniz.',token:'İptal anahtarı bir kez gösterilir. Güvenle saklayın.',undoNow:'Silmeyi hemen iptal et',returnLogin:'Girişe dön',restored:'Hesap geri yüklendi. Lütfen tekrar giriş yapın.',undoFailed:'İptal edilemedi. Anahtarın süresini kontrol edin.',mailUndo:'E-posta koduyla iptal',mailUndoNote:'Kullanıcı adınızı ve bağlı e-postayı girin. Tek kullanımlık kod yalnız bekleyen silmeyle eşleşirse gönderilir.',name:'Kullanıcı adı',email:'Bağlı e-posta',sendCancelCode:'İptal kodu gönder',doCancel:'Silmeyi iptal et',cancelIntro:'Planlanan silmeyi iptal',backToReset:'Parola kurtarmaya dön',copied:'İptal anahtarı kopyalandı',
    disputesNote:'Her talebin bir referansı ve durum zaman çizelgesi vardır. Doğrudan dosya yükleme olmadığından kanıtı herkese açık HTTPS bağlantısı ve metinle gönderin. Sabit yanıt süresi taahhüt edilmez.',record:'Referans',timeline:'Zaman çizelgesi',noEvents:'Kabul bekleniyor',samePassword:'Yeni parola mevcut parolanızdan farklı olmalıdır.',
    states:{open:'İncelemede',received:'Alındı',withdrawn:'Geri çekildi',hidden:'İnceleme için gizli',restored:'Geri yüklendi',answered:'Yanıtlandı',rejected:'Reddedildi',closed:'Kapandı'}}}
type SafetyText=typeof safetyCopy['zh']
const copyTokenLabel:Record<Locale,string>={zh:'复制凭证',en:'Copy token',ko:'토큰 복사',ja:'トークンをコピー',tr:'Anahtarı kopyala'}
const formatMoment=(time:number,locale:Locale)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(time))
const readPending=():PendingClose|undefined=>{
  try{
    const value=JSON.parse(sessionStorage.getItem(PENDING_KEY)||'null') as PendingClose|null
    if(value&&typeof value.cancelToken==='string'&&Number.isFinite(value.dueAt)&&value.dueAt>Date.now())return value
    sessionStorage.removeItem(PENDING_KEY)
  }catch{/* Browser storage may be unavailable. */}
}
const savePending=(value:PendingClose|undefined)=>{try{if(value)sessionStorage.setItem(PENDING_KEY,JSON.stringify(value));else sessionStorage.removeItem(PENDING_KEY)}catch{/* Keep the token in component state. */}}

type RecoveryStep =
  | {kind:'email'|'key'|'cancel'|'done'|'restored'}
  | {kind:'verify';address:string;demoCode?:string;resendAt:number}
  | {kind:'cancelCode';name:string;address:string;demoCode?:string}

function EmailCode({locale,resendAt,busy,sending,resend}:{
  locale:Locale;resendAt:number;busy:boolean;sending:boolean;resend:()=>void
}){
  const c=recoveryWords(locale)
  const id=useId()
  const [seconds,tick]=useState(()=>Math.max(0,Math.ceil((resendAt-Date.now())/1000)))
  useEffect(()=>{
    const timer=window.setInterval(()=>{
      const left=Math.max(0,Math.ceil((resendAt-Date.now())/1000))
      tick(left)
      if(!left)window.clearInterval(timer)
    },1000)
    return ()=>window.clearInterval(timer)
  },[resendAt])
  return <div className="swan-recover-field">
    <div className="swan-recover-line">
      <label htmlFor={id}>{c.emailCode}</label>
      <button className="swan-recover-link" type="button" disabled={busy||seconds>0} onClick={resend}>
        {sending?c.sending:c.resend}{seconds>0&&<span> ({seconds}s)</span>}
      </button>
    </div>
    <PortalInput id={id} size="lg" name="code" inputMode="numeric" autoComplete="one-time-code"
      placeholder={c.codeHint} maxLength={6} pattern="[0-9]{6}" required readOnly={busy}/>
  </div>
}

export function Recover({locale,back}:{locale:Locale;back:()=>void}){
  const t=copyFor(locale),w=words(locale),c=recoveryWords(locale)
  const x=safetyCopy[locale] as SafetyText
  const {data,failed,retry}=useData<Policy>('/api/policy')
  const [step,show]=useState<RecoveryStep>({kind:'email'})
  const [pending,setPending]=useState<PendingClose>()
  const [problem,warn]=useState<{text:string;field?:string}>()
  const [busy,wait]=useState('')
  const request=useRef<AbortController|null>(null)
  const form=useRef<HTMLFormElement>(null)
  const complete=step.kind==='done'||step.kind==='restored'
  const cancel=step.kind==='cancel'||step.kind==='cancelCode'
  const offline=step.kind==='key'
  const sending=busy==='request'
  useEffect(()=>{setPending(readPending())},[])
  useLayoutEffect(()=>()=>{request.current?.abort()},[])
  useEffect(()=>{
    const field=form.current?.querySelector<HTMLElement>('input,.swan-recover-back')
    if(!field)return
    const box=field.closest('.swan-sign-in-body')
    if(box)box.scrollTop=0
    field.focus({preventScroll:true})
    const target=field.closest('[data-glass-host]')??field
    if(box&&target.getBoundingClientRect().bottom>box.getBoundingClientRect().bottom-12){
      target.scrollIntoView({block:'nearest'})
    }
  },[step,data?.email])
  function change(next:RecoveryStep){
    request.current?.abort()
    request.current=null
    warn(undefined);wait('');show(next)
  }
  function leave(){
    request.current?.abort()
    request.current=null
    back()
  }
  function invalid(field:string,text:string){
    warn({field,text})
    form.current?.querySelector<HTMLInputElement>('input[name="'+field+'"]')?.focus()
  }
  async function submit(action:string,payload:Record<string,string>){
    if(request.current)return
    const job=new AbortController()
    request.current=job
    warn(undefined);wait(action)
    try{
      const reply=await api<CodeResult>('/api/reset',{action,...payload},undefined,job.signal)
      if(job.signal.aborted||request.current!==job)return
      if(action==='request'){
        if(reply.ok!==true)throw Error()
        const seconds=typeof reply.resend==='number'&&Number.isSafeInteger(reply.resend)&&reply.resend>0?reply.resend:60
        show({kind:'verify',address:payload.address,demoCode:reply.demoCode,resendAt:Date.now()+seconds*1000})
      }else if(action==='cancelCloseCode'){
        show({kind:'cancelCode',name:payload.name,address:payload.address,demoCode:reply.demoCode})
      }else if(action==='cancelClose'){
        savePending(undefined);setPending(undefined);show({kind:'restored'})
      }else show({kind:'done'})
    }catch(error){
      if(job.signal.aborted||request.current!==job)return
      warn({text:error instanceof ApiIssue
        ?error.status===429?c.rateLimited:locale==='zh'?error.message:w.failed
        :w.failed})
    }finally{
      if(request.current===job){request.current=null;wait('')}
    }
  }
  const alert=problem&&<p role="alert" className="sp-bad">{problem.text}</p>
  const returnButton=<button type="button" className="swan-recover-back" onClick={leave}>{w.back}</button>
  const addressField=<label><span>{t.address}</span>
    <PortalInput size="lg" name="address" type="email" autoComplete="email" autoCapitalize="none"
      maxLength={254} required readOnly={!!busy} spellCheck={false}/></label>
  const nameField=<label><span>{c.name}</span>
    <PortalInput size="lg" name="name" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
      defaultValue={cancel?pending?.name:undefined} maxLength={32} minLength={2} required readOnly={!!busy}/></label>
  const passwordField=<label><span>{t.next}</span>
    <PortalInput size="lg" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128}
      placeholder={c.passwordHint} required readOnly={!!busy} aria-invalid={problem?.field==='password'||undefined}/></label>
  return <form ref={form} key={step.kind} className="sp-form sp-recover" aria-busy={!!busy}
    onInput={()=>warn(undefined)} onSubmit={event=>{
      const {name,address,code,password,again}=fields(event)
      if(busy||complete)return
      if(step.kind==='email'){
        if(data?.email)void submit('request',{address:address.trim()})
      }else if(step.kind==='cancel'){
        void submit('cancelCloseCode',{name,address:address.trim()})
      }else if(step.kind==='cancelCode'){
        void submit('cancelClose',{name:step.name,address:step.address,code})
      }else{
        if(!password.trim()||[...password].length<8)return invalid('password',c.badPassword)
        if(step.kind==='verify')void submit('reset',{address:step.address,code,password})
        else if(password!==again)invalid('again',c.mismatch)
        else void submit('recover',{name:name.normalize('NFKC').trim(),code,password})
      }
    }}>
    {pending&&step.kind==='email'&&<div className="sp-closure"><strong>{x.scheduled}</strong>
      <p>{x.scheduledNote} · {formatMoment(pending.dueAt,locale)}</p>
      {data?.email?<GlassButtonGroup orientation="vertical" aria-label={x.cancelIntro} disabled={!!busy} className="sp-group bg-surface text-foreground">
        <GlassButtonGroupItem onClick={()=>void submit('cancelClose',{token:pending.cancelToken})}>{x.undoNow}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem onClick={()=>change({kind:'cancel'})}>{x.mailUndo}</GlassButtonGroupItem>
      </GlassButtonGroup>:<Action plain disabled={!!busy} click={()=>void submit('cancelClose',{token:pending.cancelToken})}>{x.undoNow}</Action>}
    </div>}
    {complete?<p role="status">{step.kind==='restored'?x.restored:c.changed}</p>:
      cancel?<>{step.kind==='cancelCode'?<>
        <p role="status">{step.demoCode?t.testing+' · '+step.demoCode:t.mailSent}</p>
        <label><span>{t.code}</span>
          <PortalInput size="lg" name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required readOnly={!!busy}/></label>
      </>:<><p className="sp-direct">{x.mailUndoNote}</p>{nameField}{addressField}</>}
        {alert}
        <Action disabled={!!busy}>{step.kind==='cancelCode'?x.doCancel:x.sendCancelCode}</Action>
      </>:offline?<>
        <p className="sp-direct">{c.approval} {data?.contact}</p>
        {nameField}
        <label><span>{c.savedKey}</span>
          <PortalInput size="lg" name="code" type="password" autoComplete="off" minLength={24} maxLength={72}
            spellCheck={false} readOnly={!!busy} required/></label>
        {passwordField}
        <label><span>{c.repeat}</span>
          <PortalInput size="lg" name="again" type="password" autoComplete="new-password" minLength={8} maxLength={128}
            required readOnly={!!busy} aria-invalid={problem?.field==='again'||undefined}/></label>
        {alert}
        <Action disabled={!!busy}>{t.reset}</Action>
      </>:step.kind==='verify'?<>
        <div className="swan-recover-recipient">
          <span>{c.destination}</span><bdi>{step.address}</bdi>
          <button type="button" className="swan-recover-link" onClick={()=>change({kind:'email'})}>{c.changeAddress}</button>
        </div>
        <p role="status" className="sp-direct">{step.demoCode?t.testing+' · '+step.demoCode:c.checkEmail}</p>
        <EmailCode key={step.resendAt} locale={locale} resendAt={step.resendAt} busy={!!busy} sending={sending}
          resend={()=>{if(Date.now()>=step.resendAt)void submit('request',{address:step.address})}}/>
        {passwordField}
        {alert}
        <Action disabled={!!busy}>{t.reset}</Action>
      </>:<>
        {failed?<State locale={locale} failed retry={retry}/>:data&&!data.email?<p>{t.off}</p>:addressField}
        {alert}
        {(!data||data.email)&&!failed&&<Action disabled={!!busy||!data}>{sending?c.sending:c.getEmailCode}</Action>}
      </>}
    <div className="swan-recover-choices">
      {!complete&&(!offline||data?.email)&&<button type="button" className="swan-recover-link"
        onClick={()=>change({kind:offline||cancel?'email':'key'})}>{cancel?x.backToReset:offline?c.mail:c.offline}</button>}
      {returnButton}
    </div>
  </form>
}

type Mode='email'|'change'|'export'|'close'
export function AccountSafety({locale,desk,refresh}:Area){
  const t=copyFor(locale),w=words(locale)
  const x=safetyCopy[locale] as SafetyText
  const [refreshAccount,tick]=useState(0)
  const {data,...status}=useData<Security>('/api/account',refreshAccount)
  const [mode,open]=useState<Mode>()
  const {run,busy,message,clear}=useTask(locale)
  const [sent,show]=useState<CodeResult>()
  const [address,setEmail]=useState('')
  const [pending,setScheduled]=useState<PendingClose>()
  const [restoredFor,markRestored]=useState<string>()
  const [copied,markCopied]=useState(false)
  const [samePassword,markSamePassword]=useState(false)
  const mounted=useRef(true)
  const activeAccount=useRef(desk.user.id)
  activeAccount.current=desk.user.id
  useEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  const scheduled=mode==='close'&&pending?.account===desk.user.id?pending:undefined
  const restored=mode==='close'&&restoredFor===desk.user.id
  useEffect(()=>{
    if(!data?.policy.demo||!data.verified||mode||desk.user.role==='owner')return
    const reload=()=>{if(document.visibilityState==='visible')tick(n=>n+1)}
    const timer=window.setInterval(reload,30000)
    window.addEventListener('focus',reload)
    return ()=>{window.clearInterval(timer);window.removeEventListener('focus',reload)}
  },[data?.policy.demo,data?.verified,mode,desk.user.role])
  if(!data)return <State locale={locale} {...status}/>
  function pick(next?:Mode){
    // Unscoped records from older versions are still usable by signed-out Recover.
    const record=next==='close'?readPending():undefined
    setScheduled(record?.account===desk.user.id?record:undefined)
    open(next);clear();show(undefined);setEmail('');markCopied(false);markRestored(undefined);markSamePassword(false)
  }
  const codeMode=mode==='email'||(mode==='close'&&data.address)
  const closeState=data.closure?.blockers
  const blockers=closeState?[
    closeState.orders>0&&x.orders,closeState.payouts>0&&x.payouts,closeState.reviews>0&&x.reviews,
    closeState.cases>0&&x.cases,closeState.reports>0&&x.reports,
    closeState.balance>0&&x.positive,closeState.balance<0&&x.negative
  ].filter((item):item is string=>typeof item==='string'):[]
  const cannotClose=!!data.closure&&!data.closure.canClose
  const blocked=mode==='close'&&cannotClose
  const controls=(key:Mode)=><Action plain disabled={key==='email'&&!data.policy.email} click={()=>pick(key)}>{t[key]}</Action>
  const returnLogin=()=>location.replace(localizedPath('/',locale)+'?login=1')
  const dialogClose=()=>{
    if(busy)return
    if(restored||scheduled){if(scheduled)savePending(scheduled);returnLogin()}else pick()
  }
  function undoClose(){
    if(!scheduled||busy)return
    void run(async()=>{
      await api('/api/reset',{action:'cancelClose',token:scheduled.cancelToken})
      savePending(undefined);setScheduled(undefined);markRestored(desk.user.id)
    },x.restored)
  }
  function copyToken(){
    if(!scheduled)return
    void navigator.clipboard?.writeText(scheduled.cancelToken).then(()=>markCopied(true)).catch(()=>{})
  }
  return <>
    <div className="sp-account sn-panel">
      <div className="sp-panel sp-settings" data-closable={desk.user.role!=='owner'||undefined}>
        <Row title={t.address} info={data.address?data.address+' · '+t.verified:data.policy.email?t.email:t.off}>{controls('email')}</Row>
        <Row title={t.change} info={t.forgot+' '+t.email}>{controls('change')}</Row>
        <Row title={t.privacy} info={data.policy.operator||'Swan UI'}><a className="sp-link" href={localizedPath('/privacy',locale)}>{t.legal}<Icon name="forward" size={14}/></a></Row>
        <Row title={t.export} info="JSON">{controls('export')}</Row>
      {desk.user.role!=='owner'&&<Row title={t.close} info={cannotClose?x.blockedRow:x.readyRow}>{controls('close')}</Row>}
      </div>
      {desk.user.role!=='owner'&&data.recovery&&<BackupKey locale={locale} account={desk.user.id}
        detail={data.recovery} reload={status.retry} inbox={data.demoResetCode}/>}
    </div>
    {mode&&<Dialog title={restored?x.cancelIntro:scheduled?x.scheduled:t[mode]} onClose={dialogClose}>
      {restored?<div className="sp-closure sp-pending" role="status">
        <strong>{x.restored}</strong>
        <GlassButton size="sm" onClick={returnLogin}>{x.returnLogin}</GlassButton>
      </div>:scheduled?<div className="sp-closure sp-pending">
        <strong>{x.scheduledNote}</strong>
        <p>{formatMoment(scheduled.dueAt,locale)} · {scheduled.graceHours} h</p>
        <label>{x.token}<code className="sp-token">{scheduled.cancelToken}</code></label>
        <GlassButtonGroup orientation="vertical" aria-label={x.scheduled} tempo="quick" className="sp-closure-actions sp-group bg-surface text-foreground">
          <GlassButtonGroupItem onClick={copyToken}>{copied?x.copied:copyTokenLabel[locale]}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem disabled={busy} onClick={undoClose}>{x.undoNow}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem onClick={returnLogin}>{x.returnLogin}</GlassButtonGroupItem>
        </GlassButtonGroup>
        {message}
      </div>:<form className="sp-form sp-account-form" onSubmit={event=>{
        const values=fields(event)
        if(mode==='change'&&values.next===values.password){
          markSamePassword(true)
          return
        }
        markSamePassword(false)
        const requestAccount=desk.user.id
        void run(async()=>{
          if(codeMode&&!sent){
            show(await api<CodeResult>('/api/account',{action:mode==='email'?'bindCode':'closeCode',address,password:values.password},requestAccount))
            return
          }
          if(mode==='export'){
            const json=await api('/api/account',{action:'export',password:values.password},requestAccount)
            const url=URL.createObjectURL(new Blob([JSON.stringify(json,null,2)],{type:'application/json'}))
            const a=document.createElement('a')
            a.href=url;a.download='swan-ui-data.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
          }else{
            const result=await api<CloseResult>('/api/account',{...values,address,understood:values.understood==='on',action:mode==='email'?'bind':mode==='change'?'password':'close'},requestAccount)
            if(mode==='close'){
              if(result.pending){
                const pending={...result.pending,name:desk.user.name,account:requestAccount}
                savePending(pending);setScheduled(pending)
              }
              return
            }
            if(mode==='change'){
              if(!mounted.current||activeAccount.current!==requestAccount)return
              clearOtherDrafts(null)
              try{notifyPublication()}catch{/* Keep successful password change sign-out unaffected when broadcast is unavailable. */}
              location.replace(localizedPath('/',locale)+'?login=1')
              return
            }
            status.retry()
            await refresh()
          }
          pick()
        })
      }}>
        {mode==='close'&&(blocked?<div role="alert" className="sp-closure">
          <strong>{x.blockedTitle}</strong>
          <ul>{blockers.map(item=><li key={item}>{item}</li>)}</ul>
        </div>:<div className="sp-closure">
          <p>{x.cooling}</p>
          <p>{x.coolingBound}</p>
        </div>)}
        {mode==='email'&&<label>{t.address}<PortalInput required type="email" autoComplete="email" value={address} onChange={e=>{setEmail(e.target.value);show(undefined)}}/></label>}
        {!blocked&&<label>{t.current}<PortalInput required type="password" name="password" autoComplete="current-password" maxLength={128} onInput={()=>markSamePassword(false)}/></label>}
        {mode==='change'&&<label>{t.next}<PortalInput required type="password" name="next" autoComplete="new-password" minLength={8} maxLength={128} aria-invalid={samePassword||undefined} onInput={()=>markSamePassword(false)}/></label>}
        {!blocked&&sent&&<><p role="status">{sent.demoCode?t.testing+' · '+sent.demoCode:t.mailSent}</p>
          <label>{t.code}<PortalInput name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required/></label></>}
        {!blocked&&mode==='close'&&(!codeMode||sent)&&<>
          <label>{t.confirm} · {desk.user.name}<PortalInput name="confirm" required autoComplete="off"/></label>
          <label className="sp-consent"><input type="checkbox" name="understood" required/>{t.danger}</label></>}
        {samePassword?<p role="alert" className="sp-feedback sp-bad">{x.samePassword}</p>:message}
        <footer><DialogActions label={t[mode]} disabled={busy} secondary={blocked?w.back:w.cancel} onSecondary={()=>pick()}
          primary={blocked?undefined:codeMode&&!sent?t.getCode:t[mode]} danger={mode==='close'&&(!codeMode||!!sent)}/></footer>
      </form>}
    </Dialog>}
  </>
}

type CaseEvent={state:string;actor:string;note:string;time:number}
type RequestRow={id:string;number:string;status:string;subject:string;sent:number;closed:number|null;kind:'privacy'|'copyright'|'appeal';resolution:string;outcome:string;timeline:CaseEvent[]}
export function Disputes({locale,desk,workId,privacyCase}:Area&{workId?:string;privacyCase?:boolean}){
  const t=copyFor(locale),w=words(locale)
  const x=safetyCopy[locale] as SafetyText
  const {data,...status}=useData<{items:RequestRow[]}>('/api/rights')
  const [kind,choose]=useState<'copyright'|'appeal'|'privacy'>(privacyCase?'privacy':'copyright')
  const [copied,markCopied]=useState('')
  const {run,busy,message}=useTask(locale)
  const hidden=desk.works.filter(a=>a.published&&a.hidden)
  function update(body:object,reset?:()=>void) {
    void run(async()=>{await api('/api/rights',body,desk.user.id);reset?.();status.retry()},t.saved)
  }
  function copyReference(item:RequestRow){
    void navigator.clipboard?.writeText(item.id).then(()=>markCopied(item.id)).catch(()=>{})
  }
  return <div className="sp-split">
    <form className="sp-panel sp-form sp-request" onSubmit={event=>{
      const form=event.currentTarget
      const body=fields(event)
      update({...body,kind,action:'submit',confirm:body.confirm==='on'},()=>form.reset())
    }}>
      <GlassTabs className="sp-request-kind" aria-label={t.rights} value={kind} onValueChange={choose}
        options={(['copyright','appeal','privacy'] as const).map(value=>({value,label:value==='privacy'?t.privacyCase:t[value]}))}/>
      <a className="sp-link" target="_blank" rel="noopener" href={localizedPath(kind==='privacy'?'/privacy':'/copyright',locale)}>{t.legal}<Icon name="out" size={14}/></a>
      <label>{t.subject}<PortalInput name="subject" maxLength={145} required/></label>
      {kind==='appeal'&&<label>{t.target}<SwanSelect name="work" required defaultValue=""><option value="">{hidden.length?t.target:w.empty}</option>
        {hidden.map(a=><option value={a.id} key={a.id}>{a.title}</option>)}</SwanSelect></label>}
      {kind==='copyright'&&<label>{t.target}<PortalInput name="work" key={workId} defaultValue={workId} placeholder="sw-… / ID" maxLength={130}/></label>}
      {kind!=='privacy'&&<label>{t.proof}<PortalInput name="evidence" type="url" required={kind==='copyright'} maxLength={650} placeholder="https://"/></label>}
      <label>{t.note}<textarea name="detail" rows={5} maxLength={1700} required/></label>
      <label className="sp-consent"><input name="confirm" type="checkbox" required/>{t.attest}</label>
      {message}<div className="sp-submit"><Action disabled={busy}>{t.send}</Action></div>
    </form>
    <div className="sp-panel sp-requests">
      <h3>{t.requests}</h3>
      <p className="sp-direct">{x.disputesNote}</p>
      {!data?<State locale={locale} {...status}/>:data.items.length?data.items.map(item=><article className="sp-case" key={item.id}>
        <header>
          <div><strong dir="auto">{item.subject}</strong><span className="sp-case-number">{x.record} #{item.number}</span></div>
          <button type="button" className="sp-link" onClick={()=>copyReference(item)}>
            {copied===item.id?<><Icon name="check" size={14}/>{recoveryWords(locale).copied}</>:<>
              <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
                <rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5V4a2 2 0 0 0-2-2H5a3 3 0 0 0-3 3v8a2 2 0 0 0 2 2h1"/>
              </svg>{x.record}
            </>}
          </button>
        </header>
        <p className="sp-case-meta">
          <time dateTime={new Date(item.sent).toISOString()}>{shortDate(item.sent,locale)}</time> · <span className="sp-case-state">{(x.states as Record<string,string>)[item.status]||item.status}</span>
          {!item.closed&&item.status==='open'&&x.states.open!==w.pending&&' · '+w.pending}
        </p>
        <div className="sp-case-timeline">
          <span>{x.timeline}</span>
          <ol className="sp-timeline">{item.timeline.length?item.timeline.map((event,index)=>
            <li key={index}><time dateTime={new Date(event.time).toISOString()}>{formatMoment(event.time,locale)}</time><strong>{(x.states as Record<string,string>)[event.state]||event.state}</strong>
              {event.note&&<p dir="auto">{event.note}</p>}</li>):<li><span>{x.noEvents}</span></li>}</ol>
        </div>
        {!item.closed&&item.status==='open'&&<button disabled={busy} className="sp-link" onClick={()=>update({action:'withdraw',id:item.id})}>{w.cancel}</button>}
      </article>):<p className="sp-case-empty"><Icon name="rights" size={21}/>{t.noOrder}</p>}
    </div>
  </div>
}
