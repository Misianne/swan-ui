import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { tasks } from '../migration-map/inventory.mjs'
import { sealBatch } from './migrate.mjs'
import { baseline, checkMigration, preflight } from './recovery-baseline.mjs'

function sample() {
  const id = { name: 'id', type: 'INTEGER' }
  const image = { name: 'image', type: 'BLOB' }
  const inventory = [
    { schema: 'main', name: 'first', columns: [id, image] },
    { schema: 'ops', name: 'second', columns: [id] },
    { schema: 'library', name: 'catalog', columns: [id] },
    { schema: 'motion', name: 'offline', columns: [id] },
  ]
  const batch = sealBatch([
    { ...inventory[0], rows: [['9007199254740993', Buffer.from([1, 2])], ['1', null]] },
    { ...inventory[1], rows: [['1'], ['1']] },
  ])
  const trusted = baseline(inventory, batch)
  const manifest = structuredClone(trusted)
  const verify = (candidate = batch, claim = manifest) => preflight(trusted, inventory, { manifest: claim, batch: candidate })
  return { trusted, inventory, manifest, batch, verify }
}

test('version 1 pins migration 001, four-store inventory semantics and a detached manifest', () => {
  const { trusted, inventory, batch, verify } = sample()
  assert.equal(trusted.format, 1)
  assert.deepEqual(trusted.migration, {
    version: 1, digest: 'c61f9ee3b175ef7d1918b3409ebf3cac3fa823b0c45ff2e94894d93a28579629',
  })
  assert.equal(verify(), batch)
  assert.deepEqual(trusted.tables.map(t => [t.name, t.rows]), [['main.first', 2], ['ops.second', 2]])
  inventory.at(-1).name = 'changed'
  assert.throws(() => verify(), /baseline mismatch/)
})

test('reject unknown formats, versions, SQL, source schema and altered table evidence', () => {
  for (const change of [
    m => m.format++, m => m.migration.version++, m => { m.migration.digest = 'changed' },
    m => { m.schema = 'changed' }, m => m.tables[0].rows++, m => { m.tables[0].sha256 = 'changed' },
    m => m.tables.pop(), m => m.tables.reverse(), m => { m.extra = true },
  ]) {
    const { manifest, verify } = sample()
    change(manifest)
    assert.throws(() => verify(), /baseline mismatch/)
  }
})

test('re-sealing missing, extra, duplicate or reordered tables and columns cannot bypass preflight', () => {
  const { batch: { tables: [a, b] }, verify } = sample()
  for (const altered of [
    [a], [a, b, b], [b, b], [b, a], [{ ...a, schema: 'ops' }, b],
    [{ ...a, columns: a.columns.toReversed() }, b],
  ]) assert.throws(() => verify(sealBatch(altered)), /unexpected table layout/)
})

test('recompute raw rows, per-table summaries and batch digest, preserving row multiplicity', () => {
  const { batch, verify } = sample()
  const [a, b] = batch.tables
  verify(sealBatch([{ ...a, rows: a.rows.toReversed() }, b]))
  const fewer = sealBatch([a, { ...b, rows: b.rows.slice(1) }])
  assert.throws(() => verify(fewer), /baseline mismatch/)
  assert.throws(() => verify({ ...batch, digest: 'stale' }), /stale batch summary/)
  b.expected.rows++
  assert.throws(() => verify(), /stale batch summary/)
  b.expected.rows--
  a.rows[0][1][0]++
  assert.throws(() => verify(), /stale batch summary/)
  assert.throws(() => verify(sealBatch(batch.tables)), /baseline mismatch/)
})

test('reject ambiguous JSON encodings, lossy integers and invalid row widths', () => {
  const { batch: { tables: [a, b] }, verify } = sample()
  for (const row of [['1', undefined], ['1', { type: 'Buffer', data: [1, 2] }], [1, null], ['1']]) {
    assert.throws(() => verify(sealBatch([{ ...a, rows: [row] }, b])), /unexpected row shape/)
  }
})

test('require the exact target migration history, including on repeat import', async () => {
  const { trusted } = sample()
  const current = trusted.migration
  const check = rows => checkMigration({ query: async () => ({ rows }) }, trusted)
  await check([current])
  for (const rows of [[], [{ ...current, digest: 'other' }], [{ ...current, version: 2 }],
    [current, { ...current, version: 2 }]]) {
    await assert.rejects(check(rows), /migration history mismatch/)
  }
})

test('both recovery guides assign stop and restart responsibilities to every inventory task once', () => {
  for (const suffix of ['', '.en']) {
    const guide = readFileSync(new URL('../../../docs/backend/recovery-drill' + suffix + '.md', import.meta.url), 'utf8')
    const rows = [...guide.matchAll(/^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)]
    assert.deepEqual(rows.map(row => row[1]).sort(), tasks.map(t => t.name).sort())
    assert(rows.every(row => row.slice(2).every(field => field.trim().length > 0)))
  }
})
