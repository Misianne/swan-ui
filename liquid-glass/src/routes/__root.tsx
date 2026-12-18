import { HeadContent, ScriptOnce, Scripts, createRootRoute, useParams, useRouterState } from '@tanstack/react-router'
import { Suspense } from 'react'

import { headScript } from '#/site/head-script'
import { brand, localeFromParam } from '#/site/i18n'
import { UI } from '#/site/ui'
import { NotFound } from '#/site/not-found'
import { SwanScroll } from '#/site/controls/scroll'
import { SwanValidation } from '#/site/controls/validation'
import { SwanHints } from '#/site/controls/hints'

import appCss from '../styles.css?url'

export const Route = createRootRoute({
  head: ({ matches }) => {
    const pathname = matches.at(-1)?.pathname ?? '/'
    const locale = localeFromParam(pathname.split('/')[1]) ?? 'zh'
    const missing = matches.some((match) => match.status === 'notFound' || match._notFound)
    // These pages own the complete sharing card, including any updates when
    // the publication check or the requested public profile resolves.
    const pageCard = !missing && matches.some(match => [
      '/{-$locale}/community', '/{-$locale}/sites',
      '/{-$locale}/components/$slug', '/{-$locale}/inspiration/$slug',
    ].includes(match.routeId))
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        // The browser's bars take the page's background (--background); a theme chosen on the site rewrites both (theme.ts, head-script.ts).
        { name: 'theme-color', content: '#fbfbfc', media: '(prefers-color-scheme: light)' },
        { name: 'theme-color', content: '#08090a', media: '(prefers-color-scheme: dark)' },
        ...(!pageCard ? [{ title: missing ? UI[locale].notFound.title + ' — ' + brand(locale) : '天鹅 UI' }] : []),
        ...(missing ? [{ name: 'robots', content: 'noindex' }] : []),
        { property: 'og:site_name', content: '天鹅 UI · Swan UI' },
        { property: 'og:type', content: 'website' },
        ...(!pageCard ? [{ name: 'twitter:card', content: 'summary' }] : []),
      ],
      links: [
        { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'stylesheet', href: '/fonts/fonts.css' },
        { rel: 'stylesheet', href: appCss },
      ],
    }
  },
  shellComponent: RootDocument,
  notFoundComponent: RootNotFound,
})

function RootNotFound() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const locale = localeFromParam(pathname.split('/')[1]) ?? 'zh'
  return <Suspense fallback={null}><NotFound locale={locale} /></Suspense>
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const { locale: paramLocale } = useParams({ strict: false })
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const locale = localeFromParam(paramLocale) ?? localeFromParam(pathname.split('/')[1]) ?? 'zh'
  return (
    // data-theme and color-scheme are set before paint by the head script.
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ScriptOnce>{headScript()}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        {children}
        <SwanScroll />
        <SwanHints />
        <SwanValidation locale={locale} />
        <Scripts />
      </body>
    </html>
  )
}
