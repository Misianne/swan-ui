import {useEffect, useRef, useState} from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import type {Locale} from '../i18n'
import {UI} from '../ui'
import {labels} from './labels'
import type {SnapshotEntry} from './snapshot'
import {useViewport} from './preview-stage'
import './snapshot-preview.css'

const notices={
  zh:['正在渲染…','查看源码','原包未提供源码','依赖不完整，暂时无法编译','组件运行出错','示例缺少可见内容','渲染超时','仅包含工具或依赖，未提供独立界面','示例缺少有效数据'],
  en:['Rendering…','View code','No source included','Missing build dependencies','Demo failed to run','No visible output','Preview timed out','No standalone view in this package','Valid sample data is missing'],
  ja:['描画中…','コードを表示','ソースなし','依存関係によりビルドできません','実行エラー','表示できる内容がありません','タイムアウト','単体で表示できる画面がありません','有効なサンプルデータがありません'],
  ko:['불러오는 중…','코드 보기','소스 파일 없음','빌드 종속성이 필요합니다','실행 오류','표시할 내용 없음','시간 초과','독립 실행 화면이 없습니다','유효한 예제 데이터가 없습니다'],
  tr:['Yükleniyor…','Kodu göster','Kaynak dosyası yok','Eksik bağımlılıklar','Çalıştırma hatası','Görünür çıktı yok','Zaman aşımı','Bağımsız görünüm yok','Geçerli örnek veriler eksik'],
}
const announcements:Record<Locale,{ready:string;retryOnly:string;retryOrCode:string}>={
  zh:{ready:'预览已就绪',retryOnly:'。可以重试。',retryOrCode:'。可以重试或查看源码。'},
  en:{ready:'Preview ready',retryOnly:'. You can retry.',retryOrCode:'. You can retry or view code.'},
  ja:{ready:'プレビューの準備ができました',retryOnly:'。再試行できます。',retryOrCode:'。再試行するかコードを表示できます。'},
  ko:{ready:'미리보기가 준비되었습니다',retryOnly:'. 재시도할 수 있습니다.',retryOrCode:'. 재시도하거나 코드 보기를 선택할 수 있습니다.'},
  tr:{ready:'Önizleme hazır',retryOnly:'. Yeniden deneyebilirsiniz.',retryOrCode:'. Yeniden deneyebilir veya kodu gösterebilirsiniz.'},
}

type Props={item:SnapshotEntry['info'];locale:Locale;tile?:boolean;fit?:boolean;openCode?:()=>void;sample?:(value:boolean)=>void}
type Failure='runtime'|'compile'|'empty'|'timeout'|'utility'|'values'
type Status='loading'|'ready'|Failure
const messages:Record<Failure,number>={compile:3,runtime:4,empty:5,timeout:6,utility:7,values:8}

// Batch searches, recommendations and saved items that came without tile metadata.
const waiting=new Map<string,Set<(hash:string|null)=>void>>()
let batch=0
function flush(){
  batch=0
  const all=[...waiting]
  waiting.clear()
  while(all.length){
    const keys=all.splice(0,48)
    void fetch('/api/21st/tiles?ids='+keys.map(([id])=>id).join(','),{credentials:'omit',referrerPolicy:'no-referrer'})
      .then(async r=>r.ok?r.json():{}).catch(()=>({})).then(values=>{
        for(const [id,fns] of keys)for(const fn of fns)fn(values[id]??null)
      })
  }
}
function tags(id:string,fn:(hash:string|null)=>void){
  if(!batch)batch=window.setTimeout(flush,12)
  const callbacks=waiting.get(id)??new Set()
  callbacks.add(fn)
  waiting.set(id,callbacks)
  return ()=>{callbacks.delete(fn)}
}
export const coverUrl=(id:string,tag?:string|null)=>tag?'/api/21st/'+id+'/tile/'+tag+'.webp':undefined
export function coverBlob(id:string,tag?:string|null,hasImage?:boolean){
  return async()=>{
    if(tag===undefined)tag=await new Promise<string|null>(resolve=>tags(id,resolve))
    const address=coverUrl(id,tag)||(hasImage?'/api/21st/'+id+'/image':'')
    if(!address)throw Error('missing')
    const res=await fetch(address,{credentials:'omit',referrerPolicy:'no-referrer'})
    if(!res.ok)throw Error('image')
    return res.blob()
  }
}

// Do not start a full grid of JS runtimes on cold pages. Release a slot on
// completion, failure, cancellation or intersection exit, whichever comes first.
const queue=new Set<()=>void>()
let busy=0
function drain(){
  while(busy<2&&queue.size){
    const run=queue.values().next().value!
    queue.delete(run);busy++;run()
  }
}
function enqueue(start:()=>void,priority:boolean){
  let active=false
  const task=()=>{active=true;start()}
  if(priority){
    const tail=[...queue];queue.clear();queue.add(task)
    for(const run of tail)queue.add(run)
  }else queue.add(task)
  drain()
  return ()=>{
    queue.delete(task)
    if(active){busy--;active=false}
    drain()
  }
}

export function SnapshotPreview({item,locale,tile=false,fit=true,openCode,sample}:Props){
  const host=useRef<HTMLDivElement>(null)
  const frame=useRef<HTMLIFrameElement>(null)
  const [near,setNear]=useState(!tile)
  const [pointed,point]=useState(false)
  const [fetched,setFetched]=useState<string|null>()
  const [image,setImage]=useState<'loading'|'ready'|'error'>('loading')
  const [status,setStatus]=useState<Status>('loading')
  const [started,setStarted]=useState(false)
  const [attempt,again]=useState(0)
  const cancel=useRef<()=>void>(undefined)
  const canRender=item.count>0
  const hash=item.tile!==undefined?item.tile:fetched
  const cover=coverUrl(item.id,hash)||(item.image?'/api/21st/'+item.id+'/image':'')
  const hasCover=!!cover&&image!=='error'&&(tile||!canRender||status==='loading')
  // Prior batch failures stay retryable on focus/hover and in the detail view.
  const known=tile&&!pointed&&!hasCover&&item.issue
  const want=canRender&&(!tile||near&&(pointed||!known&&!hasCover&&hash!==undefined))
  const failed=status!=='loading'&&status!=='ready'
  const run=want&&(!tile||started)&&!failed
  const texts=notices[locale]
  useViewport(frame,fit,'component',run&&!tile)

  useEffect(()=>{
    if(!tile||!host.current)return
    const el=host.current
    const card=el.closest<HTMLElement>('.sw-card')??el
    let timer=0
    // Paging or scrolling can put a fresh card under a stationary cursor.
    // Only real movement over the card or keyboard focus shows intent to play.
    const leave=()=>{window.clearTimeout(timer);timer=0;point(false)}
    const enter=(e:Event)=>{
      if(timer||(e as PointerEvent).pointerType==='touch'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return
      if(e.type==='focusin'&&!(e.target as Element)?.matches(':focus-visible'))return
      timer=window.setTimeout(()=>point(true),260)
    }
    const io=new IntersectionObserver(([entry])=>{
      setNear(entry.isIntersecting)
      if(!entry.isIntersecting)leave()
    },{rootMargin:'80px 0px'})
    io.observe(el)
    card.addEventListener('pointermove',enter)
    card.addEventListener('pointerleave',leave)
    card.addEventListener('focusin',enter)
    card.addEventListener('focusout',leave)
    return ()=>{
      io.disconnect();window.clearTimeout(timer)
      card.removeEventListener('pointermove',enter)
      card.removeEventListener('pointerleave',leave)
      card.removeEventListener('focusin',enter)
      card.removeEventListener('focusout',leave)
    }
  },[tile,item.id])
  useEffect(()=>{
    if(!tile||!near||item.tile!==undefined||fetched!==undefined)return
    return tags(item.id,setFetched)
  },[tile,item.id,item.tile,fetched,near])
  useEffect(()=>{
    if(!tile)return
    if(!want){setStarted(false);setStatus('loading');return}
    const release=enqueue(()=>setStarted(true),pointed)
    cancel.current=release
    return release
  },[tile,want,item.id])
  useEffect(()=>{
    if(!run)return
    function finish(value:Status){
      window.clearTimeout(timeout)
      cancel.current?.()
      if(value!=='ready')sample?.(false)
      setStatus(value)
    }
    const timeout=window.setTimeout(()=>finish('timeout'),15000)
    function receive(e:MessageEvent){
      if(!frame.current||e.source!==frame.current.contentWindow||e.origin!=='null')return
      if(e.data==='swan:sample')sample?.(true)
      if(e.data==='swan:ready')finish('ready')
      else if(e.data==='swan:unavailable'||e.data?.type==='swan:unavailable'){
        const code=e.data?.reason
        finish(code==='compile'||code==='empty'||code==='utility'||code==='values'?code:'runtime')
      }
    }
    window.addEventListener('message',receive)
    return ()=>{window.clearTimeout(timeout);window.removeEventListener('message',receive)}
  },[run,item.id,attempt,sample])
  const showError=!hasCover&&(!canRender||failed||!!known)
  const retry=()=>{setStatus('loading');again(n=>n+1)}
  const reason=known==='blank'?'empty':known||status
  const errorText=canRender&&reason!=='loading'&&reason!=='ready'?texts[messages[reason]]:texts[2]
  const live=announcements[locale]
  const actionHint=!tile&&canRender?(openCode?live.retryOrCode:live.retryOnly):''
  const liveStatus=tile?'':!showError&&canRender?(status==='loading'?texts[0]:status==='ready'?live.ready:''):''
  return <div ref={host} className="sw-render" data-tile={tile||undefined}
    data-state={showError?'failed':status==='ready'||(tile||!canRender)&&hasCover&&image==='ready'?'ready':'loading'} data-category={item.category}>
    {!tile&&<span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{liveStatus}</span>}
    {hasCover&&<img alt={tile||!canRender?item.title:''} loading={tile?'lazy':'eager'} decoding="async" src={cover} referrerPolicy="no-referrer"
      onLoad={()=>setImage('ready')} onError={()=>setImage('error')}/>}
    {showError?<div className="sw-render-note">
      <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>
      <span key={tile?undefined:attempt+':'+reason} role={tile?undefined:'alert'} aria-atomic={tile?undefined:'true'}>
        {errorText}{actionHint&&<span className="sr-only">{actionHint}</span>}
      </span>
      {!tile&&canRender&&(openCode?<GlassButtonGroup size="sm" tempo="quick" aria-label={UI[locale].code.preview} className="bg-surface text-foreground">
        <GlassButtonGroupItem onClick={retry}>{labels(locale).retry}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator />
        <GlassButtonGroupItem onClick={openCode}>{texts[1]}</GlassButtonGroupItem>
      </GlassButtonGroup>:<GlassButton size="sm" onClick={retry}>{labels(locale).retry}</GlassButton>)}
    </div>:<>
      {!hasCover&&status==='loading'&&<div className="sw-render-note" aria-hidden="true"><i/>{!tile&&texts[0]}</div>}
      {run&&<iframe key={attempt} ref={frame} sandbox="allow-scripts" referrerPolicy="no-referrer"
        data-playing={status==='ready'||undefined} title={item.title+' · '+UI[locale].code.preview} tabIndex={tile?-1:0}
        src={'/api/21st/'+item.id+'/preview'+(tile?'?tile':'')}/>}
    </>}
  </div>
}
