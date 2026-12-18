[Migration map](migration-map.en.md) · [Integrated site](site.en.md) · [#344](https://github.com/ithtelab/swan-ui/issues/344) · [简体中文](visibility.md) · **English**

# Verify public catalogue visibility and file delivery

**Public deployments disable both external archives by default.** With `SWAN_PUBLIC_ORIGIN` set, the [server](../../prototype/server.mjs) uses empty in-memory stores for `21st` and `motionsites` unless listed in `SWAN_PUBLIC_SOURCES`. The [AI API](../../prototype/src/ai-api.mjs) also requires a separate grant in `SWAN_AI_PUBLIC_SOURCES`, which must be a subset of the web list. Leave both lists empty when permissions are unclear. Local development without a public origin opens the configured stores and cannot establish public defaults.

## Reproduce

Use Node.js 24.16 or a later 24.x. Follow the [integrated site guide](site.en.md) for locked dependencies, Go 1.26 and the web build. Run both commands at the repository root. No account, database, archive, service address or CLI configuration is needed.

```sh
node --test "tools/pilot/visibility/*.test.mjs" "prototype/tests/ai-*.test.mjs" "integrations/swan-ai-cli/test/*.test.mjs" tools/pilot/site/actions.test.mjs
node backend/tools/fixture/run.mjs --check-site
```

1. The [archive tests](../../tools/pilot/visibility/archives.test.mjs) reuse the [synthetic fixture](../../prototype/tests/ai-publication-fixture.mjs) over loopback with a simulated public host. Both archives contain synthetic records. Check closed, web-only and web plus AI grants. For the 21st index and search grid, the current ETag must yield an empty 304. Reusing the previous ETag after removal or restoration must yield 200 with the changed set. Restoring identical content restores its original ETag.
2. The [site exercise](../../tools/pilot/visibility/site.mjs) checks the twelve states below on a single running site. Node and SQLite remain the sole business writer. Go reads gallery and popularity from one PostgreSQL public projection. Node serves pages, submissions, recommendations and AI delivery. Three separate readers bookmark one synthetic work. An editor features it and pins it as a related item.

| Action | Web, search, details, picks, recommendations and ranking | AI search, CLI, MCP and attachments |
| --- | --- | --- |
| Submit A | Hidden | Denied |
| Approve A | A | A |
| Submit B | A | A |
| Approve B, keeping file names, lengths and title | B content, A title | B, stale digests return 412 |
| Change only the title | B | B, old manifest rejected |
| Reapprove an identical copy | B | B, old edition rejected |
| Rename the stylesheet | B | B, old file name returns 404 |
| Admin takedown | Hidden | Denied |
| Admin restoration | B | B |
| Approve withdrawal of AI permission | B | Denied |
| Author unpublishes | Hidden | Denied |
| Restore permission, resubmit and approve | B | B |

Web checks include the HTTP status and title of the actual detail page, the [web search functions](../../liquid-glass/src/site/collection/search-catalog.ts), project files in the public detail response and the featured, popular and latest gallery orders. Each gallery read must match the publication revision. Hidden works and their related-item endpoint return 404. Other recommendations and the popularity list must drop the ID.

The [delivery checks](../../tools/pilot/visibility/delivery.mjs) use the same synthetic file manifest to compare UTF-8 byte counts and SHA-256 across assembled HTTP chunks, both structured and JSON text MCP responses, attachments and files exported by the CLI. The CLI repeatedly runs `search`, `info` and `apply --write` in an isolated temporary directory. Attachments must use `private, no-store`. Denied searches yield zero hits. Chunk and attachment requests return 404. MCP reports a tool error with no structured payload. The CLI reports `NOT_FOUND` and leaves the destination empty.

## Keep CLI exports on one edition

1. The [CLI](../../integrations/swan-ai-cli/src/cli.mjs) sends `Accept: application/json; profile="urn:swan-ui:source-manifest:1"` on item reads for `apply` only. After checking the grant, the [catalogue](../../prototype/src/ai-catalog.mjs) returns `fileSha256` in `files` order. The overall `manifestSha256` also covers public metadata, the publication time of a creator work and file names. Ordinary web, MCP and `info` responses retain their fields and lazy access to Motion HTML.
2. The [attachment endpoint](../../prototype/src/ai-api.mjs) checks permission before comparing the quoted digest in `If-Match`. Revoked or missing files return 404. A stale digest returns 412. The [client](../../integrations/swan-ai-cli/src/core.mjs) hashes the received bytes independently and preserves a UTF-8 BOM. After all downloads, the [exporter](../../integrations/swan-ai-cli/src/apply.mjs) rereads the item to verify the manifest, edition and attribution before writing.
3. The exercise makes four changes between fetching an item and downloading its files. A same-name, equal-length replacement makes both attachments return 412. Changing only the title and republishing identical files each yield 200 for both attachments, then the final check rejects the outdated manifest. Revocation makes both requests return 404. The first three exports report `SOURCE_CHANGED`, the last reports `NOT_FOUND`, and all four destinations remain empty.

Older services that omit both digest fields retain the original download behavior without a cross-request version guarantee. A partial or malformed manifest blocks export. Proxies must preserve `Accept` and `If-Match`. Authorization holds through the final check. Previously delivered copies and offline metadata cannot be recalled.

## Rebuild and roll back

1. If any surface shows a withdrawn item, a mismatched digest or obsolete bytes, stop candidate reads, source sync and cache warming. Revoke the affected AI grant and disable the web source if needed. Preserve the latest approved edition, takedowns, source permissions and bookmarks. Keep stale caches out of the read path.
2. Start in a fresh directory from current approvals and grants. Exclude hidden records, disabled creators and unapproved sources before rebuilding the web catalogue, search, picks, recommendations, ranking and AI file lists. Recompute digests and ETags and invalidate old attachment and index caches. The [publisher](../../backend/tools/fixture/publisher.mjs) creates a new synthetic projection. Rerun both commands and check success, refusal and recovery.
3. The exercise exits on failure. The launcher stops temporary services, rolls migrations back and removes this run’s databases. Another `--check-site` run rebuilds from empty stores. For a future read cutover, roll gallery, popularity and all delivery paths back together to Node, retaining current takedowns and revocations. Keep a single writer and verify each surface before restarting sync.

Look for `Visibility passed. 12 publication states` and the final `Fixture passed`. Share only the revision, counts, failing stage and exit status. This exercise leaves production traffic unchanged. Real archives, browser rendering, CDNs and recovery of a persistent projection remain outside its scope.
