import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { words } from '../src/site/space/words.ts'
import { copyFor } from '../src/site/space/lex.ts'
import { DEFAULT_LOCALE, localeFromParam, localizedPath } from '../src/site/i18n.ts'

async function mountAccountSafety(overrides = {}, storage = new Map()) {
  const path = new URL('../src/site/space/security.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'security.tsx', { jsx: { runtime: 'automatic' } })
  const slots = []
  const effects = []
  const cleanups = []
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
      const cleanup = setup()
      slots[i] = { deps, cleanup }
      if (cleanup) cleanups[i] = cleanup
    })
  }

  const jsx = (type, props) => ({ type, props })
  let pendingTask = Promise.resolve()
  let taskError = ''
  const scope = {
    words,
    copyFor,
    DEFAULT_LOCALE,
    localeFromParam,
    localizedPath,
    useState,
    useEffect,
    useLayoutEffect: useEffect,
    useRef: value => useState(() => ({ current: value }))[0],
    memo: x => x,
    useMemo: fn => fn(),
    useCallback: fn => fn,
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
    useData: () => ({ data: { address: '', verified: null, policy: { email: true }, sessions: 1, recovery: {} }, retry() {} }),
    useTask: () => ({
      busy: false,
      clear() { taskError = '' },
      message: taskError ? jsx('p', { role: 'alert', children: taskError }) : null,
      run(task) {
        pendingTask = (async () => {
          try {
            await task()
          } catch (err) {
            taskError = err?.message || 'failed'
          }
        })()
        return pendingTask
      },
    }),
    recoveryWords: () => ({}),
    fields: event => event.values,
    sessionStorage: {
      get length() { return storage.size },
      key: i => [...storage.keys()][i] ?? null,
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k),
    },
    window: {
      setInterval: () => 1,
      clearInterval() {},
      addEventListener() {},
      removeEventListener() {},
    },
    ...overrides,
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

  const component = runInNewContext(source + '\nAccountSafety', scope)

  function render(props) {
    index = 0
    const view = component(props)
    for (const run of effects.splice(0)) run()
    return view
  }

  function unmount() {
    for (const cleanup of cleanups) {
      if (typeof cleanup === 'function') cleanup()
    }
  }

  return {
    render,
    unmount,
    storage,
    waitTask: () => pendingTask,
    getTaskError: () => taskError,
  }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

function openChangeDialog(render, props) {
  const view = render(props)
  const btn = elements(view).find(n => n.type === 'Action' && n.props.children === copyFor(props.locale).change)
  assert.ok(btn, '应找到修改密码入口按钮')
  btn.props.click()
  return render(props)
}

test('当前账号改密成功：清理草稿、广播通知并跳转登录页', async () => {
  const cleared = []
  let notified = 0
  const redirects = []
  const apiCalls = []
  const props = { locale: 'zh', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

  const { render, waitTask } = await mountAccountSafety({
    api: async (_url, body, account) => {
      apiCalls.push({ body, account })
      return { ok: true }
    },
    clearOtherDrafts: id => cleared.push(id),
    notifyPublication: () => { notified++ },
    location: { replace: url => redirects.push(url) },
  })

  const dialogView = openChangeDialog(render, props)
  const form = elements(dialogView).find(n => n.type === 'form')
  form.props.onSubmit({ values: { password: 'old-password-1', next: 'new-password-2' } })
  await waitTask()

  assert.equal(apiCalls.length, 1)
  assert.equal(apiCalls[0].account, 'user-a')
  assert.equal(apiCalls[0].body.action, 'password')
  assert.deepEqual(cleared, [null])
  assert.equal(notified, 1)
  assert.deepEqual(redirects, ['/?login=1'])
})

test('当前账号改密失败：不清理草稿、不广播、不跳转', async () => {
  const cleared = []
  let notified = 0
  const redirects = []
  const props = { locale: 'en', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

  const { render, waitTask, getTaskError } = await mountAccountSafety({
    api: async () => { throw new Error('Current password is incorrect') },
    clearOtherDrafts: id => cleared.push(id),
    notifyPublication: () => { notified++ },
    location: { replace: url => redirects.push(url) },
  })

  const dialogView = openChangeDialog(render, props)
  const form = elements(dialogView).find(n => n.type === 'form')
  form.props.onSubmit({ values: { password: 'wrong-password', next: 'new-password-2' } })
  await waitTask()

  assert.equal(getTaskError(), 'Current password is incorrect')
  assert.deepEqual(cleared, [])
  assert.equal(notified, 0)
  assert.deepEqual(redirects, [])
})

test('五语环境下新旧密码相同时前端立即拦截并给出对应语言提示，不发请求不清理草稿', async () => {
  const expected = {
    zh: '新密码不能与当前密码相同。',
    en: 'New password must be different from your current password.',
    ko: '새 비밀번호는 현재 비밀번호와 달라야 합니다.',
    ja: '新しいパスワードは現在のパスワードと異なるものにしてください。',
    tr: 'Yeni parola mevcut parolanızdan farklı olmalıdır.',
  }

  for (const [locale, expectedText] of Object.entries(expected)) {
    let apiCount = 0
    const cleared = []
    const redirects = []
    const props = { locale, desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

    const { render } = await mountAccountSafety({
      api: async () => { apiCount++; return { ok: true } },
      clearOtherDrafts: id => cleared.push(id),
      notifyPublication: () => {},
      location: { replace: url => redirects.push(url) },
    })

    const dialogView = openChangeDialog(render, props)
    const form = elements(dialogView).find(n => n.type === 'form')
    form.props.onSubmit({ values: { password: 'same-password-1', next: 'same-password-1' } })

    const updated = render(props)
    const alert = elements(updated).find(n => n.type === 'p' && n.props.role === 'alert')
    assert.equal(alert?.props.children, expectedText, `${locale} 应显示可理解的同密码提示`)
    assert.equal(apiCount, 0)
    assert.deepEqual(cleared, [])
    assert.deepEqual(redirects, [])
  }
})

test('跨账号迟到响应：A 改密未返回时切到 B 并写下 6 份草稿，A 迟到成功不得清理 B 草稿、广播或跳转', async () => {
  let resolveA
  const cleared = []
  let notified = 0
  const redirects = []
  const storage = new Map([['swan:theme', 'dark']])

  const propsA = { locale: 'zh', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }
  const propsB = { locale: 'zh', desk: { user: { id: 'user-b', name: 'bob', role: 'member' } }, refresh: async () => {} }

  const { render, waitTask } = await mountAccountSafety({
    api: () => new Promise(resolve => { resolveA = resolve }),
    clearOtherDrafts: id => {
      cleared.push(id)
      for (const k of [...storage.keys()]) {
        if (k.startsWith('swan:studio:')) storage.delete(k)
      }
    },
    notifyPublication: () => { notified++ },
    location: { replace: url => redirects.push(url) },
  }, storage)

  // 1. 账号 A 发起改密，请求挂起
  const dialogA = openChangeDialog(render, propsA)
  elements(dialogA).find(n => n.type === 'form').props.onSubmit({
    values: { password: 'old-password-1', next: 'new-password-2' },
  })

  // 2. 切换工作台到账号 B，并写下编辑器与反馈回复共 6 份草稿
  render(propsB)
  const draftsB = [
    'swan:studio:user-b:new',
    'swan:studio:user-b:work:w1',
    'swan:studio:user-b:remix:r1',
    'swan:studio:user-b:feedback:member:t1',
    'swan:studio:user-b:feedback:member:t2',
    'swan:studio:user-b:feedback:staff:t3',
  ]
  for (const key of draftsB) storage.set(key, '{"draft":true}')

  // 3. A 的改密响应迟到返回成功
  resolveA({ ok: true })
  await waitTask()

  // 4. B 的 6 份草稿与无关偏好完整保留，不触发清理、广播与跳转
  assert.deepEqual([...storage.keys()].sort(), ['swan:theme', ...draftsB].sort())
  assert.deepEqual(cleared, [])
  assert.equal(notified, 0)
  assert.deepEqual(redirects, [])
})

test('组件卸载后迟到响应：不得清理草稿、广播或跳转', async () => {
  let resolveA
  const cleared = []
  let notified = 0
  const redirects = []
  const propsA = { locale: 'zh', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

  const { render, unmount, waitTask } = await mountAccountSafety({
    api: () => new Promise(resolve => { resolveA = resolve }),
    clearOtherDrafts: id => cleared.push(id),
    notifyPublication: () => { notified++ },
    location: { replace: url => redirects.push(url) },
  })

  const dialogA = openChangeDialog(render, propsA)
  elements(dialogA).find(n => n.type === 'form').props.onSubmit({
    values: { password: 'old-password-1', next: 'new-password-2' },
  })

  unmount()
  resolveA({ ok: true })
  await waitTask()

  assert.deepEqual(cleared, [])
  assert.equal(notified, 0)
  assert.deepEqual(redirects, [])
})

test('同源广播不可用时：已成功的改密仍清理草稿并完成登出跳转，不向界面报告失败', async () => {
  const cleared = []
  const redirects = []
  const props = { locale: 'en', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

  const { render, waitTask, getTaskError } = await mountAccountSafety({
    api: async () => ({ ok: true }),
    clearOtherDrafts: id => cleared.push(id),
    notifyPublication: () => { throw new Error('BroadcastChannel unavailable') },
    location: { replace: url => redirects.push(url) },
  })

  const dialogView = openChangeDialog(render, props)
  elements(dialogView).find(n => n.type === 'form').props.onSubmit({
    values: { password: 'old-password-1', next: 'new-password-2' },
  })
  await waitTask()

  assert.equal(getTaskError(), '')
  assert.deepEqual(cleared, [null])
  assert.deepEqual(redirects, ['/en?login=1'])
})

test('无绑定邮箱提交注销后延迟回包且页面已卸载/登出：仍保留注销撤销凭证 savePending', async () => {
  let resolveClose
  const storage = new Map()
  const props = { locale: 'zh', desk: { user: { id: 'user-a', name: 'alice', role: 'member' } }, refresh: async () => {} }

  const { render, unmount, waitTask } = await mountAccountSafety({
    api: () => new Promise(resolve => { resolveClose = resolve }),
    clearOtherDrafts: () => {},
    notifyPublication: () => {},
    location: { replace: () => {} },
  }, storage)

  const view = render(props)
  const closeBtn = elements(view).find(n => n.type === 'Action' && n.props.children === copyFor('zh').close)
  assert.ok(closeBtn, '应找到注销账号入口按钮')
  closeBtn.props.click()
  const dialog = render(props)
  elements(dialog).find(n => n.type === 'form').props.onSubmit({
    values: { password: 'old-password-1', confirm: 'alice', understood: 'on' },
  })

  // 回包前页面卸载（如切走工作台其他页或先收到登出状态）
  unmount()
  const dueAt = Date.now() + 86400000
  resolveClose({ ok: true, pending: { cancelToken: 'cancel-tok-delayed', dueAt, graceHours: 24 } })
  await waitTask()

  const saved = JSON.parse(storage.get('swan:pending-close') || 'null')
  assert.equal(saved?.cancelToken, 'cancel-tok-delayed')
  assert.equal(saved?.account, 'user-a')
  assert.equal(saved?.name, 'alice')
})
