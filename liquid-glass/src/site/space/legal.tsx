import { dashboardPath,localizedPath,type Locale,brand } from '../i18n'
import { column } from '../chrome'
import { privateMode, usePrivacy } from '../activity'
import { copyFor } from './lex'
import { useData } from './model'
import type { Policy } from './portal'
import { termsVersion } from './policy-version'
import './legal.css'

type Section='privacy'|'copyright'
const operatorMissing:Record<Locale,string>={
  zh:'运营主体与邮箱尚未配置，请使用站内数据请求联系',
  en:'Operator details and email are not configured yet. Please use the in-site data request.',
  ko:'운영 주체와 이메일이 아직 설정되지 않았습니다. 사이트 내 데이터 요청을 이용하세요.',
  ja:'運営主体とメールは未設定です。サイト内のデータ申請を利用してください。',
  tr:'İşletmeci bilgileri ve e-posta henüz ayarlanmadı. Site içi veri talebini kullanın.',
}
const workNotice={
  zh:'统计开启时，本站按北京时间汇总公开作品的每日详情浏览和可复用源码复制次数，最长保留 90 天。仅作者能查看自己作品的汇总。该记录不含访客标识、搜索词或个人足迹，可在下方关闭。',
  en:'With analytics enabled, we aggregate public work views and reusable source copies by day (UTC+8) for up to 90 days. Only the creator sees their totals. These counts contain no visitor IDs, queries or personal browsing history. You can turn analytics off below.',
  ko:'통계를 허용하면 공개 작품 조회 수와 재사용 가능한 코드 복사 횟수를 매일(UTC+8) 집계해 최대 90일간 보관합니다. 작성자만 합계를 볼 수 있습니다. 방문자 식별자, 검색어와 개인 기록은 포함하지 않으며 아래에서 끌 수 있습니다.',
  ja:'統計が有効な場合、公開作品の詳細閲覧と再利用可能なコードのコピーを日別（UTC+8）に集計し、最長90日間保存します。合計は作者のみ閲覧できます。訪問者の識別子、検索語、閲覧履歴は含みません。下で無効にできます。',
  tr:'İstatistikler açıkken herkese açık eserlerin görüntülemelerini ve yeniden kullanılabilir kod kopyalarını günlük (UTC+8) olarak en fazla 90 gün tutarız. Toplamları sadece eserin sahibi görür. Ziyaretçi kimliği, aramalar ve kişisel geçmiş dahil edilmez. Aşağıdan kapatabilirsiniz.',
}
const privacy={
  zh:[
    '了解天鹅 UI 保存哪些信息、哪些操作只在浏览器完成，以及如何管理、导出或删除账号。',
    '浏览与账号','浏览公开内容无需注册。注册时保存用户名和加盐哈希后的密码，登录会话保存在 HttpOnly、SameSite 会话 Cookie 中，默认有效期 14 天。语言、主题、显示与隐私偏好只保存在浏览器本地存储中。启用页面统计时，本站按北京时间汇总公开页面浏览量和访问次数，最长保留 90 天，不保存访客标识。',
    '邮箱与找回','仅当运营方配置并开启发信服务后，邮箱验证码才会通过所配置的 SMTP 服务发送。验证码为一次性六位码，10 分钟内有效，尝试次数和发送频率有限制，服务端只保留短期 HMAC 签名挑战。未配置邮件时，界面会明确提示，邮件认证不可用，可继续使用离线恢复码。密码重置、换绑邮箱和注销确认都会撤销现有登录。',
    '本地搜索与浏览器存储','以图找相似在浏览器内解码并提取像素特征，图片文件不会上传到本站，浏览器只读取本地生成的相似度索引。语言、主题、显示、隐私与推荐偏好、已隐藏的推荐条目、包管理器、组件调参和用户主动建立的本地 AI 资料库保存在 localStorage。搜索建议、当前标签页草稿和注销冷静期撤销凭证保存在 sessionStorage，清除标签页后消失。收藏、足迹等账号资料保存在账号中，不代表浏览器浏览历史。本站不放置第三方广告或统计脚本。',
    '个人空间与公开内容','收藏、收藏夹、最近 50 条足迹、项目板、关注关系和消息仅账号本人或授权运营可处理，消息最多保存 300 条。公开署名、主页、头像、公开项目板、作品集和通过审核的作品对访客可见。允许 AI 收录后，授权内容可由 AI 接口读取，本站不会自动把账号资料上传给第三方 AI。公开作品按北京时间汇总浏览和复制次数，最长保留 90 天，仅作者可见，不包含访客标识、搜索词或个人足迹。',
    '备份与第三方服务','运营方可通过站点备份任务生成滚动备份，备份按部署时配置的轮换周期覆盖和过期。配置的 SMTP 服务会收到收件邮箱和验证码，外部链接、素材来源及你主动调用的 AI 工具可能收到网络请求或你选择提供的内容。当前交易、订单、结算与收益均为独立演示流程，不收集银行卡或真实支付凭据，也不产生真实扣款。',
    '注销与保留','注销前会检查未完成订单、退款、待结算提现、可结算或负余额、待审作品、未结束的版权或数据请求与举报。预约注销后立即结束全部会话，账号与公开内容停止访问，进入 24 小时冷静期，可通过撤销凭证或绑定邮箱验证码撤销。冷静期内保留恢复所需的原用户名、账号状态与撤销凭证哈希。冷静期结束或到期后执行删除，账号、密码、邮箱、主页、收藏、足迹、关注、项目板、作品、消息和私有反馈会被清除。为完成会计、争议处理和审计义务，去标识后的演示订单、结算和账本金额、时间与状态会继续保留，其中的自由文本备注会被清除，审计记录不再关联原账号。备份副本按运营方轮换周期过期。',
    '你的选择','在账号与安全中可以更正资料、管理收藏、导出完整数据、撤销恢复码或申请注销。隐私政策、版权投诉、下架申诉和一般反馈均可通过站内表单提交，系统会生成编号并记录处理进度。若需查阅、更正、撤回同意或提出异议，请提交个人数据请求。未满 14 周岁请勿注册或提交个人信息。'
  ],
  en:[
    'What Swan UI stores, which processing stays in your browser, and how to manage, export or delete your account.',
    'Browsing and account','Public pages need no account. Registration stores your username and a salted password hash. Sign-in uses an HttpOnly, SameSite session cookie for up to 14 days by default. Language, theme, display and privacy preferences stay in browser storage. When usage analytics is enabled, we aggregate public page views and visits by day in UTC+8 for up to 90 days without visitor identifiers.',
    'Email and recovery','Verification codes are sent through the configured SMTP service only after the operator enables delivery. Codes are single-use six-digit values valid for ten minutes, with attempt and rate limits, and the server keeps only short-lived HMAC-signed challenges. If email is not configured, the interface says so and offline recovery remains available. Password reset, address changes and deletion confirmation revoke existing sessions.',
    'Visual search and browser storage','Similar-image search decodes the image and computes pixel features in your browser. The image file is not uploaded, and the browser only reads a locally generated similarity index. Language, theme, display, privacy and recommendation preferences, hidden recommendation IDs, package manager, glass tuning and any user-created local AI library use localStorage. Search suggestions, tab drafts and cancellation tokens during the deletion cooling-off period use sessionStorage and disappear when the tab closes. Saved account data is separate from browser history. This site does not embed third-party advertising or analytics scripts.',
    'Private workspace and public content','Saves, folders, the latest 50 visits, project boards, follows and up to 300 messages belong to your account and are handled only by you or authorized operators. Your public name, profile, avatar, public boards, portfolios and approved works are visible to visitors. If you permit AI access, authorized works can be read through the AI interface. Swan UI does not automatically upload account data to third-party AI services. Public work views and copies are counted by day in UTC+8 for up to 90 days, visible only to the creator, without visitor IDs, queries or personal history.',
    'Backups and third parties','Operators may create rolling site backups whose copies expire on the retention cycle configured for the deployment. A configured SMTP provider receives the recipient address and code. External links, media sources and AI tools you invoke may receive network requests or content you choose to share. Orders, settlements and earnings are currently isolated demonstration flows. They do not collect card details or real payment credentials and never create real charges.',
    'Deletion and retention','Before deletion we check unresolved orders, refunds, pending payouts, withdrawable or negative balances, works awaiting review, open rights or data requests and reports. Scheduling deletion ends every session immediately, stops access to the account and public content, and starts a 24-hour cooling-off period that can be cancelled with the recovery token or a code sent to the linked email. During that period we retain the original username, account state and a hash of the cancellation token needed for restoration. At expiry we delete the account, password, email, profile, saves, history, follows, boards, works, messages, requests and private feedback. De-identified demonstration orders, settlements and ledger amounts, dates and states are retained for accounting, dispute and audit obligations. Free-text notes are cleared and audit entries no longer identify the former account. Backup copies expire with the operator retention cycle.',
    'Your choices','Under Security you can correct details, manage saves, export your data, revoke a recovery key or request deletion. Privacy, copyright, removal-appeal and general feedback forms create a reference number and record progress. Submit a personal data request to review, correct, withdraw consent or object. Do not register or provide personal information if under 14.'
  ],
  ko:[
    'Swan UI가 보관하는 정보, 브라우저에서만 처리되는 기능, 내보내기와 삭제 방법을 안내합니다.',
    '탐색과 계정','공개 페이지는 가입 없이 볼 수 있습니다. 가입 시 사용자 이름과 소금 처리된 암호 해시를 저장하며 로그인에는 기본 14일 유효한 HttpOnly SameSite 세션 쿠키를 씁니다. 언어, 테마, 표시와 개인정보 환경설정은 브라우저에 저장됩니다. 통계가 켜져 있으면 공개 페이지 조회와 방문을 UTC+8 기준 일별로 최대 90일 집계하며 방문자 식별자는 저장하지 않습니다.',
    '이메일과 복구','운영자가 메일 발송을 설정하고 켠 경우에만 설정된 SMTP 서비스로 인증 코드를 보냅니다. 코드는 10분간 유효한 일회용 6자리이며 시도와 발송 횟수에 제한이 있고 서버는 짧은 HMAC 서명 도전만 보관합니다. 메일이 설정되지 않으면 화면에서 명확히 알리고 오프라인 복구 키를 계속 사용할 수 있습니다. 비밀번호 재설정, 이메일 변경과 탈퇴 확인은 기존 로그인을 모두 해제합니다.',
    '이미지 검색과 브라우저 저장','비슷한 이미지 찾기는 브라우저에서 이미지를 디코딩해 픽셀 특징을 계산하며 파일을 업로드하지 않습니다. 브라우저는 로컬에서 만든 유사도 색인만 읽습니다. 언어, 테마, 표시, 개인정보 및 추천 환경설정, 숨긴 추천 항목, 패키지 관리자, 구성요소 조정값과 사용자가 직접 만든 로컬 AI 자료실은 localStorage에 보관됩니다. 검색 제안, 탭 초안과 탈퇴 숙려 기간의 철회 토큰은 sessionStorage에 보관되며 탭을 닫으면 사라집니다. 계정의 저장 데이터는 브라우저 방문 기록과 별개입니다. 제3자 광고 또는 통계 스크립트를 포함하지 않습니다.',
    '개인 공간과 공개 자료','저장 항목, 폴더, 최근 방문 50개, 프로젝트 보드, 팔로우와 최대 300개 메시지는 계정 소유 정보이며 본인과 권한 있는 운영자만 처리합니다. 공개 이름, 프로필, 아바타, 공개 보드, 작품집과 승인된 작품은 방문자에게 보입니다. AI 접근을 허용한 작품은 AI 인터페이스로 읽을 수 있으며 Swan UI가 계정 정보를 제3자 AI에 자동 업로드하지 않습니다. 공개 작품 조회와 복사는 UTC+8 기준 일별로 최대 90일 집계하고 작성자만 보며 방문자 식별자, 검색어와 개인 기록은 포함하지 않습니다.',
    '백업과 외부 서비스','운영자는 배포에 설정된 보관 주기에 따라 순환 백업을 만들 수 있습니다. 설정된 SMTP 제공자는 수신 주소와 코드를 받습니다. 외부 링크, 미디어 출처와 직접 호출한 AI 도구는 네트워크 요청이나 공유한 내용을 받을 수 있습니다. 현재 주문, 정산과 수익은 독립된 모의 흐름이며 카드 정보나 실제 결제 자격 증명을 수집하지 않고 실제 청구를 만들지 않습니다.',
    '탈퇴와 보관','탈퇴 전 미완료 주문, 환불, 대기 중 정산, 정산 가능 또는 음수 잔액, 심사 중 작품, 처리 중 권리·데이터 요청과 신고를 확인합니다. 탈퇴를 예약하면 모든 세션을 즉시 종료하고 계정과 공개 자료 접근을 막으며 24시간 숙려 기간을 시작합니다. 이 기간에는 철회 토큰이나 연결 이메일 코드로 취소할 수 있습니다. 숙려 기간에는 복구에 필요한 기존 사용자 이름, 계정 상태와 철회 토큰 해시를 보관합니다. 만료 시 계정, 비밀번호, 이메일, 프로필, 저장 항목, 기록, 팔로우, 보드, 작품, 메시지, 요청과 비공개 피드백을 삭제합니다. 회계, 분쟁과 감사 의무를 위해 비식별 모의 주문, 정산과 원장 금액·시간·상태는 보관하며 자유 입력 메모는 지우고 감사 기록에서 원래 계정을 분리합니다. 백업 사본은 운영자 보관 주기에 따라 만료됩니다.',
    '이용자의 선택','보안에서 정보를 정정하고 저장 항목을 관리하며 전체 데이터를 내보내거나 복구 키를 폐기하고 탈퇴를 요청할 수 있습니다. 개인정보, 저작권, 삭제 이의와 일반 피드백 양식은 접수 번호를 만들고 처리 진행을 기록합니다. 조회, 정정, 동의 철회 또는 이의에는 개인정보 요청을 이용하세요. 14세 미만은 가입하거나 개인정보를 제공하지 마세요.'
  ],
  ja:[
    'Swan UI が保存する情報、ブラウザー内だけで処理する機能、データの管理・書き出し・削除方法を説明します。',
    '閲覧とアカウント','公開ページの閲覧に登録は不要です。登録時はユーザー名とソルト付きパスワードハッシュを保存し、ログインには既定で 14 日有効な HttpOnly・SameSite セッション Cookie を使用します。言語、テーマ、表示とプライバシー設定はブラウザーに保存されます。利用統計が有効な場合、公開ページの閲覧数と訪問数を UTC+8 の日別で最長 90 日集計し、訪問者識別子は保存しません。',
    'メールと復元','運営者が配信を設定・有効化した場合のみ、設定済み SMTP サービスから確認コードを送ります。コードは 10 分有効な使い捨て 6 桁で、試行回数と送信頻度に制限があり、サーバーは短命な HMAC 署名チャレンジだけを保持します。メール未設定時は画面に明示し、オフライン復元キーを引き続き利用できます。パスワード再設定、メール変更、退会確認は既存のログインをすべて解除します。',
    '画像検索とブラウザー保存','類似画像検索は画像をブラウザー内でデコードして画素特徴を計算し、ファイルをアップロードしません。ブラウザーはローカルで生成した類似度索引だけを読み込みます。言語、テーマ、表示、プライバシーと推薦設定、非表示にした推薦項目、パッケージ管理ツール、コンポーネント調整値、利用者が作成したローカル AI ライブラリーは localStorage に保存されます。検索候補、タブ内の下書き、退会熟慮期間の取消トークンは sessionStorage に保持され、タブを閉じると消えます。アカウントの保存情報はブラウザーの閲覧履歴とは別です。第三者の広告・統計スクリプトは組み込んでいません。',
    '個人スペースと公開コンテンツ','保存項目、フォルダー、直近 50 件の履歴、プロジェクトボード、フォロー、最大 300 件のメッセージは本人と権限ある運営者だけが扱います。公開名、プロフィール、画像、公開ボード、作品集、承認済み作品は閲覧者に表示されます。AI 参照を許可した作品は AI インターフェースから読めますが、Swan UI がアカウント情報を第三者 AI に自動送信することはありません。公開作品の閲覧とコピーは UTC+8 の日別で最長 90 日集計し、作者だけが閲覧でき、訪問者識別子、検索語、個人履歴は含みません。',
    'バックアップと外部サービス','運営者はデプロイで設定した保持期間に従い世代バックアップを作成できます。設定済み SMTP 事業者には宛先とコードが渡ります。外部リンク、素材の配信元、利用者が呼び出した AI ツールは通信や共有した内容を受け取ることがあります。現在の注文、精算、収益は独立したデモの流れで、カード情報や実際の決済資格情報を収集せず、実際の請求も発生しません。',
    '退会と保持','退会前に未完了の注文、返金、審査待ちの精算、精算可能額またはマイナス残高、審査中の作品、未完了の権利・データ請求と通報を確認します。退会予約で全セッションを直ちに終了し、アカウントと公開内容へのアクセスを停止して 24 時間の熟慮期間を開始します。期間中は取消トークンまたは連携メールのコードで取り消せます。熟慮期間中は復元に必要な元のユーザー名、アカウント状態、取消トークンのハッシュを保持します。期限後にアカウント、パスワード、メール、プロフィール、保存項目、履歴、フォロー、ボード、作品、メッセージ、申請、非公開フィードバックを削除します。会計・紛争・監査上の義務のため、匿名化したデモ注文、精算、台帳の金額・日時・状態を保持し、自由記述のメモを消去して監査から元のアカウントを切り離します。バックアップ複製は運営者の保持期間に従って失効します。',
    '利用者の選択','セキュリティから情報の訂正、保存項目の管理、全データの書き出し、復元キーの無効化、退会の予約ができます。個人情報、著作権、削除への異議、一般フィードバックの各フォームは受付番号を発行し、処理経過を記録します。開示・訂正・同意撤回・異議には個人情報申請を利用してください。14 歳未満は登録せず個人情報を提供しないでください。'
  ],
  tr:[
    'Swan UI’ın hangi bilgileri sakladığını, hangi işlemlerin tarayıcıda kaldığını ve verilerinizi nasıl yöneteceğinizi açıklar.',
    'Gezinme ve hesap','Herkese açık sayfalar için kayıt gerekmez. Kayıt sırasında kullanıcı adı ve tuzlanmış parola özeti saklanır. Oturumlar varsayılan 14 gün geçerli HttpOnly, SameSite çerezini kullanır. Dil, tema, görünüm ve gizlilik tercihleri tarayıcıda kalır. Kullanım ölçümü açıksa genel sayfa görüntüleme ve ziyaretleri UTC+8 gününe göre en fazla 90 gün toplu tutulur, ziyaretçi kimliği oluşturulmaz.',
    'E-posta ve kurtarma','Doğrulama kodları yalnız işletmeci posta gönderimini ayarlayıp açtığında yapılandırılan SMTP hizmetinden gönderilir. Kodlar 10 dakika geçerli tek kullanımlık altı hanedir, deneme ve gönderim hızı sınırlıdır, sunucu yalnız kısa ömürlü HMAC imzalı meydan okumayı tutar. E-posta ayarlı değilse arayüz bunu belirtir ve çevrimdışı kurtarma anahtarı kullanılabilir. Parola sıfırlama, adres değişimi ve silme onayı mevcut oturumları sona erdirir.',
    'Görsel arama ve tarayıcı depolaması','Benzer görsel arama görüntüyü tarayıcıda çözüp piksel özelliklerini hesaplar, dosyayı yüklemez. Tarayıcı yalnız yerel olarak oluşturulmuş benzerlik dizinini okur. Dil, tema, görünüm, gizlilik ve öneri tercihleri, gizlenen öneri kimlikleri, paket yöneticisi, cam ayarları ve kullanıcının oluşturduğu yerel AI kitaplığı localStorage’da tutulur. Arama önerileri, sekme taslakları ve silme düşünme süresindeki iptal anahtarları sessionStorage’da kalır, sekme kapanınca silinir. Hesap verileri tarayıcı geçmişinden ayrıdır. Üçüncü taraf reklam veya ölçüm betiği yer almaz.',
    'Özel alan ve genel içerik','Kayıtlar, klasörler, son 50 ziyaret, proje panoları, takipler ve en fazla 300 ileti hesabınıza aittir, yalnız siz veya yetkili işletmeciler erişir. Genel ad, profil, avatar, herkese açık panolar, portföyler ve onaylı eserler ziyaretçilere görünür. Yapay zekâ erişimine izin verilen eserler AI arayüzünden okunabilir, Swan UI hesap verilerini üçüncü taraf AI hizmetlerine otomatik yüklemez. Genel eser görüntüleme ve kopyaları UTC+8 gününe göre en fazla 90 gün toplanır, yalnız üretici görür, ziyaretçi kimliği, arama ve kişisel geçmiş içermez.',
    'Yedekler ve üçüncü taraflar','İşletmeci dağıtımda tanımlanan saklama döngüsüne göre dönen yedekler oluşturabilir. Yapılandırılan SMTP sağlayıcısı alıcı adresini ve kodu alır. Dış bağlantılar, medya kaynakları ve çağırdığınız AI araçları ağ isteklerini veya paylaştığınız içeriği alabilir. Sipariş, ödeme ve kazançlar şu anda bağımsız demo akışlarıdır. Kart bilgisi veya gerçek ödeme kimliği toplamaz ve gerçek tahsilat oluşturmaz.',
    'Silme ve saklama','Silmeden önce tamamlanmamış sipariş, iade, bekleyen ödeme, çekilebilir veya eksi bakiye, incelemedeki eser, açık hak ya da veri talebi ve bildirimler denetlenir. Silme planlandığında tüm oturumlar hemen kapatılır, hesap ve genel içeriğe erişim durur ve iptal bağlantısı ya da bağlı e-posta koduyla geri alınabilecek 24 saatlik düşünme süresi başlar. Bu sürede geri yükleme için özgün kullanıcı adı, hesap durumu ve iptal anahtarı özeti saklanır. Süre bitince hesap, parola, e-posta, profil, kayıtlar, geçmiş, takipler, panolar, eserler, iletiler, talepler ve özel geri bildirim silinir. Muhasebe, uyuşmazlık ve denetim yükümlülükleri için kimliksizleştirilmiş demo sipariş, ödeme ve defter tutarları, tarihleri ve durumları saklanır. Serbest metin notları temizlenir ve denetim kayıtları eski hesapla ilişkilendirilmez. Yedek kopyaları işletmeci saklama döngüsüyle sona erer.',
    'Seçimleriniz','Güvenlik bölümünde bilgileri düzeltebilir, kayıtları yönetebilir, tüm verileri dışa aktarabilir, kurtarma anahtarını iptal edebilir veya silme planlayabilirsiniz. Gizlilik, telif, kaldırma itirazı ve genel geri bildirim formları başvuru numarası üretir ve ilerlemeyi kaydeder. Erişim, düzeltme, izin iptali veya itiraz için gizlilik talebi gönderin. 14 yaş altıysanız kaydolmayın veya kişisel bilgi vermeyin.'
  ]
}

const copyright={
  zh:['创作、二创、反通知与收录都应保留原作者、来源和适用的许可。','发布与使用','只提交你有权公开的作品。二创需给出原作、许可和修改说明。收录外部设计时请链接原站，并确认封面的使用权。收藏、模拟购买或加入会员不转移版权。使用代码前请核对作品许可。Liquid Glass UI 来自 Bilal Abdullah Gürşen，遵循 MIT 许可，本站保留其原仓库署名。','提出投诉','可从作品详情进入版权投诉，或在登录后提交版权、隐私或个人数据请求。请写明权利人身份或授权关系、联系方式、被投诉作品编号或站外完整地址、权属依据、希望采取的措施和真实性声明。当前表单接受公开 HTTPS 证据链接和文字说明，不支持直接上传文件。请勿提交密码、身份证件原件或未脱敏的私人材料。','处理与申诉','每条请求生成可引用的申请编号，并显示收到、撤回、下架、恢复、答复或驳回的时间线。运营人员核对材料后可限制公开访问并通知投稿人，且不能处理自己参与的案件。作者可在「版权与申诉」选择已下架作品提交反通知或申诉，提供原始记录、许可、修改过程或其他反证。复核后可恢复作品或维持下架。处理时间取决于材料完整度和核查复杂度，本站不承诺固定法定响应时限。补充材料时请引用原申请编号。'],
  en:['Keep the original creator, source and applicable license with every work, remix, counter-notice and listing.','Sharing and reuse','Publish only material you may share. Credit the source, license and changes in remixes. Link to the original and clear rights to its cover. Saving, simulated purchases and membership do not transfer copyright. Check each license. Liquid Glass UI by Bilal Abdullah Gürşen is MIT licensed and its original repository credit is preserved.','Report an issue','Use a work’s complaint link or submit a copyright, privacy or personal data request while signed in. Include the rights holder or authorization, contact details, work reference or full external URL, basis of the claim, requested action and an accurate statement. The current form accepts public HTTPS evidence links and written details, with no direct file upload. Do not post passwords, identity documents or unredacted private material.','Review and appeal','Every request receives a reference number and shows a timeline for receipt, withdrawal, removal, restoration, response or rejection. Moderators review the material, may restrict public access and notify the contributor, and cannot decide a case they are involved in. Authors can use Rights to select a removed work and submit a counter-notice or appeal with original records, permission, modification history or other evidence. Review can restore the work or keep it hidden. Timing depends on the completeness of the evidence and review complexity, with no fixed statutory response period promised. Quote the original reference when adding material.'],
  ja:['創作、二次創作、異議・反論、掲載では原作者、出典、適用ライセンスを保持してください。','公開と利用','公開権限のある作品のみ投稿できます。二次創作は出典・ライセンス・変更箇所を明記し、外部作品は元サイトへのリンクと表紙の権利を確認してください。保存、模擬購入、会員登録で著作権は移転しません。コード利用前にライセンスを確認してください。Liquid Glass UI は Bilal Abdullah Gürşen による MIT ライセンス作品で、元リポジトリの表示を保持します。','申し立て','作品ページから、またはログイン後に著作権、プライバシー、個人データ請求を送信できます。権利者または代理関係、連絡先、対象作品番号または外部の完全な URL、権利根拠、希望する対応、真実性の表明を記載してください。現在のフォームは公開 HTTPS の証拠リンクと文章を受け付け、ファイルを直接アップロードできません。パスワード、本人確認書類、未加工の機密情報は送らないでください。','審査と異議','各申請には参照番号が付き、受付、取り下げ、非公開、復元、回答、却下の経過が記録されます。運営者は資料を確認して公開を制限し投稿者へ通知でき、自ら関与する案件は判断できません。作者は「権利と異議」で非公開作品を選び、元の記録、許可、変更履歴、その他の反証を提出できます。審査後に復元または非公開を維持します。所要時間は証拠の完全性と確認の複雑さにより異なり、固定の法定回答期間は約束しません。追加資料には元の参照番号を示してください。'],
  ko:['창작, 리믹스, 반론과 수록에는 원작자, 출처와 적용 라이선스를 유지하세요.','게시 및 이용','공개 권리가 있는 자료만 올리세요. 리믹스에는 원작, 라이선스, 변경 사항을 적고 외부 작품은 원본 링크와 표지 권리를 확인하세요. 저장, 모의 구매와 멤버십은 저작권을 이전하지 않습니다. 코드를 쓰기 전에 라이선스를 확인하세요. Liquid Glass UI는 Bilal Abdullah Gürşen의 MIT 라이선스 작품이며 원본 저장소 출처를 유지합니다.','신고','작품 페이지에서 또는 로그인 후 저작권, 개인정보, 개인 데이터 요청을 보낼 수 있습니다. 권리자 또는 대리 관계, 연락처, 대상 작품 번호 또는 외부 전체 URL, 권리 근거, 원하는 조치와 사실 확인을 적어 주세요. 현재 양식은 공개 HTTPS 증빙 링크와 글을 받으며 파일을 직접 업로드할 수 없습니다. 비밀번호, 신분증 원본, 비식별화하지 않은 사적 자료를 보내지 마세요.','검토와 이의 신청','모든 요청에는 참조 번호가 생기고 접수, 철회, 비공개, 복구, 답변, 기각의 진행 기록이 표시됩니다. 운영자는 자료를 검토해 공개를 제한하고 기고자에게 알릴 수 있으며 본인이 관련된 사건은 결정할 수 없습니다. 작가는 권리 센터에서 숨긴 작품을 선택해 반론이나 이의를 제기하고 원본 기록, 허가, 변경 내역, 기타 반증을 제출할 수 있습니다. 심사 후 복구하거나 비공개를 유지합니다. 소요 시간은 증거의 완전성과 검토 복잡도에 따라 달라지며 고정된 법정 응답 기한을 약속하지 않습니다. 추가 자료에는 원래 참조 번호를 적어 주세요.'],
  tr:['Her eser, remiks, karşı bildirim ve listede özgün üreticiyi, kaynağı ve geçerli lisansı belirtin.','Yayın ve kullanım','Yalnızca paylaşmaya yetkili olduğunuz eserleri gönderin. Remikslerde kaynak, lisans ve değişiklikleri belirtin. Dış eserleri bağlayın ve kapak haklarını kontrol edin. Kaydetmek, deneme satın alımı ve üyelik telif hakkını devretmez. Kodu kullanmadan lisansı denetleyin. Liquid Glass UI, Bilal Abdullah Gürşen’e ait MIT lisanslı bir eserdir ve özgün depo atfı korunur.','Bildirim','Eser sayfasından veya oturum açtıktan sonra telif, gizlilik ya da kişisel veri talebi gönderin. Hak sahibi veya yetki ilişkisini, iletişim bilgisini, eser numarasını ya da tam dış adresi, hak dayanağını, istenen işlemi ve doğruluk beyanını ekleyin. Geçerli form herkese açık HTTPS kanıt bağlantısı ve yazılı açıklama kabul eder, doğrudan dosya yüklemesi yapılamaz. Parola, kimlik belgesi veya maskelenmemiş özel bilgi göndermeyin.','İnceleme ve itiraz','Her talep bir referans numarası alır ve alındı, geri çekme, kaldırma, geri yükleme, yanıt veya ret aşamalarını gösterir. İşletmeciler kanıtları inceler, erişimi kısıtlayabilir ve katkı sağlayanı bilgilendirebilir, kendi tarafı oldukları dosyayı karara bağlayamaz. Üreticiler Haklar bölümünden kaldırılmış eseri seçerek karşı bildirim ya da itiraz gönderebilir ve özgün kayıt, izin, değişiklik geçmişi veya başka kanıt sunabilir. İnceleme eseri geri yükleyebilir veya gizli tutabilir. Süre kanıtın eksiksizliğine ve inceleme karmaşıklığına bağlıdır, sabit bir yasal yanıt süresi taahhüt edilmez. Ek bilgide özgün referans numarasını belirtin.']
}

const previewTerms:Record<Locale,[string,string]>={
  zh:['创作与预览','编辑器会在当前标签页暂存未保存内容，保存或丢弃后即清除。存在有效代码或项目文件时，站内编辑器会自动把源码发送给本站，在服务内存中临时编译并缓存预览结果，也可手动暂停。预览脚本只在浏览器的隔离沙箱中运行，无法读取本站账号或 Cookie。保存草稿或提交后作品会写入本站。请勿导入密钥、个人信息或无权分享的文件。'],
  en:['Editing and preview','Unsaved edits stay in this tab until saved or discarded. When valid code or project files exist, the editor automatically sends the source to our service for temporary in-memory compilation and preview caching, and you can pause it. Preview scripts run in an isolated browser sandbox and cannot read site accounts or cookies. Saving or submitting stores the work on this site. Do not import secrets, personal information or unauthorized files.'],
  ko:['편집과 미리보기','저장하거나 버리기 전까지 편집 사본은 이 탭에 머뭅니다. 유효한 코드나 프로젝트 파일이 있으면 편집기가 자동으로 소스를 사이트에 보내 메모리에서 임시 컴파일하고 미리보기를 캐시하며 일시 중지할 수 있습니다. 미리보기 스크립트는 격리된 브라우저 샌드박스에서 실행되고 사이트 계정이나 쿠키를 읽지 못합니다. 저장 또는 제출하면 작품이 사이트에 보관됩니다. 비밀 키, 개인 정보, 권한 없는 파일을 가져오지 마세요.'],
  ja:['編集とプレビュー','保存または破棄するまで編集中の内容はこのタブに残ります。有効なコードやプロジェクトファイルがある場合、エディターは自動的にソースをサイトへ送り、メモリ上で一時コンパイルしてプレビューをキャッシュします。手動で一時停止もできます。プレビューのスクリプトは分離されたブラウザーサンドボックスで動き、サイトのアカウントや Cookie を読めません。保存または送信した作品はサイトに保管されます。鍵、個人情報、権限のないファイルを取り込まないでください。'],
  tr:['Düzenleme ve önizleme','Kaydedilene veya atılana kadar düzenlemeler bu sekmede kalır. Geçerli kod veya proje dosyası bulunduğunda düzenleyici kaynağı otomatik olarak hizmetimize gönderir, bellekte geçici derleme ve önizleme önbelleği yapar, işlemi duraklatabilirsiniz. Önizleme betikleri yalıtılmış tarayıcı korumalı alanında çalışır ve site hesap ya da çerezlerini okuyamaz. Kaydedilen veya gönderilen eser sitede saklanır. Gizli anahtar, kişisel bilgi veya izinsiz dosya eklemeyin.'],
}
export function policyCopy(locale:Locale,section:Section){
  const t=copyFor(locale)
  return section==='privacy'?[t.privacy,...privacy[locale],t.feedback,t.feedbackPrivacy,...previewTerms[locale],t.analytics,t.statsNotice+' '+workNotice[locale]]:[t.rights,...copyright[locale]]
}
export function PolicyPage({locale,section}:{locale:Locale;section:Section}){
  const {data}=useData<Policy>('/api/policy')
  const {off,toggle}=usePrivacy()
  const t=copyFor(locale)
  const [title,lead,...lines]=policyCopy(locale,section)
  return <main className={column+' sp-legal'}>
    <nav><a href={localizedPath('/privacy',locale)} aria-current={section==='privacy'?'page':undefined}>{t.privacy}</a>
      <a href={localizedPath('/copyright',locale)} aria-current={section==='copyright'?'page':undefined}>{t.rights}</a></nav>
    <article><small>{brand(locale)} · {data?.version||termsVersion}</small>
      <h1>{title}</h1><p>{lead}</p>
      {lines.map((line,i)=>i%2===0?<h2 key={i}>{line}</h2>:<p key={i}>{line}</p>)}
      {section==='privacy'&&data&&(privateMode()?<p role="status">{t.statsBlocked}</p>:
        <button type="button" className="sp-legal-toggle" onClick={toggle}>{off?t.statsOn:t.statsOff}</button>)}
      {section==='copyright'&&<a href="https://github.com/bilalgursen/liquid-glass" target="_blank" rel="noreferrer">Liquid Glass UI · GitHub ↗</a>}
      <footer>
        {data?.operator&&<b>{data.operator}</b>}
        {data?.contact?<a href={'mailto:'+data.contact}>{data.contact}</a>:<span>{operatorMissing[locale]}</span>}
        <div className="sp-legal-actions" role="group" aria-label={title}>
          {section==='privacy'?<>
            <a href={dashboardPath(locale,'rights-privacy')}>{t.privacyCase} <span aria-hidden>↗</span></a>
            <a href={dashboardPath(locale,'security')}>{t.security} <span aria-hidden>↗</span></a>
          </>:<a href={dashboardPath(locale,'rights')}>{t.requests} <span aria-hidden>↗</span></a>}
        </div>
      </footer>
    </article>
  </main>
}
