import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import * as project from '../src/site/space/lab-project.ts'
import { words } from '../src/site/space/words.ts'
import { labWords } from '../src/site/space/lab-words.ts'

async function mountLabHistory(apiImpl) {
  const path = new URL('../src/site/space/lab-history.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'lab-history.tsx', {
    jsx: { runtime: 'automatic' },
  })
  const slots = []
  const effects = []
  let index = 0
  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  }
  function useEffect(setup, deps) {
    const i = index++
    const old = slots[i]
    if (old && deps?.every((v, j) => v === old.deps[j])) return
    effects.push(() => {
      old?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }
  const jsx = (type, props) => ({ type, props })
  const scope = {
    ...project,
    words,
    labWords,
    AbortController,
    api: apiImpl,
    useState,
    useEffect,
    useLayoutEffect: useEffect,
    useRef: value => useState(() => ({ current: value }))[0],
    useMemo: fn => fn(),
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
  }
  const source = code
    .replace(/^import .*;$/gm, line => {
      for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
        const key = name.trim().split(' as ').at(-1)
        if (!(key in scope)) scope[key] = key
      }
      return ''
    })
    .replace(/^export /gm, '')
  const LabHistory = runInNewContext(source + '\nLabHistory', scope)

  function render(props) {
    index = 0
    const view = LabHistory(props)
    for (const run of effects.splice(0)) run()
    return view
  }
  function unmount() {
    for (const slot of slots) slot?.cleanup?.()
  }
  return { render, unmount }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('历史列表加载失败时可原位重试，连续点击不产生并发重复请求，且覆盖五语文案', async () => {
  const requests = []
  let listCalls = 0
  const { render, unmount } = await mountLabHistory((_url, body, _account, signal) => {
    requests.push({ ...body, signal })
    if (!body.revision) {
      listCalls++
      if (listCalls === 1) return Promise.reject(new Error('network'))
      return Promise.resolve({
        items: [
          { version: 2, updated: 2000, format: 'html' },
          { version: 1, updated: 1000, format: 'html' },
        ],
      })
    }
    return Promise.resolve({ version: body.revision, updated: 2000, format: 'html', code: '<div>v2</div>' })
  })

  const baseProps = {
    id: 'w-hist-1',
    account: 'alice',
    locale: 'zh',
    code: '<div>current</div>',
    format: 'html',
    restore() {},
    close() {},
  }

  render(baseProps)
  await flush()
  let view = render(baseProps)

  // 失败态出现重试按钮，不出现回退按钮
  const retryBtn = elements(view).find(n => n.type === 'GlassButton' && n.props.children === words('zh').retry)
  assert.ok(retryBtn, '列表失败时应展示重试按钮')
  assert.equal(
    elements(view).find(n => n.type === 'GlassButton' && n.props.children === labWords('zh').rollback),
    undefined,
    '失败态不可展示恢复旧内容按钮',
  )

  // 连续点击两次重试：仅触发一次列表重试请求
  retryBtn.props.onClick()
  retryBtn.props.onClick()
  render(baseProps)
  await flush()
  view = render(baseProps)
  await flush()
  view = render(baseProps)

  const listReqs = requests.filter(r => r.action === 'history' && r.revision === undefined)
  const revReqs = requests.filter(r => r.action === 'history' && r.revision === 2)
  assert.equal(listReqs.length, 2, '列表首次失败 + 单次重试共 2 次，无并发重复')
  assert.equal(revReqs.length, 1, '列表恢复后仅请求当前默认版本 v2')
  assert.ok(
    elements(view).find(n => n.type === 'GlassButton' && n.props.children === labWords('zh').rollback),
    '恢复成功后应允许回退到 v2',
  )

  // 五语文案均存在 retry 与 failed
  for (const loc of ['zh', 'en', 'ko', 'ja', 'tr']) {
    assert.ok(words(loc).retry.length > 0)
    assert.ok(words(loc).failed.length > 0)
  }
  unmount()
})

test('单个版本加载失败时仅重试当前版本，切换版本或关闭后旧响应不会覆盖当前对比', async () => {
  const requests = []
  let failV1 = true
  let resolveSlowV2
  const { render, unmount } = await mountLabHistory((_url, body, _account, signal) => {
    requests.push({ ...body, signal })
    if (!body.revision) {
      return Promise.resolve({
        items: [
          { version: 2, updated: 2000, format: 'html' },
          { version: 1, updated: 1000, format: 'html' },
        ],
      })
    }
    if (body.revision === 2) {
      return new Promise(resolve => {
        resolveSlowV2 = () => resolve({ version: 2, updated: 2000, format: 'html', code: '<div>v2-slow</div>' })
      })
    }
    if (body.revision === 1) {
      if (failV1) {
        failV1 = false
        return Promise.reject(new Error('timeout'))
      }
      return Promise.resolve({ version: 1, updated: 1000, format: 'html', code: '<div>v1-ok</div>' })
    }
    return Promise.reject(new Error('unexpected'))
  })

  const baseProps = {
    id: 'w-hist-2',
    account: 'alice',
    locale: 'en',
    code: '<div>current</div>',
    format: 'html',
    restore() {},
    close() {},
  }

  // 初始加载列表 -> 自动发起 v2（挂起）
  render(baseProps)
  await flush()
  let view = render(baseProps)

  // 切换到 v1（失败）
  const select = elements(view).find(n => n.type === 'SwanSelect')
  assert.ok(select)
  select.props.onValueChange('1')
  render(baseProps)
  await flush()
  view = render(baseProps)

  // 此时慢的 v2 响应晚到 -> 已被 abort，不应覆盖当前 v1 失败态
  resolveSlowV2()
  await flush()
  view = render(baseProps)

  const retryBtn = elements(view).find(n => n.type === 'GlassButton' && n.props.children === words('en').retry)
  assert.ok(retryBtn, 'v1 失败后仍应停留在错误态并提供重试按钮')
  assert.equal(
    elements(view).find(n => n.type === 'GlassButton' && n.props.children === labWords('en').rollback),
    undefined,
    'v1 失败时不可恢复旧内容',
  )

  // 点击重试 -> 仅重新请求 v1，不重新请求列表
  const listCountBefore = requests.filter(r => r.revision === undefined).length
  retryBtn.props.onClick()
  retryBtn.props.onClick()
  render(baseProps)
  await flush()
  view = render(baseProps)

  assert.equal(
    requests.filter(r => r.revision === undefined).length,
    listCountBefore,
    '单版本重试不应重复请求历史列表',
  )
  assert.equal(
    requests.filter(r => r.revision === 1).length,
    2,
    'v1 失败 + 单次重试共 2 次，无并发重复',
  )
  const rollbackBtn = elements(view).find(n => n.type === 'GlassButton' && n.props.children === labWords('en').rollback)
  assert.ok(rollbackBtn, 'v1 重试成功后展示回退按钮')
  unmount()
})
