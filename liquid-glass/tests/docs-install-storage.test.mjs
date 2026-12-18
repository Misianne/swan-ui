import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import React, { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { createPageCopy } from '../src/site/copy-page.ts'
import { LOCALES, PACKAGE_MANAGERS, PM_KEY, installCommand } from '../src/site/i18n.ts'
import { UI } from '../src/site/ui.ts'

const codeSource = readFileSync(new URL('../src/site/code.tsx', import.meta.url), 'utf8')
const { code: compiledCode } = await transformWithOxc(codeSource, 'code.tsx', {
  jsx: { runtime: 'classic', pragma: 'createElement', pragmaFrag: 'Fragment' },
})
const executableCode = compiledCode.replace(/^import .*$/gm, '').replace(/^export /gm, '')

function createWindowStub() {
  const listeners = new Map()
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) fn(event)
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null },
    setItem(key, value) { map.set(key, String(value)) },
    removeItem(key) { map.delete(key) },
    clear() { map.clear() },
    peek(key) { return map.has(key) ? map.get(key) : null },
  }
}

// Build an isolated module instance of src/site/code.tsx with controllable storage, window & clipboard.
function createCodeSandbox({ localStorageDescriptor, localStorageValue, windowStub, clipboard, useRealReact = false } = {}) {
  const hooks = createHookRuntime()
  const copiedEvents = []
  const h = useRealReact ? createElement : hooks.element
  const TabContext = useRealReact ? React.createContext({ value: null, onValueChange: null }) : null
  const tabStack = []

  const Tabs = ({ value, onValueChange, children, ...props }) => {
    if (useRealReact) {
      return h(
        TabContext.Provider,
        { value: { value, onValueChange } },
        h('div', { 'data-slot': 'tabs', 'data-value': value, ...props }, children),
      )
    }
    return h('div', { 'data-slot': 'tabs', 'data-value': value, __tabCtx: { value, onValueChange }, ...props }, children)
  }
  const TabsList = ({ current, children, ...props }) =>
    h('div', { role: 'tablist', 'data-current': current, ...props }, children)
  const TabsTrigger = ({ value, children, ...props }) => {
    const ctx = useRealReact ? React.useContext(TabContext) : tabStack.at(-1)
    const current = ctx?.value
    const change = ctx?.onValueChange
    return h('button', {
      role: 'tab',
      type: 'button',
      'data-value': value,
      'data-state': current === value ? 'active' : 'inactive',
      'aria-selected': current === value,
      onClick: () => { if (value !== current) change?.(value) },
      ...props,
    }, children)
  }
  const TabsContent = ({ value, children, ...props }) => {
    const ctx = useRealReact ? React.useContext(TabContext) : tabStack.at(-1)
    return value === ctx?.value
      ? h('div', { role: 'tabpanel', 'data-value': value, 'data-state': 'active', ...props }, children)
      : null
  }

  const GlassButton = ({ children, ...props }) => h('button', { type: 'button', ...props }, children)
  const HugeiconsIcon = ({ icon, ...props }) => h('span', { 'data-icon': icon, ...props })

  hooks.setTabStack(tabStack)

  const reactApi = useRealReact
    ? {
        createElement,
        Fragment: React.Fragment,
        useState: React.useState,
        useEffect: React.useEffect,
        useSyncExternalStore: React.useSyncExternalStore,
      }
    : {
        createElement: hooks.element,
        Fragment: hooks.Fragment,
        useState: hooks.useState,
        useEffect: hooks.useEffect,
        useSyncExternalStore: hooks.useSyncExternalStore,
      }

  const scope = {
    ...reactApi,
    createPageCopy,
    measure: (name) => copiedEvents.push(name),
    cn: (...values) => values.filter(Boolean).join(' '),
    GlassButton,
    HugeiconsIcon,
    Cancel01Icon: 'cancel',
    CheckIcon: 'check',
    CopyIcon: 'copy',
    Tabs,
    TabsList,
    TabsTrigger,
    TabsContent,
    PACKAGE_MANAGERS,
    PM_KEY,
    installCommand,
    UI,
    navigator: { clipboard },
    window: windowStub,
    setTimeout,
    clearTimeout,
    DOMException,
    Error,
    Object,
    Set,
    RegExp,
    String,
  }

  if (localStorageDescriptor) {
    Object.defineProperty(scope, 'localStorage', { configurable: true, ...localStorageDescriptor })
  } else if (localStorageValue !== undefined) {
    Object.defineProperty(scope, 'localStorage', { configurable: true, writable: true, value: localStorageValue })
  }

  const mod = runInNewContext(
    `${executableCode}\n({ InstallCommand, CopyButton, readPm, setPm })`,
    scope,
  )

  return { ...mod, hooks, scope, copiedEvents }
}

// Minimal stateful React-like component tree runner that faithfully runs useState, useEffect & useSyncExternalStore.
function createHookRuntime() {
  const Fragment = Symbol('Fragment')
  let currentInstance = null
  let tabStack = []

  function setTabStack(stack) {
    tabStack = stack
  }

  function element(type, props, ...rawChildren) {
    const children = rawChildren.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true)
    return { type, props: props ?? {}, children }
  }

  function useState(initial) {
    const inst = currentInstance
    const idx = inst.cursor++
    if (!(idx in inst.states)) {
      inst.states[idx] = typeof initial === 'function' ? initial() : initial
    }
    const setState = (next) => {
      const value = typeof next === 'function' ? next(inst.states[idx]) : next
      if (!Object.is(value, inst.states[idx])) {
        inst.states[idx] = value
        inst.rerender()
      }
    }
    return [inst.states[idx], setState]
  }

  function useEffect(effect, deps) {
    const inst = currentInstance
    const idx = inst.cursor++
    const prev = inst.effects[idx]
    const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))
    if (changed) {
      inst.pendingEffects.push({ idx, effect, deps })
    }
  }

  function useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
    const inst = currentInstance
    const idx = inst.cursor++
    const snapshot = getSnapshot()
    if (!inst.stores[idx]) {
      const entry = {
        snapshot,
        serverSnapshot: getServerSnapshot?.(),
        unsubscribe: null,
      }
      entry.unsubscribe = subscribe(() => {
        const next = getSnapshot()
        if (!Object.is(next, entry.snapshot)) {
          entry.snapshot = next
          inst.rerender()
        }
      })
      inst.stores[idx] = entry
    } else {
      inst.stores[idx].snapshot = snapshot
    }
    return snapshot
  }

  function mount(Component, props) {
    const instances = new Map()
    let tree = null

    function renderNode(node, path) {
      if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') {
        return node
      }
      if (Array.isArray(node)) {
        return node.map((child, i) => renderNode(child, `${path}.${i}`))
      }
      if (node.type === Fragment) {
        return node.children.map((child, i) => renderNode(child, `${path}.f${i}`))
      }
      if (typeof node.type === 'function') {
        let inst = instances.get(path)
        if (!inst || inst.type !== node.type) {
          if (inst) cleanupInstance(inst)
          inst = {
            type: node.type,
            states: [],
            effects: [],
            stores: [],
            pendingEffects: [],
            cursor: 0,
            rerender: () => renderRoot(),
          }
          instances.set(path, inst)
        }
        inst.cursor = 0
        inst.pendingEffects = []
        const prev = currentInstance
        currentInstance = inst
        let rendered
        try {
          rendered = node.type({ ...node.props, children: node.children })
        } finally {
          currentInstance = prev
        }
        for (const pending of inst.pendingEffects) {
          inst.effects[pending.idx]?.cleanup?.()
          const cleanup = pending.effect()
          inst.effects[pending.idx] = { deps: pending.deps, cleanup: typeof cleanup === 'function' ? cleanup : null }
        }
        return renderNode(rendered, `${path}>`)
      }
      const tabCtx = node.props?.__tabCtx
      if (tabCtx) tabStack.push(tabCtx)
      try {
        return {
          type: node.type,
          props: node.props,
          children: (node.children ?? []).map((child, i) => renderNode(child, `${path}.${i}`)),
        }
      } finally {
        if (tabCtx) tabStack.pop()
      }
    }

    function cleanupInstance(inst) {
      for (const effect of inst.effects) effect?.cleanup?.()
      for (const store of inst.stores) store?.unsubscribe?.()
    }

    function renderRoot() {
      tree = renderNode(element(Component, props), 'root')
      return tree
    }

    renderRoot()
    return {
      getTree: () => tree,
      getServerSnapshots: () => [...instances.values()].flatMap((inst) => inst.stores.filter(Boolean).map((s) => s.serverSnapshot)),
      unmount: () => {
        for (const inst of instances.values()) cleanupInstance(inst)
        instances.clear()
      },
    }
  }

  return { element, Fragment, useState, useEffect, useSyncExternalStore, mount, setTabStack }
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) collectNodes(child, predicate, out)
  return out
}

function textContent(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  if (!node || typeof node !== 'object') return ''
  return (node.children ?? []).map(textContent).join('')
}

function inspectCommand(rootNode, locale) {
  const tabs = collectNodes(rootNode, (n) => n.props?.role === 'tab')
  const activeTabs = tabs.filter((n) => n.props['data-state'] === 'active')
  assert.equal(activeTabs.length, 1)
  const panel = collectNodes(rootNode, (n) => n.props?.role === 'tabpanel')
  assert.equal(panel.length, 1)
  const codeEl = collectNodes(panel[0], (n) => n.type === 'code')[0]
  const copyBtn = collectNodes(rootNode, (n) => n.type === 'button' && n.props?.['aria-label'] === UI[locale].code.copy)[0]
  return {
    activePm: activeTabs[0].props['data-value'],
    displayedCommand: textContent(codeEl),
    tab: (pm) => tabs.find((n) => n.props['data-value'] === pm),
    copyBtn,
  }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

test('localStorage 方法抛 SecurityError 时，同页多个 InstallCommand 切到 pnpm / bun 同步更新且复制内容与屏幕一致', async () => {
  const copied = []
  const blockedStorage = {
    getItem() { throw new DOMException('Blocked', 'SecurityError') },
    setItem() { throw new DOMException('Blocked', 'SecurityError') },
  }
  const win = createWindowStub()
  const sandbox = createCodeSandbox({
    localStorageValue: blockedStorage,
    windowStub: win,
    clipboard: { writeText: async (value) => { copied.push(value) } },
  })

  const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'button', locale: 'zh' })
  const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'dialog', locale: 'en' })
  try {
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'npm')

    // 从第一个命令切换到 pnpm
    inspectCommand(first.getTree(), 'zh').tab('pnpm').props.onClick()
    const firstPnpm = inspectCommand(first.getTree(), 'zh')
    const secondPnpm = inspectCommand(second.getTree(), 'en')
    assert.equal(firstPnpm.activePm, 'pnpm')
    assert.equal(secondPnpm.activePm, 'pnpm')
    assert.equal(firstPnpm.displayedCommand, installCommand('button', 'pnpm'))
    assert.equal(secondPnpm.displayedCommand, installCommand('dialog', 'pnpm'))

    firstPnpm.copyBtn.props.onClick()
    secondPnpm.copyBtn.props.onClick()
    await flushMicrotasks()
    assert.deepEqual(copied, [installCommand('button', 'pnpm'), installCommand('dialog', 'pnpm')])

    // 从第二个命令切换到 bun
    secondPnpm.tab('bun').props.onClick()
    const firstBun = inspectCommand(first.getTree(), 'zh')
    const secondBun = inspectCommand(second.getTree(), 'en')
    assert.equal(firstBun.activePm, 'bun')
    assert.equal(secondBun.activePm, 'bun')
    assert.equal(firstBun.displayedCommand, installCommand('button', 'bun'))
    assert.equal(secondBun.displayedCommand, installCommand('dialog', 'bun'))

    firstBun.copyBtn.props.onClick()
    secondBun.copyBtn.props.onClick()
    await flushMicrotasks()
    assert.deepEqual(copied.slice(-2), [installCommand('button', 'bun'), installCommand('dialog', 'bun')])
  } finally {
    first.unmount()
    second.unmount()
  }
})

test('localStorage 属性 getter 抛 SecurityError 时，同页多个 InstallCommand 仍可切换并同步复制', async () => {
  const copied = []
  const sandbox = createCodeSandbox({
    localStorageDescriptor: {
      get() { throw new DOMException('Storage disabled', 'SecurityError') },
    },
    windowStub: createWindowStub(),
    clipboard: { writeText: async (value) => { copied.push(value) } },
  })

  const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'card', locale: 'ja' })
  const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'tabs', locale: 'ko' })
  try {
    assert.equal(inspectCommand(first.getTree(), 'ja').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'ko').activePm, 'npm')

    inspectCommand(first.getTree(), 'ja').tab('pnpm').props.onClick()
    assert.equal(inspectCommand(first.getTree(), 'ja').activePm, 'pnpm')
    assert.equal(inspectCommand(second.getTree(), 'ko').activePm, 'pnpm')

    inspectCommand(second.getTree(), 'ko').tab('bun').props.onClick()
    const a = inspectCommand(first.getTree(), 'ja')
    const b = inspectCommand(second.getTree(), 'ko')
    assert.equal(a.activePm, 'bun')
    assert.equal(b.activePm, 'bun')
    assert.equal(a.displayedCommand, installCommand('card', 'bun'))
    assert.equal(b.displayedCommand, installCommand('tabs', 'bun'))

    a.copyBtn.props.onClick()
    b.copyBtn.props.onClick()
    await flushMicrotasks()
    assert.deepEqual(copied, [installCommand('card', 'bun'), installCommand('tabs', 'bun')])
  } finally {
    first.unmount()
    second.unmount()
  }
})

test('localStorage 可读（已有旧值 npm / yarn）但 setItem 抛错时，切换 pnpm / bun 不回弹旧值且复制一致', async () => {
  for (const [staleValue, errorName] of [['npm', 'QuotaExceededError'], ['yarn', 'SecurityError']]) {
    const copied = []
    const readOnlyStorage = {
      getItem: (key) => (key === PM_KEY ? staleValue : null),
      setItem() { throw new DOMException('Write denied', errorName) },
    }
    const sandbox = createCodeSandbox({
      localStorageValue: readOnlyStorage,
      windowStub: createWindowStub(),
      clipboard: { writeText: async (value) => { copied.push(value) } },
    })

    const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'button', locale: 'zh' })
    const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'switch', locale: 'tr' })
    try {
      // 初始尊重已有旧值
      assert.equal(inspectCommand(first.getTree(), 'zh').activePm, staleValue)
      assert.equal(inspectCommand(second.getTree(), 'tr').activePm, staleValue)

      // 切到 pnpm，不再被旧值拉回
      inspectCommand(first.getTree(), 'zh').tab('pnpm').props.onClick()
      const a1 = inspectCommand(first.getTree(), 'zh')
      const b1 = inspectCommand(second.getTree(), 'tr')
      assert.equal(a1.activePm, 'pnpm')
      assert.equal(b1.activePm, 'pnpm')
      assert.equal(a1.displayedCommand, installCommand('button', 'pnpm'))
      assert.equal(b1.displayedCommand, installCommand('switch', 'pnpm'))

      a1.copyBtn.props.onClick()
      await flushMicrotasks()
      assert.equal(copied.at(-1), installCommand('button', 'pnpm'))

      // 再切到 bun，两个实例保持同步
      b1.tab('bun').props.onClick()
      const a2 = inspectCommand(first.getTree(), 'zh')
      const b2 = inspectCommand(second.getTree(), 'tr')
      assert.equal(a2.activePm, 'bun')
      assert.equal(b2.activePm, 'bun')
      assert.equal(a2.displayedCommand, installCommand('button', 'bun'))
      assert.equal(b2.displayedCommand, installCommand('switch', 'bun'))

      b2.copyBtn.props.onClick()
      await flushMicrotasks()
      assert.equal(copied.at(-1), installCommand('switch', 'bun'))
    } finally {
      first.unmount()
      second.unmount()
    }
  }
})

test('存储恢复可写后，再次切换能将最新包管理器持久化到 localStorage', () => {
  const backing = createMemoryStorage({ [PM_KEY]: 'npm' })
  let writable = false
  const flakyStorage = {
    getItem: (key) => backing.getItem(key),
    setItem(key, value) {
      if (!writable) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      backing.setItem(key, value)
    },
    removeItem: (key) => backing.removeItem(key),
  }
  const sandbox = createCodeSandbox({
    localStorageValue: flakyStorage,
    windowStub: createWindowStub(),
    clipboard: { writeText: async () => {} },
  })

  const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'button', locale: 'zh' })
  const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'dialog', locale: 'en' })
  try {
    // 不可写时切到 bun，仅内存中生效，存储仍保留旧值 npm
    inspectCommand(first.getTree(), 'zh').tab('bun').props.onClick()
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')
    assert.equal(backing.peek(PM_KEY), 'npm')

    // 存储恢复可写后，再次切换到 pnpm，正常写入并持久化
    writable = true
    inspectCommand(second.getTree(), 'en').tab('pnpm').props.onClick()
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'pnpm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'pnpm')
    assert.equal(backing.peek(PM_KEY), 'pnpm')

    // 新页面（重新初始化模块、无内存态）能读回持久化结果 pnpm
    const reloaded = createCodeSandbox({
      localStorageValue: backing,
      windowStub: createWindowStub(),
    })
    assert.equal(reloaded.readPm(), 'pnpm')
  } finally {
    first.unmount()
    second.unmount()
  }

  // getter 抛错恢复为可写存储后，再次切选同样可持久化
  const recoveredBacking = createMemoryStorage()
  let storageEnabled = false
  const gatedSandbox = createCodeSandbox({
    localStorageDescriptor: {
      get() {
        if (!storageEnabled) throw new DOMException('Storage disabled', 'SecurityError')
        return recoveredBacking
      },
    },
    windowStub: createWindowStub(),
  })
  const inst = gatedSandbox.hooks.mount(gatedSandbox.InstallCommand, { item: 'card', locale: 'zh' })
  try {
    inspectCommand(inst.getTree(), 'zh').tab('bun').props.onClick()
    assert.equal(inspectCommand(inst.getTree(), 'zh').activePm, 'bun')
    assert.equal(recoveredBacking.peek(PM_KEY), null)

    storageEnabled = true
    inspectCommand(inst.getTree(), 'zh').tab('yarn').props.onClick()
    assert.equal(inspectCommand(inst.getTree(), 'zh').activePm, 'yarn')
    assert.equal(recoveredBacking.peek(PM_KEY), 'yarn')
  } finally {
    inst.unmount()
  }
})

test('SSR 初次渲染（renderToString）不依赖存储、不报错且返回与客户端首帧一致的默认 npm 命令', () => {
  for (const locale of LOCALES) {
    // 场景 1：服务端无 window、无 localStorage
    const serverNoStorage = createCodeSandbox({ useRealReact: true })
    const html1 = renderToString(createElement(serverNoStorage.InstallCommand, { item: 'button', locale }))
    assert.match(html1, /data-value="npm"/)
    assert.ok(html1.includes(installCommand('button', 'npm')), locale)
    assert.ok(html1.includes(UI[locale].code.packageManager), locale)

    // 场景 2：即使存在会抛错的 localStorage，renderToString 依然走 getServerSnapshot 不报错
    const serverThrowing = createCodeSandbox({
      useRealReact: true,
      localStorageDescriptor: {
        get() { throw new DOMException('Blocked', 'SecurityError') },
      },
    })
    const html2 = renderToString(createElement(serverThrowing.InstallCommand, { item: 'button', locale }))
    assert.equal(html2, html1)

    // 场景 3：即使全局存在旧存储值 yarn，SSR 仍稳定输出默认 npm，与水合首帧 getServerSnapshot 一致
    const serverWithYarn = createCodeSandbox({
      useRealReact: true,
      localStorageValue: createMemoryStorage({ [PM_KEY]: 'yarn' }),
    })
    const html3 = renderToString(createElement(serverWithYarn.InstallCommand, { item: 'button', locale }))
    assert.equal(html3, html1)
  }

  // 验证客户端 getServerSnapshot 与无存储默认首帧同为 npm
  const client = createCodeSandbox({
    localStorageValue: createMemoryStorage(),
    windowStub: createWindowStub(),
  })
  const mounted = client.hooks.mount(client.InstallCommand, { item: 'button', locale: 'zh' })
  try {
    assert.deepEqual(mounted.getServerSnapshots(), ['npm'])
    assert.equal(inspectCommand(mounted.getTree(), 'zh').activePm, 'npm')
  } finally {
    mounted.unmount()
  }
})

test('跨标签 storage 事件同步新包管理器并清除过期写失败内存覆写，无关 key 或 sessionStorage 不干扰', () => {
  const backing = createMemoryStorage({ [PM_KEY]: 'npm' })
  let writable = false
  const storage = {
    getItem: (key) => backing.getItem(key),
    setItem(key, value) {
      if (!writable) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      backing.setItem(key, value)
    },
    removeItem: (key) => backing.removeItem(key),
    clear: () => backing.clear(),
  }
  const sessionStorageStub = createMemoryStorage()
  const win = createWindowStub()
  const sandbox = createCodeSandbox({
    localStorageValue: storage,
    windowStub: win,
  })

  const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'button', locale: 'zh' })
  const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'dialog', locale: 'en' })
  try {
    assert.equal(win.listenerCount('storage'), 1)

    // 本页在不可写状态下切换到 bun（形成写失败内存覆写）
    inspectCommand(first.getTree(), 'zh').tab('bun').props.onClick()
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')

    // 其他标签页修改无关 key：不覆盖当前内存选择
    win.dispatchEvent({ type: 'storage', key: 'liquid-glass-theme', newValue: 'dark', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')

    // 其他标签页修改 sessionStorage 同名 key：不干扰 localStorage 的 PM_KEY
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'yarn', storageArea: sessionStorageStub })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')

    // 其他标签页正常写入 PM_KEY = 'yarn' 并广播 storage 事件：本页同步到 yarn 并清除过期内存覆写
    backing.setItem(PM_KEY, 'yarn')
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'yarn', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'yarn')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'yarn')
    assert.equal(inspectCommand(first.getTree(), 'zh').displayedCommand, installCommand('button', 'yarn'))

    // 验证内存覆写已清除：当其他标签页移除 PM_KEY 时回落到默认 npm（而不是残留的 bun）
    backing.removeItem(PM_KEY)
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: null, storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'npm')

    // 另一标签页切到 pnpm 后清空全部存储（key === null）同样同步回默认 npm
    backing.setItem(PM_KEY, 'pnpm')
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'pnpm', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'pnpm')
    backing.clear()
    win.dispatchEvent({ type: 'storage', key: null, newValue: null, storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'npm')
  } finally {
    first.unmount()
    second.unmount()
  }
})

test('双标签均可读写发生跨标签乱序竞态时以当前持久化值为准，仅不可读时回退合法事件值', () => {
  const backing = createMemoryStorage({ [PM_KEY]: 'npm' })
  let readable = true
  const storage = {
    getItem(key) {
      if (!readable) throw new DOMException('Storage blocked', 'SecurityError')
      return backing.getItem(key)
    },
    setItem: (key, value) => backing.setItem(key, value),
    removeItem: (key) => backing.removeItem(key),
    clear: () => backing.clear(),
  }
  const win = createWindowStub()
  const copied = []
  const sandbox = createCodeSandbox({
    localStorageValue: storage,
    windowStub: win,
    clipboard: { writeText: async (text) => { copied.push(text) } },
  })

  const first = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'button', locale: 'zh' })
  const second = sandbox.hooks.mount(sandbox.InstallCommand, { item: 'dialog', locale: 'en' })
  try {
    // 场景 1：A 切 pnpm 后，B 在 A 的 storage 事件到达前切 bun，持久化当前值已是 bun
    backing.setItem(PM_KEY, 'pnpm')
    inspectCommand(first.getTree(), 'zh').tab('bun').props.onClick()
    assert.equal(backing.getItem(PM_KEY), 'bun')
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')

    // 较旧的 A(pnpm) storage 事件迟到：因为存储可读且当前值是 bun，绝不能退回 pnpm
    win.dispatchEvent({ type: 'storage', key: PM_KEY, oldValue: 'npm', newValue: 'pnpm', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'bun')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'bun')
    assert.equal(inspectCommand(first.getTree(), 'zh').displayedCommand, installCommand('button', 'bun'))
    assert.equal(inspectCommand(second.getTree(), 'en').displayedCommand, installCommand('dialog', 'bun'))
    inspectCommand(first.getTree(), 'zh').copyButton.props.onClick()
    inspectCommand(second.getTree(), 'en').copyButton.props.onClick()
    assert.deepEqual(copied.slice(-2), [installCommand('button', 'bun'), installCommand('dialog', 'bun')])

    // 场景 2：存储可读但已被删除或写成非法值，收到旧事件也不应回填过期事件值，应回落默认 npm
    backing.removeItem(PM_KEY)
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'pnpm', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'npm')

    backing.setItem(PM_KEY, 'invalid-pm')
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'yarn', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'npm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'npm')

    // 场景 3：仅当 getItem 抛出异常不可读时，才回退到合法的 event.newValue
    readable = false
    win.dispatchEvent({ type: 'storage', key: PM_KEY, newValue: 'pnpm', storageArea: storage })
    assert.equal(inspectCommand(first.getTree(), 'zh').activePm, 'pnpm')
    assert.equal(inspectCommand(second.getTree(), 'en').activePm, 'pnpm')
  } finally {
    first.unmount()
    second.unmount()
  }
})
