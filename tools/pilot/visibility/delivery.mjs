import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { runCli } from '../../../integrations/swan-ai-cli/src/cli.mjs'

// A failure must identify the check without echoing a response, CLI output or URL.
export function check(ok, code) {
  if (!ok) throw Object.assign(new Error('Public catalogue comparison failed'), { code: 'VISIBILITY_' + code })
}

const digest = value => createHash('sha256').update(value).digest('hex')
const missing = { error: 'Resource or file not found' }
const locale = 'zh'

export function compareFile(actual, expected, channel) {
  check((typeof actual === 'string' || Buffer.isBuffer(actual)) &&
    Buffer.byteLength(actual) === Buffer.byteLength(expected) && digest(actual) === digest(expected), channel)
}

function parse(text) {
  try { return JSON.parse(text) } catch { check(false, 'JSON') }
}

// The CLI runs its normal argument parsing, metadata cache, downloads and writes.
// Its injected transport only uses the same anonymous fixture as HTTP and MCP.
export function delivery(request, home) {
  const origin = 'https://visibility.example.invalid'
  async function fetchImpl(url, options) {
    const target = new URL(url)
    check(target.origin === origin && options.method === 'GET' && options.redirect === 'error' &&
      /^\/api\/ai\/(search|item|file)$/.test(target.pathname), 'CLI_ROUTE')
    const headers = { Accept: options.headers.Accept }
    if (options.headers['If-Match']) headers['If-Match'] = options.headers['If-Match']
    return request(target.pathname + target.search, undefined, headers)
  }
  async function cli(args, refusal, transport = fetchImpl) {
    let output = '', error = ''
    const { exitCode } = await runCli([...args, '--json'], {
      io: { stdout: { write(text) { output += text } }, stderr: { write(text) { error += text } } },
      env: { SWAN_UI_HOME: home, SWAN_UI_API: origin }, deps: { fetchImpl: transport },
    })
    if (refusal) {
      const message = refusal === 'NOT_FOUND' ? missing.error : 'Source changed during export. Refresh the item and retry.'
      check(exitCode === 3 && !output && same(parse(error), { ok: false, error: { code: refusal, message } }),
        'CLI_REFUSAL')
      return
    }
    check(exitCode === 0 && !error, 'CLI_EXIT')
    const data = parse(output)
    check(data.ok === true && data.offline === false, 'CLI_LIVE')
    return data
  }

  async function read(path, args, allowed = true) {
    const response = await request('/api/ai/' + path + '?' + new URLSearchParams(args))
    check(response.status === (allowed ? 200 : 404), 'HTTP_' + path.toUpperCase())
    const headers = response.headers
    if (allowed && path === 'file') {
      check(headers.get('cache-control') === 'private, no-store' &&
        headers.get('content-type') === 'text/plain; charset=utf-8' &&
        headers.get('content-disposition')?.startsWith('attachment; filename="') &&
        headers.get('x-content-type-options') === 'nosniff', 'ATTACHMENT')
      const bytes = Buffer.from(await response.arrayBuffer())
      check(headers.get('content-length') === String(bytes.length), 'ATTACHMENT_SIZE')
      return bytes
    }
    check(headers.get('cache-control') === 'no-store' && !headers.has('content-disposition') &&
      headers.get('content-type')?.startsWith('application/json'), 'HTTP_HEADERS')
    const data = parse(await response.text())
    if (!allowed) check(same(data, missing), 'HTTP_REFUSAL')
    if (path !== 'file') {
      const name = path === 'item' ? 'swan_get' : 'swan_search'
      const reply = await request('/mcp', {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
      })
      check(reply.status === 200 && reply.headers.get('cache-control') === 'no-store', 'MCP_STATUS')
      const rpc = parse(await reply.text())
      const text = rpc.result?.content?.[0]?.text
      check(same(rpc, { jsonrpc: '2.0', id: 1, result: {
        isError: !allowed, content: [{ type: 'text', text: allowed ? text : missing.error }],
        ...(allowed && { structuredContent: data }),
      } }) && (!allowed || same(parse(text), data)), 'MCP_RESULT')
    }
    return data
  }

  // Pause the real CLI after it has obtained the old file list. Every parallel
  // file request waits for the same committed change before reaching the site.
  async function interrupt(id, change, fileStatus) {
    const target = await mkdtemp(join(home, 'interrupted-'))
    let transition
    const downloads = []
    async function transport(url, options) {
      if (new URL(url).pathname !== '/api/ai/file') return fetchImpl(url, options)
      check(/^"[a-f0-9]{64}"$/.test(options.headers['If-Match']), 'CLI_CONDITION')
      transition ??= change()
      await transition
      const result = fetchImpl(url, options)
      downloads.push(result)
      return result
    }
    try {
      const error = fileStatus === 404 ? 'NOT_FOUND' : 'SOURCE_CHANGED'
      await cli(['apply', id, '--to', target, '--write'], error, transport)
      const responses = await Promise.all(downloads)
      check(responses.length === 2 && responses.every(res => res.status === fileStatus) &&
        !(await readdir(target)).length, 'CLI_INTERRUPTED')
    } finally {
      await Promise.allSettled(downloads)
    }
  }

  async function verify({ id, source, query, title, files }, allowed, retired = []) {
    const args = { q: query, source, limit: 1, offset: 0, locale }
    const hits = await read('search', args)
    check(hits.total === Number(allowed) && hits.items.length === hits.total &&
      hits.items.every(row => row.id === id && row.title === title && row.source === source &&
        same(Object.keys(row).sort(), ['description', 'id', 'path', 'preview', 'source', 'title'])), 'SEARCH')
    const search = await cli(['search', query, '--source', source, '--limit', '1'])
    check(same(search, { ok: true, offline: false, ...hits }), 'CLI_SEARCH')
    const refusal = allowed ? undefined : 'NOT_FOUND'
    const info = await cli(['info', id], refusal)
    const paths = files.map(file => file.path)
    if (allowed) check(info.item.id === id && info.item.title === title && info.item.source === source &&
      same(info.item.files, paths) && !Object.hasOwn(info.item, 'content'), 'CLI_INFO')
    const target = await mkdtemp(join(home, 'export-'))
    const applied = await cli(['apply', id, '--to', target, '--write'], refusal)
    if (allowed) check(applied.written === true && same(applied.plan.files.filter(row => !row.attribution)
      .map(row => row.path), paths), 'CLI_APPLY')
    else check(!(await readdir(target)).length, 'CLI_EMPTY')

    // A continuation must recheck the current grant and the exact file name.
    for (const file of allowed ? retired : [...paths, ...retired]) {
      await read('item', { id, file, locale, offset: 1 }, false)
      await read('file', { id, file, locale }, false)
    }
    if (!allowed) return
    for (const { path: file, content } of files) {
      const key = { id, file, locale }
      let assembled = ''
      do {
        const part = await read('item', { ...key, offset: assembled.length, limit: assembled ? 40000 : 7 })
        check(part.id === id && part.source === source && part.title === title && part.file === file &&
          same(part.files, paths) && part.total === content.length && part.offset === assembled.length &&
          typeof part.content === 'string' && part.content.length > 0, 'ITEM_PART')
        assembled += part.content
      } while (assembled.length < content.length)
      compareFile(assembled, content, 'ITEM')
      compareFile(await read('file', key), content, 'DOWNLOAD')
      compareFile(await readFile(join(target, file)), content, 'CLI_FILE')
    }
  }
  return { verify, interrupt }
}
