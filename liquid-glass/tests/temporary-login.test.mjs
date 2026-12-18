import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readTemporaryLogin, validPassword, validSignInPassword } from '../src/site/space/temporary-login.ts'

function challenge(expiresAt = Date.now() + 60000) {
  return { passwordChangeRequired: true, grant: randomUUID(), expiresAt }
}

test('普通登录保持原路径，临时改密只接受明确且未过期的响应', () => {
  const profile = { user: { id: 'sample', name: 'sample' } }
  assert.equal(readTemporaryLogin(profile), null)
  assert.equal(readTemporaryLogin({ ...profile, passwordChangeRequired: false }), null)
  for (const invalid of [
    { grant: '' }, { grant: null }, { expiresAt: undefined }, { expiresAt: Infinity },
    { expiresAt: 'tomorrow' }, { passwordChangeRequired: 1 },
  ]) {
    assert.equal(readTemporaryLogin({ ...profile, ...challenge(), ...invalid }), 'invalid')
  }
  assert.equal(readTemporaryLogin(challenge(Date.now())), 'expired')
  const login = readTemporaryLogin(challenge())
  assert.equal(typeof login.change, 'function')
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(login))), ['expiresAt'])
  login.cancel()
})

test('演示短口令仅用于演示登录，注册和新密码仍须满足 8–128 个字符', () => {
  const demo = '123456'
  assert.equal(validSignInPassword(demo, true, false), true)
  assert.equal(validSignInPassword(demo, false, false), false)
  assert.equal(validSignInPassword(demo, true, true), false)
  for (const value of [demo + ' ', 'abcdef', '        ', '🌿'.repeat(7), '🌿'.repeat(129)]) {
    assert.equal(validSignInPassword(value, true, false), false)
  }
  assert.equal(validPassword(demo), false)
  assert.equal(validPassword('🌿'.repeat(8)), true)
  assert.equal(validPassword('🌿'.repeat(128)), true)
})

test('改密只发送一次授权和新密码，连点、成功后重放均无第二次请求', async t => {
  const input = challenge()
  const login = readTemporaryLogin(input)
  const fresh = randomUUID()
  const send = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/reset')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.cache, 'no-store')
    const body = JSON.parse(options.body)
    assert.deepEqual(Object.keys(body).sort(), ['action', 'grant', 'password'])
    assert.equal(body.action, 'temporary')
    assert.ok(body.grant === input.grant && body.password === fresh)
    return Response.json({ ok: true })
  })
  assert.equal(await login.change('short'), 'different')
  const first = login.change(fresh)
  assert.equal(await login.change(fresh), undefined)
  assert.equal(await first, 'changed')
  assert.equal(await login.change(fresh), undefined)
  assert.equal(send.mock.callCount(), 1)
})

test('过期、撤销和并发冲突后丢弃授权，输入错误与限频可重试', async t => {
  let status
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: 'synthetic' }, { status }))
  for (status of [401, 403, 409, 410]) {
    const login = readTemporaryLogin(challenge())
    assert.equal(await login.change(randomUUID()), 'expired')
    assert.equal(await login.change(randomUUID()), undefined)
  }
  const login = readTemporaryLogin(challenge())
  for (const [code, result] of [[400, 'different'], [429, 'rateLimited'], [500, 'unavailable'], [200, 'unavailable']]) {
    status = code
    assert.equal(await login.change(randomUUID()), result)
  }
  assert.equal(send.mock.callCount(), 8)
  login.cancel()
})

test('关闭或切换时终止在途请求，即使响应稍后完成也不切换回登录成功状态', async t => {
  let complete
  let signal
  const send = t.mock.method(globalThis, 'fetch', async (_, options) => {
    signal = options.signal
    return new Promise(resolve => { complete = resolve })
  })
  const login = readTemporaryLogin(challenge())
  const result = login.change(randomUUID())
  login.cancel()
  assert.equal(signal.aborted, true)
  complete(Response.json({ ok: true }))
  assert.equal(await result, undefined)
  assert.equal(await login.change(randomUUID()), undefined)
  assert.equal(send.mock.callCount(), 1)
})

test('后台标签页错过定时器时，发送前和读取响应后都检查有效期', async t => {
  const now = Date.now()
  let clock = now
  t.mock.method(Date, 'now', () => clock)
  const send = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, status: 200, async json() { clock += 1000; return { ok: true } },
  }))
  const before = readTemporaryLogin(challenge(clock + 100))
  clock += 1000
  assert.equal(await before.change(randomUUID()), 'expired')
  assert.equal(send.mock.callCount(), 0)
  const during = readTemporaryLogin(challenge(clock + 100))
  assert.equal(await during.change(randomUUID()), 'expired')
  assert.equal(send.mock.callCount(), 1)
})
