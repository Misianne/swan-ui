import { SwanSelect } from '@/site/controls/choice'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft02Icon, ArrowRight02Icon, ArrowUpRight01Icon, CopyIcon, Search01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { aiLabels } from './ai-labels'
import { rawFile, readerPages, readingFile, type ReaderPage } from './ai-pages'
import { createReaderSearchEntry, createReaderSearchQuery, matchesReaderSearch } from './ai-reader-search'
import { labels } from './collection/labels'
import { CodeBlock } from './code'
import { column } from './chrome'
import { localeParam, localizedPath, type Locale } from './i18n'
import { UI } from './ui'
import './ai-reader.css'

type Part = {title:string; body:string; index:number}
type Props = {locale:Locale; doc:ReaderPage}
const searchOptics = {shadow:.5,shadowOffset:.7,shadowSoftness:2.6}

// A hash in a shell example is a comment. Only split on Markdown headings
// outside fenced code so examples and prop tables remain intact.
function splitDocument(text:string, book:boolean) {
  const parts:Part[] = []
  let fence='',current:Part | undefined
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/)?.[1]
    if (marker) {
      if (!fence) fence=marker
      else if (marker.startsWith(fence)) fence=''
    }
    if (!fence && (line.startsWith('# ') || (!book && line.startsWith('## ')))) {
      current={title:line.replace(/^#+ /,''),body:'',index:parts.length}
      parts.push(current)
    } else if (current) current.body+=line+'\n'
  }
  return parts
}

function articleLink(href:string,locale:Locale) {
  if (href==='/llms.txt' || href==='/llms-full.txt') return localizedPath('/ai/'+href.slice(1,-4),locale)
  if (/^\/(?:[a-z]{2}\/)?docs\/ai\.md$/.test(href)) return href.replace('/docs/ai.md','/ai/guide')
  if (/^\/(?:[a-z]{2}\/)?(?:docs\/[\w-]+|changelog)\.md$/.test(href)) return href.replace(/\.md$/,'').replace('/docs/introduction','/docs')
  return href
}

const RichText = memo(function RichText({text,locale}: {text:string;locale:Locale}) {
  const render:Components = {
    a:({href='',children})=><a href={articleLink(href,locale)}>{children}</a>,
    table:({children})=><div className="air-table"><table>{children}</table></div>,
    pre:({node,children})=>{
      const code = node?.children[0]
      if (code?.type!=='element' || code.children[0]?.type!=='text') return <pre>{children}</pre>
      const lang=String(code.properties.className ?? '').replace('language-','')
      return <CodeBlock title={['bash','sh','shell'].includes(lang)?'terminal':lang || 'text'} code={code.children[0].value.trimEnd()} locale={locale} />
    },
  }
  return <div className="air-text"><Markdown skipHtml components={render} remarkPlugins={[remarkGfm]}>{text}</Markdown></div>
})

const Book = memo(function Book({text,locale,doc}: Props & {text:string}) {
  const t=useMemo(()=>aiLabels(locale),[locale])
  const l=useMemo(()=>labels(locale),[locale])
  const words=UI[locale].docs
  const book=doc==='llms-full'
  const [query,setQuery]=useState('')
  const [active,select]=useState(0)
  const params={locale:localeParam(locale),document:doc}
  const navigate=useNavigate()
  const chapter=useLocation({select:l=>Number((l.search as {chapter?:unknown}).chapter) || 0})
  const parts=useMemo(()=>splitDocument(text,book),[text,book])
  const current=book ? parts[chapter] ?? parts[0] : parts[0]
  const items=useMemo(()=>book ? parts : parts.slice(1),[book,parts])
  const selected=book ? current?.index : active
  const searchEntries=useMemo(()=>items.map(p=>createReaderSearchEntry(p.title+' '+p.body,locale)),[items,locale])
  const term=useMemo(()=>createReaderSearchQuery(query,locale),[query,locale])
  const visible=useMemo(()=>term ? items.filter((_,i)=>matchesReaderSearch(searchEntries[i],term)) : items,[items,searchEntries,term])
  const sections=useMemo(()=>!book && items.map(p=><section key={p.index} id={'part-'+p.index} data-index={p.index}>
    <h2>{p.title}</h2>
    <RichText text={p.body.replace(/\nSource: \/[^\n]+\s*$/,'')} locale={locale} />
  </section>),[book,items,locale])
  useEffect(()=>{
    if (book) return
    const nodes=document.querySelectorAll<HTMLElement>('.air-article > section')
    // Ordered headings allow locating the active section without measuring every row.
    let frame=0
    function track() {
      frame=0
      if(window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-3) return select(nodes.length)
      let low=0,high=nodes.length
      while(low<high){
        const mid=(low+high)>>>1
        if(nodes[mid].getBoundingClientRect().top<130)low=mid+1
        else high=mid
      }
      select(Math.max(1,low))
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(track)}
    const hash=window.location.hash.slice(1)
    if (/^part-\d+$/.test(hash)) document.getElementById(hash)?.scrollIntoView()
    track()
    window.addEventListener('scroll',schedule,{passive:true})
    window.addEventListener('resize',schedule)
    return ()=>{window.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);cancelAnimationFrame(frame)}
  },[book,parts])
  if (!current) return <p role="alert">{t.failed}</p>
  const link = (p:Part,go?:string) => {
    const title=go ? <><small>{go}</small>{p.title}</> : p.title
    const step=selected===p.index ? 'location' : undefined
    return book ? <Link key={p.index} to="/{-$locale}/ai/$document" params={params} search={{chapter:p.index||undefined}}
      aria-current={step} resetScroll>{title}</Link>
      : <a key={p.index} href={'#part-'+p.index} aria-current={step}>{title}</a>
  }
  return <div className="air-body">
    <aside>
      <div className="air-toc">
        <GlassInput value={query} onValueChange={setQuery} clearLabel={l.clear} placeholder={t.find}
          className="w-full" aria-label={t.find} start={<HugeiconsIcon icon={Search01Icon} size={16} />}
          optics={searchOptics} />
        <h2>{t.contents}<span>{visible.length}</span></h2>
        <SwanSelect aria-label={t.contents} value={visible.some(p=>p.index===selected)?selected:''}
          onValueChange={value=>{
            const index=Number(value)
            if (book) void navigate({to:'/{-$locale}/ai/$document',params,search:{chapter:index||undefined}})
            else window.location.hash='part-'+index
          }}>
          <option value="" disabled>{visible.length ? t.contents : l.empty}</option>
          {visible.map(p=><option key={p.index} value={p.index}>{p.title}</option>)}
        </SwanSelect>
        <nav aria-label={t.contents}>
          {visible.length ? visible.map(p=>link(p)) : <p>{l.empty}</p>}
        </nav>
      </div>
    </aside>
    <article className="air-article">
      {book && <h2>{current.title}</h2>}
      <RichText text={current.body} locale={locale} />
      {sections}
      <div className="air-steps">
        {book && current.index>0 && link(parts[current.index-1],words.prev)}
        {book && current.index<parts.length-1 && link(parts[current.index+1],words.next)}
        {!book && <a href="#content">{words.backToTop}</a>}
      </div>
    </article>
  </div>
})

export function AIReader({locale,doc}:Props) {
  const t=aiLabels(locale)
  const name=rawFile(doc,locale)
  const [file,setFile]=useState<string|null>(null)
  const [attempt,retry]=useState(0)
  const [feedback,show]=useState('')
  const timer=useRef<number>(undefined)
  useEffect(()=>()=>window.clearTimeout(timer.current),[])
  useEffect(()=>{
    const ctrl=new AbortController()
    fetch(readingFile(doc,locale),{signal:ctrl.signal}).then(r=>r.ok ? r.text() : Promise.reject())
      .then(text=>{
        if (!text.startsWith('# ')) throw Error()
        if (!ctrl.signal.aborted) setFile(location.protocol==='https:'
          ? text.replaceAll('https://liquidglass.onemorethink.dev/r/',location.origin+'/r/') : text)
      }).catch(()=>{if(!ctrl.signal.aborted) setFile('')})
    return ()=>ctrl.abort()
  },[doc,locale,attempt])
  async function copy() {
    if (!file) return
    try {
      await navigator.clipboard.writeText(file)
      show(UI[locale].code.copied)
    } catch { show(labels(locale).copyFailed) }
    window.clearTimeout(timer.current)
    timer.current=window.setTimeout(()=>show(''),1800)
  }
  return <main className={column+' air'}>
    <header className="air-header">
      <a className="air-parent" href={localizedPath('/docs/ai',locale)}>
        <HugeiconsIcon icon={ArrowLeft02Icon} size={16} />{UI[locale].nav.ai}
      </a>
      <div className="air-heading">
        <h1 className="font-display">{t[doc]}</h1>
        <GlassButtonGroup size="sm" className="air-actions bg-surface text-foreground dark:bg-neutral-800" aria-label={t[doc]}>
          <GlassButtonGroupItem asChild>
            <a href={name} data-swan-hint={name} target="_blank" rel="noreferrer">{t.raw}<HugeiconsIcon icon={ArrowUpRight01Icon} size={14}/></a>
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem disabled={!file} onClick={copy} aria-label={t.copyAll}>
            <HugeiconsIcon icon={CopyIcon} size={14}/><span>{feedback || t.copyAll}</span>
          </GlassButtonGroupItem>
        </GlassButtonGroup>
        <span className="sr-only" role="status">{feedback}</span>
      </div>
      <nav aria-label={UI[locale].nav.ai}>
        {readerPages.map(key=><Link key={key} to="/{-$locale}/ai/$document" params={{locale:localeParam(locale),document:key}}
          aria-current={key===doc?'page':undefined}>{t[key]}</Link>)}
      </nav>
    </header>
    {file===null ? <div className="air-wait" aria-busy="true">…</div>
      : file ? <Book text={file} locale={locale} doc={doc}/>
        : <div className="air-wait" role="alert"><p>{t.failed}</p>
          <GlassButton size="sm" onClick={()=>{setFile(null);retry(n=>n+1)}}>{labels(locale).retry}<HugeiconsIcon icon={ArrowRight02Icon} size={14}/></GlassButton></div>}
  </main>
}
