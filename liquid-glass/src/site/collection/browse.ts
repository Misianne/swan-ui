import {useEffect,useState} from 'react'
import {usePublication} from '../publication'
import {asEntry,type Work} from '../space/model'
import {collection} from './catalog'
import {createGalleryRequest} from './gallery-request'
import {toEntry,type SnapshotEntry} from './snapshot'
import {pageSize,type Filter,type Result,type Sort} from './grid'
import type {Category} from './classify'

type Query={group:Filter;category?:Category;page:number;sort:Sort;preview:boolean}
type Slice={
  revision:number;page:number;total:number;previews:number;quiet:boolean;refreshIn:number|null
  sources:Record<Filter,number>;counts:Partial<Record<Category,number>>
  items:{id:string;work?:Work;snapshot?:SnapshotEntry['info']}[]
}
type Data=Omit<Slice,'items'>&{cards:Result[]}
type Cached={value:Data;until:number}
const cache=new Map<string,Cached>()
const local=new Map(collection.map(row=>[row.id,row]))
const address=(q:Query)=>'/api/gallery?group='+q.group+'&sort='+q.sort+(q.preview?'&preview=1':'')+(q.category?'&category='+q.category:'')+'&page='+q.page
const key=(url:string,version:string)=>version+'|'+url
function current(id:string) {
  const item=cache.get(id)
  return item && item.until>Date.now()?item.value:undefined
}
const request=createGalleryRequest<Data>((id,body)=>{
  const {items,...data}=body as Slice
  const cards=items.map(e=>e.work?asEntry(e.work):e.snapshot?toEntry(e.snapshot):local.get(e.id)!)
  if(cards.some(e=>!e))throw Error('unknown item')
  const value={...data,cards}
  cache.delete(id)
  cache.set(id,{value,until:Date.now()+Math.min(35,data.refreshIn??35)*1000})
  if(cache.size>18)cache.delete(cache.keys().next().value!)
  return value
})
function load(url:string,version:string,warm=false):Promise<Data> {
  const id=key(url,version)
  const previous=current(id)
  return previous?Promise.resolve(previous):request(id,url,warm)
}

export function useBrowse(enabled:boolean,query:Query) {
  const {revision,generation}=usePublication()
  // The generation changes on a live editor action. Never reuse stale cards across it.
  const version=String(generation)
  const url=enabled?address(query):''
  const id=key(url,version)
  const [reply,set]=useState<{id:string;data?:Data;failed?:boolean}>()
  const [iteration,bump]=useState(0)
  const data=url?(reply?.id===id?reply.data:current(id)):undefined
  const failed=!!url&&reply?.id===id&&!!reply.failed
  useEffect(()=>{
    if(!url)return
    let active=true
    const retry=()=>{cache.delete(id);bump(n=>n+1)}
    const check=()=>{if(!document.hidden&&!current(id))retry()}
    let timer=0
    if(location.protocol==='file:'){set({id,failed:true});return}
    void load(url,version).then(value=>{
      if(!active)return
      set({id,data:value})
      if(value.refreshIn!=null)timer=window.setTimeout(retry,Math.min(value.refreshIn,300)*1000+300)
    }).catch(()=>{if(active)set({id,failed:true})})
    document.addEventListener('visibilitychange',check)
    window.addEventListener('focus',check)
    return ()=>{active=false;window.clearTimeout(timer);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)}
  },[url,id,version,generation,iteration])
  useEffect(()=>{
    if(!data||revision===undefined||data.revision===revision)return
    // Initial publication may have reached the browser after a stale back navigation.
    if(revision>data.revision){cache.delete(id);bump(n=>n+1)}
  },[revision,id,data?.revision])
  useEffect(()=>{
    if(!data||!url||!data.cards.length||document.hidden||navigator.onLine===false)return
    const connection=(navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection
    if(connection?.saveData||['slow-2g','2g'].includes(connection?.effectiveType??''))return
    const timer=window.setTimeout(()=>{
      if(document.hidden)return
      const next=data.page+1
      if((next-1)*pageSize>=data.total)return
      const target=url.replace(/page=\d+$/,'page='+next)
      // Warm only metadata and the first six locally rendered WebP files. No iframe, JS runtime or remote media.
      void load(target,version,true).then(value=>{
        if(document.hidden)return
        for(const row of value.cards.slice(0,6)){
          if(row.kind!=='snapshot'||!row.info.tile)continue
          const img=new Image()
          img.decoding='async';img.fetchPriority='low';img.referrerPolicy='no-referrer'
          img.src='/api/21st/'+row.id+'/tile/'+row.info.tile+'.webp'
        }
      }).catch(()=>{})
    },450)
    return ()=>clearTimeout(timer)
  },[url,version,data])
  // Counts don't change between pages. A slow page must not collapse the category rail.
  const sameFilter=!!url&&reply?.id.replace(/page=\d+$/,'')===id.replace(/page=\d+$/,'')
  const previous=sameFilter&&!failed?reply?.data:undefined
  return {data,previous,failed,loading:!!url&&!data&&!failed,retry:()=>{cache.delete(id);bump(n=>n+1)}}
}
