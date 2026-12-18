# 普通会员注册与会话演练

中文 · [English](session-handoff.en.md) · [任务 #338](https://github.com/ithtelab/swan-ui/issues/338) · [迁移清单](migration-map.md)

目标是验证旧账号能继续登录，两个新用户不能同时拿到最后一份邀请。现站仍由 Node 独占写入。Go 处理器只在独立的合成演练中连接临时 PostgreSQL，外部路由和默认联调站均保持原状。

## 在仓库根目录复跑

准备 Node.js 24.16 或更新的 24.x、Go 1.26.x，使用普通系统账号。Windows 可用 `npm.cmd`。下列最后一条命令独占回环端口 4556，与同目录其余数据库演练按顺序运行。不要传入连接串、凭据或用户备份。

~~~sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api mod tidy -diff
go -C backend/apps/api test -mod=readonly -count=1 ./internal/authsession
node tools/pilot/postgres/session-check.mjs
~~~

[运行器](../../tools/pilot/postgres/session-runner.mjs)只向子进程传递当次临时角色及合成输入。正常结束时，[检查脚本](../../tools/pilot/postgres/session-check.mjs)报告 62 张表、`invitationWinners=1` 和 `normalizedNameWinners=1`。迁入登录、会话轮换、停用、退出、同意记录回滚、会话回滚和再次登录均须为真。失败时只记录阶段，排查时不要粘贴数据库、原始请求或子进程输入。

## 核对范围

| 操作 | 应看到的证据 |
| --- | --- |
| 注册 | 在可串行化事务中复核注册开关、隐私说明版本和邀请资格。名额、账号、同意记录、成员资料、会话一并提交。重复登录名及约束故障均不吃掉名额 |
| 登录 | 验证迁入的 Node scrypt 哈希，派生后在事务内再次核对身份、盐、哈希和可用状态。成功替换旧会话，普通用户不能获得管理权限 |
| 本人读取与退出 | 仅返回普通身份、收藏、最近浏览、资料源和已知偏好。隐藏工作台内部字段。错号退出回滚，过期及已撤销会话返回访客 |
| 故障 | 只有数据库明确中止的序列化冲突或死锁可重试，最多三次尝试。连接中断导致提交结果未知时不重放。取消请求不得交出新会话 |

[处理器](../../backend/apps/api/internal/authsession/http.go)按来源和请求方法接收注册、登录、本人读取与退出，带进程内尝试次数限制。密码派生并行上限为 2，等候上限为 8。超时或取消后，已开始的计算继续占用槽位直到真正完成。试验角色仅持有所需的列、表和行权限。该角色仍可读取所需的密码材料，只能在受控进程内使用。

## 切换边界

停止演练即可退回原路径，合成更改不会回放到现站。现场切换前仍须逐项核对 Unicode 数据版本差异，迁入用户名碰撞，跨实例请求限制与代理来源，员工、站长和特殊账号，站点政策配置与时钟，以及工作台的名称和不可用资源扩展字段。这里没有验证生产数据库增量回放或授权公网写入。任一条件未知时继续由原站处理，不能先双写再对账。
