# Personal Data Export Directory & Privacy Notice Checklist

> **Scope & Disclaimer**: This checklist is compiled from the Swan UI open-source implementation and an isolated disposable demo run. It helps users and operators verify consistency between the exported file structure, UI prompts, and privacy notices. **It does not constitute legal advice and does not replace legal review or compliance determinations by the actual site operator.**

## 1. Entry Point & Reproduction Steps

- **UI entry point**: Workspace → **Account & Security** → **Export personal data** (Chinese UI: **导出个人数据**), which sends `POST /api/account` (`{ action: "export", password }`), implemented by `prototype/src/member-life.mjs` (`dataExport`) and `liquid-glass/src/site/space/security.tsx`.
- **Disposable site reproduction steps (synthetic data only; no export file committed)**:
  1. Start an isolated temporary database and register a temporary owner, a disposable synthetic author, and a fresh empty account (for comparing optional keys).
  2. As the synthetic author, submit 1 synthetic HTML work; approve and publish it as the temporary owner.
  3. As the synthetic author, perform: save 1 built-in component (`saved`); create 1 private project board (`projectBoards`); under **Portfolios & themed collections**, create 1 public portfolio collection and 1 hidden portfolio collection each containing the author's published synthetic work (`publicCollections` and `items`); submit 1 feedback thread (`feedback` and its initial `notes`).
  4. Trigger **Export personal data**, record only key names, value types, timestamp formats, and counts, then remove the temporary database.
- **Observed counts in this synthetic sample**:
  - `saved`: `1`
  - `publicCollections`: `2` (1 public + 1 hidden, each with `items`: `1`, 2 items total)
  - `projectBoards`: `1`
  - `feedback`: `1` (with `notes`: `1`)
  - `works`: `1`
- **File format & encoding**:
  - Default download filename: `swan-ui-data.json`
  - MIME type & encoding: `application/json` (UTF-8 without BOM via browser `Blob`, 2-space indented JSON)
  - Timestamps: `exported` uses ISO-8601 UTC format (`YYYY-MM-DDTHH:mm:ss.sssZ`); nested record timestamps (`created`, `updated`, `sent`, `opened`, `since`, `closed`, `paid`, `ends`, `returned`, `decided`, `published`) use Unix epoch milliseconds.

## 2. Server Export Top-Level Directory

> Note: The **32 top-level keys** below apply only to this populated sample. A brand-new account with no workspace state writes exports **31 top-level keys** (no `_desk` key).

| Category | Export Keys | Type / Shape | User-Facing Meaning | Sensitive Secrets Included? |
| --- | --- | --- | --- | --- |
| Account & consent | `name`, `exported`, `address`, `verified`, `policy`, `consent`, `sessions` | string / object / number / `null` | Username, export timestamp (ISO-8601 UTC), linked email & verification time, current policy summary, latest consent record, active session count | No (excludes password hash, salt, session digests, and recovery keys) |
| Saves & workspace state | `saved`, `recent`, `resources`, `preferences`, `_desk` (when present) | array / object | Saved item IDs, recent history (up to 50 items), workspace resource list, display preferences; new accounts may omit `_desk`, and when present `_desk` stores folders (`folders`), save/visit timestamps (`savedAt`, `recentAt`), and history pause state (`paused`) | No (Note: `_desk` is an internal key name worth documenting for users) |
| Profile & collections | `profile`, `profileGrowth`, `albums`, `publicCollections` | object or `null` / array | Public display profile, avatar (WebP data URL), layout/pinned/skills/links, personal albums, and portfolios / themed collections (`visibility`, `state`, `items`, etc.) | No |
| Project boards | `projectBoards` | array (with `sections`, `items`) | User project boards, sections, and attached resources/notes | No |
| Community & challenges | `comments`, `likes`, `commentReports`, `challenges`, `challengeEntries`, `following`, `followers` | array | Comments, likes, comment reports, hosted/joined challenges, following and followers | No |
| Works & inbox | `works`, `messages`, `badge` | array / object or `null` | Submitted works (summary, code, status, review reason), inbox notifications, and creator badge status | No |
| Rights & feedback | `tickets`, `feedback` | array (`tickets` includes `timeline`; `feedback` includes `notes`) | Privacy/copyright/appeal cases with event timelines, and general feedback threads with messages | No |
| Demo commerce | `orders`, `sales`, `settlements` | array | Demo buyer orders, seller records, and settlement requests (real payments are disabled) | No |

### Visibility & Review States (Pending / Hidden / Public)

- **Public (`published` + `visibility: "public"`)**: Approved works that are not hidden and public collections visible to all visitors; published works can be included in portfolios and themed collections.
- **Hidden (`visibility: "hidden"` or unpublished/removed work)**: Collections marked hidden by the author or hidden works are not shown publicly, while remaining present in the owner's `publicCollections` / `works` export with their visibility/state fields.
- **Pending (`status: "pending"`)**: Submissions awaiting review are neither publicly visible nor eligible for public collections, while remaining in the author's own `works` export.

## 3. UI Notices, Cancellation & Error Handling

| Scenario | Documented Behavior & Implementation | Result |
| --- | --- | --- |
| Password confirmation | Clicking **Export personal data** (**导出个人数据**) opens a dialog requiring the current password, verified by server `prove()` | Verified; empty password cannot submit |
| Cancel before submit | Clicking Cancel or closing the dialog dismisses without calling `/api/account` or triggering a download | Verified |
| API / network failure | `useTask` catches `ApiIssue` and network errors and renders an alert (`role="alert"`) inside the dialog without starting a download. Chinese UI shows server messages (e.g. `当前密码不正确。`); English UI falls back to `words('en').failed`, which renders `"Something went wrong. Try again."` | Verified (wrong password returns HTTP `403`) |
| Browser or disk download failure | Client download creates a temporary `Blob` URL and calls `a.click()`, which cannot observe blocked downloads, permission denials, or disk-full errors; **there is currently no in-app notice for this failure mode** | Verified (no in-app notice) |
| Privacy notice & browser-local storage | `legal.tsx` and `deploy/P0上线保障.md` document session cookies, browser-local storage, 90-day anonymous analytics, 24-hour cooling-off period, de-identified financial retention, and personal data requests. Theme, UI language, local recommendation preferences, and the local AI library stay in browser `localStorage` and are **not** included in `swan-ui-data.json` | Aligned |

## 4. Untested Categories & Limitations

This verification exercised a fresh empty account comparison, `saved`, `projectBoards`, public and hidden `publicCollections` (with `items` referencing a published synthetic work), `works`, `feedback` (with `notes`), and the wrong-password error path. The following categories were verified against source fields only and were not populated end-to-end:

1. Linked and verified email values (`address` / `verified`) under an active SMTP configuration.
2. Custom avatar and banner images in `profile` / `profileGrowth` (WebP payload size and large-file download behavior).
3. Community `comments` / `likes` / `commentReports` and `challenges` / `challengeEntries`.
4. Resolved `tickets`, creator `badge`, and demo `orders` / `sales` / `settlements`.
5. Actual browser-blocked or disk-full download failures (currently unobserved by `a.click()`).
