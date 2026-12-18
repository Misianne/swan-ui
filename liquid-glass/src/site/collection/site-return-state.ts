import { groups, modes, sources, topics } from './site-catalog.ts'
import { siteSeries } from './site-series.ts'

export type SitesListSearch = {
  source?: typeof sources[number]
  group?: typeof groups[number]
  topic?: typeof topics[number]
  mode?: typeof modes[number]
  series?: string
  page?: number
}

export type SiteHistory = {
  fromSites?: boolean
  sitesLocaleSwitched?: boolean
  sitesSearch?: Record<string, unknown>
  localSearch?: string
}

export type SitesLocaleSwitchState = {
  fromSites?: true
  sitesLocaleSwitched?: true
  sitesSearch?: SitesListSearch
  localSearch?: string
}

const sitesLocalSearchKey = /^sites-[a-z0-9]{8,30}$/
const locales = new Set(['zh', 'en', 'ko', 'ja', 'tr'])
const allowedSeries = new Set(siteSeries.map(series => series.id))
const allowedSources = new Set<string>(sources.slice(1))
const allowedGroups = new Set<string>(groups.slice(1))
const allowedTopics = new Set<string>(topics.slice(1))
const allowedModes = new Set<string>(modes.slice(1))

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function validSitesLocalSearch(value: unknown): string | undefined {
  return typeof value === 'string' && sitesLocalSearchKey.test(value) ? value : undefined
}

/**
 * Extract only whitelisted /sites list filter parameters.
 * Drops `q`, `item`, `project`, defaults, invalid values, and any unknown keys.
 */
export function sanitizeSitesSearch(raw: unknown): SitesListSearch {
  if (!isPlainRecord(raw)) return {}
  const next: SitesListSearch = {}
  if (typeof raw.source === 'string' && allowedSources.has(raw.source)) {
    next.source = raw.source as SitesListSearch['source']
  }
  if (typeof raw.group === 'string' && allowedGroups.has(raw.group)) {
    next.group = raw.group as SitesListSearch['group']
  }
  if (typeof raw.topic === 'string' && allowedTopics.has(raw.topic)) {
    next.topic = raw.topic as SitesListSearch['topic']
  }
  if (typeof raw.mode === 'string' && allowedModes.has(raw.mode)) {
    next.mode = raw.mode as SitesListSearch['mode']
  }
  if (typeof raw.series === 'string' && allowedSeries.has(raw.series)) {
    next.series = raw.series
  }
  const page = typeof raw.page === 'number' || (typeof raw.page === 'string' && /^\d+$/.test(raw.page))
    ? Number(raw.page) : 1
  if (Number.isSafeInteger(page) && page > 1) {
    next.page = page
  }
  return next
}

function pathPartsWithoutLocale(pathname: string): string[] {
  const parts = pathname.split('/').filter(Boolean)
  if (parts.length > 0 && locales.has(parts[0])) parts.shift()
  return parts
}

function hasNonEmptyParam(search: unknown, key: string): boolean {
  return isPlainRecord(search) && typeof search[key] === 'string' && search[key].trim().length > 0
}

/**
 * Pick only the whitelisted /sites return and opaque local-search state when
 * switching site locale. Arbitrary or foreign router state fields are discarded.
 */
export function pickSitesLocaleSwitchState(
  pathname: string,
  search: unknown,
  rawState: unknown,
): SitesLocaleSwitchState | undefined {
  if (!isPlainRecord(rawState)) return undefined
  const parts = pathPartsWithoutLocale(pathname)
  const localSearch = validSitesLocalSearch(rawState.localSearch)
  const fromSites = rawState.fromSites === true

  const isSitesRoute = parts.length === 1 && parts[0] === 'sites'
  const isSitesDetail = isSitesRoute && (hasNonEmptyParam(search, 'project') || hasNonEmptyParam(search, 'item'))
  const isSitesList = isSitesRoute && !isSitesDetail
  const isCommunityDetailFromSites = fromSites && parts.length === 1 && parts[0] === 'community' && hasNonEmptyParam(search, 'item')
  const isSampleDetailFromSites = fromSites && parts.length === 2 && parts[0] === 'components' && parts[1] !== '21st'

  if (isSitesList) {
    return localSearch ? { localSearch } : undefined
  }

  if (!isSitesDetail && !isCommunityDetailFromSites && !isSampleDetailFromSites) {
    return undefined
  }

  const next: SitesLocaleSwitchState = {}
  if (fromSites) {
    next.fromSites = true
    next.sitesLocaleSwitched = true
    const sitesSearch = sanitizeSitesSearch(rawState.sitesSearch)
    if (Object.keys(sitesSearch).length > 0) {
      next.sitesSearch = sitesSearch
    }
  }
  if (localSearch) {
    next.localSearch = localSearch
  }
  return Object.keys(next).length > 0 ? next : undefined
}

/**
 * Same-locale return from a /sites detail page can reuse history.back().
 * After a locale switch, SitesReturn must navigate to the current locale's
 * /sites route instead of stepping back to the previous locale's detail entry.
 */
export function canSitesReturnUseHistoryBack(state: unknown): boolean {
  return isPlainRecord(state) && state.fromSites === true && state.sitesLocaleSwitched !== true
}

export function resolveSitesReturnTarget(
  state: unknown,
  fallbackSearch?: Record<string, unknown>,
): { search: SitesListSearch; state?: { localSearch: string } } {
  const fromState = isPlainRecord(state) ? state : undefined
  const rawSearch = fromState?.sitesSearch !== undefined ? fromState.sitesSearch : fallbackSearch
  const search = sanitizeSitesSearch(rawSearch)
  const localSearch = validSitesLocalSearch(fromState?.localSearch)
  return localSearch ? { search, state: { localSearch } } : { search }
}
