import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALE_KEY, localeParam } from '../src/site/i18n.ts'
import { UI, sitesLabel } from '../src/site/ui.ts'
import { publicSearchPhrase } from '../src/site/collection/search-terms.ts'
import {
  canSitesReturnUseHistoryBack,
  pickSitesLocaleSwitchState,
  resolveSitesReturnTarget,
  sanitizeSitesSearch,
  validSitesLocalSearch,
} from '../src/site/collection/site-return-state.ts'

async function compileFixture(relativePath, exportName, bindings = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, relativePath.split('/').pop(), {
    jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
  })
  const elements = []
  const slots = []
  let cursor = 0
  const scope = {
    element(type, props, ...children) {
      const el = { type, ...props, children }
      elements.push(el)
      return el
    },
    fragment: 'fragment',
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = initial
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial } },
    useEffect() {},
    useHydrated: () => true,
    ...bindings,
  }
  const cleaned = code
    .replace(/^import[\s\S]*?from ['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^import ['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export type .*$/gm, '')
    .replace(/^export /gm, '')
  const target = runInNewContext(cleaned + '\n' + exportName, scope)
  return {
    scope,
    render(props) {
      cursor = elements.length = 0
      return target(props)
    },
    find: type => elements.find(el => el.type === type),
  }
}

test('sanitizeSitesSearch 仅保留合法列表白名单参数，剔除 q、详情键、默认值与未知脏字段', () => {
  assert.deepEqual(sanitizeSitesSearch(null), {})
  assert.deepEqual(sanitizeSitesSearch(undefined), {})
  assert.deepEqual(sanitizeSitesSearch(['source']), {})
  assert.deepEqual(sanitizeSitesSearch({
    source: 'project',
    group: 'app',
    topic: 'business',
    mode: 'html',
    series: 'dashboard',
    page: '3',
    q: 'chart',
    project: 'site-arc',
    item: 'ms-0123456789abcdef0123',
    secret: 'do-not-copy',
    __proto__: { polluted: true },
  }), {
    source: 'project',
    group: 'app',
    topic: 'business',
    mode: 'html',
    series: 'dashboard',
    page: 3,
  })
  assert.deepEqual(sanitizeSitesSearch({
    source: 'allSources',
    group: 'allSites',
    topic: 'allTopics',
    mode: 'all',
    series: '../evil',
    page: 1,
  }), {})
  assert.deepEqual(sanitizeSitesSearch({
    source: 'unknown',
    group: 'bad',
    topic: 'bad',
    mode: 'bad',
    page: -2,
  }), {})
})

test('validSitesLocalSearch 仅接受 sites-* 不透明令牌，拒绝原始词与其他区令牌', () => {
  const token = 'sites-abc12345xyz'
  assert.equal(validSitesLocalSearch(token), token)
  assert.equal(validSitesLocalSearch('chart'), undefined)
  assert.equal(validSitesLocalSearch('components-abc12345xyz'), undefined)
  assert.equal(validSitesLocalSearch('sites-short'), undefined)
  assert.equal(validSitesLocalSearch('sites-bad/chars!'), undefined)
  assert.equal(validSitesLocalSearch(12345), undefined)
})

test('pickSitesLocaleSwitchState 严格白名单提取案例详情切语言状态并拒绝任意路由状态', () => {
  const token = 'sites-abc123456789'
  const dirty = {
    fromSites: true,
    sitesSearch: {
      source: 'project',
      group: 'app',
      page: 2,
      q: 'chart',
      project: 'site-arc',
      injected: 'bad',
    },
    localSearch: token,
    fromGallery: 'components',
    __TSR_index: 5,
    __TSR_key: 'internal',
    arbitrarySecret: 'leaked',
    nested: { a: 1 },
  }

  // 1. /sites?project=... 详情页切语言：保留白名单并标记 sitesLocaleSwitched，丢弃一切未知字段
  const picked = pickSitesLocaleSwitchState('/sites', { project: 'site-arc', source: 'project' }, dirty)
  assert.deepEqual(picked, {
    fromSites: true,
    sitesLocaleSwitched: true,
    sitesSearch: { source: 'project', group: 'app', page: 2 },
    localSearch: token,
  })
  assert.equal('arbitrarySecret' in picked, false)
  assert.equal('fromGallery' in picked, false)
  assert.equal('__TSR_index' in picked, false)
  assert.equal('q' in picked.sitesSearch, false)
  assert.equal('injected' in picked.sitesSearch, false)

  // 2. 再次切换语言（en -> zh）依然维持 sitesLocaleSwitched: true
  const pickedTwice = pickSitesLocaleSwitchState('/en/sites', { project: 'site-arc' }, picked)
  assert.deepEqual(pickedTwice, picked)

  // 3. 从 /sites 进入的创作者详情 /community?item=... 与示例详情 /components/<slug> 同样保留白名单
  assert.deepEqual(
    pickSitesLocaleSwitchState('/en/community', { item: 'sw-0123456789abcdef0123' }, dirty),
    picked,
  )
  assert.deepEqual(
    pickSitesLocaleSwitchState('/ja/components/sample-card', {}, dirty),
    picked,
  )

  // 4. 非 /sites 来源的社区/组件页与无关路由返回 undefined（绝不拷贝任意状态）
  assert.equal(pickSitesLocaleSwitchState('/community', { item: 'sw-1' }, { fromGallery: 'components', localSearch: token }), undefined)
  assert.equal(pickSitesLocaleSwitchState('/docs/button', {}, dirty), undefined)
  assert.equal(pickSitesLocaleSwitchState('/components', {}, dirty), undefined)
  assert.equal(pickSitesLocaleSwitchState('/', {}, dirty), undefined)

  // 5. /sites 列表页自身切语言仅保留合法 sites-* 令牌，不注入 fromSites
  assert.deepEqual(pickSitesLocaleSwitchState('/sites', {}, dirty), { localSearch: token })
  assert.equal(pickSitesLocaleSwitchState('/sites', {}, { arbitrarySecret: 'leaked' }), undefined)

  // 6. 无历史直访深链（无 fromSites 且无有效 localSearch）返回 undefined
  assert.equal(pickSitesLocaleSwitchState('/en/sites', { project: 'site-tide' }, { __TSR_index: 0, arbitrary: 1 }), undefined)
})

test('header LanguageMenu 切语言仅传递白名单状态，绝不将检索词写入网址或持久存储', async () => {
  const token = 'sites-k9m2p4q8r1s3'
  const storage = new Map()
  const navCalls = []
  let currentLocation = {
    pathname: '/sites',
    search: { source: 'project', project: 'site-arc' },
    state: {
      fromSites: true,
      sitesSearch: { source: 'project', q: 'chart', extra: 'drop' },
      localSearch: token,
      arbitrary: 'secret-value',
    },
  }

  const menu = await compileFixture('../src/site/header.tsx', 'LanguageMenu', {
    UI,
    LOCALE_KEY,
    localeParam,
    pickSitesLocaleSwitchState,
    useNavigate: () => opts => navCalls.push(opts),
    useRouter: () => ({ get latestLocation() { return currentLocation } }),
    useCompactTheme: () => false,
    localStorage: {
      setItem: (k, v) => storage.set(k, v),
      getItem: k => storage.get(k) ?? null,
    },
    GlassDropdownMenu: 'menu',
    GlassButtonGroup: 'group',
    GlassButtonGroupSeparator: 'sep',
    PreferenceTriggers: 'triggers',
    ThemeToggle: 'theme',
    PreferenceContent: 'pref-content',
  })

  menu.render({ locale: 'zh' })
  const pref = menu.find('pref-content')
  pref.onLanguage('en')

  assert.equal(navCalls.length, 1)
  assert.equal(storage.get(LOCALE_KEY), 'en')
  assert.equal(storage.size, 1)
  assert.deepEqual({ ...navCalls[0].params({ locale: undefined }) }, { locale: 'en' })
  assert.equal(navCalls[0].search, true)
  assert.equal(navCalls[0].hash, true)
  assert.deepEqual(structuredClone(navCalls[0].state), {
    fromSites: true,
    sitesLocaleSwitched: true,
    sitesSearch: { source: 'project' },
    localSearch: token,
  })
  assert.equal(JSON.stringify(navCalls[0]).includes('secret-value'), false)
  assert.equal(JSON.stringify(navCalls[0]).includes('chart'), false)

  // 无历史直访深链切语言不附加任何 state
  currentLocation = {
    pathname: '/en/sites',
    search: { project: 'site-tide' },
    state: { __TSR_index: 0, leaked: 'nope' },
  }
  menu.render({ locale: 'en' })
  menu.find('pref-content').onLanguage('zh')
  assert.equal(navCalls.length, 2)
  assert.equal('state' in navCalls[1], false)
})

test('SitesReturn 区分三种返回路径：切语言站内返回、同语种 history.back、无历史直访深链', async () => {
  const token = 'sites-q1w2e3r4t5y6'
  let locationState = {}
  let backCalls = 0
  let canGoBack = true

  const sitesReturn = await compileFixture('../src/site/collection/site-return.tsx', 'SitesReturn', {
    Link: 'link',
    HugeiconsIcon: 'icon',
    ArrowLeft02Icon: 'arrow',
    localeParam,
    sitesLabel,
    canSitesReturnUseHistoryBack,
    resolveSitesReturnTarget,
    useRouter: () => ({
      history: {
        canGoBack: () => canGoBack,
        back: () => { backCalls++ },
      },
    }),
    useLocation: ({ select }) => select({ state: locationState }),
  })

  const click = () => {
    let prevented = false
    sitesReturn.find('link').onClick({
      button: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault() { prevented = true },
    })
    return prevented
  }

  // 路径 1：切语言后的站内返回 -> 不触发 history.back()，导航至当前语言 /en/sites 并保留 source 与 localSearch
  locationState = {
    fromSites: true,
    sitesLocaleSwitched: true,
    sitesSearch: { source: 'project', q: 'chart', evil: '1' },
    localSearch: token,
  }
  sitesReturn.render({ locale: 'en', search: { source: 'project' } })
  const linkAfterSwitch = sitesReturn.find('link')
  assert.equal(linkAfterSwitch.to, '/{-$locale}/sites')
  assert.deepEqual({ ...linkAfterSwitch.params }, { locale: 'en' })
  assert.deepEqual({ ...linkAfterSwitch.search }, { source: 'project' })
  assert.deepEqual({ ...linkAfterSwitch.state }, { localSearch: token })
  assert.equal(click(), false)
  assert.equal(backCalls, 0)

  // 路径 2：未切语言的同语种返回 -> 保持原 #443 / history.back() 行为
  locationState = {
    fromSites: true,
    sitesSearch: { source: 'project' },
    localSearch: token,
  }
  sitesReturn.render({ locale: 'zh', search: { source: 'project' } })
  assert.equal(click(), true)
  assert.equal(backCalls, 1)

  // 路径 3：新标签无历史直访深链（/en/sites?project=site-tide）-> 返回默认无筛选 /en/sites，不报错不调用 back()
  locationState = {}
  canGoBack = false
  sitesReturn.render({ locale: 'en', search: { project: undefined, q: 'should-drop', unknown: 'x' } })
  const deepLink = sitesReturn.find('link')
  assert.deepEqual({ ...deepLink.params }, { locale: 'en' })
  assert.deepEqual({ ...deepLink.search }, {})
  assert.equal(deepLink.state, undefined)
  assert.equal(click(), false)
  assert.equal(backCalls, 1)
})

test('空结果非公开检索词经切语言与站内返回全链路恢复，且绝不写入 URL 或 sessionStorage/localStorage', async () => {
  const sessionStore = new Map()
  const localStore = new Map()
  const writes = []
  const route = { pathname: '/sites', search: { source: 'project' }, state: {} }

  const local = await compileFixture('../src/site/collection/search-local.ts', 'useLocalSearch', {
    crypto,
    publicSearchPhrase,
    sessionStorage: {
      getItem: k => sessionStore.get(k) ?? null,
      setItem: (k, v) => sessionStore.set(k, v),
      removeItem: k => sessionStore.delete(k),
    },
    localStorage: {
      getItem: k => localStore.get(k) ?? null,
      setItem: (k, v) => localStore.set(k, v),
      removeItem: k => localStore.delete(k),
    },
    useLocation: ({ select }) => select(route),
    useRouterState: ({ select }) => select({ status: 'idle', isLoading: false }),
    useEffect: fn => fn(),
    useNavigate: () => next => { writes.push(next); Object.assign(route, next) },
  })

  const emptyPhrase = 'zz-no-match-477'
  local.render({ section: 'sites', search: route.search }).setQuery(emptyPhrase)
  const token = route.state.localSearch
  assert.match(token, /^sites-[a-z0-9]{8,30}$/)

  // 模拟从列表进入详情 -> 切换至英文 -> 站内返回 /en/sites
  const detailState = { fromSites: true, sitesSearch: { source: 'project' }, localSearch: token, dirty: 'drop-me' }
  const switchedState = pickSitesLocaleSwitchState('/sites', { source: 'project', project: 'site-arc' }, detailState)
  const returnTarget = resolveSitesReturnTarget(switchedState, { source: 'project' })

  assert.equal(canSitesReturnUseHistoryBack(switchedState), false)
  assert.deepEqual(returnTarget.search, { source: 'project' })
  assert.deepEqual(returnTarget.state, { localSearch: token })

  route.pathname = '/en/sites'
  route.search = returnTarget.search
  route.state = returnTarget.state
  const restored = local.render({ section: 'sites', search: route.search })
  assert.equal(restored.query, emptyPhrase)

  // 全链路断言：URL、router state、sessionStorage、localStorage 均不含输入词
  assert.equal(JSON.stringify(route).includes(emptyPhrase), false)
  assert.equal(JSON.stringify(writes).includes(emptyPhrase), false)
  assert.equal(JSON.stringify(switchedState).includes(emptyPhrase), false)
  assert.equal(JSON.stringify([...sessionStore.entries()]).includes(emptyPhrase), false)
  assert.equal(JSON.stringify([...localStore.entries()]).includes(emptyPhrase), false)
})
