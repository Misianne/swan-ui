# Operations permissions, moderation, feedback and privacy

[简体中文](ops-gate.md) · English · [Migration map](migration-map.en.md) · [Acceptance issue #348](https://github.com/ithtelab/swan-ui/issues/348)

Node and SQLite still serve the site and own all business writes. Four HTTP tests check the existing service. The new [Go candidate](../../backend/apps/api/internal/opsprobe/feedback.go) exercises claiming and replying to one synthetic feedback thread using the [role handoff](role-handoff.en.md) and [migration 001](../../tools/pilot/postgres/001.mjs). It registers no HTTP route. Other operations writes and cleanup jobs remain with Node.

## Reproduce locally

Use an ordinary account, Node.js 24.16 or a later 24.x release and Go 1.26.x. Run from the repository root. Use `npm.cmd` in Windows PowerShell. Initial dependency installation needs network access. The HTTP tests use ephemeral loopback ports. The last command requires exclusive use of `127.0.0.1:4556`. Run it separately from other database exercises.

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/opsprobe
go -C backend/apps/api vet -mod=readonly ./internal/opsprobe
node --test tools/pilot/ops-gate/*.test.mjs
node tools/pilot/ops-gate/postgres.mjs
```

The standalone Go test skips the database scenario. The [launcher](../../tools/pilot/ops-gate/postgres.mjs) takes no accounts, backups, paths or connection parameters. It creates a temporary SQLite pair and PostgreSQL cluster, disables source sync and uses only synthetic accounts and inbox notifications. Expect a final JSON line with `tables=62`, `revoked=1`, `claimWinners=1`, `replyWinners=1`, `notifications=1`, `retryApplied=0` and all boolean checks true. Timing describes only this run. Share counts, exit code or failure stage only. Keep temporary databases, logs, credentials and exports private.

## Existing service checks

| Check | Pass condition |
| --- | --- |
| [Menus and permissions](../../tools/pilot/ops-gate/menu.mjs) | Run both levels of the admin components' menu filters with identities from HTTP. Compare all 22 admin GET paths for owner, editor, reviewer, support, finance, auditor and ordinary member. Check the staff directory separately from the personal role view. Channels and picks use the same endpoint as curation. This check does not launch a browser. |
| [Revocation and feedback](../../tools/pilot/ops-gate/operations.test.mjs) | A support agent opens a thread and becomes an auditor. Claiming with the old session returns 401. Submitting the same form after login returns 403. Neither attempt changes the thread or creates a claim audit. Two authorized accounts race to claim, then the winner submits two concurrent replies. Each race returns one 200 and one 409. Check handler, audit, message and notification. |
| [Review and takedown](../../tools/pilot/ops-gate/operations.test.mjs) | Duplicate approvals, competing approval and rejection, and duplicate copyright takedowns each produce a single decision. Check reviewer, revision, public visibility, case timeline and both recipients' inboxes. An outdated edition returns 409. |
| [Metrics](../../tools/pilot/ops-gate/privacy.test.mjs) | DNT, GPC and the site switch each suppress page, conversion and work counters. Advance a fixed clock across Beijing midnight. Restore the signed pair with collection disabled. Keep today and the previous 89 days, remove the preceding day and count a new event once after re-enabling collection. |
| [Export and erasure](../../tools/pilot/ops-gate/privacy.test.mjs) | A support agent's export includes their own feedback, case timeline and board. It excludes another member's assigned thread, share token and recovery key. An open case blocks closure. Restore pending requests to test cancellation, token expiry and simulated due-date cleanup. Check anonymized audit history, preservation of another member's conversation and exactly one reassignment to the open queue. Restore a post-cleanup backup and check again. |

The [static role table](../../tools/pilot/access/role-table.test.mjs), [HTTP role matrix](../../prototype/tests/security-role-matrix.test.mjs), [feedback](../../tools/pilot/site/feedback-actions.mjs), [rights](../../tools/pilot/site/rights-actions.mjs) and [account lifecycle](../../prototype/tests/p0-account-lifecycle.test.mjs) checks retain their separate coverage of actions, object permissions, sequential retries and outstanding obligations.

## PostgreSQL transaction and rollback

1. Freeze the synthetic source, verify the signed restore, import 62 tables and check relationships. An explicit reviewer grant overrides the legacy editor field. The existing Go role writer grants support access and revokes the old session. The fixture issues a new temporary session.
2. The [restricted database role](../../tools/pilot/ops-gate/candidate.mjs) looks up one identity by supplied session digest. Column grants and row policies constrain writes to feedback, notes and inbox. Transactions take a shared lock on the settings row, lock the thread for update and recheck the session before commit. The barrier releases only after PostgreSQL reports both connections waiting on the same table. Fail the audit insert in one run and revoke the session while a reply waits for audit in another. Both must roll back the thread, note, notification and audit.
3. Stop writers, sign the changes and shut down PostgreSQL. [Recovery](../../tools/pilot/ops-gate/recover.mjs) restores to a new directory, replays the role grant and runs the [original Node handler](../../prototype/src/support.mjs) in a savepoint. Compare business fields after checking timestamp bounds and ID ordering, then roll back those reference writes. Replay preserves the committed PostgreSQL IDs and timestamps, including sequence gaps after failed transactions. An invalid signature or interrupted final notification leaves the restored state unchanged. Retrying applies zero new rows.
4. Compare all 62 table digests, preserving binary cells, duplicates and 64-bit integers. Only the separately verified invitation revocation time is normalized across restores. Reopen Node, reject the old session and check that a fresh member login sees one reply and one notification.

The candidate covers an open unassigned thread and its handler's first fixed reply. Reassignment, follow-ups, recommendation acceptance, long threads, full inboxes and external delivery remain outside the exercise. Replay is specific to this ordered, offline synthetic batch. A live handoff still needs a common locking protocol, a write and job freeze, complete change capture and verification, and separate approval. On failure stop the exercise, retain the current writer and keep all temporary data out of the live site.
