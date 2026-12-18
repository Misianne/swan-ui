import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import { HugeiconsIcon } from '@hugeicons/react'
import { MenuIcon, MoonStarIcon, Sun01Icon, XIcon } from '@hugeicons/core-free-icons'
import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react'

import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
} from '@/components/ui/navigation-menu'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { CATALOG, PAGES, SOON } from '@/docs/directory'
import { usePublication } from './publication'
import { cn } from '@/lib/utils'

import { Rivets, Wordmark, column } from './chrome'
import { brand, LOCALE_KEY, localeParam, localizedPath, type Locale } from './i18n'
import { DocLink, exactActive } from './links'
import { turnTheme, useTheme, warmTheme } from './theme'
import { communityName } from './space/model'
import { UI, inspirationLabel, sitesLabel } from './ui'

import { AccountButton } from './account'
import { PreferenceContent, PreferenceTriggers, TypographyPanel, useCompactTheme } from './typography-menu'
import { pickSitesLocaleSwitchState } from './collection/site-return-state'
import {
  GlassDropdownMenu,
} from '@/components/liquid-glass/glass-dropdown-menu'

type MenuId = 'docs'
type Section = MenuId | 'components' | 'community' | 'inspiration' | 'sites' | 'ai' | null

function sectionFor(path: string): Section {
  if (/\/docs\/ai\/?$|\/ai\//.test(path)) return 'ai'
  if (/\/community(?:\/|$)/.test(path)) return 'community'
  if (/\/sites(?:\/|$)/.test(path)) return 'sites'
  if (/\/inspiration(?:\/|$)/.test(path)) return 'inspiration'
  if (/\/components(?:\/|$)/.test(path) || CATALOG.some((x) => path.endsWith(`/docs/${x.slug}`))) return 'components'
  if (/\/(?:docs|changelog)(?:\/|$)/.test(path)) return 'docs'
  return null
}

function LanguageMenu({ locale }: { locale: Locale }) {
  const navigate = useNavigate()
  const router = useRouter()
  const t = UI[locale].lang
  const narrow = useCompactTheme()
  const [typography, showType] = useState(false)
  function switchTo(next: Locale) {
    try { localStorage.setItem(LOCALE_KEY, next) } catch {}
    const current = router.latestLocation
    const state = pickSitesLocaleSwitchState(current.pathname, current.search, current.state)
    void navigate({
      to: '.',
      params: (old) => ({ ...old, locale: localeParam(next) }),
      search: true,
      hash: true,
      resetScroll: false,
      ...(state ? { state } : {}),
    })
  }
  return (
    <GlassDropdownMenu tempo="quick" onPayloadChange={panel => showType(panel === 'type')}>
      <GlassButtonGroup size="sm" tempo="quick" aria-label={`${t.label} · ${UI[locale].typography.label} · ${UI[locale].theme.label}`}
        className="bg-surface text-foreground">
        <PreferenceTriggers locale={locale} />
        {!narrow && <GlassButtonGroupSeparator className="max-[336px]:hidden" />}
        {!narrow && <ThemeToggle locale={locale} compact />}
      </GlassButtonGroup>
      <PreferenceContent locale={locale} typography={typography} onLanguage={switchTo} />
    </GlassDropdownMenu>
  )
}

function ThemeToggle({ locale, compact = false }: { locale: Locale; compact?: boolean }) {
  const [theme] = useTheme()
  return (
    <GlassButtonGroupItem className={cn('w-8 px-0! [&_svg]:size-4! [&_svg]:pointer-events-none',compact && 'max-[336px]:hidden!')}
      onPointerEnter={warmTheme}
      onFocus={warmTheme}
      onClick={(event) => turnTheme(theme === 'dark' ? 'light' : 'dark', event.currentTarget)}
      aria-label={UI[locale].theme.dark}
      aria-pressed={theme === 'dark'}
    >
      <HugeiconsIcon icon={Sun01Icon} className="dark:hidden" />
      <HugeiconsIcon icon={MoonStarIcon} className="hidden dark:block" />
    </GlassButtonGroupItem>
  )
}

// ── Panel contents ──

const item = 'group flex rounded-lg transition-colors duration-100 hover:bg-muted hover:duration-0'

function DocsPanel({ locale, workspace }: { locale: Locale; workspace: boolean }) {
  const t = UI[locale]
  const start = PAGES.filter((p) => p.group === 'start')
  return (
    <div className="flex w-[min(520px,calc(100vw-2rem))] flex-col gap-1 p-2">
      <ul className="flex flex-col gap-0.5">
        {start.map((p) => (
          <li key={p.slug}>
            <NavigationMenuLink asChild>
              <DocLink reloadDocument={workspace} page={p} locale={locale} className={`${item} flex-col gap-1 px-3 py-2.5`}>
                <span className="text-ui leading-none font-medium text-foreground">{p.title[locale]}</span>
                <span className="text-ui leading-snug text-muted-foreground">{p.description[locale]}</span>
              </DocLink>
            </NavigationMenuLink>
          </li>
        ))}
        <li>
          <NavigationMenuLink asChild>
            <Link to="/{-$locale}/changelog" params={{ locale: localeParam(locale) }} activeOptions={exactActive} reloadDocument={workspace} className={`${item} flex-col gap-1 px-3 py-2.5`}>
              <span className="text-ui leading-none font-medium text-foreground">{t.changelog.title}</span>
              <span className="text-ui leading-snug text-muted-foreground">{t.changelog.description}</span>
            </Link>
          </NavigationMenuLink>
        </li>
      </ul>
      {/* The line is the wrapper's, not the link's: on the rounded link it bent at both ends. */}
      <div className="border-t border-border pt-1">
        <NavigationMenuLink asChild>
          <a href={localizedPath('/ai/llms',locale)} className={`${item} items-center justify-between gap-3 px-3 py-2.5`}>
            <span className="font-mono text-caption text-foreground">llms.txt</span>
            <span className="text-ui text-muted-foreground">{t.nav.llms}</span>
          </a>
        </NavigationMenuLink>
      </div>
    </div>
  )
}

// ── Dock ──

/** Where the highlight sits; null until the pointer or focus first reaches the dock. */
type Hl = { x: number; w: number; instant: boolean }

export function Dock({ locale, section, workspace = false }: { locale: Locale; section: Section; workspace?: boolean }) {
  const t = UI[locale].nav
  const p = { locale: localeParam(locale) }
  const [value, setValue] = useState('')
  const [hl, setHl] = useState<Hl | null>(null)
  const [pointerIn, setPointerIn] = useState(false)
  const [focusIn, setFocusIn] = useState(false)
  const triggers = useRef<Partial<Record<MenuId, HTMLButtonElement | null>>>({})

  // The highlight shows while the pointer or focus is on the dock, or a menu is open.
  const shown = !!hl && (pointerIn || focusIn || value !== '')
  const shownRef = useRef(shown)
  shownRef.current = shown

  // Items are positioned against the list, so offsetLeft is where the highlight slides to. It
  // jumps there instead when it was hidden.
  const moveTo = useCallback((el: HTMLElement | null | undefined) => {
    if (!el) return
    const x = el.offsetLeft, w = el.offsetWidth, instant = !shownRef.current
    setHl(previous => previous?.x === x && previous.w === w && previous.instant === instant ? previous : { x, w, instant })
  }, [])

  const follow = {
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') moveTo(e.currentTarget)
    },
    onFocus: (e: FocusEvent<HTMLElement>) => moveTo(e.currentTarget),
  }

  const trigger = (id: MenuId, label: string) => (
    <NavigationMenuItem value={id}>
      <NavigationMenuTrigger
        ref={(el) => {
          triggers.current[id] = el
        }}
        {...follow}
        aria-current={section === id ? 'true' : undefined}
        className={cn(section === id && 'font-medium text-foreground')}
      >
        {label}
      </NavigationMenuTrigger>
      <NavigationMenuContent>
        <DocsPanel locale={locale} workspace={workspace} />
      </NavigationMenuContent>
    </NavigationMenuItem>
  )

  return (
    <NavigationMenu
      aria-label={t.primary}
      value={value}
      onValueChange={(v) => {
        setValue(v)
        // Opened by a tap or a key: the highlight goes to that trigger too.
        if (v) moveTo(triggers.current[v as MenuId])
      }}
      delayDuration={80}
      onFocus={() => setFocusIn(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocusIn(false)
      }}
    >
      <NavigationMenuList
        onPointerEnter={() => setPointerIn(true)}
        onPointerLeave={() => setPointerIn(false)}
        className="rounded-full border border-border bg-surface/70 p-1 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
      >
        <li
          aria-hidden
          role="presentation"
          className={cn(
            'pointer-events-none absolute inset-y-1 left-0 rounded-full bg-muted shadow-[inset_0_0_0_1px_var(--border)] motion-reduce:transition-opacity',
            hl?.instant ? 'transition-opacity duration-150' : 'transition-[translate,width,opacity] duration-[220ms,220ms,150ms] ease-(--ease-drawer)',
          )}
          style={{ translate: `${hl?.x ?? 0}px 0`, width: hl?.w ?? 0, opacity: shown ? 1 : 0 }}
        />
        {trigger('docs', t.docs)}
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <Link to="/{-$locale}/components" params={p} activeOptions={exactActive} reloadDocument={workspace} {...follow} aria-current={section === 'components' ? 'true' : undefined} className={cn(navigationMenuTriggerStyle(), section === 'components' && 'font-medium text-foreground')}>
              {t.components}
            </Link>
          </NavigationMenuLink>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <Link to="/{-$locale}/sites" params={p} activeOptions={exactActive} reloadDocument={workspace} {...follow} aria-current={section === 'sites' ? 'true' : undefined} className={cn(navigationMenuTriggerStyle(), section === 'sites' && 'font-medium text-foreground')}>
              {sitesLabel[locale]}
            </Link>
          </NavigationMenuLink>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <Link to="/{-$locale}/inspiration" params={p} activeOptions={exactActive} reloadDocument={workspace} {...follow} aria-current={section === 'inspiration' ? 'true' : undefined} className={cn(navigationMenuTriggerStyle(), section === 'inspiration' && 'font-medium text-foreground')}>
              {inspirationLabel[locale]}
            </Link>
          </NavigationMenuLink>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <Link to="/{-$locale}/community" params={p} activeOptions={exactActive} reloadDocument={workspace} {...follow} aria-current={section === 'community' ? 'true' : undefined} className={cn(navigationMenuTriggerStyle(), section === 'community' && 'font-medium text-foreground')}>
              {communityName[locale]}
            </Link>
          </NavigationMenuLink>
        </NavigationMenuItem>
        <NavigationMenuItem>
          <NavigationMenuLink asChild>
            <Link
              to="/{-$locale}/docs/$slug"
              params={{ ...p, slug: 'ai' }}
              activeOptions={exactActive} reloadDocument={workspace}
              {...follow}
              aria-current={section === 'ai' ? 'true' : undefined}
              className={cn(navigationMenuTriggerStyle(), section === 'ai' && 'font-medium text-foreground')}
            >
              {t.ai}
            </Link>
          </NavigationMenuLink>
        </NavigationMenuItem>
      </NavigationMenuList>
    </NavigationMenu>
  )
}

// ── Phone ──

/** The phone menu: a full-screen sheet whose top row repeats the header, so only the menu
 * icon turns into a close icon. Rails run its full height, like the page's. */
export function MobileMenu({ locale, section, workspace = false }: { locale: Locale; section: Section; workspace?: boolean }) {
  const { hidden } = usePublication()
  const t = UI[locale]
  const [open, setOpen] = useState(false)
  const p = { locale: localeParam(locale) }
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  // The sheet exists below the dock's breakpoint only; widening the window closes it.
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 74rem)')
    const close = () => mq.matches && setOpen(false)
    mq.addEventListener('change', close)
    return () => mq.removeEventListener('change', close)
  }, [])

  const row = 'flex h-11 items-center justify-between gap-3 rounded-lg px-3 text-body text-foreground transition-colors duration-150 hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium'
  const group = 'px-3 pb-2 text-caption font-medium text-muted-foreground'
  // Every link closes the sheet on its way out.
  const close = (node: ReactNode, key?: string) => (
    <SheetClose key={key} asChild>
      {node}
    </SheetClose>
  )

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger ref={triggerRef} asChild>
        <GlassButton material="tinted" size="sm" tempo="quick" aria-label={t.nav.menu} className="w-8 p-0! bg-surface text-foreground min-[74rem]:hidden!">
          <HugeiconsIcon icon={MenuIcon} />
        </GlassButton>
      </SheetTrigger>
      <SheetContent
        side="top"
        overlay={false}
        aria-describedby={undefined}
        // Focus lands on the close button, where the menu button was.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          closeRef.current?.focus()
        }}
        // Radix's default focus can scroll the page back to the sticky header.
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          triggerRef.current?.focus({ preventScroll: true })
        }}
        className="bottom-0 border-b-0 min-[74rem]:hidden"
      >
        <SheetTitle className="sr-only">{t.nav.menu}</SheetTitle>
        <div className="border-b border-rail">
          <div className={`${column} flex h-16 items-center gap-1 px-2 min-[370px]:px-4 sm:gap-5 sm:px-6`}>
            <Rivets at={['bl', 'br']} />
            {close(
              <Link to="/{-$locale}" params={p} activeOptions={exactActive} reloadDocument={workspace} aria-label={brand(locale)} className="flex items-center text-foreground">
                <Wordmark locale={locale} />
              </Link>,
            )}
            <GlassButtonGroup className="ml-auto bg-surface text-foreground" size="sm" tempo="quick" aria-label={t.nav.menu}>
              <ThemeToggle locale={locale} />
              <GlassButtonGroupSeparator />
              <SheetClose asChild>
                <GlassButtonGroupItem asChild className="w-8 px-0!">
                  <button ref={closeRef} type="button" aria-label={t.nav.close}><HugeiconsIcon icon={XIcon} /></button>
                </GlassButtonGroupItem>
              </SheetClose>
            </GlassButtonGroup>
          </div>
        </div>
        <div className={`${column} min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-6 pb-10`}>
          <nav aria-label={t.nav.primary} className="flex flex-col gap-7">
            <div className="flex flex-col">
              {close(
                <Link to="/{-$locale}/components" params={p} activeOptions={exactActive} reloadDocument={workspace} aria-current={section === 'components' ? 'true' : undefined} className={cn(row, section === 'components' && 'bg-muted font-medium')}>
                  {t.nav.components}
                </Link>,
              )}
              {close(
                <Link to="/{-$locale}/sites" params={p} activeOptions={exactActive} reloadDocument={workspace} aria-current={section === 'sites' ? 'true' : undefined} className={cn(row, section === 'sites' && 'bg-muted font-medium')}>
                  {sitesLabel[locale]}
                </Link>,
              )}
              {close(
                <Link to="/{-$locale}/inspiration" params={p} activeOptions={exactActive} reloadDocument={workspace} aria-current={section === 'inspiration' ? 'true' : undefined} className={cn(row, section === 'inspiration' && 'bg-muted font-medium')}>
                  {inspirationLabel[locale]}
                </Link>,
              )}
              {close(
                <Link to="/{-$locale}/community" params={p} activeOptions={exactActive} reloadDocument={workspace} aria-current={section === 'community' ? 'true' : undefined} className={cn(row, section === 'community' && 'bg-muted font-medium')}>
                  {communityName[locale]}
                </Link>,
              )}
              {close(
                <Link to="/{-$locale}/docs/$slug" params={{ ...p, slug: 'ai' }} activeOptions={exactActive} reloadDocument={workspace} aria-current={section === 'ai' ? 'true' : undefined} className={cn(row, section === 'ai' && 'bg-muted font-medium')}>
                  {t.nav.ai}
                </Link>,
              )}
            </div>
            <TypographyPanel locale={locale} />
            <div className="flex flex-col">
              <p className={group}>{t.nav.docs}</p>
              {PAGES.filter((x) => x.group === 'start' && x.slug !== 'ai').map((x) =>
                close(
                  <DocLink reloadDocument={workspace} page={x} locale={locale} className={row}>
                    {x.title[locale]}
                  </DocLink>,
                  x.slug,
                ),
              )}
              {close(
                <Link to="/{-$locale}/changelog" params={p} activeOptions={exactActive} reloadDocument={workspace} className={row}>
                  {t.changelog.title}
                </Link>,
              )}
            </div>
            <div className="flex flex-col">
              <p className={group}>{t.nav.components}</p>
              {CATALOG.filter(x => !hidden.has(x.slug)).map((x) =>
                close(
                  <DocLink reloadDocument={workspace} page={x} locale={locale} className={row}>
                    {x.title[locale]}
                  </DocLink>,
                  x.slug,
                ),
              )}
              {SOON.map((x) => (
                <p key={x.slug} className="flex h-11 items-center justify-between gap-3 px-3 text-body text-faint">
                  {x.title[locale]}
                  <span className="text-caption">{t.docs.soon}</span>
                </p>
              ))}
            </div>
          </nav>
        </div>
      </SheetContent>
    </Sheet>
  )
}

// ── Header ──

export function SiteHeader({ locale }: { locale: Locale }) {
  const p = { locale: localeParam(locale) }
  const path = useLocation({ select: (l) => l.pathname })
  const home = /^\/([a-z]{2}\/?)?$/.test(path)
  const section = sectionFor(path.replace(/\/$/, ''))

  // Transparent over the landing hero; a material once the page scrolls under it.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    if (!home) return
    let last: boolean | undefined
    const on = () => {
      const next = window.scrollY > 8
      if (last !== next) {
        last = next
        setScrolled(next)
      }
    }
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [home])
  const solid = scrolled || !home

  return (
    <header className={`sticky top-0 z-40 w-full ${solid ? 'shadow-[0_12px_28px_-22px_rgb(0_0_0/0.28)]' : ''}`}>
      {/* The material is a layer of its own: a backdrop-filter on the header itself would make
          the header the containing block of anything fixed inside it. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 -z-10 transition-[background-color] duration-200 ${
          solid ? 'bg-background/45 backdrop-blur-xl backdrop-saturate-150' : 'bg-transparent'
        }`}
        style={{
          maskImage: 'linear-gradient(to bottom, #000 0%, #000 86%, rgba(0,0,0,.6) 95%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, #000 86%, rgba(0,0,0,.6) 95%, transparent 100%)',
        }}
      />
      {/* The header is part of the frame: its rails are the page's rails, its border the first divider. */}
      <div className={`${column} flex h-16 items-center gap-1 px-2 min-[370px]:px-4 sm:gap-5 sm:px-6`}>
        <Rivets at={['bl', 'br']} />
        <Link to="/{-$locale}" params={p} activeOptions={exactActive} aria-label={brand(locale)} className="flex shrink-0 items-center text-foreground">
          <Wordmark locale={locale} />
        </Link>
        {/* w-max: centred from the middle, the dock would otherwise only get half the bar and
            wrap its labels at tablet widths. */}
        <div className="absolute left-1/2 hidden w-max -translate-x-1/2 min-[74rem]:block">
          <Dock locale={locale} section={section} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1 max-[375px]:gap-0 sm:gap-2">
          <LanguageMenu locale={locale} />
          <AccountButton locale={locale} />
          <MobileMenu locale={locale} section={section} />
        </div>
      </div>
    </header>
  )
}
