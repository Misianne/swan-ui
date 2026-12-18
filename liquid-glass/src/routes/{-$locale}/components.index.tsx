import { ScriptOnce, createFileRoute } from '@tanstack/react-router'
import { collectionCard } from '#/site/collection/labels'
import { localeFromParam } from '#/site/i18n'
import { staticShareHead } from '#/site/share-head'
import { Gallery } from '#/site/collection/gallery'

export const Route = createFileRoute('/{-$locale}/components/')({
  head: ({ params }) => {
    const locale = localeFromParam(params.locale) ?? 'zh'
    return staticShareHead(collectionCard('components', locale), locale)
  },
  component: () => <>
    <ScriptOnce>{`(function(){try{document.documentElement.dataset.discoveryDensity=localStorage.getItem("swan:discovery-density")==="b"?"b":"a"}catch(e){document.documentElement.dataset.discoveryDensity="a"}})()`}</ScriptOnce>
    <Gallery section="components" locale={Route.useRouteContext().locale} />
  </>,
})
