[Swan UI](../../README.md) / [Site exercise](site.en.md) / [简体中文](gallery-benchmark.md) · **English**

# Gallery response comparison

[Issue #218](https://github.com/ithtelab/swan-ui/issues/218) compares the original Node demo and Go site path started by one disposable fixture. Existing algorithms, routes and CI performance thresholds remain unchanged.

## Reproduce

Install the locked dependencies and build the frontend using the [site guide](site.en.md#same-machine-gallery-comparison), then run from the repository root.

```sh
node --test backend/tools/fixture/benchmark.test.mjs
node backend/tools/fixture/run.mjs --benchmark-site
```

The 2026-12-17 run used commit `09be422eea79ec7880527c350b1a84f99b8d17c0` plus this PR's measurement scripts, Windows `10.0.19045` x64, Intel Core i5-9300H 2.40GHz with 8 available logical processors, Node `v24.24.0` and Go `go1.26.0 windows/amd64`. The manifest SHA-256 was `c95d4b432171121a0f5d3802a05f7ac2a0a5203f5adb5de5aee69f50ef850590`. Dependencies, Go caches and temporary databases were on drive F.

Both services shared one freshly seeded catalog. Five groups, two sorts and first/last pages gave 20 positions with 24 items per page. Totals were 35 for `all` over two pages, 20 for `glass`, 9 for `community`, 6 for `creator` and zero for `21st`. No publication changed between the initial comparison, two warmup passes, timing and final comparison. Synthetic IDs and timestamps vary across launches, so response digests are specific to a run.

Two rounds at each concurrency and target contained 60 requests each, giving 480 timed requests. Requests used anonymous GET with fixed filters and no cookies, identity headers or writes. The runner accepts no service addresses. Reports contain hashes, statistics and environment information. Existing demo initialization creates disposable records before timing begins.

## Results

Times are milliseconds with nearest-rank quantiles. `totalMs` covers the complete response and local decoding, including decompression, UTF-8 and JSON parsing.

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

## Candidate for later evaluation

[`handler.query`](../../backend/apps/api/internal/sitegallery/handler.go) creates a fresh catalog and replaces its index for each request. A follow-up could reuse an immutable catalog keyed by publication revision and content digest. Each version would own its sorting cache. Preserve all existing request-start and pre-delivery checks in [`read`](../../backend/apps/api/internal/sitegallery/publication.go) and continue checking PostgreSQL authorization on every read.

- Withdrawal or changed content at the same revision invalidates the digest. Changed publication or lost permission before delivery must still reject the response.
- Retain one current version plus versions held by bounded in-flight requests. The 2 MiB publication-body limit excludes index and sorting allocations, which need separate heap measurements.
- Implementation needs an immutable query API, bounded caching and concurrent-withdrawal regression tests. Sharing the existing mutable `Gallery.Replace` object requires careful ownership. Maintenance cost is moderate.
- Measure the candidate with this runner, allocation counts and CPU profiles before adoption. This PR implements no caching and establishes no candidate benefit, so current behavior stays in place.

## Limits and rollback

Browser layout, paint, touch input, real networks, real accounts, writes, external resources, production scale and PostgreSQL deep pagination remain unmeasured. Empty `21st` coverage establishes only its empty-result behavior. No product UI changed.

Six offline tests passed, covering headers, status, body changes, duplicate IDs, error counts, changes after timing, bounded concurrency and statistics. Reports exclude low-level error details and response bodies. Remove the new measurement entry point and documentation to revert. Existing `--site` and `--check-site` behavior remains unchanged. Full frontend and backend suites were not run locally and CI results should be recorded separately.
