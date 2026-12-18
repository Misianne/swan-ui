import { memo, useCallback, useEffect, useId, useRef, useState } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { words } from '../space/words'
import { Dialog, Avatar, WorkPreview } from '../space/preview'
import { SourceView } from '../space/lab-view'
import { api, useData, type Work, type Edition } from '../space/model'
import { categories } from '../collection/classify'
import { PageTurn } from './page-turn'
import './review.css'

const t=words('zh')
const labels={pending:'待审核',rejected:'已退回',published:'已通过',reports:'举报处理'}
type Queue=keyof typeof labels
type Ticket={ticket:string;reason:'copyright'|'broken'|'unsafe'|'other';id:string;sent:number;edition:number;note:string;work?:Work}
type Row=Ticket|Edition
type Results={page:number;items:Row[];counts:Record<Queue,number>}
type Props={account:string;owner:boolean;canDecide?:boolean;refresh:number;changed:()=>void;notify:(s:string)=>void}
const stamp=new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Shanghai'}).format
const cl={approve:'通过审核',reject:'退回修改',resolve:'关闭举报',hide:'下架作品'}
type Choice=keyof typeof cl
const DraftPreview=memo(WorkPreview)
const DraftSource=memo(SourceView)

const rowKey=(row:Row)=>'ticket' in row?row.ticket:row.id
const cardFocusId=(prefix:string,key:string)=>`${prefix}-card-${key}`
const cardContainerId=(prefix:string,key:string)=>`${prefix}-item-${key}`
const emptyFocusId=(prefix:string)=>`${prefix}-empty`
const failedFocusId=(prefix:string)=>`${prefix}-failed`

type FocusPlan={
  stage:'submitting'|'refreshing'
  after:Results|undefined
  status:Queue
  sourcePage:number
  removingKey:string
  candidates:string[]
  origin:HTMLElement|null
  confirmButton:HTMLElement|null
  dialog:HTMLElement|null
  userMoved:boolean
}

function buildFocusCandidates(items:Row[],removingKey:string,prefix:string):string[] {
  const list:string[]=[]
  const push=(id:string)=>{if(!list.includes(id))list.push(id)}
  const index=items.findIndex(entry=>rowKey(entry)===removingKey)
  if(index>=0){
    for(let i=index+1;i<items.length;i++)push(cardFocusId(prefix,rowKey(items[i])))
    for(let i=index-1;i>=0;i--)push(cardFocusId(prefix,rowKey(items[i])))
  }else{
    for(const entry of items){
      const key=rowKey(entry)
      if(key!==removingKey)push(cardFocusId(prefix,key))
    }
  }
  return list
}

function isWithin(container:Element|null|undefined,target:Element|null|undefined):boolean {
  if(!container||!target)return false
  if(container===target)return true
  return typeof container.contains==='function'&&container.contains(target)
}

function isOwnedFocus(
  active:Element|null|undefined,
  plan:Pick<FocusPlan,'origin'|'confirmButton'|'dialog'>,
  removingCard:Element|null,
):boolean {
  if(!active||active===document.body||active===document.documentElement)return true
  if('isConnected' in active&&!active.isConnected)return true
  if(active===plan.origin||active===plan.confirmButton)return true
  if(isWithin(plan.dialog,active)||isWithin(removingCard,active))return true
  return false
}

function ReviewTile({work}:{work:Edition}) {
  const {data}=useData<Edition>(work.picture?'':'/api/admin/review?item='+work.id,work.version)
  return <div className="or-thumb" inert aria-hidden>
    {(work.picture||data)&&<WorkPreview tile locale="zh" work={data||work} privateView/>}
  </div>
}

const ReviewCard=memo(function ReviewCard({row,status,focusPrefix,open}:{
  row:Row;status:Queue;focusPrefix:string;open:(row:Row,trigger?:HTMLElement|null)=>void
}) {
  const report='ticket' in row
  const work=report?row.work:row
  const title=work?.title||'作品已不可用'
  const key=rowKey(row)
  return <article id={cardContainerId(focusPrefix,key)} data-review-key={key}>
    <button type="button" id={cardFocusId(focusPrefix,key)} className="or-peek" onClick={e=>open(row,e.currentTarget)} aria-label={'查看'+title} aria-haspopup="dialog">
      {report?<div className="or-thumb" inert>{work&&<WorkPreview tile locale="zh" work={work}/>}</div>:<ReviewTile work={row}/>}
    </button>
    <div className="or-title"><h2>{title}</h2><span>{report?t[row.reason]:t[row.origin]}</span></div>
    <p>{report?row.note||'未添加说明':row.description}</p>
    <div className="or-meta">
      <Avatar name={work?.credit||'–'} size={27}/>
      <div><b>{work?.credit||'–'}</b><time>{stamp(report?row.sent:row.updated)} {work?' · '+t[work.kind]:''}</time></div>
      <button type="button" aria-haspopup="dialog" onClick={e=>open(row,e.currentTarget)}>{report?'核查举报':status==='pending'?'审核作品':'查看详情'}</button>
    </div>
  </article>
})

export function Review(props:Props) {
  const selected=():Queue=>{
    const key=location.hash.split('/')[1]||''
    return Object.hasOwn(labels,key)?key as Queue:'pending'
  }
  const [status,tab]=useState<Queue>(selected)
  const [page,go]=useState(1)
  const [item,open]=useState<Row>()
  const focusPrefix=useId()
  const openerRef=useRef<HTMLElement|null>(null)
  const focusPlanRef=useRef<FocusPlan|null>(null)
  const [focusPlan,setFocusPlan]=useState<FocusPlan|null>(null)
  const clearFocusPlan=useCallback(()=>{
    focusPlanRef.current=null
    setFocusPlan(null)
  },[])
  const openRow=useCallback((row:Row,trigger?:HTMLElement|null)=>{
    openerRef.current=trigger??(typeof document!=='undefined'&&document.activeElement instanceof HTMLElement?document.activeElement:null)
    clearFocusPlan()
    open(row)
  },[clearFocusPlan])
  useEffect(()=>{
    const jump=()=>{clearFocusPlan();tab(selected());go(1);open(undefined)}
    window.addEventListener('hashchange',jump)
    return ()=>window.removeEventListener('hashchange',jump)
  },[clearFocusPlan])
  const {data,failed,retry}=useData<Results>('/api/admin/review?status='+status+'&page='+page,props.refresh)
  useEffect(()=>{if(data&&data.page!==page)go(data.page)},[page,data])
  useEffect(()=>{
    window.addEventListener('focus',retry)
    return ()=>window.removeEventListener('focus',retry)
  },[retry])
  const beginCommit=useCallback((row:Row,confirmButton:HTMLElement|null,dialog:HTMLElement|null)=>{
    const removingKey=rowKey(row)
    const plan:FocusPlan={
      stage:'submitting',
      after:data,
      status,
      sourcePage:data?.page??page,
      removingKey,
      candidates:buildFocusCandidates(data?.items??[],removingKey,focusPrefix),
      origin:openerRef.current,
      confirmButton,
      dialog,
      userMoved:false,
    }
    focusPlanRef.current=plan
    setFocusPlan(plan)
  },[data,page,status,focusPrefix])
  const finishCommit=useCallback((succeeded:boolean)=>{
    const current=focusPlanRef.current
    if(!succeeded||!current||current.userMoved){
      clearFocusPlan()
      return
    }
    const removingCard=typeof document!=='undefined'?document.getElementById(cardContainerId(focusPrefix,current.removingKey)):null
    if(typeof document!=='undefined'&&!isOwnedFocus(document.activeElement,current,removingCard)){
      current.userMoved=true
      clearFocusPlan()
      return
    }
    const next:FocusPlan={...current,stage:'refreshing'}
    focusPlanRef.current=next
    setFocusPlan(next)
  },[clearFocusPlan,focusPrefix])
  useEffect(()=>{
    if(!focusPlan)return
    if(typeof document==='undefined'||typeof document.addEventListener!=='function')return
    const onFocusIn=(event:Event)=>{
      const current=focusPlanRef.current
      if(!current)return
      const target=event.target as Element|null
      const removingCard=document.getElementById(cardContainerId(focusPrefix,current.removingKey))
      if(!isOwnedFocus(target,current,removingCard)){
        current.userMoved=true
        clearFocusPlan()
      }
    }
    document.addEventListener('focusin',onFocusIn,true)
    return ()=>document.removeEventListener('focusin',onFocusIn,true)
  },[focusPlan,focusPrefix,clearFocusPlan])
  useEffect(()=>{
    const plan=focusPlan
    if(!plan||plan.stage!=='refreshing')return
    if(plan.status!==status){
      clearFocusPlan()
      return
    }
    if(!failed){
      if(!data||data.page!==page)return
      const stillPresent=data.items.some(entry=>rowKey(entry)===plan.removingKey)
      if(stillPresent||data===plan.after)return
    }
    const frame=requestAnimationFrame(()=>{
      const latest=focusPlanRef.current
      clearFocusPlan()
      if(!latest||latest.userMoved||latest.status!==status)return
      if(typeof document==='undefined')return
      const removingCard=document.getElementById(cardContainerId(focusPrefix,latest.removingKey))
      if(!isOwnedFocus(document.activeElement,latest,removingCard))return
      const removingFocusId=cardFocusId(focusPrefix,latest.removingKey)
      const fallbackIds:string[]=[]
      const push=(id:string)=>{if(id!==removingFocusId&&!fallbackIds.includes(id))fallbackIds.push(id)}
      for(const id of latest.candidates)push(id)
      if(data?.items.length){
        const fellBack=latest.sourcePage>1&&data.page<latest.sourcePage
        const ordered=fellBack?[...data.items].reverse():data.items
        for(const entry of ordered){
          const key=rowKey(entry)
          if(key!==latest.removingKey)push(cardFocusId(focusPrefix,key))
        }
      }
      push(emptyFocusId(focusPrefix))
      push(failedFocusId(focusPrefix))
      for(const id of fallbackIds){
        const el=document.getElementById(id) as (HTMLElement&{disabled?:boolean})|null
        if(el&&(!('isConnected' in el)||el.isConnected)&&!el.disabled){
          el.focus()
          return
        }
      }
    })
    return ()=>cancelAnimationFrame(frame)
  },[data,failed,focusPlan,page,status,focusPrefix,clearFocusPlan])
  return <section className="or-board">
    <div className="or-tabs">
      <GlassTabs aria-label="审核状态" size="sm" value={status}
        options={(Object.keys(labels) as Queue[]).map(value=>({value,label:<>{labels[value]}<small>{data?.counts[value]??'–'}</small></>}))}
        onValueChange={key=>{clearFocusPlan();tab(key);go(1);location.hash='review/'+key}}/>
    </div>
    {failed?<div role="alert" id={failedFocusId(focusPrefix)} tabIndex={-1} className="or-empty">未能获取稿件 <GlassButton size="sm" onClick={retry}>重试</GlassButton></div>:
      !data?<p className="or-empty" aria-busy>正在读取投稿…</p>:
      !data.items.length?<p id={emptyFocusId(focusPrefix)} tabIndex={-1} className="or-empty">{status==='pending'?'待审稿件已全部处理':status==='reports'?'暂无待处理举报':'暂无相关稿件'}</p>:
      <div className="or-grid">{data.items.map(row=>
        <ReviewCard key={rowKey(row)} row={row} status={status} focusPrefix={focusPrefix} open={openRow}/>
      )}</div>}
    {data&&data.counts[status]>12&&<div className="or-pages">
      <PageTurn label="投稿分页" jump={false} page={data.page} pages={Math.ceil(data.counts[status]/12)} change={next=>{clearFocusPlan();go(next)}}/>
    </div>}
    {item&&<Read {...props} row={item} close={()=>open(undefined)} onCommitStart={beginCommit} onCommitEnd={finishCommit}/>}
  </section>
}

function Read({account,owner,canDecide=true,changed,notify,row,close,onCommitStart,onCommitEnd}:Props&{
  row:Row
  close:()=>void
  onCommitStart:(row:Row,confirmButton:HTMLElement|null,dialog:HTMLElement|null)=>void
  onCommitEnd:(succeeded:boolean)=>void
}) {
  const report='ticket' in row?row:undefined
  const {data,failed}=useData<Edition>(report?'':'/api/admin/review?item='+row.id)
  const work=report?report.work:data
  const [code,show]=useState(false)
  const [run,allow]=useState(false)
  const [note,write]=useState('')
  const [busy,wait]=useState(false)
  const [error,say]=useState('')
  const [action,choose]=useState<Choice>()
  const [restoreSeq,bumpRestore]=useState(0)
  const submitting=useRef(false)
  const restoreButtonRef=useRef<HTMLElement|null>(null)
  const permitted=data?.status==='pending'&&(!data.self||owner)
  const unread=!report&&!!data&&data.status!=='published'
  useEffect(()=>allow(false),[row,data?.version])
  useEffect(()=>{
    if(!restoreSeq||busy)return
    const button=restoreButtonRef.current
    restoreButtonRef.current=null
    if(!button)return
    const frame=requestAnimationFrame(()=>{
      if(typeof document==='undefined')return
      const active=document.activeElement
      const dialogEl=typeof button.closest==='function'?button.closest('dialog'):null
      const lost=!active||active===document.body||active===document.documentElement||
        active===dialogEl||('isConnected' in active&&!active.isConnected)
      if((lost||active===button)&&(!('isConnected' in button)||button.isConnected)&&!(button as HTMLButtonElement).disabled){
        button.focus()
      }
    })
    return ()=>cancelAnimationFrame(frame)
  },[restoreSeq,busy])
  async function commit(key:Choice,trigger:HTMLElement|null=null){
    if(busy||submitting.current)return
    if(action!==key){choose(key);say('');return}
    if((key==='reject'||key==='hide')&&!note.trim())return say('请填写具体原因，作者可以据此修改作品。')
    submitting.current=true
    const dialogEl=typeof trigger?.closest==='function'?trigger.closest('dialog') as HTMLElement|null:null
    onCommitStart(row,trigger,dialogEl)
    wait(true)
    try{
      const res=await api<{hidden?:boolean}>('/api/admin/review',{id:row.id,ticket:report?.ticket,version:data?.version,action:key,reason:note},account)
      onCommitEnd(true)
      changed()
      notify(key==='approve'?(res.hidden?'审核通过，请核对下架原因后在资源管理重新上架':'审核通过，作品已发布'):key==='reject'?'修改建议已反馈给作者':key==='resolve'?'举报已关闭':'作品已下架')
      close()
    }catch(e){
      onCommitEnd(false)
      say((e as Error).message)
      restoreButtonRef.current=trigger
      bumpRestore(n=>n+1)
    }finally{
      submitting.current=false
      wait(false)
    }
  }
  const control=(key:Choice)=><GlassButtonGroupItem data-confirm={action===key} data-caution={key==='hide'||key==='reject'}
    onClick={e=>void commit(key,e.currentTarget)}>{(action===key?'确认':'')+cl[key]}</GlassButtonGroupItem>
  return <Dialog title={report?'核查举报':work?.title||'查看稿件'} wide onClose={()=>{if(!busy)close()}}>
    {failed?<p>稿件已变更或已撤回，请刷新。</p>:!report&&!data?<p>读取中…</p>:<>
      {report&&<div className="or-alert"><strong>{t[report.reason]} · {stamp(report.sent)}</strong><p>{report.note||'未附说明'}</p>
        {work?.published!==report.edition&&<p>举报对应的版本已更新或撤下。请重新核查当前内容。</p>}</div>}
      {work&&<div className="or-read">
        <div>
          <div className="or-preview">{code?<DraftSource code={work.code||''} locale="zh"/>:
            unread&&work.format==='code'&&work.code&&!run?
              <div className="or-gate">
                <strong>未审源码尚未执行</strong>
                <p>待审和已退回的投稿不会自动运行。请先核对源码及来源，确认后再手动启动受限预览。</p>
                <GlassButton size="sm" onClick={()=>allow(true)}>运行未审预览</GlassButton>
              </div>
              :<DraftPreview account={account} work={work} locale="zh" privateView={!report} start={!unread||run}/>}</div>
          {work.code&&<GlassTabs size="sm" aria-label="查看稿件" value={code?'code':'art'} onValueChange={v=>show(v==='code')}
            options={[{value:'art',label:'预览'},{value:'code',label:'源码'}]}/>}
          {!report&&work.published&&!work.hidden&&<a href={'/community?item='+work.id} target="_blank" rel="noreferrer">查看当前线上版本 ↗</a>}
        </div>
        <div>
          <strong>{work.title}</strong>
          <p>{work.description}</p>
          <dl>
            <dt>类型</dt><dd>{t[work.origin]} · {t[work.kind]} {work.kind==='component'&&categories[work.category].zh}</dd>
            {!!work.price&&<><dt>模拟售价</dt><dd>¥{(work.price/100).toFixed(2)} · {work.included?'会员可用':'单独购买'}</dd></>}
            <dt>公开署名</dt><dd>{work.credit}</dd>
            {work.author&&<><dt>原作者</dt><dd>{work.author}</dd></>}
            {work.source&&<><dt>原作</dt><dd><a href={work.source} target="_blank" rel="noreferrer noopener nofollow">{work.source} ↗</a></dd></>}
            {work.changes&&<><dt>改动</dt><dd>{work.changes}</dd></>}
            <dt>许可</dt><dd>{work.license==='reference'?t.reference:work.license}</dd>
            <dt>AI 接入</dt><dd>{work.ai?'作者允许':'未授权'}</dd>
            {work.tags&&<><dt>标签</dt><dd>{work.tags}</dd></>}
            {data?.reason&&<><dt>审核意见</dt><dd>{data.reason}</dd></>}
          </dl>
        </div>
      </div>}
      {data?.self&&!owner&&<p>请由其他运营人员审核你的投稿。</p>}
      {data?.hidden&&<p>作品处于下架状态。通过审核后，仍需在资源管理中单独上架。</p>}
      {canDecide&&(report||permitted)&&<>
        <label className="or-note">{report?'处理说明':'给作者的审核意见'}<textarea value={note} maxLength={400}
          placeholder={report?'下架时必填，请说明核查结果':'请核对来源、署名、预览内容和授权。退回时需填写修改建议。'} onChange={e=>write(e.target.value)}/></label>
        {error&&<p role="alert" className="uc-error">{error}</p>}
        <footer>{report&&work?.published!==report.edition?
          <GlassButton size="sm" disabled={busy} onClick={e=>void commit('resolve',e.currentTarget)}>{(action==='resolve'?'确认':'')+cl.resolve}</GlassButton>:
          <GlassButtonGroup className="ops-toolbar or-decision" size="md" tempo="quick" aria-label={report?'处理举报':'审核操作'} disabled={busy}>
            {control(report?'resolve':'reject')}
            <GlassButtonGroupSeparator/>
            {control(report?'hide':'approve')}
          </GlassButtonGroup>}
        </footer>
      </>}
      {!canDecide&&<p>当前身份仅可查看投稿与举报，没有审核处置权限。</p>}
    </>}
  </Dialog>
}
