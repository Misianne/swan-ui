import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { ROLE_CATALOG } from '../../prototype/src/ops-roles.mjs'

const source = readFileSync(new URL('../src/site/ops/curation.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'curation.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

const ROLES = {
  owner: { id: 'owner', label: '站长', owner: true, permissions: ['*'] },
  ...Object.fromEntries(ROLE_CATALOG.map(role => [
    role.id,
    { id: role.id, label: role.label, owner: false, permissions: [...role.permissions] },
  ])),
}

const EDITABLE_ROLES = ['owner', 'editor']
const READONLY_ROLES = ['reviewer', 'finance', 'support', 'auditor']

function makeBoard(overrides = {}) {
  return {
    channels: [
      {
        id: 'shadcn',
        name: 'shadcn/ui',
        url: 'https://ui.shadcn.com',
        active: 1,
        auto: 1,
        feed: 'shadcn',
        checked: 1_730_000_000_000,
        lastError: '',
        total: 12,
      },
    ],
    items: [
      {
        id: 'cand-1',
        channel: 'shadcn',
        title: 'Button Group',
        source: 'https://ui.shadcn.com/docs/components/button-group',
        category: 'controls',
        note: '分层按钮组示例',
        work: '',
      },
    ],
    page: 1,
    total: 1,
    picks: [
      { work: 'w-1', title: '折射卡片', online: true, note: '层次克制' },
    ],
    results: [
      { id: 'w-2', title: '玻璃导航', path: '/components/w-2', author: '林雾', source: '21st' },
    ],
    comments: [
      {
        id: 'c-1',
        work: 'w-1',
        workTitle: '折射卡片',
        owner: 'u-1',
        parent: '',
        body: '效果流畅',
        created: 1_730_000_000_000,
        updated: 1_730_000_000_000,
        state: 'visible',
        reason: '',
        reports: 0,
        author: { handle: 'lin', nickname: '林雾' },
      },
    ],
    commentReports: [],
    workReports: [],
    collections: [],
    challenges: [
      {
        id: 'ch-1',
        owner: 'owner-1',
        ownerProfile: { handle: 'owner', nickname: '站长' },
        title: '折射交互周挑战',
        brief: '探索自然光学层次',
        rules: '原创公开作品',
        theme: 'Liquid Glass',
        state: 'open',
        starts: 1_730_000_000_000,
        ends: 1_735_000_000_000,
        featured: 0,
        created: 1_730_000_000_000,
        updated: 1_730_000_000_000,
        published: 1_730_000_000_000,
        entries: 0,
        pending: 0,
      },
    ],
    entries: [],
    moderation: { comments: 1, commentReports: 0, workReports: 0, collections: 0, entries: 0 },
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

function createHarness({ role = 'owner', tab = 'curate', formValues = {} } = {}) {
  let nodes = []
  const slots = []
  const effectDeps = []
  const effectCleanups = []
  const pendingEffects = []
  const submits = []
  const queries = []
  let cursor = 0
  let currentRole = ROLES[role]
  let currentTab = tab
  let currentFields = formValues
  let board = makeBoard()

  const document = {
    body: { tagName: 'BODY' },
    activeElement: null,
    getElementById(id) {
      return nodes.find(node => node.id === id) ?? null
    },
  }
  document.activeElement = document.body

  const context = {
    document,
    URL,
    URLSearchParams,
    Date,
    Promise,
    requestAnimationFrame() {},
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
    useId: () => 'curate-perm',
    useEffect(fn, deps) {
      const index = cursor++
      const prev = effectDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      effectDeps[index] = deps
      if (changed) pendingEffects.push({ index, fn })
    },
    useDesk(_props, _part, params) {
      queries.push(params)
      return {
        data: board,
        failed: false,
        wait: { type: 'wait' },
        busy: false,
        issue: null,
        clear() {},
        retry() {},
        submit(body, notice, done) {
          submits.push({ body, notice })
          done?.()
          return Promise.resolve()
        },
      }
    },
    fields(event) {
      event?.preventDefault?.()
      return { ...currentFields }
    },
    categories: { controls: { zh: '控件' }, other: { zh: '其他' } },
    dateTime: () => '2026/12/18 12:00',
    imageData: async () => 'data:image/png;base64,ok',
    fragment: 'fragment',
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    SwanSelect: 'SwanSelect',
    DeskSearch: 'DeskSearch',
    PageTurn: 'PageTurn',
    Batch: 'Batch',
    Icon: 'Icon',
    Action: 'Action',
    Dialog: 'Dialog',
    FormActions: 'FormActions',
    Pill: 'Pill',
    None: 'None',
    Toggle: 'Toggle',
    ViewLink: 'ViewLink',
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      const node = {
        type,
        ...(props ?? {}),
        children: flat,
        matches(selector) { return selector === ':enabled' && !this.disabled },
        focus() { document.activeElement = this },
      }
      if (props?.ref) props.ref.current = node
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
    if (options.tab) currentTab = options.tab
    if (options.board) board = options.board
    if (options.formValues) currentFields = options.formValues
    for (let pass = 0; pass < 3; pass++) {
      nodes = []
      cursor = 0
      pendingEffects.length = 0
      context.Curate({
        account: 'acct-' + currentRole.id,
        owner: currentRole.owner,
        permissions: currentRole.permissions,
        refresh: 0,
        changed() {},
        notify() {},
        tab: currentTab,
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

  return {
    render,
    findByType,
    allByType,
    findByText,
    byClass,
    get nodes() { return nodes },
    get writeRequests() { return submits.length },
    submits,
    queries,
  }
}

test('6 种模拟运营角色在候选池中严格按 content.edit 区分读写入口，且只读角色保留浏览与筛选', () => {
  for (const roleId of READONLY_ROLES) {
    const view = createHarness({ role: roleId, tab: 'curate' })
    view.render()

    // 隐藏新增与编辑写入口
    assert.equal(view.findByText('添加候选', ['GlassButtonGroupItem', 'button']), undefined, `${roleId} 不应显示添加候选`)
    assert.equal(view.findByText('批量添加', ['GlassButtonGroupItem', 'button']), undefined, `${roleId} 不应显示批量添加`)
    assert.equal(view.findByText('整理送审', ['button']), undefined, `${roleId} 不应显示整理送审`)
    assert.equal(view.findByText('忽略', ['button']), undefined, `${roleId} 不应显示忽略按钮`)
    assert.equal(view.findByType('Dialog'), undefined, `${roleId} 不应打开保存弹窗`)
    assert.equal(view.findByType('Batch'), undefined, `${roleId} 不应打开批量弹窗`)

    // 原操作区展示简明只读说明与行内只读标签
    const notice = view.byClass('pm-readonly')[0]
    assert.ok(notice, `${roleId} 应在原操作区展示只读说明`)
    assert.equal(notice.role, 'status')
    assert.ok(textOf(notice).includes('只读权限'), `${roleId} 只读说明应清晰提示只读权限`)
    assert.equal(view.byClass('pm-readonly-tag').length, 1, `${roleId} 行内操作区应显示只读标签`)

    // 保留候选池列表浏览、搜索与筛选功能
    assert.ok(view.findByText('Button Group', ['ViewLink']), `${roleId} 应能浏览候选条目`)
    const stateTabs = view.findByType('GlassTabs')
    const channelSelect = view.findByType('SwanSelect')
    const searchBox = view.findByType('DeskSearch')
    assert.ok(stateTabs && channelSelect && searchBox, `${roleId} 应保留状态筛选、来源筛选与搜索`)

    searchBox.search('Button')
    channelSelect.onValueChange('shadcn')
    stateTabs.onValueChange('dismissed')
    view.render()
    assert.match(view.queries.at(-1), /channel=shadcn&state=dismissed&page=1&q=Button/)
    assert.equal(view.findByText('恢复', ['button']), undefined, `${roleId} 已忽略状态下不应显示恢复按钮`)
    assert.equal(view.byClass('pm-readonly-tag').length, 1)

    // 已送审状态保留只读跳转链接
    stateTabs.onValueChange('submitted')
    view.render()
    assert.ok(view.findByText('投稿审核', ['a']), `${roleId} 已送审状态应保留查看链接`)

    // 全程零写请求
    assert.equal(view.writeRequests, 0, `${roleId} 全程不应产生写请求`)
  }

  for (const roleId of EDITABLE_ROLES) {
    const view = createHarness({ role: roleId, tab: 'curate' })
    view.render()

    assert.ok(view.findByText('添加候选', ['GlassButtonGroupItem']), `${roleId} 应可见添加候选`)
    assert.ok(view.findByText('批量添加', ['GlassButtonGroupItem']), `${roleId} 应可见批量添加`)
    assert.ok(view.findByText('整理送审', ['button']), `${roleId} 应可见整理送审`)
    assert.ok(view.findByText('忽略', ['button']), `${roleId} 应可见忽略`)
    assert.equal(view.byClass('pm-readonly').length, 0, `${roleId} 不应显示只读限制说明`)
  }
})

test('站长与内容编辑打开新增候选表单、填写并保存流程正常不退化', () => {
  for (const roleId of EDITABLE_ROLES) {
    const payload = {
      id: 'shadcn',
      title: 'Liquid Glass Tabs',
      source: 'https://ui.shadcn.com/docs/components/tabs',
      category: 'controls',
      note: '新增回归验证条目',
    }
    const view = createHarness({ role: roleId, tab: 'curate', formValues: payload })
    view.render()

    const addButton = view.findByText('添加候选', ['GlassButtonGroupItem'])
    assert.ok(addButton)
    addButton.onClick()
    view.render()

    const dialog = view.findByType('Dialog')
    const form = view.findByType('form')
    const actions = view.findByType('FormActions')
    assert.equal(dialog?.title, '加入候选池')
    assert.ok(form)
    assert.equal(actions?.confirm, '保存')

    let prevented = false
    form.onSubmit({ preventDefault() { prevented = true } })
    view.render()

    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 1)
    assert.deepEqual({ ...view.submits[0].body }, { ...payload, action: 'candidate' })
    assert.equal(view.submits[0].notice, '已保存')
    assert.equal(view.findByType('Dialog'), undefined, '保存成功后应自动关闭弹窗')

    // 批量添加与行内忽略仍正常工作
    view.findByText('批量添加', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.ok(view.findByType('Batch'), `${roleId} 应能打开批量添加弹窗`)
    view.findByType('Batch').close()
    view.render()
    assert.equal(view.findByType('Batch'), undefined)

    view.findByText('忽略', ['button']).onClick()
    assert.equal(view.writeRequests, 2)
    assert.deepEqual({ ...view.submits[1].body }, { action: 'omit', id: 'cand-1' })
  }
})

test('权限动态切换保护：打开新增或批量表单后切换为无 content.edit 角色，过期表单立即自动收起且提交二次守卫拦截请求', () => {
  for (const targetRole of ['reviewer', 'auditor']) {
    const view = createHarness({
      role: 'editor',
      tab: 'curate',
      formValues: {
        id: 'shadcn',
        title: 'Stale Candidate',
        source: 'https://ui.shadcn.com/docs/components/card',
        category: 'controls',
        note: '不应被越权提交',
      },
    })
    view.render()

    // 1. 以内容编辑打开新增候选表单，并保留旧的提交处理器引用
    view.findByText('添加候选', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '加入候选池')
    const staleSubmit = view.findByType('form').onSubmit

    // 2. 动态切换为审核员 / 只读审计
    view.render({ role: targetRole })
    assert.equal(view.findByType('Dialog'), undefined, `切换为 ${targetRole} 后新增表单应立即自动收起`)
    assert.equal(view.findByType('form'), undefined)
    assert.ok(view.byClass('pm-readonly')[0], `切换为 ${targetRole} 后应立即显示只读说明`)

    // 3. 即使旧表单提交回调被触发，二次守卫也会拦截且不发出写请求
    let prevented = false
    staleSubmit({ preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    assert.equal(view.writeRequests, 0, `切换为 ${targetRole} 后越权提交请求计数必须为 0`)

    // 4. 即使后续再切回内容编辑，过期表单已被清理，不会自动重弹
    view.render({ role: 'editor' })
    assert.equal(view.findByType('Dialog'), undefined, '切回编辑权限后已清理的过期表单不应复活')

    // 5. 批量添加弹窗与整理送审弹窗在权限降级时同样自动收起
    view.findByText('批量添加', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.ok(view.findByType('Batch'))
    view.render({ role: targetRole })
    assert.equal(view.findByType('Batch'), undefined, `切换为 ${targetRole} 后批量添加弹窗应立即收起`)

    view.render({ role: 'owner' })
    view.findByText('整理送审', ['button']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '整理并送审')
    const staleReviewSubmit = view.findByType('form').onSubmit
    view.render({ role: targetRole })
    assert.equal(view.findByType('Dialog'), undefined, `切换为 ${targetRole} 后送审表单应立即收起`)
    staleReviewSubmit({ preventDefault() {} })
    assert.equal(view.writeRequests, 0)
  }
})

test('来源管理与编辑精选在无 content.edit 下同样收起写入口并在权限降级时关闭过期弹窗', () => {
  // 设计来源 tab
  const channels = createHarness({
    role: 'editor',
    tab: 'channels',
    formValues: { name: 'New Source', url: 'https://example.com', active: 'on' },
  })
  channels.render()
  assert.ok(channels.findByText('添加来源', ['Action']))
  channels.findByText('添加来源', ['Action']).click()
  channels.render()
  assert.equal(channels.findByType('Dialog')?.title, '添加来源')
  const staleChannelSubmit = channels.findByType('form').onSubmit

  channels.render({ role: 'auditor' })
  assert.equal(channels.findByType('Dialog'), undefined)
  assert.equal(channels.findByText('添加来源', ['Action']), undefined)
  assert.equal(channels.findByText('设置', ['button']), undefined)
  assert.equal(channels.findByText('同步目录', ['button']), undefined)
  assert.ok(channels.byClass('pm-readonly')[0])
  staleChannelSubmit({ preventDefault() {} })
  assert.equal(channels.writeRequests, 0)

  // 编辑精选 + 社区治理 tab
  const picks = createHarness({ role: 'auditor', tab: 'picks' })
  picks.render()
  assert.ok(picks.findByText('查看精选页', ['ViewLink']))
  assert.ok(picks.byClass('pm-readonly')[0])
  assert.equal(picks.findByText('编辑', ['button']), undefined)
  assert.equal(picks.findByText('移除', ['button']), undefined)
  assert.equal(picks.findByText('加入精选', ['button']), undefined)
  assert.equal(picks.findByText('新建挑战', ['GlassButton']), undefined)
  assert.equal(picks.writeRequests, 0)
})
