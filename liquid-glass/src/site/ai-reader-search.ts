import type { Locale } from './i18n.ts'

export type ReaderSearchEntry = {
  plain: string
  turkish?: string
}

export type ReaderSearchQuery = ReaderSearchEntry

// Turkish distinguishes dotted İ/i from dotless I/ı, while technical terms
// inside Turkish docs (API, ID, CLI, Input, Liquid Glass UI) still use ASCII
// casing. Match both folded forms in Turkish so neither breaks the other.
export function createReaderSearchEntry(text: string, locale: Locale): ReaderSearchEntry {
  const normalized = text.normalize('NFC')
  if (locale === 'tr') {
    return {
      plain: normalized.replace(/İ/g, 'i').toLowerCase(),
      turkish: normalized.toLocaleLowerCase('tr'),
    }
  }
  return { plain: normalized.toLowerCase() }
}

export function createReaderSearchQuery(query: string, locale: Locale): ReaderSearchQuery | null {
  const trimmed = query.trim()
  if (!trimmed) return null
  return createReaderSearchEntry(trimmed, locale)
}

export function matchesReaderSearch(entry: ReaderSearchEntry, query: ReaderSearchQuery | null): boolean {
  if (!query) return true
  if (entry.turkish !== undefined && query.turkish !== undefined && entry.turkish.includes(query.turkish)) {
    return true
  }
  return entry.plain.includes(query.plain)
}

export function filterReaderParts<T extends { title: string; body: string }>(
  items: readonly T[],
  query: string,
  locale: Locale,
): T[] {
  const parsed = createReaderSearchQuery(query, locale)
  if (!parsed) return [...items]
  return items.filter(item => matchesReaderSearch(createReaderSearchEntry(item.title + ' ' + item.body, locale), parsed))
}
