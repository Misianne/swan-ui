import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES, brand, localeFromParam, localizedPath } from '../src/site/i18n.ts'
import { siteWrite } from '../src/site/write-policy.ts'
import { words } from '../src/site/space/words.ts'

async function compile(file) {
  const source = readFileSync(new URL('../src/site/space/' + file, import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, file, {
    jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
  })
  return code.replace(/^import .*$/gm, '').replace(/^export /gm, '')
}
const model = await compile('model.ts')
const workspace = await compile('workspace.tsx')
const library = await compile('library.tsx')
const desk = id => Response.json(id ? {
  user: { id, name: 'member-' + id }, access: { unread: 0 }, saved: [], recent: [], works: [],
  records: [], folders: [], recentAt: {}, savedAt: {},
} : { user: null })
const rejected = status => new Response('', { status })

// Exercise the actual request, workspace and folder form with synthetic data.
async function fixture(hash = 'boards', locale = 'zh') {
  let cursor = 0, nextRead = () => desk('a'), reply, libraryKey, tick, focused = true
  const slots = [], nodes = [], writes = [], reads = []
  const window = Object.assign(new EventTarget(), { scrollTo() {}, setInterval(fn) { tick = fn }, clearInterval() { tick = null } })
  const document = Object.assign(new EventTarget(), {
    documentElement: {}, visibilityState: 'visible', hasFocus: () => focused,
  })
  const shield = {
    open: false, shows: 0, closes: 0,
    showModal() { this.shows++; this.open = true },
    close() { this.closes++; this.open = false },
  }
  function effect(fn, deps) {
    const index = cursor++, old = slots[index]
    if (old && deps.every((value, i) => value === old.deps[i])) return
    old?.cleanup?.()
    slots[index] = { deps, cleanup: fn() }
  }
  const components = Object.fromEntries([...(workspace + library).matchAll(/element\(([A-Z]\w*)\b/g)].map(([, name]) => [name, name]))
  const source = model + '\n' + workspace + '\n({ Workspace, api, renderLibrary: (() => {\n' + library + '\nreturn Library })() })'
  const { Workspace, api, renderLibrary } = runInNewContext(source, {
    ...components, fragment: 'fragment', Moon02Icon: '', Sun01Icon: '', Logout01Icon: '',
    window, document, location: { hash: '#' + hash, search: '?lang=' + locale },
    URLSearchParams, DOMException, AbortController, siteWrite, brand, LOCALES, localeFromParam, localizedPath,
    UI: { [locale]: { lang: {}, typography: {}, nav: {} }, zh: { lang: {}, typography: {}, nav: {} } },
    personal: ['profile'], words, copyFor: () => ({}), boardWords: () => ({}), clearOtherDrafts() {},
    useId: () => 'menu', useTheme: () => ['light'], warmTheme() {}, useWalkthrough: () => true,
    useCompactWorkspace: () => false, usePublication: () => ({ generation: 0 }),
    useEffect: effect, useLayoutEffect: effect, useEffectEvent: fn => fn,
    memo: fn => fn, useMemo: fn => fn(),
    useCallback(fn, deps) {
      const index = cursor++, old = slots[index]
      if (old && deps.every((value, i) => value === old.deps[i])) return old.fn
      slots[index] = { fn, deps }
      return fn
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial } },
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = initial
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    element(tag, props, ...children) {
      if (tag === 'dialog' && props.className === 'ws-identity') props.ref.current = shield
      const node = { tag, ...props, children }
      nodes.push(node)
      return node
    },
    async fetch(path, init) {
      if (path === '/api/desk?optional=1' || path === '/api/desk?summary=1&optional=1') {
        reads.push(init.signal)
        return nextRead(path)
      }
      writes.push({ path, ...init })
      return reply
    },
  })
  function render() {
    cursor = nodes.length = 0
    Workspace()
    const props = nodes.find(node => node.tag === 'Library')
    // A different workspace or tab remounts Library and clears its local form.
    const key = props && nodes.find(node => node.tag === 'main').key + '/' + props.key
    if (key !== libraryKey) { slots.length = cursor; libraryKey = key }
    if (props) renderLibrary(props)
  }
  async function flush() { await new Promise(resolve => setImmediate(resolve)); render() }
  render()
  await flush()
  await flush()
  const path = hash === 'boards' ? '/api/boards' : '/api/network'
  const body = hash === 'boards' ? { action: 'itemSave', note: 'draft' } : { action: 'profile', nickname: 'draft' }
  return {
    writes, reads, flush, render, nodes, shield,
    find: tag => nodes.find(node => node.tag === tag),
    gate: () => nodes.find(node => node.className === 'ws-gate'),
    setRead(read) { nextRead = read },
    setAccount(id) { nextRead = () => desk(id) },
    focus(read) { if (read) nextRead = read; focused = true; window.dispatchEvent(new Event('focus')) },
    blur(frame = false) {
      focused = frame
      document.activeElement = frame ? { tagName: 'IFRAME' } : null
      window.dispatchEvent(new Event('blur'))
    },
    visibility(state) {
      document.visibilityState = state
      document.dispatchEvent(new Event('visibilitychange'))
    },
    pageshow(persisted) { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })) },
    hashchange() { window.dispatchEvent(new Event('hashchange')) },
    tick() { return tick?.() },
    write(response) { return this.call(response, path, body, 'a') },
    call(response, ...args) {
      reply = response
      return api(...args)
    },
    patch(response) {
      reply = response
      return nodes.find(n => n.tag === 'Library').patch({ action: 'unsave', slug: 'switch' })
    },
    newFolder(name) {
      nodes.find(n => n.className === 'ws-create').onClick()
      render()
      this.find('PortalInput').onValueChange(name)
      render()
    },
    submit(response) {
      reply = response
      this.find('form').onSubmit({ preventDefault() {} })
    },
  }
}

test('项目板和个人资料首次写入 401 就显示五语登录入口，登录后不重放写入', async () => {
  const alerts = new Set()
  for (const hash of ['boards', 'profile']) for (const locale of LOCALES) {
    const h = await fixture(hash, locale)
    const child = hash === 'boards' ? 'ProjectBoards' : 'PersonalHome'
    assert.ok(h.find(child))
    const reads = h.reads.length
    await assert.rejects(h.write(rejected(401)), { status: 401 })
    h.render()
    assert.equal(h.reads.length, reads, '不等待后台轮询或工作台重读')
    assert.ok(h.gate())
    assert.equal(h.find(child), undefined)
    const alert = h.nodes.find(n => n.role === 'alert').children[0]
    assert.ok(alert && !alert.includes('已保存'))
    alerts.add(alert)
    const button = h.nodes.find(n => n.tag === 'GlassButton' && n.children.includes(words(locale).login))
    assert.ok(button && !button.disabled)
    button.onClick()
    h.render()
    h.setAccount(hash === 'boards' ? 'a' : 'b')
    h.find('SignIn').onSuccess()
    await h.flush()
    assert.equal(h.gate(), undefined)
    assert.equal(h.find('main').key, hash === 'boards' ? 'a' : 'b')
    assert.equal(h.writes.length, 1)
    assert.equal(h.writes[0].headers['X-Swan-Account'], 'a')
  }
  assert.equal(alerts.size, LOCALES.length)
})

test('迟到的工作台读取不能恢复旧账号，失效后重新获焦仍可登录', async () => {
  const h = await fixture()
  const late = Promise.withResolvers()
  h.blur()
  h.focus(() => late.promise)
  await assert.rejects(h.write(rejected(401)), { status: 401 })
  assert.ok(h.reads.at(-1).aborted)
  late.resolve(desk('a'))
  await h.flush()
  assert.ok(h.gate())
  h.blur()
  h.focus(() => desk(null))
  await h.flush()
  assert.ok(h.nodes.some(n => n.role === 'alert'))
  assert.ok(h.nodes.some(n => n.children.includes(words('zh').login)))
})

test('切号后和原账号重登后，旧请求的成功、401 与 409 都不能覆盖新会话', async () => {
  for (const account of ['a', 'b']) {
    const h = await fixture('profile')
    const late = [Response.json({ ok: true }), rejected(401), rejected(409)].map(response => {
      const wait = Promise.withResolvers()
      return { release: () => wait.resolve(response), request: h.write(wait.promise) }
    })
    if (account === 'a') {
      await assert.rejects(h.write(rejected(401)), { status: 401 })
      h.render()
    }
    h.blur()
    h.focus(() => desk(account))
    await h.flush()
    const reads = h.reads.length
    for (const { release, request } of late) {
      release()
      await assert.rejects(request, { name: 'AbortError' })
    }
    await h.flush()
    assert.equal(h.reads.length, reads)
    assert.equal(h.find('main').key, account)
    assert.equal(h.gate(), undefined)
  }
})

test('拒绝访问、断网和普通 409 保持编辑器，409 确认账号变化后才重置', async () => {
  const h = await fixture()
  const reads = h.reads.length
  await assert.rejects(h.write(rejected(403)), { status: 403 })
  await assert.rejects(h.write(Promise.reject(new TypeError('offline'))), /offline/)
  assert.equal(h.reads.length, reads)
  await assert.rejects(h.write(rejected(409)), { status: 409 })
  await h.flush()
  assert.equal(h.find('main').key, 'a')
  assert.equal(h.find('ProjectBoards').account, 'a')
  h.setAccount('b')
  await assert.rejects(h.write(rejected(409)), { status: 409 })
  await h.flush()
  assert.equal(h.find('main').key, 'b')
  assert.equal(h.find('ProjectBoards').account, 'b')
  assert.equal(h.writes.length, 4)
})

test('切换到收藏页后项目板 401 解除写锁，原收藏响应不能恢复旧工作台', async () => {
  const h = await fixture('saved')
  const board = Promise.withResolvers(), saved = Promise.withResolvers()
  const oldBoard = h.call(board.promise, '/api/boards', { action: 'itemSave' }, 'a')
  const oldSaved = h.patch(saved.promise)
  board.resolve(rejected(401))
  await assert.rejects(oldBoard, { status: 401 })
  h.render()
  assert.ok(h.gate())
  assert.equal(h.nodes.find(n => n.className === 'uc-primary').disabled, false)
  saved.resolve(desk('a'))
  assert.equal(await oldSaved, false)
  await h.flush()
  assert.ok(h.gate())
  assert.equal(h.find('Library'), undefined)
})

test('读取、登录、无关接口、账号不符和被中止的请求都不能触发工作台重登', async () => {
  const h = await fixture('profile')
  for (const args of [
    ['/api/boards', undefined, 'a'], ['/api/network'], ['/api/login', {}],
    ['/api/security', {}, 'a'], ['/api/network', {}, 'b'], ['/api/boards', {}],
  ]) {
    await assert.rejects(h.call(rejected(401), ...args), { status: 401 })
  }
  await assert.rejects(h.call(rejected(401), '/api/network', {}, 'a', AbortSignal.abort()), { name: 'AbortError' })
  h.render()
  assert.equal(h.gate(), undefined)
  assert.equal(h.find('PersonalHome').desk.user.id, 'a')
  await assert.rejects(h.write(rejected(401)), { status: 401 })
  h.render()
  assert.ok(h.gate())
})

test('工作台收藏写入 401 后可打开登录框，取消登录也不重放', async () => {
  const h = await fixture('saved')
  await assert.rejects(h.patch(rejected(401)), { status: 401 })
  h.render()
  assert.ok(h.gate())
  assert.ok(h.nodes.some(n => n.role === 'alert'))
  h.nodes.find(n => n.children.includes(words('zh').login)).onClick()
  h.render()
  h.find('SignIn').onClose()
  h.render()
  assert.ok(h.gate())
  assert.equal(h.find('SignIn'), undefined)
  assert.equal(h.writes.length, 1)
})

function assertPrivateViewRemoved(h) {
  assert.ok(!h.nodes.some(n => ['ws-user', 'ws-me', 'ws-collection'].includes(n.className)))
  assert.equal(h.find('Dialog'), undefined)
  assert.equal(h.find('PortalInput'), undefined)
}

test('收藏夹 409 释放写锁后立即复核，五语下复核失败仅重读，确认同账号后恢复草稿', async () => {
  const messages = new Set()
  for (const locale of LOCALES) {
    const h = await fixture('saved', locale)
    const read = Promise.withResolvers(), count = h.reads.length
    h.setRead(() => read.promise)
    h.newFolder('private draft')
    h.submit(rejected(409))
    await h.flush()
    assert.equal(h.reads.length, count + 1)
    assertPrivateViewRemoved(h)
    read.resolve(rejected(503))
    await h.flush()
    assertPrivateViewRemoved(h)
    const alert = h.nodes.find(n => n.role === 'alert')
    assert.ok(alert.children[0])
    messages.add(alert.children[0])
    h.setAccount('a')
    h.nodes.find(n => n.children.includes(words(locale).retry)).onClick()
    await h.flush()
    assert.equal(h.reads.length, count + 2)
    assert.equal(h.writes.length, 1)
    assert.equal(h.find('PortalInput').value, 'private draft')
    assert.equal(h.find('Library').pending, false)
    h.find('PortalInput').onValueChange('edited')
    h.render()
    h.submit(desk('a'))
    await h.flush()
    assert.equal(h.writes.length, 2)
    assert.equal(JSON.parse(h.writes[1].body).name, 'edited')
    assert.equal(h.find('Dialog'), undefined)
  }
  assert.equal(messages.size, LOCALES.length)
})

test('收藏夹 409 复核为新账号、未登录或 401 时卸载旧表单，重新登录也不重放', async () => {
  for (const next of [desk('b'), desk(null), rejected(401)]) {
    const h = await fixture('saved')
    h.setRead(() => next)
    h.newFolder('draft of a')
    h.submit(rejected(409))
    await h.flush()
    if (h.gate()) {
      assertPrivateViewRemoved(h)
      h.nodes.find(n => n.children.includes(words('zh').login)).onClick()
      h.render()
      h.setAccount('b')
      h.find('SignIn').onSuccess()
      await h.flush()
    }
    assert.equal(h.find('main').key, 'b')
    assert.equal(h.find('Dialog'), undefined)
    assert.equal(h.find('Library').desk.user.id, 'b')
    assert.equal(h.writes.length, 1)
    assert.equal(h.writes[0].headers['X-Swan-Account'], 'a')
    assert.equal(h.writes[0].method, 'PATCH')
  }
})

test('收藏夹 409 复核的迟到结果不能覆盖新身份，直接 503 仍保留草稿', async () => {
  const h = await fixture('saved')
  const count = h.reads.length
  h.newFolder('draft of a')
  h.submit(rejected(503))
  await h.flush()
  assert.equal(h.reads.length, count)
  assert.equal(h.find('PortalInput').value, 'draft of a')
  const late = Promise.withResolvers()
  h.setRead(() => late.promise)
  h.submit(rejected(409))
  await h.flush()
  assertPrivateViewRemoved(h)
  const signal = h.reads.at(-1)
  h.blur()
  h.focus(() => desk('b'))
  await h.flush()
  assert.equal(signal.aborted, true)
  late.resolve(desk('a'))
  await h.flush()
  assert.equal(h.find('main').key, 'b')
  assert.equal(h.find('Dialog'), undefined)
  assert.equal(h.writes.length, 2)
})

test('复核响应缺少账号标识时只显示重试，后续确认换号不恢复旧草稿', async () => {
  const h = await fixture('saved')
  h.setRead(() => Response.json({ user: { name: 'unverified' } }))
  h.newFolder('draft of a')
  h.submit(rejected(409))
  await h.flush()
  assertPrivateViewRemoved(h)
  assert.equal(h.gate(), undefined)
  h.setAccount('b')
  h.nodes.find(n => n.children.includes(words('zh').retry)).onClick()
  await h.flush()
  assert.equal(h.find('main').key, 'b')
  assert.equal(h.find('Dialog'), undefined)
  assert.equal(h.writes.length, 1)
})

test('重新激活时遮蔽原表单，复核慢或失败时不可提交，五语重试只读并保留同账号草稿', async () => {
  const progress = new Set(), failures = new Set()
  for (const locale of LOCALES) {
    const h = await fixture('saved', locale)
    const wait = Promise.withResolvers(), reads = h.reads.length
    h.newFolder('unsent')
    h.blur()
    h.focus(() => wait.promise)
    assert.ok(h.shield.open, '焦点事件返回前必须阻断旧页面')
    h.render()
    assert.ok(h.shield.open)
    progress.add(h.nodes.find(n => n.role === 'status').children[0])
    assert.equal(await h.patch(desk('a')), false)
    let prevented = false, stopped = false
    h.nodes.find(n => n.className === 'ws-shell').onSubmitCapture({
      preventDefault() { prevented = true }, stopPropagation() { stopped = true },
    })
    assert.ok(prevented && stopped)
    await h.tick()
    assert.equal(h.reads.length, reads + 1)
    wait.resolve(rejected(503))
    await h.flush()
    assert.ok(h.shield.open)
    failures.add(h.nodes.find(n => n.role === 'alert').children[0])
    assert.equal(await h.patch(desk('a')), false)
    h.setAccount('a')
    h.nodes.find(n => n.children.includes(words(locale).retry)).onClick()
    await h.flush()
    assert.equal(h.reads.length, reads + 2)
    assert.equal(h.writes.length, 0)
    assert.equal(h.shield.open, false)
    assert.equal(h.find('PortalInput').value, 'unsent')
  }
  assert.equal(progress.size, LOCALES.length)
  assert.equal(failures.size, LOCALES.length)
})

test('历史恢复和标签返回只触发一次复核，退出或换号后原表单不可恢复', async () => {
  for (const next of [desk('b'), desk(null), rejected(401)]) {
    const h = await fixture('saved'), slow = Promise.withResolvers()
    h.newFolder('private draft')
    const reads = h.reads.length
    h.setRead(() => slow.promise)
    h.pageshow(false)
    assert.equal(h.reads.length, reads)
    h.visibility('hidden')
    h.pageshow(true)
    h.visibility('visible')
    h.focus()
    h.render()
    assert.ok(h.shield.open)
    assert.equal(h.reads.length, reads + 1)
    slow.resolve(next)
    await h.flush()
    assert.ok(!h.shield.open)
    assert.equal(h.find('Dialog'), undefined)
    assert.ok(h.gate() || h.find('main').key === 'b')
    assert.equal(h.writes.length, 0)
  }
})

test('普通列表刷新或从 iframe 返回时不遮蔽，恢复缓存页时先复核再显示编辑器', async () => {
  const h = await fixture('new')
  const reads = h.reads.length
  const key = h.find('Editor').key
  h.focus()
  h.blur(true)
  h.focus()
  await h.flush()
  assert.equal(h.reads.length, reads)
  assert.equal(h.shield.shows, 0)
  const wait = Promise.withResolvers()
  h.setRead(() => wait.promise)
  h.pageshow(true)
  h.render()
  assert.ok(h.shield.open)
  wait.resolve(desk('a'))
  await h.flush()
  assert.equal(h.find('Editor').key, key)
  assert.equal(h.shield.closes, 1)
  h.setAccount('a')
  h.hashchange()
  await h.flush()
  assert.equal(h.shield.shows, 1)
  assert.equal(h.reads.length, reads + 2)
})

test('写入期间切回即遮蔽，写锁释放后再复核一次，不重放写入或接受上次复核的迟到结果', async () => {
  for (const result of [desk('a'), rejected(409), rejected(503)]) {
    const h = await fixture('saved')
    const patch = Promise.withResolvers(), late = Promise.withResolvers(), count = h.reads.length
    const write = h.patch(patch.promise)
    h.blur()
    h.focus(() => late.promise)
    h.render()
    assert.ok(h.shield.open)
    assert.equal(h.reads.length, count)
    patch.resolve(result)
    if (result.ok) await write
    else await assert.rejects(write, { status: result.status })
    await h.flush()
    assert.equal(h.reads.length, count + 1)
    assert.ok(h.shield.open)
    const stale = h.reads.at(-1)
    h.blur()
    h.focus(() => desk('b'))
    await h.flush()
    assert.ok(stale.aborted)
    late.resolve(desk('a'))
    await h.flush()
    assert.equal(h.find('main').key, 'b')
    assert.ok(!h.shield.open)
    assert.equal(h.writes.length, 1)
  }
})

test('同账号未读数变化静默更新，轮询发现身份变化则遮蔽到完整复核结束', async () => {
  for (const id of ['a', 'b']) {
    const h = await fixture('saved'), refresh = Promise.withResolvers()
    h.newFolder('private draft')
    h.setRead(path => path.includes('summary=1') ? Response.json({ id, unread: 5 }) : refresh.promise)
    await h.tick()
    assert.equal(h.shield.open, id === 'b')
    refresh.resolve(desk(id))
    await h.flush()
    assert.ok(!h.shield.open)
    assert.equal(h.find('main').key, id)
    assert.equal(h.find('PortalInput')?.value, id === 'a' ? 'private draft' : undefined)
    assert.equal(h.writes.length, 0)
  }
})

test('切回时仍在途的写入返回 401，释放遮罩后只显示过期提示', async () => {
  const h = await fixture('saved'), pending = Promise.withResolvers()
  const count = h.reads.length
  const handle = h.patch(pending.promise)
  h.blur()
  h.focus()
  assert.ok(h.shield.open)
  pending.resolve(rejected(401))
  await assert.rejects(handle, { status: 401 })
  await h.flush()
  assert.ok(h.gate())
  assert.ok(!h.shield.open)
  assert.equal(h.reads.length, count)
  assert.equal(h.writes.length, 1)
})
