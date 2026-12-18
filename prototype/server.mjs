import { createServer } from 'node:http'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { open, readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, relative, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { catalog } from './src/workspace-items.ts'
import { libraryPath, openLibrary } from './src/snapshot-store.mjs'
import { watchInbox } from './src/snapshot-inbox.mjs'
import { publicTransfer } from './src/compression.mjs'
import { searchIndex } from './src/gallery-tiles.mjs'
import { galleryQuery } from './src/gallery-query.mjs'
import { visualIndex } from './src/visual-index.mjs'
import { openMotion } from './src/motion-store.mjs'
import { mediaStore } from './src/preview-assets.mjs'
import { fitDocument, assetPolicy } from './src/frame-layout.mjs'
import { createAI } from './src/ai-api.mjs'
import { upstreamMonitor } from './src/upstream-monitor.mjs'
import { openOperations } from './src/operations.mjs'
import { publication } from './src/publication.mjs'
import { openTraffic } from './src/traffic.mjs'
import { openStudio } from './src/studio.mjs'
import { openGeneration } from './src/generation.mjs'
import { collectionHead, featureHead, profileHead, projectHead, sharingHead, withCommunityLinks } from './src/community-share.mjs'
import { byExample } from '../liquid-glass/src/site/collection/showcase/manifest.ts'
import { createCovers } from './src/feature-cover.mjs'
import { serviceStatus } from './src/service-status.mjs'
import { cleanCover, limits, previewPolicy } from './src/studio-content.mjs'
import { charts, dateRecords, editDesk, readDesk } from './src/desk.mjs'
import { openPlatform,memberPaths,staffPaths } from './src/platform.mjs'
import { accountUser } from './src/account-projection.mjs'
import { authGuard,clientAddress } from './src/request-guard.mjs'
import { createHealthCenter } from './src/health-center.mjs'
import {
  RATE_LIMIT_PROFILES, createConcurrencyGate, createLimitSet,
  enforceRateLimit, rateLimitHeaders, trustedClientKey,
} from './src/request-limits.mjs'
import { applySecurityHeaders } from './src/security-headers.mjs'

const derive = promisify(scrypt)
const sessionAge = 14 * 24 * 60 * 60
const core = ['glass', 'studio']
const components = catalog.map(item => item.id)
const items = [...components, 'chrome', 'orbit', 'dune', 'aqua']
const all = [...core, ...items]
const switches = ['dark', 'compact', 'pinned', 'expanded', 'banner', 'discover', 'seen', 'hidden']
const pages = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'],
  ['/legacy.html', 'legacy.html'],
  ['/dashboard', 'dashboard.html'], ['/dashboard/', 'dashboard.html'], ['/dashboard.html', 'dashboard.html']
])
const types = new Map(Object.entries({
  '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.md':'text/markdown', '.xml':'application/xml', '.txt':'text/plain', '.woff2':'font/woff2',
  '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon',
  '.mp4':'video/mp4', '.vtt':'text/vtt', '.webp':'image/webp'
}))
// Only serve files actually published by the static build. Never resolve request paths on disk.
function publishedSite(folder) {
  const files = new Map()
  const redirects = new Map()
  if (!existsSync(join(folder,'index.html'))) return {files, redirects}
  for (const entry of readdirSync(folder,{recursive:true, withFileTypes:true})) {
    const mime = types.get(extname(entry.name))
    if (!entry.isFile() || !mime) continue
    const path = join(entry.parentPath, entry.name)
    const url = '/' + relative(folder,path).split(sep).join('/')
    const file = {path, mime: mime + (/^(text|application)\//.test(mime) ? '; charset=utf-8' : '')}
    if (url.endsWith('.html')) {
      const route = url === '/index.html' ? '/' : url.slice(0,-5)
      files.set(route, file)
      redirects.set(url, route)
      if (route !== '/') redirects.set(route+'/',route)
    } else files.set(url, file)
  }
  const config = join(folder,'_redirects')
  if (existsSync(config)) for (const line of readFileSync(config,'utf8').split(/\r?\n/)) {
    const [from,to] = line.split(/\s+/)
    if (!from.startsWith('/') || !files.has(to)) continue
    redirects.set(from, to)
    if (!from.startsWith('/tr/')) for (const lang of ['/en','/ko','/ja']) {
      const dest = lang + (to==='/'?'':to)
      if (files.has(dest)) redirects.set(lang + from, dest)
    }
  }
  return {files, redirects}
}

async function serveMedia(req, res, file) {
  // Stat and stream the same open file, even if the site is republished during playback.
  await using handle = await open(file.path)
  const {size, mtimeMs} = await handle.stat()
  const etag = `"${size}-${mtimeMs}"`
  const headers = {'Cache-Control':'public, max-age=3600', ETag:etag}
  const video = file.mime === 'video/mp4'
  if (video) headers['Accept-Ranges'] = 'bytes'
  const validators = req.headers['if-none-match']?.split(/\s*,\s*/)
  if (validators?.some(tag => tag === '*' || tag === etag || tag === 'W/' + etag)) {
    return res.writeHead(304, headers).end()
  }
  let start = 0, end = size - 1
  const range = req.headers.range
  const ifRange = req.headers['if-range']
  // HEAD describes the full file. A stale If-Range also requires the full representation.
  if (video && req.method === 'GET' && /^bytes=/i.test(range) && (!ifRange || ifRange === etag)) {
    const bounds = /^bytes=(\d*)-(\d*)$/i.exec(range)
    if (bounds) {
      start = bounds[1] ? Number(bounds[1]) : Math.max(0, size - Number(bounds[2]))
      if (bounds[1] && bounds[2]) end = Math.min(end, Number(bounds[2]))
    }
    if (!bounds || start > end) {
      return res.writeHead(416, {'Accept-Ranges':'bytes', 'Content-Range':'bytes */' + size, 'Content-Length':0}).end()
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  }
  headers['Content-Type'] = file.mime
  headers['Content-Length'] = end - start + 1
  res.writeHead(headers['Content-Range'] ? 206 : 200, headers)
  if (req.method === 'HEAD' || !size) return res.end()
  // Seeking can cancel the preceding request while its stream is still active.
  await pipeline(handle.createReadStream({start, end, autoClose:false}), res).catch(() => res.destroy())
}

const methods = new Map([
  ['/api/policy','GET'],['/api/reset','POST'],['/api/creator','GET'],['/api/discover','GET'],['/api/gallery','GET'],['/api/related','GET'],
  ['/api/board','GET'],
  ...memberPaths.map(path=>[path,path==='/api/insights'?'GET':'GET POST']),
  ['/api/popular', 'GET'], ['/api/charts', 'GET'], ['/api/community','GET'],
  ['/api/desk','GET PATCH'], ['/api/studio','GET POST'], ['/api/studio/preview','POST'],
  ['/api/generation','GET POST'],
  ['/api/me', 'GET'], ['/api/register', 'POST'], ['/api/login', 'POST'],
  ['/api/logout', 'POST'], ['/api/state', 'PATCH']
])
const initialState = () => ({ saved: [], recent: [], resources: [...core], preferences: {} })
const digest = s => createHash('sha256').update(s).digest('hex')
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v)
const check = (ok, message, status = 400) => {
  if (!ok) throw new RequestError(message, status)
}
class RequestError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

function validateNameAndPassword(data, demoLogin=false) {
  const name = typeof data.name === 'string' ? data.name.normalize('NFKC').trim() : ''
  check(/^[\p{L}\p{N}_.@-]{2,32}$/u.test(name), '用户名需为 2 至 32 位，可用汉字、字母、数字及 _ . @ -')
  const password = data.password
  check(typeof password === 'string' && password.trim() && ([...password].length >= 8 || demoLogin && /^\d{6}$/.test(password)) &&
    [...password].length <= 128, '密码需为 8 至 128 个字符，且不能全为空格')
  return { name, login: name.toLowerCase(), password }
}

function idList(ids, allowed, library) {
  check(Array.isArray(ids) && ids.every(id => allowed.includes(id) || library?.has(id)), '资源列表含有未知项目')
  return [...new Set(ids)]
}

function mergeState(current, updates, library) {
  const next = { ...current, preferences: { ...current.preferences } }
  for (const [key, value] of Object.entries(updates)) {
    if (['visit','bookmark','save','unsave'].includes(key)) {
      check(library.valid(value), '没有这个项目')
      if (key === 'visit' && current._desk?.paused) continue
      if (key === 'visit') next.recent = [value, ...next.recent.filter(id => id !== value)].slice(0, 50)
      else if (key==='unsave' || (key==='bookmark'&&next.saved.includes(value))) next.saved=next.saved.filter(id=>id!==value)
      else if (!next.saved.includes(value)) next.saved=[value,...next.saved]
    } else if (key === 'recent' || key === 'saved') {
      const prior = new Set(current[key])
      next[key] = idList(value, [], {
        has:id => prior.has(id) || (library.visible(id) && (items.includes(id) || library.has(id))),
      })
    }
    else if (key === 'resources') {
      const ids = idList(value, all)
      next.resources = [...ids, ...core.filter(id => !ids.includes(id))]
    } else if (key === 'preferences') {
      check(isObject(value), '显示设置格式有误')
      for (const [pref, setting] of Object.entries(value)) {
        if (pref === 'order') next.preferences.order = idList(setting, all)
        else {
          check(switches.includes(pref) && typeof setting === 'boolean', '不支持此显示设置')
          next.preferences[pref] = setting
        }
      }
    } else throw new RequestError('不支持此工作台字段', 400)
  }
  if (current._desk?.paused) next.recent=next.recent.filter(id=>current.recent.includes(id))
  next.recent=next.recent.slice(0,50)
  return dateRecords(current,next,current._desk?.paused?{}:updates)
}

async function parseJSON(req,limit=16384) {
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json',
    '请按 JSON 格式提交', 415)
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    check(length <= limit, '提交的内容过长', 413)
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new RequestError('无法读取 JSON 数据', 400)
  }
  check(isObject(data), '提交的内容应为对象')
  return data
}

function openStore(path, opsFile, rawLibrary, rawMotion, secure, cookieName, demo, autoSources, walkthrough, deployment, libraryFile, motionFile, accessReader, demoBridge) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000;')
  db.exec([
    'CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL,',
    '  salt BLOB NOT NULL, password_hash BLOB NOT NULL, state TEXT NOT NULL) STRICT;',
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL,',
    '  account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE) STRICT;',
    'CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);'
  ].join(' '))
  const hooks={studioCompiler:demoBridge?.compiler,fixtureDirectory:demoBridge?.directory}
  const ops = openOperations({ db, file:opsFile, check, hooks })
  const traffic = openTraffic(db)
  const studio = openStudio(db,ops,check,hooks)
  const publishing = publication(ops, rawLibrary, rawMotion, studio, demo)
  const rankings = charts(db,publishing)
  const proxy=secure&&process.env.SWAN_TRUST_CADDY==='1'
  const guard=authGuard(check)
  // A burst of anonymous analytics must not consume sign-in rate-limit capacity.
  const metricsGuard=authGuard(check)
  const scryptGate=createConcurrencyGate({maxActive:2,maxQueue:8,queueTimeoutMs:1500,taskTimeoutMs:12000})
  let healthCenter=null
  const platform=openPlatform({db,ops,opsFile,libraryFile,motionFile,studio,publishing,rankings,check,demo,secure,autoSources,guard,deployment,health:()=>healthCenter?.report()},hooks)
  const browse=galleryQuery({publishing,rankings,discover:platform.discover,check})
  const library = {
    visible: publishing.visible,
    has: id => studio.has(id) || publishing.library.has(id) || (typeof id === 'string' && /^ms-[a-f0-9]{20}$/.test(id) && publishing.motion.has(id)),
    valid:id=>typeof id==='string' && publishing.visible(id) && (components.includes(id)||library.has(id)),
    names: ids => ({ ...publishing.library.names(ids), ...publishing.motion.names(ids.filter(id => id.startsWith('ms-'))) }),
  }
  // A comparison harness can supply an alternate projection for two read paths.
  // The deployed server never selects it from request data or environment flags.
  const reads = accessReader?.({db,library,platform,check})
  const generation = openGeneration({db,studio,publishing,check,
    enabled: !secure && process.env.NODE_ENV !== 'production' &&
      (demoBridge ? demoBridge.mockGeneration === true : process.env.SWAN_GENERATION === 'mock')})
  const addAccount = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(login) DO NOTHING')
  const lookup = db.prepare('SELECT * FROM accounts WHERE login = ?')
  const who = db.prepare('SELECT id, name, state FROM accounts JOIN sessions ON accounts.id = sessions.account WHERE digest = ? AND expires > ?')
  const sessionOwner = db.prepare('SELECT account FROM sessions WHERE digest = ? AND expires > ?')
  function sessionHash(req) {
    const cookie=(req.headers.cookie??'').split(';').map(p=>p.trim()).find(p=>p.startsWith(cookieName+'='))
    return digest(cookie?.slice(cookieName.length+1)??'')
  }
  const setState = db.prepare('UPDATE accounts SET state = ? WHERE id = ?')
  const expire = db.prepare('DELETE FROM sessions WHERE expires <= ?')
  const addSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
  const ready = db.prepare('SELECT revision,(SELECT 1 FROM main.accounts LIMIT 1) AS sample FROM ops.settings WHERE id=1')
  const revoke = db.prepare('DELETE FROM sessions WHERE digest = ?')
  expire.run(Date.now())

  async function identify(body, signup, peer) {
    if (signup) check(ops.config().registration, '本站已暂停注册', 403)
    if (signup) platform.validateConsent(body)
    const {name, login, password} = validateNameAndPassword(body,!signup&&demo===true)
    const clearAttempts=guard.login(peer,login,signup)
    if (signup) ops.admit(body.invitation)
    const prior = signup ? null : lookup.get(login)
    const salt = prior?.salt ?? randomBytes(16)
    const hash = await scryptGate.run(()=>derive(password, salt, 64, {N: 65536, r: 8, p: 2, maxmem: 128 * 1024 * 1024}))
    if (signup) {
      check(ops.config().registration, '本站已暂停注册', 403)
      const id=randomUUID()
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = addAccount.run(id, login, name, salt, hash, JSON.stringify(initialState()))
        check(result.changes, '这个用户名已注册，请登录或更换用户名', 409)
        ops.admit(body.invitation,true)
        platform.life.consent(id)
        db.exec('COMMIT')
      } catch(error) {
        if(db.isTransaction)db.exec('ROLLBACK')
        throw error
      }
    } else {
      const current=lookup.get(login)
      check(prior&&current&&current.id===prior.id,'用户名或密码不正确',401)
      // The demo's six-digit value is never an ordinary login password.
      if(password.length<8||!timingSafeEqual(hash,current.password_hash)){
        // The admin gate cannot complete a password change. Leave both the
        // credential and its five attempts for the member's sign-in page.
        const challenge=body.portal!=='admin'&&platform.life.temporary.exchange(prior,password)
        check(challenge,'用户名或密码不正确',401)
        clearAttempts()
        return challenge
      }
    }
    clearAttempts()
    return lookup.get(login)
  }

  function session(res, oldDigest, account) {
    revoke.run(oldDigest)
    const token = account ? randomBytes(32).toString('base64url') : ''
    if (account) {
      expire.run(Date.now())
      addSession.run(digest(token), Date.now() + sessionAge * 1000, account.id)
    }
    res.setHeader('Set-Cookie', cookieName + '=' + token + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=' +
      (account ? sessionAge : 0) + (secure ? '; Secure' : ''))
  }

  return {
    publishing, traffic,discover:platform.discover,publicCreator:platform.publicCreator,
    popularIds:()=>rankings.rank().map(row=>row.id),
    profileImage(req,handle,kind){
      const viewer=req.headers.cookie&&sessionOwner.get(sessionHash(req),Date.now())?.account
      return platform.profileImage(handle,kind,viewer)
    },
    recordWork:platform.recordWork,
    roles:platform.roles,authorizeStaff:platform.authorizeStaff,
    setHealth(value){healthCenter=value},
    closeGates(){scryptGate.shutdown()},
    limitStats(req){metricsGuard.stats(clientAddress(req,proxy))},
    close() {generation.close();platform.close();db.close()},
    check() {check(ready.get(),'服务配置不可用',503)},
    async handle(path, req, res) {
      const params = new URL(req.url,'http://localhost').searchParams
      const hash = sessionHash(req)
      const viewer=()=>{
        const a=who.get(hash,Date.now())
        return a&&!ops.disabled(a.id)?a:null
      }
      const peer=clientAddress(req,proxy)
      if (req.method==='GET' && (path==='/api/me'||path==='/api/creator') && reads?.accepts(path,params)) {
        return reads.read(path,params,viewer())
      }
      if (path==='/api/policy') return platform.life.policy()
      if (path==='/api/reset') return platform.life.reset(await parseJSON(req),peer)
      if (path==='/api/creator') return platform.publicCreator(params.get('id'),viewer())
      if (path==='/api/discover') return platform.discover()
      if (path==='/api/gallery') return browse(params)
      if (path==='/api/related')return platform.related(params)
      if (path==='/api/board') {
        const token=params.get('share')||''
        if(params.has('format')||params.has('export'))return platform.publicBoardExport(token,params)
        return platform.publicBoard(token)
      }
      if (path === '/api/popular') return rankings.rank().map(r=>r.id)
      if (path === '/api/charts') return rankings.list(params,check)
      if (path === '/api/community') {
        if (params.has('related')) {
          const id=params.get('related')
          const works=studio.index()
          const item=works.find(work=>work.id===id)
          check(item,'作品不存在或暂未公开',404)
          const parent=item.origin==='remix'?works.find(work=>item.source==='/community?item='+work.id):null
          const remixes=works.filter(work=>work.origin==='remix'&&work.source==='/community?item='+id)
          return {parent:parent||null,remixes}
        }
        if (!params.has('item')) return studio.index()
        const result=studio.detail(params.get('item'))
        check(result,'作品不存在或暂未公开',404)
        const work=platform.publicWork(viewer(),result)
        return params.get('preview')==='1'?studio.publishedPreview(work,current=>platform.publicWork(viewer(),current)):work
      }
      if (path === '/api/logout') {
        const current=who.get(hash,Date.now())
        if(current)check(req.headers['x-swan-account']===current.id,'当前账号已改变，请刷新页面',409)
        session(res, hash, null)
        return {user: null}
      }
      const member=()=>{
        const account=who.get(hash,Date.now())
        check(account&&!ops.disabled(account.id),'登录已过期，请重新登录',401)
        const expected=req.headers['x-swan-account']
        if (req.method!=='GET'||(path==='/api/market'&&expected!==undefined)) {
          check(expected===account.id,'当前账号已改变，请刷新工作台',409)
        }
        return account
      }
      if (path==='/api/generation') {
        member()
        const body=req.method==='GET'?null:await parseJSON(req,16384)
        return generation.handle(member,body,params,res)
      }
      if(memberPaths.includes(path)||staffPaths.includes(path)){
        const staff=staffPaths.includes(path)
        const current=()=> {
          const account=member()
          if(staff)check(platform.roles.isStaff(account.id),'没有运营后台权限。',403)
          return account
        }
        current()
        const body=req.method==='GET'?null:await parseJSON(req,['/api/network','/api/admin/curate'].includes(path)?limits.payload:16384)
        if(staff)return platform.staff(path,current(),body,params,current,{
          method:req.method, origin:req.headers.origin??null, fetchSite:req.headers['sec-fetch-site'],
          accountHeader:req.headers['x-swan-account'], sameOriginVerified:true,
          expectedOrigin:deployment?.origin||('http://'+req.headers.host),
        })
        const result=await platform.user(path,current(),body,current,peer,params)
        if(result.signedOut)session(res,hash,null)
        return result
      }
      if (path==='/api/desk' || path==='/api/studio' || path==='/api/studio/preview') {
        if(path==='/api/desk'&&req.method==='GET'&&params.get('optional')==='1') {
          const current=who.get(hash,Date.now())
          if(!current||ops.disabled(current.id))return {user:null}
        }
        let actor=member()
        if(path==='/api/desk'&&req.method==='GET'&&params.get('summary')==='1'){
          return {id:actor.id,unread:platform.unread(actor.id),revision:ops.revision()}
        }
        const data=req.method==='GET'?null:await parseJSON(req,path==='/api/studio'?limits.payload:path==='/api/studio/preview'?512000:200000)
        if (path==='/api/studio/preview') {
          const abort=new AbortController()
          const disconnect=()=>abort.abort()
          res.once('close',disconnect)
          try{
            if(res.destroyed)disconnect()
            return await studio.compile(actor,data,{recheck:member,signal:abort.signal})
          }finally{res.off('close',disconnect)}
        }
        if (path==='/api/studio') {
          if (!data) return studio.privateWork(actor,params.get('item'))
          const cover=['save','submit'].includes(data.action)?await cleanCover(data.cover,check):undefined
          return studio.save(member(),data,cover)
        }
        if (data) actor=member()
        const prior=JSON.parse(actor.state)
        const state=data?editDesk(prior,data,library,check):prior
        if (data) {
          setState.run(JSON.stringify(state),actor.id)
          rankings.clear()
        }
        return {user:accountUser(actor,platform.roles,{includeUserRole:true}),
          access:platform.access(actor.id),...readDesk(state,publishing,studio.mine(actor.id))}
      }
      const data = req.method === 'GET' ? null : await parseJSON(req,path==='/api/state'?1048576:16384)
      if (path.startsWith('/api/admin/')) {
        const actor = who.get(hash, Date.now())
        check(actor && !ops.disabled(actor.id), '请登录管理账号', 401)
        check(platform.roles.isStaff(actor.id), '当前账号无管理权限', 403)
        if(req.method!=='GET')check(req.headers['x-swan-account']===actor.id,'当前账号已改变，请刷新页面',409)
        platform.authorizeStaff(actor,req.method,path,data)
        if(path==='/api/admin/engagement'){
          check(!data,'仅支持读取。',405)
          const days=Number(params.get('days')||30)
          check([7,30,90].includes(days),'请选择 7、30 或 90 天。')
          return {...traffic.engagement(days),enabled:ops.config().analytics}
        }
        if (path==='/api/admin/review') {
          if (!data) return studio.review(actor,params)
          return studio.decide(actor,data)
        }
        return ops.handle({ path, method:req.method, actor:{id:actor.id,name:actor.name},
          params:new URL(req.url,'http://localhost').searchParams, data, catalog:publishing.catalog, stats:traffic.stats,
          authorize:({actor:staff,method,path,data})=>platform.authorizeStaff(staff,method,path,data) })
      }
      let row
      if (path === '/api/register' || path === '/api/login') {
        const sample=demo&&path==='/api/login'&&walkthrough?.(data.preview)
        row = await identify(sample||data, path === '/api/register',peer)
        if (row.passwordChangeRequired) return row
        check(!ops.disabled(row.id), '该账号已停用', 403)
        ops.signIn(row.id, path === '/api/register')
        session(res, hash, row)
      } else row = who.get(hash, Date.now())
      if (row && ops.disabled(row.id)) row = null
      if (!row && path === '/api/me') return {user: null}
      check(row, '登录已过期，请重新登录', 401)
      let state = JSON.parse(row.state)
      if (path === '/api/state') {
        const expected = req.headers['x-swan-account']
        check(!expected || expected === row.id, '当前账号已改变，请刷新工作台', 409)
        state = mergeState(state, data, library)
        setState.run(JSON.stringify(state), row.id)
        if (['saved','save','unsave','bookmark'].some(k=>Object.hasOwn(data,k))) rankings.clear()
      }
      const records = path === '/api/me' ? [...new Set([...state.saved, ...state.recent])] : []
      const unavailable = records.filter(id => !publishing.visible(id))
      const names = records.length ? library.names(records) : {}
      const {_desk,...publicState}=state
      return {user:accountUser(row,platform.roles),
        state:publicState,
        ...(Object.keys(names).length && {names}), ...(unavailable.length && {unavailable})}
    },
    studioAsset(req,id,mode) {
      if (mode!=='draft') return studio.asset(id,mode)
      const actor=who.get(sessionHash(req),Date.now())
      check(actor&&!ops.disabled(actor.id),'请先登录',401)
      return studio.asset(id,mode,actor)
    },
  }
}

function send(res, data, status = 200) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}

function sourceList(value, name) {
  const enabled = new Set((value || '').split(',').map(s => s.trim()).filter(Boolean))
  for (const key of enabled) {
    if (key !== '21st' && key !== 'motionsites') throw new Error(name + ' 仅接受 21st 和 motionsites')
  }
  return enabled
}

// Use the HTTP build when present. The file-mode launcher is generated separately
// and can still point to a previous Vite build after a frontend-only rebuild.
function dashboardReader(files, dist) {
  const entry = files.get('/dashboard')?.path ?? join(dist, 'dashboard.html')
  return async () => {
    const unavailable = '工作台资源尚未就绪，请稍后重试。'
    let content
    try {
      content = await readFile(entry)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      throw new RequestError(unavailable, 503)
    }
    const html = content.toString('utf8')
    check(html.trim(), unavailable, 503)
    // Only the build's own URL index may supply filesystem paths. De-duplicate
    // the module script and its preload, and never fetch a remote dependency.
    const assets = new Set()
    for (const tag of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      const url = /\s(?:src|href)\s*=\s*["'](?:\.\/|\/)?(assets\/[^"'?#\s]+)/i.exec(tag[0])
      if (!url) continue
      const asset = files.get('/' + url[1])
      check(asset, unavailable, 503)
      assets.add(asset.path)
    }
    return { content, assets }
  }
}

function readiness(files, dashboard, publicUrl, store, developmentReady) {
  const required = ['/', '/components', '/sites', '/inspiration', '/docs/ai', '/admin', '/community', '/privacy', '/copyright',
    '/r/button.json', '/llms.txt', '/sitemap.xml', '/robots.txt']
  // The film is optional. A release that includes it must include the poster and all captions.
  if (files.has('/film/swan-ui.mp4')) {
    required.push('/film/swan-ui.mp4', '/film/swan-ui.webp',
      ...['zh','en','ko','ja','tr'].map(lang => '/film/swan-ui.' + lang + '.vtt'))
  }
  return async () => {
    try {
      store.check()
      if (developmentReady) return (await developmentReady()) === true
      const assets = required.map(route => files.get(route)?.path)
      if (assets.some(path => !path)) return false
      const workspace = await dashboard()
      const info = await Promise.all([...assets, ...workspace.assets].map(file => stat(file)))
      if (info.some(entry => !entry.isFile() || !entry.size)) return false
      if (!publicUrl) return true
      const robots = await readFile(files.get('/robots.txt').path,'utf8')
      return robots.split(/\r?\n/).includes('Sitemap: ' + publicUrl.origin + '/sitemap.xml')
    } catch {
      return false
    }
  }
}

export function createSwanServer({
  demo = false, autoSources = import.meta.main, walkthrough,
  cookieName = 'swan_session',
  publicOrigin = process.env.SWAN_PUBLIC_ORIGIN,
  publicSources = process.env.SWAN_AI_PUBLIC_SOURCES,
  webSources = process.env.SWAN_PUBLIC_SOURCES,
  database = process.env.SWAN_DB || join(import.meta.dirname, '.data', 'swan.db'),
  opsFile = process.env.SWAN_OPS || (database === ':memory:' ? ':memory:' : join(dirname(database), 'ops.db')),
  libraryFile = process.env.SWAN_LIBRARY || (database === ':memory:' ? ':memory:' : join(dirname(database), 'library.db')),
  motionFile = process.env.SWAN_MOTION || (database === ':memory:' ? ':memory:' : join(dirname(database), 'motion.db')),
  roadmap = join(import.meta.dirname, 'roadmap.json'),
  accessReader,
  developmentReady,
  demoBridge,
  dist = join(import.meta.dirname, 'dist'),
  site = join(dist, '../../liquid-glass/.output/public')
} = {}) {
  const publicUrl=publicOrigin ? new URL(publicOrigin) : null
  if (demoBridge !== undefined && (!demo || libraryFile !== ':memory:' || motionFile !== ':memory:' ||
    autoSources || typeof demoBridge?.attach !== 'function' ||
    typeof demoBridge?.compiler?.project !== 'function' || typeof demoBridge.directory !== 'function' ||
    typeof demoBridge.mockGeneration !== 'boolean' || developmentReady !== undefined)) {
    throw Error('整站演练入口仅供独立合成站点使用。')
  }
  if(demo&&(publicUrl||cookieName!=='swan_demo'||import.meta.main||process.env.NODE_ENV==='production'))throw Error('演示功能只允许独立本机体验服务。')
  if (developmentReady !== undefined && (!demo || typeof developmentReady !== 'function')) {
    throw Error('开发就绪检查仅供本机演示使用。')
  }
  if (publicUrl && (publicUrl.protocol!=='https:' || publicUrl.origin!==publicOrigin.replace(/\/$/,'') ||
      /^(?:127\.|0\.0\.0\.0$|\[::1\]$|\[::\]$)|(?:^|\.)localhost\.?$/i.test(publicUrl.hostname))) {
    throw new Error('SWAN_PUBLIC_ORIGIN 必须是对外提供服务的 HTTPS 网站根地址')
  }
  const published = sourceList(webSources, 'SWAN_PUBLIC_SOURCES')
  if (publicUrl) for (const source of sourceList(publicSources, 'SWAN_AI_PUBLIC_SOURCES')) {
    if (!published.has(source)) throw new Error('请先在 SWAN_PUBLIC_SOURCES 中启用对应的公开来源')
  }
  // Do not even open an unpublished archive in the public process. This also
  // keeps its entries out of search, rankings, bookmark labels, and preview generation.
  const rawLibrary = openLibrary(!publicUrl || published.has('21st') ? libraryFile : ':memory:')
  const stopInbox = import.meta.main && !publicUrl && libraryFile === libraryPath ? watchInbox(rawLibrary) : null
  const rawMotion = openMotion(!publicUrl || published.has('motionsites') ? motionFile : ':memory:')
  const store = openStore(database, opsFile, rawLibrary, rawMotion, !!publicUrl, cookieName,demo,autoSources,walkthrough,
    {origin:publicUrl?.origin||'',web:publicUrl?[...published]:[],ai:publicUrl?[...sourceList(publicSources,'SWAN_AI_PUBLIC_SOURCES')]:[]},
    libraryFile,motionFile,accessReader,demoBridge)
  const { library, motion } = store.publishing
  demoBridge?.attach(({published})=> {
    const {revision,hidden}=store.publishing.settings()
    const discovery=store.discover()
    return {
      revision,hidden,
      picks:[...new Set([...(discovery?.feature?.items||[]),...(discovery?.items||[]).map(row=>row.id)])],
      rank:store.popularIds(),refreshIn:discovery?.refreshIn??null,
      works:store.publishing.creations().filter(w=>w.kind==='component' && !w.hidden && w.published>0).map(published),
    }
  })
  const {files, redirects} = publishedSite(site)
  const dashboard = dashboardReader(files, dist)
  const ready = readiness(files,dashboard,publicUrl,store,developmentReady)
  const status=serviceStatus({database,opsFile,ready})
  const ai = createAI({ library, motion, site, publicUrl, publicSources, publication:store.publishing })
  const upstream = upstreamMonitor({
    enabled: import.meta.main && !publicUrl && database !== ':memory:' &&
      !process.env.NODE_TEST_CONTEXT && !['production','test'].includes(process.env.NODE_ENV),
  })
  const health=createHealthCenter({
    dataDir:database===':memory:'?undefined:dirname(database),
    databaseFiles:database===':memory:'?undefined:[
      {name:'swan',path:database,core:true},{name:'ops',path:opsFile,core:true},
      {name:'library',path:libraryFile,core:false},{name:'motion',path:motionFile,core:false},
    ],
    ready,
    upstream:()=>upstream.status(),
    backupRoot:process.env.SWAN_BACKUP_DIR,
    previewDir:process.env.SWAN_PREVIEW_DIR,
    stateFile:process.env.SWAN_HEALTH_STATE,
    alertRoutes:[],
  })
  store.setHealth(health)
  const proxyTrust=!!publicUrl&&process.env.SWAN_TRUST_CADDY==='1'
  const profileScale=publicUrl?1:20
  const limits=createLimitSet(Object.fromEntries(Object.entries(RATE_LIMIT_PROFILES).map(([name,profile])=>[
    name,{...profile,capacity:profile.capacity*profileScale,refillPerSecond:profile.refillPerSecond*profileScale},
  ])))
  const security={mode:process.env.SWAN_CSP_MODE||'compatibility',secure:!!publicUrl,production:!!publicUrl}
  const media=mediaStore({registeredOnly: !!publicUrl})
  function withLocalMedia(item) {
    const key=media.register(item.image)
    return {...item,localImage:media.link(item.image),backup:key?'/preview-assets/'+key+'.auto':undefined}
  }
  const transfer=publicTransfer()
  let getFrame,frameVersion
  const coverFor=createCovers()
  const server = createServer(async (req, res) => {
    res.once('finish',()=>status.finish(res.statusCode))
    applySecurityHeaders(res,{...security,html:''})
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const port = req.socket.localPort
      const suffix = port === 80 ? '' : ':' + port
      const host = req.headers.host
      check(publicUrl ? host===publicUrl.host : host === '127.0.0.1' + suffix || host === 'localhost' + suffix, '请使用本站地址访问', 403)
      const forwarded=demoBridge?.port && req.headers['x-swan-bridge-host']
      const bridgeHost=forwarded && (forwarded==='127.0.0.1:'+demoBridge.port || forwarded==='localhost:'+demoBridge.port)
      if(bridgeHost){
        // Use one verified origin for canonical URLs and staff request checks.
        if(req.headers.origin){
          check(req.headers.origin==='http://'+host,'请从本站访问工作台',403)
          req.headers.origin='http://'+forwarded
        }
        req.headers.host=forwarded
      }
      const siteOrigin=publicUrl?.origin || 'http://'+req.headers.host
      const demoHTML=content=>bridgeHost
        ? Buffer.from(content.toString('utf8').replace('<head>','<head><meta name="swan-site-demo" content="1">'))
        : content
      const path = req.url.split('?')[0]
      const poster=/^\/api\/features\/([a-f\d]{20})\/(zh|en|ko|ja|tr)\.jpg$/.exec(path)
      if(poster){
        check(req.method==='GET'||req.method==='HEAD','不支持此请求方式',405)
        const {feature}=store.discover()
        check(feature?.id===poster[1],'专题已结束或尚未公开。',404)
        const bytes=await coverFor(feature,poster[2]).catch(()=>null)
        check(bytes,'专题图片生成暂不可用。',503)
        const current=store.discover().feature
        check(current?.id===feature.id&&current.revision===feature.revision&&current.items.length===feature.items.length,
          '专题已更新或撤下。',404)
        res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':bytes.length,'X-Robots-Tag':'noindex'})
        return res.end(req.method==='HEAD'?undefined:bytes)
      }
      const portrait=/^\/api\/(avatar|profile-cover)\/([a-f0-9]{20})$/.exec(path)
      if(portrait){
        check(req.method==='GET'||req.method==='HEAD','不支持此请求方式',405)
        const bytes=store.profileImage(req,portrait[2],portrait[1])
        res.writeHead(200,{'Content-Type':'image/webp','Content-Length':bytes.length,
          'Cross-Origin-Resource-Policy':'same-origin','X-Robots-Tag':'noindex'})
        return res.end(req.method==='HEAD'?undefined:bytes)
      }
      const asset=/^\/api\/showcase\/(sw-[a-f0-9]{20})\/(cover|draft|preview)$/.exec(path)
      if (asset) {
        check(req.method==='GET'||req.method==='HEAD','不支持此请求方式',405)
        const content=store.studioAsset(req,asset[1],asset[2])
        const preview=asset[2]==='preview'
        if (preview) {
          res.setHeader('X-Frame-Options','SAMEORIGIN')
          res.setHeader('Content-Security-Policy',previewPolicy)
          res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()')
        } else res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.writeHead(200,{'Content-Type':preview?'text/html; charset=utf-8':'image/webp'})
        return res.end(req.method==='HEAD'?undefined:content)
      }
      if (path === '/api/publication') {
        check(req.method === 'GET', '不支持此请求方式', 405)
        return send(res, store.publishing.settings())
      }
      const measurement=path==='/api/visit'||path==='/api/engagement'||path==='/api/work-event'
      if (path.startsWith('/api/admin/') || measurement) {
        check((!req.headers.origin || req.headers.origin === siteOrigin) &&
          (!req.headers['sec-fetch-site'] || ['same-origin','none'].includes(req.headers['sec-fetch-site'])),
          '请从本站访问', 403)
        if (measurement) {
          check(req.method === 'POST', '请使用 POST', 405)
          const entry = await parseJSON(req,1024)
          const enabled=store.publishing.settings().analytics&&req.headers.dnt!=='1'&&req.headers['sec-gpc']!=='1'
          if(path==='/api/work-event'){
            if(enabled){store.limitStats(req);store.recordWork(entry)}
            return res.writeHead(204).end()
          }
          if(path==='/api/engagement'){
            check(store.traffic.valid(entry),'不支持的统计项。')
            if(enabled){store.limitStats(req);store.traffic.record(entry)}
            return res.writeHead(204).end()
          }
          check(typeof entry.path === 'string' && entry.path.length <= 180 &&
            files.get(entry.path)?.mime.startsWith('text/html') && !store.publishing.hiddenPath(entry.path) &&
            !/^\/(?:admin|dashboard|(?:(?:en|ko|ja|tr)\/)?404)(?:\/|$)/.test(entry.path) &&
            typeof entry.start === 'boolean' && typeof entry.mobile === 'boolean', '页面不在统计范围')
          if(enabled){store.limitStats(req);store.traffic.visit(entry)}
          return res.writeHead(204).end()
        }
        check(req.method === 'GET' || req.method === 'PATCH', '不支持此请求方式', 405)
        const result=await store.handle(path, req, res)
        if(path==='/api/admin/readiness'){
          const runtime=await status.sample()
          result.runtime=runtime
          result.entries.push(
            developmentReady ? {id:'health',title:'本地开发服务与数据库',status:runtime.healthy?'pass':'blocked',
              info:runtime.healthy?'Vite 正在监听，页面入口可用，演示双库读取正常。静态产物需构建后另行验证。':'请检查 Vite 服务、页面入口和演示双库。'} :
            {id:'health',title:'核心页面与数据库',status:runtime.healthy?'pass':'blocked',
              info:runtime.healthy?'核心页面、媒体、账号与运营库读取正常。':'请检查构建文件、工作台、站点地图域名和双库读取。'},
            {id:'disk',title:'数据盘剩余空间',status:runtime.free===null||runtime.low?'review':'pass',
              info:runtime.free===null?'无法读取卷容量，请从服务器核对。':runtime.low?'低于 1 GiB 或双库合计体积的两倍，请检查备份空间。':'已检查两库所在卷的最小可用空间，请另核对备份盘。'},
            {id:'faults',title:'近期服务错误',status:runtime.errors?'review':'pass',
              info:runtime.errors?'发现服务端错误，请先检查应用日志和健康探测记录。':'最近 60 个自然分钟本进程未记录 5xx 响应，重启后重新计算。'})
        }
        return send(res,result)
      }
      if (path === '/api/health') {
        check(req.method === 'GET' || req.method === 'HEAD', '不支持此请求方式', 405)
        const ok = await ready()
        return send(res, {ok}, ok ? 200 : 503)
      }
      if (publicUrl && path === '/legacy.html') return send(res,{error:'未找到页面'},404)
      if (path === '/api/upstream/liquid-glass') {
        check(req.method === 'GET', '不支持此请求方式', 405)
        return send(res, upstream.status())
      }
      if (path === '/mcp' || path.startsWith('/api/ai/')) {
        const profile=path==='/mcp'?'mcp':path==='/api/ai/file'?'downloads':'ai'
        const decision=limits.consume(profile,trustedClientKey(req,proxyTrust,profile))
        for(const [name,value] of Object.entries(rateLimitHeaders(decision)))res.setHeader(name,value)
        enforceRateLimit(decision)
        return await ai(req, res, path, siteOrigin, check, send)
      }
      if (path.startsWith('/preview-assets/')) return await media.serve(req,res,path)
      if (/^\/api\/(?:sites|21st)(?:\/|$)/.test(path)) {
        const limited=path==='/api/sites'||path==='/api/21st'||path==='/api/21st/visual'||
          /^\/api\/21st\/21st-[a-f0-9]{20}(?:\/preview)?$/.test(path)||
          /^\/api\/sites\/ms-[a-f0-9]{20}(?:\/(?:html|source|concept))?$/.test(path)
        if(limited){
          const decision=limits.consume('previews',trustedClientKey(req,proxyTrust,'previews'))
          for(const [name,value] of Object.entries(rateLimitHeaders(decision)))res.setHeader(name,value)
          enforceRateLimit(decision)
        }
        check(req.method === 'GET', '不支持此请求方式', 405)
        const origin = req.headers.origin
        check((!origin || origin === siteOrigin) && !['cross-site','same-site'].includes(req.headers['sec-fetch-site']), '请从本站访问组件库', 403)
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        if (path === '/api/21st/visual') {
          const details=new URL(req.url,siteOrigin).searchParams.get('details')==='1'
          const { body, etag, current }=visualIndex(library,libraryFile,details?'details':'image')
          res.setHeader('ETag',etag)
          res.setHeader('Vary','Accept-Encoding')
          if(req.headers['if-none-match']===etag)return res.writeHead(304).end()
          return await transfer(req,res,body,'application/json; charset=utf-8','visual:'+etag,200,
            ()=>check(current(),'组件已更新，请刷新重试。',409))
        }
        if (path === '/api/21st') {
          const { body, etag } = new URL(req.url,siteOrigin).searchParams.get('grid')==='1'?searchIndex(library):library.readIndex()
          res.setHeader('ETag', etag)
          res.setHeader('Vary','Accept-Encoding')
          if (req.headers['if-none-match'] === etag) return res.writeHead(304).end()
          return await transfer(req,res,body,'application/json; charset=utf-8','index:'+etag)
        }
        if (path === '/api/sites') {
          const entries=JSON.parse(motion.index()).map(withLocalMedia)
          return await transfer(req,res,JSON.stringify(entries),'application/json; charset=utf-8')
        }
        if (path.startsWith('/api/sites/')) {
          const site = /^\/api\/sites\/(ms-[a-f0-9]{20})(?:\/(html|source|concept))?$/.exec(path)
          check(site, '案例不存在', 404)
          if (!site[2]) {
            const item = motion.get(site[1])
            check(item, '案例不存在', 404)
            const key=media.register(item.image)
            send(res,{...item,localImage:media.link(item.image),backup:key?'/preview-assets/'+key+'.auto':undefined})
            return
          }
          let html = motion.html(site[1])
          if(site[2]==='concept'){
            const item=motion.get(site[1])
            check(item && !item.html,'案例不存在',404)
            check(req.headers['sec-fetch-dest']==='iframe','请在详情页中预览',403)
            const {promptLayout}=await import('./src/prompt-layouts.mjs')
            html=promptLayout(item)
          }
          check(html, '案例没有网页文件', 404)
          if (site[2] !== 'source') {
            // Render a selected example only inside a separate, opaque origin.
            check(req.headers['sec-fetch-dest'] === 'iframe', '请在详情页中预览', 403)
            res.setHeader('X-Frame-Options','SAMEORIGIN')
            const {sitePreview,sitePolicy}=await import('./src/site-preview.mjs')
            html=fitDocument(await sitePreview(html),media,{site:true,tile:req.url.endsWith('?tile')})
            res.setHeader('Content-Security-Policy',assetPolicy(sitePolicy,siteOrigin,media.base))
            res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), clipboard-write=()')
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
          } else res.setHeader('Content-Type','text/plain; charset=utf-8')
          res.end(html)
          return
        }
        if(path==='/api/21st/tiles') {
          const ids=new URL(req.url,siteOrigin).searchParams.get('ids')?.split(',')||[]
          check(ids.length>0&&ids.length<=48&&ids.every(id=>/^21st-[a-f0-9]{20}$/.test(id)),'参数无效。')
          library.scanTiles()
          return send(res,Object.fromEntries(ids.map(id=>[id,library.has(id)?library.tileTag(id)||null:null])))
        }
        const tile=/^\/api\/21st\/(21st-[a-f0-9]{20})\/tile\/([a-f0-9]{24})\.webp$/.exec(path)
        if(tile){
          const bytes=await library.readTile(tile[1],tile[2])
          check(bytes&&library.has(tile[1]),'预览已更新或不可用',404)
          const etag='"'+tile[2]+'"'
          res.setHeader('Cache-Control','private, no-cache')
          res.setHeader('ETag',etag)
          if(req.headers['if-none-match']===etag)return res.writeHead(304).end()
          res.writeHead(200,{'Content-Type':'image/webp','Content-Length':bytes.length})
          return res.end(bytes)
        }
        const match = /^\/api\/21st\/(21st-[a-f0-9]{20})(\/image|\/preview)?$/.exec(path)
        check(match, '找不到该组件', 404)
        const row = match[2]==='/image' ? library.image(match[1]) : library.get(match[1])
        check(row, '找不到该组件', 404)
        if (match[2]==='/preview') {
          check(req.headers['sec-fetch-dest']==='iframe', '请在组件库中预览', 403)
          const {frames,policy} = await import('./src/preview-frame.mjs')
          const version=library.readIndex()
          if(!getFrame||version!==frameVersion){
            frameVersion=version
            getFrame=frames(library)
          }
          const html=await getFrame(row,req.url.endsWith('?tile'))
          if(res.destroyed)return
          const guard=()=>check(library.readIndex()===version&&library.has(match[1]),'组件已更新，请刷新重试。',404)
          guard()
          res.setHeader('X-Frame-Options','SAMEORIGIN')
          res.setHeader('Content-Security-Policy',assetPolicy(policy,siteOrigin,media.base))
          res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), clipboard-write=()')
          return await transfer(req,res,fitDocument(html,media,{tile:req.url.endsWith('?tile')}),'text/html; charset=utf-8',undefined,200,guard)
        } else if (match[2]) {
          res.writeHead(200, {'Content-Type':row.type})
          res.end(row.image)
        } else {
          library.scanTiles()
          const tile=library.tileTag(row.id,row.fingerprint)||null
          const issue=tile?undefined:library.tileIssue?.(row.id,row.fingerprint)
          return await transfer(req,res,JSON.stringify({...row,tile,issue}),'application/json; charset=utf-8',undefined,200,()=>check(library.has(match[1]),'资源已撤下',404))
        }
        return
      }
      if (files.size && !path.startsWith('/api/') && (!pages.has(path) || path === '/' || path === '/index.html' || redirects.get(path)==='/dashboard')) {
        check(req.method === 'GET' || req.method === 'HEAD', '不支持此请求方式', 405)
        if (redirects.has(path)) {
          res.writeHead(302, {Location:redirects.get(path) + req.url.slice(path.length)})
          res.end()
          return
        }
        const prefix = path.match(/^\/(en|ja|ko|tr)(?=\/|$)/)?.[0] ?? ''
        const community=path===prefix+'/community'?new URL(req.url,siteOrigin).searchParams:null
        const workId = community?.get('item') ?? null
        const publicWork = workId && store.publishing.creation(workId)
        const found = files.has(path) && !store.publishing.hiddenPath(path) && (workId === null || !!publicWork)
        const file = found ? files.get(path) : files.get(prefix + '/404')
        check(file, '未找到页面', 404)
        // A detail URL for an absent or withdrawn item is a real 404, while
        // still rendering the component shell that explains how to go back.
        const detailParams = new URL(req.url, siteOrigin).searchParams
        const snapshotPage = /^\/(?:(?:en|ko|ja|tr)\/)?components\/21st$/.test(path)
        const requestedItem = snapshotPage ? detailParams.get('item') : null
        const missingSnapshot = found && snapshotPage && requestedItem !== null &&
          (!/^21st-[a-f0-9]{20}$/.test(requestedItem) || !store.publishing.library.has(requestedItem))
        if (files.has(path) && (path.startsWith('/film/') || file.mime === 'video/mp4')) {
          return await serveMedia(req, res, file)
        }
        let content = await readFile(file.path)
        if(file.mime.startsWith('text/html'))content=demoHTML(content)
        if (found && publicWork) content = Buffer.from(sharingHead(content.toString('utf8'),publicWork,siteOrigin,path))
        if (found && !publicWork && community?.get('collection')) {
          const hub = store.publicCreator('community')
          const id = community.get('collection')
          if (hub.collections.some(row => row.id === id)) {
            content = Buffer.from(collectionHead(content.toString('utf8'), hub, id, siteOrigin, path))
          } else res.setHeader('X-Robots-Tag', 'noindex')
        } else if (found && !publicWork && community?.get('author')) {
          try {
            const profile=store.publicCreator(community.get('author'))
            content=Buffer.from(profileHead(content.toString('utf8'),profile,community.get('album'),siteOrigin,path))
          } catch(error) {
            if(error.status!==404)throw error
            res.setHeader('X-Robots-Tag','noindex')
          }
        } else if(found&&!publicWork&&community?.get('tab')==='picks'&&community.has('feature')){
          const {feature}=store.discover()
          if(feature&&feature.id===community.get('feature')){
            content=Buffer.from(featureHead(content.toString('utf8'),feature,siteOrigin,path))
          }else res.setHeader('X-Robots-Tag','noindex')
        }
        if (found && path === prefix + '/sites' && detailParams.has('project') && !detailParams.has('item')) {
          const id = detailParams.get('project')
          const project = byExample(id)
          if (project && store.publishing.visible(id)) {
            content = Buffer.from(projectHead(content.toString('utf8'), project, siteOrigin, path))
          } else res.setHeader('X-Robots-Tag', 'noindex')
        }
        if (path === '/sitemap.xml') {
          const published=store.publishing.sitemap(content.toString('utf8'))
          content=Buffer.from(withCommunityLinks(published, store.publishing.creations(), siteOrigin,store.discover().feature))
        }
        if (/^\/(?:llms(-full)?\.txt|(?:[a-z]{2}\/)?docs\/[\w-]+\.md|r\/[\w-]+\.json)$/.test(path)) {
          content = Buffer.from(content.toString('utf8').replace(/https:\/\/liquidglass\.onemorethink\.dev(?=\/(?:docs\/|r\/|llms))|http:\/\/127\.0\.0\.1:4186(?=\/)/g, siteOrigin))
        }
        if (files.has(path) && /^\/assets\/.+-[\w-]{8,}\.(?:css|js|png|svg|webp|woff2)$/.test(path)) {
          res.setHeader('Cache-Control','public, max-age=31536000, immutable')
        }
        const immutable=found&&path.startsWith('/assets/')&&res.getHeader('Cache-Control')?.includes('immutable')
        if(file.mime.startsWith('text/html'))applySecurityHeaders(res,{...security,html:content.toString('utf8')},{overwrite:true})
        return await transfer(req,res,content,file.mime,immutable?path:undefined,found&&!missingSnapshot?200:404)
      }
      if (path === '/api/roadmap' && req.method === 'GET') {
        const entries=JSON.parse((await readFile(roadmap,'utf8')).replace(/^\uFEFF/,''))
        check(Array.isArray(entries) && entries.length>0 && entries.every(task=>
          typeof task?.name==='string' && task.name.trim() && ['done','active','planned'].includes(task.status)),
          '进展清单暂时不可用', 503)
        send(res, entries.map(({name,status})=>({name,status})))
        return
      }
      if (pages.has(path)) {
        check(req.method === 'GET' || req.method === 'HEAD', '不支持此请求方式', 405)
        const page = pages.get(path)
        const content = demoHTML(page === 'dashboard.html' ? (await dashboard()).content : await readFile(join(dist, page)))
        applySecurityHeaders(res,{...security,html:content.toString('utf8')},{overwrite:true})
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Content-Length':content.length})
        res.end(req.method === 'HEAD' ? undefined : content)
        return
      }
      check(methods.has(path), '未找到页面', 404)
      check(methods.get(path).split(' ').includes(req.method), '不支持此请求方式', 405)
      const origin = req.headers.origin
      const site = req.headers['sec-fetch-site']
      check((!origin || origin === siteOrigin) && (!site || site === 'same-origin' || site === 'none'),
        '请从本站访问工作台', 403)
      const result=await store.handle(path, req, res)
      if (res.writableEnded || res.destroyed) return
      if(path==='/api/related'){
        for(const key of ['items','recent']){
          result[key]=result[key].map(row=>row.item.site?{...row,item:{...row.item,site:withLocalMedia(row.item.site)}}:row)
        }
      }
      if (path==='/api/desk'&&result.user || path==='/api/charts'||path==='/api/discover') {
        const key=path==='/api/desk'?'records':'items'
        result[key]=result[key].map(row=>row.site?{...row,site:withLocalMedia(row.site)}:row)
      }
      if(path==='/api/gallery'||path==='/api/related')return await transfer(req,res,JSON.stringify(result),'application/json; charset=utf-8')
      send(res,result)
    } catch (error) {
      if (res.writableEnded || res.destroyed) return
      if (res.headersSent) return res.destroy()
      if (error instanceof RequestError) send(res, {error: error.message}, error.status)
      else if (error.expose && Number.isInteger(error.status)) {
        if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter))
        send(res, {error:error.message}, error.status)
      }
      else if (error.code === 'ENOENT') send(res, {error:'请先运行 npm run build 生成页面'}, 503)
      else {
        console.error('天鹅 UI 请求失败', error.code ?? error.name)
        if (process.env.SWAN_DEBUG_ERRORS === '1') console.error(error.stack || error)
        send(res, {error:'服务暂时不可用，请稍后重试'}, 500)
      }
    }
  })
  server.once('listening', upstream.start)
  server.once('close', () => {
    upstream.close();stopInbox?.();store.closeGates();store.close();library.close();motion.close()
  })
  return server
}

if (import.meta.main) {
  if (process.env.NODE_ENV === 'production' && !process.env.SWAN_PUBLIC_ORIGIN) {
    throw new Error('生产环境需要配置 SWAN_PUBLIC_ORIGIN')
  }
  const port = Number(process.env.PORT || '4186')
  const host = process.env.SWAN_BIND || '127.0.0.1'
  if (host !== '127.0.0.1' && (host !== '0.0.0.0' || !process.env.SWAN_PUBLIC_ORIGIN)) {
    throw new Error('仅可在配置 SWAN_PUBLIC_ORIGIN 的反向代理环境中使用 SWAN_BIND=0.0.0.0')
  }
  const server = createSwanServer()
  server.listen(port, host, () => {
    const origin = process.env.SWAN_PUBLIC_ORIGIN?.replace(/\/$/,'') || 'http://127.0.0.1:' + server.address().port
    console.log('天鹅 UI ' + origin + '/')
  })
  const stop = () => server.close()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
