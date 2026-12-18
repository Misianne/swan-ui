import { useHydrated } from '@tanstack/react-router'
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { SWAN_ORIGIN, type Locale } from './i18n'
import { summaryTags, type ShareSummary } from './share-summary'
import artwork from './swan/crystal-1152.webp'

export function staticShareHead(summary: ShareSummary, locale: Locale) {
  const { title, meta, links } = summaryTags(summary, locale, artwork)
  return { meta: [{ title }, ...meta], links }
}

// The local server can expand an approved query before React starts. Claim
// those exact nodes on hydration, then only render the active public record.
// Never reuse the preceding route's head during client navigation.
function initialShare(locale: Locale) {
  if (typeof document === 'undefined' || !location.search) return
  const read = (key: string) => document.head.querySelector<HTMLMetaElement>('meta[property="og:' + key + '"]')?.content
  const href = read('url'), title = read('title'), description = read('description')
  if (!href || !title || !description) return
  const url = new URL(href, location.href)
  if (url.origin !== SWAN_ORIGIN && url.origin !== location.origin) return
  if (url.pathname !== location.pathname || !url.search) return
  const current = new URLSearchParams(location.search)
  for (const [key, value] of url.searchParams) if (current.get(key) !== value) return
  const image = read('image')
  const path = url.pathname.slice(locale === 'zh' ? 0 : 3) + url.search
  return summaryTags({
    path, title, description, poster: read('image:type') === 'image/jpeg',
    image: image?.startsWith(url.origin + '/api/') ? image.slice(url.origin.length) : undefined,
  }, locale, artwork, url.origin)
}

// React hoists these tags into <head>. No second router head, document.title
// assignment or effect can outlive the component that owns the public data.
export function ShareHead({ value, locale, unlisted = false }: { value: ShareSummary; locale: Locale; unlisted?: boolean }) {
  const hydrated = useHydrated()
  const tags = (!hydrated && initialShare(locale)) || summaryTags(value, locale, artwork)
  return <>
    <title>{tags.title}</title>
    {tags.meta.map(tag => <meta key={'property' in tag ? tag.property : tag.name} {...tag} />)}
    {tags.links.map(link => <link key={'hrefLang' in link ? link.hrefLang : link.rel} {...link} />)}
    {unlisted && <meta name="robots" content="noindex, nofollow" />}
  </>
}

type PublicCard = { value?: ShareSummary; unlisted: boolean }
const ShareContext = createContext<(card?: PublicCard) => void>(() => {})

// Scope the override to this page. Its unmount or a failed request restores
// the generic page summary even if the route has not changed.
export function ShareScope({ fallback, locale, children }: { fallback: ShareSummary; locale: Locale; children: ReactNode }) {
  const [active, setActive] = useState<PublicCard>()
  return <ShareContext.Provider value={setActive}>
    <ShareHead locale={locale} value={active?.value ?? fallback} unlisted={active?.unlisted} />
    {children}
  </ShareContext.Provider>
}

export function usePublicShare(value?: ShareSummary, httpStatus?: number) {
  const set = useContext(ShareContext)
  // Only a confirmed missing resource is unlisted. A timeout or server
  // failure falls back to the public feed without changing indexability.
  const unlisted = httpStatus === 404
  useLayoutEffect(() => {
    if (!value && !unlisted) return
    set({ value: unlisted ? undefined : value, unlisted })
    return () => set(undefined)
  }, [set, unlisted, value?.path, value?.title, value?.description, value?.image, value?.poster])
}
