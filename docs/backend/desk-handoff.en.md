# Saves, history and project board rollback

[中文](desk-handoff.md) · English · [Migration map](migration-map.en.md) · [Acceptance issue #345](https://github.com/ithtelab/swan-ui/issues/345)

Node and SQLite remain the site's only writer. The [Go candidate](../../backend/apps/api/internal/deskwrite/) runs only in a synthetic exercise and has no HTTP route. The launcher applies [001](../../tools/pilot/postgres/001.mjs) to a temporary PostgreSQL cluster. It takes no account, connection address, file or command argument.

## Reproduce locally

Use an ordinary account, Go 1.26.x and Node.js 24.16 or a later 24.x release. Run from the repository root. Use `npm.cmd` in Windows PowerShell. The first install needs network access. Run separately from other checks that use `127.0.0.1:4556`.

```sh
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/deskwrite
go -C backend/apps/api vet -mod=readonly ./internal/deskwrite
node tools/pilot/postgres/desk-check.mjs
```

Expect a final JSON line with `ok=true`, `members=2`, `concurrentWinners=1`, `retryAttempts=2`, `sqliteReadback=true` and all remaining flags true. The standalone Go test skips the database exercise. On failure, report just the stage and optional test line, keep Node serving writes and rerun with a fresh temporary cluster after investigating.

## Transactions and evidence

| Area | Behavior verified by the [synthetic check](../../tools/pilot/postgres/desk-check.mjs) |
| --- | --- |
| Identity | [Temporary grants](../../tools/pilot/postgres/desk-runner.mjs) separate two account roles and a read-only guest. Column grants and row policies limit visibility. Go resolves a valid session digest, checks the displayed account and enabled status, then checks again before commit. A stale tab gets a conflict. Expired and revoked sessions fail. |
| Desk | Changes lock the account row and merge `saved`, `recent` and `_desk` into its latest state. Removing a save clears its date and folder references. Forgetting a visit affects only history. Checks cover pause, clear, repeats, legacy missing dates, independent writes and fresh processes. The [Node rules](../../prototype/src/desk.mjs) supply expected state. |
| Boards | Only the owner can read private details or edit. Saving a title and cover or enabling sharing checks item, cover and section ownership. Updates match board ID, owner and expected revision and append the original audit action in the same transaction. One concurrent edit wins. Revocation clears the token. Sharing again generates a new random 24-byte token. Guests receive only title, description, theme and update time. Disabled or deleted owners hide even a remaining public row. |
| Rollback | A deferred foreign key rejects the audit at commit. A second test revokes the session while the writer waits on the audit table. Accounts, boards, sections, items, sessions and audit rows stay unchanged except for the administrator's deliberate revocation. |
| Node readback | At revisions 3 and 6, copy committed account state and three board tables into in-memory SQLite. The original `readDesk` and [projectBoards](../../prototype/src/project-boards.mjs) readers verify folders, cover and section membership, denial of cross-account access and the same link before and after revocation. |

Each operation uses one `READ COMMITTED` transaction. Retry the whole transaction only on confirmed PostgreSQL aborts `40001` or `40P01`, with three attempts at most. One injected `40001` at audit insertion leads to two attempts and one committed audit. Repeating save, unsave or forget leaves state unchanged. Visits update timestamps. Replaying a board edit with its old revision conflicts. Reread state after an uncertain commit before deciding what to submit.

## Cutover limits

The exercise covers only these operations and partial readback. A synthetic catalog determines availability. Full publication rules, ranking caches, the board editor, exports and site sessions remain outside this exercise. Per-account database roles are specific to the fixture. Concurrent administration can still change a session between the final check and commit.

Before cutover, coordinate the writer and lock order. Freeze writes and reconcile account state, board revisions, audits, revoked shares and resource ownership. If new writes have committed, verify complete deltas, invalid sessions and revoked links in an isolated restore before falling back, then rebuild ranking caches. Whole-database incremental recovery is untested here. Never import trial data into the site.
