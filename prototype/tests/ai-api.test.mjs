import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'node:http'
import { createSwanServer } from '../server.mjs'
import { createAI } from '../src/ai-api.mjs'

async function start(t) {
  const app=createSwanServer({database:':memory:'})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  t.after(()=>app.close())
  return 'http://127.0.0.1:'+app.address().port
}

test('Swan HTTP API uses the active site and agrees with MCP on resource IDs',async t=>{
  const base=await start(t)
  const info=await (await fetch(base+'/api/ai/overview')).json()
  assert.equal(info.mcp,base+'/mcp')
  assert.equal(info.publicMcp,null)
  assert.ok(info.counts.glass>0 && info.counts.inspiration>0)
  const q={q:'玻璃按钮',source:'glass',limit:1}
  const result=await (await fetch(base+'/api/ai/search?'+new URLSearchParams(q))).json()
  assert.equal(result.items[0].id,'button')
  assert.equal(result.items[0].preview,base+'/components/button')
  const request=await fetch(base+'/mcp',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'swan_search',arguments:q}})})
  const reply=await request.json()
  assert.deepEqual(reply.result.structuredContent,result)
  const item=await (await fetch(base+'/api/ai/item?id=button&offset=2&limit=10')).json()
  assert.equal(item.offset,2)
  assert.equal(item.content.length,10)
})

test('AI configuration uses the deployed HTTPS host and keeps local addresses out of public links',async t=>{
  for (const origin of ['https://localhost','https://127.0.0.1:4186','https://[::1]']) {
    assert.throws(()=>createSwanServer({database:':memory:',publicOrigin:origin}),/HTTPS/)
  }
  const domain = 'swan-ui.test'
  const origin = 'https://'+domain
  const app = createSwanServer({database:':memory:',publicOrigin:origin})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  t.after(()=>app.close())
  function get(path) {
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:app.address().port,path,headers:{host:domain,origin}},res=>{
        let data = ''
        res.setEncoding('utf8')
        res.on('data',s=>{data+=s})
        res.on('end',()=>resolve(JSON.parse(data)))
      })
      req.on('error',reject).end()
    })
  }
  const stats=await get('/api/ai/overview')
  assert.equal(stats.publicMcp,origin+'/mcp')
  assert.equal(stats.mcp,stats.publicMcp)
  assert.equal(stats.index,origin+'/llms.txt')
  const item=await get('/api/ai/item?id=button')
  assert.equal(item.preview,origin+'/components/button')
  assert.doesNotMatch(item.content,/127\.0\.0\.1/)
})

test('AI endpoints limit queries to approved files, sources and same-origin requests',async t=>{
  const base=await start(t)
  for (const [endpoint,status] of [
    ['overview?user=1',400],['item',400],['item?id=button&file=unlisted',404],
    ['search?limit=500',400],['search?source=unavailable',400],['search?locale=fr',400],
    ['search?offset=-2',400],['search?q=1&q=2',400],['search?q='+'A'.repeat(161),400],
  ]) assert.equal((await fetch(base+'/api/ai/'+endpoint)).status,status,endpoint)
  for (const endpoint of ['/mcp','/api/ai/overview']) {
    assert.equal((await fetch(base+endpoint,{headers:{origin:'https://example.org'}})).status,403)
  }
})

test('Public AI tools show imported content only when the source is explicitly enabled',async()=>{
  const imported={index:()=>JSON.stringify([{id:'example',title:'Example',slug:'example',category:'buttons',tags:[]}])}
  const opts={publicUrl:new URL('https://example.org'),library:imported,motion:imported}
  async function stats(publicSources) {
    const handler=createAI({...opts,publicSources})
    return new Promise((resolve,reject)=>{
      handler({method:'GET',url:'/api/ai/overview',headers:{}},{setHeader(){}},'/api/ai/overview',
        opts.publicUrl.origin,assert.ok,(_,info)=>resolve(info.counts)).catch(reject)
    })
  }
  assert.equal((await stats(''))['21st'],0)
  assert.equal((await stats('21st'))['21st'],1)
  assert.equal((await stats('21st')).motionsites,0)
})

test('an opt-in manifest pins exact files and metadata without changing ordinary or lazy reads', async () => {
  const id = 'ms-' + '3'.repeat(20)
  const sample = { id, title: 'Synthetic', category: 'Synthetic', html: true }
  const prompt = 'Synthetic text'
  let html = '<main>合成甲</main>', reads = 0, visible = true
  const hash = text => createHash('sha256').update(text).digest('hex')
  const motion = {
    index: () => JSON.stringify([sample]), get: () => ({ ...sample, prompt }),
    html: () => { reads++; return html },
  }
  const handler = createAI({ library: { index: () => '[]' }, motion,
    publication: { revision: () => 1, visible: () => visible } })
  const profile = { accept: 'application/json; profile="urn:swan-ui:source-manifest:1"' }
  async function read(path, headers = {}) {
    const result = {}
    const res = { setHeader() {}, writeHead(status, fields) { Object.assign(result, { status, fields }) },
      end(content) { result.content = content } }
    const check = (ok, _, status) => { if (!ok) throw Object.assign(new Error('Rejected'), { status }) }
    const url = '/api/ai/' + path
    await handler({ method: 'GET', url, headers }, res, url.split('?')[0], 'https://example.invalid',
      check, (_, body) => { result.body = body })
    return result
  }
  const item = 'item?id=' + id + '&limit=1'
  const file = 'file?id=' + id + '&file=index.html'
  const plain = (await read(item)).body
  assert.equal(reads, 0)
  const { fileSha256, manifestSha256, ...rest } = (await read(item, profile)).body
  assert.deepEqual(rest, plain)
  assert.deepEqual(fileSha256, [hash(prompt), hash(html)])
  assert.match(manifestSha256, /^[a-f0-9]{64}$/)
  assert.equal(reads, 1)
  const match = { 'if-match': '"' + fileSha256[1] + '"' }
  assert.ok((await read(file, match)).content === html)
  html = '<main>合成乙</main>'
  await assert.rejects(read(file, match), { status: 412 })
  assert.notEqual((await read(item, profile)).body.manifestSha256, manifestSha256)
  assert.ok((await read(file)).content === html)
  visible = false
  await assert.rejects(read(file, match), { status: 404 })
  await assert.rejects(read(item, profile), { status: 404 })
})
