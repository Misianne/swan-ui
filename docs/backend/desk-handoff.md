# 收藏、历史与项目板回退演练

中文 · [English](desk-handoff.en.md) · [迁移清单](migration-map.md) · [验收任务 #345](https://github.com/ithtelab/swan-ui/issues/345)

Node 和 SQLite 仍是站点的唯一写入方。[Go 候选实现](../../backend/apps/api/internal/deskwrite/)只在合成演练中运行，无 HTTP 路由。演练在临时 PostgreSQL 上直接应用 [001](../../tools/pilot/postgres/001.mjs)，不接收账号、连接地址、文件或命令参数。

## 本地复查

使用普通账号、Go 1.26.x 和 Node.js 24.16 或更新的 24.x，在仓库根目录运行。Windows PowerShell 可用 `npm.cmd`。首次安装需要联网。请与占用 `127.0.0.1:4556` 的其他演练串行执行。

```sh
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/deskwrite
go -C backend/apps/api vet -mod=readonly ./internal/deskwrite
node tools/pilot/postgres/desk-check.mjs
```

最后一行 JSON 应有 `ok=true`、`members=2`、`concurrentWinners=1`、`retryAttempts=2`、`sqliteReadback=true`，其余布尔检查全部为真。单独运行 Go 测试会跳过带临时数据库的用例。失败时仅报告阶段和可选的测试行号，保留原站写入，排查后重建临时库。

## 事务与证据

| 范围 | [合成检查](../../tools/pilot/postgres/desk-check.mjs)验证的行为 |
| --- | --- |
| 身份 | [临时权限](../../tools/pilot/postgres/desk-runner.mjs)分为两个绑定账号的角色和一个只读访客。列授权与行级策略限制可见范围。Go 根据摘要查有效会话，核对当前账号和启用状态，提交前再次检查。旧标签页账号不符返回冲突，过期或已撤销会话失效。 |
| 工作台 | 每次修改先锁定账号行，按库内最新状态合并 `saved`、`recent` 和 `_desk`。撤销收藏清除日期及收藏夹引用，删除历史只影响访问记录。暂停访问、清空、重复操作、旧格式缺少日期、两个账号独立写入和新进程刷新均与 [Node 规则](../../prototype/src/desk.mjs)对照。 |
| 项目板 | 板主才能读取和修改。保存标题和封面或开启分享时核对封面、条目与分区归属。修改按板号、板主和预期修订号更新，同事务追加原动作审计。两个并发修改只有一个成功。撤销时清空令牌，重新分享生成新的 24 字节随机令牌。访客只得到标题、描述、主题和更新时间。停用或删除账号后，遗留公开板也无法读取。 |
| 回滚 | 延迟外键在提交时拒绝审计，另一次在等待审计表时撤销会话。两项都核对账号、板、分区、条目、会话和审计，除管理员有意撤销的会话外均应保持原样。 |
| 旧端回读 | 分享生效和最终撤销后，分别把已提交的账号状态及三张板表放入内存 SQLite。用原有 `readDesk` 和 [projectBoards](../../prototype/src/project-boards.mjs) 核对修订 3 和 6、收藏夹与封面分区关系、越权拒绝和旧链接撤销。 |

每个操作独立使用 `READ COMMITTED` 事务。只有 PostgreSQL 明确中止的 `40001` 和 `40P01` 会重跑整笔事务，最多三次尝试。检查在审计插入时注入一次 `40001`，两次尝试只提交一条审计。重复收藏、撤销或删除不重复生效。访问会更新日期，板操作重复提交旧修订号会冲突。提交结果不明时先重读，禁止盲目重放。

## 切换范围

演练只覆盖上述读写和局部回读。资源可见性来自合成目录，未接入完整发布规则、榜单缓存、项目板编辑器、导出或站点会话。每账号独立的数据库角色仅用于演练。并发管理操作仍可能在最后一次会话检查与提交之间发生。

真实切换前需统一写入方和锁顺序，冻结写入后核对账号状态、板修订、审计、分享撤销记录和资源归属。若已有新写入，回退前需在隔离副本验证完整增量、失效会话及撤销的链接，并重建榜单缓存。本演练没有执行全库增量恢复，不可将临时数据导回站点。
