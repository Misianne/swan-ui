import { useEffect, useState } from 'react'
import { usePublication } from '../publication'
import { siteWrite } from '../write-policy.ts'
import { captureOpsRequest } from '../ops/session-requests.ts'
import type { Category } from '../collection/classify'
import type { SnapshotEntry } from '../collection/snapshot'
import type { Site } from '../collection/motion-sites'
import type { Locale } from '../i18n'

export const kinds = ['component', 'site', 'inspiration'] as const
export const origins = ['original', 'remix', 'find'] as const
export const licenses = ['reference', 'MIT', 'Apache-2.0', 'CC BY 4.0', 'CC0'] as const
export const formats = ['html', 'code', 'link'] as const
export type Kind = typeof kinds[number]
export type Origin = typeof origins[number]
export type Fields = {
  kind:Kind; origin:Origin; title:string; credit:string; author:string; description:string
  tags:string; category:Category; source:string; changes:string; license:typeof licenses[number]
  format:typeof formats[number]; ai:boolean; price?:number; included?:boolean
}
export type Work = Fields & {id:string;creator:string;published:number|null;picture:boolean;hidden?:boolean;code?:string;certified?:boolean;unlocked?:boolean;avatar?:string}
export type Edition = Work & {
  version:number;updated:number;reason:string;status:'draft'|'pending'|'published'|'rejected'
  self?:boolean;preview?:string
}
export type Resource = {
  id:string; title:string; author:string; kind:Kind; source:string; category:string; path:string
  snapshot?:SnapshotEntry['info'];site?:Site;work?:Work
}
export type CreatorEntry = {kind:'creator'; id:string; work:Work; slug:string; title:Record<Locale,string>}
export type Member = {id:string;name:string;role?:'user'|'editor'|'owner'}
export type Desk = {
  access:{handle:string|null;avatar?:string;unread:number;verified:boolean;certified:boolean;membership:number;demo:boolean}
  user:Member; saved:string[]; recent:string[]; savedAt:Record<string,number>; recentAt:Record<string,number>
  paused:boolean; works:Edition[]; records:Resource[]; folders:{id:string;name:string;items:string[]}[]
}
export const asResource = (work:Work):Resource=>({
  id:work.id, title:work.title, kind:work.kind, category:work.category, source:'creator',
  author:work.origin==='find'?work.author:work.credit, work, path:'/community?item='+work.id,
})
export const asEntry = (work:Work):CreatorEntry=>({
  id:work.id, kind:'creator', work, slug:work.id,
  title:{zh:work.title,en:work.title,ko:work.title,ja:work.title,tr:work.title}
})
export const matches = (work:Work, terms:string[]) => {
  const text=[work.title,work.description,work.credit,work.author,work.tags,work.category,work.source].join(' ').toLowerCase()
  return terms.every(word=>text.includes(word))
}
export class ApiIssue extends Error {
  readonly status:number
  constructor(status:number, message:string) { super(message); this.status=status }
}
// Capture the mounted workspace at dispatch. Signing in again, even with the
// same account, must not let an old response act on the new workspace.
type WorkspaceWrites={account:string;rejected:(status:401|409)=>void}
let workspace:WorkspaceWrites|undefined
export function watchWorkspaceWrites(account:string,rejected:WorkspaceWrites['rejected']){
  const session={account,rejected}
  workspace=session
  return ()=>{if(workspace===session)workspace=undefined}
}
export async function api<T>(url:string,body?:unknown,account?:string,signal?:AbortSignal):Promise<T> {
  const ops=url.startsWith('/api/admin/')?captureOpsRequest(url,account,signal):undefined
  const session=body!==undefined&&account&&account===workspace?.account&&(url==='/api/boards'||url==='/api/network')?workspace:undefined
  const response=await fetch(url,{method:body===undefined?'GET':url==='/api/desk'||url.startsWith('/api/admin/')?'PATCH':'POST',
    ...(body===undefined?{}:siteWrite),
    headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(account&&(body!==undefined||url==='/api/market')?{'X-Swan-Account':account}:{})},
    body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal})
  if(response.status===401)ops?.(401)
  const data=await response.json().catch(()=>null)
  if(response.status!==401)ops?.(response.status,typeof data?.error==='string'?data.error:undefined)
  if(session){
    if(session!==workspace||signal?.aborted)throw new DOMException('','AbortError')
    if(response.status===401||response.status===409){
      if(response.status===401)workspace=undefined
      session.rejected(response.status)
    }
  }
  if (!response.ok||data==null) {
    const fallback=ops&&response.status===403?'当前身份没有此操作权限。':String(response.status)
    throw new ApiIssue(response.status,data?.error||fallback)
  }
  return data
}

export function useData<T>(url:string,epoch:string|number=0) {
  const resource=typeof epoch==='string'?url+'::'+epoch:url
  const [result,set]=useState<{key:string;data?:T;failed?:boolean;httpStatus?:number}>({key:''})
  const [refresh,retry]=useState(0)
  const {generation}=usePublication()
  // These records can be changed from another session without changing the
  // public catalog. Refresh only while the user is looking at the page.
  useEffect(()=>{
    if(!/^\/api\/(?:market|inbox|network|insights|rights|feedback|admin\/(?:business|badges|cases|feedback|today|readiness|features))(?:\?|$)/.test(url))return
    const update=()=>{if(document.visibilityState==='visible')retry(n=>n+1)}
    const timer=window.setInterval(update,30000)
    document.addEventListener('visibilitychange',update)
    window.addEventListener('focus',update)
    window.addEventListener('hashchange',update)
    return ()=>{
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',update)
      window.removeEventListener('focus',update)
      window.removeEventListener('hashchange',update)
    }
  },[url])
  useEffect(()=>{
    if (!url) return
    const ctrl=new AbortController()
    const account=url==='/api/market'&&typeof epoch==='string'?epoch:undefined
    void api<T>(url,undefined,account,ctrl.signal).then(data=>{
      if (!ctrl.signal.aborted) set({key:resource,data})
    }).catch(error=>{
      if (!ctrl.signal.aborted) set({key:resource,failed:true,httpStatus:error instanceof ApiIssue?error.status:undefined})
    })
    return ()=>ctrl.abort()
  },[url,refresh,epoch,generation])
  return {...(resource===result.key?result:{}),retry:()=>retry(x=>x+1)}
}
export function notifyPublication() {
  if (typeof BroadcastChannel!=='undefined') {
    const ch=new BroadcastChannel('swan-publication')
    ch.postMessage('changed')
    ch.close()
  }
}
export const communityName = {zh:'社区',en:'Community',ko:'커뮤니티',ja:'コミュニティ',tr:'Topluluk'}
export const workspaceName = {zh:'我的工作台',en:'My workspace',ko:'내 작업 공간',ja:'マイページ',tr:'Çalışma alanım'}
