import { createFileRoute } from '@tanstack/react-router'
import { collectionCard } from '#/site/collection/labels'
import { localeFromParam } from '#/site/i18n'
import { staticShareHead } from '#/site/share-head'
import { Gallery } from '#/site/collection/gallery'

export const Route = createFileRoute('/{-$locale}/inspiration/')({
  head: ({ params }) => {
    const locale = localeFromParam(params.locale) ?? 'zh'
    return staticShareHead(collectionCard('inspiration', locale), locale)
  },
  component: () => <Gallery section="inspiration" locale={Route.useRouteContext().locale} />,
})
