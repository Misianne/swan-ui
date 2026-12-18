import swan from '../swan.svg?inline'
import { Link, useHydrated, useLocation } from '@tanstack/react-router'
import { Fragment, type CSSProperties, type ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import { CATALOG, PAGES } from '@/docs/directory'

import { brand, dashboardPath, LOCALES, LOCALE_KEY, REPO_URL, localeParam, localizedPath, onlinePath, type Locale } from './i18n'
import { copyFor } from './space/lex'
import { communityName, workspaceName } from './space/model'
import { words } from './space/words'
import { DocLink, exactActive } from './links'
import { UI, inspirationLabel, sitesLabel } from './ui'
import { OperationsLink } from './account'
import { usePublication } from './publication'
import { SWAN_REPO, sourceHref } from './contribute'
import { pickSitesLocaleSwitchState } from './collection/site-return-state'

// Site chrome is deliberately plain: the glass belongs to the components, not the frame.
// The frame is lines: rails at the column edges, full-bleed dividers, a rivet where they cross.

/** `code` and **bold** inside a docs string. */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('`') ? (
          <code key={i} className="rounded-[5px] border border-border bg-muted px-1 py-px font-mono wrap-anywhere text-[0.86em] text-foreground">
            {p.slice(1, -1)}
          </code>
        ) : p.startsWith('**') ? (
          <strong key={i} className="font-medium text-foreground">
            {p.slice(2, -2)}
          </strong>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  )
}

export function Wordmark({ locale }: { locale: Locale }) {
  return (
    <span className="inline-flex h-10 items-center gap-2 text-foreground max-[400px]:gap-1">
      <img src={swan} width="34" height="34" alt="" className="size-[34px] max-[400px]:size-6 dark:invert" />
      <span className="text-[18px] leading-none font-bold tracking-tight whitespace-nowrap max-[400px]:text-body-sm">{brand(locale)}</span>
    </span>
  )
}

export function GitHubMark({ className = 'size-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

// ── Frame ──

/** The column every page shares, header to footer: 1320px, rails on both sides. The header,
 * the docs shell and every landing section use it, so the lines meet like one drawing. */
export const column = 'relative mx-auto w-[calc(100%-2rem)] max-w-[1320px] border-x border-rail sm:w-[calc(100%-3rem)]'

const rivetAt: Record<'tl' | 'tr' | 'bl' | 'br', CSSProperties> = {
  tl: { left: -0.5, top: -0.5, translate: '-50% -50%' },
  tr: { right: -0.5, top: -0.5, translate: '50% -50%' },
  bl: { left: -0.5, bottom: -0.5, translate: '-50% 50%' },
  br: { right: -0.5, bottom: -0.5, translate: '50% 50%' },
}

/** Rivets on the corners of the nearest positioned box. */
export function Rivets({ at = ['tl', 'tr'] }: { at?: (keyof typeof rivetAt)[] }) {
  return (
    <>
      {at.map((k) => (
        <i key={k} aria-hidden className="rivet" style={rivetAt[k]} />
      ))}
    </>
  )
}

/** A full-bleed divider with the column inside it and rivets where the rails meet it. */
export function FrameSection({ children, id, className = '', inner = '' }: { children: ReactNode; id?: string; className?: string; inner?: string }) {
  return (
    <section id={id} className={`border-t border-rail ${className}`}>
      <div className={`${column} ${inner}`}>
        <Rivets />
        {children}
      </div>
    </section>
  )
}

// ── Footer ──

/** English · Türkçe: the same page in the other language. It sits at the foot of every page;
 * the header stays for getting around. */
function LangSwitch({ locale }: { locale: Locale }) {
  const t = UI[locale].lang
  // Keeps the changelog's filters and the #section once hydrated (the prerendered links carry
  // neither, so the first client render must not either).
  const hydrated = useHydrated()
  const pathname = useLocation({ select: (l) => l.pathname })
  const search = useLocation({ select: (l) => l.search })
  const routeState = useLocation({ select: (l) => l.state })
  const state = hydrated ? pickSitesLocaleSwitchState(pathname, search, routeState) : undefined
  return (
    <nav aria-label={t.label} className="flex flex-wrap items-center rounded-2xl border border-border p-0.5">
      {LOCALES.map((l) => (
        <Link
          key={l}
          to="."
          params={(prev: Record<string, unknown>) => ({ ...prev, locale: localeParam(l) })}
          search={hydrated ? true : undefined}
          hash={hydrated ? true : undefined}
          state={state}
          hrefLang={l}
          lang={l}
          aria-current={l === locale ? 'true' : undefined}
          onClick={() => {
            try {
              localStorage.setItem(LOCALE_KEY, l)
            } catch {}
          }}
          className={`press flex h-6 items-center rounded-full px-1.5 sm:px-2.5 ${
            l === locale ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {t[l]}
        </Link>
      ))}
    </nav>
  )
}

export function SiteFooter({ locale, pathname = '/' }: { locale: Locale; pathname?: string }) {
  const { hidden } = usePublication()
  const p = { locale: localeParam(locale) }
  const t = UI[locale]
  const head = 'pb-3 text-caption font-medium text-foreground'
  const link = 'text-ui text-muted-foreground transition-colors duration-150 hover:text-foreground'
  return (
    <footer className="w-full border-t border-rail">
      {/* Below lg the name runs across the top, and the short lists (Docs, Resources) share a row
          above the long one: Resources sits beside Docs, not under Components with nothing next to it.
          On lg the four are columns, Components before Resources. */}
      <div className={`${column} grid grid-cols-2 gap-10 px-6 pt-14 pb-10 sm:px-10 lg:grid-cols-[1.4fr_0.9fr_1.7fr_1fr]`}>
        <Rivets />
        <div className="col-span-2 flex flex-col items-start gap-4 lg:col-span-1">
          <Link to="/{-$locale}" params={p} aria-label={brand(locale)} className="relative flex text-foreground">
            <img src={swan} width="37" height="37" alt="" className="dark:invert" />
            <span className="ml-2 self-center text-title font-bold tracking-tight">{brand(locale)}</span>
          </Link>
          <p className="max-w-[30ch] text-ui leading-relaxed text-muted-foreground">{{
            zh:'组件、网站案例和设计流程，供你和 AI 助手一起使用。',
            en:'Components, websites and design flows for you and your AI assistant.',
            ko:'나와 AI 도우미를 위한 컴포넌트, 사이트 예시와 디자인 흐름.',
            ja:'あなたと AI アシスタントのためのコンポーネント、サイト事例、設計フロー。',
            tr:'Sen ve yapay zekâ asistanın için bileşenler, siteler ve tasarım akışları.',
          }[locale]}</p>
          <Badge asChild size="lg" className="press h-7 gap-2 pr-3 pl-2.5 text-caption">
            <Link to="/{-$locale}/changelog" params={p} activeOptions={exactActive}>
              <span aria-hidden className="size-1.5 rounded-full bg-kind-new" />
              {t.nav.whatsNew}
            </Link>
          </Badge>
          <a href={SWAN_REPO} target="_blank" rel="noreferrer"
            className="press inline-flex min-h-10 items-center gap-2 rounded-full border border-rail bg-background px-4 text-ui font-medium text-foreground transition-colors hover:bg-muted">
            <GitHubMark />
            {{zh:'一起建设天鹅 UI',en:'Build Swan UI with us',ja:'Swan UI を一緒につくる',ko:'Swan UI 함께 만들기',tr:'Swan UI’ı birlikte geliştirelim'}[locale]}
            <span aria-hidden="true">↗</span>
          </a>
        </div>
        <nav aria-label={t.nav.docs} className="flex flex-col gap-2">
          <p className={head}>{t.nav.docs}</p>
          {PAGES.filter((x) => x.group === 'start').map((x) => (
            <DocLink key={x.slug} page={x} locale={locale} className={link}>
              {x.title[locale]}
            </DocLink>
          ))}
        </nav>
        <nav aria-label={t.docs.resources} className="flex flex-col gap-2 lg:col-start-4 lg:row-start-1">
          <p className={head}>{t.docs.resources}</p>
          <Link to="/{-$locale}/sites" params={p} activeOptions={exactActive} className={link}>
            {sitesLabel[locale]}
          </Link>
          <Link to="/{-$locale}/inspiration" params={p} activeOptions={exactActive} className={link}>
            {inspirationLabel[locale]}
          </Link>
          <Link to="/{-$locale}/changelog" params={p} activeOptions={exactActive} className={link}>
            {t.changelog.title}
          </Link>
          <Link to="/{-$locale}/sponsors" params={p} activeOptions={exactActive} className={link}>
            {t.sponsors.title}
          </Link>
          <a className={link} href={onlinePath(localizedPath('/community',locale))}>{communityName[locale]}</a>
          <a className={link} href={onlinePath(localizedPath('/community?tab=picks',locale))}>{copyFor(locale).editPick}</a>
          <a className={link} href={onlinePath(localizedPath('/community?tab=hot',locale))}>{words(locale).hot}</a>
          <a className={link} href={onlinePath('/dashboard')}>{workspaceName[locale]}</a>
          <OperationsLink locale={locale} className={link} />
          <a href={localizedPath('/ai/llms',locale)} className={link}>
            llms.txt
          </a>
        </nav>
        <nav aria-label={t.nav.components} className="col-span-2 flex flex-col gap-2 lg:col-span-1 lg:col-start-3 lg:row-start-1">
          <p className={head}>{t.nav.components}</p>
          <div className="columns-2 gap-x-4">
            <Link to="/{-$locale}/components" params={p} activeOptions={exactActive} className={`${link} mb-2 block break-inside-avoid`}>
              {t.nav.allComponents}
            </Link>
            {CATALOG.filter(x => !hidden.has(x.slug)).map((x) => (
              <DocLink key={x.slug} page={x} locale={locale} className={`${link} mb-2 block break-inside-avoid`}>
                {x.title[locale]}
              </DocLink>
            ))}
          </div>
        </nav>
      </div>
      <div className="border-t border-rail">
        <div className={`${column} flex flex-wrap items-center justify-between gap-3 px-6 py-5 text-caption text-faint sm:px-10`}>
          <Rivets />
          <p>
            {brand(locale)} · <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-foreground">Liquid Glass UI</a>
            {' '}© <a href="https://github.com/bilalgursen" target="_blank" rel="noreferrer" className="hover:text-foreground">Bilal Abdullah Gürşen</a> · MIT
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <a href={sourceHref(pathname,locale)} target="_blank" rel="noreferrer" className="hover:text-foreground">
              {{zh:'改进本页',en:'Improve this page',ja:'このページを改善',ko:'이 페이지 개선',tr:'Bu sayfayı geliştir'}[locale]} ↗
            </a>
            <a className="hover:text-foreground" href={localizedPath('/privacy',locale)}>{copyFor(locale).privacy}</a>
            <a className="hover:text-foreground" href={dashboardPath(locale,'feedback')}>{copyFor(locale).feedback}</a>
            <a className="hover:text-foreground" href={dashboardPath(locale,'suggest')}>{copyFor(locale).suggest}</a>
            <a className="hover:text-foreground" href={localizedPath('/copyright',locale)}>{copyFor(locale).rights}</a>
            <p className="font-mono">{t.stack}</p>
            <LangSwitch locale={locale} />
          </div>
        </div>
      </div>
    </footer>
  )
}

/** The quiet surface every live preview sits on. The glass reads it as its backdrop. */
export function Stage({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`relative flex items-center justify-center bg-stage ${className}`}>{children}</div>
}

/** Small mono label: "01", "Fig 0.2". */
export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`font-mono text-caption text-muted-foreground ${className}`}>{children}</p>
}
