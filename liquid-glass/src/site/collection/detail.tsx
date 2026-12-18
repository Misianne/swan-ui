import { Link, useHydrated, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft02Icon, ArrowUpRight01Icon, ComputerIcon, SmartPhone01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { DEMOS } from '@/docs/demos'
import { ItemActions } from './item-actions'
import { column } from '../chrome'
import { usePublication } from '../publication'
import { CodeBlock, InstallCommand } from '../code'
import { localeParam, type Locale } from '../i18n'
import { UI } from '../ui'
import { Related } from './related'
import { EntryCards } from './cards'
import { GlassCredit } from './glass-credit'
import { collection, sectionOf, type Entry } from './catalog'
import { CommunityPreview } from './community-preview'
import { communityCode } from './community-code'
import { collectionCard, labels } from './labels'
import { ShareHead } from '../share-head'
import { ScenePreview } from './scene-preview'
import { DevicePreview } from './device-preview'
import { SitesReturn } from './site-return'
import './collection.css'

type Props = { entry: Entry; locale: Locale }

function linked(entry: Entry, hidden: ReadonlySet<string>) {
  return collection.filter(e => {
    if (hidden.has(e.id)) return false
    if (e.kind === 'glass') {
      if (entry.kind === 'scene') return entry.scene.related.includes(e.slug)
      return entry.kind === 'community' && entry.sample.related.includes(e.slug)
    }
    if (e.kind === 'community') {
      if (entry.kind === 'scene') return e.sample.scene === entry.slug
      return entry.kind === 'glass' && e.sample.related.includes(entry.slug)
    }
    if (entry.kind === 'community') return e.slug === entry.sample.scene
    return entry.kind === 'glass' && e.scene.related.includes(entry.slug)
  })
}

function Flow({ entry, locale }: { entry: Extract<Entry, { kind: 'scene' }>; locale: Locale }) {
  const [step, setStep] = useState(0)
  const { scene } = entry
  const t = labels(locale)
  return <>
    <div className="sw-walk">
      <div className="sw-art" aria-hidden><ScenePreview key={step} slug={scene.slug} locale={locale} step={step} /></div>
      <div className="sw-steps">
        <h2>{t.steps}</h2>
        <GlassTabs orientation="vertical" aria-label={t.steps} value={String(step)}
          onValueChange={value => setStep(Number(value))}
          options={scene.steps.map((s, i) => ({
            value: String(i),
            label: <span className="sw-step"><span>{i + 1}</span>{s[locale]}</span>,
          }))} />
      </div>
    </div>
    <div className="sw-row">
      <a className="sw-link" href={scene.url} target="_blank" rel="noreferrer">{t.mobbin}<HugeiconsIcon icon={ArrowUpRight01Icon} size={15} /></a>
      <p>{t.notice}</p>
    </div>
  </>
}

function Playground({ entry, locale }: { entry: Exclude<Entry, {kind: 'scene'}>; locale: Locale }) {
  const [mode, setMode] = useState<'preview' | 'code'>('preview')
  const navigate = useNavigate()
  const search = useLocation({ select: location => location.search }) as Record<string, unknown>
  const [wide, setWide] = useState(false)
  const phone = wide && search.preview === 'phone'
  const setPhone = (show: boolean) => {
    if (show === phone) return
    const next = { ...search }
    if (show) next.preview = 'phone'
    else delete next.preview
    void navigate({ to: '.', search: next, state: true, replace: true, resetScroll: false })
  }
  const [actual, setActual] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const restoreWideFocus = useRef(false)
  useEffect(() => {
    const compact = window.matchMedia('(max-width: 570px)')
    const reset = () => {
      setWide(!compact.matches)
      if (compact.matches) setActual(false)
    }
    reset()
    compact.addEventListener('change', reset)
    return () => compact.removeEventListener('change', reset)
  }, [])
  useEffect(() => {
    if (!phone || mode !== 'preview' || actual || !stage.current) return
    const target = stage.current
    const box = target.getBoundingClientRect()
    if (box.bottom > innerHeight - 12 || box.top < 78) {
      target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }
  }, [phone, mode, actual])
  useLayoutEffect(() => {
    if (phone || !restoreWideFocus.current) return
    restoreWideFocus.current = false
    if (!wide || mode !== 'preview' || typeof document === 'undefined') return
    const active = document.activeElement
    if (active && active !== document.body) return
    const control = stage.current?.querySelector<HTMLElement>('.sw-width [role="radio"][aria-checked="true"], .sw-width [aria-checked="true"], .sw-width [role="radio"]')
    if (control && control.offsetWidth > 0 && control.offsetHeight > 0) {
      control.focus({ preventScroll: true })
    }
  }, [phone, wide, mode])
  const t = labels(locale)
  const terms = UI[locale].code
  const demo = entry.kind === 'glass' ? DEMOS[entry.doc.hero!] : null
  const Demo = demo?.components[locale]
  const source = demo ? demo.source : communityCode(entry.slug)
  const sample = entry.kind === 'community' ? entry.sample : null
  const p = { locale: localeParam(locale), slug: entry.slug }
  return <>
    <div className="sw-stage" ref={stage} data-actual={actual && phone || undefined}>
      <div className="sw-tools">
        <GlassTabs size="sm" aria-label={terms.example} options={[{ value: 'preview', label: terms.preview }, { value: 'code', label: terms.code }]}
          value={mode} onValueChange={setMode} />
        {mode === 'preview' && wide && <div className="sw-width">
          {phone && <>
            <span className="sw-viewport-size">390 × 844</span>
            <GlassButton size="sm" className="sw-viewport-scale" aria-pressed={actual}
              aria-label={actual ? t.deviceFit : t.deviceSize} data-swan-hint={actual ? t.deviceFit : t.deviceSize}
              onClick={() => setActual(value => !value)}>
              {actual ? <svg aria-hidden width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2v4H2m10-4v4h4M6 16v-4H2m10 4v-4h4" /></svg> : '1:1'}
            </GlassButton>
          </>}
          <GlassTabs size="sm" aria-label={terms.preview} value={phone ? 'phone' : 'wide'}
            onValueChange={value => { setPhone(value === 'phone'); setActual(false) }}
            options={(['wide', 'phone'] as const).map(value => ({
              value, 'aria-label': t[value],
              label: <span data-swan-hint={t[value]}><HugeiconsIcon icon={value === 'phone' ? SmartPhone01Icon : ComputerIcon} size={18} aria-hidden /></span>,
            }))} />
        </div>}
      </div>
      <div hidden={mode !== 'preview'} className="sw-preview-pair" data-compare={phone || undefined}>
        <div className="sw-display" data-kind={entry.kind} role="group" aria-label={phone ? t.wide : terms.preview}>
          {Demo ? <Demo /> : <CommunityPreview slug={entry.slug} locale={locale} />}
        </div>
        {phone && <DevicePreview key={locale + entry.id} locale={locale} kind={entry.kind}
          demo={entry.kind === 'glass' ? entry.doc.hero! : entry.slug}
          title={entry.title[locale] + ' · ' + t.phone} onExit={restore => { restoreWideFocus.current = !!restore; setPhone(false) }} />}
      </div>
      {mode === 'code' && <div className="sw-code"><CodeBlock code={source} locale={locale} bare /></div>}
    </div>
    {sample ? (
      <div className="sw-row">
        <p>{sample.reference?t.study:t.usage}</p>
        <a className="sw-link" target="_blank" href={sample.source} rel="noreferrer">{sample.reference?sample.reference+' · '+t.reference:t.source}<HugeiconsIcon icon={ArrowUpRight01Icon} size={15} /></a>
        {sample.page && <a className="sw-link" target="_blank" href={sample.page} rel="noreferrer">21st.dev<HugeiconsIcon icon={ArrowUpRight01Icon} size={15} /></a>}
      </div>
    ) : <>
      <div className="sw-row">
        <Link className="sw-link" to="/{-$locale}/docs/$slug" params={p}>{t.docs} →</Link>
      </div>
      <InstallCommand item={entry.slug} locale={locale} />
    </>}
  </>
}

export function Detail({ entry, locale }: Props) {
  const t = labels(locale)
  const router = useRouter()
  const hydrated = useHydrated()
  const fromSites = useLocation({ select: location => location.state.fromSites })
  const backToSites = hydrated && fromSites && entry.kind === 'community'
  const section = sectionOf(entry)
  const { hidden, revision } = usePublication()
  const card = collectionCard(section, locale, entry)
  const available = !hidden.has(entry.id) && (!hydrated || revision !== undefined)
  const related = linked(entry, hidden)
  const ideas = related.filter(e => e.kind === 'scene')
  const components = related.filter(e => e.kind !== 'scene').reverse()
  return <main className={column + ' sw-detail'} data-unlisted={hidden.has(entry.id) || undefined}>
    <ShareHead value={available ? card : collectionCard(section, locale)} locale={locale} unlisted={hidden.has(entry.id)} />
    <div className="sw-content">
      {backToSites ? <SitesReturn locale={locale} /> : (
        <Link className="sw-link" to={section === 'components' ? '/{-$locale}/components' : '/{-$locale}/inspiration'}
          params={{ locale: localeParam(locale) }}
          onClick={e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
            const previous = router.latestLocation.state
            if (previous.fromGallery === section && router.history.canGoBack()) {
              e.preventDefault()
              router.history.back()
            }
          }}>
          <HugeiconsIcon icon={ArrowLeft02Icon} size={16} />{t[section]}
        </Link>
      )}
      {hidden.has(entry.id) ? <p role="status" className="sw-none">{t.unlisted}</p> : <>
        <header>
          <div className="sw-heading">
            <h1 className="font-display">{entry.title[locale]}</h1>
            <ItemActions id={entry.id} locale={locale} title={entry.title[locale]}
              example={entry.kind==='glass'?DEMOS[entry.doc.hero!].source:undefined} />
          </div>
          {entry.kind === 'glass' ? <GlassCredit locale={locale} /> :
            <p className="sw-author">{entry.kind === 'community' ? entry.sample.author + ' · ' + entry.sample.license : t[entry.scene.platform]}</p>}
          <p className="sw-desc">{card.description}</p>
        </header>
        {entry.kind === 'scene' ? <Flow entry={entry} locale={locale} /> : <Playground entry={entry} locale={locale} />}
        <Related key={entry.id} id={entry.id} locale={locale} fallback={<>
        {components.length > 0 && <section className="sw-related">
          <h2>{entry.kind === 'scene' ? t.use : t.related}</h2>
          <EntryCards entries={components} locale={locale} />
        </section>}
        {ideas.length > 0 && <section className="sw-related">
          <h2>{t.ideas}</h2>
          <EntryCards entries={ideas} locale={locale} />
        </section>}
        </>}/>
      </>}
    </div>
  </main>
}
