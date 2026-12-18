# Mock generation jobs and rollback

[中文](generation-handoff.md) · English · [Migration map](migration-map.en.md) · [Acceptance issue #346](https://github.com/ithtelab/swan-ui/issues/346)

The [Go candidate](../../backend/apps/api/internal/generationjob/) rehearses job states only. Node and SQLite still own site requests and writes. The site's mock remains off by default. This exercise has no HTTP route, scheduler, real model, compiler service or external billing. `ready` means the test supplied a fixed success response. Go returns no source, patch, confirmation proof or raw diagnostics and cannot apply a draft change.

## Reproduce locally

Use an ordinary account, Go 1.26.x and Node.js 24.16 or a later 24.x release. Run from the repository root. Windows PowerShell users can use `npm.cmd`. The first three commands prepare dependencies and require network access on first use. The race detector requires a C compiler. Run separately from other exercises on `127.0.0.1:4556`.

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 -race ./internal/generationjob
go -C backend/apps/api vet -mod=readonly ./internal/generationjob
node tools/pilot/postgres/generation-check.mjs
```

Standalone Go tests skip the temporary database case. The [comparison runner](../../tools/pilot/postgres/generation-check.mjs) takes no arguments, accounts, files or connection addresses. It records synthetic outcomes from the [original mock](../../prototype/src/generation.mjs) on in-memory SQLite with a fixed compiler response. It then applies [001](../../tools/pilot/postgres/001.mjs) to a disposable PostgreSQL instance and compares phase, reason and usage with Go.

Expect a final JSON line with `ok=true`, `observations=17`, `guards=12` and `usageStorage="memory"`. All other flags should be true. Failure output is limited to a stage and an optional test line number. Keep the original service in charge and rerun in a fresh exercise environment after investigating.

## Acceptance and limits

| Area | Pass condition |
| --- | --- |
| Admission and retry | Repeating the same account, request key and options reserves one unit. Changed options conflict with the original key. After cancellation, timeout or compile failure the old key retrieves the old task. A fresh key starts a new attempt. Each accepted task uses one mock unit from a daily quota of 12 per account, reset at midnight UTC. |
| Cancellation and expiry | [Unit tests](../../backend/apps/api/internal/generationjob/store_test.go) cover 32 concurrent duplicate starts, cancellation during response validation, duplicate success and failure responses, rejection, cleanup and capacity. The queue through compilation shares one 15-second deadline. A ready task expires after five minutes. Each operation checks the clock. Late responses cannot replace a terminal state. |
| Access and revisions | [Temporary views](../../tools/pilot/postgres/generation-fixture.mjs) isolate sessions and drafts by role. Go checks the session, owned draft and authorized published edition in one query per operation. Twelve cases cover session expiry, account disablement, AI grant withdrawal, a new price, hiding, creator disablement, a new edition, source changes within one edition, a draft revision, pending review, a new owner and a restricted license. Invalid sessions receive no task details. A failed draft or material check marks the task `failed`. Restoring those rows cannot revive it. |
| Data boundaries | Two temporary roles can read only the specified views and have no access to underlying business tables. The fixture selects one synthetic published community component, excluding unpublished edits and the built-in library. It checks accounts, sessions, drafts, editions, history, orders and the market ledger before and after each change and reversal. Go cannot modify those records or contact a provider through this exercise. |

## Usage and rollback

The original mock creates SQLite `ops.generation_usage` only when enabled and keeps usage and request digests across service restarts. `001` omits that table. This exercise adds no tables. The Go ledger keeps key and option digests, owner, task ID and acceptance time inside a single `Store`. After `DiscardJobs`, old keys return a gone error and accepted usage still counts. A new store or process loses these records. This design cannot restore or enforce real quotas or support billing.

Stop the exercise to discard its jobs. The launcher shuts down the temporary cluster and removes its directory. Keep the site mock disabled and never import exercise data into the site. Before a future handoff, stop admission, cancel unfinished jobs and reconcile confirmed draft revisions, request digests and quotas. Verify cross-process deduplication, usage cleanup on account deletion and recovery separately. This exercise does not cover cross-process recovery, event streaming or confirmed draft writes.
