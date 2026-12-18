import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { foundation, day } from '../../../prototype/src/community-store.mjs'
import { network } from '../../../prototype/src/creator-network.mjs'
import { memberLife } from '../../../prototype/src/member-life.mjs'
import { openOperations } from '../../../prototype/src/operations.mjs'
import { openStudio } from '../../../prototype/src/studio.mjs'
import { sha256 } from './inventory.mjs'

export const author='a'.repeat(20),fan='b'.repeat(20),legacy='c'.repeat(20)
export const live='sw-'+'1'.repeat(20),hidden='sw-'+'2'.repeat(20),draft='sw-'+'3'.repeat(20)
const derived='sw-'+'4'.repeat(20)
const token=()=>randomBytes(32).toString('base64url')
const check=(ok,message,status=400)=>{if(!ok) throw Object.assign(Error(message),{status})}

export async function baseline(pg) {
  const db=new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE accounts(id TEXT PRIMARY KEY,login TEXT UNIQUE,name TEXT,salt BLOB,password_hash BLOB,state TEXT);
    CREATE TABLE sessions(digest TEXT PRIMARY KEY,expires INTEGER,account TEXT)`)
  const ops=openOperations({db,file:':memory:',check})
  const hooks={}
  const studio=openStudio(db,ops,check,hooks)
  const ctx=foundation({db,ops,check,studio,opsFile:':memory:',rankings:{clear(){}},guard:{proof:()=>()=>{}},
    publishing:{lookup:()=>new Map()}})
  hooks.certified=ctx.certified
  const social=network(ctx)
  let now=Date.now()
  const life=memberLife(ctx,{now:()=>now})
  // The same generated rows go into the in-memory reference and migration 001.
  async function seed(table,...fields) {
    ctx.run('INSERT INTO '+table+' VALUES('+fields.map(()=>'?').join(',')+')',...fields)
    if(pg) await pg.query('INSERT INTO '+table+' VALUES('+fields.map((_,i)=>'$'+(i+1)).join(',')+')',fields)
  }
  const password=token(), sessions={}
  async function login(owner) {
    sessions[owner]=token()
    await seed('main.sessions',sha256(sessions[owner]),Date.now()+600_000,owner)
  }
  if(pg) await pg.query("INSERT INTO ops.settings VALUES(1,1,1,'',0)")
  for(const id of ['author','fan','legacy','outside']){
    const salt=randomBytes(16)
    const digest=id==='author'?scryptSync(password,salt,64,{N:65536,r:8,p:2,maxmem:128*1024*1024}):randomBytes(64)
    await seed('main.accounts',id,id,id,salt,digest,'{}')
    if(id!=='legacy') await seed('ops.people',id,id==='outside'?'owner':'user',0,null,null)
    await login(id)
  }
  await seed('ops.profiles','author',author,'Studio','Public bio','https://studio.example.test/','iris',Buffer.from([1]),10)
  await seed('ops.profiles','fan',fan,'Fan','','','night',null,11)
  await seed('ops.profile_growth','author','data:image/webp;base64,AQ==','gallery',JSON.stringify([live,hidden,draft]),
    '["Studio"]','[{"label":"Demo","url":"https://example.test/"}]','public',12)
  await seed('ops.badges','author','approved','private proof','private note','',1,'outside')
  const edition={title:'Live',credit:'Studio',origin:'original',kind:'component',source:'',license:'MIT'}
  for(const [id,owner,creator,summary] of [[live,'author',author,edition],[hidden,'author',author,edition],
    [draft,'author',author,null],[derived,'legacy',legacy,{...edition,origin:'remix',credit:'Remixer',source:'/community?item='+live}]]){
    await seed('ops.works',id,owner,creator,'draft',2,20,'','{"title":"Private draft"}','private code',null)
    if(summary)await seed('ops.editions',id,15,JSON.stringify(summary),'edition code',Buffer.from([2]))
  }
  await seed('ops.hidden',hidden)
  await seed('ops.albums','album','author','Showcase','',JSON.stringify([draft,live,hidden]),12)
  await seed('ops.albums','private','author','Secret album','',JSON.stringify([live]),11)
  await seed('ops.album_meta','private','author','hidden',12)
  await seed('ops.work_likes',live,'fan',1)
  await seed('ops.work_comments','comment',live,'fan','','private body',1,1,0,'visible','','')
  for(const owner of ['author','fan','outside']) await seed('ops.inbox(owner,kind,label,text,target,sent)',owner,'account','Test','private '+owner,'#profile',1)

  function actor(cookie) {
    const row=ctx.get('SELECT account AS id FROM main.sessions WHERE digest=? AND expires>?',sha256(cookie),Date.now())
    return row && ctx.active(row.id)?row:null
  }
  // Dispatch to the original business functions, mirroring the session and
  // account-header checks from server.mjs without opening an HTTP listener.
  async function request(cookie,expected,input) {
    try {
      const {action,handle,id,profile}=input
      if(action==='creator') return {Status:200,Body:social.publicPage(handle,actor(cookie))}
      function member(){
        const user=actor(cookie)
        check(user,'登录已过期，请重新登录',401)
        if(!['inbox','network'].includes(action))check(user.id===expected,'当前账号已改变，请刷新工作台',409)
        return user
      }
      const user=member()
      const body=action==='network'||action==='inbox'?null:action==='profile'?{action,...profile}:{...input,id}
      const result=['profile','network','follow'].includes(action)?await social.update(user,body,member):social.messages(user.id,body)
      return {Status:200,Body:JSON.parse(JSON.stringify(result))}
    } catch (error) {
      if(!error.status)throw error
      return {Status:error.status,Body:{error:error.message}}
    }
  }

  return {db,ctx,sessions,login,request,
    disable(id,disabled) {
      ops.handle({path:'/api/admin/users',method:'PATCH',actor:{id:'outside'},data:{id,disabled}})
    },
    async retire(){
      const out=await life.handle({id:'author',name:'author'},{action:'close',password,confirm:'author',understood:true},
        ()=>check(actor(sessions.author)?.id==='author','session'), '127.0.0.1')
      assert(out.signedOut && out.pending.dueAt===now+day)
    },
    sweep(){
      now+=day+1
      life.policy()
      assert.equal(ctx.get("SELECT id FROM main.accounts WHERE id='author'"),undefined)
    },
    close(){life.stop();db.close()},
  }
}
