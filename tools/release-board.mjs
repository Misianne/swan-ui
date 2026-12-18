// Node.js 24, no dependencies. Only GitHub's issue metadata is used as input.
import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const repo = 'ithtelab/swan-ui'
const home = 'https://github.com/' + repo
const stages = [5, 6, 7, 8, 9, 10]
const names = {
  ready: '未认领', claimed: '已认领', review: '待审核', verifying: '验收中',
  blocked: '待前置', unknown: '待核对', done: '已完成',
}
const start = '<!-- swan-v1:start -->'
const end = '<!-- swan-v1:end -->'
const positive = n => Number.isSafeInteger(n) && n > 0
const limit = 8 * 1024 * 1024
function check(condition, message = '任务数据不完整，请重新读取。') {
  if (!condition) throw new Error(message)
}

// Keep issue titles on one line. Only numeric IDs and validated logins form URLs.
// Full-width punctuation prevents mentions, HTML, Markdown links and table breaks.
function title(value) {
  check(typeof value === 'string' && value.length <= 2048)
  const text = value.toWellFormed().replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  check(text)
  return text.replace(/[!-/:-@[-\x60{-~]/g, c =>
    '.,+-/'.includes(c) ? c : String.fromCharCode(0xfee0 + c.charCodeAt(0)))
}

function date(value) {
  if (value === null) return null
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\dZ)?$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value.slice(0, 10)))
  return value.slice(0, 10)
}

function unique(rows) {
  const map = new Map()
  for (const row of rows) {
    check(positive(row.number))
    const old = map.get(row.number)
    check(!old || JSON.stringify(old) === JSON.stringify(row), '相同编号的记录有冲突，请重新读取。')
    map.set(row.number, row)
  }
  return [...map.values()].sort((a, b) => a.number - b.number)
}

function status(issue, labels, prs) {
  if (issue.state === 'CLOSED') return issue.stateReason === 'COMPLETED' ? 'done' : 'unknown'
  if (labels.includes('待前置')) return 'blocked'
  if (labels.includes('验收中')) return 'verifying'
  if (labels.includes('待审核') || prs.some(p => p.state === 'OPEN' && !p.isDraft)) return 'review'
  if (prs.some(p => p.state === 'MERGED')) return 'verifying'
  if (issue.assignees.length) return 'claimed'
  if (labels.includes('ready') && !labels.includes('claimed') && !labels.includes('maintainer') &&
      !prs.some(p => p.state === 'OPEN')) return 'ready'
  return 'unknown'
}

function task(issue) {
  check(issue && positive(issue.number))
  if (issue.number === 337 || issue.pull_request || issue.__typename === 'PullRequest') return []
  check(issue.milestone === null || positive(issue.milestone))
  if (!stages.includes(issue.milestone)) return []
  check(Array.isArray(issue.labels) && issue.labels.every(l =>
    typeof l === 'string' && !/[\p{Cc}\p{Cf}]/u.test(l)))
  const labels = [...new Set(issue.labels)].sort()
  if (!labels.includes('v1.0') || labels.includes('总览')) return []
  if (issue.state === 'CLOSED' && (['NOT_PLANNED', 'DUPLICATE'].includes(issue.stateReason) ||
      labels.includes('duplicate') || labels.includes('wontfix'))) return []

  check(['OPEN', 'CLOSED'].includes(issue.state) &&
    (issue.stateReason === null || (typeof issue.stateReason === 'string' && /^[A-Z_]+$/.test(issue.stateReason))) &&
    Array.isArray(issue.assignees) && issue.assignees.every(login =>
      typeof login === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(login)) &&
    Array.isArray(issue.pullRequests) && issue.pullRequests.every(p => typeof p?.repository === 'string'))
  const pullRequests = unique(issue.pullRequests.filter(p => p.repository === repo).map(p => {
    check(positive(p.number) && ['OPEN', 'CLOSED', 'MERGED'].includes(p.state) && typeof p.isDraft === 'boolean')
    return { number: p.number, state: p.state, isDraft: p.isDraft, repository: repo, url: home + '/pull/' + p.number }
  }))
  return [{
    number: issue.number, title: title(issue.title), url: home + '/issues/' + issue.number,
    milestone: issue.milestone, state: issue.state, stateReason: issue.stateReason,
    labels, assignees: [...new Set(issue.assignees)].sort(), pullRequests,
    status: status(issue, labels, pullRequests),
  }]
}

function counts(issues) {
  const result = { total: issues.length, openP0: 0 }
  for (const key of Object.keys(names)) result[key] = 0
  for (const issue of issues) {
    result[issue.status]++
    if (issue.status !== 'done' && issue.labels.includes('P0')) result.openP0++
  }
  return result
}

// JSON output doubles as a replayable snapshot. Rebuild all derived values and links.
export function calculate(input) {
  check(input?.repository === repo && Array.isArray(input.milestones) && Array.isArray(input.issues))
  const issues = unique(input.issues.flatMap(task))
  const milestones = stages.map(number => {
    const rows = input.milestones.filter(m => m.number === number)
    check(rows.length === 1, '必须完整读取 5 至 10 号里程碑。')
    return {
      number, title: title(rows[0].title), dueOn: date(rows[0].dueOn), url: home + '/milestone/' + number,
      counts: counts(issues.filter(i => i.milestone === number)),
    }
  })
  return { repository: repo, dueOn: milestones.at(-1).dueOn, counts: counts(issues), milestones, issues }
}

function clip(text, length) {
  const chars = [...text]
  return chars.length <= length ? text : chars.slice(0, length - 1).join('') + '…'
}

function summary(label, due, stats, overall = false) {
  const distribution = Object.keys(names).filter(k => k !== 'done' && (stats[k] || (overall && k !== 'unknown')))
    .map(k => names[k] + ' ' + stats[k]).join(' · ') || '—'
  return '| ' + [label, due || '待定', stats.done + ' / ' + stats.total, stats.openP0, distribution].join(' | ') + ' |'
}

function row(issue) {
  const type = issue.labels.includes('maintainer') ? '维护者' : '共创'
  const priority = issue.labels.includes('P0') ? '**P0**' : issue.labels.includes('P1') ? 'P1' : '—'
  const stage = String(stages.indexOf(issue.milestone) + 1).padStart(2, '0')
  const text = clip(issue.title.replace(/^［(?:维护者|共创)］\s*/, ''), 72)
  const link = '[#' + issue.number + ' ' + text + '](' + issue.url + ')'
  const people = issue.assignees.map(login => '[' + login + '](https://github.com/' + login + ')')
  const prs = issue.pullRequests.map(p => {
    const state = p.state === 'MERGED' ? '已合并' : p.state === 'CLOSED' ? '未合并关闭' : p.isDraft ? '草稿' : '就绪'
    return '[#' + p.number + ' ' + state + '](' + p.url + ')'
  })
  return '| ' + [stage + ' · ' + priority + ' · ' + type, link, names[issue.status],
    people.join('、') || '—', prs.join('、') || '—'].join(' | ') + ' |'
}

export function markdown(board) {
  const { counts: stats, issues } = board
  const lines = [
    '### V1.0 发布进度',
    '',
    '**已完成 ' + stats.done + ' / ' + stats.total + '　·　未完成 P0 ' + stats.openP0 + ' 项**',
    '',
    '| 里程碑 | 截止日 | 已完成 / 总数 | 未完成 P0 | 未完成任务分布 |',
    '| --- | --- | ---: | ---: | --- |',
    ...board.milestones.map(m => summary('[' + clip(m.title.replace(/^V1\.0 · /, ''), 32) + '](' +
      m.url + ')', m.dueOn, m.counts)),
    summary('[全部里程碑](' + home + '/milestones)', board.dueOn, stats, true),
    '',
    '未完成 P0 会阻断对应阶段的联调或切换。只有标为“已完成”的关闭项计入进度。合并、验收与上线分别记录。点击任务查看验收记录。',
  ]
  const order = i => (i.labels.includes('P0') ? 0 : 100) + i.milestone
  const ordered = [...issues].sort((a, b) => order(a) - order(b) || a.number - b.number)
  let budget = 46000 - lines.join('\n').length
  const groups = [
    ['当前任务', ordered.filter(i => !['done', 'ready'].includes(i.status)), false],
    ['可认领任务', ordered.filter(i => i.status === 'ready'), true],
    ['已完成任务与验收记录', ordered.filter(i => i.status === 'done'), true],
  ]
  for (const [name, group, collapsed] of groups) {
    if (!group.length) continue
    const rows = []
    for (const issue of group) {
      const line = row(issue)
      if (line.length + 1 > budget) break
      rows.push(line)
      budget -= line.length + 1
    }
    const p0 = counts(group).openP0
    const heading = name + ' ' + group.length + ' 项' + (p0 ? ' · 其中 P0 ' + p0 + ' 项' : '')
    lines.push('', collapsed ? '<details><summary>' + heading + '</summary>' : '#### ' + heading, '')
    if (rows.length) lines.push('| 阶段 · 优先级 · 分工 | 任务 | 状态 | 负责人 | 关联 PR |',
      '| --- | --- | --- | --- | --- |', ...rows)
    if (rows.length < group.length) lines.push('', '另有 ' + (group.length - rows.length) +
      ' 项，见[任务列表](' + home + '/issues?q=is%3Aissue+label%3Av1.0)或完整 JSON。')
    if (collapsed) lines.push('', '</details>')
  }
  return lines.join('\n')
}

const dataQuery = `query($after: String) {
  repository(owner: "ithtelab", name: "swan-ui") {
    id nameWithOwner
    ${stages.map(n => 'm' + n + ':milestone(number:' + n + '){number title dueOn}').join('\n')}
    issues(first:100, after:$after, labels:["v1.0"], states:[OPEN,CLOSED],
      orderBy:{field:CREATED_AT,direction:ASC}) {
      totalCount pageInfo{hasNextPage endCursor}
      nodes {
        number title state stateReason milestone{number}
        labels(first:100){pageInfo{hasNextPage} nodes{name}}
        assignees(first:100){pageInfo{hasNextPage} nodes{login}}
        prs:closedByPullRequestsReferences(first:100, includeClosedPrs:true) {
          pageInfo{hasNextPage} nodes{number state isDraft repository{nameWithOwner}}
        }
      }
    }
  }
}`
const overviewQuery = `query {
  viewer{login id}
  repository(owner:"ithtelab", name:"swan-ui") {
    id nameWithOwner viewerPermission
    issue(number:337){id number url state author{login} updatedAt body}
  }
}`

// No shell interpolation, arbitrary endpoints, gh extensions or executable snapshots.
// Only retry reads. Losing the reply to a PATCH leaves its result uncertain.
function github(payload) {
  const read = Object.hasOwn(payload, 'query')
  const endpoint = read ? 'graphql' : 'repos/' + repo + '/issues/337'
  const args = ['api', '--hostname', 'github.com', endpoint, '--method', read ? 'POST' : 'PATCH', '--input', '-']
  for (let attempt = 0; ; attempt++) {
    const result = spawnSync('gh', args, {
      input: JSON.stringify(payload), encoding: 'utf8', maxBuffer: limit, windowsHide: true, timeout: 30000,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
    })
    if (result.status === 0) {
      try { return JSON.parse(result.stdout) } catch { /* never echo remote payloads */ }
    }
    check(read, '更新结果未确认，请先在 GitHub 核对 #337。')
    check(attempt < 2 && (result.error?.code === 'ETIMEDOUT' ||
      /EOF|timed out|timeout|connection reset|HTTP 50[234]/i.test(result.stderr)),
      '读取失败，请检查 gh 登录和 GitHub 连接后重试。')
  }
}

function query(api, payload) {
  const result = api(payload)
  const source = result?.data?.repository
  check(!result?.errors && source?.nameWithOwner === repo && source.id === 'R_kgDOWVVDOw',
    '无法确认官方仓库或 GitHub 返回错误。')
  return result.data
}

function nested(connection) {
  check(Array.isArray(connection?.nodes) && connection.pageInfo?.hasNextPage === false,
    '关联数据不完整，无法安全统计。')
  return connection.nodes
}

export function live(api) {
  const issues = []
  const seen = new Set()
  let after = null, milestones, total
  do {
    const source = query(api, { query: dataQuery, variables: { after } }).repository
    const current = stages.map(n => source['m' + n])
    const page = source.issues
    check(current.every((m, i) => m?.number === stages[i]) && Array.isArray(page?.nodes) &&
      typeof page.pageInfo?.hasNextPage === 'boolean' && Number.isSafeInteger(page.totalCount))
    milestones ??= current
    total ??= page.totalCount
    check(total === page.totalCount && JSON.stringify(milestones) === JSON.stringify(current),
      '读取期间里程碑或任务数量发生变化，请重试。')
    for (const i of page.nodes) {
      check(i?.milestone === null || positive(i?.milestone?.number))
      issues.push({
        number: i.number, title: i.title, state: i.state, stateReason: i.stateReason,
        milestone: i.milestone?.number ?? null,
        labels: nested(i.labels).map(l => l.name),
        assignees: nested(i.assignees).map(a => a.login),
        pullRequests: nested(i.prs).map(p => ({
          number: p.number, state: p.state, isDraft: p.isDraft, repository: p.repository.nameWithOwner,
        })),
      })
    }
    if (!page.pageInfo.hasNextPage) break
    after = page.pageInfo.endCursor
    check(typeof after === 'string' && after && !seen.has(after) && page.nodes.length > 0 && issues.length < total)
    seen.add(after)
  } while (true)
  check(new Set(issues.map(i => i.number)).size === total, '分页读取不完整，请重试。')
  return calculate({ repository: repo, milestones, issues })
}

function overview(api, write) {
  const { viewer, repository } = query(api, { query: overviewQuery })
  if (write) check(viewer?.login === 'ithtelab' && viewer.id === 'U_kgDOBmd89Q' &&
    repository.viewerPermission === 'ADMIN', '仅官方仓库维护者本人可以更新 #337。')
  const issue = repository.issue
  check(issue?.number === 337 && issue.url === home + '/issues/337' && issue.id === 'I_kwDOWVVDO88AAAABptYSBw' &&
    issue.author?.login === 'ithtelab' && issue.state === 'OPEN' && typeof issue.body === 'string' &&
    typeof issue.updatedAt === 'string', '无法确认官方总览 #337。')
  return issue
}

export function replaceBoard(body, rendered) {
  const from = body.indexOf(start)
  const to = body.indexOf(end)
  const lines = body.split(/\r?\n/)
  check(from >= 0 && from < to && body.lastIndexOf(start) === from && body.lastIndexOf(end) === to &&
    lines.includes(start) && lines.includes(end) &&
    !rendered.includes(start) && !rendered.includes(end), '总览需要唯一、顺序正确且各占一行的看板标记。')
  const cut = from + start.length
  const nl = body.startsWith('\r\n', cut) ? '\r\n' : '\n'
  const result = body.slice(0, cut) + nl + nl + rendered.replaceAll('\n', nl) + nl + nl + body.slice(to)
  check(result.length <= 64000, '总览正文过长，保留原文。')
  return result
}

export function refresh(api, write = false) {
  const first = overview(api, write)
  const board = live(api)
  check(board.counts.total > 0, '本次统计为空，保留原文。')
  const body = replaceBoard(first.body, markdown(board))
  if (body === first.body) return '#337 已与实时统计一致。'
  check(write, '#337 的进度与实时统计不一致，请先预览。')
  const last = overview(api, true)
  check(first.updatedAt === last.updatedAt && first.body === last.body, '#337 已被编辑，请核对后重试。')
  const result = api({ body })
  check(result?.html_url === first.url && result.body === body, '更新结果未确认，请先在 GitHub 核对 #337。')
  return '已刷新 #337 的进度区段。'
}

function snapshot(file) {
  try {
    if (/^[\\/]{2}/.test(file)) throw new Error()
    const stat = lstatSync(file)
    if (stat.isFile() && stat.size <= limit) {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)))
    }
  } catch { /* an untrusted filename or JSON parse error may include private text */ }
  throw new Error('请使用不超过 8 MiB 的 UTF-8 JSON 快照文件。')
}

const usage = 'node tools/release-board.mjs [--json] [--file snapshot.json] | --check | --write'
export function run(args, api = github) {
  const flag = { type: 'boolean' }
  let options
  try {
    options = parseArgs({ args, options: { json: flag, file: { type: 'string' }, write: flag, check: flag, help: flag } }).values
  } catch { throw new Error(usage) }
  if (options.help) return usage
  if (options.check || options.write) {
    check(Object.keys(options).length === 1, usage)
    return refresh(api, options.write)
  }
  const board = options.file === undefined ? live(api) : calculate(snapshot(options.file))
  return options.json ? JSON.stringify(board, null, 2) : markdown(board)
}

if (import.meta.main) {
  try {
    console.log(run(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof TypeError ? '任务数据格式不完整。' : error.message)
    process.exitCode = 1
  }
}
