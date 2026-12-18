import { useEffect, useRef, useState } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { FrameSection } from '../chrome'
import { localizedPath, type Locale } from '../i18n'
import { ResourceCard } from './tile'
import { Icon } from './controls'
import { measure } from '../activity'
import { copyFor } from './lex'
import { words } from './words'
import { arranged, useDiscovery, type Feature } from './discovery'
import './feature.css'

export function featureUrl(locale:Locale,id?:string) {
  return localizedPath('/community?tab=picks'+(id?'&feature='+encodeURIComponent(id):''),locale)
}
export function FeatureIntro({locale,feature,active}:{locale:Locale;feature:Feature;active:boolean}){
  const scope=`${locale}:${feature.id}`
  const [notice,setNotice]=useState<{scope:string;text:string}>({scope,text:''})
  const copySeqRef=useRef(0)
  const copyTimerRef=useRef<number|undefined>(undefined)
  const featureScopeRef=useRef(scope)
  const t=copyFor(locale),w=words(locale)
  const url=featureUrl(locale,feature.id)
  const state=notice.scope===scope?notice.text:''
  function clearCopyTimer(){
    if(copyTimerRef.current!==undefined){
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current=undefined
    }
  }
  useEffect(()=>()=>{
    copySeqRef.current+=1
    clearCopyTimer()
  },[])
  useEffect(()=>{
    if(featureScopeRef.current===scope)return
    featureScopeRef.current=scope
    copySeqRef.current+=1
    clearCopyTimer()
    setNotice({scope,text:''})
  },[scope])
  async function share(){
    const seq=++copySeqRef.current
    const activeScope=scope
    clearCopyTimer()
    setNotice({scope:activeScope,text:''})
    let ok=false
    try{
      await navigator.clipboard.writeText(new URL(url,location.href).href)
      ok=true
    }catch{}
    if(copySeqRef.current!==seq||featureScopeRef.current!==activeScope)return
    clearCopyTimer()
    if(ok){measure('share');setNotice({scope:activeScope,text:t.featureCopied})}
    else setNotice({scope:activeScope,text:w.failed})
    copyTimerRef.current=window.setTimeout(()=>{
      if(copySeqRef.current!==seq||featureScopeRef.current!==activeScope)return
      copyTimerRef.current=undefined
      setNotice({scope:activeScope,text:''})
    },1800)
  }
  return <section className="ed-banner" data-tone={feature.tone}>
    <div>
      <div className="ed-label"><Icon name="star" size={16}/>{t.feature}</div>
      <h2 className="font-display" dir="auto">{feature.title}</h2>
      {feature.summary&&<p dir="auto">{feature.summary}</p>}
    </div>
    <GlassButtonGroup size="sm" tempo="quick" className="ed-actions bg-surface text-foreground" aria-label={t.feature}>
      <GlassButtonGroupItem asChild>
        {active?<a href={featureUrl(locale)}><Icon name="back" size={15}/>{t.editPick}</a>:
          <a href={url}>{t.readFeature}<Icon name="forward" size={15}/></a>}
      </GlassButtonGroupItem>
      <GlassButtonGroupSeparator/>
      <GlassButtonGroupItem onClick={share} aria-label={t.featureShare} data-swan-hint={t.featureShare}>
        <Icon name="pin" size={15}/><span className="ed-share-label">{t.featureShare}</span>
      </GlassButtonGroupItem>
    </GlassButtonGroup>
    <span className="ed-share-state" role="status">{state}</span>
    <span className="ed-stack" aria-hidden><i/><i/><i/></span>
  </section>
}
export function HomeEdit({locale}:{locale:Locale}){
  const {data}=useDiscovery()
  const t=copyFor(locale),front=arranged(data).slice(0,3)
  const feature=data?.feature
  if(front.length<3)return null
  return <FrameSection id="editors" inner="ed-home">
    <div className="ed-top">
      <div>
        {feature&&<div className="ed-label"><Icon name="star" size={15}/>{t.feature}</div>}
        <h2 className="font-display" dir="auto">{feature?.title||t.editPick}</h2>
        {feature?.summary&&<p dir="auto">{feature.summary}</p>}
      </div>
      <GlassButton size="sm" asChild><a className="ed-all" href={featureUrl(locale,feature?.id)}>{feature?t.readFeature:t.seePicks}<Icon name="forward" size={15}/></a></GlassButton>
    </div>
    <div className="sw-grid">
      {front.map(item=><ResourceCard key={item.id} item={item} locale={locale}/>)}
    </div>
  </FrameSection>
}
