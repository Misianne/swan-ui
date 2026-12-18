[Migration map](migration-map.en.md) · [Database drill](../pilot/56.md) · [Role rollback](role-handoff.en.md) · [#343](https://github.com/ithtelab/swan-ui/issues/343) · [简体中文](recovery-drill.md)

# Migration batches and recovery when reads can write

**Node remains the sole writer on the current site.** This disposable synthetic drill covers two risks. An incomplete batch can arrive with freshly computed checksums. The first policy read after recovery can delete a due account across both databases. Blocking POST and PATCH alone still allows writes.

## Reproduce the checks

Run as an ordinary user with Node.js 24.16 or a later 24.x release from the repository root. Initial installation requires network access. With the locked dependencies installed, run the last two lines. Windows users can use `npm.cmd`. Run the last command separately from other drills sharing loopback port 4556. It takes no paths, connection strings or business inputs. The [isolation helper](../../tools/pilot/postgres/inventory.mjs) clears database and site settings from the environment. Automatic source sync is disabled and the drill sends no mail.

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
node --test tools/pilot/postgres/recovery-drill.test.mjs
node tools/pilot/postgres/recovery-drill.mjs
```

[Offline tests](../../tools/pilot/postgres/recovery-drill.test.mjs) cover metadata, rows, binary values, migration history and both task registers. The [standalone drill](../../tools/pilot/postgres/recovery-drill.mjs) prints one JSON line on success and exits with code 0. On failure it reports only the stage and exits nonzero. Share only versions, counts, timings, the failure stage and exit code. Keep temporary directories, raw logs, requests and database files private.

Local run on 2026-12-18 using `3ef2ee2` plus this tooling, Windows x64, Node 24.16.0 and PostgreSQL 17.12. Timings describe this small sample only.

| Check | Observed | Acceptance criteria |
| --- | --- | --- |
| Batch and version | Format 1, migration 001, six rejected cases | Reject a missing table, reversed table order, one duplicate row lost in a re-sealed batch, an unknown format, an extra migration version and a changed applied SQL digest before invoking the importer. |
| Temporary PostgreSQL | 62 tables, 69 rows, 42 relationship checks, 0 orphans, 5654 ms | Break a publication link and verify every table and the batch marker are empty after rollback. Check every row count and SHA-256 on import and retry. `retryApplied=false`. Timing includes cluster creation and shutdown. |
| First fresh directory | 173 ms, policy read returned 500 | Interrupt the end of the deletion transaction. After shutdown, verify the account, disabled status, deletion request, secret record and site revision remain intact. Reject reuse of this directory. |
| Second fresh directory | 61 ms to prepare, 550 ms including journeys | Verify signatures and restore again. Startup clears three stale metric rows. Two policy reads return 200. Exactly one deletion commits, clearing both the account and its deletion records and advancing the site revision once. |
| Account journeys | 7926 ms overall | The old session sees an anonymous identity and receives 401 on private boards. After login, admin access returns 403. Two private boards with case-distinct IDs retain separate sections and items. A repeated acknowledgment preserves the first read timestamp. After logout the inbox returns 401. Reopening confirms zero sessions and one opened message. |

The [paired backup](../../prototype/src/paired-backup.mjs) uses strict signing and verification after the last synthetic writer closes. The staging restore removes sessions and recovery records and revokes invitations with remaining capacity. The drill locks the original pair and checks the schema fingerprint of all four stores against [migration 001](../../tools/pilot/postgres/001.mjs). Only account and operations tables enter PostgreSQL. The [baseline](../../tools/pilot/postgres/recovery-baseline.mjs) pins the SQL digest and records table order and summaries from the trusted staging restore. Every import checks metadata, row shape, raw values, declared checksums and the target's migration history. Sorting row hashes preserves duplicate counts. `verification.details` lists the count and digest for each table. Compare values within one run because some fields are randomized.

Both recovery attempts start after PostgreSQL stops. Each uses [verifiedRestore](../../tools/pilot/postgres/migrate.mjs) to compare all 62 tables before setting a synthetic deletion deadline to zero on the new copy. This keeps the timer idle while allowing a [policy read](../../prototype/src/member-life.mjs) to run the sweep. Only the first copy has a fault injected. Preparation time includes signature checks, comparisons and staging the due job. Startup retention runs independently of the deletion transaction. The failed copy stays isolated until the final checks. The tool rechecks the staging digest and removes its temporary files. It never takes over application writes or generates new business deltas to replay.

## Who stops and resumes work

This register guides cutover review. Names match the [task inventory](../../tools/pilot/migration-map/inventory.mjs). The run measured only the behaviors in the results table. Assign an on-call person to each function before any handoff.

1. The maintainer blocks business traffic including reads with side effects and pauses scheduled and offline work. Each owner drains transactions, queues and outbound requests, recording the last commit and pending work. Confirm exclusive write reservations on the pair before taking a signed backup.
2. The database owner isolates the target and verifies signatures before restoring to a new directory. If new writes exist, preserve snapshots on both sides and ordered deltas first. Replay within the original transaction boundaries. On any gap or failed comparison keep writes frozen and preserve both copies.
3. Operations checks startup writes, permissions, stale sessions, notifications and entitlements on an isolated copy. The maintainer confirms one writer and the rollback point before opening requests. Resume tasks in groups using the checks below. Verify outbound work and delivery last. Keep one scheduler.

| Inventory task | Owner | Stop point | Restart condition and order |
| --- | --- | --- | --- |
| `development upstream poll` | Development | Stop polling and cancel outstanding queries | Resume a single poller in development only |
| `pending deletion sweep` | Accounts | Stop the timer and block policy, account and indirect callers | Check due dates, cancellations and outstanding obligations before allowing one sweeper |
| `verification delivery` | Accounts | Stop verification, reset and test sends and reconcile in-flight outcomes | Invalidate old codes, reconcile sent items and resume delivery last |
| `due source sync` | Editorial | Pause manual and timed sync and wait for candidate writes | Check permissions, progress and duplicates before restarting one scheduler |
| `local archive watcher` | Catalog | Stop directory polling and drain imports | Compare signatures and import records, deduplicate, then watch |
| `21st import` | Catalog | Stop offline imports and retain library separately | Check licenses, component signatures and payload hashes |
| `MotionSites import` | Catalog | Stop offline imports and retain motion separately | Check permissions and site-to-HTML mapping |
| `tile rendering` | Assets | Stop rendering and isolate partial files | Check source versions before filling gaps |
| `media cache warmup` | Assets | Pause warmup and cache-miss downloads | Check authorization and clear stale entries before warming |
| `compile queue` | Workspace | Stop submissions, drain or cancel jobs and discard late results | Check identity and draft revision before opening a fresh queue |
| `site preview queue` | Preview | Block preview requests and wait for zero active and queued jobs | Clear versioned caches and verify visibility |
| `mock job expiry` | Workspace | Cancel mock jobs and timers and reconcile confirmed drafts | Keep disabled by default and review usage tables separately |
| `page retention` | Analytics | Stop collection, admin metric reads and service restarts | Verify date boundaries, allow startup cleanup, then collect |
| `creator retention` | Analytics | Stop work events, insight reads and service restarts | Align works and retention windows before cleanup and counting |
| `order expiry` | Demo commerce | Block order and business admin reads and mutations | Reconcile each order, coupon reservation and ledger event before resuming the demo |
| `static site build` | Release | Stop builds and entry swaps and retain the previous release | Verify entry points and hashed assets before publishing |
| `machine-readable files` | Release | Stop generating and publishing indexes | Rebuild from the same public version and check removals |
| `share metadata` | Release | Pause dynamic share rendering and cache publication | Verify public editions and author visibility before refreshing caches |
| `paired backup` | Database | Pause scheduled copies and pruning and finish active copies | Take one controlled backup under freeze and resume schedules after confirming a single writer |
| `signed restore` | Database | Block concurrent restores and target reuse | Verify offline, restore to a fresh directory, then hand over after verification |

### Writes hidden in startup and read paths

- [Startup](../../prototype/server.mjs) expires sessions and initializes tables. [Curation initialization](../../prototype/src/curation.mjs) can populate channels, candidates and preferences. Compare static digests before startup even with automatic sync disabled.
- `GET /api/policy`, account, full desk, readiness and some member and delivery reads can trigger account deletion directly or indirectly. Stopping the timer alone leaves this path open.
- [Traffic metrics](../../prototype/src/traffic.mjs) and [creator insights](../../prototype/src/creator-insights.mjs) can purge old rows on startup, reads across a day boundary and collection. [Demo commerce](../../prototype/src/demo-commerce.mjs) checks for expired orders on enabled market reads and business admin queries, potentially releasing coupons and appending ledger records.
- Previews and public detail reads may start compilation or populate media caches. Health probes may write temporary files. Isolate those requests, directories and processes during a freeze.

## Evidence still required before cutover

The small run leaves open recovery time and tolerable data loss at realistic scale, concurrent writer exclusion, cross-file crash consistency, key custody and rotation, independent catalog and configuration restores, delivery reconciliation and scheduler races. Preferences and [role replay](role-handoff.en.md) have separate samples. Ordered deltas, deletes and multi-table replay across all domains still need verification. Any live cutover requires separate review and authorization.
