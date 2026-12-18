import { useState, type ReactNode } from 'react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import { SwanSelect } from '@/site/controls/choice'
import { Icon } from '../space/controls'
import { Action, fields, money } from '../space/portal'
import { Dialog } from '../space/preview'
import { dateTime, FormActions, Toggle } from './management'

export type OrderState = 'pending' | 'paid' | 'cancelled' | 'refunded' | 'refunding'
export type Plan = { days: number; enabled: boolean; title: string }
export type Pricing = {
  monthly: number; yearly: number; min: number; max: number; share: number
  plans?: { monthly: Plan; yearly: Plan }
  campaign?: { enabled: boolean; kind: 'percent' | 'fixed'; value: number; scope: string; min: number; starts: number | null; ends: number | null; label: string }
  paymentMode?: 'demo'; realPayments?: false
}
export type Order = {
  id: string; buyer: string; seller: string; sku: string; title: string; kind: string; state: OrderState
  price: number; listPrice: number; discount: number; campaignDiscount: number; couponDiscount: number; couponCode: string
  cut: number; refunded: number; refundCut: number; requested: number; requestedCut: number; netPrice: number; netCut: number; platformFee: number
  created: number; paid?: number; ends?: number; note: string; refused: string; edition: number
}
export type Payout = { id: string; seller: string; amount: number; sent: number; decided?: number; state: 'done' | 'pending' | 'rejected'; note: string; creator?: string }
export type Coupon = {
  id: string; code: string; kind: 'percent' | 'fixed'; value: number; scope: string; min: number
  maxUses: number; perBuyer: number; starts: number | null; ends: number | null; active: boolean
  note: string; created: number; updated: number; used: number; reserved: number; remaining: number | null
  status: 'active' | 'disabled' | 'upcoming' | 'expired' | 'used'
}
export type Ledger = { id: number; kind: string; actor: string; owner: string; orderId: string; refId: string; amount: number; cut: number; note: string; created: number }
export type Reconciliation = {
  ok: boolean; checked: number; generated: number
  anomalies: { severity: 'error' | 'warning'; code: string; detail: string; orderId: string }[]
  totals: {
    completed: number; gross: number; listGross: number; discount: number; refunded: number; net: number
    creatorEarnings: number; platformShare: number; hold: number; pendingPayouts: number; settledPayouts: number; creatorDebt: number
  }
}
export type Sales = {
  demo: boolean; live: boolean; paymentMode: 'demo'; settings: Pricing
  orders: Order[]; payouts: Payout[]; coupons: Coupon[]; summary: { sales: number; gross: number; earnings: number; platform: number }
  reconciliation: Reconciliation; ledger: Ledger[]
}
export type Submit = (body: object | (() => Promise<object>), label: string, done?: () => void) => Promise<void>

function scopeLabels(settings: Pricing): Record<string, string> {
  return {
    all: '全部订单', plan: '会员方案', component: '付费组件',
    monthly: (settings.plans?.monthly.days || 30) + ' 天方案',
    yearly: (settings.plans?.yearly.days || 365) + ' 天方案',
  }
}
const couponStatus: Record<Coupon['status'], string> = { active: '进行中', disabled: '已停用', upcoming: '未开始', expired: '已过期', used: '已领完' }
const severity: Record<string, string> = { error: '阻断', warning: '提醒' }
const ledgerLabels: Record<string, string> = {
  'order-create': '创建订单', 'order-expired': '订单过期', 'order-cancel': '取消订单', 'order-paid': '订单支付',
  'refund-request': '申请退款', 'refund-approved': '退款通过', 'refund-rejected': '退款退回',
  'payout-request': '申请结算', 'payout-approved': '结算通过', 'payout-rejected': '结算退回',
  'settings-updated': '更新定价', 'campaign-updated': '更新活动', 'coupon-saved': '保存优惠码', 'coupon-toggled': '调整优惠码状态',
}

function localInput(ts: number | null) {
  if (ts == null) return ''
  const d = new Date(ts), p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
function localTime(value: string) {
  if (!value) return null
  const ts = new Date(value).getTime()
  return Number.isFinite(ts) ? ts : null
}
function csvCell(value: unknown) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
function downloadCsv(name: string, headers: string[], rows: unknown[][]) {
  const csv = '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type FormProps = { data: Sales; busy: boolean; issue: ReactNode; submit: Submit; close: () => void }

export function CampaignDialog({ data, busy, issue, submit, close }: FormProps) {
  const scopeLabel = scopeLabels(data.settings)
  const current = data.settings.campaign || { enabled: false, kind: 'percent' as const, value: 0, scope: 'all', min: 0, starts: null, ends: null, label: '' }
  const [kind, setKind] = useState<'percent' | 'fixed'>(current.kind)
  return <Dialog title="限时优惠活动" onClose={() => { if (!busy) close() }}>
    <form className="sp-form pc-form" onSubmit={event => {
      const v = fields(event)
      void submit({
        action: 'campaign', enabled: v.enabled === 'on', kind, scope: v.scope,
        value: kind === 'percent' ? Number(v.value) : Math.round(Number(v.value) * 100),
        min: Math.round(Number(v.min || 0) * 100), starts: localTime(v.starts), ends: localTime(v.ends), label: v.label || ''
      }, current.enabled ? '演示活动已更新' : '演示活动已保存', close)
    }}>
      <p>关闭活动不改变已付或待付订单的原报价。支付时服务器会重新校验。</p>
      <Toggle name="enabled" label="启用限时活动" checked={current.enabled} />
      <label>活动名称<input name="label" maxLength={64} defaultValue={current.label} placeholder="首发周九折"/></label>
      <div className="pm-pair">
        <label>优惠方式<SwanSelect name="kind" defaultValue={kind} onValueChange={value => setKind(value as 'percent' | 'fixed')}>
          <option value="percent">按比例减免</option><option value="fixed">固定金额减免</option>
        </SwanSelect></label>
        <label>{kind === 'percent' ? '减免比例（%）' : '减免金额（元）'}
          <input key={kind} name="value" type="number" min="0" max={kind === 'percent' ? '99' : '99999'} step={kind === 'percent' ? '1' : '0.01'} defaultValue={kind === current.kind ? (kind === 'percent' ? current.value : current.value / 100) : 0}/>
        </label>
        <label>适用范围<SwanSelect name="scope" defaultValue={current.scope}>{Object.entries(scopeLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SwanSelect></label>
        <label>最低订单金额（元）<input name="min" type="number" min="0" max="99999" step="0.01" defaultValue={current.min / 100}/></label>
        <label>开始时间（选填）<input name="starts" type="datetime-local" defaultValue={localInput(current.starts)}/></label>
        <label>结束时间（选填）<input name="ends" type="datetime-local" defaultValue={localInput(current.ends)}/></label>
      </div>
      <p className="pc-note">先计算活动折扣，再按活动价核对优惠码门槛。仅供演示，不会收款。</p>
      {issue}
      <FormActions busy={busy} cancel={close} confirm="保存活动"/>
    </form>
  </Dialog>
}

export function CouponDialog({ data, busy, issue, submit, close, coupon }: FormProps & { coupon?: Coupon }) {
  const scopeLabel = scopeLabels(data.settings)
  const [kind, setKind] = useState<'percent' | 'fixed'>(coupon?.kind || 'percent')
  return <Dialog title={coupon ? '编辑演示优惠码' : '新建演示优惠码'} onClose={() => { if (!busy) close() }}>
    <form className="sp-form pc-form" onSubmit={event => {
      const v = fields(event)
      void submit({
        action: 'couponSave', ...(coupon && { id: coupon.id }), code: v.code, kind, scope: v.scope,
        value: kind === 'percent' ? Number(v.value) : Math.round(Number(v.value) * 100),
        min: Math.round(Number(v.min || 0) * 100), maxUses: Number(v.maxUses), perBuyer: Number(v.perBuyer),
        starts: localTime(v.starts), ends: localTime(v.ends), active: v.active === 'on', note: v.note || ''
      }, coupon ? '演示优惠码已更新' : '演示优惠码已创建', close)
    }}>
      <div className="pm-pair">
        <label>优惠码<input name="code" required minLength={3} maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,23}" placeholder="SWAN10" autoCapitalize="characters" autoComplete="off" defaultValue={coupon?.code||''}/></label>
        <label>适用范围<SwanSelect name="scope" defaultValue={coupon?.scope||'all'}>{Object.entries(scopeLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SwanSelect></label>
        <label>优惠方式<SwanSelect name="kind" defaultValue={kind} onValueChange={value => setKind(value as 'percent' | 'fixed')}>
          <option value="percent">按比例减免</option><option value="fixed">固定金额减免</option>
        </SwanSelect></label>
        <label>{kind === 'percent' ? '减免比例（%）' : '减免金额（元）'}
          <input key={kind} name="value" type="number" required min="1" max={kind === 'percent' ? '99' : '99999'} step={kind === 'percent' ? '1' : '0.01'} defaultValue={coupon ? (kind === coupon.kind ? (kind === 'percent' ? coupon.value : coupon.value / 100) : 0) : 10}/>
        </label>
        <label>最低消费（元）<input name="min" type="number" min="0" max="99999" step="0.01" defaultValue={(coupon?.min||0)/100}/></label>
        <label>每个账号次数<input name="perBuyer" type="number" required min="1" max="100" step="1" defaultValue={coupon?.perBuyer??1}/></label>
        <label className="pc-wide">总可用次数（0 为不限）<input name="maxUses" type="number" required min="0" max="1000000" step="1" defaultValue={coupon?.maxUses??100}/></label>
        <label>开始时间（选填）<input name="starts" type="datetime-local" defaultValue={localInput(coupon?.starts??null)}/></label>
        <label>结束时间（选填）<input name="ends" type="datetime-local" defaultValue={localInput(coupon?.ends??null)}/></label>
      </div>
      <label>内部备注<input name="note" maxLength={120} defaultValue={coupon?.note||''}/></label>
      <Toggle name="active" label="启用优惠码" checked={coupon?.active??true}/>
      <p className="pc-note">未付订单取消或过期后释放预留次数。已付订单即使退款也保留核销记录。</p>
      {issue}
      <FormActions busy={busy} cancel={close} confirm={coupon?'保存修改':'创建优惠码'}/>
    </form>
  </Dialog>
}

export function CouponManager({ data, busy, canManage = false, submit, onNew, onEdit }: { data: Sales; busy: boolean; canManage?: boolean; submit: Submit; onNew: () => void; onEdit: (coupon: Coupon) => void }) {
  const scopeLabel = scopeLabels(data.settings)
  return <div className="pc-coupons">
    <div className="pc-toolbar">
      <div><h3>演示优惠码</h3><p>服务器按活动价重新核算，仅写入演示账目。</p></div>
      {canManage
        ? <Action disabled={busy} click={onNew}><span className="sn-actions"><Icon name="new" size={14}/>新建优惠码</span></Action>
        : <span className="pc-readonly" role="status"><Icon name="lock" size={14}/>仅可查看优惠码，无处置权限</span>}
    </div>
    {data.coupons.length ? data.coupons.map(row => <article key={row.id} className="pc-card">
      <div>
        <div className="sn-actions">
          <code>{row.code}</code>
          <span className="pc-state" data-tone={row.status === 'active' ? 'ok' : row.status === 'upcoming' ? 'open' : 'quiet'}>{couponStatus[row.status]}</span>
        </div>
        <p>{row.starts ? dateTime(row.starts) : '立即生效'} — {row.ends ? dateTime(row.ends) : '长期有效'}</p>
        {row.note && <p>{row.note}</p>}
      </div>
      <div className="pc-rule">
        <b>减 {row.kind === 'percent' ? row.value+'%' : money(row.value)}</b>
        <p>{scopeLabel[row.scope] || row.scope} · {row.min ? '满 '+money(row.min)+' 可用' : '无门槛'}</p>
      </div>
      <dl className="pc-stats">
        <div><dt>已使用</dt><dd>{row.used}</dd></div>
        <div><dt>待付预留</dt><dd>{row.reserved}</dd></div>
        <div><dt>总限额</dt><dd>{row.maxUses === 0 ? '不限' : row.maxUses}</dd></div>
        <div><dt>每账号</dt><dd>{row.perBuyer}</dd></div>
      </dl>
      <footer className="sn-actions">
        {canManage ? <>
          <button type="button" className="sn-button" disabled={busy} onClick={() => onEdit(row)}>编辑</button>
          <button type="button" className="sn-button sn-quiet" disabled={busy} onClick={() => {
            if (!canManage) return
            void submit({ action: 'couponToggle', id: row.id, active: !row.active }, row.active ? '演示优惠码已停用' : '演示优惠码已启用')
          }}>{row.active ? '停用' : '启用'}</button>
        </> : <span className="pc-readonly-tag">只读</span>}
      </footer>
    </article>) : <p className="pc-empty">{canManage ? '暂无优惠码，可新建后再启用。' : '暂无演示优惠码。'}</p>}
  </div>
}

function ExportIcon() {
  return <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>
  </svg>
}

export function ReconciliationPanel({ data }: { data: Sales }) {
  const report = data.reconciliation
  const t = report.totals
  const exportOrders = () => downloadCsv('swan-demo-orders.csv', [
    '订单号', '作品/方案', '类型', '状态', '原价(分)', '活动优惠(分)', '优惠码', '优惠码优惠(分)',
    '实付(分)', '累计退款(分)', '净实付(分)', '作者分成(分)', '退款冲回分成(分)', '净作者收益(分)',
    '平台分成(分)', '创建时间', '支付时间', '权益到期'
  ], data.orders.map(o => [
    o.id, o.title, o.kind, o.state, o.listPrice, o.campaignDiscount, o.couponCode, o.couponDiscount,
    o.price, o.refunded, o.netPrice, o.cut, o.refundCut, o.netCut, o.platformFee,
    new Date(o.created).toISOString(), o.paid ? new Date(o.paid).toISOString() : '', o.ends ? new Date(o.ends).toISOString() : ''
  ]))
  const exportAnomalies = () => downloadCsv('swan-demo-reconciliation.csv',
    ['级别', '异常代码', '订单号', '说明'],
    report.anomalies.map(a => [a.severity, a.code, a.orderId, a.detail]))
  return <div className="pc-report">
    <div className="pc-toolbar">
      <div>
        <div className="sn-actions">
          <h3>演示对账</h3>
          <span className="pc-state" data-tone={report.ok ? 'ok' : 'warn'}>
            {report.ok && <Icon name="check" size={14}/>}{report.ok ? '金额检查通过' : '存在阻断异常'}
          </span>
        </div>
        <p>检查了 {report.checked} 笔订单 · {dateTime(report.generated)} · 人民币元</p>
      </div>
      <GlassButtonGroup className="ops-toolbar bg-surface text-foreground pc-export" size="sm" tempo="quick" aria-label="导出对账数据">
        <GlassButtonGroupItem onClick={exportOrders}><ExportIcon/>导出订单 CSV</GlassButtonGroupItem>
        <GlassButtonGroupSeparator/>
        <GlassButtonGroupItem onClick={exportAnomalies}><ExportIcon/>导出异常 CSV</GlassButtonGroupItem>
      </GlassButtonGroup>
    </div>
    <div className="pc-statement">
      <div>
        <h4>订单金额</h4>
        <dl>
          <div><dt>订单原价合计</dt><dd>{money(t.listGross)}</dd></div>
          <div><dt>优惠合计</dt><dd>{t.discount>0&&'− '}{money(t.discount)}</dd></div>
          <div><dt>演示实付合计</dt><dd>{money(t.gross)}</dd></div>
          <div><dt>累计退款</dt><dd>{t.refunded>0&&'− '}{money(t.refunded)}</dd></div>
          <div className="pc-net"><dt>净成交额</dt><dd>{money(t.net)}</dd></div>
        </dl>
      </div>
      <div>
        <h4>分成与结算</h4>
        <dl>
          <div><dt>创作者净收益</dt><dd>{money(t.creatorEarnings)}</dd></div>
          <div><dt>平台分成</dt><dd>{money(t.platformShare)}</dd></div>
          <div><dt>退款冻结</dt><dd>{money(t.hold)}</dd></div>
          <div><dt>待结算</dt><dd>{money(t.pendingPayouts)}</dd></div>
          <div><dt>已结算</dt><dd>{money(t.settledPayouts)}</dd></div>
          <div><dt>创作者欠款</dt><dd>{money(t.creatorDebt)}</dd></div>
        </dl>
      </div>
    </div>
    <div className="pc-anomalies">
      <h4>异常检查</h4>
      <p>异常仅作提示，不会自动改账。</p>
      {report.anomalies.length ? report.anomalies.map((item, index) => <section key={item.code + item.orderId + index}>
        <span className="pc-state" data-tone={item.severity === 'error' ? 'warn' : 'open'}>{severity[item.severity]}</span>
        <div><b>{item.detail}</b><p>{item.code}{item.orderId ? ' · #' + item.orderId.slice(-10) : ''}</p></div>
      </section>) : <p>未发现金额不一致、重复退款或负余额异常。</p>}
    </div>
    {data.ledger.length > 0 && <div className="pm-order-list pc-ledger">
      <h3>最近模拟流水</h3>
      {data.ledger.slice(0, 30).map(row => <section key={row.id}>
        <div><b title={row.kind}>{ledgerLabels[row.kind] || row.kind}</b><p>{dateTime(row.created)}</p></div>
        <div>
          {row.orderId || row.refId || '配置'}
          {row.note && <p>{row.note}</p>}
        </div>
        <strong>{row.amount ? money(row.amount) : '—'}</strong>
      </section>)}
    </div>}
  </div>
}
