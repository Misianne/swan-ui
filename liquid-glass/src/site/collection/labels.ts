import { brand, GLASS_PROJECT, LOCALES, type Locale } from '../i18n'
import type { Entry } from './catalog'

const words = {
  unlisted: ['这个资源暂未上架。', 'This resource is currently unavailable.', '현재 이용할 수 없는 자료입니다.', 'このリソースは現在公開されていません。', 'Bu kaynak şu an yayında değil.'],
  components: ['组件库', 'Components', '컴포넌트', 'コンポーネント', 'Bileşenler'],
  inspiration: ['设计灵感', 'Design inspiration', '디자인 영감', 'デザインのヒント', 'Tasarım ilhamı'],
  componentSummary: ['浏览界面组件，试用交互效果，查看用法与设计细节。', 'Browse interface components, try their interactions and explore usage and design details.', '인터페이스 컴포넌트를 살펴보고 상호작용과 사용법을 확인하세요.', 'UI コンポーネントを試し、使い方やデザインの詳細を確認できます。', 'Arayüz bileşenlerine göz atın, etkileşimleri deneyin ve kullanım ayrıntılarını inceleyin.'],
  inspirationSummary: ['逐步体验界面流程，了解每一步使用的组件与交互。', 'Explore interface flows step by step and see the components behind each interaction.', '화면 흐름을 단계별로 체험하고 각 단계의 컴포넌트를 살펴보세요.', '画面の流れを順に体験し、各ステップの操作やコンポーネントを確認できます。', 'Ekran akışlarını adım adım deneyin ve her etkileşimde kullanılan bileşenleri inceleyin.'],
  search: ['搜索组件或场景', 'Find components or flows', '컴포넌트 및 흐름 검색', 'コンポーネントやフローを検索', 'Bileşen veya akış ara'],
  clear: ['清空', 'Clear', '지우기', 'クリア', 'Temizle'],
  all: ['全部组件', 'All components', '모든 컴포넌트', 'すべて', 'Tüm bileşenler'],
  glass: [GLASS_PROJECT, GLASS_PROJECT, GLASS_PROJECT, GLASS_PROJECT, GLASS_PROJECT],
  glassRepo: ['原项目仓库', 'Original repository', '원본 저장소', 'オリジナルのリポジトリ', 'Orijinal depo'],
  community: ['社区精选', 'Community', '커뮤니티', 'コミュニティ', 'Topluluk'],
  categories: ['分类', 'Categories', '카테고리', 'カテゴリ', 'Kategoriler'],
  allCategories: ['全部分类', 'All categories', '전체 카테고리', 'すべてのカテゴリ', 'Tüm kategoriler'],
  previous: ['上一页', 'Previous', '이전', '前へ', 'Önceki'],
  next: ['下一页', 'Next', '다음', '次へ', 'Sonraki'],
  indexLoading: ['正在加载组件…', 'Loading components…', '컴포넌트 불러오는 중…', 'コンポーネントを読み込み中…', 'Bileşenler yükleniyor…'],
  indexError: ['21st 目录加载失败', '21st library unavailable', '21st 목록을 불러올 수 없습니다', '21st 一覧を読み込めません', '21st kataloğu yüklenemedi'],
  retry: ['重试', 'Retry', '재시도', '再試行', 'Yeniden dene'],
  basic: ['基础控件', 'Controls', '기본 컨트롤', '基本操作', 'Denetimler'],
  forms: ['表单与输入', 'Forms & input', '양식 및 입력', 'フォームと入力', 'Form ve giriş'],
  nav: ['导航与菜单', 'Navigation', '탐색 및 메뉴', 'ナビゲーション', 'Gezinme'],
  overlay: ['弹层与反馈', 'Overlays & feedback', '오버레이 및 피드백', '通知とフィードバック', 'Katmanlar ve geri bildirim'],
  blocks: ['页面区块', 'Page sections', '페이지 섹션', 'ページセクション', 'Sayfa bölümleri'],
  filter: ['筛选', 'Filters', '필터', '絞り込み', 'Filtreler'],
  featured: ['精选', 'Featured', '추천', 'おすすめ', 'Öne çıkanlar'],
  latest: ['最新', 'Latest', '최신', '新着', 'En yeni'],
  popular: ['热门', 'Popular', '인기', '人気', 'Popüler'],
  quiet: ['收藏数据还不够，暂按精选排序。', 'Showing featured picks until there are enough saves.', '아직 저장 수가 적어 추천순으로 표시합니다.', '保存数が少ないため、おすすめ順に表示します。', 'Yeterli kayıt olana dek öne çıkanlar gösteriliyor.'],
  allScenes: ['全部场景', 'All flows', '모든 흐름', 'すべてのフロー', 'Tüm akışlar'],
  web: ['网页设计', 'Web', '웹', 'ウェブ', 'Web'],
  mobile: ['移动应用', 'Mobile', '모바일', 'モバイル', 'Mobil'],
  empty: ['没有匹配的结果', 'No results', '검색 결과가 없어요', '該当する項目がありません', 'Sonuç yok'],
  reset: ['重置筛选', 'Reset filters', '필터 초기화', '条件をリセット', 'Filtreleri sıfırla'],
  related: ['相关组件', 'Related components', '관련 컴포넌트', '関連コンポーネント', 'İlgili bileşenler'],
  ideas: ['相关设计灵感', 'Related flows', '관련 디자인', '関連フロー', 'İlgili akışlar'],
  use: ['用这些组件实现', 'Build with these components', '구현에 사용할 컴포넌트', 'この画面を構成する要素', 'Bu bileşenlerle oluşturun'],
  reference: ['原站参考', 'Design reference', '원본 참고', '参考サイト', 'Tasarım kaynağı'],
  study: ['交互与源码由天鹅 UI 独立编写，原项目见参考链接。','Interaction and code by Swan UI. The reference link leads to the original project.','인터랙션과 코드는 Swan UI가 제작했습니다. 원본은 참고 링크에서 확인하세요.','操作例とコードはSwan UIによる独自実装です。元のプロジェクトは参考リンクから。','Etkileşim ve kod Swan UI tarafından yazıldı. Özgün proje için bağlantıyı izle.'],
  source: ['作者源码', 'Original source', '원본 소스', '作者のソース', 'Kaynak kod'],
  prompt: ['复制 AI 提示词', 'Copy AI prompt', 'AI 프롬프트 복사', 'AI プロンプトをコピー', 'AI istemini kopyala'],
  request: ['在现有 React 项目中实现以下界面。沿用项目的排版和颜色，适配手机、键盘操作与减少动态效果偏好。', 'Implement this interface in the current React app. Use its typography and colors. Support mobile, keyboard navigation and reduced motion.', '현재 React 앱에서 다음 UI를 구현하세요. 기존 서체와 색상을 사용하고 모바일, 키보드 및 동작 줄이기를 지원하세요.', '既存の React アプリにこの UI を実装してください。既存の書体と色を使い、モバイル、キーボード、視差効果の低減に対応してください。', 'Bu arayüzü mevcut React projesinde uygulayın. Projenin yazı tiplerini ve renklerini kullanın. Mobil, klavye ve azaltılmış hareketi destekleyin.'],
  copyFailed: ['复制失败，请重试', 'Copy failed. Try again.', '복사 실패. 다시 시도하세요.', 'コピーに失敗しました', 'Kopyalanamadı. Tekrar deneyin.'],
  docs: ['完整文档', 'Documentation', '전체 문서', 'ドキュメント', 'Dokümanlar'],
  wide: ['桌面预览', 'Desktop preview', '데스크톱 미리보기', 'デスクトップ表示', 'Masaüstü önizleme'],
  phone: ['手机预览', 'Mobile preview', '모바일 미리보기', 'モバイル表示', 'Mobil önizleme'],
  retryDevice: ['重新加载预览', 'Reload preview', '미리보기 다시 로드', 'プレビューを再読み込み', 'Önizlemeyi yenile'],
  deviceFit: ['适应窗口', 'Fit to window', '창에 맞추기', 'ウィンドウに合わせる', 'Pencereye sığdır'],
  deviceSize: ['原始大小', 'Actual size', '실제 크기', '実際のサイズ', 'Gerçek boyut'],
  usage: ['将源码保存为项目中的 TSX 文件，保留文件开头的许可声明。', 'Save the source as a TSX file in your project and keep the license header.', '소스를 프로젝트의 TSX 파일로 저장하고 상단의 라이선스를 유지하세요.', 'コードを TSX ファイルとして保存し、冒頭のライセンスを残してください。', 'Kodu projenizde bir TSX dosyası olarak kaydedin ve lisans başlığını koruyun.'],
  mobbin: ['在 Mobbin 查看参考', 'View on Mobbin', 'Mobbin에서 보기', 'Mobbin で見る', 'Mobbin’de incele'],
  ref: ['Mobbin 参考', 'Mobbin reference', 'Mobbin 참고', 'Mobbin 参考', 'Mobbin örneği'],
  notice: ['天鹅 UI 原创流程示意。查看原站内容可能需要登录。', 'Original Swan UI flow. Mobbin may require sign-in.', 'Swan UI가 만든 예시입니다. Mobbin 로그인이 필요할 수 있습니다.', 'Swan UI のオリジナル例です。Mobbin の閲覧にはログインが必要な場合があります。', 'Swan UI özgün örneği. Mobbin oturum açmanızı isteyebilir.'],
  steps: ['交互流程', 'User flow', '사용자 흐름', '操作フロー', 'Kullanıcı akışı'],
} satisfies Record<string, [string, string, string, string, string]>

export type Section = 'components' | 'inspiration'
export type Labels = Record<keyof typeof words, string>
export function labels(locale: Locale) {
  const i = LOCALES.indexOf(locale)
  return Object.fromEntries(Object.entries(words).map(([key, texts]) => [key, texts[i]])) as Labels
}

export function collectionCard(section: Section, locale: Locale, entry?: Entry) {
  const t = labels(locale)
  return {
    path: '/' + section + (entry ? '/' + entry.slug : ''),
    title: [entry?.title[locale], t[section], brand(locale)].filter(Boolean).join(' · '),
    description: !entry ? (section === 'components' ? t.componentSummary : t.inspirationSummary)
      : entry.kind === 'glass' ? entry.doc.description[locale]
      : (entry.kind === 'scene' ? entry.scene : entry.sample).summary[locale],
  }
}
