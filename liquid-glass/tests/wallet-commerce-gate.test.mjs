import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { copyFor } from '../src/site/space/lex.ts'
import { words } from '../src/site/space/words.ts'
import { DEFAULT_LOCALE, dashboardPath, localeFromParam, localizedPath } from '../src/site/i18n.ts'

async function mountUsePurchase(overrides = {}) {
  const path = new URL('../src/site/space/wallet.tsx', import.meta.url)
  const { code } = await transformWithOxc(readFileSync(path, 'utf8'), 'wallet.tsx', { jsx: { runtime: 'automatic' } })
  const slots = []
  const effects = []
  let index = 0

  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  }

  function useEffect(setup, deps) {
    const i = index++
    const old = slots[i]
    if (old && deps?.every((v, j) => v === old.deps[j])) return
    effects.push(() => {
      old?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }

  const jsx = (type, props) => ({ type, props })
  const scope = {
    copyFor,
    words,
    DEFAULT_LOCALE,
    dashboardPath,
    localeFromParam,
    localizedPath,
    money: n => `¥${(n / 100).toFixed(2)}`,
    createPaymentSession: () => ({
      orderFor: o => o,
      marketFor: m => m,
      observe() {},
      pay: async () => null,
      reset() {},
    }),
    watchPaymentFocus: () => () => {},
    canSubmit: () => true,
    useState,
    useId: () => 'id-1',
    useEffect,
    useLayoutEffect: useEffect,
    useRef: value => useState(() => ({ current: value }))[0],
    memo: x => x,
    useMemo: fn => fn(),
    useCallback: fn => fn,
    _jsx: jsx,
    _jsxs: jsx,
    _Fragment: 'fragment',
    AbortController,
    ...overrides,
  }

  const source = code
    .replace(/^import .*;$/gm, line => {
      for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
        const key = name.trim().split(' as ').at(-1)
        if (!(key in scope)) scope[key] = key
      }
      return ''
    })
    .replace(/^export /gm, '')

  const hook = runInNewContext(source + '\nusePurchase', scope)

  function render(...args) {
    index = 0
    const view = hook(...args)
    for (const run of effects.splice(0)) run()
    return view
  }

  return { render }
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  return node?.props ? [node, ...elements(node.props.children)] : []
}

test('交易关闭或配置未知时，隐藏历史定价作品的购买按钮与会员入口且交易请求为零', async () => {
  const marketRequests = []
  const work = { id: 'w-paid-1', price: 1990, unlocked: false, included: true }

  for (const pub of [{ demo: false }, { demo: undefined }]) {
    const { render } = await mountUsePurchase({
      usePublication: () => pub,
      useAccount: () => ({ profile: { user: { id: 'u1' } }, enter: () => {} }),
      api: async (url, body) => { marketRequests.push({ url, body }); return {} },
    })

    const view = render('zh', work, () => {})
    assert.equal(view, null, `demo=${String(pub.demo)} 时不应渲染购买或会员入口`)
  }
  assert.equal(marketRequests.length, 0)
})

test('游客点击购买后在登录完成前交易切换为关闭：不得自动续单，交易请求为零', async () => {
  const marketRequests = []
  let pub = { demo: true }
  let profile = null
  let loginCallback = null
  const work = { id: 'w-paid-2', price: 2990, unlocked: false, included: true }

  const { render } = await mountUsePurchase({
    usePublication: () => pub,
    useAccount: () => ({
      profile,
      enter: cb => { loginCallback = cb },
    }),
    api: async (url, body) => { marketRequests.push({ url, body }); return {} },
  })

  // 1. 交易开启时游客看到购买按钮与会员链接，点击触发登录并记录意图
  const openView = render('zh', work, () => {})
  const action = elements(openView).find(n => n.type === 'Action')
  const memberLink = elements(openView).find(n => n.type === 'a' && n.props.href === dashboardPath('zh', 'wallet'))
  assert.ok(action, '交易开启且未解锁时应显示购买按钮')
  assert.ok(memberLink, '交易开启且 included=true 时应显示会员链接')

  action.props.click()
  assert.equal(typeof loginCallback, 'function')
  loginCallback({ user: { id: 'u2' } })

  // 2. 登录返回前发布配置切换为关闭
  pub = { demo: false }
  profile = { user: { id: 'u2' } }
  const afterSwitch = render('zh', work, () => {})
  assert.equal(afterSwitch, null)
  assert.equal(marketRequests.length, 0, '交易关闭后不得自动发起登录后续单')
})

test('游客点击购买，等待登录期间配置经历 开启 -> 关闭 -> 再开启：旧登录回调已作废，报价和下单次数均为 0', async () => {
  const quoteRequests = []
  const orderRequests = []
  let pub = { demo: true }
  let profile = null
  let loginCallback = null
  const work = { id: 'w-paid-3', price: 2990, unlocked: false, included: true }

  const { render } = await mountUsePurchase({
    usePublication: () => pub,
    useAccount: () => ({
      profile,
      enter: cb => { loginCallback = cb },
    }),
    api: async (url, body) => {
      if (body?.action === 'preview') quoteRequests.push({ url, body })
      if (body?.action === 'order' || body?.action === 'planOrder') orderRequests.push({ url, body })
      return { offer: { price: 2990, title: 'W', kind: 'component', listPrice: 2990, campaignDiscount: 0, couponDiscount: 0, discount: 0, couponCode: '' } }
    },
  })

  // 1. 开启状态：游客点击购买，进入登录等待
  const v1 = render('zh', work, () => {})
  elements(v1).find(n => n.type === 'Action').props.click()
  assert.equal(typeof loginCallback, 'function')

  // 2. 登录等待期间：配置切换为关闭 -> 立即作废旧购买意图
  pub = { demo: false }
  assert.equal(render('zh', work, () => {}), null)

  // 3. 登录完成前：配置又重新开启
  pub = { demo: true }
  render('zh', work, () => {})

  // 4. 登录成功，触发旧回调并带回登录态 -> 旧回调已作废，不得自动报价或下单
  loginCallback({ user: { id: 'u3' } })
  profile = { user: { id: 'u3' } }
  const v4 = render('zh', work, () => {})
  assert.ok(elements(v4).find(n => n.type === 'Action'), '重新开启后由用户重新点击购买')
  assert.equal(quoteRequests.length, 0, '旧回调报价次数必须为 0')
  assert.equal(orderRequests.length, 0, '旧回调下单次数必须为 0')
})

test('交易开启时核对免费作品、已解锁与未解锁作品的表现', async () => {
  const { render } = await mountUsePurchase({
    usePublication: () => ({ demo: true }),
    useAccount: () => ({ profile: { user: { id: 'u1' } }, enter: () => {} }),
    api: async () => ({}),
  })

  // 免费作品
  assert.equal(render('en', { id: 'w-free', price: 0, unlocked: false, included: false }, () => {}), null)

  // 已解锁的定价作品：不显示购买按钮
  const unlockedView = render('en', { id: 'w-unlocked', price: 990, unlocked: true, included: true }, () => {})
  assert.equal(elements(unlockedView).find(n => n.type === 'Action'), undefined)

  // 未解锁的定价作品：显示购买按钮与会员入口
  const lockedView = render('en', { id: 'w-locked', price: 990, unlocked: false, included: true }, () => {})
  assert.ok(elements(lockedView).find(n => n.type === 'Action'))
  assert.ok(elements(lockedView).find(n => n.type === 'a' && n.props.href === dashboardPath('en', 'wallet')))
})
