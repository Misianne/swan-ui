import assert from 'node:assert/strict'
import test from 'node:test'
import { compareFile, delivery } from './delivery.mjs'

// The matrix owns its process, temporary archives, assets, accounts and loopback
// listener. Ignore host deployment settings before loading any server module.
for (const key of Object.keys(process.env)) if (/^SWAN_/i.test(key)) delete process.env[key]
const { startMatrixFixture, assertWebImported, synthetic } =
  await import('../../../prototype/tests/ai-publication-fixture.mjs')

const records = [
  { ...synthetic.component, source: '21st',
    files: [{ path: synthetic.component.file, content: synthetic.component.content }] },
  { ...synthetic.motion, source: 'motionsites', files: [
    { path: 'prompt.md', content: synthetic.motion.prompt },
    { path: synthetic.motion.file, content: synthetic.motion.content },
  ] },
]

async function fixture(t, settings) {
  const f = await startMatrixFixture(t, {
    publicOrigin: synthetic.publicOrigin, imported: true, ...settings,
  })
  // raw() pins the socket to the fixture. Its public Host exercises the deployed
  // defaults. The example origin is never looked up or contacted.
  const { verify } = delivery(async (path, data, headers) => {
    const result = await f.raw(path, { method: data ? 'POST' : 'GET', data, headers })
    return new Response(result.text, { status: result.status, headers: result.headers })
  }, f.folder)
  return { ...f, verify }
}

test('equal byte lengths cannot hide a stale file, and failures omit the source', () => {
  assert.throws(() => compareFile('旧版', '新版', 'TEST'), error =>
    error.code === 'VISIBILITY_TEST' && !/旧版|新版/.test(error.message))
})

for (const mode of ['closed', 'web', 'granted']) {
  test('synthetic public archives · ' + mode, async t => {
    const both = '21st,motionsites'
    const web = mode !== 'closed', ai = mode === 'granted'
    const f = await fixture(t, { webSources: web ? both : '', publicSources: ai ? both : '' })
    const access = await f.get('/api/ai/access', { status: 200 })
    assert.deepEqual(access.body, { '21st': ai, motionsites: ai })
    const counts = await f.counts()
    for (const record of records) {
      assert.equal(counts[record.source], Number(ai))
      await assertWebImported(f, record.source, { visible: web })
      await f.verify(record, ai)
    }
  })
}

test('public index and grid validators follow takedown and restoration on a warm server', async t => {
  const f = await fixture(t, { webSources: '21st', publicSources: '21st' })
  const [record] = records
  const tags = new Map()
  async function checkIndex(visible) {
    for (const path of ['/api/21st', '/api/21st?grid=1']) {
      const previous = tags.get(path)
      const headers = previous ? { 'if-none-match': previous } : {}
      const result = await f.get(path, { headers, status: 200 })
      const tag = result.headers.etag
      assert.ok(tag && tag !== previous)
      assert.equal(result.body.length, Number(visible))
      if (visible) assert.ok(result.body[0].id === record.id)
      tags.set(path, tag)
      const hit = await f.get(path, { headers: { 'if-none-match': tag }, status: 304 })
      assert.equal(hit.text, '')
    }
    const page = await f.get('/api/gallery?group=21st', { status: 200 })
    assert.equal(page.body.total, Number(visible))
    if (visible) assert.ok(page.body.items[0].id === record.id)
    await assertWebImported(f, record.source, { visible })
    await f.verify(record, visible)
  }
  await checkIndex(true)
  const initial = new Map(tags)
  await f.hide(record.id)
  await checkIndex(false)
  await f.restore(record.id)
  await checkIndex(true)
  assert.deepEqual(tags, initial)
})
