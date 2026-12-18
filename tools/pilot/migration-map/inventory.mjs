// A reviewed allocation, deliberately independent of index.v1.json. Do not
// derive the methods or actions here from the contract being checked.
const call = (client, file, marker) => ({ client, file, marker })
const web = (file, marker) => call('web', 'liquid-glass/src/site/' + file, marker)
const admin = (file, marker) => call('admin', 'liquid-glass/src/site/ops/' + file + '.tsx', marker)
const generated = file => call('generated-url', 'prototype/src/' + file + '.mjs')
const cli = call('cli', 'integrations/swan-ai-cli/src/core.mjs')
const vscode = call('vscode', 'integrations/swan-ai-vscode/lib/api.cjs')
const split = value => value ? value.split(' ') : []
function route(domain, path, methods, callers, actions = '') {
  return { domain, path, methods: split(methods), actions: split(actions), callers: [callers].flat() }
}

// Call sites are representative. A marker identifies a dynamic route segment
// or an admin page passed to useDesk. Tests are labelled as such.
export const routes = [
  route('status', '/api/roadmap', 'GET', call('test', 'tools/pilot/roadmap/compare.mjs')),
  route('status', '/api/health', 'GET HEAD', call('probe', 'compose.yaml')),
  route('status', '/api/upstream/liquid-glass', 'GET', web('changelog.tsx')),

  route('catalog', '/api/publication', 'GET', web('publication.tsx')),
  route('catalog', '/api/gallery', 'GET', web('collection/browse.ts')),
  route('catalog', '/api/discover', 'GET', web('space/discovery.ts')),
  route('catalog', '/api/related', 'GET', web('collection/related.tsx')),
  route('catalog', '/api/popular', 'GET', web('collection/search-source.ts')),
  route('catalog', '/api/charts', 'GET', web('space/community.tsx')),
  route('catalog', '/api/features/:id/:lang.jpg', 'GET HEAD', admin('features')),
  route('catalog', '/api/21st', 'GET', web('collection/snapshot.ts')),
  route('catalog', '/api/21st/visual', 'GET', web('collection/search-image.tsx')),
  route('catalog', '/api/21st/tiles', 'GET', web('collection/snapshot-preview.tsx')),
  route('catalog', '/api/21st/:id', 'GET', web('collection/snapshot-detail.tsx')),
  route('catalog', '/api/21st/:id/image', 'GET', web('collection/snapshot-preview.tsx', '/image')),
  route('catalog', '/api/21st/:id/tile/:tag.webp', 'GET', web('collection/browse.ts', '/tile/')),
  route('catalog', '/api/sites', 'GET', web('collection/motion-sites.tsx')),
  route('catalog', '/api/sites/:id', 'GET', web('collection/motion-sites.tsx')),
  route('catalog', '/api/sites/:id/source', 'GET', web('collection/motion-sites.tsx', '/source')),

  route('preview', '/api/21st/:id/preview', 'GET', web('collection/snapshot-preview.tsx', '/preview')),
  route('preview', '/api/sites/:id/html', 'GET', web('collection/site-preview.tsx', '/html')),
  route('preview', '/api/sites/:id/concept', 'GET', web('collection/site-preview.tsx', '/concept')),
  route('preview', '/api/studio/preview', 'POST', web('space/editor.tsx')),
  route('preview', '/api/showcase/:id/preview', 'GET HEAD', web('space/collections.tsx', '/preview')),
  route('preview', '/preview-assets/:key.:format', 'GET HEAD', generated('preview-assets')),
  route('preview', '/preview-assets/hdri/:name.hdr', 'GET HEAD', generated('preview-bundle')),

  route('ai', '/api/ai/access', 'GET', web('ai-handoff/index.tsx')),
  route('ai', '/api/ai/overview', 'GET', [web('swan-ai.tsx'), cli, vscode]),
  route('ai', '/api/ai/search', 'GET', [web('swan-ai.tsx'), cli, vscode]),
  route('ai', '/api/ai/item', 'GET', [web('ai-handoff/handoff.ts'), cli, vscode]),
  route('ai', '/api/ai/file', 'GET', [web('ai-handoff/handoff.ts'), cli]),
  route('ai', '/mcp', 'POST', [call('mcp', 'prototype/src/ai-api.mjs'), web('swan-ai.tsx')]),

  route('session', '/api/login', 'POST', [web('sign-in.tsx'), admin('admin')]),
  route('session', '/api/register', 'POST', web('sign-in.tsx')),
  route('session', '/api/logout', 'POST', [web('space/workspace.tsx'), admin('admin')]),
  route('session', '/api/me', 'GET', [web('account.tsx'), call('admin', 'liquid-glass/src/site/ops/session-state.ts')]),
  route('session', '/api/admin/invitations', 'GET PATCH', admin('invitations'), 'issue revoke'),
  route('session', '/api/admin/users', 'GET PATCH', admin('tables', "'users'")),
  route('session', '/api/admin/roles', 'GET PATCH', admin('roles')),

  route('account', '/api/policy', 'GET', web('space/legal.tsx')),
  route('account', '/api/reset', 'POST', [web('space/security.tsx'), web('space/temporary-login.ts')],
    'cancelClose cancelCloseCode recover request reset temporary'),
  route('account', '/api/account', 'GET POST', [web('space/security.tsx'), web('space/recovery.tsx')],
    'bind bindCode close closeCode consent export password recoveryKey revokeKey'),
  route('account', '/api/admin/delivery', 'GET PATCH', admin('commercial', "'delivery'"), 'policy smtp test'),
  route('account', '/api/admin/member', 'GET PATCH', admin('member-account'), 'authorize cancel send signOut temporary'),

  route('desk', '/api/state', 'PATCH', web('account.tsx')),
  route('desk', '/api/desk', 'GET PATCH', [web('space/workspace.tsx'), web('ai-handoff/account-import.ts')],
    'clear deleteFolder file forget newFolder pause rename save unsave'),
  route('boards', '/api/board', 'GET', web('space/project-board-public.tsx')),
  route('boards', '/api/boards', 'GET POST', [web('space/project-board-editor.tsx'), web('ai-handoff/account-import.ts')],
    'arrange create delete duplicate export itemAdd itemMove itemRemove itemSave itemsRemove save sectionAdd sectionOrder sectionRemove sectionSave share unshare'),

  route('social', '/api/creator', 'GET', web('space/community.tsx')),
  route('social', '/api/avatar/:id', 'GET HEAD', generated('creator-network')),
  route('social', '/api/profile-cover/:id', 'GET HEAD', generated('creator-network')),
  route('social', '/api/network', 'GET POST', [web('space/profile.tsx'), web('collection/community-social.tsx')],
    'album apply collectionRemove collectionSave comment deleteComment editComment entrySubmit entryWithdraw follow hideComment profile react removeAlbum reportComment restoreComment'),
  route('social', '/api/inbox', 'GET POST', web('space/personal.tsx'), 'delete read readAll'),
  route('social', '/api/admin/badges', 'GET PATCH', admin('trust', "'badges'"), 'approve reject revoke'),

  route('studio', '/api/community', 'GET', [web('space/community.tsx'), web('space/lab-frame.tsx')]),
  route('studio', '/api/studio', 'GET POST', [web('space/editor.tsx'), web('space/lab-history.tsx')],
    'delete history report save submit unpublish withdraw'),
  route('studio', '/api/showcase/:id/cover', 'GET HEAD', web('collection/site-card.tsx', '/cover')),
  route('studio', '/api/showcase/:id/draft', 'GET HEAD', web('space/editor.tsx', '/draft')),
  route('studio', '/api/admin/review', 'GET PATCH', admin('review'), 'approve hide reject resolve'),
  route('generation', '/api/generation', 'GET POST', web('space/generation.tsx'), 'cancel confirm reject start'),

  route('metrics', '/api/visit', 'POST', web('publication.tsx')),
  route('metrics', '/api/engagement', 'POST', web('activity.ts')),
  route('metrics', '/api/work-event', 'POST', web('space/creator-activity.ts')),
  route('metrics', '/api/insights', 'GET', web('space/creator-insights.tsx')),
  route('metrics', '/api/admin/overview', 'GET', admin('analytics')),
  route('metrics', '/api/admin/engagement', 'GET', admin('engagement')),

  route('operations', '/api/admin/audit', 'GET', admin('tables', "'audit'")),
  route('operations', '/api/admin/health', 'GET PATCH', call('test', 'prototype/tests/security-boundaries.test.mjs')),
  route('operations', '/api/admin/readiness', 'GET PATCH', admin('operations-center', "'readiness'")),
  route('operations', '/api/admin/today', 'GET', admin('operations-center')),
  route('operations', '/api/admin/settings', 'GET PATCH', admin('admin')),
  route('operations', '/api/admin/quality', 'GET PATCH', admin('quality'), 'assign batch defer note reopen resolve scan'),

  route('publishing', '/api/admin/resources', 'GET PATCH', admin('tables', "'resources'")),
  route('publishing', '/api/admin/curate', 'GET PATCH', admin('curation', "'curate'"),
    'batch candidate challengeSave challengeState channel collectionReview commentModerate commentReportReview entryReview inspect omit pick reopen submit sync unpick workReportReview'),
  route('publishing', '/api/admin/features', 'GET PATCH', admin('features', "'features'"), 'draft pause remove schedule'),
  route('publishing', '/api/admin/recommend', 'GET PATCH', admin('recommend'), 'hide pin policy restore'),
  route('support', '/api/feedback', 'GET POST', web('space/feedback.tsx'), 'close create follow'),
  route('support', '/api/rights', 'GET POST', web('space/security.tsx'), 'withdraw'),
  route('support', '/api/admin/cases', 'GET PATCH', admin('trust', "'cases'"), 'answer hide reject restore'),
  route('support', '/api/admin/feedback', 'GET PATCH', call('admin', 'liquid-glass/src/site/space/feedback.tsx'),
    'accept claim release reply resolve'),
  route('commerce', '/api/market', 'GET POST', web('space/wallet.tsx'),
    'cancel order pay planOrder planQuote quote refund reprice withdraw'),
  route('commerce', '/api/admin/business', 'GET PATCH', admin('commercial', "'business'"),
    'approve campaign couponSave couponToggle deny settings'),
]

export const mcp = {
  methods: ['initialize', 'server/discover', 'ping', 'tools/list', 'tools/call'],
  tools: ['swan_overview', 'swan_search', 'swan_get'],
}

// These listeners have a different scope, even when a literal path matches.
export const isolated = [
  { scope: 'internal', path: '/livez', methods: ['GET', 'HEAD'] },
  { scope: 'internal', path: '/readyz', methods: ['GET', 'HEAD'] },
  { scope: 'pilot', path: '/api/roadmap', methods: ['GET'] },
  { scope: 'pilot', path: '/pilot/catalog', methods: ['GET'] },
  { scope: 'pilot', path: '/pilot/preview/:id', methods: ['POST'] },
]

// The local site rehearsal shares paths with the legacy app. A request that
// traverses Go but still executes in Node is counted as Node, once.
export const siteReads = ['/api/gallery', '/api/popular', '/api/roadmap']

// Do not start a second scheduler. Each source task needs an explicit
// disposition even if this demo never starts it.
export const siteTasks = {
  disabled: ['development upstream poll', 'verification delivery', 'due source sync',
    'local archive watcher', 'mock job expiry'],
  offline: ['21st import', 'MotionSites import', 'tile rendering', 'media cache warmup',
    'static site build', 'machine-readable files', 'paired backup', 'signed restore'],
  node: ['pending deletion sweep', 'compile queue', 'site preview queue', 'page retention',
    'creator retention', 'order expiry', 'share metadata'],
}

// Sources for non-HTTP work. These are references, never imported or run.
export const tasks = [
  ['status', 'development upstream poll', 'prototype/src/upstream-monitor.mjs', 'schedule(check,day)'],
  ['account', 'pending deletion sweep', 'prototype/src/member-life.mjs', 'scheduleSweep'],
  ['account', 'verification delivery', 'prototype/src/member-mail.mjs', 'sendMail'],
  ['publishing', 'due source sync', 'prototype/src/curation.mjs', 'runDaily'],
  ['catalog', 'local archive watcher', 'prototype/src/snapshot-inbox.mjs', 'watchInbox'],
  ['catalog', '21st import', 'prototype/src/snapshot-store.mjs', 'import.meta.main'],
  ['catalog', 'MotionSites import', 'prototype/src/motion-store.mjs', 'import.meta.main'],
  ['catalog', 'tile rendering', 'prototype/src/render-tiles.mjs', 'mediaStore'],
  ['preview', 'media cache warmup', 'prototype/src/cache-previews.mjs', 'mediaStore()'],
  ['preview', 'compile queue', 'prototype/src/compile-service.mjs', 'workerPool'],
  ['preview', 'site preview queue', 'prototype/src/site-preview.mjs', 'createCompilationLane'],
  ['generation', 'mock job expiry', 'prototype/src/generation.mjs', 'job.deadline'],
  ['metrics', 'page retention', 'prototype/src/traffic.mjs', 'cleanup'],
  ['metrics', 'creator retention', 'prototype/src/creator-insights.mjs', 'cleanup'],
  ['commerce', 'order expiry', 'prototype/src/demo-commerce.mjs', 'expire(now)'],
  ['pages', 'static site build', 'liquid-glass/scripts/file-build.mjs', 'dashboard.html'],
  ['pages', 'machine-readable files', 'liquid-glass/scripts/ai-files.ts', 'robots.txt'],
  ['pages', 'share metadata', 'prototype/src/community-share.mjs', 'withCommunityLinks'],
  ['recovery', 'paired backup', 'prototype/src/paired-backup.mjs', 'pairedBackup'],
  ['recovery', 'signed restore', 'deploy/backup-center.mjs', 'verifyManifestSignature'],
].map(([domain, name, file, marker]) => ({ domain, name, file, marker }))

// Published file families, separate from the JSON contract. :locale? is
// absent for zh, or one of en, ja, ko and tr. The build determines the
// concrete slugs, redirects and optional film assets for each release.
export const pages = [
  ['prerender', 'liquid-glass/vite.config.ts', 'prerender', [
    '/', '/docs', '/docs/:slug', '/ai/:document', '/changelog', '/sponsors', '/404',
    '/sites', '/community', '/privacy', '/copyright', '/components', '/components/21st',
    '/components/:slug', '/inspiration', '/inspiration/:slug',
  ].map(path => '/:locale?' + (path === '/' ? '' : path))],
  ['machine-readable', 'liquid-glass/scripts/ai-files.ts', 'llms-full.txt', [
    '/robots.txt', '/llms.txt', '/llms-full.txt', '/:locale?/docs/:slug.md',
    '/:locale?/changelog.md', '/ai-text/:locale/:document.md', '/r/:item.json',
  ]],
  ['dynamic SEO', 'prototype/server.mjs', 'sharingHead', [
    '/sitemap.xml', '/:locale?/community?item', '/:locale?/community?author',
    '/:locale?/community?tab=picks&feature', '/:locale?/components/21st?item',
  ]],
  ['distribution', 'prototype/server.mjs', 'publishedSite', [
    '/index.html', '/admin', '/dashboard', '/dashboard/', '/dashboard.html',
    '/legacy.html', '/assets/*', '/film/*', '/*.html', '/*/', '/:public-file',
  ]],
].map(([name, file, marker, families]) => ({ domain: 'pages', name, file, marker, families, methods: ['GET', 'HEAD'] }))
