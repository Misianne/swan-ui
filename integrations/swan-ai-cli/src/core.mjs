import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { LOCALES, SOURCES, TARGETS, language } from './i18n.mjs'

export const CLI_VERSION = '0.1.0'
const manifestType = 'application/json; profile="urn:swan-ui:source-manifest:1"'
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export class CliError extends Error {
  constructor(code, message, exitCode = 2, details) {
    super(message)
    this.name = 'CliError'
    this.code = code
    this.exitCode = exitCode
    this.details = details
  }
}

export function cleanText(value, max = 500) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function normalizeApiUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new CliError('API_NOT_CONFIGURED', 'No API URL is configured.', 2)
  }
  const input = raw.trim()
  if (/[\u0000-\u0020\u007f]/.test(input) || input.includes('\\')) {
    throw new CliError('INVALID_API_URL', 'API URL contains whitespace, backslashes or control characters.', 2)
  }
  const afterScheme = input.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  if (afterScheme.includes('?') || afterScheme.includes('#')) {
    throw new CliError('INVALID_API_URL', 'API URL must not include a query string or fragment.', 2)
  }
  const slash = afterScheme.indexOf('/')
  const rawPath = slash === -1 ? '' : afterScheme.slice(slash)
  if (/%2e|%2f|%5c/i.test(rawPath) || rawPath.includes('\\') || rawPath.includes('//')
    || /(?:^|\/)\.\.?(?:\/|$)/.test(rawPath)) {
    throw new CliError('INVALID_API_URL', 'API URL path must be clean and must not contain traversal.', 2)
  }
  let url
  try {
    url = new URL(input)
  } catch {
    throw new CliError('INVALID_API_URL', 'API URL is not a valid absolute URL.', 2)
  }
  if (url.username || url.password) {
    throw new CliError('INVALID_API_URL', 'API URL must not include credentials.', 2)
  }
  if (url.search || url.hash) {
    throw new CliError('INVALID_API_URL', 'API URL must not include a query string or fragment.', 2)
  }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname.toLowerCase())
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new CliError('INVALID_API_URL', 'Remote APIs require HTTPS. Plain HTTP is allowed only for loopback hosts.', 2)
  }
  if (/%2e|%2f|%5c/i.test(url.pathname) || url.pathname.includes('\\') || url.pathname.includes('//')) {
    throw new CliError('INVALID_API_URL', 'API URL path must be clean and must not contain encoded traversal.', 2)
  }
  let path = url.pathname.replace(/\/+$/, '')
  if (!path) path = ''
  return {
    base: url.origin + path,
    origin: url.origin,
    path,
    local,
    secure: url.protocol === 'https:',
  }
}

export async function readConfigFile(path) {
  try {
    const raw = await readFile(path, 'utf8')
    if (Buffer.byteLength(raw) > 64 * 1024) {
      throw new CliError('CONFIG_INVALID', 'Config file is larger than 64 KB.', 2)
    }
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      throw new CliError('CONFIG_INVALID', 'Config file is not valid JSON.', 2)
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new CliError('CONFIG_INVALID', 'Config file must contain a JSON object.', 2)
    }
    return { exists: true, data }
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, data: {} }
    if (error instanceof CliError) throw error
    throw new CliError('CONFIG_UNREADABLE', 'Config file could not be read.', 2)
  }
}

function flagOffline(value) {
  return typeof value === 'string' && ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())
}

export async function resolveSettings(flags = {}, env = process.env) {
  const homeDir = resolve(flags.home || env.SWAN_UI_HOME || join(homedir(), '.swan-ui'))
  const configPath = resolve(env.SWAN_UI_CONFIG || join(homeDir, 'config.json'))
  const loaded = await readConfigFile(configPath)
  const config = loaded.data
  const target = flags.target ?? env.SWAN_UI_TARGET ?? config.target ?? 'codex'
  if (!TARGETS.includes(target)) {
    throw new CliError('INVALID_TARGET', `Unsupported target. Use one of: ${TARGETS.join(', ')}.`, 2)
  }
  const rawLocale = flags.locale ?? env.SWAN_UI_LOCALE ?? config.locale ?? 'zh'
  if (!LOCALES.includes(rawLocale)) {
    throw new CliError('INVALID_LOCALE', `Unsupported locale. Use one of: ${LOCALES.join(', ')}.`, 2)
  }
  const rawTimeout = flags.timeout ?? env.SWAN_UI_TIMEOUT ?? config.timeout ?? 8000
  const timeout = Number(rawTimeout)
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 30000) {
    throw new CliError('INVALID_TIMEOUT', 'Timeout must be an integer between 1000 and 30000 ms.', 2)
  }
  const offline = flags.offline === true || flagOffline(env.SWAN_UI_OFFLINE)
  const rawApi = flags.api ?? env.SWAN_UI_API ?? config.apiUrl
  const api = rawApi === undefined || rawApi === '' ? null : normalizeApiUrl(rawApi)
  return {
    homeDir,
    configPath,
    configExists: loaded.exists,
    target,
    locale: language(rawLocale),
    timeout,
    offline,
    api,
    cacheDir: join(homeDir, 'cache'),
  }
}

export function cacheKey(parts) {
  const stable = JSON.stringify(parts)
  return createHash('sha256').update(stable).digest('hex')
}

async function atomicWrite(path, value, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  let renamed = false
  try {
    await writeFile(temp, value, { encoding: 'utf8', flag: 'wx', mode })
    try {
      await rename(temp, path)
      renamed = true
    } catch (error) {
      if (!['EEXIST', 'EPERM'].includes(error.code)) throw error
      await rm(path, { force: true })
      await rename(temp, path)
      renamed = true
    }
  } finally {
    if (!renamed) await rm(temp, { force: true }).catch(() => {})
  }
}

export async function writeCache(cacheDir, kind, key, payload) {
  if (!['search', 'item'].includes(kind)) throw new Error('Unsupported cache kind')
  const path = join(cacheDir, `${kind}-${key}.json`)
  const body = JSON.stringify({
    schema: 1,
    kind,
    key,
    savedAt: new Date().toISOString(),
    data: payload,
  })
  if (Buffer.byteLength(body) > 2 * 1024 * 1024) return false
  await atomicWrite(path, body)
  await pruneCache(cacheDir).catch(() => {})
  return true
}

export async function readCache(cacheDir, kind, key) {
  const path = join(cacheDir, `${kind}-${key}.json`)
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new CliError('CACHE_UNREADABLE', 'Local cache could not be read.', 4)
  }
  if (Buffer.byteLength(raw) > 2 * 1024 * 1024) {
    throw new CliError('CACHE_CORRUPT', 'Cached entry exceeds the safe size limit.', 4)
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.schema !== 1 || parsed.kind !== kind || parsed.key !== key || !parsed.data) {
      throw new Error('schema')
    }
    return { savedAt: parsed.savedAt, data: parsed.data }
  } catch {
    throw new CliError('CACHE_CORRUPT', 'Cached entry is corrupt. Run the online command again to refresh it.', 4)
  }
}

async function pruneCache(cacheDir) {
  const names = (await readdir(cacheDir)).filter(name => /^(?:search|item)-[a-f0-9]{64}\.json$/.test(name))
  if (names.length <= 240) return
  const entries = await Promise.all(names.map(async name => {
    try {
      return { name, mtime: (await stat(join(cacheDir, name))).mtimeMs }
    } catch {
      return null
    }
  }))
  const sorted = entries.filter(Boolean).sort((a, b) => a.mtime - b.mtime)
  for (const entry of sorted.slice(0, sorted.length - 200)) {
    await rm(join(cacheDir, entry.name), { force: true })
  }
}

export async function cacheInventory(cacheDir) {
  try {
    const names = await readdir(cacheDir)
    return {
      directory: cacheDir,
      searches: names.filter(name => /^search-[a-f0-9]{64}\.json$/.test(name)).length,
      items: names.filter(name => /^item-[a-f0-9]{64}\.json$/.test(name)).length,
    }
  } catch {
    return { directory: cacheDir, searches: 0, items: 0 }
  }
}

export async function cachedItems(cacheDir) {
  let names = []
  try {
    names = (await readdir(cacheDir)).filter(name => /^item-[a-f0-9]{64}\.json$/.test(name))
  } catch {
    return []
  }
  const rows = []
  for (const name of names) {
    try {
      const key = name.slice(5, -5)
      const cached = await readCache(cacheDir, 'item', key)
      if (cached?.data?.id) rows.push(cached.data)
    } catch {
      // A corrupt entry is ignored during offline discovery. Reading an exact
      // requested item still reports CACHE_CORRUPT.
    }
  }
  return rows
}

function validateSearchArgs(args) {
  const q = String(args.q ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (q.length > 160) throw new CliError('INVALID_QUERY', 'Search query must be at most 160 characters.', 2)
  const source = args.source ?? 'all'
  if (!SOURCES.includes(source)) {
    throw new CliError('INVALID_SOURCE', `Unsupported source. Use one of: ${SOURCES.join(', ')}.`, 2)
  }
  const locale = language(args.locale)
  const limit = args.limit ?? 10
  const offset = args.offset ?? 0
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
    throw new CliError('INVALID_LIMIT', 'Search limit must be an integer from 1 to 30.', 2)
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000) {
    throw new CliError('INVALID_OFFSET', 'Search offset must be an integer from 0 to 1000000.', 2)
  }
  return { q, source, locale, limit, offset }
}

function validateResourceId(id) {
  const value = String(id ?? '')
  if (!value || value.length > 150 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CliError('INVALID_ID', 'Resource id must be 1–150 printable characters.', 2)
  }
  return value
}

function validateSearchPayload(data) {
  if (!data || typeof data !== 'object' || !Number.isInteger(data.total) || !Array.isArray(data.items)) {
    throw new CliError('INVALID_RESPONSE', 'API returned an invalid search response.', 4)
  }
  return {
    total: data.total,
    items: data.items.slice(0, 30).map(item => ({
      id: cleanText(item?.id, 150),
      source: cleanText(item?.source, 40),
      title: cleanText(item?.title, 300),
      description: cleanText(item?.description, 800),
      path: cleanText(item?.path, 500),
      ...(item?.preview ? { preview: cleanText(item.preview, 800) } : {}),
    })).filter(item => item.id && item.title),
  }
}

const ITEM_FIELDS = {
  id: 150, title: 400, source: 40, description: 4000, path: 1000, file: 1024, preview: 1000,
  author: 400, license: 120, project: 240, originalAuthor: 400, changes: 2000,
  registryPath: 1024, entryFile: 1024, exportName: 240, url: 2000, reference: 1000,
  category: 240, platform: 240, type: 120,
}

function cleanMaybe(value, max) {
  return typeof value === 'string' ? cleanText(value, max) : undefined
}

function cleanDependencies(value) {
  if (Array.isArray(value)) {
    return value.slice(0, 80).map(entry => {
      if (typeof entry === 'string') return cleanText(entry, 200)
      if (entry && typeof entry === 'object') {
        const out = {}
        for (const key of ['name', 'package', 'version', 'spec', 'range', 'optional']) {
          if (typeof entry[key] === 'string') out[key] = cleanText(entry[key], 200)
          else if (typeof entry[key] === 'boolean') out[key] = entry[key]
        }
        return out
      }
      return undefined
    }).filter(Boolean)
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).slice(0, 80).map(([key, spec]) => ({
      name: cleanText(key, 160),
      version: cleanText(String(spec), 240),
    }))
  }
  return []
}

function validateItemPayload(data) {
  if (!data || typeof data !== 'object' || !cleanText(data.id, 150) || !cleanText(data.title, 400)
    || !Array.isArray(data.files)) {
    throw new CliError('INVALID_RESPONSE', 'API returned an invalid resource response.', 4)
  }
  if (data.files.length > 1000) {
    throw new CliError('INVALID_RESPONSE', 'API resource lists more than 1000 files.', 4)
  }
  const result = {}
  for (const [key, max] of Object.entries(ITEM_FIELDS)) {
    const value = cleanMaybe(data[key], max)
    if (value !== undefined) result[key] = value
  }
  // Preserve exact file keys so /api/ai/file receives the byte-for-byte path
  // that the catalogue returned. Path normalization only happens in apply,
  // where unsafe names are rejected before any write.
  const unsafeName = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/
  if (data.files.some(value => typeof value !== 'string' || !value || value.length > 1024 || unsafeName.test(value))) {
    throw new CliError('INVALID_RESPONSE', 'API returned an unsafe file key.', 4)
  }
  result.files = [...new Set(data.files)]
  if (!result.files.length) throw new CliError('INVALID_RESPONSE', 'API returned a resource without files.', 4)
  // Older servers supply neither field. Never downgrade a partial manifest.
  if (data.fileSha256 !== undefined || data.manifestSha256 !== undefined) {
    if (!validDigest(data.manifestSha256) || !Array.isArray(data.fileSha256) ||
        result.files.length !== data.files.length || data.fileSha256.length !== result.files.length ||
        !data.fileSha256.every(validDigest)) {
      throw new CliError('INVALID_RESPONSE', 'API returned an invalid source manifest.', 4)
    }
    result.fileSha256 = data.fileSha256
    result.manifestSha256 = data.manifestSha256
  }
  if (typeof data.sourceAvailable === 'boolean') result.sourceAvailable = data.sourceAvailable
  if (typeof data.untrustedContent === 'boolean') result.untrustedContent = data.untrustedContent
  if (typeof data.total === 'number' && Number.isInteger(data.total) && data.total >= 0) result.total = data.total
  if (data.dependencies !== undefined) result.dependencies = cleanDependencies(data.dependencies)
  if (Array.isArray(data.related)) result.related = data.related.slice(0, 30).map(v => cleanText(v, 240)).filter(Boolean)
  return result
}

async function readLimited(response, maxBytes, label) {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new CliError('RESPONSE_TOO_LARGE', `${label} exceeded the ${maxBytes} byte limit.`, 4)
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new CliError('RESPONSE_TOO_LARGE', `${label} exceeded the ${maxBytes} byte limit.`, 4)
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks, total)
}

function apiErrorMessage(data, status) {
  if (data && typeof data === 'object' && typeof data.error === 'string') {
    return cleanText(data.error, 220) || `API request failed with status ${status}.`
  }
  return `API request failed with status ${status}.`
}

export class ApiClient {
  constructor(settings, { fetchImpl = fetch } = {}) {
    if (!settings.api) throw new CliError('API_NOT_CONFIGURED', 'No API URL is configured. Use --api or SWAN_UI_API.', 2)
    this.settings = settings
    this.fetchImpl = fetchImpl
  }

  endpoint(path, params) {
    const search = params ? `?${new URLSearchParams(params)}` : ''
    return `${this.settings.api.base}${path}${search}`
  }

  async request(path, params, { type, maxBytes, accept = type, match }) {
    if (this.settings.offline) throw new CliError('OFFLINE', 'Network access is disabled by --offline.', 4)
    const url = this.endpoint(path, params)
    let response
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(this.settings.timeout),
        headers: { Accept: accept, 'User-Agent': `swan-ai-cli/${CLI_VERSION}`,
          ...(match && { 'If-Match': '"' + match + '"' }) },
      })
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new CliError('API_TIMEOUT', `API request timed out after ${this.settings.timeout} ms.`, 4)
      }
      throw new CliError('API_UNREACHABLE', 'API is unavailable. Check the configured URL and network.', 4)
    }
    const contentType = response.headers.get('content-type') || ''
    // File downloads return JSON errors even though successful responses are text.
    if (response.ok && contentType.split(';', 1)[0].trim().toLowerCase() !== type) {
      throw new CliError('INVALID_RESPONSE', 'API returned an unexpected content type.', 4)
    }
    let bytes
    try {
      bytes = await readLimited(response, maxBytes, 'API response')
    } catch (error) {
      if (error instanceof CliError) throw error
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new CliError('API_TIMEOUT', `API response timed out after ${this.settings.timeout} ms.`, 4)
      }
      throw new CliError('API_UNREACHABLE', 'API connection was interrupted before the response completed.', 4)
    }
    if (!response.ok) {
      if (response.status === 412 && match) {
        throw new CliError('SOURCE_CHANGED', 'Source changed during export. Refresh the item and retry.', 3)
      }
      let data
      try { data = JSON.parse(bytes.toString('utf8')) } catch {}
      const code = response.status === 404 ? 'NOT_FOUND'
        : response.status === 403 ? 'FORBIDDEN'
          : response.status === 503 ? 'API_UNAVAILABLE' : `HTTP_${response.status}`
      throw new CliError(code, apiErrorMessage(data, response.status), 3)
    }
    return { bytes, response }
  }

  async overview() {
    const { bytes } = await this.request('/api/ai/overview', undefined, { type: 'application/json', maxBytes: 256 * 1024 })
    let data
    try { data = JSON.parse(bytes.toString('utf8')) } catch {
      throw new CliError('INVALID_RESPONSE', 'API returned malformed JSON.', 4)
    }
    if (!data || !Number.isInteger(data.total) || !data.counts || typeof data.counts !== 'object') {
      throw new CliError('INVALID_RESPONSE', 'API returned an invalid overview.', 4)
    }
    return {
      total: data.total,
      counts: Object.fromEntries(Object.entries(data.counts).filter(([, v]) => Number.isInteger(v))),
      ...(data.mcp ? { mcp: cleanText(data.mcp, 1000) } : {}),
      ...(data.publicMcp ? { publicMcp: cleanText(data.publicMcp, 1000) } : {}),
      ...(data.index ? { index: cleanText(data.index, 1000) } : {}),
    }
  }

  async search(args) {
    const input = validateSearchArgs(args)
    const { bytes } = await this.request('/api/ai/search', {
      q: input.q, source: input.source, locale: input.locale, limit: String(input.limit), offset: String(input.offset),
    }, { type: 'application/json', maxBytes: 2 * 1024 * 1024 })
    let data
    try { data = JSON.parse(bytes.toString('utf8')) } catch {
      throw new CliError('INVALID_RESPONSE', 'API returned malformed JSON.', 4)
    }
    return { args: input, data: validateSearchPayload(data) }
  }

  async item(id, locale, { manifest = false } = {}) {
    const resourceId = validateResourceId(id)
    const lang = language(locale)
    const { bytes } = await this.request('/api/ai/item', {
      id: resourceId, locale: lang, limit: '1',
    }, { type: 'application/json', maxBytes: 2 * 1024 * 1024, accept: manifest ? manifestType : undefined })
    let data
    try { data = JSON.parse(bytes.toString('utf8')) } catch {
      throw new CliError('INVALID_RESPONSE', 'API returned malformed JSON.', 4)
    }
    const item = validateItemPayload(data)
    if (item.id !== resourceId) {
      throw new CliError('INVALID_RESPONSE', 'API returned a different resource id.', 4)
    }
    return item
  }

  async file(id, locale, file, expectedSha256) {
    const resourceId = validateResourceId(id)
    if (typeof file !== 'string' || !file || file.length > 1024 || /[\u0000-\u001f\u007f]/.test(file)) {
      throw new CliError('INVALID_FILE_PATH', 'API returned an unsafe file path.', 4)
    }
    const { bytes, response } = await this.request('/api/ai/file', {
      id: resourceId, locale: language(locale), file,
    }, { type: 'text/plain', maxBytes: 512 * 1024, match: expectedSha256 })
    if (expectedSha256 && createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
      throw new CliError('SOURCE_CHANGED', 'Source changed during export. Refresh the item and retry.', 3)
    }
    const disposition = response.headers.get('content-disposition') || ''
    if (!/^attachment\b/i.test(disposition)) {
      throw new CliError('INVALID_RESPONSE', 'API file response is not an attachment.', 4)
    }
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new CliError('INVALID_RESPONSE', 'Source file is not valid UTF-8 text.', 4)
    }
  }
}

export function itemCacheKey(id, locale) {
  return cacheKey({ kind: 'item', id: validateResourceId(id), locale: language(locale) })
}

export function searchCacheKey(args, locale) {
  const input = validateSearchArgs({ ...args, locale })
  return cacheKey({ kind: 'search', ...input })
}

export async function onlineSearch(client, settings, args, locale) {
  const input = validateSearchArgs({ ...args, locale })
  const { data } = await client.search({ ...input, locale })
  const key = searchCacheKey(input, locale)
  try {
    await writeCache(settings.cacheDir, 'search', key, data)
  } catch {
    // Cache is an optimization. A read-only home directory must not break a
    // successful authorized search.
  }
  return data
}

export async function offlineSearch(settings, args, locale) {
  const input = validateSearchArgs({ ...args, locale })
  const key = searchCacheKey(input, locale)
  const cached = await readCache(settings.cacheDir, 'search', key)
  if (cached?.data && Number.isInteger(cached.data.total) && Array.isArray(cached.data.items)) {
    return { ...validateSearchPayload(cached.data), cachedAt: cached.savedAt }
  }
  const terms = input.q.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = (await cachedItems(settings.cacheDir))
    .filter(item => input.source === 'all' || item.source === input.source)
    .filter(item => terms.every(term => [item.id, item.title, item.description, item.author].join(' ').toLowerCase().includes(term)))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map(item => ({
      id: item.id, source: item.source, title: item.title,
      description: item.description || '', path: item.path || '',
    }))
  return {
    total: rows.length,
    items: rows.slice(input.offset, input.offset + input.limit),
    cachedAt: null,
    partial: true,
  }
}

export async function onlineItem(client, settings, id, locale, options) {
  const item = await client.item(id, locale, options)
  const key = itemCacheKey(id, locale)
  try {
    await writeCache(settings.cacheDir, 'item', key, item)
  } catch {
    // See onlineSearch.
  }
  return item
}

export async function offlineItem(settings, id, locale) {
  const key = itemCacheKey(id, locale)
  const cached = await readCache(settings.cacheDir, 'item', key)
  if (cached?.data) {
    const item = validateItemPayload(cached.data)
    return { ...item, cachedAt: cached.savedAt }
  }
  // Metadata may have been cached in another locale. Keep that cached wording
  // as-is; offline mode never pretends a fresh translation was fetched.
  const fallback = (await cachedItems(settings.cacheDir)).find(item => item.id === id)
  return fallback ? { ...fallback, cachedAt: fallback.cachedAt || 'cached' } : null
}

export function searchPayloadFromCacheRows(rows, args) {
  const input = validateSearchArgs(args)
  return { total: rows.length, items: rows.slice(input.offset, input.offset + input.limit) }
}
