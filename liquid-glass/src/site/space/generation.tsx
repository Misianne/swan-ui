import { useEffect, useRef, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { SwanSelect } from '@/site/controls/choice'
import { localizedPath, type Locale } from '../i18n'
import { api, ApiIssue, useData } from './model'
import { Icon } from './controls'
import { words } from './words'
import { generationWords } from './generation-words'
import './generation.css'

type Saved = {id:string;version:number;updated:number;picture:boolean;price?:number}
type Props = {
  locale:Locale; account:string; disabled:boolean; id?:string; version?:number
  beginApply:()=>boolean; endApply:()=>void; onSaved:(saved:Saved,code:string)=>void
}
type Source = {id:string;title:string;author:string;path:string;license:string;edition:number}
type Usage = {used:number;quota:number}
type Progress = 'queued'|'generating'|'compiling'
type Failure = 'quota'|'denied'|'changed'|'timeout'|'compile'|'project'|'busy'|'unavailable'
type Phase = Progress|'ready'|'cancelled'|'expired'|'rejected'|'failed'
type Task = {phase:Phase;task:string;usage:Usage;reason?:Failure;issue?:{file:string;line:number}} & (
  {phase:'ready';proof:string;expires:number;deps:string[];source:Source;patch:{path:string;added:string}} |
  {phase:Exclude<Phase,'ready'>})
const endpoint = '/api/generation'
const statusUrl = (id:string) => endpoint + '?task=' + encodeURIComponent(id)
const active = (phase:Phase):phase is Progress => ['queued','generating','compiling'].includes(phase)
const failure = (error:unknown):Failure|'expired' => {
  const status = error instanceof ApiIssue ? error.status : 0
  return status===429?'quota':status===403?'denied':status===409?'changed':status===410?'expired':'unavailable'
}

async function follow(task:string, signal:AbortSignal, advance:(phase:Progress)=>void) {
  const url = statusUrl(task)
  // A proxy may split or merge NDJSON records. Only complete records update
  // the UI. The final, separately authorized detail supplies the review proof.
  try {
    const response = await fetch(url+'&events=1', {signal,cache:'no-store'})
    if (response.ok && response.body) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let pending = ''
      while (!signal.aborted) {
        const {done,value} = await reader.read()
        if (done) break
        pending += decoder.decode(value, {stream:true})
        const lines = pending.split('\n')
        pending = lines.pop() || ''
        for (const line of lines) {
          const event = JSON.parse(line)
          if (event.task===task && active(event.phase)) advance(event.phase)
        }
      }
    }
  } catch {signal.throwIfAborted()}
  // Recover the same job if streaming was interrupted. Never enqueue a second
  // request or increment mock usage on a reconnect.
  for (let attempt=0; attempt<32; attempt++) {
    const state = await api<Task>(url, undefined, undefined, signal)
    if (!active(state.phase)) return state
    advance(state.phase)
    await new Promise(resolve => window.setTimeout(resolve, 500))
  }
  throw Error()
}

function Suggestion({locale,account,id,version,disabled,beginApply,endApply,onSaved}:Props) {
  const g = generationWords(locale), t = words(locale)
  const {data,failed,retry} = useData<{sources:Source[];usage:Usage}>(endpoint+'?sources=1&locale='+locale, account)
  const [source, select] = useState('')
  const [goal, change] = useState('focus')
  const [task, update] = useState<Task>()
  const [busy, wait] = useState(false)
  const [error, report] = useState<Failure|'expired'>()
  const request = useRef<AbortController | null>(null)
  const retryKey = useRef('')
  const running = useRef('')
  const ready = task?.phase==='ready' ? task : undefined
  const progress = task && active(task.phase) ? task.phase : undefined
  const reference = ready?.source || data?.sources.find(row=>row.id===source)
  const usage = task?.usage || data?.usage
  const exhausted = usage && usage.used>=usage.quota
  const locked = disabled || busy || !!progress || !!ready

  useEffect(()=>()=> {
    request.current?.abort()
    if (running.current) void api(endpoint,{action:'cancel',task:running.current},account).catch(()=>{})
  }, [account])
  useEffect(()=>{
    if (!ready) return
    const timer = window.setTimeout(()=>update({...ready,phase:'expired'}), Math.max(0,ready.expires-Date.now()))
    return ()=>window.clearTimeout(timer)
  }, [ready])
  function reset() {
    retryKey.current=''
    update(undefined)
    report(undefined)
    retry()
  }
  function handleFailure(error:unknown) {
    const reason = failure(error)
    report(reason)
    if (reason!=='unavailable') {
      retryKey.current=''
      update(undefined)
      select('')
      retry()
    }
  }
  async function start() {
    if (!reference || !id || !version || locked || exhausted) return
    const ctrl = new AbortController()
    request.current = ctrl
    report(undefined)
    wait(true)
    try {
      retryKey.current ||= crypto.randomUUID()
      const first = await api<Task>(endpoint,{action:'start',id,version,key:retryKey.current,
        source:reference.id,edition:reference.edition,goal,locale},account,ctrl.signal)
      if (ctrl.signal.aborted) return
      update(first)
      wait(false)
      if (active(first.phase)) {
        running.current = first.task
        const end = await follow(first.task,ctrl.signal,phase=>{
          if (!ctrl.signal.aborted) update({...first,phase})
        })
        if (ctrl.signal.aborted) return
        running.current=''
        update(end)
      }
      retryKey.current=''
    } catch (err) {
      if (!ctrl.signal.aborted) {wait(false); handleFailure(err)}
    }
  }
  async function decide(action:'cancel'|'reject'|'confirm') {
    if (!task || busy) return
    if (action==='confirm' && (!ready || disabled || !beginApply())) return
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    wait(true)
    report(undefined)
    try {
      const body = {action,task:task.task}
      if (action==='confirm') {
        const result = await api<{saved:Saved;code:string}>(endpoint,{...body,proof:ready?.proof},account,ctrl.signal)
        if (!ctrl.signal.aborted) onSaved(result.saved,result.code)
      } else {
        const state = await api<Task>(endpoint,body,account,ctrl.signal)
        if (!ctrl.signal.aborted) update(state)
      }
      retryKey.current=''
      running.current=''
    } catch (err) {
      if (!ctrl.signal.aborted) handleFailure(err)
    } finally {
      if (!ctrl.signal.aborted) wait(false)
      if (action==='confirm') endApply()
    }
  }
  if (failed) return <p role="alert">{g.unavailable} <button type="button" onClick={retry}>{t.retry}</button></p>
  if (!data) return <small role="status">{t.loading}</small>
  const message = error || (task?.phase==='failed' ? task.reason||'unavailable' : task?.phase)
  return <div className="wg-body">
    <div className="wg-hint">
      <p>{g.hint}</p>
      {usage && <span>{g.used} {usage.used}/{usage.quota}</span>}
    </div>
    <div className="wg-controls">
      <label>{g.source}
        <SwanSelect value={source} aria-label={g.source} disabled={locked} onValueChange={value=>{
          select(value); reset()
        }}>
          <option value="" disabled>{g.choose}</option>
          {data.sources.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}
        </SwanSelect>
      </label>
      <label>{g.goal}
        <SwanSelect value={goal} aria-label={g.goal} disabled={locked} onValueChange={value=>{
          change(value); reset()
        }}>
          <option value="focus">{g.focus}</option>
          <option value="controls">{g.controls}</option>
        </SwanSelect>
      </label>
      {progress
        ? <GlassButton size="sm" material="tinted" className="wg-secondary bg-surface text-foreground" type="button" disabled={busy}
            onClick={()=>decide('cancel')}>{t.cancel}</GlassButton>
        : !ready && <GlassButton type="button" material="tinted" className="uc-primary" disabled={locked||!reference||!!exhausted}
            onClick={()=>{void start()}}>{error==='unavailable'?t.retry:g.start}</GlassButton>}
    </div>
    {reference && <p className="wg-byline">
      <a href={localizedPath(reference.path,locale)} target="_blank" rel="noreferrer">{reference.title}<Icon name="out" size={14}/></a>
      <span>{reference.author} · {reference.license}</span>
    </p>}
    {disabled && !busy && <small>{g.saveFirst}</small>}
    {progress && <progress max={4} value={{queued:1,generating:2,compiling:3}[progress]} aria-label={g[progress]}/>}
    <div role="status" aria-live="polite" className="wg-status" data-error={!!error||task?.phase==='failed'||undefined}>
      {message && <span>{ready && !error && <Icon name="check"/>}{g[message]}</span>}
      {task?.issue && <code>{task.issue.file} · {task.issue.line}</code>}
      {!ready && !progress && exhausted && message!=='quota' && <span>{g.quota}</span>}
    </div>
    {ready && <div className="wg-diff">
      <p>{g.deps} · <code>{ready.deps.join(', ') || g.none}</code></p>
      <div className="wg-file">
        <h3>{g.added} · {ready.patch.path}</h3>
        <pre aria-label={ready.patch.path} tabIndex={0}><code>{ready.patch.added.trimEnd().split('\n').map(line=>'+ '+line).join('\n')}</code></pre>
      </div>
      <div className="wg-review">
        <small>{g.expires} {new Date(ready.expires).toLocaleTimeString(locale)}</small>
        <GlassButton size="sm" type="button" material="tinted" className="wg-secondary bg-surface text-foreground" disabled={busy}
          onClick={()=>decide('reject')}>{g.reject}</GlassButton>
        <GlassButton type="button" material="tinted" className="uc-primary" disabled={disabled||busy}
          onClick={()=>decide('confirm')}>{g.confirm} v{(version||0)+1}</GlassButton>
      </div>
    </div>}
  </div>
}

export default function Generation(props:Props) {
  const {account,locale,id,version} = props
  const {data} = useData<{enabled:boolean}>(endpoint, account)
  const [expanded,expand] = useState(false)
  const [saved,remember] = useState<Saved>()
  if (!data?.enabled) return null
  const g = generationWords(locale)
  return <details className="wg-suggestion swan-disclosure" onToggle={event=>{if (event.currentTarget.open) expand(true)}}>
    <summary><Icon name="works"/>{g.title}<small>{g.mode}</small></summary>
    {saved && saved.id===id && saved.version===version && <p role="status" className="wg-saved">
      <Icon name="check"/>{g.applied} v{version}</p>}
    {expanded && <Suggestion key={account+'-'+id+'-'+version+'-'+locale} {...props} onSaved={(data,code)=>{
      remember(data);props.onSaved(data,code)
    }}/>}
  </details>
}
