import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { indexCreators, searchCatalog } from '../../../liquid-glass/src/site/collection/search-catalog.ts'
import { readProject, writeProject } from '../../../liquid-glass/src/site/space/lab-project.ts'
import { check, compareFile, delivery } from './delivery.mjs'

// Preserve the file names and byte lengths for the first replacement. A later
// edition retires the old stylesheet, which must stop resolving by its exact key.
const query = 'swanvisibilitypilot'
function edition(label, style = label, name = label) {
  const entry = 'src/Main.tsx'
  const files = [
    { path: entry, content: "import './" + style + ".css'\nexport default () => <button>合成 " + label + '</button>\n' },
    { path: 'src/' + style + '.css', content: 'button { color: #' + label.repeat(3) + ' }\n' },
  ]
  const title = query + ' ' + name
  const work = { title, credit: '目录演练', description: '公开文件核对', kind: 'component',
    category: 'buttons', origin: 'original', format: 'code', code: writeProject({ entry, files }),
    rights: true, license: 'MIT', ai: true }
  return { source: 'community', query, title, files, work }
}

const studio = '/api/studio'
const recommend = '/api/admin/recommend'
const curate = '/api/admin/curate'

export async function verifyVisibility({ guest, author, other, owner, register }, site, owns) {
  const port = typeof site === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(site)?.[1]
  check(port >= 1024 && port <= 65535 && !['4186', '4196', '4556'].includes(port), 'ORIGIN')
  check(typeof owns === 'function' && owns(site) === true && (await guest('/api/policy')).demo === true, 'OWNER')
  async function request(path, data, headers = {}) {
    check(owns(site) === true && (data ? path === '/mcp' :
      /^\/(?:api\/ai\/(?:search|item|file)\?|community\?item=)/.test(path)), 'ROUTE')
    const result = await fetch(site + path, {
      method: data ? 'POST' : 'GET', headers: data ? { 'Content-Type': 'application/json' } : headers,
      body: JSON.stringify(data), signal: AbortSignal.timeout(12000), redirect: 'error', credentials: 'omit',
    })
    check(result.headers.get('x-swan-handler') === 'node' && !result.headers.has('set-cookie'), 'ANONYMOUS')
    return result
  }
  const maker = await register('联调目录作者')
  const readers = [author, other, owner]
  check(new Set([...readers, maker].map(actor => actor.id)).size === 4, 'READERS')
  const require = createRequire(new URL('../../../prototype/package.json', import.meta.url))
  const cover = require('@napi-rs/canvas').createCanvas(160, 100).toDataURL('image/png')
  const first = edition('A'), changed = edition('B', 'A', 'A')
  const renamed = edition('B', 'A'), next = edition('B')
  const baseline = await guest('/api/popular')
  const communityCount = async () => (await guest('/api/ai/overview')).counts.community
  const initialCount = await communityCount()
  const home = await mkdtemp(join(tmpdir(), 'swan-visibility-'))
  const { verify, interrupt } = delivery(request, home)
  let id, revision, phases = 0
  async function submit(work) {
    const version = id && (await maker(studio + '?item=' + id)).version
    const result = await maker(studio, { action: 'submit', work, cover, id, version })
    check(/^sw-[a-f0-9]{20}$/.test(result.id) && (!id || id === result.id), 'IDENTITY')
    id = result.id
    return () => owner('/api/admin/review', { action: 'approve', id, version: result.version })
  }
  async function pin(action) {
    const { settings } = await owner(recommend + '?id=button')
    await owner(recommend, { action, id: 'button', target: id, version: settings.version })
  }
  async function unpublish() {
    const { version } = await maker(studio + '?item=' + id)
    return maker(studio, { action: 'unpublish', id, version })
  }
  async function observe(record, web, ai, pending = false) {
    const expected = web ? [id] : []
    const publicState = await guest('/api/publication')
    check(Number.isSafeInteger(publicState.revision) && (revision === undefined ||
      (pending ? publicState.revision >= revision : publicState.revision > revision)), 'REVISION')
    revision = publicState.revision
    const list = await guest('/api/community')
    const creators = indexCreators(list.map(work => ({ id: work.id, work })))
    const found = searchCatalog(query, [], creators, []).library
    check(same(found.map(row => row.id), expected), 'WEB_SEARCH')
    const summary = list.find(row => row.id === id)
    check(!!summary === web && (!web || (summary.title === record.title &&
      summary.ai === ai && !Object.hasOwn(summary, 'code'))), 'WEB_LIST')
    const detail = await guest('/api/community?item=' + id, undefined, web ? 200 : 404)
    const page = await request('/community?item=' + id)
    const html = await page.text()
    check(page.status === (web ? 200 : 404) && page.headers.get('cache-control') === 'no-store' &&
      html.includes(record.title) === web && !html.includes('合成 A') && !html.includes('合成 B'), 'WEB_PAGE')
    if (web) {
      check(detail.id === id && detail.title === record.title && detail.ai === ai &&
        detail.published === summary.published && detail.license === record.work.license, 'WEB_DETAIL')
      const project = readProject(detail.code)
      check(project?.entry === record.files[0].path && same(project.files.map(f => f.path),
        record.files.map(f => f.path)), 'WEB_PROJECT')
      record.files.forEach((file, i) => compareFile(project.files[i].content, file.content, 'WEB_FILE'))
    } else check(same(Object.keys(detail), ['error']), 'WEB_REFUSAL')

    // Both Go reads run through the existing actor, which checks the handler.
    for (const sort of ['featured', 'popular', 'latest']) {
      const grid = await guest('/api/gallery?group=creator&sort=' + sort)
      const rows = grid.items.filter(row => row.id === id)
      check(grid.revision === revision && rows.length === Number(web) &&
        (!web || same(rows[0].work, summary)), 'GALLERY_' + sort.toUpperCase())
    }
    const rank = await guest('/api/popular')
    check(rank.filter(key => key === id).length === Number(web) &&
      same(rank.filter(key => key !== id), baseline), 'RANK')
    const picks = (await guest('/api/discover')).items.filter(row => row.id === id)
    check(picks.length === Number(web) && (!web || same(picks[0].work, summary)), 'PICK')
    const related = await guest('/api/related?id=button')
    check(web ? related.items[0]?.reason === 'pin' && related.items[0].item.id === id &&
      same(related.items[0].item.work, summary) :
      [...related.items, ...related.recent].every(row => row.item.id !== id), 'RELATED')
    await guest('/api/related?id=' + id, undefined, web ? 200 : 404)
    check(await communityCount() === initialCount + Number(ai), 'OVERVIEW')
    await verify({ ...record, id }, ai, record === next ? [first.files[1].path] : [])
    phases++
  }
  try {
    const approve = await submit(first.work)
    await observe(first, false, false)
    await approve()
    await pin('pin')
    await owner(curate, { action: 'pick', id, note: '目录演练' })
    for (const reader of readers) await reader('/api/desk', { action: 'save', id })
    await observe(first, true, true)

    const replace = await submit(changed.work)
    await observe(first, true, true, true)
    await interrupt(id, replace, 412)
    await observe(changed, true, true)
    const retitle = await submit(renamed.work)
    await interrupt(id, retitle, 200)
    await observe(renamed, true, true)
    const reapprove = await submit(renamed.work)
    await interrupt(id, reapprove, 200)
    await observe(renamed, true, true)
    const removeFile = await submit(next.work)
    await removeFile()
    await observe(next, true, true)
    await owner('/api/admin/resources', { ids: [id], published: false })
    await observe(next, false, false)
    await owner('/api/admin/resources', { ids: [id], published: true })
    await observe(next, true, true)
    const revoke = await submit({ ...next.work, ai: false })
    await interrupt(id, revoke, 404)
    await observe(next, true, false)
    await unpublish()
    await observe(next, false, false)
    const republish = await submit(next.work)
    await republish()
    await observe(next, true, true)

    await pin('restore')
    await owner(curate, { action: 'unpick', id })
    for (const reader of readers) await reader('/api/desk', { action: 'unsave', id })
    const removed = await unpublish()
    await maker(studio, { action: 'delete', id, version: removed.version })
    check(same(await guest('/api/popular'), baseline) && await communityCount() === initialCount, 'RESET')
    console.log('Visibility passed. %d publication states, Go gallery and rank, web, CLI, MCP and SHA-256.', phases)
  } finally {
    // The owning fixture always discards its databases, even on a failed check.
    await rm(home, { recursive: true, force: true, maxRetries: 4 })
  }
}
