import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import * as selection from '../src/site/space/feedback-selection.ts'

const { buildFeedbackQuery, nextStaffSelectionAfterAction } = selection

test('刷新后只恢复同一账号、角色和线程的回复，旧请求不会删除重写的同文草稿', () => {
  const values = new Map()
  const storage = () => ({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  })
  const { createFeedbackDrafts, feedbackDraftKey } = selection
  const first = createFeedbackDrafts(storage)
  const key = feedbackDraftKey('a', true, 'one')
  first.set(key, { text:'处理中' })
  const reopened = createFeedbackDrafts(storage)
  assert.equal(reopened.get(key).text, '处理中')
  for (const other of [['b', true, 'one'], ['a', false, 'one'], ['a', true, 'two']]) {
    assert.equal(reopened.get(feedbackDraftKey(...other)), undefined)
  }
  reopened.set(key, { text:'处理中' })
  first.delete(key)
  assert.equal(createFeedbackDrafts(storage).get(key).text, '处理中')
  reopened.delete(key)
  assert.equal(values.size, 0)
})

test('标签页禁止存储时仍可在收件箱中编辑和清除草稿', () => {
  const drafts = selection.createFeedbackDrafts(() => { throw new Error('blocked') })
  drafts.set('one', { text:'暂存' })
  assert.equal(drafts.get('one').text, '暂存')
  drafts.delete('one')
  assert.equal(drafts.get('one'), undefined)
})

test('默认展示的反馈 A 接手后锁定 item=A，不跳到未分配队列的下一项 B', () => {
  const { nextPicked, needsRetry } = nextStaffSelectionAfterAction('', 'fb-a', 'claim')
  assert.equal(nextPicked, 'fb-a')
  assert.equal(needsRetry, false)
  const query = buildFeedbackQuery('unassigned', 1, '', nextPicked)
  assert.equal(query, 'scope=unassigned&page=1&q=&item=fb-a')
})

test('手动选中 A 后接手或退回，保持选中 A 并触发刷新以同步最新处理人与修订号', () => {
  const claimed = nextStaffSelectionAfterAction('fb-a', 'fb-a', 'claim')
  assert.equal(claimed.nextPicked, 'fb-a')
  assert.equal(claimed.needsRetry, true)

  const released = nextStaffSelectionAfterAction('fb-a', 'fb-a', 'release')
  assert.equal(released.nextPicked, 'fb-a')
  assert.equal(released.needsRetry, true)
})

test('回复、采纳或结束后清空选中以便回到列表处理下一条', () => {
  for (const action of ['reply', 'resolve', 'accept']) {
    const next = nextStaffSelectionAfterAction('fb-a', 'fb-a', action)
    assert.equal(next.nextPicked, '')
    assert.equal(next.needsRetry, false)
  }
})

// Exercise the desk and keyed conversation handlers with an unresolved PATCH.
const source = readFileSync(new URL('../src/site/space/feedback.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'feedback.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, ''))

function inbox(assigned = false) {
  const items = ['a', 'b'].map(id => ({ id, kind:'idea', updated:1, status:'open', mine:assigned, handler:assigned ? 'me' : '' }))
  const drafts = new Map(), desk = [], elements = []
  const request = Promise.withResolvers()
  const staff = { refresh:0, notify() {}, changed() { staff.refresh++ } }
  let slots, cursor, thread, pane, query, body, retries = 0
  function useState(initial) {
    const target = slots, index = cursor++
    if (!(index in target)) target[index] = typeof initial === 'function' ? initial() : initial
    return [target[index], next => { target[index] = typeof next === 'function' ? next(target[index]) : next }]
  }
  const context = {
    ...selection, useState, useRef: value => useState({ current:value })[0], useEffect() {}, useLayoutEffect() {},
    element(type, props, ...children) { const el = { type, ...props, children }; elements.push(el); return el },
    memo: component => component, fragment:'fragment', location:{}, navigator:{ platform:'' },
    words: () => ({}), copyFor: () => ({}), feedbackWords: () => ({ next:'next' }), shortDate: () => '',
    Icon:'icon', HugeiconsIcon:'icon', RefreshIcon:1, ArrowUp02Icon:2, GlassInput:'search', SwanSelect:'filter',
    GlassButton:'button', GlassButtonGroup:'group', GlassButtonGroupItem:'item', GlassButtonGroupText:'text', GlassButtonGroupSeparator:'sep',
    api(_url, payload) { body = payload; return request.promise },
    useData(url) {
      query = new URL(url, 'https://example.test').searchParams
      const selected = items.find(row => row.id === query.get('item')) || items[0]
      return { data:{ items, selected, total:4, page:Number(query.get('page')), perPage:2 }, retry() { retries++ } }
    },
  }
  script.runInNewContext(context)
  function render() {
    slots = desk
    cursor = elements.length = 0
    context.FeedbackDesk({ locale:'zh', account:'me', drafts, staff, start:'all' })
    const props = elements.find(el => el.type === context.Conversation)
    if (thread !== props.key) { thread = props.key; pane = [] }
    slots = pane
    cursor = 0
    context.Conversation(props)
    return query
  }
  render()
  return {
    render, find: predicate => elements.find(predicate),
    pick(id) { elements.find(el => el['data-id'] === id).onClick(); render() },
    write(value) { elements.find(el => el.type === 'textarea').onChange({ target:{ value } }); render() },
    note: () => elements.find(el => el.type === 'textarea').value,
    submit(label) { elements.find(el => el.children[0] === label).onClick(); return body },
    async finish(expectedRetries = 0) {
      request.resolve({})
      await new Promise(resolve => setImmediate(resolve))
      const params = render()
      assert.equal(staff.refresh, 1)
      assert.equal(retries, expectedRetries)
      return params
    },
  }
}

test('接手或退回完成时保留后选的 B 和两条独立草稿，仍通知后台刷新', async () => {
  for (const assigned of [false, true]) {
    const desk = inbox(assigned)
    desk.write('A 草稿')
    const body = desk.submit(assigned ? '退回' : '接手处理')
    assert.equal(body.id, 'a')
    assert.equal('message' in body, false)
    desk.pick('b')
    desk.write('B 草稿')
    assert.equal((await desk.finish()).get('item'), 'b')
    assert.equal(desk.note(), 'B 草稿')
    desk.pick('a')
    assert.equal(desk.note(), 'A 草稿')
  }
})

test('接手期间返回手机列表、翻页、搜索或切换筛选，迟到响应不打开 A', async () => {
  for (const action of ['back', 'next', 'search', 'filter']) {
    const desk = inbox()
    if (action === 'back') desk.pick('a')
    desk.submit('接手处理')
    if (action === 'back') desk.find(el => el.className?.includes('fb-back')).onClick()
    else if (action === 'next') desk.find(el => el['aria-label'] === 'next').onClick()
    else desk.find(el => el.type === action).onValueChange('mine')
    const params = await desk.finish()
    assert.equal(params.has('item'), false, action)
    if (action === 'next') assert.equal(params.get('page'), '2')
  }
})

test('未切换时，接手或退回后保持 A 和草稿，已手动选中时重试同步详情', async () => {
  for (const assigned of [false, true]) {
    const desk = inbox(assigned)
    if (assigned) desk.pick('a')
    desk.write('稍后回复')
    desk.submit(assigned ? '退回' : '接手处理')
    assert.equal((await desk.finish(assigned ? 1 : 0)).get('item'), 'a')
    assert.equal(desk.note(), '稍后回复')
  }
})

test('回复成功不清空后选的 B，也不删除切回 A 后重新输入的草稿', async () => {
  for (const next of [null, '', '新内容', '已发送']) {
    const desk = inbox()
    desk.pick('a')
    desk.write('已发送')
    assert.equal(desk.submit('发送回复').message, '已发送')
    desk.pick('b')
    desk.write('B 草稿')
    if (next !== null) desk.pick('a')
    if (next) desk.write(next)
    assert.equal((await desk.finish()).get('item'), next === null ? 'b' : 'a')
    assert.equal(desk.note(), next ?? 'B 草稿')
    desk.pick('b')
    assert.equal(desk.note(), 'B 草稿')
    desk.pick('a')
    assert.equal(desk.note(), next || '')
  }
})
