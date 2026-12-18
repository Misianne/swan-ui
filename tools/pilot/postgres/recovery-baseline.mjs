import { isDeepStrictEqual } from 'node:util'
import { migration } from './001.mjs'
import { fingerprint, sha256 } from './inventory.mjs'
import { sealBatch } from './migrate.mjs'

// Review a new migration explicitly, even when the target starts empty.
const sql001 = 'c61f9ee3b175ef7d1918b3409ebf3cac3fa823b0c45ff2e94894d93a28579629'

// The trusted copy is derived once from the strictly verified staging restore.
// Keep only values independent of the caller's mutable row and column arrays.
export function baseline(inventory, batch) {
  if (sha256(migration) !== sql001) throw new Error('unreviewed migration')
  const business = inventory.filter(t => t.schema === 'main' || t.schema === 'ops')
  const layout = batch.tables.map(({ rows, expected, ...table }) => table)
  if (!isDeepStrictEqual(layout, business)) throw new Error('unexpected table layout')
  for (const table of batch.tables) {
    for (const row of table.rows) {
      if (row.length !== table.columns.length || !table.columns.every((column, i) =>
        row[i] === null || (column.type === 'BLOB' ? Buffer.isBuffer(row[i]) : typeof row[i] === 'string')
      )) throw new Error('unexpected row shape')
    }
  }
  const sealed = sealBatch(batch.tables)
  if (sealed.digest !== batch.digest || sealed.tables.some((table, i) =>
    !isDeepStrictEqual(table.expected, batch.tables[i].expected))) throw new Error('stale batch summary')
  return {
    format: 1,
    migration: { version: 1, digest: sql001 },
    schema: fingerprint(inventory),
    digest: sealed.digest,
    tables: sealed.tables.map(t => ({ name: t.schema + '.' + t.name, ...t.expected })),
  }
}

// An internally consistent, re-sealed batch is insufficient. Both the declared
// manifest and the recomputed contents have to match the original restore.
export function preflight(trusted, inventory, { manifest, batch }) {
  if (!isDeepStrictEqual(manifest, trusted) || !isDeepStrictEqual(baseline(inventory, batch), trusted)) {
    throw new Error('recovery baseline mismatch')
  }
  return batch
}

export async function checkMigration(db, trusted) {
  const { rows } = await db.query('SELECT version,digest FROM public.pilot_migrations ORDER BY version')
  if (!isDeepStrictEqual(rows, [trusted.migration])) throw new Error('migration history mismatch')
}
