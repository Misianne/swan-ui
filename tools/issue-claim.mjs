// Executed only from the reviewed default branch. No dependencies or PR checkout.
import { readFile, appendFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const repo = 'ithtelab/swan-ui'
const period = 30 * 60 * 1000
const commands = new Map([['/claim', 'take'], ['认领', 'take'], ['/unclaim', 'leave'], ['释放', 'leave']])
const positive = n => Number.isSafeInteger(n) && n > 0
const user = u => u?.type === 'User' && positive(u.id) && /^[a-z0-9][a-z0-9-]{0,38}$/i.test(u.login)
const available = issue => issue?.state === 'open' && !issue.locked && !issue.pull_request

function instruction(comment) {
  if (!positive(comment?.id) || !user(comment.user) || typeof comment.body !== 'string' ||
      comment.created_at !== comment.updated_at ||
      /^(?: {4}| {0,3}\t)\s*\S/m.test(comment.body)) return
  return commands.get(comment.body.trim().toLowerCase())
}

// User-authored app posts can receive guidance but never change assignments.
export function command(comment) {
  if (!comment?.performed_via_github_app) return instruction(comment)
}

const syncHint = '请先保存本地改动（提交或使用 `git stash -u`）。在仓库根目录运行 `npm run sync:check` 查看差距，' +
  '再运行 `npm run sync` 同步官方 main。同步成功后再新建分支，提交 PR 时请关联本任务。' +
  '[本地开发指南](https://github.com/' + repo + '/blob/main/docs/develop.md)'

const responses = {
  take: '已认领，负责人和标签已更新。' + syncHint,
  already: '你已是本任务的负责人，无需重复认领。' + syncHint,
  app: '这条指令由应用代发，未更改负责人或标签。请本人在 GitHub 网页上单独发布一条新评论，认领用 `/claim`，释放用 `/unclaim`。',
  busy: '已经有伙伴在做，原指派已保留。请先在这里协调分工，或挑选其他空闲任务。',
  leave: '已移除你的指派。任务已重新开放认领。',
  shared: '已移除你的指派，其他负责人继续保留。',
  other: '你没有负责这项任务。只能释放自己的指派，当前分工保持不变。',
  failed: 'GitHub 未能确认指派变更。请先核对 Assignees，在本任务下联系维护者。'
}

async function recent(api, path, now) {
  const since = encodeURIComponent(new Date(now - period).toISOString())
  const comments = new Map()
  let last = 0
  for (let page = 1; ; page++) {
    const data = await api('GET', path + '/comments?per_page=100&page=' + page + '&since=' + since)
    if (!Array.isArray(data)) throw new Error('无法读取留言列表')
    for (const c of data) {
      if (c.user?.login === 'github-actions[bot]' && c.user?.type === 'Bot') {
        const match = /^<!-- swan-claim-v1:(\d+) -->\n/.exec(c.body)
        if (match && positive(Number(match[1]))) last = Math.max(last, Number(match[1]))
      }
      const time = Date.parse(c.created_at)
      if (instruction(c) && time >= now - period && time <= now + 60000) comments.set(c.id, c)
    }
    if (data.length < 100) break
    if (page === 10) throw new Error('近期留言过多，请人工核对')
  }
  return { comments, last }
}

async function pending(api, path, event, now) {
  const { comments, last } = await recent(api, path, now)
  // Ignore deleted or edited commands and expired re-runs. An ordinary discussion
  // matching the coarse workflow filter can also replace a pending job.
  const live = comments.get(event.id)
  if (instruction(event) && (!live || event.user.id !== live.user.id || instruction(event) !== instruction(live))) {
    comments.delete(event.id)
  }
  return [...comments.values()].filter(c => c.id > last).sort((a, b) => a.id - b.id)
}

async function handle(api, path, comment, read) {
  let issue = await read()
  if (!available(issue)) return
  const action = command(comment)
  if (!action) return 'app'
  const contains = () => issue.assignees.some(a => a.id === comment.user.id)
  const change = method => api(method, path + '/assignees', { assignees: [comment.user.login] }, async () => {
    const current = await read()
    if (!available(current)) return 'stop'
    if (method === 'POST') return current.assignees.length ? 'done' : 'retry'
    return current.assignees.some(a => a.id === comment.user.id) ? 'retry' : 'done'
  })
  const take = action === 'take'
  let result
  if (take && contains()) {
    result = 'already'
  } else if (take) {
    if (issue.assignees.length) return 'busy'
    await change('POST')
    issue = await read()
    if (!contains()) return 'failed'
    if (issue.assignees.length !== 1 || !available(issue)) {
      // A maintainer changed the assignment while we were writing. Never
      // replace a list of assignees or delete a third party's assignment.
      await change('DELETE')
      issue = await read()
      if (!available(issue)) return
      return issue.assignees.length && !contains() ? 'busy' : 'failed'
    }
    result = 'take'
  } else {
    if (!contains()) return 'other'
    await change('DELETE')
    issue = await read()
    if (!available(issue)) return
    if (contains()) return 'failed'
    result = issue.assignees.length ? 'shared' : 'leave'
  }
  const assigned = issue.assignees.length > 0
  const [add, remove] = assigned ? ['claimed', 'ready'] : ['ready', 'claimed']
  const labels = issue.labels.map(l => l.name)
  const checkLabel = (name, expected) => async () => {
    const current = await read()
    if (!available(current) || assigned !== (current.assignees.length > 0)) return 'stop'
    return current.labels.some(l => l.name === name) === expected ? 'done' : 'retry'
  }
  if (!labels.includes(add)) await api('POST', path + '/labels', { labels: [add] }, checkLabel(add, true))
  if (labels.includes(remove)) await api('DELETE', path + '/labels/' + remove, undefined, checkLabel(remove, false))
  issue = await read()
  if (!available(issue)) return
  if (contains() !== take || assigned !== (issue.assignees.length > 0) ||
      !issue.labels.some(l => l.name === add) || issue.labels.some(l => l.name === remove)) return 'failed'
  return result
}

export async function processEvent(event, request, now = Date.now(), sleep = delay) {
  const api = resilient(request, sleep)
  const { issue, comment } = event
  if (event.repository?.full_name !== repo || event.action !== 'created' || !available(issue) ||
      !positive(issue.number) || !user(comment?.user) || event.sender?.id !== comment.user.id ||
      !positive(comment.id) || typeof comment.body !== 'string' ||
      !/\/claim|\/unclaim|认领|释放/i.test(comment.body)) return []
  const path = 'issues/' + issue.number
  const read = async () => {
    const live = await api('GET', path)
    if (live?.number !== issue.number || !Array.isArray(live.assignees) || !Array.isArray(live.labels)) {
      throw new Error('未取得完整的任务状态')
    }
    return live
  }
  if (!available(await read())) return []
  const list = await pending(api, path, comment, now)
  const results = []
  for (const c of list) {
    const live = await api('GET', 'issues/comments/' + c.id)
    if (live.id !== c.id || live.user?.id !== c.user.id || instruction(live) !== instruction(c)) continue
    // The event and REST responses may expose different app metadata.
    const app = live.performed_via_github_app || c.performed_via_github_app ||
      (c.id === comment.id && comment.performed_via_github_app)
    const status = await handle(api, path, { ...live, performed_via_github_app: app }, read)
    if (!status) break
    const body = '<!-- swan-claim-v1:' + c.id + ' -->\n[这条指令](https://github.com/' +
      repo + '/issues/' + issue.number + '#issuecomment-' + c.id + ') · ' + responses[status]
    // A response may be lost after GitHub accepted the comment. Never submit
    // the same non-idempotent POST twice in a run, even on a timeout.
    await api('POST', path + '/comments', { body }, async () =>
      (await recent(api, path, now)).last >= c.id ? 'done' : 'stop')
    results.push(status)
  }
  return results
}

function resilient(request, sleep) {
  return async (method, path, payload, confirm) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(method, path, payload)
      } catch (error) {
        if (!error.transient) throw error
        if (method === 'GET' && attempt >= 2) throw error
        if (method !== 'GET' && !confirm) throw error
        await sleep(Math.min(4000, 1000 * 2 ** attempt))
        if (method !== 'GET') {
          const state = await confirm()
          if (state === 'done') return
          if (state !== 'retry' || attempt >= 2) throw error
        }
      }
    }
  }
}

async function request(method, path, payload) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: payload ? JSON.stringify(payload) : undefined
  }).catch(error => {
    if (error.name === 'TimeoutError' || error.cause?.code) {
      throw Object.assign(new Error('GitHub API ' + method + ' 无法连接'), { transient: true })
    }
    throw error
  })
  if (!response.ok) throw Object.assign(new Error('GitHub API ' + method + ' HTTP ' + response.status), {
    transient: [408, 500, 502, 503, 504].includes(response.status)
  })
  if (method !== 'GET') return
  return response.status === 204 ? null : response.json()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  try {
    if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_EVENT_NAME !== 'issue_comment' ||
        !env.GITHUB_TOKEN || !env.GITHUB_EVENT_PATH) throw new Error('任务上下文不完整')
    const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'))
    const results = await processEvent(event, request)
    const lines = results.map(s => '- ' + responses[s]).join('\n') || '没有新的有效指令。'
    await appendFile(env.GITHUB_STEP_SUMMARY, '### 任务自助认领\n\n' + lines + '\n')
    if (results.includes('failed')) process.exitCode = 1
  } catch (err) {
    console.error('指派未完成，请核对任务负责人和标签。', /^GitHub API /.test(err.message) ? err.message : '')
    process.exitCode = 1
  }
}
