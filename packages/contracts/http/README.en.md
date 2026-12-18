# HTTP contract baseline

[简体中文](README.md) · [Route inventory](../../../docs/pilot/53.md) · [JSON index](index.v1.json) · [OpenAPI 3.1](openapi.v1.json)

Run from the repository root with Node.js 24.16 or a newer 24.x release. Install the locked dependencies for `prototype` and `liquid-glass` as described in the [contribution guide](../../../CONTRIBUTING.en.md).

```sh
node tools/pilot/roadmap/routes.mjs
node tools/pilot/roadmap/contract.mjs --print
node tools/pilot/roadmap/contract.mjs --check
node --test "tools/pilot/roadmap/*.test.mjs"
```

`--print` writes JSON to stdout. The default `--check` compares the reviewed index byte for byte and checks OpenAPI paths, methods, access and response statuses. Differences produce a nonzero exit code. Use `--check <file>` to compare another index. These commands leave repository files unchanged. The check itself runs without a server.

## Index v1

The [generator](../../../tools/pilot/roadmap/contract.mjs) uses [routes and checkRoutes()](../../../tools/pilot/roadmap/routes.mjs). The inventory currently yields `counts` of 79 API templates, 3 other entries and 148 actions counted per path. Paths, methods and actions use code unit order. Status codes use numeric order. The output uses UTF-8 and LF. The version identifies the index format.

- `auth` preserves the access column. For admin routes, `permissions` gives each method's default from the [permission function](../../../prototype/src/ops-roles.mjs). `actionPermissions` lists only PATCH overrides. See the inventory for session, ownership, additional role checks and demo restrictions.
- `statuses` contains only recorded codes, including some for unsupported methods. Shared errors, method-specific bodies and business conditions need separate verification. `module` uses the inventory's module name.
- `/mcp` remains a JSON-RPC endpoint. MCP and preview assets appear only in the index.

## Verified scope

The [HTTP tests](../../../tools/pilot/roadmap/contract-http.test.mjs) start the [Node server](../../../prototype/server.mjs) on an ephemeral loopback port with in-memory databases, temporary files and synthetic requests. They check each documented status, media type, cache header and body, using the locked Zod dependency for JSON Schema and example checks.

| Operation | Verified behavior |
| --- | --- |
| GET `/api/roadmap` | Preserves order and names, returning only name and status. Malformed JSON returns 500. Missing files and invalid entries return 503. Unsupported methods return 404. |
| GET and HEAD `/api/health` | GET returns 200 with ok true or 503 with ok false. HEAD returns the same status with no body. |
| GET `/api/gallery` | Pagination and bounds, 400 on invalid parameters, 403 on rejected origins. Keyword searches stay in the browser. |

All three paths reject an invalid Host with 403. OpenAPI marks imported and creator item details and non-null refresh intervals with `x-unverified` because synthetic requests leave them untested. Examples omit request data, real identifiers and account information. Coverage excludes production settings, compression, external resources and response bodies for other paths.

## Reviewing a change

Compare the reported paths and fields with dispatch and the inventory. Review OpenAPI and its examples manually for changes to the four operations. After review, explicitly regenerate the index alone and rerun the checks and tests above.

```sh
node tools/pilot/roadmap/contract.mjs --update
```

The [drift tests](../../../tools/pilot/roadmap/contract.test.mjs) simulate omissions and new endpoints using temporary copies. To roll back, restore the corresponding inventory, index, specification and tests together. The server does not load these tools.
