import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSearchDocument, createSearchQuery } from '../src/site/collection/search.ts'
import { indexCommunitySites, matchCommunitySiteIds } from '../src/site/space/community-site-search.ts'

function makeSyntheticWorks(count = 128) {
  return Array.from({ length: count }, (_, i) => ({
    id: `sw-site-${String(i).padStart(3, '0')}`,
    kind: 'site',
    title: i % 4 === 0 ? `作品集网站 ${i}` : i % 4 === 1 ? `电商落地页 ${i}` : `设计工作室 ${i}`,
    credit: `Author ${i}`,
    description: i % 4 === 0 ? '极简个人作品集与案例展示' : '响应式商业落地页',
    tags: i % 4 === 0 ? 'portfolio 作品集' : 'landing 电商',
  }))
}

test('128 条合成网站记录连续 8 次输入复用索引：构建次数从 1024 降为 128 且命中顺序完全一致', () => {
  const works = makeSyntheticWorks(128)
  const queries = ['作', '作品', '作品集', 'p', 'po', 'port', 'portfolio', '电商']

  let naiveBuilds = 0
  const naiveIndexer = w => {
    naiveBuilds++
    return { document: createSearchDocument({ title: w.title, author: w.credit, keywords: w.tags, description: w.description }) }
  }
  const naiveResults = queries.map(q => {
    const score = createSearchQuery(q)
    const ids = new Set(works.filter(w => w.kind === 'site' && score(naiveIndexer(w).document) > 0).map(w => w.id))
    return works.filter(w => ids.has(w.id)).map(w => w.id)
  })

  let reusedBuilds = 0
  const reusedIndexer = w => {
    reusedBuilds++
    return { document: createSearchDocument({ title: w.title, author: w.credit, keywords: w.tags, description: w.description }) }
  }
  const index = indexCommunitySites(works, reusedIndexer)
  const reusedResults = queries.map(q => {
    const ids = matchCommunitySiteIds(index, q, createSearchQuery)
    return works.filter(w => ids?.has(w.id)).map(w => w.id)
  })

  assert.equal(naiveBuilds, 1024)
  assert.equal(reusedBuilds, 128)
  assert.deepEqual(reusedResults, naiveResults, '复用索引后的命中集合与原顺序必须完全一致')
})

test('非网站区不建索引；数据批次更新后重建索引不读取旧记录', () => {
  let builds = 0
  const indexer = w => {
    builds++
    return { document: createSearchDocument({ title: w.title, keywords: w.tags }) }
  }

  // 非网站类型（component）不进入索引
  const components = [{ id: 'c1', kind: 'component', title: '按钮', tags: 'button' }]
  assert.deepEqual(indexCommunitySites(components, indexer), [])
  assert.equal(builds, 0)

  // 第一批数据建索引
  const batch1 = [{ id: 's1', kind: 'site', title: '旧作品集', tags: 'portfolio' }]
  const idx1 = indexCommunitySites(batch1, indexer)
  assert.ok(matchCommunitySiteIds(idx1, '作品集', createSearchQuery)?.has('s1'))

  // 数据更新（s1 下架，新增 s2）重新建索引 -> 不再命中已移除的 s1
  const batch2 = [{ id: 's2', kind: 'site', title: '新作品集', tags: 'portfolio' }]
  const idx2 = indexCommunitySites(batch2, indexer)
  const matched2 = matchCommunitySiteIds(idx2, '作品集', createSearchQuery)
  assert.equal(matched2?.has('s1'), false)
  assert.equal(matched2?.has('s2'), true)
})
