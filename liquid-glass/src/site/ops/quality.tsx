import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { SwanSelect } from '../controls/choice'
import { Icon } from '../space/controls'
import { ApiIssue, api, useData } from '../space/model'
import { State } from '../space/portal'
import { ViewLink, dateTime, type Management } from './management'
import { PageTurn } from './page-turn'
import './quality.css'

type Target = { id: string; title: string; author: string; source: string; kind: string; path: string }
type Assignee = { id: string; name: string; roles: string[]; roleLabels: string[] }
type Note = { id: number; actorId: string; actorName: string; kind: 'note' | 'event'; message: string; at: number }
type Evidence = Record<string, unknown>
type QualityItem = {
  id: string; kind: 'duplicate' | 'metadata' | 'preview' | 'accessibility' | 'report'
  kindLabel: string; subtype: string; severity: 'high' | 'medium' | 'low' | 'info'
  severityLabel: string; status: 'open' | 'assigned' | 'deferred' | 'resolved'; statusLabel: string
  active: boolean; targets: Target[]; assignee: { id: string; name: string; available: boolean } | null
  title: string; summary: string; evidence: Evidence; version: number
  created: number; updated: number; lastSeen: number; deferredUntil: number | null
  resolution: string; resolvedBy: string | null; resolvedAt: number | null; reviewAgain: boolean
  noteCount?: number; notes?: Note[]
}
type Coverage = {
  resources: number | null
  duplicates: { candidates: number | null; truncated: boolean | null; signals: number | null }
  metadataGaps: { source: number | null; author: number | null; license: number | null }
  previews: { checked: number | null; failed: number | null; byIssue: Record<string, number> | null }
  accessibility: { automatedChecks: number | null; failed: number | null; manualRequired: number | null; manualDeclared: number | null; manualReviewed: number | null; wcagCertified: boolean | null }
  reports: { complete: boolean | null; open: number | null; matched: number | null; unmatched: number | null }
}
type Self = {
  id: string; name: string; owner: boolean; staff: boolean; roles: string[]; roleLabels: string[];
  permissions: string[]; permissionLabels: string[]
}
type QualityData = {
  counts: {
    rowCount: number; total: number; active: number; unavailable: number; reviewAgain: number
    byStatus: Record<string, number>; byKind: Record<string, number>; bySeverity: Record<string, number>
  }
  capabilities: { read: boolean; note: boolean; manage: boolean; scan: boolean }
  self: Self
  scan: { id: number; at: number; actor: string; resources: number; added: number; updated: number; deactivated: number; summary: Evidence } | null
  coverage: Coverage
  staleScan: boolean | null
  items?: QualityItem[]
  selected?: QualityItem | null
  assignees?: Assignee[]
  total?: number; page?: number; pages?: number; size?: number
}
type ActionMode = 'assign' | 'note' | 'defer' | 'resolve'
type BatchMode = 'assign' | 'note' | 'defer' | 'resolve' | 'reopen'

const kindIcons: Record<QualityItem['kind'], 'works' | 'folder' | 'play' | 'security' | 'feedback'> = {
  duplicate: 'works', metadata: 'folder', preview: 'play', accessibility: 'security', report: 'feedback',
}
const formatter=new Intl.NumberFormat('zh-CN')
const searchOptics={shadow:.5,shadowOffset:.68,shadowSoftness:2.5}
const num = (value: number | null | undefined, fallback = '—') =>
  value === null || value === undefined || !Number.isFinite(value) ? fallback : formatter.format(value)
const shortId = (id: string) => id.length > 16 ? id.slice(0, 9) + '…' + id.slice(-4) : id
const fieldLabel: Record<string, string> = {
  source: '来源链接', author: '作者署名', license: '许可信息',
}
const checkLabel: Record<string, string> = {
  pass: '通过', fail: '未通过', not_tested: '未检测', unknown: '未知',
}

function ScanOverview({data,busy,scan}:{data: QualityData;busy:boolean;scan:()=>void}) {
  const [expanded,setExpanded] = useState(false)
  const {counts, coverage, capabilities} = data
  const {duplicates, metadataGaps, previews, accessibility, reports} = coverage
  const gaps = [metadataGaps.source,metadataGaps.author,metadataGaps.license]
  const issues:Record<string,string> = {compile:'编译',runtime:'运行',blank:'空白',empty:'缺示例',utility:'无界面',values:'无效数据',other:'其他'}
  return <section className="oq-overview" aria-label="质量覆盖摘要">
    <div className="oq-scan-state">
      <div>
        <div className="oq-scan-time">
          <strong>{data.scan?'上次扫描 '+dateTime(data.scan.at):'尚未执行完整扫描'}</strong>
          {data.scan&&<span>{data.scan.actor} · {num(data.scan.resources)} 条公开资源</span>}
        </div>
        <div className="oq-metrics">
          <span>活跃事项 <b>{num(counts.active)}</b></span>
          <span>待复核 <b>{num(counts.reviewAgain)}</b></span>
          <span>预览异常 <b>{num(previews.failed)}</b></span>
        </div>
      </div>
      <div className="sn-actions">
        {capabilities.scan?<GlassButtonGroup className="ops-toolbar" aria-label="质量扫描" tempo="quick">
          <GlassButtonGroupItem aria-expanded={expanded} aria-controls="oq-coverage" onClick={()=>setExpanded(!expanded)}>
            扫描明细 <Icon name="down" size={15}/>
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem className="oq-scan-btn" disabled={busy} onClick={scan}>
            {busy?'正在处理…':data.scan?'重新扫描':'开始首次扫描'}
          </GlassButtonGroupItem>
        </GlassButtonGroup>:<>
          <GlassButton size="sm" aria-expanded={expanded} aria-controls="oq-coverage" onClick={()=>setExpanded(!expanded)}
            icon={<Icon name="down" size={15}/>}>扫描明细</GlassButton>
          <span className="oq-permission"><Icon name="lock" size={14}/>{capabilities.note?'可查看和备注':'只读'}</span>
        </>}
      </div>
    </div>
    {data.staleScan===true&&<p className="oq-stale" role="status">上次扫描已超过 7 天，建议重新扫描。</p>}
    <div id="oq-coverage" className="oq-coverage" hidden={!expanded}>
      <dl className="oq-coverage-grid">
        <div><dt>重复候选</dt><dd>{num(duplicates.candidates)}</dd>
          <dd>{duplicates.truncated===null?'覆盖范围未知':duplicates.truncated?'已达到上限，请分批复核':'未触发数量上限'}</dd></div>
        <div><dt>元数据缺口</dt><dd>{gaps.every(value=>value===null)?'—':gaps.map(value=>num(value)).join(' / ')}</dd>
          <dd>来源 / 作者 / 许可</dd></div>
        <div><dt>预览异常</dt><dd>{num(previews.failed)}</dd>
          <dd>{previews.checked===null?'未检测':`已检测 ${num(previews.checked)} 条`}
            {previews.byIssue&&Object.entries(previews.byIssue).map(([key,value])=><span key={key}> · {issues[key]||key} {num(value)}</span>)}</dd></div>
        <div><dt>未结举报</dt><dd>{num(reports.open)}</dd>
          <dd>{reports.complete===null?'统计来源不可用':reports.complete?'已核对可用来源':'部分来源缺失，总数未知'}</dd></div>
        <div><dt>可访问性人工复核</dt><dd>{num(accessibility.manualReviewed)}</dd>
          <dd>{accessibility.wcagCertified===true?'已有检查声明。':''}检查结果不等同于 WCAG 认证。</dd></div>
      </dl>
      <p>可见 {num(counts.total)} 项，已隐藏 {num(counts.unavailable)} 项。扫描只生成待核对的事项，系统不会自动下架作品。</p>
    </div>
  </section>
}

const DeferDate=memo(function DeferDate({label,value,change}:{label:string;value:string;change:(date:string)=>void}) {
  const today = new Date()
  const dates = Array.from({length:90},(_,index)=>{
    const day = new Date(today.getFullYear(),today.getMonth(),today.getDate()+index)
    return [day.getFullYear(),day.getMonth()+1,day.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
  })
  return <SwanSelect aria-label={label} value={value} onValueChange={change} leading={<Icon name="day" size={15}/>}>
    <option value="">不设截止日期</option>
    {dates.map(date=><option key={date} value={date}>{date}</option>)}
  </SwanSelect>
})

const EvidenceView=memo(function EvidenceView({ item }: { item: QualityItem }) {
  const evidence = item.evidence || {}
  if (item.kind === 'duplicate') {
    const labels = Array.isArray(evidence.signalLabels) ? evidence.signalLabels.map(String) : []
    return <div className="oq-evidence">
      <div className="oq-candidate-note"><Icon name="security" size={15}/>
        <p>请人工核对重复候选。系统不会自动合并、下架或降低推荐权重。</p></div>
      {labels.length>0&&<div className="oq-signals">{labels.map(label=><span key={label}><Icon name="check" size={12}/>{label}</span>)}</div>}
      {evidence.truncated===true&&<p className="oq-hint">本轮候选数量已达到上限，请分批复核。</p>}
      <div className="oq-targets">{item.targets.map((target, index)=><article key={target.id}>
        <span className="oq-target-index">{index+1}</span>
        <div><strong>{target.title || '未命名资源'}</strong>
          <small>{[target.author,target.source,target.kind].filter(Boolean).join(' · ')||'来源资料有限'}</small>
          <code>{shortId(target.id)}</code></div>
        {target.path&&<ViewLink href={target.path}>查看</ViewLink>}
      </article>)}</div>
    </div>
  }
  if (item.kind === 'metadata') {
    const field = String(evidence.field || '')
    const sample = Array.isArray(evidence.sample) ? evidence.sample as Target[] : []
    return <div className="oq-evidence">
      <div className="oq-fact-grid">
        <div><small>缺失字段</small><strong>{fieldLabel[field]||field||'元数据'}</strong></div>
        <div><small>来源分组</small><strong>{String(evidence.source||'未标记')}</strong></div>
        <div><small>受影响记录</small><strong>{num(Number(evidence.total))}</strong></div>
      </div>
      {sample.length>0&&<><h4>公开资源示例</h4><div className="oq-compact-list">{sample.map(target=><a key={target.id} href={target.path||undefined}>
        <span><strong>{target.title}</strong><small>{target.author||'缺少作者'} · {target.source}</small></span><Icon name="forward" size={14}/></a>)}</div></>}
      <p className="oq-hint">补充缺失信息后请记录结论。下次扫描未再发现缺口时，系统会停用此事项。</p>
    </div>
  }
  if (item.kind === 'preview') {
    const resource = (evidence.resource || {}) as Target
    return <div className="oq-evidence">
      <div className="oq-fact-grid">
        <div><small>检测结果</small><strong>{String(evidence.label||'预览异常')}</strong></div>
        <div><small>检查来源</small><strong>本机离线渲染</strong></div>
        <div><small>上架状态</small><strong>不自动改变</strong></div>
      </div>
      {resource.id&&<article className="oq-target-card">
        <span className="oq-target-index"><Icon name="play" size={15}/></span>
        <div><strong>{resource.title}</strong><small>{resource.author||'作者未记录'} · {resource.source}</small><code>{shortId(resource.id)}</code></div>
        {resource.path&&<ViewLink href={resource.path}>打开详情重试</ViewLink>}
      </article>}
      <p className="oq-hint">缺失依赖可能造成离线预览异常，请在详情页重试后记录原因。</p>
    </div>
  }
  if (item.kind === 'accessibility') {
    const checks = Array.isArray(evidence.checks) ? evidence.checks as {id:string;label:string;status:string;automated:boolean}[] : []
    const failures = Array.isArray(evidence.failures) ? evidence.failures as {label:string}[] : []
    const sample = Array.isArray(evidence.sample) ? evidence.sample as Target[] : []
    return <div className="oq-evidence">
      <div className="oq-wcag-note"><Icon name="security" size={16}/>
        <p>检查结果不等同于 WCAG 认证。读屏和对比度仍需在真实设备上复核。</p></div>
      {checks.length>0?<div className="oq-checks">{checks.map(check=><div key={check.id} data-status={check.status}>
        <span>{check.status==='pass'?<Icon name="check" size={15}/>:check.status==='fail'?<Icon name="close" size={15}/>:'—'}</span>
        <div><strong>{check.label}</strong><small>{check.automated?'自动核对元数据':'人工复核记录'} · {checkLabel[check.status]||check.status}</small></div>
      </div>)}</div>:<dl className="oq-unknown">
        <div><dt>已人工复核</dt><dd>{evidence.manualReviewed===null?'未知':'—'}</dd></div>
        <div><dt>WCAG 认证</dt><dd>{evidence.wcagCertified===true?'已声明':'未认证'}</dd></div>
        {evidence.total!==undefined&&<div><dt>待复核数量</dt><dd>{num(Number(evidence.total))}</dd></div>}
      </dl>}
      {failures.length>0&&<p className="oq-hint">未通过项 · {failures.map(failure=>failure.label).join('、')}</p>}
      {sample.length>0&&<div className="oq-compact-list">{sample.map(target=><a key={target.id} href={target.path||undefined}>
        <span><strong>{target.title}</strong><small>{target.author||'作者未记录'} · {target.source}</small></span><Icon name="forward" size={14}/></a>)}</div>}
    </div>
  }
  const breakdown = Array.isArray(evidence.breakdown) ? evidence.breakdown as {source:string;reason:string;count:number}[] : []
  return <div className="oq-evidence">
    <div className="oq-fact-grid">
      <div><small>待核对反馈</small><strong>{num(Number(evidence.total))}</strong></div>
      <div><small>原始举报人</small><strong>不进入队列</strong></div>
      <div><small>自动处置</small><strong>不会触发</strong></div>
    </div>
    {breakdown.length>0&&<div className="oq-breakdown">{breakdown.map(row=><div key={row.source+row.reason}>
      <span>{({report:'作品举报',feedback:'使用反馈',rights:'版权申诉',other:'其他渠道'} as Record<string,string>)[row.source]||row.source}</span>
      <code>{row.reason}</code><strong>{row.count}</strong>
    </div>)}</div>}
    {item.targets.length>0&&<div className="oq-targets">{item.targets.map(target=><article className="oq-target-card" key={target.id}>
      <span className="oq-target-index"><Icon name="feedback" size={15}/></span>
      <div><strong>{target.title}</strong><small>{target.author||'作者未记录'} · {target.source}</small><code>{shortId(target.id)}</code></div>
      {target.path&&<ViewLink href={target.path}>查看作品</ViewLink>}
    </article>)}</div>}
    <p className="oq-hint">请到审核或客服记录中核对原文。队列只展示数量和类别。</p>
  </div>
})

function Status({item}:{item:QualityItem}) {
  return <span className="oq-status" data-status={item.status}>
    {item.status==='open'?<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="8" cy="8" r="5.6"/>
    </svg>:<Icon name={item.status==='resolved'?'check':item.status==='deferred'?'recent':'profile'} size={15}/>}
    {item.statusLabel}
  </span>
}

function ItemMeta({ item }: { item: QualityItem }) {
  return <div className="oq-item-meta">
    <Status item={item}/>
    <span data-priority={item.severity}>{item.severityLabel}{item.severity==='info'?'':'优先级'}</span>
    {!item.active&&<span>证据已消失</span>}
    {item.reviewAgain&&<span className="oq-recheck">证据变化 · 待复核</span>}
  </div>
}

const MAX_BATCH = 40
const emptyItems: QualityItem[] = []

function reconcileBatchSelection(
  selected: ReadonlySet<string>,
  items: readonly QualityItem[],
  canManage: boolean,
) {
  const selectable: QualityItem[] = []
  if (canManage) {
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      selectable.push(item)
      if (selectable.length >= MAX_BATCH) break
    }
  }
  const chosen = selected.size && selectable.length
    ? selectable.filter(item => selected.has(item.id))
    : []
  const selectedIds = new Set(chosen.map(item => item.id))
  const allChecked = selectable.length > 0 && chosen.length === selectable.length
  return {
    selectable,
    selectedIds,
    chosen,
    allChecked,
    indeterminate: chosen.length > 0 && !allChecked,
  }
}

const QueueRow=memo(function QueueRow({ item, active, checked, canManage, disabled, select, toggle }: {
  item: QualityItem; active: boolean; checked: boolean; canManage: boolean; disabled: boolean
  select: (id:string) => void; toggle: (id:string,checked:boolean) => void
}) {
  return <article className="oq-row" data-active={active}>
    {canManage&&<label className="oq-checkbox" data-disabled={disabled||undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={event=>toggle(item.id,event.target.checked)} aria-label={'选择 '+item.title}/>
      <span><Icon name="check" size={12}/></span>
    </label>}
    <button type="button" className="oq-row-main" onClick={()=>select(item.id)} aria-current={active?'true':undefined}>
      <span className="oq-row-copy">
        <bdi className="oq-row-top">{item.title}</bdi>
        <span className="oq-row-bottom">
          <span className="oq-kind-icon"><Icon name={kindIcons[item.kind]} size={14}/>{item.kindLabel}</span>
          <span data-priority={item.severity}>{item.severityLabel}{item.severity==='info'?'':'优先级'}</span>
          <span>{item.assignee?item.assignee.name:'尚未指派'}</span>
          {!item.active&&<span>已停用信号</span>}
          {item.reviewAgain&&<span className="oq-recheck">待复核</span>}
        </span>
      </span>
      <span className="oq-row-state">
        <Status item={item}/>
        <small>{dateTime(item.updated).replace(/^20\d\d\//,'')}</small>
      </span>
    </button>
  </article>
})

const actionLabels:Record<ActionMode,string> = {assign:'指派',note:'备注',defer:'暂缓',resolve:'解决'}
const batchModeReason:Record<Exclude<BatchMode,'note'>,string> = {
  assign:'仅未解决且信号活跃的事项可指派',
  defer:'仅待处理或已指派的活跃事项可暂缓',
  resolve:'已解决的事项不支持重复解决',
  reopen:'仅已解决事项可重新打开',
}

function batchItemAllowed(item: QualityItem, mode: BatchMode): boolean {
  if (mode === 'assign') return item.active && item.status !== 'resolved'
  if (mode === 'defer') return item.active && (item.status === 'open' || item.status === 'assigned')
  if (mode === 'resolve') return item.status === 'open' || item.status === 'assigned' || item.status === 'deferred'
  if (mode === 'reopen') return item.status === 'resolved'
  return true
}

const narrowScreen = '(max-width: 1020px)'

function DetailSheet({children,close}:{children:React.ReactNode;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const node = dialog.current!
    const trigger = document.activeElement
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    node.showModal()
    return ()=>{
      node.close()
      document.body.style.overflow = previous
      if(trigger instanceof HTMLElement) trigger.focus({preventScroll:true})
    }
  },[])
  return <dialog ref={dialog} className="oq-sheet" aria-label="质量事项详情" aria-modal="true"
    onCancel={event=>{event.preventDefault();close()}} onMouseDown={event=>{if(event.target===event.currentTarget)close()}}>
    <div className="oq-sheet-inner">
      <div className="oq-sheet-head">
        <h2>质量事项详情</h2>
        <GlassButton size="sm" className="oq-icon-btn" onClick={close} aria-label="关闭质量事项详情"><Icon name="close" size={19}/></GlassButton>
      </div>
      {children}
    </div>
  </dialog>
}

type Request = (body:object,done:string)=>Promise<void>
function BatchActions({chosen,canNote,assignees,busy,request,cancel}:{
  chosen:QualityItem[];canNote:boolean;assignees:Assignee[];busy:boolean;request:Request;cancel:()=>void
}){
  const [batchMode,setBatchMode] = useState<BatchMode>('assign')
  const [actor,setActor] = useState('')
  const [message,setMessage] = useState('')
  const [until,setUntil] = useState('')
  const count = chosen.length
  const eligible = useMemo(
    () => chosen.filter(item => batchItemAllowed(item, batchMode)),
    [chosen, batchMode],
  )
  const eligibleCount = eligible.length
  const skippedCount = count - eligibleCount
  const missingNote = batchMode==='note' && canNote && !message.trim()
  const scopeHint = skippedCount > 0 && batchMode !== 'note'
    ? eligibleCount > 0
      ? `已选 ${count} 项中有 ${skippedCount} 项不符合当前操作（${batchModeReason[batchMode]}），本次将仅应用到 ${eligibleCount} 项。`
      : `所选 ${count} 项均不符合当前操作（${batchModeReason[batchMode]}），请改选条目或切换批量动作。`
    : ''
  const submitBatch = async () => {
    if (!eligibleCount || eligibleCount>MAX_BATCH) return
    if (batchMode==='note' && (!canNote || !message.trim())) return
    const body: Record<string, unknown> = {action:'batch',op:batchMode,items:eligible.map(item=>({id:item.id,version:item.version}))}
    if (batchMode==='assign') body.assignee=actor||null
    if (batchMode==='note') body.message=message
    if (batchMode==='defer') body.until=until?new Date(until+'T23:59:59').getTime():null
    if (batchMode==='resolve') body.resolution=message.trim()||'人工确认已处理'
    await request(body,`已批量处理 ${eligibleCount} 项质量事项`)
  }
  const disabledBatch = busy || eligibleCount===0 || eligibleCount>MAX_BATCH ||
    (batchMode==='note'&&!canNote) || missingNote
  const scopeHintId = scopeHint ? 'oq-batch-scope-hint' : undefined
  const noteHintId = missingNote ? 'oq-batch-note-hint' : undefined
  const describedBy = [scopeHintId, noteHintId].filter(Boolean).join(' ') || undefined
  return <section className="oq-batch" aria-label="批量处置">
    <div className="oq-batch-count">
      <strong>已选择 {count} 项{skippedCount>0?`（可应用 ${eligibleCount} 项）`:''}</strong>
      <small>最多 {MAX_BATCH} 项，如有冲突将取消整批变更。</small>
      {scopeHint&&<small id="oq-batch-scope-hint" className="oq-batch-hint">{scopeHint}</small>}
      {missingNote&&<small id="oq-batch-note-hint" className="oq-batch-hint">请先填写批量备注内容，再应用到已选事项。</small>}
    </div>
    <div className="oq-batch-fields">
      <SwanSelect aria-label="批量动作" value={batchMode} onValueChange={value=>{setBatchMode(value as BatchMode);setMessage('');setActor('');setUntil('')}}>
        <option value="assign">指派负责人</option><option value="resolve">解决</option><option value="defer">暂缓</option>
        {canNote&&<option value="note">补充备注</option>}<option value="reopen">重新打开</option>
      </SwanSelect>
      {batchMode==='assign'&&<SwanSelect aria-label="批量负责人" value={actor} onValueChange={setActor}><option value="">取消指派</option>
        {assignees.map(person=><option value={person.id} key={person.id}>{person.name}</option>)}</SwanSelect>}
      {batchMode==='defer'&&<DeferDate label="批量暂缓日期" value={until} change={setUntil}/>}
      {(batchMode==='note'||batchMode==='resolve')&&<GlassInput size="sm" maxLength={600} value={message} onValueChange={setMessage}
        aria-label={batchMode==='note'?'批量备注':'批量处理结论'} placeholder={batchMode==='note'?'批量备注内容':'处理结论'} clearLabel="清空"/>}
      <GlassButtonGroup size="sm" className="ops-toolbar" aria-label="批量处置操作" tempo="quick" disabled={busy}>
        <GlassButtonGroupItem className="oq-batch-submit" disabled={disabledBatch} aria-describedby={describedBy} onClick={()=>void submitBatch()}>{busy?'处理中…':`应用到 ${eligibleCount} 项`}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem className="oq-batch-clear" onClick={cancel}>取消选择</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
  </section>
}

export function Quality(props: Management) {
  const [kind, setKind] = useState('all')
  const [status, setStatus] = useState('all')
  const [severity, setSeverity] = useState('all')
  const [assignee, setAssignee] = useState('all')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [action, setAction] = useState<ActionMode | null>(null)
  const [drawer,setDrawer] = useState(false)
  const [actor, setActor] = useState('')
  const [message, setMessage] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState<{message:string;scope:string}|null>(null)
  const detailRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const text=search.trim()
    if(query===text)return
    const timer = window.setTimeout(() => { setQuery(text); setPage(1) }, text?220:0)
    return () => window.clearTimeout(timer)
  },[search,query])

  const filters = new URLSearchParams({ view:'queue', page:String(page), size:'12', kind, status, severity, assignee })
  if (query) filters.set('q', query)
  const epoch = props.refresh
  const queue = useData<QualityData>('/api/admin/quality?'+filters.toString(), epoch)
  const detailUrl = selectedId ? '/api/admin/quality?'+new URLSearchParams({view:'queue',id:selectedId,size:'12'}).toString() : ''
  const detail = useData<QualityData>(detailUrl, epoch)
  const data = queue.data
  const items = data?.items ?? emptyItems
  const canManage = !!data?.capabilities.manage
  const canNote = !!data?.capabilities.note
  const batch = useMemo(
    () => reconcileBatchSelection(selected, items, canManage),
    [selected, items, canManage],
  )
  const selectableIds = useMemo(
    () => new Set(batch.selectable.map(item => item.id)),
    [batch.selectable],
  )

  useEffect(()=>{
    const media = window.matchMedia(narrowScreen)
    const update = () => { if(!media.matches) setDrawer(false) }
    media.addEventListener('change',update)
    return ()=>media.removeEventListener('change',update)
  },[])

  useEffect(() => {
    if (!data) return
    if (!selectedId || !items.some(item=>item.id===selectedId)) {
      const next = items[0]?.id || ''
      setSelectedId(next)
      if(selectedId) setDrawer(false)
      setAction(null)
    }
  },[data,items,selectedId])

  useEffect(() => {
    if (!data) return
    setSelected(current => {
      if (!current.size) return current
      const next = reconcileBatchSelection(current, items, canManage).selectedIds
      return next.size === current.size ? current : next
    })
  }, [data, items, canManage])

  useEffect(()=>{ setSelected(new Set()); setAction(null); setIssue(null) },[kind,status,severity,assignee,query,page])
  useEffect(()=>{ if(action!==null){ setActor(''); setMessage(''); setUntil('') } },[selectedId,action])

  const refresh = () => { queue.retry(); detail.retry() }
  const checkError = (reason: unknown, fallback: string,scope:string) => {
    const text = reason instanceof ApiIssue ? reason.message : fallback
    setIssue({message:text,scope})
    if (reason instanceof ApiIssue && [401,403].includes(reason.status)) window.dispatchEvent(new Event('swan-role-check'))
    if (reason instanceof ApiIssue && reason.status===409) refresh()
  }
  const request = async (body: object, done: string) => {
    if (busy) return
    setBusy(true);setIssue(null)
    try {
      await api('/api/admin/quality', body, props.account)
      props.notify(done)
      setSelected(new Set());setAction(null);props.changed()
    } catch (reason) { checkError(reason,'质量操作未完成，请稍后重试。','id' in body?String(body.id):'queue') }
    finally { setBusy(false) }
  }
  const row = items.find(item=>item.id===selectedId)
  const target = row?(detail.data?.selected || (data?.selected?.id===selectedId?data.selected:row)):null
  const assignees = data?.assignees || []
  const toggle=useCallback((id:string,on:boolean)=>setSelected(current=>{
    const next=new Set<string>()
    for (const existing of current) {
      if (selectableIds.has(existing)) next.add(existing)
    }
    if (on) {
      if (selectableIds.has(id) && next.size<MAX_BATCH) next.add(id)
    } else {
      next.delete(id)
    }
    return next
  }),[selectableIds])
  const toggleAll=useCallback((on:boolean)=>{
    setSelected(on ? new Set(batch.selectable.map(item=>item.id)) : new Set())
  },[batch.selectable])
  const chooseItem = useCallback((id:string) => {
    if(id!==selectedId) {
      setAction(null)
      setSelectedId(id)
      detailRef.current?.scrollTo(0,0)
    }
    if(window.matchMedia(narrowScreen).matches) setDrawer(true)
  },[selectedId])

  if (!data && queue.failed) return <State locale="zh" failed retry={queue.retry}/>
  const counts = data?.counts
  const filtering = kind!=='all'||status!=='all'||severity!=='all'||assignee!=='all'||!!search
  const clearFilters = ()=>{ setKind('all'); setStatus('all'); setSeverity('all'); setAssignee('all'); setSearch(''); setQuery(''); setPage(1) }
  const selectAllDisabled = busy || batch.selectable.length===0
  const actionItem = target
  const submitCurrent = async () => {
    if (!actionItem) return
    if (action==='assign') await request({action:'assign',id:actionItem.id,version:actionItem.version,assignee:actor||null},actor?'已指派并记录审计':'已取消指派')
    else if (action==='note') await request({action:'note',id:actionItem.id,version:actionItem.version,message},'质量备注已写入时间线')
    else if (action==='defer') await request({action:'defer',id:actionItem.id,version:actionItem.version,until:until?new Date(until+'T23:59:59').getTime():null},'已暂缓该质量事项')
    else if (action==='resolve') await request({action:'resolve',id:actionItem.id,version:actionItem.version,resolution:message||'人工确认已处理'},'已记录处理结论并解决')
  }
  const actions = (Object.keys(actionLabels) as ActionMode[])
    .filter(value=>value==='note'?canNote:canManage)
    .map(value=>({value,label:actionLabels[value]}))
  const disabledCurrent = busy || (action==='note'&&!message.trim())
  const error = issue&&<div className="oq-inline-error" role="alert">
    {issue.message}<GlassButton size="sm" onClick={()=>{setIssue(null);refresh()}}>刷新</GlassButton>
  </div>
  const details = <aside ref={detailRef} className="oq-detail" aria-label="质量事项详情">
    {!target?<div className="oq-empty"><Icon name="works" size={22}/><strong>选择一项查看证据</strong></div>:
      detail.failed?<div className="oq-inline-error" role="alert">详情读取失败。<GlassButton size="sm" onClick={detail.retry}>重试</GlassButton></div>:<>
        <header className="oq-detail-head">
          <div className="oq-detail-kind">
            <Icon name={kindIcons[target.kind]} size={16}/>
            <span>{target.kindLabel}</span><code>{shortId(target.id)}</code>
          </div>
          <h3>{target.title}</h3>
          <ItemMeta item={target}/>
          <p>{target.summary}</p>
          <div className="oq-detail-times">
            <span>更新 {dateTime(target.updated)}</span><span>最近发现 {dateTime(target.lastSeen)}</span>
            <span>版本 {target.version}</span>
          </div>
        </header>
        <div className="oq-detail-body">
          <EvidenceView item={target}/>
          <section className="oq-assignment">
            <div><span>当前负责人</span><strong>{target.assignee?target.assignee.name:'尚未指派'}</strong>
              {target.assignee&&!target.assignee.available&&<small>该账号当前不可用</small>}</div>
            {target.deferredUntil&&<div><span>暂缓截止</span><strong>{dateTime(target.deferredUntil)}</strong></div>}
            {target.status==='resolved'&&<div><span>处理结论</span><strong>{target.resolution}</strong><small>{target.resolvedAt?dateTime(target.resolvedAt):''}</small></div>}
          </section>

          {(canManage||canNote)&&target.active&&target.status!=='resolved'&&<section className="oq-action-box">
            <div className="oq-action-tabs">
              {actions.length===1?<GlassButton size="sm" aria-expanded={action===actions[0].value}
                onClick={()=>setAction(action?null:actions[0].value)} disabled={busy}>{actions[0].label}</GlassButton>:
                <GlassTabs size="sm" aria-label="当前事项处置方式" options={actions} value={action}
                  onValueChange={next=>{if(!busy)setAction(next)}}/>}
              {action&&actions.length>1&&<GlassButton size="sm" className="oq-icon-btn oq-close-action" disabled={busy} aria-label="收起处置表单"
                onClick={event=>{
                  event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus()
                  setAction(null)
                  setIssue(null)
                }}><Icon name="close" size={14}/></GlassButton>}
            </div>
            {canManage&&action==='assign'&&<div className="oq-action-form" id="oq-form" role="group" aria-label={actionLabels.assign}>
              <label>负责人<SwanSelect aria-label="负责人" value={actor} onValueChange={setActor}><option value="">尚未指派</option>
                {assignees.map(person=><option value={person.id} key={person.id}>{person.name} · {person.roleLabels.join(' / ')}</option>)}
              </SwanSelect></label>
              <p>仅列出有处置权限的可用成员。</p>
              <GlassButton size="sm" className="oq-primary" material="tinted" disabled={disabledCurrent} onClick={()=>void submitCurrent()}>保存指派</GlassButton>
            </div>}
            {canNote&&action==='note'&&<div className="oq-action-form" id="oq-form" role="group" aria-label={actionLabels.note}>
              <label>补充备注<textarea className="sn-field" rows={3} maxLength={600} value={message} onChange={event=>setMessage(event.target.value)} placeholder="记录已核对的事实、需要补充的材料或下一步动作"/></label>
              <span className="oq-counter">{message.length} / 600</span>
              <GlassButton size="sm" className="oq-primary" material="tinted" disabled={disabledCurrent} onClick={()=>void submitCurrent()}>写入时间线</GlassButton>
            </div>}
            {canManage&&action==='defer'&&<div className="oq-action-form" id="oq-form" role="group" aria-label={actionLabels.defer}>
              <label>暂缓至<DeferDate label="暂缓截止日期" value={until} change={setUntil}/></label>
              <p>可选择未来 90 天内的日期，暂缓不会关闭事项。</p>
              <GlassButton size="sm" className="oq-primary" material="tinted" disabled={disabledCurrent} onClick={()=>void submitCurrent()}>确认暂缓</GlassButton>
            </div>}
            {canManage&&action==='resolve'&&<div className="oq-action-form" id="oq-form" role="group" aria-label={actionLabels.resolve}>
              <label>处理结论<textarea className="sn-field" rows={3} maxLength={600} value={message} onChange={event=>setMessage(event.target.value)} placeholder="说明核对结果或完成的人工动作，默认记录人工确认已处理"/></label>
              <p>仅将事项标记为已解决，不会改动资源。</p>
              <GlassButton size="sm" className="oq-primary" material="tinted" disabled={disabledCurrent} onClick={()=>void submitCurrent()}>记录结论并解决</GlassButton>
            </div>}
          </section>}
          {canManage&&target.status==='resolved'&&<section className="oq-resolved-actions">
            <p>仍需处理时可以重新打开。</p>
            <GlassButton size="sm" className="oq-primary" material="tinted" disabled={busy} onClick={()=>void request({action:'reopen',id:target.id,version:target.version},'已重新打开质量事项')}>重新打开</GlassButton>
          </section>}
          {!canNote&&!canManage&&<div className="oq-readonly"><Icon name="lock" size={14}/>当前为只读权限，不能添加备注或处置事项。</div>}
          {issue?.scope===target.id&&error}
          <section className="oq-timeline">
            <div><h4>处理记录 <small>{target.noteCount||0} 条备注</small></h4>
              <GlassButton size="sm" iconPosition="start" icon={<Icon name="recent" size={14}/>} onClick={refresh}>刷新</GlassButton>
            </div>
            {target.notes?.length?<ol>{[...target.notes].reverse().map(note=><li key={note.id} data-kind={note.kind}>
              <span>{note.actorName.slice(0,1).toUpperCase()}</span>
              <article><header><strong>{note.actorName}</strong><time>{dateTime(note.at)}</time></header>
                <p>{note.message}</p>{note.kind==='event'&&<em>系统事件记录</em>}</article>
            </li>)}</ol>:<p className="oq-no-notes">还没有处理记录。</p>}
          </section>
        </div>
      </>}
  </aside>
  return <div className="oq-panel">
    {data?<ScanOverview data={data} busy={busy} scan={()=>void request({action:'scan'},'质量扫描已完成，队列已刷新')}/>:
      <div className="oq-loading" role="status">正在读取质量队列…</div>}
    {issue?.scope==='queue'&&error}
    <section className="sn-panel oq-workbench" aria-label="人工队列">
      <header className="oq-list-head">
        <div className="oq-status-tabs">
          <GlassTabs aria-label="快速状态筛选" size="sm" value={status} onValueChange={value=>{setStatus(value);setPage(1)}}
            options={[
              {value:'all',label:`全部 ${num(counts?.total)}`},{value:'open',label:`待处理 ${num(counts?.byStatus.open)}`},
              {value:'assigned',label:`已指派 ${num(counts?.byStatus.assigned)}`},{value:'deferred',label:`暂缓 ${num(counts?.byStatus.deferred)}`},
              {value:'resolved',label:`已解决 ${num(counts?.byStatus.resolved)}`},
            ]}/>
        </div>
        <GlassInput className="oq-search w-full" size="sm" value={search} onValueChange={setSearch} start={<Icon name="search" size={15}/>}
          placeholder="搜索标题、目标或负责人" aria-label="搜索质量事项" aria-keyshortcuts="/" clearLabel="清空" maxLength={100}
          optics={searchOptics} onKeyDown={event=>{if(event.key==='Escape'&&!event.nativeEvent.isComposing)setSearch('')}}/>
        <div className="oq-filters">
          <SwanSelect className="oq-status-filter" aria-label="事项状态" value={status} onValueChange={value=>{setStatus(value);setPage(1)}}>
            <option value="all">全部状态</option><option value="open">待处理</option><option value="assigned">已指派</option>
            <option value="deferred">已暂缓</option><option value="resolved">已解决</option>
          </SwanSelect>
          <SwanSelect aria-label="事项类型" value={kind} onValueChange={value=>{setKind(value);setPage(1)}}>
            <option value="all">全部类型</option><option value="duplicate">重复候选</option><option value="metadata">信息缺口</option>
            <option value="preview">预览异常</option><option value="accessibility">可访问性</option><option value="report">举报聚合</option>
          </SwanSelect>
          <SwanSelect aria-label="优先级" value={severity} onValueChange={value=>{setSeverity(value);setPage(1)}}>
            <option value="all">全部优先级</option><option value="high">高</option><option value="medium">中</option>
            <option value="low">低</option><option value="info">提示</option>
          </SwanSelect>
          <SwanSelect aria-label="指派人" value={assignee} onValueChange={value=>{setAssignee(value);setPage(1)}}>
            <option value="all">全部负责人</option><option value="unassigned">尚未指派</option><option value="me">指派给我</option>
            {assignees.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
          </SwanSelect>
        </div>
        <GlassButton size="sm" className="oq-icon-btn" onClick={refresh} aria-label="刷新质量队列" data-swan-hint="刷新质量队列">
          <Icon name="recent" size={16}/>
        </GlassButton>
      </header>
      {canManage&&batch.chosen.length>0&&<BatchActions chosen={batch.chosen} canNote={canNote} assignees={assignees}
        busy={busy} request={request} cancel={()=>setSelected(new Set())}/>}
      <div className="oq-split">
        <div className="oq-list-panel" aria-busy={!data}>
          <div className="oq-list-summary">
            {canManage&&<label className="oq-select-all" data-disabled={selectAllDisabled||undefined}>
              <input type="checkbox" checked={batch.allChecked} disabled={selectAllDisabled}
                ref={node=>{if(node)node.indeterminate=batch.indeterminate}}
                onChange={event=>toggleAll(event.target.checked)}/>
              <span><Icon name="check" size={12}/></span>{batch.allChecked?'取消全选':'选择本页'}
            </label>}
            <span>共 {num(data?.total)} 项</span>
            {filtering&&<GlassButton size="sm" onClick={clearFilters}>清除筛选</GlassButton>}
          </div>
          {data&&!items.length?<div className="oq-empty">
            <Icon name={data.scan?'check':'search'} size={23}/>
            <strong>{data.scan?'当前筛选下没有质量事项':'还没有扫描结果'}</strong>
            {filtering?<GlassButton size="sm" onClick={clearFilters}>清除全部筛选</GlassButton>:
              !data.scan&&<p>{data.capabilities.scan?'开始首次扫描后可查看质量事项。':'请联系有权扫描的成员运行首次扫描。'}</p>}
          </div>:<div className="oq-rows">
            {items.map(item=><QueueRow key={item.id} item={item} active={item.id===selectedId} checked={batch.selectedIds.has(item.id)}
              canManage={canManage} disabled={busy || !selectableIds.has(item.id)} select={chooseItem} toggle={toggle}/>)}
          </div>}
          {data&&items.length>0&&<footer className="oq-list-foot">
            <PageTurn label="质量队列分页" jump={false} page={data.page||1} pages={data.pages||1} change={setPage}/>
          </footer>}
        </div>
        {items.length>0&&(drawer?<DetailSheet close={()=>setDrawer(false)}>{details}</DetailSheet>:details)}
      </div>
    </section>
  </div>
}
