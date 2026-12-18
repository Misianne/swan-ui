# Studio source and revision handoff rehearsal

[简体中文](studio-handoff.md) · English · [Migration map](migration-map.en.md) · [Issue #346](https://github.com/ithtelab/swan-ui/issues/346)

Node and SQLite retain all site writes. The [Go candidate](../../backend/apps/api/internal/studiowrite/) has no HTTP entry point. It exercises saving, restoring, requesting review and withdrawing free source projects with synthetic data in disposable PostgreSQL. It never submits work to the site, runs project code or approves publication.

## Reproduce

Run as an ordinary user from the repository root with Go 1.26.x and Node.js 24.16 or a later 24.x release. Initial dependency installation requires network access. Windows PowerShell users can use `npm.cmd`. Run separately from any other drill using `127.0.0.1:4556`.

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/studiowrite
go -C backend/apps/api vet -mod=readonly ./internal/studiowrite
node tools/pilot/postgres/studio-check.mjs
```

Go tests alone skip the database case. The last command accepts no arguments, credentials, addresses or paths. The [launcher](../../tools/pilot/postgres/studio-runner.mjs) builds the test binary offline and passes random credentials over standard input. It uses the existing [001 schema](../../tools/pilot/postgres/001.mjs). Extra views, row policies and fault injection are temporary. Expect `ok=true`, `members=2`, `nestedFiles=3`, `concurrentWinners=1`, `history=10`, `quotaChecks=3`, `retryAttempts=2` and `sqliteReadbacks=4` in the last JSON line. All other boolean checks should be true.

## What the drill checks

| Area | Evidence from the [rehearsal](../../tools/pilot/postgres/studio-check.mjs) |
| --- | --- |
| Access | Each of two writer roles can access only its member’s drafts and history. Go checks the session digest, database time, expected account, suspension and pending closure, then rechecks the identity before commit. The guest can only query a limited projection. None of the three roles can access the underlying `ops.editions` table or change authors and covers. |
| Projects and history | The [editor serializer](../../liquid-glass/src/site/space/lab-project.ts) supplies nested TSX and CSS, including a Chinese path. Round trips preserve paths, relative imports, newlines and file order. Exactly one concurrent save wins. Restoring creates a new draft from a historical source and current metadata. It preserves the current cover and credit and never restores rights confirmation. Cover digests indicate stale or matching art. A rename adds no source history. Only the latest ten changed, nonempty sources remain. |
| Review and remixes | The [site rules](../../prototype/src/studio.mjs) require confirmation of publishing rights, metadata and a cover, plus email verification where configured. Limits are 50 works, six pending reviews and 18 review requests over 24 hours per member. A remix retains the approved source URL, credit, license and described changes. The server records `originalEdition` and `originalLicense`. Saving or restoring a pending work fails. Withdrawal returns it to draft. |
| Public delivery | Delivery requires the specified approved edition. Hidden works, disabled authors, paid items, reference-only sources, external finds and unknown licenses are excluded. AI reads require explicit permission on that edition. Neither the pending nor withdrawn draft replaces its title, code or cover. |
| Rollback and readback | Deferred foreign key checks fail at commit for both review and withdrawal. Two more cases revoke the session or change the parent while the audit insert waits. Row comparisons cover works, history, art digests, editions, audit and sessions. Only the competing changes survive. [Original Node readers](../../tools/pilot/postgres/studio-baseline.mjs) inspect versions 4, 5, 6 and 18 in memory-only SQLite after restore and rename, review request, withdrawal and history pruning. They also check cross-account denial. |

Writes use `READ COMMITTED`, a transaction lock per author, a work row lock and updates conditional on member, work and version. Only explicit PostgreSQL abort codes `40001` and `40P01` allow retries, up to three attempts. One injected `40001` yields two attempts and one audit row. Failures report only the stage and an optional test line. Read the current revision and audit before replaying a creation or review request after an ambiguous commit.

## Scope and recovery

The candidate covers free originals and on-site remixes in `code` format. It accepts canonical `swanStudio:1` projects from the editor and single snippets. Limits are 12 files, eight path segments, 96,000 UTF-16 code units across files, 128,000 units in the envelope and 48,000 units per standalone snippet. It additionally rejects noncanonical serialization and folder-import exclusions. A remix review request must supply the expected parent edition. It reuses previously sanitized covers. A new draft without a cover cannot go directly to review. Directory and ZIP handling, cover uploads, HTML, external links, paid entitlements, review decisions, takedowns, compilation, caches, asynchronous delivery and generation jobs are outside this drill.

On failure, stop and recreate the temporary cluster. Node continues serving the site. A live handoff still requires shared writer locks and revocation ordering, closing the race between final checks and commit, and checking legacy data, email policy and parent eligibility at approval time. If new writes exist, freeze writers and reconcile drafts, history, covers, parent editions, approvals, audit and session revocations in an isolated copy before rebuilding public caches. This drill performs no production switch or full incremental replay. Never import its temporary data into the site.
