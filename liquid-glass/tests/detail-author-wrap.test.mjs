import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'

async function mountDetail() {
  const path = new URL('../src/site/collection/detail.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'detail.tsx', { jsx: { runtime: 'automatic' } })
  const jsx = (type, props) => ({ type, props })
  const scope = {
    useHydrated: () => true,
    useLocation: () => ({}),
    useNavigate: () => () => {},
    useRouter: () => ({ latestLocation: { state: {} }, history: { canGoBack: () => false, back: () => {} } }),
    usePublication: () => ({ hidden: new Set(), revision: 1 }),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: value => ({ current: value }),
    collection: [],
    sectionOf: () => 'components',
    collectionCard: () => ({ title: '测试组件', description: '组件简介' }),
    labels: () => ({
      components: '组件库',
      source: '作者源码',
      reference: '参考',
      usage: '本地示例，原始实现见作者仓库。',
      study: '对照示例。',
      preview: '预览',
      code: '代码',
      wide: '桌面预览',
      phone: '手机预览',
      deviceFit: '适配',
      deviceSize: '1:1',
      related: '相关组件',
      ideas: '相关灵感',
      unlisted: '未上架',
    }),
    sitesLabel: { zh: '站点案例' },
    UI: { zh: { code: { example: '示例', preview: '预览', code: '代码' } } },
    DEMOS: {},
    communityCode: () => '// demo',
    column: 'col',
    localeParam: l => l,
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
  }

  const source = code
    .replace(/^import .*;$/gm, line => {
      for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
        const key = name.trim().split(' as ').at(-1)
        if (!(key in scope)) scope[key] = key
      }
      return ''
    })
    .replace(/^export /gm, '')

  return runInNewContext(source + '\n({ Detail, Playground })', scope)
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return node?.props ? textOf(node.props.children) : ''
}

test('collection.css 的 .sw-author 支持连续长英文与多语种完整断行，且不截断、不裁切焦点环、不异常拉伸短署名', () => {
  const collectionCss = readFileSync(new URL('../src/site/collection/collection.css', import.meta.url), 'utf8')
  const authorRule = collectionCss.match(/\.sw-author\s*\{([^}]*)\}/)?.[1]
  assert.ok(authorRule, 'collection.css 应定义 .sw-author 规则')

  assert.match(authorRule, /\bmin-width:\s*0\b/)
  assert.match(authorRule, /\bmax-width:\s*100%(?=[\s;]|$)/)
  assert.match(authorRule, /\boverflow-wrap:\s*anywhere\b/)
  assert.match(authorRule, /\bword-break:\s*break-word\b/)

  // 禁止截断文本或用 overflow: hidden 裁切子链接焦点环
  assert.doesNotMatch(authorRule, /\boverflow(?:-x|-y)?:\s*hidden\b/)
  assert.doesNotMatch(authorRule, /\btext-overflow:\s*ellipsis\b/)
  assert.doesNotMatch(authorRule, /\bwhite-space:\s*nowrap\b/)

  // flex 换行下的直系 span 署名容器需可收缩，但不应设置 flex: 1 拉伸短署名
  const authorSpanRule = collectionCss.match(/\.sw-author\s*>\s*span\s*\{([^}]*)\}/)?.[1]
  assert.ok(authorSpanRule, 'collection.css 应定义 .sw-author > span 收缩约束')
  assert.match(authorSpanRule, /\bmin-width:\s*0\b/)
  assert.match(authorSpanRule, /\bmax-width:\s*100%(?=[\s;]|$)/)
  assert.doesNotMatch(authorSpanRule, /\bflex:\s*1\b/)

  // 21st/站点详情页保留 flex 换行与可点来源链接样式
  const stageCss = readFileSync(new URL('../src/site/collection/preview-stage.css', import.meta.url), 'utf8')
  assert.match(stageCss, /\.sw-item-label\s+\.sw-author\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap/)
  assert.doesNotMatch(stageCss, /\.sw-item-label\s+\.sw-author\s*\{[^}]*overflow(?:-x|-y)?:\s*hidden/)
})

test('Detail 详情页完整保留无空格长英文、中文、日韩及原短署名，且来源链接可点完整', async () => {
  const { Detail, Playground } = await mountDetail()
  const cases = [
    { name: 'continuous-en', author: 'SuperLongContinuousEnglishAuthorHandleWithoutSpaces2026', license: 'MIT' },
    { name: 'long-zh', author: '超长连续中文社区组件作者署名无空格防截断回归验证样例二零二六', license: 'MIT' },
    { name: 'long-cjk', author: '超長連続日本語コミュニティ作者署名検証および한국어초장문연속작성자서명검증2026', license: 'Apache-2.0' },
    { name: 'short', author: 'Hamza Al-Bulushi', license: 'MIT' },
  ]

  for (const item of cases) {
    const entry = {
      id: 'sample-' + item.name,
      kind: 'community',
      slug: 'glass-sign-in',
      title: { zh: '极光玻璃登录' },
      sample: {
        slug: 'glass-sign-in',
        author: item.author,
        license: item.license,
        source: 'https://github.com/ham7a311/Vitrine/tree/main/src/registry/auth/liquid-glass-sign-in',
        page: 'https://21st.dev/@ham7a311/components/liquid-glass-sign-in/lagoon-variant',
        related: [],
        scene: 'login',
      },
    }

    const detailTree = Detail({ entry, locale: 'zh' })
    const authorNode = elements(detailTree).find(n => n.type === 'p' && n.props?.className === 'sw-author')
    assert.ok(authorNode, `${item.name} 应渲染 p.sw-author`)
    assert.equal(textOf(authorNode), `${item.author} · ${item.license}`)

    const playgroundTree = Playground({ entry, locale: 'zh' })
    const links = elements(playgroundTree).filter(n => n.type === 'a' && n.props?.className === 'sw-link')
    assert.equal(links.length, 2, `${item.name} 应保留源码与 21st.dev 两个来源链接`)
    assert.equal(links[0].props.href, entry.sample.source)
    assert.equal(links[1].props.href, entry.sample.page)
  }
})
