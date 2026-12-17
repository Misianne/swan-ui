import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createGalleryRequest } from '../src/site/collection/gallery-request.ts'

const url = '/api/gallery?group=all&sort=featured&page=2'
const id = '1|' + url
const response = body => ({ ok: true, json: async () => body })

test('预取与翻页合并，等不到响应时 20 秒后取消并允许同页重试', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const late = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', async () => response('fresh'))
  fetch.mock.mockImplementationOnce(() => late.promise)
  const request = createGalleryRequest((_, body) => body)
  const waiting = request(id, url, true)
  assert.equal(request(id, url), waiting)
  assert.equal(fetch.mock.callCount(), 1)
  const [target, { signal, ...options }] = fetch.mock.calls[0].arguments
  assert.equal(target, url)
  assert.deepEqual(options, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', priority: 'low' })
  t.mock.timers.tick(19_999)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  await assert.rejects(waiting, /timeout/)
  assert.equal(signal.aborted, true)
  assert.equal(await request(id, url), 'fresh')
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(fetch.mock.calls[1].arguments[1].priority, 'auto')
  const json = t.mock.fn()
  late.resolve({ ok: true, json })
  await setImmediate()
  assert.equal(json.mock.callCount(), 0)
})

test('读取正文沿用请求开始时的期限，迟到的正文不能写缓存或解除重试中的合并', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const headers = Promise.withResolvers(), body = Promise.withResolvers(), retry = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', () => retry.promise)
  fetch.mock.mockImplementationOnce(() => headers.promise)
  const accepted = []
  const request = createGalleryRequest((id, value) => { accepted.push([id, value]); return value })
  const waiting = request(id, url)
  t.mock.timers.tick(18_000)
  const json = t.mock.fn(() => body.promise)
  headers.resolve({ ok: true, json })
  await setImmediate()
  assert.equal(json.mock.callCount(), 1)
  t.mock.timers.tick(2_000)
  await assert.rejects(waiting, /timeout/)
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true)
  const next = request(id, url)
  body.resolve('stale')
  await setImmediate()
  assert.equal(request(id, url), next)
  retry.resolve(response('fresh'))
  assert.equal(await next, 'fresh')
  assert.deepEqual(accepted, [[id, 'fresh']])
  assert.equal(fetch.mock.callCount(), 2)
})

test('不同发布版本独立请求，成功及 HTTP、解析和条目错误均释放请求并清除计时器', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const replies = [
    { ok: false },
    response('fresh'),
    { ok: true, json: async () => { throw Error('json') } },
    response('unknown'),
    response('recovered'),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift())
  const request = createGalleryRequest((_, body) => {
    if (body === 'unknown') throw Error('unknown item')
    return body
  })
  const first = request(id, url)
  const updated = request('2|' + url, url)
  await assert.rejects(first, /catalog/)
  assert.equal(await updated, 'fresh')
  await assert.rejects(request(id, url), /json/)
  await assert.rejects(request(id, url), /unknown item/)
  assert.equal(await request(id, url), 'recovered')
  t.mock.timers.tick(20_000)
  assert.equal(fetch.mock.callCount(), 5)
  for (const call of fetch.mock.calls) assert.equal(call.arguments[1].signal.aborted, false)
})
