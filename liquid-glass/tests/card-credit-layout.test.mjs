import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'

async function mountEntryCards() {
  const path = new URL('../src/site/collection/cards.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'cards.tsx', { jsx: { runtime: 'automatic' } })
  const jsx = (type, props) => ({ type, props })
  const scope = {
    memo: x => x,
    localeParam: l => l,
    labels: () => ({ glass: 'Swan UI', ref: '原站', codepen: 'CodePen' }),
    categories: { cards: { zh: '卡片', en: 'Cards' } },
    coverBlob: () => undefined,
    asResource: x => x,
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
  return runInNewContext(source + '\nEntryCards', scope)
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

test('EntryCards 渲染长中英日韩作者名时：作者具备可收缩 title 完整路径，来源与原站链接独立可点且不被压出', async () => {
  const EntryCards = await mountEntryCards()
  const longAuthor = '超长中英文日本語한국어创作者署名示例_ExtremelyLongAuthorHandle_2026'
  const entries = [
    {
      id: 'comm-1',
      kind: 'community',
      slug: 'demo-card',
      title: { zh: '测试卡片' },
      sample: { author: longAuthor, reference: longAuthor, page: 'https://21st.dev/demo-card' },
    },
    {
      id: 'snap-1',
      kind: 'snapshot',
      slug: 'snap-card',
      title: { zh: '无封面归档卡' },
      info: { category: 'cards', author: longAuthor, tile: null, image: null },
    },
  ]

  const tree = EntryCards({ entries, locale: 'zh' })
  const credits = elements(tree).filter(n => n.props?.className === 'sw-credit')
  assert.equal(credits.length, 2)

  // 社区组件卡：作者带完整 title，原站链接保留 sw-reference sw-credit-source 与真实 href
  const commAuthor = elements(credits[0]).find(n => n.props?.className === 'sw-credit-author')
  const commLink = elements(credits[0]).find(n => n.type === 'a' && n.props?.className?.includes('sw-reference'))
  assert.equal(commAuthor?.props.title, longAuthor)
  assert.equal(commAuthor?.props.children, longAuthor)
  assert.equal(commLink?.props.href, 'https://21st.dev/demo-card')
  assert.ok(commLink?.props.className.includes('sw-credit-source'))

  // 归档卡：作者带完整 title，来源分类带 sw-credit-source
  const snapAuthor = elements(credits[1]).find(n => n.props?.className === 'sw-credit-author')
  const snapSource = elements(credits[1]).find(n => n.props?.className === 'sw-credit-source')
  assert.equal(snapAuthor?.props.title, longAuthor)
  assert.equal(snapSource?.props.children, '卡片')
})

test('collection.css 署名行采用弹性可收缩布局：作者 flex: 0 1 auto 省略，来源与原站链接 flex: none 且 z-index: 2 独立可点', () => {
  const css = readFileSync(new URL('../src/site/collection/collection.css', import.meta.url), 'utf8')
  assert.match(css, /\.sw-caption > div:first-child\s*\{\s*min-width:\s*0;\s*flex:\s*1 1 auto\s*\}/)
  assert.match(css, /\.sw-caption > div:first-child > span\.sw-credit\s*\{[\s\S]*?display:\s*flex;[\s\S]*?min-width:\s*0;[\s\S]*?\}/)
  assert.match(css, /\.sw-credit-author\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?flex:\s*0 1 auto;[\s\S]*?text-overflow:\s*ellipsis;[\s\S]*?\}/)
  assert.match(css, /\.sw-credit-source\s*\{\s*flex:\s*none;\s*white-space:\s*nowrap\s*\}/)
  assert.match(css, /\.sw-reference\s*\{\s*position:\s*relative;\s*z-index:\s*2;\s*white-space:\s*nowrap\s*\}/)
})
