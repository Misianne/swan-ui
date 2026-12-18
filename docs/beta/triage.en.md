[Swan UI](../../README.en.md)　/　[Issue assignment and PR checks](../actions.en.md)　/　[简体中文](triage.md) · **English**

# Beta feedback triage and copyable bug report examples

This guide defines how beta testers classify publicly reproducible issues, fill out reports with consistent fields, and keep sensitive material out of the public repository.

**Submission workflow and ownership**

- Publicly reproducible bugs continue to use the repository’s existing [bug report template](../../.github/ISSUE_TEMPLATE/bug.yml) (online form: [open a bug report](https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml)). No separate template is added, and the claim workflow does not change.
- Search [open issues](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen) and [open PRs](https://github.com/ithtelab/swan-ui/pulls) first. If a matching issue already exists, add your build ID and environment in a comment on that thread.
- **Maintainers handle review, final triage, and assignment.** Reporters may suggest a severity level; maintainers verify reproduction, adjust labels, merge duplicates, and schedule fixes.
- Reporting a bug does not require claiming it. If you also want to implement the fix, follow [issue assignment and PR checks](../actions.en.md): comment `/claim` or `认领` on its own in the open issue and wait until your name appears under **Assignees**.

## Severity levels

| Level | Criteria | Typical impact | Expected handling |
| --- | --- | --- | --- |
| **Blocker** | A core flow cannot be completed; the page crashes or renders blank; an inescapable keyboard focus trap or interaction lockup occurs; or data is lost or miswritten with no reliable workaround. | Sign-in/sign-out, gallery search and browsing, studio editing and saving, essential accessibility flows, or a primary user journey is blocked. | Verified first by maintainers; prioritized for immediate fix, with feature disabling or rollback considered if needed before continuing the beta. |
| **Regression / Major** | Behavior clearly regressed from prior builds, or an important flow fails, shows inconsistent state, or drops error feedback under specific viewports, offline/reconnect cycles, or retries, while a temporary workaround still exists. | Layout breakage on a specific viewport or browser, failed recovery after network loss, or repeated actions leaving UI controls in a broken state. | Verified by maintainers and queued for the current beta fix cycle; duplicates are grouped under one tracking issue. |
| **Suggestion** | Usability polish, copy clarity, spacing adjustments, pending/debounce feedback, or non-core interaction refinements where the main flow works without regression or data impact. | Unclear wording, missing loading feedback on secondary controls, or convenience improvements to shortcuts and filters. | Logged by maintainers and evaluated for future milestones; broader site or copy proposals can follow the [site and content template](../../.github/ISSUE_TEMPLATE/site.yml). |

## Copyable report template

When filling out the [bug report form](https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml), copy and complete all eight required fields below:

- Put **Page path**, **Build or version**, and **Screen and environment** in **Page and environment**.
- Put **Suggested severity** and **Steps to reproduce** in **Steps to reproduce**.
- Put **Expected result**, **Actual result**, and **Temporary fallback / workaround** in **Expected and actual results**.

```markdown
- Suggested severity: Blocker / Regression (Major) / Suggestion (confirmed by maintainers)
- Build or version: <commit SHA or build identifier, e.g. 8c485fc>
- Page path: <relative path without account identifiers or query strings, e.g. /en/components>
- Screen and environment: <viewport W × H / device type / browser and version / light or dark theme / UI language>
- Steps to reproduce:
  1. <starting page and synthetic initial state>
  2. <action or simulated condition>
  3. <point where the issue appears>
- Expected result: <specific UI, focus, or state outcome expected after a fix>
- Actual result: <observed behavior, redacted status code or message, and observed reproduction count>
- Temporary fallback / workaround: <usable workaround if any, or "None">
```

For backend endpoint checks or local rehearsal runs, see the [backend review guide](../backend/review.en.md) to include commands and untested areas.

## Copyable bug report examples (hypothetical templates, synthetic data only)

All three examples below are **hypothetical templates** (not confirmed bugs on `main`) showing how to format different severity levels against the current site UI using synthetic placeholders. Replace every placeholder with your own redacted observations before submitting.

### Example 1 (hypothetical): Blocker — mobile expandable "Advanced filters" keyboard return and focus loss

```markdown
- Suggested severity: Blocker
- Build or version: <actual commit SHA, e.g. 8c485fc (local rehearsal synthetic build)>
- Page path: /en/components
- Screen and environment: 390 × 844 / mobile viewport (external keyboard navigation) / Chromium <version> / dark theme / English
- Steps to reproduce:
  1. Open /en/components in a 390 × 844 dark viewport with the default synthetic component catalog loaded.
  2. Press Tab to reach the in-page expandable "Advanced filters" trigger button and press Enter to expand the filter panel.
  3. Press Tab through the expanded filter controls, then press Esc to collapse the panel.
- Expected result: Pressing Esc should collapse the in-page filter panel and return keyboard focus cleanly to the "Advanced filters" trigger button so keyboard users can continue navigating the list.
- Actual result: <fill in observed behavior, e.g. Esc collapses the panel but focus drops to document body, plus observed reproduction count such as 2/2>
- Temporary fallback / workaround: None with keyboard alone; touch tapping page controls or reloading resets the view (clearing selected filters).
```

### Example 2 (hypothetical): Regression / Major — offline failure on first unfiltered catalog load and retry recovery

```markdown
- Suggested severity: Regression / Major
- Build or version: <actual commit SHA, e.g. 8c485fc (local rehearsal synthetic build)>
- Page path: /en/components
- Screen and environment: 1440 × 900 / desktop / Firefox <version> / light theme / English
- Steps to reproduce:
  1. Open browser DevTools Network panel and block or simulate offline only for local /api/gallery requests before opening the page (do not enter a search term, which paginates local results, and avoid prefetched next pages).
  2. Visit unfiltered /en/components for the first time and wait for the load-failure banner and "Retry" button to appear.
  3. Remove the block/offline rule for local /api/gallery and click "Retry".
- Expected result: Clicking "Retry" after reconnecting should send a fresh GET /api/gallery request, load the synthetic catalog, and clear the error banner.
- Actual result: <fill in observed DevTools request count, HTTP status code, whether the error banner clears, and observed reproduction count>
- Temporary fallback / workaround: Reload /en/components manually after reconnecting to fetch the catalog.
```

### Example 3 (hypothetical): Suggestion — rapid double-click save feedback and request-count check on slow networks

> Note: The current build already includes in-flight save deduplication; check the actual **number of save requests** in DevTools before filing. File as **Suggestion** if only the slow-network pending feedback or copy could be clearer; if you observe duplicate writes, a stuck editor, or older content overwriting newer edits, file as **Regression / Major** (or **Blocker** if data is lost).

```markdown
- Suggested severity: Suggestion
- Build or version: <actual commit SHA, e.g. 8c485fc (local rehearsal synthetic build)>
- Page path: /dashboard
- Screen and environment: 1440 × 900 / desktop / Chrome <version> / light theme / English
- Steps to reproduce:
  1. Open the demo creator workspace on the local rehearsal site, create a synthetic draft named demo-card-01, and edit a sample line of copy.
  2. Throttle the browser DevTools Network panel to Slow 3G and clear prior network entries.
  3. Click "Save draft" twice within 300 ms, wait for all requests to finish, and count the save requests sent in DevTools.
- Expected result: Deduplication keeps a single active save request in flight while the button and status region show clear pending feedback and a single saved confirmation upon completion.
- Actual result: <fill in actual save request count observed in DevTools (e.g. 1 or 2), exact notices shown in order, whether reloading preserves the latest draft, and observed reproduction count>
- Temporary fallback / workaround: Wait for the current save status to finish before clicking "Save draft" again; reload to verify the latest saved draft if unsure.
```

## What not to post in the public repository

Public issues, comments, screenshots, and attachments are visible to everyone. Keep all of the following out of GitHub:

- **Real account and identity details**: real usernames, email addresses, phone numbers, invite codes, recovery codes, passwords, or personal identifiers.
- **Session and auth credentials**: cookies, access tokens, `Authorization` headers, CSRF tokens, session IDs, or signed links.
- **Full requests and raw internal logs**: unredacted HTTP request or response bodies, raw server stack traces, internal debug logs, or query strings with sensitive parameters.
- **Private creations and drafts**: source code of private works, unpublished draft contents, private asset libraries, or unlicensed third-party code.
- **Unredacted personal screenshots or recordings**: images showing real accounts, billing or order details, private URLs, browser bookmarks, or local personal directory paths.
- **Production configuration and storage paths**: production config files, environment variable listings, real database file paths, internal hosts, or operational credentials.

**How to report sensitive issues**

- Keep public reports limited to **redacted summaries**, **HTTP status codes**, **visible UI messages**, and **local synthetic data**. Mask account info, URL parameters, and private areas before uploading any screenshot.
- If an issue involves personal accounts, billing, private drafts, or a suspected security vulnerability, do not post it publicly; use the **in-site private feedback channel** or **contact the maintainer privately** instead. See the [contribution guide](../../CONTRIBUTING.en.md).
