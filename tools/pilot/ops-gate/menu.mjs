import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { canOpenQueue, canHandleQueue } from '../../../liquid-glass/src/site/ops/operations-access.ts'
import { routes } from '../roadmap/routes.mjs'

const { parse } = createRequire(new URL('../../../prototype/package.json', import.meta.url))('@babel/parser')

// The two menu filters are private TSX bindings. Evaluate their checked-in
// declarations, including the component's actual groups filter, without
// mounting the rest of the site or maintaining another permission catalog.
function selectors(file, component, names) {
  const source = readFileSync(new URL('../../../liquid-glass/src/site/ops/' + file, import.meta.url), 'utf8')
  const { program } = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] })
  const top = program.body.map(node => node.type === 'ExportNamedDeclaration' ? node.declaration : node)
  const view = top.find(node => node?.type === 'FunctionDeclaration' && node.id.name === component)
  const declarations = [...top, ...view.body.body].filter(node => node?.type === 'VariableDeclaration')
  return names.map(name => {
    const selected = declarations.filter(node => node.declarations.some(binding => binding.id.name === name))
    assert.equal(selected.length, 1, component + ' ' + name)
    return source.slice(selected[0].start, selected[0].end)
  }).join('\n')
}

const dashboard = selectors('admin.tsx', 'Dashboard', ['legacyEditorPermissions', 'isOwner', 'isStaff',
  'permissionsOf', 'can', 'canAny', 'navigation', 'allowed', 'owner', 'permissions', 'groups'])
const platform = selectors('platform.tsx', 'Platform', ['sections', 'permitted', 'groups'])
const visible = runInNewContext(stripTypeScriptTypes(`user => {
  ${dashboard}
  const main = groups.flatMap(group => group.items)
  const child = props => {
    ${platform}
    return groups.flatMap(group => group.items.map(entry => entry[0]))
  }
  return { main, child: main.includes('manage') ? child({ owner, permissions }) : [] }
}`))

const primary = ['overview', 'analytics', 'review', 'manage', 'resources', 'quality', 'roles', 'users', 'audit', 'settings']
const secondary = ['today', 'feedback', 'curate', 'channels', 'picks', 'features', 'recommend',
  'badges', 'cases', 'readiness', 'delivery', 'business']
const expected = {
  owner: primary,
  editor: primary.filter(key => !['users', 'settings'].includes(key)),
  reviewer: primary.filter(key => !['users', 'settings', 'audit'].includes(key)),
  finance: ['overview', 'analytics', 'manage', 'roles'],
  support: ['overview', 'analytics', 'manage', 'quality', 'roles'],
  auditor: primary.filter(key => !['users', 'settings'].includes(key)),
  member: [],
}

export async function compareMenu(role, client, member) {
  const { user } = await client.call('me')
  const { main, child } = visible(user)
  assert.deepEqual(Array.from(main), expected[role], role)
  if (role === 'owner') assert.deepEqual(Array.from(child), secondary)
  const map = {
    overview: main.includes('overview'), engagement: main.includes('analytics'),
    roles: main.includes('roles'), users: main.includes('users'), member: main.includes('users'),
    settings: main.includes('settings'), invitations: main.includes('settings'), health: child.includes('readiness'),
  }
  for (const key of ['resources', 'quality', 'review', 'audit']) map[key] = main.includes(key)
  for (const key of secondary.filter(key => !['channels', 'picks'].includes(key))) map[key] = child.includes(key)
  assert.equal(child.includes('channels'), map.curate)
  assert.equal(child.includes('picks'), map.curate)
  assert.deepEqual(Object.keys(map).sort(), routes.filter(r => r.path.startsWith('/api/admin/') &&
    r.methods.includes('GET')).map(r => r.path.split('/').at(-1)).sort())
  for (const [key, allowed] of Object.entries(map)) {
    const suffix = key === 'member' ? '?id=' + member.id : key === 'roles' ? '?view=self' : ''
    const data = await client.call('admin/' + key + suffix, undefined, allowed ? 200 : 403)
    if (key === 'roles' && allowed) {
      assert.equal(data.self.id, user.id)
      assert.equal(data.canReadDirectory, ['owner', 'auditor'].includes(role))
      await client.call('admin/roles?view=staff', undefined, data.canReadDirectory ? 200 : 403)
    }
  }
  if (role !== 'member') {
    const access = { owner: role === 'owner', permissions: user.permissions }
    for (const [key, route, actors] of [
      ['cases', 'cases', ['owner', 'editor', 'reviewer']],
      ['works', 'review', ['owner', 'editor', 'reviewer']],
      ['feedback', 'feedback', ['owner', 'editor', 'support']],
      ['refunds', 'business', ['owner', 'finance']],
    ]) {
      assert.equal(canOpenQueue(access, key), map[route])
      assert.equal(canHandleQueue(access, key), actors.includes(role))
    }
  }
}
