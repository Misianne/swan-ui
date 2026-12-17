import { SwanSelect } from '@/site/controls/choice'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { inboxCopy } from './inbox-copy'
import { localizedPath } from '../i18n'
import { api, useData } from './model'
import { copyFor } from './lex'
import { words } from './words'
import { Icon,Empty } from './controls'
import { type Area, type Personal, personal, State, Row, useTask, shortDate } from './portal'
import { AccountSafety, Disputes } from './security'
import { ProfileEditor, Portfolio, Following } from './profile'
import { Wallet } from './wallet'
import { MemberFeedback } from './feedback'
import { WorkInsights } from './creator-insights'
import { creatorWords } from './creator-words'
import type { GrowthNetwork } from './creator-profile-growth'
import { CollectionsStudio } from './collections'

type Props=Area&{tab:Personal;workId?:string;privacyCase?:boolean}

export function PersonalHome({tab,workId,privacyCase,...props}:Props){
  const {locale,desk}=props
  const t=copyFor(locale)
  const enabled=desk.access.demo
  const isAuthor=tab==='profile'||tab==='network'||tab==='albums'
  const tabs=personal.filter(k=>enabled||!['income','wallet'].includes(k))
  const source=useData<GrowthNetwork>(isAuthor?'/api/network':'')
  return <section className="sp-shell">
    <nav className="sp-side" aria-label={t.hub}>
      {tabs.map(k=>
        <a key={k} href={'#'+k} aria-current={tab===k?'page':undefined} data-divider={k==='security'||k==='wallet'||undefined}>
          <Icon name={k} size={17}/>{t[k]}{k==='inbox'&&desk.access.unread>0&&<span>{desk.access.unread}</span>}
        </a>)}
    </nav>
    <div className="sp-view" key={tab}>
      <div className="sp-title">
        <h2>{t[tab]}</h2>
        <SwanSelect className="sp-jump" leading={<Icon name={tab}/>} caption={<><span>{t.hub} / </span>{t[tab]}</>} aria-label={t.hub} value={tab} onValueChange={value=>location.hash=value}>
          {tabs.map(k=><option value={k} key={k}>{t[k]}{k==='inbox'&&desk.access.unread?' ('+desk.access.unread+')':''}</option>)}
        </SwanSelect>
        {tab!=='feedback'&&desk.access.handle&&<a className="sp-link" aria-label={t.profileVisit} data-swan-hint={t.profileVisit} href={localizedPath('/community?author='+desk.access.handle,locale)}><span>{t.profileVisit}</span><Icon name="out" size={14}/></a>}
      </div>
      {tab==='feedback'?<MemberFeedback {...props}/>:
        tab==='stats'?workId?<WorkInsights key={workId} {...props} id={workId}/>:<Insights {...props}/>:tab==='inbox'?<Inbox {...props}/>:
        tab==='security'?<AccountSafety {...props}/>:tab==='rights'?<Disputes privacyCase={privacyCase} {...props} workId={workId}/>:
        tab==='wallet'||tab==='income'?enabled?<Wallet {...props} income={tab==='income'}/>:<p>{t.simulation}</p>:
        !source.data?<State locale={locale} {...source}/>:tab==='albums'?<><Portfolio {...props} data={source.data} reload={source.retry}/>
          <CollectionsStudio locale={locale} desk={desk} data={source.data} reload={source.retry}/></>:
        tab==='profile'?<ProfileEditor {...props} data={source.data} reload={source.retry}/>:<Following {...props} data={source.data} reload={source.retry}/>}
    </div>
  </section>
}

type InsightsData={followers:number;total:number;series:number[];works:{id:string;title:string;saved:number;week:number;month:number}[]}
function Trend({locale,series}:{locale:Area['locale'];series:number[]}){
  const t=useMemo(()=>copyFor(locale),[locale])
  const [index,set]=useState(29)
  const peak=Math.max(1,...series)
  const labels=useMemo(()=>{
    const date=new Intl.DateTimeFormat(locale,{month:'short',day:'numeric',timeZone:'Asia/Shanghai'})
    const today=Date.now()
    return series.map((_,i)=>date.format(today-(29-i)*86400000))
  },[locale,series])
  return <div className="sp-panel sp-trend">
        <div className="sp-flex"><h3>{t.trend}</h3><small>{labels[index]} <b>{series[index]}</b></small></div>
        <div className="sp-bars" role="slider" tabIndex={0} aria-valuemin={0} aria-valuemax={29} aria-valuenow={index}
          aria-label={t.trend} aria-valuetext={labels[index]+' · '+series[index]}
          onKeyDown={e=>{
            const next:Record<string,number>={ArrowLeft:index-1,ArrowRight:index+1,ArrowDown:index-1,ArrowUp:index+1,Home:0,End:29}
            if(!Object.hasOwn(next,e.key))return
            e.preventDefault()
            set(Math.min(29,Math.max(0,next[e.key])))
          }}>
          {series.map((n,i)=><div key={i} onPointerEnter={()=>set(i)} onClick={()=>set(i)} data-current={i===index}>
            <i style={{height:(n/peak)*100+'%'}}/><small>{i%7===0&&i<27||i===29?labels[i]:''}</small>
          </div>)}
        </div><p>{t.valid}</p>
  </div>
}

function Insights({locale}:Area){
  const {data,...status}=useData<InsightsData>('/api/insights')
  const t=copyFor(locale)
  const w=words(locale)
  if(!data)return <State locale={locale} {...status}/>
  const {total,series,followers,works}=data
  return <>
    <div className="sp-overview sn-panel">
      <div className="sp-stats">{[[t.total,total],[t.month,series.reduce((a,b)=>a+b,0)],[t.fans,followers],[w.published,works.length]].map(([name,n])=>
        <div className="sp-stat" key={name}><p>{name}</p><strong>{n.toLocaleString(locale)}</strong></div>)}</div>
      <Trend locale={locale} series={series}/>
    </div>
    <div className="sp-panel sp-best"><h3>{t.popular}</h3>
      {!works.length?<Empty icon="works" title={w.emptyWorks} text={w.newWork} action={()=>location.hash='new'}/>:
      <><header><span>{w.works}</span><span>{t.week}</span><span>{w.month}</span><span>{t.total}</span></header>
      {works.map((work,i)=><a href={'#stats='+work.id} aria-label={work.title+' · '+creatorWords(locale).open} key={work.id}>
        <span><small>{String(i+1).padStart(2,'0')}</small><bdi>{work.title}</bdi><Icon name="stats" size={15}/></span>
        <span>{work.week}</span><span>{work.month}</span><b>{work.saved}</b></a>)}</>}
    </div>
  </>
}

type Message={id:number;label:string;sent:number;text:string;kind:'review'|'account'|'follow'|'case'|'order'|'feedback';target:string;opened:number|null}
function Inbox({locale,desk,refresh}:Area){
  const {data,...status}=useData<{items:Message[]}>('/api/inbox')
  const [filter,set]=useState('all')
  const {run,busy,message}=useTask(locale)
  const w=words(locale),t=copyFor(locale)
  const copy=inboxCopy[locale]
  const root=useRef<HTMLDivElement>(null)
  const pending=useRef<{source:Element;index:number;filter:string}|null>(null)
  useLayoutEffect(()=>{
    const move=pending.current
    if(!move)return
    pending.current=null
    if(!root.current||move.filter!==filter)return
    // Don't steal focus if the user moved on while the request was in flight.
    if(document.activeElement!==move.source&&document.activeElement!==document.body)return
    const rows=root.current.querySelectorAll<HTMLButtonElement>('article > button:first-of-type')
    const target=rows[Math.min(move.index,rows.length-1)]??
      root.current.querySelector<HTMLElement>('.ws-inbox-tabs [aria-checked="true"]')
    target?.focus()
  },[data,filter])
  if(!data)return <State locale={locale} {...status}/>
  const items=data.items.filter(item=>filter==='all'||(filter==='new'?!item.opened:item.kind===filter))
  const hasUnread=data.items.some(item=>!item.opened)
  const empty=!data.items.length?copy.empty:filter==='new'?copy.unread:copy.type
  function showAll(){
    if(document.activeElement)pending.current={source:document.activeElement,index:-1,filter:'all'}
    set('all')
  }
  const labels={all:w.all,new:t.unread,review:t.review,follow:t.followNews,feedback:t.feedback,case:t.rights,order:t.order,account:t.account}
  const update=(action:'read'|'readAll'|'delete',id?:number,path?:string)=>void run(async()=>{
    const source=document.activeElement
    await api('/api/inbox',{action,id},desk.user.id)
    if(source&&!path&&(action!=='read'||filter==='new')){
      pending.current={source,index:items.findIndex(item=>item.id===id),filter}
    }
    status.retry()
    await refresh()
    if(path)location.assign(path.startsWith('/')?localizedPath(path,locale):path)
  })
  return <div className="sp-inbox" ref={root}>
    <div className="sp-flex"><div className="ws-inbox-tabs">
      <GlassTabs size="sm" aria-label={t.inbox} value={filter} onValueChange={set}
        options={Object.entries(labels).filter(([key])=>key!=='order'||desk.access.demo).map(([value,label])=>({value,label}))}/>
      </div>
      <GlassButton size="sm" className="ws-inbox-read" disabled={!hasUnread} aria-disabled={busy||!hasUnread}
        icon={<Icon name="check"/>} iconPosition="start" onClick={()=>update('readAll')}>{t.allRead}</GlassButton></div>
    {message}
    {!items.length?<Empty title={empty} icon="inbox" text={filter==='all'?w.browse:copy.back}
      action={filter==='all'?()=>location.assign(localizedPath('/community',locale)):showAll}/>:
      <div className="sp-panel">{items.map(m=><article key={m.id} data-unread={!m.opened}>
        <span className="sp-sign"><Icon name={m.kind==='follow'?'network':m.kind==='order'?'wallet':m.kind==='case'?'rights':m.kind==='review'?'works':m.kind==='feedback'?'feedback':'security'} size={19}/></span>
        <button aria-disabled={busy} onClick={()=>update('read',m.id,m.target)}><Row title={m.label} info={m.text}/><small><time dateTime={new Date(m.sent).toISOString()}>{shortDate(m.sent,locale)}</time></small></button>
        <button className="ws-mini" aria-disabled={busy} aria-label={`${w.remove}: ${m.label}`} onClick={()=>update('delete',m.id)}><Icon name="close"/></button>
      </article>)}</div>}
  </div>
}
