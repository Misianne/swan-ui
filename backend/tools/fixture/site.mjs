// Only the explicit synthetic site commands import this file.
// The Go child never receives a session or a database path for the demo app.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { startDemo } from '../../../prototype/demo/admin.mjs';
import { manifest } from '../../../tools/pilot/gallery/manifest.mjs';
import { createPublisher, published } from './publisher.mjs';
import { studioProcesses } from './studio-process.mjs';

const host = '127.0.0.1';
function base(port) { return 'http://' + host + ':' + port; }

async function stop(server) {
  if (server?.listening) {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
}

export async function startSite(writer, actionChecks = false) {
  let project;
  const catalogRecord = manifest();
  const catalog = JSON.stringify(catalogRecord);
  const key = randomBytes(32).toString('hex');
  const studio = studioProcesses();
  const siteBridge = {
    compiler:studio.compiler, attach(read) { project = read; },
    // Keep manual sync offline too. No imported data, network, or user URLs.
    async directory(id) {
      if (!actionChecks || id !== 'shadcn') throw new Error('No synthetic directory');
      return [{source:'https://ui.shadcn.com/docs/components/radix/swan-check-local',
        title:'Swan Check Local',category:'buttons',note:''}];
    },
    mockGeneration: actionChecks,
  };
  let demo;
  try { demo = await startDemo({ siteBridge }); }
  catch (error) { await studio.close(); throw error; }
  const publisher = createPublisher(writer, () => project({ published }));
  const feed = createServer({ requestTimeout: 4000, headersTimeout: 3000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' || req.headers.host !== host + ':' + req.socket.localPort ||
      req.headers['x-swan-demo-key'] !== key || req.headers.origin || req.headers.cookie ||
      !['/manifest', '/state'].includes(req.url)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const data = req.url === '/manifest' ? catalog : JSON.stringify(await publisher.current());
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(data);
    } catch {
      res.writeHead(503).end();
    }
  });
  async function close() {
    await Promise.all([stop(demo), stop(feed), studio.close()]);
  }

  try {
    assert.equal(typeof project, 'function');
    await publisher.current();
    feed.listen(0, host);
    await once(feed, 'listening');
    const config = { key, node: demo.address().port, feed: feed.address().port };
    return {
      config, close,
      async benchmark(port, stop) {
        assert(!actionChecks);
        assert(!siteBridge.port && Number.isInteger(port) && port > 0 && port <= 65535);
        siteBridge.port = port;
        const { benchmarkGallery } = await import('./benchmark.mjs');
        const report = await benchmarkGallery(port, config.node, {
          pageSize: catalogRecord.data.pageSize, manifestSha256: catalogRecord.sha256, stop,
        });
        console.log(JSON.stringify(report));
        assert(report.passed, 'Gallery benchmark request failure');
      },
      async verify(port) {
        assert(!siteBridge.port && Number.isInteger(port) && port > 0 && port <= 65535);
        siteBridge.port = port;
        const site = base(port), upstream = base(config.node);
        await verifySite(site, upstream, base(config.feed));
        if (actionChecks) {
          const { verifyPages } = await import('../../../tools/pilot/site/pages.mjs');
          await verifyPages(site, upstream);
          const { verifyRuntime } = await import('../../../tools/pilot/runtime-gate/site.mjs');
          await verifyRuntime(site, upstream);
          const { verifyRoutes } = await import('../../../tools/pilot/site/routes.mjs');
          await verifyRoutes({ site, upstream, verifySession: () => session(site) });
          const { verifyStudio } = await import('../../../tools/pilot/site/studio.mjs');
          await verifyStudio({site,stats:studio.stats});
          console.log('Studio passed. Child compilation, cache scope, diagnostics, edits and sign-out verified.');
          const { verifyActions } = await import('../../../tools/pilot/site/actions.mjs');
          const actions = await verifyActions({ site, owns: candidate => actionChecks && demo.listening &&
            feed.listening && candidate === base(siteBridge.port) && demo.address().port === config.node });
          console.log('Actions passed. %d refusals, %d distinct successes across %d routes. Synthetic accounts only.',
            actions.denied, actions.succeeded, actions.routes);
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

function get(url, options = {}) {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), ...options });
}
function check(ok, code) {
  if (!ok) throw Object.assign(new Error('Site comparison failed'), { code });
}
async function session(site) {
  // Only this freshly created synthetic site can mint the temporary session.
  const headers = { Origin:site, 'Sec-Fetch-Site':'same-origin', 'Content-Type':'application/json' };
  const login = await get(site + '/api/login', {method:'POST', headers, body:JSON.stringify({preview:'creator'})});
  const cookies = login.headers.getSetCookie();
  check(login.ok && cookies.length===1 && cookies[0].startsWith('swan_site_'+new URL(site).port+'=') &&
    /;\s*HttpOnly/i.test(cookies[0]), 'SITE_LOGIN');
  const {user} = await login.json();
  check(!!user?.id, 'SITE_CREATOR');
  headers.Cookie = cookies[0].split(';')[0];
  const me = async () => {
    const response = await get(site + '/api/me', {headers});
    check(response.ok && response.headers.get('x-swan-handler')==='node','SITE_ME');
    return (await response.json()).user;
  };
  check((await me())?.id===user.id, 'SITE_SESSION');
  const other = await get(site + '/api/me', {headers:{Cookie:headers.Cookie.replace(/^swan_site_\d+=/,'swan_demo=')}});
  check(other.ok && (await other.json()).user===null, 'SITE_COOKIE_SCOPE');
  headers['X-Swan-Account'] = user.id;
  const logout = await get(site + '/api/logout', {method:'POST', headers, body:'{}'});
  check(logout.ok && logout.headers.get('x-swan-handler')==='node' && (await logout.json()).user===null &&
    await me()===null, 'SITE_LOGOUT');
}
async function verifySite(site, upstream, feed) {
  const denied = await get(feed + '/state');
  check(denied.status === 403, 'SITE_PRIVATE_PROJECTION');
  await denied.body.cancel();
  for (const path of ['/', '/dashboard', '/admin']) {
    const home = await get(site + path);
    check(home.ok && home.headers.get('x-swan-handler') === 'node' &&
      (await home.text()).includes('name="swan-site-demo"'), 'SITE_HTML');
  }
  const policy = await get(site + '/api/policy');
  check(policy.ok && (await policy.json()).demo === true, 'SITE_POLICY');
  const pages = [
    '/api/roadmap', '/api/gallery', '/api/gallery?page=2', '/api/gallery?sort=latest',
    '/api/gallery?sort=popular', '/api/gallery?group=21st&preview=1', '/api/gallery?page=0',
    '/api/gallery?group=glass', '/api/gallery?page=1&page=2&category=invalid',
    '/api/popular', '/api/popular?days=7&kind=site&group=invalid&page=0&limit=1&limit=0&extra=%zz',
  ];
  let nodeRank;
  for (const [i, path] of pages.entries()) {
    const popular = path.split('?')[0] === '/api/popular';
    const options = popular ? { headers:{ 'Accept-Encoding':'gzip' } } : {};
    const [go, node] = await Promise.all([get(site + path, options), get(upstream + path, options)]);
    check(go.status === node.status && go.headers.get('x-swan-handler') === 'go' &&
      go.headers.get('cache-control') === 'no-store' && go.headers.get('x-content-type-options') === 'nosniff',
      'SITE_STATUS_' + i);
    for (const name of ['x-frame-options', 'referrer-policy', 'cross-origin-resource-policy',
      'origin-agent-cluster', 'x-permitted-cross-domain-policies', 'x-xss-protection', 'permissions-policy']) {
      check(go.headers.has(name) && go.headers.get(name)===node.headers.get(name), 'SITE_HEADERS_' + i);
    }
    if (popular) {
      check(!node.headers.has('x-swan-handler'), 'SITE_POPULAR_UPSTREAM');
      for (const { status, headers } of [go, node]) {
        check(status === 200 && headers.get('content-type') === 'application/json; charset=utf-8' &&
          headers.get('cache-control') === 'no-store' && !headers.has('set-cookie') &&
          !headers.has('content-encoding') && !headers.has('vary'), 'SITE_POPULAR_HEADERS');
      }
    }
    const [a,b] = await Promise.all([go.json(), node.json()]);
    if (popular) {
      // Compare ordered IDs directly, including the unfiltered Node baseline.
      check([a,b].every(ids => Array.isArray(ids) &&
        ids.every(id => typeof id === 'string' && id.length > 0)), 'SITE_POPULAR_IDS');
      nodeRank ??= b;
      check(isDeepStrictEqual(b, nodeRank), 'SITE_POPULAR_QUERY');
    } else if (Number.isInteger(a.refreshIn) && Number.isInteger(b.refreshIn)) {
      check(Math.abs(a.refreshIn - b.refreshIn) < 2000, 'SITE_REFRESH');
      delete a.refreshIn;
      delete b.refreshIn;
    }
    check(isDeepStrictEqual(a,b), 'SITE_DATA_' + i);
  }
  const llms = await get(site + '/llms.txt');
  check(llms.ok && !(await llms.text()).includes(upstream + '/'), 'SITE_LINKS');
  for (const path of ['/api/gallery', '/api/popular']) {
    const methods = await get(site + path, {method:'POST', headers:{ Origin:site }});
    check(methods.status === 405 && methods.headers.get('x-swan-handler') === 'node', 'SITE_METHOD');
    await methods.body.cancel();
  }
  console.log('Site comparison passed. Go roadmap, gallery and popular IDs, Node pages, policy and method handling.');
}
