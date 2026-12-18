<p align="center"><a href="README.md">简体中文</a>　·　<strong>English</strong></p>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/cover-en-dark.png"><img src="docs/images/cover-en.png" alt="Swan UI · From a single button to a full page." width="100%"></picture>

<div align="center">

### A UI library built together

Explore working components, try full pages, then remix them in the live editor.

</div>

<p align="center">
  <a href="liquid-glass/package.json"><img alt="React 19" height="20" src="docs/images/badges/react.svg"></a>&nbsp;<a href="liquid-glass/tsconfig.json"><img alt="TypeScript 7" height="20" src="docs/images/badges/ts.svg"></a>
  <a href="prototype/package.json"><img alt="Node.js 24" height="20" src="docs/images/badges/node.svg"></a>
</p>

<p align="center">
  <a href="liquid-glass/public/en/changelog.md"><img alt="Swan UI · In development" height="24" src="docs/images/badges/development-en.svg"></a>&nbsp;<a href="https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Aready"><img alt="Ready to claim" height="22" src="https://img.shields.io/github/issues/ithtelab/swan-ui/ready?label=Ready&amp;color=1c7b61&amp;labelColor=303746&amp;style=flat"></a>
  <a href="https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml"><img alt="Build and tests" height="22" src="https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml/badge.svg?branch=main"></a>&nbsp;<a href="https://github.com/ithtelab/swan-ui/stargazers"><img alt="GitHub Stars" height="22" src="https://img.shields.io/github/stars/ithtelab/swan-ui?style=flat&amp;logo=github&amp;label=Stars&amp;color=2765dc"></a>
</p>

<p align="center"><strong><a href="https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen">Find&nbsp;a&nbsp;task</a> · <a href="docs/develop.en.md">Run&nbsp;locally</a> · <a href="CONTRIBUTING.en.md">Contribute</a></strong></p>

<p align="center"><strong><a href="backend/README.en.md">Try the new backend</a></strong> · <a href="docs/backend/migration-map.en.md">Migration map</a> · <a href="docs/backend/review.en.md">Review and improve</a></p>

<p align="center"><strong><a href="https://github.com/ithtelab/swan-ui/issues/337">V1.0 release progress</a></strong> · <a href="https://github.com/ithtelab/swan-ui/milestones">Six milestones</a> · <a href="docs/v1-progress.en.md">How progress is counted</a></p>

## Explore the site

<p align="center">
  <a href="docs/images/library.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/library-dark.png"><img src="docs/images/library.png" alt="Searchable interactive components" width="49%"></picture></a>
  <a href="docs/images/studio.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/studio-dark.png"><img src="docs/images/studio.png" alt="The full-screen editor with a live player preview" width="49%"></picture></a>
</p>

<p align="center"><a href="liquid-glass/src/site/collection/gallery.tsx">Component gallery</a>　 · 　<a href="liquid-glass/src/site/space/lab-editor.tsx">Creator studio</a></p>

<p align="center">
  <a href="docs/images/tide.png"><img width="49%" alt="Interactive island travel demo" src="docs/images/tide.png"></a>
  <a href="docs/images/operations.png"><img width="49%" alt="Operations overview with sample analytics" src="docs/images/operations.png"></a>
</p>

<p align="center"><a href="liquid-glass/src/site/collection/showcase">Full-page examples</a>　 · 　<a href="liquid-glass/src/site/ops/admin.tsx">Admin dashboard</a></p>

## Build Swan UI with us

Find the Go service, PostgreSQL migrations and independent Node.js compiler in [backend/](backend/README.en.md). Use synthetic data on the [local integrated site](docs/backend/site.en.md) to test the gallery, popularity rankings, compilation, withdrawal and rollback. The existing site and demo keep their current entry points.

**[Architecture map](docs/architecture.en.md)**　·　[Backend progress](https://github.com/ithtelab/swan-ui/issues/196)　·　[First contributions](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee)　·　[Claim a task](docs/actions.en.md)

Start by clarifying a label or making a button easier to tap. Use **Improve this page** in the site footer to jump to the relevant source file.

| Area | Start here |
| :--- | :--- |
| Home and navigation | [Page](liquid-glass/src/routes/%7B-%24locale%7D/index.tsx) · [Copy](liquid-glass/src/site/home-copy.ts) · [Navigation](liquid-glass/src/site/header.tsx) · [Footer](liquid-glass/src/site/chrome.tsx) |
| Search and discovery | [Gallery](liquid-glass/src/site/collection/gallery.tsx) · [Terms](liquid-glass/src/site/collection/search-terms.ts) · [Recommendations](prototype/src/recommendations.mjs) |
| Examples and inspiration | [Full pages](liquid-glass/src/site/collection/showcase) · [Flows](liquid-glass/src/site/collection/scenes.ts) · [Content guide](docs/content.en.md) |
| Community and creators | [Community](liquid-glass/src/site/space/community.tsx) · [Dashboard](liquid-glass/src/site/space/workspace.tsx) · [Editor](liquid-glass/src/site/space/lab-editor.tsx) · [Earnings](liquid-glass/src/site/space/income.tsx) |
| Operations and services | [Admin](liquid-glass/src/site/ops/admin.tsx) · [Analytics](liquid-glass/src/site/ops/analytics.tsx) · [API](prototype/server.mjs) · [Server](prototype/README.md#swan-ui-server) · [Tests](prototype/tests) |
| Docs and AI tools | [Translations](liquid-glass/src/docs) · [AI integrations](liquid-glass/src/site/swan-ai.tsx) · [CLI and VS Code](integrations/README.en.md) |
| Original components | [Propose a component](https://github.com/ithtelab/swan-ui/issues/new?template=component.yml) · [Design and testing](docs/design.en.md) · [Step Scrubber](components/step-scrubber/README.en.md) |

### Your first contribution

Everyone, including maintainers, claims an issue before making any change, even a typo or translation fix.

1. **Check for overlap.** Search [open issues](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen) and [open PRs](https://github.com/ithtelab/swan-ui/pulls). Try `node tools/community.mjs find "login"` for catalog entries. If work has started, agree on roles in the existing issue.
2. **Claim the task.** Use an existing issue, preferably one marked `ready`. If there’s no matching issue, [open one](https://github.com/ithtelab/swan-ui/issues/new/choose) with the scope and acceptance criteria. Post a comment containing only `/claim` or `认领` for automatic assignment. **Start work as soon as you see your name under Assignees.**
3. **Submit a PR.** Use `Closes #123` or `Refs #123` in the description with the number of an open issue in this repository assigned to you. Include verification steps and desktop and mobile screenshots for UI changes. Wait for maintainer review. See [Contributing](CONTRIBUTING.en.md).

## Run locally

Use **Node.js 24.16+ (24.x)**, **pnpm 10.8.1**, npm and Git. To contribute, [fork the project](https://github.com/ithtelab/swan-ui/fork) and substitute your fork’s URL below.

```sh
git clone https://github.com/ithtelab/swan-ui.git
cd swan-ui
npm ci --prefix prototype --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
node tools/dev.mjs
```

**Already cloned?** Run `npm run sync` before starting or `npm run sync:check` for a read-only check. [Older clones and conflicts](docs/develop.en.md) · [Automated PR updates and labels](docs/actions.en.md)

Open the [home page](http://127.0.0.1:4173/en), [creator dashboard](http://127.0.0.1:4173/dashboard) or [admin panel](http://127.0.0.1:4173/admin). The frontend reloads on edits. Sample data resets on restart. Try the two roles side by side in regular and private windows. The admin panel is in Chinese.

<details>
<summary><strong>Preview your first component and check your changes</strong></summary>

```sh
node tools/community.mjs preview step-scrubber
node tools/community.mjs check
node tools/repo-check.mjs
```

Open `build/step-scrubber.html` in a browser or import `build/step-scrubber.swan.json` into the editor. The repository check reads the Git index, so stage your intended changes before running it.

[Development guide](docs/develop.en.md) · [Frontend guide](liquid-glass/README.md#swan-ui-frontend) · [Contribution checklist](CONTRIBUTING.en.md)

</details>

## Permissions and credit

- **Website**　You can fork, run and modify the project locally, and submit changes. Independent deployment or commercial use of the website requires separate permission. See the [site license](LICENSE). Merging a PR does not deploy the site.
- **Original components**　Use them in personal or commercial work under the [MIT license](components/LICENSE). Keep the copyright and license notices. [Separate terms](THIRD_PARTY_NOTICES.md#credits-and-licensing) apply to third-party code, fonts, branding and artwork.
- **Glass controls and sweep transitions**　Built with [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) by Bilal Abdullah Gürşen · [MIT](liquid-glass/LICENSE) · [Upstream updates](deploy/上游更新.md).

The repository includes the public site, creator studio, admin panel, server and developer tools. Screenshots use sample data. Private databases, paid catalog snapshots, user uploads and the promotional video are excluded.

<p align="center"><a href="docs/images/home.png">Home preview</a>　·　<a href="https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml">Report a problem</a>　·　<a href="https://github.com/ithtelab/swan-ui/issues/new?template=site.yml">Suggest an improvement</a></p>
