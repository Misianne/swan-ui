import { memo, useCallback, useMemo, useRef, useState, type PointerEvent } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { PortalInput } from './portal'
import { localizedPath, type Locale } from '../i18n'
import { type Desk, type Resource, ApiIssue } from './model'
import { ResourceCard, titleFor } from './tile'
import { Empty, Filters, Icon, More, Search, type Filter } from './controls'
import { Dialog } from './preview'
import { words } from './words'

type Modal = {action:'clear'|'rename'|'deleteFolder'|'newFolder'|'file';id?:string}
type Props = {desk:Desk;recent:boolean;locale:Locale;pending:boolean;suspended?:boolean;patch:(payload:Record<string,unknown>)=>Promise<boolean>}
function dayOf(timestamp:number) {
  const d=new Date(timestamp)
  return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000
}
function Folder({index}:{index:number}) {
  const hue=[218,266,168,28,334,194][index%6]
  const face=`hsl(${hue} 66% 61%)`
  const paper=`hsl(${hue} 62% 92%)`
  return <svg aria-hidden="true" focusable="false" className="ws-folder-art" viewBox="0 0 34 22" width="34" height="22">
    <path d="M2 1.8C2 1 2.8.5 3.6.5H9.8c.8 0 1.5.3 2 .9l2.2 2.2H2Z" fill={face}/>
    <rect x="1.5" y="3.6" width="31" height="16.9" rx="4" fill={face}/>
    <g className="fold-a" transform="rotate(-5 17 11)">
      <rect x="5" y="5" width="25" height="12.5" rx="2" fill="#ffffff" stroke={face} strokeOpacity=".45" strokeWidth=".8"/>
    </g>
    <g className="fold-b" transform="translate(0 1) rotate(3.5 17 12)">
      <rect x="5.5" y="5.5" width="24" height="12.5" rx="2" fill={paper} stroke={face} strokeOpacity=".35" strokeWidth=".8"/>
    </g>
    <path d="M1 9.4C1 8.2 1.9 7.4 3.1 7.4H30.9c1.2 0 2.1.8 2.1 2v8.1c0 2-1.6 3.6-3.6 3.6H4.6C2.6 21.1 1 19.5 1 17.5Z" fill={face} fillOpacity=".8"/>
    <path d="M4 9.2H30" stroke="#ffffff" strokeOpacity=".55" strokeWidth="1" strokeLinecap="round"/>
  </svg>
}

// The archive row's second line: how many items a folder holds, in the tab's language.
function folderCounter(locale:Locale) {
  const formatter=new Intl.NumberFormat(locale)
  return (count:number)=>{
    const value=formatter.format(count)
    return {zh:`${value} 项`,en:`${value} ${count===1?'item':'items'}`,ko:`${value}개`,ja:`${value}件`,tr:`${value} öğe`}[locale]
  }
}

function folderTab(value:string,label:string,count:number,index:number) {
  return {value,icon:<Folder index={index}/>,label:<span className="ws-folder" data-swan-hint={label}>
    <bdi>{label}</bdi><small>{count}</small>
  </span>}
}

const LibraryCard = memo(function LibraryCard({item,locale,t,recent,time,clock,saved,pending,dialog,mutate}:{
  item:Resource;locale:Locale;t:ReturnType<typeof words>;recent:boolean;time:number;clock:Intl.DateTimeFormat;saved:boolean;pending:boolean
  dialog:(modal:Modal)=>void;mutate:(payload:Record<string,unknown>)=>Promise<void>
}) {
  const id=item.id
  return <ResourceCard item={item} locale={locale} meta={<>
    {recent&&!!time&&<time dateTime={new Date(time).toISOString()} data-swan-hint={new Date(time).toLocaleString(locale)}>{clock.format(time)} · </time>}
    {item.source==='glass'?'Liquid Glass UI':item.author||t[item.kind]} · {t[item.kind]}
  </>} controls={<div className="ws-card-actions" role="group" aria-label={titleFor(item,locale)}>
    {saved&&!recent&&<GlassButtonGroupItem className="ws-mini" data-swan-hint={t.add} aria-label={t.add} onClick={()=>dialog({action:'file',id})}><Icon name="folder"/></GlassButtonGroupItem>}
    {recent&&<GlassButtonGroupItem disabled={pending} className="ws-mini" data-swan-hint={t.forget} aria-label={t.forget} onClick={()=>void mutate({action:'forget',id})}><Icon name="close"/></GlassButtonGroupItem>}
    <GlassButtonGroupItem className="ws-mini" disabled={pending} data-swan-hint={saved?t.unsave:t.save}
      aria-label={saved?t.unsave:t.save} aria-pressed={saved} onClick={()=>void mutate({action:saved?'unsave':'save',id})}>
      <Icon name="saved" fill={saved}/>
    </GlassButtonGroupItem>
  </div>}/>
})

export function Library({desk,recent,locale,patch,pending,suspended}:Props) {
  const t=useMemo(()=>words(locale),[locale])
  const [kind,filter]=useState<Filter>('all')
  const [q,query]=useState('')
  const [active,select]=useState('')
  const dragStart=useRef<HTMLElement|null>(null)
  // The horizontal glass lens tracks only X. For wrapped folders let the
  // browser hit-test the release, keeping clicks and keyboard input native.
  function beginFolderDrag(event:PointerEvent<HTMLDivElement>){
    if(!event.isPrimary||event.button!==0)return
    dragStart.current=null
    const tab=(event.target as Element).closest<HTMLElement>('.ws-folder-tabs [role=radio]')
    if(!tab||!tab.parentElement||tab.parentElement.clientHeight<2*tab.offsetHeight)return
    event.stopPropagation()
    dragStart.current=tab
  }
  function endFolderDrag(event:PointerEvent<HTMLDivElement>){
    if(!event.isPrimary||event.button!==0)return
    const start=dragStart.current
    dragStart.current=null
    if(!start)return
    const tab=(event.target as Element).closest<HTMLElement>('.ws-folder-tabs [role=radio]')
    if(tab&&tab!==start){
      tab.focus()
      tab.click()
    }
  }
  const [modal,open]=useState<Modal>()
  const [error,say]=useState('')
  const [name,type]=useState('')
  const [limit,take]=useState(18)
  const [moving,mark]=useState<{id:string;folder:string;include:boolean}>()
  const [revisions,resetCheckbox]=useState<Record<string,number>>({})
  const folderCount=useMemo(()=>folderCounter(locale),[locale])
  const records=useMemo(()=>new Map(desk.records.map(row=>[row.id,row])),[desk.records])
  const saved=useMemo(()=>new Set(desk.saved),[desk.saved])
  const folder=desk.folders.find(f=>f.id===active)
  const unfiled=useMemo(()=>{
    const filed=new Set(desk.folders.flatMap(f=>f.items))
    return desk.saved.filter(key=>!filed.has(key))
  },[desk.folders,desk.saved])
  const folders=useMemo(()=>[
    folderTab('all',t.all,desk.saved.length,0),
    ...desk.folders.map((f,i)=>folderTab(f.id,f.name,f.items.length,i+1)),
    ...(desk.folders.length?[folderTab('free',t.unfiled,unfiled.length,5)]:[]),
  ],[t,desk.folders,desk.saved.length,unfiled.length])
  const selected=recent?desk.recent:active==='free'?unfiled:folder?.items||desk.saved
  const {items,missing}=useMemo(()=>{
    const terms=q.toLowerCase().trim().split(/\s+/).filter(Boolean)
    const items:Resource[]=[],missing:string[]=[]
    for (const id of selected) {
      const item=records.get(id)
      if (!item){ missing.push(id);continue }
      if (kind!=='all'&&item.kind!==kind)continue
      if (terms.length) {
        const text=[titleFor(item,locale),item.title,item.author,item.category,item.source,item.work?.tags,item.snapshot?.tags?.join(' '),t[item.kind]].join(' ').toLowerCase()
        if (!terms.every(x=>text.includes(x)))continue
      }
      items.push(item)
    }
    return {items,missing}
  },[selected,records,kind,q,t,locale])
  const today=dayOf(Date.now())
  const clock=useMemo(()=>new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),[locale])
  const date=useMemo(()=>new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',weekday:'short'}),[locale])
  const byDay=useMemo(()=>{
    const groups=new Map<string,Resource[]>()
    for(const item of items.slice(0,limit)){
      const ts=desk.recentAt[item.id]
      const diff=today-dayOf(ts)
      const label=!recent?'':!ts?t.undated:diff===0?t.today:diff===1?t.yesterday:date.format(ts)
      const group=groups.get(label)||[]
      group.push(item)
      groups.set(label,group)
    }
    return [...groups]
  },[items,limit,desk.recentAt,today,recent,t,date])
  const dialog=useCallback((value?:Modal)=>{
    say('');type(value?.action==='rename'?folder?.name||'':'');open(value)
  },[folder?.name])
  const choose=useCallback((id:string)=>{select(id);take(18)},[])
  const mutate=useCallback(async(payload:Record<string,unknown>,close=false)=>{
    if (pending) return
    say('')
    const file=payload.action==='file'?{id:String(payload.id),folder:String(payload.folder),include:!!payload.include}:undefined
    if(file)mark(file)
    let applied=false
    try{
      applied=await patch(payload)
      if (applied) {
        if(close)dialog()
        if(payload.action==='deleteFolder')choose('')
      } else if(file)say(t.failed)
    } catch(e){say(e instanceof ApiIssue&&locale==='zh'?e.message:t.failed)}
    finally{
      if(file){
        mark(undefined)
        // A fast rejection can batch both marks. Checkbox mirrors only changed props,
        // so reset its local state for the failed row even if checked never changed.
        if(!applied)resetCheckbox(prev=>({...prev,[file.folder]:(prev[file.folder]??0)+1}))
      }
    }
  },[pending,patch,dialog,choose,locale,t.failed])
  // Keep the draft in this account's component, but remove all private DOM and dialogs.
  if(suspended)return null
  const changed=!!q||kind!=='all'||!!active
  return <section className="ws-collection" aria-label={recent?t.recent:t.saved}>
    {!recent&&<div className="ws-folders" onPointerDownCapture={beginFolderDrag} onPointerUpCapture={endFolderDrag}>
      <GlassTabs size="lg" className="ws-folder-tabs" aria-label={t.folder} options={folders}
        value={folder?.id||(active==='free'&&desk.folders.length?'free':'all')} onValueChange={id=>choose(id==='all'?'':id)}/>
      <GlassButton className="ws-create" onClick={()=>dialog({action:'newFolder'})} icon={<Icon name="new"/>} iconPosition="start">{t.newFolder}</GlassButton>
    </div>}
    {folder&&<div className="ws-privacy"><strong>{folder.name}</strong>
      <GlassButtonGroup size="sm" className="bg-surface text-foreground" aria-label={t.manage} disabled={pending}>
        <GlassButtonGroupItem onClick={()=>dialog({action:'rename'})}>{t.rename}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem onClick={()=>dialog({action:'deleteFolder'})}>{t.deleteFolder}</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>}
    {recent&&<div className="ws-privacy">
      <span><Icon name="lock" size={15}/>{desk.paused?t.paused:t.privateHistory}</span>
      <GlassButtonGroup size="sm" className="bg-surface text-foreground" aria-label={t.recent} disabled={pending}>
        <GlassButtonGroupItem onClick={()=>void mutate({action:'pause',paused:!desk.paused})}>
          <Icon name={desk.paused?'play':'pause'} size={15}/>{desk.paused?t.resume:t.pause}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem disabled={!desk.recent.length} onClick={()=>dialog({action:'clear'})}><Icon name="remove" size={15}/>{t.clear}</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>}
    <div className="ws-tools">
      <Filters locale={locale} kind={kind} change={next=>{filter(next);take(18)}}/>
      <Search locale={locale} q={q} change={text=>{query(text);take(18)}}/>
    </div>
    {!modal&&error&&<p className="uc-error" role="alert">{error}</p>}
    {byDay.map(([label,rows])=><div key={label} className="ws-day">
      {label&&<h2>{label}<span>{rows.length}</span></h2>}
      <div className="sw-grid ws-tiles">
        {rows.map(item=><LibraryCard key={item.id} item={item} locale={locale} t={t} recent={recent} saved={saved.has(item.id)}
          time={desk.recentAt[item.id]} clock={clock} pending={pending} dialog={dialog} mutate={mutate}/>)}
      </div>
    </div>)}
    {items.length>limit&&<More locale={locale} load={()=>take(limit+18)}/>}
    {missing.length>0&&!q.trim()&&kind==='all'&&<details className="ws-missing"><summary>{t.missing} · {missing.length}</summary>
      {missing.map((id,i)=><div key={id}><span>{t.missing} #{i+1}</span>
        <button disabled={pending} onClick={()=>void mutate({action:recent?'forget':'unsave',id})}>{recent?t.forget:t.unsave}</button></div>)}</details>}
    {!items.length&&<Empty title={changed?t.empty:recent?t.emptyHistory:t.emptySaved} icon={recent?'recent':'saved'}
      text={changed?t.reset:t.browse} action={()=>{if(!changed)return location.assign(localizedPath('/components',locale));choose('');filter('all');query('')}}/>}
    {modal&&<Dialog title={modal.action==='file'?t.add:t[modal.action]} onClose={()=>dialog()}>
      {modal.action==='file'?<>
        <div className="ws-file-list" role="group" aria-label={t.folder}>{desk.folders.map(f=>{
          const include=moving?.folder===f.id&&moving.id===modal.id?moving.include:f.items.includes(modal.id!)
          // One glass Checkbox per folder: its own label names the folder and says how many
          // items it holds, so the row carries no second label and one press toggles once.
          return <div className="ws-file-row" key={f.id}>
            <Checkbox key={revisions[f.id]??0} size="sm" label={f.name} description={folderCount(f.items.length)}
              checked={include} disabled={pending}
              onChange={next=>void mutate({action:'file',id:modal.id,folder:f.id,include:next})}/>
          </div>
        })}</div>
        <footer><GlassButton size="sm" onClick={()=>dialog({action:'newFolder',id:modal.id})}>{t.newFolder}</GlassButton>
          <GlassButton size="sm" material="tinted" className="uc-primary" onClick={()=>dialog()}>{t.done}</GlassButton></footer>
      </>:<form onSubmit={e=>{
        e.preventDefault()
        void mutate({action:modal.action,folder:folder?.id,name,id:modal.id},true)
      }}>
        {modal.action==='clear'?<p>{t.clearAsk}</p>:modal.action==='deleteFolder'?<p>{t.keepItems}</p>:
          <label>{t.folderName}<PortalInput required maxLength={32} value={name} className="ws-folder-name" onValueChange={type}/></label>}
        <footer><GlassButton size="sm" type="button" onClick={()=>dialog()}>{t.cancel}</GlassButton>
          <GlassButton size="sm" material="tinted" className="uc-primary" type="submit" disabled={pending}>{t.confirm}</GlassButton></footer>
      </form>}
      {error&&<p className="uc-error" role="alert">{error}</p>}
    </Dialog>}
  </section>
}
