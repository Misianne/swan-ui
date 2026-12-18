import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { Crown02Icon, Shield01Icon, Copy01Icon, UserGroupIcon, Clock01Icon, Layers01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogTitle, GlassDialogDescription,
} from '@/components/liquid-glass/glass-dialog'
import { request } from './api'
import './member-account.css'

export const roles = { owner: '站长', editor: '运营', user: '用户' }
export const plans = { active: '有效 Pro', soon: '7 天内到期', expired: '已过期', refunded: '已退款', none: '未开通' }
export const wallets = { credit: '有余额', pending: '待结算', hold: '退款冻结', debt: '待冲回', spent: '有消费' }
export type User = {
  id: string
  name: string
  role: keyof typeof roles
  disabled: boolean
  created: number | null
  lastLogin: number | null
  saved: number
  self: boolean
  membership: { status: keyof typeof plans; ends: number | null; returned: number | null; refunding: boolean }
  balance: number | null
  pending: number | null
  hold: number | null
  spent: number | null
}
export type AccountCounts = {total:number; pro:number; soon:number; credit:number; pending:number}
export type Panel = 'overview' | 'wallet' | 'security'
type Action = 'send' | 'signOut' | 'authorize' | 'cancel'
type Detail = Omit<User, 'balance' | 'pending' | 'hold' | 'spent'> & {
  demo: boolean
  now: number
  plans: {duration:number; paid:number; ends:number; returned:number|null; state:string}[]
  funds: null | {gross:number; earned:number; sold:number; available:number; hold:number; settled:number; pending:number; spent:number; returned:number}
  certified: boolean
  verified: number | null
  sessions: number
  recovery: { issued:number|null; expiry:number|null; authorized:number|null; delivery:boolean }
  revision: string
}
type DialogProps = {
  item: User
  account: string
  avatar: ReactNode
  start: Panel
  close: () => void
  focus: () => HTMLButtonElement | null
}
const date = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const time = (value:number|null) => value ? date.format(value) : '暂无记录'
const cny = new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'})
const amount = (fen:number) => cny.format(fen / 100)
const count = new Intl.NumberFormat('zh-CN')
const tabs = [{value:'overview', label:'概览'},{value:'wallet', label:'收支'},{value:'security', label:'安全'}]

export const AccountScopes = memo(function AccountScopes({counts, plan, wallet, demo, select}: {
  counts:AccountCounts; plan:string; wallet:string; demo:boolean; select:(query:{plan:string;wallet:string})=>void
}) {
  const filters = [
    { name:'全部用户', n:counts.total, icon:UserGroupIcon, key:'all', pass:'', cash:'' },
    { name:'有效 Pro', n:counts.pro, icon:Crown02Icon, key:'pro', pass:'active', cash:'' },
    { name:'7 天内到期', n:counts.soon, icon:Clock01Icon, key:'soon', pass:'soon', cash:'' },
    { name:'有余额', n:counts.credit, icon:Layers01Icon, key:'credit', pass:'', cash:'credit' },
    { name:'待结算', n:counts.pending, icon:Shield01Icon, key:'pending', pass:'', cash:'pending' },
  ]
  const current=filters.find(item=>item.pass===plan&&item.cash===wallet)
  return <div className="ma-scopes">
    {demo?<div className="ma-track">
      <GlassTabs size="sm" aria-label="按当前关键词、角色与账号状态快速筛选" value={current?.key??null}
        options={filters.map(({key,icon,name,n})=>({
          value:key,icon:<HugeiconsIcon icon={icon} size={16} aria-hidden/>,
          label:<span data-scope={key}>{name} <b>{count.format(n)}</b></span>,
        }))}
        onValueChange={key=>{
          const item=filters.find(filter=>filter.key===key)
          if(item)select({plan:item.pass,wallet:item.cash})
        }}/>
    </div>:<span data-scope="all">全部用户 <b>{count.format(counts.total)}</b></span>}
    <small>{demo ? '演示账本' : '未开通交易'}</small>
  </div>
})

function Membership({membership:m}:{membership:User['membership']}) {
  const active = m.status === 'active' || m.status === 'soon'
  return <span className="ma-plan" data-state={m.status}>
    {active && <HugeiconsIcon icon={Crown02Icon} size={13} aria-hidden/>}
    {active ? 'Pro' : m.status==='none' ? '普通' : 'Pro '+plans[m.status]}
    {m.refunding ? ' · 退款中' : m.status==='soon' ? ' · 即将到期' : ''}
  </span>
}
export function MembershipCell({item, open}:{item:User; open:()=>void}) {
  const {membership:m} = item
  const date = m.ends || m.returned
  return <button type="button" className="ma-open" aria-haspopup="dialog" onClick={open}>
    <Membership membership={m}/>
    {date && <time dateTime={new Date(date).toISOString()} data-swan-hint={time(date)+' 北京时间'}>{time(date).split(' ')[0]}</time>}
  </button>
}
export function BalanceCell({item, open}:{item:User; open:()=>void}) {
  const {balance,pending,hold} = item
  if(balance===null)return <span className="ma-unavailable">未开通</span>
  return <button type="button" className="ma-open" aria-haspopup="dialog" onClick={open}>
    <b data-debt={balance<0} data-credit={balance>0}>{balance<0 ? '待冲回 ' : ''}{amount(Math.abs(balance))}</b>
    {!!pending&&<small>待结算 {amount(pending)}</small>}
    {!!hold&&<small>冻结 {amount(hold)}</small>}
  </button>
}

function Overview({data:d, copy}:{data:Detail; copy:()=>void}) {
  const {membership:m} = d
  return <>
    <div className="ma-tile">
      <div><Membership membership={m}/>{d.demo&&<small>演示会员</small>}</div>
      <strong>{m.ends ? time(m.ends) + (m.status==='expired'?' 已到期':' 到期') :
        m.returned ? time(m.returned)+' 已退款' : d.demo?'尚未开通 Pro':'本站未开通交易'}</strong>
      {m.refunding&&<small>退款处理中，审核通过后权益结束。</small>}
    </div>
    <dl>
      <dt>账号 ID</dt><dd><button type="button" onClick={copy} aria-label="复制 ID">{d.id}<HugeiconsIcon icon={Copy01Icon} size={15} aria-hidden/></button></dd>
      <dt>身份认证</dt><dd>{d.certified?'认证设计师':'未认证'}</dd>
      <dt>注册时间</dt><dd>{time(d.created)}</dd>
      <dt>上次登录</dt><dd>{time(d.lastLogin)}</dd>
      <dt>收藏资源</dt><dd>{count.format(d.saved)} 项</dd>
    </dl>
  </>
}
function Wallet({data:d}:{data:Detail}) {
  const f=d.funds
  if(!f)return <p>本站尚未开通交易，没有可查的收入或消费记录。</p>
  const values: [string,number][] = [
    ['累计分成',f.earned], ['退款冻结',f.hold], ['待结算',f.pending], ['已结算',f.settled],
    ['累计净消费',f.spent], ['已退款',f.returned],
  ]
  return <>
    <div className="ma-tile" data-debt={f.available<0}>
      <div>{f.available<0?'待冲回金额':'创作者余额'}<small>独立演示 · 模拟金额</small></div>
      <strong>{amount(Math.abs(f.available))}</strong>
      <small>{f.available<0?'退款超出余额，待后续收益抵扣。':'累计分成扣除退款冻结、待结算和已结算后的金额。'}</small>
    </div>
    {f.sold>0&&<small>售出 {count.format(f.sold)} 单 · 销售金额 {amount(f.gross)} · 含退款处理中订单</small>}
    <dl>{values.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{amount(v)}</dd></div>)}</dl>
    {d.plans.length>0&&<section className="ma-plan-history">
      <h4>最近的 Pro 订单</h4>
      {d.plans.map((order,i)=><p key={order.paid+'-'+i}>Pro · {order.duration} 天
        <span>{time(order.paid)}{order.returned?' 已退款':order.state==='refunding'?' 退款中':' 已支付'}</span>
      </p>)}
    </section>}
  </>
}
const operations:Record<Action,{label:string; text:string; ok:string}>={
  send:{label:'发送重置验证码',text:'仅发送到用户已验证的邮箱。用户完成重置后，所有设备需重新登录。',ok:'重置验证码已发往绑定邮箱。'},
  authorize:{label:'批准恢复码验证',text:'请先通过独立渠道核验本人身份。用户须在 15 分钟内使用此前自行保管的恢复码，新密码仅由本人设置。',ok:'已开放验证，用户可从登录页选择恢复码找回。'},
  cancel:{label:'撤回验证',text:'本次授权将立即失效。用户保管的恢复码仍可在下次核验后使用。',ok:'已撤回本次授权。'},
  signOut:{label:'退出所有设备',text:'结束登录会话并撤销未用的验证码与当前恢复授权。下次访问需要重新登录。',ok:'所有设备均已退出。'},
}
function Security({data:d, busy, action, choose, perform}:{
  data:Detail; busy:boolean; action:Action|null; choose:(key:Action|null)=>void
  perform:(key:Action, proof:string)=>void
}) {
  const {recovery:r} = d
  const blocked = d.self || d.role==='owner' || d.disabled
  if(action){
    const op=operations[action]
    return <form className="ma-verify" onSubmit={e=>{
      e.preventDefault()
      const form=e.currentTarget
      const password = String(new FormData(form).get('currentPassword')??'')
      form.reset()
      perform(action,password)
    }}>
      <h4>{op.label}</h4>
      <p>{action==='send'&&d.demo?'验证码仅在该用户的演示收件箱中可见，不会发送真实邮件。':op.text}</p>
      {action==='authorize'&&<>
        <label><input type="checkbox" required disabled={busy}/>已独立核验本人身份</label>
        {!d.demo&&<GlassInput required name="currentPassword" autoComplete="current-password" type="password"
          aria-label="站长当前密码" placeholder="站长当前密码" maxLength={128} disabled={busy}/>}
      </>}
      <div><GlassButton size="sm" type="button" disabled={busy} onClick={()=>choose(null)}>取消</GlassButton>
        <GlassButton size="sm" type="submit" material="tinted" disabled={busy} className="ma-apply">{busy?'正在处理…':'确认'+op.label}</GlassButton>
      </div>
    </form>
  }
  return <>
    <dl>
      <dt>登录会话</dt><dd>{d.sessions} 个</dd>
      <dt>绑定邮箱</dt><dd>{d.verified ? time(d.verified)+' 已验证':'未验证'}</dd>
      <dt>恢复码</dt><dd>{r.expiry ? time(r.expiry)+' 到期':'未设置'}</dd>
      {r.authorized&&<><dt>已批准验证</dt><dd>{time(r.authorized)} 截止</dd></>}
    </dl>
    {blocked ? <p>{d.disabled?'请先启用账号。':'请在个人中心管理自己的账号安全。'}</p> :
      <section className="ma-security">
        <h4>重置密码</h4>
        <p>{r.delivery ? d.demo?'验证码发往该用户的演示收件箱，站长不可见。':'优先使用绑定邮箱，站长无法查看验证码和密码。':
          d.verified?'站点邮件服务尚未启用，请先检查发件设置。':'没有已验证邮箱。仅可使用事先保存的恢复码，并独立核验身份。'}</p>
        {r.delivery&&<GlassButton size="sm" className="ma-apply" material="tinted" onClick={()=>choose('send')}>{operations.send.label}</GlassButton>}
        {r.expiry&&<GlassButton size="sm" onClick={()=>choose(r.authorized?'cancel':'authorize')}>{r.authorized?operations.cancel.label:operations.authorize.label}</GlassButton>}
        {!r.expiry&&!r.delivery&&<small>请用户在已登录的设备上绑定邮箱或生成恢复码。没有验证凭据时无法重置。</small>}
        {d.sessions>0&&<GlassButton size="sm" className="ma-end" onClick={()=>choose('signOut')}>{operations.signOut.label}</GlassButton>}
      </section>
    }
  </>
}
export function MemberAccount({item, account, avatar, start, close, focus}:DialogProps) {
  const [open,toggle]=useState(true)
  const [panel,tab]=useState<Panel>(start)
  const [data,update]=useState<Detail>()
  const [alert,issue]=useState('')
  const [message,notify]=useState('')
  const [busy,lock]=useState(false)
  const [action,choose]=useState<Action|null>(null)
  const [reload,refresh]=useState(0)
  const body=useRef<HTMLDivElement>(null)
  const path='/api/admin/member'
  useEffect(()=>{
    let live=true
    request<Detail>(path+'?id='+encodeURIComponent(item.id))
      .then(row=>{if(live)update(row)})
      .catch(e=>{if(live)issue(e instanceof Error?e.message:'读取失败。')})
    return ()=>{live=false}
  },[item.id,reload])
  useEffect(()=>{body.current?.scrollTo(0,0)},[panel,action])
  useEffect(()=>{
    if(!data||action||busy||!open)return
    const moments=[data.recovery.expiry,data.recovery.authorized,data.membership.ends]
      .filter((time):time is number=>!!time&&time>data.now)
    if(!moments.length)return
    const due=Math.min(...moments)-data.now
    if(due>2_147_000_000)return
    const timer=window.setTimeout(()=>refresh(n=>n+1),due+250)
    return ()=>window.clearTimeout(timer)
  },[data,action,busy,open])
  async function copy(){
    try{await navigator.clipboard.writeText(item.id); notify('账号 ID 已复制。')}
    catch{issue('请手动复制账号 ID。')}
  }
  async function perform(key:Action,proof:string) {
    if(!data||busy)return
    issue(''); notify(''); lock(true)
    try {
      const fresh=await request<Detail>(path,{action:key,id:item.id,revision:data.revision,
        ...(key==='authorize'&&{confirmed:true,...(!data.demo&&{currentPassword:proof})})},account)
      update(fresh)
      choose(null)
      notify(key==='send'&&fresh.demo?'已送至用户的演示收件箱。':operations[key].ok)
    }catch(e){
      issue(e instanceof Error?e.message:'操作失败，请重新打开详情。')
    }finally{lock(false)}
  }
  const record=data??item
  return <GlassDialog open={open} onOpenChange={next=>{if(!busy)toggle(next)}} onOpenChangeComplete={v=>{if(!v)close()}}>
    <GlassDialogContent className="ops-grid-user ma-card" tint={0.96} blur={16} finalFocus={focus}>
      <div className="ma-head">
        {avatar}
        <div><GlassDialogTitle>{item.name}</GlassDialogTitle><GlassDialogDescription>{roles[record.role]} · {record.disabled?'已停用':'正常'}</GlassDialogDescription></div>
        <GlassDialogClose disabled={busy}>关闭</GlassDialogClose>
      </div>
      <div className="ma-body" ref={body}>
        <div className="ma-sections">
          <GlassTabs size="sm" options={tabs} aria-label="用户管理详情" value={panel}
            onValueChange={next=>{if(!busy){tab(next as Panel);choose(null);notify('');if(data)issue('')}}}/>
          <small>北京时间</small>
        </div>
        {alert&&<p role="alert">{alert} <GlassButton size="sm" disabled={busy} onClick={()=>{issue('');choose(null);update(undefined);refresh(i=>i+1)}}>刷新详情</GlassButton></p>}
        {message&&<p role="status">{message}</p>}
        {!data ? !alert&&<p>读取中…</p> : panel==='overview'?<Overview data={data} copy={copy}/> :
          panel==='wallet'?<Wallet data={data}/> :
          <Security data={data} action={action} busy={busy} choose={next=>{choose(next);notify('');issue('')}} perform={perform}/>}
      </div>
    </GlassDialogContent>
  </GlassDialog>
}
