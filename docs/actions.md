[天鹅 UI](../README.md)　/　[共创指南](../CONTRIBUTING.md)　/　**简体中文** · [English](actions.en.md)

# 从认领任务到合并 PR

| 想做什么 | 操作 | 去哪里确认 |
| --- | --- | --- |
| 开始做 | 在[空闲任务](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+no%3Aassignee)下单独评论 `/claim` 或 `认领` | 右侧 **Assignees** 出现自己，标签变为 `claimed` |
| 暂时不做 | 单独评论 `/unclaim` 或 `释放` | 仅移除自己，最后一人退出才恢复 `ready` |
| 找到检查失败原因 | 打开 PR 的 **Checks**，进入失败的运行记录 | **Summary** 给出模块、关联任务、提示或复查命令 |
| 合并后看构建 | 查看[检查记录](https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml)与[生产演练](https://github.com/ithtelab/swan-ui/actions/workflows/swan-production.yml) | 结合分支和提交号查看对应运行 |

### 我和其他人同时接了同一个任务

同一 Issue 内按留言编号顺序处理。已有负责人会保留。可以先和对方协商分工，或选其他任务。需要拆分时，先开独立 Issue，写清边界并认领。**机器人不会替你指派别人、批准 PR 或将代码合入 main。**

使用自己的 GitHub 账号在网页上新发一条纯文本评论。说明另发，别加引用、代码块、缩进、用户名或标点。用户通过应用代发的完整指令只收到网页操作提示。编辑旧留言、机器人、PR 留言、关闭或锁定的任务都不处理。已有任务不需要重新认领。

### 主线更新后

开工前和推送前在仓库根目录运行 `npm run sync`。[本地同步指南](develop.md)包含旧克隆、Fork 和冲突处理步骤。

主线推送、PR 检查创建或结束时，[协作机器人](../.github/workflows/main-sync.yml)从默认分支核对所有目标为 main 的开放 PR。没有冲突且有权限时，通过 GitHub 将 main 合入已就绪的工作分支。草稿、默认分支和未授权的 Fork 由作者更新。勾选允许维护者修改也不保证机器人有 Fork 写权限。

GitHub 可能不会为[已有合并冲突的 PR](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)创建检查。每小时第 17、47 分钟安排补查，也会清理其他 PR 关闭后失效的重叠提示。实际运行时间取决于 GitHub 排队情况。需要立即复查时，维护者可手动运行。

| 标签 | 处理方式 |
| --- | --- |
| `needs-sync` | 查看机器人留言。必要时点击 **Update branch**，或在本地同步、测试、推送。 |
| `sync-conflict` | 在本地人工解决冲突。机器人不会强推。 |
| `overlap` | 另一份 PR 改动了相同路径，含重命名前的文件。先对照两份实现，保留合适的改动。 |

同一条机器人留言会随状态更新。看 **Checks** 时核对最新提交号。GitHub 可能要求有写权限的维护者检查代码并点击 **Approve workflows to run** 才运行自动同步后的 PR 检查。[触发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)由 GitHub 控制。检查和代码审核分别完成，更新可能使原审批失效。

### 没看到回复

先刷新右侧负责人，再查看[认领运行记录](https://github.com/ithtelab/swan-ui/actions/workflows/issue-claim.yml)。每个任务独立串行处理，合并排队时会核对近 30 分钟内尚未确认的指令。重复运行保留机器人回执，不重复指派。长期排队、评论超过读取上限、GitHub 写入失败等情况，先看实际负责人。仍无人负责时可重新发一条指令，或请维护者核对。不要用重复留言占用任务。

遇到短暂网络故障或 GitHub 服务错误，读取最多尝试三次。变更负责人或标签前会先回读确认上次写入结果。回执无法确认时停止，避免重复留言。权限或参数错误需人工核对。

### PR 的三个必需检查

- **PR coordination** 读取基准分支上的规则，核对早于 PR 创建、仍开放且分配给作者的 Issue。提示同一任务或同一文件的改动，保留组件目录冲突拦截。维护者会把相关 PR 放在一起审。
- **Content and components** 验证工作流语法、入库文件、内部文档链接、组件元数据、上游文件及交付归档。 同一项检查运行[后端本机验收](../backend/README.md)和[全站迁移清单](backend/migration-map.md)。CI 仅用合成数据，不接收部署参数。
- **Site build and tests** 运行目录和路由清单测试，编译示例，检查前后端、AI 工具、站点构建、启动自检和静态链接。具体命令见[检查工作流](../.github/workflows/contributions.yml)。

在仓库根目录用 Node.js 24 复查。仓库文件检查读取 Git 跟踪文件，新增文件请先暂存。试点测试需先按[共创指南](../CONTRIBUTING.md)安装依赖。

```sh
node --test tools/issue-claim.test.mjs tools/pull-request.test.mjs
node tools/repo-check.mjs
node tools/community.mjs check
node --test tools/pilot/gallery/*.test.mjs tools/pilot/roadmap/*.test.mjs
```

Go 试点使用 Go 1.26 系列，只读取公开模块，测试服务限回环。`Site build and tests` 会同时运行两套试点；性能数字只记录，不作为跨机器通过阈值。

```sh
go -C tools/pilot/roadmap test -count=1 ./...
node tools/pilot/roadmap/compare.mjs
go -C tools/pilot/gallery test -count=1 ./...
go -C tools/pilot/gallery vet ./...
```

工作流语法使用 [actionlint 1.7.12](https://github.com/rhysd/actionlint/releases/tag/v1.7.12)，在仓库根目录运行 `actionlint`。发起 PR 前查重，在正文写明 `Closes #任务编号` 和测试结果。

站点构建完成后还会运行[整站联调检查](backend/site.md)，独立启动 Go、Node 和临时 PostgreSQL，验证网页、工作台、CLI 与 MCP 的路由及演示会话。不使用正式凭证。完整浏览器操作另按指南复验。

### 维护者须知

- [任务认领](../.github/workflows/issue-claim.yml)与主线同步分开运行。同步任务使用默认分支脚本和临时令牌，只读检查记录，写入标签、留言和 [PR 分支更新](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch)。不检出投稿代码。普通 PR 检查维持只读。需要重试同步时，在 Actions 选择“主线同步与协作提醒”，从 main 运行。可分别使用 **Disable workflow** 暂停。
- [容器演练](../.github/workflows/swan-production.yml)支持手动运行。主仓库发布非预发布版 Release，或 main 改动 Dockerfile、Compose、Caddyfile、打包或发布校验脚本、演练配置时自动运行。普通推送标签不触发。使用示例域名与临时环境检查归档、代理配置、容器健康、启动及静态链接。不会推送镜像、发布网站或申请证书。
- GitHub 对 [Issue 评论事件](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issue_comment)、[排队与并发](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) 和 [指派权限](https://docs.github.com/en/rest/issues/assignees) 的说明可用于排查异常。
