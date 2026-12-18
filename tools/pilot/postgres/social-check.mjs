import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { migration } from './001.mjs'
import { isolated } from './inventory.mjs'
import { withPostgres } from './postgres.mjs'
import { author, baseline, draft, fan, legacy, live } from './social-baseline.mjs'
import { evidence, rollback } from './social-faults.mjs'
import { provision } from './social-roles.mjs'
import { buildSocial } from './social-runner.mjs'

let stage='setup'
const mark=name=>{stage=name}

// Fresh clocks differ. Check both clocks against the run interval before
// replacing only dynamic timestamps. Message IDs, order, unread counts,
// private/public fields, URLs, static versions and all errors stay exact.
function comparable(value,started) {
  return JSON.parse(JSON.stringify(value,(key,v)=>{
    if((key==='sent'||key==='opened') && typeof v==='number' && v>1) {
      assert(v>=started && v<=Date.now()+1)
      return 'during run'
    }
    if((key==='avatar'||key==='cover') && typeof v==='string') {
      return v.replace(/\?v=(\d+)$/, (match,version)=>{
        if(Number(version)<=12)return match
        assert(Number(version)>=started && Number(version)<=Date.now()+1)
        return '?v=current'
      })
    }
    return v
  }))
}

async function runCases(db,go,ref) {
  mark('restricted roles')
  const roles=await provision(db)
  const started=Date.now()
  let compared=0
  async function step(as,input,status=200,{expected=as,concurrent=false,unchanged=false}={}) {
    mark('comparison '+(compared+1)+' '+input.action)
    const cookie=ref.sessions[as]||''
    const before=status!==200 || unchanged?await evidence(db):null
    const original=await ref.request(cookie,expected,input)
    assert.equal(original.Status,status)
    const responses=await go(roles[as]||roles.fan,cookie,expected,input,concurrent)
    for (const result of responses) {
      assert.equal(result.Status,status)
      assert.deepEqual(comparable(result,started),comparable(original,started))
      compared++
    }
    if(before)assert.deepEqual(await evidence(db),before)
    return original.Body
  }

  const page={action:'creator',handle:author},network={action:'network'},inbox={action:'inbox'}
  const follow={action:'follow',handle:author,follow:true},undo={...follow,follow:false}
  const noop={unchanged:true}
  const profile=patch=>({action:'profile',profile:patch})
  assert.equal((await step('',page)).relations.derived.length,1)
  await step('',{...page,handle:legacy})
  await step('',{...page,handle:'unavailable'},404)
  await step('',inbox,401)
  await step('',follow,401)
  await step('author',page)
  await step('author',network)
  await step('author',follow,400)
  await step('fan',{action:'follow',handle:author},400)
  await step('fan',follow,409,{expected:'author'})
  // RLS also binds an independent connection to its original account.
  const beforeSwitch=await evidence(db)
  const [wrongRole]=await go(roles.author,ref.sessions.fan,'fan',follow)
  assert.equal(wrongRole.Status,401)
  assert.deepEqual(await evidence(db),beforeSwitch)
  ref.ctx.run("UPDATE main.sessions SET expires=1 WHERE account='fan'")
  await db.query("UPDATE main.sessions SET expires=1 WHERE account='fan'")
  await step('fan',follow,401)
  await step('fan',inbox,401)
  await ref.login('fan')
  await step('fan',{action:'readAll'},409,{expected:''})
  await step('fan',profile({owner:'author',nickname:'Wrong'}),403)
  await step('author',profile({pinned:[draft]}),400)
  await step('author',profile({nickname:' Studio 2 ',pinned:[live,live],layout:'minimal',skills:['Go','go','UI'],
    links:[{label:' Project ',url:'https://project.example.test'}]}))
  await step('',page)
  const stamp=(await db.query(`SELECT p.updated,g.updated AS growth FROM ops.profiles p
    JOIN ops.profile_growth g USING(owner) WHERE owner='author'`)).rows[0]
  assert.equal(stamp.updated,stamp.growth)

  const first=await step('fan',follow,200,{concurrent:true})
  assert.equal(first.followers,1)
  await step('fan',follow,200,noop)
  await step('fan',network)
  await step('fan',page)
  await step('',page)
  const mail=await step('author',inbox)
  assert.equal(mail.unread,2)
  assert.equal(mail.items[0].target,'/community?author='+fan)
  const read={action:'read',id:mail.items[0].id}
  await step('fan',read,200,noop)
  await step('fan',{...read,action:'delete'},200,noop)
  await step('fan',read,409,{expected:'author'})
  await step('author',{action:'read'},400)
  await step('author',{action:'read',id:Number.MAX_SAFE_INTEGER+1},400)
  await step('author',read)
  await step('author',read,200,noop)
  await step('author',{action:'readAll'})
  await step('author',{action:'readAll'},200,noop)
  await step('author',{action:'delete',id:1})
  await step('author',{action:'delete',id:1},200,noop)
  await step('fan',undo)
  await step('fan',undo,200,noop)
  await step('fan',follow)
  assert.equal((await step('author',inbox)).items.length,1)

  await step('author',profile({visibility:'hidden'}))
  await step('',page,404)
  await step('fan',page,404)
  await step('author',page)
  await step('fan',undo,400)
  assert.deepEqual((await step('fan',network)).feed,[])
  await step('author',profile({visibility:'public'}))
  await step('fan',page)

  async function disabled(id,value) {
    ref.disable(id,value)
    await db.query('UPDATE ops.people SET disabled=$2 WHERE id=$1',[id,Number(value)])
    if(value)await db.query('DELETE FROM main.sessions WHERE account=$1',[id])
    await db.query('UPDATE ops.settings SET revision=revision+1')
  }
  await disabled('fan',true)
  assert.equal((await step('fan',page)).followers,0)
  await step('fan',inbox,401)
  await disabled('fan',false)
  await step('fan',network,401)
  await ref.login('fan')
  assert.equal((await step('fan',page)).followers,1)
  await disabled('author',true)
  await step('author',page,404)
  await step('fan',network)
  await step('fan',follow,400)
  await disabled('author',false)
  await step('author',inbox,401)
  await ref.login('author')
  await step('fan',network)

  mark('follow cap')
  // Include dormant accounts in the cap, as the original writer does.
  for(let i=1;i<500;i++){
    const id='cap-'+i
    ref.ctx.run("INSERT INTO main.accounts VALUES(?,?,?,zeroblob(16),zeroblob(64),'{}')",id,id,id)
    ref.ctx.run("INSERT INTO ops.people(id,disabled) VALUES(?,1)",id)
    ref.ctx.run("INSERT INTO ops.follows VALUES('fan',?,1)",id)
  }
  await db.query(`INSERT INTO main.accounts SELECT 'cap-'||i,'cap-'||i,'cap-'||i,
      decode(repeat('00',16),'hex'),decode(repeat('00',64),'hex'),'{}' FROM generate_series(1,499) i;
    INSERT INTO ops.people(id,disabled) SELECT id,1 FROM main.accounts WHERE id LIKE 'cap-%';
    INSERT INTO ops.follows SELECT 'fan',id,1 FROM main.accounts WHERE id LIKE 'cap-%'`)
  await step('fan',follow,400)
  const removeDormant=`DELETE FROM ops.follows WHERE target LIKE 'cap-%';
    DELETE FROM ops.people WHERE id LIKE 'cap-%';
    DELETE FROM main.accounts WHERE id LIKE 'cap-%'`
  ref.db.exec(removeDormant)
  await db.query(removeDormant)

  await step('fan',undo)
  mark('unsupported publishing dependency')
  await db.query(`INSERT INTO ops.challenge_entries(id,challenge,work,owner,created)
    VALUES('trial','trial',$1,'author',1)`,[live])
  const beforeUnsupported=await evidence(db)
  for(const input of [page,follow]) {
    const [result]=await go(roles.fan,ref.sessions.fan,'fan',input)
    assert.equal(result.Status,503)
    assert.deepEqual(Object.keys(result.Body),['error'])
  }
  assert.deepEqual(await evidence(db),beforeUnsupported)
  await db.query("DELETE FROM ops.challenge_entries WHERE id='trial'")
  await step('fan',profile({visibility:'hidden'}))
  // Simulate an expired throttle window and an imported oversized mailbox.
  ref.ctx.run('UPDATE ops.social_notices SET sent=1')
  await db.query('UPDATE ops.social_notices SET sent=1')
  const fill="INSERT INTO ops.inbox(owner,kind,label,text,target,sent) SELECT 'author','account','old','','',1 "
  ref.db.exec(fill+'FROM (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300) SELECT * FROM n)')
  await db.query(fill+'FROM generate_series(1,300)')
  await step('fan',follow)
  const bounded=await step('author',inbox)
  assert.equal(bounded.items.length,300)
  assert.equal(bounded.unread,300)
  assert.equal(bounded.items[0].target,'#network')
  assert.equal(bounded.items[0].text,'一位读者关注了你。')
  await step('fan',undo)
  await step('fan',profile({visibility:'public'}))
  await step('author',{...follow,handle:fan})
  const history=await step('fan',inbox)
  assert.equal(history.items[0].target,'/community?author='+author)
  await db.query("UPDATE ops.social_notices SET sent=1 WHERE actor='fan'")
  ref.ctx.run("UPDATE ops.social_notices SET sent=1 WHERE actor='fan'")
  await rollback(db,roles,ref,go,mark)
  await step('fan',network)
  await step('fan',follow)
  await step('author',network)
  await step('fan',inbox)

  mark('pending closure')
  await ref.retire()
  await db.query(`INSERT INTO ops.deletion_requests VALUES
    ('author','pending',1,86400001,$1,'author','author','user',1,0)`,[randomBytes(32)])
  await db.query(`UPDATE ops.people SET disabled=1 WHERE id='author';
    DELETE FROM main.sessions WHERE account='author';
    UPDATE ops.settings SET revision=revision+1`)
  await step('author',inbox,401)
  await step('author',page,404)
  await step('fan',follow,400)
  await step('fan',network)
  assert.deepEqual(await step('fan',inbox),history)

  mark('post-erasure visibility')
  ref.sweep()
  // Simulate the separate account worker's social effects as the fixture
  // administrator. The candidate itself cannot disable or erase an account.
  await db.query(`BEGIN;
    DELETE FROM ops.social_notices WHERE actor='author' OR target='author';
    DELETE FROM ops.follows WHERE follower='author' OR target='author';
    DELETE FROM ops.work_comments WHERE work IN (SELECT id FROM ops.works WHERE owner='author');
    DELETE FROM ops.work_likes WHERE work IN (SELECT id FROM ops.works WHERE owner='author');
    DELETE FROM ops.editions WHERE id IN (SELECT id FROM ops.works WHERE owner='author');
    DELETE FROM ops.hidden WHERE id IN (SELECT id FROM ops.works WHERE owner='author');
    DELETE FROM ops.works WHERE owner='author';
    DELETE FROM ops.badges WHERE owner='author';
    DELETE FROM ops.album_meta WHERE owner='author';
    DELETE FROM ops.albums WHERE owner='author';
    DELETE FROM ops.inbox WHERE owner='author';
    DELETE FROM ops.profile_growth WHERE owner='author';
    DELETE FROM ops.profiles WHERE owner='author';
    DELETE FROM ops.people WHERE id='author';
    DELETE FROM ops.deletion_requests WHERE owner='author';
    DELETE FROM main.accounts WHERE id='author';
    UPDATE ops.settings SET revision=revision+1;
    COMMIT`)
  await step('',page,404)
  await step('author',inbox,401)
  await step('fan',network)
  await step('fan',follow,400)
  assert.deepEqual(await step('fan',inbox),history)
  mark('surviving rows')
  const result=await evidence(db)
  for(const [table,rows] of Object.entries(result)) {
    const order=table==='inbox'?'id':'1'
    const expected=ref.ctx.rows('SELECT * FROM ops.'+table+' ORDER BY '+order)
    for(const row of expected) {
      for(const key of ['skills','pinned','links'])if(key in row)row[key]=JSON.parse(row[key])
    }
    for(const row of rows) {
      for(const key of ['id','registration','analytics','revision','updated','sent','opened']) {
        if(row[key]!=null && Number.isSafeInteger(Number(row[key])))row[key]=Number(row[key])
      }
    }
    for(const row of [...rows,...expected]) if(row.updated>12) {
      assert(row.updated>=started && row.updated<=Date.now()+1)
      row.updated='during run'
    }
    assert.deepEqual(comparable(rows,started),comparable(expected,started))
  }
  mark('first profile')
  // Start without an existing handle. Both implementations mint a random
  // handle, which must match their own stored row and remain stable on edit.
  const fresh=`DELETE FROM ops.profile_growth WHERE owner='fan';
    DELETE FROM ops.profiles WHERE owner='fan'`
  ref.db.exec(fresh)
  await db.query(fresh)
  await step('fan',network)
  const stored=async()=>[
    ref.ctx.get("SELECT handle FROM ops.profiles WHERE owner='fan'").handle,
    (await db.query("SELECT handle FROM ops.profiles WHERE owner='fan'")).rows[0].handle,
  ]
  let handles
  for(const patch of [{nickname:'New author',visibility:'hidden'},{visibility:'public'}]) {
    const request=profile(patch)
    const original=await ref.request(ref.sessions.fan,'fan',request)
    const [result]=await go(roles.fan,ref.sessions.fan,'fan',request)
    assert.equal(original.Status,200)
    assert.equal(result.Status,200)
    handles??=await stored()
    assert.deepEqual(await stored(),handles)
    for(const [i,out] of [original,result].entries()) {
      assert.match(handles[i],/^[a-f0-9]{20}$/)
      assert.equal(out.Body.profile.handle,handles[i])
      out.Body.profile.handle='generated'
    }
    assert.deepEqual(result,original)
    compared++
  }
  mark('seal')
  for(const {user} of Object.values(roles)) {
    await db.query('ALTER ROLE '+user+' NOLOGIN')
    assert.equal((await db.query('SELECT 1 FROM pg_stat_activity WHERE usename=$1',[user])).rowCount,0)
  }
  return {compared,restrictedRoles:2,firstProfile:true,nonemptyPortfolio:true,hidden:true,concurrentFollow:1,noticeWindowHours:24,
    inboxLimit:300,followLimit:500,readRetry:true,accountSwitch:true,commitRollbacks:3,revokedDuringWrite:true,disabledDuringWrite:true,
    disabled:true,pendingClosure:true,postErasure:true,recipientHistory:true,survivingTables:6,unsupportedDenied:true}
}

const report=console.error
console.error=()=>{}
try {
  const result=await isolated(async root=>{
    mark('build')
    const go=buildSocial(root)
    mark('temporary cluster')
    return withPostgres(root,async db=>{
      mark('migration')
      await db.query(migration)
      mark('reference')
      const ref=await baseline(db)
      try {return await runCases(db,go,ref)} finally {ref.close()}
    })
  })
  console.log(JSON.stringify(result))
} catch (error) {
  const line=/social-([a-z]+)\.mjs:(\d+):/.exec(error?.stack)
  const location=line?' ('+line[1]+' line '+line[2]+')':''
  report('Social exercise failed during '+stage+location)
  process.exitCode=1
} finally {console.error=report}
