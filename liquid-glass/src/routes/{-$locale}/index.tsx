import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { HugeiconsIcon } from '@hugeicons/react'
import { AiChat02Icon, ArrowRight02Icon, ArrowUpRight01Icon, BrowserIcon, CompassIcon, Fire02Icon, Layers01Icon, UploadSquare01Icon } from '@hugeicons/core-free-icons'
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import { GlassSlideToConfirm } from '@/components/liquid-glass/glass-slide-to-confirm'
import { CATALOG } from '@/docs/directory'
import { FrameSection, GitHubMark, column } from '#/site/chrome'
import { DocLink } from '#/site/links'
import { ENTERED_KEY, GLASS_AUTHOR, GLASS_PROJECT, REPO_URL, brand, localeFromParam, localeParam, type Locale } from '#/site/i18n'
import { staticShareHead } from '#/site/share-head'
import { UI, inspirationLabel, sitesLabel } from '#/site/ui'
import { homeCopy } from '#/site/home-copy'
import { words } from '#/site/space/words'
import { localizedPath, onlinePath } from '#/site/i18n'
import { usePublication } from '#/site/publication'
import { HomeFilm } from '#/site/home-film'
import { SwanArtwork } from '#/site/swan/Artwork'
import '#/site/home.css'

export const Route = createFileRoute('/{-$locale}/')({
  head: ({ params }) => {
    const locale = localeFromParam(params.locale) ?? 'zh'
    const t = homeCopy(locale)
    const head = staticShareHead({ path: '/', title: brand(locale) + ' · ' + t.label, description: t.subtitle }, locale)
    return {
      meta: [
        ...head.meta,
        { name: undefined, 'script:ld+json': { '@context': 'https://schema.org', '@type': 'WebSite', name: brand(locale), inLanguage: locale, description: t.subtitle } },
      ],
      links: head.links,
    }
  },
  component: Home,
})

const HomeEdit = lazy(() => import('#/site/space/feature').then(module => ({ default: module.HomeEdit })))

/** A below-the-fold slot keeps the same silhouette while its bundle and data
 * arrive, and only starts loading after the visitor scrolls toward it. */
function HomeEditFallback() {
  return <FrameSection inner="ed-home home-edit-pending" aria-hidden="true">
    <div className="ed-top">
      <div>
        <span className="home-edit-skel home-edit-heading" />
      </div>
      <span className="home-edit-skel home-edit-all" />
    </div>
    <div className="sw-grid">
      {[0, 1, 2].map(i => <div className="sw-card home-edit-card" key={i}>
        <div className="sw-cover home-edit-cover" />
        <div className="sw-caption">
          <div><span className="home-edit-skel home-edit-title" /><span className="home-edit-skel home-edit-meta" /></div>
          <span className="home-edit-skel home-edit-save" />
        </div>
      </div>)}
    </div>
  </FrameSection>
}

function DeferredHomeEdit({ locale }: { locale: Locale }) {
  const slot = useRef<HTMLDivElement>(null)
  const [show, setShow] = useState(false)
  const [filled, setFilled] = useState(false)
  const [reserve, setReserve] = useState<number>()
  useEffect(() => {
    const host = slot.current
    if (!host) return
    if (!('IntersectionObserver' in window)) { setShow(true); return }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      setShow(true)
      observer.disconnect()
    }, { rootMargin: '0px 0px -56px 0px' })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const host = slot.current
    if (!host || filled || reserve !== undefined) return
    setReserve(Math.ceil(host.getBoundingClientRect().height))
  }, [filled, reserve])
  useEffect(() => {
    if (!show || !slot.current) return
    const host = slot.current
    const check = () => { if (host.querySelector('#editors')) setFilled(true) }
    const observer = new MutationObserver(check)
    observer.observe(host, { childList: true, subtree: true })
    check()
    return () => observer.disconnect()
  }, [show])
  return <div ref={slot} className="home-edit-slot" data-show={show || undefined}
    data-filled={filled || undefined} style={!filled && reserve ? { minHeight: reserve } : undefined}>
    {show ? <Suspense fallback={<HomeEditFallback />}><HomeEdit locale={locale} /></Suspense> : <HomeEditFallback />}
  </div>
}

const cell = 'flex flex-col items-center justify-center gap-4 border-rail px-3 py-10 text-center text-body font-medium text-foreground hover:bg-muted/50 sm:py-16'
const icon = 'size-8 text-muted-foreground sm:size-10'

/** Entrance delay (and, for blocks, a shorter rise than the 20% the h1 lines use). */
const at = (d: number, rise?: string) => ({ '--d': `${d}s`, ...(rise ? { '--rise': rise } : {}) }) as CSSProperties


function Home() {
  const { locale } = Route.useRouteContext()
  const { hidden } = usePublication()
  const t = UI[locale]
  const copy = homeCopy(locale)
  const community = words(locale)
  const p = { locale: localeParam(locale) }
  const router = useRouter()

  // A live swan during the gesture, then the original glass wave at the waterline.
  // Both renderers load after the critical path, or as soon as the control is touched.
  const swan = useRef<HTMLDivElement>(null)
  const slide = useRef<HTMLDivElement>(null)
  const flight = useRef<{ fly: () => {x:number;y:number} | undefined; cancel: () => void; close: () => void } | null>(null)
  const flightBoot = useRef<Promise<void> | null>(null)
  const startFlight = useCallback(() => {
    if (flightBoot.current) return flightBoot.current
    const pill = slide.current?.querySelector<HTMLElement>('[role="slider"]')
    const host = swan.current
    if (!pill || !host) return Promise.resolve()
    flightBoot.current = import('#/site/swan/flight').then(({ attachFlight }) => {
      if (!host.isConnected || !pill.isConnected) return
      flight.current = attachFlight(host, pill)
    }).catch(() => { flightBoot.current = null })
    return flightBoot.current
  }, [])
  const loadTurn = useCallback(() => Promise.all([
    import('@/components/liquid-glass/glass-sweep'),
    import('#/site/landing-turn'),
  ]), [])
  const warm = useCallback(() => { void startFlight(); void loadTurn() }, [loadTurn, startFlight])
  useEffect(() => {
    const pill = slide.current?.querySelector<HTMLElement>('[role="slider"]')
    if (!pill) return
    const events = ['pointerenter', 'pointerdown', 'focusin']
    for (const name of events) pill.addEventListener(name, warm, { passive: true })
    let timer = 0
    const schedule = () => { timer = window.setTimeout(warm, 1200) }
    if (document.readyState === 'complete') schedule()
    else window.addEventListener('load', schedule, { once: true })
    return () => {
      for (const name of events) pill.removeEventListener(name, warm)
      window.removeEventListener('load', schedule)
      window.clearTimeout(timer)
      flight.current?.close()
      flight.current = null
      flightBoot.current = null
    }
  }, [warm])
  const openGallery = async () => {
    const gallery = { to: '/{-$locale}/components', params: p } as const
    const loaded = router.preloadRoute(gallery).catch(() => {})
    const [turns] = await Promise.all([loadTurn(), startFlight()])
    const [{ sweepFrom, sweepPage }, { LANDING_TURN }] = turns
    const pill = slide.current?.querySelector<HTMLElement>('[role="slider"]')
    const water = flight.current?.fly()
    const work = Promise.all([loaded, new Promise(resolve => window.setTimeout(resolve, water ? 500 : 260))])
    const change = () => { if (slide.current) void router.navigate(gallery) }
    if (pill && water) {
      const origin = sweepFrom(pill, LANDING_TURN.from)
      const tune = { ...LANDING_TURN.tune, gather: 500, beat: 220, wave: { anticipation: 0.06 } }
      if (sweepPage({ ...origin, at: water, under: null, colors: LANDING_TURN.colors, tune, work, change })) return work
    }
    await work
    window.setTimeout(change, 220)
  }

  // The entrance plays once per session; afterwards (and on the way back) the page is just there.
  useEffect(() => {
    const id = window.setTimeout(() => {
      document.documentElement.setAttribute('data-entered', '')
      try {
        sessionStorage.setItem(ENTERED_KEY, '1')
      } catch {}
    }, 2800)
    return () => window.clearTimeout(id)
  }, [])

  return (
    // Pulled up under the transparent header, so the rails run to the top of the page.
    <main className="-mt-16">
      {/* ── Hero: one promise, then the glass ── */}
      <section className="home-hero relative overflow-hidden">
        <div className={`${column} bg-background`}>
          {/* The hero fills the first screen, its promise and its slide in the middle. */}
          <div className="home-stage relative flex min-h-svh flex-col items-center justify-center px-4 text-center sm:px-5">
            <div ref={swan} className="home-swan enter" aria-hidden="true" style={at(0.12, '10px')}>
              <SwanArtwork hero />
            </div>
            {/* One line from sm up, sized to the viewport; phones wrap it. */}
            <h1 className="font-display text-[46px] leading-[1.0] tracking-[-0.015em] text-balance text-foreground sm:text-[clamp(46px,7.2vw,104px)]">
              {/* Padding keeps the blur of the entrance from being clipped. */}
              <span className="enter -m-6 block p-6" style={at(0.4)}>
                <span className="inline-block">{copy.title[0]}</span>{locale === 'zh' || locale === 'ja' ? '' : ' '}<span className="inline-block">{copy.title[1]}</span>
              </span>
            </h1>
            <p className="enter mt-6 max-w-[40ch] text-lead leading-relaxed text-balance text-muted-foreground sm:text-[19px]" style={at(0.6, '12px')}>
              {locale === 'zh' ? copy.subtitle.split(/(?<=，)/).map(part => (
                <span className="inline-block" key={part}>{part}</span>
              )) : copy.subtitle}
            </p>
            {/* The glass slide opens the catalogue. */}
            <div ref={slide} className="home-slide enter mt-12 flex w-full justify-center" style={at(0.75, '12px')}>
              {/* Room for the thumb's shadow: the page leans in around this box, not around the track alone.
                  It reaches as far as the held thumb's glass does (about 80 px to the sides, 110 px below
                  at this size): smaller, and the leaning page cuts the shadow off where the slide ends. Above,
                  it stops at the line of text: the light of the thumb as it succeeds reaches further, and
                  fades with the picture of the page, which goes softly over this padding (`roomOf`). */}
              <div data-sweep-keep="" className="-mx-20 -mt-12 -mb-28 box-content w-full max-w-sm rounded-[80px] px-20 pt-12 pb-28">
                <GlassSlideToConfirm size="xl" fill={false} hint={false} pendingLabel={copy.opening} successLabel={copy.opening} onConfirm={openGallery} onConfirmError={() => flight.current?.cancel()}>
                  {copy.slide}
                </GlassSlideToConfirm>
              </div>
            </div>
            <HomeFilm locale={locale} />
          </div>
        </div>
      </section>

      <DeferredHomeEdit locale={locale}/>
      <FrameSection inner="px-6 pt-24 pb-28 sm:pt-28 md:pb-36">
        <h2 className="mx-auto max-w-[32ch] text-center font-display text-[26px] leading-[1.18] tracking-[-0.01em] text-balance sm:text-[36px]">
          <span className="text-foreground">{copy.set}</span>{' '}
          <span className="text-muted-foreground">{copy.detail.replace(GLASS_PROJECT, GLASS_PROJECT.replaceAll(' ', '\u00a0'))}</span>
        </h2>
        <ul className="mx-auto mt-10 flex max-w-[52rem] flex-wrap justify-center gap-x-5 gap-y-2 text-body text-muted-foreground">
          {CATALOG.filter(page => !hidden.has(page.slug)).map((page) => (
            <li key={page.slug}>
              <DocLink page={page} locale={locale} className="transition-colors duration-150 hover:text-foreground">
                {page.title[locale]}
              </DocLink>
            </li>
          ))}
          <li>
            <Link to="/{-$locale}/components" params={p} className="group inline-flex items-center gap-1 text-foreground">
              {t.nav.allComponents}
              <HugeiconsIcon icon={ArrowRight02Icon} aria-hidden className="size-4 motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover:translate-x-0.5" />
            </Link>
          </li>
        </ul>
        <div id="liquid-glass" className="mt-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center text-ui text-muted-foreground">
          <a className="inline-flex items-center gap-1.5 text-foreground hover:underline" href={REPO_URL} rel="noreferrer" target="_blank">
            <GitHubMark />{GLASS_PROJECT}<HugeiconsIcon icon={ArrowUpRight01Icon} aria-hidden size={14} />
          </a>
          <span>© {GLASS_AUTHOR} · MIT</span>
          <Link className="hover:text-foreground" to="/{-$locale}/sponsors" params={p}>{t.sponsors.title} →</Link>
        </div>
      </FrameSection>
      <FrameSection inner="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <Link to="/{-$locale}/components" params={p} className={cell}>
          <HugeiconsIcon icon={Layers01Icon} aria-hidden className={icon} />{t.nav.components}
        </Link>
        <Link to="/{-$locale}/sites" params={p} className={cell + ' border-l'}>
          <HugeiconsIcon icon={BrowserIcon} aria-hidden className={icon} />{sitesLabel[locale]}
        </Link>
        <Link to="/{-$locale}/inspiration" params={p} className={cell + ' border-t sm:border-t-0 sm:border-l'}>
          <HugeiconsIcon icon={CompassIcon} aria-hidden className={icon} />{inspirationLabel[locale]}
        </Link>
        <a href={onlinePath(localizedPath('/community?tab=hot',locale))} className={cell + ' border-t border-l sm:border-l-0 lg:border-t-0 lg:border-l'}>
          <HugeiconsIcon icon={Fire02Icon} aria-hidden className={icon} />{community.hot}
        </a>
        <a href={onlinePath('/dashboard#new')} className={cell + ' border-t sm:border-l lg:border-t-0'}>
          <HugeiconsIcon icon={UploadSquare01Icon} aria-hidden className={icon} />{community.newWork}
        </a>
        <Link to="/{-$locale}/docs/$slug" params={{ ...p, slug: 'ai' }} className={cell + ' border-t border-l lg:border-t-0'}>
          <HugeiconsIcon icon={AiChat02Icon} aria-hidden className={icon} />{t.nav.ai}
        </Link>
      </FrameSection>
    </main>
  )
}
