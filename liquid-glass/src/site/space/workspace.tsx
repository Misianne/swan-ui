import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { clearOtherDrafts } from './lab-draft'
import { HugeiconsIcon } from '@hugeicons/react'
import { Moon02Icon, Sun01Icon, Logout01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator } from '@/components/liquid-glass/glass-dropdown-menu'
import { brand, localizedPath, localeFromParam, LOCALES, LOCALE_KEY, type Locale } from '../i18n'
import { dashboardLocaleUrl } from './workspace-locale'
import { turnTheme, useTheme, warmTheme } from '../theme'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { GlobeIcon, PreferenceContent, PreferenceTriggers, TypographyPanel, useCompactWorkspace } from '../typography-menu'
import { UI } from '../ui'
import { SignIn } from '../sign-in'
import { useWalkthrough } from '../walkthrough'
import { usePublication } from '../publication'
import { api, ApiIssue, communityName, watchWorkspaceWrites, workspaceName, type Desk } from './model'
import { words } from './words'
import { Avatar } from './preview'
import { Icon } from './controls'
import { Library } from './library'
import { Studio } from './studio'
import { Editor } from './editor'
import { PersonalHome } from './personal'
import { personal } from './portal'
import { ProjectBoards } from './project-board'
import { PublicProjectBoard } from './project-board-public'
import { boardWords } from './project-board-words'
import { copyFor } from './lex'
import './workspace.css'

const tabs=['saved','recent','works'] as const
const expiredNotice:Record<Locale,string>={
  zh:'登录已失效，更改未保存。请重新登录后再试。',
  en:'Your session expired. Your changes were not saved. Sign in again and retry.',
  ja:'ログインの有効期限が切れたため、変更は保存されませんでした。再度ログインしてお試しください。',
  ko:'로그인 세션이 만료되어 변경 사항이 저장되지 않았습니다. 다시 로그인한 후 시도해 주세요.',
  tr:'Oturumunuz sona erdi. Değişiklikler kaydedilmedi. Tekrar giriş yapıp yeniden deneyin.',
}
const verificationFailed:Record<Locale,string>={
  zh:'无法确认当前账号，更改未保存。请重试以核对登录状态。',
  en:'We couldn’t verify your account. Your changes were not saved. Retry to check your sign-in status.',
  ja:'アカウントを確認できなかったため、変更は保存されませんでした。再試行してログイン状態を確認してください。',
  ko:'계정을 확인할 수 없어 변경 사항이 저장되지 않았습니다. 다시 시도해 로그인 상태를 확인해 주세요.',
  tr:'Hesabınız doğrulanamadı. Değişiklikler kaydedilmedi. Oturum durumunu kontrol etmek için tekrar deneyin.',
}
const identityCheck:Record<Locale,[string,string]>={
  zh:['正在确认当前账号…','暂时无法确认当前账号，请重试。'],
  en:['Checking your account…','We couldn’t verify your account. Please try again.'],
  ja:['アカウントを確認しています…','アカウントを確認できませんでした。もう一度お試しください。'],
  ko:['계정을 확인하는 중입니다…','계정을 확인할 수 없습니다. 다시 시도해 주세요.'],
  tr:['Hesabınız doğrulanıyor…','Hesabınız doğrulanamadı. Lütfen tekrar deneyin.'],
}
type DeskState=Desk|null|'expired'|{checking:Desk}
const guest=(current?:DeskState)=>current==='expired'||(current&&'checking' in current)?'expired':null
const ownsDesk=(current:DeskState|undefined,id?:string):current is Desk=>
  !!current&&current!=='expired'&&'user' in current&&current.user.id===id
type Tab=typeof tabs[number]
function getRoute(){
  const hash=location.hash.slice(1)
  const query=new URLSearchParams(location.search)
  const boardParam=query.get('board')||''
  const boardToken=boardParam && boardParam.length<=96?boardParam:undefined
  const edit=hash.match(/^edit=(sw-[a-f0-9]{20})$/)?.[1]
  const remix=hash.match(/^remix=(sw-[a-f0-9]{20})$/)?.[1]
  const make=hash==='new'||!!edit||!!remix
  const boards=hash==='boards'
  const tab:Tab=make?'works':tabs.find(key=>key===hash)??'saved'
  const stats=hash.match(/^stats=(sw-[a-f0-9]{20})$/)?.[1]
  const workId=stats??hash.match(/^rights=(sw-[a-f0-9]{20})$/)?.[1]
  const privacyCase=hash==='rights-privacy'
  const support=/^(?:suggest|feedback(?:=[a-f0-9]{20}|-new(?:=.{1,580})?)?)$/.test(hash)
  const area=personal.find(x=>x===(support?'feedback':stats?'stats':workId||privacyCase?'rights':hash))
  return {tab,make,boards,edit,remix,area,workId,privacyCase,boardToken}
}

export function Workspace() {
  const [locale,setLocale]=useState<Locale>('zh')
  const [result,setDesk]=useState<DeskState>()
  const expired=result==='expired'
  const sessionDesk=expired?null:result
  const checking=!!sessionDesk&&'checking' in sessionDesk
  const desk=checking?undefined:sessionDesk
  const libraryDesk=checking?sessionDesk.checking:desk
  const [pending,wait]=useState(false)
  const [error,say]=useState('')
  const [login,gate]=useState(false)
  // The editor upgrades a new/remix URL with replaceState after first save.
  // A subsequent explicit hash navigation must always open a fresh form.
  const [editorVisit,visit]=useState(0)
  const [route,go]=useState<ReturnType<typeof getRoute>>({tab:'saved',make:false,boards:false,edit:undefined,remix:undefined,area:undefined,workId:undefined,privacyCase:false,boardToken:undefined})
  const [theme]=useTheme()
  const userMenuId=useId()
  const narrow=useCompactWorkspace()
  const compact=!!desk&&narrow
  const [preferences,setPreferences]=useState(false)
  const [topMenu,setTopMenu]=useState<'user'|'language'|'type'>('user')
  const {generation}=usePublication()
  const demo=useWalkthrough()
  const version=useRef(0)
  const reading=useRef<AbortController|null>(null)
  const writing=useRef<AbortController|null>(null)
  const shield=useRef<HTMLDialogElement>(null)
  const verifying=useRef(false)
  const [covered,cover]=useState(false)
  const identity=libraryDesk?.user.id
  const t=words(locale)
  const home=localizedPath('/',locale)
  const link=(path:string)=>localizedPath(path,locale)

  // Close only after React has committed the verified account, even if a
  // fast response batched both changes to "covered" into a single render.
  useLayoutEffect(()=>{
    const dialog=shield.current
    if(!covered&&!verifying.current&&dialog?.open)dialog.close()
  },[covered,result])
  const verified=useCallback(()=>{
    verifying.current=false
    cover(false)
  },[])
  const refresh=useCallback(async()=>{
    if (writing.current) return
    const n=++version.current
    reading.current?.abort()
    const request=new AbortController()
    reading.current=request
    try {
      const response=await api<Desk|{user:null}>('/api/desk?optional=1',undefined,undefined,request.signal)
      if (n===version.current) {
        if(response.user===null)setDesk(guest)
        else if(typeof response.user?.id==='string'&&response.user.id){setDesk(response);gate(false)}
        else throw new Error('Missing workspace identity')
        verified()
        say('')
      }
    } catch(err) {
      if (n!==version.current) return
      if (err instanceof ApiIssue && err.status===401) { setDesk(guest);verified();say('') }
      else say(words(locale).failed)
    } finally {
      if (reading.current===request) reading.current=null
    }
  },[locale,verified])
  const recheck=useCallback(()=>{
    if(identity){
      verifying.current=true
      // Cover before starting the read. The native top layer blocks portals
      // and dialogs without remounting editors or losing the active field.
      const dialog=shield.current
      if(dialog&&!dialog.open)dialog.showModal()
      cover(true)
      say('')
    }
    void refresh()
  },[identity,refresh])
  useEffect(()=>{
    const selected=localeFromParam(new URLSearchParams(location.search).get('lang')||'')
    if(selected){
      setLocale(selected)
      try { localStorage.setItem(LOCALE_KEY, selected) } catch {}
    }else try { setLocale(localeFromParam(localStorage.getItem(LOCALE_KEY)??undefined)||'zh') } catch {}
    function read(){ go(getRoute());visit(n=>n+1);window.scrollTo({top:0,behavior:'instant'}) }
    function syncLocale(event:StorageEvent){
      if(event.key!==LOCALE_KEY&&event.key!==null)return
      const next=localeFromParam(event.newValue??undefined)
      if(next)applyLocale(next)
    }
    read()
    window.addEventListener('hashchange',read)
    window.addEventListener('storage',syncLocale)
    return ()=>{window.removeEventListener('hashchange',read);window.removeEventListener('storage',syncLocale)}
  },[])
  function switchLocale(next:Locale){
    applyLocale(next)
    try { localStorage.setItem(LOCALE_KEY, next) } catch {}
  }
  function applyLocale(next:Locale){
    setLocale(next)
    const current=location.pathname+location.search+location.hash
    const nextUrl=dashboardLocaleUrl(location.pathname,location.search,location.hash,next)
    if(nextUrl!==current)history.replaceState(history.state,'',nextUrl)
  }
  useEffect(()=>{
    document.documentElement.lang=locale
    document.title=workspaceName[locale]+' · '+brand(locale)
    void refresh()
    window.addEventListener('hashchange',refresh)
    return ()=>{version.current++;reading.current?.abort();window.removeEventListener('hashchange',refresh)}
  },[locale,refresh,generation])
  useEffect(()=>{
    // A tab can emit pageshow, visibilitychange and focus for one return.
    // Moving into the editor preview keeps focus inside this document tree.
    let away=!document.hasFocus()||document.visibilityState==='hidden'
    function leave(){
      away=document.visibilityState==='hidden'||!document.hasFocus()||document.activeElement?.tagName!=='IFRAME'
    }
    function activate(){
      if(!away||document.visibilityState==='hidden')return
      away=false
      recheck()
    }
    function visibility(){
      if(document.visibilityState==='hidden')away=true
      else activate()
    }
    function restore(event:PageTransitionEvent){
      if(!event.persisted)return
      if(!verifying.current)away=true
      activate()
    }
    window.addEventListener('blur',leave)
    window.addEventListener('focus',activate)
    window.addEventListener('pageshow',restore)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      window.removeEventListener('blur',leave)
      window.removeEventListener('focus',activate)
      window.removeEventListener('pageshow',restore)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[recheck])
  useEffect(()=>{
    if(!desk)return
    const ctrl=new AbortController()
    const tick=async()=>{
      if(document.visibilityState!=='visible'||writing.current||verifying.current)return
      try{
        const version=await api<{id:string;unread:number}|{user:null}>('/api/desk?summary=1&optional=1',undefined,undefined,ctrl.signal)
        if(ctrl.signal.aborted||verifying.current)return
        if(!('id' in version)||version.id!==desk.user.id)recheck()
        else if(version.unread!==desk.access.unread)void refresh()
      }catch{/* The next foreground check retries a dropped connection. */}
    }
    const timer=window.setInterval(tick,30000)
    return ()=>{ctrl.abort();window.clearInterval(timer)}
  },[desk,recheck,refresh])
  const account=desk?.user.id
  const rejected=useEffectEvent((status:401|409)=>{
    // A 409 can also mean a board revision conflict. Only a verified change
    // of account should replace the editor and its unsaved draft.
    if(status===409){void refresh();return}
    ++version.current
    reading.current?.abort()
    // A board request may outlive navigation to Saved and overlap a desk patch.
    if(writing.current){writing.current.abort();writing.current=null;wait(false)}
    setPreferences(false)
    verified()
    say('')
    setDesk(current=>ownsDesk(current,account)?'expired':current)
  })
  useLayoutEffect(()=>{if(account)return watchWorkspaceWrites(account,rejected)},[account])
  const patch=useCallback(async(body:Record<string,unknown>)=>{
    if (!account||writing.current||verifying.current) return false
    const request=new AbortController()
    writing.current=request
    let conflict=false
    ++version.current
    reading.current?.abort()
    wait(true)
    try {
      const next=await api<Desk>('/api/desk',body,account,request.signal)
      if(request.signal.aborted)return false
      setDesk(next)
      say('')
      return true
    } catch (err) {
      if(request.signal.aborted)return false
      if (err instanceof ApiIssue && err.status===401) {setDesk('expired');verified()}
      conflict=err instanceof ApiIssue&&err.status===409
      throw err
    } finally {
      if(writing.current===request){
        writing.current=null
        wait(false)
        // A duplicate folder name and an account change both return 409.
        // Release the write lock first. Recheck the account, never the write.
        if(conflict){
          setPreferences(false)
          say('')
          setDesk(current=>ownsDesk(current,account)?{checking:current}:current)
        }
        // Activation during a patch must wait for that write, then read once.
        if(conflict||verifying.current)void refresh()
      }
    }
  },[account,refresh,verified])
  useEffect(()=>{
    if(desk!==undefined)clearOtherDrafts(desk?.user.id??null)
  },[desk?.user.id,desk===undefined])
  async function session(action:'logout'|'demo'){
    if (pending||verifying.current) return
    ++version.current
    reading.current?.abort()
    wait(true)
    try{
      if (action==='logout'){
        await api('/api/logout',{},desk?.user.id)
        clearOtherDrafts(null)
        setDesk(null)
        location.replace(home)
      } else {
        if (!demo) return
        await api('/api/login',{preview:'creator'})
        await refresh()
      }
    } catch {say(t.failed)}
    finally{wait(false)}
  }
  const change=(hash:string)=>{location.hash=hash}
  const {tab,make,boards,edit,remix,area,workId,privacyCase,boardToken}=route
  const current=boards?'boards':area?'stats':tab
  const nav=useRef<HTMLElement>(null)
  useEffect(()=>{
    // Keep deep links visible on narrow screens without scrolling the document.
    const strip=nav.current
    const active=strip?.querySelector<HTMLAnchorElement>('[aria-current="page"]')
    if(!strip||!active)return
    const reveal=()=>{
      const edge=strip.getBoundingClientRect()
      const item=active.getBoundingClientRect()
      if(item.right>edge.right)strip.scrollLeft+=item.right-edge.right+8
      else if(item.left<edge.left)strip.scrollLeft-=edge.left-item.left+8
    }
    const resize=new ResizeObserver(reveal)
    resize.observe(strip)
    // A font or count change on an earlier link also moves the current one.
    for(const link of strip.children)resize.observe(link)
    return ()=>resize.disconnect()
  },[current,locale,desk?.user.id,make,boardToken])
  const c=copyFor(locale)
  const dark=theme==='dark'
  const bw=boardWords(locale)
  const ui=UI[locale]
  const preferenceTitle=ui.lang.label+' · '+ui.typography.label
  return <div className="ws-shell" lang={locale} onSubmitCapture={event=>{
    if(verifying.current){event.preventDefault();event.stopPropagation()}
  }}>
    <dialog className="ws-identity" ref={shield} aria-label={identityCheck[locale][0]}
      onCancel={event=>event.preventDefault()} onKeyDown={event=>event.stopPropagation()}>
      {covered&&error?<div>
        <p role="alert">{identityCheck[locale][1]}</p>
        <GlassButton size="sm" onClick={()=>{say('');void refresh()}}>{t.retry}</GlassButton>
      </div>:<p role="status">{identityCheck[locale][0]}</p>}
    </dialog>
    <header className="ws-top"><div>
      <a className="ws-brand" href={home} aria-label={brand(locale)}><img src="/swan.svg" width="29" height="29" alt=""/><span>{brand(locale)}</span></a>
      <nav>
        <GlassButtonGroup aria-label={brand(locale)} className="bg-surface text-foreground">
          <GlassButtonGroupItem asChild><a href={link('/components')}>{t.library}</a></GlassButtonGroupItem>
          <GlassButtonGroupItem asChild><a href={link('/community')}>{communityName[locale]}</a></GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem asChild><a href={link('/community?tab=hot')}><Icon name="hot"/>{t.hot}</a></GlassButtonGroupItem>
        </GlassButtonGroup>
      </nav>
      <div className="ws-top-right">
        {desk&&!make&&!boardToken&&<GlassButton size="sm" material="tinted" className="uc-primary ws-publish" icon={<Icon name="new"/>} onClick={()=>change('new')}>{t.newWork}</GlassButton>}
        <GlassDropdownMenu key={identity} tempo="quick" onPayloadChange={value=>setTopMenu(value==='type'?'type':value==='user'?'user':'language')}>
          <GlassButtonGroup aria-label={desk ? c.hub : preferenceTitle} size="md" tempo="quick" className="ws-account bg-surface text-foreground">
            {desk&&<GlassButtonGroupItem asChild>
              <a className="sp-bell ws-glass-icon" aria-label={desk.access.unread>0?c.inbox+' · '+desk.access.unread:c.inbox} data-swan-hint={c.inbox} href="#inbox">
                <Icon name="inbox"/>
                {desk.access.unread>0&&<span className="ws-bell-count" aria-hidden="true">{desk.access.unread>99?'99+':desk.access.unread}</span>}
              </a>
            </GlassButtonGroupItem>}
            {!compact&&<PreferenceTriggers locale={locale} workspace />}
            {!compact&&<GlassButtonGroupItem className="ws-theme ws-glass-icon ws-compact-hide" aria-label={t.dark} aria-pressed={dark} data-swan-hint={t.dark}
              onPointerEnter={warmTheme} onFocus={warmTheme} onClick={e=>turnTheme(dark?'light':'dark',e.currentTarget)}>
              <HugeiconsIcon icon={dark?Sun01Icon:Moon02Icon} size={17}/>
            </GlassButtonGroupItem>}
            {desk&&<GlassButtonGroupSeparator/>}
            {desk&&<GlassDropdownMenuTrigger asChild id={userMenuId} payload="user">
              <GlassButtonGroupItem aria-label={desk.user.name} className="ws-user"><Avatar name={desk.user.name} photo={desk.access.avatar}/><Icon name="down" size={13}/></GlassButtonGroupItem>
            </GlassDropdownMenuTrigger>}
          </GlassButtonGroup>
          {desk&&topMenu==='user'?<GlassDropdownMenuContent align="end" className="preference-menu">
            <GlassDropdownMenuItem onSelect={()=>change('profile')}><Icon name="profile" size={16}/>{c.profile}</GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={()=>change('security')}><Icon name="security" size={16}/>{c.security}</GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={()=>change('feedback')}><Icon name="feedback" size={16}/>{c.feedback}</GlassDropdownMenuItem>
            {desk.access.demo&&<GlassDropdownMenuItem onSelect={()=>change('wallet')}><Icon name="wallet" size={16}/>{c.wallet}</GlassDropdownMenuItem>}
            <GlassDropdownMenuSeparator/>
            <GlassDropdownMenuItem onSelect={()=>location.assign(link('/components'))}><Icon name="works" size={16}/>{t.library}</GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={()=>location.assign(link('/community'))}><Icon name="network" size={16}/>{communityName[locale]}</GlassDropdownMenuItem>
            <GlassDropdownMenuItem onSelect={()=>location.assign(link('/community?tab=hot'))}><Icon name="hot" size={16}/>{t.hot}</GlassDropdownMenuItem>
            {(desk.user.role==='owner'||desk.user.role==='editor'||demo)&&<GlassDropdownMenuItem onSelect={()=>location.assign(demo?'/admin#manage':'/admin')}><Icon name="stats" size={16}/>{t.admin}</GlassDropdownMenuItem>}
            {demo&&desk.user.role==='owner'&&<GlassDropdownMenuItem onSelect={()=>void session('demo')}><Icon name="play" size={16}/>{t.demo}</GlassDropdownMenuItem>}
            <GlassDropdownMenuSeparator/>
            {compact&&<GlassDropdownMenuItem className="ws-compact-theme" onSelect={()=>setPreferences(true)}><GlobeIcon />{preferenceTitle}</GlassDropdownMenuItem>}
            {compact&&<GlassDropdownMenuItem className="ws-compact-theme" onSelect={()=>turnTheme(dark?'light':'dark',document.querySelector('.ws-user')!)}><HugeiconsIcon icon={dark?Sun01Icon:Moon02Icon} size={16}/>{t.dark}</GlassDropdownMenuItem>}
            <GlassDropdownMenuItem onSelect={()=>void session('logout')}><HugeiconsIcon icon={Logout01Icon} size={16}/>{t.logout}</GlassDropdownMenuItem>
          </GlassDropdownMenuContent>:<PreferenceContent locale={locale} typography={topMenu==='type'} onLanguage={switchLocale} />}
        </GlassDropdownMenu>
      </div>
    </div></header>
    <Sheet open={preferences} onOpenChange={setPreferences}>
      <SheetContent side="bottom" aria-describedby={undefined} className="max-h-[90dvh] gap-4 overflow-y-auto rounded-t-3xl p-4"
        onCloseAutoFocus={event=>{
          event.preventDefault()
          document.querySelector<HTMLElement>('.ws-user')?.focus()
        }}>
        <div className="flex items-center justify-between gap-2 px-3">
          <SheetTitle>{preferenceTitle}</SheetTitle>
          <SheetClose asChild><GlassButton size="sm">{ui.nav.close}</GlassButton></SheetClose>
        </div>
        <div role="group" aria-label={ui.lang.label} className="grid grid-cols-2 gap-1.5 px-3">
          {LOCALES.map(l=><GlassButton key={l} size="sm" lang={l} aria-pressed={locale===l} onClick={()=>switchLocale(l)}
            className="min-h-10 text-ui aria-pressed:bg-primary aria-pressed:text-primary-foreground">{ui.lang[l]}</GlassButton>)}
        </div>
        <TypographyPanel locale={locale}/>
      </SheetContent>
    </Sheet>
    {!covered&&error&&<div className="ws-notice" role="alert">{checking?verificationFailed[locale]:error} <GlassButton size="sm" onClick={()=>{say('');void refresh()}}>{t.retry}</GlassButton></div>}
    {boardToken?<main className="ws-main ws-board-public-page"><PublicProjectBoard token={boardToken} locale={locale} account={desk?.user.id}/></main>:libraryDesk===undefined? <main className="ws-wait" aria-busy="true">{!error&&t.loading}</main>:!libraryDesk?
      <main className="ws-gate"><section>
        <div className="ws-gate-icon"><img src="/swan.svg" width="46" height="46" alt=""/></div>
        <h1 className="font-display">{make?t.newWork:area==='feedback'?location.hash==='#suggest'?c.suggest:c.feedback:workspaceName[locale]}</h1>
        {expired?<p role="alert">{expiredNotice[locale]}</p>:<p>{area==='feedback'?c.feedbackGate:[t.saved,t.recent,t.works].join(' · ')}</p>}
        {area==='feedback'&&<a className="sp-link" href={link('/privacy')}>{c.privacy}<Icon name="out" size={14}/></a>}
        <GlassButton autoFocus={expired} disabled={pending} material="tinted" className="uc-primary" onClick={()=>demo&&!expired?void session('demo'):gate(true)}>{demo&&!expired?t.demo:t.login}</GlassButton>
        {login&&<SignIn locale={locale} onClose={()=>gate(false)} onSuccess={()=>{gate(false);void refresh()}}/>}
      </section></main>:
      <main className={checking?'ws-wait':'ws-main'} aria-busy={checking&&!error||undefined} key={libraryDesk.user.id}>
        {checking&&!error&&t.loading}
        {desk&&(make?<Editor access={desk.access} key={editorVisit} id={edit} remix={remix} account={desk.user.id} locale={locale} finish={()=>{void refresh();change('works')}}/>:
          <>
            <div className="ws-me">
              <Avatar name={desk.user.name} photo={desk.access.avatar} size={50}/>
              <div><h1 className="font-display"><bdi>{desk.user.name}</bdi></h1><p>{workspaceName[locale]}{demo&&<span>Demo</span>}</p></div>
            </div>
            <nav ref={nav} className="ws-tabs" aria-label={workspaceName[locale]}>
              {tabs.map(key=><a key={key} href={'#'+key} aria-current={current===key?'page':undefined}><Icon name={key}/>{t[key]} <span>{desk[key].length}</span></a>)}
              <a href="#boards" aria-current={current==='boards'?'page':undefined}><Icon name="albums"/>{bw.nav}</a>
              <a href="#stats" aria-current={current==='stats'?'page':undefined}><Icon name="stats"/>{c.hub}</a>
            </nav>
            {boards?<ProjectBoards locale={locale} account={desk.user.id}/>:area?<PersonalHome key={privacyCase?'privacy':workId||area} privacyCase={privacyCase} tab={area} desk={desk} locale={locale} refresh={refresh} workId={workId}/>:tab==='works'?<Studio desk={desk} locale={locale} refresh={refresh}/>:null}
          </>)}
        {!make&&!boards&&!area&&tab!=='works'&&<Library key={tab} recent={tab==='recent'} desk={libraryDesk} suspended={checking} locale={locale} patch={patch} pending={pending}/>}
      </main>}
  </div>
}
