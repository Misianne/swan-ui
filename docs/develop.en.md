[Swan UI](../README.en.md)　/　[简体中文](develop.md) · **English**

# Develop Swan UI locally

## Before each task

Use Node.js 24 and Git 2.38 or newer at the repository root. Confirm the [issue assignment](actions.en.md), then start from the latest main.

```sh
git switch main
npm run sync
git switch -c feat/123-example
```

Replace the example number and name. On an existing task, run `npm run sync` on its branch. After confirming origin is your fork or a writable repository, use `git push -u origin HEAD` on the first push to track that branch.

| Command | Behavior |
| --- | --- |
| `npm run sync:check` | Read the official main tip. Show the number of missing commits when history is available locally. |
| `npm run sync` | Fetch official main. Local main only fast-forwards. Feature branches also check a same-name tracking branch and preflight conflicts before merging locally. Changes to lockfiles trigger installation advice. No automatic install, push, stash or reset. |
| `npm run dev` | Runs `node tools/dev.mjs`. The startup check runs in the background. Offline development still works. |

**Older clones**　If the commands are missing, save your edits, confirm a clean `git status` and bootstrap once. This also works in a fork.

```sh
git switch main
git fetch https://github.com/ithtelab/swan-ui.git main
git merge --ff-only FETCH_HEAD
```

**If sync stops**　Inspect `git status` and `git branch -vv`. Commit or back up your changes, including untracked files. Fetch full history for a shallow clone. Preserve and inspect any independent commits on a diverged local main.

For a diverged feature branch, verify tracking, run `git fetch` and `git merge '@{upstream}'`. For conflicts with main, run the fetch command above on a clean feature branch, then `git merge FETCH_HEAD`. Resolve conflicts, test and use `git add` and `git merge --continue`, or cancel an active merge with `git merge --abort`. Run `npm run sync` again before reviewing and pushing. Retire branches whose PRs have merged.

The development server starts the frontend and an API with sample data. You can try the creator dashboard and the admin panel without registering, configuring email, or importing a database.

## First run

Install Git, Node.js 24.16 or a later 24.x release, npm, and pnpm 10.8.1. If you plan to contribute, [fork the repository](https://github.com/ithtelab/swan-ui/fork) and replace the clone URL below with your fork’s URL.

```sh
git clone https://github.com/ithtelab/swan-ui.git
cd swan-ui
npm ci --prefix prototype --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
node tools/dev.mjs
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Keep `127.0.0.1` in the address because the development proxy checks the host. If port 4173 is busy, startup stops. Check which program is using the port before trying again.

For subsequent sessions, run `node tools/dev.mjs` from the repository root. Frontend edits update in the browser as you save. After changing the [server](../prototype/src/) or [sample data](../prototype/demo/), press `Ctrl+C` and run the command again. If a lockfile changes, rerun the corresponding install command.

### Check local readiness

Run `curl -i http://127.0.0.1:4173/api/health` or use `curl.exe` in Windows PowerShell. A 200 response with `{"ok":true}` means Vite is listening, the main route entry files exist and have content, and both demo databases can be read. For a 503, check the startup log, route files and temporary directory. The probe does not compile every page. Open the route you edited to verify it. Built previews and production still check static pages, the workspace and sitemap.

## Pick a page to work on

| Page | Where to edit | What to try |
| --- | --- | --- |
| [Home](http://127.0.0.1:4173/en/) | [Routes](../liquid-glass/src/routes/) · [Copy](../liquid-glass/src/site/home-copy.ts) · [Styles](../liquid-glass/src/site/home.css) | Change some text or a style and save to see the page update |
| [Components](http://127.0.0.1:4173/en/components) | [Gallery and details](../liquid-glass/src/site/collection/) · [Base components](../liquid-glass/src/components/liquid-glass/) | Apply a filter, open a result, and interact with the preview |
| [Community](http://127.0.0.1:4173/en/community) | [Community and dashboard](../liquid-glass/src/site/space/) | Open a sample project, view the creator’s profile, and check saved items |
| [Creator dashboard](http://127.0.0.1:4173/dashboard) | [Dashboard entry point](../liquid-glass/src/site/space/workspace.tsx) | Choose **Try creator demo** (体验创作者工作台) to see saved items, submissions, and sample orders |
| [Admin panel](http://127.0.0.1:4173/admin) | [Admin modules](../liquid-glass/src/site/ops/) | Choose **以演示站长身份体验** (try the site owner demo) to inspect the review queue or edit an announcement |

Regular tabs in the same browser share a session. To compare roles side by side, sign in as the creator in a regular window and as the site owner in a private window.

## Sample data and build preview

The frontend and temporary API listen only on your machine. Each run creates sample accounts, orders, projects, and analytics in a separate system temporary directory. A normal shutdown removes that directory. Restarting resets the data. Keep personal information out of the demo. The server leaves your existing accounts and private libraries alone, so third-party resource lists may be empty.

During development Vite renders pages on demand, and analytics show only seeded data by default. To check static pages, page view tracking, or interactions in a built copy of the site, stop the development server and run these commands from the repository root.

```sh
pnpm --dir liquid-glass build:demo
node prototype/demo/admin.mjs
```

`build:demo` sets `SWAN_PUBLIC_ORIGIN=http://127.0.0.1:4196` only for the build child process, without leaving shell variables behind or changing the default (`http://127.0.0.1:4186`) or explicit `SWAN_PUBLIC_ORIGIN` of a regular `pnpm --dir liquid-glass build`.

Open the [build preview](http://127.0.0.1:4196/en/). Each mode has its own temporary database, so use the demo sign-in button again when switching modes. The preview serves the last build. After frontend changes, rebuild and restart the preview. Both demo modes require a shell where `NODE_ENV` is not set to `production`.

When you’re ready to submit, follow the [contributing guide](../CONTRIBUTING.en.md) to choose relevant tests. Record how to verify the change and what remains untested.
