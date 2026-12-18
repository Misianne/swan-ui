[天鹅 UI](../README.md)　/　[共创指南](../CONTRIBUTING.md)　/　**简体中文** · [English](v1-progress.en.md)

# V1.0 发布进度

在[总览 #337](https://github.com/ithtelab/swan-ui/issues/337)查看各阶段的截止日、完成数和未完成 P0。当前任务按 P0 优先、阶段、任务号排序。点任务看验收记录，点 PR 看修复，点负责人看其 GitHub 主页。可认领任务和已完成记录可在下方展开。

维护者任务由维护者整合。共创请先在[可认领任务](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Av1.0+label%3Aready+no%3Aassignee)下按[认领流程](actions.md)操作。

## 预览与复算

在仓库根目录使用 Node.js 24，无需安装项目依赖。联网读取需要已登录 github.com 的 [GitHub CLI](https://cli.github.com/manual/gh_auth_login)。

| 命令 | 结果 |
| --- | --- |
| `node tools/release-board.mjs` | 只读预览实时 Markdown |
| `node tools/release-board.mjs --json` | 输出六个里程碑、总计和逐项记录，可保存为快照 |
| `node tools/release-board.mjs --check` | 只读核对 #337。内容一致时退出码为 0，内容过期、标记异常或读取失败时为 1 |
| `node --test tools/release-board.test.mjs` | 用合成数据离线验证统计、分页和写入保护 |

以下命令把实时数据存为 UTF-8 JSON，再离线重算。使用 Bash 或 PowerShell 7。快照留在本地，无需提交。

```sh
node tools/release-board.mjs --json > snapshot.json
node tools/release-board.mjs --file snapshot.json
node tools/release-board.mjs --file snapshot.json --json
```

`--file` 只读不超过 8 MiB 的本地普通文件，无需 `gh`。工具依据 `repository`、`milestones` 和 `issues` 重建链接、状态和计数，忽略快照中预填的统计值。Markdown 篇幅不足时会标明省略的行数，完整记录保留在 JSON 中。

## 哪些任务计入进度

只统计官方仓库[里程碑](https://github.com/ithtelab/swan-ui/milestones)编号 5 至 10 中有 `v1.0` 标签的 Issue。以任务号去重，排除 PR、#337、带 `总览` 标签的索引，以及关闭原因为 `NOT_PLANNED`、`DUPLICATE` 或已关闭且带 `duplicate`、`wontfix` 标签的任务。截止日采用里程碑日期，总计采用第 10 号里程碑的截止日。

**只有 `CLOSED` 且原因为 `COMPLETED` 的任务计为完成。** 其余计入分母，带 `P0` 的都列入未完成 P0。已关闭却缺少明确原因的任务列为待核对。开放任务从上至下取第一个匹配状态。

| 状态 | 条件 |
| --- | --- |
| 待前置 | 有 `待前置` 标签 |
| 验收中 | 有 `验收中` 标签 |
| 待审核 | 复查报告等已有 `待审核` 标签，或有本仓库关联的开放且非草稿 PR |
| 验收中 | 有已合并的关联 PR，任务仍开放 |
| 已认领 | GitHub 的 Assignees 中有人 |
| 未认领 | 有 `ready` 标签，无负责人、开放关联 PR、`claimed` 或 `maintainer` 标签 |
| 待核对 | 其余情况，包括标签和指派不一致 |

工具读取 GitHub 的[关闭关联](https://docs.github.com/en/graphql/reference/issues#issue)，包括 GitHub 识别的 `Closes #编号` 和手动关联。普通提及、外仓 PR、未合并即关闭的 PR 和草稿都不会单独触发待审核。仅提交报告时，把脱敏后的验收结论留在原任务，由维护者加 `待审核` 标签。

[关闭关键词](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)可在合入默认分支时自动关闭任务。仍需单独复测或切换时，用 `Refs #编号` 留下引用，在任务下附 PR 链接，由维护者标明待审核或验收中。完成前请记录验收依据。看板不推断生产环境是否已上线。

## 维护者刷新总览

仅仓库所有者 `ithtelab` 本人可从已审阅的代码运行 `node tools/release-board.mjs --write`。该命令从 github.com 的 `ithtelab/swan-ui` 重新取数，只替换 #337 中 `<!-- swan-v1:start -->` 与 `<!-- swan-v1:end -->` 之间的内容。两个标记各占一整行且各出现一次，人工内容放在标记外。刷新后可用 `--check` 复核。

`--write` 和 `--check` 各自单独使用。没有定时刷新。身份或仓库不符、数据为空或不完整、正文过长、标记异常时停止。内容相同会跳过写入。更新前会重读正文和修改时间，发现并发编辑即停止。最后一次读取与提交之间仍可能发生编辑，请避免同时修改。写入结果不明确时先查看 #337，工具不会自动重发更新。
