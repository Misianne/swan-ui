import { createFileRoute, notFound } from '@tanstack/react-router'
import { getEntry } from '#/site/collection/catalog'
import { Detail } from '#/site/collection/detail'

export const Route = createFileRoute('/{-$locale}/inspiration/$slug')({
  loader: ({ params }) => {
    if (!getEntry('inspiration', params.slug)) throw notFound()
  },
  component: () => {
    const { slug } = Route.useParams()
    return <Detail key={slug} entry={getEntry('inspiration', slug)!} locale={Route.useRouteContext().locale} />
  },
})
