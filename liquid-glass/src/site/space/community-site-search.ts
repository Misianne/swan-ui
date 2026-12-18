export type IndexedSiteWork<TDoc> = {
  id: string
  document: TDoc
}

export function indexCommunitySites<TWork extends { id: string; kind: string }, TDoc>(
  works: readonly TWork[] | undefined,
  indexer: (work: TWork) => { document: TDoc },
): IndexedSiteWork<TDoc>[] {
  if (!works?.length) return []
  const out: IndexedSiteWork<TDoc>[] = []
  for (const work of works) {
    if (work.kind !== 'site') continue
    out.push({ id: work.id, document: indexer(work).document })
  }
  return out
}

export function matchCommunitySiteIds<TDoc>(
  indexed: readonly IndexedSiteWork<TDoc>[] | null,
  query: string,
  createQuery: (q: string) => (doc: TDoc) => number,
): Set<string> | undefined {
  if (!indexed || !query.trim()) return undefined
  const score = createQuery(query)
  const ids = new Set<string>()
  for (const row of indexed) {
    if (score(row.document) > 0) ids.add(row.id)
  }
  return ids
}
