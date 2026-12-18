import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES } from '../src/site/i18n.ts'
import {
  createReaderSearchEntry,
  createReaderSearchQuery,
  filterReaderParts,
  matchesReaderSearch,
} from '../src/site/ai-reader-search.ts'

const turkishDoc = [
  '# Swan UI · Kaynak dizini',
  '',
  '## Katalogda arama',
  '',
  '[Kaynak sayıları](/api/ai/overview) · HTTP API · `ID` · `/mcp`',
  '',
  '## Topluluk',
  '',
  '- [Işık yaylı fiyat tablosu](/tr/components/tier-pricing) · Aylık ve yıllık ödemeleri karşılaştırın.',
  '',
  '## Liquid Glass UI · Başlarken',
  '',
  '- [Kurulum](/tr/docs/installation) · Bileşenleri shadcn CLI ile ekle.',
  '',
  '## Liquid Glass UI · Bileşenler',
  '',
  '- [Card · GlassCard](/tr/docs/card) · Buzlu camdan bir kart. İçeriğin üstünde durur.',
  '- [Switch](/tr/docs/switch) · Aç/kapa anahtarı.',
  '- [Input · GlassInput](/tr/docs/input) · Buzlu camdan bir metin alanı.',
  '- [Dialog · GlassDialog](/tr/docs/dialog) · Bütün sayfanın üstüne yükselen bir cam pano.',
].join('\n')

async function loadReaderBook() {
  const source = readFileSync(new URL('../src/site/ai-reader.tsx', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, 'ai-reader.tsx', {
    jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
  })
  const slots = []
  const elements = []
  let cursor = 0
  const context = {
    element(type, props, ...children) {
      const el = { type, ...props, children: children.flat(Infinity).filter(Boolean) }
      elements.push(el)
      return el
    },
    fragment: 'fragment',
    memo: fn => fn,
    useEffect() {},
    useRef(initial) {
      return (slots[cursor++] ??= { current: initial })
    },
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = initial
      return [
        slots[index],
        next => {
          slots[index] = typeof next === 'function' ? next(slots[index]) : next
        },
      ]
    },
    useMemo(compute, deps) {
      const index = cursor++
      if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index].deps[i]))) {
        slots[index] = { deps, value: compute() }
      }
      return slots[index].value
    },
    useLocation: ({ select }) => select({ search: {} }),
    useNavigate: () => () => {},
    Link: 'link',
    Markdown: 'markdown',
    remarkGfm: null,
    HugeiconsIcon: 'icon',
    ArrowLeft02Icon: 1,
    ArrowRight02Icon: 2,
    ArrowUpRight01Icon: 3,
    CopyIcon: 4,
    Search01Icon: 5,
    GlassButton: 'button',
    GlassButtonGroup: 'group',
    GlassButtonGroupItem: 'item',
    GlassButtonGroupSeparator: 'sep',
    GlassInput: 'input',
    SwanSelect: 'select',
    CodeBlock: 'code',
    column: '',
    aiLabels: () => ({ contents: 'İçindekiler', find: 'Belgelerde ara', failed: 'Belge yüklenemedi' }),
    labels: () => ({ clear: 'Temizle', empty: 'Sonuç yok' }),
    UI: { tr: { docs: { prev: 'Önceki', next: 'Sonraki', backToTop: 'Başa dön' } } },
    localeParam: locale => (locale === 'zh' ? undefined : locale),
    localizedPath: (path, locale) => (locale === 'zh' ? path : `/${locale}${path}`),
    rawFile: () => '/llms.txt',
    readerPages: ['guide', 'llms', 'llms-full'],
    readingFile: () => '/ai-text/tr/index.md',
    createReaderSearchEntry,
    createReaderSearchQuery,
    matchesReaderSearch,
  }
  runInNewContext(code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nthis.Book = Book\n', context)
  return {
    render(props) {
      cursor = elements.length = 0
      return context.Book(props)
    },
    find: type => elements.find(el => el.type === type),
    all: type => elements.filter(el => el.type === type),
  }
}

test('土耳其语 AI 文档目录匹配修正 I/ı 与 İ/i 大小写折叠（改前失败、改后通过）', () => {
  const parts = [
    { title: 'Topluluk', body: 'Işık yaylı fiyat tablosu' },
    { title: 'Liquid Glass UI · Bileşenler', body: 'Buzlu camdan bir kart. İçeriğin üstünde durur.' },
    { title: 'Liquid Glass UI · İlk adımlar', body: 'Kurulum ve temel kullanım.' },
  ]

  // Verify the original naive toLowerCase() failure mode stays documented by regression.
  assert.equal((parts[0].title + ' ' + parts[0].body).toLowerCase().includes('ışık yaylı'), false)
  assert.equal((parts[1].title + ' ' + parts[1].body).toLowerCase().includes('içeriğin üstünde'), false)

  assert.deepEqual(
    filterReaderParts(parts, 'ışık yaylı', 'tr').map(p => p.title),
    ['Topluluk'],
  )
  assert.deepEqual(
    filterReaderParts(parts, '  IŞIK YAYLI  ', 'tr').map(p => p.title),
    ['Topluluk'],
  )
  assert.deepEqual(
    filterReaderParts(parts, 'içeriğin üstünde', 'tr').map(p => p.title),
    ['Liquid Glass UI · Bileşenler'],
  )
  assert.deepEqual(
    filterReaderParts(parts, 'İÇERİĞİN ÜSTÜNDE', 'tr').map(p => p.title),
    ['Liquid Glass UI · Bileşenler'],
  )
  // Decomposed NFD dotted I (I + U+0307) still folds cleanly to ASCII i.
  assert.deepEqual(
    filterReaderParts([{ title: 'Card', body: 'I\u0307çeriğin üstünde' }], 'içeriğin üstünde', 'tr').map(p => p.title),
    ['Card'],
  )
  // Mixed phrase containing both ASCII uppercase UI and Turkish uppercase İ.
  assert.deepEqual(
    filterReaderParts(parts, 'liquid glass ui · ilk', 'tr').map(p => p.title),
    ['Liquid Glass UI · İlk adımlar'],
  )
  // Lowercase Turkish dotless ı and dotted i remain distinct.
  assert.equal(
    matchesReaderSearch(createReaderSearchEntry('ışık yaylı', 'tr'), createReaderSearchQuery('işık yaylı', 'tr')),
    false,
  )
  assert.equal(
    matchesReaderSearch(createReaderSearchEntry('İçeriğin üstünde', 'tr'), createReaderSearchQuery('ıçeriğin', 'tr')),
    false,
  )
})

test('土耳其语与其余四语下 ASCII 技术词匹配不回退', () => {
  // Pure toLocaleLowerCase('tr') would turn API -> apı, ID -> ıd, Input -> ınput.
  assert.equal('API'.toLocaleLowerCase('tr').includes('api'), false)
  assert.equal('ID'.toLocaleLowerCase('tr').includes('id'), false)
  assert.equal('Input'.toLocaleLowerCase('tr').includes('input'), false)

  const techParts = [
    { title: 'HTTP API', body: 'JSON API and item ID via CLI and MCP' },
    { title: 'Liquid Glass UI · Components', body: 'Switch, Input, Dialog and Button' },
  ]

  for (const locale of LOCALES) {
    for (const term of ['api', 'API', 'id', 'ID', 'cli', 'mcp', 'switch', 'input', 'dialog', 'liquid glass ui']) {
      const hits = filterReaderParts(techParts, term, locale)
      assert.ok(hits.length >= 1, `${locale} should match ${term}`)
    }
    assert.equal(filterReaderParts(techParts, '   ', locale).length, techParts.length)
  }

  // Localized non-Turkish headings stay unaffected.
  assert.equal(filterReaderParts([{ title: '资源索引', body: '玻璃按钮与 API' }], '资源索引', 'zh').length, 1)
  assert.equal(filterReaderParts([{ title: 'Resource index', body: 'Glass button' }], 'resource index', 'en').length, 1)
  assert.equal(filterReaderParts([{ title: '자료 색인', body: '유리 버튼' }], '유리 버튼', 'ko').length, 1)
  assert.equal(filterReaderParts([{ title: 'リソース一覧', body: 'ガラスボタン' }], 'ガラスボタン', 'ja').length, 1)
  // Non-Turkish locales do not fold ASCII I to dotless ı.
  for (const locale of LOCALES.filter(l => l !== 'tr')) {
    assert.equal(
      matchesReaderSearch(createReaderSearchEntry('Input', locale), createReaderSearchQuery('ınput', locale)),
      false,
    )
  }
})

test('AIReader Book 在土耳其语下同步过滤目录链接、计数和窄屏下拉，清空后恢复全目录', async () => {
  const book = await loadReaderBook()
  const render = () => book.render({ text: turkishDoc, locale: 'tr', doc: 'llms' })
  const tocLinks = () => book.find('nav').children.filter(child => child.type === 'a').map(a => a.children.join(''))
  const tocCount = () =>
    book
      .all('h2')
      .find(el => el.children.some(child => child.type === 'span'))
      .children.find(child => child.type === 'span').children[0]
  const selectOptions = () =>
    book.find('select').children.filter(child => child.type === 'option' && !child.disabled).map(opt => opt.children.join(''))

  render()
  assert.equal(tocLinks().length, 4)
  assert.equal(tocCount(), 4)
  assert.equal(selectOptions().length, 4)

  book.find('input').onValueChange('ışık yaylı')
  render()
  assert.deepEqual(tocLinks(), ['Topluluk'])
  assert.equal(tocCount(), 1)
  assert.deepEqual(selectOptions(), ['Topluluk'])

  book.find('input').onValueChange('içeriğin üstünde')
  render()
  assert.deepEqual(tocLinks(), ['Liquid Glass UI · Bileşenler'])
  assert.equal(tocCount(), 1)
  assert.deepEqual(selectOptions(), ['Liquid Glass UI · Bileşenler'])

  book.find('input').onValueChange('api')
  render()
  assert.deepEqual(tocLinks(), ['Katalogda arama'])
  assert.equal(tocCount(), 1)

  book.find('input').onValueChange('input')
  render()
  assert.deepEqual(tocLinks(), ['Liquid Glass UI · Bileşenler'])
  assert.equal(tocCount(), 1)

  book.find('input').onValueChange('')
  render()
  assert.equal(tocLinks().length, 4)
  assert.equal(tocCount(), 4)
  assert.equal(selectOptions().length, 4)
})
