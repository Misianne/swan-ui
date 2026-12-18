[Swan UI](../../README.en.md) / [Backend](../../backend/README.en.md) / [简体中文](site.md) · **English**

# Review the integrated site locally

Run from the repository root. Each session creates a fresh loopback site, test accounts, SQLite files and a disposable PostgreSQL cluster. Use a separate guest window, and never enter personal information. Closing the guest window clears the local browser state.

## Start

Complete the [backend setup](../../backend/README.en.md#first-run) first. Install pnpm 10.8.1. On Windows PowerShell use `npm.cmd` and `pnpm.cmd`. Skip installation if your dependencies already match the lock files. Rebuild after changing the web app.

```sh
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass build
node backend/tools/fixture/run.mjs --check-site
node backend/tools/fixture/run.mjs --site
```

The fourth command exits after verification. The last command prints `SWAN_SITE_URL`. Open the address after the equals sign. Check your tool versions, web build and [CI results](https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml) if startup fails. Neither site mode accepts an upstream URL or runs with `NODE_ENV=production`.

1. Open the network panel. Browse to the next gallery page and inspect `GET /api/gallery`. Search for `button`, select **Popular** and inspect `GET /api/popular`. Both responses should have `X-Swan-Handler` set to `go`. The popularity list contains only ID strings. An empty list is `[]`. Go also serves `GET /api/roadmap` from the checked-in roadmap loaded at startup.
2. Open `/dashboard` and try the creator demo. Save a component, reload, then unsave it. Changes reach the demo Node service once with a `node` response marker. Signing out invalidates that session.
3. Open `/admin` in a separate browser context. Sign in as the demo operator. Under 资源管理 unpublish 开关. Check the visitor gallery, AI search and a direct visit to `/components/switch`. Expect a localized 404. Publish again and reload the same address to confirm recovery.
4. Run the two printed curl commands in a second terminal. `/pilot/catalog` lists the approved synthetic PostgreSQL sample. `/pilot/preview/alpha` uses a separate Node compiler and a final authorization check in Go. Inspect the returned text without executing it.
5. Press Enter to shut down and remove temporary data. The exercise expires after ten minutes. Restarting creates a fresh address and fresh accounts. Your regular development commands and any running site keep their own routes.

## Coverage

| Exercise | Verified | Separate follow-up |
| --- | --- | --- |
| [HTTP](../../tools/pilot/site/routes.mjs) | 82 templates and 119 method pairs. 81 GET/HEAD, 36 anonymous empty request denials, read-only MCP and a synthetic sign-out. Also 82 OPTIONS checks and CLI search and files | Actions counted separately. No production replay or writer handoff |
| [Actions](../../tools/pilot/site/actions.mjs) | 148 distinct actions across 23 paths. Each must pass one success and one denial check | Every role, state, fault, cross-database recovery case and real delivery |
| [Pages](../../tools/pilot/site/pages.mjs) | GET and HEAD on 14 samples across four families. Prerendered pages, machine-readable files, share metadata and file routing | All content, real browsers and CDN behavior |
| [Dispatch](../../backend/apps/api/internal/sitebridge/bridge_test.go) | Header and cookie isolation, ranges, redirects, concurrent writes and no replay on broken connections | Real traffic, TLS, production identities and external proxies |
| [Gallery](../../backend/apps/api/internal/sitegallery/handler_test.go) | Public reviewed fields, ordering, conflicting revisions, compression and revocation before delivery | Production imports, load and service objectives |
| [Popularity list](../../backend/tools/fixture/site.mjs) | Go and Node return the same IDs in the same order. Query parameters leave the list unchanged. No cookies or gzip. Node still returns 405 for POST | Eligibility and vote counting remain in Node |
| [Background work](../../tools/pilot/migration-map/inventory.mjs) | Seven tasks remain under Node, five are disabled and eight are offline in the interactive demo. The automated test additionally enables mock job expiry. Missing and duplicated assignments fail validation | Actual deliveries, imports, restores and scheduled jobs |

Run `node tools/pilot/migration-map/check.mjs --path /api/popular` to inspect the default handler and the rehearsal's `site` entry. Expect `go` for GET in the rehearsal. The JSON report includes `site.tasks`. Refer to the [migration map](migration-map.en.md) for cutover requirements.

## Action coverage

`--site` is the interactive site. `--check-site` starts its own temporary fixture and exits after the exercise. It accepts no target address or personal data. The migration report lists these modes separately under `site.tasks` and `site.checkTasks`.

1. The [request plan](../../tools/pilot/site/actions.mjs) identifies actions by path, method and name. 142 member and staff actions return 401 without a session. Five recovery actions return 400 for missing inputs. Completing a temporary reset without a valid grant returns 410. The separate success cases supply the identity and inputs required by each operation.
2. [Publication](../../tools/pilot/site/publication-actions.mjs) checks drafts, review and withdrawal against the Go gallery, author profile and public details. [Boards](../../tools/pilot/site/board-actions.mjs) exercise access, stale updates and sharing revocation. [Support](../../tools/pilot/site/feedback-actions.mjs) covers ownership and notifications. [Account checks](../../tools/pilot/site/account-actions.mjs) cover recovery, password changes and invalidated sessions.
3. [Commerce](../../tools/pilot/site/commerce-actions.mjs) uses new demo orders, coupons, refunds and payouts. [Generation](../../tools/pilot/site/generation-actions.mjs) uses fixed local transformations. [Operations](../../tools/pilot/site/operations-actions.mjs) uses simulated mail, disabled SMTP and a fixed in-memory directory. No external email, model calls, directory downloads or payments occur. Neither site mode syncs with external directories.
4. Each action needs at least one success and one refusal. Those checks cover the stated cases only. Node and SQLite remain the sole business writer. The exercise discards its accounts and works on shutdown and leaves other sites alone.

## Browser checks

**Temporary login and recovery.** On the disposable site, open `/admin#users`, choose an ordinary synthetic member, then select 安全 → 直接重置密码. After confirmation, open the homepage in another guest profile and use the member name and the temporary password shown once. The member must set a new password, then sign in again. This revokes old sessions, verification codes and recovery credentials. Never log credentials. Only the standalone local demo uses a predictable value. Other environments require owner reauthentication and a fresh random password. It expires after 15 minutes or five failed attempts. Once exchanged, the password change must finish within five minutes and before the original deadline. Restarting the service invalidates outstanding credentials.

Install Python and Playwright with Chromium. The check runs locally and manages its own disposable server. It does not use your manual session.

```sh
python -B -X utf8 -u tools/pilot/site/verify-browser.py
python -B -X utf8 -u tools/pilot/site/verify-studio.py
python -B -X utf8 -u tools/pilot/site/verify-commerce.py
python -B -X utf8 -u tools/pilot/site/verify-wallet.py
python -B -X utf8 -u tools/pilot/site/verify-catalog-start.py
python -B -X utf8 -u tools/pilot/site/verify-hover.py --browser chromium
python -B -X utf8 -u tools/pilot/site/verify-session.py --browser chromium
python -B -X utf8 -u tools/pilot/site/verify-recovery.py
python -B -X utf8 -u tools/pilot/site/verify-temporary.py
```

**Catalog startup**　`verify-catalog-start.py` pauses the first idle callback at 390px in dark mode and 1440px in light mode. It drags the sort control, releases a press outside the menu button and opens the menu before drawing resumes. It checks item visibility, Escape, focus and search. Allow two 20-second waits for stalled headers and a stalled response body. Both must offer a retry. The third request restores the list.

**Glass cards**　`verify-hover.py` checks first hover, cancellation, popup boundaries, keyboard focus, search text and reduced motion. Device previews on detail pages stay interactive. Only the reviewed list of bundled examples plays automatically. User submissions and imported works keep their separate preview boundaries.

**Browser compatibility**　Install the desired Playwright browsers and replace `chromium` in the last two commands with `firefox` or `webkit`. Each run starts a fresh fixture. Separate sessions exercise registration, login, favorites, the workspace, site settings, landscape navigation and logout. No existing site or saved request data is needed. A WebKit result covers the tested engine only.

Pages retain `Referrer-Policy: no-referrer`. Site writes are same-origin only, reject redirects and explicitly select the site root as their referrer. This preserves Origin while excluding paths, query strings and fragments from Referer. The preview policy, credential-free measurements and server-side origin checks are unchanged. See [the Fetch rules for appending Origin](https://fetch.spec.whatwg.org/#append-a-request-origin-header).

The wallet check starts and renews a demo membership in one tab, then replays both earlier account responses. It verifies paid totals, order rows and expiry before switching to a different synthetic account. The old workspace's account hint should result in HTTP 409. The new account sees only its own wallet. Legacy GET requests without a hint follow the current session.

The commerce check creates separate buyer, author and operator sessions. Two clicks must submit one demo payment. A failed refresh and a stale order response exercise receipt identity, keyboard focus and paid state. The check then reconciles refunds, holds, payouts and local dates across the three views. No payment provider is involved.

The check covers Chinese in a light desktop window and English, Korean, Japanese and Turkish in dark mobile windows. It exercises two gallery pages, sign-in and sign-out, saves, AI retries, withdrawal and recovery. The optional `--screenshots` flag keeps six signed-out public views in a temporary directory next to the script. Do not commit the directory or account screenshots.

## Same-machine gallery comparison

After installing the dependencies and building the frontend above, run from the repository root.

```sh
node --test backend/tools/fixture/benchmark.test.mjs
node backend/tools/fixture/run.mjs --benchmark-site
```

The second command creates a disposable synthetic catalog and compares the original Node demo with the Go site path from the same run. It sends anonymous `GET /api/gallery` requests only. It accepts no addresses, query text or configuration parameters and prints no service ports, control information or item bodies. Production mode is rejected. Shutdown reverses migrations and removes the temporary cluster. Demo initialization happens outside the measurement.

Before timing, it deeply compares the first and last pages of `all`, `glass`, `community`, `creator` and `21st` with `latest` and `popular` sorting. It checks totals, ordering, pagination and all public fields. Both sorts require `refreshIn` to be `null`. Go must return `X-Swan-Handler: go`, direct Node responses must omit that header and neither may return `Set-Cookie`. Empty and single-page groups retain both positions. Repeated URLs always use their first response as the reference.

Two warmup passes precede two rounds at concurrency 1 and 4. Each round samples every position three times, giving 480 timed requests overall. Service order alternates between rounds. A final comparison checks that the catalog stayed unchanged. Only `--check-site` enables simulated writes. Ctrl+C or the 150-second benchmark deadline cancels active requests, stops sampling and triggers cleanup.

One `swan-gallery-benchmark-v1` JSON line records the OS, CPU, Node, Go, commit and manifest digest, plus sample counts, errors, compressed and decoded sizes and nearest-rank P50/P95 for each round. `networkMs` includes service work and loopback response-body transfer. `decodeMs` includes decompression, UTF-8 decoding and JSON parsing. `totalMs` covers both. Browser layout, paint, account writes and PostgreSQL deep pagination remain unmeasured. These results do not establish public-network latency or large-catalog performance. Timed request failures remain in the error counts and fail the command. Performance numbers have no cross-machine pass threshold.

The [comparison record](gallery-benchmark.en.md) includes inputs, results, limitations and a candidate for immutable index reuse.

## PostgreSQL gallery exercise

`GET /api/gallery` and `GET /api/popular` read the same public PostgreSQL snapshot. [Node](../../prototype/src/desk.mjs) determines eligibility, counts qualifying saves and ranks entries. For the popularity list, Go returns the IDs in the order published in `rank`, without vote counts, account information or work details. Node still serves `GET /api/charts`.

The [threshold check](../../tools/pilot/site/popular-actions.mjs) uses three demo accounts saving the same site. Two saves and a repeated save leave it off the list. A third distinct save adds it exactly once, and one withdrawal removes it. The gallery revision stays unchanged. The browser script compares the order of search cards with the public ranking in all five languages.

The publisher prepares an allowlisted snapshot of reviewed works, hidden IDs, picks, rankings and revision. Built-in entries still come from the checked-in manifest. Only changed payloads require a database update, including changes under the same revision. The countdown travels separately. The fixture retains a single current snapshot limited to 4,096 synthetic works, 64 KiB each and 2 MiB including the countdown. It exercises consistency. A large searchable library needs its own benchmarks.

1. The [migration](../../backend/apps/api/migrations/000002_gallery_release.sql) defines storage and a view. The launcher applies and reverses the migration and prepares temporary roles. The publisher can read control columns only. It cannot retrieve payloads, digests or compiler samples. The [conditional write](../../backend/apps/api/internal/galleryread/queries/publish.sql) binds the permitted fields explicitly. See [PostgreSQL INSERT privileges](https://www.postgresql.org/docs/17/sql-insert.html).
2. The [Go reader](../../backend/apps/api/internal/galleryread/store.go) receives a generation, revision, digest and countdown over a dedicated local channel. It queries the read-only view by the first three values, validates the digest and revision and reads again before delivery. Mismatches or lost access stop delivery.
3. The [failure exercise](../../backend/tools/fixture/gallery.mjs) runs four cases in the temporary cluster during `--check-site`. It revokes view access, simulates a generation mismatch, simulates a digest mismatch and blocks the publisher's update while the operator withdraws `card`. In each case both the gallery and the popularity list must return 503 with `Cache-Control: no-store` and only an `error` field. Once access is restored, `card` must disappear from both lists. Republication restores it to both lists and restores the original ranking order. Concurrent refreshes leave the generation unchanged when the content stays the same.

Shutdown discards this projection. Production cutover still needs durable replay, restart tests, row-level indexing and realistic load measurements. Never use this script as a production migration tool.

## Boundaries and rollback

- Of the 119 path and method pairs in the rehearsal, Go serves three GETs directly for the gallery, popularity list and roadmap. It forwards requests for the other 116 once to the same run's Node service. Node and SQLite still own all business writes. Stop the temporary site to roll back. The default site needs no routing changes or restart.
- Go checks the revision and digest again before delivering the gallery or popularity list. A changed permission or unavailable snapshot stops delivery. Go neither serves stale data nor retries through Node. Request fresh data after recovery.
- PostgreSQL serves the synthetic gallery projection and separate approved samples. The editor compiles multi-file projects in a [dedicated Node process](../../backend/services/compiler/README.en.md#exercise-the-multi-file-editor). Accounts, permissions and cache stay in the application. The second browser script imports three in-memory files and checks interaction, error recovery, late results and a mobile viewport. Passive HTML skips compilation. The exercise disables real email, payments, automatic collection and private imports.
- Stop the exercise on failure. Record the commit, reproducible steps, status and sanitized differences using the [review guide](review.en.md). Keep cookies, authorization headers, control frames, raw logs, source payloads and business data private.
