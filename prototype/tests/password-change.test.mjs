import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createSwanServer } from '../server.mjs'
import { termsVersion } from '../src/community-store.mjs'

async function startServer(t) {
  const folder = mkdtempSync(join(tmpdir(), 'swan-pw-'))
  const server = createSwanServer({
    database: join(folder, 'swan.db'),
    opsFile: join(folder, 'ops.db'),
    site: join(folder, 'blank'),
    dist: folder,
    libraryFile: ':memory:',
    motionFile: ':memory:',
    publicOrigin: '',
    cookieName: 'swan_demo',
    demo: true,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    if (server.listening) {
      const done = once(server, 'close')
      server.close()
      server.closeAllConnections?.()
      await done
    }
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  return 'http://127.0.0.1:' + server.address().port
}

function makeClient(base) {
  let cookie = ''
  let uid = ''
  return async function call(path, body, method) {
    const m = method || (body === undefined ? 'GET' : path === '/api/state' || path === '/api/desk' ? 'PATCH' : 'POST')
    const res = await fetch(base + path, {
      method: m,
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie,
        'x-swan-account': uid,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    const data = await res.json()
    if (data.user?.id) uid = data.user.id
    return { status: res.status, data }
  }
}

test('修改密码禁止与当前密码相同，不撤销现有会话与恢复码；合法新密码正常生效并登出旧会话', async t => {
  const base = await startServer(t)
  const actor = makeClient(base)
  const oldPw = 'OldPass-' + randomUUID().slice(0, 8)
  const newPw = 'NewPass-' + randomUUID().slice(0, 8)

  const reg = await actor('/api/register', { name: '改密测试用户', password: oldPw, consent: termsVersion })
  assert.equal(reg.status, 200)

  // 生成离线恢复码
  const keyRes = await actor('/api/account', { action: 'recoveryKey', password: oldPw })
  assert.equal(keyRes.status, 200)

  // 1. 新密码与当前密码相同 -> 返回 400，现有会话与恢复码均保持有效
  const sameRes = await actor('/api/account', { action: 'password', password: oldPw, next: oldPw })
  assert.equal(sameRes.status, 400)
  assert.match(sameRes.data.error, /不能与当前密码相同/)

  const stillSignedIn = await actor('/api/account')
  assert.equal(stillSignedIn.status, 200)
  assert.ok(stillSignedIn.data.recovery.issued, '相同密码被拒后离线恢复码不应被吊销')

  // 2. 全空格新密码 -> 返回 400
  const blankRes = await actor('/api/account', { action: 'password', password: oldPw, next: '        ' })
  assert.equal(blankRes.status, 400)

  // 3. 合法新密码 -> 200 并撤销旧会话与恢复码
  const okRes = await actor('/api/account', { action: 'password', password: oldPw, next: newPw })
  assert.equal(okRes.status, 200)
  assert.equal(okRes.data.signedOut, true)

  // 旧会话已失效
  const afterChange = await actor('/api/account')
  assert.equal(afterChange.status, 401)

  // 旧密码无法登录，新密码可登录且恢复码已吊销
  const badLogin = await actor('/api/login', { name: '改密测试用户', password: oldPw })
  assert.equal(badLogin.status, 401)

  const goodLogin = await actor('/api/login', { name: '改密测试用户', password: newPw })
  assert.equal(goodLogin.status, 200)
  const infoAfter = await actor('/api/account')
  assert.equal(infoAfter.data.recovery.issued, null)
})
