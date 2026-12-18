import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { studioProcesses } from '../../../backend/tools/fixture/studio-process.mjs'
import { writeProject } from '../../../liquid-glass/src/site/space/lab-project.ts'
import { openOperations } from '../../../prototype/src/operations.mjs'
import { openStudio } from '../../../prototype/src/studio.mjs'

const author = { id: 'author' }
const reviewer = { id: 'reviewer' }
const project = {
  entry: 'Main.tsx',
  files: [
    { path: 'Main.tsx', content: "import './style.css'; export default () => <button>GateSample</button>" },
    { path: 'style.css', content: 'button { color: teal }' },
  ],
}
const draft = { format: 'code', code: writeProject(project) }

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE accounts(id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE sessions(digest TEXT PRIMARY KEY, expires INTEGER, account TEXT);
    INSERT INTO accounts VALUES ('author','Author'), ('reviewer','Reviewer');
  `)
  function check(ok, _, status = 400) {
    if (!ok) throw Object.assign(new Error('Preview declined'), { status })
  }
  const ops = openOperations({ db, file: ':memory:', check })
  ops.bootstrap(reviewer.id)
  const suite = studioProcesses()
  t.after(async () => {
    await suite.close()
    assert.equal(suite.stats().active, 0)
    await assert.rejects(suite.compiler.project(project), { status: 503, reason: 'unavailable' })
  })
  // Change the fixture after the actual pipe (or cache) returns, before the
  // caller rechecks access. No session or hook crosses the compiler pipe.
  let transition
  const studio = openStudio(db, ops, check, {
    studioCompiler: {
      async project(input, options) {
        const result = await suite.compiler.project(input, options)
        const change = transition
        transition = undefined
        change?.()
        return result
      },
    },
  })
  return {
    studio,
    afterBuild(change) { transition = change },
    jobs(n) {
      assert.deepEqual(suite.stats(), { started: n, completed: n, lost: 0, active: 0 })
      assert.equal(transition, undefined)
    },
  }
}

test('shared draft results recheck each session and cancellation before delivery', async t => {
  const { studio, afterBuild, jobs } = fixture(t)
  await assert.rejects(studio.compile(null, draft), { status: 401 })
  jobs(0)

  let session = author
  const controller = new AbortController()
  afterBuild(() => {
    session = null
    controller.abort()
  })
  const [frame] = await Promise.all([
    studio.compile(author, draft, { recheck: () => author }),
    assert.rejects(studio.compile(author, draft, { recheck: () => session }), { status: 401 }),
    assert.rejects(studio.compile(author, draft, { signal: controller.signal }), { name: 'AbortError' }),
  ])
  jobs(1)
  assert.ok(frame.suffix.includes('GateSample') && frame.prefix.includes("connect-src 'none'"))
  await assert.rejects(studio.compile(author, draft, { recheck: () => reviewer }), { status: 409 })
  const retry = await studio.compile(author, { ...draft, known: frame.runtimeId }, { recheck: () => author })
  jobs(1)
  assert.ok(retry.token !== frame.token && retry.prefix !== frame.prefix && !Object.hasOwn(retry, 'runtime'))
})

test('published previews check grants, a same-source replacement and withdrawal on a warm cache', async t => {
  const { studio, afterBuild, jobs } = fixture(t)
  const work = { ...draft, title: 'Gate', credit: 'Pilot', description: 'Synthetic button',
    category: 'buttons', origin: 'original', license: 'MIT', rights: true }
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  // Only the presence of this in-memory cover marker is used by the store.
  const first = studio.save(author, { action: 'submit', work }, Buffer.of(1))
  const { id } = first
  const pending = studio.review(reviewer, new URLSearchParams({ item: id }))
  assert.equal(pending.status, 'pending')
  assert.equal(studio.detail(id), undefined)
  jobs(0)
  studio.decide(reviewer, { action: 'approve', id, version: first.version })
  const original = studio.detail(id)
  let permitted = true
  afterBuild(() => { permitted = false })
  const [frame] = await Promise.all([
    studio.publishedPreview(original, current => current),
    assert.rejects(studio.publishedPreview(original, current => permitted ? current : null), { status: 404 }),
  ])
  assert.ok(frame.suffix.includes('GateSample'))
  jobs(1)

  const version = () => studio.privateWork(author, id).version
  afterBuild(() => {
    now++
    const next = studio.save(author, { action: 'submit', work, id, version: version() })
    studio.decide(reviewer, { action: 'approve', id, version: next.version })
  })
  await assert.rejects(studio.publishedPreview(original, current => current), { status: 404 })
  jobs(1)
  const replacement = studio.detail(id)
  assert.ok(replacement.code === original.code && replacement.published > original.published)
  const fresh = await studio.publishedPreview(replacement, current => current)
  assert.ok(fresh.suffix.includes('GateSample') && fresh.token !== frame.token)
  jobs(2)
  afterBuild(() => studio.save(author, { action: 'unpublish', id, version: version() }))
  await assert.rejects(studio.publishedPreview(replacement, current => current), { status: 404 })
  assert.equal(studio.detail(id), undefined)
  jobs(2)
})
