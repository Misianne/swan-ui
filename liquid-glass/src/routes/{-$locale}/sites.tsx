import { createFileRoute } from '@tanstack/react-router'
import { MotionSites } from '#/site/collection/motion-sites'
import { brand } from '#/site/i18n'
import { ShareScope } from '#/site/share-head'
import { sitesLabel } from '#/site/ui'

export const Route = createFileRoute('/{-$locale}/sites')({
  component: MotionSitesPage,
})

function MotionSitesPage() {
  const { locale } = Route.useRouteContext()
  const description = {
    zh: '在线体验界面交互，查看网站案例的源码与设计细节，找到适合自己项目的实现方式。',
    en: 'Try interactive website examples and explore the design details and code behind each interface.',
    ja: 'ウェブサイトの操作感を試しながら、デザインの細部と実装コードを確認できます。',
    ko: '웹사이트 예시를 직접 조작하고 각 화면의 디자인과 구현 코드를 살펴보세요.',
    tr: 'Web sitesi örneklerini deneyin, arayüzlerin tasarım ayrıntılarını ve kaynak kodunu inceleyin.',
  }[locale]
  const fallback = { path: '/sites', title: sitesLabel[locale] + ' · ' + brand(locale), description }
  return <ShareScope key={locale} locale={locale} fallback={fallback}>
    <MotionSites locale={locale} />
  </ShareScope>
}
