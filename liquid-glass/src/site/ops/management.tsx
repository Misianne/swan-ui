import { useEffect, useRef, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { ApiIssue, api, useData } from '../space/model'
import { State } from '../space/portal'
import { Icon } from '../space/controls'

export type Management={
  account:string;owner:boolean;permissions?:string[]
  refresh:number;changed:()=>void;notify:(message:string)=>void
}
const chinaTime=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Shanghai'})
export function dateTime(ts:number){
  const date=new Date(ts)
  return Number.isNaN(date.getTime())?'—':chinaTime.format(date)
}
export function useDesk<T>(props:Management,part:string,params=''){
  const url='/api/admin/'+part
  const {data,failed,retry}=useData<T>(url+params,props.refresh)
  const [busy,set]=useState(false)
  const [error,show]=useState('')
  const mounted=useRef(false)
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
  const submit=async(body:object|(()=>Promise<object>),label:string,done?:()=>void)=>{
    if(busy)return
    set(true);show('')
    try{
      const v=typeof body==='function'?await body():body
      if(!mounted.current)return
      const result=await api<{added?:number;duplicates?:number}>(url,v,props.account)
      if(!mounted.current)return
      props.notify(result.added!==undefined?'新增 '+result.added+' 项，跳过 '+result.duplicates+' 项重复内容':label)
      props.changed()
      done?.()
    } catch(e){
      show(e instanceof ApiIssue?e.message:'操作未完成，请检查文件格式或稍后重试。')
    }finally{set(false)}
  }
  return {data,failed,busy,error,clear:()=>show(''),submit,retry,
    wait:<State locale="zh" failed={failed} retry={retry}/>,
    issue:error?<p className="pm-issue" role="alert">{error}</p>:null}
}
export function Pill({children,tone='quiet'}:{children:React.ReactNode;tone?:'ok'|'open'|'quiet'|'warn'}){
  return <span className="pm-pill" data-tone={tone}>{children}</span>
}
export function None({children}:{children:React.ReactNode}){
  return <div className="pm-none" role="status"><Icon name="check" size={18}/>{children}</div>
}
export function Toggle({name,label,checked=false,disabled=false}:{name:string;label:string;checked?:boolean;disabled?:boolean}){
  return <div className="pm-toggle"><Switch size="sm" name={name} checked={checked} disabled={disabled} label={label}/></div>
}
export function FormActions({cancel,confirm,busy,disabled=false}:{cancel:()=>void;confirm:string;busy:boolean;disabled?:boolean}){
  // ToolbarButton forces type="button". Keep a real submitter for Enter and native validation.
  return <footer>
    <GlassButton size="sm" tempo="quick" material="tinted" className="bg-surface text-foreground" disabled={busy} onClick={cancel}>取消</GlassButton>
    <GlassButton size="sm" tempo="quick" material="tinted" className="uc-primary" type="submit" disabled={busy||disabled}>{confirm}</GlassButton>
  </footer>
}

// Keep intermediate text inside GlassInput. Only a completed query updates the results.
export function DeskSearch({label,placeholder=label,search,delay=280,maxLength}:{
  label:string;placeholder?:string;search:(text:string)=>void;delay?:number;maxLength?:number
}){
  const timer=useRef(0)
  const composing=useRef(false)
  useEffect(()=>()=>window.clearTimeout(timer.current),[])
  const schedule=(value:string)=>{
    window.clearTimeout(timer.current)
    if(composing.current)return
    if(!value)return search('')
    timer.current=window.setTimeout(()=>search(value),delay)
  }
  return <GlassInput type="search" size="sm" className="pm-search w-full" maxLength={maxLength}
    aria-label={label} aria-keyshortcuts="/" placeholder={placeholder} clearLabel="清除搜索"
    start={<Icon name="search" size={16}/>} shake={false} onValueChange={schedule}
    onCompositionStart={()=>{composing.current=true;window.clearTimeout(timer.current)}}
    onCompositionEnd={event=>{composing.current=false;schedule(event.currentTarget.value)}}/>
}
export function ViewLink({href,children}:{href:string;children:React.ReactNode}) {
  return <a className="pm-link" href={href} target="_blank" rel="noopener noreferrer nofollow">{children} <Icon name="out" size={13}/></a>
}
