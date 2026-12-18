import { randomBytes, randomInt, createCipheriv, createDecipheriv, createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { lookup } from 'node:dns/promises'
import { createTransport } from 'nodemailer'

const hosts=/^(?=.{4,200}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
const mailPattern=/^[a-z0-9.!#$%&'*+/=?^_{|}~-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i
const blocked=/^(?:0|10|127|22[4-9]|23\d|24\d|25\d)\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^192\.(?:168|0)\.|^198\.(?:1[89]|51)\.|^203\.0\.113\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./
const salt=randomBytes(32)
const mac=s=>createHmac('sha256',salt).update(s).digest()
const signature=(id,code)=>mac(id+'|'+code)
const emailCopy={
  bind:['确认你的邮箱','正在为你的账号绑定邮箱'],
  reset:['设置新密码','有人申请重设你的账号密码'],
  close:['确认注销','正在申请永久注销账号'],
  cancel:['撤销注销','有人申请撤销此账号的注销流程'],
}
export function mailService(ctx,{resolve=lookup,transport=createTransport}={}) {
  const {get,config,put,check,text,opsFile,demo,active,run,audit}=ctx
  const temporaryKey=randomBytes(32)
  // The secret is never returned by the settings endpoint. A separate key file
  // is created only when the owner first saves SMTP credentials.
  function master(create=false) {
    if(opsFile===':memory:')return temporaryKey
    if(process.env.SWAN_MAIL_KEY){
      const value=Buffer.from(process.env.SWAN_MAIL_KEY,'base64')
      check(value.length===32,'SWAN_MAIL_KEY 需要 32 字节的 Base64 密钥。',503)
      return value
    }
    const file=join(dirname(opsFile),'smtp.key')
    if(create)try {writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600})}
    catch(error){if(error.code!=='EEXIST')throw error}
    const value=readFileSync(file)
    check(value.length===32,'邮件密钥无效。',503)
    return value
  }
  const aad=({host,login,port})=>'smtp-v2\n'+host+'\n'+login+'\n'+String(port)
  function encrypt(value,context) {
    const iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',master(true),iv)
    cipher.setAAD(Buffer.from(aad(context),'utf8'))
    return 'v2.'+Buffer.concat([iv,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64')
  }
  function decrypt(value,context) {
    const current=value.startsWith('v2.')
    const bytes=Buffer.from(current?value.slice(3):value,'base64')
    const cipher=createDecipheriv('aes-256-gcm',master(),bytes.subarray(0,12))
    // Earlier local configurations had no associated data. They remain
    // readable only for migration and are rewritten with bound AAD on save.
    if(current)cipher.setAAD(Buffer.from(aad(context),'utf8'))
    cipher.setAuthTag(bytes.subarray(-16))
    return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString()
  }
  const defaults={enabled:false,host:'',port:465,login:'',from:'',password:''}
  const options=()=>config('smtp',defaults)
  function settings(){
    const {password,...data}=options()
    const status=config('mailStatus',{})
    const accepted=Number.isSafeInteger(status.accepted)?status.accepted:null
    const failed=Number.isSafeInteger(status.failed)?status.failed:null
    return {...data,configured:!!password,demo,
      delivery:{accepted,failed,last:accepted==null&&failed==null?null:failed==null?'accepted':accepted==null?'failed':accepted>failed?'accepted':'failed'}}
  }
  const available=()=>demo||!!options().enabled
  const emailOf=owner=>get('SELECT address,verified FROM ops.emails WHERE owner=?',owner)
  const ownerOf=address=>get('SELECT owner FROM ops.emails WHERE address=?',address)?.owner
  const addressOf=value=>{
    const address=text(value,254,true).toLowerCase()
    check(mailPattern.test(address)&&!address.includes('..')&&!address.startsWith('.')&&!address.includes('.@'),'邮箱地址有误。')
    return address
  }
  function configure(actor,data){
    ctx.role(actor,true)
    const saved=options()
    const host=text(data.host,200).toLowerCase(),login=text(data.login,220)
    const from=data.from?addressOf(data.from):''
    check(typeof data.enabled==='boolean'&&[465,587].includes(data.port),'请选择 SMTPS 465 或 STARTTLS 587。')
    check(!host||hosts.test(host)&&!/\.(?:local|localhost|internal|lan)$/i.test(host),'请填写邮件服务器域名。')
    const secret=text(data.password,512)
    // A saved password cannot be redirected to another host or account.
    let password=''
    if(secret)password=encrypt(secret,{host,login,port:data.port})
    else if(host===saved.host&&login===saved.login&&data.port===saved.port&&!data.forget&&saved.password){
      password=encrypt(decrypt(saved.password,saved),{host,login,port:data.port})
    }
    check(!data.enabled||(host&&login&&from&&password),'启用前请填完整发件信息。更换主机或账号后请重新输入授权码。')
    put('smtp',{enabled:data.enabled,host,port:data.port,login,from,password})
    put('mailStatus',{generation:randomBytes(8).toString('hex')})
    audit(actor,'更新邮件配置','SMTP',demo?'仅模拟':data.enabled?'开启':'关闭')
    return settings()
  }
  const pending=new Map(),rate=new Map()
  function permit(key,limit,windowMs,owner=''){
    const time=Date.now(),old=rate.get(key)
    const slot=!old||old.until<=time?{left:limit,until:time+windowMs,owner}:old
    check(slot.left>0,'操作过于频繁，请稍后再试。',429)
    slot.left--
    rate.set(key,slot)
  }
  const ticket=(action,address,owner='')=>mac(action+'|'+address+'|'+owner).toString('hex')
  async function deliver(address,action,code) {
    const {host,login,port,from,password}=options()
    const resolved=await resolve(host,{family:4})
    if(blocked.test(resolved.address))throw Error('Address not allowed')
    const smtp=transport({
      host:resolved.address,port,secure:port===465,requireTLS:true,
      tls:{servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2'},
      auth:{user:login,pass:decrypt(password,{host,login,port})},logger:false,debug:false,
      dnsTimeout:8000,connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,
      disableFileAccess:true,disableUrlAccess:true,
    })
    const [subject,what]=emailCopy[action]
    try {
      const result=await smtp.sendMail({from:{name:'天鹅 UI',address:from},to:{name:'',address},
        subject:'天鹅 UI · '+subject,
        text:what+'。验证码为 '+code+'，10 分钟内有效，仅限本次使用。请勿转发。\n如非本人操作，请忽略本邮件。'})
      if(!result.accepted?.length)throw Error('Not delivered')
    } finally { smtp.close() }
  }
  async function issue(action,value,userId='',peer='',assisted=false) {
    check(available(),'本站暂未启用验证邮件，请联系站长。',503)
    const address=addressOf(value)
    const now=Date.now()
    for(const [k,v] of pending)if(v.until<=now)pending.delete(k)
    for(const [k,v] of rate)if(v.until<=now)rate.delete(k)
    if(pending.size>5000){const oldest=[...pending].sort((a,b)=>a[1].until-b[1].until);for(const [k] of oldest.slice(0,oldest.length-4000))pending.delete(k)}
    if(rate.size>10000){const oldest=[...rate].sort((a,b)=>a[1].until-b[1].until);for(const [k] of oldest.slice(0,oldest.length-8000))rate.delete(k)}
    const ttl=600000,id=ticket(action,address,userId)
    permit('ip:'+mac(peer).toString('hex'),50,ttl)
    permit('address:'+mac(address).toString('hex'),8,3600000)
    const ok={ok:true,expires:600,resend:60}
    // Reopening password recovery must allow entry of an already sent code.
    // Use only the send cooldown, even for unknown addresses or failed delivery.
    const cooldown=rate.get(id)
    if(action==='reset'&&!assisted&&cooldown?.until>now){
      return {...ok,resend:Math.ceil((cooldown.until-now)/1000)}
    }
    const owner=ownerOf(address)
    permit(id,1,60000,owner||userId)
    if(userId)permit('member:'+userId,8,ttl)
    if(action==='bind')check(!owner||owner===userId,'该邮箱无法绑定。',409)
    if(action==='close')check(owner===userId,'请验证当前绑定邮箱。',409)
    // Unknown reset or cancel pairs receive the same public reply.
    if(action==='cancel'&&(!userId||owner!==userId))return ok
    if(action==='reset'&&(!owner||!active(owner)))return ok
    const code=String(randomInt(1000000)).padStart(6,'0')
    const row={signature:signature(id,code),until:now+ttl,left:5,owner:userId||owner,address,ready:demo}
    pending.set(id,row)
    if(demo){
      if(assisted){row.simulatedDelivery=code;return ok}
      return {...ok,demoCode:code}
    }
    const generation=config('mailStatus',{}).generation
    // Never store or report recipients here. A delivery completed after a
    // server switch cannot validate a different configuration.
    const mark=field=>{
      const current=config('mailStatus',{})
      if(generation===current.generation)put('mailStatus',{...current,[field]:Date.now()})
    }
    const send=()=>deliver(address,action,code).then(()=>{row.ready=true;mark('accepted')}).catch(()=>{
      if(pending.get(id)===row)pending.delete(id)
      mark('failed')
      run("INSERT INTO ops.audit(actorId,actor,action,target,detail,time) VALUES('system','系统','邮件投递失败','SMTP','请检查发件配置或服务商状态',?)",Date.now())
      check(false,'验证邮件投递失败，请稍后重试。',503)
    })
    if((action==='reset'||action==='cancel')&&!assisted)void send().catch(()=>{})
    else await send()
    return ok
  }
  function verify(action,address,code,userId='') {
    const id=ticket(action,address,userId),item=pending.get(id)
    const good=item&&item.ready&&item.until>Date.now()&&typeof code==='string'&&/^\d{6}$/.test(code)&&timingSafeEqual(signature(id,code),item.signature)
    if(item&&(--item.left<=0||good||item.until<=Date.now()))pending.delete(id)
    check(good,'验证码错误或已过期，请重新获取。',400)
    return item.owner
  }
  function invalidate(owner){
    for(const [id,row] of pending)if(row.owner===owner){
      pending.delete(id)
      rate.delete(id)
    }
    for(const [id,row] of rate)if(row.owner===owner)rate.delete(id)
  }
  function simulatedDelivery(owner){
    if(!demo)return
    const target=emailOf(owner)
    if(!target)return
    const row=pending.get(ticket('reset',target.address))
    return row?.owner===owner&&row.until>Date.now()?row.simulatedDelivery:undefined
  }
  return {available,settings,configure,issue,verify,invalidate,addressOf,ownerOf,emailOf,simulatedDelivery}
}
