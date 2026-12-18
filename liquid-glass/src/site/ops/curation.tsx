import { SwanSelect } from '@/site/controls/choice'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { useState, useEffect, useId, useRef } from 'react'
import { PageTurn } from './page-turn'
import { Batch } from './batch'
import { categories, type Category } from '../collection/classify'
import { imageData } from '../space/image'
import { Icon } from '../space/controls'
import { Action, fields } from '../space/portal'
import { Dialog } from '../space/preview'
import { DeskSearch, FormActions, None, Pill, Toggle, ViewLink, dateTime, useDesk, type Management } from './management'
import './curation.css'

type Channel={id:string;name:string;url:string;active:number;auto:number;feed:string;checked:number;lastError:string;total:number}
type Candidate={id:string;channel:string;title:string;source:string;category:Category;note:string;work:string}
type Pick={work:string;title:string;online:boolean;note:string}
type Result={id:string;title:string;path:string;author:string;source:string}
type Person={handle:string;nickname:string}
type CommentRow={id:string;work:string;workTitle:string;owner:string;parent:string;body:string;created:number;updated:number;state:'visible'|'hidden'|'deleted';reason:string;reports:number;author:Person}
type CommentReport={id:string;comment:string;reporter:string;reason:string;note:string;sent:number;work:string;workTitle:string;body:string;state:string;owner:string;author:Person;reporterProfile:Person}
type WorkReport={ticket:string;work:string;title:string;reporter:string;reason:string;note:string;sent:number;edition:number;reporterProfile:Person}
type CollectionRow={id:string;owner:string;ownerProfile:Person;title:string;description:string;kind:'portfolio'|'topic';visibility:'public'|'hidden';state:'pending'|'published'|'rejected'|'hidden';created:number;updated:number;published:number|null;reason:string;items:number}
type ChallengeRow={id:string;owner:string;ownerProfile:Person;title:string;brief:string;rules:string;theme:string;state:'draft'|'open'|'review'|'closed';starts:number;ends:number;featured:number;created:number;updated:number;published:number|null;entries:number;pending:number}
type EntryRow={id:string;challenge:string;challengeTitle:string;work:string;workTitle:string;owner:string;note:string;state:'pending'|'approved'|'rejected'|'withdrawn';created:number;reviewed:number|null;featured:number;author:Person}
type Board={channels:Channel[];items:Candidate[];page:number;total:number;picks:Pick[];results:Result[];
  comments:CommentRow[];commentReports:CommentReport[];workReports:WorkReport[];collections:CollectionRow[];challenges:ChallengeRow[];entries:EntryRow[];
  moderation:{comments:number;commentReports:number;workReports:number;collections:number;entries:number}}
type Modal={type:'candidate'}|{type:'channel';entry?:Channel}|{type:'submit';entry:Candidate}|{type:'pick';entry:Pick}
const actions={channel:'维护设计来源',candidate:'加入候选池',submit:'整理并送审',pick:'编辑推荐语'}
const names={new:'待筛选',submitted:'已送审',dismissed:'已忽略'}
const candidateStates=(Object.keys(names) as (keyof typeof names)[]).map(value=>({value,label:names[value]}))
type Tab='curate'|'picks'|'channels'

function canEditContent(props:{owner?:boolean;permissions?:readonly string[]}){
  if(props.owner)return true
  if(props.permissions)return props.permissions.includes('*')||props.permissions.includes('content.edit')
  return true
}

export function SourceMark({channel}:{channel?:Channel}){
  return <span className="pm-logo" data-source={channel?.feed} aria-hidden>
    {channel?.feed==='shadcn'?<svg viewBox="0 0 24 24" width={22}><path d="M4 19 19 4M12 20l8-8" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round"/></svg>:
      channel?.feed==='animate'?'A':channel?.feed==='reactbits'?'✳':channel?.name.charAt(0)||'↗'}
  </span>
}

export function Curate(props:Management&{tab:Tab}){
  const {tab}=props
  const canEdit=canEditContent(props)
  const editable=useRef(canEdit)
  editable.current=canEdit
  const controls=useRef<HTMLDivElement>(null)
  const turn=(next:number)=>{
    jump(next)
    controls.current?.focus({preventScroll:true})
    controls.current?.scrollIntoView({block:'start',behavior:'instant'})
  }
  const [channel,choose]=useState('')
  const [state,filter]=useState<keyof typeof names>('new')
  const [page,jump]=useState(1)
  const [searchKey,resetSearch]=useState(0)
  const [q,set]=useState('')
  const [modal,open]=useState<Modal>()
  const submitPrefix=useId()
  const [batch,importing]=useState(false)
  const [cover,picture]=useState('')
  const [artError,hint]=useState('')
  const [converting,reading]=useState(false)
  const search=(value:string)=>{set(value);jump(1)}
  const params='?'+new URLSearchParams({channel,state,page:String(page),q})
  const {data,failed,wait,busy,issue,clear,submit,retry}=useDesk<Board>(props,'curate',params)
  // A new query temporarily clears useData. Keep filters and governance mounted
  // so arrow-key focus and the current governance view survive the request.
  const [previous,remember]=useState(data)
  if(data&&previous!==data)remember(data)
  const board=failed?undefined:data??previous
  const sources=board?.channels||[]
  const get=(id:string)=>sources.find(c=>c.id===id)
  const commit=(body:object,label:string,done?:()=>void)=>{
    if(!editable.current)return Promise.resolve()
    return submit(body,label,done)
  }
  const show=(next?:Modal)=>{
    if(next&&!editable.current)return
    clear();picture('');hint('');open(next)
  }
  const openBatch=()=>{if(editable.current)importing(true)}
  const hide=()=>{
    if(busy||converting)return
    show()
    // A debounced search can remount the row while the dialog is open.
    // Respect native focus restoration and any newer user interaction.
    if(modal?.type==='submit')requestAnimationFrame(()=>{
      if(!controls.current||document.activeElement!==document.body)return
      const opener=document.getElementById(`${submitPrefix}-${modal.entry.id}`)
      const target=opener?.matches(':enabled')?opener:controls.current
      target.focus()
    })
  }
  const key=modal?.type
  const c=modal?.type==='channel'?modal.entry:undefined
  const item=modal?.type==='submit'?modal.entry:undefined
  const pick=modal?.type==='pick'?modal.entry:undefined
  const source=item&&get(item.channel)
  const title=tab==='channels'?'设计来源':tab==='curate'?'候选池':'编辑精选'
  const synced=sources.filter(s=>s.active&&s.auto).length
  const marked=new Set(data?.picks.map(p=>p.work))
  const results=data?.results.filter(w=>!marked.has(w.id))
  const total=board?.total||0
  const last=Math.max(1,Math.ceil(total/20))
  useEffect(()=>{if(data&&page>last)jump(last)},[page,last,data])
  useEffect(()=>{
    if(canEdit)return
    if(modal){clear();picture('');hint('');open(undefined)}
    if(batch)importing(false)
  },[canEdit,modal,batch])
  return <>
    <div className="pm-head"><div><h2>{title} <small>{tab==='curate'?total:tab==='channels'?sources.length:board?.picks.length}</small></h2>
      <p>{tab==='curate'?'从原站核对作品、作者和许可，再送交投稿审核。':tab==='channels'?'内置来源支持每日增量更新，自定义来源可手动添加原站链接。':'选取已上架的设计，在社区写下你的推荐理由。'}</p></div>
      {tab==='curate'?(canEdit?<GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="添加到候选池" disabled={busy}>
        <GlassButtonGroupItem onClick={openBatch}>批量添加</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem className="pm-confirm" onClick={()=>show({type:'candidate'})}><Icon name="new"/>添加候选</GlassButtonGroupItem>
      </GlassButtonGroup>:<span className="pm-readonly" role="status"><Icon name="lock" size={14}/>只读权限，仅可查看与筛选候选</span>):tab==='channels'?
        (canEdit?<Action click={()=>show({type:'channel'})}><Icon name="new"/> 添加来源</Action>:<span className="pm-readonly" role="status"><Icon name="lock" size={14}/>只读权限，仅可查看设计来源</span>):
        <div className="pm-head-end">{!canEdit&&<span className="pm-readonly" role="status"><Icon name="lock" size={14}/>只读权限，仅可查看精选与治理</span>}<ViewLink href="/community?tab=picks">查看精选页</ViewLink></div>}
    </div>
    {!modal&&issue}
    {canEdit&&batch&&<Batch ops={props} close={()=>importing(false)} done={()=>{
      importing(false);choose('');search('');resetSearch(key=>key+1);filter('new');props.changed();retry()
    }}/>}
    {tab==='curate'&&<>
      {!!sources.length&&<GlassButtonGroup className="pm-source-list bg-surface text-foreground rounded-[18px]" size="sm" tempo="quick" aria-label="快捷筛选设计来源">
        {sources.slice(0,3).map(c=><GlassButtonGroupItem key={c.id} aria-pressed={channel===c.id} onClick={()=>{choose(channel===c.id?'':c.id);jump(1)}}>
          <SourceMark channel={c}/>
          <span><b>{c.name}</b><small>{!c.active?'已暂停':c.auto?'每日收录':'手动更新'}</small></span>
          <strong>{c.total}</strong>
        </GlassButtonGroupItem>)}
      </GlassButtonGroup>}
      <div className="pm-toolbar" ref={controls} role="group" aria-label="候选池筛选" tabIndex={-1}>
        <GlassTabs className="pm-filter" size="sm" aria-label="候选状态" value={state} options={candidateStates} onValueChange={value=>{filter(value);jump(1)}}/>
        <SwanSelect aria-label="按来源筛选" value={channel} onValueChange={value=>{choose(value);jump(1)}}><option value="">全部来源</option>
          {sources.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</SwanSelect>
        <DeskSearch key={searchKey} search={search} label="搜索标题或原站链接"/>
      </div>
      {!data?wait:!data.items.length?<None>这个筛选下没有候选</None>:<div className="pm-panel pm-list">
        <table aria-label="候选池">
        <thead><tr><th scope="col">原站条目</th><th scope="col">来源</th><th scope="col">分类</th><th scope="col">操作</th></tr></thead>
        <tbody>
        {data.items.map(row=><tr key={row.id}>
          <td><ViewLink href={row.source}>{row.title}</ViewLink><small data-swan-hint={row.source}>{row.note||new URL(row.source).pathname}</small></td>
          <td><span className="pm-source"><SourceMark channel={get(row.channel)}/>{get(row.channel)?.name}</span></td>
          <td><Pill>{categories[row.category]?.zh||'其他'}</Pill></td>
          <td><div className="pm-actions pm-candidate-actions" data-state={state}>{state==='submitted'?
            <a href="#review/pending" className="pm-candidate-review">投稿审核 →</a>:
            !canEdit?<span className="pm-readonly-tag">只读</span>:
            state==='new'?<>
              <button type="button" id={`${submitPrefix}-${row.id}`} className="pm-candidate-primary" disabled={busy||!get(row.channel)?.active}
                onClick={()=>show({type:'submit',entry:row})}>整理送审</button>
              <button type="button" className="pm-candidate-secondary" disabled={busy}
                onClick={()=>void commit({action:'omit',id:row.id},'已移至忽略列表')}>忽略</button></>:
              <button type="button" className="pm-candidate-review" disabled={busy}
                onClick={()=>void commit({action:'reopen',id:row.id},'已恢复候选')}>恢复</button>}</div></td>
        </tr>)}
        </tbody></table>
        <footer><span aria-live="polite">{(page-1)*20+1}–{Math.min(page*20,total)} · 共 {total} 条</span>
          <PageTurn page={page} pages={last} change={turn}/></footer>
      </div>}
    </>}
    {tab==='channels'&&(!data?wait:<><div className="pm-metrics"><div>运行中<strong>{sources.filter(x=>x.active).length}</strong></div><div>每日更新<strong>{synced}</strong></div><div>待筛选<strong>{sources.reduce((n,x)=>n+x.total,0)}</strong></div></div>
      <div className="pm-panel pm-channels">{sources.map(item=><section key={item.id}>
        <SourceMark channel={item}/><div><ViewLink href={item.url}>{item.name}</ViewLink>
          <p>{item.lastError||(item.checked?'最近同步 '+dateTime(item.checked):item.feed?'内置公开目录':'手动来源')}</p></div>
        <Pill tone={item.active?'ok':'quiet'}>{item.active?item.auto?'每日更新':'已启用':'已暂停'}</Pill>
        <div className="pm-actions">{canEdit?<>{!!item.feed&&!!item.active&&<button disabled={busy} className="pm-link" onClick={()=>void commit({action:'sync',id:item.id},'目录已更新').then(retry)}>同步目录</button>}
          <button onClick={()=>show({type:'channel',entry:item})}>设置</button></>:<span className="pm-readonly-tag">只读</span>}</div>
      </section>)}</div>
      <p className="pm-caption">同步只读公开目录标题和链接，跳过已存在的链接。不会下载源码，也不会直接公开候选。</p></>)}
    {tab==='picks'&&board&&<GovernanceDesk data={board} busy={busy||!data} canEdit={canEdit} issue={issue} submit={commit}/>}
    {tab==='picks'&&<div className="pm-split">
      <div className="pm-panel"><h3>已精选 · {board?.picks.length||0} / 36</h3>
        {board?board.picks.map((p,i)=><section key={p.work}>
          <span className="pm-index">{String(i+1).padStart(2,'0')}</span>
          <div><b>{p.title}</b><p>{p.online?p.note||'尚未填写推荐语':'资源已隐藏'}</p></div>
          <div className="pm-actions">{canEdit?<><button className="pm-link" disabled={!p.online||busy||!data} onClick={()=>show({type:'pick',entry:p})}>编辑</button><button disabled={busy||!data} onClick={()=>void commit({action:'unpick',id:p.work},'已从精选移除')}>移除</button></>:<span className="pm-readonly-tag">只读</span>}</div></section>):wait}
        {board&&!board.picks.length&&<None>挑选第一件作品</None>}</div>
      <div className="pm-panel"><h3>寻找作品</h3>
        <DeskSearch search={search} label="标题、作者或资源编号"/>
        {results?.map(w=><section key={w.id}><div><ViewLink href={w.path}>{w.title}</ViewLink><p>{w.author||w.source}</p></div>
          {canEdit&&<button className="pm-link" onClick={()=>show({type:'pick',entry:{work:w.id,title:w.title,online:true,note:''}})}>加入精选</button>}</section>)}
        {!data?wait:!results?.length&&<None>试试其他关键词</None>}</div>
    </div>}
    {canEdit&&modal&&key&&<Dialog title={key==='channel'&&!c?'添加来源':actions[key]} onClose={hide}>
      <form className="sp-form" onSubmit={e=>{
        if(!editable.current){e?.preventDefault();return}
        const v=fields(e)
        const payload=key==='channel'?{id:c?.id,name:v.name,url:v.url,active:v.active==='on',auto:v.auto==='on'}:
          item?{...v,id:item.id,cover,rights:v.rights==='on'}:pick?{id:pick.work,note:v.note}:v
        void commit({...payload,action:key},key==='submit'?'已送审，可在投稿审核中查看。':'已保存',()=>show())
      }}>
        {key==='channel'?<>
          <label>来源名称<input name="name" required maxLength={40} placeholder="如设计系统名称" defaultValue={c?.name}/></label>
          <label>官方网站<input name="url" type="url" required maxLength={650} placeholder="https://" readOnly={!!c?.feed} defaultValue={c?.url}/></label>
          <ToggleFields source={c}/>
        </>:item?<>
          <ViewLink href={item.source}>{item.title}</ViewLink>
          <label>原作者<input name="author" defaultValue={source?.name} required maxLength={60}/></label>
          <div className="pm-pair"><label>资源类型<SwanSelect name="kind"><option value="component">组件</option><option value="site">网站案例</option><option value="inspiration">设计灵感</option></SwanSelect></label><CategorySelect initial={item.category}/></div>
          <label>作品描述<textarea name="description" required maxLength={720} defaultValue={item.note}/></label>
          <label>标签<input name="tags" placeholder="用逗号分隔" maxLength={135}/></label>
          <label>授权封面<span className="pm-uploader"><Icon name="upload" size={19}/>
            <span>{converting?'正在处理…':cover?'更换封面':'选择封面'}<small>PNG、JPG、WebP · ≤ 8 MB</small></span>
            <input type="file" accept="image/png,image/webp,image/jpeg" required onChange={async e=>{
            const file=e.target.files?.[0]
            picture('');hint('')
            if(!file)return
            reading(true)
            try{picture(await imageData(file))}catch{hint('请选择 8 MB 以内的图片。')}finally{reading(false)}
          }} disabled={converting}/></span></label>
          {cover&&<img className="pm-cover" src={cover} alt="封面预览"/>}{artError&&<p role="alert">{artError}</p>}
          <label className="sp-consent"><input required type="checkbox" name="rights"/>我已核实来源、署名和封面使用权。</label>
        </>:pick?<><b>{pick.title}</b><label>推荐语<textarea maxLength={95} name="note" defaultValue={pick.note} placeholder="哪些设计细节值得参考？"/></label></>:<>
          <label>收录来源<SwanSelect name="id" defaultValue={channel} required><option value="">选择来源</option>
            {sources.filter(c=>c.active).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</SwanSelect></label>
          <label>标题<input name="title" required maxLength={72}/></label>
          <label>原站链接<input name="source" type="url" required maxLength={650} placeholder="https://"/></label>
          <CategorySelect initial="other"/>
          <label>选题备注<textarea maxLength={400} name="note"/></label>
        </>}
        {issue}<FormActions busy={busy||converting} cancel={hide} disabled={!!(item&&!cover)} confirm={item?'送审':'保存'}/>
      </form>
    </Dialog>}
  </>
}
function CategorySelect({initial}:{initial:Category}){
  return <label>分类<SwanSelect name="category" defaultValue={initial}>{Object.entries(categories).map(([id,v])=><option key={id} value={id}>{v.zh}</option>)}</SwanSelect></label>
}
function ToggleFields({source}:{source?:Channel}){
  return <><Toggle name="active" label="启用来源" checked={!!(source?.active??1)}/>
    {!!source?.feed&&<Toggle name="auto" label="每天同步公开目录" checked={!!source.auto}/>}</>
}

type GovTab='comments'|'collections'|'challenges'
type GovAsk={title:string;detail:string;action:string;payload:Record<string,unknown>;decision:string;confirm:string;reason?:boolean}
type GovProps={data:Board;busy:boolean;canEdit:boolean;issue:React.ReactNode;
  submit:(body:object,label:string,done?:()=>void)=>Promise<void>}
const commentStates={visible:'公开',hidden:'已隐藏',deleted:'已删除'}
const collectionStates={pending:'待审核',published:'已公开',rejected:'需修改',hidden:'已隐藏'}
const challengeStates={draft:'草稿',open:'征集中',review:'评审中',closed:'已截止'}
const entryStates={pending:'待审核',approved:'已通过',rejected:'需修改',withdrawn:'已撤回'}
const reportNames:Record<string,string>={spam:'垃圾信息',abuse:'攻击或骚扰',privacy:'隐私泄露',copyright:'版权问题',other:'其他',broken:'无法打开或预览',unsafe:'不安全内容'}

function GovernanceDesk({data,busy,canEdit,issue,submit}:GovProps){
  const editable=useRef(canEdit)
  editable.current=canEdit
  const [tab,setTab]=useState<GovTab>('comments')
  const [ask,setAsk]=useState<GovAsk|null>(null)
  const [editing,setEditing]=useState<ChallengeRow|'new'|null>(null)
  const pendingCollections=data.collections.filter(item=>item.state==='pending').length
  const openChallenges=data.challenges.filter(item=>item.state==='open').length
  const pendingEntries=data.entries.filter(item=>item.state==='pending').length
  const reportCount=data.moderation.commentReports+data.moderation.workReports
  const direct=(body:object,label:string)=>{
    if(!editable.current)return
    void submit(body,label)
  }
  const open=(next:GovAsk)=>{if(editable.current)setAsk(next)}
  const openChallenge=(next:ChallengeRow|'new')=>{if(editable.current)setEditing(next)}
  useEffect(()=>{
    if(canEdit)return
    if(ask)setAsk(null)
    if(editing)setEditing(null)
  },[canEdit,ask,editing])
  return <section className="gov" aria-labelledby="gov-title">
    <div className="gov-heading"><div><Pill tone={reportCount+pendingCollections+pendingEntries?'warn':'ok'}>社区治理</Pill>
      <h3 id="gov-title">互动、合集与挑战</h3><p>处理真实举报、审核主题合集和挑战投稿。公开页只显示当前已上架且通过审核的内容。</p></div>
      <span className="gov-live"><i/>实时核对公开状态</span></div>
    <div className="pm-metrics gov-metrics">
      <div>待处理举报<strong>{reportCount}</strong></div>
      <div>主题合集待审<strong>{pendingCollections}</strong></div>
      <div>挑战投稿待审<strong>{pendingEntries}</strong></div>
      <div>正在征集<strong>{openChallenges}</strong></div>
    </div>
    <GlassTabs<GovTab> className="gov-tabs" aria-label="社区治理分类" value={tab} onValueChange={setTab} options={[
      {value:'comments',icon:<Icon name="feedback"/>,label:<>评论与举报{reportCount>0&&<small>{reportCount}</small>}</>},
      {value:'collections',icon:<Icon name="albums"/>,label:<>公开合集{pendingCollections>0&&<small>{pendingCollections}</small>}</>},
      {value:'challenges',icon:<Icon name="star"/>,label:<>设计挑战{pendingEntries>0&&<small>{pendingEntries}</small>}</>},
    ]}/>
    {tab==='comments'&&<div role="region" aria-label="评论与举报" className="gov-content">
      <div className="pm-panel gov-panel">
        <div className="gov-panel-head"><div><h3>评论举报</h3><p>核实后隐藏评论，或驳回不成立的举报。</p></div><Pill tone={data.commentReports.length?'warn':'quiet'}>{data.commentReports.length} 条待处理</Pill></div>
        {!data.commentReports.length?<None>没有待处理的评论举报</None>:data.commentReports.map(row=><article className="gov-report" key={row.id}>
          <div className="gov-report-meta"><Pill tone="warn">{reportNames[row.reason]||row.reason}</Pill><time>{dateTime(row.sent)}</time></div>
          <blockquote><bdi>{row.body}</bdi></blockquote>
          <p><b>{row.author.nickname}</b> 在 <a href={'/community?item='+row.work} target="_blank" rel="noopener noreferrer nofollow">{row.workTitle}</a> 下的评论</p>
          <p>举报人 <b>{row.reporterProfile.nickname}</b>{row.note?' · '+row.note:''}</p>
          {canEdit&&<div className="pm-actions">
            <button disabled={busy} onClick={()=>open({title:'隐藏这条评论',detail:row.body,action:'commentReportReview',payload:{id:row.id},decision:'hide',confirm:'核实并隐藏',reason:true})}>核实并隐藏</button>
            <button className="pm-link" disabled={busy} onClick={()=>open({title:'驳回评论举报',detail:'驳回后不会改动评论状态，举报记录会关闭。',action:'commentReportReview',payload:{id:row.id},decision:'dismiss',confirm:'驳回举报',reason:true})}>驳回举报</button>
          </div>}
        </article>)}
      </div>
      <div className="pm-panel gov-panel">
        <div className="gov-panel-head"><div><h3>作品举报</h3><p>与投稿审核共用处理结果，核实下架后作品公开版本会立即撤下。</p></div><Pill tone={data.workReports.length?'warn':'quiet'}>{data.workReports.length} 条待处理</Pill></div>
        {!data.workReports.length?<None>没有待处理的作品举报</None>:data.workReports.map(row=><article className="gov-report" key={row.ticket}>
          <div className="gov-report-meta"><Pill tone="warn">{reportNames[row.reason]||row.reason}</Pill><time>{dateTime(row.sent)}</time></div>
          <p><a href={'/community?item='+row.work} target="_blank" rel="noopener noreferrer nofollow"><b>{row.title}</b></a></p>
          <p>举报人 <b>{row.reporterProfile.nickname}</b>{row.note?' · '+row.note:''}</p>
          {canEdit&&<div className="pm-actions">
            <button disabled={busy} onClick={()=>open({title:'核实并下架作品',detail:row.title,action:'workReportReview',payload:{ticket:row.ticket},decision:'hide',confirm:'核实并下架',reason:true})}>核实下架</button>
            <button className="pm-link" disabled={busy} onClick={()=>direct({action:'workReportReview',ticket:row.ticket,decision:'dismiss'},'举报已关闭')}>关闭举报</button>
          </div>}
        </article>)}
      </div>
      <div className="pm-panel gov-panel">
        <div className="gov-panel-head"><div><h3>最近评论</h3><p>评论只保存纯文本并显示安全转义。删除和隐藏都可在处理记录中追溯。</p></div></div>
        {!data.comments.length?<None>还没有社区评论</None>:data.comments.map(row=><article className="gov-comment" key={row.id}>
          <header><span><b>{row.author.nickname}</b> · {row.workTitle}</span><Pill tone={row.state==='visible'?'ok':'quiet'}>{commentStates[row.state]}</Pill></header>
          <p><bdi>{row.body||'内容已删除'}</bdi></p>
          {row.reason&&<small>处理说明 · {row.reason}</small>}
          <div className="gov-comment-foot"><time>{dateTime(row.created)}</time><div className="pm-actions">
            {row.reports>0&&<span className="gov-flag">{row.reports} 条举报</span>}
            {canEdit&&row.state==='visible'&&<button disabled={busy} onClick={()=>open({title:'隐藏评论',detail:row.body,action:'commentModerate',payload:{id:row.id},decision:'hide',confirm:'隐藏评论',reason:true})}>隐藏</button>}
            {canEdit&&row.state==='hidden'&&<button className="pm-link" disabled={busy} onClick={()=>direct({action:'commentModerate',id:row.id,decision:'restore'},'评论已恢复')}>恢复</button>}
            {canEdit&&row.state!=='deleted'&&<button className="pm-link" disabled={busy} onClick={()=>open({title:'删除评论',detail:'删除后正文会被清空，已有回复仍会保留上下文。',action:'commentModerate',payload:{id:row.id},decision:'delete',confirm:'删除评论',reason:true})}>删除</button>}
          </div></div>
        </article>)}
      </div>
    </div>}
    {tab==='collections'&&<div role="region" aria-label="公开合集" className="pm-panel gov-panel">
      <div className="gov-panel-head"><div><h3>公开作品集与主题合集</h3><p>个人作品集可直接公开，主题合集需审核。隐藏、下架的作品不会出现在公开页面。</p></div><Pill tone={pendingCollections?'warn':'quiet'}>{pendingCollections} 个待审</Pill></div>
      {!data.collections.length?<None>还没有公开合集</None>:data.collections.map(row=><article className="gov-entry" key={row.id}>
        <div className="gov-entry-main"><div><Pill tone={row.kind==='topic'?'open':'quiet'}>{row.kind==='topic'?'主题合集':'个人作品集'}</Pill><h4>{row.title}</h4>
          <p>{row.description||'未填写合集描述'}</p><small>{row.ownerProfile.nickname} · {row.items} 件作品 · 更新于 {dateTime(row.updated)}</small></div>
          <Pill tone={row.state==='pending'?'warn':row.state==='published'&&row.visibility==='public'?'ok':'quiet'}>{collectionStates[row.state]}{row.state==='published'&&row.visibility==='hidden'?' · 隐藏':''}</Pill></div>
        {canEdit&&<div className="pm-actions">
          {row.state==='pending'&&<><button disabled={busy} onClick={()=>direct({action:'collectionReview',id:row.id,decision:'approve'},'主题合集已通过')}>通过并公开</button>
            <button className="pm-link" disabled={busy} onClick={()=>open({title:'退回主题合集',detail:row.title,action:'collectionReview',payload:{id:row.id},decision:'reject',confirm:'退回修改',reason:true})}>退回修改</button></>}
          {row.state!=='pending'&&row.visibility==='public'&&row.state==='published'&&<button className="pm-link" disabled={busy} onClick={()=>open({title:'隐藏公开合集',detail:row.title,action:'collectionReview',payload:{id:row.id},decision:'hide',confirm:'隐藏合集',reason:true})}>隐藏</button>}
          {row.state!=='pending'&&(row.visibility==='hidden'||row.state!=='published')&&<button disabled={busy} onClick={()=>direct({action:'collectionReview',id:row.id,decision:'restore'},'合集已恢复公开')}>恢复公开</button>}
        </div>}
      </article>)}
    </div>}
    {tab==='challenges'&&<div role="region" aria-label="设计挑战" className="gov-content">
      <div className="pm-panel gov-panel">
        <div className="gov-panel-head"><div><h3>征集与每周挑战</h3><p>设定主题和截止时间，投稿仅能在开放期提交，截止后进入评审与公布。</p></div>
          {canEdit?<GlassButton className="uc-primary gov-create" material="tinted" tempo="quick" size="sm" disabled={busy}
            icon={<Icon name="new" size={15}/>} iconPosition="start" onClick={()=>openChallenge('new')}>新建挑战</GlassButton>:<span className="pm-readonly-tag">只读</span>}</div>
        {!data.challenges.length?<None>还没有设计挑战</None>:data.challenges.map(row=><article className="gov-entry" key={row.id}>
          <div className="gov-entry-main"><div><div className="gov-inline"><Pill tone={row.state==='open'?'ok':row.state==='review'?'open':'quiet'}>{challengeStates[row.state]}</Pill>{!!row.featured&&<Pill tone="warn">首页推荐</Pill>}</div>
            <h4>{row.title}</h4><p>{row.brief||'未填写征集说明'}</p>
            <small>{row.entries} 件投稿 · {row.pending} 件待审 · {dateTime(row.starts)} 至 {dateTime(row.ends)}</small></div></div>
          {canEdit&&<div className="pm-actions">
            <button className="pm-link" disabled={busy} onClick={()=>openChallenge(row)}>编辑</button>
            {row.state==='draft'&&<button disabled={busy} onClick={()=>direct({action:'challengeState',id:row.id,state:'open'},'挑战已开放投稿')}>开放征集</button>}
            {row.state==='open'&&<button disabled={busy} onClick={()=>direct({action:'challengeState',id:row.id,state:'review'},'已结束投稿，进入评审')}>结束投稿</button>}
            {row.state==='review'&&<><button disabled={busy} onClick={()=>direct({action:'challengeState',id:row.id,state:'closed'},'挑战结果已公布')}>截止并公布</button>
              {row.ends>Date.now()&&<button className="pm-link" disabled={busy} onClick={()=>direct({action:'challengeState',id:row.id,state:'open'},'挑战重新开放')}>重新开放</button>}</>}
            {row.state==='closed'&&<button className="pm-link" disabled={busy} onClick={()=>direct({action:'challengeState',id:row.id,state:'review'},'已重新进入评审')}>重新评审</button>}
          </div>}
        </article>)}
      </div>
      <div className="pm-panel gov-panel">
        <div className="gov-panel-head"><div><h3>挑战投稿</h3><p>只有通过审核的作品进入公开榜单，精选标记与真实点赞共同决定展示顺序。</p></div><Pill tone={pendingEntries?'warn':'quiet'}>{pendingEntries} 件待审</Pill></div>
        {!data.entries.length?<None>还没有挑战投稿</None>:data.entries.map(row=><article className="gov-entry gov-submission" key={row.id}>
          <div className="gov-entry-main"><div><div className="gov-inline"><Pill tone={row.state==='approved'?'ok':row.state==='pending'?'warn':'quiet'}>{entryStates[row.state]}</Pill>{!!row.featured&&<Pill tone="open">编辑精选</Pill>}</div>
            <h4>{row.workTitle}</h4><p>{row.challengeTitle} · {row.author.nickname}</p>{row.note&&<small>{row.note}</small>}</div></div>
          {canEdit&&<div className="pm-actions">
            {row.state==='pending'&&<><button disabled={busy} onClick={()=>direct({action:'entryReview',id:row.id,decision:'approve'},'投稿已通过')}>通过</button>
              <button className="pm-link" disabled={busy} onClick={()=>open({title:'退回挑战投稿',detail:row.workTitle,action:'entryReview',payload:{id:row.id},decision:'reject',confirm:'退回修改',reason:true})}>退回</button></>}
            {row.state==='approved'&&<button className="pm-link" disabled={busy} onClick={()=>direct({action:'entryReview',id:row.id,decision:row.featured?'unfeature':'feature'},row.featured?'已移出精选':'已加入挑战精选')}>{row.featured?'移出精选':'设为精选'}</button>}
          </div>}
        </article>)}
      </div>
    </div>}
    {canEdit&&ask&&<Dialog title={ask.title} onClose={()=>{if(!busy)setAsk(null)}}>
      <form className="sp-form gov-modal" onSubmit={event=>{event.preventDefault();if(!editable.current)return;const values=fields(event)
        void submit({...ask.payload,action:ask.action,decision:ask.decision,reason:values.reason||''},ask.confirm,()=>setAsk(null))
      }}>
        {ask.detail&&<blockquote className="gov-modal-quote"><bdi>{ask.detail}</bdi></blockquote>}
        <label>{ask.reason?'处理说明（退回与下架时必填）':'处理说明（选填）'}<textarea name="reason" rows={3} required={ask.reason} maxLength={300} placeholder="写清依据，方便后续复核与通知作者"/></label>
        {issue}<FormActions busy={busy} cancel={()=>setAsk(null)} confirm={ask.confirm}/>
      </form>
    </Dialog>}
    {canEdit&&editing&&<Dialog wide title={editing==='new'?'新建设计挑战':'编辑设计挑战'} onClose={()=>{if(!busy)setEditing(null)}}>
      <ChallengeForm initial={editing==='new'?undefined:editing} issue={issue} busy={busy} done={()=>setEditing(null)}
        save={body=>editable.current?submit(body,editing==='new'?'挑战草稿已保存':'挑战设置已保存',()=>setEditing(null)):Promise.resolve()}/>
    </Dialog>}
  </section>
}

function localInput(ts:number){
  return new Date(ts-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)
}
function ChallengeForm({initial,issue,busy,save,done}:{initial?:ChallengeRow;issue:React.ReactNode;busy:boolean;save:(body:object)=>Promise<void>;done:()=>void}){
  const now=Date.now()
  return <form className="sp-form gov-challenge-form" onSubmit={event=>{
    event.preventDefault()
    const values=fields(event)
    void save({action:'challengeSave',id:initial?.id,title:values.title,brief:values.brief,rules:values.rules,theme:values.theme,
      state:initial?.state||'draft',starts:new Date(values.starts).getTime(),ends:new Date(values.ends).getTime(),
      featured:values.featured==='on'})
  }}>
    <label>挑战标题<input name="title" required maxLength={48} defaultValue={initial?.title} placeholder="例如：透明材质的下一束光"/></label>
    <label>征集说明<textarea name="brief" rows={3} maxLength={600} defaultValue={initial?.brief} placeholder="说明主题方向和希望看到的交互"/></label>
    <div className="gov-form-row"><label>主题标签<input name="theme" maxLength={32} defaultValue={initial?.theme} placeholder="Liquid Glass"/></label>
      <label>开始时间<input name="starts" type="datetime-local" required defaultValue={localInput(initial?.starts||now+3600000)}/></label>
      <label>截止时间<input name="ends" type="datetime-local" required defaultValue={localInput(initial?.ends||now+7*86400000)}/></label></div>
    <label>规则与许可说明<textarea name="rules" rows={3} maxLength={900} defaultValue={initial?.rules} placeholder="投稿需为本人公开作品，并说明二创署名、许可范围等要求"/></label>
    <Toggle name="featured" label="在社区挑战榜优先展示" checked={!!initial?.featured}/>
    {issue}<FormActions busy={busy} cancel={done} confirm={initial?'保存修改':'保存草稿'}/>
  </form>
}
