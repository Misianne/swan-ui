import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parse } from 'parse5'
import { LOCALES, localizedPath } from '../../liquid-glass/src/site/i18n.ts'
import { byExample } from '../../liquid-glass/src/site/collection/showcase/manifest.ts'
import { collectionHead, featureHead, profileHead, projectHead, sharingHead } from '../src/community-share.mjs'

const origin = 'https://swan.example.com'
const local = 'http://127.0.0.1:4186'
const fallback = '/assets/crystal-1152-demo.webp'
const frame = '<html><head><title>Feed</title><meta name="description" content="Feed"/>' +
  '<meta property="og:title" content="Feed"/><meta property="og:description" content="Feed"/>' +
  '<meta property="og:url" content="' + origin + '/community"/>' +
  '<meta property="og:image" content="' + origin + fallback + '"/>' +
  '<meta name="twitter:card" content="summary"/><meta name="twitter:title" content="Feed"/>' +
  '<link rel="canonical" href="' + origin + '/community"/>' +
  '<link rel="alternate" hrefLang="en" href="' + origin + '/en/community"/>' +
  '<link rel="stylesheet" href="/keep.css"/></head><body>Body</body></html>'
const id = 'c'.repeat(20)
const work = { id: 'sw-' + id, title: 'Clock', credit: 'Sample', description: 'A & B', picture: true,
  published: 123, code: 'PRIVATE_CODE', unlocked: true }
const album = { id: 'a'.repeat(20), title: 'Album', blurb: 'Public album', visibility: 'public', items: [work.id] }
const profile = { handle: id, nickname: 'A & B', bio: 'Bio', albums: [album], growth: { visibility: 'public' } }
const collection = { id, title: 'Collection', description: 'Approved', published: 123, items: [{ work: work.id, note: 'PRIVATE_NOTE' }] }
const feature = { id, title: 'Focus', summary: 'Selection', revision: 2, items: ['one', 'two', 'three'] }

function readHead(html) {
  const nodes = parse(html).childNodes.find(node => node.tagName === 'html')
    .childNodes.find(node => node.tagName === 'head').childNodes
  const values = new Map()
  for (const node of nodes) {
    if (!node.tagName) continue
    const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]))
    const key = attrs.name || attrs.property || attrs.hreflang || attrs.rel || node.tagName
    assert.ok(!values.has(key), 'duplicate head field ' + key)
    values.set(key, attrs.content || attrs.href || node.childNodes[0]?.value)
  }
  return Object.fromEntries(values)
}

test('five languages share one canonical, one localized summary and one cover for each public query', () => {
  for (const lang of LOCALES) {
    const page = localizedPath('/community', lang)
    const cases = [
      [sharingHead(frame, work, local, page), '/community?item=' + work.id, '/api/showcase/' + work.id + '/cover?v=123'],
      [profileHead(frame, profile, null, local, page), '/community?author=' + id, fallback],
      [profileHead(frame, profile, album.id, local, page), '/community?author=' + id + '&album=' + album.id, fallback],
      [collectionHead(frame, { hub: true, collections: [collection] }, id, local, page), '/community?collection=' + id, fallback],
      [featureHead(frame, feature, local, page), '/community?tab=picks&feature=' + id, '/api/features/' + id + '/' + lang + '.jpg?v=2-3'],
      [projectHead(frame, byExample('site-tide'), local, localizedPath('/sites', lang)), '/sites?project=site-tide', fallback],
    ]
    for (const [html, path, image] of cases) {
      assert.ok(html.endsWith('</head><body>Body</body></html>'))
      assert.ok(!html.includes('PRIVATE_') && !html.includes(local))
      const head = readHead(html)
      assert.ok(head.title && head.description && head.title !== 'Feed')
      assert.equal(head.stylesheet, '/keep.css')
      assert.equal(head.canonical, origin + localizedPath(path, lang))
      assert.equal(head['og:url'], head.canonical)
      assert.equal(head['og:locale'], { zh: 'zh_CN', en: 'en_US', ko: 'ko_KR', ja: 'ja_JP', tr: 'tr_TR' }[lang])
      for (const alt of LOCALES) assert.equal(head[alt], origin + localizedPath(path, alt))
      assert.equal(head['x-default'], head.zh)
      for (const network of ['og:', 'twitter:']) {
        assert.equal(head[network + 'title'], head.title)
        assert.equal(head[network + 'description'], head.description)
        assert.equal(head[network + 'image'], origin + image)
        assert.ok(head[network + 'image:alt'])
      }
    }
  }
})

test('unverified, hidden and own-only records leave the generic public card unchanged', () => {
  const page = '/community'
  for (const growth of [undefined, { visibility: 'hidden' }]) {
    assert.equal(profileHead(frame, { ...profile, growth }, null, local, page), frame)
  }
  assert.equal(profileHead(frame, profile, 'missing', local, page), frame)
  for (const change of [{ visibility: 'hidden' }, { visibility: undefined }, { items: [] }]) {
    assert.equal(profileHead(frame, { ...profile, albums: [{ ...album, ...change }] }, album.id, local, page), frame)
  }
  for (const change of [{ hidden: true }, { published: null }, { published: 0 }]) {
    assert.equal(sharingHead(frame, { ...work, ...change }, local, page), frame)
  }
  for (const change of [{ published: null }, { state: 'pending' }, { visibility: 'hidden' }, { items: [] },
    { owner: { profileHidden: true } }]) {
    const hub = { hub: true, collections: [{ ...collection, ...change }], ownCollections: [collection] }
    assert.equal(collectionHead(frame, hub, id, local, page), frame)
  }
  assert.equal(collectionHead(frame, { collections: [collection] }, id, local, page), frame)
  assert.equal(collectionHead(frame, { hub: true, ownCollections: [collection] }, id, local, page), frame)
  assert.equal(featureHead(frame, null, local, page), frame)
  assert.equal(featureHead(frame, { ...feature, revision: undefined }, local, page), frame)
  assert.equal(featureHead(frame, { ...feature, items: ['one'] }, local, page), frame)
})

test('public summaries escape markup, limit Unicode consistently and omit unrelated media', () => {
  const hostile = 'Text <title> & "quoted"'
  const profilePage = profileHead(frame, { ...profile, nickname: hostile, bio: '😀'.repeat(200),
    avatar: 'https://other.example.com/someone.png' }, null, origin, '/community')
  const head = readHead(profilePage)
  assert.ok(head.title.startsWith(hostile))
  assert.equal(head.description, '😀'.repeat(180))
  assert.equal(head['twitter:description'], head.description)
  assert.equal(head['og:image'], origin + fallback)
  const avatar = '/api/avatar/' + id + '?v=123'
  const author = readHead(profileHead(frame, { ...profile, avatar }, null, origin, '/community'))
  assert.equal(author['og:image'], origin + avatar)
  assert.equal(author['twitter:card'], 'summary')
})
