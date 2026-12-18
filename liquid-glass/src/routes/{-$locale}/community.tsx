import { createFileRoute } from '@tanstack/react-router'
import { Community } from '#/site/space/community'
import { brand } from '#/site/i18n'
import { ShareScope } from '#/site/share-head'
import { communityName } from '#/site/space/model'

export const Route = createFileRoute('/{-$locale}/community')({
  component: CommunityPage,
})

function CommunityPage() {
  const { locale } = Route.useRouteContext()
  const description = {
    zh:'浏览创作者的原创、二创与全球设计收录，按收藏热榜发现组件、网站案例和设计灵感。',
    en:'Explore original designs, remixes and curated resources. Find the most saved components, sites and inspiration.',
    ja:'クリエイターの作品と世界のデザイン、人気のコンポーネントを探しましょう。',
    ko:'새로운 창작물과 리믹스, 인기 컴포넌트를 둘러보세요.',
    tr:'Özgün eserleri, remiksleri ve en çok kaydedilen tasarımları keşfedin.',
  }[locale]
  const fallback = { path: '/community', title: communityName[locale] + ' · ' + brand(locale), description }
  return <ShareScope key={locale} locale={locale} fallback={fallback}>
    <Community locale={locale} />
  </ShareScope>
}
