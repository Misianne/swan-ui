# 作者主页、关注与收件箱演练

简体中文 · [English](social-handoff.en.md) · [迁移清单](migration-map.md) · [任务 #345](https://github.com/ithtelab/swan-ui/issues/345)

对外请求和业务写入仍归 Node 与 SQLite。[Go 候选包](../../backend/apps/api/internal/socialwrite/store.go)没有挂载 HTTP 路由。演练只操作进程内的 SQLite 和按 [001](../../tools/pilot/postgres/001.mjs) 新建的临时 PostgreSQL，拒绝外部参数，不发邮件，不读取现站数据库、备份或账号。

## 复跑

按[后端说明](../../backend/README.md)准备 Go 1.26.x、C 工具链、Node.js 24.16 或更新的 24.x，使用普通账号在仓库根目录运行。Windows PowerShell 可用 `npm.cmd`。最后一条命令需要独占本机回环端口 4556，请与其他数据库演练串行执行。

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -race -count=1 ./internal/socialwrite
go -C backend/apps/api vet -mod=readonly ./internal/socialwrite
node --test tools/pilot/postgres/social-baseline.test.mjs
node tools/pilot/postgres/social-check.mjs
```

[对照程序](../../tools/pilot/postgres/social-check.mjs)用同一批合成输入调用[原站业务函数](../../tools/pilot/postgres/social-baseline.mjs)和 Go。逐项比较状态码、错误、字段、顺序、已读状态和消息 ID。两侧独立取时，动态时间戳先检查范围，再归一化比较。首次创建主页会随机生成公开标识，分别检查格式、与落库值一致、编辑后未变，再比较其他内容。

成功时末行 JSON 应含 `compared=82`、`restrictedRoles=2`、`concurrentFollow=1`、`commitRollbacks=3` 和 `survivingTables=6`，布尔检查全部为真。仅分享末行计数或失败阶段。不要上传日志、请求、凭据或临时文件。

## 事务与重试

- **主页**　访客只见公开主页。本人能查看隐藏主页。头像和背景仅返回版本链接。旧作者可使用已审核作品署名。作品、置顶、作品集、二创、点赞与评论数按公开版本筛选。更新本人文字资料、版式和可见性时，一并更新两张资料表与站点版本。重复保存仍会推进版本，遇到提交结果不明时先回读。
- **关注**　关系、24 小时去重记录、通知和收件箱裁剪同一事务提交。重复关注和撤销不新增通知。撤销保留去重窗口，窗口满 24 小时后重新关注才能再次通知。隐藏的关注者使用匿名文案。先检查 500 人上限，达到上限后重复关注也会拒绝。
- **消息**　单条已读保留首次时间。全部已读作用于本人所有未读记录。删除只作用于本人的消息，重复删除或使用其他账号的编号时不改动任何行。新通知仅保留接收者最近 300 条。临时触发器负责裁剪，发送者没有接收者的读取或删除权限。
- **认证**　[两个受限角色](../../tools/pilot/postgres/social-roles.mjs)分别绑定作者和关注者。列权限、只读视图与行策略限制会话、私密资料、消息和写入范围。读已提交事务先锁定 `ops.settings` 单行，读取共享锁，修改排他锁。按服务端时钟核验会话，写入核验账号头，交付前再读会话与停用状态。不存在、停用或注销中的账号无法用旧会话操作。

## 回退与边界

[故障检查](../../tools/pilot/postgres/social-faults.mjs)在提交时分别阻断资料、已读和通知写入，另在关注等待消息表锁时分别撤销操作会话、停用目标作者。每次失败后核对全部六张可写表的行与操作前相同。PostgreSQL 序列允许留空号。原站在内存库调用账号注销和到期清扫逻辑，临时 PostgreSQL 由夹具模拟账号清理器的社交表变化。注销清理移除双向关系和本人消息，已投递给其他人的历史消息保留。清理后逐行比对六张表的剩余数据。

候选仅覆盖个人主页与作品集、文本资料、关注及消息。图片处理、合集与挑战关联查询、站点入口和永久注销任务仍由原服务负责。需要合集或挑战数据的候选主页返回 503。此处只验证常规 HTTPS 链接和已规范化的资料。串行锁适用于小规模演练，其他写入方须采用相同锁顺序。检查不证明生产吞吐、完整 HTTP 等价或在线切换可行。

失败时停止演练，临时库随进程清理，Node 保持唯一写入方。真实切换前需冻结写入并排空任务、核对账号和版本、去重窗口及已读位置，再单独批准切换。若切换后已有新增写入，应先停写保全增量，按[恢复演练](recovery-drill.md)恢复并校验再开放唯一写入方。此检查未演练社交增量回放。
