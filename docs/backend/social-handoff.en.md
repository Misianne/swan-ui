# Creator profiles, follows and inbox rehearsal

[简体中文](social-handoff.md) · English · [Migration map](migration-map.en.md) · [Issue #345](https://github.com/ithtelab/swan-ui/issues/345)

Node and SQLite retain all public traffic and writes. The [Go candidate](../../backend/apps/api/internal/socialwrite/store.go) has no HTTP routes. The exercise uses in-memory SQLite and a disposable PostgreSQL cluster initialized with [001](../../tools/pilot/postgres/001.mjs). It takes no arguments, sends no mail and reads no site accounts, databases or backups.

## Reproduce

Follow the [backend guide](../../backend/README.en.md) for Go 1.26.x, a C toolchain and Node.js 24.16 or later in the 24.x series. Run as an ordinary user from the repository root. Windows PowerShell users can use `npm.cmd`. Run the last command separately from other database exercises because they share loopback port 4556.

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -race -count=1 ./internal/socialwrite
go -C backend/apps/api vet -mod=readonly ./internal/socialwrite
node --test tools/pilot/postgres/social-baseline.test.mjs
node tools/pilot/postgres/social-check.mjs
```

The [comparison](../../tools/pilot/postgres/social-check.mjs) feeds the same synthetic inputs to the [original business functions](../../tools/pilot/postgres/social-baseline.mjs) and Go. It compares status codes, errors, fields, ordering, read state and message IDs. It range-checks dynamic timestamps before normalizing independent clocks. For a new profile, each random handle must match its stored value and format and survive the next edit. All other fields must agree.

The final JSON should include `compared=82`, `restrictedRoles=2`, `concurrentFollow=1`, `commitRollbacks=3` and `survivingTables=6`. All boolean checks should be true. Share only counts or the failure stage. Keep logs, requests, credentials and temporary files private.

## Transactions and retries

- Guests see **public profiles**. Owners can view their own hidden profiles. Avatar and cover fields contain versioned links. An approved edition supplies the credit for an older creator without a profile. The page filters works, pins, albums, remixes, likes and comments using published editions. Editing profile text, layout and visibility updates both profile tables and the site revision atomically. Repeating a save advances the revision. Reconcile an uncertain commit by reading the current profile first.
- A **follow** commits the relationship, 24-hour notice window, delivery and inbox pruning together. Repeating a follow or unfollow adds no notification. Unfollowing leaves the window intact. Following again after 24 hours can send another notice. A hidden sender uses anonymous copy. At the 500-account cap even a duplicate follow fails because Node checks the limit first.
- Reading an **inbox message** preserves its first read time. Marking all as read covers all unopened messages belonging to the current member. Repeating a deletion or submitting another member’s ID changes no rows. A temporary trigger retains the recipient’s latest 300 messages after delivery. Senders have no read or delete access to the recipient’s inbox.
- [Two restricted roles](../../tools/pilot/postgres/social-roles.mjs) bind the author and follower separately. Column grants, projections and row policies scope access to sessions, private fields and messages. Read-committed transactions first lock the singleton `ops.settings` row in shared mode for reads or exclusive mode for changes. The candidate checks server time, verifies the expected account on writes and checks the session and disabled state again before commit. An old session cannot authorize a missing, disabled or retiring account.

## Rollback and limits

The [fault cases](../../tools/pilot/postgres/social-faults.mjs) force three commit failures affecting profile changes, reading messages and delivering a notice. Two more cases revoke the session or disable the target while the follow waits for an inbox lock. Each failure must leave all six writable tables unchanged. PostgreSQL sequences may leave gaps. The in-memory reference runs the original closure and expiry sweep. The PostgreSQL fixture simulates the social changes made by an independent account worker. Both directions of a follow and the retiring member’s inbox disappear. Messages already delivered to other recipients remain. The exercise compares the remaining rows in all six tables.

The candidate covers individual profiles, albums, text edits, follows and messages. Node retains image processing, collection and challenge lookups, HTTP dispatch and permanent erasure. Candidate pages requiring a collection or challenge return 503. This exercise covers ordinary HTTPS links and normalized profile data. The shared lock protocol depends on cooperating writers and is intended for small fixtures. Production throughput, full HTTP parity and live cutover remain unverified.

Stop the exercise on failure. Cleanup removes the temporary cluster and Node remains the only site writer. A real handoff requires a write freeze, drained jobs, reconciliation of accounts, versions, notice windows and read times, and separate approval. After any new writes, freeze both sides, preserve the delta and follow the [recovery drill](recovery-drill.en.md) before resuming one writer. This exercise does not replay social deltas.
