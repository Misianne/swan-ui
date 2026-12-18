import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { migration } from './001.mjs'
import { draft, source } from './generation-baseline.mjs'
import { sha256 } from './inventory.mjs'

const hex = n => randomBytes(n).toString('hex')
const member = () => ({ User: 'generation_' + hex(12), Secret: hex(32), ID: randomUUID(), Digest: sha256(randomBytes(32)) })

// Run only on withPostgres' disposable, verified data directory. Projection
// roles have no USAGE on main/ops, no base table privileges and no writer.
export async function fixture(db) {
  const A = member(), B = member(), expires = Date.now() + 600_000
  await db.query(migration)
  assert.equal((await db.query("SELECT to_regclass('ops.generation_usage') AS usage")).rows[0].usage, null)
  await db.query(`REVOKE CREATE,TEMP ON DATABASE postgres FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT ON DATABASE template1 FROM PUBLIC`)
  for (const { ID, Digest, User, Secret } of [A, B]) {
    assert.match(User, /^generation_[a-f0-9]{24}$/)
    assert.match(Secret, /^[a-f0-9]{64}$/)
    assert.match(ID, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    await db.query('INSERT INTO main.accounts VALUES ($1,$2,$2,$3,$4,$5)',
      [ID, ID === A.ID ? 'Author' : 'Creator', randomBytes(16), randomBytes(64), {}])
    await db.query('INSERT INTO main.sessions VALUES ($1,$2,$3)', [Digest, expires, ID])
    await db.query('INSERT INTO ops.people(id) VALUES ($1)', [ID])
    await db.query(`CREATE ROLE ${User} LOGIN PASSWORD '${Secret}' NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1`)
  }
  await db.query(`INSERT INTO ops.works VALUES ($1,$2,'Author','draft',$3,1,'',$4,$5,NULL)`,
    [draft.id, A.ID, draft.version, { format: draft.format }, draft.code])
  // The creator has a newer private revision. Only the edition is eligible.
  await db.query(`INSERT INTO ops.works VALUES ($1,$2,'Creator','draft',6,1,'',$3,$4,NULL)`,
    [source.id, B.ID, { format: 'code', ai: false }, 'Unpublished fixture'])
  await db.query('INSERT INTO ops.editions VALUES ($1,$2,$3,$4,NULL)',
    [source.id, source.published, source.summary, source.code])
  const account = `CASE current_user WHEN '${A.User}' THEN '${A.ID}' WHEN '${B.User}' THEN '${B.ID}' END`
  await db.query(`
    CREATE VIEW public.generation_sessions WITH (security_barrier=true) AS
      SELECT s.account,s.digest,s.expires FROM main.sessions s JOIN main.accounts a ON a.id=s.account
      LEFT JOIN ops.people p ON p.id=a.id WHERE a.id=${account} AND coalesce(p.disabled,0)=0;
    CREATE VIEW public.generation_drafts WITH (security_barrier=true) AS
      SELECT w.id,w.owner,w.version,w.status='pending' AS pending,
        w.summary->>'format'='code' AND w.code ~ '[^[:space:]]' AS valid,
        encode(sha256(convert_to(w.code,'UTF8')),'hex') AS signature
      FROM ops.works w WHERE w.owner=${account};
    CREATE VIEW public.generation_sources WITH (security_barrier=true) AS
      SELECT e.id,e.published,
        encode(sha256(convert_to(json_build_array(w.creator,e.summary,e.code)::text,'UTF8')),'hex') AS signature
      FROM ops.editions e JOIN ops.works w ON w.id=e.id JOIN main.accounts a ON a.id=w.owner
      LEFT JOIN ops.people p ON p.id=a.id LEFT JOIN ops.hidden h ON h.id=e.id
      WHERE coalesce(p.disabled,0)=0 AND h.id IS NULL AND e.code ~ '[^[:space:]]'
        AND e.summary->>'kind'='component' AND e.summary->>'format' IN ('code','html')
        AND e.summary->>'origin' IN ('original','remix')
        AND e.summary->>'license' IN ('MIT','Apache-2.0','CC BY 4.0','CC0')
        AND e.summary::jsonb->'ai'='true'::jsonb
        AND coalesce(e.summary::jsonb->'hidden','false'::jsonb)='false'::jsonb
        AND coalesce(e.summary::jsonb->'price','0'::jsonb)='0'::jsonb;
    GRANT SELECT ON public.generation_sessions, public.generation_drafts, public.generation_sources
      TO ${A.User},${B.User}`)
  return { A, B, expires }
}

async function evidence(db) {
  const rows = async sql => (await db.query(sql)).rows
  return [
    await rows('SELECT id,state FROM main.accounts ORDER BY id'),
    await rows('SELECT * FROM main.sessions ORDER BY digest'),
    await rows('SELECT * FROM ops.people ORDER BY id'),
    await rows('SELECT * FROM ops.works ORDER BY id'),
    await rows('SELECT * FROM ops.editions ORDER BY id'),
    await rows('SELECT * FROM ops.hidden ORDER BY id'),
    await rows('SELECT * FROM ops.studio_history ORDER BY id,version'),
    await rows('SELECT * FROM ops.orders ORDER BY id'),
    await rows('SELECT * FROM ops.market_ledger ORDER BY id'),
  ]
}

// Every change is fixed here, performed by the fixture owner and reversed
// before the next case. Compare before undo as well, so undo cannot hide writes.
export async function changes(db, { A, B, expires }) {
  const initial = await evidence(db)
  const pair = (sql, id, value, original) => [
    () => db.query(sql, [id, value]), () => db.query(sql, [id, original]),
  ]
  const disable = id => pair('UPDATE ops.people SET disabled=$2 WHERE id=$1', id, 1, 0)
  const edit = updates => pair('UPDATE ops.editions SET summary=$2 WHERE id=$1', source.id,
    { ...source.summary, ...updates }, source.summary)
  const cases = [
    ['expired', pair('UPDATE main.sessions SET expires=$2 WHERE digest=$1', A.Digest, 1, expires)],
    ['disabled', disable(A.ID)],
    ['grant', edit({ ai: false })],
    ['paid', edit({ price: 100 })],
    ['hidden', [() => db.query('INSERT INTO ops.hidden VALUES ($1)', [source.id]),
      () => db.query('DELETE FROM ops.hidden WHERE id=$1', [source.id])]],
    ['author', disable(B.ID)],
    ['edition', pair('UPDATE ops.editions SET published=$2 WHERE id=$1', source.id, source.published + 1, source.published)],
    ['source', pair('UPDATE ops.editions SET code=$2 WHERE id=$1', source.id, 'button {}', source.code)],
    ['draft', pair('UPDATE ops.works SET version=$2 WHERE id=$1', draft.id, draft.version + 1, draft.version)],
    ['pending', pair('UPDATE ops.works SET status=$2 WHERE id=$1', draft.id, 'pending', 'draft')],
    ['owner', pair('UPDATE ops.works SET owner=$2 WHERE id=$1', draft.id, B.ID, A.ID)],
    ['license', edit({ license: 'reference' })],
  ]
  const steps = cases.flatMap(([name, [apply, restore]]) => [[name, apply], ['restore', restore]])
  let current = initial, index = 0
  return {
    count: cases.length,
    async next(name) {
      const [expected, run] = steps[index++]
      assert.equal(name, expected)
      assert.deepEqual(await evidence(db), current)
      assert.equal((await run()).rowCount, 1)
      current = await evidence(db)
      if (name === 'restore') assert.deepEqual(current, initial)
      else assert.notDeepEqual(current, initial)
    },
    async finish() {
      assert.equal(index, steps.length)
      assert.deepEqual(await evidence(db), initial)
    },
  }
}
