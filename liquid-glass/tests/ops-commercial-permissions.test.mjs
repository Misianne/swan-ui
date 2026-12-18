import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { ROLE_CATALOG, requiredPermission } from '../../prototype/src/ops-roles.mjs'

const toolsSource = readFileSync(new URL('../src/site/ops/commercial-tools.tsx', import.meta.url), 'utf8')
const commercialSource = readFileSync(new URL('../src/site/ops/commercial.tsx', import.meta.url), 'utf8')

const { code: toolsCode } = await transformWithOxc(toolsSource, 'commercial-tools.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const { code: commercialCode } = await transformWithOxc(commercialSource, 'commercial.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})

const combinedScript = new Script(
  [toolsCode, commercialCode]
    .map(chunk => chunk.replace(/^import .*$/gm, '').replace(/^export /gm, ''))
    .join('\n;\n'),
)

const CATALOG_BY_ID = Object.fromEntries(ROLE_CATALOG.map(role => [role.id, role]))

const ACTORS = {
  readonly: {
    id: 'auditor',
    label: '只读审计',
    owner: false,
    permissions: [...CATALOG_BY_ID.auditor.permissions],
  },
  readOnlyMinimal: {
    id: 'finance-read-only',
    label: '仅查看财务',
    owner: false,
    permissions: ['finance.read'],
  },
  failClosedMissing: {
    id: 'missing-perms',
    label: '未传权限列表',
    owner: false,
    permissions: undefined,
  },
  settingsOnly: {
    id: 'finance-settings-only',
    label: '仅设置',
    owner: false,
    permissions: ['finance.read', 'finance.settings'],
  },
  manageOnly: {
    id: 'finance-manage-only',
    label: '仅处理',
    owner: false,
    permissions: ['finance.read', 'finance.manage'],
  },
  finance: {
    id: 'finance',
    label: '财务全权限',
    owner: false,
    permissions: [...CATALOG_BY_ID.finance.permissions],
  },
  owner: {
    id: 'owner',
    label: '站长',
    owner: true,
    permissions: ['*'],
  },
}

function makeSales(overrides = {}) {
  const now = 1_760_000_000_000
  return {
    demo: true,
    live: false,
    paymentMode: 'demo',
    settings: {
      monthly: 2900,
      yearly: 24900,
      min: 900,
      max: 99900,
      share: 75,
      plans: {
        monthly: { days: 30, enabled: true, title: '月会员' },
        yearly: { days: 365, enabled: true, title: '年会员' },
      },
      campaign: {
        enabled: true,
        kind: 'percent',
        value: 15,
        scope: 'all',
        min: 0,
        starts: null,
        ends: null,
        label: '演示首发八五折',
      },
      paymentMode: 'demo',
      realPayments: false,
    },
    summary: {
      sales: 18,
      gross: 156000,
      earnings: 117000,
      platform: 39000,
    },
    orders: [
      {
        id: 'ord-refund-0001',
        buyer: 'buyer-1',
        seller: 'seller-1',
        sku: 'comp-glass',
        title: '液态玻璃卡片组件',
        kind: 'component',
        state: 'refunding',
        price: 4900,
        listPrice: 4900,
        discount: 0,
        campaignDiscount: 0,
        couponDiscount: 0,
        couponCode: 'SWAN10',
        cut: 3675,
        refunded: 0,
        refundCut: 0,
        requested: 4900,
        requestedCut: 3675,
        netPrice: 4900,
        netCut: 3675,
        platformFee: 1225,
        created: now - 3600_000,
        paid: now - 3500_000,
        note: '演示重复下单申请全额退款',
        refused: '',
        edition: 1,
      },
      {
        id: 'ord-paid-0002',
        buyer: 'buyer-2',
        seller: 'seller-1',
        sku: 'monthly',
        title: '30 天会员方案',
        kind: 'plan',
        state: 'paid',
        price: 2900,
        listPrice: 2900,
        discount: 0,
        campaignDiscount: 0,
        couponDiscount: 0,
        couponCode: '',
        cut: 0,
        refunded: 0,
        refundCut: 0,
        requested: 0,
        requestedCut: 0,
        netPrice: 2900,
        netCut: 0,
        platformFee: 2900,
        created: now - 7200_000,
        paid: now - 7100_000,
        note: '',
        refused: '',
        edition: 1,
      },
    ],
    payouts: [
      {
        id: 'pay-pending-0001',
        seller: 'seller-1',
        creator: '林雾',
        amount: 12800,
        sent: now - 1800_000,
        state: 'pending',
        note: '演示月度结算申请',
      },
      {
        id: 'pay-done-0002',
        seller: 'seller-2',
        creator: '白羽',
        amount: 8600,
        sent: now - 86400_000,
        decided: now - 43200_000,
        state: 'done',
        note: '',
      },
    ],
    coupons: [
      {
        id: 'cp-0001',
        code: 'SWAN10',
        kind: 'percent',
        value: 10,
        scope: 'all',
        min: 1000,
        maxUses: 100,
        perBuyer: 1,
        starts: null,
        ends: null,
        active: true,
        note: '演示通用优惠码',
        created: now - 86400_000,
        updated: now - 3600_000,
        used: 3,
        reserved: 1,
        remaining: 96,
        status: 'active',
      },
    ],
    reconciliation: {
      ok: true,
      checked: 2,
      generated: now,
      anomalies: [],
      totals: {
        completed: 18,
        gross: 160900,
        listGross: 165800,
        discount: 4900,
        refunded: 4900,
        net: 156000,
        creatorEarnings: 117000,
        platformShare: 39000,
        hold: 3675,
        pendingPayouts: 12800,
        settledPayouts: 8600,
        creatorDebt: 0,
      },
    },
    ledger: [
      {
        id: 1,
        kind: 'order-paid',
        actor: 'buyer-2',
        owner: 'seller-1',
        orderId: 'ord-paid-0002',
        refId: '',
        amount: 2900,
        cut: 0,
        note: '演示支付成功',
        created: now - 7100_000,
      },
    ],
    ...overrides,
  }
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (Array.isArray(node.children)) return node.children.map(textOf).join('')
  return ''
}

function createHarness({ actor = 'owner', formValues = {}, sales = makeSales() } = {}) {
  let nodes = []
  const slots = []
  const effectDeps = []
  const effectCleanups = []
  const pendingEffects = []
  const submits = []
  let cursor = 0
  let currentActor = typeof actor === 'string' ? ACTORS[actor] : actor
  let currentFields = formValues
  let currentSales = sales
  let clearCount = 0

  const context = {
    Date,
    Number,
    Math,
    Object,
    Array,
    Promise,
    String,
    URL,
    Blob: class Blob {},
    setTimeout,
    document: {
      body: { appendChild() {} },
      createElement() { return { click() {}, remove() {} } },
    },
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], next => {
        slots[index] = typeof next === 'function' ? next(slots[index]) : next
      }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useEffect(fn, deps) {
      const index = cursor++
      const prev = effectDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      effectDeps[index] = deps
      if (changed) pendingEffects.push({ index, fn })
    },
    useDesk() {
      return {
        data: currentSales,
        failed: false,
        wait: { type: 'wait' },
        busy: false,
        issue: null,
        clear() { clearCount++ },
        retry() {},
        submit(body, notice, done) {
          const payload = typeof body === 'function' ? body() : body
          submits.push({ body: payload, notice })
          done?.()
          return Promise.resolve()
        },
      }
    },
    fields(event) {
      event?.preventDefault?.()
      return { ...currentFields }
    },
    money: n => '¥' + (n / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 }),
    dateTime: () => '2026/12/18 12:00',
    fragment: 'fragment',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    SwanSelect: 'SwanSelect',
    Icon: 'Icon',
    Action: 'Action',
    Dialog: 'Dialog',
    FormActions: 'FormActions',
    Pill: 'Pill',
    Toggle: 'Toggle',
    ViewLink: 'ViewLink',
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      const node = {
        type,
        ...(props ?? {}),
        children: flat,
      }
      if (props?.ref) props.ref.current = node
      if (typeof type === 'function') {
        return type({ ...(props ?? {}), children: flat })
      }
      nodes.push(node)
      return node
    },
  }

  combinedScript.runInNewContext(context)

  function render(options = {}) {
    if ('actor' in options) {
      currentActor = typeof options.actor === 'string' ? ACTORS[options.actor] : options.actor
    }
    if ('formValues' in options) currentFields = options.formValues
    if ('sales' in options) currentSales = options.sales
    for (let pass = 0; pass < 4; pass++) {
      nodes = []
      cursor = 0
      pendingEffects.length = 0
      context.Business({
        account: 'acct-' + currentActor.id,
        owner: currentActor.owner,
        permissions: currentActor.permissions,
        refresh: 0,
        changed() {},
        notify() {},
      })
      const effects = pendingEffects.splice(0)
      if (!effects.length) break
      const before = slots.slice()
      for (const item of effects) {
        effectCleanups[item.index]?.()
        effectCleanups[item.index] = item.fn() ?? null
      }
      const changed = slots.length !== before.length || slots.some((v, i) => !Object.is(v, before[i]))
      if (!changed) break
    }
  }

  function findByType(type) {
    return nodes.find(node => node.type === type)
  }

  function allByType(type) {
    return nodes.filter(node => node.type === type)
  }

  function findByText(label, types) {
    return nodes.find(node => {
      if (types && !types.includes(node.type)) return false
      return textOf(node).includes(label)
    })
  }

  function byClass(cls) {
    return nodes.filter(node => typeof node.className === 'string' && node.className.split(/\s+/).includes(cls))
  }

  function switchTab(next) {
    const tabs = findByType('GlassTabs')
    assert.ok(tabs, '应保留交易管理 Tabs 切换器')
    tabs.onValueChange(next)
    render()
  }

  return {
    render,
    switchTab,
    findByType,
    allByType,
    findByText,
    byClass,
    get nodes() { return nodes },
    get writeRequests() { return submits.length },
    get clearCount() { return clearCount },
    submits,
  }
}

test('纯只读角色（auditor / 仅 finance.read / 未传权限列表）保留对账与摘要，收起全部写入入口且 writeRequests === 0', () => {
  for (const actorKey of ['readonly', 'readOnlyMinimal', 'failClosedMissing']) {
    const view = createHarness({ actor: actorKey })
    view.render()

    // 1. 顶部收起定价设置与活动设置，展示明确只读说明
    assert.equal(view.findByText('定价设置', ['GlassButtonGroupItem', 'button', 'Action']), undefined, `${actorKey} 不应显示定价设置`)
    assert.equal(view.findByText('活动设置', ['GlassButtonGroupItem', 'button', 'Action']), undefined, `${actorKey} 不应显示活动设置`)
    const headerNotice = view.byClass('pc-readonly')[0]
    assert.ok(headerNotice, `${actorKey} 顶部应显示只读说明`)
    assert.equal(headerNotice.role, 'status')
    assert.match(textOf(headerNotice), /只读权限/)

    // 2. 完整保留统计、定价与活动摘要
    assert.ok(view.findByText('已付订单', ['dt']), `${actorKey} 应保留统计摘要`)
    assert.ok(view.findByText('30 天会员', ['dt']), `${actorKey} 应保留会员定价摘要`)
    assert.ok(view.findByText('75%', ['dd']), `${actorKey} 应保留分成摘要`)
    assert.ok(view.findByText('演示首发八五折', ['span']), `${actorKey} 应保留限时活动摘要`)

    // 3. 退款审核 Tab：保留订单摘要，收起处理退款按钮，显示区级只读说明与行内只读标签
    assert.ok(view.findByText('液态玻璃卡片组件', ['b']), `${actorKey} 应保留待退款订单摘要`)
    assert.equal(view.findByText('处理退款', ['button']), undefined, `${actorKey} 不应显示处理退款按钮`)
    assert.ok(view.byClass('pc-readonly-note')[0], `${actorKey} 退款区应显示只读说明`)
    assert.equal(view.byClass('pc-readonly-tag').length, 1, `${actorKey} 待退行应显示只读标签`)

    // 4. 结算申请 Tab：保留结算摘要，收起复核按钮
    view.switchTab('payout')
    assert.ok(view.findByText('林雾', ['b']), `${actorKey} 应保留待结算记录摘要`)
    assert.ok(view.findByText('白羽', ['b']), `${actorKey} 应保留已结算记录摘要`)
    assert.equal(view.findByText('复核', ['button']), undefined, `${actorKey} 不应显示结算复核按钮`)
    assert.ok(view.byClass('pc-readonly-note')[0], `${actorKey} 结算区应显示只读说明`)
    assert.equal(view.byClass('pc-readonly-tag').length, 1, `${actorKey} 待结算行应显示只读标签`)

    // 5. 模拟订单 Tab：保留全部订单摘要，收起处理退款按钮
    view.switchTab('order')
    assert.ok(view.findByText('30 天会员方案', ['b']), `${actorKey} 应保留已付订单摘要`)
    assert.equal(view.findByText('处理退款', ['button']), undefined, `${actorKey} 模拟订单中不应显示处理退款按钮`)
    assert.ok(view.byClass('pc-readonly-note')[0])

    // 6. 优惠码 Tab：保留演示优惠码信息，收起新建/编辑/启停按钮
    view.switchTab('coupons')
    assert.ok(view.findByText('SWAN10', ['code']), `${actorKey} 应保留优惠码摘要`)
    assert.equal(view.findByText('新建优惠码', ['Action', 'button']), undefined, `${actorKey} 不应显示新建优惠码`)
    assert.equal(view.findByText('编辑', ['button']), undefined, `${actorKey} 不应显示编辑优惠码`)
    assert.equal(view.findByText('停用', ['button']), undefined, `${actorKey} 不应显示停用优惠码`)
    assert.equal(view.findByText('启用', ['button']), undefined, `${actorKey} 不应显示启用优惠码`)
    assert.ok(view.byClass('pc-readonly').some(node => textOf(node).includes('优惠码')))
    assert.equal(view.byClass('pc-readonly-tag').length, 1)

    // 7. 对账中心 Tab：完整保留对账指标与只读 CSV 导出
    view.switchTab('reconcile')
    assert.ok(view.findByText('演示对账', ['h3']), `${actorKey} 应保留对账中心`)
    assert.ok(view.findByText('金额检查通过', ['span']), `${actorKey} 应保留对账检查状态`)
    assert.ok(view.findByText('导出订单 CSV', ['GlassButtonGroupItem']), `${actorKey} 应保留只读订单导出`)
    assert.ok(view.findByText('最近模拟流水', ['h3']), `${actorKey} 应保留模拟流水`)

    // 8. 无法打开任何提交确认弹窗，且零写请求
    assert.equal(view.findByType('Dialog'), undefined, `${actorKey} 不应打开任何提交弹窗`)
    assert.equal(view.writeRequests, 0, `${actorKey} 全程不应产生任何写请求`)
  }
})

test('仅设置（finance.settings）：可调整并保存定价设置，订单/退款/结算/活动/优惠码处置入口收起并显示只读说明', () => {
  const settingsForm = {
    monthly: '39',
    monthlyDays: '30',
    yearly: '299',
    yearlyDays: '365',
    min: '12',
    max: '888',
    share: '80',
    monthlyEnabled: 'on',
    yearlyEnabled: 'on',
  }
  const view = createHarness({ actor: 'settingsOnly', formValues: settingsForm })
  view.render()

  // 顶部仅可见定价设置，隐藏需要 finance.manage 的活动设置
  const settingsButton = view.findByText('定价设置', ['GlassButtonGroupItem'])
  assert.ok(settingsButton, '仅设置角色应可见定价设置')
  assert.equal(view.findByText('活动设置', ['GlassButtonGroupItem', 'button']), undefined, '仅设置角色不应显示活动设置')

  // 打开定价设置对话框并保存
  settingsButton.onClick()
  view.render()
  assert.equal(view.findByType('Dialog')?.title, '会员定价与作者分成')
  const form = view.findByType('form')
  assert.ok(form)
  let prevented = false
  form.onSubmit({ preventDefault() { prevented = true } })
  view.render()

  assert.equal(prevented, true)
  assert.equal(view.writeRequests, 1)
  assert.equal(view.submits[0].body.action, 'settings')
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[0].body), 'finance.settings')
  assert.equal(view.submits[0].body.monthly, 3900)
  assert.equal(view.submits[0].body.share, 80)
  assert.equal(view.submits[0].notice, '新定价已保存')
  assert.equal(view.findByType('Dialog'), undefined, '保存定价后应关闭对话框')

  // 订单/退款/结算/优惠码区均收起处置按钮并展示只读说明
  assert.equal(view.findByText('处理退款', ['button']), undefined)
  assert.ok(view.byClass('pc-readonly-note')[0])
  assert.match(textOf(view.byClass('pc-readonly-note')[0]), /无退款处置权限/)

  view.switchTab('payout')
  assert.equal(view.findByText('复核', ['button']), undefined)
  assert.match(textOf(view.byClass('pc-readonly-note')[0]), /无结算处置权限/)

  view.switchTab('coupons')
  assert.equal(view.findByText('新建优惠码', ['Action', 'button']), undefined)
  assert.equal(view.findByText('编辑', ['button']), undefined)
  assert.equal(view.findByText('停用', ['button']), undefined)
  assert.ok(view.byClass('pc-readonly').some(node => textOf(node).includes('优惠码')))

  assert.equal(view.writeRequests, 1, '仅设置角色不应触发任何 finance.manage 写请求')
})

test('仅处理（finance.manage）：可处理退款/结算/活动/优惠码，定价设置收起并显示只读说明', () => {
  const view = createHarness({
    actor: 'manageOnly',
    formValues: { action: 'approve', reason: '核实为演示重复扣款，同意退回' },
  })
  view.render()

  // 顶部定价设置收起并展示简明只读说明，保留活动设置
  assert.equal(view.findByText('定价设置', ['GlassButtonGroupItem', 'button', 'Action']), undefined, '仅处理角色不应显示定价设置')
  const pricingNotice = view.byClass('pc-readonly')[0]
  assert.ok(pricingNotice, '仅处理角色应在定价设置区展示只读说明')
  assert.equal(pricingNotice.role, 'status')
  assert.match(textOf(pricingNotice), /定价设置仅只读/)
  assert.ok(view.findByText('活动设置', ['GlassButtonGroupItem']), '仅处理角色应保留活动设置')

  // 1. 退款审核处置正常
  assert.equal(view.byClass('pc-readonly-note').length, 0, '仅处理角色订单区不应显示无处置权限提示')
  const refundBtn = view.findByText('处理退款', ['button'])
  assert.ok(refundBtn)
  refundBtn.onClick()
  view.render()
  assert.equal(view.findByType('Dialog')?.title, '退款审核')
  view.findByType('form').onSubmit({ preventDefault() {} })
  view.render()
  assert.equal(view.writeRequests, 1)
  assert.deepEqual({ ...view.submits[0].body }, {
    action: 'approve',
    reason: '核实为演示重复扣款，同意退回',
    type: 'refund',
    id: 'ord-refund-0001',
  })
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[0].body), 'finance.manage')
  assert.equal(view.findByType('Dialog'), undefined)

  // 2. 结算申请复核正常
  view.switchTab('payout')
  const payoutBtn = view.findByText('复核', ['button'])
  assert.ok(payoutBtn)
  payoutBtn.onClick()
  view.render({ formValues: { action: 'deny', reason: '演示凭证待补充' } })
  assert.equal(view.findByType('Dialog')?.title, '结算申请')
  view.findByType('form').onSubmit({ preventDefault() {} })
  view.render()
  assert.equal(view.writeRequests, 2)
  assert.deepEqual({ ...view.submits[1].body }, {
    action: 'deny',
    reason: '演示凭证待补充',
    type: 'payout',
    id: 'pay-pending-0001',
  })
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[1].body), 'finance.manage')

  // 3. 优惠码新建与启停正常
  view.switchTab('coupons')
  const newCouponBtn = view.findByText('新建优惠码', ['Action'])
  assert.ok(newCouponBtn)
  newCouponBtn.click()
  view.render({
    formValues: {
      code: 'GLASS20',
      scope: 'all',
      value: '20',
      min: '10',
      maxUses: '50',
      perBuyer: '1',
      starts: '',
      ends: '',
      active: 'on',
      note: '测试优惠码',
    },
  })
  assert.equal(view.findByType('Dialog')?.title, '新建演示优惠码')
  view.findByType('form').onSubmit({ preventDefault() {} })
  view.render()
  assert.equal(view.writeRequests, 3)
  assert.equal(view.submits[2].body.action, 'couponSave')
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[2].body), 'finance.manage')

  const toggleBtn = view.findByText('停用', ['button'])
  assert.ok(toggleBtn)
  toggleBtn.onClick()
  assert.equal(view.writeRequests, 4)
  assert.deepEqual({ ...view.submits[3].body }, { action: 'couponToggle', id: 'cp-0001', active: false })
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[3].body), 'finance.manage')

  // 4. 活动设置正常
  view.findByText('活动设置', ['GlassButtonGroupItem']).onClick()
  view.render({
    formValues: {
      enabled: 'on',
      scope: 'all',
      value: '15',
      min: '0',
      starts: '',
      ends: '',
      label: '演示秋季折扣',
    },
  })
  assert.equal(view.findByType('Dialog')?.title, '限时优惠活动')
  view.findByType('form').onSubmit({ preventDefault() {} })
  view.render()
  assert.equal(view.writeRequests, 5)
  assert.equal(view.submits[4].body.action, 'campaign')
  assert.equal(requiredPermission('PATCH', '/api/admin/business', view.submits[4].body), 'finance.manage')
})

test('站长（owner）与财务全权限保留完整定价设置、活动、优惠码与退款/结算处置功能不退化', () => {
  for (const actorKey of ['owner', 'finance']) {
    const view = createHarness({ actor: actorKey })
    view.render()

    assert.ok(view.findByText('定价设置', ['GlassButtonGroupItem']), `${actorKey} 应可见定价设置`)
    assert.ok(view.findByText('活动设置', ['GlassButtonGroupItem']), `${actorKey} 应可见活动设置`)
    assert.equal(view.byClass('pc-readonly').length, 0, `${actorKey} 不应出现只读限制提示`)
    assert.equal(view.byClass('pc-readonly-note').length, 0, `${actorKey} 订单区不应出现只读限制提示`)

    // 定价设置提交
    view.findByText('定价设置', ['GlassButtonGroupItem']).onClick()
    view.render({
      formValues: {
        monthly: '29', monthlyDays: '30', yearly: '249', yearlyDays: '365',
        min: '9', max: '999', share: '75', monthlyEnabled: 'on', yearlyEnabled: 'on',
      },
    })
    assert.equal(view.findByType('Dialog')?.title, '会员定价与作者分成')
    view.findByType('form').onSubmit({ preventDefault() {} })
    view.render()
    assert.equal(view.writeRequests, 1)
    assert.equal(view.submits[0].body.action, 'settings')

    // 退款处理提交
    view.findByText('处理退款', ['button']).onClick()
    view.render({ formValues: { action: 'approve', reason: '站长复核通过' } })
    assert.equal(view.findByType('Dialog')?.title, '退款审核')
    view.findByType('form').onSubmit({ preventDefault() {} })
    view.render()
    assert.equal(view.writeRequests, 2)
    assert.equal(view.submits[1].body.type, 'refund')

    // 结算复核提交
    view.switchTab('payout')
    view.findByText('复核', ['button']).onClick()
    view.render({ formValues: { action: 'approve', reason: '站长核准演示结算' } })
    assert.equal(view.findByType('Dialog')?.title, '结算申请')
    view.findByType('form').onSubmit({ preventDefault() {} })
    view.render()
    assert.equal(view.writeRequests, 3)
    assert.equal(view.submits[2].body.type, 'payout')

    // 优惠码管理与对账中心均完整可见
    view.switchTab('coupons')
    assert.ok(view.findByText('新建优惠码', ['Action']))
    assert.ok(view.findByText('编辑', ['button']))
    assert.ok(view.findByText('停用', ['button']))
    view.switchTab('reconcile')
    assert.ok(view.findByText('演示对账', ['h3']))
  }
})

test('权限动态降权保护：打开定价设置对话框后失去 finance.settings 立即撤下对话框，二次守卫阻止越权提交且恢复权限后不复活', () => {
  for (const targetActor of ['manageOnly', 'readonly']) {
    const view = createHarness({
      actor: 'owner',
      formValues: {
        monthly: '59', monthlyDays: '30', yearly: '499', yearlyDays: '365',
        min: '9', max: '999', share: '90', monthlyEnabled: 'on', yearlyEnabled: 'on',
      },
    })
    view.render()

    view.findByText('定价设置', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '会员定价与作者分成')
    const staleSubmit = view.findByType('form').onSubmit

    // 动态降权失去 finance.settings
    view.render({ actor: targetActor })
    assert.equal(view.findByType('Dialog'), undefined, `降权为 ${targetActor} 后定价设置对话框必须立即撤下`)
    assert.equal(view.findByType('form'), undefined)
    assert.ok(view.byClass('pc-readonly')[0], `降权为 ${targetActor} 后顶部应立即展示只读提示`)

    // 即使旧提交回调被触发，二次守卫立即拦截且 writeRequests === 0
    let prevented = false
    staleSubmit({ preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 0, `降权为 ${targetActor} 后越权保存定价必须被拦截`)

    // 后续切回 owner 时，已清理的过期对话框不会复活
    view.render({ actor: 'owner' })
    assert.equal(view.findByType('Dialog'), undefined, '恢复站长权限后已清理的定价对话框不应自动重弹')
  }
})

test('权限动态降权保护：打开退款/结算/活动/优惠码对话框或持有停用回调后失去 finance.manage 立即撤下对话框并阻止全部提交', () => {
  for (const targetActor of ['settingsOnly', 'readonly']) {
    const view = createHarness({
      actor: 'owner',
      formValues: { action: 'approve', reason: '不应越权提交' },
    })
    view.render()

    // 1. 退款审核对话框降权撤下 + 二次守卫
    view.findByText('处理退款', ['button']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '退款审核')
    const staleRefundSubmit = view.findByType('form').onSubmit

    view.render({ actor: targetActor })
    assert.equal(view.findByType('Dialog'), undefined, `降权为 ${targetActor} 后退款审核对话框必须立即撤下`)
    let refundPrevented = false
    staleRefundSubmit({ preventDefault() { refundPrevented = true } })
    assert.equal(refundPrevented, true)
    assert.equal(view.writeRequests, 0)

    view.render({ actor: 'owner' })
    assert.equal(view.findByType('Dialog'), undefined, '恢复站长权限后已清理的退款对话框不应复活')

    // 2. 结算申请复核对话框降权撤下 + 二次守卫
    view.switchTab('payout')
    view.findByText('复核', ['button']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '结算申请')
    const stalePayoutSubmit = view.findByType('form').onSubmit

    view.render({ actor: targetActor })
    assert.equal(view.findByType('Dialog'), undefined, `降权为 ${targetActor} 后结算复核对话框必须立即撤下`)
    let payoutPrevented = false
    stalePayoutSubmit({ preventDefault() { payoutPrevented = true } })
    assert.equal(payoutPrevented, true)
    assert.equal(view.writeRequests, 0)

    // 3. 活动设置对话框降权撤下 + 二次守卫
    view.render({
      actor: 'owner',
      formValues: { enabled: 'on', scope: 'all', value: '20', min: '0', starts: '', ends: '', label: '过期活动提交' },
    })
    view.findByText('活动设置', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '限时优惠活动')
    const staleCampaignSubmit = view.findByType('form').onSubmit

    view.render({ actor: targetActor })
    assert.equal(view.findByType('Dialog'), undefined, `降权为 ${targetActor} 后活动设置对话框必须立即撤下`)
    let campaignPrevented = false
    staleCampaignSubmit({ preventDefault() { campaignPrevented = true } })
    assert.equal(campaignPrevented, true)
    assert.equal(view.writeRequests, 0)

    // 4. 优惠码对话框与启停按钮降权撤下 + 二次守卫
    view.render({
      actor: 'owner',
      formValues: {
        code: 'STALE99', scope: 'all', value: '15', min: '0', maxUses: '10',
        perBuyer: '1', starts: '', ends: '', active: 'on', note: '',
      },
    })
    view.switchTab('coupons')
    const staleToggleClick = view.findByText('停用', ['button']).onClick
    view.findByText('编辑', ['button']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '编辑演示优惠码')
    const staleCouponSubmit = view.findByType('form').onSubmit

    view.render({ actor: targetActor })
    assert.equal(view.findByType('Dialog'), undefined, `降权为 ${targetActor} 后优惠码对话框必须立即撤下`)
    let couponPrevented = false
    staleCouponSubmit({ preventDefault() { couponPrevented = true } })
    staleToggleClick()
    assert.equal(couponPrevented, true)
    assert.equal(view.writeRequests, 0, `降权为 ${targetActor} 后所有过期写操作均必须确保 writeRequests === 0`)

    view.render({ actor: 'owner' })
    assert.equal(view.findByType('Dialog'), undefined, '恢复站长权限后已清理的优惠码对话框不应复活')
  }
})
