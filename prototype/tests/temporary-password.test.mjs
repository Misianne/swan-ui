import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp,readFile,readdir,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createSwanServer } from '../server.mjs'
import { termsVersion } from '../src/community-store.mjs'
import { openOperations } from '../src/operations.mjs'
import { authGuard } from '../src/request-guard.mjs'
import { temporaryPasswords } from '../src/temporary-password.mjs'

const staff='/api/admin/member',login='/api/login',reset='/api/reset',account='/api/account'
const minute=60_000
async function fixture(t,demo=true){
  const root=await mkdtemp(join(tmpdir(),'swan-temporary-password-'))
  const database=join(root,'users.db'),opsFile=join(root,'ops.db')
  const server=createSwanServer({database,opsFile,site:join(root,'site'),dist:join(root,'dist'),
    libraryFile:':memory:',motionFile:':memory:',webSources:'',publicSources:'',autoSources:false,
    publicOrigin:'',demo,cookieName:demo?'swan_demo':'swan_test'})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  const db=new DatabaseSync(database)
  const ops=openOperations({db,file:opsFile})
  t.after(async()=>{
    const done=once(server,'close')
    server.close()
    server.closeAllConnections()
    await done
    db.close()
    await rm(root,{recursive:true,force:true,maxRetries:3})
  })
  function client(){
    let cookie=''
    async function call(path,body,status=200,headers={}){
      const method=body===undefined?'GET':path.startsWith('/api/admin/')?'PATCH':'POST'
      const response=await fetch(origin+path,{method,headers:{origin,cookie,'Content-Type':'application/json',
        'X-Swan-Account':call.id||'',...headers},body:JSON.stringify(body),redirect:'error'})
      const data=await response.json()
      assert.ok([].concat(status).includes(response.status),method+' '+path.split('?')[0]+' '+response.status)
      assert.equal(response.headers.get('cache-control'),'no-store')
      if(data.passwordChangeRequired||path===reset||path===staff)assert.ok(!response.headers.has('set-cookie'))
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
      if(data.user)call.id=data.user.id
      return data
    }
    return call
  }
  async function signup(name){
    const member=client()
    member.auth={name,password:randomUUID()}
    await member('/api/register',{...member.auth,consent:termsVersion})
    return member
  }
  const owner=await signup('临时验证站长')
  ops.bootstrap(owner.id)
  await owner(login,owner.auth)
  const user=await signup('临时验证用户')
  const detail=(member=user)=>owner(staff+'?id='+member.id)
  const payload=async(member=user)=>({action:'temporary',id:member.id,revision:(await detail(member)).revision,
    confirmed:true,reason:'support',...(!demo&&{currentPassword:owner.auth.password})})
  const issue=async(member=user)=>owner(staff,await payload(member))
  const exchange=(password,status=200,member=user)=>client()(login,{name:member.auth.name,password},status)
  const finish=(grant,status=200,password=randomUUID())=>client()(reset,{action:'temporary',grant,password},status)
  return {db,root,owner,user,client,signup,detail,payload,issue,exchange,finish}
}

test('独立演示仅对站长明确重置的用户开放换密，所有原会话、恢复码及在途邮件凭据失效',async t=>{
  const {db,owner,user,client,detail,payload,exchange,finish}=await fixture(t)
  const guest=client(),other=client()
  await exchange('123456',401)
  await guest('/api/register',{name:'拒绝短密码',password:'123456',consent:termsVersion},400)
  await other(login,user.auth)
  const {password,name}=user.auth,address='temporary-test@example.org'
  const bind=await user(account,{action:'bindCode',address,password})
  await user(account,{action:'bind',address,password,code:bind.demoCode})
  const {key}=await user(account,{action:'recoveryKey',password})
  const command=async(action,extra={})=>owner(staff,{id:user.id,revision:(await detail()).revision,action,...extra})
  await command('authorize',{confirmed:true})
  await command('send')
  const code=(await user(account)).demoResetCode
  assert.ok(code)
  const args=await payload()
  const issued=await owner(staff,args)
  assert.equal(issued.temporary.password,'123456')
  assert.ok(issued.temporary.expiresAt>Date.now()&&issued.temporary.expiresAt<=Date.now()+15*minute)
  assert.equal(issued.sessions,0)
  assert.equal(issued.recovery.issued,null)
  assert.equal(issued.recovery.authorized,null)
  assert.notEqual(issued.revision,args.revision)
  assert.ok(!('temporary' in await detail()))
  await owner(staff,args,409)
  for(const session of [user,other])assert.deepEqual(await session('/api/me'),{user:null})
  await guest(reset,{action:'recover',name,password:randomUUID(),code:key},400)
  await guest(reset,{action:'reset',address,password:randomUUID(),code},400)
  await guest(login,user.auth,401)
  const challenge=await guest(login,{name,password:issued.temporary.password})
  assert.deepEqual(Object.keys(challenge).sort(),['expiresAt','grant','passwordChangeRequired'])
  assert.equal(challenge.passwordChangeRequired,true)
  assert.ok(challenge.expiresAt>Date.now()&&challenge.expiresAt<=Date.now()+5*minute)
  assert.deepEqual(await guest('/api/me'),{user:null})
  assert.equal(db.prepare('SELECT count(*) n FROM main.sessions WHERE account=?').get(user.id).n,0)
  await exchange('123456',401)
  await finish('',410)
  await finish(challenge.grant,400,'123456')
  await finish(challenge.grant,400,'        ')
  await guest(reset,{action:'temporary',id:owner.id,grant:challenge.grant,password:randomUUID()},400)
  const next=randomUUID()
  assert.deepEqual(await finish(challenge.grant,200,next),{ok:true})
  assert.deepEqual(await guest('/api/me'),{user:null})
  await finish(challenge.grant,410)
  await exchange('123456',401)
  await guest(login,user.auth,401)
  assert.equal((await guest(login,{name,password:next})).user.id,user.id)
})

test('非演示签发要求站长本人密码和有限原因，版本竞争、凭据交换及新密码提交各只成功一次',async t=>{
  const {db,root,owner,user,client,detail,payload,exchange,finish}=await fixture(t,false)
  assert.equal((await owner(login,{...owner.auth,portal:'admin'})).user.id,owner.id)
  const args={...await payload(),reason:'compromise'}
  await owner(staff,{...args,currentPassword:undefined},400)
  await owner(staff,{...args,currentPassword:randomUUID()},403)
  for(const invalid of [{confirmed:false},{reason:'free text'},{reason:undefined},{password:randomUUID()},{demo:true}]){
    await owner(staff,{...args,...invalid},400)
  }
  await owner(staff,args,409,{'X-Swan-Account':user.id})
  await user(staff,args,403)
  assert.equal((await user('/api/me')).user.id,user.id)
  const race=await Promise.all([owner(staff,args,[200,409]),owner(staff,args,[200,409])])
  assert.equal(race.filter(row=>row.temporary).length,1)
  const first=race.find(row=>row.temporary).temporary
  assert.ok(/^[a-zA-Z0-9_-]{22,}$/.test(first.password))
  assert.equal((await user('/api/me')).user,null)
  assert.equal((await detail()).temporary,undefined)
  await client()(login,{name:user.auth.name,password:first.password,portal:'admin'},401)
  const attempts=await Promise.all([exchange(first.password,[200,401]),exchange(first.password,[200,401])])
  assert.equal(attempts.filter(row=>row.passwordChangeRequired).length,1)
  const {grant}=attempts.find(row=>row.passwordChangeRequired)
  await finish(grant,400,first.password)
  const next=[randomUUID(),randomUUID()]
  const changes=await Promise.all(next.map(password=>finish(grant,[200,409,410],password)))
  assert.equal(changes.filter(row=>row.ok).length,1)
  const winner=changes.findIndex(row=>row.ok)
  await exchange(next[1-winner],401)
  assert.equal((await exchange(next[winner])).user.id,user.id)
  await finish(grant,410)
  const audit=db.prepare("SELECT detail FROM ops.audit WHERE action='签发临时密码'").all()
  assert.deepEqual(audit.map(row=>row.detail),['compromise'])
  const publicData=JSON.stringify([await owner('/api/admin/audit'),await detail(),await client()('/api/me')])
  const files=(await readdir(root)).filter(name=>/\.db(-wal|-shm)?$/.test(name))
  assert.ok(files.length>=2)
  const persisted=Buffer.concat(await Promise.all(files.map(name=>readFile(join(root,name)))))
  for(const secret of [first.password,grant,user.auth.password,owner.auth.password,...next]){
    assert.ok(!publicData.includes(secret)&&!persisted.includes(secret),'响应或数据库包含凭据明文')
  }
})

test('后台误输普通用户的临时密码不会兑换或扣减该凭据的五次机会',async t=>{
  const {user,client,issue,exchange}=await fixture(t)
  const {temporary}=await issue()
  const guest=client()
  for(const password of ['000000','000000','000000','000000','000000',temporary.password]){
    const result=await guest(login,{name:user.auth.name,password,portal:'admin'},401)
    assert.deepEqual(result,{error:'用户名或密码不正确'})
  }
  assert.deepEqual(await guest('/api/me'),{user:null})
  assert.equal((await exchange(temporary.password)).passwordChangeRequired,true)
})

test('临时验证最多五次，换密凭据受五分钟和原十五分钟双重期限约束',async t=>{
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const {issue,exchange,finish}=await fixture(t)
  const first=await issue()
  assert.equal(first.temporary.expiresAt,now+15*minute)
  for(let i=0;i<5;i++)await exchange('000000',401)
  await exchange(first.temporary.password,401)
  await issue()
  const fresh=await exchange('123456')
  assert.equal(fresh.expiresAt,now+5*minute)
  now+=5*minute
  await finish(fresh.grant,410)
  const late=await issue()
  now+=14*minute
  const almost=await exchange('123456')
  assert.equal(almost.expiresAt,late.temporary.expiresAt)
  now+=minute
  await finish(almost.grant,410)
  await issue()
  now+=15*minute
  await exchange('123456',401)
})

test('本人、非普通角色、已停用与注销中成员禁止签发，调权、停用、重发和退出全部会话撤销换密资格',async t=>{
  const {owner,user,signup,detail,payload,issue,exchange,finish}=await fixture(t)
  const change=fields=>owner('/api/admin/users',{id:user.id,...fields})
  const assign=(roles,previous)=>owner('/api/admin/roles',{id:user.id,roles,previous})
  assert.equal((await detail()).canIssueTemporary,true)
  assert.equal((await detail(owner)).canIssueTemporary,false)
  await owner(staff,await payload(owner),403)
  await issue()
  const granted=await exchange('123456')
  const stale=await payload()
  await assign(['support'],0)
  const staffMember=await detail()
  assert.equal(staffMember.role,'user')
  assert.equal(staffMember.canIssueTemporary,false)
  await owner(staff,await payload(),403)
  await assign([],1)
  await owner(staff,stale,409)
  await finish(granted.grant,410)
  await change({role:'editor'})
  await owner(staff,await payload(),403)
  await change({role:'user'})
  await issue()
  await change({disabled:true})
  await owner(staff,await payload(),403)
  await change({disabled:false})
  await exchange('123456',401)
  await issue()
  const prior=await exchange('123456')
  await issue()
  await finish(prior.grant,410)
  const renewed=await exchange('123456')
  await owner(staff,{id:user.id,revision:(await detail()).revision,action:'signOut'})
  await finish(renewed.grant,410)
  const closing=await signup('预约注销成员')
  await closing(account,{action:'close',password:closing.auth.password,confirm:closing.auth.name,understood:true})
  await owner('/api/admin/users',{id:closing.id,disabled:false})
  assert.equal((await detail(closing)).canIssueTemporary,false)
  await owner(staff,await payload(closing),403)
})

// Hold the replacement at its asynchronous hashing boundary so each mutation
// is deterministic and the final check runs exactly where the real write does.
test('发放回滚、旧登录迟到、计算新密码期间重新签发或到期、角色版本变化和进程重建均受保护',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`ATTACH DATABASE ':memory:' AS ops;
    CREATE TABLE main.accounts(id TEXT PRIMARY KEY,salt BLOB,password_hash BLOB);
    CREATE TABLE main.sessions(account TEXT);
    CREATE TABLE ops.deletion_requests(owner TEXT);
    INSERT INTO main.accounts VALUES('member',randomblob(16),randomblob(64))`)
  let time=Date.now(),revision=0
  const now=()=>time
  const check=(ok,message,status=400)=>{if(!ok)throw Object.assign(new Error(message),{status})}
  const ctx={check,demo:true,guard:authGuard(check,now),
    roles:{effective:()=>({base:'user',staff:false,disabled:false,revision})},
    get:(sql,...args)=>db.prepare(sql).get(...args),run:(sql,...args)=>db.prepare(sql).run(...args)}
  const service=temporaryPasswords(ctx,now)
  const row=()=>ctx.get('SELECT * FROM main.accounts')
  function issue(){
    db.exec('BEGIN IMMEDIATE')
    const activate=service.prepare('member')
    db.exec('COMMIT')
    return activate().password
  }
  const stale=row()
  const password=issue()
  db.exec('BEGIN IMMEDIATE')
  service.prepare('member')
  db.exec('ROLLBACK')
  for(let i=0;i<6;i++)assert.equal(service.exchange(stale,password),null)
  async function interrupt(change){
    const {grant}=service.exchange(row(),password)
    const barrier=Promise.withResolvers()
    let started=false
    const pending=service.reset({grant,password:randomUUID()},'fixture',async(id,next,confirm)=>{
      started=true
      await barrier.promise
      confirm()
      assert.fail('旧验证不应写入新密码')
    })
    assert.ok(started)
    change()
    barrier.resolve()
    await assert.rejects(pending,{status:410})
  }
  await interrupt(issue)
  await interrupt(()=>{time+=5*minute})
  issue()
  await interrupt(()=>{revision++})
  issue()
  const other=temporaryPasswords(ctx,now)
  assert.equal(other.exchange(row(),password),null)
  const {grant}=service.exchange(row(),password)
  service.stop()
  for(const life of [service,other]){
    await assert.rejects(life.reset({grant,password:randomUUID()},'fixture',assert.fail),{status:410})
  }
})
