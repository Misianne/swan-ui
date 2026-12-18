[Swan UI](../README.en.md)　/　[简体中文](architecture.md) · **English**

# What else does my change affect?

[Phase three](https://github.com/ithtelab/swan-ui/milestone/2)　·　[Available work](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Aready+no%3Aassignee)　·　[Local development](develop.en.md)　·　[Claims and checks](actions.en.md)

[Migration map](backend/migration-map.en.md) · [Isolated Go and PostgreSQL service](../backend/README.en.md) · [Review guide](backend/review.en.md)

A spelling such as `denglu` can find the login example on the website and return nothing in MCP. The browser dictionary and the AI catalog handle the query separately. They can share vocabulary while each respects its own publication rules. Keep local browser queries on the device.

## How the site runs

These are the main calls and reads in the public tree at [848782f](https://github.com/ithtelab/swan-ui/commit/848782fde47fdaa5ded48e371983af5873862221). After loading static HTML, the browser requests data as needed.

```mermaid
flowchart TB
  R["React pages and localized routes"] --> S["Static HTML and browser interactions"]
  S --> H["Node entry point · server.mjs"]
  A["CLI / editor / MCP clients"] --> H
  H --> P["Accounts, community and operations · platform"]
  H --> C["Publication and catalog queries"]
  H --> T["Creator workspace · studio"]
  H --> I["AI HTTP / MCP"]
  I --> C
  P --> D["SQLite account and operations databases"]
  T --> D
  C --> L["Built-in catalog and approved resources"]
  T --> F["Preview compilation · compile-service"]
  F --> B["Sandboxed browser iframe"]
```

The [frontend build](../liquid-glass/vite.config.ts) prerenders HTML for the browser to hydrate. The [Node entry point](../prototype/server.mjs) provides runtime services. At this revision the [route inventory](pilot/53.md) covers **79 API templates, 3 other entry points and 148 actions**. Recalculate the totals with the commands below after changing dispatch.

## Where to start

| Symptom | Follow the code | Behavior to preserve |
| --- | --- | --- |
| A new component is missing | [Contribution tool](../tools/community.mjs) → [public catalog](../liquid-glass/src/site/collection/community.ts) → [preview and source](../liquid-glass/src/site/collection/community-preview.tsx) | Submissions in `components/` support standalone previews. Listing on the site has a separate review. Keep author credits and licenses. |
| Grid counts and details disagree | [Gallery](../liquid-glass/src/site/collection/gallery.tsx) → [page query](../prototype/src/gallery-query.mjs) → [publication](../prototype/src/publication.mjs) → [related items](../prototype/src/recommendations.mjs) | Check filters and visibility first. Distinguish incomplete requests, empty matches and unavailable sources. |
| Bookmarks break after switching accounts | [Account state](../liquid-glass/src/site/account.tsx) → [server](../prototype/server.mjs) → [account lifecycle](../prototype/src/member-life.mjs) | Old requests must not affect the new account. Bookmark and history updates may arrive out of order. Test with demo accounts. |
| Drafts disappear or conflict | [Editor](../liquid-glass/src/site/space/editor.tsx) → [temporary copy](../liquid-glass/src/site/space/lab-draft.ts) → [saved version](../prototype/src/studio.mjs) | Distinguish the local edit revision from the saved workspace version. Check the account, work and base version before restoring. |
| Saving works but the preview is empty | [Compiler scheduling](../prototype/src/compile-service.mjs) → [runtime](../prototype/src/studio-runtime.mjs) → [frame](../liquid-glass/src/site/space/lab-frame.tsx) | Check the queue, compilation and browser rendering separately. Keep submitted code out of the host page context. |
| Community, boards or admin actions misbehave | [Platform assembly](../prototype/src/platform.mjs) → [roles](../prototype/src/ops-roles.mjs) → [boards](../prototype/src/project-boards.mjs) / [inbox](../prototype/src/support.mjs) / [daily tasks](../prototype/src/operations-center.mjs) | The UI explains available actions. The server authorizes them. Check late responses after role, filter and selection changes. |
| AI clients disagree | [HTTP](../prototype/src/ai-api.mjs) / [MCP](../prototype/src/ai-mcp.mjs) → [catalog](../prototype/src/ai-catalog.mjs) → [handoff panel](../liquid-glass/src/site/ai-handoff/panel.tsx) → [clients](../integrations/README.en.md) | Compare declared inputs, responses and local library round trips. Public AI sources must be a subset of the configured public website sources. |

> [!IMPORTANT]
> Use the [local demo](develop.en.md) or in-memory databases. The account store, operations store and optional imported catalogs serve distinct purposes. Keep databases, real account details, third-party assets and generated builds out of submissions. Transactions are simulated.

## Phase three work

Each issue links to a reproduction and acceptance criteria. Check **Assignees** for current ownership. On an unassigned task, post `/claim` or `认领` as a standalone comment. Wait until you see your name before starting. Include `Closes #ISSUE_NUMBER` in your PR.

| Area | Independent tasks | Boundaries |
| --- | --- | --- |
| Protect user input | [#136 stale drafts](https://github.com/ithtelab/swan-ui/issues/136) · [#137 expired sessions](https://github.com/ithtelab/swan-ui/issues/137) · [#139 tags and URLs](https://github.com/ithtelab/swan-ui/issues/139) | Edit the creator UI, account component and server fields separately. Boards have their own work. |
| Server lifecycle | [#141 cleanup timer](https://github.com/ithtelab/swan-ui/issues/141) · [#142 role lookup](https://github.com/ithtelab/swan-ui/issues/142) | Separate shutdown from response construction. Preserve roles and API behavior. |
| Data across clients | [#143 search sources](https://github.com/ithtelab/swan-ui/issues/143) · [#144 site examples](https://github.com/ithtelab/swan-ui/issues/144) · [#147 backup](https://github.com/ithtelab/swan-ui/issues/147) · [#148 search terms](https://github.com/ithtelab/swan-ui/issues/148) | Separate parameter declarations, panel fields, serialization and catalog matching. Add distinct test files. |
| First contributions | [#138 language links](https://github.com/ithtelab/swan-ui/issues/138) · [#145 test discovery](https://github.com/ithtelab/swan-ui/issues/145) · [#146 demo links](https://github.com/ithtelab/swan-ui/issues/146) | Pick one of workspace navigation, PowerShell checks or the local demo build. |

If you need to change adjacent modules, coordinate on the original issue first. Check active PRs in [phase two](https://github.com/ithtelab/swan-ui/milestone/1). Prefer separate regression files to avoid simultaneous edits to one large test suite.

## Reusing earlier experiments

- [Go progress queries](pilot/53.md) and [catalog checks](pilot/55.md) compare outputs. The [PostgreSQL rehearsal](pilot/56.md) uses synthetic data. Node and SQLite serve regular requests.
- [Preview compilation](pilot/54.md) runs in the Node process by default with an optional worker mode. The [access comparison](pilot/58.md) verifies reads. Check enablement and rollback steps first.
- The [editor guide](pilot/59.md) includes conflict recovery. [Local style suggestions](pilot/60.md) use a simulator. The [revenue review](pilot/61.md) models rules without real payments.

## Open a small PR

Follow [local setup](develop.en.md) and use Node.js 24 at the repository root. Run the relevant feature tests first, then the applicable checks below. Stage new files so tracked-file checks can see them.

```sh
node tools/pilot/roadmap/routes.mjs
node --test tools/pilot/roadmap/*.test.mjs tools/pilot/gallery/*.test.mjs
node tools/repo-check.mjs
node tools/community.mjs check
```

State the input, expected behavior, observed result and any untested environments. Read the [component guide](design.en.md) for interface changes or the [content guide](content.en.md) for sources. Maintainers review before merging.
