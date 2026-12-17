import {memo,useEffect,useId,useRef,useState} from 'react'
import {GlassButton,GlassButtonGroup,GlassButtonGroupItem,GlassButtonGroupSeparator,GlassTabs} from '@/components/liquid-glass'
import {SwanSelect} from '../controls/choice'
import {Icon} from '../space/controls'
import {useData} from '../space/model'
import {DeskSearch,Pill,ViewLink,useDesk,type Management} from './management'
import './recommend.css'

const problems={compile:'编译失败',runtime:'运行失败',absent:'缺少源码',blank:'画面空白',empty:'缺少示例',utility:'无独立界面',values:'缺少有效数据'}
const signals=['分组一致','已知搭配','相近风格','同类页面','匹配关键词','相同用途','编辑精选','近期上架','近 30 天收藏','同名']
const signalLimits=['26','31 / 19','15','6','动态 · 上限 43','动态 · 上限 50','6','最多 8','最多 5','3']
type Resource={id:string;title:string;author:string;source:string;path:string;category:string;kind:string;issue?:keyof typeof problems}
const reasons={pin:'手动置顶',purpose:'用途相近',topic:'主题相关',category:'同类设计',style:'风格相近',pair:'搭配使用'}
type Pick=Resource&{reason:keyof typeof reasons;score:number;signals:number[];fresh:boolean;featured:boolean}
type Policy={version:number;strict:boolean;window:number}
type Data={settings:Policy;pool:{eligible:number;fresh:number;needsReview:number};current:Resource|null;results:Resource[];items:Pick[];excluded:Resource[];unavailable:string[]}
type Action='restore'|'hide'|'pin'
type Mode='current'|'pin'|'review'
type FocusSource='list'|'paused'
type FocusPlan={after:Data|null;candidates:string[];origin:HTMLElement|null}

function rowIds(prefix:string,itemId:string){
  return [prefix+'-item-'+itemId,prefix+'-hide-'+itemId]
}

function buildFocusCandidates(
  action:Action,target:string,source:FocusSource,items:Pick[],pausedIds:string[],prefix:string
){
  const list:string[]=[]
  const push=(...ids:string[])=>{for(const entry of ids)if(!list.includes(entry))list.push(entry)}
  if(source==='list'){
    const index=items.findIndex(entry=>entry.id===target)
    if(action==='pin'||action==='restore')push(...rowIds(prefix,target))
    if(index>=0){
      const next=items[index+1]
      const prev=items[index-1]
      if(next)push(...rowIds(prefix,next.id))
      if(prev)push(...rowIds(prefix,prev.id))
    }
    for(const entry of items)if(entry.id!==target)push(...rowIds(prefix,entry.id))
    if(action==='hide')push(prefix+'-paused-'+target)
  }else{
    const index=pausedIds.indexOf(target)
    if(index>=0){
      const next=pausedIds[index+1]
      const prev=pausedIds[index-1]
      if(next)push(prefix+'-paused-'+next)
      if(prev)push(prefix+'-paused-'+prev)
    }
    for(const key of pausedIds)if(key!==target)push(prefix+'-paused-'+key)
    push(...rowIds(prefix,target))
    for(const entry of items)push(...rowIds(prefix,entry.id))
  }
  push(prefix+'-root')
  return list
}
function Tagline({item}:{item:Resource}){
  return <span className="rc-title"><strong><bdi>{item.title}</bdi></strong>
    <small><bdi>{item.author||item.source}</bdi> · {item.category}{item.issue&&' · '+problems[item.issue]}</small></span>
}
function Finder({mode,selected,disabled,choose,close}:{mode:Mode;selected:string;disabled:boolean;choose:(r:Resource)=>void;close:()=>void}){
  const [term,set]=useState('')
  const label=mode==='review'?'搜索预览异常的条目':mode==='current'?'选择要维护的详情页':'搜索要置顶的内容'
  const {data,failed,retry}=useData<Data>('/api/admin/recommend?find=1'+(mode==='review'?'&check=1':'')+'&q='+encodeURIComponent(term))
  const hits=data?.results.filter(r=>selected!==r.id)
  return <div className="rc-finder" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing)close()}}>
    <div className="rc-findhead">
      <DeskSearch label={label} maxLength={100} delay={180} search={value=>set(value.trim())}
        placeholder={label+'，支持名称、分类和作者'}/>
      <GlassButton size="sm" tempo="quick" material="tinted" className="bg-surface text-foreground" onClick={close}>取消</GlassButton>
    </div>
    <div className="rc-options">
      {failed?<button className="pm-link" onClick={retry}>加载失败，重试</button>:!hits?<small>搜索中…</small>:
        hits.length?hits.map(r=><button type="button" key={r.id} disabled={disabled} onClick={()=>choose(r)}>
          <Tagline item={r}/><Icon name={mode==='pin'?'pin':'forward'} size={15}/>
        </button>):<small>未找到可用的资源，试试其他名称</small>}
    </div>
  </div>
}
function RuleBar({policy,save,busy,canManage}:{policy:Policy;save:(window:number,strict:boolean)=>void;busy:boolean;canManage:boolean}){
  const [strict,choose]=useState(policy.strict)
  const [window,days]=useState(policy.window)
  const different=strict!==policy.strict||window!==policy.window
  return <div className="pm-panel rc-controls">
    <div className="rc-section"><div><h3>全站推荐策略</h3><p>只在相关资源里优先展示新作，不读取个人浏览记录。</p></div>
      {canManage?<GlassButton size="sm" tempo="quick" className="uc-primary" material="tinted" disabled={!different||busy} onClick={()=>save(window,strict)}>保存策略</GlassButton>:
        <Pill>只读策略</Pill>}</div>
    {canManage?<div className="rc-config">
      <div><span>匹配范围</span><GlassTabs aria-label="匹配范围" size="sm" value={strict?'strict':'balanced'}
        options={[{value:'balanced',label:'均衡'},{value:'strict',label:'严格'}]} onValueChange={v=>choose(v==='strict')}/></div>
      <div><span>新作优先</span>
        <SwanSelect aria-label="新作优先" value={window} onValueChange={v=>days(Number(v))}>
          {[0,7,14,30,60].map(n=><option key={n} value={n}>{n?'近 '+n+' 天':'关闭'}</option>)}
        </SwanSelect>
      </div>
    </div>:<div className="rc-config rc-policy-readonly">
      <div><span>匹配范围</span><b>{policy.strict?'严格':'均衡'}</b></div>
      <div><span>新作优先</span><b>{policy.window?'近 '+policy.window+' 天':'关闭'}</b></div>
    </div>}
    <p className="rc-hint">{strict?'优先匹配具体用途、关键词和风格。仅分类相同的条目不会自动入选。':'优先匹配具体用途。用途不明确时，也会参考同类设计和常用搭配。'}
      {different&&<strong> · 尚未保存</strong>}</p>
    <details className="rc-policy-notes">
      <summary><span>权重与判定口径</span><span>共 {signals.length} 项 · 人工置顶优先于自动排序</span><Icon name="down" size={14}/></summary>
      <div>{signals.map((label,index)=><span key={label}><b>{label}</b><small>+{signalLimits[index]}</small></span>)}</div>
      <p>排序分为各项相加。关键词按稀有度动态计分，单关键词 3 至 15，分项封顶 43。相同用途每命中一个关键词加 27，封顶 50。严格模式只收紧候选资格，不会把无关条目提权。展示与点击只采用开启统计后的匿名事件。</p>
    </details>
    <RecommendationRates/>
  </div>
}
type Usage={enabled:boolean;rows:{area:string;event:string;n:number}[]}
const countText=(n:number)=>n.toLocaleString('zh-CN')
const RecommendationRates=memo(function RecommendationRates(){
  const [period,selectPeriod]=useState('30')
  const {data,failed,retry}=useData<Usage>('/api/admin/engagement?days='+period)
  const types=[['related','相关推荐'],['fresh','近期新作']] as const
  // A missing or delayed beacon must never be displayed as an impossible percentage.
  const rows=types.map(([type,title])=>{
    const measured=!!data?.enabled
    const has=(key:string)=>measured&&!!data?.rows.some(r=>r.event===type+'_'+key)
    const sum=(key:string)=>has(key)
      ?data?.rows.reduce((n,r)=>n+(r.event===type+'_'+key?r.n:0),0)??null
      :null
    const views=sum('view')
    const opens=sum('open')
    const rate=views!==null&&opens!==null&&views>0&&opens<=views
      ?opens*100/views
      :null
    return {type,title,views,opens,rate}
  })
  const rateText=(v:number|null)=>v===null?'未知':v.toFixed(1)+'%'
  return <details className="rc-rates">
    <summary>
      <span><b>推荐效果</b> · 近 {period} 天{data&&!data.enabled?' · 统计已暂停':''}</span>
      <span>{data?rows.map(r=><span key={r.type}>{r.title} <b>{rateText(r.rate)}</b></span>):null}<Icon name="down" size={15}/></span>
    </summary>
    <div className="rc-section">
      <b>推荐区点击率</b>
      <GlassTabs aria-label="推荐统计时段" size="sm" value={period} onValueChange={selectPeriod}
        options={['7','30','90'].map(value=>({value,label:value+' 天'}))}/>
    </div>
    {failed?<button className="pm-link" onClick={retry}>读取失败，点此重试</button>:!data?<p>读取汇总数据…</p>:<>
      {rows.map(r=><div className="rc-metric" key={r.type}>
        <b>{r.title}</b>
        <span>展示 {r.views===null?'未知':countText(r.views)} · 点击 {r.opens===null?'未知':countText(r.opens)}</span>
        <em aria-hidden="true"><i style={{width:(r.rate??0)+'%'}}/></em>
        <strong>{rateText(r.rate)}</strong>
      </div>)}
      <p>第一张卡片至少露出四分之一并停留 0.45 秒，或直接点进作品，计一次展示。每次打开详情，两组各记首次展示和首次点击。统计关闭或缺少对应事件记录时显示未知，不会把缺失记录补成 0。</p>
      <p>只汇总允许统计的访问。可在 <a className="pm-link" href="#analytics">访问统计 · 内容使用</a> 导出分栏目明细。</p>
    </>}
  </details>
})

export function Recommendations(props:Management){
  const [id,set]=useState('')
  const [mode,open]=useState<Mode|null>(null)
  const [reason,expand]=useState('')
  const [pending,setPending]=useState<{action:Action;target:string}|null>(null)
  const focusPrefix=useId()
  const opener=useRef<HTMLElement>(null)
  const locking=useRef(false)
  const [focusPlan,setFocusPlan]=useState<FocusPlan|null>(null)
  const toggle=(next:Mode,button:HTMLElement)=>{
    opener.current=button
    open(mode===next?null:next)
  }
  const close=()=>{open(null);opener.current?.focus({preventScroll:true})}
  const {data,busy,submit,issue,wait,retry}=useDesk<Data>(props,'recommend',id?'?id='+encodeURIComponent(id):'')
  const access=useData<{self:{owner:boolean;permissions:string[]}}>('/api/admin/roles?view=self',props.refresh)
  const canManage=props.owner||!!access.data?.self.permissions.includes('recommend.manage')
  useEffect(()=>{
    const plan=focusPlan
    if(!plan||!data||pending||data===plan.after)return
    const frame=requestAnimationFrame(()=>{
      setFocusPlan(null)
      const active=document.activeElement
      const lost=!active||active===document.body||active===document.documentElement||
        ('isConnected' in active&&!active.isConnected)||active===plan.origin||
        Boolean((active as HTMLButtonElement).disabled)
      if(!lost)return
      for(const candidate of plan.candidates){
        const el=document.getElementById(candidate) as HTMLButtonElement|null
        if(el&&!el.disabled){
          // A restored or pinned item can move several screens away.
          el.focus()
          return
        }
      }
    })
    return ()=>cancelAnimationFrame(frame)
  },[data,focusPlan,pending])
  if(!data)return wait
  const {settings,current,items,excluded,unavailable,pool}=data
  const version=settings.version
  const pausedIds=[...excluded.map(r=>r.id),...unavailable]
  // The PATCH resolves before useDesk receives the refreshed list and version.
  const working=busy||!!pending||focusPlan?.after===data
  const update=(action:Action,target:string,source?:FocusSource,origin:HTMLElement|null=null)=>{
    if(working||locking.current)return
    locking.current=true
    setPending({action,target})
    const candidates=source?buildFocusCandidates(action,target,source,items,pausedIds,focusPrefix):[focusPrefix+'-add',focusPrefix+'-root']
    let saved=false
    void Promise.resolve(submit(
      {action,id:current?.id,target,version},
      {pin:'已置顶，详情页同步更新',restore:'已恢复自动推荐',hide:'本页已排除该项'}[action],
      ()=>{
        saved=true
        if(mode)open(null)
        setFocusPlan({after:data,candidates,origin})
      },
    )).finally(()=>{
      locking.current=false
      if(!saved&&origin)setFocusPlan({after:null,candidates:[origin.id],origin})
      setPending(null)
    })
  }
  const pinned=items.filter(r=>r.reason==='pin').length
  const isPending=(action:Action,target:string)=>pending?.action===action&&pending.target===target
  const reset=(item:string,title:string,source:FocusSource)=><button
    type="button"
    id={focusPrefix+(source==='list'?'-item-':'-paused-')+item}
    className="rc-action rc-action-restore"
    aria-label={'恢复自动 · '+title}
    aria-busy={isPending('restore',item)||undefined}
    disabled={working}
    onClick={e=>update('restore',item,source,e.currentTarget)}>
    <Icon name="recent" size={13}/>恢复自动
  </button>
  const resource=<>
    <i><Icon name="works" size={19}/></i>
    {current?<Tagline item={current}/>:<span>请选择资源</span>}
    <span className="rc-change">切换资源 <Icon name="down" size={14}/></span>
  </>
  return <div className="pm-stack rc-panel">
    <RuleBar key={settings.window+'-'+settings.strict} policy={settings} busy={working} canManage={canManage} save={(window,strict)=>void submit({action:'policy',window,strict,version},'全站推荐策略已更新')}/>
    {issue&&<div className="rc-retry">{issue}<button type="button" className="pm-link" onClick={retry}>刷新</button></div>}
    <div className="pm-panel rc-board">
      <div className="rc-section">
        <div><h3>详情页推荐</h3><p>每页最多 6 项，可置顶 3 项。排除只对当前详情页生效。</p></div>
        {current&&<ViewLink href={current.path}>查看前台</ViewLink>}
      </div>
      <div className="rc-health">
        <span>自动推荐候选 <b>{pool.eligible.toLocaleString('zh-CN')}</b></span>
        {settings.window>0&&<span>近 {settings.window} 天上新 <b>{pool.fresh.toLocaleString('zh-CN')}</b></span>}
        {pool.needsReview>0&&<GlassButton size="sm" tempo="quick" material="tinted" className="bg-surface text-foreground"
          disabled={working} aria-expanded={mode==='review'} onClick={e=>toggle('review',e.currentTarget)}>预览待检查 · {pool.needsReview}</GlassButton>}
      </div>
      <div className="rc-lineage">
        {canManage?<GlassButtonGroup className="ops-toolbar bg-surface text-foreground rounded-[18px]" size="sm" tempo="quick" aria-label="推荐资源" disabled={working}>
          <GlassButtonGroupItem id={focusPrefix+'-root'} className="rc-root" onClick={e=>toggle('current',e.currentTarget)} aria-expanded={mode==='current'}>
            {resource}
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem id={focusPrefix+'-add'} className="rc-pin pm-confirm" disabled={!current||pinned>=3} aria-expanded={mode==='pin'}
            onClick={e=>toggle('pin',e.currentTarget)}>添加置顶 <span>{pinned}/3</span></GlassButtonGroupItem>
        </GlassButtonGroup>:<GlassButton id={focusPrefix+'-root'} className="rc-root bg-surface text-foreground rounded-[18px]" size="sm" tempo="quick" material="tinted"
          onClick={e=>toggle('current',e.currentTarget)} aria-expanded={mode==='current'}>{resource}</GlassButton>}
      </div>
      {mode&&<Finder key={mode} mode={mode} disabled={working} selected={current?.id||''} close={close} choose={r=>{
        if(mode==='pin')update('pin',r.id)
        else{setFocusPlan(null);set(r.id);close();expand('')}
      }}/>}
      {current?.issue&&<p className="rc-hint">上次预览检查发现「{problems[current.issue]}」。已暂停自动推荐此资源，重新渲染通过后会自动恢复。</p>}
      <div className="rc-list">
        {items.map((item,i)=><div key={item.id} className="rc-record" data-pinned={item.reason==='pin'||undefined}>
          <span className="rc-rank" data-pin={item.reason==='pin'||undefined}>{item.reason==='pin'?<Icon name="pin" size={15}/>:String(i+1).padStart(2,'0')}</span>
          <a href={item.path} target="_blank" rel="noreferrer"><Tagline item={item}/></a>
          <div className="rc-reasons">
            <button type="button" aria-label={'查看推荐依据 · '+item.title} className="rc-explain"
              onClick={()=>expand(reason===item.id?'':item.id)} aria-expanded={reason===item.id}>
              <Pill tone={item.reason==='pin'?'open':'quiet'}>{reasons[item.reason]} <Icon name="down" size={11}/></Pill>
            </button>
            {item.fresh&&<Pill tone="ok">新作</Pill>}{item.featured&&<Pill tone="open">精选</Pill>}</div>
          {canManage&&<div className="rc-commands" role="group" aria-label={'推荐操作 · '+item.title}>
            <div className="rc-commands-order">
              {item.reason==='pin'?reset(item.id,item.title,'list'):<button
                type="button"
                id={focusPrefix+'-item-'+item.id}
                className="rc-action rc-action-pin"
                aria-label={'置顶 · '+item.title}
                aria-busy={isPending('pin',item.id)||undefined}
                title={pinned>=3?'已置顶 3 项，可先恢复自动再置顶':undefined}
                disabled={working||pinned>=3}
                onClick={e=>update('pin',item.id,'list',e.currentTarget)}>
                <Icon name="pin" size={13}/>置顶
              </button>}
            </div>
            <span className="rc-commands-sep" aria-hidden="true"/>
            <button
              type="button"
              id={focusPrefix+'-hide-'+item.id}
              className="rc-action rc-action-hide"
              aria-label={'排除 · '+item.title}
              aria-busy={isPending('hide',item.id)||undefined}
              disabled={working}
              onClick={e=>update('hide',item.id,'list',e.currentTarget)}>
              <Icon name="close" size={13}/>排除
            </button>
          </div>}
          {reason===item.id&&<div className="rc-signal">
            {item.reason==='pin'?<span>由运营手动置顶，优先于自动排序。{item.issue?'本条预览待检查。':''}</span>:
              <><strong>排序分 {item.score}</strong>
              {item.signals.map((v,n)=>v>0?<span key={signals[n]}>{signals[n]} +{v}</span>:null)}</>}
          </div>}
        </div>)}
        {!items.length&&<p className="rc-hint">{current?'当前没有符合条件的公开内容，可以手动选择合适的搭配。':'暂无可选条目。'}</p>}
      </div>
      <div className="rc-foot"><Icon name="check" size={16}/>新作品审核发布后自动参与匹配。下架内容停止推荐，重新上架会沿用先前的设置。</div>
    </div>
    {(!!excluded.length||!!unavailable.length)&&<div className="pm-panel rc-paused">
      <h3>已排除与暂不可用</h3>
      {excluded.map(r=><div key={r.id} className="rc-paused-row"><Tagline item={r}/>{canManage&&reset(r.id,r.title,'paused')}</div>)}
      {unavailable.map(k=><div key={k} className="rc-paused-row"><span className="rc-paused-label">已停用 · <bdi>{k}</bdi></span>{canManage&&reset(k,k,'paused')}</div>)}
    </div>}
  </div>
}
