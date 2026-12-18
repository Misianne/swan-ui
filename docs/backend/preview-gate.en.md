[Preview isolation](preview-isolation.en.md) · [Compiler](../../backend/services/compiler/README.en.md) · [#347](https://github.com/ithtelab/swan-ui/issues/347) · [简体中文](preview-gate.md) · **English**

# Offline preview delivery checks

**Keep external compilation, artifact delivery and scripted previews disabled until the controlled environment passes acceptance.** The [runner](../../tools/pilot/preview-gate/run.mjs) uses fixed synthetic samples. It leaves site settings and deployment unchanged. The report’s `externalPreview` field records the release decision. It cannot establish the current state of a live site.

## Run locally

Use Node.js 24, Go 1.26 with the API modules cached, the locked dependencies for `backend/services/compiler` and `prototype`, and a `python` command with Playwright and matching sandboxed Chromium. Run from the repository root.

```sh
node tools/pilot/preview-gate/run.mjs
```

The runner accepts no arguments and installs no packages. It selects the local Go toolchain and disables module proxies, checksum service access and repository downloads. Tests use in-memory databases, temporary files, standard pipes and ephemeral loopback ports. They inspect compiler output as text. The browser loads only the [two fixed pages](preview-isolation.en.md) in a separate exercise and never executes compiler output.

This run used Windows, Node.js 24.16.0, Go 1.26.5, Python 3.12.10 and Playwright 1.60.0. The Go count covers top-level tests.

```json
{"local":"passed","controlledEnvironment":"unverified","externalPreview":"blocked","goTests":15,"nodeTests":34,"chromium":"148.0.7778.96"}
```

Exit code 0 means all local checks passed. Extra arguments, missing compiler dependencies, failed or skipped tests and a missing browser success marker produce a nonzero exit code and a `failedStage` field. Ordinary Go tests skip the integration case that requires Node compiler packages. The dedicated runner sets `SWAN_PREVIEW_GATE_TEST=1` for the Go test process and verifies each required pass event. Only tests use this variable.

## What the checks cover

| Stage | Local evidence |
| --- | --- |
| Default Go service | The [default platform handler](../../backend/apps/api/internal/pilot/preview_gate_test.go) returns 200 for liveness and 404 for pilot, studio and community preview requests. The exercise registers pilot routes explicitly on a separate in-memory handler. |
| Admission and cancellation | The [Go client](../../backend/apps/api/internal/compiler/client_test.go) permits one active build and two waiters with a five-second budget including queue time. The pilot route limits admission to three requests before reading source and returns 429 on overflow. Checks cover direct child exit and pending callers on cancellation, timeout and shutdown. |
| v1 compiler | [Protocol tests](../../backend/services/compiler/compiler.test.mjs) cover 1 MiB of source, 128 files, 2 MiB input, 4 MiB output, and rejection of external modules and CSS resources. The [scheduler test](../../tools/pilot/preview-gate/queue.test.mjs) controls build completion and advances a mock clock to verify two execution slots, a queued timeout and the 30-second ceiling. Cancelling a task leaves its execution slot occupied until the build settles. Late results are discarded. |
| Go delivery | The [integration test](../../backend/apps/api/internal/pilot/preview_gate_test.go) uses the real Node compiler with an in-memory grant. Replacing a revision with identical source or revoking access after compilation yields 404. A retry while revoked skips compilation. An unavailable final check yields 503. Recovery delivers only the current revision. Error bodies contain only a failure flag and responses forbid caching. |
| Multi-file studio | [Process tests](../../backend/tools/fixture/studio-process.test.mjs) cover two children, two waiters, a shared 15-second budget, shutdown and restart. The separate [project protocol](../../backend/services/compiler/studio-protocol.test.mjs) limits input to 384 KiB and output to 8 MiB. Both protocols exclude the newline from frame limits. |
| Shared builds and cache | [Delivery tests](../../tools/pilot/preview-gate/delivery.test.mjs) use the studio, in-memory SQLite and a real compiler child. Three draft requests share one build. Only the valid session receives a frame. Cancellation ends that caller’s wait. Published previews recheck each reader’s grant. Republishing identical source or withdrawing a work blocks delivery of a cached result from the old edition. |
| Separate origins | The [browser rehearsal](../../tools/pilot/preview-isolation/run.py) uses two loopback addresses to check the host’s synthetic cookie, credential-free preview requests, explicit reviewer start, sandbox and CSP, stale window messages, retries and teardown. |

## Evidence still required before external access

Repeat these checks with fixed synthetic jobs in the intended controlled environment. Record build and policy versions, quotas, observations, cleanup time and reviewer conclusions. Exclude source, artifacts, tokens and session data from evidence.

1. **Execution identity and egress** Verify a dedicated low-privilege identity, read-only task input, bounded scratch space and absence of business database credentials, host directories and control sockets. Confirm default-deny network policy for outbound, internal and metadata access. Serve registered resources through a controlled channel. Module filtering and CSP cover only their respective layers.
2. **Resource limits and cleanup** Record hard CPU, memory, process count and scratch limits for the entire process tree and an external deadline. Check that processes, listeners, temporary files and quota usage return to baseline on completion, limit enforcement, cancellation, crash and shutdown. Verify that a fresh job can run. Heap settings alone cannot demonstrate OS enforcement.
3. **Authorization and site isolation** At the actual gateway verify identity, permission and exact revision before execution and again before delivery, including queued work, cache hits, revocation and republication with unchanged content. Check that the preview site is outside the host cookie scope, the proxy withholds credentials, reviewers explicitly start unreviewed work, and closing it releases frames and jobs.

Keep affected external routes closed if evidence is missing or any check fails. Stop admission, drain pending work and verify cleanup. Avoid serving stale artifacts or falling back to in-process execution. Repeat both checks after remediation and record local and controlled results separately. The local exercise needs no site configuration rollback.
