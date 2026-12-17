// Run from the default branch only. No PR checkout, untrusted text in commands,
// executable configuration, or permission to approve another workflow.
import { appendFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const repo = 'ithtelab/swan-ui'
const base = 'main'
const marker = '<!-- swan-main-sync:v1 -->'
const labels = ['needs-sync', 'sync-conflict', 'overlap']
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const number = value => Number.isSafeInteger(value) && value > 0
const live = pr => pr?.state === 'open' && pr.base?.ref === base &&
  pr.base.repo?.full_name === repo && number(pr.number) && sha(pr.head?.sha)
const same = (a, b) => live(b) && a.number === b.number && a.head.sha === b.head.sha &&
  a.head.ref === b.head.ref && a.head.repo?.full_name === b.head.repo?.full_name

function client(token) {
  const deadline = AbortSignal.timeout(440_000)
  return async (path, method = 'GET', payload) => {
    const response = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
      method, redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
      headers: {
        Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28',
      },
      body: payload ? JSON.stringify(payload) : undefined,
    })
    if (!response.ok) throw Object.assign(new Error('GitHub HTTP ' + response.status), {
      status: response.status,
      limited: response.headers.has('retry-after') || response.headers.get('x-ratelimit-remaining') === '0',
    })
    if (method === 'PUT' && response.status !== 202) throw new Error('Unexpected update status')
    return response.status === 204 ? null : response.json()
  }
}

async function pages(api, path, cap = 30) {
  const rows = []
  for (let page = 1; page <= cap; page++) {
    const part = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page)
    if (!Array.isArray(part)) throw new Error('Invalid GitHub page')
    rows.push(...part)
    if (part.length < 100) break
    if (page === cap && !path.endsWith('/files')) throw new Error('Pagination limit')
  }
  return rows
}

async function latest(api) {
  const value = (await api('git/ref/heads/main')).object?.sha
  if (!sha(value)) throw new Error('Missing main SHA')
  return value
}

async function behind(api, main, head) {
  if (head === main) return 0
  const result = await api('compare/' + main + '...' + head + '?per_page=1')
  if (result.behind_by === 0 || number(result.behind_by)) return result.behind_by
  throw new Error('Invalid comparison')
}

async function inspect(api, pr, main, wait) {
  const path = 'pulls/' + pr.number
  let fresh = await api(path)
  if (!same(pr, fresh) || fresh.base.sha !== main) return
  const count = await behind(api, main, pr.head.sha)
  if (!count) return { pr: fresh, count }
  // GitHub calculates mergeability asynchronously. Never guess from null.
  for (const ms of [800, 1800, 3000]) {
    if (typeof fresh.mergeable === 'boolean') break
    await wait(ms)
    fresh = await api(path)
    if (!same(pr, fresh) || fresh.base.sha !== main) return
  }
  if (fresh.mergeable === false || fresh.mergeable_state === 'dirty') return { pr: fresh, count, conflict: true }
  if (fresh.mergeable !== true) return { pr: fresh, count, reason: 'GitHub 尚未确定能否合并。' }
  if (fresh.draft) return { pr: fresh, count, reason: '草稿保留在当前提交，准备好后可转为就绪。' }
  const head = fresh.head
  const fork = head.repo?.full_name !== repo
  if (!head.repo || !head.ref || head.ref === base || head.ref === head.repo.default_branch ||
      head.repo.archived || (fork && !fresh.maintainer_can_modify)) {
    return { pr: fresh, count, reason: '默认分支、不可写分支或未授权的 Fork 由作者同步。' }
  }
  if (await latest(api) !== main) return
  const guard = await api(path)
  if (!same(fresh, guard) || guard.base.sha !== main || guard.draft ||
      guard.mergeable !== true || guard.mergeable_state === 'dirty' ||
      guard.head.ref === guard.head.repo.default_branch || guard.head.repo.archived ||
      (fork && !guard.maintainer_can_modify)) return
  try {
    await api(path + '/update-branch', 'PUT', { expected_head_sha: head.sha })
  } catch (error) {
    if (error.limited || ![403, 404, 409, 422].includes(error.status)) throw error
    const current = await api(path)
    if (!same(pr, current) || current.base.sha !== main) return
    return { pr: current, count, conflict: current.mergeable === false,
      reason: 'GitHub 未允许自动更新，请在本地同步或在此 PR 使用 Update branch。' }
  }
  for (const ms of [1200, 2500, 4500]) {
    await wait(ms)
    const updated = await api(path)
    if (!live(updated) || updated.base.sha !== main || updated.head.ref !== head.ref ||
        updated.head.repo?.full_name !== head.repo.full_name) return
    if (updated.head.sha === head.sha) continue
    if (await behind(api, main, updated.head.sha)) return
    return { pr: updated, count: 0, updated: true }
  }
  return { pr: fresh, count, reason: '已提交同步请求，尚未确认新的分支版本。请稍后查看。' }
}

async function checks(api, pr) {
  const result = await api('actions/workflows/contributions.yml/runs?event=pull_request&head_sha=' +
    pr.head.sha + '&per_page=100')
  const run = result.workflow_runs.find(item => item.event === 'pull_request' && item.head_sha === pr.head.sha &&
    number(item.id) && item.pull_requests?.some(p => p.number === pr.number))
  if (!run) return '尚未核实此提交的 PR 检查，请查看 Checks。若显示等待批准，请维护者核对后放行。'
  const link = '[本次检查](https://github.com/' + repo + '/actions/runs/' + run.id + ')'
  if (run.conclusion === 'action_required' || ['waiting', 'action_required'].includes(run.status))
    return link + '等待维护者批准。请先核对改动。'
  if (run.status !== 'completed') return link + '排队或运行中。'
  return link + (run.conclusion === 'success' ? '已通过，仍需维护者审核。' : '未通过，请查看运行记录。')
}

// Track current and previous names without printing contributor-controlled paths.
async function overlaps(api, pulls) {
  const byFile = new Map()
  const peers = new Map(pulls.map(pr => [pr.number, new Map()]))
  let partial = false
  for (const pr of pulls) {
    const files = await pages(api, 'pulls/' + pr.number + '/files')
    if (files.length === 3000 || (pr.changed_files != null && files.length !== pr.changed_files)) partial = true
    const paths = new Set(files.flatMap(f => [f.filename, f.previous_filename]).filter(Boolean))
    for (const path of paths) {
      const others = byFile.get(path) || []
      for (const other of others) {
        const count = (peers.get(other).get(pr.number) || 0) + 1
        peers.get(other).set(pr.number, count)
        peers.get(pr.number).set(other, count)
      }
      others.push(pr.number)
      byFile.set(path, others)
    }
  }
  return { peers, partial }
}

async function publish(api, state, peers, partial, main) {
  const { pr, count, conflict, reason } = state
  const path = 'issues/' + pr.number
  const comments = await pages(api, path + '/comments')
  const previous = comments.find(c => c.user?.login === 'github-actions[bot]' && c.user.type === 'Bot' &&
    number(c.id) && c.body?.startsWith(marker + '\n'))
  const desired = [!!count, !!conflict, peers.size > 0]
  const existing = new Set(pr.labels.map(l => l.name))
  const changes = labels.filter((label, i) => existing.has(label) !== desired[i])
  const needsNote = previous || count || peers.size || partial || state.updated
  if (!needsNote && !changes.length) return
  const lines = [marker, '### 主线与协作检查', '']
  if (count) {
    lines.push('当前分支落后 main **' + count + ' 个提交**。' + (conflict
      ? '存在合并冲突，请先保存改动，在本地合并 main 并解决冲突。' : reason),
      '', '在本地 PR 分支运行 `npm run sync`，核对结果后再 `git push`。' +
      '[首次使用、冲突和 Fork 同步指南](https://github.com/' + repo + '/blob/main/docs/develop.md)')
  } else if (needsNote) {
    lines.push('当前提交 `' + pr.head.sha.slice(0, 8) + '` 已包含主线 `' + main.slice(0, 8) + '`。' +
      '请在继续开发前用 `npm run sync` 同步本地分支。', '', await checks(api, pr))
  }
  if (peers.size) {
    lines.push('', '**请核对修改范围**')
    for (const [n, size] of peers) lines.push('- 与 [#' + n + '](https://github.com/' + repo +
      '/pull/' + n + '/files) 共同涉及 ' + size + ' 个路径，请先在原任务下对齐分工。')
  } else if (!partial) lines.push('', '当前没有检测到其他 PR 修改相同路径。')
  if (partial) lines.push('', '文件清单可能不完整，请手动复核。')
  const body = lines.join('\n')
  // A contributor can push or close a PR while we inspect its peers.
  const current = await api('pulls/' + pr.number)
  if (!same(pr, current) || current.base.sha !== main) return
  for (const label of changes) {
    if (!existing.has(label)) await api(path + '/labels', 'POST', { labels: [label] })
    else await api(path + '/labels/' + label, 'DELETE')
  }
  if (previous && previous.body !== body) await api('issues/comments/' + previous.id, 'PATCH', { body })
  if (!previous && needsNote) await api(path + '/comments', 'POST', { body })
}

export async function reconcile(api, { wait = delay } = {}) {
  const main = await latest(api)
  const pulls = (await pages(api, 'pulls?state=open&base=main')).filter(live)
  const { peers, partial } = await overlaps(api, pulls)
  const stats = { open: pulls.length, behind: 0, updated: 0, conflicts: 0, failed: [] }
  for (const pr of pulls) {
    try {
      const state = await inspect(api, pr, main, wait)
      if (!state) continue
      await publish(api, state, peers.get(pr.number), partial, main)
      if (state.updated) stats.updated++
      else if (state.count) stats.behind++
      if (state.conflict) stats.conflicts++
    } catch (error) {
      stats.failed.push(pr.number)
      if (error.limited) throw error
    }
  }
  return stats
}

if (import.meta.main) {
  const env = process.env
  try {
    if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_REF !== 'refs/heads/main' || !env.GITHUB_TOKEN ||
        !['workflow_dispatch','push','pull_request_target','workflow_run'].includes(env.GITHUB_EVENT_NAME))
      throw new Error('Invalid context')
    // Concurrency replaces pending jobs. Even a CI completion can supersede a
    // main push, so it must include newly stale PRs in the reconciliation.
    const stats = await reconcile(client(env.GITHUB_TOKEN))
    await appendFile(env.GITHUB_STEP_SUMMARY, [
      '## 主线同步', '', '开放 PR ' + stats.open + '，已确认更新 ' + stats.updated +
      '，仍落后 ' + stats.behind + '，冲突 ' + stats.conflicts + '。',
      stats.failed.length ? '请重试或人工检查 ' + stats.failed.map(n => '#' + n).join('、') : '',
    ].join('\n'))
    if (stats.failed.length) process.exitCode = 1
  } catch {
    console.error('::error::无法完成主线同步，请核对工作流权限、API 限额和事件来源。')
    process.exitCode = 1
  }
}
