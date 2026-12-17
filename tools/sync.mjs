import { execFile } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const root = resolve(import.meta.dirname, '..')
const official = 'https://github.com/ithtelab/swan-ui.git'
const github = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([\w-]+)\/swan-ui(?:\.git)?\/?$/i
const pending = [
  'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'BISECT_START',
  'rebase-apply', 'rebase-merge', 'sequencer', 'index.lock', 'BISECT_LOG', 'SQUASH_MSG',
]

function repository(cwd, signal) {
  return async function git(...args) {
    try {
      const { stdout } = await execute('git', args, {
        cwd, signal, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
        env: {
          ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never',
          GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
          GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=5',
        },
      })
      return stdout.trimEnd()
    } catch (error) {
      if (signal?.aborted) throw new Error('检查超时，请稍后重试。')
      if (error.code === 1 && args.includes('--quiet')) return ''
      // Git errors can contain credential-bearing remote URLs or private paths.
      if (['ls-remote', 'fetch'].includes(args[0])) throw new Error('读取远端失败，请检查网络、远端分支和 Git 权限。')
      throw new Error('git ' + args[0] + ' 失败，请检查 Git 版本、仓库和 git status。')
    }
  }
}

async function sources(git) {
  if (await git('rev-parse', '--is-inside-work-tree', '--show-prefix') !== 'true') {
    throw new Error('请在天鹅 UI 的 Git 仓库根目录运行。')
  }
  const names = (await git('remote')).split('\n')
  async function remote(name) {
    if (!names.includes(name)) return
    const url = await git('remote', 'get-url', '--all', '--', name)
    const owner = github.exec(url)?.[1].toLowerCase()
    if (owner) return { name, url, owner }
  }
  const upstream = await remote('upstream')
  const origin = await remote('origin')
  const main = [upstream, origin].find(item => item?.owner === 'ithtelab')
  if (!main && !origin && !upstream) throw new Error('未识别来源，请将 upstream 指向 ' + official)
  return { main: main ?? { url: official }, remote }
}

// A URL passed directly to fetch can still be rewritten by url.*.insteadOf.
async function verifiedURL(git, url, transport) {
  const effective = await git('ls-remote', '--get-url', '--', url)
  if (effective !== url) throw new Error('Git 将改写仓库地址，请先核对 url.*.insteadOf 配置。')
  return transport(url)
}

async function mainTip(git, url) {
  const result = await git('ls-remote', '--refs', '--', url, 'refs/heads/main')
  const oid = result.match(/^([a-f0-9]{40})\trefs\/heads\/main$/)?.[1]
  if (!oid) throw new Error('无法确认官方 main 的提交。')
  return oid
}

// No fetch, index refresh or upload of local commit IDs during startup.
export async function checkMain({ cwd = root, timeout = 5000, transport = url => url } = {}) {
  const git = repository(cwd, AbortSignal.timeout(timeout))
  const { main } = await sources(git)
  const tip = await mainTip(git, await verifiedURL(git, main.url, transport))
  const head = await git('rev-parse', '--verify', 'HEAD')
  if (tip !== head) {
    if (!(await git('rev-parse', '--verify', '--quiet', tip + '^{commit}')) ||
        await git('rev-parse', '--is-shallow-repository') === 'true') {
      return '官方 main 与本地不同，缺少提交历史，无法计算差距。请运行 npm run sync。'
    }
    const behind = await git('rev-list', '--count', head + '..' + tip)
    if (behind !== '0') return '当前分支落后官方 main ' + behind + ' 个提交，请运行 npm run sync。'
  }
  return '已包含官方 main 的最新提交 ' + tip.slice(0, 8) + '。'
}

async function cleanBranch(git) {
  const dir = await git('rev-parse', '--absolute-git-dir')
  if (pending.some(file => existsSync(join(dir, file)))) {
    throw new Error('Git 操作尚未完成，请先用 git status 检查并处理。')
  }
  const branch = await git('branch', '--show-current')
  if (!branch) throw new Error('当前 HEAD 游离，请先切换到本地分支。')
  if (await git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none')) {
    throw new Error('存在本地改动、未跟踪文件或冲突，请先运行 git status 并保存工作。')
  }
  return { branch, head: await git('rev-parse', '--verify', 'HEAD') }
}

// Non-fast-forward merges can overwrite ignored files even with --no-overwrite-ignore.
async function protectFiles(git, cwd, from, tree) {
  const added = await git('diff', '--no-renames', '--diff-filter=A', '--name-only', '-z', from, tree, '--')
  for (const file of added.split('\0').filter(Boolean)) {
    let path = cwd
    for (const part of file.split('/')) {
      path = join(path, part)
      const entry = lstatSync(path, { throwIfNoEntry: false })
      if (!entry) break
      if (!entry.isDirectory() || path === join(cwd, file)) {
        throw new Error('合并可能覆盖本地文件（包括被忽略的文件），请先备份并移走重叠文件。')
      }
    }
  }
}

async function fetchBranch(git, remote, branch, transport) {
  const url = await verifiedURL(git, remote.url, transport)
  const args = ['fetch', '--no-tags', '--no-prune', '--no-recurse-submodules', '--no-write-fetch-head', '--refmap=']
  if (!remote.name) {
    const tip = await mainTip(git, url)
    await git(...args, '--', url, tip)
    return tip
  }
  const ref = 'refs/remotes/' + remote.name + '/' + branch
  if (await git('symbolic-ref', '--quiet', ref)) throw new Error('远端跟踪引用为符号链接，请手动检查。')
  await git(...args, '--', url, 'refs/heads/' + branch + ':' + ref)
  return git('rev-parse', '--verify', ref)
}

async function dependencyHints(git, before, log) {
  const files = await git('diff', '--name-only', '--no-renames', before, 'HEAD', '--')
  for (const file of files.split('\n')) {
    if (file === 'liquid-glass/pnpm-lock.yaml') log('前端锁文件已变更，请运行 pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts')
    else if (file === 'prototype/package-lock.json') log('模拟 API 锁文件已变更，请运行 npm ci --prefix prototype --ignore-scripts --no-audit --no-fund')
    else if (/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|go\.sum)$/.test(file)) log('请检查依赖变化 ' + file)
  }
}

async function distance(git, local, remote) {
  const counts = await git('rev-list', '--left-right', '--count', local + '...' + remote, '--')
  const [ahead, behind] = counts.split('\t').map(Number)
  return { ahead, behind }
}

async function authorBase(git, remote, branch, head, transport, log) {
  if (branch === 'main') return head
  const ref = 'refs/heads/' + branch
  const tracking = await git('for-each-ref', '--format=%(upstream:remotename) %(upstream:remoteref) %(upstream)', ref)
  const [name, target, upstream] = tracking.split(' ')
  if (target !== ref) {
    log('未跟踪同名远端分支，未检查作者分支。')
    return head
  }
  const author = await remote(name)
  if (!author || upstream !== 'refs/remotes/' + name + '/' + branch) {
    throw new Error('无法确认作者远端，请检查 git branch -vv 和 git remote -v。')
  }
  const cloud = await fetchBranch(git, author, branch, transport)
  const { ahead, behind } = await distance(git, head, cloud)
  if (ahead && behind) throw new Error("本地与作者远端已分叉，请检查并手动执行 git merge '@{upstream}'，解决冲突后再运行 npm run sync。")
  return behind ? cloud : head
}

export async function sync({ cwd = root, log = console.log, transport = url => url } = {}) {
  const git = repository(cwd)
  const { main, remote } = await sources(git)
  const { branch, head } = await cleanBranch(git)
  if (await git('rev-parse', '--is-shallow-repository') === 'true') {
    throw new Error('浅克隆缺少历史，请先用 git fetch --unshallow 补齐。')
  }
  log('正在同步官方 main（' + (main.name ?? official) + '）。')
  const tip = await fetchBranch(git, main, 'main', transport)
  const base = await authorBase(git, remote, branch, head, transport, log)
  const { ahead, behind } = await distance(git, base, tip)
  const merge = behind > 0 && ahead > 0
  if (merge && branch === 'main') throw new Error('本地 main 与官方 main 已分叉，无法快进。请保留本地提交并手动处理。')
  let tree = tip
  if (merge) {
    try {
      tree = (await git('merge-tree', '--write-tree', base, tip)).split('\n')[0]
    } catch {
      throw new Error('合并预检失败，可能存在冲突或历史不相关。请确认 Git ≥ 2.38，先同步作者分支，再手动合并官方 main。')
    }
  }
  async function integrate(from, to, result, fastForward) {
    const current = await cleanBranch(git)
    if (current.head !== from || current.branch !== branch) throw new Error('同步期间分支已变化，请重新运行。')
    await protectFiles(git, cwd, from, result)
    await git('merge', '--no-autostash', '--no-overwrite-ignore', '--no-edit', '--no-squash', '--commit',
      fastForward ? '--ff-only' : '--ff', '-m', '同步' + (to === tip ? '官方 main' : '作者远端分支'), to)
  }
  // Preflight the second step before fast-forwarding, then recheck in its actual worktree.
  if (base !== head && behind) await protectFiles(git, cwd, base, tree)
  try {
    if (base !== head) {
      await integrate(head, base, base, true)
      log('已快进到作者远端分支。')
    }
    if (behind) await integrate(base, tip, tree, !merge)
  } finally {
    await dependencyHints(git, head, log)
  }
  log('已包含官方 main ' + tip.slice(0, 8) + '。未推送，请检查 git status 和测试结果。')
}

if (import.meta.main) {
  try {
    if (process.argv.length === 3 && process.argv[2] === '--check') console.log(await checkMain())
    else if (process.argv.length === 2) await sync()
    else throw new Error('请使用 npm run sync 或 npm run sync:check。')
  } catch (error) {
    console.error('[sync] ' + error.message)
    process.exitCode = 1
  }
}
