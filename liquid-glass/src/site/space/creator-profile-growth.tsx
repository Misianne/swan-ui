import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { localizedPath, type Locale } from '../i18n'
import { api, asResource, notifyPublication, type Desk, type Work } from './model'
import { Badge, Cover, Photo, PortalInput, themes, useTask, type Author, type Network, type Portrait } from './portal'
import { copyFor } from './lex'
import { words } from './words'
import { Empty, Icon } from './controls'
import { ResourceCard } from './tile'
import { WorkPreview } from './preview'
import './creator-profile-growth.css'

export const growthLayouts = ['editorial', 'gallery', 'studio', 'minimal'] as const
export type GrowthLayout = typeof growthLayouts[number]
export type GrowthVisibility = 'public' | 'hidden'
export type GrowthLink = { label: string; url: string }
export type CreatorGrowth = {
  cover: string
  layout: GrowthLayout
  pinned: string[]
  skills: string[]
  links: GrowthLink[]
  visibility: GrowthVisibility
}
export type GrowthWork = Work & { likes?: number; comments?: number }
export type GrowthRelations = { remixes?: GrowthWork[]; derived?: GrowthWork[] }
export type GrowthNetwork = Network & { growth?: CreatorGrowth | null; feed?: GrowthWork[] }
export type GrowthPublicAuthor = Author & {
  cover?: string
  growth?: CreatorGrowth | null
  workItems?: GrowthWork[]
  relations?: GrowthRelations | null
}

const zh = {
  profileGrowth: '主页设置',
  profileRequired: '请先保存上方的公开署名。',
  coverAlt: '主页封面',
  layout: '主页版式',
  layoutEditorial: '杂志',
  layoutEditorialHint: '个人资料靠左，下方展示精选作品。',
  layoutGallery: '画廊',
  layoutGalleryHint: '简介居中，作品按网格排列。',
  layoutStudio: '工作室',
  layoutStudioHint: '横幅内分栏展示简介，下方并排显示作品列表。',
  layoutMinimal: '极简',
  layoutMinimalHint: '紧凑横幅，作品按行排列。',
  bio: '简介',
  bioPlaceholder: '用一两句话介绍你的创作方向',
  skills: '技能标签',
  skillsHelp: '每项最多 24 个字符。',
  skillsPlaceholder: '界面设计',
  addSkill: '添加技能',
  removeSkill: '移除技能',
  skillsFull: '技能标签已达上限（8 项）。',
  links: '公开外链',
  linksHelp: '仅支持公开的 HTTPS 地址。',
  linkLabel: '链接名称',
  linkLabelPlaceholder: '个人作品集',
  linkUrl: 'HTTPS 地址',
  addLink: '添加外链',
  removeLink: '移除外链',
  linksFull: '外链数量已达上限（5 个）。',
  invalidLinks: '外链必须是以 https:// 开头的公开网页地址，且不能包含端口或登录信息。',
  duplicateLink: '同一外链无需重复添加。',
  noLabel: '请为每条外链填写不超过 24 个字符的名称。',
  pinned: '置顶作品',
  pinnedHelp: '从已发布作品中选择最多 3 件，并调整展示顺序。',
  pinnedOrder: '展示顺序',
  pickWorks: '选择已发布作品',
  noPinnedWorks: '发布作品后即可在这里置顶。',
  pinWork: '加入置顶',
  unpinWork: '取消置顶',
  moveUp: '上移',
  moveDown: '下移',
  pinnedFull: '已置顶 3 件作品，取消一件后可选其他作品。',
  visibility: '公开状态',
  visibilityHelp: '隐藏后，公开链接将失效。',
  publicLabel: '公开',
  hiddenLabel: '隐藏',
  publicDescription: '访客可查看作品和外链，也可以关注你。',
  hiddenDescription: '访客无法访问主页。你仍可在工作台编辑。',
  saveGrowth: '保存主页设置',
  publicProfile: '创作者主页',
  relationships: '原创与二创',
  remixesByCreator: 'TA 创作的二创',
  derivedFromCreator: '以 TA 作品为原作的二创',
  likes: '{n} 次喜欢',
  comments: '{n} 条评论',
  website: '个人网站',
  followingTitle: '关注网络',
  feed: '关注动态',
  notifyNotice: '每件新作品每天最多提醒一次。',
  followingList: '已关注的创作者',
  unfollow: '取消关注',
  feedEmptyTitle: '暂时没有新动态',
  feedEmptyText: '关注的创作者发布新的公开作品后会出现在这里。',
  noFollowingTitle: '还没有关注任何创作者',
  noFollowingText: '关注感兴趣的设计师，在这里查看他们的最新作品。',
  browse: '去发现创作者',
  untitled: '未命名作品',
  openExternal: '在新窗口打开',
} as const

type GrowthCopy = { [Key in keyof typeof zh]: string }

const copyByLocale: Record<Locale, GrowthCopy> = {
  zh,
  en: {
    profileGrowth: 'Profile settings',
    profileRequired: 'Save your display name above first.',
    coverAlt: 'Profile cover',
    layout: 'Profile layout',
    layoutEditorial: 'Editorial',
    layoutEditorialHint: 'Left-aligned profile with featured work below.',
    layoutGallery: 'Gallery',
    layoutGalleryHint: 'Centered profile above a grid of work.',
    layoutStudio: 'Studio',
    layoutStudioHint: 'Split profile banner with lists side by side below.',
    layoutMinimal: 'Minimal',
    layoutMinimalHint: 'Compact banner with a simple list of work.',
    bio: 'Bio',
    bioPlaceholder: 'Describe your creative practice in one or two lines',
    skills: 'Skill tags',
    skillsHelp: '24 characters per skill.',
    skillsPlaceholder: 'Interface design',
    addSkill: 'Add skill',
    removeSkill: 'Remove skill',
    skillsFull: 'You have reached the 8-skill limit.',
    links: 'Public links',
    linksHelp: 'Public HTTPS addresses only.',
    linkLabel: 'Link label',
    linkLabelPlaceholder: 'Portfolio',
    linkUrl: 'HTTPS address',
    addLink: 'Add link',
    removeLink: 'Remove link',
    linksFull: 'You have reached the 5-link limit.',
    invalidLinks: 'Links must be public HTTPS addresses without a port or embedded credentials.',
    duplicateLink: 'That link is already in the list.',
    noLabel: 'Give each link a label of no more than 24 characters.',
    pinned: 'Pinned work',
    pinnedHelp: 'Choose up to 3 published works and set their display order.',
    pinnedOrder: 'Display order',
    pickWorks: 'Choose published work',
    noPinnedWorks: 'Publish a work to make it available here.',
    pinWork: 'Pin work',
    unpinWork: 'Unpin work',
    moveUp: 'Move up',
    moveDown: 'Move down',
    pinnedFull: 'Three works are pinned. Unpin one to choose another.',
    visibility: 'Profile visibility',
    visibilityHelp: 'Hiding your profile disables its public link.',
    publicLabel: 'Public',
    hiddenLabel: 'Hidden',
    publicDescription: 'Visitors can view your work and links, and follow you.',
    hiddenDescription: 'Only you can access the editor in your workspace.',
    saveGrowth: 'Save profile settings',
    publicProfile: 'Creator profile',
    relationships: 'Originals & remixes',
    remixesByCreator: 'Remixes by this creator',
    derivedFromCreator: 'Remixes of this creator’s work',
    likes: '{n} likes',
    comments: '{n} comments',
    website: 'Website',
    followingTitle: 'Following network',
    feed: 'Following feed',
    notifyNotice: 'At most one notification per work per day.',
    followingList: 'Creators you follow',
    unfollow: 'Unfollow',
    feedEmptyTitle: 'Nothing new yet',
    feedEmptyText: 'New public work from creators you follow will appear here.',
    noFollowingTitle: 'You do not follow anyone yet',
    noFollowingText: 'Follow designers you like to see their latest work here.',
    browse: 'Discover creators',
    untitled: 'Untitled work',
    openExternal: 'Open in new window',
  },
  ko: {
    profileGrowth: '프로필 설정',
    profileRequired: '먼저 위에서 공개 이름을 저장하세요.',
    coverAlt: '프로필 커버',
    layout: '프로필 레이아웃',
    layoutEditorial: '에디토리얼',
    layoutEditorialHint: '왼쪽에 정렬한 프로필 아래에 대표 작품을 표시합니다.',
    layoutGallery: '갤러리',
    layoutGalleryHint: '중앙 프로필 아래에 작품을 격자로 표시합니다.',
    layoutStudio: '스튜디오',
    layoutStudioHint: '배너 안에서 소개를 나누고 아래에 작품 목록을 나란히 표시합니다.',
    layoutMinimal: '미니멀',
    layoutMinimalHint: '간결한 배너 아래 작품을 한 줄씩 표시합니다.',
    bio: '소개',
    bioPlaceholder: '창작 방향을 한두 문장으로 소개하세요',
    skills: '스킬 태그',
    skillsHelp: '태그당 최대 24자.',
    skillsPlaceholder: '인터페이스 디자인',
    addSkill: '스킬 추가',
    removeSkill: '스킬 삭제',
    skillsFull: '스킬 태그가 최대 8개입니다.',
    links: '공개 링크',
    linksHelp: '공개 HTTPS 주소만 지원합니다.',
    linkLabel: '링크 이름',
    linkLabelPlaceholder: '포트폴리오',
    linkUrl: 'HTTPS 주소',
    addLink: '링크 추가',
    removeLink: '링크 삭제',
    linksFull: '링크가 최대 5개입니다.',
    invalidLinks: '링크는 포트나 로그인 정보가 없는 공개 HTTPS 주소여야 합니다.',
    duplicateLink: '같은 링크가 이미 있습니다.',
    noLabel: '각 링크에 24자 이하의 이름을 입력해 주세요.',
    pinned: '대표 작품',
    pinnedHelp: '게시한 작품 중 최대 3개를 선택하고 순서를 정합니다.',
    pinnedOrder: '표시 순서',
    pickWorks: '게시한 작품 선택',
    noPinnedWorks: '작품을 게시하면 여기에 고정할 수 있습니다.',
    pinWork: '작품 고정',
    unpinWork: '고정 해제',
    moveUp: '위로',
    moveDown: '아래로',
    pinnedFull: '작품 3개가 고정되었습니다. 다른 작품을 고르려면 하나를 해제하세요.',
    visibility: '공개 상태',
    visibilityHelp: '프로필을 숨기면 공개 링크가 비활성화됩니다.',
    publicLabel: '공개',
    hiddenLabel: '숨김',
    publicDescription: '방문자가 작품과 링크를 보고 팔로우할 수 있습니다.',
    hiddenDescription: '방문자는 프로필을 볼 수 없습니다. 작업 공간에서 계속 수정할 수 있습니다.',
    saveGrowth: '프로필 설정 저장',
    publicProfile: '창작자 프로필',
    relationships: '오리지널과 리믹스',
    remixesByCreator: '이 창작자의 리믹스',
    derivedFromCreator: '이 창작자의 작품에서 파생된 리믹스',
    likes: '좋아요 {n}',
    comments: '댓글 {n}',
    website: '웹사이트',
    followingTitle: '팔로우 네트워크',
    feed: '팔로우 소식',
    notifyNotice: '작품당 하루 한 번만 알림을 보냅니다.',
    followingList: '팔로우한 창작자',
    unfollow: '팔로우 취소',
    feedEmptyTitle: '아직 새 소식이 없습니다',
    feedEmptyText: '팔로우한 창작자가 새 공개 작품을 올리면 여기에 표시됩니다.',
    noFollowingTitle: '아직 팔로우한 창작자가 없습니다',
    noFollowingText: '마음에 드는 디자이너를 팔로우하고 최신 작품을 확인하세요.',
    browse: '창작자 둘러보기',
    untitled: '제목 없는 작품',
    openExternal: '새 창에서 열기',
  },
  ja: {
    profileGrowth: 'プロフィール設定',
    profileRequired: '先に上の公開名を保存してください。',
    coverAlt: 'プロフィールカバー',
    layout: 'プロフィールレイアウト',
    layoutEditorial: 'エディトリアル',
    layoutEditorialHint: 'プロフィールを左に揃え、下に作品を表示します。',
    layoutGallery: 'ギャラリー',
    layoutGalleryHint: '中央にプロフィール、下に作品をグリッドで表示します。',
    layoutStudio: 'スタジオ',
    layoutStudioHint: 'バナー内で自己紹介を左右に分け、下に作品リストを並べます。',
    layoutMinimal: 'ミニマル',
    layoutMinimalHint: 'コンパクトなバナーとシンプルな作品一覧。',
    bio: '自己紹介',
    bioPlaceholder: '制作の方向性を1、2文で紹介',
    skills: 'スキルタグ',
    skillsHelp: '各項目は24文字以内。',
    skillsPlaceholder: 'UI デザイン',
    addSkill: 'スキルを追加',
    removeSkill: 'スキルを削除',
    skillsFull: 'スキルタグは8件までです。',
    links: '公開リンク',
    linksHelp: '公開 HTTPS リンクのみ。',
    linkLabel: 'リンク名',
    linkLabelPlaceholder: 'ポートフォリオ',
    linkUrl: 'HTTPS アドレス',
    addLink: 'リンクを追加',
    removeLink: 'リンクを削除',
    linksFull: 'リンクは5件までです。',
    invalidLinks: 'リンクはポートや認証情報を含まない公開 HTTPS アドレスにしてください。',
    duplicateLink: '同じリンクがすでにあります。',
    noLabel: '各リンクに24文字以内の名前を入力してください。',
    pinned: 'ピン留め作品',
    pinnedHelp: '公開作品を最大3件選び、表示順を整えます。',
    pinnedOrder: '表示順',
    pickWorks: '公開作品を選択',
    noPinnedWorks: '作品を公開するとここでピン留めできます。',
    pinWork: 'ピン留め',
    unpinWork: 'ピン留め解除',
    moveUp: '上へ移動',
    moveDown: '下へ移動',
    pinnedFull: '3件をピン留め中です。別の作品を選ぶには1件外してください。',
    visibility: '公開状態',
    visibilityHelp: '非公開にすると公開リンクは無効になります。',
    publicLabel: '公開',
    hiddenLabel: '非公開',
    publicDescription: '訪問者は作品やリンクを閲覧し、フォローできます。',
    hiddenDescription: '訪問者には表示されません。ワークスペースで編集できます。',
    saveGrowth: 'プロフィール設定を保存',
    publicProfile: 'クリエイタープロフィール',
    relationships: 'オリジナルとアレンジ',
    remixesByCreator: 'このクリエイターのアレンジ',
    derivedFromCreator: 'このクリエイターの作品をもとにしたアレンジ',
    likes: '{n} いいね',
    comments: '{n} コメント',
    website: 'ウェブサイト',
    followingTitle: 'フォローネットワーク',
    feed: 'フォロー中の新作',
    notifyNotice: '通知は作品ごとに1日1回までです。',
    followingList: 'フォロー中のクリエイター',
    unfollow: 'フォロー解除',
    feedEmptyTitle: '新しい作品はまだありません',
    feedEmptyText: 'フォロー中のクリエイターが新しい公開作品を出すとここに表示されます。',
    noFollowingTitle: 'まだ誰もフォローしていません',
    noFollowingText: '気になるデザイナーをフォローして最新作品を見ましょう。',
    browse: 'クリエイターを探す',
    untitled: '無題の作品',
    openExternal: '新しいウィンドウで開く',
  },
  tr: {
    profileGrowth: 'Profil ayarları',
    profileRequired: 'Önce yukarıda görünen adını kaydet.',
    coverAlt: 'Profil kapağı',
    layout: 'Profil düzeni',
    layoutEditorial: 'Editoryal',
    layoutEditorialHint: 'Sola hizalanmış profil ve altında öne çıkan çalışmalar.',
    layoutGallery: 'Galeri',
    layoutGalleryHint: 'Ortalanmış profil ve altında ızgara düzeninde çalışmalar.',
    layoutStudio: 'Stüdyo',
    layoutStudioHint: 'Bölünmüş profil kapağı ve altında yan yana çalışma listeleri.',
    layoutMinimal: 'Minimal',
    layoutMinimalHint: 'Kısa bir kapak ve sade bir çalışma listesi.',
    bio: 'Biyografi',
    bioPlaceholder: 'Yaratıcı yaklaşımınızı bir iki cümleyle anlatın',
    skills: 'Beceri etiketleri',
    skillsHelp: 'Beceri başına en fazla 24 karakter.',
    skillsPlaceholder: 'Arayüz tasarımı',
    addSkill: 'Beceri ekle',
    removeSkill: 'Beceriyi kaldır',
    skillsFull: 'En fazla 8 beceri etiketi eklenebilir.',
    links: 'Herkese açık bağlantılar',
    linksHelp: 'Yalnızca herkese açık HTTPS adresleri.',
    linkLabel: 'Bağlantı adı',
    linkLabelPlaceholder: 'Portföy',
    linkUrl: 'HTTPS adresi',
    addLink: 'Bağlantı ekle',
    removeLink: 'Bağlantıyı kaldır',
    linksFull: 'En fazla 5 bağlantı eklenebilir.',
    invalidLinks: 'Bağlantılar port veya gömülü giriş bilgisi içermeyen herkese açık HTTPS adresleri olmalıdır.',
    duplicateLink: 'Aynı bağlantı listede zaten var.',
    noLabel: 'Her bağlantıya en fazla 24 karakterlik bir ad verin.',
    pinned: 'Öne çıkan çalışmalar',
    pinnedHelp: 'Yayımlanmış en fazla 3 çalışma seçin ve gösterim sırasını ayarlayın.',
    pinnedOrder: 'Gösterim sırası',
    pickWorks: 'Yayımlanmış çalışma seç',
    noPinnedWorks: 'Bir çalışma yayımladığınızda burada öne çıkarabilirsiniz.',
    pinWork: 'Öne çıkar',
    unpinWork: 'Öne çıkarmayı kaldır',
    moveUp: 'Yukarı taşı',
    moveDown: 'Aşağı taşı',
    pinnedFull: '3 çalışma sabitlendi. Başka bir çalışma seçmek için birini kaldırın.',
    visibility: 'Profil görünürlüğü',
    visibilityHelp: 'Profili gizlersen herkese açık bağlantı devre dışı kalır.',
    publicLabel: 'Herkese açık',
    hiddenLabel: 'Gizli',
    publicDescription: 'Ziyaretçiler çalışmalarını ve bağlantılarını görebilir, seni takip edebilir.',
    hiddenDescription: 'Ziyaretçiler profili açamaz. Çalışma alanından düzenlemeye devam edebilirsin.',
    saveGrowth: 'Profil ayarlarını kaydet',
    publicProfile: 'Üretici profili',
    relationships: 'Özgün çalışmalar ve remiksler',
    remixesByCreator: 'Bu üreticinin remiksleri',
    derivedFromCreator: 'Bu üreticinin eserlerinden türeyen remiksler',
    likes: '{n} beğeni',
    comments: '{n} yorum',
    website: 'Web sitesi',
    followingTitle: 'Takip ağı',
    feed: 'Takip akışı',
    notifyNotice: 'Her çalışma için günde en fazla bir bildirim gönderilir.',
    followingList: 'Takip ettiğiniz üreticiler',
    unfollow: 'Takibi bırak',
    feedEmptyTitle: 'Henüz yeni bir şey yok',
    feedEmptyText: 'Takip ettiğiniz üreticilerin yeni herkese açık çalışmaları burada görünecek.',
    noFollowingTitle: 'Henüz kimseyi takip etmiyorsunuz',
    noFollowingText: 'Beğendiğiniz tasarımcıları takip ederek yeni çalışmalarını burada görün.',
    browse: 'Üreticileri keşfet',
    untitled: 'Adsız çalışma',
    openExternal: 'Yeni pencerede aç',
  },
}

const growthCopy = (locale: Locale) => copyByLocale[locale]
const layoutKeys = {
  editorial: ['layoutEditorial', 'layoutEditorialHint'],
  gallery: ['layoutGallery', 'layoutGalleryHint'],
  studio: ['layoutStudio', 'layoutStudioHint'],
  minimal: ['layoutMinimal', 'layoutMinimalHint'],
} as const

type LinkRow = { key: number; label: string; url: string }

function resolveLayout(value: unknown): GrowthLayout {
  return growthLayouts.includes(value as GrowthLayout) ? value as GrowthLayout : 'editorial'
}

export function profileCover(value: unknown) {
  if (typeof value !== 'string') return ''
  // Older profiles included the image directly in the network response.
  return /^\/api\/profile-cover\/[a-f0-9]{20}\?v=\d+$/.test(value) ||
    /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : ''
}

function safeHttpsUrl(value: unknown) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw || raw.length > 650) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password) return ''
    if (!/\.[a-z][a-z0-9-]+$/i.test(parsed.hostname)) return ''
    if (/\.(?:local|internal|localhost|lan)$/i.test(parsed.hostname)) return ''
    return parsed.href
  } catch {
    return ''
  }
}

function linkHost(value: string) {
  try {
    return new URL(value).hostname
  } catch {
    return ''
  }
}

function normalizeSkills(...groups: (readonly string[] | string)[]) {
  const own = new Set<string>()
  const result: string[] = []
  const values = groups.flatMap(group => typeof group === 'string' ? group.split(/[,，\n]/) : [...group])
  for (const value of values) {
    const clean = value.trim().slice(0, 24)
    const key = clean.toLowerCase()
    if (!clean || own.has(key)) continue
    own.add(key)
    result.push(clean)
    if (result.length === 8) break
  }
  return result
}

function normalizedLinks(rows: LinkRow[], copy: GrowthCopy): { links?: GrowthLink[]; error?: string } {
  const active = rows.map(row => ({ label: row.label.trim(), url: row.url.trim() })).filter(row => row.label || row.url)
  const links: GrowthLink[] = []
  const seen = new Set<string>()
  for (const row of active) {
    if (!row.label || row.label.length > 24) return { error: copy.noLabel }
    const url = safeHttpsUrl(row.url)
    if (!url) return { error: copy.invalidLinks }
    if (seen.has(url)) return { error: copy.duplicateLink }
    seen.add(url)
    links.push({ label: row.label, url })
  }
  return { links }
}

function isPublished(work: Work) {
  return work.published !== null && !work.hidden && !!work.id
}

function countText(pattern: string, value: number, locale: Locale) {
  return pattern.replace('{n}', new Intl.NumberFormat(locale).format(value))
}

function cardMeta(work: GrowthWork, locale: Locale, copy: GrowthCopy, date = false): ReactNode {
  const notes: string[] = []
  if (typeof work.likes === 'number') notes.push(countText(copy.likes, work.likes, locale))
  if (typeof work.comments === 'number') notes.push(countText(copy.comments, work.comments, locale))
  if (date && work.published) {
    notes.push(new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'Asia/Shanghai' }).format(work.published))
  }
  const identity = work.credit || work.author
  if (!identity && !notes.length) return undefined
  return <span className="cpg-inline-meta">
    {identity && <><bdi>{identity}</bdi> · {words(locale)[work.origin]}{notes.length > 0 && ' · '}</>}
    {notes.join(' · ')}
  </span>
}

function CompactWork({ work, locale, copy }: {
  work: GrowthWork
  locale: Locale
  copy: GrowthCopy
}) {
  return <article className="cpp-work-row">
    <div className="cpp-work-thumb" aria-hidden><WorkPreview tile work={work} locale={locale}/></div>
    <span className="cpp-work-copy">
      <strong><a className="cpp-work-link" href={localizedPath('/community?item=' + encodeURIComponent(work.id), locale)}><bdi>{work.title || copy.untitled}</bdi></a></strong>
      {cardMeta(work, locale, copy)}
    </span>
    <span className="cpp-row-arrow" aria-hidden><Icon name="forward" size={16}/></span>
  </article>
}

function WorkCollection({ works, locale, copy, compact, featured = false }: {
  works: GrowthWork[]
  locale: Locale
  copy: GrowthCopy
  compact: boolean
  featured?: boolean
}) {
  if (compact) {
    return <div className="cpp-work-list">
      {works.map(work => <CompactWork key={work.id} work={work} locale={locale} copy={copy}/>)}
    </div>
  }
  return <div className="sw-grid uc-feed cpp-resource-grid">
    {works.map(work => <ResourceCard key={work.id} item={asResource(work)} locale={locale} controls={false}
      meta={<>
        {featured && work.description && <span className="cpp-work-summary"><bdi>{work.description}</bdi></span>}
        {cardMeta(work, locale, copy)}
      </>}/>)}
  </div>
}

export function ProfileGrowthCard({ locale, desk, data, reload, refresh, bio, setBio }: {
  locale: Locale
  desk: Desk
  data: GrowthNetwork
  reload: () => void
  refresh: () => Promise<void>
  bio: string
  setBio: (value: string) => void
}) {
  const t = growthCopy(locale)
  const w = words(locale)
  const headingId = useId()
  const skillsHelpId = useId()
  const linksHelpId = useId()
  const pinnedHelpId = useId()
  const nextLinkKey = useRef(0)
  const { busy, run, message, clear } = useTask(locale)
  const growth = data.growth
  const eligibleWorks = useMemo(() => data.works.filter(isPublished), [data.works])
  const workMap = useMemo(() => new Map(eligibleWorks.map(work => [work.id, work])), [eligibleWorks])

  const [layout, setLayout] = useState<GrowthLayout>(() => resolveLayout(growth?.layout))
  const [bioTouched, setBioTouched] = useState(false)
  const [skills, setSkills] = useState(() => normalizeSkills(growth?.skills || []))
  const [skillDraft, setSkillDraft] = useState('')
  const [links, setLinks] = useState<LinkRow[]>(() => {
    const rows = (growth?.links || []).slice(0, 5).map((link, key) => ({ key, label: link.label, url: link.url }))
    nextLinkKey.current = rows.length
    return rows
  })
  const [pinned, setPinned] = useState(() => {
    const unique = [...new Set(growth?.pinned || [])]
    return unique.filter(id => workMap.has(id)).slice(0, 3)
  })
  const [visibility, setVisibility] = useState<GrowthVisibility>(() => growth?.visibility === 'hidden' ? 'hidden' : 'public')
  const [clientError, setClientError] = useState('')
  const orderedPinned = useMemo(() => pinned.map(id => workMap.get(id)).filter((work): work is Work => !!work), [pinned, workMap])
  const selectableWorks = useMemo(() => [...orderedPinned, ...eligibleWorks.filter(work => !pinned.includes(work.id))],
    [orderedPinned, eligibleWorks, pinned])

  const clearError = () => {
    if (clientError) setClientError('')
    clear()
  }

  function togglePinned(id: string) {
    clearError()
    setPinned(current => {
      const available = current.filter(value => workMap.has(value))
      if (available.includes(id)) return available.filter(value => value !== id)
      if (available.length >= 3) return available
      return [...available, id]
    })
  }

  // Reordering a keyed row can detach the focused button. Follow the same
  // work, switching direction only when the move reached an endpoint.
  const movedButton = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    const button = movedButton.current
    movedButton.current = null
    if (!button?.isConnected) return
    const enabled = 'button:not(:disabled):not([aria-disabled="true"])'
    const target = button.matches(enabled) ? button :
      button.closest('.cpg-order-actions')?.querySelector<HTMLButtonElement>(enabled)
    target?.focus()
  }, [pinned])

  function movePinned(index: number, delta: -1 | 1, button: HTMLButtonElement) {
    movedButton.current = button
    clearError()
    setPinned(current => {
      const target = index + delta
      const next = current.filter(id => workMap.has(id))
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  function addSkill() {
    if (skills.length >= 8) return
    setSkills(normalizeSkills(skills, skillDraft))
    setSkillDraft('')
    clearError()
  }

  function addLink() {
    if (links.length >= 5) return
    setLinks(current => {
      if (current.length >= 5) return current
      return [...current, { key: nextLinkKey.current++, label: '', url: '' }]
    })
    clearError()
  }

  function removeLink(key: number) {
    setLinks(current => current.filter(row => row.key !== key))
    clearError()
  }

  function updateLink(key: number, field: 'label' | 'url', value: string) {
    setLinks(current => current.map(row => row.key === key ? { ...row, [field]: value } : row))
    clearError()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const checked = normalizedLinks(links, t)
    if (checked.error) {
      clear()
      setClientError(checked.error)
      return
    }
    const finalSkills = normalizeSkills(skills, skillDraft)
    const finalPinned = pinned.filter(id => workMap.has(id)).slice(0, 3)
    const cleanRows = links.map(row => ({ ...row, label: row.label.trim(), url: row.url.trim() }))
      .filter(row => row.label || row.url)
    const nextBio = bio.trim()
    setSkills(finalSkills)
    setSkillDraft('')
    setLinks(cleanRows)
    setClientError('')
    void run(async () => {
      await api('/api/network', {
        action: 'profile',
        layout,
        pinned: finalPinned,
        skills: finalSkills,
        links: checked.links || [],
        visibility,
        ...(bioTouched ? { bio: nextBio } : {}),
      }, desk.user.id)
      if (bioTouched) setBio(nextBio)
      setBioTouched(false)
      notifyPublication()
      reload()
      await refresh()
    }, copyFor(locale).saved)
  }

  return <form className="cpg-card sn-panel" aria-labelledby={headingId} onSubmit={submit} noValidate>
    <header className="cpg-head">
      <h3 id={headingId}>{t.profileGrowth}</h3>
    </header>

    <section className="cpg-block" aria-label={t.layout}>
      <div className="cpg-block-title">
        <h4>{t.layout}</h4>
        <p className="cpg-help" aria-live="polite">{t[layoutKeys[layout][1]]}</p>
      </div>
      <GlassTabs className="cpg-layout-grid rounded-2xl" highlightClassName="rounded-xl! bg-surface"
        aria-label={t.layout} value={layout} onValueChange={value => { setLayout(value); clearError() }}
        options={growthLayouts.map(value => ({
          value,
          label: <span className="cpg-layout-option" data-swan-hint={t[layoutKeys[value][1]]}>
            <span className="cpg-layout-art" data-kind={value} aria-hidden><i/><i/><i/><i/></span>
            <span>{t[layoutKeys[value][0]]}</span>
          </span>,
        }))}/>
    </section>

    <section aria-label={t.bio}>
      <label className="cpg-block cpg-field">
        <span className="cpg-field-head"><strong>{t.bio}</strong><small>{bio.length}/180</small></span>
        <textarea className="sn-field" value={bio} rows={3} maxLength={180} placeholder={t.bioPlaceholder}
          onChange={event => { setBio(event.currentTarget.value); setBioTouched(true); clearError() }}/>
      </label>
    </section>

    <section className="cpg-block" aria-label={t.skills}>
      <div className="cpg-block-title">
        <h4>{t.skills}</h4>
        <p id={skillsHelpId} className="cpg-help">{skills.length}/8 · {t.skillsHelp}</p>
      </div>
      <div className="cpg-fields">
        {skills.length > 0 && <div className="cpg-tags sn-actions">
          {skills.map(skill => <button key={skill.toLowerCase()} type="button" className="cpg-tag"
            aria-label={`${t.removeSkill}: ${skill}`} onClick={() => { setSkills(current => current.filter(value => value !== skill)); clearError() }}>
            <span>{skill}</span><Icon name="close" size={14}/>
          </button>)}
        </div>}
        <div className="cpg-add-row">
          <PortalInput aria-label={t.skills} value={skillDraft} maxLength={24} disabled={skills.length >= 8}
            placeholder={t.skillsPlaceholder} aria-describedby={skillsHelpId}
            onChange={event => { setSkillDraft(event.currentTarget.value); clearError() }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== ',' && event.key !== '，')) return
              event.preventDefault()
              addSkill()
            }}/>
          <GlassButton size="sm" disabled={!skillDraft.trim() || skills.length >= 8} onClick={addSkill}>
            <Icon name="new" size={15}/>{t.addSkill}
          </GlassButton>
        </div>
        {skills.length >= 8 && <p className="cpg-limit" role="status">{t.skillsFull}</p>}
      </div>
    </section>

    <section className="cpg-block" aria-label={t.links}>
      <div className="cpg-block-title">
        <h4>{t.links}</h4>
        <p id={linksHelpId} className="cpg-help">{links.length}/5 · {t.linksHelp}</p>
      </div>
      <div className="cpg-fields">
        {links.length > 0 && <div className="cpg-link-list">
          {links.map((row, index) => <div className="cpg-link-row" key={row.key}>
            <label>
              <span>{t.linkLabel}</span>
              <input className="sn-field" value={row.label} maxLength={24} autoComplete="off"
                aria-label={`${t.linkLabel} ${index + 1}`} placeholder={t.linkLabelPlaceholder}
                onChange={event => updateLink(row.key, 'label', event.currentTarget.value)}/>
            </label>
            <label>
              <span>{t.linkUrl}</span>
              <input className="sn-field" type="url" value={row.url} maxLength={650} inputMode="url" spellCheck={false}
                autoCapitalize="none" autoCorrect="off" aria-label={`${t.linkUrl} ${index + 1}`}
                aria-describedby={linksHelpId} placeholder="https://"
                onChange={event => updateLink(row.key, 'url', event.currentTarget.value)}/>
            </label>
            <button type="button" className="sn-button sn-icon sn-quiet" aria-label={`${t.removeLink} ${index + 1}`}
              onClick={() => removeLink(row.key)}>
              <Icon name="remove" size={17}/>
            </button>
          </div>)}
        </div>}
        <GlassButton size="sm" disabled={links.length >= 5} onClick={addLink}>
          <Icon name="new" size={15}/>{t.addLink}
        </GlassButton>
        {links.length >= 5 && <p className="cpg-limit" role="status">{t.linksFull}</p>}
      </div>
    </section>

    <section className="cpg-block" aria-labelledby={pinnedHelpId}>
      <div className="cpg-block-title">
        <h4 id={pinnedHelpId}>{t.pinned} <small>{orderedPinned.length}/3</small></h4>
        <p className="cpg-help">{t.pinnedHelp}</p>
        {orderedPinned.length === 3 && <p className="cpg-limit" role="status">{t.pinnedFull}</p>}
      </div>
      {selectableWorks.length === 0 ? <p className="cpg-empty-line">{t.noPinnedWorks}</p> :
        <ol className="cpg-work-picker" aria-label={t.pickWorks}>
          {selectableWorks.map((work, index) => {
            const selected = index < orderedPinned.length
            const title = work.title || t.untitled
            return <li key={work.id} className="cpg-work-option" data-selected={selected || undefined}>
              <div className="cpg-work-thumb" aria-hidden><WorkPreview tile work={work} locale={locale}/></div>
              <button type="button" className="cpg-work-pick" aria-pressed={selected}
                data-swan-hint={selected ? t.unpinWork : t.pinWork}
                aria-label={`${selected ? t.unpinWork : t.pinWork}: ${title}`}
                disabled={!selected && orderedPinned.length >= 3} onClick={() => togglePinned(work.id)}>
                <bdi>{title}</bdi>
                {selected ? <span className="cpg-work-order" aria-hidden><span>{index + 1}</span><Icon name="close" size={15}/></span> : <Icon name="new" size={16}/>}
              </button>
              {selected && <GlassButtonGroup size="sm" tempo="quick" className="cpg-order-actions bg-surface text-foreground"
                aria-label={`${t.pinnedOrder}: ${title}`}>
                <GlassButtonGroupItem disabled={index === 0} className="cpg-up"
                  aria-label={`${t.moveUp}: ${title}`} data-swan-hint={t.moveUp}
                  onClick={event => movePinned(index, -1, event.currentTarget)}>
                  <Icon name="down" size={17}/>
                </GlassButtonGroupItem>
                <GlassButtonGroupSeparator/>
                <GlassButtonGroupItem disabled={index === orderedPinned.length - 1}
                  aria-label={`${t.moveDown}: ${title}`} data-swan-hint={t.moveDown}
                  onClick={event => movePinned(index, 1, event.currentTarget)}>
                  <Icon name="down" size={17}/>
                </GlassButtonGroupItem>
              </GlassButtonGroup>}
            </li>
          })}
        </ol>}
    </section>

    <section className="cpg-block cpg-visibility" aria-label={t.visibility}>
      <div className="cpg-block-title">
        <h4>{t.visibility}</h4>
        <p className="cpg-help">{t.visibilityHelp}</p>
      </div>
      <div className="cpg-switch">
        <Switch size="sm" labelSide="left" checked={visibility === 'public'}
          label={visibility === 'public' ? t.publicLabel : t.hiddenLabel}
          description={visibility === 'public' ? t.publicDescription : t.hiddenDescription}
          onChange={visible => { setVisibility(visible ? 'public' : 'hidden'); clearError() }}/>
      </div>
    </section>

    <footer className="cpg-footer sn-actions">
      <div className="cpg-status">
        {clientError && <p className="cpg-error" role="alert">{clientError}</p>}
        {message}
        {!data.profile && <p className="cpg-limit" role="status">{t.profileRequired}</p>}
      </div>
      <GlassButton size="sm" tempo="quick" type="submit" disabled={busy || !data.profile} material="tinted" className="uc-primary">
        {busy ? w.loading : t.saveGrowth}
      </GlassButton>
    </footer>
  </form>
}

export function ProfileHero({ locale, profile, cover, stats, summary, preview, children }: {
  locale: Locale
  profile: Portrait
  cover: string
  stats: ReactNode
  summary?: ReactNode
  preview?: boolean
  children?: ReactNode
}) {
  const name = profile.nickname || copyFor(locale).first
  const Heading = preview ? 'strong' : 'h1'
  return <header className="cpp-hero" data-cover={cover ? 'art' : 'theme'}>
    <div className="cpp-cover">
      <Cover theme={profile.theme || themes[0]} src={cover} alt={growthCopy(locale).coverAlt}/>
    </div>
    <div className="cpp-identity">
      <span className="cpp-avatar"><Photo profile={profile} size={preview ? 64 : 76}/></span>
      <div className="cpp-person">
        <div className="cpp-name-row">
          <Heading className="font-display"><bdi>{name}</bdi></Heading>
          {profile.certified && <Badge locale={locale}/>}
        </div>
        {stats}
      </div>
      {children}
      {(profile.bio || summary) && <div className="cpp-summary">
        {profile.bio && <p className="cpp-bio" dir="auto">{profile.bio}</p>}
        {summary}
      </div>}
    </div>
  </header>
}

export function PublicGrowthPanel({ locale, data, works, stats, children }: {
  locale: Locale
  data: GrowthPublicAuthor
  works: GrowthWork[]
  stats: ReactNode
  children: ReactNode
}) {
  const t = growthCopy(locale)
  const growth = data.growth || undefined
  if (growth?.visibility === 'hidden') return null

  const layout = resolveLayout(growth?.layout)
  const cover = profileCover(growth?.cover) || profileCover(data.cover)
  const skills = [...new Set((growth?.skills || []).map(skill => skill.trim()).filter(Boolean))].slice(0, 8)
  const links = (() => {
    const items: GrowthLink[] = []
    const seen = new Set<string>()
    const add = (label: string, value: string) => {
      const url = safeHttpsUrl(value)
      if (!url || seen.has(url) || items.length >= 5) return
      seen.add(url)
      items.push({ label: label.trim() || linkHost(url), url })
    }
    for (const link of growth?.links || []) add(typeof link.label === 'string' ? link.label : '', link.url)
    add(t.website, data.url)
    return items
  })()
  const workList = (works || data.workItems || []).filter(isPublished) as GrowthWork[]
  const workMap = new Map(workList.map(work => [work.id, work]))
  const pinnedWorks = [...new Set(growth?.pinned || [])]
    .map(id => workMap.get(id))
    .filter((work): work is GrowthWork => !!work)
    .slice(0, 3)
  const remixes = (data.relations?.remixes || []).filter(isPublished) as GrowthWork[]
  const derived = (data.relations?.derived || []).filter(isPublished) as GrowthWork[]
  const relationCount = new Set([...remixes, ...derived].map(work => work.id)).size
  const compact = layout === 'studio' || layout === 'minimal'
  const profileName = data.nickname || copyFor(locale).first

  return <section className="cpp-root" data-layout={layout} data-fallback={!growth || undefined}
    aria-label={`${t.publicProfile}: ${profileName}`}>
    <ProfileHero locale={locale} profile={data} cover={cover} stats={stats}
      summary={skills.length || links.length ? <>
        {skills.length > 0 && <ul className="cpp-skills" aria-label={t.skills}>
          {skills.map(skill => <li key={skill}><bdi>{skill}</bdi></li>)}
        </ul>}
        {links.length > 0 && <nav className="cpp-links" aria-label={t.links}>
          {links.map(link => <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer nofollow ugc"
            aria-label={`${link.label} · ${linkHost(link.url)} · ${t.openExternal}`} data-swan-hint={linkHost(link.url)}>
            <bdi>{link.label}</bdi><Icon name="out" size={14}/>
          </a>)}
        </nav>}
      </> : undefined}>
      {children}
    </ProfileHero>

    {pinnedWorks.length > 0 && <section className="cpp-section cpp-pinned" aria-label={t.pinned}>
      <div className="cpp-section-head">
        <h3>{t.pinned}</h3>
        <span>{pinnedWorks.length}</span>
      </div>
      <div className="cpp-pinned-grid">
        <WorkCollection works={pinnedWorks} locale={locale} copy={t} compact={compact} featured={pinnedWorks.length === 1}/>
      </div>
    </section>}

    {(remixes.length > 0 || derived.length > 0) && <section className="cpp-section cpp-relations" aria-label={t.relationships}>
      <div className="cpp-section-head">
        <h3>{t.relationships}</h3>
        <span>{relationCount.toLocaleString(locale)}</span>
      </div>
      {remixes.length > 0 && <div className="cpp-relation-group">
        <div className="cpp-relation-title"><h4>{t.remixesByCreator}</h4><span>{remixes.length}</span></div>
        <WorkCollection works={remixes} locale={locale} copy={t} compact={compact}/>
      </div>}
      {derived.length > 0 && <div className="cpp-relation-group">
        <div className="cpp-relation-title"><h4>{t.derivedFromCreator}</h4><span>{derived.length}</span></div>
        <WorkCollection works={derived} locale={locale} copy={t} compact={compact}/>
      </div>}
    </section>}
  </section>
}

export function FollowingFeed({ locale, desk, data, reload }: {
  locale: Locale
  desk: Desk
  data: GrowthNetwork
  reload: () => void
}) {
  const t = growthCopy(locale)
  const { busy, run, message } = useTask(locale)
  const seenPeople = new Set<string>()
  const following = (data.following || []).filter(person => {
    if (!person?.handle || seenPeople.has(person.handle)) return false
    seenPeople.add(person.handle)
    return true
  })
  const seenWorks = new Set<string>()
  const feed = (data.feed || []).filter(work => {
    if (!isPublished(work) || seenWorks.has(work.id)) return false
    seenWorks.add(work.id)
    return true
  })

  return <section className="cpf-root" aria-label={t.followingTitle}>
    {message}
    {following.length === 0 ? <div className="cpf-empty-wrap">
      <Empty icon="network" title={t.noFollowingTitle} text={t.browse}
        action={() => location.assign(localizedPath('/community', locale))}/>
      <p>{t.noFollowingText}</p>
    </div> : <div className="cpf-layout">
      <aside className="cpf-following" aria-label={t.followingList}>
        <div className="cpf-following-head"><h3>{t.followingList}</h3><span>{following.length.toLocaleString(locale)}</span></div>
        <div className="cpf-people">
          {following.map(person => <div className="cpf-person" key={person.handle}>
            <a className="cpf-person-link" href={localizedPath('/community?author=' + encodeURIComponent(person.handle), locale)}>
              <Photo profile={person} size={36}/>
              <span><b><bdi>{person.nickname}</bdi></b>{person.certified && <Badge locale={locale}/>}</span>
            </a>
            <button type="button" className="sn-button" disabled={busy}
              aria-label={`${t.unfollow}: ${person.nickname}`}
              onClick={() => void run(async () => {
                await api('/api/network', { action: 'follow', handle: person.handle, follow: false }, desk.user.id)
                reload()
              })}>
              {t.unfollow}
            </button>
          </div>)}
        </div>
        <p className="cpf-notice" role="note"><Icon name="inbox" size={15}/>{t.notifyNotice}</p>
      </aside>
      <div className="cpf-main">
        <div className="cpf-section-head">
          <h3>{t.feed}</h3><span>{feed.length.toLocaleString(locale)}</span>
        </div>
        {feed.length === 0 ? <div className="cpf-empty-feed">
          <span><Icon name="works" size={25}/></span>
          <h4>{t.feedEmptyTitle}</h4>
          <p>{t.feedEmptyText}</p>
        </div> : <div className="sw-grid uc-feed cpf-feed">
          {feed.map(work => <ResourceCard key={work.id} item={asResource(work)} locale={locale} controls={false}
            meta={cardMeta(work, locale, t, true)}/>)}
        </div>}
      </div>
    </div>}
  </section>
}
