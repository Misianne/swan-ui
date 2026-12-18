import { createHash } from 'node:crypto'
import { createAICatalog } from './ai-catalog.mjs'
import { serveMcp } from './ai-mcp.mjs'
import { AI_SEARCH_LIMIT, AI_SEARCH_LOCALES, AI_SEARCH_OFFSET, AI_SEARCH_SOURCES } from './ai-search-contract.mjs'

const empty = { index: () => '[]' }
const locales = AI_SEARCH_LOCALES
const sources = AI_SEARCH_SOURCES
const manifestType = 'application/json; profile="urn:swan-ui:source-manifest:1"'
const routes = new Map([
  ['/api/ai/overview','swan_overview'], ['/api/ai/search','swan_search'], ['/api/ai/item','swan_get'],
  ['/api/ai/file','swan_get'],
])

// This route serves one exact, already-authorized catalogue text entry. Even
// HTML and scripts are inert downloads. Never emit a user-controlled header.
function sendAttachment(res, {file,content}) {
  const name=file.split(/[\\/]/).pop().replace(/[^A-Za-z0-9_.-]/g,'_').slice(-115)
  const safe=/^[a-z\d_][a-z\d_.-]*\.(?:[jt]sx?|[mc]js|css|json|html?|txt|md|vue|svelte)$/i.test(name)
    && !/^(?:con|nul|prn|aux|com\d|lpt\d)\./i.test(name) ? name : 'swan-source.txt'
  res.writeHead(200,{
    'Content-Type':'text/plain; charset=utf-8',
    'Content-Disposition':'attachment; filename="'+safe+'"',
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'none'",
    'Cache-Control':'private, no-store',
    'Content-Length':Buffer.byteLength(content),
  })
  res.end(content)
}

export function createAI({ library, motion, site, publicUrl, publicSources = '', publication }) {
  // Imported libraries are private on a deployed server unless explicitly enabled.
  const publish = new Set(publicSources.split(',').map(s => s.trim()))
  const catalog = createAICatalog({
    site, publication, library: !publicUrl || publish.has('21st') ? library : empty,
    motion: !publicUrl || publish.has('motionsites') ? motion : empty,
  })
  return async (req, res, path, origin, check, send) => {
    check((!req.headers.origin || req.headers.origin === origin) &&
      !['cross-site','same-site'].includes(req.headers['sec-fetch-site']), '请从本站访问 AI 接口', 403)
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if (path==='/api/ai/access') {
      check(req.method==='GET','请使用 GET',405)
      check(!new URL(origin+req.url).search,'Unknown parameter')
      // No catalogue scan on gallery load. Each item/file must still pass the
      // live checks below when a user actually chooses to copy or download.
      return send(res,{'21st':!publicUrl||publish.has('21st'),motionsites:!publicUrl||publish.has('motionsites')})
    }
    const run = (name, args, attachment=false) => {
      const search = name === 'swan_search'
      const fields = search ? ['q','source','locale','offset','limit']
        : name === 'swan_get' ? ['id','file','locale','offset','limit'] : []
      check(Object.keys(args).every(k => fields.includes(k)), 'Unknown parameter')
      if (args.locale !== undefined) check(locales.includes(args.locale), 'Unsupported locale')
      if (args.source !== undefined) check(sources.includes(args.source), 'Unknown source')
      for (const [key, max] of [['q',160],['id',150],['file',1024]]) {
        const value = args[key]
        if (value === undefined && !(key === 'id' && name === 'swan_get')) continue
        check(typeof value === 'string' && (key === 'q' || value.length) && value.length <= max, 'Invalid ' + key)
      }
      for (const [key, min, max] of [
        ['limit', AI_SEARCH_LIMIT.min, search ? AI_SEARCH_LIMIT.max : 40000],
        ['offset', AI_SEARCH_OFFSET.min, search ? AI_SEARCH_OFFSET.max : 20000000],
      ]) {
        const value = args[key]
        if (value !== undefined) check(Number.isInteger(value) && value >= min && value <= max, 'Invalid ' + key)
      }
      let data
      try {
        if (search) data = catalog.search(args)
        else if (name === 'swan_get') data = catalog.get({ ...args, origin, attachment,
          manifest: path === '/api/ai/item' && req.headers.accept === manifestType })
        else data = catalog.overview()
      } catch {
        check(false, 'Catalogue unavailable', 503)
      }
      check(data, 'Resource or file not found', 404)
      if (attachment) return data
      const withLink = row => ({...row, preview: origin + row.path})
      if (search) return {...data, items:data.items.map(withLink)}
      if (name === 'swan_get') return withLink(data)
      return {...data, mcp:origin + '/mcp', publicMcp:publicUrl ? publicUrl.origin + '/mcp' : null, index:origin + '/llms.txt'}
    }
    if (path === '/mcp') return serveMcp(req,res,run)
    check(req.method === 'GET', '请使用 GET', 405)
    const name = routes.get(path)
    check(name, '未找到接口', 404)
    const args = Object.create(null)
    for (const [key,value] of new URL(origin + req.url).searchParams) {
      check(!Object.hasOwn(args,key), 'Duplicate parameter')
      args[key] = (key === 'limit' || key === 'offset') && /^\d+$/.test(value) ? Number(value) : value
    }
    if (path === '/api/ai/file') {
      check(args.file && args.limit===undefined && args.offset===undefined,'Specify one exact file')
      const entry = run(name,args,true)
      // Resolve the live grant first. An obsolete validator must never reveal
      // whether a withdrawn or inaccessible file still exists.
      const match = req.headers['if-match']
      if (match !== undefined) {
        const tag = '"' + createHash('sha256').update(entry.content).digest('hex') + '"'
        check(match.trim() === '*' || match.split(',').some(value => value.trim() === tag),
          'Source changed. Refresh the item and retry.', 412)
        res.setHeader('ETag', tag)
      }
      return sendAttachment(res,entry)
    }
    send(res, run(name, args))
  }
}
