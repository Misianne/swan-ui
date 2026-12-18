import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const minute=60_000
const expired='临时验证已失效，请联系站长重新签发。'

// A reset leaves an unusable random password in the database. Only this
// process can exchange the short-lived password, then the one-use grant.
export function temporaryPasswords(ctx,now=Date.now) {
  const {get,run,check,guard,demo}=ctx
  const secret=randomBytes(32)
  const mac=(kind,value)=>createHmac('sha256',secret).update(kind).update(value).digest()
  const passwordDigest=(salt,value)=>mac('password:'+salt.toString('hex')+':',value)
  const issued=new Map(),grants=new Map()

  function access(id) {
    const record=ctx.roles?.effective(id)
    if(!record||record.base!=='user'||record.disabled||record.staff||
      get('SELECT 1 FROM ops.deletion_requests WHERE owner=?',id))return null
    return record.revision
  }
  function cancel(id) {
    const entry=issued.get(id)
    if(entry?.grant)grants.delete(entry.grant)
    issued.delete(id)
  }
  function valid(entry) {
    if(!entry||issued.get(entry.id)!==entry)return false
    const account=get('SELECT salt FROM main.accounts WHERE id=?',entry.id)
    if(entry.expiresAt<=now()||!account?.salt||!entry.salt.equals(account.salt)||access(entry.id)!==entry.access){
      cancel(entry.id)
      return false
    }
    return true
  }
  // Run inside the owner's transaction. Publish the in-memory credential
  // synchronously after COMMIT so a failed write cannot replace a live one.
  function prepare(id) {
    const version=access(id)
    check(version!==null,'仅可为正常使用中的普通用户重置密码。',403)
    const stamp=now()
    for(const [key,entry] of issued)if(entry.expiresAt<=stamp)cancel(key)
    check(issued.has(id)||issued.size<4096,'临时验证请求较多，请稍后重试。',429)
    const password=demo===true?'123456':randomBytes(24).toString('base64url')
    const salt=randomBytes(16),expiresAt=stamp+15*minute
    const entry={id,salt,access:version,digest:passwordDigest(salt,password),expiresAt,left:5}
    run('UPDATE main.accounts SET salt=?,password_hash=? WHERE id=?',salt,randomBytes(64),id)
    run('DELETE FROM main.sessions WHERE account=?',id)
    return ()=>{
      cancel(id)
      issued.set(id,entry)
      return {password,expiresAt}
    }
  }
  function exchange(prior,password) {
    const entry=issued.get(prior?.id)
    // Ignore a login begun before a reissue, including another demo reset
    // with the same visible value. It must not spend a new attempt either.
    if(!entry||entry.grant||!prior.salt||!entry.salt.equals(prior.salt)||!valid(entry)||typeof password!=='string')return null
    if(!timingSafeEqual(entry.digest,passwordDigest(entry.salt,password))){
      if(--entry.left===0)cancel(entry.id)
      return null
    }
    const grant=randomBytes(32).toString('base64url')
    entry.grant=mac('grant:',grant).toString('hex')
    entry.expiresAt=Math.min(entry.expiresAt,now()+5*minute)
    grants.set(entry.grant,entry)
    return {passwordChangeRequired:true,grant,expiresAt:entry.expiresAt}
  }
  async function reset({grant,password},peer,replace) {
    const clear=guard.proof('temporary-reset:'+peer)
    const key=typeof grant==='string'&&/^[A-Za-z0-9_-]{43}$/.test(grant)&&mac('grant:',grant).toString('hex')
    const entry=grants.get(key)
    check(valid(entry),expired,410)
    check(!entry.changing,'正在更新密码，请稍后重新登录。',409)
    check(typeof password==='string'&&!timingSafeEqual(entry.digest,passwordDigest(entry.salt,password)),'新密码不能与临时密码相同。')
    clear()
    entry.changing=true
    try{
      await replace(entry.id,password,()=>check(valid(entry)&&grants.get(key)===entry,expired,410))
      return {ok:true}
    }finally{entry.changing=false}
  }
  function stop(){issued.clear();grants.clear()}
  return {access,prepare,exchange,reset,cancel,stop}
}
