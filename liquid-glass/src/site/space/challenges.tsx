import { memo, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { SwanSelect } from '@/site/controls/choice'
import { PreviewStage } from '../collection/preview-stage'
import { brand, dashboardPath, localizedPath, type Locale } from '../i18n'
import { ApiIssue, api, notifyPublication, useData, type Desk, type Edition, type Work } from './model'
import { Dialog, WorkPreview } from './preview'
import { Icon } from './controls'
import { CurationTabs } from './collections'
import { reconcileDraftAfterSubmit } from './challenge-submit-state'
import './challenges.css'

const rows = {
  boardKicker: ['每周挑战', 'Weekly challenges', '주간 챌린지', 'ウィークリーチャレンジ', 'Haftalık meydan okumalar'],
  boardTitle: ['社区设计挑战', 'Community challenges', '커뮤니티 디자인 챌린지', 'コミュニティデザインチャレンジ', 'Topluluk tasarım meydan okumaları'],
  boardIntro: ['选择一个主题，提交自己已公开的作品。审核通过后，作品会出现在榜单中。', 'Choose a theme and enter one of your published works. Approved entries appear on the leaderboard.', '주제를 선택해 직접 공개한 작품을 제출하세요. 승인된 작품은 순위에 표시됩니다.', 'テーマを選んで自分の公開作品を投稿できます。審査に通るとランキングに掲載されます。', 'Bir tema seçip yayımladığınız bir eseri gönderin. Onaylanan eserler sıralamada görünür.'],
  featured: ['精选挑战', 'Featured challenge', '추천 챌린지', '注目のチャレンジ', 'Öne çıkan meydan okuma'],
  filterAll: ['全部', 'All', '전체', 'すべて', 'Tümü'],
  stateOpen: ['开放投稿', 'Open', '접수 중', '投稿受付中', 'Açık'],
  stateReview: ['评审中', 'In review', '심사 중', '審査中', 'İncelemede'],
  stateClosed: ['已截止', 'Closed', '종료', '終了', 'Kapalı'],
  emptyBoardTitle: ['暂时没有公开挑战', 'No public challenges yet', '아직 공개 챌린지가 없습니다', '公開中のチャレンジはまだありません', 'Henüz herkese açık meydan okuma yok'],
  emptyBoardText: ['新挑战开放后会自动出现在这里。', 'New challenges will appear here once they open.', '새 챌린지가 열리면 여기에 표시됩니다.', '新しいチャレンジが開始されるとここに表示されます。', 'Yeni meydan okumalar açıldığında burada görünür.'],
  emptyFilterTitle: ['这个状态下没有挑战', 'No challenges in this state', '이 상태의 챌린지가 없습니다', 'この状態のチャレンジはありません', 'Bu durumda meydan okuma yok'],
  emptyFilterText: ['切换到其他状态查看已有挑战。', 'Switch to another state to see existing challenges.', '다른 상태를 선택해 기존 챌린지를 확인하세요.', '別の状態に切り替えて既存のチャレンジを表示してください。', 'Mevcut meydan okumaları görmek için başka bir duruma geçin.'],
  clearFilter: ['查看全部挑战', 'Show all challenges', '모든 챌린지 보기', 'すべてのチャレンジを見る', 'Tüm meydan okumaları göster'],
  viewDetails: ['查看挑战', 'View challenge', '챌린지 보기', 'チャレンジを見る', 'Meydan okumayı aç'],
  backToChallenges: ['全部挑战', 'All challenges', '모든 챌린지', 'チャレンジ一覧', 'Tüm meydan okumalar'],
  deadline: ['截止时间', 'Deadline', '마감', '締切', 'Son tarih'],
  starts: ['开始', 'Starts', '시작', '開始', 'Başlangıç'],
  dateUnavailable: ['时间待定', 'Date unavailable', '일정 미정', '日時未定', 'Tarih belirsiz'],
  share: ['复制挑战链接', 'Copy challenge link', '챌린지 링크 복사', 'チャレンジリンクをコピー', 'Meydan okuma bağlantısını kopyala'],
  copied: ['链接已复制。', 'Link copied.', '링크를 복사했습니다.', 'リンクをコピーしました。', 'Bağlantı kopyalandı.'],
  copyFailed: ['无法复制链接，请从地址栏复制。', 'Could not copy the link. Copy it from the address bar.', '링크를 복사하지 못했습니다. 주소창에서 복사하세요.', 'リンクをコピーできません。アドレスバーからコピーしてください。', 'Bağlantı kopyalanamadı. Adres çubuğundan kopyalayın.'],
  cancel: ['取消', 'Cancel', '취소', 'キャンセル', 'İptal'],
  theme: ['主题', 'Theme', '주제', 'テーマ', 'Tema'],
  rules: ['投稿规则', 'Submission rules', '제출 규칙', '投稿ルール', 'Gönderim kuralları'],
  noRules: ['主办方暂未补充额外规则。', 'The organizer has not added extra rules.', '주최자가 추가 규칙을 아직 등록하지 않았습니다.', '主催者による追加ルールはまだありません。', 'Düzenleyici henüz ek kural eklemedi.'],
  leaderboard: ['作品榜单', 'Leaderboard', '작품 순위', '作品ランキング', 'Eser sıralaması'],
  allEntries: ['全部入围作品', 'All approved', '전체 승인 작품', '承認済みすべて', 'Tüm onaylılar'],
  editorOnly: ['编辑精选', 'Editor picks', '에디터 추천', '編集部のおすすめ', 'Editör seçimi'],
  editorPick: ['编辑精选', 'Editor pick', '에디터 추천', '編集部のおすすめ', 'Editör seçimi'],
  rankingMethod: ['编辑精选排在前面，同组作品按点赞数从高到低排列。', 'Editor picks come first. Each group is sorted by likes.', '에디터 추천작이 먼저 나오며 각 그룹은 좋아요 순으로 정렬됩니다.', '編集部のおすすめを先に表示し、各グループ内ではいいねの多い順に並べます。', 'Önce editör seçimleri gelir. Her grup beğeni sayısına göre sıralanır.'],
  pendingEntriesNote: ['还有部分投稿尚未通过审核，通过后会出现在榜单中。', 'Some entries are still awaiting approval and will appear after review.', '일부 제출 작품은 아직 심사 중이며 승인 후 순위에 표시됩니다.', '一部の投稿はまだ審査中で、承認後にランキングへ表示されます。', 'Bazı gönderimler hâlâ inceleniyor ve onaydan sonra listede görünecek.'],
  emptyEntriesTitle: ['暂无入围作品', 'No approved entries yet', '아직 승인된 작품이 없습니다', '承認済みの作品はまだありません', 'Henüz onaylı eser yok'],
  emptyEntriesOpen: ['作品通过审核后会出现在这里。', 'Approved submissions will appear here.', '승인된 작품이 여기에 표시됩니다.', '審査に通った作品がここに表示されます。', 'Onaylanan eserler burada görünecek.'],
  emptyEntriesReview: ['评审正在进行，目前还没有可公开展示的已通过作品。', 'Review is underway and there are no approved works to show publicly yet.', '심사가 진행 중이며 아직 공개할 승인 작품이 없습니다.', '審査中で、公開できる承認済み作品はまだありません。', 'İnceleme sürüyor ve herkese açık gösterilecek onaylı eser henüz yok.'],
  emptyEntriesClosed: ['这次挑战没有留下已通过审核的作品。', 'This challenge ended without approved entries.', '이 챌린지는 승인된 작품 없이 종료되었습니다.', 'このチャレンジは承認済み作品なしで終了しました。', 'Bu meydan okuma onaylı eser olmadan sona erdi.'],
  previewWork: ['预览作品', 'Preview work', '작품 미리보기', '作品をプレビュー', 'Eseri önizle'],
  openWork: ['打开作品页', 'Open work page', '작품 페이지 열기', '作品ページを開く', 'Eser sayfasını aç'],
  loading: ['加载中…', 'Loading…', '불러오는 중…', '読み込み中…', 'Yükleniyor…'],
  unavailable: ['作品暂时无法加载。', 'This work cannot be loaded right now.', '작품을 불러올 수 없습니다.', '作品を読み込めません。', 'Bu eser şu anda yüklenemiyor.'],
  retry: ['重试', 'Retry', '다시 시도', '再試行', 'Tekrar dene'],
  approvedOn: ['通过于', 'Approved', '승인', '承認', 'Onay'],
  submissionTitle: ['提交我的作品', 'Submit my work', '내 작품 제출', '自分の作品を投稿', 'Eserimi gönder'],
  submissionIntro: ['仅限本人已公开的作品，审核通过后入榜。', 'Enter your own public work. It joins the leaderboard after approval.', '본인의 공개 작품만 제출할 수 있습니다. 승인 후 순위에 표시됩니다.', '投稿できるのは自分の公開作品のみです。審査後にランキングに掲載されます。', 'Yalnızca kendi yayımladığınız çalışmaları gönderebilirsiniz. Onaylananlar sıralamaya girer.'],
  chooseWork: ['选择要投递的作品', 'Choose a work', '작품 선택', '投稿する作品', 'Eser seç'],
  noteLabel: ['作品说明', 'Entry note', '작품 설명', '作品コメント', 'Eser notu'],
  notePlaceholder: ['选填：说明作品与主题的关系，最多 180 字。', 'Optional: connect the work to the theme, up to 180 characters.', '선택 사항: 주제와의 관계를 설명하세요. 최대 180자.', '任意：テーマとの関係を180文字以内で説明してください。', 'İsteğe bağlı: eseri temayla ilişkilendirin, en fazla 180 karakter.'],
  submit: ['提交投稿', 'Submit entry', '제출하기', '投稿する', 'Gönder'],
  submitting: ['提交中…', 'Submitting…', '제출 중…', '投稿中…', 'Gönderiliyor…'],
  submittedNotice: ['作品已提交，审核通过后会进入公开榜单。', 'Entry submitted. It will appear on the public board after approval.', '작품을 제출했습니다. 승인 후 공개 순위에 표시됩니다.', '投稿しました。承認後に公開ランキングへ表示されます。', 'Gönderim yapıldı. Onaydan sonra herkese açık listede görünecek.'],
  submitFailed: ['提交失败，请稍后重试。', 'Could not submit the entry. Try again.', '제출하지 못했습니다. 다시 시도하세요.', '投稿できませんでした。もう一度お試しください。', 'Gönderim yapılamadı. Yeniden deneyin.'],
  withdraw: ['撤回投稿', 'Withdraw', '철회', '投稿を取り消す', 'Geri çek'],
  withdrawing: ['撤回中…', 'Withdrawing…', '철회 중…', '取り消し中…', 'Geri çekiliyor…'],
  withdrawTitle: ['撤回这条投稿？', 'Withdraw this entry?', '이 제출을 철회할까요?', 'この投稿を取り消しますか？', 'Bu gönderim geri çekilsin mi?'],
  withdrawBody: ['撤回后，这件作品将从当前挑战的审核和榜单中移除；挑战仍开放时可以重新投稿。', 'The work will leave this challenge’s review and board. You can enter it again while the challenge remains open.', '이 작품은 현재 챌린지의 심사와 순위에서 제거됩니다. 챌린지가 열려 있으면 다시 제출할 수 있습니다.', '作品はこのチャレンジの審査とランキングから外れます。受付中は再投稿できます。', 'Eser bu meydan okumanın incelemesinden ve listesinden çıkarılır. Meydan okuma açıkken yeniden gönderilebilir.'],
  confirmWithdraw: ['确认撤回', 'Withdraw entry', '철회 확인', '取り消す', 'Geri çek'],
  withdrawNotice: ['投稿已撤回。', 'Entry withdrawn.', '제출을 철회했습니다.', '投稿を取り消しました。', 'Gönderim geri çekildi.'],
  withdrawFailed: ['无法撤回，请重试。', 'Could not withdraw the entry. Try again.', '철회하지 못했습니다. 다시 시도하세요.', '取り消せませんでした。再試行してください.', 'Geri çekilemedi. Yeniden deneyin.'],
  activeLimit: ['同一挑战最多同时保留 3 件待审或已通过作品；撤回或未通过的作品可重新投稿。', 'Up to 3 pending or approved entries can be active at once; withdrawn or rejected works can be entered again.', '같은 챌린지에서 심사 중이거나 승인된 작품을 동시에 최대 3개 제출할 수 있습니다. 철회되거나 반려된 작품은 다시 제출할 수 있습니다.', '同じチャレンジでは審査中・承認済みの作品を同時に3件まで投稿できます。取り消しまたは却下された作品は再投稿できます。', 'Aynı meydan okumada aynı anda en fazla 3 bekleyen veya onaylı gönderim bulunabilir. Geri çekilen ya da reddedilen eserler yeniden gönderilebilir.'],
  allEntered: ['你的公开作品都已在此挑战的投稿中。', 'All of your public works are already active in this challenge.', '공개 작품이 모두 이 챌린지에 제출되어 있습니다.', '公開作品はすべてこのチャレンジに投稿済みです。', 'Tüm herkese açık eserleriniz bu meydan okumaya gönderildi.'],
  signInTitle: ['登录后投稿', 'Sign in to submit', '로그인 후 제출', 'ログインして投稿', 'Göndermek için giriş yapın'],
  signInText: ['请从工作台登录，然后选择本人已发布作品投稿。', 'Sign in from your workspace, then choose one of your published works.', '작업 공간에서 로그인한 뒤 게시한 작품을 선택하세요.', 'マイページからログインし、公開作品を選んで投稿してください。', 'Çalışma alanınızdan giriş yapın ve yayımlanmış bir eserinizi seçin.'],
  openWorkspace: ['前往工作台', 'Open workspace', '작업 공간 열기', 'マイページを開く', 'Çalışma alanını aç'],
  loadingWorks: ['正在载入你的公开作品…', 'Loading your public work…', '공개 작품을 불러오는 중…', '公開作品を読み込んでいます…', 'Herkese açık eserleriniz yükleniyor…'],
  noWorksTitle: ['还没有可投递的公开作品', 'No public work to submit yet', '제출할 공개 작품이 없습니다', '投稿できる公開作品はまだありません', 'Gönderilecek herkese açık eser yok'],
  noWorksText: ['先发布一件作品并通过上架，再回来参加挑战。', 'Publish and list a work first, then return to enter the challenge.', '먼저 작품을 게시한 뒤 돌아와 챌린지에 참여하세요.', '先に作品を投稿・公開してから、チャレンジに参加してください。', 'Önce bir eser yayımlayıp listelemeden dönün ve meydan okumaya katılın.'],
  publishWork: ['发布作品', 'Publish work', '작품 게시하기', '作品を投稿', 'Eser yayımla'],
  stateUpcomingNote: ['挑战尚未到开始时间，投稿将在开始后开放。', 'This challenge has not started yet. Submissions open at the listed start time.', '아직 시작 전인 챌린지입니다. 시작 시간이 되면 제출할 수 있습니다.', 'このチャレンジはまだ開始前です。開始時刻になると投稿できます。', 'Bu meydan okuma henüz başlamadı. Belirtilen başlangıç saatinde gönderimler açılır.'],
  stateEndedNote: ['已到截止时间，投稿和撤回均已锁定，榜单进入评审。', 'The deadline has passed. Submission and withdrawal are locked, and the board is entering review.', '마감 시간이 지나 제출과 철회가 잠겼으며 순위가 심사 단계로 전환됩니다.', '締切を過ぎたため投稿と取り消しはロックされ、ランキングは審査へ移行します。', 'Son tarih geçti. Gönderim ve geri çekme kilitlendi; liste incelemeye geçiyor.'],
  stateReviewNote: ['投稿已关闭，评审正在进行。当前榜单只显示已通过的作品，主办方结束评审后状态会更新。', 'Submissions are closed while review is underway. This board shows approved entries only; its state updates when review ends.', '심사가 진행 중이라 제출이 마감되었습니다. 현재 순위에는 승인된 작품만 표시되며 심사 종료 후 상태가 업데이트됩니다.', '投稿は締め切られ、審査中です。ランキングには承認済み作品のみ表示され、審査終了後に状態が更新されます。', 'İnceleme sürerken gönderimler kapalıdır. Bu liste yalnızca onaylı eserleri gösterir; inceleme bitince durum güncellenir.'],
  stateClosedNote: ['本次挑战已结束，榜单将保留供查阅。', 'This challenge has ended. The board remains available to browse.', '이 챌린지는 종료되었으며 순위는 계속 확인할 수 있습니다.', 'このチャレンジは終了しました。ランキングは引き続き閲覧できます。', 'Bu meydan okuma sona erdi. Liste görüntülenmeye devam eder.'],
  yourEntries: ['我的投稿', 'My entries', '내 제출', '自分の投稿', 'Gönderimlerim'],
  ownEntryNote: ['我的说明', 'My note', '내 설명', '自分のコメント', 'Notum'],
  statusSubmitted: ['已投稿', 'Submitted', '제출됨', '投稿済み', 'Gönderildi'],
  statusPending: ['待审核', 'In review', '심사 중', '審査中', 'İncelemede'],
  statusApproved: ['已通过', 'Approved', '승인됨', '承認済み', 'Onaylandı'],
  statusRejected: ['未通过', 'Rejected', '반려됨', '却下', 'Reddedildi'],
  statusWithdrawn: ['已撤回', 'Withdrawn', '철회됨', '取り消し済み', 'Geri çekildi'],
} as const

type ChallengeCopy = { [Key in keyof typeof rows]: string }
const copies = new Map<Locale, ChallengeCopy>()

export function challengeWords(locale: Locale): ChallengeCopy {
  const index = { zh: 0, en: 1, ko: 2, ja: 3, tr: 4 }[locale]
  if (!copies.has(locale)) {
    copies.set(locale, Object.fromEntries(Object.entries(rows).map(([key, values]) => [key, values[index]])) as ChallengeCopy)
  }
  return copies.get(locale)!
}

export type ChallengeState = 'open' | 'review' | 'closed' | string

export type ChallengeEntry = {
  id: string
  work: string
  title: string
  credit: string
  likes: number
  editorPick?: boolean
  note?: string
  approvedAt?: number | string | null
}

export type ChallengeData = {
  id: string
  title: string
  brief?: string
  rules?: string | readonly string[]
  theme?: string
  state: ChallengeState
  starts: number | string
  ends: number | string
  featured?: boolean
  entryCount: number
  entries?: readonly ChallengeEntry[]
  created?: number
  updated?: number
  published?: number | null
}

export type ChallengeOwnEntry = {
  id: string
  challenge: string
  challengeTitle?: string
  work: string
  title?: string
  credit?: string
  note?: string
  state: string
  created?: number
  approvedAt?: number | string | null
  likes?: number
  editorPick?: boolean
}

export type ChallengeHub = {
  hub?: boolean
  challenges?: readonly ChallengeData[]
}

export type ChallengeDeskData = {
  works?: readonly (Work | Edition)[]
  challengeEntries?: readonly ChallengeOwnEntry[]
}

export function challengeSharePath(locale: Locale, id: string) {
  return localizedPath('/community?challenge=' + encodeURIComponent(id), locale)
}

export type ChallengesBoardProps = {
  locale: Locale
  hub: ChallengeHub
  desk?: Desk | null
  data?: ChallengeDeskData | null
  reload?: () => void | Promise<void>
  selectedId?: string
  onSelect?: (challenge: ChallengeData) => void
  onBack?: () => void
}

export type ChallengeDetailProps = {
  locale: Locale
  challenge: ChallengeData
  workIndex?: ReadonlyMap<string, Work>
  desk?: Desk | null
  data?: ChallengeDeskData | null
  reload?: () => void | Promise<void>
  onBack?: () => void
}

type ChallengeFilter = 'all' | 'open' | 'review' | 'closed'
type PreviewTarget = { work: string; title: string; credit?: string; note?: string }
type EntryDisplay = { entry: ChallengeEntry; rank: number }

const stateOf = (challenge: ChallengeData): 'open' | 'review' | 'closed' => {
  if (challenge.state === 'open') return 'open'
  if (challenge.state === 'review') return 'review'
  return 'closed'
}

const entryTotal = (challenge: ChallengeData) => {
  const count = Number(challenge.entryCount)
  return Number.isFinite(count) ? Math.max(0, count) : (challenge.entries?.length || 0)
}

const publicWorksOf = (items: readonly (Work | Edition)[]) =>
  items.filter(work => !work.hidden && work.published != null)

const entryLikes = (entry: Pick<ChallengeEntry, 'likes'>) => {
  const count = Number(entry.likes)
  return Number.isFinite(count) ? Math.max(0, count) : 0
}

const approvedTime = (value: ChallengeEntry['approvedAt']) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return numeric
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

const sortedEntries = (entries: readonly ChallengeEntry[] = []): ChallengeEntry[] =>
  [...entries].sort((left, right) =>
    Number(!!right.editorPick) - Number(!!left.editorPick) ||
    entryLikes(right) - entryLikes(left) ||
    approvedTime(left.approvedAt) - approvedTime(right.approvedAt) ||
    left.id.localeCompare(right.id))

function timestamp(value: ChallengeData['starts'] | ChallengeEntry['approvedAt']) {
  if (value === null || value === undefined || value === '') return null
  let time = typeof value === 'number' ? value : /^\d+$/.test(value.trim()) ? Number(value) : Date.parse(value)
  if (!Number.isFinite(time)) return null
  if (time < 100_000_000_000) time *= 1000
  return time
}

function moment(value: ChallengeData['starts'] | ChallengeEntry['approvedAt'], locale: Locale, fallback: string) {
  const time = timestamp(value)
  if (time === null) return fallback
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai',
  }).format(new Date(time))
}

const errorCopy = (error: unknown, locale: Locale, fallback: string) =>
  error instanceof ApiIssue && locale === 'zh' ? error.message : fallback

const ownStateLabel = (entry: ChallengeOwnEntry, locale: Locale) => {
  const t = challengeWords(locale)
  if (entry.state === 'pending') return t.statusPending
  if (entry.state === 'approved') return t.statusApproved
  if (entry.state === 'rejected') return t.statusRejected
  if (entry.state === 'withdrawn') return t.statusWithdrawn
  return t.statusSubmitted
}

const isActiveEntry = (entry: ChallengeOwnEntry) => entry.state === 'pending' || entry.state === 'approved'

function entryCountText(locale: Locale, count: number) {
  if (locale === 'zh') return count + ' 件入围作品'
  if (locale === 'en') return count + (count === 1 ? ' approved entry' : ' approved entries')
  if (locale === 'ko') return '승인 작품 ' + count + '개'
  if (locale === 'ja') return '承認作品 ' + count + '件'
  return count + ' onaylı eser'
}

function likeCountText(locale: Locale, count: number) {
  if (locale === 'zh') return count.toLocaleString(locale) + ' 次点赞'
  if (locale === 'en') return count.toLocaleString(locale) + (count === 1 ? ' like' : ' likes')
  if (locale === 'ko') return '좋아요 ' + count.toLocaleString(locale) + '개'
  if (locale === 'ja') return 'いいね ' + count.toLocaleString(locale) + '件'
  return count.toLocaleString(locale) + ' beğeni'
}

function ChallengeMeta({ challenge, locale, state = stateOf(challenge) }: {
  challenge: ChallengeData
  locale: Locale
  state?: ReturnType<typeof stateOf>
}) {
  const t = challengeWords(locale)
  return <div className="ch-meta">
    <span className="ch-state" data-state={state}>
      {state === 'open' ? t.stateOpen : state === 'review' ? t.stateReview : t.stateClosed}
    </span>
    {challenge.featured && <span className="ch-feature-label">
      <Icon name="flag" size={15}/>
      {t.featured}
    </span>}
    {challenge.theme && <span className="ch-theme"><span className="sr-only">{t.theme} </span><bdi>{challenge.theme}</bdi></span>}
  </div>
}

function EmptyPanel({ icon, title, text, action, actionLabel }: {
  icon: ReactNode
  title: string
  text: string
  action?: () => void
  actionLabel?: string
}) {
  return <div className="ch-empty">
    <span>{icon}</span>
    <h2>{title}</h2>
    <p>{text}</p>
    {action && actionLabel && <GlassButton size="sm" material="tinted" className="curation-primary" onClick={action}>{actionLabel}</GlassButton>}
  </div>
}

function locationChallengeId() {
  if (typeof location === 'undefined') return ''
  try {
    const query = new URLSearchParams(location.search).get('challenge') || ''
    const match = location.hash.match(/^#challenge=(.+)$/)
    return match ? decodeURIComponent(match[1]) : query
  } catch {
    return ''
  }
}

function clearChallengeLocation() {
  if (typeof location === 'undefined' || typeof history === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.delete('challenge')
  url.hash = ''
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}

function writeChallengeLocation(id: string, push: boolean) {
  if (typeof location === 'undefined' || typeof history === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.delete('challenge')
  url.hash = 'challenge=' + encodeURIComponent(id)
  const next = url.pathname + url.search + url.hash
  if (push) history.pushState(history.state, '', next)
  else history.replaceState(history.state, '', next)
}

function shareChallenge(locale: Locale, id: string) {
  return navigator.clipboard.writeText(new URL(challengeSharePath(locale, id), location.href).href)
}

function EntryPreviewDialog({ locale, target, onClose }: {
  locale: Locale
  target: PreviewTarget
  onClose: () => void
}) {
  const t = challengeWords(locale)
  const { data: work, failed, retry } = useData<Work>('/api/community?item=' + encodeURIComponent(target.work))
  const workHref = localizedPath('/community?item=' + encodeURIComponent(target.work), locale)
  return <Dialog wide title={target.title || target.work} onClose={onClose}>
    {failed ? <div className="ch-preview-message" role="alert">
      <Icon name="works" size={25}/>
      <p>{t.unavailable}</p>
      <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={t.previewWork}>
        <GlassButtonGroupItem onClick={retry}>{t.retry}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem asChild><a href={workHref}>{t.openWork}</a></GlassButtonGroupItem>
      </GlassButtonGroup>
    </div> : !work ? <div className="ch-preview-message" role="status" aria-busy>
      <Icon name="works" size={25}/><p>{t.loading}</p>
    </div> : <>
      <div className="ch-preview-meta">
        <bdi>{target.credit || work.credit || work.author}</bdi>
        <a href={workHref}>{t.openWork}<Icon name="out" size={14}/></a>
      </div>
      {target.note && <blockquote className="ch-preview-note"><bdi>{target.note}</bdi></blockquote>}
      <div className="ch-preview-stage">
        <PreviewStage
          key={target.work}
          locale={locale}
          preview
          tabs={<span className="ch-preview-label"><Icon name="works" size={15}/>{t.previewWork}</span>}
        >
          {() => <div className="ch-preview-frame"><WorkPreview work={work} locale={locale}/></div>}
        </PreviewStage>
      </div>
    </>}
  </Dialog>
}

export function ChallengesBoard({
  locale, hub, desk, data, reload, selectedId, onSelect, onBack,
}: ChallengesBoardProps) {
  const t = challengeWords(locale)
  const [filter, setFilter] = useState<ChallengeFilter>('all')
  const [routeId, setRouteId] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const challenges = useMemo(() => hub.challenges || [], [hub.challenges])
  // The hub supplies ranks and work IDs. Share one public index across the list
  // and the selected challenge, keeping full interactive previews on demand.
  const hasEntries = challenges.some(item => item.entries?.length)
  const { data: works } = useData<Work[]>(hasEntries ? '/api/community' : '')
  const workIndex = useMemo(() => new Map((works || [])
    .filter(work => !work.hidden && work.published != null && (work.picture || work.format === 'html'))
    .map(work => [work.id, work])), [works])
  const pushed = useRef(false)
  const restore = useRef<{ id: string; top: number } | null>(null)
  const controlled = selectedId !== undefined

  useEffect(() => {
    if (typeof window === 'undefined') return
    let initial = true
    const sync = () => {
      const next = locationChallengeId()
      setRouteId(next)
      if (next) setDismissed(false)
      if (!initial && controlled) {
        if (!next && selectedId && onBack) onBack()
        else if (next && next !== selectedId) {
          const target = challenges.find(challenge => challenge.id === next)
          if (target) onSelect?.(target)
        }
      }
      initial = false
    }
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [controlled, selectedId, onSelect, onBack, challenges])

  const activeId = controlled ? selectedId : dismissed ? '' : routeId
  const active = challenges.find(challenge => challenge.id === activeId)

  useEffect(() => {
    if (activeId || !restore.current || typeof window === 'undefined') return
    const target = restore.current
    restore.current = null
    const frame = window.requestAnimationFrame(() => {
      const card = Array.from(document.querySelectorAll<HTMLElement>('[data-challenge-key]'))
        .find(element => element.dataset.challengeKey === target.id)
      card?.querySelector<HTMLElement>('[data-challenge-open]')?.focus({ preventScroll: true })
      window.scrollTo({ top: target.top, left: 0 })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeId])

  function openChallenge(challenge: ChallengeData, event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (typeof window !== 'undefined') {
      restore.current = {
        id: challenge.id,
        top: window.scrollY || document.documentElement.scrollTop || 0,
      }
    }
    if (onSelect) {
      onSelect(challenge)
      return
    }
    setDismissed(false)
    setRouteId(challenge.id)
    if (typeof history !== 'undefined') {
      writeChallengeLocation(challenge.id, true)
      pushed.current = true
    } else if (typeof location !== 'undefined') {
      location.hash = 'challenge=' + encodeURIComponent(challenge.id)
    }
  }

  function closeChallenge() {
    if (!controlled) {
      setDismissed(true)
      setRouteId('')
      if (pushed.current && typeof history !== 'undefined') {
        pushed.current = false
        history.back()
      } else {
        clearChallengeLocation()
      }
    } else if (!onBack) {
      clearChallengeLocation()
    }
    onBack?.()
  }

  if (active) return <ChallengeDetail
    locale={locale}
    challenge={active}
    workIndex={workIndex}
    desk={desk}
    data={data}
    reload={reload}
    onBack={closeChallenge}
  />

  const filtered = challenges.filter(challenge => filter === 'all' || stateOf(challenge) === filter)
  const featured = filter === 'all' ? filtered.find(challenge => challenge.featured) : undefined
  const ordered = featured ? [featured, ...filtered.filter(challenge => challenge !== featured)] : filtered
  const openCount = challenges.filter(challenge => stateOf(challenge) === 'open').length

  return <section className="ch-board" aria-labelledby="ch-board-title">
    <header className="curation-head ch-board-head">
      <div>
        <h2 id="ch-board-title">{t.boardTitle}</h2>
        <p>{t.boardIntro}</p>
      </div>
      <CurationTabs
        className="ch-tabs"
        label={t.boardTitle}
        value={filter}
        onChange={setFilter}
        idBase="ch-board-filter"
        options={[
          { value: 'all', label: t.filterAll, count: challenges.length },
          { value: 'open', label: t.stateOpen, count: openCount },
          { value: 'review', label: t.stateReview, count: challenges.filter(challenge => stateOf(challenge) === 'review').length },
          { value: 'closed', label: t.stateClosed, count: challenges.filter(challenge => stateOf(challenge) === 'closed').length },
        ]}
      />
    </header>
    <div id="ch-board-filter-panel" role="tabpanel" aria-labelledby={'ch-board-filter-tab-' + filter}>
      {ordered.length ? <div className="ch-grid">
        {ordered.map(challenge => {
          const isFeatured = challenge === featured
          const first = challenge.entries?.[0]
          const cover = first && workIndex.get(first.work)
          return <article key={challenge.id} data-challenge-key={challenge.id} className={isFeatured ? 'ch-feature' : 'ch-card'}>
            <a className="ch-card-link" href={'#challenge=' + encodeURIComponent(challenge.id)}
              data-challenge-open onClick={event => openChallenge(challenge, event)}>
              {first && <div className="ch-card-art" aria-hidden inert>
                {cover ? <WorkPreview tile work={cover} locale={locale}/> : <span>{Array.from(first.title || first.work)[0]}</span>}
              </div>}
              <div className="ch-card-body">
                <ChallengeMeta challenge={challenge} locale={locale}/>
                <h3><bdi>{challenge.title}</bdi></h3>
                {challenge.brief && <p><bdi>{challenge.brief}</bdi></p>}
                <div className="ch-card-meta">
                  <span><Icon name="day" size={15}/>{t.deadline} {moment(challenge.ends, locale, t.dateUnavailable)}</span>
                  <span>{entryCountText(locale, entryTotal(challenge))}</span>
                </div>
              </div>
              <span className={'sn-button' + (isFeatured ? ' sn-primary' : '')}>
                {t.viewDetails}<Icon name="forward" size={15}/>
              </span>
            </a>
          </article>
        })}
      </div> : <EmptyPanel
        icon={<Icon name="day" size={26}/>}
        title={challenges.length ? t.emptyFilterTitle : t.emptyBoardTitle}
        text={challenges.length ? t.emptyFilterText : t.emptyBoardText}
        action={challenges.length ? () => setFilter('all') : undefined}
        actionLabel={t.clearFilter}
      />}
    </div>
  </section>
}

// Rows keep their native links and controls. Typing an entry note must not
// rerender every work preview or allocate a lens for each ranked work.
const Ranking = memo(function Ranking({ locale, visibleRanked, workIndex, setPreview }: {
  locale: Locale
  visibleRanked: EntryDisplay[]
  workIndex: ChallengeDetailProps['workIndex']
  setPreview: (target: PreviewTarget) => void
}) {
  const t = challengeWords(locale)
  return <ol className="ch-ranking">
    {visibleRanked.map(({ entry, rank }) => {
      const work = workIndex?.get(entry.work)
      const title = entry.title || entry.work
      const openPreview = () => setPreview({ work: entry.work, title, credit: entry.credit, note: entry.note })
      return <li className="ch-entry" key={entry.id} data-pick={entry.editorPick || undefined}>
        <button type="button" className="ch-entry-art" aria-label={t.previewWork + ': ' + title} onClick={openPreview}>
          {work ? <WorkPreview tile work={work} locale={locale}/> :
            <span aria-hidden>{Array.from(title)[0]}</span>}
        </button>
        <div className="ch-entry-main">
          <div className="ch-entry-meta">
            <span className="ch-rank">{String(rank).padStart(2, '0')}</span>
            {entry.editorPick && <span className="ch-pick-badge">{t.editorPick}</span>}
            <span className="ch-likes" aria-label={likeCountText(locale, entryLikes(entry))}>
              <svg width="15" height="15" aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.6" strokeLinejoin="round">
                <path d="M12 20.5 4.2 13C-1.5 7.4 5.7.4 11 5.7L12 6.8l1-1.1C18.3.4 25.5 7.4 19.8 13Z"/>
              </svg>
              {entryLikes(entry).toLocaleString(locale)}
            </span>
          </div>
          <h4><button type="button" onClick={openPreview}><bdi>{title}</bdi></button></h4>
          <div className="ch-entry-credit">
            <bdi>{entry.credit}</bdi>
            {entry.approvedAt != null && <span>{t.approvedOn} {moment(entry.approvedAt, locale, t.dateUnavailable)}</span>}
          </div>
          {entry.note && <blockquote className="ch-entry-note"><bdi>{entry.note}</bdi></blockquote>}
          <div className="sn-actions ch-entry-links">
            <button type="button" className="sn-button" onClick={openPreview}>
              <Icon name="play" size={14}/>{t.previewWork}</button>
            <a className="sn-button sn-quiet" href={localizedPath('/community?item=' + encodeURIComponent(entry.work), locale)}>
              {t.openWork}<Icon name="out" size={14}/></a>
          </div>
        </div>
      </li>
    })}
  </ol>
})

export function ChallengeDetail({
  locale, challenge, workIndex, desk, data, reload, onBack,
}: ChallengeDetailProps) {
  const t = challengeWords(locale)
  const state = stateOf(challenge)
  const [now, setNow] = useState(() => Date.now())
  const [localStates, setLocalStates] = useState<Map<string, { state: string; from: string }>>(() => new Map())
  const [pendingSubmissions, setPendingSubmissions] = useState<Set<string>>(() => new Set())
  const startsAt = timestamp(challenge.starts)
  const endsAt = timestamp(challenge.ends)
  const beforeStart = state === 'open' && startsAt !== null && now < startsAt
  const afterEnd = state === 'open' && endsAt !== null && now >= endsAt
  const accepting = state === 'open' && !beforeStart && !afterEnd
  const canSubmit = !!desk && accepting
  const rawOwnEntries = useMemo(() => (data?.challengeEntries || []).filter(entry => entry.challenge === challenge.id),
    [data?.challengeEntries, challenge.id])
  const ownEntries = useMemo(() => rawOwnEntries.map(entry => {
    const local = localStates.get(entry.id)
    return local ? { ...entry, state: local.state } : entry
  }), [rawOwnEntries, localStates])
  const entries = useMemo(() => {
    const staleOwnIds = new Set(ownEntries.filter(entry => entry.state !== 'approved').map(entry => entry.id))
    return sortedEntries(challenge.entries?.filter(entry => !staleOwnIds.has(entry.id)))
  }, [challenge.entries, ownEntries])
  const removedStaleCount = (challenge.entries?.length || 0) - entries.length
  const visibleEntryTotal = Math.max(entries.length, entryTotal(challenge) - removedStaleCount)
  const activeOwn = ownEntries.filter(isActiveEntry)
  const activeWorkIds = new Set([...activeOwn.map(entry => entry.work), ...pendingSubmissions])
  const activeEntryCount = activeOwn.length + [...pendingSubmissions].filter(work => !activeOwn.some(entry => entry.work === work)).length
  const publicWorks = useMemo(() => publicWorksOf(data?.works || []), [data?.works])
  const availableWorks = publicWorks.filter(work => !activeWorkIds.has(work.id))
  const [entryView, setEntryView] = useState<'all' | 'picks'>('all')
  const [selectedWork, setSelectedWork] = useState('')
  const [note, setNote] = useState('')
  const [preview, setPreview] = useState<PreviewTarget | null>(null)
  const [withdrawing, setWithdrawing] = useState<ChallengeOwnEntry | null>(null)
  const [busy, setBusy] = useState<'submit' | 'withdraw' | 'share' | null>(null)
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string } | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [shareState, setShareState] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const submitInFlight = useRef(false)
  const submitEpoch = useRef(0)
  const formState = useRef({
    challengeId: challenge.id,
    accountId: desk?.user.id || '',
    work: selectedWork,
    note,
  })
  formState.current = {
    challengeId: challenge.id,
    accountId: desk?.user.id || '',
    work: selectedWork,
    note,
  }
  const hasPicks = entries.some(entry => entry.editorPick)
  const visibleRanked = useMemo(() => {
    const ranked = entries.map((entry, index) => ({ entry, rank: index + 1 }))
    return entryView === 'picks' ? ranked.filter(item => item.entry.editorPick) : ranked
  }, [entries, entryView])
  const chosen = availableWorks.find(work => work.id === selectedWork)

  useEffect(() => {
    setNow(Date.now())
    if (typeof window === 'undefined') return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [challenge.id, challenge.starts, challenge.ends])

  useEffect(() => {
    submitEpoch.current += 1
    submitInFlight.current = false
    setBusy(null)
    setEntryView('all')
    setSelectedWork('')
    setNote('')
    setPreview(null)
    setWithdrawing(null)
    setFeedback(null)
    setShareState('')
    setLocalStates(new Map())
    setPendingSubmissions(new Set())
    return () => {
      submitEpoch.current += 1
      submitInFlight.current = false
    }
  }, [challenge.id, desk?.user.id])

  useEffect(() => {
    const availableIds = availableWorks.map(work => work.id)
    setSelectedWork(current => current && availableIds.includes(current) ? current : availableIds[0] || '')
  }, [data?.works, data?.challengeEntries, challenge.id, localStates, pendingSubmissions])

  useEffect(() => {
    const fresh = (data?.challengeEntries || []).filter(entry => entry.challenge === challenge.id)
    setLocalStates(current => {
      if (!current.size) return current
      const next = new Map(current)
      let changed = false
      for (const entry of fresh) {
        const override = next.get(entry.id)
        if (override && entry.state !== override.from) {
          next.delete(entry.id)
          changed = true
        }
      }
      return changed ? next : current
    })
    setPendingSubmissions(current => {
      if (!current.size) return current
      const active = new Set(fresh.filter(isActiveEntry).map(entry => entry.work))
      const next = new Set(current)
      let changed = false
      for (const work of current) {
        if (active.has(work)) {
          next.delete(work)
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [data?.challengeEntries, challenge.id])

  useEffect(() => {
    if (!hasPicks && entryView === 'picks') setEntryView('all')
  }, [hasPicks, entryView])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const before = document.title
    const label = challenge.title + ' · ' + brand(locale)
    document.title = label
    return () => { if (document.title === label) document.title = before }
  }, [challenge.title, locale])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.scrollTo({ top: 0, left: 0 })
    const frame = window.requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [challenge.id])

  async function refreshAfterWrite() {
    try { await reload?.() } catch { /* A refresh error must not turn a successful write into a failure. */ }
  }

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitInFlight.current || busy || !canSubmit || !desk || !selectedWork) return
    const currentNow = Date.now()
    if ((startsAt !== null && currentNow < startsAt) || (endsAt !== null && currentNow >= endsAt)) {
      setNow(currentNow)
      return
    }
    const epoch = submitEpoch.current
    const snapshot = {
      challengeId: challenge.id,
      accountId: desk.user.id,
      work: selectedWork,
      note,
      epoch,
    }
    const isCurrentEpoch = () =>
      submitEpoch.current === epoch &&
      formState.current.challengeId === snapshot.challengeId &&
      formState.current.accountId === snapshot.accountId
    const submittedWork = snapshot.work
    const submittedPayloadNote = snapshot.note.trim().slice(0, 180)
    submitInFlight.current = true
    setBusy('submit')
    setFeedback(null)
    try {
      await api('/api/network', {
        action: 'entrySubmit',
        challenge: snapshot.challengeId,
        work: submittedWork,
        note: submittedPayloadNote,
      }, snapshot.accountId)
      const reconciled = reconcileDraftAfterSubmit(snapshot, { ...formState.current, epoch: submitEpoch.current })
      if (!reconciled.sameContext) return
      const existing = rawOwnEntries.find(entry => entry.work === submittedWork)
      if (existing) {
        setLocalStates(current => new Map(current).set(existing.id, {
          state: 'pending',
          from: existing.state,
        }))
      }
      setPendingSubmissions(current => new Set(current).add(submittedWork))
      setNote(current => (current === snapshot.note ? '' : current))
      setSelectedWork(current => (current === snapshot.work ? '' : current))
      setFeedback({ text: t.submittedNotice })
      notifyPublication()
      await refreshAfterWrite()
    } catch (error) {
      if (isCurrentEpoch()) {
        setFeedback({ error: true, text: errorCopy(error, locale, t.submitFailed) })
      }
    } finally {
      if (isCurrentEpoch()) {
        submitInFlight.current = false
        setBusy(null)
      }
    }
  }

  async function confirmWithdraw() {
    if (!withdrawing || busy) return
    const currentNow = Date.now()
    if (endsAt !== null && currentNow >= endsAt) {
      setNow(currentNow)
      setDialogError(t.stateEndedNote)
      return
    }
    const entry = withdrawing
    setBusy('withdraw')
    setDialogError('')
    try {
      await api('/api/network', { action: 'entryWithdraw', id: entry.id }, desk?.user.id)
      setLocalStates(current => new Map(current).set(entry.id, {
        state: 'withdrawn',
        from: entry.state,
      }))
      setWithdrawing(null)
      setSelectedWork(entry.work)
      setFeedback({ text: t.withdrawNotice })
      notifyPublication()
      await refreshAfterWrite()
    } catch (error) {
      setDialogError(errorCopy(error, locale, t.withdrawFailed))
    } finally {
      setBusy(null)
    }
  }

  async function copyShare() {
    if (busy) return
    setBusy('share')
    try {
      await shareChallenge(locale, challenge.id)
      setShareState(t.copied)
    } catch {
      setShareState(t.copyFailed)
    } finally {
      setBusy(null)
      window.setTimeout(() => setShareState(''), 2600)
    }
  }

  function ownTitle(entry: ChallengeOwnEntry) {
    return entry.title || publicWorks.find(work => work.id === entry.work)?.title ||
      entries.find(publicEntry => publicEntry.work === entry.work)?.title || entry.work
  }

  function ownCredit(entry: ChallengeOwnEntry) {
    return entry.credit || publicWorks.find(work => work.id === entry.work)?.credit ||
      entries.find(publicEntry => publicEntry.work === entry.work)?.credit || ''
  }

  const rules = (typeof challenge.rules === 'string' ? challenge.rules : (challenge.rules || []).join('\n')).trim()
  const contextualState: 'open' | 'review' | 'closed' = afterEnd ? 'review' : state
  const stateNote = beforeStart ? t.stateUpcomingNote : afterEnd ? t.stateEndedNote :
    state === 'review' ? t.stateReviewNote : t.stateClosedNote
  const emptyEntryText = contextualState === 'open' ? t.emptyEntriesOpen :
    contextualState === 'review' ? t.emptyEntriesReview : t.emptyEntriesClosed

  return <article className="ch-detail" aria-labelledby="ch-detail-title">
    <div className="curation-toolbar ch-detail-toolbar">
      <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-labelledby="ch-detail-title">
        {onBack ? <GlassButtonGroupItem onClick={onBack}>
          <Icon name="back" size={16}/>{t.backToChallenges}</GlassButtonGroupItem> :
          <GlassButtonGroupItem asChild><a href={localizedPath('/community?tab=challenges', locale)}>
            <Icon name="back" size={16}/>{t.backToChallenges}</a></GlassButtonGroupItem>}
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem disabled={busy !== null} aria-label={t.share} data-swan-hint={t.share} onClick={copyShare}>
          <Icon name="pin" size={15}/><span className="ch-share-label">{t.share}</span>
        </GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
    {shareState && <p className={'curation-feedback' + (shareState === t.copied ? '' : ' curation-error')} role="status">{shareState}</p>}

    <header className="ch-detail-hero">
      <div>
        <ChallengeMeta challenge={challenge} locale={locale} state={contextualState}/>
        <h2 id="ch-detail-title" ref={heading} tabIndex={-1}><bdi>{challenge.title}</bdi></h2>
        {challenge.brief && <p className="ch-hero-brief"><bdi>{challenge.brief}</bdi></p>}
        {accepting && <GlassButton size="sm" material="tinted" className="curation-primary ch-jump"
          onClick={() => {
            const target = document.getElementById('ch-submit-title')
            target?.focus({ preventScroll: true })
            target?.scrollIntoView({ block: 'start' })
          }}>{t.submissionTitle}</GlassButton>}
      </div>
      <dl className="ch-period">
        <div><dt>{t.starts}</dt><dd>{moment(challenge.starts, locale, t.dateUnavailable)}</dd></div>
        <div><dt>{t.deadline}</dt><dd>{moment(challenge.ends, locale, t.dateUnavailable)}</dd></div>
      </dl>
    </header>

    <div className="ch-detail-grid sn-rail">
      <section className="ch-leaderboard" aria-labelledby="ch-leaderboard-title">
        <header className="ch-panel-head">
          <div>
            <h3 id="ch-leaderboard-title">{t.leaderboard} <span>{visibleEntryTotal}</span></h3>
            {entries.length > 0 && <p>{t.rankingMethod}</p>}
          </div>
          {hasPicks && <GlassTabs
            className="ch-leaderboard-filter"
            size="sm"
            aria-label={t.leaderboard}
            value={entryView}
            onValueChange={value => setEntryView(value)}
            options={[
              { value: 'all', label: t.allEntries },
              { value: 'picks', label: t.editorOnly },
            ]}
          />}
        </header>
        {visibleRanked.length ? <Ranking locale={locale} visibleRanked={visibleRanked} workIndex={workIndex} setPreview={setPreview}/> :
          <EmptyPanel icon={<Icon name="works" size={25}/>} title={t.emptyEntriesTitle} text={emptyEntryText}/>}
        {visibleEntryTotal > entries.length && <p className="ch-pending-note">{t.pendingEntriesNote}</p>}
      </section>

      <aside className="ch-side">
        <section className="ch-rules" aria-labelledby="ch-rules-title">
          <h3 id="ch-rules-title">{t.rules}</h3>
          <p className="ch-rules-text">{rules || t.noRules}</p>
          {!accepting && <p className="ch-state-note" role="note">{stateNote}</p>}
        </section>
        {feedback && <p className={'curation-feedback' + (feedback.error ? ' curation-error' : '')}
          role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        {accepting && <section className="sn-panel ch-submit" aria-labelledby="ch-submit-title">
          <header className="ch-panel-head">
            <div><h3 id="ch-submit-title" tabIndex={-1}>{t.submissionTitle}</h3><p>{t.submissionIntro}</p></div>
          </header>
          {!desk ? <div className="ch-locked">
            <span><Icon name="lock" size={18}/></span>
            <div><h4>{t.signInTitle}</h4><p>{t.signInText}</p>
              <GlassButton size="sm" material="tinted" className="curation-primary" asChild><a href={dashboardPath(locale, 'works')}>{t.openWorkspace}</a></GlassButton></div>
          </div> : data == null ? <div className="ch-locked">
            <span><Icon name="works" size={20}/></span>
            <div><p role="status">{t.loadingWorks}</p>{reload && <GlassButton size="sm" onClick={() => void refreshAfterWrite()}>{t.retry}</GlassButton>}</div>
          </div> : publicWorks.length === 0 ? <div className="ch-locked">
            <span><Icon name="works" size={20}/></span>
            <div><h4>{t.noWorksTitle}</h4><p>{t.noWorksText}</p>
              <GlassButton size="sm" material="tinted" className="curation-primary" asChild>
                <a href={dashboardPath(locale, 'new')}>{t.publishWork}</a>
              </GlassButton></div>
          </div> : activeEntryCount >= 3 ? <div className="ch-locked">
            <span><Icon name="check" size={20}/></span>
            <p>{t.activeLimit}</p>
          </div> : availableWorks.length === 0 ? <div className="ch-locked">
            <span><Icon name="check" size={20}/></span>
            <p>{t.allEntered}</p>
          </div> : <form className="sp-form ch-entry-form" onSubmit={submitEntry}>
            <label>{t.chooseWork}
              <SwanSelect required name="work" value={selectedWork} aria-label={t.chooseWork}
                onValueChange={setSelectedWork}>
                {availableWorks.map(work => <option key={work.id} value={work.id}>{work.title || work.id}</option>)}
              </SwanSelect>
            </label>
            {chosen && <div className="ch-chosen">
              <div className="ch-chosen-art"><WorkPreview tile privateView work={chosen} locale={locale}/></div>
              <div><strong><bdi>{chosen.title || chosen.id}</bdi></strong><span><bdi>{chosen.credit || chosen.author}</bdi></span></div>
            </div>}
            <label>{t.noteLabel}
              <span className="ch-counted"><textarea className="sn-field" value={note} maxLength={180} rows={3} placeholder={t.notePlaceholder}
                onChange={event => setNote(event.target.value)}/><small>{note.length}/180</small></span>
            </label>
            <p className="ch-active-limit">{t.activeLimit}</p>
            <GlassButton size="sm" type="submit" material="tinted" className="curation-primary" disabled={busy !== null || !selectedWork}>
              {busy === 'submit' ? t.submitting : t.submit}
            </GlassButton>
          </form>}
        </section>}

        {ownEntries.length > 0 && <section className="ch-own" aria-labelledby="ch-own-title">
          <header className="ch-panel-head">
            <h3 id="ch-own-title">{t.yourEntries} <span>{ownEntries.length}</span></h3>
          </header>
          <ul>
            {ownEntries.map(entry => {
              const title = ownTitle(entry)
              const credit = ownCredit(entry)
              const canWithdraw = canSubmit && !!desk && isActiveEntry(entry)
              const statusText = ownStateLabel(entry, locale)
              return <li key={entry.id}>
                <div className="ch-own-head">
                  <div><strong><bdi>{title}</bdi></strong>{credit && <span><bdi>{credit}</bdi></span>}</div>
                  <span className="ch-own-status" data-state={entry.state}>{statusText}</span>
                </div>
                {entry.note && <p className="ch-own-note"><b>{t.ownEntryNote}</b><bdi>{entry.note}</bdi></p>}
                <div className="ch-own-actions">
                  <button type="button" className="ch-text-action" onClick={() => setPreview({ work: entry.work, title, credit, note: entry.note })}>
                    <Icon name="play" size={14}/>{t.previewWork}
                  </button>
                  <a className="ch-text-action" href={localizedPath('/community?item=' + encodeURIComponent(entry.work), locale)}>
                    <Icon name="out" size={14}/>{t.openWork}
                  </a>
                  {canWithdraw && <button type="button" className="ch-text-action ch-withdraw-action" disabled={busy !== null}
                    onClick={() => { setDialogError(''); setWithdrawing(entry) }}>
                    <Icon name="close" size={14}/>{t.withdraw}
                  </button>}
                </div>
              </li>
            })}
          </ul>
        </section>}
      </aside>
    </div>

    {preview && <EntryPreviewDialog key={preview.work + ':' + preview.title} locale={locale} target={preview} onClose={() => setPreview(null)}/>}
    {withdrawing && <Dialog title={t.withdrawTitle} onClose={() => { if (busy !== 'withdraw') setWithdrawing(null) }}>
      <p>{t.withdrawBody}</p>
      <div className="ch-confirm-target"><Icon name="works" size={17}/><bdi>{ownTitle(withdrawing)}</bdi></div>
      {dialogError && <p className="uc-error" role="alert">{dialogError}</p>}
      <footer>
        <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={t.withdrawTitle}
          disabled={busy === 'withdraw'} aria-busy={busy === 'withdraw'}>
          <GlassButtonGroupItem onClick={() => setWithdrawing(null)}>{t.cancel}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem className="text-kind-removed" onClick={confirmWithdraw}>
            {busy === 'withdraw' ? t.withdrawing : t.confirmWithdraw}
          </GlassButtonGroupItem>
        </GlassButtonGroup>
      </footer>
    </Dialog>}
  </article>
}
