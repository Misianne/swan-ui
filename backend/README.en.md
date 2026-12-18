[Swan UI](../README.en.md)　/　[简体中文](README.md) · **English**

# Review the backend locally

**Go validates and delivers results, PostgreSQL exposes approved revisions, and a separate Node.js process compiles the code.** Run all three on one development machine using the public checkout and public package registries. No account, cloud service, or backup is needed.

[Site migration map](../docs/backend/migration-map.en.md) · [Pick a review](../docs/backend/review.en.md) · [HTTP inventory](../packages/contracts/http/README.en.md) · [Compiler protocol](../packages/contracts/compiler/README.en.md)

## First run

From the repository root, use **Go 1.26.x and Node.js 24.16 or newer 24.x**. The Go race detector needs a C toolchain. Run the disposable database as a regular user on Windows x64 or Linux x64 or arm64. On Windows, use an ASCII temporary path and run `npm.cmd` in PowerShell. Keep platform-specific optional dependencies enabled. The first install needs network access.

```sh
npm --prefix backend/services/compiler ci --ignore-scripts --no-audit --no-fund
npm --prefix backend/tools/fixture ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api mod tidy -diff
node backend/tools/check.mjs
```

`mod tidy -diff` fetches test dependencies and checks the module files without modifying them. The last command disables module downloads and checks the migration map, backend intake rules, protocol, compiler, Go formatting, modules, vet, race detection and build. It then verifies revocation and pagination in two fresh databases. Start with the first failure. Keep connection details, request bodies and raw traces out of public reports.

## Open the integrated site

Follow the [rehearsal guide](../docs/backend/site.en.md) to build the frontend, then run `node backend/tools/fixture/run.mjs --site`. The web app, workspace, admin panel and clients share one random loopback origin. Go serves `GET /api/gallery`, `GET /api/popular` and `GET /api/roadmap` directly. Node handles the other 116 path and method pairs, including all business writes. Run `node backend/tools/fixture/run.mjs --check-site` to check dispatch, denials and four page families. Run from the entire repository, since Go reuses the local [gallery module](../tools/pilot/gallery).

## Try the isolated service

The integrated gallery and popularity list share one public PostgreSQL snapshot. Node determines eligibility, counts saves and ranks entries. Go returns the ID array in the order published in `rank`. The exercise below uses a separate set of approved compiler samples. Both are isolated from real accounts, submissions and orders. See [gallery publication and recovery](../docs/backend/site.en.md#postgresql-gallery-exercise).

```sh
node backend/tools/fixture/run.mjs --serve
```

Run the two printed curl commands in another terminal. The port changes on each run. The first returns one published entry named Alpha. The second returns a revision and JavaScript text. Inspect it as text only. Press Enter to stop, or let the session expire after ten minutes. A normal exit reverses the migration, stops PostgreSQL and removes the temporary files.

| Synthetic endpoint | Expected behavior |
| --- | --- |
| `GET /api/roadmap` | Returns only names and statuses from a fixed synthetic snapshot |
| `GET /pilot/catalog` | Pages through a read-only view by ID, default 24 entries, maximum 100. Only ID, title and revision are visible |
| `POST /pilot/preview/alpha` | Requires the local exercise header and an empty body. Checks permission and revision before compilation and again before delivery. Returns 404 on revocation, 429 on saturation and 503 on dependency failure |

The [current Node server](../prototype/server.mjs) still owns the site, with SQLite as the sole business writer. The regular command `go -C backend/apps/api run ./cmd/swan-api` serves only GET and HEAD on `/livez` and `/readyz` at `127.0.0.1:4288`. The site keeps its separate `/api/health`. Set `SWAN_API_LISTEN` to a numeric loopback address and port. The probe and shutdown deadlines default to 500ms and 8s. Set them with `SWAN_API_PROBE_TIMEOUT` and `SWAN_API_DRAIN_TIMEOUT`.

## Review failures and performance

| Command | What to verify |
| --- | --- |
| [Catalog and AI](../docs/backend/visibility.en.md) · `node backend/tools/fixture/run.mjs --check-site` | Withdrawals, publication changes and export consistency across clients |
| [Saved items and boards](../docs/backend/desk-handoff.en.md) · `node tools/pilot/postgres/desk-check.mjs` | Account changes, revisions, sharing and SQLite readback |
| [Authors and inbox](../docs/backend/social-handoff.en.md) · `node tools/pilot/postgres/social-check.mjs` | Profile, follow and message visibility |
| [Creator revisions](../docs/backend/studio-handoff.en.md) · `node tools/pilot/postgres/studio-check.mjs` | Nested source files, history, remix, submission and withdrawal |
| [Generation jobs](../docs/backend/generation-handoff.en.md) · `node tools/pilot/postgres/generation-check.mjs` | Simulated authorization, cancellation, timeout and retry without external providers |
| [Preview isolation](../docs/backend/preview-gate.en.md) · `node tools/pilot/preview-gate/run.mjs` | Local two-origin browser, queue and compiler checks. A managed preview origin still needs independent verification. |
| [Operations writes](../docs/backend/ops-gate.en.md) · `node tools/pilot/ops-gate/postgres.mjs` | Roles, concurrent claims, revocation, auditing and rollback |
| [Runtime and rollback](../docs/backend/runtime-gate.en.md) · `node tools/pilot/runtime-gate/cleanup.mjs` | Fixture cleanup and restart idempotency. The site rehearsal also checks traffic rollback. |
| [Account changes](../docs/backend/member-handoff.en.md) · `node tools/pilot/postgres/member-check.mjs` | Simulated delivery, password change and reset, deletion and cancellation |
| [Recovery drill](../docs/backend/recovery-drill.en.md) · `node tools/pilot/postgres/recovery-drill.mjs` | Check migration batches, references, task ownership and rollback of writes during reads |
| [Member sessions](../docs/backend/session-handoff.en.md) · `node tools/pilot/postgres/session-check.mjs` | Rehearse sign-up, imported accounts, invitation races, revocation and rollback in a disposable database. The live writer stays unchanged |
| `node backend/tools/fixture/run.mjs` | One of three records is visible. Revoke approval between compilation and delivery. Expect a 404 and no subsequent build |
| `node backend/tools/fixture/run.mjs --check-service` | Eight clients verify membership, order and fields for 160 pages over 10,003 synthetic entries. Withdrawal affects both list and preview |
| `node tools/pilot/migration-map/check.mjs --path /api/account` | Inspect methods, actions, callers, ownership, side effects and rollback criteria |

Use the same hardware, fixture and concurrency when comparing approaches. Include per-run P50, P95, errors, versions and gaps. Loopback measurements do not predict public latency.

## Review boundaries

- The [schema migration](apps/api/migrations/000001_catalog.sql) runs in a disposable cluster with separate migration and reader roles. Only eligible, approved revisions are visible to the reader. Follow [SQL review](../docs/backend/sql-review.en.md) for numbered changes and parameterized named queries. The fixture runs both migration sections and pgx executes embedded queries. See [PostgreSQL privileges](https://www.postgresql.org/docs/17/ddl-priv.html).
- The [compiler](services/compiler/README.en.md) uses pipes without an HTTP listener. Go sends a single Main.tsx, admits two pending jobs and enforces a five-second deadline including queue time. The child receives no application credentials. Compilation does not execute submissions. Artifacts still require [isolated rendering](../docs/backend/preview-isolation.en.md). Approval is checked just before delivery. Already delivered content cannot be recalled.
- The [required workflow](../.github/workflows/contributions.yml) uses read-only permissions and synthetic data. The deployment archive excludes this directory. See [release gates](../docs/backend/trust-boundaries.en.md) for data migration, process quotas, outbound networking, independent preview origins and cutover. Stopping the synthetic process leaves the existing service running.
- The [site license](../LICENSE) permits inspection, local development, testing, forks and contributions. Separate deployment, redistribution or commercial use of the site requires additional permission. Third-party licenses remain in effect.
