# Member sign-up and session rehearsal

[中文](session-handoff.md) · English · [Issue #338](https://github.com/ithtelab/swan-ui/issues/338) · [Migration map](migration-map.en.md)

Verify that a migrated member can sign in and that two registrations cannot claim the last invitation. Node remains the sole writer for the site. Only the isolated test harness connects the Go handler to disposable PostgreSQL. Public routes and the default site rehearsal are unchanged.

## Run from the repository root

Use Node.js 24.16 or later in the 24.x series and Go 1.26.x as an ordinary OS user. Windows users can run `npm.cmd`. Run the last command separately from other database drills that share loopback port 4556. Supply no connection strings, credentials or backups.

~~~sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api mod tidy -diff
go -C backend/apps/api test -mod=readonly -count=1 ./internal/authsession
node tools/pilot/postgres/session-check.mjs
~~~

The [runner](../../tools/pilot/postgres/session-runner.mjs) passes temporary role and synthetic request data to its own process. The [check](../../tools/pilot/postgres/session-check.mjs) expects 62 tables, `invitationWinners=1`, `normalizedNameWinners=1`, and true values for imported login, session rotation, suspension, sign-out, both rollbacks and subsequent sign-in. Failures report the phase only. Keep raw requests, database data and child input out of reports.

## What the checks cover

| Operation | Evidence |
| --- | --- |
| Sign-up | Recheck registration mode, policy version and invitation eligibility in a serializable transaction. The seat, member, consent, profile and session commit together. Duplicate names and failed constraints leave the seat available |
| Sign-in | Verify a Node scrypt hash and recheck the identity, salt, hash and eligibility in the transaction. Rotate the session and issue no staff privileges |
| Current member and sign-out | Project only the ordinary identity, saved items, history, resources and known preferences. Omit private workspace metadata. Reject a mismatched account during sign-out. Expired and revoked sessions resolve to a guest |
| Failures | Retry only a confirmed serialization abort or deadlock, up to three attempts. Never replay an uncertain commit after a connection loss. A canceled transaction cannot hand out a new session |

The [handler](../../backend/apps/api/internal/authsession/http.go) checks the origin and method and applies process-local attempt limits. Two derivations may run and eight may wait. A running derivation retains its slot after cancellation until it actually finishes. Keep the restricted database identity confined to the controlled process because it can read the password material required for verification.

## Cutover boundary

Stop the rehearsal to leave the current site in control. Synthetic changes are never replayed to that site. Before cutover, review Unicode data versions, normalized name collisions in imported records, distributed rate limiting, proxy trust, staff and special accounts, policy configuration, clock alignment and the additional workspace metadata for names and unavailable resources. Production replay and live writes remain outside this exercise. Keep the current single writer while any gate is unresolved.
