[Swan UI](../README.en.md)　/　[Contributing](../CONTRIBUTING.en.md)　/　[简体中文](v1-progress.md) · **English**

# V1.0 release progress

[Overview #337](https://github.com/ithtelab/swan-ui/issues/337) lists deadlines, completion counts and outstanding P0 tasks. The current work table puts P0 first, then sorts by stage and issue number. Follow an issue to its acceptance record, a PR to the fix or a name to the assignee’s GitHub profile. Expand the lists below the table for available tasks and completed work.

Maintainers integrate items marked 维护者. For community work (共创), [choose an available issue](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Av1.0+label%3Aready+no%3Aassignee) and [claim it](actions.en.md).

## Preview and replay

Run from the repository root with Node.js 24. No project dependencies are needed. Live reads require [GitHub CLI](https://cli.github.com/manual/gh_auth_login) signed in to github.com.

| Command | Result |
| --- | --- |
| `node tools/release-board.mjs` | Read-only live Markdown preview |
| `node tools/release-board.mjs --json` | Six milestones, overall counts and individual issues in a replayable snapshot |
| `node tools/release-board.mjs --check` | Read-only comparison with #337. Exit code 0 means a match. A stale board, invalid markers or read failure returns 1 |
| `node --test tools/release-board.test.mjs` | Offline tests for counting, pagination and write safeguards with synthetic data |

Save the live data as UTF-8 JSON, then recalculate offline. Use Bash or PowerShell 7 and keep the snapshot local.

```sh
node tools/release-board.mjs --json > snapshot.json
node tools/release-board.mjs --file snapshot.json
node tools/release-board.mjs --file snapshot.json --json
```

`--file` reads a regular local file up to 8 MiB without calling `gh`. The tool rebuilds URLs, statuses and totals from `repository`, `milestones` and `issues`. It ignores saved calculations. If the Markdown reaches its size limit, the board shows how many rows were omitted. JSON retains the full list.

## Counting rules

Only issues labeled `v1.0` in [milestones](https://github.com/ithtelab/swan-ui/milestones) 5 through 10 of the official repository count. Each issue number counts once. Exclusions cover PRs, #337, indexes labeled `总览`, and closed issues with a `NOT_PLANNED` or `DUPLICATE` reason or a `duplicate` or `wontfix` label. Each deadline comes from its milestone. The overall deadline comes from milestone 10.

**Completion requires both `CLOSED` and `COMPLETED`.** All other included tasks stay in the denominator and count as outstanding P0s if labeled `P0`. A closed task with no clear reason needs triage. For open issues, the first matching row wins.

| Status | Condition |
| --- | --- |
| 待前置 · Blocked | Labeled `待前置` |
| 验收中 · In acceptance testing | Labeled `验收中` |
| 待审核 · Awaiting review | A report or other submission labeled `待审核`, or an open, non-draft linked PR in this repository |
| 验收中 · In acceptance testing | A linked PR has merged and the issue remains open |
| 已认领 · Claimed | At least one GitHub assignee |
| 未认领 · Available | Labeled `ready` with no assignee, open linked PR, `claimed` label or `maintainer` label |
| 待核对 · Needs triage | Any remaining case, including conflicting labels and assignments |

The tool reads GitHub’s [closing references](https://docs.github.com/en/graphql/reference/issues#issue), including recognized `Closes #NUMBER` references and manual links. Ordinary mentions, PRs in other repositories, closed unmerged PRs and drafts cannot trigger review on their own. For a report without a PR, post a redacted conclusion on the issue and have a maintainer apply `待审核`.

[Closing keywords](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) can close the issue automatically when a PR merges into the default branch. If testing or a cutover must follow, use `Refs #NUMBER`, link the PR from the issue and have a maintainer mark it for review or acceptance testing. Record acceptance evidence before closing. The board makes no inference about production deployment.

## Refreshing the overview

Only the owner `ithtelab` can run `node tools/release-board.mjs --write` from reviewed code. It fetches fresh data from `ithtelab/swan-ui` on github.com and replaces only the content between `<!-- swan-v1:start -->` and `<!-- swan-v1:end -->` in #337. Each marker must appear once on its own line. Keep manual notes outside them. Run `--check` after updating.

Use `--write` and `--check` individually. Updates are manual. The tool stops on an identity or repository mismatch, empty or incomplete results, an oversized body or invalid markers. It skips unchanged content. Before updating, it rereads the body and modification time and stops if either changed. Edits can still occur between the final read and the update, so avoid simultaneous edits. If the result is uncertain, inspect #337 first. The tool never automatically retries a write.
