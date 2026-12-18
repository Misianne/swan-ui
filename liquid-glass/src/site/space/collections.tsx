import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassLens, GlassTabs } from '@/components/liquid-glass'
import { SwanSelect } from '@/site/controls/choice'
import { brand, dashboardPath, localizedPath, type Locale } from '../i18n'
import { ApiIssue, api, notifyPublication, useData, type Desk, type Edition, type Kind, type Work } from './model'
import { Badge, PortalInput } from './portal'
import { Avatar, Dialog, PassivePreview, WorkPreview } from './preview'
import { Icon, Search } from './controls'
import { words } from './words'
import './collections.css'

const rows = {
  studioTitle: ['作品集与主题合集', 'Portfolios & themed collections', '포트폴리오와 주제 컬렉션', '作品集とテーマコレクション', 'Portföyler ve temalı koleksiyonlar'],
  studioIntro: ['整理公开作品，或建立经审核后分享的主题合集。', 'Organize public work, or curate themed collections for review and sharing.', '공개 작품을 정리하거나 심사 후 공유할 주제 컬렉션을 만드세요.', '公開作品をまとめ、審査後に共有するテーマコレクションを作成しましょう。', 'Herkese açık çalışmalarınızı düzenleyin veya paylaşım için temalı koleksiyonlar oluşturun.'],
  workspaceCount: ['个合集', 'collections', '개의 컬렉션', '件のコレクション', 'koleksiyon'],
  newCollection: ['新建合集', 'New collection', '컬렉션 만들기', 'コレクションを作成', 'Koleksiyon oluştur'],
  limitReached: ['最多可创建 12 个合集。', 'You can create up to 12 collections.', '컬렉션은 최대 12개까지 만들 수 있습니다.', 'コレクションは最大12件まで作成できます。', 'En fazla 12 koleksiyon oluşturabilirsiniz.'],
  filterAll: ['全部', 'All', '전체', 'すべて', 'Tümü'],
  filterPublic: ['已公开', 'Public', '공개', '公開中', 'Herkese açık'],
  filterHidden: ['已隐藏', 'Hidden', '숨김', '非公開', 'Gizli'],
  filterReview: ['审核状态', 'Review', '심사', '審査', 'İnceleme'],
  emptyStudioTitle: ['还没有合集', 'No collections yet', '아직 컬렉션이 없습니다', 'まだコレクションはありません', 'Henüz koleksiyon yok'],
  emptyStudioText: ['把当前公开的作品编排成作品集，或做成有清晰主题的策展合集。', 'Arrange your public work into a portfolio, or build a clear themed collection.', '공개 작품을 포트폴리오나 뚜렷한 주제의 컬렉션으로 구성해 보세요.', '公開作品を作品集やテーマの明確なコレクションにまとめましょう。', 'Herkese açık çalışmalarınızı portföye veya belirgin temalı bir koleksiyona dönüştürün.'],
  emptyFilterTitle: ['这个筛选下没有合集', 'No collections in this filter', '이 필터에 해당하는 컬렉션이 없습니다', 'この条件のコレクションはありません', 'Bu filtrede koleksiyon yok'],
  emptyFilterText: ['切换筛选查看其他合集。', 'Switch the filter to see your other collections.', '다른 필터를 선택해 다른 컬렉션을 확인하세요.', '絞り込みを切り替えて他のコレクションを表示してください。', 'Diğer koleksiyonları görmek için filtreyi değiştirin.'],
  editTitle: ['编辑合集', 'Edit collection', '컬렉션 편집', 'コレクションを編集', 'Koleksiyonu düzenle'],
  createTitle: ['新建合集', 'New collection', '새 컬렉션', '新しいコレクション', 'Yeni koleksiyon'],
  detailsTitle: ['合集信息', 'Collection details', '컬렉션 정보', 'コレクション情報', 'Koleksiyon bilgileri'],
  titleLabel: ['合集标题', 'Collection title', '컬렉션 제목', 'コレクション名', 'Koleksiyon başlığı'],
  titlePlaceholder: ['例如：音乐播放器', 'e.g. Music players', '예: 음악 플레이어', '例：音楽プレーヤー', 'Ör. Müzik çalarlar'],
  descriptionLabel: ['简介', 'Description', '소개', '説明', 'Açıklama'],
  descriptionPlaceholder: ['说明这组作品的共同主题或编排理由。', 'Explain what ties these works together.', '이 작품들을 묶는 공통 주제나 이유를 적어 주세요.', 'これらをまとめるテーマや選定理由を書きます。', 'Bu eserleri bir araya getiren temayı veya seçim nedeninizi açıklayın.'],
  kindLabel: ['合集类型', 'Collection type', '컬렉션 유형', 'コレクションの種類', 'Koleksiyon türü'],
  kindPortfolio: ['个人作品集', 'Portfolio', '포트폴리오', '作品集', 'Portföy'],
  kindTopic: ['主题策展', 'Themed collection', '주제 컬렉션', 'テーマコレクション', 'Temalı koleksiyon'],
  visibilityLabel: ['公开状态', 'Visibility', '공개 상태', '公開設定', 'Görünürlük'],
  visibilityPublic: ['公开分享', 'Public', '공개', '公開', 'Herkese açık'],
  visibilityHidden: ['仅自己可见', 'Hidden', '나만 보기', '非公開', 'Gizli'],
  portfolioPublicNote: ['公开的个人作品集保存后直接发布，访客可立即查看。', 'A public portfolio publishes immediately and can be viewed right away.', '공개 포트폴리오는 저장 즉시 게시되어 방문자가 볼 수 있습니다.', '公開の作品集は保存後すぐ公開され、閲覧できます。', 'Herkese açık bir portföy kaydedilince hemen yayımlanır ve görüntülenebilir.'],
  portfolioOwnOnly: ['个人作品集只能收录本人当前公开的作品。', 'A portfolio can include your own currently public works only.', '포트폴리오에는 본인의 현재 공개 작품만 넣을 수 있습니다.', '個人作品集にはご自身の現在公開中の作品のみ追加できます。', 'Portföy yalnızca size ait, şu anda herkese açık eserleri içerebilir.'],
  topicPendingNote: ['公开的主题策展需要审核，通过后才会出现在社区合集页。', 'A public themed collection is reviewed before it appears on the community collections page.', '공개 주제 컬렉션은 심사 후 커뮤니티 컬렉션 페이지에 표시됩니다.', '公開のテーマコレクションは審査後にコミュニティのコレクションページへ表示されます。', 'Herkese açık temalı koleksiyon, topluluk koleksiyonları sayfasında görünmeden önce incelenir.'],
  hiddenNote: ['隐藏的合集不会出现在公开主页或社区中。', 'Hidden collections never appear on public profiles or in the community.', '숨긴 컬렉션은 공개 프로필과 커뮤니티에 표시되지 않습니다.', '非公開のコレクションは公開ページやコミュニティに表示されません。', 'Gizli koleksiyonlar herkese açık profillerde veya toplulukta görünmez.'],
  cover: ['封面', 'Cover', '표지', '表紙', 'Kapak'],
  coverHint: ['第一件作品将用作封面，调整排序即可更换。', 'Move a work to the first position to use it as the cover.', '첫 번째 작품이 표지가 됩니다. 순서를 바꿔 표지를 변경하세요.', '先頭の作品が表紙になります。並べ替えると変更できます。', 'Bir eseri kapak yapmak için ilk sıraya taşıyın.'],
  selectedTitle: ['已选作品', 'Selected works', '선택한 작품', '選択した作品', 'Seçilen eserler'],
  selectedHint: ['顺序就是公开页的展示顺序。', 'This order is how visitors will see the works.', '이 순서가 공개 페이지의 표시 순서입니다.', 'この順番が公開ページの表示順になります。', 'Bu sıra, ziyaretçilerin göreceği çalışma sırasıdır.'],
  pickerTitle: ['添加公开作品', 'Add public work', '공개 작품 추가', '公開作品を追加', 'Herkese açık eser ekle'],
  pickerHintPortfolio: ['个人作品集只能选择本人当前公开的作品，最多 30 件。', 'A portfolio can include your own currently public work only, up to 30 items.', '포트폴리오에는 본인의 현재 공개 작품만 최대 30개 선택할 수 있습니다.', '個人作品集にはご自身の現在公開中の作品のみ、最大30件選択できます。', 'Portföyünüzde yalnızca size ait, şu anda herkese açık eserlerden en fazla 30 öğe seçilebilir.'],
  pickerHintTopic: ['主题策展可选择本人或社区当前公开的作品，最多 30 件。', 'A themed collection can include your own or the community’s currently public work, up to 30 items.', '주제 컬렉션에는 본인 또는 커뮤니티의 현재 공개 작품을 최대 30개 선택할 수 있습니다.', 'テーマコレクションにはご自身またはコミュニティの現在公開中の作品を最大30件追加できます。', 'Temalı koleksiyona kendinizin veya topluluğun şu anda herkese açık eserlerinden en fazla 30 öğe eklenebilir.'],
  noPickerResults: ['没有匹配的公开作品。', 'No public work matches this search.', '검색과 일치하는 공개 작품이 없습니다.', '検索に一致する公開作品はありません。', 'Aramayla eşleşen herkese açık eser yok.'],
  noPickerWorks: ['暂无可添加的公开作品。', 'No public work is available to add.', '추가할 수 있는 공개 작품이 없습니다.', '追加できる公開作品はありません。', 'Eklenecek herkese açık eser yok.'],
  emptySelected: ['还没有选择作品', 'No works selected yet', '아직 선택한 작품이 없습니다', 'まだ作品が選択されていません', 'Henüz eser seçilmedi'],
  publicLoading: ['正在加载社区公开作品…', 'Loading public community work…', '커뮤니티 공개 작품을 불러오는 중…', 'コミュニティの公開作品を読み込み中…', 'Topluluk eserleri yükleniyor…'],
  publicLoadFailed: ['部分公开作品暂时未加载，仍可选择已载入的本人或社区作品。', 'Some public work could not be loaded. You can still pick from the works already shown.', '일부 공개 작품을 불러오지 못했습니다. 이미 표시된 작품은 계속 선택할 수 있습니다.', '一部の公開作品を読み込めません。表示済みの作品は引き続き選択できます。', 'Bazı herkese açık eserler yüklenemedi. Görünen eserlerden seçim yapmaya devam edebilirsiniz.'],
  retry: ['重试', 'Retry', '다시 시도', '再試行', 'Tekrar dene'],
  setCover: ['设为封面', 'Set as cover', '표지로 지정', '表紙に設定', 'Kapak yap'],
  moveUp: ['上移', 'Move up', '위로 이동', '上へ移動', 'Yukarı taşı'],
  moveDown: ['下移', 'Move down', '아래로 이동', '下へ移動', 'Aşağı taşı'],
  removeItem: ['从合集移除', 'Remove from collection', '컬렉션에서 제거', 'コレクションから外す', 'Koleksiyondan kaldır'],
  itemNote: ['编辑推荐语', 'Editorial note', '추천 문구', 'おすすめコメント', 'Editör notu'],
  itemNotePlaceholder: ['选填，说明这件作品为什么入选', 'Optional: why this work belongs here', '선택 사항: 이 작품을 고른 이유', '任意：この作品を選んだ理由', 'İsteğe bağlı: bu eserin neden burada olduğu'],
  save: ['保存合集', 'Save collection', '컬렉션 저장', 'コレクションを保存', 'Koleksiyonu kaydet'],
  saving: ['保存中…', 'Saving…', '저장 중…', '保存中…', 'Kaydediliyor…'],
  cancel: ['取消', 'Cancel', '취소', 'キャンセル', 'İptal'],
  delete: ['删除合集', 'Delete collection', '컬렉션 삭제', 'コレクションを削除', 'Koleksiyonu sil'],
  deleting: ['删除中…', 'Deleting…', '삭제 중…', '削除中…', 'Siliniyor…'],
  deleteTitle: ['删除这个合集？', 'Delete this collection?', '이 컬렉션을 삭제할까요?', 'このコレクションを削除しますか？', 'Bu koleksiyon silinsin mi?'],
  deleteBody: ['合集和里面的编排会被永久移除，作品本身不受影响。', 'The collection and its arrangement will be permanently removed. Your works are unaffected.', '컬렉션과 구성이 영구 삭제되며 작품 자체는 유지됩니다.', 'コレクションと並びは完全に削除されます。作品自体は残ります。', 'Koleksiyon ve düzeni kalıcı olarak kaldırılır. Eserleriniz etkilenmez.'],
  edit: ['编辑', 'Edit', '편집', '編集', 'Düzenle'],
  hide: ['隐藏合集', 'Hide collection', '컬렉션 숨기기', 'コレクションを非公開', 'Koleksiyonu gizle'],
  unhide: ['重新公开', 'Make public', '다시 공개', '公開に戻す', 'Herkese aç'],
  share: ['复制合集链接', 'Copy collection link', '컬렉션 링크 복사', 'コレクションリンクをコピー', 'Koleksiyon bağlantısını kopyala'],
  openPublic: ['查看公开页', 'View public page', '공개 페이지 보기', '公開ページを見る', 'Herkese açık sayfayı aç'],
  statusPublished: ['已发布', 'Published', '게시됨', '公開中', 'Yayımlandı'],
  statusPending: ['待审核', 'In review', '심사 중', '審査中', 'İncelemede'],
  statusRejected: ['需修改', 'Needs edits', '수정 필요', '要修正', 'Düzenleme gerekli'],
  statusHidden: ['已隐藏', 'Hidden', '숨김', '非公開', 'Gizli'],
  statusDraft: ['草稿', 'Draft', '초안', '下書き', 'Taslak'],
  statusApproved: ['已通过', 'Approved', '승인됨', '承認済み', 'Onaylandı'],
  reviewReason: ['审核说明', 'Review note', '심사 메모', '審査メモ', 'İnceleme notu'],
  saved: ['合集已保存。', 'Collection saved.', '컬렉션이 저장되었습니다.', 'コレクションを保存しました。', 'Koleksiyon kaydedildi.'],
  updated: ['合集已更新。', 'Collection updated.', '컬렉션이 업데이트되었습니다.', 'コレクションを更新しました。', 'Koleksiyon güncellendi.'],
  removed: ['合集已删除。', 'Collection deleted.', '컬렉션이 삭제되었습니다.', 'コレクションを削除しました。', 'Koleksiyon silindi.'],
  copied: ['链接已复制。', 'Link copied.', '링크를 복사했습니다.', 'リンクをコピーしました。', 'Bağlantı kopyalandı.'],
  copyFailed: ['无法复制链接，请从地址栏复制。', 'Could not copy the link. Copy it from the address bar.', '링크를 복사하지 못했습니다. 주소창에서 복사하세요.', 'リンクをコピーできません。アドレスバーからコピーしてください。', 'Bağlantı kopyalanamadı. Adres çubuğundan kopyalayın.'],
  titleRequired: ['请填写合集标题。', 'Enter a collection title.', '컬렉션 제목을 입력하세요.', 'コレクション名を入力してください。', 'Koleksiyon başlığı girin.'],
  itemsRequired: ['请至少选择一件公开作品。', 'Select at least one public work.', '공개 작품을 하나 이상 선택하세요.', '公開作品を1件以上選択してください。', 'En az bir herkese açık eser seçin.'],
  itemsTooMany: ['每个合集最多选择 30 件作品。', 'Select no more than 30 works per collection.', '컬렉션마다 최대 30개 작품을 선택할 수 있습니다.', '1つのコレクションに最大30件まで選択できます。', 'Koleksiyon başına en fazla 30 eser seçin.'],
  saveFailed: ['无法保存合集，请重试。', 'Could not save the collection. Try again.', '컬렉션을 저장하지 못했습니다. 다시 시도하세요.', 'コレクションを保存できませんでした。再試行してください。', 'Koleksiyon kaydedilemedi. Yeniden deneyin.'],
  updateFailed: ['无法更新合集，请重试。', 'Could not update the collection. Try again.', '컬렉션을 업데이트하지 못했습니다. 다시 시도하세요.', 'コレクションを更新できませんでした。再試行してください.', 'Koleksiyon güncellenemedi. Yeniden deneyin.'],
  deleteFailed: ['无法删除合集，请重试。', 'Could not delete the collection. Try again.', '컬렉션을 삭제하지 못했습니다. 다시 시도하세요.', 'コレクションを削除できませんでした。再試行してください.', 'Koleksiyon silinemedi. Yeniden deneyin.'],
  publicTitle: ['主题合集', 'Curated collections', '주제 컬렉션', 'テーマコレクション', 'Temalı koleksiyonlar'],
  publicIntro: ['浏览个人作品集和多位创作者的主题合集。', 'Explore portfolios and collections featuring work by multiple creators.', '작가별 포트폴리오와 여러 작가의 작품을 모은 주제 컬렉션을 둘러보세요.', '個人の作品集や、複数の作者の作品を集めたテーマコレクションを探せます。', 'Portföylere ve farklı tasarımcıların eserlerini bir araya getiren koleksiyonlara göz atın.'],
  publicPortfolio: ['作品集', 'Portfolios', '포트폴리오', '作品集', 'Portföyler'],
  publicTopic: ['主题策展', 'Themed', '주제 컬렉션', 'テーマ', 'Temalı'],
  publicEmptyTitle: ['还没有公开合集', 'No public collections yet', '아직 공개 컬렉션이 없습니다', '公開コレクションはまだありません', 'Henüz herkese açık koleksiyon yok'],
  publicEmptyText: ['当创作者发布作品集或主题策展通过审核后，会出现在这里。', 'Published portfolios and approved themed collections will appear here.', '게시된 포트폴리오와 승인된 주제 컬렉션이 여기에 표시됩니다.', '公開された作品集や承認済みのテーマコレクションがここに表示されます。', 'Yayımlanan portföyler ve onaylanan temalı koleksiyonlar burada görünür.'],
  publicEmptyFilter: ['这个类型下还没有公开合集。', 'No public collections of this type yet.', '이 유형의 공개 컬렉션이 아직 없습니다.', 'この種類の公開コレクションはまだありません。', 'Bu türde henüz herkese açık koleksiyon yok.'],
  clearFilter: ['查看全部合集', 'Show all collections', '모든 컬렉션 보기', 'すべてのコレクションを見る', 'Tüm koleksiyonları göster'],
  openCollection: ['打开合集', 'Open collection', '컬렉션 열기', 'コレクションを開く', 'Koleksiyonu aç'],
  backToCollections: ['全部合集', 'All collections', '모든 컬렉션', 'コレクション一覧', 'Tüm koleksiyonlar'],
  unavailable: ['合集暂不可用', 'Collection unavailable', '컬렉션을 볼 수 없습니다', 'コレクションを表示できません', 'Koleksiyona erişilemiyor'],
  unavailableText: ['这个合集可能已设为私有或已删除。', 'This collection may be private or deleted.', '비공개로 전환되었거나 삭제된 컬렉션일 수 있습니다.', 'このコレクションは非公開に設定されたか、削除された可能性があります。', 'Bu koleksiyon gizlenmiş veya silinmiş olabilir.'],
  backToCreator: ['返回作者主页', 'Back to creator profile', '작가 프로필로 돌아가기', '作者のプロフィールに戻る', 'Üretici profiline dön'],
  readOnlyTitle: ['只读合集', 'Read-only collection', '읽기 전용 컬렉션', '閲覧専用コレクション', 'Salt okunur koleksiyon'],
  readOnlyText: ['这个合集由其他策展人维护。原作者、来源与许可信息均按原样保留。', 'This collection is maintained by another curator. Original authors, sources and licenses remain intact.', '이 컬렉션은 다른 큐레이터가 관리합니다. 원작자와 출처, 라이선스 정보는 그대로 유지됩니다.', 'このコレクションは別のキュレーターが管理しています。原作者・出典・ライセンスはそのまま保持されます。', 'Bu koleksiyon başka bir küratör tarafından yönetilir. Özgün yazarlar, kaynaklar ve lisanslar korunur.'],
  ownTitle: ['这是你的合集', 'This is your collection', '내 컬렉션입니다', 'あなたのコレクションです', 'Bu sizin koleksiyonunuz'],
  ownText: ['可在工作台编辑标题、作品顺序与公开状态。主题合集需审核后才能公开。', 'Edit the title, order and visibility in your workspace. Public themed collections require review.', '작업 공간에서 제목과 순서, 공개 상태를 편집할 수 있습니다. 공개 주제 컬렉션은 심사가 필요합니다.', 'マイページでタイトル・順番・公開設定を編集できます。公開のテーマコレクションは審査が必要です。', 'Çalışma alanınızda başlığı, sırayı ve görünürlüğü düzenleyin. Herkese açık temalı koleksiyonlar incelenir.'],
  editCollection: ['编辑这个合集', 'Edit this collection', '이 컬렉션 편집', 'このコレクションを編集', 'Bu koleksiyonu düzenle'],
  shareCollection: ['分享合集', 'Share collection', '컬렉션 공유', 'コレクションを共有', 'Koleksiyonu paylaş'],
  switchCollection: ['切换我的合集', 'Switch my collection', '내 컬렉션 전환', '自分のコレクションを切替', 'Koleksiyonlarım arasında geç'],
  itemsHeading: ['收录作品', 'Included works', '수록 작품', '収録作品', 'Yer alan eserler'],
  emptyCollection: ['这个合集目前没有可见作品。', 'No visible works in this collection right now.', '현재 이 컬렉션에 표시할 수 있는 작품이 없습니다.', '現在このコレクションに表示できる作品はありません。', 'Bu koleksiyonda şu anda görünür eser yok.'],
  originalAuthor: ['原作者', 'Original author', '원작자', '原作者', 'Özgün yazar'],
  source: ['来源', 'Source', '출처', '出典', 'Kaynak'],
  license: ['使用许可', 'License', '라이선스', 'ライセンス', 'Lisans'],
  notSpecified: ['未注明', 'Not specified', '표기 없음', '未記載', 'Belirtilmedi'],
  referenceOnly: ['仅供参考', 'Reference only', '참고 전용', '参照のみ', 'Yalnızca referans'],
  originOriginal: ['原创作品', 'Original work', '창작 작품', 'オリジナル作品', 'Özgün eser'],
  originRemix: ['二创作品', 'Adaptation', '리믹스 작품', 'アレンジ作品', 'Uyarlama'],
  originFind: ['站外收录', 'External find', '외부 수집', '外部作品', 'Dış bulgu'],
  sourceGlass: ['天鹅 UI 组件库', 'Swan UI component library', '스완 UI 컴포넌트 라이브러리', '天鹅UIコンポーネントライブラリ', 'Swan UI bileşen kitaplığı'],
  sourceProject: ['天鹅 UI 原创案例', 'Swan UI original project', '스완 UI 자체 제작 사례', '天鹅UIオリジナル事例', 'Swan UI özgün projesi'],
  sourceCommunity: ['社区组件', 'Community components', '커뮤니티 컴포넌트', 'コミュニティコンポーネント', 'Topluluk bileşenleri'],
  sourceCreator: ['用户投稿', 'Creator submission', '사용자 작품', '投稿作品', 'Üretici gönderisi'],
  sourceLibrary: ['公共资源', 'Public library', '공개 라이브러리', '公開ライブラリ', 'Herkese açık kitaplık'],
  sourceMotion: ['MotionSites 案例', 'MotionSites project', 'MotionSites 사례', 'MotionSites 事例', 'MotionSites projesi'],
  sourceInspiration: ['设计灵感', 'Design inspiration', '디자인 영감', 'デザイン例', 'Tasarım ilhamı'],
  openWork: ['查看作品', 'Open work', '작품 보기', '作品を見る', 'Eseri aç'],
  unknownCreator: ['社区成员', 'Community member', '커뮤니티 회원', 'コミュニティメンバー', 'Topluluk üyesi'],
} as const

type CollectionCopy = { [Key in keyof typeof rows]: string }
const copies = new Map<Locale, CollectionCopy>()

export function collectionWords(locale: Locale): CollectionCopy {
  const index = { zh: 0, en: 1, ko: 2, ja: 3, tr: 4 }[locale]
  if (!copies.has(locale)) {
    copies.set(locale, Object.fromEntries(Object.entries(rows).map(([key, values]) => [key, values[index]])) as CollectionCopy)
  }
  return copies.get(locale)!
}

export const collectionKinds = ['portfolio', 'topic'] as const
export type CollectionKind = typeof collectionKinds[number]
export type CollectionVisibility = 'public' | 'hidden'

export type CollectionOwner = {
  handle: string
  nickname: string
  avatar?: string
  certified?: boolean
  profileHidden?: boolean
}

export type CollectionWorkItem = {
  work: string
  note?: string
  title?: string
  creator?: string
  k?: string | number
  kind?: Kind | string
  category?: string
  picture?: boolean | string
  license?: string
  source?: string
  origin?: string
  author?: string
  credit?: string
  published?: number | null
}

export type CollectionData = {
  id: string
  title: string
  description?: string
  kind: CollectionKind | string
  visibility?: CollectionVisibility
  state?: string
  reason?: string
  created?: number
  updated?: number
  published?: number | null
  owner?: CollectionOwner
  items: readonly (CollectionWorkItem | string)[]
}

export type CollectionsStudioData = {
  works?: readonly (Work | Edition)[]
  collections?: readonly CollectionData[]
}

export type PublicCollectionsHub = {
  hub?: boolean
  collections?: readonly CollectionData[]
  ownCollections?: readonly CollectionData[]
}

export function collectionSharePath(locale: Locale, id: string) {
  return localizedPath('/community?collection=' + encodeURIComponent(id), locale)
}

export type CollectionsStudioProps = {
  locale: Locale
  desk: Desk
  data: CollectionsStudioData
  reload: () => void | Promise<void>
}

export type PublicCollectionsProps = {
  locale: Locale
  hub: PublicCollectionsHub | undefined
  ownCollections?: readonly CollectionData[]
  selectedId?: string
  onSelect?: (collection: CollectionData) => void
  onBack?: () => void
  onEdit?: (collection: CollectionData) => void
}

export type PublicCollectionProps = {
  locale: Locale
  collection: CollectionData
  ownCollections?: readonly CollectionData[]
  onSelect?: (collection: CollectionData) => void
  onBack?: () => void
  onEdit?: (collection: CollectionData) => void
}

type Filter = 'all' | 'public' | 'hidden' | 'review'
type DraftItem = { work: string; note: string }
type Draft = {
  id?: string
  title: string
  description: string
  kind: CollectionKind
  visibility: CollectionVisibility
  items: DraftItem[]
}

const normalItems = (collection: CollectionData): DraftItem[] =>
  collection.items.flatMap(item => {
    if (typeof item === 'string') return item.trim() ? [{ work: item, note: '' }] : []
    return item?.work ? [{ work: item.work, note: item.note || '' }] : []
  })

const itemOf = (raw: CollectionWorkItem | string): CollectionWorkItem =>
  typeof raw === 'string' ? { work: raw, note: '' } : raw

const publicWorksOf = (items: readonly (Work | Edition)[]) =>
  items.filter(work => !work.hidden && work.published != null)

const stateOf = (collection: CollectionData): 'published' | 'pending' | 'rejected' | 'hidden' | 'draft' | 'approved' => {
  const state = (collection.state || '').toLowerCase()
  if (state === 'pending' || state === 'review' || state === 'reviewing') return 'pending'
  if (state === 'rejected' || state === 'needs_edits') return 'rejected'
  if (collection.visibility === 'hidden' || state === 'hidden') return 'hidden'
  if (state === 'draft') return 'draft'
  if (state === 'approved') return 'approved'
  return 'published'
}

const isLivePublic = (collection: CollectionData) => {
  const state = stateOf(collection)
  return state === 'published' || state === 'approved'
}

const matchesFilter = (collection: CollectionData, filter: Filter) => {
  if (filter === 'all') return true
  if (filter === 'public') return isLivePublic(collection)
  if (filter === 'hidden') return collection.visibility === 'hidden'
  const state = stateOf(collection)
  return state === 'pending' || state === 'rejected'
}

const coverSource = (item?: CollectionWorkItem) => {
  if (!item) return ''
  if (typeof item.picture === 'string' && item.picture.trim()) return safeHref(item.picture)
  if (item.picture === true && item.work && item.published != null) {
    return '/api/showcase/' + encodeURIComponent(item.work) + '/cover?v=' + encodeURIComponent(String(item.published))
  }
  return ''
}

function safeHref(value?: string) {
  const raw = (value || '').trim()
  if (!raw) return ''
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}

function collectionWorkPath(item: Pick<CollectionWorkItem, 'work' | 'source'>, locale: Locale) {
  const snapshot = /^21st-[\da-f]{20}$/i.test(item.work) || (item.source || '').trim().toLowerCase() === '21st'
  return localizedPath(
    snapshot ? '/components/21st?item=' + encodeURIComponent(item.work) : '/community?item=' + encodeURIComponent(item.work),
    locale,
  )
}

type GalleryItem = {
  id: string
  work?: Work
  snapshot?: {
    id: string
    title: string
    category?: string
    author?: string
    tile?: string | null
    image?: boolean
  }
}

type GalleryPage = {
  items?: readonly GalleryItem[]
}

type CollectionCandidate = {
  item: CollectionWorkItem
  work?: Work | Edition
  own: boolean
}

const showcasePicture = (work: Work | Edition) =>
  work.picture && work.published != null
    ? '/api/showcase/' + encodeURIComponent(work.id) + '/cover?v=' + encodeURIComponent(String(work.published))
    : ''

const candidateFromWork = (work: Work | Edition, own: boolean): CollectionCandidate => ({
  own,
  work,
  item: {
    work: work.id,
    title: work.title || work.id,
    creator: work.credit || work.author || '',
    credit: work.credit || '',
    author: work.author || '',
    kind: work.kind,
    category: work.category,
    picture: showcasePicture(work),
    license: work.license,
    source: work.source,
    origin: work.origin,
    published: work.published,
  },
})

const candidateFromGallery = (entry: GalleryItem): CollectionCandidate | null => {
  if (entry.work) return candidateFromWork(entry.work, false)
  if (!entry.snapshot || typeof entry.snapshot.title !== 'string') return null
  const info = entry.snapshot
  const id = info.id || entry.id
  if (!id) return null
  const picture = info.tile
    ? '/api/21st/' + encodeURIComponent(id) + '/tile/' + encodeURIComponent(info.tile) + '.webp'
    : info.image ? '/api/21st/' + encodeURIComponent(id) + '/image' : ''
  return {
    own: false,
    item: {
      work: id,
      title: info.title,
      creator: info.author || '21st.dev',
      author: info.author || '21st.dev',
      kind: 'component',
      category: info.category || 'other',
      picture,
      source: '21st',
      origin: 'find',
    },
  }
}

const matchesCandidate = (candidate: CollectionCandidate, terms: readonly string[]) => {
  if (!terms.length) return true
  const { item } = candidate
  const text = [
    item.title, item.work, item.creator, item.credit, item.author, item.category,
    item.kind, item.source, item.origin,
  ].join(' ').toLowerCase()
  return terms.every(term => text.includes(term))
}

const errorCopy = (error: unknown, locale: Locale, fallback: string) =>
  error instanceof ApiIssue && locale === 'zh' ? error.message : fallback

const firstLetter = (value: string) => Array.from(value.trim())[0] || ''

function EmptyPanelWithLabel({ icon, title, text, action, actionLabel }: { icon: ReactNode; title: string; text: string; action?: () => void; actionLabel?: string }) {
  return <div className="co-empty">
    <span className="co-empty-icon">{icon}</span>
    <h2>{title}</h2>
    <p>{text}</p>
    {action && actionLabel && <GlassButton size="sm" material="tinted" className="curation-primary" onClick={action}>{actionLabel}</GlassButton>}
  </div>
}

export function CurationTabs<T extends string>({
  label, value, onChange, options, idBase, className = 'co-tabs',
}: {
  className?: string
  label: string
  value: T
  onChange: (value: T) => void
  options: readonly { value: T; label: string; count?: number }[]
  idBase: string
}) {
  const root = useRef<HTMLDivElement>(null)
  function select(index: number) {
    const next = options[(index + options.length) % options.length]
    onChange(next.value)
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus())
  }
  // Both collection and challenge panels refer to these tab IDs. The kit's
  // lens supports a tablist directly, including press-and-drag selection.
  return <div className="curation-scroll"><div className={'curation-tabs ' + className} role="tablist"
    data-glass-host="" aria-label={label} ref={root}
    onKeyDown={event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.nativeEvent?.isComposing || event.keyCode === 229) return
      const current = (event.target as HTMLElement).dataset.index
      if (current === undefined) return
      const index = Number(current)
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        select(index + 1)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        select(index - 1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        select(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        select(options.length - 1)
      }
    }}>
    <GlassLens value={value} orientation="horizontal"/>
    {options.map((option, index) => <button
      key={option.value}
      id={idBase + '-tab-' + option.value}
      type="button"
      role="tab"
      aria-selected={option.value === value}
      aria-controls={idBase + '-panel'}
      tabIndex={option.value === value ? 0 : -1}
      data-index={index}
      data-value={option.value}
      onClick={() => onChange(option.value)}
    >
      {option.value === value && <span aria-hidden data-glass-highlight="" className="absolute inset-0 rounded-full bg-white dark:bg-neutral-700"/>}
      <span>{option.label}</span>
      {option.count !== undefined && <small>{option.count}</small>}
    </button>)}
  </div></div>
}

function MiniButton({
  label, children, onClick, disabled, danger = false, anchor = false, href, download,
}: {
  label: string
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  danger?: boolean
  anchor?: boolean
  href?: string
  download?: boolean
}) {
  const className = 'co-icon-btn' + (danger ? ' co-danger' : '')
  if (anchor && href) return <GlassButtonGroupItem asChild className={className}>
    <a href={href} aria-label={label} title={label} data-swan-hint={label} download={download}>{children}</a>
  </GlassButtonGroupItem>
  return <GlassButtonGroupItem className={className} aria-label={label} title={label} data-swan-hint={label}
    disabled={disabled} onClick={onClick}>{children}</GlassButtonGroupItem>
}

const CollectionCover = memo(function CollectionCover({ item, label }: { item?: CollectionWorkItem; label?: string }) {
  const source = coverSource(item)
  const [failed, setFailed] = useState('')
  if (source && source !== failed) return <img className="co-cover-img" src={source} alt={label || ''}
    loading="lazy" decoding="async" onError={() => setFailed(source)}/>
  // Published community works may omit the cover only for HTML submissions.
  // Use the same passive document as WorkPreview without fetching each work.
  if (item && !item.picture && item.published != null && /^sw-[a-f0-9]{20}$/.test(item.work)) {
    return <PassivePreview tile title={item.title || label || item.work}
      src={'/api/showcase/' + item.work + '/preview?v=' + encodeURIComponent(String(item.published))}/>
  }
  const initial = firstLetter(item?.title || '')
  return <span className="co-cover-fallback" data-kind={item?.kind || 'portfolio'} aria-hidden>
    {initial ? <b>{initial}</b> : <Icon name="albums" size={26} />}
  </span>
})

const CollectionPreview = memo(WorkPreview)

const CandidateButton = memo(function CandidateButton({candidate,locale,position,disabled,onToggle,labels}:{
  candidate:CollectionCandidate;locale:Locale;position:number;disabled:boolean
  onToggle:(work:string)=>void;labels:ReturnType<typeof words>
}){
  const {item,work,own}=candidate
  const kindLabel=item.kind ? labels[item.kind as Kind] || item.kind : ''
  return <button type="button" className="co-pick" aria-pressed={position>0} disabled={disabled}
    onClick={()=>onToggle(item.work)}>
    <span className="co-pick-art">
      {work ? <CollectionPreview tile work={work} locale={locale}/> :
        <CollectionCover item={item} label={item.title}/>}
      <i>{position || '+'}</i>
    </span>
    <span className="co-pick-text">
      <b><bdi>{item.title || item.work}</bdi></b>
      <small>
        <bdi>{item.creator || item.author || item.credit || collectionWords(locale).unknownCreator}</bdi>
        {kindLabel && <> · {kindLabel}</>}
        {own && <> · {labels.works}</>}
      </small>
    </span>
  </button>
})

const noCollections:readonly CollectionData[]=[]

function CollectionStatus({ state, visibility, locale }: { state: string; visibility?: string; locale: Locale }) {
  const t = collectionWords(locale)
  const view = state
  const label = view === 'pending' ? t.statusPending : view === 'rejected' ? t.statusRejected :
    view === 'hidden' || visibility === 'hidden' ? t.statusHidden : view === 'draft' ? t.statusDraft :
      view === 'approved' ? t.statusApproved : t.statusPublished
  return <span className="co-status" data-state={view}>{view === 'pending' ? <Icon name="day" size={13}/> :
    view === 'rejected' ? <Icon name="close" size={13}/> : view === 'hidden' || visibility === 'hidden' ? <Icon name="lock" size={13}/> :
      <Icon name="check" size={13}/>}{label}</span>
}

function collectionPayload(collection: CollectionData, visibility = collection.visibility || 'public') {
  return {
    action: 'collectionSave' as const,
    id: collection.id,
    title: collection.title,
    description: collection.description || '',
    kind: collection.kind === 'topic' ? 'topic' as const : 'portfolio' as const,
    visibility: visibility === 'hidden' ? 'hidden' as const : 'public' as const,
    items: normalItems(collection).slice(0, 30).map(item => ({ work: item.work, note: item.note.slice(0, 120) })),
  }
}

export function CollectionsStudio({ locale, desk, data, reload }: CollectionsStudioProps) {
  const t = collectionWords(locale)
  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<Draft | null>(null)
  const [pickerQuery, setPickerQuery] = useState('')
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string } | null>(null)
  const [dialogError, setDialogError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<CollectionData | null>(null)
  const works = useMemo(() => publicWorksOf(data.works || []), [data.works])
  const ownIds = useMemo(() => new Set(works.map(work => work.id)), [works])
  const community = useData<Work[]>('/api/community')
  const gallery = useData<GalleryPage>('/api/gallery?group=all&sort=featured&page=1')
  const collections = data.collections || noCollections
  const candidates = useMemo(() => {
    const map = new Map<string, CollectionCandidate>()
    for (const work of works) map.set(work.id, candidateFromWork(work, true))
    for (const entry of gallery.data?.items || []) {
      const candidate = candidateFromGallery(entry)
      if (candidate && !map.has(candidate.item.work)) map.set(candidate.item.work, candidate)
    }
    for (const work of community.data || []) {
      if (!publicWorksOf([work]).length) continue
      if (!map.has(work.id)) map.set(work.id, candidateFromWork(work, ownIds.has(work.id)))
    }
    for (const collection of collections) {
      for (const raw of collection.items) {
        const item = itemOf(raw)
        if (item?.work && !map.has(item.work)) {
          map.set(item.work, { item, own: ownIds.has(item.work) })
        }
      }
    }
    return [...map.values()]
  }, [works, gallery.data, community.data, collections, ownIds])
  const candidateMap = useMemo(() => new Map(candidates.map(candidate => [candidate.item.work, candidate])), [candidates])
  const filtered = collections.filter(collection => matchesFilter(collection, filter))
  const counts: Record<Filter, number> = {
    all: collections.length,
    public: collections.filter(collection => matchesFilter(collection, 'public')).length,
    hidden: collections.filter(collection => matchesFilter(collection, 'hidden')).length,
    review: collections.filter(collection => matchesFilter(collection, 'review')).length,
  }
  const pickerLabels = useMemo(() => words(locale), [locale])
  const eligibleCandidates = useMemo(() => editing?.kind === 'portfolio'
    ? candidates.filter(candidate => ownIds.has(candidate.item.work))
    : candidates, [editing?.kind, candidates, ownIds])
  const pickerCandidates = useMemo(() => {
    const terms = pickerQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return terms.length ? eligibleCandidates.filter(candidate => matchesCandidate(candidate, terms)) : eligibleCandidates
  }, [pickerQuery, eligibleCandidates])
  const selectedPositions = useMemo(() => new Map(editing?.items.map((item,index) => [item.work,index+1])), [editing?.items])
  const publicLoading = editing?.kind === 'topic' && (!community.data || !gallery.data) && !community.failed && !gallery.failed
  const publicFailed = editing?.kind === 'topic' && (community.failed || gallery.failed)

  async function refreshAfterWrite() {
    try { await reload() } catch { /* The write already succeeded; keep the success state. */ }
  }

  const openCreate = () => {
    setFeedback(null)
    setDialogError('')
    setPickerQuery('')
    setEditing({ title: '', description: '', kind: 'portfolio', visibility: 'public', items: [] })
  }
  const openEdit = (collection: CollectionData) => {
    setFeedback(null)
    setDialogError('')
    setPickerQuery('')
    setEditing({
      id: collection.id,
      title: collection.title,
      description: collection.description || '',
      kind: collection.kind === 'topic' ? 'topic' : 'portfolio',
      visibility: collection.visibility === 'hidden' ? 'hidden' : 'public',
      items: normalItems(collection),
    })
  }

  function changeItems(next: DraftItem[]) {
    setEditing(current => current ? { ...current, items: next } : current)
  }
  function changeKind(kind: CollectionKind) {
    setEditing(current => {
      if (!current) return current
      const nextItems = kind === 'portfolio'
        ? current.items.filter(item => ownIds.has(item.work))
        : current.items
      return { ...current, kind, items: nextItems }
    })
    setDialogError('')
  }
  const toggleWork = useCallback((workId: string) => {
    setEditing(current => {
      if (!current || (current.kind === 'portfolio' && !ownIds.has(workId))) return current
      if (current.items.some(item => item.work === workId)) {
        return { ...current, items:current.items.filter(item => item.work !== workId) }
      }
      if (current.items.length >= 30) return current
      return { ...current, items:[...current.items, { work:workId, note:'' }] }
    })
  }, [ownIds])
  function moveItem(index: number, delta: number) {
    if (!editing) return
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= editing.items.length) return
    const next = [...editing.items]
    ;[next[index], next[nextIndex]] = [next[nextIndex], next[index]]
    changeItems(next)
  }
  function setCover(index: number) {
    if (!editing || index <= 0) return
    const selected = editing.items[index]
    changeItems([selected, ...editing.items.filter((_, itemIndex) => itemIndex !== index)])
  }
  function setNote(workId: string, note: string) {
    if (!editing) return
    changeItems(editing.items.map(item => item.work === workId ? { ...item, note: note.slice(0, 120) } : item))
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || busy) return
    const title = editing.title.trim()
    if (!title) return setDialogError(t.titleRequired)
    if (!editing.items.length) return setDialogError(t.itemsRequired)
    if (editing.items.length > 30) return setDialogError(t.itemsTooMany)
    if (editing.kind === 'portfolio' && editing.items.some(item => !ownIds.has(item.work))) {
      return setDialogError(t.portfolioOwnOnly)
    }
    setBusy(true)
    setDialogError('')
    try {
      await api('/api/network', {
        action: 'collectionSave',
        ...(editing.id ? { id: editing.id } : {}),
        title: title.slice(0, 42),
        description: editing.description.trim().slice(0, 240),
        kind: editing.kind,
        visibility: editing.visibility,
        items: editing.items.slice(0, 30).map(item => ({ work: item.work, note: item.note.trim().slice(0, 120) })),
      }, desk.user.id)
      notifyPublication()
      setEditing(null)
      setFeedback({ text: t.saved })
      await refreshAfterWrite()
    } catch (error) {
      setDialogError(errorCopy(error, locale, t.saveFailed))
    } finally {
      setBusy(false)
    }
  }

  async function toggleVisibility(collection: CollectionData) {
    if (busy) return
    const next = collection.visibility === 'hidden' ? 'public' : 'hidden'
    setBusy(true)
    setFeedback(null)
    try {
      await api('/api/network', collectionPayload(collection, next), desk.user.id)
      notifyPublication()
      setFeedback({ text: t.updated })
      await refreshAfterWrite()
    } catch (error) {
      setFeedback({ error: true, text: errorCopy(error, locale, t.updateFailed) })
    } finally {
      setBusy(false)
    }
  }

  async function removeCollection() {
    if (!removing || busy) return
    setBusy(true)
    setDialogError('')
    try {
      await api('/api/network', { action: 'collectionRemove', id: removing.id }, desk.user.id)
      notifyPublication()
      setRemoving(null)
      setFeedback({ text: t.removed })
      await refreshAfterWrite()
    } catch (error) {
      setDialogError(errorCopy(error, locale, t.deleteFailed))
    } finally {
      setBusy(false)
    }
  }

  async function shareCollection(collection: CollectionData) {
    try {
      await navigator.clipboard.writeText(new URL(collectionSharePath(locale, collection.id), location.href).href)
      setFeedback({ text: t.copied })
    } catch {
      setFeedback({ error: true, text: t.copyFailed })
    }
  }

  return <section className="co-studio" aria-labelledby="co-studio-title">
    <header className="co-studio-head">
      <div>
        <h2 id="co-studio-title">{t.studioTitle}</h2>
        <p>{t.studioIntro}</p>
      </div>
      <div className="co-studio-create">
        <span className="co-workspace-count"><b>{collections.length}</b> / 12 {t.workspaceCount}</span>
        <GlassButton
          size="sm"
          material="tinted"
          className="curation-primary"
          icon={<Icon name="new" size={15}/>}
          disabled={busy || collections.length >= 12}
          onClick={openCreate}
        >{t.newCollection}</GlassButton>
      </div>
    </header>
    {collections.length >= 12 && <p className="co-limit-note" role="status">{t.limitReached}</p>}
    {feedback && <p className={'curation-feedback' + (feedback.error ? ' curation-error' : '')} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {collections.length > 0 && <>
      <CurationTabs
        label={t.studioTitle}
        value={filter}
        onChange={setFilter}
        idBase="co-studio-filter"
        options={[
          { value: 'all', label: t.filterAll, count: counts.all },
          { value: 'public', label: t.filterPublic, count: counts.public },
          { value: 'hidden', label: t.filterHidden, count: counts.hidden },
          { value: 'review', label: t.filterReview, count: counts.review },
        ]}
      />
      <div id="co-studio-filter-panel" role="tabpanel" aria-labelledby={'co-studio-filter-tab-' + filter}>
        {filtered.length ? <div className="co-grid">
          {filtered.map(collection => {
            const items = normalItems(collection)
            const first = collection.items[0]
            const firstItem = first ? itemOf(first) : undefined
            const firstCandidate = firstItem ? candidateMap.get(firstItem.work) : undefined
            const viewState = stateOf(collection)
            const hidden = collection.visibility === 'hidden'
            const live = isLivePublic(collection)
            return <article className="co-card" key={collection.id}>
              <div className="co-card-cover">
                {firstCandidate?.work ? <CollectionPreview tile work={firstCandidate.work} locale={locale}/> :
                  <CollectionCover item={firstCandidate?.item || firstItem} label={collection.title}/>}
              </div>
              <div className="co-card-body">
                <div className="co-card-meta">
                  <span>{collection.kind === 'topic' ? t.kindTopic : t.kindPortfolio}</span>
                  <span><Icon name="works" size={14}/>{items.length}</span>
                  <CollectionStatus state={viewState} visibility={collection.visibility} locale={locale}/>
                </div>
                <h3><bdi>{collection.title}</bdi></h3>
                {collection.description && <p className="co-card-description">{collection.description}</p>}
                {collection.reason && <p className="co-review-note"><b>{t.reviewReason}</b><span>{collection.reason}</span></p>}
                <div className="co-card-actions" role="group" aria-label={collection.title}>
                  <GlassButtonGroupItem className="co-edit" disabled={busy}
                    onClick={() => openEdit(collection)}><Icon name="edit" size={14}/>{t.edit}</GlassButtonGroupItem>
                  <div className="co-card-tools">
                    {live && <MiniButton anchor href={collectionSharePath(locale, collection.id)} label={t.openPublic}>
                      <Icon name="forward" size={16}/>
                    </MiniButton>}
                    <MiniButton label={t.share} onClick={() => void shareCollection(collection)} disabled={busy}>
                      <Icon name="pin" size={16}/>
                    </MiniButton>
                    <MiniButton label={hidden ? t.unhide : t.hide} onClick={() => void toggleVisibility(collection)} disabled={busy}>
                      <Icon name={hidden ? 'check' : 'lock'} size={16}/>
                    </MiniButton>
                    <MiniButton label={t.delete} onClick={() => { setDialogError(''); setRemoving(collection) }} disabled={busy} danger>
                      <Icon name="remove" size={16}/>
                    </MiniButton>
                  </div>
                </div>
              </div>
            </article>
          })}
        </div> : <EmptyPanelWithLabel
          icon={<Icon name="albums" size={27}/>}
          title={t.emptyFilterTitle}
          text={t.emptyFilterText}
          action={() => setFilter('all')}
          actionLabel={t.clearFilter}
        />}
      </div>
    </>}
    {collections.length === 0 && <EmptyPanelWithLabel icon={<Icon name="albums" size={27}/>}
      title={t.emptyStudioTitle} text={t.emptyStudioText}/>}

    {editing && <Dialog wide title={editing.id ? t.editTitle : t.createTitle} onClose={() => { if (!busy) setEditing(null) }}>
      <form className="sp-form co-editor-form" onSubmit={saveDraft}>
        <div className="co-editor-grid">
          <section className="co-editor-side">
            <div className="co-section-head"><div><h3>{t.detailsTitle}</h3><p>{t.coverHint}</p></div></div>
            <label>{t.titleLabel}
              <span className="co-counted">
                <PortalInput className="co-title-input" value={editing.title} required maxLength={42} autoFocus placeholder={t.titlePlaceholder}
                  onValueChange={title => setEditing(current => current ? { ...current, title } : current)}/>
                <small>{editing.title.length}/42</small>
              </span>
            </label>
            <label>{t.descriptionLabel}
              <span className="co-counted">
                <textarea className="sn-field" value={editing.description} rows={4} maxLength={240} placeholder={t.descriptionPlaceholder}
                  onChange={event => setEditing(current => current ? { ...current, description: event.target.value } : current)}/>
                <small>{editing.description.length}/240</small>
              </span>
            </label>
            <fieldset className="co-fieldset">
              <legend>{t.kindLabel}</legend>
              <GlassTabs
                size="sm"
                aria-label={t.kindLabel}
                value={editing.kind}
                onValueChange={changeKind}
                options={[
                  { value: 'portfolio', label: t.kindPortfolio, icon: <Icon name="profile" size={15}/> },
                  { value: 'topic', label: t.kindTopic, icon: <Icon name="albums" size={15}/> },
                ]}
              />
            </fieldset>
            <label>{t.visibilityLabel}
              <SwanSelect value={editing.visibility} aria-label={t.visibilityLabel}
                onValueChange={value => setEditing(current => current ? { ...current, visibility: value === 'hidden' ? 'hidden' : 'public' } : current)}>
                <option value="public">{t.visibilityPublic}</option>
                <option value="hidden">{t.visibilityHidden}</option>
              </SwanSelect>
            </label>
            <p className="co-rule-note" role="note">
              <Icon name={editing.visibility === 'hidden' ? 'lock' : editing.kind === 'topic' ? 'day' : 'check'} size={15}/>
              <span>{editing.visibility === 'hidden' ? t.hiddenNote : editing.kind === 'topic' ? t.topicPendingNote : t.portfolioPublicNote}</span>
            </p>
          </section>
          <section className="co-editor-main">
            <div className="co-section-head">
              <div><h3>{t.selectedTitle}</h3><p>{t.selectedHint}</p></div>
              <span className="co-limit-chip">{editing.items.length}/30</span>
            </div>
            {editing.items.length ? <ol className="co-selected-list">
              {editing.items.map((item, index) => {
                const candidate = candidateMap.get(item.work)
                return <li key={item.work} className="co-selected-item">
                  <div className="co-selected-art">
                    {candidate?.work ? <CollectionPreview tile work={candidate.work} locale={locale}/> :
                      <CollectionCover item={candidate?.item || { work: item.work, title: item.work }} label={candidate?.item.title}/>}
                    <small>{index === 0 ? t.cover : index + 1}</small>
                  </div>
                  <div className="co-selected-detail">
                    <div className="co-selected-heading">
                      <strong><bdi>{candidate?.item.title || item.work}</bdi></strong>
                      <div className="co-selected-tools" role="group" aria-label={candidate?.item.title || item.work}>
                        {index > 0 && <MiniButton label={t.setCover} onClick={() => setCover(index)} disabled={busy}>
                          <Icon name="albums" size={15}/>
                        </MiniButton>}
                        <MiniButton label={t.moveUp} onClick={() => moveItem(index, -1)} disabled={busy || index === 0}>
                          <span className="co-shift co-shift-up"><Icon name="down" size={15}/></span>
                        </MiniButton>
                        <MiniButton label={t.moveDown} onClick={() => moveItem(index, 1)} disabled={busy || index === editing.items.length - 1}>
                          <Icon name="down" size={15}/>
                        </MiniButton>
                        <MiniButton label={t.removeItem} onClick={() => toggleWork(item.work)} disabled={busy} danger>
                          <Icon name="close" size={15}/>
                        </MiniButton>
                      </div>
                    </div>
                    <label>{t.itemNote}
                      <span className="co-counted">
                        <input className="sn-field" value={item.note} maxLength={120} placeholder={t.itemNotePlaceholder}
                          onChange={event => setNote(item.work, event.target.value)}/>
                        <small>{item.note.length}/120</small>
                      </span>
                    </label>
                  </div>
                </li>
              })}
            </ol> : <div className="co-select-empty"><Icon name="works" size={22}/><span>{t.emptySelected}</span></div>}
            <div className="co-picker-head">
              <div><h3>{t.pickerTitle}</h3><p>{editing.kind === 'topic' ? t.pickerHintTopic : t.pickerHintPortfolio}</p></div>
            </div>
            <Search locale={locale} q={pickerQuery} change={setPickerQuery}/>
            {publicFailed && <p className="co-inline-notice" role="status">
              <span>{t.publicLoadFailed}</span>
              <GlassButton size="sm" onClick={() => { community.retry(); gallery.retry() }}>{t.retry}</GlassButton>
            </p>}
            {pickerCandidates.length ? <div className="co-picker">
              {pickerCandidates.map(candidate => {
                const workId = candidate.item.work
                const position = selectedPositions.get(workId) || 0
                return <CandidateButton key={workId} candidate={candidate} locale={locale} labels={pickerLabels}
                  position={position} disabled={busy || (!position && editing.items.length >= 30)} onToggle={toggleWork}/>
              })}
            </div> : publicLoading ? <p className="co-inline-empty" role="status">{t.publicLoading}</p> :
              <p className="co-inline-empty">{pickerQuery.trim() || eligibleCandidates.length ? t.noPickerResults : t.noPickerWorks}</p>}
          </section>
        </div>
        {dialogError && <p className="uc-error" role="alert">{dialogError}</p>}
        <footer className="co-dialog-actions">
          <GlassButton size="sm" disabled={busy} onClick={() => setEditing(null)}>{t.cancel}</GlassButton>
          <GlassButton size="sm" type="submit" material="tinted" className="curation-primary"
            disabled={busy || !editing.items.length}>{busy ? t.saving : t.save}</GlassButton>
        </footer>
      </form>
    </Dialog>}

    {removing && <Dialog title={t.deleteTitle} onClose={() => { if (!busy) setRemoving(null) }}>
      <p>{t.deleteBody}</p>
      <div className="co-confirm-target"><Icon name="albums" size={17}/><bdi>{removing.title}</bdi></div>
      {dialogError && <p className="uc-error" role="alert">{dialogError}</p>}
      <footer>
        <GlassButton size="sm" disabled={busy} onClick={() => setRemoving(null)}>{t.cancel}</GlassButton>
        <GlassButton size="sm" material="tinted" className="co-danger-button" disabled={busy} onClick={() => void removeCollection()}>
          {busy ? t.deleting : t.delete}
        </GlassButton>
      </footer>
    </Dialog>}
  </section>
}

function locationCollectionId() {
  if (typeof location === 'undefined') return ''
  try {
    const query = new URLSearchParams(location.search).get('collection') || ''
    const match = location.hash.match(/^#collection=(.+)$/)
    return match ? decodeURIComponent(match[1]) : query
  } catch {
    return ''
  }
}

function clearCollectionLocation() {
  if (typeof location === 'undefined' || typeof history === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.delete('collection')
  url.searchParams.set('tab', 'collections')
  url.hash = ''
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}

function writeCollectionLocation(id: string, push: boolean) {
  if (typeof location === 'undefined' || typeof history === 'undefined') return
  const url = new URL(location.href)
  url.searchParams.delete('collection')
  url.hash = 'collection=' + encodeURIComponent(id)
  const next = url.pathname + url.search + url.hash
  if (push) history.pushState(history.state, '', next)
  else history.replaceState(history.state, '', next)
}

function ownCollectionList(collection: CollectionData, ownCollections?: readonly CollectionData[]) {
  return !!ownCollections?.some(own => own.id === collection.id ||
    (!!collection.owner?.handle && own.owner?.handle === collection.owner.handle))
}

export function PublicCollections({
  locale, hub, ownCollections, selectedId, onSelect, onBack, onEdit,
}: PublicCollectionsProps) {
  const t = collectionWords(locale)
  const [filter, setFilter] = useState<'all' | CollectionKind>('all')
  const [routeId, setRouteId] = useState(locationCollectionId)
  const [dismissed, setDismissed] = useState(false)
  const pushed = useRef(false)
  const restore = useRef<{ id: string; top: number } | null>(null)
  const mine = ownCollections || hub?.ownCollections
  const collections = useMemo(() => {
    const merged = new Map<string, CollectionData>()
    for (const collection of hub?.collections || []) {
      if (isLivePublic(collection)) merged.set(collection.id, collection)
    }
    if (hub?.hub === true) {
      for (const collection of mine || []) {
        if (isLivePublic(collection)) merged.set(collection.id, collection)
      }
    }
    return [...merged.values()]
  }, [hub?.collections, hub?.hub, mine])
  const controlled = selectedId !== undefined

  useEffect(() => {
    if (typeof window === 'undefined') return
    let initial = true
    const sync = () => {
      const next = locationCollectionId()
      setRouteId(next)
      if (next) setDismissed(false)
      if (!initial && controlled) {
        if (!next && selectedId && onBack) onBack()
        else if (next && next !== selectedId) {
          const target = collections.find(collection => collection.id === next)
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
  }, [controlled, selectedId, onSelect, onBack, collections])

  const activeId = controlled ? selectedId : dismissed ? '' : routeId
  const active = collections.find(collection => collection.id === activeId)
  const filtered = collections.filter(collection => filter === 'all' || (collection.kind === 'topic' ? 'topic' : 'portfolio') === filter)

  useEffect(() => {
    const previous = restore.current
    if (!previous || !hub) return
    const frame = window.requestAnimationFrame(() => {
      if (activeId) {
        window.scrollTo({ top: 0, left: 0 })
        document.getElementById('co-detail-title')?.focus({ preventScroll: true })
      } else {
        restore.current = null
        document.getElementById('co-link-' + previous.id)?.focus({ preventScroll: true })
        window.scrollTo({ top: previous.top, left: 0 })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeId, hub])

  function openCollection(collection: CollectionData) {
    restore.current = { id: collection.id, top: window.scrollY }
    if (onSelect) {
      onSelect(collection)
      return
    }
    setDismissed(false)
    setRouteId(collection.id)
    if (typeof history !== 'undefined') {
      writeCollectionLocation(collection.id, true)
      pushed.current = true
    } else if (typeof location !== 'undefined') {
      location.hash = 'collection=' + encodeURIComponent(collection.id)
    }
  }

  function closeCollection() {
    if (!controlled) {
      setDismissed(true)
      setRouteId('')
      if (pushed.current && typeof history !== 'undefined') {
        pushed.current = false
        history.back()
      } else {
        clearCollectionLocation()
      }
    } else if (!onBack) {
      clearCollectionLocation()
    }
    onBack?.()
  }

  if (!hub) return <div className="uc-pending" aria-busy>{words(locale).loading}</div>
  if (activeId && !active) return <EmptyPanelWithLabel
    icon={<Icon name="albums" size={27}/>} title={t.unavailable} text={t.unavailableText}
    action={closeCollection} actionLabel={t.clearFilter}
  />
  if (active) return <PublicCollection
    locale={locale}
    collection={active}
    ownCollections={mine}
    onSelect={onSelect}
    onBack={closeCollection}
    onEdit={onEdit}
  />

  return <section className="co-public" aria-labelledby="co-public-title">
    <header className="curation-head co-public-head">
      <div>
        <h2 id="co-public-title">{t.publicTitle}</h2>
        <p>{t.publicIntro}</p>
      </div>
      <CurationTabs
        label={t.publicTitle}
        value={filter}
        onChange={setFilter}
        idBase="co-public-filter"
        options={[
          { value: 'all', label: t.filterAll, count: collections.length },
          { value: 'portfolio', label: t.publicPortfolio, count: collections.filter(collection => collection.kind !== 'topic').length },
          { value: 'topic', label: t.publicTopic, count: collections.filter(collection => collection.kind === 'topic').length },
        ]}
      />
    </header>
    <div id="co-public-filter-panel" role="tabpanel" aria-labelledby={'co-public-filter-tab-' + filter}>
      {filtered.length ? <div className="co-public-grid">
        {filtered.map(collection => {
          const first = collection.items[0]
          const owner = collection.owner || { handle: '', nickname: t.unknownCreator }
          const href = '#collection=' + encodeURIComponent(collection.id)
          return <article className="co-public-card" key={collection.id}>
            <a className="co-public-link" id={'co-link-' + collection.id} href={href} aria-label={t.openCollection + ': ' + collection.title}
              onClick={event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                openCollection(collection)
              }}>
              <div className="co-public-cover">
                <CollectionCover item={first ? itemOf(first) : undefined}/>
              </div>
              <div className="co-public-card-body">
                <div className="co-card-title">
                  <h3><bdi>{collection.title}</bdi></h3>
                  <span className="co-public-count"><Icon name="works" size={15}/>{collection.items.length}</span>
                </div>
                {collection.description && <p><bdi>{collection.description}</bdi></p>}
                <div className="co-public-owner">
                  <Avatar name={owner.nickname || t.unknownCreator} size={22} photo={owner.avatar || undefined}/>
                  <bdi>{owner.nickname || t.unknownCreator}</bdi>{owner.certified && <Badge locale={locale}/>}
                  <span className="co-kind">{collection.kind === 'topic' ? t.publicTopic : t.publicPortfolio}</span>
                </div>
              </div>
            </a>
          </article>
        })}
      </div> : <EmptyPanelWithLabel
        icon={<Icon name="albums" size={27}/>}
        title={collections.length ? t.publicEmptyFilter : t.publicEmptyTitle}
        text={collections.length ? t.publicIntro : t.publicEmptyText}
        action={collections.length ? () => setFilter('all') : undefined}
        actionLabel={t.clearFilter}
      />}
    </div>
  </section>
}

function originLabel(item: Pick<CollectionWorkItem, 'origin' | 'source'>, locale: Locale) {
  const t = collectionWords(locale)
  const source = (item.source || '').trim()
  const code = (item.origin || (['original', 'remix', 'find'].includes(source) ? source : '')).toLowerCase()
  if (code === 'original') return t.originOriginal
  if (code === 'remix') return t.originRemix
  if (code === 'find') return t.originFind
  return ''
}

function knownSourceLabel(source: string, locale: Locale) {
  const t = collectionWords(locale)
  if (source === 'glass') return t.sourceGlass
  if (source === 'project') return t.sourceProject
  if (source === 'community') return t.sourceCommunity
  if (source === 'creator') return t.sourceCreator
  if (source === 'library') return t.sourceLibrary
  if (source === '21st') return '21st.dev'
  if (source === 'motionsites') return t.sourceMotion
  if (source === 'inspiration') return t.sourceInspiration
  if (source === 'original') return t.originOriginal
  if (source === 'remix') return t.originRemix
  if (source === 'find') return t.originFind
  return ''
}

function sourceLabel(item: Pick<CollectionWorkItem, 'origin' | 'source'>, locale: Locale) {
  const t = collectionWords(locale)
  const raw = (item.source || '').trim()
  const origin = originLabel(item, locale)
  const known = knownSourceLabel(raw.toLowerCase(), locale)
  if (known) return origin && known !== origin ? known + ' · ' + origin : known
  if (!raw) return origin || t.notSpecified
  if (raw.startsWith('/community?')) return origin || t.sourceCommunity
  const href = safeHref(raw)
  if (href) {
    let host = ''
    try {
      host = new URL(href, typeof location !== 'undefined' ? location.href : 'https://swan.local').hostname
    } catch { /* Keep the raw source if the URL cannot be displayed. */ }
    if (origin && host) return origin + ' · ' + host
    return host || origin || raw
  }
  return origin || raw
}

export function PublicCollection({
  locale, collection, ownCollections, onSelect, onBack, onEdit,
}: PublicCollectionProps) {
  const t = collectionWords(locale)
  const w = words(locale)
  const [hashId, setHashId] = useState('')
  const [shareState, setShareState] = useState('')
  const owned = ownCollectionList(collection, ownCollections)
  const ownPublic = useMemo(() => (owned ? (ownCollections || []).filter(isLivePublic) : []), [owned, ownCollections])
  const switched = owned && !onSelect ? ownPublic.find(candidate => candidate.id === hashId) : undefined
  const current = switched || collection
  const owner = current.owner || { handle: '', nickname: t.unknownCreator }
  const items: CollectionWorkItem[] = current.items.map(itemOf)

  useEffect(() => {
    if (!owned || onSelect || typeof window === 'undefined') return
    const sync = () => setHashId(locationCollectionId())
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [owned, onSelect])

  useEffect(() => {
    setShareState('')
  }, [current.id])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const before = document.title
    const label = current.title + ' · ' + brand(locale)
    document.title = label
    return () => { if (document.title === label) document.title = before }
  }, [current.title, locale])

  async function share() {
    try {
      await navigator.clipboard.writeText(new URL(collectionSharePath(locale, current.id), location.href).href)
      setShareState(t.copied)
    } catch {
      setShareState(t.copyFailed)
    }
    window.setTimeout(() => setShareState(''), 2600)
  }

  function switchCollection(next: CollectionData) {
    if (next.id === current.id) return
    if (onSelect) {
      onSelect(next)
      return
    }
    setHashId(next.id)
    if (typeof history !== 'undefined') writeCollectionLocation(next.id, false)
    else if (typeof location !== 'undefined') location.hash = 'collection=' + encodeURIComponent(next.id)
  }

  const ownerHref = owner.handle && !owner.profileHidden ?
    localizedPath('/community?author=' + encodeURIComponent(owner.handle), locale) : ''

  return <article className="co-detail" aria-labelledby="co-detail-title">
    <div className="curation-toolbar co-detail-toolbar">
      {onBack ? <GlassButton size="sm" icon={<Icon name="back"/>} iconPosition="start" onClick={onBack}>
        {t.backToCollections}</GlassButton> :
        <GlassButton asChild size="sm" icon={<Icon name="back"/>} iconPosition="start">
          <a href={localizedPath('/community?tab=collections', locale)}>{t.backToCollections}</a>
        </GlassButton>}
      {owned ? <GlassButtonGroup size="sm" className="co-detail-actions bg-surface text-foreground" aria-label={current.title}>
        <GlassButtonGroupItem onClick={() => void share()}><Icon name="pin"/>{t.shareCollection}</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        {onEdit ? <GlassButtonGroupItem onClick={() => onEdit(current)}><Icon name="edit"/>{t.editCollection}</GlassButtonGroupItem> :
          <GlassButtonGroupItem asChild>
            <a href={dashboardPath(locale, 'albums')}><Icon name="edit"/>{t.editCollection}</a>
          </GlassButtonGroupItem>}
      </GlassButtonGroup> : <GlassButton size="sm" icon={<Icon name="pin"/>} iconPosition="start" onClick={share}>
        {t.shareCollection}
      </GlassButton>}
    </div>
    {shareState && <p className={'curation-feedback' + (shareState === t.copied ? '' : ' curation-error')} role="status">{shareState}</p>}

    <header className="co-detail-hero">
      <h2 id="co-detail-title" tabIndex={-1}><bdi>{current.title}</bdi></h2>
      {current.description && <p className="co-hero-description"><bdi>{current.description}</bdi></p>}
      <div className="co-hero-owner">
        <Avatar name={owner.nickname || t.unknownCreator} size={26} photo={owner.avatar || undefined}/>
        {ownerHref ? <a href={ownerHref}><bdi>{owner.nickname || t.unknownCreator}</bdi>{owner.certified && <Badge locale={locale}/>}</a> :
          <b><bdi>{owner.nickname || t.unknownCreator}</bdi>{owner.certified && <Badge locale={locale}/>}</b>}
        <span className="co-kind">{current.kind === 'topic' ? t.publicTopic : t.publicPortfolio}</span>
      </div>
    </header>

    {owned && ownPublic.length > 1 && <div className="co-switcher">
      <GlassTabs size="sm" aria-label={t.switchCollection} value={current.id}
        onValueChange={id=>{
          const next=ownPublic.find(candidate=>candidate.id===id)
          if(next)switchCollection(next)
        }}
        options={ownPublic.map(candidate=>({value:candidate.id,label:<span className="co-switcher-label">
          <bdi>{candidate.title}</bdi><small>{candidate.items.length}</small>
        </span>}))}/>
    </div>}

    <section className="co-items sn-rail" aria-labelledby="co-items-title">
      <h3 id="co-items-title">{t.itemsHeading} <span>{items.length}</span></h3>
      {items.length ? <ol className="co-work-list">
        {items.map((item, index) => {
          const workHref = collectionWorkPath(item, locale)
          const rawSource = (item.source || '').trim()
          const sourceHref = safeHref(rawSource)
          const localizedSource = sourceHref?.startsWith('/community') ? localizedPath(sourceHref, locale) : sourceHref
          const creatorName = (item.credit || item.author || item.creator || '').trim() || t.unknownCreator
          const kind = typeof item.kind === 'string' && ['component', 'site', 'inspiration'].includes(item.kind)
            ? w[item.kind as 'component' | 'site' | 'inspiration'] : ''
          const license = item.license === 'reference' ? t.referenceOnly : item.license || t.notSpecified
          return <li className="co-work" key={item.work + ':' + index}>
            <a className="co-work-art" href={workHref} aria-label={t.openWork + ': ' + (item.title || item.work)}>
              <CollectionCover item={item} label={item.title || item.work}/>
            </a>
            <div className="co-work-body">
              <div className="co-work-head">
                <span className="co-work-index" aria-hidden>{String(index + 1).padStart(2, '0')}</span>
                <h4><a href={workHref}><bdi>{item.title || item.work}</bdi></a></h4>
                {kind && <span className="co-work-kind">{kind}</span>}
              </div>
              {item.note && <blockquote className="co-note"><bdi>{item.note}</bdi></blockquote>}
              <dl className="co-work-meta">
                <div><dt>{t.originalAuthor}</dt><dd><bdi>{creatorName}</bdi></dd></div>
                <div><dt>{t.source}</dt><dd>{localizedSource ?
                  <a href={localizedSource} target={localizedSource.startsWith('/') ? undefined : '_blank'}
                    rel={localizedSource.startsWith('/') ? undefined : 'noopener noreferrer ugc nofollow'}><bdi>{sourceLabel(item, locale)}</bdi>{!localizedSource.startsWith('/') && <Icon name="out" size={12}/>}</a> :
                  <bdi>{sourceLabel(item, locale)}</bdi>}</dd></div>
                <div><dt>{t.license}</dt><dd><bdi>{license}</bdi></dd></div>
              </dl>
            </div>
          </li>
        })}
      </ol> : <EmptyPanelWithLabel icon={<Icon name="works" size={27}/>} title={t.publicEmptyTitle} text={t.emptyCollection}/>}
    </section>
    <aside className="co-owner-note">
      <Icon name={owned ? 'edit' : 'lock'} size={15}/>
      <p><strong>{owned ? t.ownTitle : t.readOnlyTitle}</strong> {owned ? t.ownText : t.readOnlyText}</p>
    </aside>
  </article>
}
