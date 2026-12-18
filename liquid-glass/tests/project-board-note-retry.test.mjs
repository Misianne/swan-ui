import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES } from '../src/site/i18n.ts'

async function compile(file) {
  const source = readFileSync(new URL('../src/site/space/' + file, import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, file, {
    jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
  })
  return code.replace(/^import .*$/gm, '').replace(/^export /gm, '')
}

const labelsCode = await compile('project-board-words.tsx')
const editorCode = await compile('project-board-editor.tsx')

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

function makeBoard(overrides = {}) {
  return {
    id: 'board-1',
    revision: 3,
    title: '项目板',
    description: '原描述',
    theme: 'lagoon',
    coverRef: '',
    visibility: 'private',
    sharePath: '',
    sections: [
      { id: 'sec-1', title: '分区一', note: '旧分区备注一', position: 0, updated: 1 },
      { id: 'sec-2', title: '分区二', note: '旧分区备注二', position: 1, updated: 1 },
    ],
    items: [
      {
        id: 'item-1', position: 0, sectionId: 'sec-1', note: '旧资源备注一', added: 1, updated: 1,
        status: 'ready', exportable: true,
        resource: { id: 'res-1', title: '资源一', author: '作者', kind: 'component', source: 'glass', category: 'UI', path: '/r1', license: 'MIT' },
      },
      {
        id: 'item-2', position: 1, sectionId: 'sec-2', note: '旧资源备注二', added: 1, updated: 1,
        status: 'ready', exportable: true,
        resource: { id: 'res-2', title: '资源二', author: '作者', kind: 'component', source: 'glass', category: 'UI', path: '/r2', license: 'MIT' },
      },
    ],
    counts: { items: 2, ready: 2, locked: 0, reference: 0, permission: 0, unavailable: 0 },
    cover: { itemId: 'item-1', title: '资源一', author: '作者', kind: 'component', cover: '', theme: 'lagoon' },
    ...overrides,
  }
}

function depsChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length) return true
  return next.some((value, index) => !Object.is(value, prev[index]))
}

async function createFixture({ failures = [], locale = 'zh', initialBoard = makeBoard(), onApi } = {}) {
  let serverBoard = structuredClone(initialBoard)
  const requests = []
  let loads = 0
  let backs = 0

  const instances = new Map()
  let currentInst = null
  let hookCursor = 0
  let needsRender = false
  let elements = []
  let pendingEffects = []

  class ApiIssue extends Error {}

  const ctx = {
    URL, Error, JSON, Math, Number, Object, Promise, RegExp, Set, Map, String, Boolean, Array,
    location: { origin: 'http://127.0.0.1' },
    document: { activeElement: null },
    HTMLElement: class {},
    Element: class {},
    window: { scrollX: 0, scrollY: 0, scrollTo() {} },
    localizedPath: p => p,
    ApiIssue,
    noticeMessage: (_, error, fallback) => fallback,
    async api(url, body) {
      if (!body) {
        loads++
        return structuredClone(serverBoard)
      }
      requests.push(structuredClone(body))
      if (onApi) {
        const custom = await onApi(body, serverBoard)
        if (custom !== undefined) {
          serverBoard = structuredClone(custom)
          return structuredClone(serverBoard)
        }
      }
      const status = failures.shift()
      if (status) throw Object.assign(new ApiIssue(), { status })
      const next = structuredClone(serverBoard)
      next.revision += 1
      if (body.action === 'itemSave') {
        const target = next.items.find(item => item.id === body.item)
        if (target) {
          if (typeof body.note === 'string') target.note = body.note
          if (typeof body.sectionId === 'string') target.sectionId = body.sectionId
        }
      } else if (body.action === 'sectionSave') {
        const target = next.sections.find(section => section.id === body.section)
        if (target) {
          if (typeof body.title === 'string') target.title = body.title
          if (typeof body.note === 'string') target.note = body.note
        }
      } else if (body.action === 'itemRemove') {
        next.items = next.items.filter(item => item.id !== body.item)
        next.counts.items = next.items.length
        next.counts.ready = next.items.length
      } else if (body.action === 'itemsRemove') {
        const drop = new Set(body.items)
        next.items = next.items.filter(item => !drop.has(item.id))
        next.counts.items = next.items.length
        next.counts.ready = next.items.length
      } else if (body.action === 'sectionRemove') {
        next.sections = next.sections.filter(section => section.id !== body.section)
        for (const item of next.items) if (item.sectionId === body.section) item.sectionId = ''
      }
      serverBoard = next
      return structuredClone(serverBoard)
    },
    memo: fn => fn,
    useCallback(fn, deps) {
      const i = hookCursor++
      const slot = currentInst.slots[i]
      if (!slot || depsChanged(slot.deps, deps)) currentInst.slots[i] = { fn, deps }
      return currentInst.slots[i].fn
    },
    useState(initial) {
      const inst = currentInst
      const i = hookCursor++
      if (!(i in inst.slots)) inst.slots[i] = typeof initial === 'function' ? initial() : initial
      return [inst.slots[i], next => {
        const value = typeof next === 'function' ? next(inst.slots[i]) : next
        if (!Object.is(inst.slots[i], value)) {
          inst.slots[i] = value
          needsRender = true
        }
      }]
    },
    useRef(initial) {
      const i = hookCursor++
      if (!(i in currentInst.slots)) currentInst.slots[i] = { current: initial }
      return currentInst.slots[i]
    },
    useEffect(effect, deps) {
      const inst = currentInst
      const i = hookCursor++
      const prev = inst.effects[i]
      if (!prev || deps === undefined || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ inst, index: i, effect, deps, prevCleanup: prev?.cleanup })
      }
    },
    element(tag, props, ...children) {
      return { $$vnode: true, tag, props: props || {}, children }
    },
    fragment: Symbol('fragment'),
    GlassButton: 'button',
    GlassButtonGroup: 'group',
    GlassButtonGroupItem: 'group-item',
    GlassButtonGroupSeparator: 'separator',
    GlassDropdownMenu: 'dropdown',
    GlassDropdownMenuContent: 'dropdown-content',
    GlassDropdownMenuItem: 'dropdown-item',
    GlassDropdownMenuSeparator: 'dropdown-sep',
    GlassDropdownMenuTrigger: 'dropdown-trigger',
    Icon: 'icon',
    PortalInput: 'portal-input',
    SwanSelect: 'select',
    BoardCoverArt: 'cover',
    BoardPreview: 'preview',
    BoardVisibility: 'visibility',
    StatusPill: 'status-pill',
    ThemePicker: 'theme',
    ExportPanel: 'export',
    ConfirmDialog: 'dialog',
    CatalogDialog: 'catalog-dialog',
    copyText: async () => true,
  }

  const { BoardEditor, boardWords } = runInNewContext(
    labelsCode + '\n' + editorCode + '\n({ BoardEditor, boardWords })',
    ctx,
  )

  const words = boardWords(locale)
  const limits = { boards: 10, sections: 10, items: 20, title: 60, description: 240, sectionTitle: 40, sectionNote: 240, itemNote: 240, catalog: 24 }

  function reconcile(node, path, seen) {
    if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.map((child, idx) => reconcile(child, `${path}[${idx}]`, seen))
    if (!node.$$vnode) return node
    const { tag, props, children } = node
    const key = props.key != null ? `k:${props.key}` : ''
    if (tag === ctx.fragment) return reconcile(children, `${path}/frag${key}`, seen)
    if (typeof tag === 'function') {
      const instPath = `${path}/${tag.name || 'fn'}${key ? ':' + key : ''}`
      seen.add(instPath)
      let inst = instances.get(instPath)
      if (!inst) {
        inst = { slots: [], effects: [] }
        instances.set(instPath, inst)
      }
      const prevInst = currentInst
      const prevCursor = hookCursor
      currentInst = inst
      hookCursor = 0
      const rendered = tag({ ...props, children })
      currentInst = prevInst
      hookCursor = prevCursor
      return reconcile(rendered, instPath, seen)
    }
    const renderedChildren = reconcile(children, `${path}/${String(tag)}${key ? ':' + key : ''}`, seen)
    const host = { tag, ...props, children: renderedChildren }
    elements.push(host)
    return host
  }

  function render() {
    for (let pass = 0; pass < 20; pass++) {
      needsRender = false
      elements = []
      pendingEffects = []
      const seen = new Set()
      reconcile(
        ctx.element(BoardEditor, { id: serverBoard.id, locale, account: 'user', limits, onBack: () => backs++, onOpenCopy() {} }),
        'root',
        seen,
      )
      for (const [path, inst] of [...instances.entries()]) {
        if (!seen.has(path)) {
          for (const eff of inst.effects) {
            if (typeof eff?.cleanup === 'function') eff.cleanup()
          }
          instances.delete(path)
        }
      }
      for (const item of pendingEffects) {
        if (!instances.has([...instances.entries()].find(([, v]) => v === item.inst)?.[0])) continue
        if (typeof item.prevCleanup === 'function') item.prevCleanup()
        const cleanup = item.effect()
        item.inst.effects[item.index] = { deps: item.deps, cleanup }
      }
      if (!needsRender) break
    }
  }

  async function settle() {
    for (let i = 0; i < 4; i++) {
      await new Promise(resolve => setImmediate(resolve))
      render()
    }
  }

  async function act(fn) {
    fn()
    await settle()
  }

  render()
  await settle()

  const findAll = (predicate) => elements.filter(predicate)
  const find = (predicate) => elements.find(predicate)

  function alertBar() {
    return find(el => el.tag === 'div' && el.className === 'pb-inline-error' && el.role === 'alert')
  }
  function retryButton() {
    const bar = alertBar()
    if (!bar) return undefined
    const list = Array.isArray(bar.children) ? bar.children.flat(Infinity) : [bar.children]
    return list.find(child => child && child.tag === 'button' && textOf(child) === words.retry)
  }
  function itemTextarea(itemId) {
    return find(el => el.tag === 'textarea' && el.id === 'pb-note-' + itemId)
  }
  function sectionRows() {
    return findAll(el => el.tag === 'div' && el.className === 'pb-section-row')
  }
  function sectionInputs(index) {
    const row = sectionRows()[index]
    assert.ok(row, `section row ${index} should exist`)
    const inputs = []
    const walk = n => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach(walk)
      if (n.tag === 'input') inputs.push(n)
      if (n.children) walk(n.children)
    }
    walk(row)
    return { title: inputs[0], note: inputs[1] }
  }
  function findButton(label) {
    return find(el => el.tag === 'button' && textOf(el) === label)
  }
  function dialog() {
    return find(el => el.tag === 'dialog')
  }

  return {
    words,
    requests,
    get loads() { return loads },
    get backs() { return backs },
    get serverBoard() { return serverBoard },
    setServerBoard(next) { serverBoard = structuredClone(next) },
    render,
    act,
    find,
    findAll,
    alertBar,
    retryButton,
    itemTextarea,
    sectionRows,
    sectionInputs,
    findButton,
    dialog,
    editItemNote(itemId, value) {
      const ta = itemTextarea(itemId)
      assert.ok(ta, `item textarea ${itemId}`)
      ta.onChange({ target: { value } })
      render()
    },
    saveItemNoteByKeyboard(itemId) {
      return act(() => {
        const ta = itemTextarea(itemId)
        assert.ok(ta, `item textarea ${itemId}`)
        ta.onKeyDown({ ctrlKey: true, metaKey: false, key: 'Enter', nativeEvent: { isComposing: false }, preventDefault() {} })
      })
    },
    editSection(index, { title, note }) {
      const inputs = sectionInputs(index)
      if (title !== undefined) {
        inputs.title.onChange({ target: { value: title } })
        render()
      }
      if (note !== undefined) {
        sectionInputs(index).note.onChange({ target: { value: note } })
        render()
      }
    },
    saveSectionByKeyboard(index, field = 'note') {
      return act(() => {
        const inputs = sectionInputs(index)
        inputs[field].onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false }, preventDefault() {} })
      })
    },
    async clickRetry() {
      const btn = retryButton()
      assert.ok(btn && !btn.disabled, 'global retry button must be enabled')
      await act(() => btn.onClick())
    },
    async clickBack() {
      const btn = findButton(words.back)
      assert.ok(btn, 'back button')
      await act(() => btn.onClick())
    },
  }
}

test('资源备注：保存 A 失败（503）后继续编辑 B，五语下点全局重试提交 B 并保留 B 且解除离开确认', async () => {
  for (const locale of LOCALES) {
    const view = await createFixture({ failures: [503], locale })
    view.editItemNote('item-1', '资源备注A')
    await view.saveItemNoteByKeyboard('item-1')
    assert.ok(view.alertBar(), `${locale}: error banner visible`)
    assert.ok(view.retryButton() && !view.retryButton().disabled)

    view.editItemNote('item-1', ' 资源备注B ')
    await view.clickRetry()

    assert.deepEqual(view.requests.map(r => r.note), ['资源备注A', '资源备注B'])
    assert.equal(view.requests[1].action, 'itemSave')
    assert.equal(view.requests[1].item, 'item-1')
    assert.equal(view.itemTextarea('item-1').value, '资源备注B')
    assert.equal(view.alertBar(), undefined)

    await view.clickBack()
    assert.equal(view.dialog(), undefined)
    assert.equal(view.backs, 1)
  }
})

test('已有分区备注：保存 A 失败（503）后继续编辑 B，五语下点全局重试提交 B 并保留 B 且解除离开确认', async () => {
  for (const locale of LOCALES) {
    const view = await createFixture({ failures: [503], locale })
    view.editSection(0, { note: '分区备注A' })
    await view.saveSectionByKeyboard(0, 'note')
    assert.ok(view.alertBar(), `${locale}: error banner visible`)
    assert.ok(view.retryButton() && !view.retryButton().disabled)

    view.editSection(0, { title: ' 分区一改 ', note: ' 分区备注B ' })
    await view.clickRetry()

    assert.equal(view.requests.length, 2)
    assert.deepEqual(view.requests.map(r => r.note), ['分区备注A', '分区备注B'])
    assert.equal(view.requests[1].action, 'sectionSave')
    assert.equal(view.requests[1].section, 'sec-1')
    assert.equal(view.requests[1].title, '分区一改')
    assert.equal(view.sectionInputs(0).title.value, '分区一改')
    assert.equal(view.sectionInputs(0).note.value, '分区备注B')
    assert.equal(view.alertBar(), undefined)

    await view.clickBack()
    assert.equal(view.dialog(), undefined)
    assert.equal(view.backs, 1)
  }
})

test('连续多次失败保留最新草稿与离开确认，最终重试成功并可清空备注', async () => {
  const view = await createFixture({ failures: [503, 503, 503] })
  // 清空原有备注失败 -> 仍识别为实时重试目标
  view.editItemNote('item-1', '')
  await view.saveItemNoteByKeyboard('item-1')
  assert.equal(view.requests[0].note, '')
  assert.ok(view.retryButton() && !view.retryButton().disabled)

  // 原草稿（空）重试再失败
  await view.clickRetry()
  assert.equal(view.requests[1].note, '')

  // 继续编辑 B 后重试再失败
  view.editItemNote('item-1', '草稿B')
  await view.clickRetry()
  assert.equal(view.requests[2].note, '草稿B')
  assert.equal(view.itemTextarea('item-1').value, '草稿B')

  // 未保存草稿仍触发离开确认，取消后保留草稿
  await view.clickBack()
  assert.equal(view.dialog()?.title, view.words.leaveTitle)
  assert.equal(view.backs, 0)
  await view.act(() => view.dialog().onClose())
  assert.equal(view.itemTextarea('item-1').value, '草稿B')

  // 再编辑 C 后重试成功
  view.editItemNote('item-1', '最终稿C')
  await view.clickRetry()
  assert.equal(view.requests[3].note, '最终稿C')
  assert.equal(view.itemTextarea('item-1').value, '最终稿C')
  assert.equal(view.alertBar(), undefined)
})

test('还原草稿或分区标题置空时禁用全局重试，重新编辑有效内容后可再次重试', async () => {
  // 资源备注还原
  const itemView = await createFixture({ failures: [503] })
  itemView.editItemNote('item-1', '临时备注')
  await itemView.saveItemNoteByKeyboard('item-1')
  itemView.editItemNote('item-1', ' 旧资源备注一 ')
  assert.equal(itemView.retryButton()?.disabled, true)
  itemView.editItemNote('item-1', '恢复后的新备注')
  assert.equal(itemView.retryButton()?.disabled, false)
  await itemView.clickRetry()
  assert.deepEqual(itemView.requests.map(r => r.note), ['临时备注', '恢复后的新备注'])

  // 分区备注还原与标题置空
  const secView = await createFixture({ failures: [503] })
  secView.editSection(0, { note: '临时分区备注' })
  await secView.saveSectionByKeyboard(0, 'note')
  secView.editSection(0, { note: ' 旧分区备注一 ' })
  assert.equal(secView.retryButton()?.disabled, true)
  secView.editSection(0, { title: '   ', note: '新分区备注' })
  assert.equal(secView.retryButton()?.disabled, true)
  secView.editSection(0, { title: '有效分区名' })
  assert.equal(secView.retryButton()?.disabled, false)
  await secView.clickRetry()
  assert.deepEqual(secView.requests.map(r => ({ title: r.title, note: r.note })), [
    { title: '分区一', note: '临时分区备注' },
    { title: '有效分区名', note: '新分区备注' },
  ])
})

test('不同资源与不同分区同时编辑、切换目标时不串草稿，且下拉改分区不与分区保存冲突', async () => {
  const view = await createFixture({ failures: [503, 503] })
  // 资源 1 保存 A1 失败
  view.editItemNote('item-1', '资源1-A')
  await view.saveItemNoteByKeyboard('item-1')

  // 同时编辑资源 1 为 B1、资源 2 为 B2、分区 1 为 S1、分区 2 为 S2
  view.editItemNote('item-1', '资源1-B')
  view.editItemNote('item-2', '资源2-草稿')
  view.editSection(0, { note: '分区1-草稿' })
  view.editSection(1, { note: '分区2-草稿' })

  // 切换目标去保存资源 2，失败（第二个 503）
  await view.saveItemNoteByKeyboard('item-2')
  assert.equal(view.requests[1].item, 'item-2')
  assert.equal(view.requests[1].note, '资源2-草稿')

  // 继续把资源 2 改为最新草稿并点全局重试：只提交资源 2 最新草稿，不覆盖资源 1 与各分区草稿
  view.editItemNote('item-2', '资源2-最新')
  await view.clickRetry()
  assert.equal(view.requests[2].item, 'item-2')
  assert.equal(view.requests[2].note, '资源2-最新')
  assert.equal(view.itemTextarea('item-2').value, '资源2-最新')
  assert.equal(view.itemTextarea('item-1').value, '资源1-B')
  assert.equal(view.sectionInputs(0).note.value, '分区1-草稿')
  assert.equal(view.sectionInputs(1).note.value, '分区2-草稿')

  // 仍有其他未保存草稿，返回仍须确认
  await view.clickBack()
  assert.equal(view.dialog()?.title, view.words.leaveTitle)
  await view.act(() => view.dialog().onClose())

  // 资源 1 再次保存应带上最新 revision=4
  await view.saveItemNoteByKeyboard('item-1')
  assert.equal(view.requests[3].item, 'item-1')
  assert.equal(view.requests[3].note, '资源1-B')
  assert.equal(view.requests[3].revision, 4)

  // 修改资源所属分区下拉（action=itemSave 且无 note 字段）失败后，全局重试仍重发原下拉请求而非分区保存
  const dropView = await createFixture({ failures: [503] })
  const selects = dropView.findAll(el => el.tag === 'select' && el['aria-label'] === dropView.words.sectionLabel)
  await dropView.act(() => selects[0].onValueChange('sec-2'))
  dropView.editItemNote('item-1', '本地未保存资源备注')
  await dropView.clickRetry()
  assert.deepEqual(dropView.requests.map(r => r.sectionId), ['sec-2', 'sec-2'])
  assert.equal(dropView.requests[1].note, undefined)
  assert.equal(dropView.itemTextarea('item-1').value, '本地未保存资源备注')
})

test('移除已失败的资源或分区后不向已删除目标重发，且不残留旧草稿与旧错误', async () => {
  // 1. 资源备注失败后移除该资源
  const itemView = await createFixture({ failures: [503] })
  itemView.editItemNote('item-1', '待删资源备注')
  await itemView.saveItemNoteByKeyboard('item-1')
  assert.ok(itemView.alertBar())

  const removeItems = itemView.findAll(el => el.tag === 'dropdown-item' && el.destructive)
  await itemView.act(() => removeItems[0].onSelect())
  assert.equal(itemView.itemTextarea('item-1'), undefined)
  assert.equal(itemView.alertBar(), undefined)
  assert.equal(itemView.requests.at(-1).action, 'itemRemove')
  // 无残留脏状态，直接可返回
  await itemView.clickBack()
  assert.equal(itemView.dialog(), undefined)
  assert.equal(itemView.backs, 1)

  // 2. 分区备注失败后移除该分区
  const secView = await createFixture({ failures: [503] })
  secView.editSection(0, { note: '待删分区备注' })
  await secView.saveSectionByKeyboard(0, 'note')
  assert.ok(secView.alertBar())

  // 第 3 个 destructive menu item 属于第一个分区（前 2 个属于 item-1 和 item-2）
  const allRemoves = secView.findAll(el => el.tag === 'dropdown-item' && el.destructive)
  await secView.act(() => allRemoves[2].onSelect())
  assert.equal(secView.dialog()?.title, secView.words.removeSectionTitle)
  await secView.act(() => secView.dialog().onConfirm())
  assert.equal(secView.sectionRows().length, 1)
  assert.equal(secView.alertBar(), undefined)
  assert.equal(secView.requests.at(-1).action, 'sectionRemove')
  await secView.clickBack()
  assert.equal(secView.dialog(), undefined)
  assert.equal(secView.backs, 1)
})

test('修订冲突（409）仍交由本人确认重新加载，不静默覆盖也不直接丢弃最新草稿', async () => {
  // 资源备注 409
  const itemView = await createFixture({ failures: [409] })
  itemView.editItemNote('item-1', '冲突前A')
  await itemView.saveItemNoteByKeyboard('item-1')
  itemView.editItemNote('item-1', '冲突后继续编辑B')
  await itemView.clickRetry()
  assert.equal(itemView.dialog()?.title, itemView.words.reloadTitle)
  assert.equal(itemView.itemTextarea('item-1').value, '冲突后继续编辑B')
  assert.equal(itemView.requests.length, 1)
  assert.equal(itemView.loads, 1)

  // 取消保留最新草稿 B
  await itemView.act(() => itemView.dialog().onClose())
  assert.equal(itemView.itemTextarea('item-1').value, '冲突后继续编辑B')

  // 确认重新加载才拉取服务端最新内容
  await itemView.clickRetry()
  await itemView.act(() => itemView.dialog().onConfirm())
  assert.equal(itemView.loads, 2)
  assert.equal(itemView.requests.length, 1)
  assert.equal(itemView.itemTextarea('item-1').value, '旧资源备注一')

  // 分区备注 409
  const secView = await createFixture({ failures: [409] })
  secView.editSection(0, { note: '分区冲突A' })
  await secView.saveSectionByKeyboard(0, 'note')
  secView.editSection(0, { note: '分区冲突后编辑B' })
  await secView.clickRetry()
  assert.equal(secView.dialog()?.title, secView.words.reloadTitle)
  assert.equal(secView.sectionInputs(0).note.value, '分区冲突后编辑B')
  assert.equal(secView.requests.length, 1)
  await secView.act(() => secView.dialog().onConfirm())
  assert.equal(secView.loads, 2)
  assert.equal(secView.sectionInputs(0).note.value, '旧分区备注一')
})
