import { alternateLinks, brand, shareMeta, SWAN_ORIGIN, type Locale } from './i18n.ts'

// Only the published description and a site-owned path cross this boundary.
// Never serialize the source record, the viewer's access or editor fields.
export type ShareSummary = {
  path: string
  title: string
  description: string
  image?: string
  poster?: boolean
}

const publicId = /^[0-9a-f]{20}$/
const publicTime = (time?: number | null) => typeof time === 'number' && Number.isSafeInteger(time) && time > 0
const short = (text: string) => Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, 180).join('')

type PublicWork = {
  id: string; title: string; credit: string; description: string
  published: number | null; picture: boolean; hidden?: boolean
}
export function workSummary(locale: Locale, work?: PublicWork): ShareSummary | undefined {
  if (!work || work.hidden || !publicTime(work.published) || !/^sw-[0-9a-f]{20}$/.test(work.id)) return
  return {
    path: '/community?item=' + work.id,
    title: work.title + ' · ' + work.credit + ' · ' + brand(locale),
    description: work.description || work.title,
    image: work.picture ? '/api/showcase/' + work.id + '/cover?v=' + work.published : undefined,
  }
}

type Profile = {
  handle: string; nickname: string; bio: string; avatar?: string
  growth?: { visibility?: string } | null
  albums: readonly { id: string; title: string; blurb: string; items: readonly string[]; visibility?: string }[]
}
export function profileSummary(locale: Locale, profile?: Profile, albumId?: string | null): ShareSummary | undefined {
  // The profile API also lets a signed-in owner view their hidden profile.
  if (!profile || profile.growth?.visibility !== 'public' || !publicId.test(profile.handle)) return
  const album = albumId ? profile.albums.find(row => row.id === albumId) : undefined
  if (albumId && (album?.visibility !== 'public' || !album.items.length)) return
  const avatar = profile.avatar
  return {
    path: '/community?author=' + profile.handle + (album ? '&album=' + encodeURIComponent(album.id) : ''),
    title: [album?.title, profile.nickname, brand(locale)].filter(Boolean).join(' · '),
    description: album?.blurb || profile.bio || profile.nickname,
    image: avatar?.startsWith('/api/avatar/' + profile.handle + '?v=') && /^\/api\/avatar\/[a-f0-9]{20}\?v=\d+$/.test(avatar)
      ? avatar : undefined,
  }
}

type Feature = { id: string; title: string; summary: string; revision?: number; items: readonly string[] }
export function featureSummary(locale: Locale, feature?: Feature | null): ShareSummary | undefined {
  if (!feature || !publicId.test(feature.id) || feature.items.length < 3 || !Number.isSafeInteger(feature.revision)) return
  const label = { zh: '本期专题', en: 'In focus', tr: 'Özel seçki', ja: '今回の特集', ko: '이달의 특집' }[locale]
  return {
    path: '/community?tab=picks&feature=' + feature.id,
    title: feature.title + ' · ' + brand(locale),
    description: feature.summary || label + ' · ' + feature.title,
    image: '/api/features/' + feature.id + '/' + locale + '.jpg?v=' + feature.revision + '-' + feature.items.length,
    poster: true,
  }
}

type PublicCollection = {
  id: string; title: string; description?: string; state?: string; visibility?: string
  published?: number | null; owner?: { profileHidden?: boolean }; items: readonly unknown[]
}
// Only /api/creator?id=community is public. The workspace's ownCollections
// may contain a private record with the same ID, or unpublished changes.
export function collectionSummary(locale: Locale, hub: { hub?: boolean; collections?: readonly PublicCollection[] } | undefined,
  id: string): ShareSummary | undefined {
  if (hub?.hub !== true || !id) return
  const row = hub.collections?.find(item => item.id === id)
  if (!row || !publicTime(row.published) || !row.items.length || row.owner?.profileHidden ||
      (row.visibility !== undefined && row.visibility !== 'public') ||
      (row.state !== undefined && row.state !== 'published')) return
  return {
    path: '/community?collection=' + encodeURIComponent(row.id),
    title: row.title + ' · ' + brand(locale),
    description: row.description || row.title,
  }
}

type Project = { id: string; title: Record<Locale, string>; summary: Record<Locale, string> }
export function projectSummary(locale: Locale, project: Project): ShareSummary {
  return {
    path: '/sites?project=' + encodeURIComponent(project.id),
    title: project.title[locale] + ' · ' + brand(locale),
    description: project.summary[locale],
  }
}

// Static HTML, the Node query response and the live document use the same
// fields and order. A local preview keeps one origin for the entire set.
export function summaryTags(value: ShareSummary, locale: Locale, fallbackImage: string, origin = SWAN_ORIGIN) {
  const { path, title } = value
  const description = short(value.description) || title
  const image = origin + (value.image || fallbackImage)
  const alt = value.image ? title : brand(locale)
  return {
    title,
    meta: [
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      ...shareMeta(path, locale, origin),
      { property: 'og:image', content: image },
      { property: 'og:image:alt', content: alt },
      ...(value.poster ? [
        { property: 'og:image:type', content: 'image/jpeg' },
        { property: 'og:image:width', content: '1200' },
        { property: 'og:image:height', content: '630' },
      ] : []),
      { name: 'twitter:card', content: value.image?.startsWith('/api/avatar/') ? 'summary' : 'summary_large_image' },
      { name: 'twitter:title', content: title },
      { name: 'twitter:description', content: description },
      { name: 'twitter:image', content: image },
      { name: 'twitter:image:alt', content: alt },
    ],
    links: alternateLinks(path, locale, origin),
  }
}
