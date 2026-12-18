import { SwanSelect } from '@/site/controls/choice'
import { Link, useLocation, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft02Icon, ArrowUpRight01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { Related } from './related'
import { ItemActions } from './item-actions'
import { column } from '../chrome'
import { usePublication } from '../publication'
import { CodeBlock, CopyButton } from '../code'
import { localeParam, type Locale } from '../i18n'
import { UI } from '../ui'
import { categories } from './classify'
import { labels } from './labels'
import type { SnapshotEntry } from './snapshot'
import { SnapshotPreview, coverBlob } from './snapshot-preview'
import { PreviewStage } from './preview-stage'
import './collection.css'
import './snapshot-detail.css'

type SourceFile = { path: string; content: string }
type Snapshot = SnapshotEntry['info'] & {
  url?: string
  description?: string
  license?: string
  originalCategory?: string
  dependencies: string[]
  files: SourceFile[]
}

const messages = {
  zh: {
    loading: '正在读取组件…', missing: '这个组件暂不可用。', failed: '暂时无法读取组件。', retry: '重试',
    files: '源文件', noFiles: '此条目没有源文件。', license: '许可', unknown: '未注明', dependencies: '依赖', tags: '标签',
  },
  en: {
    loading: 'Loading component…', missing: 'This component is currently unavailable.', failed: 'Could not load the component.', retry: 'Retry',
    files: 'Source files', noFiles: 'This item has no source files.', license: 'License', unknown: 'Unspecified', dependencies: 'Dependencies', tags: 'Tags',
  },
  ja: {
    loading: 'コンポーネントを読み込んでいます…', missing: 'このコンポーネントは現在公開されていません。', failed: 'コンポーネントを読み込めませんでした。', retry: '再試行',
    files: 'ソースファイル', noFiles: 'ソースファイルはありません。', license: 'ライセンス', unknown: '記載なし', dependencies: '依存関係', tags: 'タグ',
  },
  ko: {
    loading: '컴포넌트 불러오는 중…', missing: '현재 이용할 수 없는 컴포넌트입니다.', failed: '컴포넌트를 불러올 수 없습니다.', retry: '다시 시도',
    files: '소스 파일', noFiles: '소스 파일이 없습니다.', license: '라이선스', unknown: '미표기', dependencies: '종속 항목', tags: '태그',
  },
  tr: {
    loading: 'Bileşen yükleniyor…', missing: 'Bu bileşen şu anda kullanılamıyor.', failed: 'Bileşen yüklenemedi.', retry: 'Tekrar dene',
    files: 'Kaynak dosyalar', noFiles: 'Bu öğenin kaynak dosyası yok.', license: 'Lisans', unknown: 'Belirtilmemiş', dependencies: 'Bağımlılıklar', tags: 'Etiketler',
  },
}

function sourceLink(url?: string) {
  if (!url || !URL.canParse(url)) return
  const source = new URL(url)
  const domain = source.hostname.replace(/^www\./, '')
  if (source.protocol !== 'https:' || source.port || source.username || source.password) return
  if (domain === '21st.dev' || domain === 'github.com') return { href: source.href, domain }
}

function FileContent({ file, locale }: { file: SourceFile; locale: Locale }) {
  // The viewer shows original files as text, separately from the sandboxed demo.
  if (file.content.length <= 24_000 && /\.[cm]?[jt]sx?$/i.test(file.path)) {
    return <CodeBlock code={file.content} bare locale={locale} />
  }
  return <div className="relative bg-code">
    <CopyButton text={file.content} locale={locale} className="absolute top-2 right-2" />
    <pre className="overflow-auto px-4 py-3.5 font-mono text-ui leading-[1.7]"><code>{file.content}</code></pre>
  </div>
}

function Viewer({ item, locale }: { item: Snapshot; locale: Locale }) {
  const [preview, setPreview] = useState(true)
  const [sample,setSample]=useState(false)
  const [run,rerun]=useState(0)
  const detection={
    zh:'离线检查时未检测到画面。可以试试鼠标交互，或重新运行预览。',
    en:'No visible output during the offline check. Try interacting with the preview or running it again.',
    ja:'オフライン確認では何も表示されませんでした。操作または再実行をお試しください。',
    ko:'오프라인 확인 중 화면이 보이지 않았습니다. 미리보기와 상호작용하거나 다시 실행해 주세요.',
    tr:'Çevrimdışı kontrolde görüntü alınamadı. Önizlemeyle etkileşimi veya yeniden çalıştırmayı deneyin.',
  }
  const caption={zh:'预览使用示例数据，复制与下载保留原始代码。',en:'Preview uses sample data. Copy and download keep the original source.',ja:'プレビューにはサンプルデータを使用しています。コピーとダウンロードは元のコードです。',ko:'미리보기는 예시 데이터를 사용합니다. 복사와 다운로드는 원본 코드입니다.',tr:'Önizlemede örnek veri kullanılır. Kopyalama ve indirme özgün kodu korur.'}
  const [selected, setSelected] = useState(0)
  const file = item.files[selected]
  const t = messages[locale]
  const words = UI[locale].code
  if (!item.image && !file) return <p className="sw-note" role="alert">{t.noFiles}</p>
  return <><PreviewStage locale={locale} preview={preview} resize={!!file} tabs={<>
      {file ? (
        <GlassTabs size="sm" aria-label={words.example}
          value={preview ? 'preview' : 'code'} onValueChange={value => setPreview(value === 'preview')}
          options={[{ value: 'preview', label: words.preview }, { value: 'code', label: words.code }]} />
      ) : <span>{words.preview}</span>}
      {!preview && file && (item.files.length > 1 ? (
        <SwanSelect aria-label={t.files} title={file.path} value={selected} onValueChange={value=> setSelected(Number(value))}>
          {item.files.map((entry, i) => <option key={i} value={i}>{i + 1}/{item.files.length} · {entry.path}</option>)}
        </SwanSelect>
      ) : <bdi className="font-mono text-caption">{file.path}</bdi>)}
    </>}>
    {fit => preview ? (
      <SnapshotPreview key={run} item={item} sample={setSample} locale={locale} fit={fit} openCode={file ? () => setPreview(false) : undefined} />
    ) : file && (
      <div className="sw-snapshot-code" dir="ltr">
        <FileContent key={selected} file={file} locale={locale} />
      </div>
    )}
  </PreviewStage>
    {preview&&item.issue==='blank'&&<p className="mt-3 flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
      {detection[locale]} <GlassButton size="sm" onClick={()=>{setSample(false);rerun(n=>n+1)}}>{t.retry}</GlassButton>
    </p>}
    {sample&&preview&&<p className="mt-3 text-caption text-muted-foreground">{caption[locale]}</p>}
  </>
}

function SnapshotBody({ id, locale }: { id: string; locale: Locale }) {
  const { generation } = usePublication()
  const [item, setItem] = useState<Snapshot | 'loading' | 'missing' | 'failed'>('loading')
  const [attempt, retry] = useState(0)
  const t = messages[locale]
  useEffect(() => {
    if (!id || location.protocol === 'file:') {
      setItem('missing')
      return
    }
    const controller = new AbortController()
    setItem('loading')
    void fetch('/api/21st/' + id, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (response.status === 404) return 'missing' as const
        if (!response.ok) throw new Error('snapshot')
        const entry: Snapshot = await response.json()
        if (entry.id !== id || !Array.isArray(entry.files)) throw new Error('snapshot')
        return entry
      })
      .then(entry => { if (!controller.signal.aborted) setItem(entry) })
      .catch(() => { if (!controller.signal.aborted) setItem('failed') })
    return () => controller.abort()
  }, [id, attempt, generation])

  if (typeof item === 'string') return <div className="sw-none" role="status">
    {t[item]}
    {item === 'failed' && <GlassButton size="sm" onClick={() => retry(n => n + 1)}>{t.retry}</GlassButton>}
  </div>
  const source = sourceLink(item.url)
  const category = (categories[item.category] ?? categories.other)[locale]
  const tags = [...new Set([item.originalCategory, ...item.tags])].filter(tag => tag && tag !== category)
  return <>
    <header>
      <div className="sw-heading">
        <div className="sw-item-label">
          <h1 dir="auto" className="font-display">{item.title}</h1>
          <p className="sw-author">
            <span>{[item.author, category, t.license + ' ' + (item.license || t.unknown)].filter(Boolean).join(' · ')}</span>
            {source && <a href={source.href} target="_blank" rel="noopener noreferrer">{source.domain}<HugeiconsIcon icon={ArrowUpRight01Icon} size={13} aria-hidden/></a>}
          </p>
        </div>
        <ItemActions locale={locale} id={item.id} title={item.title}
          image={item.tile||item.image?coverBlob(item.id,item.tile,item.image):undefined} />
      </div>
    </header>
    <Viewer key={item.id} item={item} locale={locale} />
    {item.description && <p className="sw-desc">{item.description}</p>}
    <dl className="sw-snapshot-meta">
      {item.dependencies.length > 0 && <div>
        <dt>{t.dependencies}</dt>
        <dd>{item.dependencies.map((name, i) => <code key={i}>{name}</code>)}</dd>
      </div>}
      {tags.length > 0 && <div>
        <dt>{t.tags}</dt>
        <dd>{tags.map(tag => <span key={tag}>{tag}</span>)}</dd>
      </div>}
    </dl>
    <Related key={item.id} id={item.id} locale={locale}/>
  </>
}

export function SnapshotDetail({ locale }: { locale: Locale }) {
  const router = useRouter()
  const candidate = useLocation({ select: l => (l.search as Record<string, unknown>).item })
  const id = typeof candidate === 'string' && /^21st-[\da-f]{20}$/.test(candidate) ? candidate : ''
  return <main className={column + ' sw-detail sw-snapshot'}>
    <div className="sw-content">
      <Link className="sw-link" to="/{-$locale}/components" params={{ locale: localeParam(locale) }}
        search={{ group: '21st' }}
        onClick={e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
          if (router.latestLocation.state.fromGallery === 'components' && router.history.canGoBack()) {
            e.preventDefault()
            router.history.back()
          }
        }}>
        <HugeiconsIcon icon={ArrowLeft02Icon} size={16} />{labels(locale).components}
      </Link>
      <SnapshotBody key={id} id={id} locale={locale} />
    </div>
  </main>
}
