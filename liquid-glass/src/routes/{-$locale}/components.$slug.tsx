import { createFileRoute, notFound } from '@tanstack/react-router'
import { getEntry } from '#/site/collection/catalog'
import { Detail } from '#/site/collection/detail'

export const Route = createFileRoute('/{-$locale}/components/$slug')({
  loader: ({ params }) => {
    if (!getEntry('components', params.slug)) throw notFound()
  },
  component: () => {
    const { slug } = Route.useParams()
    return <Detail key={slug} entry={getEntry('components', slug)!} locale={Route.useRouteContext().locale} />
  },
})
