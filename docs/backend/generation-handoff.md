# 模拟生成任务与回退演练

中文 · [English](generation-handoff.en.md) · [迁移清单](migration-map.md) · [验收任务 #346](https://github.com/ithtelab/swan-ui/issues/346)

[Go 候选实现](../../backend/apps/api/internal/generationjob/)只演练任务状态。站点仍由 Node 和 SQLite 处理生成与写入，模拟开关默认关闭。演练不接入 HTTP 路由、调度器、真实模型、编译服务或外部计费。`ready` 表示收到固定的模拟成功响应。Go 不返回源码、补丁、确认凭证或原始诊断，也不确认写稿。

## 本地复查

使用普通账号、Go 1.26.x 和 Node.js 24.16 或更新的 24.x。在仓库根目录运行，Windows PowerShell 可用 `npm.cmd`。前三条命令用于首次准备依赖，需要联网。并发检测需要 C 编译器。请与其他占用 `127.0.0.1:4556` 的演练串行执行。

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 -race ./internal/generationjob
go -C backend/apps/api vet -mod=readonly ./internal/generationjob
node tools/pilot/postgres/generation-check.mjs
```

单独的 Go 测试跳过临时库用例。[对照程序](../../tools/pilot/postgres/generation-check.mjs)不接受命令参数、账号、文件或连接地址。它调用[原型模拟器](../../prototype/src/generation.mjs)在内存 SQLite 上记录合成结果，用固定响应代替编译。随后在临时 PostgreSQL 上应用 [001](../../tools/pilot/postgres/001.mjs)，逐项比对 Go 的阶段、原因和用量。

成功时末行 JSON 包含 `ok=true`、`observations=17`、`guards=12` 和 `usageStorage="memory"`，其余布尔项均为真。失败时仅报告阶段和可选的测试行号。保留原站处理，排查后重新创建演练环境。

## 验收与边界

| 范围 | 通过条件 |
| --- | --- |
| 受理与重试 | 同一账号、请求键和选项只受理一次。改动选项再用同一键会冲突。取消、超时或编译失败后，旧键仍返回旧任务，新键才发起新尝试。每次受理计一个模拟单位，每账号每天 12 个，UTC 零点重置。 |
| 取消与过期 | [单测](../../backend/apps/api/internal/generationjob/store_test.go)覆盖 32 次并发重复提交、在途响应与取消竞争、重复成功或失败响应、拒绝、清理及容量上限。任务从排队到编译共限 15 秒，`ready` 在 5 分钟后过期。按操作检查时限，迟到响应不能覆盖终态。 |
| 权限与版本 | [临时视图](../../tools/pilot/postgres/generation-fixture.mjs)按角色隔离会话和稿件。Go 每次在同一条查询中核查会话、本人稿件和已授权公开版摘要。12 组变化覆盖会话过期、账号停用、撤销 AI 授权、改为付费、隐藏、作者停用、公开版更新、同版源码变化、稿件升版、待审、归属变化和许可收紧。失效会话看不到任务。稿件或材料失效后，任务转为 `failed`，恢复原数据也不能复活该任务。 |
| 数据安全 | 两个临时角色只能读取指定视图，无业务表访问权。演练只选一个合成的公开社区组件，排除未发布修改和内置库。每次改动和恢复前后都比对账号、会话、稿件、已审版、历史、订单和交易账本。Go 无权修改这些数据，也不会调用供应商。 |

## 用量差异与回退

原型仅在启用模拟功能时创建 SQLite `ops.generation_usage`，用量和请求摘要可跨服务重启保留。`001` 没有这张表。本演练没有新增表。Go 仅在同一 `Store` 中保留请求键摘要、选项摘要、账号、任务号和受理时间。`DiscardJobs` 清空任务后，旧键返回已丢弃，已用额度仍在。新建存储或退出进程会丢失这些记录，不能据此恢复真实额度或承担计费。

停止演练即可丢弃进程内任务，启动程序负责关闭临时数据库并清理目录。保持原站模拟开关关闭，不把临时数据导回站点。后续如需切换，应先停止受理、取消未完成任务，核对已确认的草稿版本、请求摘要和配额，再独立验证跨进程去重、删除账号时清理用量以及恢复路径。当前演练不覆盖跨进程恢复、流式推送或确认写稿。
