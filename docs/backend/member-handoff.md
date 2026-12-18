# 账号变更和找回演练

中文 · [English](member-handoff.en.md) · [#342](https://github.com/ithtelab/swan-ui/issues/342) · [会话准备](session-handoff.md) · [恢复演练](recovery-drill.md)

本次验证的是普通用户数据在合成库里的变更。现站仍由 Node 处理请求。Go 的 [Member 与 Reset](../../backend/apps/api/internal/memberlife/) 仅供进程内调用，模拟投递只在内存中传递，不能连接生产库或发信服务。

## 复跑

按[会话指南](session-handoff.md)在仓库根目录安装依赖。以普通账号运行以下命令，最后一步独占回环端口 4556，其他数据库演练须先结束。

~~~sh
go -C backend/apps/api test -mod=readonly -count=1 ./internal/memberlife
go -C backend/apps/api vet -mod=readonly ./internal/memberlife
node tools/pilot/postgres/member-check.mjs
~~~

[演练](../../tools/pilot/postgres/member-check.mjs)只输出步骤与通过标志。要求 `resetWinners=1`、`graceHours=24`。邮箱绑定、停用与员工拒绝、找回、凭据过期及消费、会话撤回、两种撤销、邮箱与密码回滚均须通过。一次性验证码有效期 10 分钟，重发间隔 60 秒，最多尝试五次。同一身份发生变更后需重新申请。业务写入失败时，已消费的验证不能再次使用。

## 数据和回退

| 现站行为 | 临时 PostgreSQL 映射与验证 |
| --- | --- |
| 身份与邮箱 | 以 `main.accounts` 的登录名、盐值和密码摘要为准。核对 `main.sessions`、`ops.people`、`ops.staff_access` 和 `ops.emails`。读取后在写事务内再核实身份、行版本和期限 |
| 改密或邮箱找回 | 更新盐值和摘要，删除该账号的所有会话与 `ops.member_recovery` 中的恢复凭证。核对 `ops.audit` 和 `ops.inbox`。提交失败不遗留部分写入 |
| 申请注销 | 读审核、订单、申诉和结算阻断条件。原摘要暂存于 `ops.deletion_secrets`，期限、撤销摘要及原身份信息进入 `ops.deletion_requests`。账号停用，撤销会话，提高站点可见性版本 |
| 冷静期撤销 | 使用模拟邮箱证明或一次性撤销值。恢复原摘要、原身份记录存在状态和可用性，清除注销临时记录。原会话保持失效。即使清理延期，原始 24 小时过后也不得撤销 |

演练失败立即停止，保留原站为唯一写入方，销毁临时进程后从合成源重建。只重试数据库明确中止的事务。提交结果未知需先对照数据和审计。严禁把演练输出当作真实恢复材料。

生产切换前还需验证真实邮件投递与失败补偿、跨进程限流与校验状态、员工和站长流程、解绑、离线恢复码发放、最终清理任务与增量恢复。本实现重启后丢弃验证状态，未挂载公开 HTTP 入口。
