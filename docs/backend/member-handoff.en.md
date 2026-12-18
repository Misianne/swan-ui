# Account changes and recovery

[中文](member-handoff.md) · English · [#342](https://github.com/ithtelab/swan-ui/issues/342) · [Sessions](session-handoff.en.md) · [Recovery drill](recovery-drill.en.md)

This rehearsal covers ordinary accounts in a disposable database. Node remains the public handler. Go [Member and Reset](../../backend/apps/api/internal/memberlife/) run in process. The mailbox is an in-memory substitute. Do not supply a real database or mail service.

## Run the checks

Follow [session setup](session-handoff.en.md) at the repository root. Use an ordinary OS user. Run the final command on its own because other database rehearsals also require loopback port 4556.

~~~sh
go -C backend/apps/api test -mod=readonly -count=1 ./internal/memberlife
go -C backend/apps/api vet -mod=readonly ./internal/memberlife
node tools/pilot/postgres/member-check.mjs
~~~

The [exercise](../../tools/pilot/postgres/member-check.mjs) reports status only. Expect `resetWinners=1` and `graceHours=24`. Check binding, denial of suspended and staff accounts, expiry and consumption, revoked sessions, both cancellation paths and both rollbacks. Proofs last ten minutes, allow five attempts and have a one-minute resend delay. Changes to bound account state require a new proof. A consumed proof stays spent even when a later write fails.

## Data and rollback

| Operation | PostgreSQL projection and evidence |
| --- | --- |
| Identity and email | Read login, salt and password digest in `main.accounts`. Check `main.sessions`, `ops.people`, `ops.staff_access` and `ops.emails`. Recheck the identity, row versions and deadlines in the write transaction |
| Change or reset a password | Replace the salt and digest. Revoke all sessions and entries in `ops.member_recovery`. Verify `ops.audit` and `ops.inbox`. A failed commit leaves no partial changes |
| Request deletion | Check reviews, orders, cases and unsettled balances. Store the previous digest in `ops.deletion_secrets` and the deadline, cancellation digest and prior identity in `ops.deletion_requests`. Suspend the account, revoke sessions and advance the publication revision |
| Cancel deletion | Verify an email proof or a one-time cancellation value. Restore the old digest and the previous presence and status of the identity row. Remove the pending deletion records. Sessions remain invalid. Delaying erasure never extends the original 24 hours |

On failure stop the rehearsal. Keep the original site as sole writer and rebuild from synthetic input. Only confirmed database aborts are retried. Reconcile uncertain commits with state and audit records first. Never use rehearsal output as real recovery material.

Cutover still needs delivery and failure handling for real mail, shared throttling and proof state, staff and owner flows, unlinking, issuing offline recovery codes, final erasure and incremental restore. Restarting this candidate drops verification state. It has no public HTTP route.
