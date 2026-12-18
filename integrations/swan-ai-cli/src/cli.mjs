import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { ApiClient, CLI_VERSION, CliError, cacheInventory, cleanText, offlineItem, offlineSearch, onlineItem, onlineSearch, readConfigFile, resolveSettings } from './core.mjs'
import { applyResource } from './apply.mjs'
import { copyToClipboard } from './clipboard.mjs'
import { LOCALES, SOURCES, uiWords, helpText } from './i18n.mjs'
import { generatePrompt } from './prompt.mjs'

const BOOLEAN = new Set(['offline', 'json', 'write', 'force', 'copy', 'stdout', 'help'])
const STRING = new Set(['api', 'home', 'locale', 'lang', 'target', 'source', 'q', 'limit', 'offset', 'timeout', 'to'])
const ALIASES = { '-h': '--help', '-V': '--version' }

function parseCommandLine(tokens, allowed) {
  const values = {}
  const positionals = []
  let stop = false
  for (let index = 0; index < tokens.length; index++) {
    let token = tokens[index]
    if (stop) {
      positionals.push(token)
      continue
    }
    if (token === '--') {
      stop = true
      continue
    }
    token = ALIASES[token] || token
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token)
      continue
    }
    if (!token.startsWith('--')) throw new CliError('UNKNOWN_OPTION', `Unknown option: ${token}`, 2)
    const equals = token.indexOf('=')
    const rawName = token.slice(2, equals === -1 ? undefined : equals)
    const inline = equals === -1 ? undefined : token.slice(equals + 1)
    let name = rawName
    if (name === 'lang') name = 'locale'
    if (!allowed.has(name) && !(name === 'help' && allowed.has('json'))) {
      throw new CliError('UNKNOWN_OPTION', `Unknown option: --${rawName}`, 2)
    }
    if (Object.hasOwn(values, name)) throw new CliError('DUPLICATE_OPTION', `Option repeated: --${rawName}`, 2)
    if (BOOLEAN.has(name)) {
      if (inline !== undefined) throw new CliError('INVALID_OPTION', `Option --${rawName} does not take a value.`, 2)
      values[name] = true
      continue
    }
    if (!STRING.has(name)) throw new CliError('UNKNOWN_OPTION', `Unknown option: --${rawName}`, 2)
    if (inline !== undefined) {
      values[name] = inline
    } else {
      if (index + 1 >= tokens.length) throw new CliError('MISSING_VALUE', `Option --${rawName} requires a value.`, 2)
      if (tokens[index + 1].startsWith('--')) {
        throw new CliError('MISSING_VALUE', `Option --${rawName} requires a value.`, 2)
      }
      values[name] = tokens[++index]
    }
  }
  return { values, positionals }
}

function ensurePositionals(positionals, min, max, usage) {
  if (positionals.length < min || positionals.length > max) {
    throw new CliError('USAGE', `Incorrect arguments. ${usage}`, 2)
  }
}

function integerOption(raw, name, fallback) {
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) throw new CliError('INVALID_OPTION', `--${name} must be a non-negative integer.`, 2)
  return Number(raw)
}

function emit(io, text, stream = 'stdout') {
  const target = stream === 'stderr' ? io.stderr : io.stdout
  target.write(String(text).endsWith('\n') ? String(text) : String(text) + '\n')
}

function emitJson(io, data, stream = 'stdout') {
  emit(io, JSON.stringify(data, null, 2), stream)
}

function humanSearch(data, t) {
  const lines = [`${data.total} ${t.results}`]
  if (data.partial) lines.push(`(${t.offline}, cached metadata subset)`)
  if (data.cachedAt) lines.push(`${t.offline} · ${data.cachedAt}`)
  for (const item of data.items) {
    lines.push('', `[${item.source}] ${item.title || item.id}`)
    lines.push(`  ${item.id}${item.description ? ` — ${item.description.slice(0, 180)}` : ''}`)
    if (item.path) lines.push(`  ${item.path}`)
  }
  if (!data.items.length) lines.push(t.noResults)
  return lines.join('\n')
}

function humanInfo(item, t) {
  const lines = [
    item.title || item.id,
    `id: ${item.id}`,
    `source: ${item.source || 'unknown'}`,
    `author: ${item.author || 'unknown'}`,
  ]
  if (item.originalAuthor) lines.push(`originalAuthor: ${item.originalAuthor}`)
  if (item.project) lines.push(`project: ${item.project}`)
  lines.push(`license: ${item.license || 'not specified'}`)
  if (item.changes) lines.push(`changes: ${item.changes}`)
  if (item.sourceAvailable === false) lines.push(t.missingSource)
  if (item.description) lines.push('', item.description)
  lines.push('', 'files:')
  for (const file of item.files) lines.push(`  ${file}`)
  if (item.entryFile) lines.push(`entry: ${item.entryFile}`)
  if (item.url) lines.push(`sourceUrl: ${cleanText(item.url, 1000)}`)
  if (item.cachedAt) lines.push(`cachedAt: ${item.cachedAt}`)
  return lines.join('\n')
}

function humanApplyPlan(plan, t) {
  const lines = [
    `${plan.mode === 'write' ? 'APPLY' : 'DRY RUN'} · ${plan.title} (${plan.id})`,
    `target: ${plan.target}`,
    `author: ${plan.author} · license: ${plan.license}`,
    '',
  ]
  for (const file of plan.files) {
    lines.push(`${file.action.padEnd(7)} ${String(file.bytes).padStart(7)} B  ${file.path}${file.attribution ? '  [attribution]' : ''}`)
  }
  lines.push('', `files: ${plan.totals.files} · source: ${plan.totals.sourceBytes} B · total: ${plan.totals.bytes} B`)
  if (plan.upstream) {
    lines.push(`upstream: ${plan.upstream.project} · ${plan.upstream.author} · ${plan.upstream.license}`)
  }
  lines.push(plan.note, t.confirmHint)
  return lines.join('\n')
}

function resolvedLocale(raw) {
  return LOCALES.includes(raw) ? raw : 'zh'
}

async function loadItem(settings, client, id, options) {
  if (settings.offline) {
    const item = await offlineItem(settings, id, settings.locale)
    if (!item) {
      throw new CliError('NOT_CACHED', 'This resource is not in the offline cache. Fetch it once online first.', 4)
    }
    return item
  }
  return onlineItem(client, settings, id, settings.locale, options)
}

async function doctorCommand(parsed, env, io, deps) {
  const locale = resolvedLocale(parsed.values.locale || env.SWAN_UI_LOCALE || 'zh')
  const t = uiWords(locale)
  const json = !!parsed.values.json
  const report = {
    ok: false,
    cli: { name: '@swan-ui/ai-cli', version: CLI_VERSION, node: process.version, platform: process.platform },
    config: { exists: false },
    api: { configured: false, status: 'not_configured', message: t.notConfigured },
    offline: false,
    cache: {},
  }
  let settings
  try {
    settings = await resolveSettings(parsed.values, env)
    report.config = { exists: settings.configExists, path: settings.configPath }
    report.offline = settings.offline
    report.preferences = { locale: settings.locale, target: settings.target, timeout: settings.timeout }
    report.cache = await cacheInventory(settings.cacheDir)
    if (settings.api) {
      report.api = {
        configured: true,
        url: settings.api.base,
        local: settings.api.local,
        secure: settings.api.secure,
        status: settings.offline ? 'not_checked' : 'checking',
        message: settings.offline ? t.offline : '',
      }
    }
  } catch (error) {
    const home = resolve(parsed.values.home || env.SWAN_UI_HOME || join(homedir(), '.swan-ui'))
    const configPath = resolve(env.SWAN_UI_CONFIG || join(home, 'config.json'))
    let configHasApi = false
    try {
      const loaded = await readConfigFile(configPath)
      report.config = { exists: loaded.exists, path: configPath }
      configHasApi = typeof loaded.data.apiUrl === 'string' && !!loaded.data.apiUrl.trim()
    } catch (configError) {
      report.config = {
        exists: configError.code === 'CONFIG_INVALID' || configError.code === 'CONFIG_UNREADABLE',
        path: configPath,
        error: configError.message,
      }
    }
    report.api = {
      configured: parsed.values.api !== undefined || !!env.SWAN_UI_API || configHasApi,
      status: 'configuration_error',
      message: error.message,
    }
    report.error = { code: error.code || 'CONFIG_ERROR', message: error.message }
  }
  if (settings && !settings.offline && settings.api) {
    const client = new ApiClient(settings, { fetchImpl: deps.fetchImpl })
    try {
      const overview = await client.overview()
      report.api.status = 'reachable'
      report.api.message = t.apiOk
      report.api.overview = overview
      report.ok = true
    } catch (error) {
      report.api.status = 'unreachable'
      report.api.message = error instanceof CliError ? error.message : t.apiFail
      report.api.error = error instanceof CliError ? error.code : 'API_ERROR'
      report.ok = false
    }
  } else if (settings) {
    report.ok = true
  }
  if (json) emitJson(io, report)
  else {
    emit(io, `${t.helpTitle} ${CLI_VERSION}`)
    emit(io, `config: ${report.config.exists ? report.config.path : 'not found'}`)
    emit(io, `offline: ${report.offline ? 'yes' : 'no'}`)
    if (report.preferences) emit(io, `locale: ${report.preferences.locale} · target: ${report.preferences.target} · timeout: ${report.preferences.timeout}ms`)
    emit(io, `cache: ${report.cache.searches || 0} searches · ${report.cache.items || 0} items`)
    if (!report.api.configured) emit(io, `API: ${t.notConfigured}`)
    else emit(io, `API: ${report.api.status} · ${report.api.url}${report.api.message ? ` — ${report.api.message}` : ''}`)
    if (report.api.overview) emit(io, `catalogue: ${report.api.overview.total} entries`)
    if (report.error) emit(io, `${report.error.code}: ${report.error.message}`, 'stderr')
  }
  return { exitCode: report.ok ? 0 : (report.api.status === 'configuration_error' ? 2 : 4) }
}

export async function runCli(argv = process.argv.slice(2), {
  io = { stdout: process.stdout, stderr: process.stderr },
  env = process.env,
  deps = {},
} = {}) {
  const wantsJson = argv.includes('--json')
  let command = ''
  try {
    if (!argv.length) {
      emit(io, helpText(resolvedLocale(env.SWAN_UI_LOCALE)))
      return { exitCode: 0 }
    }
    if (argv[0] === '--version' || argv[0] === '-V') {
      emit(io, CLI_VERSION)
      return { exitCode: 0 }
    }
    if (argv[0] === '--help' || argv[0] === '-h') {
      emit(io, helpText(resolvedLocale(env.SWAN_UI_LOCALE)))
      return { exitCode: 0 }
    }
    command = argv[0]
    const rest = argv.slice(1)
    const common = ['api', 'home', 'locale', 'target', 'offline', 'json', 'timeout', 'help']
    const allowedByCommand = {
      help: new Set(['locale', 'lang', 'json', 'help']),
      version: new Set(['json', 'help']),
      doctor: new Set(common),
      search: new Set([...common, 'source', 'q', 'limit', 'offset']),
      info: new Set(common),
      prompt: new Set([...common, 'copy', 'stdout']),
      apply: new Set([...common, 'to', 'write', 'force']),
      copy: new Set([...common, 'stdout']),
    }
    if (!Object.hasOwn(allowedByCommand, command)) {
      throw new CliError('UNKNOWN_COMMAND', `Unknown command: ${command}. Run swan-ai --help.`, 2)
    }
    const parsed = parseCommandLine(rest, allowedByCommand[command])
    if (parsed.values.help) {
      const lang = resolvedLocale(parsed.values.locale || env.SWAN_UI_LOCALE)
      emit(io, helpText(lang))
      return { exitCode: 0 }
    }
    if (command === 'help') {
      ensurePositionals(parsed.positionals, 0, 1, 'swan-ai help')
      const lang = resolvedLocale(parsed.values.locale || env.SWAN_UI_LOCALE)
      if (parsed.values.json) emitJson(io, { ok: true, version: CLI_VERSION, commands: ['help', 'version', 'doctor', 'search', 'info', 'prompt', 'apply', 'copy'] })
      else emit(io, helpText(lang))
      return { exitCode: 0 }
    }
    if (command === 'version') {
      ensurePositionals(parsed.positionals, 0, 0, 'swan-ai version')
      if (parsed.values.json) emitJson(io, { ok: true, name: '@swan-ui/ai-cli', version: CLI_VERSION })
      else emit(io, CLI_VERSION)
      return { exitCode: 0 }
    }
    if (command === 'doctor') {
      ensurePositionals(parsed.positionals, 0, 0, 'swan-ai doctor')
      return await doctorCommand(parsed, env, io, deps)
    }
    const settings = await resolveSettings(parsed.values, env)
    const t = uiWords(settings.locale)
    const client = settings.offline ? { settings } : new ApiClient(settings, { fetchImpl: deps.fetchImpl })
    const json = !!parsed.values.json
    if (command === 'search') {
      ensurePositionals(parsed.positionals, 0, 64, 'swan-ai search [query]')
      const fromOptions = parsed.values.q
      if (fromOptions !== undefined && parsed.positionals.length) {
        throw new CliError('USAGE', 'Provide the search query as arguments or --q, not both.', 2)
      }
      const q = fromOptions ?? parsed.positionals.join(' ')
      if (!SOURCES.includes(parsed.values.source || 'all')) {
        throw new CliError('INVALID_SOURCE', `Use one of: ${SOURCES.join(', ')}.`, 2)
      }
      const args = {
        q,
        source: parsed.values.source || 'all',
        limit: integerOption(parsed.values.limit, 'limit', 10),
        offset: integerOption(parsed.values.offset, 'offset', 0),
      }
      const data = settings.offline
        ? await offlineSearch(settings, args, settings.locale)
        : await onlineSearch(client, settings, args, settings.locale)
      if (json) emitJson(io, { ok: true, offline: settings.offline, ...data })
      else emit(io, humanSearch(data, t))
      return { exitCode: 0 }
    }
    if (command === 'info') {
      ensurePositionals(parsed.positionals, 1, 1, 'swan-ai info <id>')
      const item = await loadItem(settings, client, parsed.positionals[0])
      if (json) emitJson(io, { ok: true, offline: settings.offline, item })
      else emit(io, humanInfo(item, t))
      return { exitCode: 0 }
    }
    if (command === 'prompt' || command === 'copy') {
      ensurePositionals(parsed.positionals, 1, 1, `swan-ai ${command} <id>`)
      const item = await loadItem(settings, client, parsed.positionals[0])
      const prompt = generatePrompt(item, {
        locale: settings.locale, target: settings.target, settings, offline: settings.offline,
      })
      const shouldCopy = command === 'copy' ? !parsed.values.stdout : !!parsed.values.copy && !parsed.values.stdout
      let copyResult = { copied: false, reason: 'not-requested' }
      if (shouldCopy) {
        const copyFn = deps.copyToClipboard || copyToClipboard
        copyResult = await copyFn(prompt)
      }
      if (json) {
        emitJson(io, {
          ok: true, id: item.id, locale: settings.locale, target: settings.target,
          offline: settings.offline, copied: copyResult.copied,
          ...(shouldCopy && !copyResult.copied ? { fallback: 'stdout', copyReason: copyResult.reason } : {}),
          prompt,
        })
        if (shouldCopy && !copyResult.copied) emit(io, t.copyFallback, 'stderr')
      } else if (shouldCopy && copyResult.copied) {
        emit(io, t.copied)
      } else {
        if (shouldCopy) emit(io, t.copyFallback, 'stderr')
        emit(io, prompt)
      }
      return { exitCode: 0 }
    }
    if (command === 'apply') {
      ensurePositionals(parsed.positionals, 1, 1, 'swan-ai apply <id> --to <dir> [--write] [--force]')
      if (!parsed.values.to) throw new CliError('MISSING_TARGET', 'apply requires --to <directory>.', 2)
      const item = await loadItem(settings, client, parsed.positionals[0], { manifest: true })
      let bufferedPlan
      const result = await applyResource({
        client, item, locale: settings.locale, targetDir: parsed.values.to,
        write: !!parsed.values.write, force: !!parsed.values.force,
        onPlan: plan => {
          if (json) bufferedPlan = plan
          else emit(io, humanApplyPlan(plan, t))
        },
      })
      if (json) {
        emitJson(io, { ok: true, offline: settings.offline, written: result.written, plan: bufferedPlan || result.plan })
      } else {
        emit(io, result.written ? `✓ ${t.applied} · ${result.plan.target}` : t.dryRun)
      }
      return { exitCode: 0 }
    }
    throw new CliError('UNKNOWN_COMMAND', `Unknown command: ${command}`, 2)
  } catch (error) {
    const known = error instanceof CliError
    const payload = {
      ok: false,
      error: {
        code: known ? error.code : 'UNEXPECTED',
        message: known ? error.message : 'Unexpected CLI failure. Re-run with DEBUG=1 for details.',
      },
    }
    if (wantsJson) emitJson(io, payload, 'stderr')
    else emit(io, `Error [${payload.error.code}]: ${payload.error.message}`, 'stderr')
    if (!known && env.DEBUG) emit(io, error?.stack || String(error), 'stderr')
    return { exitCode: known ? error.exitCode : 1 }
  }
}
