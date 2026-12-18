import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { collection, entryPath } from '../../liquid-glass/src/site/collection/catalog.ts'
import { categories } from '../../liquid-glass/src/site/collection/classify.ts'
import { createSearchDocument, createSearchQuery } from '../../liquid-glass/src/site/collection/search.ts'
import { examplePath, originals } from '../../liquid-glass/src/site/collection/showcase/manifest.ts'
import { projectHtml, projectReadme } from '../../liquid-glass/src/site/collection/showcase/source.ts'
import { GLASS_AUTHOR, GLASS_PROJECT, REPO_URL } from '../../liquid-glass/src/site/i18n.ts'
import { isProjectCode, readProject } from '../../liquid-glass/src/site/space/lab-project.ts'
import { licenses } from './studio-content.mjs'

const locales = ['zh', 'en', 'ko', 'ja', 'tr']
const missing = {
  zh:'此条目没有源文件。', en:'No source files are available for this entry.',
  ko:'이 항목에 소스 파일이 없습니다.', ja:'この項目にソースファイルはありません。',
  tr:'Bu öğe için kaynak dosyası yok.',
}
const communityFiles = {
  'orbit-study':'OrbitStudy.tsx',
  'signal-data-grid':'SignalGrid.tsx',
  'tilt-pass':'TravelPass.tsx',
  'spring-drag':'SpringDrag.tsx',
  'budget-range-slider':'BudgetRange.tsx',
  'quick-command':'QuickSwitch.tsx',
  'glass-sign-in': 'LiquidGlassSignIn.tsx',
  'tier-pricing': 'GlassArcPricing.tsx',
  'quickstart-checklist': 'QuickstartChecklist.tsx',
}
const language = value => locales.includes(value) ? value : 'zh'
const prefix = locale => locale === 'zh' ? '' : '/' + locale
const number = (n, fallback, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= 0 ? Math.min(n, max) : fallback
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s_./-]+/g, ' ').trim()
const granted = work => work?.ai===true && !work.price && !work.hidden &&
  (work.origin==='original'||work.origin==='remix') && work.license!=='reference' && licenses.includes(work.license)
const words = values => normalize(values.filter(Boolean).join(' '))
const sha256 = value => createHash('sha256').update(value).digest('hex')
const local = (value, locale) => typeof value === 'string' ? value : value[locale] ?? value.en

// Imported titles stay in the author's language. Add common search terms to
// the index only, keeping the original category and attribution in results.
const aliases = [
  [/\bportfolio\b/, '作品集 ポートフォリオ 포트폴리오 portfolyo'],
  [/\b(?:login|log in|sign in|signin|auth)\b/, '登录 登入 ログイン 로그인 giriş'],
  [/\b(?:register|sign up|signup)\b/, '注册 登録 가입 kayıt'],
  [/glass/, '玻璃 ガラス 유리 cam'],
  [/\b(?:hero|landing page)\b/, '首屏 落地页 ヒーロー 히어로 açılış'],
  [/\b(?:3d|animation|interactive|motion)\b/, '动效 动画 交互 アニメーション 애니메이션 hareket'],
  [/\b(?:e ?commerce|shop|retail)\b/, '电商 商店 通販 쇼핑 mağaza'],
  [/\b(?:creative|design|agency|studio)\b/, '设计 创意 工作室 デザイン 디자인 tasarım'],
  [/\b(?:pricing|subscription)\b/, '订阅 定价 価格 요금 fiyat'],
  [/\b(?:footer|features|section)\b/, '区块 セクション 섹션 bölüm'],
  [/\bfooter\b/, '页脚 フッター 푸터 altbilgi'],
  [/\bdashboard\b/, '仪表盘 看板 后台 ダッシュボード 대시보드 pano'],
]

function builtIn(entry) {
  const { kind, id, slug, title } = entry
  const data = entry.doc ?? entry.sample ?? entry.scene
  const source = kind === 'scene' ? 'inspiration' : kind
  const description = data.description ?? data.summary
  const names = [id, slug, ...Object.values(title), data.name]
  if (source === 'glass') names.push('玻璃' + title.zh, 'Glass ' + title.en, '液态玻璃' + title.zh)
  const label = { glass:`液态玻璃 ${GLASS_PROJECT} bilalgursen ${GLASS_AUTHOR}`, community:'社区精选', inspiration:'设计灵感 Mobbin' }[source]
  const searchFields = source === 'glass' || source === 'community'
    ? {
        title: Object.values(title),
        slug,
        author: source === 'glass' ? GLASS_AUTHOR : data.author,
        keywords: [
          id,
          source,
          label,
          data.name,
          data.keywords,
          data.scene,
          source === 'glass' ? '液态玻璃 液体ガラス 유리 bilalgursen' : '社区 community',
        ].filter(Boolean),
        description: [...Object.values(description), ...Object.values(data.signature ?? {})],
      }
    : undefined
  return {
    id, title, source, description, entry, path:entryPath(entry),
    names:names.filter(Boolean).map(normalize),
    keywords:words([...names, source, label, data.keywords, data.author, ...Object.values(description)]),
    searchDoc: searchFields && createSearchDocument(searchFields),
    // Long descriptions mention other controls incidentally. Keep short
    // aliases such as "btn" scoped to the concise component signature.
    shortSearchDoc: source === 'glass' && data.signature
      ? createSearchDocument({ ...searchFields, description: Object.values(data.signature) })
      : undefined,
  }
}

function original(project) {
  const titles = Object.values(project.title)
  const summaries = Object.values(project.summary)
  const categories = Object.values(project.category)
  return {
    id: project.id, title: project.title, description: project.summary, source: 'project',
    path: examplePath(project.id),
    names: [project.id, ...titles, ...categories].map(normalize),
    keywords: words([project.id, ...titles, ...summaries, ...categories, project.author,
      ...project.tags, 'project original 原创 整页 网站案例 website full page swan ui 天鹅 ui']),
    entry: { kind: 'project', project },
  }
}

function imported(info, source) {
  const {id, title, category, author, tags = [], slug, type} = info
  const site = source === 'motionsites'
  const label = site ? category : categories[category] ?? categories.other
  const description = site
    ? [type, category, info.html ? 'HTML' : 'Prompt'].filter(Boolean).join(' · ')
    : Object.fromEntries(locales.map(lang => [lang, [label[lang], author].filter(Boolean).join(' · ')]))
  const text = words([title, category, ...tags])
  const terms = aliases.filter(([re]) => re.test(text)).map(([, translation]) => translation)
  return {
    id, source, title, description,
    // A specific website topic (e.g. 作品集) is more useful than the same
    // word occurring incidentally in an unrelated component title.
    names:[normalize(title), normalize(id), ...(site ? [words([category, ...terms])] : [])],
    path:(site ? '/sites' : '/components/21st') + '?item=' + encodeURIComponent(id),
    keywords:words([id, title, slug, source, author, category, ...tags, ...terms,
      ...(site ? ['网站案例', type, info.html ? 'html' : 'prompt'] : Object.values(label))]),
  }
}

function summary(row, locale) {
  return {
    id: row.id, source: row.source, title: local(row.title, locale),
    description: local(row.description, locale), path: prefix(locale) + row.path,
  }
}

function read(path) {
  try { return readFileSync(path, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

// Only generated links are site-specific. Never rewrite a source file,
// user prompt, dependency URL or attribution embedded in the registry.
function rebase(text, origin) {
  if (!origin || !URL.canParse(origin) || !/^https?:$/.test(new URL(origin).protocol)) return text
  return text.replace(/https:\/\/liquidglass\.onemorethink\.dev(?=\/(?:(?:en|tr|ko|ja)\/)?(?:r\/|docs\b|llms(?:-full)?\.txt\b))/g, new URL(origin).origin)
}

function glassFiles(site, entry, locale, origin, files) {
  const { slug, doc } = entry
  const docs = 'docs/' + slug + '.md'
  const registry = 'r/' + slug + '.json'
  const markdown = read(join(site, prefix(locale), docs)) ?? read(join(site, docs))
  files.set(docs, rebase(markdown ?? '# ' + doc.name + '\n\n' + local(doc.description, locale), origin))
  const raw = read(join(site, registry))
  const manifest = raw && JSON.parse(raw)
  if (manifest) {
    if (typeof manifest.docs === 'string') manifest.docs = rebase(manifest.docs, origin)
    if (Array.isArray(manifest.registryDependencies)) {
      manifest.registryDependencies = manifest.registryDependencies.map(url => rebase(url, origin))
    }
    files.set(registry, JSON.stringify(manifest, null, 2))
    for (const item of manifest.files ?? []) {
      if (typeof item.content === 'string') files.set(item.path.replaceAll('\\', '/'), item.content)
    }
  }
  const license = read(join(site, 'LICENSE.txt'))
  if (license) files.set('LICENSE.txt', license)
  return {
    project:GLASS_PROJECT, author:GLASS_AUTHOR, license:'MIT', url:REPO_URL,
    registryPath:manifest ? '/' + registry : undefined, dependencies:manifest?.dependencies, exportName:doc.name,
  }
}

export function createAICatalog({ library, motion, publication, site = join(import.meta.dirname, '../../liquid-glass/.output/public') }) {
  const builtIns = [...collection.map(builtIn), ...originals.map(original)]
  // Generated registries are immutable within a running build. Reuse them
  // across file reads without caching a creator's grants or uploaded sources.
  const registries = new Map()
  let libraryIndex, motionIndex, rows, counts, lastRevision
  // Both stores cache the serialized index until SQLite's data_version changes.
  // Index metadata only. Source code / HTML is fetched for one selected ID.
  function refresh() {
    const a = library.index(), b = motion.index()
    const revision = publication?.revision()
    if (rows && a === libraryIndex && b === motionIndex && lastRevision === revision) return
    const next = new Map(builtIns.filter(row => !publication || publication.visible(row.id)).map(row => [row.id, row]))
    for (const work of publication?.creations?.() || []) {
      if (!granted(work) || !publication.visible(work.id)) continue
      const {id,title,description,credit,tags,category} = work
      next.set(id, { id,title,description,source:'community',path:'/community?item='+id,
        entry:{kind:'creator'}, names:[normalize(id),normalize(title)],
        keywords:words([id,title,description,credit,tags,category,work.kind,'community 社区 投稿']) })
    }
    for (const [index, source] of [[a, '21st'], [b, 'motionsites']]) {
      for (const info of JSON.parse(index)) {
        if (publication && !publication.visible(info.id)) continue
        next.set(info.id, imported(info, source))
      }
    }
    counts = { glass:0, community:0, project:0, '21st':0, motionsites:0, inspiration:0 }
    for (const row of next.values()) counts[row.source]++
    rows = next
    libraryIndex = a
    motionIndex = b
    lastRevision = revision
  }
  return {
    overview() {
      refresh()
      return { total:rows.size, counts:{...counts} }
    },
    search({ q='', source='all', locale='zh', limit=8, offset=0 }={}) {
      refresh()
      const rawQuery = String(q).slice(0, 256)
      const query = normalize(rawQuery)
      const tokens = query.replace(/(玻璃)(?=按钮|卡片|开关|输入框)/g, '$1 ').split(' ').filter(Boolean)
      const aliasScore = query ? createSearchQuery(rawQuery) : null
      const shortAlias = /^[a-z0-9]{1,3}$/.test(query)
      const buckets = [[], [], [], []]
      for (const row of rows.values()) {
        if (source !== 'all' && source !== row.source) continue
        const exact = !query || row.names.includes(query)
        if (!exact) {
          const doc = shortAlias && row.shortSearchDoc ? row.shortSearchDoc : row.searchDoc
          if (doc) {
            if (!aliasScore(doc)) continue
          } else if (!tokens.every(token => row.keywords.includes(token))) {
            continue
          }
        }
        const rank = exact ? 0
          : row.names.some(name => name.startsWith(query)) ? 1
          : row.names.some(name => name.includes(query)) ? 2 : 3
        buckets[rank].push(row)
      }
      const results = buckets.flat()
      const start = number(offset, 0)
      const items = results.slice(start, start + number(limit, 8, 50)).map(row => summary(row, language(locale)))
      return { total:results.length, items }
    },
    get({ id, locale='zh', file, offset=0, limit=12000, origin, attachment=false, manifest=false }={}) {
      refresh()
      const row = rows.get(id)
      if (!row || (publication && !publication.visible(id))) return
      const lang = language(locale)
      const result = summary(row, lang)
      // The requested file is only a key into this record's in-memory map.
      // Neither an ID nor a file argument is ever used as a filesystem path.
      let files = new Map()
      const { entry } = row
      let meta, edition
      if (row.source === 'glass') {
        const key=JSON.stringify([id,lang,origin])
        const cached=registries.get(key)
        if (cached) {
          files=cached.files
          meta=cached.meta
        } else {
          meta = glassFiles(site, entry, lang, origin, files)
          if (registries.size>=10) registries.delete(registries.keys().next().value)
          registries.set(key,{files,meta})
        }
      } else if (entry?.kind === 'creator') {
        const work=publication.creation(id)
        if (!granted(work)) return
        edition=work.published
        const project=work.format==='code' && readProject(work.code)
        if (project) {
          const main=project.files.find(f=>f.path===project.entry)
          files.set(main.path,main.content)
          for (const f of project.files) files.set(f.path,f.content)
        } else if (work.code && !isProjectCode(work.code)) files.set(work.format==='html'?'index.html':'source.txt',work.code)
        meta={author:work.credit,license:work.license,url:work.source || result.path,
          ...(project&&{entryFile:project.entry}),originalAuthor:work.author,changes:work.changes,untrustedContent:true}
      } else if (row.source === 'project') {
        const project = row.entry.project
        const html = projectHtml(id, lang)
        if (html) files.set('index.html', html)
        files.set('README.md', projectReadme(id, lang))
        meta = {
          author: project.author, license: 'MIT', url: prefix(lang) + examplePath(id),
          project: 'Swan UI', originalAuthor: project.author, demo: true,
        }
      } else if (row.source === 'community') {
        const { author, license, related, source:url } = entry.sample
        const name = communityFiles[entry.slug]
        const code = name && read(join(import.meta.dirname, '../../liquid-glass/src/community', name))
        if (code) files.set(name, code)
        meta = { author, license, related, url, ...(entry.sample.reference?{reference:entry.sample.reference}:{} ) }
      } else if (row.source === 'inspiration') {
        const { url, related, platform, steps } = entry.scene
        files.set('flow.md', ['# ' + result.title, result.description,
          steps.map((step, i) => (i + 1) + '. ' + local(step, lang)).join('\n'),
          related.map(slug => '[' + slug + '](' + prefix(lang) + '/components/' + slug + ')').join(' · '),
          '[Mobbin](' + url + ')'].join('\n\n'))
        meta = { author:'Swan UI', url, related, platform }
      } else if (row.source === '21st') {
        const data = library.get(id)
        if (!data) return
        const { url, author, license, dependencies, category, description } = data
        if (description) result.description = description.slice(0, 600)
        for (const item of data.files ?? []) {
          if (item.path && item.content) files.set(item.path, item.content)
        }
        meta = { author, url, license, dependencies, category }
      } else {
        const data = motion.get(id)
        if (!data) return
        const { category, type, url, prompt, html } = data
        if (prompt) files.set('prompt.md', prompt)
        if (html) files.set('index.html', () => motion.html(id))
        meta = { category, type, url }
      }
      if (!files.size) {
        files.set('README.md', ['# ' + result.title, result.description, missing[lang], meta.url].filter(Boolean).join('\n\n'))
        meta.sourceAvailable = false
      }
      const name = file === undefined ? files.keys().next().value : file
      const selected = files.get(name)
      const text = typeof selected === 'function' ? selected() : selected
      if (typeof text !== 'string') return
      if (attachment) return { file:name,content:text }
      // Only a client preparing an export needs the entire authorized file set.
      // Ordinary item and MCP reads keep lazy HTML access and their original shape.
      if (manifest) {
        const fileSha256 = []
        for (const [path, value] of files) {
          const body = path === name ? text : typeof value === 'function' ? value() : value
          if (typeof body !== 'string') return
          fileSha256.push(sha256(body))
        }
        const manifestSha256 = sha256(JSON.stringify([result, meta, edition, [...files.keys()], fileSha256]))
        Object.assign(result, { fileSha256, manifestSha256 })
      }
      const start = number(offset, 0, text.length)
      const content = text.slice(start, start + number(limit, 12000, 50000))
      return { ...result, ...meta, files:[...files.keys()], file:name, content, offset:start, total:text.length }
    },
  }
}
