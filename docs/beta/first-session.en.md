[Swan UI](../../README.en.md)　/　[Local development](../develop.en.md)　/　[简体中文](first-session.md) · **English**

# Invite-Only Beta Day-1 Task Cards (Visitors & New Authors)

These task cards are for invited visitors and new authors taking their first walk through Swan UI. All you need is a modern browser and the beta site address shared by the maintainers—no developer tools, local installation, or internal commands required.

Invitation eligibility, invitation codes, and beta seats are arranged separately by the maintainers and are not distributed on this page. Never enter real contact details, email addresses, account credentials, API keys, or unlicensed assets in sample works, covers, feedback messages, or session logs.

## Five-Step Overview

| Step | Goal | Primary routes | Sign-in needed |
| --- | --- | --- | --- |
| 1. Find a component | Search, filter, and try an interactive component | `/en/components`, `/en/components/<slug>`, `/en/community` | No |
| 2. Save | Bookmark a resource and organize it in your workspace | Component cards/details, `/dashboard?lang=en#saved` | Yes (inline sign-in supported) |
| 3. Create | Preview a built-in example or small sample and save a draft | `/dashboard?lang=en#new`, `/dashboard?lang=en#works` | Yes |
| 4. Publish | Complete details and rights check, submit for review, track status | `/dashboard?lang=en#edit=<id>`, `/dashboard?lang=en#works` | Yes |
| 5. Receive feedback | Check review notifications and complete a feedback thread | `/dashboard?lang=en#inbox`, `/dashboard?lang=en#feedback` | Yes |

> Tip: `/dashboard` remembers your chosen language across visits, or you can append `?lang=en` to open it directly in English.

---

## Task 1: Find a Component

Goal: As a signed-out visitor, find a component by search or filters and confirm its live preview works.

- **Entry point**
  - Open the English home page `/en/` and choose **Components** in the top navigation bar (or go directly to `/en/components`).
  - Type a keyword into **Find components or flows**, or narrow results with **Filters**, categories (such as **Controls**, **Forms & input**, **Navigation**, **Overlays & feedback**, **Page sections**), source tabs (**All components** / **Creator posts**), and sort options (**Featured** / **Latest** / **Popular**). You can also try **Find by image** to match by local colour and layout (the image is never uploaded).
  - Select a built-in component card to open `/en/components/<slug>` (for example, a button or switch detail page) and interact with the preview (**Desktop preview** / **Mobile preview** or interactive stage). You can also open **Community** (`/en/community`) to browse published creator works (`/en/community?item=<id>`).
- **Expected result**
  - Matching cards and counts update cleanly; opening a component page renders an interactive preview without blank frames or broken layout; navigating back returns you to the gallery.
- **Where to return on failure**
  - If you see **No results**, remove any category and other restrictions. **Clear filters and keep search** leaves the search term in place. If the results are still empty, use **Clear** in the search field or **Reset filters**. Verify that both the filters and search term are clear.
  - If paginated loading or a remote catalog source fails, select **Retry**, or return to `/en/components` (the gallery automatically falls back to the local index when needed) or `/en/`.
  - If an item shows **This resource is currently unavailable** or a 404 page, return to `/en/components` or `/en/`.
- **Anonymous fields to record**
  - Step ID (`S1`), locale (`zh` / `en`), device/screen class (desktop / mobile), browser family, route template (such as `/en/components`, `/en/components/<slug>`), discovery method used (keyword / category / sort / image match—omit sensitive search text), results found (yes / no), pass/blocked status, rough duration bucket, and a brief non-identifying note.

---

## Task 2: Save

Goal: Bookmark a component or community work, confirm the state persists after a reload, and organize it in your workspace.

- **Entry point**
  - On a card in `/en/components`, the action bar of `/en/components/<slug>`, or a work page in `/en/community`, select the bookmark button **Save**.
  - If you are not signed in yet, the **Sign in to Swan UI** dialog opens automatically. Existing members can **Sign in**; invited newcomers can switch to **Create a Swan UI account** (when invite-only registration is active, enter the **Invitation code** arranged by the maintainers, accept the policy checkbox, and select **Create account**). Once signed in, the bookmark completes automatically.
  - Select **Workspace** in the top-right header (or open `/dashboard?lang=en#saved`) to check **Saved**. Optionally select **Add to folder** on a card or **New folder** to organize it, and toggle **Unsave** once to verify removal (you can save it again afterward).
- **Expected result**
  - The bookmark toggles to filled **Saved** and stays saved after refreshing the page.
  - The item appears under **Saved** at `/dashboard?lang=en#saved` with updated counts. Assigning it to a folder updates folder counts immediately; deleting a folder safely keeps all items inside **Saved**.
- **Where to return on failure**
  - If **Could not save. Please retry.** appears, click the bookmark button again, or use **Sign in** in the header to refresh your session and retry.
  - If registration reports **This code is invalid, expired or full. Please contact your host.** or **Registration is temporarily closed.**, select **Close**, continue browsing public pages at `/en/components`, and confirm invitation eligibility separately with the maintainers.
  - If the workspace fails to load, select **Retry** in the alert banner, or return to `/dashboard?lang=en#saved` or `/en/components`.
- **Anonymous fields to record**
  - Step ID (`S2`), whether inline sign-in dialog opened (yes / no), invitation state (not required / accepted / invalid or full—**never record the actual invitation code**), bookmark persisted after refresh (yes / no), folder test outcome (yes / no / skipped), pass/blocked status, duration bucket, and a brief non-identifying note.

---

## Task 3: Create

Goal: Build a small non-sensitive sample in the creator studio, verify its preview, and save it as a draft.

- **Entry point**
  - After signing in, select **Submit work** in the top-right bar of `/dashboard` (or under `/dashboard?lang=en#works`, or on `/en/community`) to open `/dashboard?lang=en#new`.
  - Choose **Authorship** (**Original** is recommended for day-1 testing) and **Show as** (**Live HTML** or **Code & cover**).
  - You do not need to write a project from scratch: select **Try an HTML example** or **Try a React example** in the editor, or use **Import files** / **Import folder** with a tiny non-sensitive sample (remove any keys or personal data first). Check the **Preview** / **Live preview** pane; when using **Code & cover**, click **Use as cover** in the preview toolbar or **Upload cover** under **Publishing settings**.
  - Keep **Resource type** set to **Component**. Fill in **Work details** (**Title**, **Category**, **Description**) and **Publishing settings** (**Display credit** using a public alias, plus **License**), then select **Save draft** to stay in the editor. **Save and exit** takes you back to the works list. If you want to test comparing revisions in **Version history**, edit the code after your first save (`v1`) and click **Save draft** a second time (`v2`).
- **Expected result**
  - The preview renders cleanly. **Save draft** updates the address to `/dashboard?lang=en#edit=<id>` and shows **Saved to workspace** with a timestamp and version number (such as `v1`).
  - Returning to `/dashboard?lang=en#works` (**My work**) shows the work card with status **Draft**; reopening it lets you keep editing. Before comparing revisions in **Version history**, change the code and save at least one more time so 2 or more versions exist (with only a single saved version, the panel prompts **Change the code and save again to compare versions.**).
- **Where to return on failure**
  - On a compile or runtime preview error, read the first diagnostic message and select **Jump to error** or **Retry preview**. Even if the preview is temporarily unavailable, you can still edit, select **Save draft**, or export locally via **Download project** / **Download ZIP**.
  - Unsaved local recovery copies rely on the current tab's `sessionStorage` and only offer **Restore edits** / **Discard copy** when the same tab reloads and storage succeeds. Saving a temporary copy can fail if storage is blocked or full (**Cannot save a temporary copy. Save a draft now.**), and closing the tab can clear it—**recovery after closing a tab cannot be guaranteed**. Always click **Save draft** or export with **Download project** / **Download ZIP** before leaving or closing the tab.
  - If editing in two tabs triggers **Draft conflict**, select **Save a copy** to preserve your work as a new draft, or choose **Keep editing** / **Reload latest**.
  - To exit safely at any time, select the top-left **My work** button to return to `/dashboard?lang=en#works` (unsaved changes prompt **Keep editing** or **Discard changes**). Once at least 2 distinct source versions are saved, you can compare revisions or roll back via **Version history** → **Restore this code** without altering any already-published edition.
- **Anonymous fields to record**
  - Step ID (`S3`), authorship (`original` / `remix` / `find`), display format (`html` / `code` / `link`), sample origin type (built-in HTML example / built-in React example / self-built local sample—**never paste raw source code**), preview succeeded (yes / no), cover captured or uploaded (yes / no), recovery or conflict flow triggered (yes / no), pass/blocked status, duration bucket, and a brief non-identifying note.

---

## Task 4: Publish

Goal: Submit your saved sample for review, verify its status transition, and confirm safe rollback options.

- **Entry point**
  - From `/dashboard?lang=en#works` (**My work**), select your draft's title (or open its menu and choose **Edit**) to open `/dashboard?lang=en#edit=<id>`.
  - Verify required fields (**Title**, **Description**, **Display credit**) and confirm a cover is present when using **Code & cover**.
  - Check the rights declaration: **I have the right to publish this work and cover, and have met credit and license requirements.**
  - Select **Submit for review**.
- **Expected result**
  - Submission returns you to `/dashboard?lang=en#works` (**My work**), where the card status changes from **Draft** to **In review**.
  - Reopening the work shows it as read-only with the notice **Withdraw this submission to edit it.**
  - Once the component is approved, its status changes to **Published**, **Public page** in the card menu opens `/en/community?item=<id>`, and the work appears under `/en/community` and `/en/components` (**Creator posts**).
- **Where to return on failure**
  - If a required field, cover, or rights checkbox is missing, you stay on `/dashboard?lang=en#edit=<id>` with all inputs preserved and an inline alert (**Check required fields, preview and publishing rights.** or **Use the preview as a cover or upload an image.**). You can always click **Save draft** first.
  - If you submitted by mistake or want to edit before review finishes, go to `/dashboard?lang=en#works`, open the item's menu, and choose **Withdraw** → **Confirm** to return it to draft state.
  - If reviewers request edits, the card shows **Needs edits** along with **Review feedback** (visible both on the card in `#works` and at the top of `#edit=<id>`). Update the draft and select **Submit for review** again. Already-published works can also be removed from public view via **Unpublish**.
- **Anonymous fields to record**
  - Step ID (`S4`), whether a validation prompt appeared (yes / no, field category only), status transition observed (`draft -> pending`, and if paired with ops review `pending -> published` or `pending -> rejected`), whether withdraw/resubmit was exercised (yes / no / skipped), pass/blocked status, duration bucket, and a brief non-identifying note.

---

## Task 5: Receive Feedback

Goal: Confirm both built-in feedback loops work—receiving submission review notifications and exchanging replies via **New feedback** (with **Suggest a resource** as an optional branch).

- **Entry point**
  - **Path A (Review notifications)**: In `/dashboard`, select the bell icon in the top bar to open **Inbox** (`/dashboard?lang=en#inbox`), filter by **Unread** or **Review**, and click the notice to jump to your work; also confirm status and **Review feedback** under `/dashboard?lang=en#works`.
  - **Path B (Primary: two-way thread via New feedback)**:
    1. Click **Report an issue** on any component detail action bar (opens `/dashboard?lang=en#feedback-new=<id>` with that resource attached), or open the top-right account menu → **Feedback** (`/dashboard?lang=en#feedback`) and select **New feedback** (`#feedback-new`).
    2. Choose a **Category** (such as **Preview issue** or **Feature idea**), fill in **Subject** and **Details** (never include passwords, verification codes, keys, or personal contact details), and select **Send feedback**.
    3. Once the team replies, check the unread badge in `/dashboard?lang=en#inbox` (**Inbox** → **Feedback**) and open the thread in `/dashboard?lang=en#feedback`. You can post a follow-up with **Add a note**, close it with **Close thread**, or **Reopen** within 14 days of closing.
  - **Optional branch (Suggest a resource)**: Day-1 testing can stick to **New feedback** alone. If you also walk through **Suggest a resource** (select **Suggest a resource** on `/dashboard?lang=en#feedback` to open `/dashboard?lang=en#suggest`), fill in the three separate fields below and click **Send recommendation** (share only an original public URL; accepted titles and links enter the editorial review queue):
    - **Resource name**
    - **Creator’s public URL**
    - **Why recommend it?**
- **Expected result**
  - New review outcomes or team replies display an unread count on the **Inbox** bell icon; clicking a notice marks it read and opens the target (or select **Mark all as read**).
  - Under `/dashboard?lang=en#feedback`, each thread receives a reference number (`#XXXXXXXX`) and status (**Open** / **In progress** / **Replied** / **Closed**, or **In editorial review** for accepted recommendations). Staff replies appear under **Swan UI team**, and threads can be searched by title, link, or reference number.
- **Where to return on failure**
  - If **This conversation changed. Refresh and try again.** appears, click **Refresh** next to the banner; your unsent draft text stays intact in the editor so you can review and send again.
  - If an attached component is no longer listed (**This resource is unavailable. You can describe the issue below.**), submit your description directly or choose **Cancel** to return to `/dashboard?lang=en#feedback`.
  - If a page fails to load or no reply has arrived yet, click **Retry**, or return to `/dashboard?lang=en#inbox`, `/dashboard?lang=en#feedback`, or `/dashboard?lang=en#works`. (As noted on the page, Swan UI handles reports as circumstances allow and does not promise a fixed response deadline.)
- **Anonymous fields to record**
  - Step ID (`S5`), loop verified (review notification / feedback thread / both), unread badge and inbox entry displayed (yes / no), thread status progression (`open -> replied` / `closed`), follow-up or close action outcome, pass/blocked status, duration bucket, and a brief non-identifying note (**record UI/status facts only—never copy personal message text or account identifiers**).

---

## Anonymous Recording Boundaries

Keep day-1 notes strictly anonymized:

| Allowed (anonymous) | Never record |
| --- | --- |
| Step ID (`S1`–`S5`), locale, desktop/mobile class, browser family | Real names, phone numbers, email addresses, or any contact details |
| Route template (such as `/en/components/<slug>`, `/dashboard?lang=en#works`), status label | Real usernames, passwords, invitation codes, or session cookies |
| Validation prompt category, pass/blocked result, duration bucket, short UI friction note | Unredacted feedback bodies, private URLs, raw source code, or screenshots containing sensitive data |

> When anonymous site statistics are enabled, daily totals cover only public visits, search hit/empty counts, and common UI actions—never accounts, search text, or clipboard contents—and honor browser DNT and GPC signals.

---

## Dual-Perspective Self-Built Sample Walkthrough

A full day-1 rehearsal exercises both the **Ordinary Visitor & New Author** perspective and the **Operations Review & Feedback Handling** perspective independently. Both accounts and any invitation eligibility are arranged separately by the maintainers. Because regular tabs in the same browser share a session, sign in as the creator in a **regular window** and as the operator in a **private/incognito window** when checking both roles on one computer.

### Perspective 1: Ordinary Visitor & New Author

1. **Start signed out**: Open the invited beta site in a regular browser window and complete **Task 1 (Find a component)** before signing in to verify the public visitor journey.
2. **Sign in and bookmark**: Complete **Task 2 (Save)** using the invitation eligibility arranged by the maintainers, verifying bookmark persistence across reload and folder organization.
3. **Create a sanitized sample**: In **Task 3 (Create)**, use **Try an HTML example** or **Try a React example** (or a minimal toy component containing no secrets or personal data), verify the preview and cover, and save a draft (to test **Version history** comparison, edit the code and save a second draft; always save or export before leaving or closing the tab).
4. **Submit and track**: Complete **Task 4 (Publish)** to move the draft to **In review**; optionally test **Withdraw** once and submit again.
5. **Confirm both feedback loops**: In **Task 5 (Receive feedback)**, submit a non-sensitive test thread via **New feedback**. After Perspective 2 processes the submission and replies to the thread, verify notifications, **Review feedback**, and thread status in `/dashboard?lang=en#inbox`, `/dashboard?lang=en#works`, and `/dashboard?lang=en#feedback`, then log only anonymous fields.

### Perspective 2: Operations Review & Feedback Handling

Only for team members granted operations access by the maintainers. **A standard reviewer (`reviewer`) can review submissions but does not have permission to view or handle the feedback inbox (`support.read` / `support.manage`)**, and non-owner staff cannot review their own submissions or handle their own feedback threads. To complete both submission review and feedback replies, always sign in with an account separate from Perspective 1 using one of three setups:

- A **demo site owner** (**以演示站长身份体验** in an isolated local demo) or a site owner account;
- A synthetic or staff account granted both permissions (such as **审核员** / reviewer + **客服** / support, or **内容编辑** / editor);
- **Split across two staff roles**: a **reviewer** (**审核员**) handles `/admin#review`, and a **support** agent (**客服**) handles `/admin#manage/feedback`.

> Note: The `/admin` operations console interface is currently in Chinese. Exact on-screen Chinese labels are included below alongside English glosses.

1. **Sign in to operations**: Open `/admin` in a separate private window and sign in using one of the role setups above. If invite-only mode is active and an owner needs to inspect seat batches, open `/admin#settings` (**网站配置** / Site settings → **仅凭邀请码注册** / Invite-only registration → **管理邀请码** / Manage invitation codes; codes are shown only once at generation and must be shared privately with invitees).
2. **Check the daily queue**: Open `/admin#manage/today` (**平台运营** / Platform operations → **今日待办** / Today's queue) to confirm the incoming submission and feedback item appear in the queues visible to your role.
3. **Review the creator's submission (pairs with Tasks 4 & 5; requires reviewer, editor, or owner access)**:
   - Open `/admin#review` (**投稿审核** / Submission review → **待审核** / Pending) and select **审核作品** (Review work) on the sample from Perspective 1.
   - Inspect metadata, **预览** (Preview), and **源码** (Code). For unreviewed **Code & cover** submissions, execution is intentionally paused behind **未审源码尚未执行** (Unreviewed code has not run); inspect the source first, then click **运行未审预览** (Run unreviewed preview).
   - Enter notes in **给作者的审核意见** (Review feedback for the author) and use the two-click confirmation controls:
     - Request edits path: **退回修改** → **确认退回修改** (requires a reason); verify Perspective 1 sees **Needs edits** with **Review feedback** in `#works` and a notice in `#inbox`.
     - Approval path: **通过审核** → **确认通过审核**; verify the work goes live at `/en/community?item=<id>` and Perspective 1 receives the approval notice.
4. **Reply in the feedback inbox (pairs with Task 5; requires support, editor, or owner access—not available to a standard reviewer)**:
   - Open `/admin#manage/feedback` (**平台运营** → **反馈收件箱** / Feedback inbox, defaulting to **等待处理** / Waiting) and select the thread from Perspective 1.
   - Optionally claim it with **接手处理** (Claim; use **退回** to release), write a reply (or pick a quick reply), and select **发送回复** (Send reply) or **回复并结束** (Reply and close). If you also tested **Suggest a resource**, **采纳并回复** (Accept and reply) adds the title and public URL to the editorial pool.
   - Confirm Perspective 1 receives an unread inbox notice and sees **Replied** or **Closed** in `/dashboard?lang=en#feedback`.
5. **Post-walkthrough cleanup (optional)**: If the sample was created solely for day-1 verification, the author can choose **Unpublish** in `/dashboard?lang=en#works`, or an authorized operator can hide it under `/admin#resources` (**资源管理** / Resource management).

---

## Maintainers and Contributors Only: Verifying in an Isolated Local Demo

> Invited visitors and new authors can skip this section—no local setup is needed for the beta walkthrough.

Maintainers or contributors who want to rehearse both perspectives offline before inviting users can start an isolated local demo following the [local development guide](../develop.en.md) or the [site rehearsal guide](../backend/site.en.md). Both modes listen only on loopback with disposable synthetic data that is cleaned up on exit and never touches real accounts or live data:

- **Creator perspective**: Open `/dashboard` in a regular window and select **Try creator demo** (**体验创作者工作台**), then walk through Tasks 1–5.
- **Operations perspective**: Open `/admin` in a private window and select **以演示站长身份体验** (try the site owner demo, which covers both submission review and feedback handling), then complete the review and feedback steps at `/admin#review` and `/admin#manage/feedback`. To verify split permissions, rehearse `/admin#review` as **reviewer** (**审核员**) and `/admin#manage/feedback` as **support** (**客服**) in the synthetic database.
- Restarting clears all temporary demo records; keep real personal data out of the demo as well.
