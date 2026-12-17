[Swan UI](../README.en.md)　/　[Contributing](../CONTRIBUTING.en.md)　/　[简体中文](actions.md) · **English**

# From issue to reviewed PR

| Goal | Action | Where to check |
| --- | --- | --- |
| Start work | Comment `/claim` or `认领` on an [open, unassigned issue](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+no%3Aassignee) | Look for your name under **Assignees** and the `claimed` label |
| Step back | Comment `/unclaim` or `释放` | Only you leave. The last person leaving restores `ready` |
| Fix a failed check | Open **Checks** on your PR and select the run | **Summary** shows affected modules, verified issues, overlap or reproduction commands |
| Check a merge | Open [site checks](https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml) or [production rehearsals](https://github.com/ithtelab/swan-ui/actions/workflows/swan-production.yml) | Match the branch and commit |

### Someone else claimed the same task

Commands are processed in comment ID order. Existing assignees keep their tasks. Discuss a split on the issue before starting. Open and claim separate issues for distinct scopes. The bot cannot assign another person for you, approve PRs or merge into main.

Post a new plain text comment from your GitHub account. Use just the command. Put explanations in another comment. Commands posted through an app on your behalf only receive guidance. Quotes, code blocks, indentation, additional words, edits, bot posts, PR comments, locked and closed issues do not count.

### When main changes

Run `npm run sync` at the repository root before starting or pushing. See [local development](develop.en.md) for older clones, forks and conflicts.

On a main push or when PR checks are requested or completed, the [sync workflow](../.github/workflows/main-sync.yml) runs from the default branch and checks open PRs targeting main. GitHub merges main into writable, conflict-free work branches on ready PRs. Authors update draft PRs, default branches and forks without permission. Allowing maintainer edits alone may still leave the bot without write access to the fork.

GitHub may skip checks for [PRs with merge conflicts](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request). A sweep scheduled at minutes 17 and 47 each hour catches those PRs and clears stale overlap notices after other PRs close. Actual start times depend on the Actions queue. Maintainers can also run the workflow manually.

| Label | Action |
| --- | --- |
| `needs-sync` | Check the bot comment. If needed, use **Update branch** or sync locally, test and push. |
| `sync-conflict` | Resolve conflicts locally. The workflow never force pushes. |
| `overlap` | Compare the other PR and coordinate changes to shared paths, including renamed files. |

The bot updates one comment per PR. Verify the latest commit in **Checks**. Under [GitHub’s trigger rules](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow), someone with write access may need to inspect the update and click **Approve workflows to run**. Code review is separate. An update can dismiss prior approvals.

### No response

Refresh **Assignees** and check the [assignment runs](https://github.com/ithtelab/swan-ui/actions/workflows/issue-claim.yml). Jobs run serially per issue and check for pending commands from the last 30 minutes. Bot receipts prevent repeated assignments on retries. For long queues, unusually active threads or API errors, check the current assignment first. If still unassigned, post a fresh command or ask a maintainer to check.

Reads get up to three attempts for transient network or GitHub service errors. Before repeating an assignment or label change the workflow checks whether the previous write succeeded. An uncertain receipt stops the run to avoid duplicate comments. Permission and input errors need manual review.

### Three required checks

- **PR coordination** uses the base branch rules. Link an open issue created before the PR and assigned to you. Shared work and overlapping paths are flagged for review. Conflicting new component directories block the check.
- **Content and components** checks workflow syntax, tracked files, handbook links, component metadata, upstream integrity and release packaging. The same job runs the [backend checks](../backend/README.en.md) and [migration map](backend/migration-map.en.md) using synthetic records and no deployment parameters.
- **Site build and tests** runs catalog and roadmap manifest tests, compiles examples and checks the client, server, AI tools, production build, launch and static links. See [the workflow](../.github/workflows/contributions.yml).

Use Node.js 24 at the repository root. Stage new files for the tracked-file checks. Follow the [setup guide](../CONTRIBUTING.en.md) before running the pilot tests.

```sh
node --test tools/issue-claim.test.mjs tools/pull-request.test.mjs
node tools/repo-check.mjs
node tools/community.mjs check
node --test tools/pilot/gallery/*.test.mjs tools/pilot/roadmap/*.test.mjs
```

The Go pilots use the Go 1.26 series, read only public modules and keep their test services on loopback. **Site build and tests** runs both pilots; performance numbers are recorded but are not cross-machine pass thresholds.

```sh
go -C tools/pilot/roadmap test -count=1 ./...
node tools/pilot/roadmap/compare.mjs
go -C tools/pilot/gallery test -count=1 ./...
go -C tools/pilot/gallery vet ./...
```

Run [actionlint 1.7.12](https://github.com/rhysd/actionlint/releases/tag/v1.7.12) at the repository root. Check for overlaps before submitting and include `Closes #ISSUE_NUMBER` and your test results in the PR body.

After the build the [site rehearsal](backend/site.en.md) starts Go, Node and temporary PostgreSQL. It checks page and workspace routes, CLI, MCP and synthetic sessions without production credentials. Follow the guide to run the separate browser exercise.

### For maintainers

- [Issue assignment](../.github/workflows/issue-claim.yml) and main sync run separately. Sync uses the default branch script and an ephemeral token to read checks and manage labels, comments and [branch updates](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch). It never checks out PR code. PR checks remain read-only. Retry the sync workflow manually on main or select **Disable workflow** to pause either workflow.
- The [rehearsal](../.github/workflows/swan-production.yml) runs manually, when the main repository publishes a full release, or on main changes to Dockerfile, Compose, Caddyfiles, packaging and release validation scripts, or the rehearsal itself. A plain tag push does not trigger it. The temporary runner uses an example domain to validate the archive, proxy configuration, container health, launch and static links. It never publishes images, deploys the website or requests certificates.
- GitHub documents [issue comments](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issue_comment), [concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) and [assignment permissions](https://docs.github.com/en/rest/issues/assignees).
