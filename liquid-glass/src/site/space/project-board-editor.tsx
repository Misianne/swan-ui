import { memo, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { PortalInput } from './portal'
import {
  GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator, GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { SwanSelect } from '@/site/controls/choice'
import { localizedPath, type Locale } from '../i18n'
import { api, ApiIssue } from './model'
import { Icon } from './controls'
import { boardCount, boardWords } from './project-board-words'
import {
  BoardCoverArt, BoardPreview, BoardVisibility, ConfirmDialog, copyText, ExportPanel, noticeMessage, StatusPill, ThemePicker,
  type Board, type BoardExport, type BoardItem, type BoardList, type BoardSection, type BoardTheme, type ResourceStatus,
} from './project-board-types'
import { CatalogDialog } from './project-board-catalog'

type RetryTarget = {canRetry:boolean;run:()=>void}
type RegisterRetry = (key:string,target:RetryTarget|null)=>void
type Notice = {tone:'ok'|'error';text:string;retry?:'meta'|(()=>void);retryKey?:string}
type Meta = {title:string;description:string;theme:BoardTheme;coverRef:string}
type Confirm = {kind:'board'}|{kind:'items'}|{kind:'section';section:BoardSection}
type Leave = 'back'|'duplicate'|'reload'
type ReportDraft = (key:string,dirty:boolean)=>void

const metaOf = (board:Board):Meta=>({title:board.title,description:board.description,theme:board.theme,coverRef:board.coverRef})

function metaChanged(meta:Meta, board:Board) {
  return meta.title.trim()!==board.title ||
    meta.description.trim()!==board.description ||
    meta.theme!==board.theme ||
    meta.coverRef!==board.coverRef
}

function useReportDraft(key:string, dirty:boolean, report:ReportDraft) {
  useEffect(()=>{ report(key,dirty) },[key,dirty,report])
  useEffect(()=>()=>report(key,false),[key,report])
}

function useRegisterRetry(key:string, canRetry:boolean, run:()=>void, register:RegisterRetry) {
  const runRef = useRef(run)
  runRef.current = run
  useEffect(()=>{ register(key,{canRetry,run:()=>runRef.current()}) },[key,canRetry,register])
  useEffect(()=>()=>register(key,null),[key,register])
}

function liveRetryKey(body:Record<string,unknown>) {
  if (body.action==='itemSave' && typeof body.note==='string' && typeof body.item==='string') return 'item-note:'+body.item
  if (body.action==='sectionSave' && typeof body.section==='string') return 'section-save:'+body.section
  return ''
}

type Direction = 'up'|'down'|'top'|'bottom'
type BoardAction = (label:string,body:Record<string,unknown>,success?:string,after?:(result:Board)=>void)=>Promise<boolean>

const OrderActions = memo(function OrderActions({index,total,locale,busy,onMove,onRemove,label,children}:{
  index:number;total:number;locale:Locale;busy:boolean;label:string
  onMove:(direction:Direction)=>void;onRemove:()=>void;children?:ReactNode
}) {
  const words = boardWords(locale)
  const first = index===0
  const last = index===total-1
  // Reuse the menu's anchor for both move commands, keeping one surface for the entire control.
  return <GlassDropdownMenu tempo="quick">
    <GlassButtonGroup size="sm" className="pb-order-buttons bg-surface text-foreground" aria-label={label} disabled={busy}>
      {children}
      <GlassButtonGroupItem className="pb-up" disabled={first}
        aria-label={words.moveUp} title={words.moveUp} onClick={()=>onMove('up')}><Icon name="down" size={17}/></GlassButtonGroupItem>
      <GlassButtonGroupItem disabled={last}
        aria-label={words.moveDown} title={words.moveDown} onClick={()=>onMove('down')}><Icon name="down" size={17}/></GlassButtonGroupItem>
      <GlassButtonGroupSeparator/>
      <GlassDropdownMenuTrigger asChild disabled={busy}>
        <GlassButtonGroupItem className="pb-menu-trigger" aria-label={words.actions} title={words.actions}>
          <Icon name="more" size={17}/>
        </GlassButtonGroupItem>
      </GlassDropdownMenuTrigger>
    </GlassButtonGroup>
    <GlassDropdownMenuContent align="end">
      <GlassDropdownMenuItem disabled={first} onSelect={()=>onMove('top')}>{words.moveTop}</GlassDropdownMenuItem>
      <GlassDropdownMenuItem disabled={last} onSelect={()=>onMove('bottom')}>{words.moveBottom}</GlassDropdownMenuItem>
      <GlassDropdownMenuSeparator/>
      <GlassDropdownMenuItem destructive onSelect={onRemove}><Icon name="remove" size={16}/>{words.remove}</GlassDropdownMenuItem>
    </GlassDropdownMenuContent>
  </GlassDropdownMenu>
})

// The grip is an optional mouse shortcut. The same four moves are available
// without dragging, including on touch screens and from the keyboard.
function ItemList({children,onSort}:{children:ReactNode;onSort:(from:number,to:number)=>void}) {
  const moving = useRef<HTMLElement|null>(null)
  const target = useRef<HTMLElement|null>(null)
  function clear() {
    if (moving.current) delete moving.current.dataset.dragging
    if (target.current) delete target.current.dataset.drop
    moving.current = target.current = null
  }
  function row(element:EventTarget) {
    return element instanceof Element ? element.closest<HTMLElement>('.pb-item') : null
  }
  return <div className="pb-items-list"
    onDragStart={event=>{
      if (!(event.target instanceof Element)||!event.target.closest('.pb-grip')) return
      const item = row(event.target)
      if (!item) return
      event.dataTransfer.effectAllowed='move'
      event.dataTransfer.setData('application/x-swan-board-index',item.dataset.index!)
      event.dataTransfer.setDragImage(item,24,32)
      moving.current=item
      item.dataset.dragging='true'
    }}
    onDragOver={event=>{
      const from=moving.current
      if (!from) return
      event.preventDefault()
      event.dataTransfer.dropEffect='move'
      const item=row(event.target)
      if (target.current===item) return
      if (target.current) delete target.current.dataset.drop
      target.current=item
      if (item&&item!==from) item.dataset.drop=Number(item.dataset.index)>Number(from.dataset.index)?'below':'above'
    }}
    onDrop={event=>{
      const from=moving.current, to=row(event.target)
      if (!from) return
      event.preventDefault()
      clear()
      if (to&&from!==to) onSort(Number(from.dataset.index),Number(to.dataset.index))
    }}
    onDragEnd={clear}>{children}</div>
}

function warningFor(words:ReturnType<typeof boardWords>, status:ResourceStatus) {
  if (status==='locked') return words.lockedNote
  if (status==='reference') return words.referenceNote
  if (status==='permission') return words.permissionNote
  return ''
}

function SectionEditor({
  section, index, total, locale, busy, report, registerRetry, onSave, onMove, onRemove,
}:{
  section:BoardSection;index:number;total:number;locale:Locale;busy:boolean
  report:ReportDraft;registerRetry:RegisterRetry
  onSave:(title:string,note:string)=>Promise<boolean>
  onMove:(direction:Direction)=>void
  onRemove:()=>void
}) {
  const words = boardWords(locale)
  const [title,setTitle] = useState(section.title)
  const [note,setNote] = useState(section.note)
  const [lastServer,setLastServer] = useState({title:section.title,note:section.note})
  const [state,setState] = useState<'idle'|'saving'|'saved'|'error'>('idle')
  useEffect(()=>{
    if (section.title!==lastServer.title || section.note!==lastServer.note) {
      setTitle(section.title);setNote(section.note);setLastServer({title:section.title,note:section.note});setState('idle')
    }
  },[section.title,section.note,lastServer])
  const dirty = title.trim()!==lastServer.title || note.trim()!==lastServer.note
  useReportDraft('section-'+section.id, dirty, report)
  async function save() {
    const nextTitle = title.trim(), nextNote = note.trim()
    if (busy||!nextTitle||!dirty) return
    setState('saving')
    const ok = await onSave(nextTitle,nextNote)
    if (ok) { setTitle(nextTitle);setNote(nextNote);setLastServer({title:nextTitle,note:nextNote}) }
    setState(ok?'saved':'error')
  }
  useRegisterRetry('section-save:'+section.id, dirty && !!title.trim(), ()=>void save(), registerRetry)
  return <div className="pb-section-row">
    <div className="pb-section-fields">
      <input className="sn-field pb-input pb-input-quiet" value={title} maxLength={40} disabled={busy} required aria-label={words.sectionTitle}
        placeholder={words.sectionTitle} onChange={e=>{setTitle(e.target.value);setState('idle')}} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void save()}}}/>
      <input className="sn-field pb-input pb-input-quiet" value={note} maxLength={240} disabled={busy} aria-label={words.sectionNote}
        placeholder={words.sectionNote} onChange={e=>{setNote(e.target.value);setState('idle')}} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void save()}}}/>
    </div>
    <div className="pb-row-actions sn-actions">
      {dirty||state==='error'?<GlassButton size="sm" disabled={busy||!title.trim()} onClick={()=>void save()}>{state==='saving'?words.noteSaving:words.sectionsApply}</GlassButton>:state==='saved'?<span className="pb-saved-mark">{words.saved}</span>:null}
      <OrderActions index={index} total={total} locale={locale} busy={busy} onMove={onMove} onRemove={onRemove} label={section.title}/>
    </div>
  </div>
}

const SectionList = memo(function SectionList({board,locale,busy,report,registerRetry,runAction,onRemove}:{
  board:Board;locale:Locale;busy:boolean;report:ReportDraft;registerRetry:RegisterRetry;runAction:BoardAction;onRemove:(section:BoardSection)=>void
}) {
  const {id,revision,sections} = board
  function moveSection(index:number,direction:Direction) {
    const order = sections.map(section=>section.id)
    const target = direction==='top'?0:direction==='bottom'?order.length-1:direction==='up'?Math.max(0,index-1):Math.min(order.length-1,index+1)
    if (target===index) return
    const [moved] = order.splice(index,1)
    order.splice(target,0,moved)
    void runAction('section-order',{action:'sectionOrder',board:id,revision,order})
  }
  return <div className="pb-sections-list">{sections.map((section,index)=>
    <SectionEditor key={section.id} section={section} index={index} total={sections.length} locale={locale} busy={busy} report={report} registerRetry={registerRetry}
      onSave={(title,note)=>runAction('section-'+section.id,{action:'sectionSave',board:id,section:section.id,revision,title,note})}
      onMove={direction=>moveSection(index,direction)} onRemove={()=>onRemove(section)}/>)}
  </div>
})

function NewSection({board,locale,busy,limits,report,runAction}:{
  board:Board;locale:Locale;busy:boolean;limits:BoardList['limits'];report:ReportDraft;runAction:BoardAction
}) {
  const words = boardWords(locale)
  const [title,setTitle] = useState('')
  const [note,setNote] = useState('')
  useReportDraft('new-section', !!(title.trim()||note.trim()), report)
  const disabled = busy||board.sections.length>=limits.sections
  async function submit(event:FormEvent) {
    event.preventDefault()
    if (disabled||!title.trim()) return
    const ok = await runAction('section-add',{action:'sectionAdd',board:board.id,revision:board.revision,
      title:title.trim(),note:note.trim()})
    if (ok) { setTitle('');setNote('') }
  }
  return <form className="pb-new-section" onSubmit={e=>void submit(e)}>
    <PortalInput className="pb-input" value={title} maxLength={limits.sectionTitle} disabled={disabled}
      aria-label={words.sectionTitle} placeholder={words.sectionTitle} onValueChange={setTitle}/>
    <PortalInput className="pb-input" value={note} maxLength={limits.sectionNote} disabled={disabled}
      aria-label={words.sectionNote} placeholder={words.sectionNote} onValueChange={setNote}/>
    <GlassButton size="sm" type="submit" disabled={disabled||!title.trim()} icon={<Icon name="new"/>} iconPosition="start">{words.addSection}</GlassButton>
  </form>
}

function ItemNote({item,locale,limit,busy,report,registerRetry,onSaveNote}:{
  item:BoardItem;locale:Locale;limit:number;busy:boolean;report:ReportDraft;registerRetry:RegisterRetry;onSaveNote:(note:string)=>Promise<boolean>
}) {
  const words = boardWords(locale)
  const [note,setNote] = useState(item.note)
  const [lastServer,setLastServer] = useState(item.note)
  const [state,setState] = useState<'idle'|'saving'|'saved'|'error'>('idle')
  useEffect(()=>{
    if (item.note!==lastServer) { setNote(item.note);setLastServer(item.note);setState('idle') }
  },[item.note,lastServer])
  const dirty = note.trim()!==lastServer
  useReportDraft('note-'+item.id, dirty, report)
  async function save() {
    const nextNote = note.trim()
    if (busy||!dirty) return
    setState('saving')
    const ok = await onSaveNote(nextNote)
    if (ok) { setNote(nextNote);setLastServer(nextNote);setState('saved') } else setState('error')
  }
  useRegisterRetry('item-note:'+item.id, dirty, ()=>void save(), registerRetry)
  return <div className="pb-note-field" data-dirty={dirty||undefined}>
    <label htmlFor={'pb-note-'+item.id}><Icon name="edit" size={14}/><span className="sr-only">{words.itemNote}</span></label>
    <textarea id={'pb-note-'+item.id} className="pb-textarea" rows={1} value={note} maxLength={limit}
      placeholder={words.itemNotePlaceholder} disabled={busy}
      onChange={e=>{setNote(e.target.value);setState('idle')}}
      onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void save()}}}/>
    <div className="pb-note-foot">
      <span>{note.length}/{limit}</span>
      <span aria-live="polite" data-error={state==='error'||undefined}>{state==='saved'?words.noteSaved:state==='error'?words.saveError:''}</span>
      <GlassButtonGroupItem className="pb-note-save" disabled={busy||!dirty} onClick={()=>void save()}>{state==='saving'?words.noteSaving:words.saveNote}</GlassButtonGroupItem>
    </div>
  </div>
}

const ItemEditor = memo(function ItemEditor({
  item, index, board, locale, noteLimit, busy, selected, report, registerRetry, onSelect, onCoverSaved, runAction,
}:{
  item:BoardItem;index:number;board:Board;locale:Locale;noteLimit:number;busy:boolean;selected:boolean
  report:ReportDraft;registerRetry:RegisterRetry
  onSelect:(id:string,checked:boolean)=>void;onCoverSaved:(result:Board)=>void;runAction:BoardAction
}) {
  const words = boardWords(locale)
  const {sections,coverRef,revision} = board
  const total = board.items.length
  const ref = {board:board.id,item:item.id,revision}
  const warning = warningFor(words,item.status)
  const title = item.resource?.title||words.resourceUnavailable
  return <article className="pb-item" data-index={index} data-status={item.status} data-selected={selected||undefined}>
    <div className="pb-item-lead">
      <span className="pb-grip" draggable={!busy&&total>1} aria-hidden title={total>1?words.drag:undefined}>
        <span className="pb-item-index">{String(index+1).padStart(2,'0')}</span>
        <svg width="16" height="20" viewBox="0 0 16 20" fill="currentColor">
          <circle cx="5" cy="4" r="1.4"/><circle cx="11" cy="4" r="1.4"/>
          <circle cx="5" cy="10" r="1.4"/><circle cx="11" cy="10" r="1.4"/>
          <circle cx="5" cy="16" r="1.4"/><circle cx="11" cy="16" r="1.4"/>
        </svg>
      </span>
      <label className="pb-check" title={words.selectItem}>
        <input type="checkbox" checked={selected} disabled={busy} aria-label={words.selectItem+' '+title} onChange={e=>onSelect(item.id,e.target.checked)}/>
        <span aria-hidden><Icon name="check" size={13}/></span>
      </label>
    </div>
    <BoardPreview item={item.resource} locale={locale}/>
    <div className="pb-item-title">
      <div>
        {item.resource ? <a href={localizedPath(item.resource.path||'/',locale)}>{title}<Icon name="out" size={13}/></a>
          : <b>{words.resourceUnavailable}</b>}
        <StatusPill status={item.status} locale={locale}/>
      </div>
      {item.resource&&<p>{[item.resource.author,item.resource.category,item.resource.license].filter(Boolean).join(' · ')}</p>}
    </div>
    <div className="pb-item-controls">
      {sections.length>0&&<div className="pb-inline-field">
        <SwanSelect className="pb-select" value={item.sectionId||'__none'} aria-label={words.sectionLabel} disabled={busy}
          onValueChange={value=>void runAction('section-'+item.id,{...ref,action:'itemSave',sectionId:value==='__none'?'':value})}>
          <option value="__none">{words.noSection}</option>
          {sections.map(section=><option key={section.id} value={section.id}>{section.title}</option>)}
        </SwanSelect>
      </div>}
      <div className="pb-item-cover-actions">
        <OrderActions index={index} total={total} locale={locale} busy={busy} label={title}
          onMove={direction=>void runAction('move-'+item.id,{...ref,action:'itemMove',direction})}
          onRemove={()=>void runAction('remove-'+item.id,{...ref,action:'itemRemove'})}>
          {coverRef===item.id?<span className="pb-cover-mark" title={words.coverSet}>
            <Icon name="albums" size={17}/><span className="sr-only">{words.coverSet}</span>
          </span>:<GlassButtonGroupItem aria-label={words.chooseCover} title={words.chooseCover} disabled={!item.resource}
            onClick={()=>void runAction('cover-'+item.id,{action:'save',id:board.id,revision,cover:item.id},words.saved,onCoverSaved)}>
            <Icon name="albums" size={17}/>
          </GlassButtonGroupItem>}
        </OrderActions>
      </div>
    </div>
    {warning&&<p className="pb-item-warning">{warning}</p>}
    <ItemNote item={item} locale={locale} busy={busy} limit={noteLimit} report={report} registerRetry={registerRetry}
      onSaveNote={note=>runAction('note-'+item.id,{...ref,action:'itemSave',note},words.noteSaved)}/>
  </article>
})

export function BoardEditor({
  id, locale, account, limits, onBack, onOpenCopy,
}:{id:string;locale:Locale;account:string;limits:BoardList['limits'];onBack:()=>void;onOpenCopy:(id:string)=>void}) {
  const words = boardWords(locale)
  const [detail,setDetail] = useState<Board|null>(null)
  const [loadVersion,setLoadVersion] = useState(0)
  const [meta,setMeta] = useState<Meta>({title:'',description:'',theme:'lagoon',coverRef:''})
  const [loading,setLoading] = useState(true)
  const [loadError,setLoadError] = useState<unknown>()
  const [busy,setBusy] = useState('')
  const busyRef = useRef(false)
  const [notice,setNotice] = useState<Notice|null>(null)
  const [selection,setSelection] = useState<Set<string>>(new Set())
  const [catalogOpen,setCatalogOpen] = useState(false)
  const [confirm,setConfirm] = useState<Confirm|null>(null)
  const shareArea = useRef<HTMLElement>(null)
  const settingsArea = useRef<HTMLElement>(null)
  const metaForm = useRef<HTMLFormElement>(null)
  const [copiedUrl,setCopiedUrl] = useState('')
  const drafts = useRef(new Set<string>())
  const [,setDraftVersion] = useState(0)
  const reportDraft = useCallback<ReportDraft>((key,dirty)=>{
    const had = drafts.current.has(key)
    if (had===dirty) return
    if (dirty) drafts.current.add(key); else drafts.current.delete(key)
    setDraftVersion(value=>value+1)
  },[])
  const retryTargets = useRef(new Map<string,RetryTarget>())
  const registerRetry = useCallback<RegisterRetry>((key,target)=>{
    const prev = retryTargets.current.get(key)
    if (!target) {
      if (!prev) return
      retryTargets.current.delete(key)
      setNotice(current=>current?.retryKey===key?null:current)
      setDraftVersion(value=>value+1)
      return
    }
    retryTargets.current.set(key,target)
    if (!prev || prev.canRetry!==target.canRetry) setDraftVersion(value=>value+1)
  },[])
  const [leave,setLeave] = useState<Leave|null>(null)
  const leaveAction = useRef<(kind:Leave)=>void>(()=>{})
  const leaveFocus = useRef<HTMLElement|null>(null)
  const leaveScroll = useRef({x:0,y:0})
  const restoreLeave = useRef<{focus:HTMLElement|null;x:number;y:number}|null>(null)
  const confirmSection = useCallback((section:BoardSection)=>setConfirm({kind:'section',section}),[])
  const loadExport = useCallback(()=>api<BoardExport>('/api/boards',{action:'export',id,locale,origin:location.origin},account),[id,locale,account])

  // Translate errors at render time so a language switch keeps the draft and its item editors mounted.
  const loadBoard = useCallback(async()=>{
    setLoading(true);setLoadError(undefined);setNotice(null)
    try {
      const next = await api<Board>('/api/boards?board='+encodeURIComponent(id),undefined,account)
      setDetail(next);setLoadVersion(value=>value+1);setMeta(metaOf(next));setSelection(new Set())
    } catch (caught) {
      setLoadError(caught)
    } finally { setLoading(false) }
  },[id,account])
  useEffect(()=>{void loadBoard()},[loadBoard])

  const selectItem = useCallback((id:string,checked:boolean)=>setSelection(previous=>{
    const next = new Set(previous)
    if (checked) next.add(id); else next.delete(id)
    return next
  }),[])
  const coverSaved = useCallback((result:Board)=>setMeta(current=>({...current,coverRef:result.coverRef})),[])
  const applyResult = useCallback((result:Board)=>{
    setDetail(result)
    setMeta(current=>current.coverRef && current.coverRef!==result.coverRef &&
      !result.items.some(item=>item.id===current.coverRef) ? {...current,coverRef:result.coverRef} : current)
    setSelection(previous=>{
      const present = new Set(result.items.map(item=>item.id))
      return new Set([...previous].filter(value=>present.has(value)))
    })
  },[])

  const runAction = useCallback<BoardAction>(async function run(label, body, success=words.saved, after) {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(label);setNotice(null)
    try {
      const result = await api<Board>('/api/boards',body,account)
      applyResult(result)
      after?.(result)
      setNotice({tone:'ok',text:success})
      return true
    } catch (caught) {
      const conflict = caught instanceof ApiIssue && caught.status===409
      // Settings and notes may have changed since the failure. Resubmit live drafts on retry.
      const retryKey = conflict ? '' : liveRetryKey(body)
      const retry = conflict ? ()=>leaveAction.current('reload')
        : label==='meta' ? 'meta' : ()=>{void run(label,body,success,after)}
      setNotice({tone:'error',text:noticeMessage(locale,caught,words.saveError),
        ...(retryKey ? {retryKey} : {retry})})
      return false
    } finally {
      busyRef.current=false;setBusy('')
    }
  },[account,locale,words,loadBoard,applyResult])

  async function deleteBoard() {
    if (!detail||busyRef.current) return
    setConfirm(null);busyRef.current=true;setBusy('delete');setNotice(null)
    try {
      await api('/api/boards',{action:'delete',id:detail.id,revision:detail.revision},account)
      onBack()
    } catch (caught) {
      setNotice({tone:'error',text:noticeMessage(locale,caught,words.saveError),retry:()=>setConfirm({kind:'board'})})
    } finally { busyRef.current=false;setBusy('') }
  }

  async function duplicateBoard() {
    if (!detail||busyRef.current) return
    busyRef.current=true;setBusy('duplicate');setNotice(null)
    try {
      const copy = await api<Board>('/api/boards',{action:'duplicate',id:detail.id},account)
      onOpenCopy(copy.id)
    } catch (caught) {
      setNotice({tone:'error',text:noticeMessage(locale,caught,words.saveError),retry:()=>leaveAction.current('duplicate')})
    } finally { busyRef.current=false;setBusy('') }
  }

  const unsaved = (!!detail && metaChanged(meta,detail)) || drafts.current.size>0

  // The modal dialog locks body scrolling, which can clamp the page to the top.
  // Keep the draft where the user left it when they return to editing.
  useEffect(()=>{
    if (leave===null||unsaved) return
    restoreLeave.current={focus:leaveFocus.current,...leaveScroll.current}
    leaveFocus.current=null
    setLeave(null)
  },[leave,unsaved])
  useEffect(()=>{
    if (leave!==null||!restoreLeave.current) return
    const saved=restoreLeave.current
    restoreLeave.current=null
    if (saved.focus?.isConnected) saved.focus.focus({preventScroll:true})
    if (saved.y||saved.x) window.scrollTo(saved.x,saved.y)
  },[leave])

  if (loading) return <div className="pb-root"><div className="pb-state" role="status"><span className="pb-spinner" aria-hidden/><p>{words.loading}</p></div></div>
  if (loadError||!detail) return <div className="pb-root"><div className="pb-state" role="alert"><p>{noticeMessage(locale,loadError,words.loadError)}</p><GlassButton size="sm" onClick={()=>void loadBoard()}>{words.retry}</GlassButton></div></div>

  const current = detail
  const dirty = metaChanged(meta,detail)
  const shareUrl = (()=>{
    if (detail.visibility!=='public'||!detail.sharePath) return ''
    try {
      const url = new URL(detail.sharePath,location.origin)
      url.searchParams.set('lang',locale)
      return url.href
    } catch { return '' }
  })()
  const shareCopied = !!shareUrl && copiedUrl===shareUrl

  function openLeave(kind:Leave) {
    if (busyRef.current&&kind!=='back') return
    if (!unsaved) {
      if (kind==='back') onBack()
      else if (kind==='duplicate') void duplicateBoard()
      else void loadBoard()
      return
    }
    const active = document.activeElement
    leaveFocus.current = active instanceof HTMLElement ? active : null
    leaveScroll.current = {x:window.scrollX,y:window.scrollY}
    setLeave(kind)
  }
  leaveAction.current = openLeave
  function cancelLeave() {
    restoreLeave.current={focus:leaveFocus.current,...leaveScroll.current}
    leaveFocus.current = null
    setLeave(null)
  }
  function confirmLeave() {
    const kind = leave
    leaveFocus.current = null
    restoreLeave.current = null
    setLeave(null)
    if (kind==='back') onBack()
    else if (kind==='duplicate') void duplicateBoard()
    else void loadBoard()
  }

  async function saveMeta(event:FormEvent) {
    event.preventDefault()
    if (!dirty) return
    if (!detail||!meta.title.trim()) { setNotice({tone:'error',text:words.saveError});return }
    await runAction('meta',{action:'save',id:detail.id,revision:detail.revision,title:meta.title.trim(),
      description:meta.description.trim(),theme:meta.theme,cover:meta.coverRef||'auto'},words.saved,result=>setMeta(metaOf(result)))
  }
  async function copyShare() {
    if (!shareUrl) return
    const ok = await copyText(shareUrl)
    if (ok) { setCopiedUrl(shareUrl);setNotice({tone:'ok',text:words.copied}) }
    else setNotice({tone:'error',text:words.copyFailed,retry:()=>void copyShare()})
  }
  async function toggleShare() {
    if (!detail) return
    const revoke = detail.visibility==='public'
    setCopiedUrl('')
    await runAction(revoke?'unshare':'share',{action:revoke?'unshare':'share',id:detail.id,revision:detail.revision},
      revoke?words.privateTag:words.shareReady)
  }
  async function addFromCatalog(resource:string) {
    return runAction('add-'+resource,{action:'itemAdd',board:current.id,resource,revision:current.revision},words.added)
  }
  async function removeItems() {
    const values = [...selection]
    setConfirm(null)
    if (!values.length) return
    await runAction('batch-remove',{action:'itemsRemove',board:current.id,items:values,revision:current.revision},words.saved,()=>setSelection(new Set()))
  }
  async function removeSection(section:BoardSection) {
    setConfirm(null)
    await runAction('section-remove',{action:'sectionRemove',board:current.id,section:section.id,revision:current.revision},words.saved)
  }

  const shared = detail.visibility==='public'
  const counts = detail.counts
  const liveRetry = notice?.retryKey ? retryTargets.current.get(notice.retryKey) : undefined
  const hasRetry = notice?.retryKey ? !!liveRetry : !!notice?.retry
  const retryDisabled = !!busy || (notice?.retryKey ? !liveRetry?.canRetry : notice?.retry==='meta' && !dirty)
  return <div className="pb-root pb-editor">
    <div className="pb-editor-top">
      <GlassButton size="sm" className="pb-back" icon={<Icon name="back"/>} iconPosition="start" onClick={()=>openLeave('back')}>{words.back}</GlassButton>
      <div className="pb-editor-status" aria-live="polite">
        {busy?<span className="pb-saving"><span className="pb-spinner" aria-hidden/>{words.saving}</span>:notice?.tone==='ok'?<span className="pb-saved-mark"><Icon name="check" size={14}/>{notice.text}</span>:null}
      </div>
    </div>
    <header className="pb-editor-hero">
      <div className="pb-editor-cover"><BoardCoverArt theme={meta.theme} cover={detail.cover} locale={locale}/></div>
      <div className="pb-editor-title">
        <h2>{detail.title}</h2>
        <div className="pb-board-meta">
          <BoardVisibility locale={locale} shared={shared}/>
          <span>{boardCount(locale,'itemsCount',counts.items)}</span>
          <span>{boardCount(locale,'sectionsCount',detail.sections.length)}</span>
        </div>
      </div>
      <GlassButtonGroup className="pb-board-actions bg-surface text-foreground" aria-label={words.actions}>
        <GlassButtonGroupItem className="pb-jump" title={words.shareTitle} aria-label={words.shareTitle} onClick={()=>shareArea.current?.focus()}>
          <Icon name="pin" size={16}/><span className="pb-share-label">{words.shareTitle}</span>
        </GlassButtonGroupItem>
        <GlassButtonGroupItem className="pb-jump pb-icon"
          title={words.metadata} aria-label={words.metadata} onClick={()=>settingsArea.current?.focus()}>
          <Icon name="edit" size={16}/>
        </GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem className="pb-duplicate" aria-label={words.duplicate} title={words.duplicate} disabled={!!busy} onClick={()=>openLeave('duplicate')}>
          <Icon name="works" size={15}/><span className="pb-duplicate-label">{busy==='duplicate'?words.saving:words.duplicate}</span>
        </GlassButtonGroupItem>
        <GlassButtonGroupItem className="pb-icon pb-remove-link" disabled={!!busy}
          aria-label={words.deleteBoard} title={words.deleteBoard} onClick={()=>setConfirm({kind:'board'})}><Icon name="remove" size={17}/></GlassButtonGroupItem>
      </GlassButtonGroup>
    </header>
    {notice?.tone==='error'&&<div className="pb-inline-error" role="alert">
      <span>{notice.text}</span>
      {hasRetry&&<GlassButton size="sm" disabled={retryDisabled}
        onClick={notice.retryKey ? ()=>{const target=retryTargets.current.get(notice.retryKey!);if(target?.canRetry)target.run()}
          : notice.retry==='meta' ? ()=>metaForm.current?.requestSubmit() : notice.retry}>{words.retry}</GlassButton>}
    </div>}
    <div className="pb-editor-grid" key={loadVersion}>
      <div className="pb-editor-main">
        <section className="pb-items-panel sn-panel">
          <div className="pb-panel-head">
            <div><h3>{words.items}</h3><p>{words.itemsHint}</p></div>
            {detail.items.length>0?<GlassButtonGroup size="sm" className="pb-resource-actions bg-foreground text-background" aria-label={words.items} disabled={!!busy}>
              <GlassButtonGroupItem
                onClick={()=>setSelection(selection.size?new Set():new Set(detail.items.map(item=>item.id)))}>
                {selection.size?words.clearSelection:words.selectAll}
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator/>
              <GlassButtonGroupItem disabled={detail.items.length>=limits.items}
                onClick={()=>setCatalogOpen(true)}><Icon name="new" size={16}/>{words.addResource}</GlassButtonGroupItem>
            </GlassButtonGroup>:<GlassButton size="sm" material="tinted" className="uc-primary" icon={<Icon name="new"/>} iconPosition="start"
              disabled={!!busy||detail.items.length>=limits.items} onClick={()=>setCatalogOpen(true)}>{words.addResource}</GlassButton>}
          </div>
          {detail.items.length>0?<>
            {selection.size>0&&<div className="pb-batch-bar sn-actions">
              <span>{selection.size} {words.selectedCount}</span>
              <GlassButtonGroup size="sm" className="pb-resource-actions bg-surface text-foreground" aria-label={words.selectedCount} disabled={!!busy}>
                <GlassButtonGroupItem disabled={selection.size===detail.items.length}
                  onClick={()=>setSelection(new Set(detail.items.map(item=>item.id)))}>{words.selectAll}</GlassButtonGroupItem>
                <GlassButtonGroupSeparator/>
                <GlassButtonGroupItem className="pb-remove-link" onClick={()=>setConfirm({kind:'items'})}>
                  <Icon name="remove" size={14}/>{words.removeSelected}
                </GlassButtonGroupItem>
              </GlassButtonGroup>
            </div>}
            <ItemList onSort={(from,to)=>{
              const items=detail.items.map(item=>item.id)
              const [moved]=items.splice(from,1)
              items.splice(to,0,moved)
              void runAction('arrange',{action:'arrange',board:detail.id,items,revision:detail.revision})
            }}>
              {detail.items.map((item,index)=>
              <ItemEditor key={item.id} item={item} index={index} board={detail} locale={locale} noteLimit={limits.itemNote}
                busy={!!busy} selected={selection.has(item.id)} report={reportDraft} registerRetry={registerRetry} onSelect={selectItem} onCoverSaved={coverSaved} runAction={runAction}/>)}
            </ItemList>
            <p className="pb-limit-copy">
              <span>{counts.items}/{limits.items} {words.itemsCount}</span>
              <span>{words.statusReady} {counts.ready}</span>
              {counts.locked>0&&<span>{words.statusLocked} {counts.locked}</span>}
              {counts.reference>0&&<span>{words.statusReference} {counts.reference}</span>}
              {counts.permission>0&&<span>{words.statusPermission} {counts.permission}</span>}
              {counts.unavailable>0&&<span>{words.statusUnavailable} {counts.unavailable}</span>}
            </p>
          </>:<div className="pb-items-empty"><Icon name="works" size={27}/><p>{words.noItems}</p></div>}
        </section>

        <section className="pb-sections-panel">
          <div className="pb-panel-head"><h3>{words.sections}</h3><span>{detail.sections.length}/{limits.sections}</span></div>
          {detail.sections.length>0&&<SectionList board={detail} locale={locale} busy={!!busy} report={reportDraft} registerRetry={registerRetry} runAction={runAction} onRemove={confirmSection}/>}
          <NewSection board={detail} locale={locale} busy={!!busy} limits={limits} report={reportDraft} runAction={runAction}/>
        </section>

        <section className="pb-editor-export sn-rail">
          <ExportPanel locale={locale} title={detail.title} disabled={!!busy||counts.ready===0} load={loadExport}/>
          {counts.ready===0&&<p className="pb-muted-copy">{words.exportEmpty}</p>}
        </section>
      </div>

      <aside className="pb-editor-aside">
        <section className="pb-share-card" ref={shareArea} tabIndex={-1}>
          <h3>{words.shareTitle}</h3>
          <p>{words.shareHint}</p>
          {shareUrl?<div className="pb-share-link">
            <PortalInput className="pb-input" inputClassName="pb-link-input" readOnly value={shareUrl} aria-label={words.shareTitle}
              onFocus={e=>e.currentTarget.select()}/>
            <GlassButtonGroup size="sm" aria-label={words.shareTitle} className="pb-share-actions bg-surface text-foreground">
              <GlassButtonGroupItem className="pb-icon" title={shareCopied?words.copied:words.copyLink}
                aria-label={shareCopied?words.copied:words.copyLink} onClick={()=>void copyShare()}>
                <Icon name={shareCopied?'check':'pin'} size={16}/>
              </GlassButtonGroupItem>
              <GlassButtonGroupItem asChild className="pb-icon">
                <a aria-label={words.publicBadge} title={words.publicBadge} href={shareUrl} target="_blank" rel="noopener"><Icon name="out" size={15}/></a>
              </GlassButtonGroupItem>
              <GlassButtonGroupSeparator/>
              <GlassButtonGroupItem disabled={!!busy} onClick={()=>void toggleShare()}>{words.revoke}</GlassButtonGroupItem>
            </GlassButtonGroup>
          </div>:<GlassButton size="sm" disabled={!!busy} onClick={()=>void toggleShare()} icon={!shared&&<Icon name="pin"/>} iconPosition="start">
            {shared?words.revoke:words.publish}
          </GlassButton>}
        </section>
        <section className="pb-settings sn-rail" ref={settingsArea} tabIndex={-1}>
          <h3>{words.metadata}</h3>
          <form className="pb-meta-form" ref={metaForm} onSubmit={e=>void saveMeta(e)}>
            <label><span>{words.titleLabel}</span><PortalInput className="pb-input" value={meta.title} required maxLength={limits.title}
              disabled={!!busy} placeholder={words.titlePlaceholder} onValueChange={title=>setMeta(value=>({...value,title}))}/></label>
            <label><span>{words.descriptionLabel}</span><textarea className="sn-field pb-textarea" value={meta.description} rows={2} maxLength={limits.description}
              disabled={!!busy} placeholder={words.descriptionPlaceholder} onChange={e=>setMeta(value=>({...value,description:e.target.value}))}/></label>
            <div className="pb-cover-field">
              <span>{words.coverLabel}</span>
              <SwanSelect className="pb-select" aria-label={words.coverLabel} value={meta.coverRef||'auto'} disabled={!!busy}
                onValueChange={value=>setMeta(current=>({...current,coverRef:value==='auto'?'':value}))}>
                <option value="auto">{words.coverAuto}</option>
                {detail.items.filter(item=>item.resource).map(item=><option key={item.id} value={item.id}>{item.resource!.title}</option>)}
              </SwanSelect>
            </div>
            <ThemePicker value={meta.theme} locale={locale} disabled={!!busy} onChange={theme=>setMeta(value=>({...value,theme}))}/>
            <footer className="pb-form-foot sn-actions">
              <GlassButton size="sm" type="submit" disabled={!!busy||!dirty}>{busy==='meta'?words.saving:words.saveMeta}</GlassButton>
              {dirty&&<span>{words.unsaved}</span>}
            </footer>
          </form>
        </section>
      </aside>
    </div>
    {catalogOpen&&<CatalogDialog detail={detail} locale={locale} account={account} busy={busy} maxItems={limits.items}
      onAdd={addFromCatalog} onClose={()=>setCatalogOpen(false)}/>}
    {leave&&<ConfirmDialog
      title={leave==='reload'?words.reloadTitle:words.leaveTitle}
      text={leave==='reload'?words.reloadText:words.leaveText}
      confirm={leave==='reload'?words.reloadConfirm:words.discardChanges}
      cancel={words.keepEditing}
      onClose={cancelLeave}
      onConfirm={confirmLeave}/>}
    {confirm&&<ConfirmDialog
      title={confirm.kind==='board'?words.deleteTitle:confirm.kind==='items'?words.removeItemsTitle:words.removeSectionTitle}
      text={confirm.kind==='board'?words.deleteText:confirm.kind==='items'?words.removeItemsText:words.removeSectionText}
      confirm={confirm.kind==='board'?words.confirmDelete:confirm.kind==='items'?words.confirmRemove:words.confirmRemoveSection}
      cancel={words.cancel} busy={!!busy}
      onClose={()=>setConfirm(null)}
      onConfirm={()=>{if(confirm.kind==='board')void deleteBoard();else if(confirm.kind==='items')void removeItems();else void removeSection(confirm.section)}}/>}
  </div>
}
