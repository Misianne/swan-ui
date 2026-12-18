import { AgentMenu } from '../ai-handoff'
import { memo } from 'react'
import { Near } from '../space/preview'
import { Link } from '@tanstack/react-router'
import { PreviewDemo } from './preview-demo'
import { SaveComponent } from '../account'
import { localeParam, type Locale } from '../i18n'
import type { Entry } from './catalog'
import type { SnapshotEntry } from './snapshot'
import { SnapshotPreview, coverBlob } from './snapshot-preview'
import { ResourceCard } from '../space/tile'
import { asResource, type CreatorEntry } from '../space/model'
import { categories } from './classify'
import { CommunityPreview } from './community-preview'
import { ScenePreview } from './scene-preview'
import { labels, type Section } from './labels'

declare module '@tanstack/react-router' {
  interface HistoryState { fromGallery?: Section }
}

export const EntryCards = memo(function EntryCards({ entries, locale, from }: { entries: (Entry | SnapshotEntry | CreatorEntry)[]; locale: Locale; from?: Section }) {
  const t = labels(locale)
  return <div className="sw-grid">
    {entries.map(entry => {
      if (entry.kind==='creator') return <ResourceCard key={entry.id} locale={locale} item={asResource(entry.work)}/>
      const { id, kind, slug, title } = entry
      if (entry.kind === 'snapshot') {
        const { category, author } = entry.info
        return <article className="sw-card" key={id} data-id={id}>
          <div className="sw-cover sw-archive" data-category={category}>
            <div className="sw-poster" aria-hidden inert>
              <SnapshotPreview tile item={entry.info} locale={locale} />
            </div>
          </div>
          <div className="sw-caption">
            <div>
              <h3><Link to="/{-$locale}/components/21st" state={{ fromGallery: from }} params={{ locale: localeParam(locale) }}
                search={{ item: id }}><bdi>{title[locale]}</bdi></Link></h3>
              <span className="sw-credit">
                <bdi className="sw-credit-author" title={author || '21st'}>{author || '21st'}</bdi>
                <span className="sw-credit-sep" aria-hidden>·</span>
                <span className="sw-credit-source">{categories[category][locale]}</span>
              </span>
            </div>
            <AgentMenu compact id={id} title={title[locale]} locale={locale}
              image={entry.info.tile||entry.info.image||entry.info.tile===undefined?coverBlob(id,entry.info.tile,entry.info.image):undefined}/>
            <SaveComponent slug={id} locale={locale} title={title[locale]} recordVisit={false} />
          </div>
        </article>
      }
      const source = kind === 'scene' ? t[entry.scene.platform] :
        kind === 'community' ? entry.sample.reference||entry.sample.author : t.glass
      const reference = kind === 'scene' ? entry.scene.url : kind === 'community' ? entry.sample.page : null
      return (
        <article className="sw-card" key={id} data-id={id}>
          <div className="sw-cover" data-kind={kind}>
            <Near>
              {kind==='glass'&&<PreviewDemo name={entry.doc.hero!} locale={locale} title={title[locale]} />}
              {kind === 'community' && <CommunityPreview slug={slug} locale={locale} compact />}
              {kind === 'scene' && <ScenePreview slug={slug} locale={locale} />}
            </Near>
          </div>
          <div className="sw-caption">
            <div>
              {/* The card already loads its example on intent. Avoid also
                  preloading every docs demo and its source on the same hover. */}
              <h3><Link preload={kind === 'glass' ? false : undefined}
                to={kind === 'scene' ? '/{-$locale}/inspiration/$slug' : '/{-$locale}/components/$slug'}
                state={{ fromGallery: from }} params={{ locale: localeParam(locale), slug }}>{title[locale]}</Link></h3>
              <span className="sw-credit">
                <bdi className="sw-credit-author" title={source}>{source}</bdi>
                {reference && <>
                  <span className="sw-credit-sep" aria-hidden>·</span>
                  <a className="sw-reference sw-credit-source" href={reference} target="_blank" rel="noreferrer">
                    {kind === 'scene' ? t.ref : '21st.dev'} ↗
                  </a>
                </>}
              </span>
            </div>
            <AgentMenu compact id={id} title={title[locale]} locale={locale}
              />
            <SaveComponent slug={id} locale={locale} title={title[locale]} recordVisit={false} />
          </div>
        </article>
      )
    })}
  </div>
})
