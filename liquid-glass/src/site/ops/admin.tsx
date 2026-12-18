import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Globe02Icon, ArrowUpRight01Icon, ArrowDown01Icon, Settings01Icon, Moon02Icon, Sun01Icon,
  UserGroupIcon, GridViewIcon, ChartLineData01Icon, Layers01Icon, Logout01Icon,
  Clock01Icon, RefreshIcon, Menu01Icon, Cancel01Icon, CheckmarkCircle02Icon,
  FileValidationIcon, ShieldUserIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { SwanArtwork } from '../swan/Artwork'
import { turnTheme, useTheme, warmTheme } from '../theme'
import { opsFetch, readOpsResponse, request } from './api'
import { createOpsSession, type AdminUser as User, type AdminView } from './session-state'
import { Analytics } from './analytics'
import { SitePreview } from './preview'
import { Invitations } from './invitations'
import Tables, { Identity } from './tables'
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem } from '@/components/liquid-glass/glass-dropdown-menu'
import { Review } from './review'
import { Platform } from './platform'
import { Roles } from './roles'
import { Quality } from './quality'
import './admin.css'
import { useWalkthrough } from '../walkthrough'

const roleNames:Record<string,string> = {
  owner:'站长', editor:'内容编辑', reviewer:'审核员', finance:'财务', support:'客服', auditor:'只读审计',
}
const legacyEditorPermissions = [
  'dashboard.read','analytics.read','audit.read','content.read','content.edit',
  'review.read','review.decide','trust.manage','quality.read','quality.note','quality.manage',
  'recommend.read','recommend.manage','support.read','support.manage',
]
const isOwner = (user:User) => user.role === 'owner' || !!user.roles?.includes('owner')
const isStaff = (user:User|null|undefined) => !!user &&
  (isOwner(user) || user.staff === true || user.role === 'editor' || !!user.roles?.length)
const permissionsOf = (user:User) => {
  if (isOwner(user)) return ['*']
  if (Array.isArray(user.permissions)) return user.permissions
  return user.role === 'editor' ? legacyEditorPermissions : []
}
const can = (user:User, permission:string) => {
  const list = permissionsOf(user)
  return list.includes('*') || list.includes(permission)
}
const canAny = (user:User, permissions:string[]) => permissions.some(permission => can(user, permission))
const roleLabel = (user:User) => {
  if (isOwner(user)) return '站长'
  const labels = (user.roles || []).map(id => roleNames[id]).filter(Boolean)
  return labels.length ? labels.join(' / ') : user.role === 'editor' ? '运营' : '运营'
}
const pages = {
  overview: ['运营总览', GridViewIcon, '查看站点的访问趋势、资源状态和最近操作。'],
  analytics: ['访问统计', ChartLineData01Icon, '按北京时间汇总，保留最近 90 天的匿名访问数据。'],
  review: ['投稿审核', CheckmarkCircle02Icon, '核对原创、二创与全球收录的署名和许可，处理作品举报。'],
  manage: ['平台运营', Globe02Icon, '发现全球设计，维护编辑精选，处理认证、版权与商业配置。'],
  resources: ['资源管理', Layers01Icon, '管理组件、网站案例与设计灵感在前台和 AI 目录中的展示。'],
  quality: ['内容质量', FileValidationIcon, '核对重复候选、来源许可、预览异常和人工可访问性记录。'],
  roles: ['角色权限', ShieldUserIcon, '查看团队职责、本人权限和最小权限矩阵。'],
  users: ['用户管理', UserGroupIcon, '查看账户状态，分配运营权限或暂停账户访问。'],
  audit: ['操作记录', Clock01Icon, '查看运营人员对账号、资源和网站配置的修改。'],
  settings: ['网站配置', Settings01Icon, '管理新用户注册、访问统计和全站公告。'],
} as const
export type Page = keyof typeof pages
const pageKeys = Object.keys(pages) as Page[]
const navigation = [
  { label:'数据', items:['overview','analytics'] },
  { label:'运营与内容', items:['review','manage','resources','quality'] },
  { label:'团队与设置', items:['roles','users','audit','settings'] },
] satisfies {label:string; items:Page[]}[]
const allowed = (key:Page, user:User) => {
  if (!isStaff(user)) return false
  if (isOwner(user)) return true
  if (key === 'overview') return can(user, 'dashboard.read')
  if (key === 'analytics') return can(user, 'analytics.read')
  if (key === 'review') return canAny(user, ['review.read', 'review.decide', 'trust.manage'])
  if (key === 'manage') return canAny(user, [
    'dashboard.read','content.read','content.edit','review.read','review.decide','trust.manage',
    'recommend.read','recommend.manage','support.read','support.manage',
    'finance.read','finance.manage','finance.settings',
  ])
  if (key === 'resources') return canAny(user, ['content.read', 'content.edit'])
  if (key === 'quality') return canAny(user, ['quality.read', 'quality.note', 'quality.manage'])
  if (key === 'roles') return true
  if (key === 'users') return canAny(user, ['members.read', 'members.manage'])
  if (key === 'audit') return can(user, 'audit.read')
  return can(user, 'settings.manage')
}
const queryPage = () => {
  const key = window.location.hash.slice(1).split('/')[0] as Page
  return pageKeys.includes(key) ? key : 'overview'
}

type Session = {user:User|null}
async function post(path:string, body:object, account?:string):Promise<Session> {
  const response = await opsFetch(path, {
    method:'POST', mode:'same-origin', redirect:'error',
    headers:{'Content-Type':'application/json', ...(account?{'X-Swan-Account':account}:{})}, body:JSON.stringify(body),
  })
  if (path === '/api/logout' && response.status === 401) return { user:null }
  return readOpsResponse<Session>(response, '请稍后重试')
}
function Brand() {
  return <a className="ops-brand" href="/" data-swan-hint="访问天鹅 UI"><img src="/swan.svg" alt="" width="30" height="30" />天鹅 UI</a>
}
function Gate({demo,user,expired,enter}:{demo:boolean;user:User|null;expired?:boolean;enter:(u:User|null)=>void}) {
  const [error,setError] = useState('')
  const [pending,setPending] = useState(false)
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    const fields = new FormData(e.currentTarget)
    try {
      const result = user&&!demo ? await post('/api/logout',{},user.id) : await post('/api/login',demo ? {
        preview:'operator',
      } : {
        name:fields.get('username'), password:fields.get('password'), portal:'admin',
      })
      if (!result || !Object.hasOwn(result,'user')) throw new Error('请从网站首页登录并完成账号验证。')
      enter(result.user)
    } catch (err) { setError((err as Error).message) }
    finally { setPending(false) }
  }
  return <main className="ops-gate">
    <svg className="op-stream" viewBox="0 0 1440 580" preserveAspectRatio="none" aria-hidden>
      {Array.from({length:66},(_,i)=><path key={i} fill="none" stroke="currentColor" strokeWidth=".88"
        d={'M-10 '+(40+i*6)+' C 360 '+(650-i*5)+' 374 '+(40+i*3)+' 718 308 S 1150 '+(130-i*3)+' 1450 '+(90+i*5.3)}/>)}
    </svg>
    <section>
      <Brand/>
      <div className="ops-art"><SwanArtwork/></div>
      <h1>运营管理后台</h1>
      {expired && <p role="alert">登录已过期，请重新登录。未完成的操作不会自动提交。</p>}
      <p>{demo ? user?'将从当前演示账号切换到模拟站长。':'独立演示环境 · 仅使用模拟数据' : user ? '当前账号没有后台权限。' : '请使用站长或运营账号登录。'}</p>
      <form onSubmit={submit} method="post">
        {!user && !demo && <>
          <GlassInput required name="username" aria-label="用户名" placeholder="用户名" autoComplete="username" clearable={false} className="w-full"/>
          <GlassInput required type="password" name="password" aria-label="密码" placeholder="密码" autoComplete="current-password" clearable={false} className="w-full"/>
        </>}
        {error && <p role="alert">{error}</p>}
        <GlassButton material="tinted" type="submit" disabled={pending} className="w-full">{pending?'请稍候…':demo?'以演示站长身份体验':user?'切换账号':'登录后台'}</GlassButton>
      </form>
      <a className="ops-link" href="/">返回网站</a>
    </section>
  </main>
}

type Settings = { registration:boolean; inviteOnly?:boolean; analytics:boolean; announcement:string }
function Configuration({account,refresh,onSaved,notify}:{account:string; refresh:number; onSaved:()=>void; notify:(text:string)=>void}) {
  const [theme] = useTheme()
  const [saved,save] = useState<Settings>()
  const [form,set] = useState<Settings>()
  const [error,fail] = useState('')
  const [pending,lock] = useState(false)
  useEffect(()=>{
    let here = true
    request<Settings>('/api/admin/settings').then(data=>{
      if (here) {set(data);save(data);fail('')}
    }).catch(err=>{if (here) fail(err.message)})
    return ()=>{ here=false }
  },[refresh])
  const changed = !!form && !!saved && (form.registration!==saved.registration || !!form.inviteOnly!==!!saved.inviteOnly ||
    form.announcement!==saved.announcement || form.analytics!==saved.analytics)
  async function submit(e:FormEvent) {
    e.preventDefault()
    if (!form || !changed || pending) return
    lock(true)
    try {
      const settings = await request<Settings>('/api/admin/settings',{...form,
        previousMode:saved?.inviteOnly?'invite':saved?.registration?'open':'closed'},account)
      set(settings);save(settings);fail('');notify('网站配置已保存');onSaved()
    } catch (err) {fail((err as Error).message)}
    finally {lock(false)}
  }
  if (!form) return <p role="status">{error||'正在读取网站配置…'}</p>
  return <form onSubmit={submit} className="ops-config">
    <div className="ops-config-fields">
    <section className="ops-box">
      <h2>访问与注册</h2>
      <div className="ops-switch"><Switch checked={form.registration} disabled={pending} label="开放新用户注册" labelSide="left" theme={theme} onChange={registration=>set({...form,registration,inviteOnly:registration&&!!saved?.inviteOnly})}
        description="关闭后仅允许已有账号登录，访客仍可浏览网站。"/></div>
      {form.registration&&<div className="ops-switch">
        <Switch checked={!!form.inviteOnly} disabled={pending} label="仅凭邀请码注册" labelSide="left" theme={theme} onChange={inviteOnly=>set({...form,inviteOnly})}
          description={form.inviteOnly?'新用户需要填写有效邀请码，已有账号照常登录。':'小范围试用时可按批次限定名额和有效期。'}/>
        {form.inviteOnly&&(saved?.inviteOnly?<Invitations account={account} disabled={pending}/>:
          <p className="iv-note" role="status">保存配置后可生成邀请码。在生成前，访客只能浏览或登录已有账号。</p>)}
      </div>}
      {saved?.inviteOnly&&!form.inviteOnly&&<p className="iv-note" role="status">保存将撤回全部剩余邀请码。{form.registration?'所有访客均可注册。':'新用户将无法注册。'}</p>}
      <div className="ops-switch"><Switch checked={form.analytics} disabled={pending} label="匿名访问统计" labelSide="left" theme={theme} onChange={analytics=>set({...form,analytics})}
        description="汇总浏览、屏幕类型、搜索结果和使用动作，保留 90 天。关闭后停止新增记录。"/></div>
    </section>
    <section className="ops-box">
      <h2><label htmlFor="ops-message">全站公告</label></h2>
      <p>公告显示在网站顶部。清空内容并保存即可撤下。</p>
      <textarea rows={3} id="ops-message" maxLength={160} value={form.announcement} disabled={pending}
        placeholder="输入要向访客发布的消息" onChange={e=>set({...form,announcement:e.target.value})}/>
      <div className="ops-limit">{form.announcement.length} / 160</div>
    </section>
    </div>
    <SitePreview announcement={form.announcement.trim()} changed={changed} />
    {error && <p role="alert">{error}</p>}
    <div className="ops-actions">
      <GlassButton size="sm" type="button" disabled={!changed||pending} onClick={()=>set(saved)}>放弃修改</GlassButton>
      <GlassButton size="sm" type="submit" material="tinted" disabled={!changed||pending}>{pending?'保存中…':'保存配置'}</GlassButton>
    </div>
  </form>
}

function Dashboard({user,demo,exit,recheck,denied}:{
  user:User; demo:boolean; exit:()=>void; recheck:()=>Promise<void>; denied?:string
}) {
  const [theme] = useTheme()
  const owner = isOwner(user)
  const permissions = permissionsOf(user)
  const [selected,select] = useState(queryPage)
  const page = allowed(selected,user) ? selected : pageKeys.find(key=>allowed(key,user)) ?? 'overview'
  const [refresh,bump] = useState(0)
  const [showNav,toggle] = useState(false)
  const [days,period] = useState('30')
  const [message,say] = useState('')
  const timer = useRef<number>(undefined)
  const menuButton = useRef<HTMLButtonElement>(null)
  const dark = theme === 'dark'
  const analytic = page === 'overview' || page === 'analytics'
  const notify = useCallback((text:string)=>{
    window.clearTimeout(timer.current)
    say(text)
    timer.current = window.setTimeout(()=>say(''),3000)
  },[])
  const changed = useCallback(()=>{
    bump(n=>n+1)
    try {
      const channel = new BroadcastChannel('swan-publication')
      channel.postMessage('changed')
      channel.close()
    } catch { /* Other tabs also refresh on focus */ }
  },[])
  useEffect(()=>{
    const sync = () => { select(queryPage()); toggle(false); window.scrollTo(0,0) }
    window.addEventListener('hashchange',sync)
    return ()=>{ window.removeEventListener('hashchange',sync); window.clearTimeout(timer.current) }
  },[])
  useEffect(()=>{ document.title=pages[page][0]+' · 天鹅 UI' },[page])
  useEffect(()=>{
    if (selected===page || queryPage()!==selected) return
    window.history.replaceState(window.history.state, '', '#'+page)
    select(page)
    notify('当前身份无法访问原栏目，已返回'+pages[page][0]+'。')
  },[selected,page,notify])
  useEffect(()=>{
    function shortcut(event:KeyboardEvent) {
      if (event.key!=='/' || event.defaultPrevented || event.isComposing || event.ctrlKey ||
          event.metaKey || event.altKey || event.repeat || !(event.target instanceof Element)) return
      if (event.target.closest('input,textarea,select,[contenteditable],[role=menu],[role=listbox],[role=combobox],dialog,[role=dialog],[role=alertdialog]')) return
      const input=document.querySelector<HTMLInputElement>('.ops-main input[aria-keyshortcuts~="/"]:enabled')
      if (!input || !input.getClientRects().length) return
      event.preventDefault()
      input.focus()
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[])
  useEffect(()=>{
    if (!showNav) return
    const menu = document.getElementById('ops-navigation')
    if (!menu) return
    // Only move this scroller. Scrolling the sticky header's ancestors can
    // shift the document on every resize when the root has scroll padding.
    const reveal = () => {
      if (menu.scrollHeight <= menu.clientHeight) return
      const focused = menu.querySelector('a:focus')
      if (!focused) return
      const row = focused.getBoundingClientRect()
      const top = menu.getBoundingClientRect().top + menu.clientTop
      const inset = Math.min(parseFloat(getComputedStyle(menu).scrollPaddingTop) || 0,
        Math.max(0, (menu.clientHeight - row.height) / 2))
      const above = row.top - top - inset
      const below = row.bottom - (top + menu.clientHeight - inset)
      if (above < 0) menu.scrollTop += Math.floor(above)
      else if (below > 0) menu.scrollTop += Math.ceil(below)
    }
    menu.querySelector<HTMLAnchorElement>('a[aria-current]')?.focus({preventScroll:true})
    reveal()
    const close = (e:KeyboardEvent) => {
      if (e.key!=='Escape') return
      toggle(false)
      menuButton.current?.focus({preventScroll:true})
    }
    window.addEventListener('keydown',close)
    window.addEventListener('resize',reveal)
    return ()=>{
      window.removeEventListener('keydown',close)
      window.removeEventListener('resize',reveal)
    }
  },[showNav])
  const groups = navigation.map(({label,items})=>({label,items:items.filter(key=>allowed(key,user))}))
  async function logout() {
    try {await post('/api/logout',{},user.id);exit()} catch {notify('退出失败，请重试');void recheck()}
  }
  return <div className="ops-shell" data-menu={showNav}>
    {showNav && <button type="button" className="ops-overlay" aria-label="关闭导航" onClick={()=>toggle(false)}/>}
    <header className="ops-bar">
      <div className="ops-top">
        <div className="ops-start">
          <GlassButton size="sm" className="ops-mobile" ref={menuButton} aria-label={showNav?'关闭菜单':'展开菜单'} aria-expanded={showNav}
            aria-controls="ops-navigation" onClick={()=>toggle(!showNav)}><HugeiconsIcon icon={showNav?Cancel01Icon:Menu01Icon} size={21} aria-hidden/></GlassButton>
          <Brand/>
          {demo && <span className="ops-demo" data-swan-hint="仅展示独立的模拟数据">演示环境</span>}
        </div>
        <nav id="ops-navigation" aria-label="运营导航"
          onBlur={event=>{
            if(event.relatedTarget&&event.relatedTarget!==menuButton.current&&!event.currentTarget.contains(event.relatedTarget)) toggle(false)
          }}>
          {groups.map(({label,items})=>items.length>0&&<div key={label} role="group" aria-label={label}>
            {items.map(key=><a key={key} href={'#'+key} tabIndex={showNav?0:undefined}
              aria-current={page===key?'page':undefined} onClick={()=>toggle(false)}>
              <HugeiconsIcon size={17} icon={pages[key][1]} strokeWidth={1.6}/>{pages[key][0]}
            </a>)}
          </div>)}
        </nav>
        <div className="ops-end">
          <GlassButtonGroup className="ops-toolbar" aria-label="后台工具" tempo="quick">
            <GlassButtonGroupItem className="ops-icon" aria-label="刷新数据" data-swan-hint="刷新数据" onClick={async()=>{await recheck();bump(n=>n+1)}}>
              <HugeiconsIcon key={refresh} className={refresh?'ops-rotate':''} icon={RefreshIcon} size={17} aria-hidden/>
            </GlassButtonGroupItem>
            <GlassButtonGroupSeparator/>
            <GlassButtonGroupItem className="ops-icon" aria-label="切换主题" aria-pressed={dark} data-swan-hint={dark?'切换到浅色':'切换到深色'}
              onPointerEnter={warmTheme} onFocus={warmTheme} onClick={e=>turnTheme(dark?'light':'dark',e.currentTarget)}>
              <HugeiconsIcon icon={dark?Sun01Icon:Moon02Icon} size={18} aria-hidden/>
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassDropdownMenu tempo="quick">
            <GlassDropdownMenuTrigger className="ops-profile" aria-label="账号与网站">
              <Identity name={user.name}/><span className="ops-profile-name">{user.name}</span><HugeiconsIcon icon={ArrowDown01Icon} size={14}/>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end" className="ops-profile-menu">
              <div><strong>{user.name}</strong><span>{roleLabel(user)}</span></div>
              <GlassDropdownMenuItem onSelect={()=>window.open('/','_blank','noopener,noreferrer')}>
                <HugeiconsIcon icon={ArrowUpRight01Icon} size={16}/>访问网站
              </GlassDropdownMenuItem>
              {demo&&<GlassDropdownMenuItem onSelect={()=>{
                void post('/api/login',{preview:'creator'}).then(()=>location.assign('/dashboard#stats')).catch(()=>notify('切换失败，请重试'))
              }}>体验创作者工作台</GlassDropdownMenuItem>}
              <GlassDropdownMenuItem onSelect={()=>void logout()}>
                <HugeiconsIcon icon={Logout01Icon} size={16}/>退出登录
              </GlassDropdownMenuItem>
            </GlassDropdownMenuContent>
          </GlassDropdownMenu>
        </div>
      </div>
    </header>
    <main className="ops-main">
      <div className="ops-body">
        {denied && <p className="pm-issue" role="alert">{denied}</p>}
        {!analytic && page!=='manage' && <div className="ops-heading">
          <div><h1>{pages[page][0]}</h1><p>{pages[page][2]}</p></div>
          <GlassButton asChild size="sm" icon={<HugeiconsIcon icon={ArrowUpRight01Icon} size={15}/>}><a href="/" target="_blank" rel="noreferrer">访问网站</a></GlassButton>
        </div>}
        {analytic ? <Analytics days={days} period={period} detail={page==='analytics'} refresh={refresh} owner={owner} permissions={permissions}/> :
          page==='review'?<Review account={user.id} owner={owner} canDecide={can(user,'review.decide')} refresh={refresh} changed={changed} notify={notify}/>:
          page==='manage'?<Platform account={user.id} owner={owner} permissions={permissions} refresh={refresh} changed={changed} notify={notify}/>:
          page==='quality'?<Quality account={user.id} owner={owner} refresh={refresh} changed={changed} notify={notify}/>:
          page==='roles'?<Roles account={user.id} owner={owner} refresh={refresh} changed={changed} notify={notify}/>:
          page==='settings' ? <Configuration account={user.id} refresh={refresh} onSaved={changed} notify={notify}/> :
            <Tables key={page} account={user.id} page={page} refresh={refresh} role={owner?'owner':'editor'}
              editable={page==='resources'?can(user,'content.edit'):page==='users'?owner&&can(user,'members.manage'):page==='audit'}
              onChanged={changed} notify={notify}/>}
      </div>
    </main>
    {message && <div role="status" className="ops-toast"><HugeiconsIcon icon={CheckmarkCircle02Icon} size={17}/>{message}</div>}
  </div>
}

export function Admin() {
  const [view,show] = useState<AdminView>({version:0})
  const {user,version,error,expired,denied}=view
  const demo=useWalkthrough()
  const guardRef=useRef<ReturnType<typeof createOpsSession>|null>(null)
  const setSession=useCallback((next:User|null)=>{
    guardRef.current?.set(version,next)
  },[version])
  const recheck=useCallback(async()=>{
    guardRef.current?.clearMessage()
    await guardRef.current?.check()
  },[])
  useEffect(()=>{
    const guard=createOpsSession(show)
    guardRef.current=guard
    const check=()=>{void guard.check()}
    const restored=(e:PageTransitionEvent)=>{if(e.persisted)check()}
    check()
    window.addEventListener('swan-role-check',check)
    window.addEventListener('popstate',check)
    window.addEventListener('hashchange',guard.clearMessage)
    window.addEventListener('focus',check)
    window.addEventListener('pageshow',restored)
    return ()=>{
      guard.dispose()
      if (guardRef.current===guard) guardRef.current=null
      window.removeEventListener('swan-role-check',check)
      window.removeEventListener('popstate',check)
      window.removeEventListener('hashchange',guard.clearMessage)
      window.removeEventListener('focus',check)
      window.removeEventListener('pageshow',restored)
    }
  },[])
  return <div className="ops-page">
    {error ? <main className="ops-gate"><section><p role="alert">{error}</p><GlassButton onClick={()=>void guardRef.current?.retry()}>重试</GlassButton></section></main> :
      user===undefined ? <main className="ops-gate" role="status">正在核对权限…</main> :
      user&&isStaff(user) ? <Dashboard key={version} user={user} demo={demo} denied={denied} recheck={recheck} exit={()=>setSession(null)}/> :
        <Gate key={version} user={user} enter={setSession} demo={demo} expired={expired}/>}
  </div>
}
