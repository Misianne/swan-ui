// Called inside --check-site, with both addresses owned by the fixture.
// Route only public GETs in this client. The live bridge is never reconfigured.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { check } from '../migration-map/check.mjs'
import { createSyntheticRelease, sha256Hex, startStaticReleaseServer, StaticReleaseStore } from '../static-release/release-store.mjs'

const batches = [['/api/roadmap'], ['/api/gallery', '/api/popular']]
const locales = ['zh', 'en', 'ko', 'ja', 'tr']
const probes = [['/livez', 'go'], ['/readyz', 'go'], ['/api/health', 'node']]

function expect(ok, stage) {
  if (!ok) throw Object.assign(new Error('Runtime check failed'), { code: 'RUNTIME_' + stage })
}

function local(base) {
  const port = typeof base === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(base)?.[1]
  return port >= 1024 && port <= 65535 && !['4186', '4196', '4556'].includes(port)
}

async function read(base, path, method = 'GET', status = 200) {
  const response = await fetch(base + path, {
    method, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
    headers: { 'accept-encoding': 'identity' },
  })
  const headers = response.headers
  const bytes = Buffer.from(await response.arrayBuffer())
  expect(response.status === status && !headers.has('set-cookie'), 'STATUS')
  expect(method === 'HEAD' ? !bytes.length : !!bytes.length, 'BODY')
  return { bytes, headers, handler: headers.get('x-swan-handler'), cache: headers.get('cache-control') }
}

async function verifyProbes(site) {
  for (const [path, handler] of probes) {
    for (const method of ['GET', 'HEAD']) {
      const reply = await read(site, path, method)
      expect(reply.handler === handler && reply.cache === 'no-store' &&
        reply.headers.get('content-type')?.startsWith('application/json'), 'PROBE')
      if (method === 'GET') expect(isDeepStrictEqual(JSON.parse(reply.bytes), { ok: true }), 'READY')
    }
  }
}

async function verifyLocales(site, upstream, baseline) {
  for (const lang of locales) {
    const prefix = lang === 'zh' ? '' : '/' + lang
    for (const [path, status] of [[prefix + '/components', 200], [prefix + '/community?item=sw-' + '0'.repeat(20), 404]]) {
      for (const method of ['GET', 'HEAD']) {
        const reply = await read(site, path, method, status)
        expect(reply.handler === 'node' && reply.headers.has('content-security-policy') &&
          reply.headers.get('content-type')?.startsWith('text/html'), 'HTML')
        if (method === 'HEAD') continue
        const html = reply.bytes.toString('utf8')
        expect(html.includes('<html lang="' + lang + '"') && html.includes('name="swan-site-demo"') &&
          !html.includes(upstream), 'LANGUAGE')
        if (!baseline.has(path)) baseline.set(path, sha256Hex(reply.bytes))
        expect(sha256Hex(reply.bytes) === baseline.get(path), 'PAGE_DRIFT')
      }
    }
  }
}

async function verifyReads(site, upstream, batch, baseline) {
  const active = batches.slice(0, batch).flat()
  for (const path of batches.flat()) {
    const go = active.includes(path)
    // The featured list has a countdown. Use a stable sort here, retaining
    // the full payload comparison, including refreshIn and the item order.
    const reply = await read(go ? site : upstream, path === '/api/gallery' ? path + '?sort=popular' : path)
    expect(reply.handler === (go ? 'go' : null) && reply.cache === 'no-store', 'HANDLER')
    const data = JSON.parse(reply.bytes)
    if (!batch && !baseline.has(path)) baseline.set(path, data)
    expect(isDeepStrictEqual(data, baseline.get(path)), 'READ_DRIFT_' + path.slice(5).toUpperCase())
  }
}

async function verifyStatic(base, current, retained) {
  const entry = await read(base, '/')
  expect(entry.headers.get('x-release-version') === current.version &&
    entry.cache === 'no-cache, must-revalidate' && entry.bytes.equals(current.html), 'ENTRY')
  for (const release of retained) {
    for (const { path, sha256 } of release.assets) {
      const reply = await read(base, path)
      expect(reply.cache?.includes('immutable') && sha256Hex(reply.bytes) === sha256, 'RETAINED_ASSET')
    }
  }
}

export async function verifyRuntime(site, upstream) {
  expect(local(site) && local(upstream) && site !== upstream, 'LOCAL')
  const { site: plan } = check()
  assert.deepEqual(plan.methods.filter(row => row.handler === 'go').map(row => [row.method, row.path]).sort(),
    batches.flat().map(path => ['GET', path]).sort())
  const releases = ['A', 'B', 'C'].map(version => createSyntheticRelease(version))
  const retained = new Set()
  const baseline = new Map()
  const store = new StaticReleaseStore()
  let server
  try {
    server = await startStaticReleaseServer(store)
    expect(local(server.baseUrl), 'LOCAL_STATIC')
    for (const batch of [0, 1, 2, 1, 0]) {
      const target = releases[batch]
      // rollback() without an explicit target would toggle back to C on
      // the second step. Require a real B -> A recovery in the same store.
      if (retained.has(target)) store.rollback(target.version)
      else store.publish(target)
      retained.add(target)
      await verifyStatic(server.baseUrl, target, retained)
      await verifyProbes(site)
      await verifyLocales(site, upstream, baseline)
      await verifyReads(site, upstream, batch, baseline)
    }
    console.log('Runtime passed. A-B-C-B-A, Go reads 0-1-3-1-0, 3 probes, 5 locales including 404, GET and HEAD.')
  } finally {
    try { await server?.close() } finally { store.cleanup() }
  }
}
