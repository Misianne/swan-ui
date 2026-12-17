[Swan UI](../../README.md) / [Site exercise](site.en.md) / [简体中文](gallery-benchmark.md) · **English**

# Gallery response comparison

[Issue #218](https://github.com/ithtelab/swan-ui/issues/218) compares the original Node demo and Go site path started by one disposable fixture. Existing algorithms, routes and CI performance thresholds remain unchanged.

## Reproduce

Install the locked dependencies and build the frontend using the [site guide](site.en.md#same-machine-gallery-comparison), then run from the repository root.

```sh
node --test backend/tools/fixture/benchmark.test.mjs
node backend/tools/fixture/run.mjs --benchmark-site
```

Both reported runs used manifest SHA-256 `c95d4b432171121a0f5d3802a05f7ac2a0a5203f5adb5de5aee69f50ef850590`. Both services shared one freshly seeded catalog per run. Each of the five groups and two sorts included first and last pages with a page size of 24. Totals were 35 for `all` over two pages, 20 for `glass`, 9 for `community`, 6 for `creator` and zero for `21st`. For single-page and empty groups, first and last coincide, giving 20 positions across 12 distinct URLs. Synthetic IDs and timestamps vary across launches, so response digests are specific to a run.

After two warmup passes, two rounds at each concurrency and target contained 60 requests each, giving 480 timed requests. Requests used anonymous GET with fixed filters and no cookies, identity headers or writes. The runner accepts no service addresses. Initialization happens outside timing. The Node demo, publication source and benchmark share an event loop.

Times are milliseconds with nearest-rank quantiles. `networkMs` includes service work and transfer of the complete response body. `decodeMs` includes local decompression, UTF-8 decoding and JSON parsing. `totalMs` covers both phases.

## Original baseline at `09be422`

The original run on 2026-12-17 used commit `09be422eea79ec7880527c350b1a84f99b8d17c0` plus the draft measurement scripts, Windows `10.0.19045` x64, Intel Core i5-9300H 2.40GHz with 8 available logical processors, Node `v24.24.0` and Go `go1.26.0 windows/amd64`. Dependencies, Go caches and temporary databases were on drive F. The following results apply only to this baseline.

| Concurrency | Round | Target | Samples | Errors | total P50 | total P95 | decode P95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | Node | 60 | 0 | 2.362 | 4.501 | 0.122 |
| 1 | 1 | Go | 60 | 0 | 11.581 | 18.887 | 0.171 |
| 1 | 2 | Go | 60 | 0 | 11.261 | 18.291 | 0.175 |
| 1 | 2 | Node | 60 | 0 | 1.363 | 4.400 | 0.144 |
| 4 | 1 | Node | 60 | 0 | 9.271 | 15.500 | 0.201 |
| 4 | 1 | Go | 60 | 0 | 40.602 | 52.019 | 0.160 |
| 4 | 2 | Go | 60 | 0 | 60.431 | 97.306 | 0.211 |
| 4 | 2 | Node | 60 | 0 | 9.788 | 18.157 | 0.139 |

Every round had Node transfer-size P50/P95 of 589/1,624 bytes and Go values of 589/1,636 bytes. Decoded-size P50/P95 were 589/3,874 bytes for both. Short responses used identity encoding and others used gzip. All 480 requests succeeded. Complete public JSON, ordering, totals and headers matched before timing and the catalog remained unchanged afterward. Migration rollback and temporary-cluster cleanup passed.

Go took longer for this small catalog. Its concurrency-four P95 varied substantially between rounds, preventing a stable benefit ratio. Decode time was small. Most additional time occurred before the complete body arrived. No server CPU profile was collected, so these timings do not identify an individual function as the cause. The Go path includes publication checks, PostgreSQL reads and catalog computation, while the baseline uses the original application query. This is an end-to-end path comparison.

## Draft at `5c32a07` and revised benchmark

[Draft #263](https://github.com/ithtelab/swan-ui/pull/263) used base `3ef76e2`. The author's rerun at `5c32a07` failed during temporary demo initialization with `ERR_SQLITE_ERROR` before timing began. The reviewer rebuilt the same draft in a separate checkout on Windows x64 with Node 24.16.0 and Go 1.26.5. All 480 timed requests and cleanup succeeded. The cause of the initialization failure remains unknown.

The revised benchmark compares the full JSON on every request. Both `latest` and `popular` require `refreshIn` to be `null`. Go must return `X-Swan-Handler: go`, direct Node responses must omit that header and neither may return `Set-Cookie`. Every repeated URL uses its first response as the reference. Only `--check-site` enables simulated writes. A stop signal cancels active requests and ends sampling.

### Revised benchmark results

The 2026-12-17 rerun used the integration checkout at `fae2e37abc73e8e18c1ffaeab8960e2c8716a8c5` with the review changes in the working tree. It used Windows `10.0.26300` x64, AMD Ryzen 7 9700X with 16 available logical processors, Node `v24.16.0`, Go `go1.26.5 windows/amd64` and the existing frontend build. Other tasks shared this machine. Differences across machines and revisions cannot establish an optimization gain.

| Concurrency | Round | Target | Samples | Errors | total P50 | total P95 | network P95 | decode P95 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | Node | 60 | 0 | 1.525 | 3.700 | 3.670 | 0.103 |
| 1 | 1 | Go | 60 | 0 | 9.076 | 13.676 | 13.621 | 0.165 |
| 1 | 2 | Go | 60 | 0 | 8.399 | 11.517 | 11.471 | 0.142 |
| 1 | 2 | Node | 60 | 0 | 1.347 | 4.253 | 4.175 | 0.119 |
| 4 | 1 | Node | 60 | 0 | 8.170 | 14.049 | 13.900 | 0.120 |
| 4 | 1 | Go | 60 | 0 | 39.481 | 54.044 | 53.981 | 0.184 |
| 4 | 2 | Go | 60 | 0 | 38.555 | 54.617 | 54.538 | 0.173 |
| 4 | 2 | Node | 60 | 0 | 7.979 | 14.985 | 14.880 | 0.106 |

All 480 timed requests, per-request comparisons, final checks, migration rollback and temporary cluster cleanup succeeded. Each round had transfer-size P50/P95 of 589/1,624 bytes for Node and 589/1,631 bytes for Go. Both had decoded P50/P95 of 589/3,874 bytes. Go had higher total P95 in every round. Decode P95 stayed below 0.2 ms for both paths. A follow-up could profile service work before the complete body arrives.

## Candidate for later evaluation

[`handler.query`](../../backend/apps/api/internal/sitegallery/handler.go) creates a fresh catalog and replaces its index for each request. A follow-up could reuse an immutable catalog keyed by publication revision and content digest. Each version would own its sorting cache. Preserve all existing request-start and pre-delivery checks in [`read`](../../backend/apps/api/internal/sitegallery/publication.go) and continue checking PostgreSQL authorization on every read.

- Withdrawal or changed content at the same revision invalidates the digest. Changed publication or lost permission before delivery must still reject the response.
- Retain one current version plus versions held by bounded in-flight requests. The 2 MiB publication-body limit excludes index and sorting allocations, which need separate heap measurements.
- Implementation needs an immutable query API, bounded caching and concurrent-withdrawal regression tests. Sharing the existing mutable `Gallery.Replace` object requires careful ownership. Maintenance cost is moderate.
- Measure the candidate with this runner, allocation counts and CPU profiles before adoption. This PR implements no caching and establishes no candidate benefit, so current behavior stays in place.

## Limits and rollback

Browser layout, paint, touch input, real networks, real accounts, writes, external resources, production scale and PostgreSQL deep pagination remain unmeasured. Empty `21st` coverage establishes only its empty-result behavior. No product UI changed.

Ten offline benchmark tests passed, covering headers, null countdowns, repeated URLs, cancellation, body changes, duplicate IDs, error counts, final checks, bounded concurrency and nearest-rank statistics. Reports exclude low-level error details and response bodies. Remove the new measurement entry point, associated test registration and documentation to revert. Existing `--site` and `--check-site` behavior remains unchanged. This comparison did not run the full frontend or backend suites.
