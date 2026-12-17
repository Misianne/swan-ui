import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startDemo } from '../prototype/demo/admin.mjs'
import { devReady } from './dev-ready.mjs'
import { checkMain } from './sync.mjs'

const root = resolve(import.meta.dirname, '../liquid-glass')
const host = '127.0.0.1'
const port = 4173
const origin = 'http://' + host + ':' + port
process.chdir(root)
// Resolve the web project's own Vite, independently of global installations.
const web = createRequire(resolve(root, 'package.json'))
const { createServer } = await import(pathToFileURL(web.resolve('vite')))
let vite
const api = await startDemo({ developmentReady: () => devReady(vite, root) })
const target = 'http://' + host + ':' + api.address().port
process.env.SWAN_PUBLIC_ORIGIN = origin

async function stop() {
  api.close()
  await vite?.close()
}

try {
  vite = await createServer({
    root,
    envDir: false,
    configLoader: 'bundle',
    plugins: [{
      name: 'swan-local-api',
      enforce: 'pre',
      configureServer(server) {
        // Reserve these routes before Nitro's page renderer handles them.
        for (const path of ['/api', '/preview-assets', '/mcp']) {
          server.middlewares.use(path, (req, res, next) => {
            if (req.headers.host !== host + ':' + port ||
                (req.headers.origin !== undefined && req.headers.origin !== origin)) {
              res.writeHead(403).end()
              return
            }
            if (req.headers.origin) req.headers.origin = target
            const demo = req.headers.cookie?.split(/;\s*/).find(item => item.startsWith('swan_demo='))
            if (demo) req.headers.cookie = demo
            else delete req.headers.cookie
            delete req.headers.authorization
            next()
          })
        }
      },
    }],
    server: {
      host, port, strictPort: true, cors: false,
      proxy: { '^/(api/|preview-assets/|mcp(?:[?]|$))': { target, changeOrigin: true } },
    },
  })
  await vite.listen()
  // Initializing Vite can block the event loop longer than the Git timeout.
  // Start the clock once the local service can already handle requests.
  void checkMain().then(
    message => console.log('[sync] ' + message),
    error => console.warn('[sync] 未能检查官方 main。' + error.message + ' 可继续本地开发。'),
  )
  console.log('天鹅 UI · 仅本机演示，重启重置数据')
  for (const path of ['/', '/components', '/community', '/dashboard', '/admin']) console.log('  ' + origin + path)
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  await stop()
  throw error
}
