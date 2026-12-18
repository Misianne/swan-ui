import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { readProject, writeProject } from '../../../liquid-glass/src/site/space/lab-project.ts'
import { openStudio } from '../../../prototype/src/studio.mjs'
import { cleanCover, workFields } from '../../../prototype/src/studio-content.mjs'
import { migration } from './001.mjs'
import { sha256 } from './inventory.mjs'

const { createCanvas } = createRequire(new URL('../../../prototype/package.json', import.meta.url))('@napi-rs/canvas')
const check = (ok, message, status) => {
  if (!ok) throw Object.assign(Error('studio check failed'), { status })
}

export function project(label) {
  const code = writeProject({ entry: 'src/App.tsx', files: [
    { path: 'src/App.tsx', content: "import {Badge} from './组件/Badge'\nimport './styles/card.css'\nexport default () => <Badge />" },
    { path: 'src/组件/Badge.tsx', content: 'export const Badge=() => <b>' + label + '</b>\r\n' },
    { path: 'src/styles/card.css', content: '.card { color: navy }' },
  ] })
  assert.equal(writeProject(readProject(code)), code)
  return code
}

export function fields(title, credit, code, more = {}) {
  const work = workFields({
    format: 'code', license: 'MIT', tags: 'UI，UI  示例', title, credit, description: 'Nested project', code, ...more,
  }, false, true, check)
  assert.equal(work.code, code)
  delete work.code
  return work
}

export async function seed(db, { A, B }) {
  await db.query(migration)
  const cover = await cleanCover(createCanvas(160, 100).toDataURL('image/png'), check)
  assert.equal(cover.toString('ascii', 8, 12), 'WEBP')
  for (const member of [A, B]) {
    const { ID, Work, Digest } = member
    const label = member === A ? 'A' : 'B'
    const code = project('Approved ' + label)
    const summary = fields('Approved ' + label, 'Maker ' + label, code, { ai: member === A })
    const handle = randomBytes(10).toString('hex')
    await db.query('INSERT INTO main.accounts VALUES ($1,$2,$3,$4,$5,$6)',
      [ID, 'studio' + label, 'Member ' + label, randomBytes(16), randomBytes(64), {}])
    await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [Digest, Date.now() + 600_000, ID])
    await db.query('INSERT INTO ops.people(id) VALUES ($1)', [ID])
    await db.query("INSERT INTO ops.profiles VALUES ($1,$2,$3,'','','mint',NULL,1)", [ID, handle, label])
    await db.query('INSERT INTO ops.works VALUES ($1,$2,$3,$4,1,10,$5,$6,$7,$8)', [
      Work, ID, handle, member === A ? 'published' : 'draft', '',
      member === A ? summary : fields('Private B', 'Private B', project('Private B')),
      member === A ? code : project('Private B'), cover,
    ])
    await db.query('INSERT INTO ops.studio_art VALUES ($1,$2)', [Work, sha256(code)])
    await db.query('INSERT INTO ops.editions VALUES ($1,$2,$3,$4,$5)', [Work, member === A ? 101 : 202, summary, code, cover])
  }
}

export async function snapshot(db) {
  const rows = async sql => (await db.query(sql)).rows
  return {
    works: await rows('SELECT * FROM ops.works ORDER BY id'),
    editions: await rows('SELECT * FROM ops.editions ORDER BY id'),
    art: await rows('SELECT * FROM ops.studio_art ORDER BY id'),
    history: await rows('SELECT * FROM ops.studio_history ORDER BY id,version DESC'),
    audit: await rows('SELECT * FROM ops.audit ORDER BY id'),
    sessions: await rows('SELECT * FROM main.sessions ORDER BY digest'),
  }
}

// Rehydrate only the Studio projection. No passwords, real accounts, HTTP,
// review decisions, preview frames or execution of source are involved.
export function readback(state, { A, B }, version) {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`ATTACH DATABASE ':memory:' AS ops;
      CREATE TABLE main.accounts(id TEXT PRIMARY KEY,name TEXT);
      CREATE TABLE ops.people(id TEXT PRIMARY KEY,disabled INTEGER);
      CREATE TABLE ops.hidden(id TEXT PRIMARY KEY);
      CREATE TABLE ops.settings(id INTEGER,revision INTEGER);
      CREATE TABLE ops.audit(actorId TEXT,actor TEXT,action TEXT,target TEXT,detail TEXT,time INTEGER)`)
    for (const member of [A, B]) db.prepare('INSERT INTO main.accounts VALUES (?,?)').run(member.ID, 'Member')
    const studio = openStudio(db, { disabled: () => false, revision: () => 1 }, check)
    for (const [table, rows] of [['works', state.works], ['editions', state.editions], ['studio_art', state.art], ['studio_history', state.history]]) {
      for (const row of rows) {
        const values = Object.entries(row).map(([key, value]) => key === 'summary' ? JSON.stringify(value) :
          ['published', 'updated', 'version'].includes(key) ? Number(value) : value)
        db.prepare('INSERT INTO ops.' + table + ' VALUES (' + values.map(() => '?').join(',') + ')').run(...values)
      }
    }
    const id = A.Work, owner = { id: A.ID }, other = { id: B.ID }
    const draft = studio.privateWork(owner, id)
    assert.equal(draft.version, version)
    assert.equal(draft.status, version === 5 ? 'pending' : 'draft')
    assert.throws(() => studio.privateWork(other, id), { status: 404 })
    const history = revision => studio.save(owner, { action: 'history', id, revision })
    assert.deepEqual(history().items.map(x => x.version), state.history.map(row => Number(row.version)))
    for (const row of state.history) assert.equal(history(Number(row.version)).code, row.code)
    assert.throws(() => studio.save(other, { action: 'history', id }), { status: 404 })
    assert.equal(studio.index().length, 2)
    assert(studio.index().every(item => !Object.hasOwn(item, 'code')))
    assert.equal(studio.detail(id).code, project('Approved A'))
    assert.equal(studio.detail(B.Work).code, project('Approved B'))
    assert.equal(studio.detail(state.works.find(w => w.id !== id && w.id !== B.Work).id), undefined)
    if (version === 4) {
      assert.equal(draft.coverStatus, 'preview')
      assert.equal(draft.title, 'Renamed')
      assert.equal(draft.code, project('Approved A'))
    } else if (version === 5 || version === 6) {
      assert.equal(draft.coverStatus, 'stale')
      assert.equal(draft.code, project('Pending'))
      assert.equal(draft.originalEdition, studio.detail(B.Work).published)
      assert.equal(draft.originalLicense, studio.detail(B.Work).license)
      assert.equal(draft.author, studio.detail(B.Work).credit)
      assert.equal(draft.source, '/community?item=' + B.Work)
      assert.equal(draft.changes, 'Updated badge')
    } else {
      assert.equal(draft.code, project('17'))
      assert.throws(() => history(7), { status: 404 })
    }
  } finally { db.close() }
}
