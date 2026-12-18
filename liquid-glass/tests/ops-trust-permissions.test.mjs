import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { ROLE_CATALOG } from '../../prototype/src/ops-roles.mjs'

const source = readFileSync(new URL('../src/site/ops/trust.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'trust.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

const ROLES = {
  owner: { id: 'owner', label: '站长', owner: true, permissions: ['*'] },
  ...Object.fromEntries(ROLE_CATALOG.map(role => [
    role.id,
    { id: role.id, label: role.label, owner: false, permissions: [...role.permissions] },
  ])),
  reviewReadOnly: { id: 'reviewReadOnly', label: '仅 review.read', owner: false, permissions: ['review.read'] },
}

const MANAGE_ROLES = ['owner', 'editor', 'reviewer']
const READONLY_ROLES = ['auditor', 'reviewReadOnly']

function makeBadgesData() {
  return {
    items: [
      {
        updated: 1_730_000_000_000,
        status: 'pending',
        profile: { handle: 'linwu', nickname: '林雾', avatar: '' },
        proof: 'https://example.com/proof/linwu',
        note: '附个人官网与多件原创作品证明',
        reason: '',
        self: false,
      },
      {
        updated: 1_730_100_000_000,
        status: 'approved',
        profile: { handle: 'qinghe', nickname: '清禾', avatar: '' },
        proof: 'https://example.com/proof/qinghe',
        note: '设计系统作者主页认证',
        reason: '已核对官网域名与署名一致',
        self: false,
      },
      {
        updated: 1_730_200_000_000,
        status: 'rejected',
        profile: { handle: 'moshan', nickname: '墨山', avatar: '' },
        proof: 'https://example.com/proof/moshan',
        note: '首次提交认证申请',
        reason: '请补充主页与站内账号的双向验证链接',
        self: false,
      },
      {
        updated: 1_730_300_000_000,
        status: 'pending',
        profile: { handle: 'myself', nickname: '本人测试号', avatar: '' },
        proof: 'https://example.com/proof/myself',
        note: '本人提交的认证申请',
        reason: '',
        self: true,
      },
    ],
  }
}

function makeClaimsData() {
  return {
    items: [
      {
        id: 'case-open-10000001',
        kind: 'copyright',
        subject: '涉嫌搬运未署名玻璃卡片源码',
        work: 'work-101',
        sent: 1_730_000_000_000,
        evidence: 'https://example.com/evidence/copyright-1',
        detail: '原仓库提交记录早于站内发布时间三个月，且未保留 MIT 许可声明。',
        closed: null,
        resolution: '',
        outcome: '',
        self: false,
        timeline: [
          { state: 'received', actor: 'member', note: '申请人提交版权投诉与原仓举证链接', time: 1_730_000_000_000 },
        ],
        resource: {
          title: '折射导航卡片',
          edition: 3,
          visible: true,
          path: '/components/work-101',
        },
      },
      {
        id: 'case-appeal-10000002',
        kind: 'appeal',
        subject: '补充原仓授权后的恢复上架申诉',
        work: 'work-102',
        sent: 1_730_050_000_000,
        evidence: 'https://example.com/evidence/appeal-2',
        detail: '已补齐原作者书面授权与完整许可文件，申请恢复展示。',
        closed: null,
        resolution: '',
        outcome: '',
        self: false,
        timeline: [
          { state: 'received', actor: 'member', note: '提交反证与授权文件链接', time: 1_730_050_000_000 },
        ],
        resource: {
          title: '液态标签栏',
          edition: 2,
          visible: false,
          path: '/components/work-102',
        },
      },
      {
        id: 'case-self-10000003',
        kind: 'privacy',
        subject: '涉及本人的个人数据核查请求',
        work: '',
        sent: 1_730_060_000_000,
        evidence: 'https://example.com/evidence/self-3',
        detail: '涉及当前登录账号的申诉记录。',
        closed: null,
        resolution: '',
        outcome: '',
        self: true,
        timeline: [
          { state: 'received', actor: 'member', note: '申请已提交', time: 1_730_060_000_000 },
        ],
      },
      {
        id: 'case-closed-10000004',
        kind: 'copyright',
        subject: '历史已结案版权核查记录',
        work: 'work-104',
        sent: 1_729_000_000_000,
        evidence: 'https://example.com/evidence/closed-4',
        detail: '历史投诉证据正文，供只读审计复核。',
        closed: 1_729_500_000_000,
        resolution: '双方已补充署名并达成一致，答复结案。',
        outcome: 'answer',
        self: false,
        timeline: [
          { state: 'received', actor: 'member', note: '申请已提交', time: 1_729_000_000_000 },
          { state: 'answered', actor: 'staff', note: '双方已补充署名并达成一致，答复结案。', time: 1_729_500_000_000 },
        ],
        resource: {
          title: '光学滑块组件',
          edition: 5,
          visible: true,
          path: '/components/work-104',
        },
      },
    ],
  }
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (Array.isArray(node.children)) return node.children.map(textOf).join('')
  return ''
}

function createHarness(viewName, { role = 'owner', data, formValues = {} } = {}) {
  let nodes = []
  const slots = []
  const effectDeps = []
  const effectCleanups = []
  const pendingEffects = []
  const submits = []
  let clearCount = 0
  let cursor = 0
  let currentRole = ROLES[role]
  let currentData = data ?? (viewName === 'Badges' ? makeBadgesData() : makeClaimsData())
  let currentFields = formValues

  const context = {
    Object,
    Promise,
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
    useDesk(_props, part) {
      return {
        data: currentData,
        failed: false,
        wait: { type: 'wait' },
        busy: false,
        issue: null,
        clear() { clearCount++ },
        retry() {},
        submit(body, notice, done) {
          submits.push({ part, body, notice })
          done?.()
          return Promise.resolve()
        },
      }
    },
    fields(event) {
      event?.preventDefault?.()
      return { ...currentFields }
    },
    dateTime: ts => `ts:${ts}`,
    fragment: 'fragment',
    GlassButton: 'GlassButton',
    GlassTabs: 'GlassTabs',
    SwanSelect: 'SwanSelect',
    Icon: 'Icon',
    Photo: 'Photo',
    Dialog: 'Dialog',
    FormActions: 'FormActions',
    Pill: 'Pill',
    None: 'None',
    ViewLink: 'ViewLink',
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      const node = {
        ...(props ?? {}),
        type,
        children: flat,
      }
      if (typeof type === 'function') {
        return type({ ...(props ?? {}), children: flat })
      }
      nodes.push(node)
      return node
    },
  }

  script.runInNewContext(context)

  function render(options = {}) {
    if (options.role) currentRole = ROLES[options.role]
    if (options.data) currentData = options.data
    if (options.formValues) currentFields = options.formValues
    for (let pass = 0; pass < 3; pass++) {
      nodes = []
      cursor = 0
      pendingEffects.length = 0
      context[viewName]({
        account: 'acct-' + currentRole.id,
        owner: currentRole.owner,
        permissions: currentRole.permissions,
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

  const findByType = type => nodes.find(node => node.type === type)
  const allByType = type => nodes.filter(node => node.type === type)
  const findByText = (label, types) => nodes.find(node => {
    if (types && !types.includes(node.type)) return false
    return textOf(node).includes(label)
  })
  const byClass = cls => nodes.filter(node => typeof node.className === 'string' && node.className.split(/\s+/).includes(cls))

  return {
    render,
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

test('认证视图（Badges）：只读角色保留记录、证据、审核历史与筛选，不渲染任何处置入口与表单且零写请求', () => {
  for (const roleId of READONLY_ROLES) {
    const view = createHarness('Badges', { role: roleId })
    view.render()

    // 保留完整记录、证据外链与历史审核结论
    assert.ok(view.findByText('林雾', ['ViewLink']), `${roleId} 应可见待审申请人主页链接`)
    assert.ok(view.findByText('清禾', ['ViewLink']), `${roleId} 应可见已认证申请人主页链接`)
    assert.ok(view.findByText('墨山', ['ViewLink']), `${roleId} 应可见未通过申请人主页链接`)
    const proofLinks = view.allByType('ViewLink').filter(node => textOf(node).includes('查看证明材料'))
    assert.equal(proofLinks.length, 4, `${roleId} 应保留全部证明材料查看链接`)
    assert.ok(view.findByText('已核对官网域名与署名一致', ['p']), `${roleId} 应保留已认证审核意见历史`)
    assert.ok(view.findByText('请补充主页与站内账号的双向验证链接', ['p']), `${roleId} 应保留未通过审核意见历史`)

    // 明确只读说明（role="status"）与行内只读标签
    const statusNotice = view.byClass('pm-readonly')[0]
    assert.ok(statusNotice, `${roleId} 应显示只读说明`)
    assert.equal(statusNotice.role, 'status')
    assert.ok(textOf(statusNotice).includes('只读权限'))
    assert.equal(view.byClass('pm-readonly-tag').length, 4, `${roleId} 原处置区应以只读标签替代处置按钮`)

    // 处置按钮与表单 DOM 完全不存在（键盘 Tab 不可达）
    assert.equal(view.findByText('通过认证', ['button']), undefined, `${roleId} 不应渲染通过认证按钮`)
    assert.equal(view.findByText('退回', ['button']), undefined, `${roleId} 不应渲染退回按钮`)
    assert.equal(view.findByText('撤销认证', ['button']), undefined, `${roleId} 不应渲染撤销认证按钮`)
    assert.equal(view.findByType('Dialog'), undefined, `${roleId} 不应渲染处置弹窗`)
    assert.equal(view.findByType('form'), undefined, `${roleId} 不应渲染处置表单`)
    assert.equal(view.findByType('textarea'), undefined, `${roleId} 不应渲染审核意见框`)
    assert.equal(view.findByType('FormActions'), undefined, `${roleId} 不应渲染提交操作区`)
    assert.deepEqual(
      view.nodes.filter(node => ['button', 'input', 'textarea', 'select', 'form', 'FormActions'].includes(node.type)),
      [],
      `${roleId} 认证视图不应存在任何可聚焦的处置按钮或表单控件`,
    )

    // 状态筛选切换及返回全部路径正常，不触发写请求
    const tabs = view.findByType('GlassTabs')
    assert.ok(tabs)
    tabs.onValueChange('rejected')
    view.render()
    assert.ok(view.findByText('墨山', ['ViewLink']))
    assert.equal(view.findByText('林雾', ['ViewLink']), undefined)
    tabs.onValueChange('all')
    view.render()
    assert.ok(view.findByText('林雾', ['ViewLink']))
    assert.equal(view.writeRequests, 0, `${roleId} 认证视图全程写请求必须为 0`)
  }
})

test('认证视图（Badges）：站长、内容编辑、审核员均具备 trust.manage，处置流程不退化', () => {
  for (const roleId of MANAGE_ROLES) {
    const view = createHarness('Badges', {
      role: roleId,
      formValues: { reason: '已核验主页署名与代表作品' },
    })
    view.render()

    assert.equal(view.byClass('pm-readonly').length, 0, `${roleId} 不应显示只读说明`)
    assert.ok(view.findByText('需他人复核', ['small']), `${roleId} 本人申请仍应保留需他人复核限制`)

    const approveBtn = view.findByText('通过认证', ['button'])
    const rejectBtn = view.findByText('退回', ['button'])
    const revokeBtn = view.findByText('撤销认证', ['button'])
    assert.ok(approveBtn && rejectBtn && revokeBtn, `${roleId} 应可见完整认证处置按钮`)

    approveBtn.onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '通过认证')
    assert.ok(view.findByType('textarea'))
    assert.equal(view.findByType('FormActions')?.confirm, '通过认证')

    let prevented = false
    view.findByType('form').onSubmit({ preventDefault() { prevented = true } })
    view.render()

    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 1)
    assert.equal(view.submits[0].part, 'badges')
    assert.deepEqual({ ...view.submits[0].body }, {
      reason: '已核验主页署名与代表作品',
      action: 'approve',
      handle: 'linwu',
      updated: 1_730_000_000_000,
    })
    assert.equal(view.submits[0].notice, '认证结果已送达消息中心')
    assert.equal(view.findByType('Dialog'), undefined, '提交后应自动收起处置弹窗')
  }
})

test('认证视图（Badges）：打开处置表单后动态降权，立即收起表单且强行触发提交回调 writeRequests === 0', () => {
  for (const fromRole of MANAGE_ROLES) {
    const view = createHarness('Badges', {
      role: fromRole,
      formValues: { reason: '越权提交测试' },
    })
    view.render()

    view.findByText('退回', ['button']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '退回申请')
    const staleSubmit = view.findByType('form').onSubmit

    // 动态降权为只读审计
    view.render({ role: 'auditor' })
    assert.equal(view.findByType('Dialog'), undefined, `${fromRole} 降权后认证处置弹窗应立即收起`)
    assert.equal(view.findByType('form'), undefined)
    assert.equal(view.findByType('textarea'), undefined)
    assert.equal(view.findByType('FormActions'), undefined)
    assert.equal(view.byClass('pm-readonly')[0]?.role, 'status')

    // 强行触发旧提交回调，二次守卫拦截
    let prevented = false
    staleSubmit({ preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 0, `${fromRole} 降权后强行提交写请求必须为 0`)

    // 切回有权限角色时，旧确认态已清空，不会自动重弹
    view.render({ role: fromRole })
    assert.equal(view.findByType('Dialog'), undefined, '重新恢复权限后过期处置弹窗不应复活')
  }
})

test('版权/申诉视图（Claims）：只读角色保留记录、证据、处理历史与返回路径，处置表单 DOM 不存在且零写请求', () => {
  for (const roleId of READONLY_ROLES) {
    const view = createHarness('Claims', { role: roleId })
    view.render()

    // 头部保留公开处理说明与明确只读状态
    assert.ok(view.findByText('公开处理说明', ['ViewLink']))
    const headerNotice = view.byClass('pm-readonly')[0]
    assert.ok(headerNotice, `${roleId} 头部应展示只读说明`)
    assert.equal(headerNotice.role, 'status')

    // 列表所有入口均显示“查看详情”，不显示“处理请求”
    assert.equal(view.findByText('处理请求', ['button']), undefined, `${roleId} 不应看到处理请求入口`)
    const detailButtons = view.allByType('button').filter(node => textOf(node).includes('查看详情'))
    assert.equal(detailButtons.length, 3, `${roleId} 待处理列表每项都应可进入只读详情`)

    // 打开待处理版权投诉详情：保留正文、涉及作品、举证链接与处理历史
    detailButtons[0].onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '版权投诉')
    assert.ok(view.findByText('涉嫌搬运未署名玻璃卡片源码', ['b']))
    assert.ok(view.findByText('原仓库提交记录早于站内发布时间三个月', ['p']))
    assert.ok(view.findByText('折射导航卡片', ['ViewLink']), `${roleId} 应保留作品查看链接`)
    assert.ok(view.findByText('查看举证链接', ['ViewLink']), `${roleId} 应保留举证链接`)
    assert.ok(view.findByText('处理历史', ['span']), `${roleId} 应保留处理历史区域`)
    assert.ok(view.findByText('申请人提交版权投诉与原仓举证链接', ['p']), `${roleId} 应保留时间线记录`)

    // 原处置区显示明确只读说明（role="status"），处置表单 DOM 完全不存在（键盘 Tab 不可达）
    const dispositionNotice = view.byClass('pm-readonly-note')[0]
    assert.ok(dispositionNotice, `${roleId} 原处置区应展示明确只读说明`)
    assert.equal(dispositionNotice.role, 'status')
    assert.ok(textOf(dispositionNotice).includes('只读权限'))
    assert.equal(view.findByType('form'), undefined, `${roleId} 不应渲染处置表单`)
    assert.equal(view.findByType('textarea'), undefined, `${roleId} 不应渲染处理意见框`)
    assert.equal(view.findByType('FormActions'), undefined, `${roleId} 不应渲染确认提交按钮`)
    assert.equal(
      view.allByType('SwanSelect').find(node => node.name === 'action'),
      undefined,
      `${roleId} 不应渲染处理方式下拉框`,
    )
    const dialogInteractive = []
    const walk = node => {
      if (!node || typeof node !== 'object') return
      if (['form', 'input', 'textarea', 'select', 'FormActions', 'SwanSelect', 'button', 'GlassButton'].includes(node.type)) {
        dialogInteractive.push(node)
      }
      if (Array.isArray(node.children)) node.children.forEach(walk)
    }
    walk(view.findByType('Dialog'))
    assert.deepEqual(
      dialogInteractive.map(node => `${node.type}:${textOf(node).trim()}`),
      ['GlassButton:返回列表'],
      `${roleId} 申诉详情弹窗内除返回路径与证据外链外不应存在其他可聚焦控件`,
    )

    // 返回路径可用：点击“返回列表”回到列表
    const backBtn = view.findByText('返回列表', ['GlassButton'])
    assert.ok(backBtn, `${roleId} 应提供明确的返回列表路径`)
    backBtn.onClick()
    view.render()
    assert.equal(view.findByType('Dialog'), undefined, '点击返回列表后应关闭详情弹窗')

    // 切换到“已处理”查看历史结案详情与结论，再通过弹窗关闭返回
    const stateTabs = view.findByType('GlassTabs')
    stateTabs.onValueChange('closed')
    view.render()
    assert.ok(view.findByText('历史已结案版权核查记录', ['b']))
    view.findByText('查看详情', ['button']).onClick()
    view.render()
    assert.ok(view.findByText('双方已补充署名并达成一致，答复结案。', ['p']))
    assert.ok(view.findByText('查看举证链接', ['ViewLink']))
    assert.equal(view.findByType('form'), undefined)
    view.findByType('Dialog').onClose()
    view.render()
    assert.equal(view.findByType('Dialog'), undefined)

    // 类型筛选与返回全部不触发写请求
    const kindSelect = view.findByType('SwanSelect')
    kindSelect.onValueChange('appeal')
    view.render()
    kindSelect.onValueChange('all')
    stateTabs.onValueChange('open')
    view.render()

    assert.equal(view.writeRequests, 0, `${roleId} 版权/申诉视图全程写请求必须为 0`)
  }
})

test('版权/申诉视图（Claims）：站长、内容编辑、审核员均具备 trust.manage，处置流程不退化', () => {
  for (const roleId of MANAGE_ROLES) {
    const view = createHarness('Claims', {
      role: roleId,
      formValues: { action: 'answer', reason: '已核对原始提交记录并通知相关方处理。' },
    })
    view.render()

    assert.equal(view.byClass('pm-readonly').length, 0, `${roleId} 不应显示只读说明`)
    const handleBtn = view.findByText('处理请求', ['button'])
    assert.ok(handleBtn, `${roleId} 待处理非本人记录应显示处理请求按钮`)

    handleBtn.onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '版权投诉')
    assert.ok(view.findByText('查看举证链接', ['ViewLink']))
    assert.ok(view.findByType('form'))
    assert.ok(view.allByType('SwanSelect').find(node => node.name === 'action'))
    assert.ok(view.findByType('textarea'))
    assert.equal(view.findByType('FormActions')?.confirm, '确认并通知')
    assert.equal(view.byClass('pm-readonly-note').length, 0)

    let prevented = false
    view.findByType('form').onSubmit({ preventDefault() { prevented = true } })
    view.render()

    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 1)
    assert.equal(view.submits[0].part, 'cases')
    assert.deepEqual({ ...view.submits[0].body }, {
      action: 'answer',
      reason: '已核对原始提交记录并通知相关方处理。',
      id: 'case-open-10000001',
      edition: 3,
    })
    assert.equal(view.submits[0].notice, '请求已处理')
    assert.equal(view.findByType('Dialog'), undefined, '处置完成后应关闭弹窗')
  }
})

test('版权/申诉视图（Claims）：打开处置表单后动态降权，立即收起表单、保留证据并二次守卫写请求为 0', () => {
  for (const fromRole of MANAGE_ROLES) {
    const view = createHarness('Claims', {
      role: fromRole,
      formValues: { action: 'hide', reason: '降权后不应发出的下架操作' },
    })
    view.render()

    view.findByText('处理请求', ['button']).onClick()
    view.render()
    assert.ok(view.findByType('form'), `${fromRole} 打开待处理申诉时应可见处置表单`)
    const staleSubmit = view.findByType('form').onSubmit

    // 动态降权为只读审计
    view.render({ role: 'auditor' })

    // 处置表单立即从 DOM 移除，证据与处理历史保留，原处置区展示 role="status" 只读说明与返回路径
    assert.equal(view.findByType('form'), undefined, `${fromRole} 降权后处置表单应立即收起`)
    assert.equal(view.findByType('textarea'), undefined, `${fromRole} 降权后意见框应立即移除`)
    assert.equal(view.findByType('FormActions'), undefined, `${fromRole} 降权后提交区应立即移除`)
    assert.equal(view.allByType('SwanSelect').find(node => node.name === 'action'), undefined)
    assert.ok(view.findByText('查看举证链接', ['ViewLink']), '降权后仍应保留证据查看')
    assert.ok(view.findByText('处理历史', ['span']), '降权后仍应保留处理历史')
    assert.equal(view.byClass('pm-readonly-note')[0]?.role, 'status')
    assert.ok(view.findByText('返回列表', ['GlassButton']), '降权后应提供返回列表按钮')

    // 强行触发旧提交回调，二次守卫阻止发出任何写请求
    let prevented = false
    staleSubmit({ preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 0, `${fromRole} 降权后强行提交写请求必须为 0`)

    // 点击返回列表正常退出详情
    view.findByText('返回列表', ['GlassButton']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog'), undefined)
    assert.equal(view.writeRequests, 0)
  }
})
