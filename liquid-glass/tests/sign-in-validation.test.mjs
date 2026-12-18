import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { normalizeInvitation, readSignInResponse, responseIssue } from '../src/site/sign-in-state.ts'

test('responseIssue 区分 429 限频与服务不可用，并保留既有错误映射', () => {
  assert.equal(responseIssue(429), 'rateLimited')
  assert.equal(responseIssue(429, '操作过于频繁，请稍后再试。'), 'rateLimited')
  assert.equal(responseIssue(401, '用户名或密码不正确'), 'invalid')
  assert.equal(responseIssue(409, '用户名已存在'), 'taken')
  assert.equal(responseIssue(403, '邀请码无效'), 'code')
  assert.equal(responseIssue(403, '注册暂未开放'), 'closed')
  assert.equal(responseIssue(403, '账号已停用'), 'disabled')
  assert.equal(responseIssue(403), 'forbidden')
  assert.equal(responseIssue(400, '用户名格式不正确'), 'badName')
  assert.equal(responseIssue(400, '密码长度不足'), 'badPassword')
  assert.equal(responseIssue(500), 'unavailable')
})

test('readSignInResponse 在解析 JSON 前优先识别 429（覆盖 JSON、空体与纯文本），并保留非 429 错误分类', async () => {
  const json429 = new Response(JSON.stringify({ error: 'rate limited' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  })
  assert.deepEqual(await readSignInResponse(json429), { ok: false, issue: 'rateLimited' })

  const empty429 = new Response('', { status: 429 })
  assert.deepEqual(await readSignInResponse(empty429), { ok: false, issue: 'rateLimited' })

  const text429 = new Response('Too Many Requests', {
    status: 429,
    headers: { 'Content-Type': 'text/plain' },
  })
  assert.deepEqual(await readSignInResponse(text429), { ok: false, issue: 'rateLimited' })

  // 非 429 仍按 JSON error 分类
  const invalid401 = new Response(JSON.stringify({ error: '用户名或密码不正确' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  })
  assert.deepEqual(await readSignInResponse(invalid401), { ok: false, issue: 'invalid' })

  const code403 = new Response(JSON.stringify({ error: '邀请码无效' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  })
  assert.deepEqual(await readSignInResponse(code403), { ok: false, issue: 'code' })

  const ok200 = new Response(JSON.stringify({ user: { id: 'u1', name: 'alice' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
  assert.deepEqual(await readSignInResponse(ok200), { ok: true, data: { user: { id: 'u1', name: 'alice' } } })
})

test('normalizeInvitation 去除邀请码首尾空白并执行 NFKC 规范化', () => {
  assert.equal(normalizeInvitation('  ABCDE-12345  '), 'ABCDE-12345')
  assert.equal(normalizeInvitation('　ＡＢＣ－１２３　'), 'ABC-123')
  assert.equal(normalizeInvitation(undefined), '')
  assert.equal(normalizeInvitation(null), '')
})

test('同意行内 label 保持行内无多余边距，复选框保留含两份政策名称的可访问名称且政策链接独立', () => {
  const tsx = readFileSync(new URL('../src/site/sign-in.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/site/sign-in.css', import.meta.url), 'utf8')

  const consentMatch = tsx.match(/className="swan-consent"[\s\S]*?<\/div>/)
  assert.ok(consentMatch, '应存在 .swan-consent 容器')
  const block = consentMatch[0]
  assert.match(block, /aria-labelledby=\{id \+ '-privacy-text'\}/, '复选框应通过 aria-labelledby 关联包含两份政策名称的完整文本')
  assert.match(block, /<span id=\{id \+ '-privacy-text'\}>/, '完整同意文本容器应有对应 id')
  assert.match(block, /<label htmlFor=\{id \+ '-privacy'\}>\{labels\.consent\}<\/label>/, '点击同意文案可切换复选框')
  const labelInner = block.match(/<label[^>]*>([\s\S]*?)<\/label>/)
  assert.ok(labelInner, '应存在同意文案 label')
  assert.doesNotMatch(labelInner[1], /<a /, '政策链接不应嵌套在 label 内')

  const labelCss = css.match(/\.swan-sign-in\s+\.swan-consent\s+label\s*\{[\s\S]*?\}/)
  assert.ok(labelCss, '应限定 .swan-sign-in .swan-consent label 样式')
  assert.match(labelCss[0], /display:\s*inline/, '同意行内 label 应为 inline，避免块级换行和右侧空白点击')
  assert.match(labelCss[0], /margin:\s*0/, '同意行内 label 应清除外边距')
})
