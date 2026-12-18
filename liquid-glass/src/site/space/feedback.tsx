import { memo, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowUp02Icon, CheckmarkCircle02Icon, CopyIcon, RefreshIcon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassButtonGroupText, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { SwanSelect } from '../controls/choice'
import { localizedPath, type Locale } from '../i18n'
import type { Management } from '../ops/management'
import { Icon } from './controls'
import { api, ApiIssue, useData } from './model'
import { Action, fields, PortalInput, shortDate, State, useTask, type Area } from './portal'
import { Avatar, Dialog } from './preview'
import { copyFor } from './lex'
import { words } from './words'
import { categories, feedbackWords } from './feedback-words'
import { buildFeedbackQuery, createFeedbackDrafts, createFeedbackNavigation, feedbackDraftKey, nextStaffSelectionAfterAction, type FeedbackAction, type FeedbackDraft } from './feedback-selection'
import { pickFeedbackRecoveryTarget, shouldRestoreFeedbackFocus } from './feedback-focus'
import './feedback.css'

type Link={id:string;title:string;path:string}
type Request={
  id:string;number?:string;kind:typeof categories[number];title:string;status:'open'|'active'|'replied'|'closed'
  accepted:boolean;waiting:number|null;created:number;updated:number;revision:number;excerpt:string
  handler?:string;mine?:boolean;self?:boolean
}
type Discussion=Request&{url:string;resource:Link|null;messages:{id:number;staff:number;message:string;sent:number}[]}
type Results={page:number;total:number;perPage:number;items:Request[];selected:Discussion|null}
const scopes={waiting:'等待处理',issues:'普通反馈',recommend:'资源推荐',mine:'由我处理',unassigned:'未分配',replied:'已回复',closed:'已结束',all:'全部对话'}
type Scope=keyof typeof scopes
type MemberScope='waiting'|'all'|'replied'|'closed'
const icons={preview:'albums',link:'pin',content:'edit',idea:'star',account:'profile',recommend:'works',other:'feedback'} as const
const reference=(row:Request)=>row.number||row.id.slice(-8).toUpperCase()
const overdue=(row:Request)=>row.waiting!=null&&Date.now()-row.waiting>(row.kind==='recommend'?48:24)*3600000
const feedbackNotice:Record<Locale,string>={
  zh:'每项反馈都有编号和状态。本站会按实际情况处理，不承诺固定时限。',
  en:'Each thread has a reference number and status. We handle reports as circumstances allow and do not promise a fixed response deadline.',
  ko:'각 의견에는 참조 번호와 상태가 있습니다. 상황에 맞춰 처리하며 고정된 처리 기한은 약속하지 않습니다.',
  ja:'各フィードバックには受付番号と状態があります。状況に応じて対応し、固定の回答期限は約束しません。',
  tr:'Her bildirimin bir referans numarası ve durumu vardır. Koşullara göre ele alırız ve sabit bir yanıt süresi taahhüt etmeyiz.',
}
function useHash(){
  const [hash,set]=useState(()=>location.hash)
  useEffect(()=>{
    const read=()=>set(location.hash)
    window.addEventListener('hashchange',read)
    return ()=>window.removeEventListener('hashchange',read)
  },[])
  return hash
}
function NewRequest({desk,locale,hash}:Area&{hash:string}){
  const t=feedbackWords(locale),c=copyFor(locale),w=words(locale)
  const {run,message,busy}=useTask(locale)
  const [kind,change]=useState<Request['kind']>(hash==='#suggest'?'recommend':hash.includes('=')?'preview':'idea')
  const [attached,attach]=useState(true)
  const [length,setLength]=useState(0)
  const resource=hash.split('=')[1]||''
  const suggest=kind==='recommend'
  const ref=useData<{resource:Link|null}>(resource?'/api/feedback?resource='+resource:'')
  const related=attached&&!suggest&&resource
  function send(event:FormEvent<HTMLFormElement>){
    const values=fields(event)
    void run(async()=>{
      const result=await api<{id:string}>('/api/feedback',{...values,kind,action:'create',resource:related&&ref.data?.resource?.id||''},desk.user.id)
      location.replace('#feedback='+result.id)
    })
  }
  return <div className="fb-compose">
    <form className="sp-panel sp-form fb-form" onSubmit={send}>
      <a href="#feedback" className="sp-link"><Icon name="back" size={15}/>{t.thread}</a>
      <label>{t.type}
        <SwanSelect leading={<Icon name={icons[kind]}/>} aria-label={t.type} value={kind} onValueChange={value=>change(value as Request['kind'])}>
          {categories.map(k=><option key={k} value={k}>{t[k]}</option>)}
        </SwanSelect>
      </label>
      {related&&(ref.data?.resource?<div className="fb-ref">
        <Icon name="works"/><bdi>{ref.data.resource.title}</bdi>
        <GlassButton size="sm" className="size-8 p-0!" aria-label={w.cancel} onClick={()=>attach(false)}><Icon name="close"/></GlassButton>
      </div>:ref.data||ref.failed?<p>{t.missing}</p>:<State locale={locale}/>)}
      <label>{suggest?t.title:t.subject}<PortalInput required name="title" maxLength={72} dir="auto" autoComplete="off"/></label>
      {suggest&&<label>{t.source}<PortalInput type="url" name="url" maxLength={650} placeholder="https://" required autoComplete="off"/></label>}
      <label><span className="fb-label">{suggest?t.note:t.message}<small aria-hidden>{length} / 1200</small></span>
        <textarea name="message" required rows={5} maxLength={1200} placeholder={suggest?t.why:kind==='idea'?t.ideaHint:t.steps} dir="auto" onChange={event=>setLength(event.currentTarget.value.length)}/></label>
      <p className="fb-safe"><Icon name="lock" size={15}/>{t.safe}</p>{message}
      <footer><Action plain disabled={busy} click={()=>location.hash='feedback'}>{w.cancel}</Action>
        <Action disabled={busy||!!related&&!ref.data&&!ref.failed}>{suggest?t.suggest:t.send}</Action></footer>
    </form>
    <aside>
      <h3><Icon name={suggest?'pin':'feedback'} size={18}/>{suggest?c.suggest:t.new}</h3>
      {suggest&&<p>{t.review}</p>}<p>{t.private}</p><p>{feedbackNotice[locale]}</p>
      <a className="sp-link" href="#rights">{c.rights}<Icon name="forward" size={13}/></a>
    </aside>
  </div>
}
export function MemberFeedback(props:Area){
  const hash=useHash(),{locale,desk}=props
  const [drafts]=useState(createFeedbackDrafts)
  if(hash==='#suggest'||hash.startsWith('#feedback-new'))return <NewRequest key={hash} hash={hash} {...props}/>
  return <FeedbackDesk key={desk.user.id} locale={locale} drafts={drafts} account={desk.user.id} member={{name:desk.user.name,photo:desk.access.avatar}}
    initial={hash.match(/^#feedback=([a-f\d]{20})$/)?.[1]}/>
}
export function StaffFeedback(staff:Management){
  const [drafts]=useState(createFeedbackDrafts)
  const hash=useHash().split('/')[2]
  const filter=Object.hasOwn(scopes,hash)?hash as Scope:'waiting'
  return <FeedbackDesk locale="zh" drafts={drafts} account={staff.account} staff={staff} start={filter} key={staff.account+':'+filter}/>
}

type DeskProps={
  locale:Locale;account:string;member?:{name:string;photo?:string};initial?:string
  staff?:Management;start?:Scope;drafts:ReturnType<typeof createFeedbackDrafts>
}

// Measure the actual navigation and heading above this inbox. Their heights
// differ between the studio, the operator view and translated phone layouts.
function useInboxHeight(){
  const frame=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const node=frame.current!
    const measure=()=>{
      let top=0
      for(let el:HTMLElement|null=node;el;el=el.offsetParent as HTMLElement|null)top+=el.offsetTop
      node.style.setProperty('--fb-top',top+'px')
    }
    measure()
    const observer=new ResizeObserver(measure)
    observer.observe(node)
    window.addEventListener('resize',measure)
    return ()=>{observer.disconnect();window.removeEventListener('resize',measure)}
  },[])
  return frame
}

function Status({row,t}:{row:Request;t:ReturnType<typeof feedbackWords>}){
  return <span className="fb-status" data-state={row.accepted?'accepted':row.status}>
    {row.accepted?t.accepted:t[row.status]}
  </span>
}

function FeedbackDesk({locale,account,member,staff,start,initial,drafts}:DeskProps){
  const t=feedbackWords(locale),c=copyFor(locale),w=words(locale)
  const [query,setQuery]=useState('')
  const [search,setSearch]=useState('')
  const [page,go]=useState(1)
  const [scope,filter]=useState<MemberScope>('all')
  const [picked,choose]=useState('')
  const [navigation]=useState(createFeedbackNavigation)
  useLayoutEffect(()=>navigation.invalidate,[navigation,account,initial,start])
  const item=staff?picked:initial||''
  const target=useRef<HTMLDivElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const searchBox=useRef<HTMLDivElement>(null)
  const pendingFocus=useRef<{nextId?:string;prevId?:string;afterData?:Results}|null>(null)
  const frame=useInboxHeight()
  const base=staff?'/api/admin/feedback':'/api/feedback'
  const listKey=buildFeedbackQuery(start||scope,page,query,'')
  const requestQuery=buildFeedbackQuery(start||scope,page,query,item)
  const {data,failed,retry}=useData<Results>(base+'?'+requestQuery,staff?.refresh)
  // Keep list scroll and keyboard focus while a different thread loads.
  const [cached,remember]=useState<{key:string;rows:Omit<Results,'selected'>}>()
  useLayoutEffect(()=>{
    if(data)remember({key:listKey,rows:{page:data.page,total:data.total,perPage:data.perPage,items:data.items}})
  },[listKey,data])
  const rows=data||(!failed&&cached?.key===listKey?cached.rows:null)
  const selected=data?.selected
  const pages=rows?Math.ceil(rows.total/rows.perPage):0
  const title=staff?'反馈收件箱':t.thread
  function select(id=''){
    navigation.invalidate()
    if(staff)choose(id)
    else if(id!==item)location.hash=id?'feedback='+id:'feedback'
  }
  function searchFor(value:string){
    navigation.invalidate()
    setSearch(value)
  }
  function setScope(value:MemberScope){
    go(1);filter(value);select()
  }
  useEffect(()=>{
    const value=search.trim().replace(/^#(?=[a-f0-9]{8,20}$)/i,'')
    if(query===value)return
    const timer=setTimeout(()=>{
      setQuery(value);go(1);select()
    },220)
    return ()=>clearTimeout(timer)
  },[search,query,staff!=null,initial])
  useEffect(()=>{
    if(list.current)list.current.scrollTop=0
  },[listKey])
  const previous=useRef('')
  useLayoutEffect(()=>{
    const pane=target.current
    if(item&&selected?.id===item){
      pendingFocus.current=null
      const switched=previous.current!==item
      previous.current=item
      if(switched&&pane&&pane.offsetWidth){
        pane.focus({preventScroll:true})
        if(!list.current?.offsetWidth)pane.scrollIntoView({block:'nearest',behavior:'instant'})
      }
      return
    }
    if(!item&&pendingFocus.current&&data&&data!==pendingFocus.current.afterData){
      const pending=pendingFocus.current
      if(typeof document!=='undefined'&&!shouldRestoreFeedbackFocus(document.activeElement,pane,document.body)){
        pendingFocus.current=null
        previous.current=''
        return
      }
      const decision=pickFeedbackRecoveryTarget({
        items:data.items,
        preferredNextId:pending.nextId,
        preferredPrevId:pending.prevId,
        page:data.page,
        perPage:data.perPage,
        total:data.total,
      })
      if(decision.kind==='clampPage'){
        if(decision.nextPage!==page)go(decision.nextPage)
        return
      }
      pendingFocus.current=null
      previous.current=''
      if(decision.kind==='item'){
        list.current?.querySelector<HTMLButtonElement>('[data-id="'+decision.id+'"]')?.focus()
        return
      }
      const resetButton=pane?.offsetWidth?pane.querySelector<HTMLElement>('[data-fb-empty-action]'):null
      const searchInput=searchBox.current?.querySelector<HTMLInputElement>('input')
      if(resetButton&&resetButton.offsetWidth)resetButton.focus()
      else if(searchInput&&searchInput.offsetWidth)searchInput.focus()
      else pane?.focus({preventScroll:true})
      return
    }
    if(!item&&previous.current&&rows){
      const allowRestore=typeof document==='undefined'||shouldRestoreFeedbackFocus(document.activeElement,pane,document.body)
      if(allowRestore&&!pane?.offsetWidth){
        list.current?.querySelector<HTMLButtonElement>('[data-id="'+previous.current+'"]')?.focus()
      }
      previous.current=''
    }
  },[item,selected?.id,data,!!rows,page])
  function reset(){
    setSearch('');setQuery('');setScope('all')
    if(staff)location.hash='manage/feedback/all'
  }
  function beginAction(row:Discussion,action:FeedbackAction){
    const isCurrent=navigation.beginAction()
    return ()=>{
      staff?.changed()
      if(!isCurrent())return
      if(staff&&action!=='follow'&&action!=='close'){
        const {nextPicked,needsRetry}=nextStaffSelectionAfterAction(picked,row.id,action)
        if(!nextPicked){
          const currentItems=rows?.items||[]
          const idx=currentItems.findIndex(r=>r.id===row.id)
          const nextId=idx>=0?currentItems[idx+1]?.id:undefined
          const prevId=idx>0?currentItems[idx-1]?.id:undefined
          const restore=typeof document==='undefined'||shouldRestoreFeedbackFocus(document.activeElement,target.current,document.body)
          pendingFocus.current=restore?{nextId,prevId,afterData:data}:null
          if(currentItems.length===1&&page>1)go(page-1)
        }
        choose(nextPicked)
        if(needsRetry)retry()
        return
      }
      // A follow-up can move the thread out of Replied or Closed.
      if(scope!=='all')filter('all')
      select(row.id)
      retry()
    }
  }
  const empty=rows?.total===0
  const filtered=!!query||(staff?start!=='all':scope!=='all')
  const emptyQueue=staff&&filtered&&!query
  const emptyTitle=emptyQueue?'当前列表已清空':filtered?t.none:t.empty
  return <div className="fb-desk" data-staff={!!staff} data-detail={!!item} ref={frame}>
    {staff?<div className="fb-head">
      <h2>{title}<span>{rows?.total??'…'}</span></h2>
      <div>
        <SwanSelect aria-label="反馈筛选" value={start} onValueChange={v=>{navigation.invalidate();location.hash='manage/feedback/'+v}}>
          {Object.entries(scopes).map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </SwanSelect>
        <GlassButton size="sm" className="size-8 p-0!" onClick={retry} aria-label="刷新反馈" data-swan-hint="刷新反馈">
          <HugeiconsIcon icon={RefreshIcon} size={16} aria-hidden/>
        </GlassButton>
      </div>
    </div>:<div className="fb-head fb-member">
      <p><Icon name="lock" size={15}/><span>{t.private}</span></p>
      <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={title}>
        <GlassButtonGroupItem asChild><a href="#suggest"><Icon name="pin" size={15}/>{c.suggest}</a></GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem asChild><a className="text-brand" href="#feedback-new"><Icon name="new" size={15}/>{t.new}</a></GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>}
    <section className="fb-layout" aria-label={title}>
      <div className="fb-sidebar">
        <div className="fb-tools">
          <div className="fb-search" role="search" ref={searchBox}>
            <GlassInput value={search} onValueChange={searchFor} className="w-full" start={<Icon name="search"/>}
              aria-label={staff?'搜索反馈':t.search} placeholder={t.search} clearLabel={t.clear} autoComplete="off" maxLength={80}
              optics={{shadow:.5,shadowOffset:.68,shadowSoftness:2.5}} onKeyDown={e=>{if(e.key==='Escape')searchFor('')}}/>
          </div>
          {staff?<div className="fb-queue">
            <span>{pages>1?'本页 · ':''}未分配 <b>{rows?.items.filter(r=>r.waiting&&!r.handler).length??'–'}</b></span>
            <span>由我处理 <b>{rows?.items.filter(r=>r.mine&&r.waiting).length??'–'}</b></span>
            <span>超时 <b>{rows?.items.filter(overdue).length??'–'}</b></span>
          </div>:<GlassTabs size="sm" className="fb-filters" aria-label={t.filter} value={scope} onValueChange={setScope}
            options={[{value:'all',label:w.all},{value:'waiting',label:t.waiting},{value:'replied',label:t.replied},{value:'closed',label:t.closed}]}/>}
        </div>
        <div className="fb-list" ref={list} aria-busy={!rows&&!failed}>
          {!rows?<State locale={locale} failed={failed} retry={retry}/>:
            empty?<div className="fb-blank" role="status">{emptyTitle}</div>:
            rows.items.map(row=>{
              const active=(item||selected?.id)===row.id
              const draft=!active&&drafts.get(feedbackDraftKey(account,!!staff,row.id))?.text
              return <button type="button" key={row.id} data-id={row.id} aria-current={active?'true':undefined} onClick={()=>select(row.id)}>
                <span className="fb-meta">
                  <Status row={row} t={t}/>
                  {staff&&overdue(row)&&<em>超时</em>}
                  <time dateTime={new Date(row.updated).toISOString()}>{shortDate(row.updated,locale)}</time>
                </span>
                <bdi>{row.title}</bdi>
                <small>{draft?<strong>{t.draft} · </strong>:row.status==='replied'&&<strong>{t.team} · </strong>}
                  <bdi>{draft||row.excerpt}</bdi></small>
                <span className="fb-kind"><Icon name={icons[row.kind]} size={14}/>{t[row.kind]}
                  {row.handler&&<bdi>{row.mine?'我':row.handler}</bdi>}<span>#{reference(row)}</span></span>
              </button>
            })}
        </div>
        {rows&&pages>1&&<div className="fb-pager">
          <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={title}>
            <GlassButtonGroupItem disabled={rows.page<2} aria-label={t.previous} onClick={()=>{go(rows.page-1);select()}}><Icon name="back"/></GlassButtonGroupItem>
            <GlassButtonGroupText aria-live="polite">{rows.page} / {pages}</GlassButtonGroupText>
            <GlassButtonGroupItem disabled={rows.page>=pages} aria-label={t.next} onClick={()=>{go(rows.page+1);select()}}><Icon name="forward"/></GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>}
      </div>
      <div className="fb-pane" ref={target} tabIndex={-1}>
        {item&&<button type="button" className="fb-text fb-back" data-failed={failed} onClick={()=>select()}><Icon name="back" size={15}/>{title}</button>}
        {selected?<Conversation key={account+':'+selected.id} drafts={drafts} row={selected} staff={staff} member={member}
          locale={locale} account={account} reload={retry} beginAction={action=>beginAction(selected,action)}/>:
          !data?<State locale={locale} failed={failed} retry={retry}/>:
          <div className="fb-empty">
            <span><Icon name={query?'search':staff?'check':'feedback'} size={25}/></span>
            <h3>{emptyTitle}</h3>
            <p>{emptyQueue?'切换筛选条件或查看全部反馈。':filtered?t.tryAgain:staff?'收到新反馈后，对话会出现在这里。':t.welcome}</p>
            {filtered?<GlassButton size="sm" data-fb-empty-action="" onClick={reset}>{staff?'查看全部':w.reset}</GlassButton>:
              !staff&&<GlassButton size="sm" data-fb-empty-action="" asChild><a href="#feedback-new">{t.new} <Icon name="forward" size={13}/></a></GlassButton>}
          </div>}
      </div>
    </section>
  </div>
}

function Reference({locale,row,grouped}:{locale:Locale;row:Request;grouped:boolean}){
  const t=feedbackWords(locale),w=words(locale)
  const [label,show]=useState('')
  useEffect(()=>{
    if(!label)return
    const timer=setTimeout(()=>show(''),1900)
    return ()=>clearTimeout(timer)
  },[label])
  async function copy(){
    try{await navigator.clipboard.writeText(reference(row));show(w.copied)}
    catch{show(w.failed)}
  }
  const props={className:'fb-reference','aria-label':t.copyNumber+' #'+reference(row),'data-swan-hint':t.copyNumber,onClick:copy}
  const content=<>
    #{reference(row)}<HugeiconsIcon icon={CopyIcon} size={13} aria-hidden/>
    <span role="status">{label}</span>
  </>
  return grouped?<GlassButtonGroupItem {...props}>{content}</GlassButtonGroupItem>:<GlassButton size="sm" {...props}>{content}</GlassButton>
}

function StaffContext({row}:{row:Discussion}){
  const minutes=Math.max(0,Math.floor((Date.now()-(row.waiting??0))/60000))
  const elapsed=minutes<1?'不到 1 分钟':minutes<60?minutes+' 分钟':Math.floor(minutes/60)+' 小时'
  return <dl className="fb-context">
    <div><dt>提交时间</dt><dd>{shortDate(row.created,'zh')}</dd></div>
    <div><dt>{row.waiting?'等待时长':'最后更新'}</dt>
      <dd data-late={overdue(row)}>{row.waiting?elapsed:shortDate(row.updated,'zh')}</dd></div>
    <div><dt>处理人</dt><dd><bdi>{row.mine?'我':row.handler||'未分配'}</bdi></dd></div>
    <div><dt>对话记录</dt><dd>{row.messages.length} 条</dd></div>
  </dl>
}

type PaneProps=DeskProps&{row:Discussion;beginAction:(action:FeedbackAction)=>()=>void;reload:()=>void}
const MessageLog=memo(function MessageLog({staff,locale,row,member}:Pick<PaneProps,'staff'|'locale'|'row'|'member'>){
  const t=feedbackWords(locale)
  const log=useRef<HTMLDivElement>(null)
  const date=new Intl.DateTimeFormat(locale,{month:'long',day:'numeric',year:'numeric'})
  const clock=new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  useLayoutEffect(()=>{
    const el=log.current
    if(!el)return
    // Show the latest reply in full, or start at its first line when it is
    // taller than the viewport. A growing editor must not hide its last line.
    const reveal=()=>{
      const first=el.firstElementChild as HTMLElement|null
      const latest=el.lastElementChild as HTMLElement|null
      if(first&&latest)el.scrollTop=latest.offsetTop-first.offsetTop
    }
    let pinned=true
    const onScroll=()=>{pinned=el.scrollHeight-el.scrollTop-el.clientHeight<4}
    const resize=new ResizeObserver(()=>{if(pinned)reveal()})
    reveal()
    el.addEventListener('scroll',onScroll)
    resize.observe(el)
    return ()=>{resize.disconnect();el.removeEventListener('scroll',onScroll)}
  },[row.id,row.messages.length])
  return <div className="fb-stream" ref={log} role="log" aria-label={row.title} tabIndex={0}>
    {row.messages.map((m,i)=>{
      const day=date.format(m.sent)
      const divider=i===0||day!==date.format(row.messages[i-1].sent)
      return <div key={m.id} className="fb-entry" data-own={!!staff===!!m.staff}>
        {divider&&<div className="fb-day">{day}</div>}
        <div className="fb-message">
          <span className="fb-avatar" aria-hidden>
            {m.staff?<img className="fb-swan" src="/swan.svg" width="22" height="22" alt=""/>:
              member?<Avatar {...member} size={34}/>:<Icon name="profile" size={18}/>}
          </span>
          <div>
            <small><bdi>{m.staff?t.team:staff?'用户':t.user}</bdi>
              <time dateTime={new Date(m.sent).toISOString()} title={day}>{clock.format(m.sent)}</time>
            </small>
            <p dir="auto">{m.message}</p>
          </div>
        </div>
      </div>
    })}
  </div>
})

const prompts=[
  ['使用环境','方便告诉我们你使用的设备型号、系统和浏览器版本吗？'],
  ['复现步骤','能否补充一下出现问题前的操作步骤，以及你期望看到的结果？'],
  ['相关链接','请提供相关页面的公开链接，方便我们核对。'],
]

function Conversation({staff,member,locale,row,account,beginAction,reload,drafts}:PaneProps){
  const t=feedbackWords(locale),w=words(locale)
  const key=feedbackDraftKey(account,!!staff,row.id)
  // Until the first local edit, a pending send can still clear the saved draft.
  const [edit,setEdit]=useState<FeedbackDraft>()
  const draft=edit??drafts.get(key)
  const note=draft?.text||''
  const input=useRef<HTMLTextAreaElement>(null)
  function write(value:string){
    const next={text:value}
    setEdit(next)
    if(value.trim())drafts.set(key,next)
    else drafts.delete(key)
  }
  const [busy,setBusy]=useState(false)
  const [confirm,ask]=useState(false)
  const [error,warn]=useState('')
  const restoreAfterError=useRef<HTMLElement|null>(null)
  useLayoutEffect(()=>{
    if(busy||!restoreAfterError.current)return
    const targetEl=restoreAfterError.current
    restoreAfterError.current=null
    if(typeof document!=='undefined'&&!shouldRestoreFeedbackFocus(document.activeElement,null,document.body))return
    if(targetEl.isConnected!==false)targetEl.focus({preventScroll:true})
  },[busy,error])
  const ended=row.status==='closed'
  const other=!!row.handler&&!row.mine
  const until=row.updated+14*86400000
  const allowed=staff?!ended&&!row.self&&!other:!ended||Date.now()<=until
  const canAccept=staff&&row.kind==='recommend'&&!row.accepted
  const url=staff?'/api/admin/feedback':'/api/feedback'
  const apply=async(action:FeedbackAction)=>{
    if(busy)return
    const active=typeof document!=='undefined'?document.activeElement:null
    const originEl=active===input.current?input.current:active&&typeof (active as HTMLElement).focus==='function'?active as HTMLElement:null
    const after=beginAction(action)
    setBusy(true);warn('');ask(false)
    try{
      const assignment=action==='claim'||action==='release'
      await api(url,{id:row.id,action,revision:row.revision,...!assignment&&{message:note.trim()}},account)
      staff?.notify(({claim:'已接手',release:'已退回',accept:'已加入候选池',reply:'回复已发送',resolve:'已回复并结束'} as Record<string,string>)[action])
      // A reopened thread may already have a new draft with identical text.
      if(!assignment&&drafts.get(key)===draft)write('')
      after()
    }catch(e){
      const issue=e instanceof ApiIssue?e:null
      warn(locale==='zh'&&issue?issue.message:issue?.status===409?t.changed:w.failed)
      if(originEl)restoreAfterError.current=originEl
      if(issue?.status===403&&staff)window.dispatchEvent(new Event('swan-role-check'))
    }finally{setBusy(false)}
  }
  const reply=()=>{if(note.trim())void apply(staff?'reply':'follow')}
  const canManage=staff&&!row.self&&!ended
  const claim=canManage&&!row.handler&&row.status!=='replied'
  const release=canManage&&row.handler&&(row.mine||staff.owner)
  const close=!staff&&!ended
  return <>
    <div className="fb-detail">
      <div className="fb-meta">
        <Status row={row} t={t}/>
        <span><Icon name={icons[row.kind]} size={14}/>{t[row.kind]}</span>
        {canManage&&row.handler&&<span>{row.mine?'我':row.handler} 处理</span>}
        {claim||release||close?<GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={row.title}>
          <Reference row={row} locale={locale} grouped/>
          <GlassButtonGroupSeparator/>
          {claim&&<GlassButtonGroupItem disabled={busy} onClick={()=>apply('claim')}>接手处理</GlassButtonGroupItem>}
          {release&&<GlassButtonGroupItem disabled={busy} onClick={()=>apply('release')}>退回</GlassButtonGroupItem>}
          {close&&<GlassButtonGroupItem disabled={busy||!!note.trim()} onClick={()=>ask(true)}>
            <HugeiconsIcon icon={CheckmarkCircle02Icon} size={16} aria-hidden/>{t.close}
          </GlassButtonGroupItem>}
        </GlassButtonGroup>:<Reference row={row} locale={locale} grouped={false}/>}
      </div>
      <h3 dir="auto">{row.title}</h3>
      {row.resource&&<a className="fb-text" href={localizedPath(row.resource.path,locale)} target="_blank" rel="noreferrer">
        <Icon name="works" size={15}/><bdi>{row.resource.title}</bdi><Icon name="out" size={14}/></a>}
      {row.url&&<a className="fb-text" href={row.url} target="_blank" rel="noreferrer noopener nofollow ugc">
        <Icon name="pin" size={15}/><bdi>{row.url}</bdi><Icon name="out" size={13}/></a>}
      {staff&&<StaffContext row={row}/>}
    </div>
    <MessageLog locale={locale} member={member} staff={staff} row={row}/>
    {error&&<p role="alert" className="fb-error">{error} <button className="fb-text" onClick={()=>{warn('');reload()}}>{t.refresh}</button></p>}
    {allowed?<div className="fb-send">
      {canAccept?<div className="fb-info">仅名称和链接进入候选池。<a className="fb-text" href="#manage/channels" target="_blank" rel="noopener">先登记新域名 ↗</a></div>:
        staff?<div className="fb-prompts">
          <span><Icon name="feedback" size={15}/>快捷回复</span>
          <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" disabled={busy||!!note.trim()} aria-label="快捷回复">
            {prompts.map(([label,value])=><GlassButtonGroupItem key={label} data-swan-hint={value}
              onClick={()=>{write(value);input.current?.focus()}}>{label}</GlassButtonGroupItem>)}
          </GlassButtonGroup>
        </div>:
        ended&&<div className="fb-info">{t.resumeUntil} {shortDate(until,locale)}</div>}
      <div className="fb-editor">
        <textarea ref={input} disabled={busy} aria-keyshortcuts="Control+Enter Meta+Enter" aria-label={staff?'回复内容':t.more}
          placeholder={staff?'写下处理进展或解决办法…':t.write} dir="auto" rows={2} maxLength={1200} value={note}
          onChange={e=>write(e.target.value)} onKeyDown={event=>{
            if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!event.nativeEvent.isComposing){
              event.preventDefault()
              if(!event.repeat)reply()
            }
          }}/>
        <div className="fb-send-tools">
          <small className="fb-length" data-full={note.length===1200}>{note.length} / 1200</small>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl'} + Enter</kbd>
          {staff?<GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" disabled={busy||!note.trim()} aria-label="回复操作">
            {canAccept&&<GlassButtonGroupItem onClick={()=>apply('accept')}>采纳并回复</GlassButtonGroupItem>}
            <GlassButtonGroupItem onClick={()=>apply('resolve')}>回复并结束</GlassButtonGroupItem>
            <GlassButtonGroupSeparator/>
            <GlassButtonGroupItem className="text-brand" onClick={reply}>发送回复<HugeiconsIcon icon={ArrowUp02Icon} aria-hidden size={15}/></GlassButtonGroupItem>
          </GlassButtonGroup>:<GlassButton size="sm" material="tinted" className="uc-primary" icon={<HugeiconsIcon icon={ArrowUp02Icon} aria-hidden size={15}/>}
            disabled={busy||!note.trim()} onClick={reply}>{ended?t.reopen:t.more}</GlassButton>}
        </div>
      </div>
    </div>:<p className="fb-info">{staff?(row.self?'请由其他运营人员处理你提交的反馈。':ended?t.closed:'同事正在处理，请先协调交接。'):t.older}
      {staff&&row.accepted&&<> · <a className="fb-text" href="#manage/curate">前往候选池 →</a></>}
      {!staff&&<a className="fb-text" href="#feedback-new">{t.new}<Icon name="forward" size={13}/></a>}</p>}
    {confirm&&!ended&&<Dialog title={t.confirm} onClose={()=>ask(false)}>
      <p>{t.retained}</p>
      <footer><GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={t.confirm} disabled={busy}>
        <GlassButtonGroupItem onClick={()=>ask(false)}>{w.cancel}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem className="text-brand" onClick={()=>apply('close')}>{t.close}</GlassButtonGroupItem>
      </GlassButtonGroup></footer>
    </Dialog>}
  </>
}
