import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { author } from './social-baseline.mjs'
import { sha256 } from './inventory.mjs'

// Every table writable by the restricted roles. Sequences can advance even
// after a transaction aborts, so compare persisted rows independently.
export async function evidence(db) {
  const result={}
  for (const [table,order] of [['profiles','owner'],['profile_growth','owner'],['settings','id'],
    ['follows','follower,target'],['social_notices','actor,target,kind'],['inbox','id']]) {
    result[table]=(await db.query('SELECT * FROM ops.'+table+' ORDER BY '+order)).rows
  }
  return result
}

// Only the isolated administrator can create a deferred failure or revoke a
// session. No test switches a live service or connects to an existing DSN.
export async function rollback(db,roles,ref,go,stage) {
  const follow={action:'follow',handle:author,follow:true}
  async function unchanged(who,request,status) {
    const before=await evidence(db)
    const [out]=await go(roles[who],ref.sessions[who],who,request)
    assert.equal(out.Status,status)
    assert.deepEqual(Object.keys(out.Body),['error'])
    assert.deepEqual(await evidence(db),before)
  }

  await db.query('CREATE TABLE public.social_gate (key text PRIMARY KEY, stamp bigint UNIQUE)')
  for (const [table,column,gate,who,request] of [
    ['profile_growth','visibility','key','author',{action:'profile',profile:{nickname:'Never visible',visibility:'hidden'}}],
    ['inbox','opened','stamp','author',{action:'readAll'}],
    ['inbox','owner','key','fan',follow],
  ]) {
    stage('rollback '+table+'.'+column)
    await db.query(`ALTER TABLE ops.${table} ADD CONSTRAINT social_abort FOREIGN KEY (${column})
      REFERENCES public.social_gate(${gate}) DEFERRABLE INITIALLY DEFERRED NOT VALID`)
    const sequence=async()=>(await db.query('SELECT last_value FROM ops.inbox_id_seq')).rows[0].last_value
    const before=await sequence()
    try {
      await unchanged(who,request,503)
      if(column==='owner')assert.notEqual(await sequence(),before)
    } finally {
      await db.query('ALTER TABLE ops.'+table+' DROP CONSTRAINT social_abort')
    }
  }

  for (const revoke of [false,true]) {
    stage(revoke?'session revoked while waiting':'target disabled while waiting')
    await whileBlocked(db,roles,ref,go,follow,revoke)
  }
}

async function whileBlocked(db,roles,ref,go,follow,revoke) {
  const before=await evidence(db)
  await db.query('BEGIN')
  let task
  try {
    await db.query('LOCK TABLE ops.inbox IN ACCESS EXCLUSIVE MODE')
    task=go(roles.fan,ref.sessions.fan,'fan',follow)
    task.catch(()=>{})
    const end=Date.now()+4000
    for (;;) {
      await db.query('SELECT pg_stat_clear_snapshot()')
      const waiting=await db.query(`SELECT 1 FROM pg_stat_activity WHERE usename=$1
        AND wait_event_type='Lock' AND query LIKE 'INSERT INTO ops.inbox%'`,[roles.fan.user])
      if(waiting.rowCount===1)break
      assert(Date.now()<end)
      await pause(15)
    }
    if(revoke)assert.equal((await db.query('DELETE FROM main.sessions WHERE digest=$1',[sha256(ref.sessions.fan)])).rowCount,1)
    else assert.equal((await db.query("UPDATE ops.people SET disabled=1 WHERE id='author'")).rowCount,1)
    await db.query('COMMIT')
  } catch(error) {
    await db.query('ROLLBACK')
    await task?.catch(()=>{})
    throw error
  }
  const [denied]=await task
  assert.equal(denied.Status,revoke?401:404)
  assert.deepEqual(Object.keys(denied.Body),['error'])
  assert.deepEqual(await evidence(db),before)
  if(!revoke) {
    await db.query("UPDATE ops.people SET disabled=0 WHERE id='author'")
    return
  }
  ref.ctx.run('DELETE FROM main.sessions WHERE digest=?',sha256(ref.sessions.fan))
  await ref.login('fan')
}
