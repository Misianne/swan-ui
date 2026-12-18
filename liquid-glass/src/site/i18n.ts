// Chinese is the default. Each other language has its own shareable URL.
// Plain TS (no React): also imported by vite.config.ts to list the pages to prerender.
export const SITE_ORIGIN = 'https://liquidglass.onemorethink.dev'
// Keep upstream URLs for installing original code only.
declare const __SWAN_PUBLIC_ORIGIN__: string
const siteOrigin = typeof __SWAN_PUBLIC_ORIGIN__ !== 'undefined' ? __SWAN_PUBLIC_ORIGIN__ :
  typeof process !== 'undefined' ? process.env.SWAN_PUBLIC_ORIGIN : undefined
export const SWAN_ORIGIN = (siteOrigin || 'http://127.0.0.1:4186').replace(/\/$/, '')
// A file preview has no session, moderation service or public rankings.
export const onlinePath = (path:string) =>
  typeof location !== 'undefined' && location.protocol === 'file:' ? SWAN_ORIGIN + path : path
export const brand = (locale: Locale) => locale === 'zh' ? '天鹅 UI' : 'Swan UI'
export const REPO_URL = 'https://github.com/bilalgursen/liquid-glass'
export const GLASS_AUTHOR = 'Bilal Abdullah Gürşen'
export const GLASS_PROJECT = 'Liquid Glass UI'
/** The shadcn CLI every install command runs, pinned: `@latest` would run a CLI no one has reviewed. Bump it by hand. */
export const SHADCN_VERSION = '4.24.1'

export const LOCALES = ['zh', 'en', 'ko', 'ja', 'tr'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'zh'
export const LANGUAGE_NAMES = { zh: '简体中文', en: 'English', ko: '한국어', ja: '日本語', tr: 'Türkçe' } as const
/** localStorage key of an explicit language choice. */
export const LOCALE_KEY = 'liquid-glass-locale'
/** localStorage key of an explicit theme choice. */
export const THEME_KEY = 'liquid-glass-theme'
/** localStorage key of an explicit font family choice. */
export const FONT_KEY = 'liquid-glass-font'
/** localStorage key of an explicit font size choice. */
export const FONT_SIZE_KEY = 'liquid-glass-font-size'
export const FONT_FAMILIES = ['default', 'system', 'serif', 'mono'] as const
export type FontFamily = (typeof FONT_FAMILIES)[number]
export const FONT_SIZES = ['compact', 'default', 'comfortable'] as const
export type FontSize = (typeof FONT_SIZES)[number]

export function fontFamilyFrom(value: string | null | undefined): FontFamily {
  return value && (FONT_FAMILIES as readonly string[]).includes(value) ? (value as FontFamily) : 'default'
}

export function fontSizeFrom(value: string | null | undefined): FontSize {
  return value && (FONT_SIZES as readonly string[]).includes(value) ? (value as FontSize) : 'default'
}
/** sessionStorage key: the landing entrance has played this session. */
export const ENTERED_KEY = 'liquid-glass-entered'

/** localStorage key of the chosen package manager (install commands). */
export const PM_KEY = 'liquid-glass-pm'

export const PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun'] as const
export type PackageManager = (typeof PACKAGE_MANAGERS)[number]

const RUNNERS: Record<PackageManager, string> = { pnpm: 'pnpm dlx', npm: 'npx', yarn: 'yarn dlx', bun: 'bunx --bun' }

/** The shadcn CLI command that installs one registry item. */
export const installCommand = (item: string, pm: PackageManager = 'npm') => `${RUNNERS[pm]} shadcn@${SHADCN_VERSION} add ${SITE_ORIGIN}/r/${item}.json`

/** A localized string. */
export type L = Record<Locale, string>

/** Reject unknown path prefixes. */
export function localeFromParam(param: string | undefined): Locale | null {
  if (param === undefined) return DEFAULT_LOCALE
  return LOCALES.find((l) => l === param) ?? null
}

export function localeParam(locale: Locale): string | undefined {
  return locale === DEFAULT_LOCALE ? undefined : locale
}

// Workspace routes have no language prefix. A real href also works before
// hydration, in a new tab, and in browsers with referrers disabled.
export const dashboardPath = (locale: Locale, section?: string) =>
  '/dashboard?lang=' + locale + (section ? '#' + section : '')

/** ('/docs/button', 'tr') → '/tr/docs/button'. */
export function localizedPath(path: string, locale: Locale): string {
  const clean = path === '/' ? '' : path
  return locale === DEFAULT_LOCALE ? clean || '/' : `/${locale}${clean}`
}

/** og:url and og:locale of one locale-less path. */
export function shareMeta(path: string, locale: Locale, origin = SWAN_ORIGIN) {
  return [
    { property: 'og:url', content: origin + localizedPath(path, locale) },
    { property: 'og:locale', content: { zh: 'zh_CN', ko: 'ko_KR', ja: 'ja_JP', tr: 'tr_TR', en: 'en_US' }[locale] },
  ]
}

/** canonical + hreflang alternates for one locale-less path. */
export function alternateLinks(path: string, locale: Locale, origin = SWAN_ORIGIN) {
  return [
    { rel: 'canonical', href: origin + localizedPath(path, locale) },
    ...LOCALES.map((l) => ({ rel: 'alternate', hrefLang: l, href: origin + localizedPath(path, l) })),
    { rel: 'alternate', hrefLang: 'x-default', href: origin + localizedPath(path, DEFAULT_LOCALE) },
  ]
}
