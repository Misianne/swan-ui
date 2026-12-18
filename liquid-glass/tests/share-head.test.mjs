import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { createElement, Fragment, createContext } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SWAN_ORIGIN } from '../src/site/i18n.ts'
import { featureSummary, summaryTags } from '../src/site/share-summary.ts'

const source = readFileSync(new URL('../src/site/share-head.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'share-head.tsx', {
  jsx: { runtime: 'classic', pragma: 'createElement', pragmaFrag: 'Fragment' },
})
const artwork = '/assets/crystal-1152-test.webp'
const fallback = { path: '/community', title: 'Community', description: 'Public feed' }
const feature = featureSummary('en', { id: 'f'.repeat(20), revision: 2, title: 'Sample feature',
  summary: 'Public feature', items: ['one', 'two', 'three'] })
const server = summaryTags(feature, 'en', artwork)
const meta = Object.fromEntries(server.meta.filter(tag => tag.property).map(tag => [tag.property, tag.content]))

function fixture({ hydrated = false, href = server.links[0].href } = {}) {
  let active, cleanup
  const scope = {
    URL, URLSearchParams, SWAN_ORIGIN, artwork, summaryTags, createElement, createContext, Fragment,
    location: new URL(href), useHydrated: () => hydrated,
    document: { head: { querySelector(selector) {
      const field = selector.match(/property="([^"]+)"/)?.[1]
      return meta[field] ? { content: meta[field] } : null
    } } },
    useLayoutEffect(setup) { cleanup?.(); cleanup = setup() },
    useContext: () => value => { active = value },
  }
  const { ShareHead, usePublicShare } = runInNewContext(
    code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\n;({ ShareHead, usePublicShare })', scope,
  )
  return {
    update: usePublicShare, unmount: () => cleanup?.(),
    html: () => renderToStaticMarkup(createElement('html', null, createElement('head'),
      createElement('body', null, createElement(ShareHead, { value: active?.value ?? fallback, locale: 'en', unlisted: active?.unlisted })))),
  }
}

test('claim the server card only when hydrating its original public query', () => {
  const html = fixture().html()
  assert.equal(html.match(/<title>/g)?.length, 1)
  assert.equal(html.match(/rel="canonical"/g)?.length, 1)
  assert.equal(html.match(/rel="alternate"/g)?.length, 6)
  assert.match(html, /<head>.*Sample feature.*<\/head><body><\/body>/)
  const changed = fixture({ href: SWAN_ORIGIN + '/en/community?tab=picks&feature=missing' }).html()
  assert.doesNotMatch(changed, /Sample feature|\/api\/features\//)
  assert.match(changed, /<title>Community<\/title>/)
})

test('an expired record and leaving the page release the previous title, canonical and cover', () => {
  const page = fixture({ hydrated: true })
  for (const reset of [() => page.update(undefined), page.unmount]) {
    page.update(feature)
    const active = page.html()
    assert.match(active, /Sample feature/)
    assert.match(active, /\/api\/features\//)
    assert.match(active, /og:image:width/)
    reset()
    const generic = page.html()
    assert.doesNotMatch(generic, /Sample feature|\/api\/features\/|og:image:width|tab=picks/)
    assert.match(generic, /<title>Community<\/title>/)
    assert.equal(generic.match(/crystal-1152-test.webp/g)?.length, 2)
    assert.equal(generic.match(/rel="canonical"/g)?.length, 1)
  }
})

test('only a confirmed 404 disables indexing and leaving the missing page restores it', () => {
  const page = fixture({ hydrated: true })
  for (const status of [undefined, 401, 403, 429, 500, 503]) {
    page.update(feature)
    page.update(undefined, 404)
    assert.match(page.html(), /name="robots" content="noindex, nofollow"/)
    assert.doesNotMatch(page.html(), /Sample feature|\/api\/features\//)
    page.update(undefined, status)
    assert.doesNotMatch(page.html(), /name="robots"/)
  }
  page.update(undefined, 404)
  page.update(feature)
  assert.match(page.html(), /Sample feature/)
  assert.doesNotMatch(page.html(), /name="robots"/)
  page.update(undefined, 404)
  page.unmount()
  assert.doesNotMatch(page.html(), /name="robots"/)
})
