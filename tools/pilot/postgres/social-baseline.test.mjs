import assert from 'node:assert/strict'
import test from 'node:test'
import { author, baseline, draft, fan, live } from './social-baseline.mjs'

test('original author, follow, inbox, disable and closure behavior in memory', async t => {
  const ref=await baseline()
  t.after(()=>ref.close())
  const run=(as,body,expected=as)=>ref.request(ref.sessions[as]||'',expected,body)
  const page={action:'creator',handle:author}
  const follow={action:'follow',handle:author,follow:true}
  const initial=(await run('',page)).Body
  assert.deepEqual(initial.growth.pinned,[live])
  assert.deepEqual(initial.albums.map(a=>a.items),[[live]])
  assert.equal(initial.relations.derived.length,1)
  assert.equal(initial.workItems[0].title,'Live')
  assert(!JSON.stringify(initial).includes('private'))
  assert.equal((await run('fan',follow,'author')).Status,409)
  assert.equal((await run('fan',follow)).Body.followers,1)
  await run('fan',{...follow,follow:false})
  await run('fan',follow)
  const mail=(await run('author',{action:'inbox'})).Body
  assert.equal(mail.unread,2)
  assert.equal(mail.items[0].target,'/community?author='+fan)
  assert.equal((await run('fan',{action:'read',id:mail.items[0].id})).Body.unread,1)
  assert.equal((await run('author',{action:'readAll'})).Body.unread,0)
  assert.equal((await run('author',{action:'profile',profile:{pinned:[draft]}})).Status,400)
  assert.equal((await run('author',{action:'profile',profile:{pinned:[live],visibility:'hidden'}})).Status,200)
  assert.equal((await run('author',page)).Body.mine,true)
  assert.equal((await run('fan',page)).Status,404)
  assert.deepEqual((await run('fan',{action:'network'})).Body.following,[])
  await run('author',{action:'profile',profile:{visibility:'public'}})
  ref.disable('fan',true)
  assert.equal((await run('fan',page)).Body.followers,0)
  assert.equal((await run('fan',{action:'inbox'})).Status,401)
  ref.disable('fan',false)
  await ref.login('fan')
  await ref.retire()
  assert.equal((await run('author',page)).Status,404)
  ref.sweep()
  assert.equal((await run('',page)).Status,404)
  assert.equal(ref.ctx.get('SELECT count(*) n FROM ops.social_notices').n,0)
  assert.equal(ref.ctx.get('SELECT count(*) n FROM ops.follows').n,0)
})
