<p align="center"><strong>简体中文</strong>　·　<a href="README.en.md">English</a></p>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/cover-zh-dark.png"><img src="docs/images/cover-zh.png" alt="天鹅 UI · 从一个按钮到整个页面。" width="100%"></picture>

<div align="center">

### 一起做更好用的 UI 资源库

挑选交互组件，试用整页案例，边写代码边看效果。

</div>

<p align="center">
  <a href="liquid-glass/package.json"><img alt="React 19" height="20" src="docs/images/badges/react.svg"></a>&nbsp;<a href="liquid-glass/tsconfig.json"><img alt="TypeScript 7" height="20" src="docs/images/badges/ts.svg"></a>
  <a href="prototype/package.json"><img alt="Node.js 24" height="20" src="docs/images/badges/node.svg"></a>
</p>

<p align="center">
  <a href="liquid-glass/public/changelog.md"><img alt="天鹅 UI · 开发中" height="24" src="docs/images/badges/development-zh.svg"></a>&nbsp;<a href="https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Aready"><img alt="可认领的任务" height="22" src="https://img.shields.io/github/issues/ithtelab/swan-ui/ready?label=%E5%8F%AF%E8%AE%A4%E9%A2%86&amp;color=1c7b61&amp;labelColor=303746&amp;style=flat"></a>
  <a href="https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml"><img alt="构建与测试" height="22" src="https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml/badge.svg?branch=main"></a>&nbsp;<a href="https://github.com/ithtelab/swan-ui/stargazers"><img alt="GitHub Stars" height="22" src="https://img.shields.io/github/stars/ithtelab/swan-ui?style=flat&amp;logo=github&amp;label=Stars&amp;color=2765dc"></a>
</p>

<p align="center"><strong><a href="https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen">查找任务</a>　·　<a href="docs/develop.md">本地开发</a>　·　<a href="CONTRIBUTING.md">共创指南</a></strong></p>

<p align="center"><strong><a href="backend/README.md">新后端本机试用</a></strong>　·　<a href="docs/backend/migration-map.md">全站迁移清单</a>　·　<a href="docs/backend/review.md">一起审查与优化</a></p>

<p align="center"><strong><a href="https://github.com/ithtelab/swan-ui/issues/337">V1.0 上线进度</a></strong>　·　<a href="https://github.com/ithtelab/swan-ui/milestones">六个里程碑</a>　·　<a href="docs/v1-progress.md">查看统计口径</a></p>

## 站点巡览

<p align="center">
  <a href="docs/images/library.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/library-dark.png"><img src="docs/images/library.png" alt="组件库里可筛选、试用的交互作品" width="49%"></picture></a>
  <a href="docs/images/studio.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/studio-dark.png"><img src="docs/images/studio.png" alt="全屏编辑器中的音频播放器和实时预览" width="49%"></picture></a>
</p>

<p align="center"><a href="liquid-glass/src/site/collection/gallery.tsx">组件库</a>　 · 　<a href="liquid-glass/src/site/space/lab-editor.tsx">创作工作台</a></p>

<p align="center">
  <a href="docs/images/tide.png"><img width="49%" alt="潮汐里海岛旅行案例" src="docs/images/tide.png"></a>
  <a href="docs/images/operations.png"><img width="49%" alt="运营总览与演示访问数据" src="docs/images/operations.png"></a>
</p>

<p align="center"><a href="liquid-glass/src/site/collection/showcase">原创网站案例</a>　 · 　<a href="liquid-glass/src/site/ops/admin.tsx">运营后台</a></p>

## 一起做这个站点

Go、PostgreSQL 迁移脚本和独立的 Node.js 编译服务已放在 [backend/](backend/README.md)。在[本机联调站](docs/backend/site.md)用合成数据就能验证组件目录、热门排序、编译、撤权和回退。原站和演示站仍走现有入口。

**[全站架构图](docs/architecture.md)**　·　[后端重构进度](https://github.com/ithtelab/swan-ui/issues/196)　·　[第一次贡献](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22+no%3Aassignee)　·　[自动认领](docs/actions.md)

试着把一句文案写得更清楚，或让手机上的按钮更容易点到。点击站点页脚的「改进本页」，就能找到对应的源文件。

| 想改什么 | 从哪里开始 |
| :--- | :--- |
| 首页与导航 | [页面](liquid-glass/src/routes/%7B-%24locale%7D/index.tsx)　[文案](liquid-glass/src/site/home-copy.ts)　[导航](liquid-glass/src/site/header.tsx)　[页脚](liquid-glass/src/site/chrome.tsx) |
| 搜索与推荐 | [组件库](liquid-glass/src/site/collection/gallery.tsx)　[搜索词](liquid-glass/src/site/collection/search-terms.ts)　[相关推荐](prototype/src/recommendations.mjs) |
| 网站案例与设计灵感 | [案例源码](liquid-glass/src/site/collection/showcase)　[交互流程](liquid-glass/src/site/collection/scenes.ts)　[编辑指南](docs/content.md) |
| 社区与创作工具 | [社区](liquid-glass/src/site/space/community.tsx)　[工作台](liquid-glass/src/site/space/workspace.tsx)　[编辑器](liquid-glass/src/site/space/lab-editor.tsx)　[收益](liquid-glass/src/site/space/income.tsx) |
| 运营与站点服务 | [后台](liquid-glass/src/site/ops/admin.tsx)　[统计](liquid-glass/src/site/ops/analytics.tsx)　[接口](prototype/server.mjs)　[服务端](prototype/README.md)　[测试](prototype/tests) |
| 文档与 AI 工具 | [译文](liquid-glass/src/docs)　[AI 接入](liquid-glass/src/site/swan-ai.tsx)　[CLI 与 VS Code](integrations/README.md) |
| 原创组件 | [组件提案](https://github.com/ithtelab/swan-ui/issues/new?template=component.yml)　[设计与验收](docs/design.md)　[章节进度条示例](components/step-scrubber) |

### 第一次参与

每次改动都要先认领 Issue，包括改错字、补译文和维护者自己的改动。

1. **查重。** 搜索[开放的 Issue](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen) 和[进行中的 PR](https://github.com/ithtelab/swan-ui/pulls)，也可用 `node tools/community.mjs find "登录"` 查目录。有人在做时，先在原任务下协调分工。
2. **认领。** 优先选 `ready` 任务。没有对应任务就[新建 Issue](https://github.com/ithtelab/swan-ui/issues/new/choose)，写清范围和验收步骤。在该 Issue 下单独评论 `/claim` 或 `认领`，系统会自动指派。**在 Assignees 里看到自己即可动工。**
3. **提交 PR。** 在描述中用 `Closes #123` 或 `Refs #123` 关联本仓库中仍开放且指派给你的任务，换上实际编号。附复查步骤，界面改动附桌面和手机截图。提交后等待维护者审核。详见[贡献指南](CONTRIBUTING.md)。

## 本地启动

使用 **Node.js 24.16+（24.x）**、**pnpm 10.8.1**、npm 和 Git。准备投稿时先 [Fork](https://github.com/ithtelab/swan-ui/fork)，将下面的地址换成你自己的仓库。

```sh
git clone https://github.com/ithtelab/swan-ui.git
cd swan-ui
npm ci --prefix prototype --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
node tools/dev.mjs
```

**已有本地仓库？** 开工前运行 `npm run sync`，只想查看差距可用 `npm run sync:check`。[旧克隆首次更新与冲突处理](docs/develop.md) · [PR 自动同步与标签说明](docs/actions.md)

打开 [首页](http://127.0.0.1:4173/) · [创作工作台](http://127.0.0.1:4173/dashboard) · [运营后台](http://127.0.0.1:4173/admin)。前端支持热更新。临时演示数据会在重启后重置，普通窗口和无痕窗口可以分别体验两种身份。

<details>
<summary><strong>预览第一个组件，运行提交检查</strong></summary>

```sh
node tools/community.mjs preview step-scrubber
node tools/community.mjs check
node tools/repo-check.mjs
```

用浏览器打开 `build/step-scrubber.html`，或将 `build/step-scrubber.swan.json` 导入工作台。仓库检查针对 Git 暂存区，执行前请暂存要提交的文件。

[本地开发](docs/develop.md) · [前端导航](liquid-glass/README.md) · [完整检查清单](CONTRIBUTING.md#在仓库根目录检查改动)

</details>

## 使用范围与署名

- **整站代码**　欢迎 Fork、本地运行、修改和提交 PR。独立部署或商业使用整站须另获授权，详见[整站许可](LICENSE)。合并代码不会触发网站发布。
- **原创组件**　按 [MIT](components/LICENSE) 许可复用和商用，保留版权与许可声明。第三方代码、字体、品牌和素材遵循[各自的授权](THIRD_PARTY_NOTICES.md)。
- **玻璃组件与扫光效果**　来自 Bilal Abdullah Gürşen 的 [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) · [MIT](liquid-glass/LICENSE) · [上游更新](deploy/上游更新.md)。

仓库包含网站前台、工作台、运营后台、服务端和开发工具。界面实拍使用演示数据。仓库不含私人数据库、付费资源快照、用户上传或宣传片。

<p align="center"><a href="docs/images/home.png">查看首页实拍</a>　·　<a href="https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml">报告问题</a>　·　<a href="https://github.com/ithtelab/swan-ui/issues/new?template=site.yml">提出想法</a></p>
