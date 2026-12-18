import { Link, useLocation, useRouter } from '@tanstack/react-router'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft02Icon } from '@hugeicons/core-free-icons'
import { localeParam, type Locale } from '../i18n'
import { sitesLabel } from '../ui'
import { canSitesReturnUseHistoryBack, resolveSitesReturnTarget, type SiteHistory } from './site-return-state'

export type { SiteHistory } from './site-return-state'
declare module '@tanstack/react-router' {
  interface HistoryState extends SiteHistory {}
}

export function SitesReturn({ locale, search, className = 'sw-link' }: {
  locale: Locale
  search?: Record<string, unknown>
  className?: string
}) {
  const router = useRouter()
  const state = useLocation({ select: location => location.state })
  const target = resolveSitesReturnTarget(state, search)
  return (
    <Link
      className={className}
      to="/{-$locale}/sites"
      params={{ locale: localeParam(locale) }}
      search={target.search}
      state={target.state}
      onClick={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
        if (canSitesReturnUseHistoryBack(state) && router.history.canGoBack()) {
          event.preventDefault()
          router.history.back()
        }
      }}
    >
      <HugeiconsIcon icon={ArrowLeft02Icon} size={16} />
      {sitesLabel[locale]}
    </Link>
  )
}
