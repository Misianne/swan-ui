# 运营权限、审核、反馈和隐私演练

简体中文 · [English](ops-gate.en.md) · [迁移清单](migration-map.md) · [验收任务 #348](https://github.com/ithtelab/swan-ui/issues/348)

现站仍由 Node 和 SQLite 处理请求和写入。四项 HTTP 回归验证原站行为。新增的 [Go 候选](../../backend/apps/api/internal/opsprobe/feedback.go)仅演练一条合成反馈的认领和回复，复用[角色切换](role-handoff.md)和 [001](../../tools/pilot/postgres/001.mjs)。没有注册 HTTP 路由，也没有迁移其他运营写入或清扫任务。

## 本地复跑

使用普通账号、Node.js 24.16 或更新的 24.x 和 Go 1.26.x，在仓库根目录执行。Windows PowerShell 可用 `npm.cmd`。首次安装依赖需要联网。HTTP 回归使用临时回环端口。最后一条命令独占 `127.0.0.1:4556`，请与其他数据库演练串行执行。

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/opsprobe
go -C backend/apps/api vet -mod=readonly ./internal/opsprobe
node --test tools/pilot/ops-gate/*.test.mjs
node tools/pilot/ops-gate/postgres.mjs
```

单跑 Go 测试会跳过数据库场景。[启动程序](../../tools/pilot/ops-gate/postgres.mjs)不接收账号、备份、路径或连接参数。它新建临时双库和 PostgreSQL，关闭外部来源同步，全程只用合成账号和站内通知。成功时末行 JSON 包含 `tables=62`、`revoked=1`、`claimWinners=1`、`replyWinners=1`、`notifications=1`、`retryApplied=0`，各布尔值均为真。耗时仅反映本次演练。只分享计数、退出码或失败阶段，勿上传临时库、日志、凭证或导出内容。

## 原站对照

| 检查 | 通过条件 |
| --- | --- |
| [菜单和权限](../../tools/pilot/ops-gate/menu.mjs) | 用站长、编辑、审核、客服、财务、审计和普通成员的 HTTP 身份运行后台组件中的两层菜单筛选，逐项核对 22 个后台 GET 路径。角色自查与团队名册分开验证，来源和精选共用候选池接口。该项没有启动浏览器。 |
| [撤权与反馈](../../tools/pilot/ops-gate/operations.test.mjs) | 客服打开反馈后被改为审计员。持原会话认领返回 401，重新登录后提交同一表单返回 403，工单和认领审计保持原样。两个有权账号并发认领，获胜者并发重复回复。每轮一条 200、一条 409，处理人、审计、消息和通知一致。 |
| [审核和下架](../../tools/pilot/ops-gate/operations.test.mjs) | 同版本重复通过、通过与退回冲突、同版权案件重复下架都只有一次决定。核对审计人、版本、公开状态、权利请求时间线、作者和申请人的站内信。旧版次下架返回 409。 |
| [统计](../../tools/pilot/ops-gate/privacy.test.mjs) | DNT、GPC、关闭统计各自阻止页面、转化和作品事件计数。用固定时钟跨过北京时间午夜，在关闭统计时恢复签名双库，保留当日及之前 89 天，清掉更早一天。恢复采集后只增加一次。 |
| [导出和注销](../../tools/pilot/ops-gate/privacy.test.mjs) | 客服能导出本人反馈、请求时间线和项目板，不含其处理的他人反馈、分享凭证或恢复码。未结请求阻止注销。分别从冷静期快照验证撤销、令牌失效、模拟到期后清扫。检查匿名审计、保留他人对话、工单仅退回一次，再从清扫后的备份恢复复核。 |

[静态角色表](../../tools/pilot/access/role-table.test.mjs)、[原站角色矩阵](../../prototype/tests/security-role-matrix.test.mjs)、[反馈](../../tools/pilot/site/feedback-actions.mjs)、[权利请求](../../tools/pilot/site/rights-actions.mjs)和[账号生命周期](../../prototype/tests/p0-account-lifecycle.test.mjs)仍覆盖各自的动作、对象限制、串行重试和未结事项。

## PostgreSQL 事务与回退

1. 冻结合成源，验签恢复，导入 62 表并核对关联。旧运营字段为编辑、显式角色为审核员的账号没有认领权限。调用原有 Go 改权事务将其改为客服，旧会话立即失效。演练为新身份另发临时会话。
2. [临时受限角色](../../tools/pilot/ops-gate/candidate.mjs)只能按给定会话摘要查询身份。列权限与行策略限定工单、对话和收件箱写入。事务共享锁定站点版本行，再排他锁定工单，提交前复查会话。测试在数据库确认两个连接都在等待同一张表后才放行。另行强制审计失败，并在回复等待审计时撤销会话，两次都必须撤回状态、消息、通知和审计。
3. 停止写入，封存签名增量并停止 PostgreSQL。[回退程序](../../tools/pilot/ops-gate/recover.mjs)恢复到新目录，回放改权，在保存点运行 [Node 反馈原实现](../../prototype/src/support.mjs)作对照并撤销试写。先检查时间范围和序号顺序，再比较业务字段。回放保留 PostgreSQL 已提交的原始时间和序号，允许失败事务留下序列空号。签名不符或最后一条通知中断必须无残留。重复回放新增零条。
4. 复核 62 表摘要，包含二进制、重复行和 64 位整数。仅对恢复时已单独核对的邀请撤销时间作归一化。重开 Node 后，旧会话失效，会员重新登录可见一条回复和一条通知。

候选限定于未分配的开放工单和处理人的首次固定回复，不覆盖改派、继续追问、推荐采纳、长对话、满收件箱或外部投递。回放只适用于本次离线、固定顺序的合成增量。真实切换仍需统一所有写入方的锁顺序、冻结写入和后台任务、保存并核对完整增量，再独立审批。任何检查失败都应停止演练，保持现站写入归属，禁止将临时数据导入现站。
