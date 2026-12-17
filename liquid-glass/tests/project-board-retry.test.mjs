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
const labels = await compile('project-board-words.tsx')
const editor = await compile('project-board-editor.tsx')

// 只渲染 BoardEditor，保留跨渲染的状态和 ref，子组件只记录传入的属性。
async function fixture(failures, locale = 'zh') {
  const board = { id: 'one', revision: 3, title: '项目板', description: '原文', theme: 'lagoon', coverRef: '',
    visibility: 'private', items: [], sections: [], counts: { items: 0, ready: 0 } }
  const slots = [], elements = [], requests = []
  let cursor = 0, mounted = false, loads = 0, backs = 0
  class ApiIssue extends Error {}
  const { BoardEditor, boardWords } = runInNewContext(labels + '\n' + editor + '\n({ BoardEditor, boardWords })', {
    async api(url, body) {
      if (!body) { loads++; return board }
      requests.push({ ...body })
      const status = failures.shift()
      if (status) throw Object.assign(new ApiIssue(), { status })
      return { ...board, ...body, revision: board.revision + 1 }
    },
    ApiIssue, noticeMessage: (_, error, fallback) => fallback,
    document: { activeElement: null }, HTMLElement: class {}, window: { scrollX: 0, scrollY: 0 },
    memo: fn => fn, useCallback: fn => fn,
    useEffect(effect) { if (!mounted) effect() },
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial } },
    element(tag, props, ...children) {
      const node = { tag, ...props, children }
      elements.push(node)
      return node
    },
    fragment: 'fragment', GlassButton: 'button', GlassButtonGroup: 'group', GlassButtonGroupItem: 'item',
    GlassButtonGroupSeparator: 'separator', Icon: 'icon', PortalInput: 'input', SwanSelect: 'select',
    BoardCoverArt: 'cover', BoardVisibility: 'visibility', ThemePicker: 'theme', ExportPanel: 'export', ConfirmDialog: 'dialog',
  })
  const words = boardWords(locale)
  const find = (tag, text) => elements.find(el => el.tag === tag && (!text || el.children.includes(text)))
  function render() {
    cursor = elements.length = 0
    BoardEditor({ id: board.id, locale, account: 'user', limits: {}, onBack: () => backs++ })
    mounted = true
    const form = find('form')
    if (form?.ref) form.ref.current = { requestSubmit: () => form.onSubmit({ preventDefault() {} }) }
  }
  async function update(action) {
    action()
    await new Promise(resolve => setImmediate(resolve))
    render()
  }
  await update(render)
  return {
    words, requests, find, update, get loads() { return loads }, get backs() { return backs },
    edit(value) { find('textarea').onChange({ target: { value } }); render() },
    save: () => update(() => find('form').onSubmit({ preventDefault() {} })),
    click(text) {
      const button = find('button', text)
      assert.ok(button && !button.disabled, text)
      return update(button.onClick)
    },
  }
}

test('保存 A 失败后，五种语言的重试均提交当前设置 B，成功后解除返回确认', async () => {
  for (const locale of LOCALES) {
    const view = await fixture([503], locale)
    const { words, find, requests } = view
    view.edit('A')
    await view.save()
    find('input').onValueChange(' 新标题 ')
    find('theme').onChange('mint')
    view.edit(' B ')
    await view.click(words.retry)
    assert.deepEqual(requests.map(r => r.description), ['A', 'B'])
    assert.deepEqual(requests[1], { action: 'save', id: 'one', revision: 3, title: '新标题', description: 'B', theme: 'mint', cover: 'auto' })
    assert.equal(find('textarea').value, 'B')
    assert.equal(find('button', words.saveMeta).disabled, true)
    assert.ok(find('span', words.saved))
    assert.ok(!find('button', words.retry))
    await view.click(words.back)
    assert.equal(view.backs, 1)
  }
})

test('原稿可重试，连续失败时保留最新草稿和返回确认', async () => {
  const view = await fixture([503, 503, 503])
  const { words, find, requests } = view
  view.edit('A')
  await view.save()
  await view.click(words.retry)
  view.edit('B')
  await view.click(words.retry)
  assert.deepEqual(requests.map(r => r.description), ['A', 'A', 'B'])
  assert.equal(find('textarea').value, 'B')
  assert.ok(find('span', words.unsaved))
  assert.ok(!find('span', words.saved))
  assert.ok(find('button', words.retry))
  await view.click(words.back)
  assert.equal(find('dialog').title, words.leaveTitle)
  assert.equal(view.backs, 0)
  await view.update(find('dialog').onClose)
  await view.click(words.retry)
  assert.deepEqual(requests[3], requests[2])
  assert.equal(find('textarea').value, 'B')
  assert.ok(find('span', words.saved))
})

test('还原设置不再提交，重试校验当前标题', async () => {
  const view = await fixture([503])
  const { words, find, requests } = view
  view.edit('A')
  await view.save()
  view.edit(' 原文 ')
  assert.ok(find('button', words.retry).disabled)
  await view.save()
  assert.equal(requests.length, 1)
  find('input').onValueChange('   ')
  view.edit('B')
  await view.click(words.retry)
  assert.equal(requests.length, 1)
  assert.equal(find('textarea').value, 'B')
  assert.ok(find('span', words.saveError))
})

test('409 重试须确认重新加载，不能提交设置或直接丢弃草稿', async () => {
  const view = await fixture([409])
  const { words, find } = view
  view.edit('A')
  await view.save()
  view.edit('B')
  await view.click(words.retry)
  assert.equal(find('dialog').title, words.reloadTitle)
  assert.equal(find('textarea').value, 'B')
  assert.equal(view.loads, 1)
  await view.update(find('dialog').onConfirm)
  assert.equal(view.loads, 2)
  assert.equal(view.requests.length, 1)
  assert.equal(find('textarea').value, '原文')
})

test('发布失败后仍重试发布，保留未提交的设置', async () => {
  const view = await fixture([503])
  const { words, requests, find } = view
  await view.click(words.publish)
  view.edit('B')
  await view.click(words.retry)
  assert.deepEqual(requests.map(r => r.action), ['share', 'share'])
  assert.equal(find('textarea').value, 'B')
  assert.ok(find('span', words.unsaved))
})
