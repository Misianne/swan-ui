import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { promisify } from 'node:util'
import { termsVersion } from './community-store.mjs'
import { mailService } from './member-mail.mjs'
import { offlineRecovery } from './account-recovery.mjs'
import { temporaryPasswords } from './temporary-password.mjs'
import { webpUrl } from './profile-media.mjs'
const hash=promisify(scrypt)
const options={N:65536,r:8,p:2,maxmem:128*1024*1024}
const graceDefault=24*60*60*1000
const closingPrefix='__closing__:'
const digest=value=>createHash('sha256').update(value).digest()
const normalize=value=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase():''

// Password hashing is deliberately CPU and memory intensive. Bound both active
// work and the waiting line so bursts of recovery or credential checks cannot
// consume every worker or grow without limit.
export function boundedWork(work,{concurrency=4,waiting=32}={}){
  let active=0
  const queue=[]
  return (...args)=>new Promise((resolve,reject)=>{
    const run=()=>{
      active++
      Promise.resolve().then(()=>work(...args)).then(resolve,reject).finally(()=>{
        active--
        queue.shift()?.()
      })
    }
    if(active<concurrency)run()
    else if(queue.length<waiting)queue.push(run)
    else reject(Object.assign(new Error('请求较多，请稍后再试。'),{status:503,expose:true}))
  })
}
const scryptWork=boundedWork(hash,{concurrency:Math.max(1,Math.min(4,Math.floor(availableParallelism()/2))),waiting:32})

export function memberLife(ctx,{now=Date.now,graceMs=graceDefault}={}) {
  const {db,get,rows,run,tx,check,text,role,active,ops,change,put,config,notify,demo,rankings,audit}=ctx
  const mail=mailService(ctx)
  const recovery=offlineRecovery(ctx)
  const temporary=temporaryPasswords(ctx,now)
  db.exec(`CREATE TABLE IF NOT EXISTS ops.deletion_requests (
    owner TEXT PRIMARY KEY,
    deletion TEXT NOT NULL,
    requested INTEGER NOT NULL,
    due INTEGER NOT NULL,
    token_hash BLOB NOT NULL,
    login TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    person_existed INTEGER NOT NULL,
    previous_disabled INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS ops.deletion_due ON deletion_requests(due);
  CREATE UNIQUE INDEX IF NOT EXISTS ops.deletion_token ON deletion_requests(token_hash);
  CREATE TABLE IF NOT EXISTS ops.deletion_secrets (
    owner TEXT PRIMARY KEY,
    password_hash BLOB NOT NULL
  ) STRICT;`)
  // Hashing a new password is asynchronous. An account may be disabled and
  // re-enabled, disconnected or reassigned while that work is in flight.
  const resetting=new Map()
  let sweeping=false,closed=false,timer=null
  const exists=name=>!!get("SELECT 1 FROM ops.sqlite_master WHERE type='table' AND name=?",name)
  function invalidate(owner){
    resetting.delete(owner)
    mail.invalidate(owner)
    recovery.cancel(owner)
    temporary.cancel(owner)
  }
  async function sendReset(id,admin) {
    sweep()
    const address=mail.emailOf(id)?.address
    check(address&&active(id)&&ops.role(id)!=='owner','账号无法接收重置邮件。',409)
    await mail.issue('reset',address,'','staff:'+admin,true)
  }
  function closureState(id) {
    const orders=get(`SELECT count(*) n FROM ops.orders
      WHERE (buyer=? AND state IN ('pending','refunding')) OR (seller=? AND state='refunding')`,id,id).n
    const payouts=get("SELECT count(*) n FROM ops.settlements WHERE seller=? AND state NOT IN ('done','rejected')",id).n
    let reviews=get("SELECT count(*) n FROM ops.works WHERE owner=? AND status='pending'",id).n
    if(exists('badges'))reviews+=get("SELECT count(*) n FROM ops.badges WHERE owner=? AND status='pending'",id).n
    if(exists('challenge_entries'))reviews+=get("SELECT count(*) n FROM ops.challenge_entries WHERE owner=? AND state='pending'",id).n
    if(exists('public_collections'))reviews+=get("SELECT count(*) n FROM ops.public_collections WHERE owner=? AND state='pending'",id).n
    const cases=get("SELECT count(*) n FROM ops.cases WHERE closed IS NULL AND (owner=? OR reviewer=? OR work IN (SELECT id FROM ops.works WHERE owner=?))",id,id,id).n
    const reports=get("SELECT count(*) n FROM ops.reports WHERE closed IS NULL AND (reporter=? OR work IN (SELECT id FROM ops.works WHERE owner=?))",id,id).n
    let earned=0,refundHold=0
    if(exists('market_orders_extra')){
      for(const row of rows(`SELECT o.state,o.cut,COALESCE(e.refundCut,0) refundCut,COALESCE(e.requestedCut,0) requestedCut
        FROM ops.orders o LEFT JOIN ops.market_orders_extra e ON e.orderId=o.id
        WHERE o.seller=? AND o.state IN ('paid','refunding')`,id)){
        earned+=row.cut-row.refundCut
        if(row.state==='refunding')refundHold+=row.requestedCut
      }
    }else{
      earned=get("SELECT COALESCE(sum(cut),0) n FROM ops.orders WHERE seller=? AND state='paid'",id).n
      refundHold=get("SELECT COALESCE(sum(cut),0) n FROM ops.orders WHERE seller=? AND state='refunding'",id).n
    }
    const settled=get("SELECT COALESCE(sum(amount),0) n FROM ops.settlements WHERE seller=? AND state='done'",id).n
    const held=get("SELECT COALESCE(sum(amount),0) n FROM ops.settlements WHERE seller=? AND state NOT IN ('done','rejected')",id).n
    const balance=earned-settled-held-refundHold
    return {orders,payouts,reviews,cases,reports,balance,earnings:Math.max(0,balance),debt:Math.max(0,-balance)}
  }
  const blocked=state=>!!(state.orders||state.payouts||state.reviews||state.cases||state.reports||state.balance)
  function blockedMessage(state) {
    const reasons=[]
    if(state.orders)reasons.push('有未完成或退款审核中的订单')
    if(state.payouts)reasons.push('有待复核的结算申请')
    if(state.balance>0)reasons.push('尚有可结算收益，请先完成结算')
    if(state.balance<0)reasons.push('存在待核对的负余额，请联系运营处理')
    if(state.reviews)reasons.push('有作品正在审核，请先撤回或等待结果')
    if(state.cases)reasons.push('有未结束的版权、申诉或个人数据请求')
    if(state.reports)reasons.push('有未结束的举报或来源核查')
    return '暂时不能预约注销。'+reasons.join('，')+'。'
  }
  function closureInfo(id) {
    const state=closureState(id),owner=ops.role(id)==='owner'
    return {graceHours:graceMs/3600000,owner,blockers:state,canClose:!owner&&!blocked(state)}
  }
  function timeline(record) {
    if(!exists('case_events'))return []
    return rows('SELECT state,actor,note,time FROM ops.case_events WHERE caseId=? ORDER BY id',record.id)
  }
  const policy=()=>{
    sweep()
    return {...config('policy',{operator:'',contact:'',requireVerified:false}),version:termsVersion,
      email:mail.available(),demo}
  }
  const account=id=>get('SELECT * FROM main.accounts WHERE id=?',id)
  async function prove(actor,password,member){
    const prior=account(actor.id)
    check(!!prior&&typeof password==='string'&&password.length<=256,'请输入当前密码。')
    const clearAttempts=ctx.guard.proof(actor.id)
    const digest=await scryptWork(password,prior.salt,64,options)
    member()
    check(timingSafeEqual(prior.password_hash,digest)&&same(actor.id,prior),'当前密码不正确。',403)
    clearAttempts()
    return prior
  }
  function same(id,prior){
    const current=account(id)
    return current&&active(id)&&timingSafeEqual(prior.password_hash,current.password_hash)
  }
  async function replace(prior,password,current,reason){
    check(typeof password==='string'&&password.trim()&&[...password].length>=8&&[...password].length<=128,'新密码需要 8 至 128 个字符。')
    const salt=randomBytes(16),digest=await scryptWork(password,salt,64,options)
    return tx(()=>{
      current?.()
      check(same(prior.id,prior),'账号状态已变化，请重新验证。',409)
      run('UPDATE main.accounts SET salt=?,password_hash=? WHERE id=?',salt,digest,prior.id)
      run('DELETE FROM main.sessions WHERE account=?',prior.id)
      invalidate(prior.id)
      recovery.revoke(prior.id)
      audit({id:prior.id,name:prior.name},reason||'修改账号密码','账号安全','已撤销全部现有登录')
      notify(prior.id,'account','密码已更新','所有设备需要重新登录。','#security')
      return {ok:true,signedOut:true}
    })
  }
  function eraseRows(request) {
    const id=request.owner,actor={id,name:request.name,login:request.login}
    const deidentified='closed-'+randomBytes(12).toString('hex')
    const works='SELECT id FROM ops.works WHERE owner=?'
    const ownedComments='SELECT id FROM ops.work_comments WHERE owner=? OR work IN ('+works+')'
    // Social and curation records can contain private drafts or references to
    // the retiring creator's content. Remove those before the works row itself.
    if(exists('comment_reports'))run('DELETE FROM ops.comment_reports WHERE reporter=? OR comment IN ('+ownedComments+')',id,id,id)
    if(exists('work_comments')){
      run('DELETE FROM ops.work_comments WHERE parent IN ('+ownedComments+')',id,id)
      run('DELETE FROM ops.work_comments WHERE owner=? OR work IN ('+works+')',id,id)
      run("UPDATE ops.work_comments SET reviewer='' WHERE reviewer=?",id)
    }
    if(exists('work_likes'))run('DELETE FROM ops.work_likes WHERE owner=? OR work IN ('+works+')',id,id)
    if(exists('collection_items')){
      run('DELETE FROM ops.collection_items WHERE work IN ('+works+')',id)
      if(exists('public_collections'))run('DELETE FROM ops.collection_items WHERE collection IN (SELECT id FROM ops.public_collections WHERE owner=?)',id)
    }
    if(exists('challenge_entries')){
      run('DELETE FROM ops.challenge_entries WHERE owner=? OR work IN ('+works+')',id,id)
      if(exists('challenges'))run('DELETE FROM ops.challenge_entries WHERE challenge IN (SELECT id FROM ops.challenges WHERE owner=?)',id)
      run("UPDATE ops.challenge_entries SET reviewer='',reason='' WHERE reviewer=?",id)
    }
    if(exists('public_collections')){
      run('DELETE FROM ops.public_collections WHERE owner=?',id)
      run("UPDATE ops.public_collections SET reviewer='' WHERE reviewer=?",id)
    }
    if(exists('challenges'))run('DELETE FROM ops.challenges WHERE owner=?',id)
    if(exists('social_rate'))run('DELETE FROM ops.social_rate WHERE owner=?',id)
    if(exists('social_notices'))run('DELETE FROM ops.social_notices WHERE target=? OR actor=?',id,id)
    if(exists('profile_growth'))run('DELETE FROM ops.profile_growth WHERE owner=?',id)
    if(exists('album_meta'))run('DELETE FROM ops.album_meta WHERE owner=?',id)
    // Remove both published editions and all private/public owner content.
    run('DELETE FROM ops.editions WHERE id IN ('+works+')',id)
    run('DELETE FROM ops.hidden WHERE id IN ('+works+')',id)
    run('DELETE FROM ops.spotlight WHERE work IN ('+works+')',id)
    run('DELETE FROM ops.reports WHERE reporter=? OR work IN ('+works+')',id,id)
    run("UPDATE ops.candidates SET state='new',work='',reviewed=NULL WHERE work IN ("+works+')',id)
    run('DELETE FROM ops.follows WHERE follower=? OR target=?',id,id)
    run('DELETE FROM ops.feedback_notes WHERE thread IN (SELECT id FROM ops.feedback WHERE owner=?)',id)
    run('DELETE FROM ops.feedback WHERE owner=?',id)
    run("UPDATE ops.feedback SET assigned=NULL,status=CASE WHEN status='active' THEN 'open' ELSE status END,revision=revision+1 WHERE assigned=?",id)
    run('DELETE FROM ops.validations WHERE reviewer=?',id)
    if(exists('case_events'))run('DELETE FROM ops.case_events WHERE caseId IN (SELECT id FROM ops.cases WHERE owner=?)',id)
    for (const table of ['inbox','albums','profiles','works','emails','cases','badges','consents'])run('DELETE FROM ops.'+table+' WHERE owner=?',id)
    if(exists('project_boards')){
      run('DELETE FROM ops.project_board_sections WHERE board IN (SELECT id FROM ops.project_boards WHERE owner=?)',id)
      run('DELETE FROM ops.project_board_items WHERE board IN (SELECT id FROM ops.project_boards WHERE owner=?)',id)
      run('DELETE FROM ops.project_boards WHERE owner=?',id)
    }
    // Orders, refunds, ledger events and settlements are retained without the
    // account identifier so accounting and dispute obligations remain auditable.
    run('UPDATE ops.orders SET note=\'\',refused=\'\' WHERE buyer=? OR seller=?',id,id)
    if(exists('market_orders_extra'))run("UPDATE ops.market_orders_extra SET reason='' WHERE orderId IN (SELECT id FROM ops.orders WHERE buyer=? OR seller=?)",id,id)
    run('UPDATE ops.orders SET buyer=? WHERE buyer=?',deidentified,id)
    run('UPDATE ops.orders SET seller=? WHERE seller=?',deidentified,id)
    run('UPDATE ops.settlements SET seller=?,note=\'\' WHERE seller=?',deidentified,id)
    if(exists('market_redemptions'))run('UPDATE ops.market_redemptions SET buyer=? WHERE buyer=?',deidentified,id)
    if(exists('market_ledger'))run("UPDATE ops.market_ledger SET actor=CASE WHEN actor=? THEN ? ELSE actor END,owner=CASE WHEN owner=? THEN ? ELSE owner END,note='' WHERE actor=? OR owner=?",id,deidentified,id,deidentified,id,id)
    if(exists('market_idempotency'))run('DELETE FROM ops.market_idempotency WHERE owner=?',id)
    if(exists('staff_access')){
      run('DELETE FROM ops.staff_access WHERE account=?',id)
      run("UPDATE ops.staff_access SET assigned_by='closed' WHERE assigned_by=?",id)
    }
    if(exists('quality_cases')){
      run('UPDATE ops.quality_cases SET assignee=NULL WHERE assignee=?',id)
      run('UPDATE ops.quality_cases SET resolved_by=NULL WHERE resolved_by=?',id)
    }
    if(exists('quality_notes'))run("UPDATE ops.quality_notes SET actor='closed',actor_name='已注销' WHERE actor=?",id)
    if(exists('quality_runs'))run("UPDATE ops.quality_runs SET actor='closed',actor_name='已注销' WHERE actor=?",id)
    run("UPDATE ops.audit SET actorId='closed',actor='已注销' WHERE actorId=?",id)
    run("UPDATE ops.audit SET target='已注销' WHERE target=? OR target=?",actor.name,actor.id)
    run('UPDATE ops.cases SET reviewer=NULL WHERE reviewer=?',id)
    run('UPDATE ops.badges SET reviewer=NULL WHERE reviewer=?',id)
    run("UPDATE ops.spotlight SET editor='closed' WHERE editor=?",id)
    run('DELETE FROM ops.people WHERE id=?',id)
    recovery.revoke(id)
    run('DELETE FROM main.sessions WHERE account=?',id)
    run('DELETE FROM ops.deletion_secrets WHERE owner=?',id)
    run('DELETE FROM main.accounts WHERE id=?',id)
    run('DELETE FROM ops.deletion_requests WHERE owner=?',id)
    change()
    rankings.clear()
    invalidate(id)
  }
  function finalize(request) {
    let cleared=false,deferred=false
    tx(()=>{
      const current=get('SELECT * FROM ops.deletion_requests WHERE owner=? AND deletion=?',request.owner,request.deletion)
      if(!current||current.due>now())return
      const state=closureState(current.owner)
      if(blocked(state)){
        run('UPDATE ops.deletion_requests SET due=? WHERE owner=?',now()+graceMs,current.owner)
        audit({id:'system',name:'系统'},'暂缓永久注销',current.owner,'仍有未结订单、收益或待审作品')
        deferred=true
        return
      }
      eraseRows(current)
      cleared=true
    })
    if(cleared||deferred)scheduleSweep()
    return cleared
  }
  function sweep() {
    if(closed||sweeping)return 0
    sweeping=true
    let cleared=0
    try {
      for(const request of rows('SELECT * FROM ops.deletion_requests WHERE due<=?',now()))if(finalize(request))cleared++
    } finally { sweeping=false }
    scheduleSweep()
    return cleared
  }
  function stop() {
    closed=true
    temporary.stop()
    if(timer){
      clearTimeout(timer)
      timer=null
    }
  }
  function scheduleSweep() {
    if(timer){
      clearTimeout(timer)
      timer=null
    }
    if(closed)return
    let due
    try { due=get('SELECT min(due) due FROM ops.deletion_requests')?.due } catch { return }
    if(!due)return
    const delay=Math.max(0,Math.min(due-now(),2147480000))
    timer=setTimeout(()=>{
      timer=null
      if(closed)return
      try{sweep()}catch{/* Database or worker closed. */}
    },delay)
    timer.unref?.()
  }
  async function reset(input,peer){
    check(input&&typeof input==='object'&&!Array.isArray(input),'请填写完整信息。')
    if(input.action==='cancelClose'||input.action==='cancelCloseCode')return restore(input,peer)
    sweep()
    if(input.action==='temporary'){
      check(Object.keys(input).every(k=>['action','grant','password'].includes(k)),'不支持该参数。')
      return temporary.reset(input,peer,(id,password,confirm)=>
        replace(account(id),password,confirm,'通过临时验证重设密码'))
    }
    if(input.action==='recover'){
      const proof=recovery.verify(input,peer)
      return replace(account(proof.id),input.password,proof.confirm,'通过离线恢复码重设密码')
    }
    const address=mail.addressOf(input.address)
    if(input.action==='request')return mail.issue('reset',address,'',peer)
    check(input.action==='reset','未知操作。')
    const owner=mail.verify('reset',address,input.code)
    check(owner&&owner===mail.ownerOf(address)&&active(owner),'验证已失效，请重新获取。')
    const attempt=Symbol()
    resetting.set(owner,attempt)
    try {
      return await replace(account(owner),input.password,()=>{
        check(resetting.get(owner)===attempt&&owner===mail.ownerOf(address),'账号状态已变化，请重新验证。',409)
      },'通过邮箱重设密码')
    }finally{
      if(resetting.get(owner)===attempt)resetting.delete(owner)
    }
  }
  async function cancelCloseCode(input,peer) {
    const address=mail.addressOf(input.address),name=normalize(input.name)
    const request=name&&get('SELECT * FROM ops.deletion_requests WHERE login=?',name)
    const linked=request&&mail.emailOf(request.owner)?.address
    const matched=Boolean(request&&request.due>now()&&linked===address)
    // Unknown pairs go through the same availability and rate-limit checks and
    // receive the same public response so this endpoint cannot enumerate pending deletions.
    const result=await mail.issue('cancel',address,matched?request.owner:'',peer,false)
    if(matched)audit({id:request.owner,name:request.name},'请求发送撤销注销验证码','账号安全','已进入发信队列，10 分钟有效，仅限一次')
    return result
  }
  function restore(input,peer) {
    if(input.action==='cancelCloseCode')return cancelCloseCode(input,peer)
    const clear=ctx.guard.proof('cancel-close:'+peer)
    let request
    if(typeof input.token==='string'&&input.token.length>=32&&input.token.length<=128){
      request=get('SELECT * FROM ops.deletion_requests WHERE token_hash=?',digest(input.token))
    }else{
      const name=normalize(input.name),address=mail.addressOf(input.address)
      const candidate=name&&get('SELECT * FROM ops.deletion_requests WHERE login=?',name)
      const linked=candidate&&mail.emailOf(candidate.owner)?.address
      check(candidate&&candidate.due>now()&&linked===address,'撤销信息不匹配或已过期。',400)
      check(mail.verify('cancel',address,input.code,candidate.owner)===candidate.owner,'验证码错误或已过期，请重新获取。',400)
      request=candidate
    }
    check(request&&request.due>now(),'撤销凭证无效或冷静期已结束。',400)
    const owner=request.owner,prior=account(owner)
    const secret=get('SELECT password_hash FROM ops.deletion_secrets WHERE owner=?',owner)
    check(prior&&(prior.login===request.login||prior.login===closingPrefix+owner),'账号状态已变化，请刷新后重试。',409)
    tx(()=>{
      const current=get('SELECT * FROM ops.deletion_requests WHERE owner=?',owner)
      check(current&&Buffer.from(current.token_hash).equals(Buffer.from(request.token_hash))&&current.due>now(),'撤销凭证无效或冷静期已结束。',400)
      run('UPDATE main.accounts SET login=?,password_hash=COALESCE(?,password_hash) WHERE id=?',current.login,secret?.password_hash||null,owner)
      if(current.person_existed)run('UPDATE ops.people SET role=?,disabled=? WHERE id=?',current.role,current.previous_disabled,owner)
      else run('DELETE FROM ops.people WHERE id=?',owner)
      run('DELETE FROM ops.deletion_secrets WHERE owner=?',owner)
      run('DELETE FROM ops.deletion_requests WHERE owner=?',owner)
      audit({id:owner,name:current.name},'取消注销账号',current.name,'冷静期内恢复')
      notify(owner,'account','注销已撤销','账号已恢复，请重新登录。','#security')
      change()
    })
    clear()
    rankings.clear()
    invalidate(owner)
    scheduleSweep()
    return {ok:true,restored:true,name:request.name}
  }
  function info(owner){
    const mailInfo=mail.emailOf(owner)
    return {address:mailInfo?.address||'',verified:mailInfo?.verified||null,policy:policy(),
      consent:get('SELECT version,agreed FROM ops.consents WHERE owner=?',owner)||null,
      sessions:get('SELECT count(*) n FROM main.sessions WHERE account=? AND expires>?',owner,Date.now()).n}
  }
  function consent(owner){
    run('INSERT OR REPLACE INTO ops.consents VALUES(?,?,?)',owner,termsVersion,Date.now())
  }
  function dataExport(owner){
    const user=account(owner)
    const {name,state}=user
    const projectBoards=exists('project_boards')?rows('SELECT id,title,description,visibility,theme,cover_ref,created,updated FROM ops.project_boards WHERE owner=? ORDER BY created,id',owner).map(board=>({
      id:board.id,title:board.title,description:board.description,visibility:board.visibility,theme:board.theme,
      coverRef:board.cover_ref,created:board.created,updated:board.updated,
      sections:rows('SELECT id,title,note,position FROM ops.project_board_sections WHERE board=? ORDER BY position,created,id',board.id),
      items:rows('SELECT item,section_id,note,position,added,updated FROM ops.project_board_items WHERE board=? ORDER BY position,added,item',board.id).map(item=>({
        resource:item.item,sectionId:item.section_id,note:item.note,position:item.position,added:item.added,updated:item.updated
      })),
    })):[]
    const profile=get('SELECT nickname,bio,url,theme,avatar FROM ops.profiles WHERE owner=?',owner)
    const growth=exists('profile_growth')?get('SELECT cover,layout,pinned,skills,links,visibility,updated FROM ops.profile_growth WHERE owner=?',owner):null
    const publicCollections=exists('public_collections')?rows('SELECT id,title,description,kind,visibility,state,created,updated,published,reason FROM ops.public_collections WHERE owner=? ORDER BY created,id',owner).map(row=>({
      ...row,items:exists('collection_items')?rows('SELECT work,note,position,added FROM ops.collection_items WHERE collection=? ORDER BY position,added,work',row.id):[]
    })):[]
    return {name,exported:new Date().toISOString(),...info(owner),...JSON.parse(state),
      profile:profile?{...profile,avatar:webpUrl(profile.avatar)}:null,
      profileGrowth:growth?{...growth,pinned:JSON.parse(growth.pinned),skills:JSON.parse(growth.skills),links:JSON.parse(growth.links)}:null,
      albums:rows(`SELECT a.id,a.title,a.blurb,a.items,a.updated,${exists('album_meta')?"COALESCE(m.visibility,'public')":"'public'"} AS visibility
        FROM ops.albums a ${exists('album_meta')?'LEFT JOIN ops.album_meta m ON m.album=a.id':''} WHERE a.owner=? ORDER BY a.updated DESC,a.id`,owner)
        .map(a=>({...a,items:JSON.parse(a.items)})),
      projectBoards,
      publicCollections,
      comments:exists('work_comments')?rows('SELECT id,work,parent,body,created,updated,edited,state,reason FROM ops.work_comments WHERE owner=? ORDER BY created,id',owner):[],
      likes:exists('work_likes')?rows('SELECT work,created FROM ops.work_likes WHERE owner=? ORDER BY created,work',owner):[],
      commentReports:exists('comment_reports')?rows('SELECT id,comment,reason,note,sent,closed,resolution FROM ops.comment_reports WHERE reporter=? ORDER BY sent,id',owner):[],
      challenges:exists('challenges')?rows('SELECT id,title,brief,rules,theme,state,starts,ends,featured,created,updated,published FROM ops.challenges WHERE owner=? ORDER BY created,id',owner):[],
      challengeEntries:exists('challenge_entries')?rows('SELECT id,challenge,work,note,state,created,reviewed,reason,featured FROM ops.challenge_entries WHERE owner=? ORDER BY created,id',owner):[],
      following:rows('SELECT target,since FROM ops.follows WHERE follower=?',owner).map(i=>({creator:ctx.identity(i.target),since:i.since})),
      followers:rows('SELECT follower,since FROM ops.follows WHERE target=?',owner).map(i=>({creator:ctx.identity(i.follower),since:i.since})),
      works:rows('SELECT id,summary,code,status,updated,reason FROM ops.works WHERE owner=?',owner).map(w=>({...w,summary:JSON.parse(w.summary)})),
      messages:rows('SELECT kind,label,text,sent,opened FROM ops.inbox WHERE owner=?',owner),
      badge:get('SELECT status,proof,note,reason,updated FROM ops.badges WHERE owner=?',owner)||null,
      tickets:rows('SELECT id,kind,subject,evidence,detail,sent,resolution,outcome,closed FROM ops.cases WHERE owner=?',owner).map(row=>({
        ...row,timeline:timeline(row)
      })),
      feedback:rows('SELECT id,kind,title,resource,url,status,created,updated FROM ops.feedback WHERE owner=?',owner).map(row=>({
        ...row,notes:rows('SELECT staff,message,sent FROM ops.feedback_notes WHERE thread=? ORDER BY id',row.id)
      })),
      orders:rows('SELECT id,sku,title,price,state,created,paid,ends,returned FROM ops.orders WHERE buyer=?',owner),
      sales:rows('SELECT id,sku,title,price,cut,state,paid,returned FROM ops.orders WHERE seller=?',owner),
      settlements:rows('SELECT id,amount,sent,decided,state FROM ops.settlements WHERE seller=?',owner)}
  }
  async function handle(actor,input,member,peer){
    sweep()
    if(!input)return {...info(actor.id),closure:closureInfo(actor.id),recovery:recovery.status(actor.id),
      ...demo&&{demoResetCode:mail.simulatedDelivery(actor.id)}}
    const {action}=input
    if(action==='consent'){consent(actor.id);return info(actor.id)}
    const prior=await prove(actor,input.password,member)
    const owner=actor.id
    if(action==='recoveryKey')return tx(()=>{
      const issued=recovery.issue(owner)
      audit(actor,'生成离线恢复码','账号安全','仅保存摘要，有效期 180 天')
      return issued
    })
    if(action==='revokeKey')return tx(()=>{
      recovery.revoke(owner)
      audit(actor,'撤销离线恢复码','账号安全')
      return {ok:true}
    })
    if(action==='bindCode'){
      const result=await mail.issue('bind',input.address,owner,peer)
      audit(actor,'发送邮箱验证码','账号安全','10 分钟有效，仅限一次')
      return result
    }
    if(action==='bind') {
      const address=mail.addressOf(input.address)
      mail.verify('bind',address,input.code,owner)
      const taken=mail.ownerOf(address)
      check(!taken||taken===owner,'该邮箱无法绑定。',409)
      run('INSERT OR REPLACE INTO ops.emails(owner,address,verified) VALUES(?,?,?)',owner,address,Date.now())
      invalidate(owner)
      recovery.revoke(owner)
      audit(actor,'验证绑定邮箱','账号安全','仅保存地址和验证时间')
      notify(owner,'account','邮箱验证成功','此邮箱可用于密码找回。','#security')
      return info(owner)
    }
    if(action==='password'){
      check(input.next!==input.password,'新密码不能与当前密码相同。')
      return replace(prior,input.next,member,'修改账号密码')
    }
    if(action==='export')return dataExport(owner)
    const address=mail.emailOf(owner)?.address
    if(action==='closeCode'&&address){
      const state=closureState(owner)
      check(ops.role(owner)!=='owner','站长需先完成站点管理权交接。',409)
      check(!blocked(state),blockedMessage(state),409)
      const result=await mail.issue('close',address,owner,peer)
      audit(actor,'发送注销验证码','账号安全','24 小时冷静期，期间可撤销')
      return result
    }
    if(action==='close') {
      check(ops.role(owner)!=='owner','站长需先完成站点管理权交接。',409)
      check(input.confirm===actor.name&&input.understood===true,'请核对用户名并确认注销后果。')
      check(!blocked(closureState(owner)),blockedMessage(closureState(owner)),409)
      if(address)mail.verify('close',address,input.code,owner)
      const token=randomBytes(32).toString('base64url'),current=account(owner)
      const person=get('SELECT role,disabled FROM ops.people WHERE id=?',owner)
      const stamp=now(),due=stamp+graceMs,deletion=randomBytes(16).toString('hex')
      tx(()=>{
        check(current&&account(owner)?.login===current.login,'账号状态已变化，请重新验证。',409)
        check(same(owner,prior),'账号状态已变化，请重新验证。',409)
        const state=closureState(owner)
        check(!blocked(state),blockedMessage(state),409)
        check(!get('SELECT 1 FROM ops.deletion_requests WHERE owner=? OR login=?',owner,current.login),'该账号已有注销申请。',409)
        run('INSERT INTO ops.deletion_requests VALUES(?,?,?,?,?,?,?,?,?,?)',owner,deletion,stamp,due,digest(token),current.login,current.name,
          person?.role||'user',person?1:0,person?.disabled||0)
        run('INSERT INTO ops.deletion_secrets(owner,password_hash) VALUES(?,?)',owner,current.password_hash)
        // A random digest blocks credential reuse during deletion while keeping
        // the username reserved so another account cannot take it before a
        // possible restoration. The original hash is restored with the token.
        run('UPDATE main.accounts SET password_hash=? WHERE id=?',randomBytes(64),owner)
        run('DELETE FROM main.sessions WHERE account=?',owner)
        run('INSERT INTO ops.people(id,role,disabled) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET disabled=1',owner,person?.role||'user')
        recovery.revoke(owner)
        audit(actor,'预约注销账号',current.name,`${graceMs/3600000} 小时冷静期，届时匿名化并删除账号`)
        change()
      })
      invalidate(owner)
      rankings.clear()
      scheduleSweep()
      return {ok:true,signedOut:true,pending:{dueAt:due,graceHours:graceMs/3600000,cancelToken:token}}
    }
    check(false,'未知的账号操作。')
  }
  async function configure(actor,input,member) {
    sweep()
    role(actor,true)
    if(input){
      if(input.action==='policy'){
        const operator=text(input.operator,96),contact=input.contact?mail.addressOf(input.contact):''
        check(!input.requireVerified||mail.available(),'请先启用验证邮件。')
        put('policy',{operator,contact,requireVerified:!!input.requireVerified})
        audit(actor,'更新隐私与版权联系信息','网站配置')
        change()
      }else {
        if(!demo){await prove(actor,input.currentPassword,member);role(actor,true)}
        if(input.action==='test'){
          const email=mail.emailOf(actor.id)
          check(email,'请先绑定站长邮箱，或从工作台发送绑定验证码以验证投递。')
          return mail.issue('bind',email.address,actor.id,'test')
        }
        check(input.action==='smtp','未知设置。')
        check(input.enabled||!policy().requireVerified,'请先关闭投稿邮箱验证要求。')
        mail.configure(actor,input)
      }
    }
    return {mail:mail.settings(),policy:policy()}
  }
  scheduleSweep()
  return {info,consent,handle,reset,policy,configure,recovery,temporary,invalidate,sendReset,stop,confirmOwner:prove,allowed(owner){
    check(!policy().requireVerified||mail.emailOf(owner),'投稿前请先到账号设置验证邮箱。',403)
  }}
}
