import { Related } from '../collection/related'
import { AgentMenu } from '../ai-handoff'
import { SwanSelect } from '@/site/controls/choice'
import { useHydrated, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { column } from '../chrome'
import { SaveComponent, useAccount } from '../account'
import { FeedbackLink } from './feedback-link'
import { measure, useSearchMeasure } from '../activity'
import { arranged, useDiscovery } from './discovery'
import { FeatureIntro } from './feature'
import { dashboardPath, localizedPath, type Locale, brand } from '../i18n'
import { usePublication } from '../publication'
import { EntryCards } from '../collection/cards'
import { collection } from '../collection/catalog'
import { labels } from '../collection/labels'
import { categories } from '../collection/classify'
import { useLocalSearch } from '../collection/search-local'
import { createSearchQuery } from '../collection/search'
import { indexCreator } from '../collection/site-catalog'
import { indexCommunitySites, matchCommunitySiteIds } from './community-site-search'
import { SitesReturn } from '../collection/site-return'
import { words } from './words'
import { writing } from './writing'
import { api, ApiIssue, asResource, communityName, kinds, matches, origins, useData, type Desk, type Work, type Resource } from './model'
import { Avatar, Dialog, WorkPreview } from './preview'
import { SourceView } from './lab-view'
import { countCopy, useWorkView } from './creator-activity'
import { isProjectCode } from './lab-project'
import { Filters, Icon, Empty, More, Search, type Filter } from './controls'
import { ResourceCard } from './tile'
import { copyFor } from './lex'
import { PublicProfile } from './profile'
import { usePurchase } from './wallet'
import { Badge } from './portal'
import { type GrowthNetwork, type GrowthPublicAuthor } from './creator-profile-growth'
import { collectionWords, PublicCollections, type CollectionData, type PublicCollectionsHub } from './collections'
import { ChallengesBoard, challengeWords, type ChallengeOwnEntry, type ChallengeHub } from './challenges'
import { WorkSocial } from '../collection/community-social'
import './community.css'

type LocaleProp={locale:Locale}
type Board={items:(Resource&{saves:number})[];threshold:number}
const spans=['week','month','forever'] as const
const plain=(value:unknown)=>typeof value==='string'?value:''

export function Community({locale}:LocaleProp){
  const ready=useHydrated()
  const params=useLocation({select:l=>l.search}) as Record<string,unknown>
  const search=ready?params:{}
  const item=plain(search.item)
  const curation=!!plain(search.collection)||!!plain(search.challenge)||search.tab==='collections'||search.tab==='challenges'
  // Do not remount filters or refetch the feed when changing a local facet.
  const routed=ready&&Object.keys(search).some(key=>key!=='kind'&&key!=='origin'&&search[key]!==undefined)
  return <main className={column+' uc-community'}>
    {item?<ReadWork key={'item:'+item} id={item} locale={locale}/>:curation?<CurationHub key={routed?'routed':'base'} locale={locale} search={search}/>:<Discover key={routed?'routed':'base'} locale={locale} search={search}/>}
  </main>
}

type CommunityHub=PublicCollectionsHub&ChallengeHub&{
  collections?:readonly CollectionData[]
  challenges?:ChallengeHub['challenges']
  counts?:{collections?:number;challenges?:number}
}
type CommunityDesk=GrowthNetwork&{
  collections?:readonly CollectionData[]
  challengeEntries?:readonly ChallengeOwnEntry[]
}

type CommunitySection='latest'|'picks'|'hot'|'collections'|'challenges'
function CommunityTabs({locale,section,pick}:{locale:Locale;section:CommunitySection;pick:(next:CommunitySection)=>void}){
  const nav=useRef<HTMLElement>(null)
  const t=words(locale)
  const entries=[
    ['latest','works',t.latest],['picks','star',copyFor(locale).editPick],['hot','hot',t.hot],
    ['collections','albums',collectionWords(locale).publicTitle],['challenges','flag',challengeWords(locale).boardKicker],
  ] as const
  useEffect(()=>{
    const root=nav.current
    const selected=root?.querySelector<HTMLElement>('[aria-current]')
    if(!root||!selected)return
    const rect=selected.getBoundingClientRect(),bounds=root.getBoundingClientRect()
    if(rect.right>bounds.right)root.scrollLeft+=rect.right-bounds.right+16
    if(rect.left<bounds.left)root.scrollLeft+=rect.left-bounds.left-16
  },[section,locale])
  // Some destinations open a new route. Let arrows move focus without navigating.
  return <nav ref={nav} className="uc-main-switch sn-toolbar-rail" aria-label={communityName[locale]}>
    <GlassButtonGroup size="md" tempo="quick" className="bg-surface text-foreground" aria-label={communityName[locale]}>
      {entries.map(([key,icon,text])=><GlassButtonGroupItem key={key} aria-current={section===key?'page':undefined}
        onClick={()=>pick(key)}><Icon name={icon}/>{text}</GlassButtonGroupItem>)}
    </GlassButtonGroup>
  </nav>
}

// History can restore a collection without remounting the community route.
// Change the resource key so the previous snapshot stays hidden during validation.
function useCreatorEpoch(viewer:string,active:boolean){
  const [visit,setVisit]=useState(0)
  useEffect(()=>{
    if(!active)return
    const refresh=()=>setVisit(n=>n+1)
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)refresh()}
    window.addEventListener('popstate',refresh)
    window.addEventListener('pageshow',restore)
    return ()=>{
      window.removeEventListener('popstate',refresh)
      window.removeEventListener('pageshow',restore)
    }
  },[active])
  return viewer+':'+visit
}

function CurationHub({locale,search}:{locale:Locale;search:Record<string,unknown>}){
  const t=words(locale)
  const account=useAccount()
  const userId=account.profile?.user.id||''
  const challenge=plain(search.challenge)
  const collections=!challenge&&search.tab!=='challenges'
  const visit=useCreatorEpoch(userId||'guest',collections)
  const hub=useData<CommunityHub>('/api/creator?id=community',visit)
  const network=useData<CommunityDesk>(userId?'/api/network':'',visit)
  const deskRequest=useData<{user:unknown}>('/api/desk?optional=1',userId||'guest')
  const desk=userId&&deskRequest.data?.user?deskRequest.data as unknown as Desk:null
  const reload=async()=>{
    hub.retry()
    network.retry()
    if(userId)deskRequest.retry()
  }
  const create=()=>location.assign(dashboardPath(locale,'new'))
  const tab=(next:CommunitySection)=>location.assign(localizedPath('/community'+(next==='latest'?'':'?tab='+next),locale))
  return <>
    <div className="uc-head">
      <div><h1>{communityName[locale]}</h1></div>
      <GlassButton material="tinted" className="uc-primary" size="sm" onClick={create} icon={<Icon name="new"/>}>{t.newWork}</GlassButton>
    </div>
    <CommunityTabs locale={locale} section={collections?'collections':'challenges'} pick={tab}/>
    {hub.failed?<Empty title={t.failed} text={t.retry} action={hub.retry}/>:
      collections?<PublicCollections locale={locale} hub={hub.data} ownCollections={network.data?.collections}
          onEdit={()=>location.assign(dashboardPath(locale,'albums'))}/>:
      !hub.data?<div className="uc-pending" aria-busy>{t.loading}</div>:
        <ChallengesBoard locale={locale} hub={hub.data} desk={desk} data={network.data||null} reload={reload}/>}
  </>
}

function Discover({locale,search}:{locale:Locale;search:Record<string,unknown>}) {
  const t=words(locale)
  const {hidden}=usePublication()
  const navigate=useNavigate()
  const hot=search.tab==='hot'&&!plain(search.author)
  const picks=search.tab==='picks'&&!plain(search.author)
  const c=copyFor(locale)
  const today=spans.find(k=>k===search.range)??'week'
  const days={week:7,month:30,forever:'all'}[today]
  const kind:Filter=kinds.find(k=>k===search.kind)??'all'
  const origin=origins.find(x=>x===search.origin)
  const [limit,take]=useState(18)
  const author=plain(search.author)
  const {query,setQuery,state}=useLocalSearch({section:'community',search})
  const terms=useMemo(()=>query.trim().toLowerCase().split(/\s+/).filter(Boolean),[query])
  const curatedList=useDiscovery(picks)
  const current=curatedList.data?.feature
  const requested=plain(search.feature)
  const focused=!!current&&requested===current.id
  const latest=useData<Work[]>(hot||picks?'':'/api/community')
  const chart=useData<Board>(hot?'/api/charts?days='+days+'&kind='+kind:'')
  const account=useAccount()
  const prev=useRef(account.profile?.state.saved)
  useEffect(()=>{
    const next=account.profile?.state.saved
    if(hot&&prev.current&&next&&prev.current.join('|')!==next.join('|'))chart.retry()
    prev.current=next
  },[hot,account.profile?.state.saved])
  const status=hot?chart:picks?curatedList:latest
  function update(delta:Record<string,unknown>){
    take(18)
    const next:Record<string,unknown>={...search,q:undefined,...delta}
    void navigate({to:'.',search:next,state:'q' in delta?{}:state,replace:true,resetScroll:false})
  }
  const visit=useCreatorEpoch(account.profile?.user.id||'guest',!!author)
  const authorRequest=useData<GrowthPublicAuthor>(author?'/api/creator?id='+encodeURIComponent(author):'',visit)
  const album=plain(search.album)
  const selectedAlbum=authorRequest.data?.albums.find(a=>a.id===album)
  const ordered=selectedAlbum?.items
  const pageName=authorRequest.data?[selectedAlbum?.title,authorRequest.data.nickname].filter(Boolean).join(' · '):
    focused?current.title:''
  useEffect(()=>{
    if(!pageName)return
    const before=document.title
    const label=pageName+' · '+brand(locale)
    document.title=label
    return ()=>{if(document.title===label)document.title=before}
  },[pageName,locale])
  const curated=useMemo(()=>arranged(curatedList.data),[curatedList.data])
  const selected=useMemo(()=>curated.filter(item=>(!focused||current.items.includes(item.id))&&(kind==='all'||item.kind===kind)&&terms.every(word=>
    [item.title,item.author,item.category,item.editorNote,item.work?.tags,item.work?.description].join(' ').toLowerCase().includes(word))),
    [curated,focused,current,kind,terms])
  const siteIndex=useMemo(()=>{
    if(hot||picks||kind!=='site')return null
    return indexCommunitySites(latest.data,indexCreator)
  },[hot,picks,kind,latest.data])
  const siteMatches=useMemo(()=>matchCommunitySiteIds(siteIndex,query,createSearchQuery),[siteIndex,query])
  const list=useMemo(()=>{
    if(hot)return chart.data?.items||[]
    if(picks)return selected
    const works=(latest.data||[]).filter(w=>(!author||w.creator===author)&&(!origin||w.origin===origin)&&
      (kind==='all'||w.kind===kind)&&(!terms.length||(siteMatches?siteMatches.has(w.id):matches(w,terms))))
    if(!author||!album)return works.map(asResource)
    const byId=new Map(works.map(work=>[work.id,work]))
    return (ordered||[]).map(id=>byId.get(id)).filter((w):w is Work=>!!w).map(asResource)
  },[hot,chart.data,picks,selected,latest.data,author,origin,kind,terms,siteMatches,album,ordered])
  const studies=useMemo(()=>(!hot&&!picks&&!author&&(!origin||origin==='find')&&(kind==='all'||kind==='component'))?collection.filter(item=>
    item.kind==='community'&&!hidden.has(item.id)&&(origin!=='find'||!!item.sample.reference)&&terms.every(word=>
      [item.sample.reference,item.sample.author,item.sample.keywords,...Object.values(item.title),...Object.values(item.sample.summary)].join(' ').toLowerCase().includes(word))):[],
    [hot,picks,author,origin,kind,hidden,terms])
  const spotlight=studies.length>0
  useSearchMeasure(query,list.length+studies.length,!hot&&!!status.data)
  const create=()=>location.assign(dashboardPath(locale,'new'))
  return <>
    <div className="uc-head">
      <div>{author?<a className="uc-back" href={localizedPath('/community',locale)}><Icon name="back"/>{communityName[locale]}</a>:<h1>{communityName[locale]}</h1>}</div>
      <GlassButton material="tinted" className="uc-primary" size="sm" onClick={create} icon={<Icon name="new"/>}>{t.newWork}</GlassButton>
    </div>
    {author&&<PublicProfile request={authorRequest} locale={locale} handle={author} album={album} choose={album=>update({album,kind:undefined,q:undefined,origin:undefined})}/>}
    {!author&&<CommunityTabs locale={locale} section={hot?'hot':picks?'picks':'latest'} pick={next=>{
      if(next==='latest')update({tab:undefined,range:undefined,feature:undefined})
      else if(next==='picks')update({tab:next,feature:undefined,origin:undefined,range:undefined,q:undefined})
      else if(next==='hot')update({tab:next,q:undefined,origin:undefined,feature:undefined})
      else location.assign(localizedPath('/community?tab='+next,locale))
    }}/>}
    {picks&&requested&&curatedList.data&&!focused&&<p className="ed-expired" role="status">{c.featureEnded}</p>}
    {picks&&current&&<FeatureIntro locale={locale} feature={current} active={focused}/>}
    <div className="uc-tools">
      <Filters locale={locale} kind={kind} change={x=>update({kind:x==='all'?undefined:x})}/>
      {hot?<GlassTabs size="sm" aria-label={t.hot} value={today} options={spans.map(value=>({value,label:t[value]}))}
        onValueChange={range=>update({range})}/>:
        <Search locale={locale} q={query} change={q=>{take(18);setQuery(q)}}/>}
    </div>
    {hot?<p className="uc-about">{t.chartInfo}</p>:picks?null:
      <div className="uc-scopes sn-toolbar-rail">
        <GlassTabs size="sm" aria-label={t.allOrigins} value={origin||'all'}
          options={[
            {value:'all','aria-label':t.allOrigins,label:<><span className="uc-scope-full">{t.allOrigins}</span><span className="uc-scope-short">{t.all}</span></>},
            ...origins.map(value=>({value,label:t[value]})),
          ]}
          onValueChange={value=>update({origin:value==='all'?undefined:value})}/>
      </div>}
    {status.failed?<Empty title={t.failed} text={t.retry} action={status.retry}/>:
      author&&album&&!authorRequest.data?null:
      author&&album&&!selectedAlbum?<Empty title={collectionWords(locale).unavailable} icon="albums"
        text={collectionWords(locale).backToCreator} action={()=>update({album:undefined,kind:undefined,origin:undefined})}/>:
      !status.data?<div className="uc-pending" aria-busy>{t.loading}</div>:
        !!list.length?<div className="sw-grid uc-feed">
          {list.slice(0,limit).map((item,i)=><ResourceCard key={item.id} item={item} locale={locale} rank={hot?i+1:undefined}
            meta={picks?<span className="sp-editor-note" data-swan-hint={selected[i].editorNote}>{item.source==='glass'?'Liquid Glass UI':item.author}{selected[i].editorNote&&' · '+selected[i].editorNote}</span>:hot?<><strong>{chart.data!.items[i].saves.toLocaleString(locale)} {t.save}</strong> · {item.source==='glass'?'Liquid Glass UI':item.author}</>:undefined}/>)}
        </div>:!spotlight?<Empty title={hot?t.chartEmpty:(query||author||origin||kind!=='all'?t.empty:t.communityEmpty)} icon={hot?'hot':'works'}
          text={hot?t.browse:query||author||origin||kind!=='all'?t.reset:t.newWork}
          action={hot?()=>location.assign(localizedPath('/components',locale)):query||author||origin||kind!=='all'?()=>update({q:undefined,origin:undefined,kind:undefined,author:undefined}):create}/>:null}
    {list.length>limit&&<More locale={locale} load={()=>take(limit+18)}/>}
    {spotlight&&!!status.data&&<div className="uc-curated"><h2>{origin==='find'?t.studies:labels(locale).community}</h2><EntryCards entries={studies} locale={locale}/></div>}
  </>
}

function ReadWork({locale,id}:LocaleProp&{id:string}){
  const t=words(locale),w=writing(locale)
  const back=localizedPath('/community',locale)
  const fromSites=useLocation({select:l=>l.state.fromSites})
  const {enter,profile}=useAccount()
  const {data:work,failed,retry}=useData<Work>('/api/community?item='+encodeURIComponent(id),profile?.user.id||'guest')
  const purchase=usePurchase(locale,work,retry)
  useWorkView(work)
  useEffect(()=>{
    if(!work?.price||!profile?.user.id)return
    const check=()=>{if(document.visibilityState==='visible')retry()}
    const timer=window.setInterval(check,30000)
    document.addEventListener('visibilitychange',check)
    window.addEventListener('focus',check)
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)}
  },[id,work?.price,profile?.user.id])
  const related=useData<{parent:Work|null;remixes:Work[]}>('/api/community?related='+encodeURIComponent(id)).data
  const [limit,changeLimit]=useState(4)
  const [code,toggle]=useState(false)
  const [copied,say]=useState('')
  const [linkState,showLink]=useState<'copied'|'failed'>()
  const [report,show]=useState(false)
  const [received,success]=useState(false)
  useEffect(()=>{
    if(work)document.title=work.title+' · '+work.credit+' · '+brand(locale)
  },[locale,work])
  async function share() {
    try {
      await navigator.clipboard.writeText(new URL(back+'?item='+id,location.origin).href)
      showLink('copied')
    }catch{showLink('failed')}
    window.setTimeout(()=>showLink(undefined),2200)
  }
  async function copy(){
    try {
      await navigator.clipboard.writeText(work!.code!)
      countCopy(work!)
      measure('copy')
      say(t.copied)
    }catch{say(t.failed)}
    window.setTimeout(()=>say(''),2100)
  }
  if (!work)return failed&&fromSites?<><SitesReturn locale={locale} className="uc-back"/><Empty title={t.missing} text={t.retry} action={retry}/></>:
    failed?<Empty title={t.missing} text={t.back} action={()=>location.assign(back)}/>:<div className="uc-pending">{t.loading}</div>
  const local=work.source.startsWith('/')
  const link=local?related?.parent?localizedPath(work.source,locale):'':work.source
  const reuse=!!work.code&&work.license!=='reference'&&work.origin!=='find'
  return <div className="uc-single">
    {fromSites?<SitesReturn locale={locale} className="uc-back"/>:<a className="uc-back" href={back}><Icon name="back"/>{communityName[locale]}</a>}
    <div className="uc-head">
      <div>
        <h1><bdi>{work.title}</bdi></h1>
        <p><a href={back+'?author='+encodeURIComponent(work.creator)}><Avatar name={work.credit} size={23} photo={work.avatar}/><bdi>{work.credit}</bdi>{work.certified&&<Badge locale={locale}/>}</a> · {t[work.origin]} · {work.kind==='component'?categories[work.category][locale]:t[work.kind]}</p>
      </div>
      <div className="uc-actions">
        {purchase}
        {work.ai&&!work.price&&work.license!=='reference'&&work.origin!=='find'&&
          <AgentMenu id={id} title={work.title} locale={locale} image={work.picture?'/api/showcase/'+id+'/cover?v='+work.published:undefined}/>}
        {reuse&&<GlassButton size="sm" material="tinted" className="uc-primary" asChild><a href={dashboardPath(locale,'remix='+id)}>{w.remixAction}</a></GlassButton>}
        <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={work.title}>
          {link&&!local&&<>
            <GlassButtonGroupItem asChild><a href={link} target="_blank" rel="noopener noreferrer ugc nofollow">{t.visit} ↗</a></GlassButtonGroupItem>
            <GlassButtonGroupSeparator/>
          </>}
          <GlassButtonGroupItem className="size-8! p-0!" onClick={share} data-swan-hint={t.copyLink} aria-label={t.copyLink}>
            <Icon name={linkState==='copied'?'check':'pin'} size={16}/>
          </GlassButtonGroupItem>
          <FeedbackLink grouped locale={locale} id={id}/>
          <SaveComponent grouped slug={id} locale={locale}/>
        </GlassButtonGroup>
        {linkState&&<span className="uc-copy-alert" role="status">{t[linkState]}</span>}
      </div>
    </div>
    <section className="uc-stage" data-priced={!!work.price||undefined}>
      {work.code&&<div>
        <GlassTabs size="sm" value={code?'code':'preview'} aria-label={t.preview} onValueChange={v=>toggle(v==='code')}
          options={[{value:'preview',label:t.preview},{value:'code',label:t.sourceCode}]}/>
        {(reuse||work.unlocked)&&!isProjectCode(work.code)&&<GlassButton size="sm" onClick={()=>void copy()}>{copied||t.copy}</GlassButton>}
      </div>}
      {code&&work.code?<SourceView code={work.code} locale={locale} work={work} allowed={reuse||work.unlocked}/>:<WorkPreview work={work} locale={locale}/>}
    </section>
    <div className="uc-foot">
      <div>
        <p>{work.description}</p>
        {work.tags&&<div>{work.tags.split(', ').map(x=><a key={x} href={back+'?q='+encodeURIComponent(x)}>#{x}</a>)}</div>}
        {work.changes&&<p><strong>{t.changes}</strong>　{work.changes}</p>}
      </div>
      <aside>
        {work.author&&<p>{t.author}{local||!link?<b><bdi>{work.author}</bdi></b>:<a href={link} target="_blank" rel="noopener noreferrer ugc nofollow"><bdi>{work.author}</bdi> ↗</a>}</p>}
        {related?.parent&&<p>{t.originalWork}<a href={link}><bdi>{related.parent.title}</bdi> →</a></p>}
        <p>{t.license}<b>{work.license==='reference'?t.reference:work.license}</b></p>
        <p>{t.published}<b>{new Date(work.published!).toLocaleDateString(locale)}</b></p>
        <GlassButtonGroup size="sm" tempo="quick" className="uc-rights bg-surface text-foreground" aria-label={t.license}>
          <GlassButtonGroupItem asChild><a href={dashboardPath(locale,'rights='+id)}>{copyFor(locale).copyright} ↗</a></GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem disabled={received} onClick={()=>enter(()=>show(true))}>{t.report}</GlassButtonGroupItem>
        </GlassButtonGroup>
        {received&&<p role="status">{t.reported}</p>}
      </aside>
    </div>
    <WorkSocial locale={locale} work={id}/>
    {!!related?.remixes.length&&<section className="uc-curated uc-related">
      <h2>{t.derived} · {related.remixes.length}</h2>
      <div className="sw-grid uc-feed">{related.remixes.slice(0,limit).map(child=>
        <ResourceCard key={child.id} item={asResource(child)} locale={locale}/>)}</div>
      {limit<related.remixes.length&&<More locale={locale} load={()=>changeLimit(limit+8)}/>}
    </section>}
    <Related key={id} id={id} locale={locale}/>
    {report&&<Report id={id} locale={locale} cancel={()=>show(false)} finish={()=>{show(false);success(true)}}/>}
  </div>
}

function Report({locale,id,cancel,finish}:LocaleProp&{id:string;cancel:()=>void;finish:()=>void}) {
  const t=words(locale)
  const {profile}=useAccount()
  const [busy,wait]=useState(false)
  const [error,say]=useState('')
  return <Dialog title={t.report} onClose={()=>{if(!busy)cancel()}}><form onSubmit={async e=>{
    e.preventDefault()
    if (busy||!profile)return
    const form=new FormData(e.currentTarget)
    wait(true)
    try {
      await api('/api/studio',{action:'report',id,reason:form.get('reason'),note:form.get('note')},profile.user.id)
      finish()
    } catch(error){say(error instanceof ApiIssue&&locale==='zh'?error.message:t.failed)}
    finally{wait(false)}
  }}>
    <label>{t.report}<SwanSelect name="reason">{(['copyright','broken','unsafe','other'] as const).map(x=><option key={x} value={x}>{t[x]}</option>)}</SwanSelect></label>
    <label>{t.note}<textarea name="note" rows={4} maxLength={480}/></label>
    {error&&<p role="alert" className="uc-error">{error}</p>}
    <footer><GlassButton size="sm" disabled={busy} onClick={cancel}>{t.cancel}</GlassButton>
      <GlassButton size="sm" type="submit" material="tinted" className="uc-primary" disabled={busy||!profile}>{t.confirm}</GlassButton></footer>
  </form></Dialog>
}
