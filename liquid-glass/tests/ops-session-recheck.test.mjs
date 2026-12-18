import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { request } from '../src/site/ops/api.ts'
import { captureOpsRequest } from '../src/site/ops/session-requests.ts'
import { createOpsSession } from '../src/site/ops/session-state.ts'
import { siteWrite } from '../src/site/write-policy.ts'

// Exercise the same API that loads the platform lists and submits feedback.
// The React hooks and publication provider are not needed for these requests.
const source = readFileSync(new URL('../src/site/space/model.ts', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'model.ts')
const { api } = runInNewContext(code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\n({api})', {
  captureOpsRequest, siteWrite, DOMException, fetch: (...args) => fetch(...args),
})
const editor = { id:'demo', name:'合成账号', roles:['editor'], permissions:['content.edit','content.read'] }
const auditor = { ...editor, roles:['auditor'], permissions:['content.read'] }
const expired = () => Response.json({ error:'请重新登录' }, { status:401 })
const denied = () => Response.json({ error:'该操作仅限内容编辑' }, { status:403 })
const session = user => Response.json({ user })
const rejected = { name:'AbortError' }

function fixture(t) {
  let view, reads = 0, writes = 0
  let who = () => session(null), respond = expired
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/me') { reads++; return who() }
    if (init.method && init.method !== 'GET') writes++
    return respond(url)
  })
  const shell = createOpsSession(next => { view=next })
  t.after(() => shell.dispose())
  shell.set(0, editor)
  return {
    shell,
    get view() { return view },
    get reads() { return reads },
    get writes() { return writes },
    who: next => { who=next },
    reply: next => { respond=next },
  }
}

test('运营列表、反馈和旧版请求同时过期，先撤下私有数据，只核对一次且不重放反馈动作', async t => {
  const h = fixture(t)
  const pending = Promise.withResolvers()
  h.who(() => pending.promise)
  const results = await Promise.allSettled([
    api('/api/admin/curate?page=1'),
    api('/api/admin/feedback', { action:'claim' }, editor.id),
    request('/api/admin/overview'),
  ])
  assert.ok(results.every(result => result.status === 'rejected'))
  assert.equal(h.view.user, undefined)
  assert.equal(h.view.expired, true)
  assert.equal(h.reads, 1)
  const focus = h.shell.check()
  const restored = h.shell.check()
  assert.equal(focus, restored)
  pending.resolve(session(null))
  await focus
  assert.equal(h.view.user, null)
  assert.equal(h.view.expired, true)
  assert.equal(h.writes, 1)
  assert.equal(h.reads, 1)
})

test('反馈动作单独返回空体 401 也复核，核对接口的 401 直接回到登录页', async t => {
  const h = fixture(t)
  h.reply(() => new Response('', { status:401 }))
  h.who(expired)
  await assert.rejects(api('/api/admin/feedback', { action:'claim' }, editor.id), { status:401 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.view.user, null)
  assert.equal(h.reads, 1)
  assert.equal(h.writes, 1)
})

test('同页后退复核与列表 401 相遇时共用在途复核，登出结果无需重复请求', async t => {
  const h = fixture(t)
  const pending = Promise.withResolvers()
  h.who(() => pending.promise)
  const back = h.shell.check()
  await assert.rejects(api('/api/admin/curate'), { status:401 })
  assert.equal(h.view.user, undefined)
  assert.equal(h.reads, 1)
  assert.equal(h.shell.check(), back)
  pending.resolve(session(null))
  await back
  assert.equal(h.view.user, null)
  assert.equal(h.view.expired, true)
  assert.equal(h.reads, 1)
})

test('普通切回短暂断网保留工作台，但在途核对期间收到 401 就必须撤下并允许重试', async t => {
  const h = fixture(t)
  h.who(() => Promise.reject(new Error('offline')))
  await h.shell.check()
  assert.deepEqual(h.view.user, editor)
  const pending = Promise.withResolvers()
  h.who(() => pending.promise)
  const focus = h.shell.check()
  await assert.rejects(api('/api/admin/feedback', { action:'claim' }, editor.id), { status:401 })
  pending.reject(new Error('offline'))
  await focus
  assert.equal(h.view.user, undefined)
  assert.match(h.view.error, /重试/)
  assert.equal(h.reads, 2)
  assert.equal(h.writes, 1)
})

test('收到 401 响应头即撤下私有页，错误正文迟到不能影响手动恢复后的账号', async t => {
  const h = fixture(t)
  for (const read of [request, api]) {
    const body = Promise.withResolvers()
    h.reply(() => ({ status:401, ok:false, json:() => body.promise }))
    h.who(() => Promise.reject(new Error('offline')))
    const pending = read('/api/admin/overview')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(h.view.user, undefined)
    assert.match(h.view.error, /重试/)
    h.who(() => session(editor))
    await h.shell.retry()
    const version = h.view.version
    body.resolve({ error:'已过期' })
    await assert.rejects(pending, /已过期/)
    assert.equal(h.view.version, version)
    assert.deepEqual(h.view.user, editor)
  }
  assert.equal(h.reads, 4)
})

test('业务 403 和普通冲突保留页面、原错误和编辑状态；只读接口显示可理解的提示', async t => {
  const h = fixture(t)
  const version = h.view.version
  h.who(() => session({ ...editor, permissions:[...editor.permissions].reverse() }))
  h.reply(denied)
  await assert.rejects(api('/api/admin/feedback', { action:'claim' }, editor.id), { message:'该操作仅限内容编辑' })
  await h.shell.check()
  assert.equal(h.view.version, version)
  assert.equal(h.view.denied, undefined)
  await assert.rejects(api('/api/admin/features'), { status:403 })
  assert.equal(h.view.denied, '该操作仅限内容编辑')
  h.shell.clearMessage()
  assert.equal(h.view.denied, undefined)
  h.reply(() => new Response('', { status:403 }))
  await assert.rejects(api('/api/admin/feedback', { action:'claim' }, editor.id), /没有此操作权限/)
  await assert.rejects(request('/api/admin/users'))
  assert.match(h.view.denied, /无权查看/)
  h.reply(() => Response.json({ error:'版本已更新' }, { status:409 }))
  await assert.rejects(request('/api/admin/settings', {}, editor.id), /版本已更新/)
  await h.shell.check()
  assert.equal(h.view.version, version)
  assert.equal(h.view.user.id, editor.id)
  assert.equal(h.view.error, undefined)
})

test('切回页面时确认同一账号的权限已改变，清除旧表单和请求，重复核对时保留新页面', async t => {
  const h = fixture(t)
  const before = h.view.version
  const previous = captureOpsRequest('/api/admin/settings')
  h.who(() => session(auditor))
  await h.shell.check()
  assert.ok(h.view.version > before)
  assert.deepEqual(h.view.user, auditor)
  assert.throws(() => previous(401), rejected)
  const restored = h.view.version
  await h.shell.check()
  assert.equal(h.view.version, restored)
  assert.equal(h.reads, 2)
})

test('过期后无法确认身份或接口矛盾时停在重试页，只有手动重试才恢复', async t => {
  const h = fixture(t)
  h.who(() => session(editor))
  await assert.rejects(request('/api/admin/roles'), /请重新登录/)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.view.user, undefined)
  assert.match(h.view.error, /重试/)
  await h.shell.check()
  assert.equal(h.reads, 1)
  for (const fail of [
    () => Promise.reject(new Error('offline')),
    () => new Response('<html>offline</html>', { status:502 }),
    () => Response.json({}),
    () => Response.json({ user:{ id:'', name:'合成' } }),
  ]) {
    h.who(fail)
    await h.shell.retry()
    assert.equal(h.view.user, undefined)
    assert.match(h.view.error, /重试/)
  }
  h.who(() => session(auditor))
  await h.shell.retry()
  assert.deepEqual(h.view.user, auditor)
  assert.equal(h.view.error, undefined)
  assert.equal(h.writes, 0)
})

test('并发调权以新身份为准，先前的核对、旧列表成功及旧操作失败都不能覆盖新会话', async t => {
  const h = fixture(t)
  const oldFocus = Promise.withResolvers(), oldRead = Promise.withResolvers(), oldWrite = Promise.withResolvers()
  h.who(() => oldFocus.promise)
  const slow = h.shell.check()
  h.reply(url => url.endsWith('review') ? oldRead.promise : url.endsWith('feedback') ? oldWrite.promise : expired())
  const get = request('/api/admin/review')
  const write = api('/api/admin/feedback', { action:'claim' }, editor.id)
  const version = h.view.version
  h.who(() => session(auditor))
  await assert.rejects(api('/api/admin/curate'), { status:401 })
  assert.equal(h.view.user, undefined)
  assert.equal(h.reads, 1)
  oldFocus.resolve(session(editor))
  await slow
  assert.ok(h.view.version > version)
  assert.deepEqual(h.view.user, auditor)
  oldRead.resolve(Response.json({ items:['旧数据'] }))
  oldWrite.resolve(expired())
  await Promise.all([assert.rejects(get, rejected), assert.rejects(write, rejected)])
  assert.equal(h.reads, 2)
  assert.deepEqual(h.view.user, auditor)
  h.shell.set(version, null)
  assert.deepEqual(h.view.user, auditor)
})

test('退出、同账号重新登录、换号和卸载都使原请求失效；无关接口不触发运营复核', async t => {
  const h = fixture(t)
  const pending = Promise.withResolvers()
  h.who(() => pending.promise)
  const checking = h.shell.check()
  const earlier = captureOpsRequest('/api/admin/feedback', editor.id)
  h.shell.set(h.view.version, null)
  pending.resolve(session(editor))
  await checking
  assert.equal(h.view.user, null)
  assert.equal(h.view.expired, false)
  h.shell.set(h.view.version, editor)
  assert.throws(() => earlier(401), rejected)
  const next = captureOpsRequest('/api/admin/roles')
  h.shell.set(h.view.version, { ...editor, id:'other' })
  assert.throws(() => next(200), rejected)
  await assert.rejects(api('/api/admin/feedback', {}, editor.id), rejected)
  assert.equal(h.writes, 0)
  const abort = new AbortController()
  const abandoned = captureOpsRequest('/api/admin/curate', undefined, abort.signal)
  abort.abort()
  assert.throws(() => abandoned(401), rejected)
  await assert.rejects(api('/api/feedback', {}, 'other'), { status:401 })
  assert.equal(captureOpsRequest('/api/me?view=admin'), undefined)
  assert.equal(captureOpsRequest('/api/login'), undefined)
  const unmounted = captureOpsRequest('/api/admin/feedback')
  h.shell.dispose()
  assert.throws(() => unmounted(401), rejected)
  await h.shell.check()
  assert.equal(h.reads, 1)
})
