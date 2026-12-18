import { SwanSelect } from '@/site/controls/choice'
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../space/controls'
import { Action, fields, money, type Policy } from '../space/portal'
import { Dialog } from '../space/preview'
import { dateTime, FormActions, Pill, Toggle, useDesk, ViewLink, type Management } from './management'
import { CampaignDialog, CouponDialog, CouponManager, ReconciliationPanel, type Coupon, type Sales } from './commercial-tools'
import './commercial-extra.css'

type Mail={enabled:boolean;host:string;port:number;login:string;from:string;configured:boolean;demo:boolean}
export function Delivery(props:Management){
  const {data,busy,issue,clear,wait,submit}=useDesk<{mail:Mail;policy:Policy}>(props,'delivery')
  const [target,choose]=useState('')
  if(!data)return wait
  const {mail,policy}=data
  const enabled=policy.email
  const mark=(name:string)=>{choose(name);clear()}
  return <>
    <div className="pm-head"><div><h2>邮件与隐私</h2><p>配置公开联系信息和账号验证方式。</p></div>
      <Pill tone={enabled?'ok':'quiet'}>{mail.demo?'模拟投递':enabled?'发件已开启':'发件未开启'}</Pill></div>
    {mail.demo&&<p className="pm-hint">独立演示环境会在页面内显示测试码，不会发送任何邮件。请勿在这里填写实际授权码。</p>}
    <div className="pm-split">
      <form className="pm-panel sp-form" onSubmit={event=>{
        const form=event.currentTarget
        const v=fields(event)
        mark('smtp')
        void submit({...v,action:'smtp',port:Number(v.port),forget:v.forget==='on',enabled:v.enabled==='on'},'已保存邮件设置',()=>{
          form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(el=>{el.value=''})
        })
      }}>
        <h3>SMTP 发件服务</h3>
        <div className="pm-pair">
          <label>服务器域名<input name="host" placeholder="smtp.example.com" maxLength={200} defaultValue={mail.host}/></label>
          <label>加密连接<SwanSelect name="port" defaultValue={String(mail.port)}><option value="465">465 · TLS</option><option value="587">587 · STARTTLS</option></SwanSelect></label>
        </div>
        <label>发件邮箱<input name="from" type="email" maxLength={254} defaultValue={mail.from} autoComplete="off"/></label>
        <label>SMTP 用户名<input name="login" maxLength={220} defaultValue={mail.login} autoComplete="off"/></label>
        <label>授权码<input name="password" maxLength={512} type="password" placeholder={mail.configured?'已加密保存，留空保留原值':'由邮件服务商提供'} autoComplete="new-password"/></label>
        <p>更换服务器、端口或用户名需重新填写授权码。保存后不回显。</p>
        <Toggle label="启用 SMTP" name="enabled" checked={mail.enabled}/>
        {mail.configured&&<Toggle label="清除已保存的授权码" name="forget"/>}
        {!mail.demo&&<Password/>}
        {target==='smtp'&&issue}
        <div><Action disabled={busy}>保存发件设置</Action></div>
      </form>
      <div className="pm-stack">
        <form className="pm-panel sp-form" onSubmit={event=>{
          const v=fields(event)
          mark('policy')
          void submit({action:'policy',...v,requireVerified:v.requireVerified==='on'},'公开政策信息已更新')
        }}>
          <h3>运营与隐私</h3>
          <label>运营主体<input name="operator" defaultValue={policy.operator} placeholder="对外展示的主体全称" maxLength={96}/></label>
          <label>公开联系邮箱<input type="email" name="contact" defaultValue={policy.contact} maxLength={254}/></label>
          <p>这两项会在隐私政策和版权申诉页公开，方便未注册的访客联系运营方。</p>
          <Toggle name="requireVerified" label="提交作品前必须验证邮箱" checked={policy.requireVerified}/>
          {target==='policy'&&issue}
          <div className="pm-actions"><Action disabled={busy}>更新政策信息</Action><ViewLink href="/privacy">隐私政策</ViewLink><ViewLink href="/copyright">版权与申诉</ViewLink></div>
        </form>
        <form className="pm-panel sp-form" onSubmit={event=>{
          const form=event.currentTarget
          const v=fields(event)
          mark('test')
          void submit({...v,action:'test'},mail.demo?'模拟投递成功':'测试邮件已发送至站长绑定的邮箱',()=>form.reset())
        }}>
          <h3>测试投递</h3>
          <p>仅向当前站长已验证的邮箱发送测试邮件。可先在工作台绑定邮箱。</p>
          {!mail.demo&&<Password/>}
          {target==='test'&&issue}
          <div className="pm-actions"><Action plain disabled={busy||!enabled}>{mail.demo?'模拟投递':'发送测试'}</Action>
            <ViewLink href="/dashboard#security">账号与安全</ViewLink></div>
        </form>
      </div>
    </div>
  </>
}
function Password(){
  return <label>本站账号当前密码<input required name="currentPassword" type="password" autoComplete="current-password" maxLength={128}/></label>
}
const orderLabel={pending:'待支付',paid:'已支付',cancelled:'已取消',refunded:'已退款',refunding:'退款审核中'}
const payoutLabel={done:'已结算',pending:'待结算',rejected:'未通过'}
type Question={type:'refund'|'payout';amount:number;title:string;id:string;note:string;fullPrice?:number;refunded?:number}
const tabs={refund:'退款审核',payout:'结算申请',order:'模拟订单',coupons:'优惠码',reconcile:'对账中心'} as const
function hasFinancePermission(
  props:{owner?:boolean;permissions?:readonly string[]},
  permission:'finance.settings'|'finance.manage',
){
  if(props.owner)return true
  if(!Array.isArray(props.permissions))return false
  return props.permissions.includes('*')||props.permissions.includes(permission)
}
export function Business(props:Management){
  const {data,wait,issue,busy,submit,clear}=useDesk<Sales>(props,'business')
  const canSettings=hasFinancePermission(props,'finance.settings')
  const canManage=hasFinancePermission(props,'finance.manage')
  const settingsAllowed=useRef(canSettings)
  const manageAllowed=useRef(canManage)
  settingsAllowed.current=canSettings
  manageAllowed.current=canManage
  const [tab,choose]=useState<keyof typeof tabs>('refund')
  const [row,select]=useState<Question>()
  const [config,openConfig]=useState(false)
  const [campaign,openCampaign]=useState(false)
  const [coupon,editCoupon]=useState<Coupon|'new'>()
  useEffect(()=>{
    if(canSettings)return
    if(config){clear();openConfig(false)}
  },[canSettings,config])
  useEffect(()=>{
    if(canManage)return
    if(row||campaign||coupon){
      clear()
      if(row)select(undefined)
      if(campaign)openCampaign(false)
      if(coupon)editCoupon(undefined)
    }
  },[canManage,row,campaign,coupon])
  if(!data)return wait
  const {settings:p,summary,orders,payouts,demo,coupons,reconciliation}=data
  const close=()=>{clear();select(undefined);openConfig(false);openCampaign(false);editCoupon(undefined)}
  const openSettingsDialog=()=>{if(!settingsAllowed.current)return;clear();openConfig(true)}
  const openCampaignDialog=()=>{if(!manageAllowed.current)return;clear();openCampaign(true)}
  const openDecision=(next:Question)=>{if(!manageAllowed.current)return;clear();select(next)}
  const openCouponDialog=(next:Coupon|'new')=>{if(!manageAllowed.current)return;clear();editCoupon(next)}
  const submitSettings=(body:object|(()=>Promise<object>),label:string,done?:()=>void)=>{
    if(!settingsAllowed.current)return Promise.resolve()
    return submit(body,label,done)
  }
  const submitManage=(body:object|(()=>Promise<object>),label:string,done?:()=>void)=>{
    if(!manageAllowed.current)return Promise.resolve()
    return submit(body,label,done)
  }
  const refunds=orders.filter(it=>it.state==='refunding')
  const count={refund:refunds.length,payout:payouts.filter(it=>it.state==='pending').length,order:orders.length,coupons:coupons.length,reconcile:reconciliation.anomalies.length}
  const campaignData=p.campaign
  const campaignOn=campaignData?.enabled&&(campaignData.starts==null||campaignData.starts<=Date.now())&&
    (campaignData.ends==null||campaignData.ends>=Date.now())&&campaignData.value>0
  const list=tab==='refund'?refunds:orders
  const campaignState=!campaignData?.enabled?'未启用':campaignOn?'进行中':
    campaignData.starts!=null&&campaignData.starts>Date.now()?'未开始':
    campaignData.ends!=null&&campaignData.ends<Date.now()?'已结束':'无折扣'
  return <div className="pc-business">
    <div className="pm-head">
      <div><h2>定价与结算</h2>
        <p>{demo?'演示账目独立保存。真实支付渠道始终关闭，不扣款、转账或提现。':'仅保存商业配置，真实交易与付款均关闭。'}</p>
      </div>
      {canSettings&&canManage?<GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="定价与活动" disabled={busy}>
        <GlassButtonGroupItem onClick={openSettingsDialog}>定价设置</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem onClick={openCampaignDialog}>活动设置</GlassButtonGroupItem>
      </GlassButtonGroup>:canSettings?<div className="pc-head-end">
        <GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="定价设置" disabled={busy}>
          <GlassButtonGroupItem onClick={openSettingsDialog}>定价设置</GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>:canManage?<div className="pc-head-end">
        <span className="pc-readonly" role="status"><Icon name="lock" size={14}/>定价设置仅只读，不可修改定价与分成</span>
        <GlassButtonGroup className="ops-toolbar bg-surface text-foreground" size="sm" tempo="quick" aria-label="活动设置" disabled={busy}>
          <GlassButtonGroupItem onClick={openCampaignDialog}>活动设置</GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>:<span className="pc-readonly" role="status"><Icon name="lock" size={14}/>只读权限，仅可查看对账、定价与订单结算摘要</span>}
    </div>
    <div className="sn-panel pc-summary">
      {demo&&<dl className="pc-totals">
        <div><dt>已付订单</dt><dd>{summary.sales.toLocaleString('zh-CN')}</dd></div>
        <div><dt>净成交额</dt><dd>{money(summary.gross)}</dd></div>
        <div><dt>创作者净收益</dt><dd>{money(summary.earnings)}</dd></div>
        <div><dt>平台分成</dt><dd>{money(summary.platform??(summary.gross-summary.earnings))}</dd></div>
      </dl>}
      <dl className="pm-pricing">
        {(['monthly','yearly'] as const).map(plan=><div key={plan}>
          <dt>{p.plans?.[plan].days||(plan==='monthly'?30:365)} 天会员{p.plans?.[plan].enabled===false&&' · 已关闭'}</dt>
          <dd>{money(p[plan])}</dd>
        </div>)}
        <div><dt>单件价格范围</dt><dd>{money(p.min)} – {money(p.max)}</dd></div>
        <div><dt>创作者分成</dt><dd>{p.share}%</dd></div>
      </dl>
      <div className="pc-campaign sn-rail">
        <div className="sn-actions">
          <b>限时活动</b><span className="pc-state" data-tone={campaignOn?'ok':'quiet'}>{campaignState}</span>
          {campaignData?.label&&<span>{campaignData.label}</span>}
          {campaignData?.enabled&&campaignData.value>0&&<b>减 {campaignData.kind==='percent'?campaignData.value+'%':money(campaignData.value)}</b>}
        </div>
      </div>
    </div>
    <div className="pc-tabs">
      <GlassTabs<keyof typeof tabs> aria-label="交易管理" value={tab} onValueChange={value=>{clear();choose(value)}}
        options={(Object.keys(tabs) as (keyof typeof tabs)[]).map(value=>({
          value,label:<>{tabs[value]} <span className="pc-count">{count[value]}</span></>,
        }))}/>
    </div>
    {['refund','payout','order'].includes(tab)&&<>
      {!canManage&&<p className="pc-readonly-note" role="status"><Icon name="lock" size={14}/>{
        tab==='payout'?'仅可查看结算申请摘要，无结算处置权限。':
        tab==='refund'?'仅可查看退款申请摘要，无退款处置权限。':
        '仅可查看模拟订单摘要，无订单与退款处置权限。'
      }</p>}
      <div className="pm-order-list pc-orders">
        {tab==='payout'?payouts.length?payouts.map(p=><section key={p.id}>
          <div>
            <b>{p.creator||'创作者'}</b>
            <p>{dateTime(p.sent)} · #{p.id.slice(-8)}</p>
            {p.note&&<p>{p.note}</p>}
          </div>
          <strong>{money(p.amount)}</strong>
          <span className="pc-state" data-tone={p.state==='pending'?'open':'quiet'}>{payoutLabel[p.state]}</span>
          {p.state==='pending'&&(canManage
            ?<button type="button" className="sn-button" onClick={()=>openDecision({id:p.id,amount:p.amount,type:'payout',title:(p.creator||'创作者')+' · 模拟结算',note:p.note})}>复核</button>
            :<span className="pc-readonly-tag">只读</span>)}
        </section>):<p className="pc-empty">暂无结算申请</p>:!list.length?<p className="pc-empty">{tab==='refund'?'暂无待审核的退款申请':'暂无模拟订单'}</p>:
          list.map(o=><section key={o.id}>
            <div>
              <b>{o.title}</b>
              <p>{dateTime(o.created)} · #{o.id.slice(-8)}</p>
              <p className="pc-facts">
                {o.paid&&<><span>实付 {money(o.price)}</span><span>分成 {money(o.cut)}</span></>}
                {o.refunded>0&&<span>已退 {money(o.refunded)}</span>}
                {o.couponCode&&<code>{o.couponCode}</code>}
              </p>
            </div>
            <strong>{o.state==='refunding'?<><span>本次待退 </span>{money(o.requested)}</>:money(o.netPrice)}</strong>
            <span className="pc-state" data-tone={o.state==='refunding'?'open':o.state==='paid'?'ok':'quiet'}>{orderLabel[o.state]}</span>
            {o.state==='refunding'&&(canManage
              ?<button type="button" className="sn-button" onClick={()=>openDecision({id:o.id,amount:o.requested||o.price,type:'refund',title:o.title,note:o.note,fullPrice:o.price,refunded:o.refunded})}>处理退款</button>
              :<span className="pc-readonly-tag">只读</span>)}
          </section>)}
      </div>
    </>}
    {tab==='coupons'&&<><CouponManager data={data} busy={busy} canManage={canManage} submit={submitManage} onNew={()=>openCouponDialog('new')} onEdit={openCouponDialog}/>{!coupon&&issue}</>}
    {tab==='reconcile'&&<ReconciliationPanel data={data}/>}
    {canManage&&row&&<Dialog title={tabs[row.type]} onClose={()=>{if(!busy)close()}}>
      <form className="sp-form pc-form" onSubmit={e=>{
        if(!manageAllowed.current){e?.preventDefault();return}
        void submitManage({...fields(e),type:row.type,id:row.id},'模拟账目已更新',close)
      }}>
        <div className="pc-review"><b>{row.title}</b><strong>{money(row.amount)}</strong></div>
        {row.type==='refund'&&row.fullPrice!==undefined&&<p>订单实付 {money(row.fullPrice)} · 累计已退 {money(row.refunded||0)}</p>}
        {row.note&&<blockquote>{row.note}</blockquote>}
        <p>{row.type==='payout'?'通过后仅将演示账目标记为已结算，不会打款。':'按本次退款金额冲回演示分成。组件累计退满后收回购买权限。会员退款待审时冻结对应时段，驳回后恢复。'}</p>
        <label>处理方式<SwanSelect name="action" defaultValue="" required><option value="">请选择</option><option value="approve">同意</option><option value="deny">退回</option></SwanSelect></label>
        <label>处理意见<textarea name="reason" maxLength={320} required/></label>
        {issue}<FormActions busy={busy} cancel={close} confirm="确认处理"/>
      </form>
    </Dialog>}
    {canSettings&&config&&<Dialog title="会员定价与作者分成" onClose={()=>{if(!busy)close()}}>
      <form className="sp-form pc-form" onSubmit={e=>{
        if(!settingsAllowed.current){e?.preventDefault();return}
        const v=fields(e)
        const cents=(name:string)=>Math.round(Number(v[name])*100)
        void submitSettings({action:'settings',monthly:cents('monthly'),yearly:cents('yearly'),min:cents('min'),max:cents('max'),share:Number(v.share),
          monthlyDays:Number(v.monthlyDays),yearlyDays:Number(v.yearlyDays),monthlyEnabled:v.monthlyEnabled==='on',yearlyEnabled:v.yearlyEnabled==='on'},'新定价已保存',close)
      }}>
        <p>金额单位为元。新定价仅适用于新订单，已付订单保留原分成比例。</p>
        <div className="pm-pair">
          <label>月会员价格<input type="number" step="0.01" min="1" max="9999" name="monthly" required defaultValue={p.monthly/100}/></label>
          <label>月会员天数<input type="number" step="1" min="1" max="3660" name="monthlyDays" required defaultValue={p.plans?.monthly.days||30}/></label>
          <label>年会员价格<input type="number" step="0.01" min="1" max="99999" name="yearly" required defaultValue={p.yearly/100}/></label>
          <label>年会员天数<input type="number" step="1" min="1" max="3660" name="yearlyDays" required defaultValue={p.plans?.yearly.days||365}/></label>
          <label>组件最低价<input type="number" step="0.01" min=".01" max="9999" name="min" required defaultValue={p.min/100}/></label>
          <label>组件最高价<input type="number" step="0.01" min=".01" max="99999" name="max" required defaultValue={p.max/100}/></label>
        </div>
        <div className="pm-actions"><Toggle name="monthlyEnabled" label="开放月会员" checked={p.plans?.monthly.enabled!==false}/><Toggle name="yearlyEnabled" label="开放年会员" checked={p.plans?.yearly.enabled!==false}/></div>
        <label>创作者分成（%）<input type="number" min="0" max="100" step="1" name="share" required defaultValue={p.share}/></label>
        {issue}<FormActions busy={busy} cancel={close} confirm="保存设置"/>
      </form>
    </Dialog>}
    {canManage&&campaign&&<CampaignDialog data={data} busy={busy} issue={issue} submit={submitManage} close={close}/>}
    {canManage&&coupon&&<CouponDialog data={data} busy={busy} issue={issue} submit={submitManage} close={close} coupon={coupon==='new'?undefined:coupon}/>}
  </div>
}
