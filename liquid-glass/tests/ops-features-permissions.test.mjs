import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { ROLE_CATALOG } from '../../prototype/src/ops-roles.mjs'

const source = readFileSync(new URL('../src/site/ops/features.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'features.tsx', {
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
const READONLY_ROLES = ['reviewer', 'auditor']
const ALL_READONLY_ROLES = ['reviewer', 'finance', 'support', 'auditor']

const BASE_NOW = Date.parse('2026-12-18T06:00:00+08:00')
const DAY = 24 * 60 * 60 * 1000

function makeShelf(overrides = {}) {
  return {
    now: BASE_NOW,
    picks: [
      { id: 'sample-spring-drag', title: '弹簧拖拽卡片', path: '/components/sample-spring-drag', author: '林雾', source: 'glass' },
      { id: 'sample-tilt-pass', title: '倾斜票卡', path: '/components/sample-tilt-pass', author: '林雾', source: 'glass' },
      { id: 'sample-orbit-study', title: '星轨交互', path: '/components/sample-orbit-study', author: '陈澈', source: 'community' },
      { id: 'sample-quick-command', title: '快捷指令面板', path: '/components/sample-quick-command', author: '苏青', source: 'community' },
    ],
    entries: [
      {
        id: 'feat-live',
        title: '松开手，看看它怎么停',
        summary: '拉开弹簧、转动票卡，再轻触星轨。',
        tone: 'iris',
        items: ['sample-spring-drag', 'sample-tilt-pass', 'sample-orbit-study'],
        starts: BASE_NOW - DAY,
        ends: BASE_NOW + 6 * DAY,
        revision: 3,
        missing: 0,
        scheduled: BASE_NOW - DAY,
        state: 'live',
      },
      {
        id: 'feat-draft',
        title: '把筛选做得快一点',
        summary: '缩短筛选与指令操作路径的案例合集。',
        tone: 'sea',
        items: ['sample-spring-drag', 'sample-quick-command'],
        starts: BASE_NOW + 2 * DAY,
        ends: BASE_NOW + 9 * DAY,
        revision: 1,
        missing: 0,
        scheduled: 0,
        state: 'draft',
      },
    ],
    ...overrides,
  }
}

function makeDiscovery(shelf) {
  return {
    items: shelf.picks.map(pick => ({
      id: pick.id,
      title: pick.title,
      path: pick.path,
      author: pick.author,
      source: pick.source,
      editorNote: '精选推荐',
    })),
    feature: null,
    refreshIn: 300,
  }
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (Array.isArray(node.children)) return node.children.map(textOf).join('')
  return ''
}

function createHarness({ role = 'owner', customProps, shelf: initialShelf } = {}) {
  const instances = new Map()
  let activeInstance = null
  let mountedIds = new Set()
  let nodes = []
  const pendingEffects = []
  const submits = []
  let currentRole = ROLES[role]
  let currentCustomProps = customProps ?? null
  let shelf = initialShelf ?? makeShelf()
  let discovery = makeDiscovery(shelf)
  let clearedCount = 0

  function getInstance(id) {
    let inst = instances.get(id)
    if (!inst) {
      inst = {
        id,
        slots: [],
        effectDeps: [],
        effectCleanups: [],
        memoDeps: [],
        memoValues: [],
        cursor: 0,
      }
      instances.set(id, inst)
    }
    return inst
  }

  function snapshotState() {
    return Array.from(instances.entries()).map(([id, inst]) => [id, inst.slots.slice()])
  }

  function stateChanged(before, after) {
    if (before.length !== after.length) return true
    for (let i = 0; i < before.length; i++) {
      if (before[i][0] !== after[i][0]) return true
      const a = before[i][1]
      const b = after[i][1]
      if (a.length !== b.length || a.some((v, idx) => !Object.is(v, b[idx]))) return true
    }
    return false
  }

  const context = {
    URL,
    Date,
    Promise,
    Map,
    Set,
    Object,
    Array,
    Number,
    Math,
    location: { hostname: 'localhost', origin: 'http://localhost:4173' },
    navigator: { clipboard: { writeText: async () => {} } },
    localizedPath: (path, locale) => (locale === 'zh' ? path : `/${locale}${path}`),
    memo: component => component,
    useState(initial) {
      const inst = activeInstance
      const index = inst.cursor++
      if (!(index in inst.slots)) {
        inst.slots[index] = typeof initial === 'function' ? initial() : initial
      }
      return [inst.slots[index], next => {
        inst.slots[index] = typeof next === 'function' ? next(inst.slots[index]) : next
      }]
    },
    useRef(initial) {
      const inst = activeInstance
      const index = inst.cursor++
      if (!(index in inst.slots)) inst.slots[index] = { current: initial }
      return inst.slots[index]
    },
    useMemo(factory, deps) {
      const inst = activeInstance
      const index = inst.cursor++
      const prev = inst.memoDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      if (changed) {
        inst.memoDeps[index] = deps
        inst.memoValues[index] = factory()
      }
      return inst.memoValues[index]
    },
    useEffect(fn, deps) {
      const inst = activeInstance
      const index = inst.cursor++
      const prev = inst.effectDeps[index]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, i) => !Object.is(v, prev[i]))
      inst.effectDeps[index] = deps
      if (changed) pendingEffects.push({ inst, index, fn })
    },
    useLayoutEffect(fn, deps) {
      return context.useEffect(fn, deps)
    },
    useDesk(_props, _part) {
      return {
        data: shelf,
        failed: false,
        wait: { type: 'wait' },
        busy: false,
        issue: null,
        clear() { clearedCount++ },
        retry() {},
        submit(body, notice, done) {
          submits.push({ body, notice })
          done?.()
          return Promise.resolve()
        },
      }
    },
    useDiscovery() {
      return {
        data: discovery,
        failed: false,
        retry() {},
      }
    },
    fragment: 'fragment',
    Toolbar: 'Toolbar',
    ToolbarButton: 'ToolbarButton',
    GlassButton: 'GlassButton',
    GlassButtonGroup: 'GlassButtonGroup',
    GlassButtonGroupItem: 'GlassButtonGroupItem',
    GlassButtonGroupSeparator: 'GlassButtonGroupSeparator',
    GlassTabs: 'GlassTabs',
    Icon: 'Icon',
    Dialog: 'Dialog',
    ResourceCard: 'ResourceCard',
    None: 'None',
    Pill: 'Pill',
    ViewLink: 'ViewLink',
    element(type, props, ...children) {
      const flat = children.flat(Infinity).filter(v => v !== false && v !== null && v !== undefined)
      if (typeof type === 'function') {
        const parent = activeInstance
        const childSlot = parent ? parent.childCursor++ : 0
        const keyPart = props?.key !== undefined ? `k:${String(props.key)}` : `i:${childSlot}`
        const id = `${parent ? parent.id : 'root'}/${type.name || 'anon'}[${keyPart}]`
        const inst = getInstance(id)
        mountedIds.add(id)
        inst.cursor = 0
        inst.childCursor = 0
        const prev = activeInstance
        activeInstance = inst
        try {
          return type({ ...(props ?? {}), children: flat })
        } finally {
          activeInstance = prev
        }
      }
      const node = { type, ...(props ?? {}), children: flat }
      nodes.push(node)
      return node
    },
  }

  script.runInNewContext(context)

  function render(options = {}) {
    if (options.role) {
      currentRole = ROLES[options.role]
      currentCustomProps = null
    }
    if ('customProps' in options) currentCustomProps = options.customProps
    if (options.shelf) {
      shelf = options.shelf
      discovery = makeDiscovery(shelf)
    }

    for (let pass = 0; pass < 4; pass++) {
      nodes = []
      mountedIds = new Set()
      pendingEffects.length = 0
      const root = getInstance('root/Features')
      mountedIds.add(root.id)
      root.cursor = 0
      root.childCursor = 0
      activeInstance = root
      const managementProps = currentCustomProps ?? {
        account: 'acct-' + currentRole.id,
        owner: currentRole.owner,
        permissions: currentRole.permissions,
        refresh: 0,
        changed() {},
        notify() {},
      }
      try {
        context.Features(managementProps)
      } finally {
        activeInstance = null
      }

      // Clean up unmounted child instances (matching React unmount lifecycle)
      for (const [id, inst] of Array.from(instances.entries())) {
        if (!mountedIds.has(id)) {
          for (const cleanup of inst.effectCleanups) cleanup?.()
          instances.delete(id)
        }
      }

      const effects = pendingEffects.splice(0)
      if (!effects.length) break
      const before = snapshotState()
      for (const item of effects) {
        item.inst.effectCleanups[item.index]?.()
        item.inst.effectCleanups[item.index] = item.fn() ?? null
      }
      const after = snapshotState()
      if (!stateChanged(before, after)) break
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

  function allByText(label, types) {
    return nodes.filter(node => {
      if (types && !types.includes(node.type)) return false
      return textOf(node).includes(label)
    })
  }

  function byClass(cls) {
    return nodes.filter(node => typeof node.className === 'string' && node.className.split(/\s+/).includes(cls))
  }

  function findInput(name) {
    return nodes.find(node => (node.type === 'input' || node.type === 'textarea') && node.name === name)
  }

  return {
    render,
    findByType,
    allByType,
    findByText,
    allByText,
    byClass,
    findInput,
    get nodes() { return nodes },
    get writeRequests() { return submits.length },
    get clearedCount() { return clearedCount },
    submits,
  }
}

test('审核员与只读审计（及无 content.edit 角色）在首页专题下隐藏全部写入口，保留浏览与只读预览且零写请求', () => {
  for (const roleId of ALL_READONLY_ROLES) {
    const view = createHarness({ role: roleId })
    view.render()

    // 1. 顶部操作区展示统一风格的只读说明（role="status"），无新建入口
    const notice = view.byClass('pm-readonly')[0]
    assert.ok(notice, `${roleId} 应展示统一风格的只读说明`)
    assert.equal(notice.role, 'status')
    assert.ok(textOf(notice).includes('只读权限'), `${roleId} 只读说明应清晰提示只读权限`)

    for (const forbidden of ['新建专题', '编辑', '保存草稿', '发布专题', '定时发布', '更新排期', '撤下', '删除', '确认撤下', '确认删除']) {
      assert.equal(
        view.findByText(forbidden, ['GlassButton', 'GlassButtonGroupItem', 'button']),
        undefined,
        `${roleId} 不应显示「${forbidden}」写入口`,
      )
    }

    // 2. 保留现有专题列表内容、公开专题查看与分享素材、只读标识与精选只读跳转
    assert.ok(view.findByText('松开手，看看它怎么停', ['h3']), `${roleId} 应能浏览展示中专题`)
    assert.ok(view.findByText('把筛选做得快一点', ['h3']), `${roleId} 应能浏览草稿专题`)
    assert.ok(view.findByText('查看专题', ['ViewLink']), `${roleId} 应保留展示中专题的查看链接`)
    assert.ok(view.findByText('分享素材', ['button']), `${roleId} 应保留展示中专题的只读分享素材`)
    assert.equal(view.byClass('pm-readonly-tag').length, 2, `${roleId} 每个专题卡片应显示只读标签`)
    assert.ok(view.findByText('查看编辑精选', ['a']), `${roleId} 底部应显示只读跳转文案`)
    assert.equal(view.findByText('调整编辑精选', ['a']), undefined, `${roleId} 不应显示调整编辑精选`)

    // 3. 点击「预览专题」打开只读预览弹窗：可切换桌面/手机预览、查看包含作品，无任何编辑表单或保存发布按钮
    const previewButtons = view.allByText('预览专题', ['button'])
    assert.equal(previewButtons.length, 2, `${roleId} 应可预览现有专题`)
    previewButtons[0].onClick({ currentTarget: previewButtons[0] })
    view.render()

    const dialog = view.findByType('Dialog')
    assert.equal(dialog?.title, '专题只读预览')
    assert.equal(view.allByType('ResourceCard').length, 3, `${roleId} 应能预览首页前 3 件作品卡片`)
    assert.ok(view.findByText('弹簧拖拽卡片', ['ViewLink']), `${roleId} 应能查看专题包含的现有作品`)
    assert.equal(view.findByType('input'), undefined, `${roleId} 预览弹窗不得包含表单输入`)
    assert.equal(view.findByType('textarea'), undefined, `${roleId} 预览弹窗不得包含文本域`)
    for (const forbidden of ['保存草稿', '发布专题', '定时发布', '更新排期', '撤下', '删除']) {
      assert.equal(
        view.findByText(forbidden, ['GlassButton', 'GlassButtonGroupItem', 'button']),
        undefined,
        `${roleId} 预览弹窗不得出现「${forbidden}」`,
      )
    }

    // 切换手机预览宽度也只读无写请求
    const deviceTabs = view.findByType('GlassTabs')
    assert.ok(deviceTabs, `${roleId} 预览弹窗应支持切换桌面/手机宽度`)
    deviceTabs.onValueChange('phone')
    view.render()
    assert.equal(view.byClass('fe-layout')[0]?.['data-phone'], true)

    // 关闭后预览草稿专题（不足 3 件作品时展示卡片摘要与现有作品列表，同样纯只读）
    dialog.onClose()
    view.render()
    assert.equal(view.findByType('Dialog'), undefined)

    const draft = view.allByText('预览专题', ['button'])[1]
    draft.onClick({ currentTarget: draft })
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '专题只读预览')
    assert.ok(view.findByText('快捷指令面板', ['ViewLink']), `${roleId} 草稿专题预览应展示现有作品`)
    assert.equal(view.findByType('input'), undefined)

    // 4. 全程零写请求
    assert.equal(view.writeRequests, 0, `${roleId} 全程不应发出写请求`)
  }
})

test('关闭专题只读预览只在焦点丢失时回到仍可见的原按钮', () => {
  const view = createHarness({ role: 'reviewer' })
  view.render()
  for (const state of ['visible', 'hidden', 'removed', 'disabled', 'moved']) {
    const doc = { body: {} }
    const opener = view.allByText('预览专题', ['button'])[1]
    Object.assign(opener, {
      ownerDocument: doc,
      isConnected: state !== 'removed',
      disabled: state === 'disabled',
      getClientRects: () => state === 'hidden' ? [] : [{}],
      focus: () => { doc.activeElement = opener },
    })
    opener.onClick({ currentTarget: opener })
    view.render()
    const afterClose = state === 'moved' ? {} : doc.body
    view.findByType('Dialog').onClose()
    doc.activeElement = afterClose
    view.render()
    assert.equal(doc.activeElement, state === 'visible' ? opener : afterClose, state)
  }
  assert.equal(view.writeRequests, 0)
})

test('明确传入空权限列表或空专题列表时，只读态不展示写入口和排期引导', () => {
  const emptyView = createHarness({
    customProps: {
      account: 'acct-readonly',
      owner: false,
      permissions: ['content.read'],
      refresh: 0,
      changed() {},
      notify() {},
    },
    shelf: makeShelf({ entries: [] }),
  })
  emptyView.render()

  assert.equal(emptyView.findByText('新建专题', ['GlassButton', 'button']), undefined)
  assert.ok(emptyView.byClass('pm-readonly')[0])
  assert.equal(textOf(emptyView.findByType('None')), '暂无专题。')
  assert.equal(emptyView.writeRequests, 0)

  const noPermView = createHarness({
    customProps: {
      account: 'acct-none',
      owner: false,
      permissions: [],
      refresh: 0,
      changed() {},
      notify() {},
    },
  })
  noPermView.render()
  assert.equal(noPermView.findByText('新建专题', ['GlassButton', 'button']), undefined)
  assert.equal(noPermView.findByText('编辑', ['button']), undefined)
  assert.ok(noPermView.byClass('pm-readonly')[0])
  assert.equal(noPermView.writeRequests, 0)
})

test('站长与内容编辑的新建、保存草稿、发布专题、编辑更新排期与撤下/删除流程保持正常不退化', () => {
  for (const roleId of EDITABLE_ROLES) {
    const view = createHarness({ role: roleId })
    view.render()

    assert.equal(view.byClass('pm-readonly').length, 0, `${roleId} 不应显示只读限制说明`)
    assert.ok(view.findByText('新建专题', ['GlassButton']), `${roleId} 应可见新建专题`)
    assert.ok(view.findByText('调整编辑精选', ['a']), `${roleId} 应保留调整编辑精选链接`)
    assert.equal(view.allByText('编辑', ['button']).length, 2, `${roleId} 应可见编辑入口`)

    // 1. 新建专题 -> 用预设起稿并保存草稿
    view.findByText('新建专题', ['GlassButton']).onClick()
    view.render()
    assert.ok(view.findByText('新建专题', ['h2']))
    view.findByText('松开手，看看它怎么停', ['GlassButton']).onClick()
    view.render()
    view.findInput('title').onChange({ target: { value: `${roleId} 草稿专题` } })
    view.render()

    view.findByText('保存草稿', ['GlassButtonGroupItem']).onClick()
    view.render()

    assert.equal(view.writeRequests, 1)
    assert.equal(view.submits[0].body.action, 'draft')
    assert.equal(view.submits[0].body.title, `${roleId} 草稿专题`)
    assert.equal(view.submits[0].notice, '专题草稿已保存')
    assert.ok(view.findByText('首页专题', ['h2']), '保存草稿成功后应返回列表')

    // 2. 新建专题 -> 填写并直接发布专题
    view.findByText('新建专题', ['GlassButton']).onClick()
    view.render()
    view.findByText('松开手，看看它怎么停', ['GlassButton']).onClick()
    view.render()
    view.findInput('title').onChange({ target: { value: `${roleId} 发布专题` } })
    view.render()

    view.findByText('发布专题', ['GlassButtonGroupItem']).onClick()
    view.render()

    assert.equal(view.writeRequests, 2)
    assert.equal(view.submits[1].body.action, 'schedule')
    assert.equal(view.submits[1].body.title, `${roleId} 发布专题`)
    assert.equal(view.submits[1].notice, '展示时间已安排')
    assert.ok(view.findByText('首页专题', ['h2']), '发布成功后应返回列表')

    // 3. 编辑现有展示中专题 -> 预览首页 -> 更新排期
    view.allByText('编辑', ['button'])[0].onClick()
    view.render()
    assert.ok(view.findByText('编辑专题', ['h2']))
    view.findByText('预览首页', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.findByType('Dialog')?.title, '首页展示预览')
    view.findByType('Dialog').onClose()
    view.render()

    view.findByText('更新排期', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.writeRequests, 3)
    assert.equal(view.submits[2].body.action, 'schedule')
    assert.equal(view.submits[2].body.id, 'feat-live')
    assert.equal(view.submits[2].body.revision, 3)

    // 4. 列表撤下与删除确认流程正常
    view.findByText('撤下', ['button']).onClick()
    view.render()
    view.findByText('确认撤下', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.writeRequests, 4)
    assert.deepEqual({ ...view.submits[3].body }, { id: 'feat-live', revision: 3, action: 'pause' })

    view.findByText('删除', ['button']).onClick()
    view.render()
    view.findByText('确认删除', ['GlassButtonGroupItem']).onClick()
    view.render()
    assert.equal(view.writeRequests, 5)
    assert.deepEqual({ ...view.submits[4].body }, { id: 'feat-draft', revision: 1, action: 'remove' })
  }
})

test('编辑中动态失去 content.edit 权限：立即自动收起编辑器与撤下确认，旧提交回调被二次守卫拦截且 writeRequests === 0', () => {
  for (const targetRole of READONLY_ROLES) {
    const view = createHarness({ role: 'editor' })
    view.render()

    // 场景 1：新建专题编辑器打开期间降级为审核员 / 只读审计
    view.findByText('新建专题', ['GlassButton']).onClick()
    view.render()
    view.findByText('松开手，看看它怎么停', ['GlassButton']).onClick()
    view.render()
    const staleDraftSave = view.findByText('保存草稿', ['GlassButtonGroupItem']).onClick
    const stalePublish = view.findByText('发布专题', ['GlassButtonGroupItem']).onClick

    view.render({ role: targetRole })
    assert.equal(view.findByText('新建专题', ['h2']), undefined, `切换为 ${targetRole} 后新建编辑器应立即收起`)
    assert.equal(view.findByText('保存草稿', ['GlassButtonGroupItem']), undefined)
    assert.equal(view.findByText('发布专题', ['GlassButtonGroupItem']), undefined)
    assert.ok(view.byClass('pm-readonly')[0], `切换为 ${targetRole} 后应立即展示只读说明`)

    // 触发过期的保存草稿 / 发布专题处理器，二次守卫拦截且零写请求
    staleDraftSave()
    stalePublish()
    assert.equal(view.writeRequests, 0, `切换为 ${targetRole} 后过期新建提交必须零写请求`)

    // 即使重新切回内容编辑，过期编辑器已被清空不会复活
    view.render({ role: 'editor' })
    assert.equal(view.findByText('新建专题', ['h2']), undefined, '切回编辑权限后已收起的新建编辑器不应复活')
    assert.ok(view.findByText('首页专题', ['h2']))

    // 场景 2：编辑现有展示中专题期间，由站长降级为审核员 / 只读审计
    view.render({ role: 'owner' })
    view.allByText('编辑', ['button'])[0].onClick()
    view.render()
    assert.ok(view.findByText('编辑专题', ['h2']))
    const staleUpdate = view.findByText('更新排期', ['GlassButtonGroupItem']).onClick

    view.render({ role: targetRole })
    assert.equal(view.findByText('编辑专题', ['h2']), undefined, `切换为 ${targetRole} 后编辑态应立即收起`)
    assert.equal(view.findByText('更新排期', ['GlassButtonGroupItem']), undefined)
    staleUpdate()
    assert.equal(view.writeRequests, 0, `切换为 ${targetRole} 后过期更新排期必须零写请求`)

    view.render({ role: 'owner' })
    assert.equal(view.findByText('编辑专题', ['h2']), undefined, '切回站长后已清理的编辑态不应复活')

    // 场景 3：展开撤下确认按钮组期间失去权限，确认态立即消失且旧确认回调被拦截
    view.findByText('撤下', ['button']).onClick()
    view.render()
    const stalePause = view.findByText('确认撤下', ['GlassButtonGroupItem']).onClick

    view.render({ role: targetRole })
    assert.equal(view.findByText('确认撤下', ['GlassButtonGroupItem']), undefined, `切换为 ${targetRole} 后撤下确认应立即收起`)
    stalePause()
    assert.equal(view.writeRequests, 0, `切换为 ${targetRole} 后过期撤下确认必须零写请求`)

    view.render({ role: 'editor' })
    assert.equal(view.findByText('确认撤下', ['GlassButtonGroupItem']), undefined, '切回编辑权限后已清理的撤下确认不应复活')
  }
})
