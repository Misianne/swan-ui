import { useState } from 'react'
import type { Locale } from '../i18n'
import { api } from './model'
import { words } from './words'
import { copyFor } from './lex'
import { Dialog } from './preview'
import { Action, DialogActions, PortalInput, Row, fields, useTask } from './portal'

const messages = {
  methods:'用绑定邮箱或恢复码验证身份。|Verify your identity with your linked email or a saved recovery code.|연결된 이메일 또는 저장한 복구 코드로 본인 확인을 진행하세요.|登録したメールアドレスまたは保存済みのリカバリーコードで本人確認を行います。|Bağlı e-posta adresinizle veya sakladığınız kurtarma koduyla kimliğinizi doğrulayın.',
  getEmailCode:'获取验证码|Send code|인증 코드 받기|認証コードを送信|Kod gönder',
  emailCode:'邮箱验证码|Email code|이메일 인증 코드|メール認証コード|E-posta kodu',
  codeHint:'6 位数字|6 digits|숫자 6자리|6 桁の数字|6 rakam',
  destination:'接收邮箱|Send to|받는 주소|送信先|Alıcı adresi',
  changeAddress:'修改地址|Change address|주소 변경|アドレスを変更|Adresi değiştir',
  checkEmail:'若此邮箱已绑定账号，请查收验证码。验证码 10 分钟内有效。|If this email is linked to an account, check your inbox for a code valid for 10 minutes.|계정에 연결된 이메일이라면 받은편지함을 확인하세요. 코드는 10분간 유효합니다.|登録済みのアドレスに届く認証コードを入力してください。有効期限は 10 分です。|Bu adres bir hesaba bağlıysa gelen kutunuzu kontrol edin. Kod 10 dakika geçerlidir.',
  sending:'正在发送…|Sending…|전송 중…|送信中…|Gönderiliyor…',
  resend:'重新发送|Resend code|다시 받기|再送信|Tekrar gönder',
  savedKey:'已保存的恢复码|Saved recovery code|저장한 복구 코드|保存済みのリカバリーコード|Sakladığınız kurtarma kodu',
  passwordHint:'8–128 个字符|8–128 characters|8~128자|8～128 文字|8–128 karakter',
  badPassword:'密码需为 8–128 个字符，不能全为空格。|Use 8–128 characters with at least one non-space character.|공백 이외의 문자를 포함해 8~128자로 입력하세요.|空白以外の文字を含む 8～128 文字で入力してください。|Parolanız 8–128 karakter olmalı ve yalnızca boşluk içermemelidir.',
  rateLimited:'请求过于频繁，请稍后再试。|Too many attempts. Please try again later.|요청이 너무 많습니다. 잠시 후 다시 시도하세요.|しばらく待ってからもう一度お試しください。|Çok fazla istek gönderdiniz. Lütfen daha sonra tekrar deneyin.',
  changed:'新密码已保存，请重新登录。|Password saved. Sign in with your new password.|새 비밀번호가 저장되었습니다. 다시 로그인하세요.|新しいパスワードを保存しました。もう一度ログインしてください。|Yeni parolanız kaydedildi. Tekrar giriş yapın.',
  inbox:'演示收件箱|Demo inbox|데모 받은편지함|デモ受信箱|Demo gelen kutusu',
  sent:'仅供本账号使用，10 分钟内有效。|For this account only. Valid for 10 minutes.|이 계정 전용이며 10분 동안 유효합니다.|このアカウント専用です。10 分間有効です。|Yalnızca bu hesap için. 10 dakika geçerlidir.',
  offline:'用恢复码找回|Use a recovery code|복구 코드 사용|リカバリーコードで再設定|Kurtarma kodu kullan',
  mail:'用邮箱找回|Use email|이메일로 복구|メールで再設定|E-postayı kullan',
  name:'用户名|Username|사용자 이름|ユーザー名|Kullanıcı adı',
  key:'一次性恢复码|One-time recovery code|일회용 복구 코드|ワンタイムリカバリーコード|Tek kullanımlık kurtarma kodu',
  approval:'请先联系站长核验身份，获批后 15 分钟内输入恢复码。切勿向他人透露此码。|Contact the site owner to verify your identity. Enter your saved code here within 15 minutes of approval. Never share it.|사이트 관리자에게 본인 확인을 요청하세요. 승인 후 15분 안에 저장한 코드를 입력하세요. 누구에게도 코드를 공유하지 마세요.|運営者に本人確認を依頼し、承認後 15 分以内に保管済みのコードをここに入力します。コードは誰にも教えないでください。|Kimliğinizi doğrulatmak için site sahibiyle iletişime geçin. Onaydan sonra 15 dakika içinde sakladığınız kodu buraya girin. Kodu paylaşmayın.',
  note:'邮箱不可用时，可凭预先保存的恢复码和站长核验找回账号。|If you lose access to email, recover your account with a saved code and owner approval.|이메일을 사용할 수 없을 때 저장한 코드와 관리자 승인으로 계정을 복구합니다.|メールが使えない場合、事前に保管したコードと運営者の承認で復旧できます。|E-postaya erişemezseniz kayıtlı kod ve site sahibi onayıyla hesabınızı kurtarın.',
  generate:'生成恢复码|Generate code|코드 생성|コード発行|Kod oluştur',
  replace:'重新生成|Replace code|다시 생성|再発行|Kodu yenile',
  revoke:'撤销恢复码|Revoke code|코드 취소|コードを無効化|Kodu iptal et',
  manage:'管理恢复码|Manage code|코드 관리|コードを管理|Kodu yönet',
  expires:'有效期至|Expires|만료|有効期限|Geçerlilik sonu',
  approvalEnds:'验证已开放至|Approved until|승인 기한|承認期限|Onay bitişi',
  warning:'有效期 180 天，仅显示一次。重新生成、重置或修改密码、更换邮箱后，原码失效。|Shown once. Valid for 180 days. Generating a new code or changing your password or email invalidates the old code.|한 번만 표시되며 180일간 유효합니다. 코드를 다시 생성하거나 비밀번호 또는 이메일을 변경하면 무효가 됩니다.|表示は一度限りで、180 日間有効です。再発行やパスワード、メールアドレスの変更で無効になります。|Yalnızca bir kez gösterilir ve 180 gün geçerlidir. Yeni kod oluşturduğunuzda veya parola ya da e-posta adresini değiştirdiğinizde geçersiz olur.',
  confirmRevoke:'撤销后，原恢复码和本次核验授权都将失效。|Revoking the code also cancels any current approval.|취소하면 기존 코드와 현재 승인이 모두 무효가 됩니다.|このコードと現在の承認の両方が無効になります。|Bu işlem kodu ve varsa etkin onayı iptal eder.',
  store:'请离线保存，勿发给他人，站长也不需要此码。|Store it offline. Never share it, even with the site owner.|오프라인으로 보관하고 관리자에게도 공유하지 마세요.|オフラインで保管し、運営者にも教えないでください。|Çevrimdışı saklayın. Site sahibiyle bile paylaşmayın.',
  copy:'复制恢复码|Copy code|코드 복사|コードをコピー|Kodu kopyala',
  copied:'已复制|Copied|복사됨|コピーしました|Kopyalandı',
  saved:'我已保存|I saved it|저장했습니다|保存しました|Kaydettim',
  repeat:'再次输入新密码|Repeat new password|새 비밀번호 다시 입력|新しいパスワードを再入力|Yeni parolayı doğrula',
  mismatch:'两次输入的密码不一致。|Passwords differ.|비밀번호가 일치하지 않습니다.|パスワードが一致しません。|Parolalar eşleşmiyor.',
}
export const recoveryWords=(locale:Locale)=>{
  const index={zh:0,en:1,ko:2,ja:3,tr:4}[locale]
  return Object.fromEntries(Object.entries(messages).map(([key,text])=>[key,text.split('|')[index]])) as Record<keyof typeof messages,string>
}

type Backup={issued:number|null;expiry:number|null;authorized:number|null}
type KeyRecord={key:string;expiry:number}
type Props={locale:Locale;account:string;detail:Backup;reload:()=>void;inbox?:string}
export function BackupKey({locale,account,detail,reload,inbox}:Props){
  const t=copyFor(locale),w=words(locale),c=recoveryWords(locale)
  const [mode,open]=useState<'issue'|'revoke'>()
  const [record,show]=useState<KeyRecord>()
  const [copied,copy]=useState(false)
  const {run,busy,message,clear}=useTask(locale)
  const fmt=(value:number)=>new Date(value).toLocaleString(locale,{dateStyle:'medium',timeStyle:'short'})
  const close=()=>{
    if(busy)return
    open(undefined);show(undefined);copy(false);clear()
    if(record)reload()
  }
  return <div className="sp-panel sc-keys">
    {inbox&&<Row title={c.inbox} info={c.sent}><code>{inbox}</code></Row>}
    <Row title={c.key} info={detail.authorized?c.approvalEnds+' '+fmt(detail.authorized):detail.expiry?c.expires+' '+fmt(detail.expiry):c.note}>
      <Action plain click={()=>open('issue')}>{detail.expiry?c.manage:c.generate}</Action>
    </Row>
    {mode&&<Dialog title={mode==='issue'?c.key:c.revoke} onClose={close}>
      {record?<div className="sp-form sc-backup sc-issued">
        <p>{c.store}</p><code>{record.key}</code>
        <p>{c.expires} {fmt(record.expiry)}</p>{message}
        <footer><DialogActions label={c.key} disabled={busy} primary={c.saved} onPrimary={close}
          secondary={copied?c.copied:c.copy} onSecondary={()=>void run(async()=>{
            await navigator.clipboard.writeText(record.key)
            copy(true)
          })}/></footer>
      </div>:<form className="sp-form sc-backup" onSubmit={e=>{
        const {password}=fields(e)
        void run(async()=>{
          if(mode==='issue')show(await api<KeyRecord>('/api/account',{action:'recoveryKey',password},account))
          else {
            await api('/api/account',{action:'revokeKey',password},account)
            open(undefined);reload()
          }
        })
      }}>
        <p>{mode==='issue'?c.warning:c.confirmRevoke}</p>
        <label>{t.current}<PortalInput required name="password" type="password" autoComplete="current-password" maxLength={128}/></label>
        {message}
        <footer>
          {detail.expiry&&mode==='issue'&&<button type="button" disabled={busy} className="sp-link sp-bad" onClick={()=>{clear();open('revoke')}}>{c.revoke}</button>}
          <DialogActions label={c.key} disabled={busy} secondary={w.cancel} onSecondary={close}
            primary={mode==='revoke'?c.revoke:detail.expiry?c.replace:c.generate} danger={mode==='revoke'}/>
        </footer>
      </form>}
    </Dialog>}
  </div>
}
export type {Backup}
