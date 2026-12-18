import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { openLibrary } from '../src/snapshot-store.mjs'
import { openMotion } from '../src/motion-store.mjs'

const root = await mkdtemp(join(tmpdir(), 'swan-launch-'))
after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
// The preview store resolves its directory at module load and scans it at startup.
process.env.SWAN_ASSET_DIR = join(root, 'preview-assets')
delete process.env.SWAN_ASSET_BASE
delete process.env.SWAN_PUBLIC_SOURCES
delete process.env.SWAN_AI_PUBLIC_SOURCES
const { createSwanServer } = await import('../server.mjs')

test('分享图原生依赖不可用时，仍能启动服务并读取公开目录',()=>{
  const result=spawnSync(process.execPath,['--no-addons','--input-type=module','-e',`
    import {createSwanServer} from './server.mjs'
    import {once} from 'node:events'
    const server=createSwanServer({database:':memory:',opsFile:':memory:',webSources:'',publicSources:'',
      publicOrigin:'',libraryFile:':memory:',motionFile:':memory:'})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    try{
      const reply=await fetch('http://127.0.0.1:'+server.address().port+'/api/discover')
      if(!reply.ok||!(await reply.json()).items.length)throw Error('Unavailable')
    }finally{server.close()}
  `],{cwd:join(import.meta.dirname,'..'),windowsHide:true,encoding:'utf8',timeout:20000})
  assert.equal(result.status,0,result.stderr)
})

const domain = 'swan.example.org'
const options = {
  publicOrigin: 'https://' + domain, database: ':memory:',
  libraryFile: join(root, 'library.db'), motionFile: join(root, 'motion.db'),
  site: join(root, 'public'), dist: join(root, 'dist'),
}
const component = { id: '21st-' + 'a'.repeat(20), title: 'Fixture component', category: 'buttons', image: true }
const site = { id: 'ms-' + 'b'.repeat(20), title: 'Fixture site', category: 'Portfolio', html: true }
const code = 'export default "fixture component"'
const html = '<main>fixture site</main>'

// Populate both stores, even in cases where neither should be published.
openLibrary(options.libraryFile).close()
openMotion(options.motionFile).close()
const library = new DatabaseSync(options.libraryFile)
try {
  library.prepare('INSERT INTO components VALUES (?,?,?,?,?,1)').run(component.id,
    JSON.stringify(component), JSON.stringify({ files: [{ path: 'demo.js', content: code }] }),
    'image/png', Buffer.from('fixture image'))
} finally { library.close() }
const motion = new DatabaseSync(options.motionFile)
try {
  motion.prepare('INSERT INTO motion VALUES (?,?,?,?,1)').run(site.id, JSON.stringify(site), 'fixture prompt', '')
  motion.prepare('INSERT INTO motion_html VALUES (?,?)').run(site.id, html)
} finally { motion.close() }

async function start(t, settings = {}) {
  const server = createSwanServer({ ...options, ...settings })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    const closed = once(server, 'close')
    server.close()
    await closed
  })
  return async (path, { method = 'GET', host = domain, body, status = 200 } = {}) => {
    const req = request({
      host: '127.0.0.1', port: server.address().port, path, method,
      headers: { host, origin: options.publicOrigin, 'content-type': 'application/json' },
    })
    req.end(JSON.stringify(body))
    const [res] = await once(req, 'response')
    const text = Buffer.concat(await res.toArray()).toString('utf8')
    assert.equal(res.statusCode, status, method + ' ' + path)
    return { headers: res.headers, text, json: () => JSON.parse(text) }
  }
}

for (const [label, settings, web, ai] of [
  ['默认均关闭', {}, [], []],
  ['网页仅 21st', { webSources: '21st' }, ['21st'], []],
  ['网页仅 MotionSites', { webSources: 'motionsites' }, ['motionsites'], []],
  ['网页均可见，AI 仅 21st', { webSources: '21st, motionsites', publicSources: '21st' }, ['21st', 'motionsites'], ['21st']],
  ['网页均可见，AI 仅 MotionSites', { webSources: '21st, motionsites', publicSources: 'motionsites' }, ['21st', 'motionsites'], ['motionsites']],
]) {
  test('公网导入来源权限 · ' + label, async t => {
    const read = await start(t, settings)
    const { counts } = (await read('/api/ai/overview')).json()
    assert.ok(counts.glass > 0)
    for (const [source, row, route, suffix, file, content] of [
      ['21st', component, '/api/21st', '/image', 'demo.js', code],
      ['motionsites', site, '/api/sites', '/source', 'index.html', html],
    ]) {
      const visible = web.includes(source)
      const searchable = ai.includes(source)
      const status = visible ? 200 : 404
      assert.deepEqual((await read(route)).json().map(item => item.id), visible ? [row.id] : [])
      const detail = await read(route + '/' + row.id, { status })
      const asset = await read(route + '/' + row.id + suffix, { status })
      if (visible) {
        assert.equal(detail.json().title, row.title)
        assert.equal(asset.text, source === '21st' ? 'fixture image' : html)
      } else {
        assert.doesNotMatch(detail.text + asset.text, /fixture/i)
      }
      assert.equal(counts[source], Number(searchable))
      const results = (await read('/api/ai/search?source=' + source)).json()
      assert.deepEqual(results.items.map(item => item.id), searchable ? [row.id] : [])
      const item = await read('/api/ai/item?' + new URLSearchParams({ id: row.id, file }), { status: searchable ? 200 : 404 })
      const mcp = (await read('/mcp', { method: 'POST', body: {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'swan_get', arguments: { id: row.id, file } },
      } })).json().result
      assert.equal(mcp.isError, !searchable)
      if (searchable) {
        assert.equal(item.json().content, content)
        assert.deepEqual(mcp.structuredContent, item.json())
      } else {
        assert.doesNotMatch(item.text + JSON.stringify(mcp), /fixture/i)
      }
    }
  })
}

test('启动时拒绝无效公网地址、未知来源和超出网页范围的 AI 授权', () => {
  for (const origin of ['http://swan.example.org', 'https://swan.example.org/path', 'https://app.localhost']) {
    assert.throws(() => createSwanServer({ ...options, publicOrigin: origin }), /SWAN_PUBLIC_ORIGIN/)
  }
  for (const [settings, error] of [
    [{ webSources: '21st,unknown' }, /SWAN_PUBLIC_SOURCES/],
    [{ webSources: '21st', publicSources: '*' }, /SWAN_AI_PUBLIC_SOURCES/],
    [{ publicSources: '21st' }, /SWAN_PUBLIC_SOURCES/],
    [{ webSources: '21st', publicSources: '21st,motionsites' }, /SWAN_PUBLIC_SOURCES/],
  ]) assert.throws(() => createSwanServer({ ...options, ...settings }), error)
})

async function publication({ film = false } = {}) {
  const dir = await mkdtemp(join(root, 'build-'))
  const site = join(dir, 'public')
  const dist = join(dir, 'dist')
  await mkdir(dist)
  await writeFile(join(dist, 'dashboard.html'), '<title>Dashboard</title>')
  const files = [
    'admin.html','privacy.html','copyright.html','community.html',
    'index.html', '404.html', 'components.html', 'sites.html', 'inspiration.html', 'docs/ai.html',
    'r/button.json', 'llms.txt', 'sitemap.xml',
    'assets/main-aB1cD2ef.js', 'assets/main-aB1cD2ef.css', 'assets/main.js', 'assets/main-123.css',
  ]
  if (film) files.push('film/swan-ui.mp4', 'film/swan-ui.webp',
    ...['zh','en','ko','ja','tr'].map(lang => 'film/swan-ui.' + lang + '.vtt'))
  for (const file of files) {
    await mkdir(dirname(join(site, file)), { recursive: true })
    await writeFile(join(site, file), file.endsWith('.json') ? '{}' : 'fixture')
  }
  await writeFile(join(site, 'robots.txt'), 'Sitemap: ' + options.publicOrigin + '/sitemap.xml\n')
  return { site, dist }
}

test('本机按需渲染只在显式演示入口生效，开发探针和双库检查缺一不可', async t => {
  const home = await mkdtemp(join(root, 'dev-health-'))
  const site = join(home, 'public')
  await mkdir(site)
  const settings = {
    demo: true, cookieName: 'swan_demo', publicOrigin: '', database: join(home, 'swan.db'),
    opsFile: join(home, 'ops.db'), site, dist: site, autoSources: false,
    libraryFile: ':memory:', motionFile: ':memory:',
  }
  let state = false
  const developmentReady = async () => {
    if (state === 'error') throw Error('unavailable')
    return state
  }
  assert.throws(() => createSwanServer({ ...options, developmentReady }), /仅供本机演示/)
  assert.throws(() => createSwanServer({ ...settings, demo: false, developmentReady }), /仅供本机演示/)
  assert.throws(() => createSwanServer({ ...settings, developmentReady: true }), /仅供本机演示/)
  const launch = async (extra) => {
    const server = createSwanServer({ ...settings, ...extra })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise(resolve => server.close(resolve)))
    return (method = 'GET') => fetch('http://127.0.0.1:' + server.address().port + '/api/health', { method })
  }
  const ping = await launch({ developmentReady })
  for (const value of [false, 'error', 'true', true, false, true]) {
    state = value
    const ok = value === true
    const res = await ping()
    assert.equal(res.status, ok ? 200 : 503)
    assert.deepEqual(await res.json(), { ok })
    const head = await ping('HEAD')
    assert.equal(head.status, res.status)
    assert.equal(await head.text(), '')
  }
  assert.equal((await ping('POST')).status, 405)
  const built = await launch({})
  assert.equal((await built()).status, 503)
  const ops = new DatabaseSync(settings.opsFile)
  try {
    ops.exec('DELETE FROM settings WHERE id=1')
    assert.equal((await ping()).status, 503)
  } finally { ops.close() }
})

test('HTTP 工作台跟随当次前端构建，不读取旧的文件模式启动页', async t => {
  const build = await publication()
  const entry = join(build.site, 'dashboard.html')
  const html = '<meta name="robots" content="noindex"><link rel="modulepreload" href="/assets/main-aB1cD2ef.js"><link rel="stylesheet" href="/assets/main-aB1cD2ef.css?v=1"><script type="module" src="/assets/main-aB1cD2ef.js"></script>'
  await writeFile(join(build.dist, 'dashboard.html'), '<script src="/assets/old.js"></script>')
  await writeFile(entry, html)
  const read = await start(t, build)
  const current = await read('/dashboard?lang=zh')
  assert.equal(current.text, html)
  assert.equal(current.headers['cache-control'], 'no-store')
  const head = await read('/dashboard', { method: 'HEAD' })
  assert.equal(head.text, '')
  assert.equal(Number(head.headers['content-length']), Buffer.byteLength(html))
  assert.equal(head.headers['cache-control'], 'no-store')
  for (const alias of ['/dashboard/', '/dashboard.html']) {
    assert.equal((await read(alias + '?lang=en', { status: 302 })).headers.location, '/dashboard?lang=en')
  }
  await read('/dashboard', { method: 'POST', status: 405 })
  await read('/api/health')
  await rm(join(build.dist, 'dashboard.html'))
  await read('/api/health')
  assert.equal((await read('/dashboard')).text, html)
  const asset = join(build.site, 'assets/main-aB1cD2ef.css')
  await writeFile(asset, '')
  await read('/api/health', { status: 503 })
  await writeFile(asset, 'body{}')
  await read('/api/health')
  await rm(asset)
  await read('/api/health', { status: 503 })
  await writeFile(asset, 'body{}')
  await writeFile(entry, html + "<script src='./assets/missing.js?rev=1'></script>")
  await read('/api/health', { status: 503 })
  await read('/dashboard', { status: 503 })
  await writeFile(entry, html)
  await read('/api/health')
  await rm(entry)
  await read('/api/health', { status: 503 })
  await read('/dashboard', { status: 503 })
})

test('旧构建仍可提供兼容工作台，但禁止引用已失效的脚本', async t => {
  const build = await publication()
  const entry = join(build.dist, 'dashboard.html')
  const read = await start(t, build)
  assert.equal((await read('/dashboard')).text, '<title>Dashboard</title>')
  await writeFile(entry, '<script src="/assets/previous.js"></script>')
  await read('/api/health', { status: 503 })
  await read('/dashboard', { status: 503 })
  await writeFile(entry, '<script src="/assets/main-aB1cD2ef.js"></script>')
  await read('/api/health')
  await read('/dashboard')
})

test('健康检查核对构建产物、线上域名和访问主机，文件变化后重新检查', async t => {
  const build = await publication()
  const read = await start(t, build)
  const health = async ok => {
    const resp = await read('/api/health', { status: ok ? 200 : 503 })
    assert.deepEqual(resp.json(), { ok })
    assert.equal(resp.headers['cache-control'], 'no-store')
  }
  await health(true)
  for (const path of ['/film/swan-ui.mp4', '/film/swan-ui.webp', '/film/swan-ui.zh.vtt']) {
    await read(path, { status: 404 })
  }
  assert.equal((await read('/api/health', { method: 'HEAD' })).text, '')
  await read('/api/health', { host: 'wrong.example.org', status: 403 })
  await read('/api/health', { method: 'POST', status: 405 })
  const robots = join(build.site, 'robots.txt')
  await writeFile(robots, 'Sitemap: https://wrong.example.org/sitemap.xml\n')
  await health(false)
  await writeFile(robots, 'Sitemap: ' + options.publicOrigin + '/sitemap.xml\r\n')
  await health(true)
  const dashboard = join(build.dist, 'dashboard.html')
  await writeFile(dashboard, '')
  await health(false)
  await writeFile(dashboard, 'dashboard')
  await health(true)
  const privacy=join(build.site,'privacy.html')
  await writeFile(privacy,'')
  await health(false)
  await writeFile(privacy,'public contact')
  await health(true)
  await rm(join(build.site, 'r/button.json'))
  await health(false)
  const incomplete = await start(t, build)
  assert.deepEqual((await incomplete('/api/health', { status: 503 })).json(), { ok: false })
})

test('包含宣传片的构建缺少字幕时，健康检查在运行中和重新启动后均失败', async t => {
  const build = await publication({ film: true })
  const read = await start(t, build)
  assert.deepEqual((await read('/api/health')).json(), { ok: true })
  await rm(join(build.site, 'film/swan-ui.tr.vtt'))
  assert.deepEqual((await read('/api/health', { status: 503 })).json(), { ok: false })
  const incomplete = await start(t, build)
  assert.deepEqual((await incomplete('/api/health', { status: 503 })).json(), { ok: false })
})

test('仅带构建指纹的静态资源长期缓存，页面、API 和缺失资源不缓存', async t => {
  const read = await start(t, await publication())
  for (const path of ['/assets/main-aB1cD2ef.js?v=1', '/assets/main-aB1cD2ef.css']) {
    const response = await read(path)
    assert.equal(response.headers['cache-control'], 'public, max-age=31536000, immutable')
    const head = await read(path, { method: 'HEAD' })
    assert.equal(head.headers['cache-control'], response.headers['cache-control'])
    assert.equal(head.text, '')
  }
  for (const path of ['/', '/dashboard', '/api/21st', '/robots.txt', '/assets/main.js', '/assets/main-123.css']) {
    assert.equal((await read(path)).headers['cache-control'], 'no-store')
  }
  for (const path of ['/assets/missing-aB1cD2ef.js', '/legacy.html']) {
    assert.equal((await read(path, { status: 404 })).headers['cache-control'], 'no-store')
  }
})

test('服务诊断 · 只累计最近 60 个自然分钟的 5xx，正常响应和访客错误不计入',async()=>{
  const {serviceStatus}=await import('../src/service-status.mjs')
  let now=12000000
  const status=serviceStatus({now:()=>now,ready:async()=>true,database:':memory:',opsFile:':memory:'})
  for(const code of [200,204,304,400,403,404,429,500,503,599,600])status.finish(code)
  assert.deepEqual(await status.sample(),{healthy:true,errors:3,uptime:0,free:null,size:null,low:false})
  now+=59*60000
  status.finish(504)
  assert.equal((await status.sample()).errors,4)
  now+=60000
  assert.equal((await status.sample()).errors,1)
  status.finish(500)
  now+=60*60000
  assert.equal((await status.sample()).errors,0)
})
