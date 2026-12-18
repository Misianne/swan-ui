import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SwanSelect } from '@/site/controls/choice'
import type { Locale } from '../i18n'
import { GlassButton } from '@/components/liquid-glass'
import { api, type Fields } from './model'
import { Dialog } from './preview'
import { labWords } from './lab-words'
import { words } from './words'
import { editorAdapter, type Project } from './lab-project'
import { FileTab } from './lab-view'
import { Icon } from './controls'

type Snapshot={version:number;updated:number;format:Fields['format']}
export type Revision=Snapshot&{code:string}
type Props={
  id:string;account:string;locale:Locale;code:string;format:Fields['format']
  restore:(item:Revision)=>void;close:()=>void
}
function sources(code:string,format:Fields['format']):Project{
  return editorAdapter.open(code,format==='html').project
}

// Group unchanged prefix and suffix instead of computing a quadratic diff on
// potentially 96,000 lines. Both actual full files remain available to read.
function compare(before:string,after:string){
  const a=before.split('\n'),b=after.split('\n')
  let start=0,end=0
  const common=Math.min(a.length,b.length)
  while(start<common&&a[start]===b[start])start++
  while(end<common-start&&a[a.length-1-end]===b[b.length-1-end])end++
  return {start,end}
}
function FileContents({label,text,start,end}:{label:string;text?:string;start:number;end:number}){
  const lines=text?.split('\n')||[]
  const last=lines.length-end
  const panel=useRef<HTMLPreElement>(null)
  useLayoutEffect(()=>{
    if(!panel.current)return
    const pre=panel.current
    const mark=pre.querySelector('mark')
    pre.scrollTop=mark?Math.max(0,mark.offsetTop-64):0
    pre.scrollLeft=0
  },[text,start,end])
  return <div>
    <h3>{label}</h3>
    <pre aria-label={label} ref={panel} tabIndex={0}>{text===undefined?'—':<>
      {start>0&&lines.slice(0,start).join('\n')+(start<lines.length?'\n':'')}
      {last>start&&<mark>{lines.slice(start,last).join('\n')+(end?'\n':'')}</mark>}
      {end>0&&lines.slice(last).join('\n')}
    </>}</pre>
  </div>
}

export function LabHistory({id,account,locale,code,format,restore,close}:Props){
  const t=words(locale),l=labWords(locale)
  const [items,list]=useState<Snapshot[]>()
  const [version,select]=useState<number>()
  const [item,load]=useState<Revision>()
  const [path,choose]=useState('')
  const [failed,fail]=useState<'list'|'revision'|null>(null)
  const [listAttempt,retryList]=useState(0)
  const [revisionAttempt,retryRevision]=useState(0)
  const [retrying,setRetrying]=useState(false)
  const listPending=useRef(false)
  const revisionPending=useRef(false)
  const current=useMemo(()=>sources(code,format),[code,format])
  const historical=useMemo(()=>item&&sources(item.code,item.format),[item])
  const files=Array.from(new Set([...(historical?.files||[]),...current.files].map(f=>f.path)))
  function file(project:Project|undefined,path:string){return project?.files.find(f=>f.path===path)?.content}
  const changed=(name:string)=>file(historical,name)!==file(current,name)
  const active=files.includes(path)?path:files.find(changed)??historical?.entry??current.entry
  const before=file(historical,active),after=file(current,active)
  const {start,end}=useMemo(()=>before===undefined||after===undefined?{start:0,end:0}:compare(before,after),[before,after])
  useEffect(()=>{
    const controller=new AbortController()
    listPending.current=true
    fail(null);list(undefined);select(undefined);load(undefined);setRetrying(false)
    void api<{items:Snapshot[]}>('/api/studio',{action:'history',id},account,controller.signal).then(result=>{
      if(controller.signal.aborted)return
      listPending.current=false
      list(result.items);select(result.items[0]?.version)
    }).catch(()=>{
      if(controller.signal.aborted)return
      listPending.current=false
      fail('list')
    })
    return ()=>{listPending.current=false;controller.abort()}
  },[id,account,listAttempt])
  useEffect(()=>{
    if(!version){revisionPending.current=false;return}
    const controller=new AbortController()
    revisionPending.current=true
    fail(null);choose('');load(undefined);setRetrying(false)
    void api<Revision>('/api/studio',{action:'history',id,revision:version},account,controller.signal)
      .then(result=>{
        if(controller.signal.aborted)return
        revisionPending.current=false
        load(result)
      })
      .catch(()=>{
        if(controller.signal.aborted)return
        revisionPending.current=false
        fail('revision')
      })
    return ()=>{revisionPending.current=false;controller.abort()}
  },[version,id,account,revisionAttempt])

  function retry(){
    if(failed==='list'){
      if(listPending.current)return
      listPending.current=true
      setRetrying(true)
      fail(null)
      retryList(n=>n+1)
    }else if(failed==='revision'&&version){
      if(revisionPending.current)return
      revisionPending.current=true
      setRetrying(true)
      fail(null)
      retryRevision(n=>n+1)
    }
  }

  return <Dialog title={l.history} onClose={close} wide>
    <div className="wl-history">
      <p>{l.historyNote}</p>
      <p>{l.privateRestore}</p>
      {!!items?.length&&<div className="wl-revisions">
        <span>{l.previous}</span>
        <SwanSelect value={version} aria-label={l.previous} leading={<Icon name="recent" size={16}/>} onValueChange={value=>select(Number(value))}>
          {items.map(rev=><option key={rev.version} value={rev.version}>v{rev.version} · {new Date(rev.updated).toLocaleString(locale)}</option>)}
        </SwanSelect>
      </div>}
      {failed?<div className="wl-history-error" role="alert">
        <p>{t.failed}</p>
        <GlassButton type="button" size="sm" disabled={retrying} onClick={retry}>{t.retry}</GlassButton>
      </div>:!items?.length?<p>{items?l.historyEmpty:t.loading}</p>:
        item&&item.version===version&&historical?<div className="wl-compare">
          <div className="wl-filebar"><div className="wl-files" role="group" aria-label={t.sourceCode}>{files.map(name=>
            <FileTab key={name} path={name} onSelect={choose} selected={active===name} changed={changed(name)?t.changes:undefined}/>
          )}</div></div>
          <div className="wl-diff">
            <FileContents label={'v'+version+' · '+l.entryLabel+' '+historical.entry} text={before} start={start} end={end}/>
            <FileContents label={l.current+' · '+l.entryLabel+' '+current.entry} text={after} start={start} end={end}/>
          </div>
        </div>:<p>{t.loading}</p>}
    </div>
    <footer>
      <GlassButton type="button" size="sm" onClick={close}>{t.cancel}</GlassButton>
      {!failed&&item&&item.version===version&&<GlassButton type="button" size="sm" className="uc-primary" material="tinted"
        disabled={item.code===code&&item.format===format} onClick={()=>restore(item)}>{l.rollback}</GlassButton>}
    </footer>
  </Dialog>
}
