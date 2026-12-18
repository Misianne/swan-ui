// Executes only against the one-time site owned by --check-site. Input comes
// from checked-in contracts, never client requests or remote endpoints.
import { randomUUID } from 'node:crypto'
import { termsVersion } from '../../../prototype/src/community-store.mjs'
import { check as migrationMap } from '../migration-map/check.mjs'
import { siteReads } from '../migration-map/inventory.mjs'
import { popularActions } from './popular-actions.mjs'
import { boardActions } from './board-actions.mjs'
import { feedbackActions } from './feedback-actions.mjs'
import { deskActions } from './desk-actions.mjs'
import { publicationActions } from './publication-actions.mjs'
import { accountActions } from './account-actions.mjs'
import { curationActions } from './curation-actions.mjs'
import { generationActions } from './generation-actions.mjs'
import { operationsActions } from './operations-actions.mjs'

function check(value, code) {
  if (!value) throw Object.assign(new Error('Synthetic action comparison failed'), { code:'ACTION_' + code })
}

const keyOf = (path, action) => path + ' ' + action
const writeMethod = path => path.startsWith('/api/admin/') || ['/api/desk','/api/state'].includes(path)
  ? 'PATCH' : 'POST'

export function actionPlan({ routes, counts }) {
  const planned = new Map()
  for (const route of routes) for (const action of route.actions) {
    const { path, actionMethod } = route
    check(/^\/api\/(?:admin\/)?[a-z]+$/.test(path) && /^[a-z][a-zA-Z]+$/.test(action), 'NAME')
    check(actionMethod === writeMethod(path) && route.methods.includes(actionMethod), 'METHOD')
    const key = keyOf(path, action)
    check(!planned.has(key), 'DUPLICATE')
    const denied = path !== '/api/reset' ? 401 : action === 'temporary' ? 410 : 400
    planned.set(key, { path, action, denied })
  }
  check(planned.size === 148 && counts.actions === planned.size, 'COUNT')
  return planned
}

export function coverage(plan, denied, passed) {
  const routes = new Set()
  for (const [key,{path}] of plan) {
    check(denied.has(key), 'MISSING_REFUSAL')
    check(passed.has(key), 'MISSING_SUCCESS')
    routes.add(path)
  }
  check(plan.size===148 && denied.size===plan.size && passed.size===plan.size && routes.size===23, 'TOTAL')
  return { denied:denied.size, succeeded:passed.size, routes:routes.size }
}

export async function verifyActions({ site, owns }) {
  const port = typeof site === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(site)?.[1]
  check(port >= 1024 && port <= 65535 && !['4186','4196'].includes(port), 'ORIGIN')
  check(typeof owns==='function' && owns(site) === true, 'OWNERSHIP')
  const plan=actionPlan(migrationMap())
  const passed = new Set(), denied = new Set()
  const sessions = []
  let sequence = 0
  function client() {
    let cookie
    async function request(path, data, expected = 200, exchange = false) {
      const index = ++sequence
      check(owns(site) === true, 'STOPPED')
      const base = path.split('?')[0]
      check(/^\/api\/[a-zA-Z0-9/-]+$/.test(base) && !path.includes('#'), 'PATH')
      if (data?.action) check(plan.has(keyOf(base,data.action)), 'UNLISTED_' + index)
      const headers = { Origin:site, 'Sec-Fetch-Site':'same-origin' }
      const method = data === undefined ? 'GET' : writeMethod(base)
      if (data !== undefined) headers['Content-Type']='application/json'
      if (cookie) {
        headers.Cookie = cookie
        if (data !== undefined) headers['X-Swan-Account']=request.id
      }
      let response, body
      try {
        response = await fetch(site + path, {
          method, headers, body:JSON.stringify(data), signal:AbortSignal.timeout(12000),
          redirect:'error', credentials:'omit',
        })
        body = await response.json()
      } catch { check(false, 'RESPONSE_' + index) }
      check(response.status === expected, 'HTTP_' + index + '_' + response.status)
      const via = method === 'GET' && siteReads.includes(base) ? 'go' : 'node'
      check(response.headers.get('x-swan-handler') === via &&
        response.headers.get('content-type')?.split(';')[0] === 'application/json', 'HEADERS_' + index)
      const credentials = response.headers.getSetCookie()
      const login = base === '/api/login' || base === '/api/register'
      const logout = base === '/api/logout' || (base === '/api/account' &&
        (data?.action === 'password' || data?.action === 'close'))
      if (exchange) {
        check(!cookie && base === '/api/login' && expected === 200 &&
          body?.passwordChangeRequired === true && !body.user && !body.state, 'EXCHANGE_' + index)
      }
      check(credentials.length === Number(!exchange && (login || logout) && expected === 200), 'COOKIE_' + index)
      if (credentials.length) {
        const field = credentials[0]
        check(field.startsWith('swan_site_' + port + '=') && /;\s*HttpOnly\b/i.test(field) &&
          /;\s*SameSite=Strict\b/i.test(field) && /;\s*Path=\/api;/i.test(field), 'SESSION')
        if (login) {
          check(!cookie && typeof body?.user?.id === 'string' && /^[a-z0-9-]+$/i.test(body.user.id), 'USER')
          cookie = field.split(';')[0]
          request.id = body.user.id
          sessions.push(request)
        } else {
          check(logout && (base === '/api/logout' ? body.user === null : body.signedOut === true) &&
            /;\s*Max-Age=0\b/i.test(field), 'LOGOUT')
          // Leave the old session on this test client to verify revocation.
          request.ended = true
        }
      }
      if (expected >= 400) check(typeof body?.error === 'string' && body.error && !body.user &&
        !body.code && !body.items && !body.state, 'ERROR_' + index)
      if (data?.action) {
        const key = keyOf(base, data.action)
        if (expected === 200 && (cookie || base === '/api/reset')) passed.add(key)
        else if (expected === plan.get(key).denied && !cookie) denied.add(key)
      }
      return body
    }
    return request
  }
  const guest = client(), owner = client(), other = client()
  const policy = await guest('/api/policy')
  check(policy?.demo === true, 'ENVIRONMENT')
  for (const { path, action, denied:status } of plan.values()) {
    const result = await guest(path, { action }, status)
    check(Object.keys(result).length === 1, 'DENIED_' + sequence)
  }
  check(denied.size === plan.size, 'INCOMPLETE')
  try {
    const staff = await owner('/api/login', {preview:'operator'})
    check(staff.user.staff && staff.user.role==='owner','OWNER')
    const creator = await other('/api/login', {preview:'creator'})
    check(creator.user.staff === false && owner.id !== other.id, 'CREATOR')
    const settingsPath = '/api/admin/settings'
    const before = await owner(settingsPath)
    check(before.registration === false && !before.inviteOnly && !before.analytics,'SETTINGS')
    async function login(name,password) {
      const reader = client()
      await reader('/api/login',{name,password})
      return reader
    }
    async function register(name,password = randomUUID()) {
      const account = { name, password, consent:termsVersion }
      const reader = client()
      await guest('/api/register',account,403)
      await owner(settingsPath, {...before,registration:true,previousMode:'closed'})
      try {
        const result = await reader('/api/register',account)
        check(result.user.staff === false && ![owner.id,other.id].includes(reader.id), 'AUTHOR')
        return reader
      } finally {
        const restored = await owner(settingsPath,{...before,previousMode:'open'})
        check(restored.registration === false && !restored.analytics, 'RESTORE')
      }
    }
    const author = await register('联调新作者')
    const actors = { author, other, owner, guest, check, register, login, newClient:client }
    for (const run of [feedbackActions, deskActions, popularActions, boardActions, publicationActions,
      generationActions, accountActions, curationActions, operationsActions]) {
      await run(actors)
    }
    const { verifyVisibility } = await import('../visibility/site.mjs')
    await verifyVisibility(actors, site, owns)
  } finally {
    const outcomes=await Promise.allSettled(sessions.map(async account=>{
      if (!account.ended) await account('/api/logout',{})
      check((await account('/api/me')).user === null, 'REVOKED')
    }))
    check(outcomes.every(result=>result.status==='fulfilled'), 'SIGN_OUT')
  }
  return coverage(plan,denied,passed)
}
