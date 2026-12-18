import { createHmac, randomBytes } from 'node:crypto'
import { day } from './community-store.mjs'

// The ledger exposes only aggregates to the owner. All currency values are
// integer fen. Public mode never opens the demonstration balance or entitlement.
export function memberAdmin(ctx,life,market) {
  const {db,ops,get,rows,run,tx,check,demo,role,certified,audit,notify}=ctx
  const secret=randomBytes(32)
  const signature=value=>createHmac('sha256',secret).update(JSON.stringify(value)).digest('hex')
  const contact=owner=>get('SELECT address,verified FROM ops.emails WHERE owner=?',owner)
  const sessions=owner=>get('SELECT COUNT(*) n,MAX(expires) latest FROM main.sessions WHERE account=? AND expires>?',owner,Date.now())
  const planFlags=(ends,refund,now)=>!ends?refund?'refunded':'none':ends<=now?'expired':ends-now<=7*day?'soon':'active'
  const current=account=>get(`SELECT a.id,a.name,COALESCE(p.role,'user') role,p.disabled,p.created,p.lastLogin,a.salt,
    COALESCE(json_array_length(a.state,'$.saved'),0) saved FROM main.accounts a LEFT JOIN ops.people p ON p.id=a.id WHERE a.id=?`,account)
  const empty={ends:null,refund:null,refunding:0}
  // The list groups orders and settlements once per query. Avoid serializing
  // full account state or issuing per-person lookups on the table path.
  const joins=demo?`
    LEFT JOIN (
      SELECT buyer,MAX(CASE WHEN kind='plan' AND state IN ('paid','refunding') THEN ends END) ends,
        MAX(CASE WHEN kind='plan' AND state='refunded' THEN returned END) refund,
        MAX(CASE WHEN kind='plan' AND state='refunding' THEN ends END) refunding,
        SUM(CASE WHEN state IN ('paid','refunding') THEN price ELSE 0 END) spent
      FROM ops.orders WHERE paid IS NOT NULL GROUP BY buyer
    ) buyers ON buyers.buyer=a.id
    LEFT JOIN (
      SELECT seller,SUM(CASE WHEN state='paid' THEN cut ELSE 0 END) cleared,
        SUM(CASE WHEN state='refunding' THEN cut ELSE 0 END) hold
      FROM ops.orders WHERE kind='component' AND paid IS NOT NULL GROUP BY seller
    ) sales ON sales.seller=a.id
    LEFT JOIN (
      SELECT seller,SUM(CASE WHEN state='pending' THEN amount ELSE 0 END) pending,
        SUM(CASE WHEN state IN ('pending','done') THEN amount ELSE 0 END) reserved
      FROM ops.settlements GROUP BY seller
    ) outflow ON outflow.seller=a.id`:''
  const money=demo?`buyers.ends,buyers.refund,buyers.refunding,COALESCE(buyers.spent,0) spent,
    COALESCE(sales.cleared,0)-COALESCE(outflow.reserved,0) balance,COALESCE(sales.hold,0) hold,
    COALESCE(outflow.pending,0) pending`:'NULL ends,NULL refund,NULL refunding,NULL spent,NULL balance,NULL hold,NULL pending'
  const ledger=`(SELECT a.id,a.rowid AS serial,a.name,a.login,COALESCE(p.role,'user') role,COALESCE(p.disabled,0) disabled,
    p.created,p.lastLogin,${money}
    FROM main.accounts a LEFT JOIN ops.people p ON p.id=a.id ${joins}) dir`
  function plan(row,now) {
    const ends=row.ends||null
    // A refunded renewal can follow an old expired subscription.
    const stopped=row.refund&&(!ends||ends<=now&&row.refund>ends)
    return {status:planFlags(stopped?null:ends,row.refund,now),ends:stopped?null:ends,
      returned:stopped?row.refund:null,refunding:!!row.refunding&&row.refunding===ends}
  }
  function directory(params,actor,{q,one,order,paginate}) {
    const now=Date.now()
    const state=one('status',['active','disabled'])
    const group=one('role',['owner','editor','user'])
    const sort=one('sort',['name','created','lastLogin','ends','balance','spent'],'created')
    const column={name:'login',created:'created',lastLogin:'lastLogin',ends:'ends',balance:'balance',spent:'spent'}[sort]
    const dir=order(sort==='name'?'asc':'desc')
    const filter=one('plan',['active','soon','expired','none','refunded'])
    const cash=one('wallet',['credit','pending','hold','debt','spent'])
    const terms=[],values=[]
    if(q){terms.push('(instr(dir.login,?) OR instr(dir.id,?))');values.push(q,q)}
    if(state){terms.push('dir.disabled=?');values.push(Number(state==='disabled'))}
    if(group){terms.push('dir.role=?');values.push(group)}
    const where=terms.length?' WHERE '+terms.join(' AND '):''
    // Scope the summary to the current text, account role and access state.
    const count=get(`SELECT COUNT(*) total,COUNT(CASE WHEN ends>? THEN 1 END) pro,
      COUNT(CASE WHEN ends>? AND ends<=? THEN 1 END) soon,
      COUNT(CASE WHEN balance>0 THEN 1 END) credit,
      COUNT(CASE WHEN pending>0 THEN 1 END) pending FROM ${ledger}${where}`,now,now,now+7*day,...values)
    if(filter==='active'){terms.push('ends>?');values.push(now)}
    if(filter==='soon'){terms.push('ends>? AND ends<=?');values.push(now,now+7*day)}
    if(filter==='expired'){terms.push('ends<=? AND (refund IS NULL OR refund<=ends)');values.push(now)}
    if(filter==='refunded'){terms.push('refund IS NOT NULL AND (ends IS NULL OR (ends<=? AND refund>ends))');values.push(now)}
    if(filter==='none')terms.push('ends IS NULL AND refund IS NULL')
    if(cash)terms.push({credit:'balance>0',pending:'pending>0',hold:'hold>0',debt:'balance<0',spent:'spent>0'}[cash])
    const match=terms.length?' WHERE '+terms.join(' AND '):''
    const total=!filter&&!cash?count.total:get('SELECT COUNT(*) n FROM '+ledger+match,...values).n
    const fields='id,name,role,disabled,created,lastLogin,ends,refund,refunding,balance,pending,spent,hold'
    const stmt=db.prepare(`SELECT ${fields},(SELECT COALESCE(json_array_length(state,'$.saved'),0)
      FROM main.accounts WHERE id=dir.id) saved FROM ${ledger}${match}
      ORDER BY dir.${column} ${dir} NULLS LAST,serial DESC LIMIT ? OFFSET ?`)
    const result=paginate(total,offset=>stmt.all(...values,Number(params.get('size')||10),offset))
    result.items=result.items.map(({refunding,refund,ends,disabled,...row})=>({...row,disabled:!!disabled,self:actor.id===row.id,
      membership:plan({refunding,refund,ends},now)}))
    return {...result,now,demo,counts:count}
  }
  function detail(actor,id) {
    role(actor,true)
    const account=typeof id==='string'&&current(id)
    check(account,'未找到该用户。',404)
    const {salt,disabled,...publicInfo}=account
    const now=Date.now()
    const email=contact(id)
    const session=sessions(id)
    const backup=life.recovery.status(id)
    const funds=demo?market.balance(id):null
    const paid=demo?get(`SELECT COALESCE(SUM(CASE WHEN state IN ('paid','refunding') THEN price ELSE 0 END),0) spent,
      COALESCE(SUM(CASE WHEN state='refunded' THEN price ELSE 0 END),0) returned,
      MAX(CASE WHEN kind='plan' AND state IN ('paid','refunding') THEN ends END) ends,
      MAX(CASE WHEN kind='plan' AND state='refunded' THEN returned END) refund,
      MAX(CASE WHEN kind='plan' AND state='refunding' THEN ends END) refunding FROM ops.orders WHERE paid IS NOT NULL AND buyer=?`,id):empty
    const plans=demo?rows(`SELECT duration,paid,ends,returned,state FROM ops.orders WHERE kind='plan' AND paid IS NOT NULL
      AND buyer=? ORDER BY paid DESC LIMIT 3`,id):[]
    const access=life.temporary.access(id)
    const revision=signature([id,publicInfo.role,disabled,salt,email,session,backup,ctx.config('mailStatus').generation,access])
    return {...publicInfo,disabled:!!disabled,self:id===actor.id,now,demo,canIssueTemporary:id!==actor.id&&access!==null,
      membership:plan(paid,now),plans,funds:funds&&{...funds,spent:paid.spent,returned:paid.returned},
      certified:certified(id),verified:email?.verified||null,sessions:session.n,
      recovery:{...backup,delivery:!!email&&life.policy().email},revision}
  }
  async function manage(actor,body,params,member){
    role(actor,true)
    if(!body)return detail(actor,params.get('id'))
    const {id,action,revision}=body
    check(['send','authorize','cancel','signOut','temporary'].includes(action),'请选择可用操作。')
    const proof=action==='authorize'||action==='temporary'
    check(Object.keys(body).every(k=>['id','action','revision'].includes(k)||
      proof&&['confirmed','currentPassword'].includes(k)||action==='temporary'&&k==='reason'),'不支持该参数。')
    const eligible=()=>{
      const current=member()
      role(current,true)
      check(current.id===actor.id,'当前账号已改变，请刷新页面。',409)
      const state=detail(actor,id)
      check(!state.self&&state.role!=='owner'&&!state.disabled,'不能处理本站站长或已停用的账号。',403)
      if(action==='temporary')check(state.canIssueTemporary,'仅可为正常使用中的普通用户重置密码。',403)
      check(revision===state.revision,'账号状态已更新，请重新打开详情。',409)
      return state
    }
    eligible()
    if(proof){
      check(body.confirmed===true,'请先独立核验用户身份。')
      if(action==='temporary')check(['support','compromise'].includes(body.reason),'请选择重置原因。')
      if(demo!==true)await life.confirmOwner(actor,body.currentPassword,member)
    }
    if(action==='temporary'){
      let activate
      const fresh=tx(()=>{
        const state=eligible()
        activate=life.temporary.prepare(id)
        life.recovery.revoke(id)
        audit(actor,'签发临时密码',state.name,body.reason)
        notify(id,'account','站长已重置密码','原有登录和恢复凭据已失效。如非本人申请，请联系站长。','#security')
        return detail(actor,id)
      })
      life.invalidate(id)
      return {...fresh,temporary:activate()}
    }
    if(action==='send') {
      const state=eligible()
      check(state.recovery.delivery,'请检查绑定邮箱和站点的发件设置。',409)
      await life.sendReset(id,actor.id)
      return tx(()=>{
        const same=eligible()
        audit(actor,'发送重置邮件',same.name,demo?'独立演示 · 仅目标用户可见':'投递至已验证邮箱')
        return detail(actor,id)
      })
    }
    return tx(()=>{
      const state=eligible()
      if(action==='signOut'){
        run('DELETE FROM main.sessions WHERE account=?',id)
        life.invalidate(id)
        audit(actor,'退出全部会话',state.name,'所有设备需要重新登录')
        notify(id,'account','登录会话已结束','请重新登录。如有疑问，请联系站长。','#security')
      }else if(action==='authorize'){
        life.recovery.authorize(id)
        audit(actor,'批准恢复码验证',state.name,'已核对身份 · 15 分钟内有效')
        notify(id,'account','恢复码验证已开放','15 分钟内可使用自己保管的恢复码。如非本人申请，请联系站长。','#security')
      }else{
        life.recovery.cancel(id)
        audit(actor,'撤回恢复码验证',state.name,'已关闭本次验证')
      }
      return detail(actor,id)
    })
  }
  return {directory,manage}
}
