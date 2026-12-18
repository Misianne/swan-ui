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

When filling out the [bug report form](https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml), copy and complete all seven required fields below:

- Put **Page path**, **Build or version**, and **Screen and environment** in **Page and environment**.
- Put **Suggested severity** and **Steps to reproduce** in **Steps to reproduce**.
- Put **Expected result**, **Actual result**, and **Temporary fallback / workaround** in **Expected and actual results**.

```markdown
- Suggested severity: Blocker / Regression (Major) / Suggestion (confirmed by maintainers)
- Build or version: <commit SHA or build identifier, e.g. bf6c4e2>
- Page path: <relative path without account identifiers or query strings, e.g. /components>
- Screen and environment: <viewport W × H / device type / browser and version / light or dark theme / UI language>
- Steps to reproduce:
  1. <starting page and synthetic initial state>
  2. <action or simulated condition>
  3. <point where the issue appears>
- Expected result: <specific UI, focus, or state outcome expected after a fix>
- Actual result: <observed behavior, redacted status code or message, and reproduction rate>
- Temporary fallback / workaround: <usable workaround if any, or "None">
```

For backend endpoint checks or local rehearsal runs, see the [backend review guide](../backend/review.en.md) to include commands and untested areas.

## Copyable bug report examples (synthetic data only)

All three examples below use synthetic fixtures and placeholder identifiers with no real accounts, production records, or personal details. Replace the details with your own redacted observations before submitting.

### Example 1: Blocker — mobile keyboard focus trap

```markdown
- Suggested severity: Blocker
- Build or version: bf6c4e2 (local rehearsal synthetic build)
- Page path: /components
- Screen and environment: 390 × 844 / mobile viewport (external keyboard navigation) / Chromium 136 / dark theme / English
- Steps to reproduce:
  1. Open /components in a 390 × 844 dark viewport with the default synthetic component catalog loaded.
  2. Press Tab to reach the "Filters" button and press Enter to open the mobile filter drawer.
  3. Press Tab through the filter options, then try Shift+Tab to return to the drawer header or Esc to close the drawer.
- Expected result: Keyboard focus should stay within the open filter drawer and reach both "Apply" and "Close". Pressing Esc should close the drawer and return focus to the "Filters" trigger button.
- Actual result: After the third filter item, Tab moves focus behind the drawer onto background gallery cards. Focus cannot return to "Apply" or "Close" via keyboard, and Esc does nothing (reproduced 3/3), leaving keyboard users unable to apply filters or exit the drawer.
- Temporary fallback / workaround: None with keyboard alone; the only way out is tapping the backdrop on touch or reloading the page (which resets selected filters).
```

### Example 2: Regression / Major — failed request recovery after going offline

```markdown
- Suggested severity: Regression / Major
- Build or version: bf6c4e2 (local rehearsal synthetic build)
- Page path: /components
- Screen and environment: 1440 × 900 / desktop / Firefox 137 / light theme / English
- Steps to reproduce:
  1. Open /components, search for the synthetic term demo-slider, and confirm page 1 loads normally.
  2. Switch the browser DevTools Network panel to Offline, then click next to load page 2.
  3. Once the load-failure banner and "Retry" button appear, switch Network back to Online and click "Retry".
- Expected result: Clicking "Retry" after reconnecting should send a fresh catalog request, load page 2 of synthetic results, clear the error banner, and keep focus or announce the updated list.
- Actual result: Clicking "Retry" puts the button into a loading state without sending a new request; the error banner stays visible and the list remains empty (reproduced 3/3) with no new network entry in DevTools.
- Temporary fallback / workaround: Reload the page manually after reconnecting, or clear the search field and type demo-slider again to trigger a fresh fetch.
```

### Example 3: Suggestion — repeated save lacks pending guard and shows a spurious draft conflict notice

> Note: In this example, the first save succeeds and no draft content is lost, so it is filed as a **Suggestion**. If repeated saves leave the editor stuck, create duplicate entries, or overwrite newer edits with older content, file it as **Regression / Major** (or **Blocker** if data is lost).

```markdown
- Suggested severity: Suggestion
- Build or version: bf6c4e2 (local rehearsal synthetic build)
- Page path: /dashboard
- Screen and environment: 1440 × 900 / desktop / Chrome 136 / light theme / English
- Steps to reproduce:
  1. Open the demo creator workspace on the local rehearsal site, create a synthetic draft named demo-card-01, and edit a sample line of copy.
  2. Throttle the browser DevTools Network panel to Slow 3G to simulate a slow connection.
  3. Click "Save draft" twice within 300 ms and wait for both responses to complete.
- Expected result: The first click should immediately place "Save draft" into a disabled saving state to prevent duplicate writes for the same revision, showing a single "Saved" confirmation when finished.
- Actual result: The button stays clickable while the first save is still in flight, sending a second save request. The UI shows "Saved" and then briefly flashes a "Draft revision conflict, please retry" notice. Reloading confirms the latest synthetic copy from the first save is intact with no data loss (reproduced 3/3).
- Temporary fallback / workaround: Wait for the save confirmation to finish before clicking "Save draft" again; if the duplicate notice appears, reload the page to verify the saved draft state.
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
