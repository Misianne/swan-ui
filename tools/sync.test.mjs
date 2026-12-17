import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { checkMain, sync } from './sync.mjs'

const canonical = 'https://github.com/ithtelab/swan-ui.git'
const forkURL = 'git@github.com:contributor/swan-ui.git'
const upstreamURL = 'ssh://git@github.com/ITHteLab/swan-ui'

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'no-global') },
  }).trim()
}

function write(cwd, path, value) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true })
  writeFileSync(join(cwd, path), value)
}

function commit(cwd, file, value = file) {
  write(cwd, file, value)
  git(cwd, 'add', '-f', file)
  git(cwd, 'commit', '-m', 'edit ' + file)
  return git(cwd, 'rev-parse', 'HEAD')
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'swan-sync-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const official = join(dir, 'official')
  const fork = join(dir, 'fork')
  const cwd = join(dir, 'local')
  git(dir, 'init', '-b', 'main', official)
  function identity(path) {
    git(path, 'config', 'user.name', 'Sync Test')
    git(path, 'config', 'user.email', 'test@example.invalid')
    git(path, 'config', 'commit.gpgsign', 'false')
    git(path, 'config', 'core.hooksPath', 'unused-hooks')
  }
  identity(official)
  commit(official, '.gitignore', '*.local\n')
  const start = commit(official, 'initial')
  for (const path of [cwd, fork]) {
    git(dir, 'clone', official, path)
    identity(path)
  }
  const local = (...args) => git(cwd, ...args)
  local('remote', 'set-url', 'origin', forkURL)
  const calls = []
  const messages = []
  const options = {
    cwd, log: message => messages.push(message),
    transport(url) {
      calls.push(url)
      if (url === canonical || url === upstreamURL) return official
      assert.equal(url, forkURL)
      return fork
    },
  }
  function track() {
    git(fork, 'checkout', '-b', 'feature/test')
    const head = commit(fork, 'feature')
    local('fetch', fork, 'refs/heads/feature/test:refs/remotes/origin/feature/test')
    local('checkout', '-b', 'feature/test', '--track', 'origin/feature/test')
    return head
  }
  return { cwd, official, fork, start, local, calls, messages, options, track }
}

test('read-only check distinguishes unknown history, behind and current without fetching', async t => {
  const { local, official, options, calls } = fixture(t)
  local('remote', 'add', 'upstream', upstreamURL)
  const refs = local('show-ref')
  assert.match(await checkMain(options), /已包含/)
  const tip = commit(official, 'next')
  assert.match(await checkMain(options), /缺少提交历史/)
  assert.throws(() => local('cat-file', '-t', tip))
  local('fetch', '--no-write-fetch-head', official, 'main')
  assert.match(await checkMain(options), /落后官方 main 1 个提交/)
  assert.deepEqual(calls, [upstreamURL, upstreamURL, upstreamURL])
  assert.equal(local('show-ref'), refs)
  await assert.rejects(checkMain({ ...options, timeout: 0 }), /超时/)
  await assert.rejects(checkMain({ ...options, transport: () => join(official, 'missing') }), /读取远端失败/)
})

test('Fork-only clone fetches canonical main and prints lockfile instructions without installing', async t => {
  const { local, official, fork, options, calls, messages } = fixture(t)
  commit(fork, 'fork-only')
  commit(official, 'liquid-glass/pnpm-lock.yaml')
  const tip = commit(official, 'prototype/package-lock.json')
  await sync(options)
  assert.equal(local('rev-parse', 'HEAD'), tip)
  assert.deepEqual(calls, [canonical])
  assert.equal(local('remote', 'get-url', 'origin'), forkURL)
  assert.match(messages.join('\n'), /pnpm --dir liquid-glass install/)
  assert.match(messages.join('\n'), /npm ci --prefix prototype/)
  await sync(options)
  assert.equal(local('rev-parse', 'HEAD'), tip)
})

test('official origin beats an unrelated upstream, main can only fast-forward', async t => {
  const { local, official, cwd, options, calls } = fixture(t)
  local('remote', 'add', 'upstream', forkURL)
  local('remote', 'set-url', 'origin', canonical)
  await sync(options)
  const head = commit(cwd, 'local')
  commit(official, 'remote')
  await assert.rejects(sync(options), /main 已分叉/)
  assert.equal(local('rev-parse', 'HEAD'), head)
  assert.deepEqual(calls, [canonical, canonical])
})

test('a non-GitHub lookalike never supplies main or receives a connection', async t => {
  const { local, options, calls } = fixture(t)
  local('remote', 'set-url', 'origin', 'https://github.com.example.org/ithtelab/swan-ui.git')
  await assert.rejects(sync(options), /未识别来源/)
  assert.deepEqual(calls, [])
  local('remote', 'set-url', 'origin', forkURL)
  local('config', 'url.https://github.com/contributor/.insteadOf', 'https://github.com/ithtelab/')
  await assert.rejects(sync(options), /改写仓库地址/)
  await assert.rejects(checkMain(options), /改写仓库地址/)
  assert.deepEqual(calls, [])
})

test('feature merges cleanly, leaves local main and both servers untouched', async t => {
  const { local, official, fork, start, cwd, options } = fixture(t)
  local('checkout', '-b', 'feature/unpublished')
  const work = commit(cwd, 'my-work')
  const tip = commit(official, 'next')
  await sync(options)
  assert.equal(local('rev-parse', 'HEAD^1'), work)
  assert.equal(local('rev-parse', 'HEAD^2'), tip)
  assert.equal(local('rev-parse', 'main'), start)
  assert.equal(git(fork, 'rev-parse', 'HEAD'), start)
  assert.equal(git(official, 'rev-parse', 'HEAD'), tip)
  assert.equal(local('status', '--porcelain'), '')
})

test('fast-forwards a cloud-updated tracked PR before integrating newer main', async t => {
  const { local, official, fork, options, track } = fixture(t)
  track()
  commit(official, 'first')
  git(fork, 'fetch', official, 'main')
  git(fork, 'merge', '--no-edit', 'FETCH_HEAD')
  const cloud = git(fork, 'rev-parse', 'HEAD')
  const tip = commit(official, 'second')
  await sync(options)
  assert.equal(local('rev-parse', 'HEAD^1'), cloud)
  assert.equal(local('rev-parse', 'HEAD^2'), tip)
  assert.equal(local('rev-parse', '@{upstream}'), cloud)
  assert.equal(git(fork, 'rev-parse', 'HEAD'), cloud)
})

test('cloud and local divergence keeps both tips, gives a PowerShell-safe next step', async t => {
  const { cwd, local, fork, options, track } = fixture(t)
  track()
  const cloud = commit(fork, 'cloud')
  const head = commit(cwd, 'local')
  await assert.rejects(sync(options), /git merge '@\{upstream\}'/)
  assert.equal(local('rev-parse', 'HEAD'), head)
  assert.equal(local('rev-parse', '@{upstream}'), cloud)
})

test('when cloud already merged main the local branch lands on the exact PR head', async t => {
  const { local, official, fork, options, track } = fixture(t)
  track()
  commit(official, 'updated')
  git(fork, 'fetch', official, 'main')
  git(fork, 'merge', '--no-edit', 'FETCH_HEAD')
  await sync(options)
  assert.equal(local('rev-parse', 'HEAD'), git(fork, 'rev-parse', 'HEAD'))
})

test('edits made during network access prevent the merge and stay untouched', async t => {
  const { cwd, official, local, start, options } = fixture(t)
  commit(official, 'updated')
  options.transport = () => {
    write(cwd, 'initial', 'during fetch')
    return official
  }
  await assert.rejects(sync(options), /本地改动/)
  assert.equal(local('rev-parse', 'HEAD'), start)
  assert.equal(readFileSync(join(cwd, 'initial'), 'utf8'), 'during fetch')
})

test('conflict preflight does not partially apply an otherwise clean cloud fast-forward', async t => {
  const { local, fork, official, options, track } = fixture(t)
  const head = track()
  commit(fork, 'initial', 'cloud')
  commit(official, 'initial', 'main')
  await assert.rejects(sync(options), /预检失败/)
  assert.equal(local('rev-parse', 'HEAD'), head)
  assert.equal(local('status', '--porcelain'), '')
  assert.throws(() => local('rev-parse', '--verify', 'MERGE_HEAD'))
})

test('refuses detached HEAD, unfinished operations, untracked, staged and unstaged changes before fetch', async t => {
  const { cwd, start, local, options, calls } = fixture(t)
  local('checkout', '--detach')
  await assert.rejects(sync(options), /游离/)
  local('checkout', 'main')
  for (const file of ['MERGE_HEAD', 'rebase-merge/test', 'sequencer/test', 'BISECT_START']) {
    write(cwd, '.git/' + file, start + '\n')
    await assert.rejects(sync(options), /尚未完成/)
    rmSync(join(cwd, '.git', file.split('/')[0]), { recursive: true })
  }
  local('config', 'status.showUntrackedFiles', 'no')
  write(cwd, 'new', 'keep')
  await assert.rejects(sync(options), /未跟踪/)
  local('add', 'new')
  await assert.rejects(sync(options), /本地改动/)
  git(cwd, 'commit', '-m', 'added')
  write(cwd, 'new', 'unstaged')
  await assert.rejects(sync(options), /本地改动/)
  assert.equal(readFileSync(join(cwd, 'new'), 'utf8'), 'unstaged')
  assert.deepEqual(calls, [])
})

test('merge cannot overwrite ignored local files, even on a divergent feature', async t => {
  const { cwd, official, local, options } = fixture(t)
  local('checkout', '-b', 'feature')
  const work = commit(cwd, 'feature')
  write(cwd, 'config.local', 'keep')
  commit(official, 'config.local', 'remote')
  await assert.rejects(sync(options), /覆盖本地文件/)
  assert.equal(local('rev-parse', 'HEAD'), work)
  assert.equal(readFileSync(join(cwd, 'config.local'), 'utf8'), 'keep')
})
