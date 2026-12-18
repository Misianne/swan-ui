# 工作台源码与版本交接演练

中文 · [English](studio-handoff.en.md) · [迁移清单](migration-map.md) · [验收任务 #346](https://github.com/ithtelab/swan-ui/issues/346)

Node 和 SQLite 仍独占站点写入。[Go 候选](../../backend/apps/api/internal/studiowrite/)没有 HTTP 入口。它在临时 PostgreSQL 内验证免费源码工程的保存、恢复、送审和撤回，只操作合成数据。演练不会向站点投稿、执行项目代码或审批上线。

## 本地复查

使用普通账号、Go 1.26.x、Node.js 24.16 或更新的 24.x。在仓库根目录运行以下命令。首次安装依赖需要联网。Windows PowerShell 可使用 `npm.cmd`。与占用 `127.0.0.1:4556` 的其他演练串行运行。

```sh
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api test -mod=readonly -count=1 ./internal/studiowrite
go -C backend/apps/api vet -mod=readonly ./internal/studiowrite
node tools/pilot/postgres/studio-check.mjs
```

单跑 Go 测试会跳过数据库用例。最后一条命令不接受路径、地址、凭据或选项。[启动器](../../tools/pilot/postgres/studio-runner.mjs)离线构建测试程序，凭据随机生成并通过标准输入传递。临时库应用原有 [001](../../tools/pilot/postgres/001.mjs)，额外的视图、行级权限和故障注入仅在临时库中存在。最后一行 JSON 应有 `ok=true`、`members=2`、`nestedFiles=3`、`concurrentWinners=1`、`history=10`、`quotaChecks=3`、`retryAttempts=2`、`sqliteReadbacks=4`，其余布尔项均为真。

## 复核结果

| 范围 | [演练](../../tools/pilot/postgres/studio-check.mjs)中的实际检查 |
| --- | --- |
| 身份与权限 | 两个绑定账号的角色只能读写本人的稿件和历史。根据会话摘要、数据库时钟、预期账号、停用和注销状态确认身份，提交前复查。访客只能读受限视图。三个角色均不能读写 `ops.editions` 基表，不能改作者或封面。 |
| 工程与历史 | 用[编辑器的序列化函数](../../liquid-glass/src/site/space/lab-project.ts)生成嵌套 TSX、中文路径和 CSS。保留路径、相对导入、换行和文件顺序。两个同版保存只有一个成功。恢复把历史源码写成新稿并保留当前说明，不恢复署名、发布确认或封面。封面摘要随源码显示过期或匹配。更名不产生源码历史，只留最近十次非空旧源码。 |
| 送审与二创 | [原站规则](../../prototype/src/studio.mjs)要求发布权确认、作品说明和已有封面，按政策核对邮箱。上限分别是 50 份作品、6 份待审和滚动 24 小时内 18 次送审。二创沿用公开原作的署名与许可，保留来源和改动，服务端绑定 `originalEdition` 与 `originalLicense`。待审期间不能保存或恢复。撤回后回到草稿。 |
| 公开交付 | 仅从已批准版本读取源码，核对请求的公开版本号。隐藏、停用、收费、仅供参考、站外收录和未知许可均不可交付，AI 还需该公开版明确授权。待审稿与撤回稿的标题、代码和封面不会替换公开版。 |
| 回滚与回读 | 在送审和撤回提交时分别触发延迟外键错误，另在等待审计时撤销会话或更新原作。逐行核对作品、历史、封面摘要、公开版、审计和会话，只有外部事务的预期变更保留。用[原站读取函数](../../tools/pilot/postgres/studio-baseline.mjs)在内存 SQLite 回读版本 4、5、6、18，覆盖恢复后更名、待审、撤回、历史裁剪和他人访问拒绝。 |

写入使用 `READ COMMITTED` 事务、作者级事务锁和作品行锁，更新条件含作者、作品和预期版本。仅 PostgreSQL 明确中止的 `40001` 或 `40P01` 最多尝试三次。一次注入的 `40001` 产生两次尝试、一次审计。失败仅输出阶段和可选测试行号。提交结果不明时先回读版本和审计，避免重放创建或送审。

## 范围与恢复

候选限于 `code` 格式的免费原创和站内二创。接受编辑器标准 `swanStudio:1` 工程包或单段源码。工程最多 12 个文件、8 层路径、96,000 个源码 UTF-16 单元和 128,000 个封装单元，单段最多 48,000 个单元。候选额外拒绝非标准序列化与目录导入排除项，二创送审必须给出预期原作版号。只复用现站已清洗的封面，新建无封面稿不能直接送审。目录和 ZIP 读取、封面上传、HTML、站外链接、收费权益、审核决策、下架、编译、缓存、异步交付和生成任务不在本演练内。

失败时停止并重新创建临时库，现站始终由 Node 处理。真实切换前仍需统一写入锁和撤权顺序，消除最后一次复查至提交的竞争窗口，并验证旧数据兼容性、邮件政策与审核时的原作复查。若已产生新写入，先冻结写入，在隔离副本核对草稿、历史、封面、原作、批准版、审计与会话撤销，再重建公开缓存。本演练未执行全库增量回放或生产切换，临时内容不可导回站点。
