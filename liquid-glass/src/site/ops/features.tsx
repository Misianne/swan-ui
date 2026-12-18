import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { Icon } from '../space/controls'
import { Dialog } from '../space/preview'
import { localizedPath, type Locale } from '../i18n'
import { useDiscovery, type Feature, type Tone } from '../space/discovery'
import { ResourceCard } from '../space/tile'
import { None, Pill, ViewLink, useDesk, type Management } from './management'
import '../space/feature.css'
import './features.css'

type Edition=Feature&{revision:number;missing:number;scheduled:number;state:'live'|'draft'|'next'|'ended'}
type Shelf={now:number;entries:Edition[];picks:{id:string;title:string;path:string;author:string;source:string}[]}
const shades={sea:'湖蓝',iris:'鸢尾',citrus:'柑橘',ink:'水墨'}
const labels={live:'展示中',draft:'草稿',next:'已排期',ended:'已结束'}
const span=24*60*60*1000
const languages={zh:'中文',en:'English',ja:'日本語',ko:'한국어',tr:'Türkçe'}
const languageOptions=(Object.keys(languages) as Locale[]).map(value=>({value,label:languages[value]}))
const toneOptions=(Object.keys(shades) as Tone[]).map(value=>({
  value,label:shades[value],icon:<i className="ed-sample" data-tone={value} aria-hidden/>,
}))
const starters=[
  {title:'松开手，看看它怎么停',tone:'iris',summary:'拉开弹簧、转动票卡，再轻触星轨。看三种交互如何用惯性和回弹回应手指。',
    items:['sample-spring-drag','sample-tilt-pass','sample-orbit-study']},
  {title:'把筛选做得快一点',tone:'sea',summary:'从拖动价格区间到查找指令、对比趋势，试试三种缩短操作路径的设计。',
    items:['sample-budget-range-slider','sample-quick-command','sample-signal-data-grid']},
] as const

function Preview({items,title,summary,close}:{items:string[];title:string;summary:string;close:()=>void}){
  const {data,failed,retry}=useDiscovery()
  const [device,choose]=useState('desktop')
  const preview=items.slice(0,3).map(id=>data?.items.find(v=>v.id===id))
  return <Dialog title="首页展示预览" wide onClose={close}>
    <div className="fe-view">
      <div className="fe-devices">
        <span>仅当前编辑可见 · 尚未提交本次修改</span>
        <GlassTabs aria-label="预览宽度" value={device} size="sm" onValueChange={choose}
          options={[{value:'desktop',label:'桌面'},{value:'phone',label:'手机'}]}/>
      </div>
      {failed?<button className="pm-link" onClick={retry}>读取作品失败，再试一次</button>:
        !data?<p aria-busy>正在加载作品…</p>:preview.some(v=>!v)?<p role="alert">部分作品已移出精选，请重新确认顺序。</p>:
        <div className="fe-layout" data-phone={device==='phone'||undefined}>
          <div className="ed-label"><Icon name="star" size={16}/>本期专题</div>
          <h3 dir="auto" className="font-display">{title||'专题名称'}</h3>
          {summary&&<p dir="auto">{summary}</p>}
          <div className="sw-grid" inert>
            {preview.map(item=>item&&<ResourceCard key={item.id} item={item} locale="zh" controls={false}/>)}
          </div>
        </div>}
    </div>
  </Dialog>
}

function FeatureShare({entry}:{entry:Edition}){
  const [open,show]=useState(false)
  const [locale,choose]=useState<Locale>('zh')
  const [loaded,ready]=useState('')
  const [notice,say]=useState('')
  const local=['127.0.0.1','localhost','[::1]'].includes(location.hostname)
  const path=localizedPath('/community?tab=picks&feature='+entry.id,locale)
  const link=new URL(path,location.origin).href
  const src='/api/features/'+entry.id+'/'+locale+'.jpg?v='+entry.revision+'-'+(entry.items.length-entry.missing)
  const copy=async(full=false)=>{
    const value=full?[entry.title,entry.summary,link].filter(Boolean).join('\n'):link
    try{await navigator.clipboard.writeText(value);say(full?'已复制标题、简介与链接':'已复制专题链接')}
    catch{say('复制失败，请手动选择下方链接。')}
  }
  return <>
    <button type="button" className="pm-link" onClick={()=>{say('');ready('');show(true)}}>分享素材</button>
    {open&&<Dialog title="专题分享素材" onClose={()=>show(false)} wide>
      <div className="fe-share">
        <GlassTabs<Locale> className="fe-locale" aria-label="分享语言" size="sm" options={languageOptions} value={locale}
          onValueChange={lang=>{choose(lang);ready('');say('')}}/>
        <img key={src} loading="eager" alt={entry.title} width="1200" height="630" src={src}
          onLoad={()=>ready(src)} onError={()=>{ready('');say('分享图暂不可用，请检查专题是否仍在展示。')}}/>
        <p>1200 × 630 · JPG · 切换分享页和图中标签语言，标题与简介保留原文。</p>
        <div className="fe-buttons">
          <GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="复制专题素材">
            <GlassButtonGroupItem className="pm-confirm" onClick={()=>void copy()}>复制链接</GlassButtonGroupItem>
            <GlassButtonGroupSeparator/>
            <GlassButtonGroupItem onClick={()=>void copy(true)}>复制分享文案</GlassButtonGroupItem>
          </GlassButtonGroup>
          {loaded===src&&<a className="pm-link" download={'swan-'+entry.id+'-'+locale+'.jpg'} href={src}>下载分享图 ↓</a>}
        </div>
        <p role="status">{notice||(local?'演示地址仅限本机访问。':'专题撤下或过期后，链接将回到当前精选。')}</p>
        <a className="fe-url" href={path} rel="noopener" target="_blank">{link}</a>
      </div>
    </Dialog>}
  </>
}
function format(t:number){
  return new Date(t+8*3600000).toISOString().slice(0,16).replace('T',' ')
}
function parse(text:string){
  if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text))return null
  const n=Date.parse(text.replace(' ','T')+':00+08:00')
  return Number.isFinite(n)&&format(n)===text?n:null
}

function canEditContent(props:{owner?:boolean;permissions?:readonly string[]}){
  if(props.owner)return true
  if(props.permissions)return props.permissions.includes('*')||props.permissions.includes('content.edit')
  return true
}

function FeaturePreview({entry,roster,close}:{
  entry:Edition
  roster:Map<string,Shelf['picks'][number]>
  close:()=>void
}){
  const {data,failed,retry}=useDiscovery()
  const [device,choose]=useState('desktop')
  const visible=roster.size?entry.items.filter(id=>roster.has(id)):entry.items
  const preview=visible.slice(0,3).map(id=>data?.items.find(v=>v.id===id))
  const canPreviewHome=visible.length>=3
  return <Dialog title="专题只读预览" wide onClose={close}>
    <div className="fe-view fe-readonly-view">
      <div className="fe-devices">
        <span>
          <Pill tone={entry.state==='live'?'ok':entry.state==='next'?'open':'quiet'}>{labels[entry.state]}</Pill>
          {format(entry.starts)} 至 {format(entry.ends)} · 北京时间 · 仅只读查看
        </span>
        {canPreviewHome&&<GlassTabs aria-label="预览宽度" value={device} size="sm" onValueChange={choose}
          options={[{value:'desktop',label:'桌面'},{value:'phone',label:'手机'}]}/>}
      </div>
      {canPreviewHome?(failed?<button type="button" className="pm-link" onClick={retry}>读取作品失败，再试一次</button>:
        !data?<p aria-busy>正在加载作品…</p>:preview.some(v=>!v)?<p role="alert">部分作品已移出精选，首页将回退到常规精选。</p>:
        <div className="fe-layout" data-phone={device==='phone'||undefined}>
          <div className="ed-label"><Icon name="star" size={16}/>本期专题</div>
          <h3 dir="auto" className="font-display">{entry.title||'专题名称'}</h3>
          {entry.summary&&<p dir="auto">{entry.summary}</p>}
          <div className="sw-grid" inert>
            {preview.map(item=>item&&<ResourceCard key={item.id} item={item} locale="zh" controls={false}/>)}
          </div>
        </div>):
        <div className="ed-sample" data-tone={entry.tone}>
          <small>本期专题 · 仅只读查看</small>
          <h3 dir="auto">{entry.title||'专题名称'}</h3>
          {entry.summary&&<p dir="auto">{entry.summary}</p>}
        </div>}
      <div className="fe-readonly-list">
        <h4>包含作品 · {entry.items.length-entry.missing} / {entry.items.length}</h4>
        {!entry.items.length?<None>该专题尚未添加作品</None>:entry.items.map((id,index)=>{
          const pick=roster.get(id)
          return <div className="fe-line" key={id}>
            <b>{index+1}</b>
            <span>{pick?<ViewLink href={pick.path}>{pick.title}</ViewLink>:'资源已不可用'}
              <small>{pick?(pick.source==='glass'?'Liquid Glass UI':pick.author):'已移出精选或下架'}</small></span>
          </div>
        })}
      </div>
    </div>
  </Dialog>
}

export function Features(props:Management){
  const canEdit=canEditContent(props)
  const editable=useRef(canEdit)
  editable.current=canEdit
  const {data,wait,issue,submit,busy,clear}=useDesk<Shelf>(props,'features')
  const [edit,choose]=useState<Edition|null>()
  const [confirm,warn]=useState('')
  const [previewId,inspect]=useState('')
  const previewOpener=useRef<HTMLButtonElement|null>(null)
  useEffect(()=>{
    if(previewId)return
    const button=previewOpener.current
    previewOpener.current=null
    if(!button?.isConnected||button.disabled||!button.getClientRects().length)return
    const doc=button.ownerDocument
    if(!doc.activeElement||doc.activeElement===doc.body||doc.activeElement===doc.documentElement)button.focus()
  },[previewId])
  const roster=useMemo(()=>new Map((data?.picks||[]).map(item=>[item.id,item])),[data?.picks])
  const commit=(body:object,label:string,done?:()=>void)=>{
    if(!editable.current)return Promise.resolve()
    return submit(body,label,done)
  }
  const select=(v?:Edition|null)=>{
    if(v!==undefined&&!editable.current)return
    clear();choose(v);warn('');inspect('')
  }
  const askConfirm=(id:string)=>{
    if(id&&!editable.current)return
    warn(id)
  }
  useEffect(()=>{
    if(canEdit)return
    if(edit!==undefined){clear();choose(undefined)}
    if(confirm)warn('')
  },[canEdit,edit,confirm])
  if(!data)return wait
  if(canEdit&&edit!==undefined)return <Composer shelf={data} initial={edit} cancel={()=>select()} busy={busy}
    editable={editable} issue={issue} save={(body,action)=>void commit({...body,id:edit?.id,revision:edit?.revision,action},
      action==='draft'?'专题草稿已保存':'展示时间已安排',()=>select())}/>
  const inspecting=previewId?data.entries.find(entry=>entry.id===previewId):undefined
  return <>
    <div className="pm-head">
      <div><h2>首页专题 <small>{data.entries.length}</small></h2>
        <p>前三件作品展示在首页，完整专题可分享。未排期时展示常规精选。</p></div>
      {canEdit?<GlassButton size="sm" className="uc-primary" material="tinted" onClick={()=>select(null)} icon={<Icon name="new" size={16}/>}>新建专题</GlassButton>:
        <span className="pm-readonly" role="status"><Icon name="lock" size={14}/>只读权限，仅可查看与预览专题</span>}
    </div>
    {issue}
    {inspecting&&<FeaturePreview entry={inspecting} roster={roster} close={()=>inspect('')}/>}
    {!data.entries.length?<div className="pm-panel">
      <None>{canEdit?'暂无专题，请从编辑精选中选出 3 至 9 件作品，安排第一期。':'暂无专题。'}</None>
    </div>:data.entries.map(entry=><section className="pm-panel fe-entry" key={entry.id}>
      <div className="ed-sample" data-tone={entry.tone}>
        <Pill tone={entry.state==='live'?'ok':entry.state==='next'?'open':'quiet'}>{labels[entry.state]}</Pill>
        <h3 dir="auto">{entry.title}</h3>
        <p dir="auto">{entry.summary}</p>
      </div>
      <div className="fe-details">
        <b>{entry.items.length-entry.missing} 件可见作品</b>
        <span>{format(entry.starts)} 至 {format(entry.ends)} · 北京时间</span>
        {!!entry.missing&&<p className="fe-warn">{entry.missing} 件已移出精选或下架。
          {entry.items.length-entry.missing<3?'当前数量不足，将回退到常规精选。':'已自动跳过。'}</p>}
        <div className="pm-actions">
          {entry.state==='live'&&entry.items.length-entry.missing>=3&&<>
            <ViewLink href={'/community?tab=picks&feature='+entry.id}>查看专题</ViewLink>
            <FeatureShare entry={entry}/>
          </>}
          {canEdit?<>
            <button type="button" disabled={busy} className="pm-link" onClick={()=>select(entry)}>编辑</button>
            {confirm===entry.id?<GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="确认专题操作" disabled={busy}>
              <GlassButtonGroupItem onClick={()=>warn('')}>取消</GlassButtonGroupItem>
              <GlassButtonGroupSeparator/>
              <GlassButtonGroupItem className="fe-warn" onClick={()=>void commit({id:entry.id,revision:entry.revision,
                action:entry.state==='draft'||entry.state==='ended'?'remove':'pause'},'已更新专题',()=>warn(''))}>
                {entry.state==='draft'||entry.state==='ended'?'确认删除':'确认撤下'}</GlassButtonGroupItem>
            </GlassButtonGroup>:
              <button type="button" disabled={busy} onClick={()=>askConfirm(entry.id)}>{entry.state==='draft'||entry.state==='ended'?'删除':'撤下'}</button>}
          </>:<>
            <button type="button" className="pm-link" onClick={event=>{
              previewOpener.current=event.currentTarget
              inspect(entry.id)
            }}>预览专题</button>
            <span className="pm-readonly-tag">只读</span>
          </>}
        </div>
      </div>
    </section>)}
    <a className="pm-link" href="#manage/picks">{canEdit?'调整编辑精选':'查看编辑精选'} <Icon name="forward" size={13}/></a>
  </>
}
type ComposerProps={shelf:Shelf;initial:Edition|null;busy:boolean;editable:{current:boolean};issue:React.ReactNode;cancel:()=>void;save:(data:object,action:string)=>void}
function Composer({shelf,initial,busy,editable,issue,cancel,save}:ComposerProps){
  const [title,write]=useState(initial?.title||'')
  const [summary,describe]=useState(initial?.summary||'')
  const [tone,paint]=useState<Tone>(initial?.tone||'sea')
  const [from,start]=useState(format(initial?.starts||shelf.now))
  const [to,end]=useState(format(initial?.ends||shelf.now+7*span))
  const [items,select]=useState(initial?.items||[])
  const [message,warn]=useState('')
  const [preview,show]=useState(false)
  const roster=useMemo(()=>new Map(shelf.picks.map(item=>[item.id,item])),[shelf.picks])
  const open=initial?.state==='next'||initial?.state==='live'
  const suggestions=initial||title||summary||items.length?[]:starters.filter(option=>option.items.every(id=>roster.has(id)))
  const submit=(action:'draft'|'schedule')=>{
    if(!editable.current)return
    const starts=parse(from),ends=parse(to)
    if(!title.trim())return warn('请填写专题名称。')
    if(!starts||!ends||ends<=starts)return warn('请按 2026-12-31 18:00 的格式填写，北京时间结束需晚于开始。')
    if(items.some(id=>!roster.has(id)))return warn('请移除已下架的资源。')
    if(action==='schedule'&&items.length<3)return warn('展示前请至少选择三件作品。')
    warn('');save({title,summary,tone,starts,ends,items},action)
  }
  const swatches=useMemo(()=><GlassTabs<Tone> className="fe-swatches" size="sm" aria-label="专题配色"
    options={toneOptions} value={tone} onValueChange={paint}/>,[tone])
  return <>
    <div className="pm-head"><div><h2>{initial?'编辑专题':'新建专题'}</h2><p>时间使用北京时间，示例为 2026-12-31 18:00</p></div>
      <GlassButton size="sm" tempo="quick" material="tinted" className="bg-surface text-foreground"
        icon={<Icon name="back"/>} iconPosition="start" onClick={cancel} disabled={busy}>返回列表</GlassButton></div>
    {!!suggestions.length&&<div className="fe-starters"><small>用现有精选起稿</small>
      {suggestions.map(option=><GlassButton size="sm" tempo="quick" material="tinted" className="bg-surface text-foreground" key={option.title} onClick={()=>{
        write(option.title);describe(option.summary);paint(option.tone);select([...option.items]);warn('')
      }} icon={<Icon name="forward" size={14}/>}>{option.title}</GlassButton>)}</div>}
    {preview&&<Preview title={title} summary={summary} items={items} close={()=>show(false)}/>}
    <div className="fe-compose">
      <div className="pm-panel sp-form">
        <div className="ed-sample" data-tone={tone}><small>本期专题 · 样式预览</small>
          <h3 dir="auto">{title||'专题名称'}</h3><p dir="auto">{summary||'一句话告诉读者，为什么值得一看。'}</p></div>
        {swatches}
        <label>专题名称<input value={title} maxLength={54} onChange={e=>write(e.target.value)} name="title"/></label>
        <label>导语<textarea rows={3} name="summary" maxLength={160} value={summary} onChange={e=>describe(e.target.value)}/></label>
        <div className="fe-dates">
          <label>开始时间<input name="from" value={from} maxLength={16} onChange={e=>start(e.target.value)}/></label>
          <label>结束时间<input name="to" value={to} maxLength={16} onChange={e=>end(e.target.value)}/></label>
        </div>
        <DateShortcuts start={start} end={end}/>
      </div>
      <Roster roster={roster} items={items} select={select}/>
    </div>
    <div className="fe-submit">{issue}{message&&<p role="alert">{message}</p>}
      <GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="专题发布" disabled={busy}>
        <GlassButtonGroupItem disabled={items.length<3} onClick={()=>show(true)}>预览首页</GlassButtonGroupItem>
        {!open&&<GlassButtonGroupItem onClick={()=>submit('draft')}>保存草稿</GlassButtonGroupItem>}
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem className="pm-confirm" onClick={()=>submit('schedule')}>
          {open?'更新排期':parse(from)!>shelf.now?'定时发布':'发布专题'}</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
  </>
}

const DateShortcuts=memo(function DateShortcuts({start,end}:{start:(v:string)=>void;end:(v:string)=>void}){
  const next=(tomorrow:boolean)=>{
    const t=tomorrow?Math.floor((Date.now()+8*3600000)/span)*span-8*3600000+span:Date.now()
    start(format(t));end(format(t+7*span))
  }
  return <GlassButtonGroup className="ops-toolbar bg-surface text-foreground fe-shortcuts" size="sm" tempo="quick" aria-label="快捷排期">
    <GlassButtonGroupItem onClick={()=>next(false)}>从现在起 7 天</GlassButtonGroupItem>
    <GlassButtonGroupSeparator/>
    <GlassButtonGroupItem onClick={()=>next(true)}>明天零点起 7 天</GlassButtonGroupItem>
  </GlassButtonGroup>
})

type SetOrder=React.Dispatch<React.SetStateAction<string[]>>

// Keep the site's toolbar behavior and button group items, without a canvas per row.
const OrderLine=memo(function OrderLine({id,title,index,count,select}:{
  id:string;title:string;index:number;count:number;select:SetOrder
}){
  const name=`第 ${index+1} 件 · ${title}`
  const moved=useRef<HTMLButtonElement|null>(null)
  useLayoutEffect(()=>{
    // Moving the keyed row can detach the focused button. The toolbar keeps
    // disabled items focusable, so reaching the boundary never flips direction.
    const button=moved.current
    moved.current=null
    if(button?.isConnected){
      button.focus({preventScroll:true})
      button.scrollIntoView({block:'nearest',inline:'nearest'})
    }
  },[index])
  const shift=(step:number,event:React.MouseEvent<HTMLButtonElement>)=>{
    if(index+step<0||index+step>=count)return
    if(event.detail===0)moved.current=event.currentTarget
    select(items=>{
      const from=items.indexOf(id),to=from+step
      if(from<0||to<0||to>=items.length)return items
      const updated=items.slice()
      updated.splice(to,0,updated.splice(from,1)[0])
      return updated
    })
  }
  return <div className="fe-line fe-order">
    <b>{index+1}</b><span dir="auto">{title}</span>
    <div className="fe-order-actions">
      <Toolbar className="ops-toolbar fe-sort" aria-label={'排序 '+name}>
        <GlassButtonGroupItem asChild className="ops-icon fe-up" aria-label={'上移 '+name} disabled={!index}
          onClick={event=>shift(-1,event)}><ToolbarButton><Icon name="down"/></ToolbarButton></GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem asChild className="ops-icon" aria-label={'下移 '+name} disabled={index===count-1}
          onClick={event=>shift(1,event)}><ToolbarButton><Icon name="down"/></ToolbarButton></GlassButtonGroupItem>
      </Toolbar>
      <button type="button" className="fe-remove" aria-label={'移除 '+name}
        onClick={()=>select(items=>items.filter(key=>key!==id))}><Icon name="close" size={16}/></button>
    </div>
  </div>
})

const Roster=memo(function Roster({roster,items,select}:{
  roster:Map<string,Shelf['picks'][number]>;items:string[];select:SetOrder
}){
  return <div className="pm-panel fe-roster">
    <h3>展示顺序 · {items.length} / 9</h3>
    <p>前 3 件会进入首页预览。使用箭头调整顺序。</p>
    {!items.length&&<None>从下方选择作品</None>}
    {items.map((id,i)=><OrderLine key={id} id={id} index={i} count={items.length}
      title={roster.get(id)?.title||'资源已不可用'} select={select}/>)}
    <div className="fe-choices">
      <div><b>从编辑精选添加</b><ViewLink href="/admin#manage/picks">维护精选</ViewLink></div>
      {Array.from(roster.values()).filter(p=>!items.includes(p.id)).map(p=><div className="fe-line" key={p.id}>
        <span><ViewLink href={p.path}>{p.title}</ViewLink><small>{p.source==='glass'?'Liquid Glass UI':p.author}</small></span>
        <button aria-label={'添加 '+p.title} disabled={items.length>=9} onClick={()=>select([...items,p.id])}><Icon name="new"/></button>
      </div>)}
    </div>
  </div>
})
