import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Link,
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
} from '@tanstack/react-router'
import { transformWithOxc } from 'vite'
import { LOCALES, localeFromParam, localeParam, localizedPath } from '../src/site/i18n.ts'
import { UI } from '../src/site/ui.ts'

async function loadExactActive() {
  const source = readFileSync(new URL('../src/site/links.tsx', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, 'links.tsx', {
    jsx: { runtime: 'classic' },
  })
  return runInNewContext(
    code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nexactActive',
    { React, Link, localeParam },
  )
}

async function loadNotFound(LinkComponent = Link) {
  const exactActive = await loadExactActive()
  const source = readFileSync(new URL('../src/site/not-found.tsx', import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, 'not-found.tsx', {
    jsx: { runtime: 'classic' },
  })
  const GlassButton = ({ children }) => children
  return {
    exactActive,
    NotFound: runInNewContext(
      code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nNotFound',
      { React, Link: LinkComponent, GlassButton, localeParam, exactActive, UI },
    ),
  }
}

function parseAnchor(html) {
  const match = html.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/)
  assert.ok(match, `expected anchor tag in rendered HTML: ${html}`)
  const attrs = {}
  for (const [, name, value] of match[1].matchAll(/\s([^\s=]+)="([^"]*)"/g)) {
    attrs[name] = value
  }
  return { attrs, text: match[2] }
}

const expectedHome = {
  zh: '/',
  en: '/en',
  ko: '/ko',
  ja: '/ja',
  tr: '/tr',
}

function createSiteRouter(NotFound, locale, history) {
  const root = createRootRoute({
    notFoundComponent: () => React.createElement(NotFound, { locale }),
  })
  const localeLayout = createRoute({
    getParentRoute: () => root,
    path: '/{-$locale}',
    beforeLoad: ({ params }) => {
      const resolved = localeFromParam(params.locale)
      if (!resolved) throw notFound()
      return { locale: resolved }
    },
    component: Outlet,
  })
  const home = createRoute({
    getParentRoute: () => localeLayout,
    path: '/',
    component: () => React.createElement('main', null, 'home'),
  })
  const standalone404 = createRoute({
    getParentRoute: () => localeLayout,
    path: '/404',
    component: () => React.createElement(NotFound, { locale }),
  })
  return createRouter({
    routeTree: root.addChildren([localeLayout.addChildren([home, standalone404])]),
    history,
  })
}

test('五语 404 页面的返回首页链接精确指向原语言首页且不标记 aria-current', async () => {
  const { NotFound } = await loadNotFound()

  for (const locale of LOCALES) {
    for (const suffix of ['/missing-page', '/404']) {
      const missingPath = localizedPath(suffix, locale)
      const router = createSiteRouter(
        NotFound,
        locale,
        createMemoryHistory({ initialEntries: [missingPath] }),
      )
      await router.load()

      const html = renderToStaticMarkup(React.createElement(RouterProvider, { router }))
      const { attrs, text } = parseAnchor(html)

      assert.equal(attrs.href, expectedHome[locale], `${locale} (${missingPath}) href`)
      assert.equal(text, UI[locale].notFound.home, `${locale} (${missingPath}) label`)
      assert.equal(attrs['aria-current'], undefined, `${locale} (${missingPath}) should not set aria-current`)
      assert.equal(attrs['data-status'], undefined, `${locale} (${missingPath}) should not mark active`)
    }
  }
})

test('五语 404 返回首页链接保留整页回跳策略，进入首页后浏览器后退可恢复原错误地址', async () => {
  const captured = []
  const SpyLink = (props) => {
    captured.push(props)
    return React.createElement(Link, props)
  }
  const { NotFound, exactActive } = await loadNotFound(SpyLink)

  for (const locale of LOCALES) {
    const missingPath = localizedPath('/missing-page', locale)
    const homePath = expectedHome[locale]
    const history = createMemoryHistory({ initialEntries: [missingPath] })
    const router = createSiteRouter(NotFound, locale, history)
    await router.load()
    renderToStaticMarkup(React.createElement(RouterProvider, { router }))

    const linkProps = captured.at(-1)
    assert.equal(linkProps.reloadDocument, true, `${locale} keeps reloadDocument`)
    assert.deepEqual(linkProps.activeOptions, exactActive, `${locale} passes exactActive`)

    history.push(homePath)
    await router.load()
    assert.equal(router.state.location.pathname, homePath, `${locale} navigates to home`)

    history.back()
    await router.load()
    assert.equal(router.state.location.pathname, missingPath, `${locale} history.back restores missing URL`)
  }
})
