[Site](site.en.md) · [Migration map](migration-map.en.md) · [Recovery](recovery-drill.en.md) · [Static releases](static-release.en.md) · [简体中文](runtime-gate.md)

# Runtime checks, cleanup and staged rollback

**Node still handles the default site. Node and SQLite remain the only business writer.** [#349](https://github.com/ithtelab/swan-ui/issues/349) exercises reads and recovery on disposable sites. Of the 119 method and path combinations in the rehearsal, Go serves only `GET /api/roadmap`, `GET /api/gallery` and `GET /api/popular` directly. The same Node process handles the other 116. Probes, pages and offline imports are counted separately. Passing standalone Go package tests leaves this routing unchanged.

## Reproduce from the repository root

Prepare Go, Node.js 24.16 or newer 24.x, locked dependencies and the five-language build following the [site guide](site.en.md). Install the PostgreSQL drill dependencies as in [#343](recovery-drill.en.md). Run as an ordinary user. The last two commands share loopback port 4556 with the other database drills. Run them sequentially. These commands take no personal database or service address.

```sh
node tools/pilot/migration-map/check.mjs --json
node --test tools/pilot/runtime-gate/check.test.mjs tools/pilot/migration-map/check.test.mjs tools/pilot/postgres/recovery-drill.test.mjs "tools/pilot/static-release/*.test.mjs"
go -C backend/apps/api test -mod=readonly -count=1 ./internal/platform ./internal/sitebridge ./cmd/swan-pilot
node backend/tools/fixture/run.mjs --check-site
node tools/pilot/postgres/recovery-drill.mjs
node tools/pilot/runtime-gate/cleanup.mjs
```

- `--check-site` runs the [runtime check](../../tools/pilot/runtime-gate/site.mjs). Each round checks GET and HEAD on `/livez`, `/readyz` and `/api/health` for handler, 200, no-store and no cookies. GET returns only `ok: true` and HEAD has an empty body. Go handles liveness and readiness. The pilot pings PostgreSQL within 500 ms and allows 2 s to drain. The standalone `swan-api` probe only covers its service shell. Node checks site files and both databases. A copy with missing pages returns 503 even with intact databases. Go tests also cover timeouts, overlapping probes and draining.
- An independent loopback [static store](../../tools/pilot/static-release/release-store.mjs) publishes miniature releases A, B and C, then explicitly selects B and A. Each round verifies the current HTML, cache policy and all retained CSS, entry and lazy script hashes. API requests go directly to the same running site. The static server's mock core is excluded. For all five languages, the client also checks component and missing-work pages for GET, HEAD, 200 / 404, `lang`, CSP and stable HTML digests. This does not replace deployed assets or test browser rendering.
- Only the test client selects a destination for each read batch. A uses Node directly, B adds the Go roadmap and C adds gallery and popular reads sharing one public snapshot. Roll back the last two together, then roadmap. Each step checks `X-Swan-Handler` and the full JSON response. Direct Node responses omit that header. The comparison uses popular sorting for a stable gallery. The existing check compares the featured countdown separately. The existing fault injection checks 503 responses. No automatic fallback, write replay or service routing change occurs.
- The [cleanup drill](../../tools/pilot/runtime-gate/cleanup.mjs) reuses [#343's synthetic pair and signed restore](../../tools/pilot/postgres/source.mjs) under a write freeze. Verify all 62 tables before adding counting triggers to each fresh copy. Run a timer first, a policy read first and concurrent reads around an active timer's deadline. In each case repeat concurrent policy and demo market reads, stop the service and repeat on the same copy after restart. Verify one deletion request removal and one revision increment, one deletion from each of three retention tables, one order cancellation, one coupon release and one expiry ledger insertion. Preserve recent counters, the paid order and its used coupon. Check both databases and the staging digest. The counters measure committed row changes.

On 2026-12-18 the local run on Windows x64, Node 24.16.0 and Go 1.26.5 used `c507152` plus these checks. All 119 method combinations, success and rejection for 146 actions, and gallery failure and recovery passed. Direct Go reads followed 0, 1, 3, 1, 0. #343 verified 62 tables, 69 rows, 42 links and zero orphans. Retry skipped the import and the injected interruption rolled back. Each cleanup scenario recorded seven distinct effects once and zero extra effects after restart.

A second site run with the `39bf738` integration code included the [visibility check for #344](https://github.com/ithtelab/swan-ui/issues/344) on the same fixture. Gallery, popular, web, CLI, MCP and digest checks passed across 12 publication states. A disposable copy deliberately counted one order change twice and the check rejected it. Keep sanitized stages, counts and exit codes only. Exclude raw responses, credentials, temporary directories and logs.

## Stop points and recovery owners

The mode pair follows `site.tasks` and `site.checkTasks` in the [inventory](../../tools/pilot/migration-map/inventory.mjs). `disabled` covers the scheduler or outbound capability. Simulated codes and fixed source samples can still be used. `offline` means a separate command. The defaults distinguish intervals, business deadlines, lock waits and execution timeouts. Confirm completion explicitly when a job has no overall limit. Keep the affected entry closed after a timeout or uncertain outcome until the responsible team reconciles it.

| Task | Current executor | Interactive / automated | Stop point | Timeout or deadline | Owner | Restart condition |
| --- | --- | --- | --- | --- | --- | --- |
| `development upstream poll` | Node development process | disabled / disabled | Stop polling and cancel requests | Every 24 h, 12 s per request | Development | Start one development poller only |
| `pending deletion sweep` | Node timer and reads | node / node | Stop timer and block policy, account and indirect reads | 24 h grace, no overall sweep limit | Accounts | Reconcile deadlines, cancellations and obligations before one sweeper resumes |
| `verification delivery` | Node mailer | disabled / disabled | Pause codes, resets and test sends, check in-flight results | SMTP DNS 8 s, connection and greeting 10 s each, socket 15 s, no separate initial lookup deadline | Accounts | Invalidate old codes and reconcile sends before resuming delivery last |
| `due source sync` | Node editorial service | disabled / disabled | Pause manual and timed sync and drain candidate writes | Check every 1 h, fetch 18 s | Editorial | Verify authorization, progress and duplicates before starting one scheduler |
| `local archive watcher` | Local Node process | disabled / disabled | Stop polling and drain the import child | Poll every 5 s, child 600 s | Catalog | Compare archive signatures and import records before watching |
| `21st import` | Node command with Python extraction | offline / offline | Stop import and preserve library separately | Extraction 300 s, lock wait 5 s, no overall timeout | Catalog | Check licenses, component signatures and payload digests |
| `MotionSites import` | Node starts Python | offline / offline | Stop import and preserve motion separately | Python child 600 s | Catalog | Verify authorization and site-to-HTML mapping |
| `tile rendering` | Python browser driver and Node compiler | offline / offline | Stop rendering and isolate partial output | 27 s per capture | Assets | Check source versions before filling gaps |
| `media cache warmup` | Node command | offline / offline | Pause warmup and cache-miss downloads | Download 45 s, no batch timeout | Assets | Verify permissions and clear stale entries before warming on demand |
| `compile queue` | Node scheduler with a studio child in the pilot | node / node | Stop submissions, cancel or drain and discard late results | Default 30 s, pilot studio 15 s, including queue time | Workspace | Recheck identity and draft version before opening a new queue |
| `site preview queue` | Node preview queue | node / node | Block previews and drain queued and running work | Queue 1.5 s, execution 30 s | Preview | Wait for the compiler to settle, clear versioned caches and check visibility |
| `mock job expiry` | Node mock generator | disabled / node | Cancel mock jobs and timers | Execution 15 s, review 300 s | Workspace | Reconcile saved drafts and quota, keep disabled by default |
| `page retention` | Node startup, reads and writes | node / node | Stop collection, admin reads and restarts | Retain 90 days, no overall cleanup limit | Analytics | Check dates, allow startup cleanup and then collect |
| `creator retention` | Node startup, reads and writes | node / node | Block work events, insights and restarts | Retain 90 days, no overall cleanup limit | Analytics | Check works and dates before counting |
| `order expiry` | Node demo commerce | node / node | Block order and business admin reads and writes | Pending orders expire after 15 min, no overall cleanup limit | Demo commerce | Reconcile coupon, ledger and state per order |
| `static site build` | Node build command | offline / offline | Stop builds and entry changes, retain previous bundle | No batch timeout | Release | Check HTML and hashed assets before switching |
| `machine-readable files` | Node build script | offline / offline | Pause index generation and publication | No separate timeout | Release | Rebuild from one public revision and recheck removals |
| `share metadata` | Node page requests | node / node | Pause share rendering and cache publication | No separate timeout | Release | Verify edition and author visibility before refreshing caches |
| `paired backup` | Node backup command | offline / offline | Pause backups and pruning, finish active copies | Lock wait 5 s, no batch timeout | Database | Sign one backup under freeze and confirm one writer before resuming schedules |
| `signed restore` | Node restore command | offline / offline | Block concurrent restores and target reuse | Some database lock waits 5 s, no batch timeout | Database | Verify offline, restore to a fresh directory and check before handoff |

If new writes exist, switching reads back cannot recover them. Follow the [recovery procedure](recovery-drill.en.md) to block writes and reads with side effects, drain work, preserve both snapshots and ordered deltas, verify signatures, restore to a fresh directory and replay transaction by transaction. Keep writes frozen on any gap, failed reconciliation or unclear ownership. Cross-process exclusion, power loss, outbound delivery, production recovery time and live cutover remain untested.
