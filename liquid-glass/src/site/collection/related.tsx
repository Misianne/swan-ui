import {useEffect,useId,useRef,useState,type KeyboardEvent,type ReactNode} from 'react'
import {measure,usePrivacy} from '../activity'
import {usePublication} from '../publication'
import {GlassButton,GlassButtonGroupItem,GlassTabs} from '@/components/liquid-glass'
import {Switch} from '@/components/liquid-glass/controls/Switch'
import {useTheme} from '../theme'
import type {Locale} from '../i18n'
import {ResourceCard,titleFor} from '../space/tile'
import {useData,type Resource} from '../space/model'
import {SaveComponent} from '../account'
import {applyRecommendationControls,useRecommendationPreferences,type RecommendationView} from './search-preferences'
import {planFocusAfterDismiss,shouldManageDismissFocus,type DismissFocusPlan} from './related-focus'
import './related.css'

const copy={
  zh:{title:'相关推荐',auto:'最相关',new:'近期上架',recent:'近 {days} 天内上架的相关作品，按上架时间排列',pin:'编辑推荐',pair:'搭配使用',purpose:'用途相近',style:'风格相近',topic:'主题相关',category:'同类设计',fresh:'新上架',control:'推荐偏好',personal:'本地个性化',on:'开启',off:'关闭',localOnly:'排序和隐藏记录仅保存在当前浏览器，不关联账号。',focus:'排序偏好',balanced:'均衡',freshFocus:'优先新作',styleFocus:'侧重相似',dislike:'对“{name}”不感兴趣',restore:'恢复 {name}',hidden:'已隐藏 {n} 项',undo:'撤销',restoreAll:'全部恢复',empty:'当前筛选下没有更多推荐',disabled:'已关闭个性化，当前显示站点默认推荐。',stored:'已在这台设备记住 {n} 项隐藏选择',clear:'清空',close:'关闭推荐偏好',pinNote:'编辑置顶始终排在最前'},
  en:{title:'You may also like',auto:'Relevant',new:'Recently added',recent:'Related items added in the past {days} days, newest first',pin:'Editor’s pick',pair:'Works together',purpose:'Similar use',style:'Similar style',topic:'Shared topic',category:'Same category',fresh:'New',control:'Recommendation preferences',personal:'Personalise on this device',on:'On',off:'Off',localOnly:'Preferences and “Not interested” stay in this browser. They are not linked to an account and never change site-wide recommendations or public counts.',focus:'Ordering preference',balanced:'Balanced',freshFocus:'Prefer new',styleFocus:'Prefer similar',dislike:'Not interested in {name}',restore:'Restore {name}',hidden:'{n} hidden',undo:'Undo',restoreAll:'Restore all',empty:'No more recommendations under these preferences',disabled:'Personalisation is off. Showing the site’s default recommendations.',stored:'{n} hidden choices are remembered on this device',clear:'Clear',close:'Close recommendation preferences',pinNote:'Editor pins always stay first'},
  ja:{title:'関連する作品',auto:'関連度順',new:'新着',recent:'過去 {days} 日間の関連作品を新着順に表示',pin:'編集部のおすすめ',pair:'組み合わせ',purpose:'用途が近い',style:'スタイルが近い',topic:'同じテーマ',category:'同じカテゴリ',fresh:'新着',control:'おすすめ設定',personal:'この端末でパーソナライズ',on:'オン',off:'オフ',localOnly:'設定と「興味なし」はこのブラウザーだけに保存され、アカウントと結び付きません。サイト全体のおすすめや公開数も変わりません。',focus:'並び順の好み',balanced:'バランス',freshFocus:'新着を優先',styleFocus:'似た作品を優先',dislike:'「{name}」に興味なし',restore:'「{name}」を元に戻す',hidden:'{n} 件を非表示',undo:'元に戻す',restoreAll:'すべて元に戻す',empty:'この設定で表示できるおすすめはありません',disabled:'パーソナライズはオフです。サイト標準のおすすめを表示しています。',stored:'この端末に {n} 件の非表示設定を保存しています',clear:'消去',close:'おすすめ設定を閉じる',pinNote:'編集部の固定は常に先頭です'},
  ko:{title:'관련 추천',auto:'관련도순',new:'최신순',recent:'최근 {days}일 이내 추가된 관련 작품을 최신순으로 표시',pin:'에디터 추천',pair:'함께 사용',purpose:'비슷한 용도',style:'비슷한 스타일',topic:'같은 주제',category:'같은 분류',fresh:'신규',control:'추천 설정',personal:'이 기기에서 개인화',on:'켜짐',off:'꺼짐',localOnly:'환경설정과 ‘관심 없음’은 이 브라우저에만 저장되며 계정과 연결되지 않습니다. 사이트 전체 추천이나 공개 수치는 바뀌지 않습니다.',focus:'정렬 선호',balanced:'균형',freshFocus:'신규 우선',styleFocus:'유사도 우선',dislike:'‘{name}’에 관심 없음',restore:'‘{name}’ 복원',hidden:'{n}개 숨김',undo:'실행 취소',restoreAll:'모두 복원',empty:'현재 설정에 표시할 추천이 더 없습니다',disabled:'개인화가 꺼져 있어 기본 추천을 표시합니다.',stored:'이 기기에 숨김 선택 {n}개를 저장했습니다',clear:'지우기',close:'추천 설정 닫기',pinNote:'에디터 고정 항목은 항상 먼저 표시됩니다'},
  tr:{title:'Benzer çalışmalar',auto:'En ilgili',new:'Yeni eklenenler',recent:'Son {days} günde eklenen ilgili çalışmalar, en yeniler önce',pin:'Editörün seçimi',pair:'Birlikte kullan',purpose:'Benzer kullanım',style:'Benzer stil',topic:'Ortak konu',category:'Aynı kategori',fresh:'Yeni',control:'Öneri tercihleri',personal:'Bu cihazda kişiselleştir',on:'Açık',off:'Kapalı',localOnly:'Tercihler ve “İlgilenmiyorum” bu tarayıcıda kalır. Hesaba bağlanmaz ve site genelindeki önerileri ya da herkese açık sayıları değiştirmez.',focus:'Sıralama tercihi',balanced:'Dengeli',freshFocus:'Yenileri öncele',styleFocus:'Benzerleri öncele',dislike:'{name} çalışmasıyla ilgilenmiyorum',restore:'{name} çalışmasını geri getir',hidden:'{n} gizli',undo:'Geri al',restoreAll:'Tümünü geri getir',empty:'Bu tercihlerle başka öneri yok',disabled:'Kişiselleştirme kapalı. Varsayılan site önerileri gösteriliyor.',stored:'Bu cihazda {n} gizli seçim hatırlanıyor',clear:'Temizle',close:'Öneri tercihlerini kapat',pinNote:'Editör sabitlemeleri her zaman önce gelir'},
}
type Pick={item:Resource;reason:'pin'|'pair'|'purpose'|'style'|'topic'|'category';fresh:boolean}
type Response={items:Pick[];recent:Pick[];window:number}


// Count the first visible impression and the first open per list, per detail
// visit. The local identity is only a React key. Nothing identifying is sent.
function useRelatedSignals(ready:boolean,recent:boolean,signature:string) {
  const ref=useRef<HTMLDivElement>(null)
  const seen=useRef(new Set<string>())
  const {analytics}=usePublication()
  const {off}=usePrivacy()
  useEffect(()=>{
    const grid=ref.current
    const first=grid?.querySelector('.sw-card')
    if(!ready||!grid||!first||!analytics||off)return
    const impression=recent?'fresh_view':'related_view'
    const open=recent?'fresh_open':'related_open'
    function mark(event:typeof impression|typeof open){
      if(!seen.current.has(event)&&measure(event))seen.current.add(event)
    }
    if(seen.current.has(open))return
    let timer=0,visible=false
    function visibility(){
      window.clearTimeout(timer)
      if(!document.hidden&&visible&&!seen.current.has(impression)){
        timer=window.setTimeout(()=>{if(visible&&!document.hidden)mark(impression)},450)
      }
    }
    const io=new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting&&entry.intersectionRatio>=0.25
      visibility()
    },{threshold:[0,0.25]})
    io.observe(first)
    function click(event:MouseEvent){
      if(event.isTrusted&&(event.button===0||event.button===1)&&event.target instanceof Element&&
          event.target.closest('.sw-card .sw-caption h3 a[href]')){
        mark(impression)
        if(seen.current.has(impression))mark(open)
      }
    }
    document.addEventListener('visibilitychange',visibility)
    grid.addEventListener('click',click,true)
    grid.addEventListener('auxclick',click,true)
    return ()=>{
      io.disconnect()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange',visibility)
      grid.removeEventListener('click',click,true)
      grid.removeEventListener('auxclick',click,true)
    }
  },[analytics,off,ready,recent,signature])
  return ref
}

export function Related({id,locale,fallback}:{id:string;locale:Locale;fallback?:ReactNode}){
  const {data,failed}=useData<Response>('/api/related?id='+encodeURIComponent(id))
  const [view,change]=useState<RecommendationView>('auto')
  const [open,setOpen]=useState(false)
  const [lastHidden,setLastHidden]=useState<{id:string;title:string}|null>(null)
  const rec=useRecommendationPreferences()
  const panelId=useId()
  const sectionRef=useRef<HTMLElement>(null)
  const toggle=useRef<HTMLButtonElement>(null)
  const undoRef=useRef<HTMLButtonElement>(null)
  const restoreAllRef=useRef<HTMLButtonElement>(null)
  const pendingFocus=useRef<{sourceId:string;plan:DismissFocusPlan}|null>(null)
  const [theme]=useTheme()
  const t=copy[locale]
  const recent=!!data?.recent.length&&view==='new'
  const source=recent?data?.recent??[]:data?.items??[]
  const controlled=applyRecommendationControls(source,rec.prefs,recent?'new':'auto')
  const visible=controlled.items
  const visibleSignature=visible.map(row=>row.item.id).join(',')
  const grid=useRelatedSignals(visible.length>0,recent,visibleSignature)
  useEffect(()=>{
    pendingFocus.current=null
    setLastHidden(null)
  },[id])
  useEffect(()=>{
    const pending=pendingFocus.current
    if(!pending)return
    pendingFocus.current=null
    const section=sectionRef.current
    const active=typeof document!=='undefined'?document.activeElement:null
    const focusOutsideSection=!!(active&&active!==document.body&&active!==document.documentElement&&section&&!section.contains(active))
    if(!shouldManageDismissFocus({
      pendingSourceId:pending.sourceId,
      currentSourceId:id,
      personalizationEnabled:rec.prefs.enabled,
      focusOutsideSection,
    }))return
    let target:HTMLElement|null=null
    if(pending.plan.kind==='item'&&section){
      const buttons=section.querySelectorAll<HTMLElement>('[data-rec-dislike]')
      for(const btn of buttons){
        if(btn.getAttribute('data-rec-dislike')===pending.plan.id){target=btn;break}
      }
    }
    if(!target)target=undoRef.current??restoreAllRef.current??toggle.current
    target?.focus()
  },[visibleSignature,id,rec.prefs.enabled])
  function escape(event:KeyboardEvent){
    if(open&&event.key==='Escape'&&!event.defaultPrevented&&!event.nativeEvent.isComposing){
      event.preventDefault()
      setOpen(false)
      toggle.current?.focus()
    }
  }
  if(!data)return failed?fallback??null:null
  if(!data.items.length)return null
  function dismiss(item:Resource,title:string,index:number,keyboardTriggered:boolean){
    if(keyboardTriggered){
      pendingFocus.current={
        sourceId:id,
        plan:planFocusAfterDismiss(
          visible.map(row=>row.item.id),
          index,
          {hasUndo:true,hasRestoreAll:true},
        ),
      }
    }else{
      pendingFocus.current=null
    }
    rec.dismiss(item.id)
    setLastHidden({id:item.id,title})
  }
  function undo(){
    pendingFocus.current=null
    if(!lastHidden)return
    rec.restore(lastHidden.id)
    setLastHidden(null)
  }
  const remembered=rec.prefs.dismissed.length
  const canUndo=lastHidden&&rec.prefs.dismissed.includes(lastHidden.id)
  return <section ref={sectionRef} className="sw-related sw-suggest" aria-label={t.title}>
    <header>
      <h2>{t.title}</h2>
      <div className="sw-suggest-tools">
        {!!data.recent.length&&<GlassTabs size="sm" aria-label={t.title} value={recent?'new':'auto'}
          options={(['auto','new'] as const).map(value=>({value,label:t[value]}))} onValueChange={v=>change(v==='new'?'new':'auto')}/>}
        <GlassButton ref={toggle} size="sm" material="tinted" className="sw-rec-toggle bg-surface text-foreground" aria-expanded={open} aria-controls={panelId}
          aria-label={t.control} onClick={()=>setOpen(value=>!value)} onKeyDown={escape}>
          <svg aria-hidden viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M3 5h8m3 0h3M3 10h3m3 0h8M3 15h6m3 0h5"/><circle cx="12.5" cy="5" r="1.7"/><circle cx="7.5" cy="10" r="1.7"/><circle cx="10.5" cy="15" r="1.7"/>
          </svg>
          <span className="sw-rec-label">{t.control}</span>
          {rec.ready&&!rec.prefs.enabled&&<i>{t.off}</i>}
          {rec.ready&&remembered>0&&<b aria-hidden>{remembered}</b>}
        </GlassButton>
      </div>
    </header>
    <div id={panelId} className="sw-rec-panel" hidden={!open} onKeyDown={escape}>
      {open&&<>
        <div className="sw-rec-switchrow">
          <Switch checked={rec.prefs.enabled} onChange={rec.setEnabled} size="sm" theme={theme} label={t.personal} labelSide="left"/>
          <p>{t.localOnly}</p>
        </div>
        <fieldset disabled={!rec.prefs.enabled}>
          <legend>{t.focus}</legend>
          <GlassTabs className="sw-rec-focus" size="sm" aria-label={t.focus}
            value={rec.prefs.focus} onValueChange={rec.setFocus}
            options={[
              {value:'balanced',label:t.balanced},
              {value:'fresh',label:t.freshFocus},
              {value:'style',label:t.styleFocus},
            ]}/>
          <p className="sw-rec-note">{!rec.prefs.enabled?t.disabled:t.pinNote}</p>
        </fieldset>
        {remembered>0&&<div className="sw-rec-remembered">
          <span>{t.stored.replace('{n}',String(remembered))}</span>
          <GlassButton size="sm" onClick={()=>{rec.clear();setLastHidden(null)}}>{t.restoreAll}</GlassButton>
        </div>}
      </>}
    </div>
    {rec.prefs.enabled&&(controlled.hidden>0||canUndo)&&<div className="sw-rec-status" role="status">
      {controlled.hidden>0&&<span>{t.hidden.replace('{n}',String(controlled.hidden))}</span>}
      {canUndo&&<GlassButton ref={undoRef} size="sm" onClick={undo}>
        <span className="sw-rec-label">{t.undo} · <bdi>{lastHidden.title}</bdi></span>
      </GlassButton>}
    </div>}
    {recent&&<p>{t.recent.replace('{days}',String(data.window))}</p>}
    {visible.length?<div ref={grid} className="sw-grid uc-feed">{visible.map(({item,reason,fresh},index)=>{
      const title=titleFor(item,locale)
      const dislike=t.dislike.replace('{name}',()=>title)
      const actions=rec.prefs.enabled?<div className="sw-rec-actions">
        <SaveComponent slug={item.id} locale={locale} title={title} recordVisit={false}/>
        <GlassButtonGroupItem className="sw-rec-dislike px-0!" data-rec-dislike={item.id} aria-label={dislike} data-swan-hint={dislike}
          onClick={event=>dismiss(item,title,index,event.detail===0)}>
          <svg aria-hidden viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
            <path d="M6 4v16M10 5.5h7.2a2 2 0 0 1 1.94 2.5l-1.35 5.7a2 2 0 0 1-1.94 1.3H10V5.5ZM10 15v4.5"/><path d="M10 5.5 8 4H4v16h4l2-1.5"/>
          </svg>
        </GlassButtonGroupItem>
      </div>:undefined
      return <ResourceCard key={item.id} item={item} locale={locale} controls={actions} meta={<>
        {fresh&&<span className="sw-new-mark">{t.fresh}</span>}
        <span className="sw-why">{t[reason]}</span>{item.author&&<> · <bdi>{item.author}</bdi></>}
      </>}/>
    })}</div>:<div className="sw-rec-empty" role="status">
      <p>{t.empty}</p>{remembered>0&&<GlassButton ref={restoreAllRef} size="sm" onClick={()=>{pendingFocus.current=null;rec.clear();setLastHidden(null)}}>{t.restoreAll}</GlassButton>}
    </div>}
  </section>
}
