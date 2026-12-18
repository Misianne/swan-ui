[天鹅 UI](../README.md)　/　**简体中文** · [English](README.en.md)

# 在本机复查新后端

**Go 负责校验和交付，PostgreSQL 提供已审核的版本，Node.js 单独编译。** 这三个步骤可以在一台开发机上跑完。这个目录只依赖公开仓库内的代码和公开发行的依赖包，无需账号、云服务或现站备份。

[全站迁移清单](../docs/backend/migration-map.md)　·　[选一个审查任务](../docs/backend/review.md)　·　[接口清单](../packages/contracts/http/README.md)　·　[编译协议](../packages/contracts/compiler/README.md)

## 第一次运行

在仓库根目录使用 **Go 1.26.x、Node.js 24.16 或更新的 24.x 版本**。Go 竞态检测需要可用的 C 工具链。临时数据库支持 Windows x64 和 Linux x64、arm64，用普通用户启动。Windows 建议使用纯英文临时目录，并在 PowerShell 中把 `npm` 换成 `npm.cmd`。首次安装需联网，保留当前平台的可选二进制包。

```sh
npm --prefix backend/services/compiler ci --ignore-scripts --no-audit --no-fund
npm --prefix backend/tools/fixture ci --ignore-scripts --no-audit --no-fund
go -C backend/apps/api mod download
go -C backend/apps/api mod tidy -diff
node backend/tools/check.mjs
```

`mod tidy -diff` 补取测试依赖并核对模块文件，不写入源码。最后一步关闭 Go 模块下载，验证全站迁移清单、后端入库限制、协议、编译器、Go 格式、模块、静态分析、竞态和构建。然后在两个独立临时库里验证撤权和分页。检查失败时先修复首个失败项，不要把真实连接地址、请求正文或错误栈贴到 Issue。

## 用浏览器打开整站

按[联调站指南](../docs/backend/site.md)准备并构建前端，再执行 `node backend/tools/fixture/run.mjs --site`。浏览器、工作台、运营后台与工具共用一个随机本机入口。Go 直接处理 `GET /api/gallery`、`GET /api/popular` 和 `GET /api/roadmap`。其余 116 个路径与方法组合仍由 Node 处理，包括所有业务写入。运行 `node backend/tools/fixture/run.mjs --check-site` 可对照路由、拒绝路径和四类静态入口。请从整仓运行，Go 通过本地模块复用[目录算法](../tools/pilot/gallery)。

## 亲手试一次

联调站的目录和热门列表共用一份 PostgreSQL 公开快照。Node 判定上榜资格、统计收藏票数并排序，Go 按 `rank` 的原顺序返回 ID 数组。下方独立试点使用另一份固定的可编译样本。两类数据与正式账号、投稿和订单均隔离。查看[目录发布、撤销与恢复](../docs/backend/site.md#postgresql-目录演练)。

```sh
node backend/tools/fixture/run.mjs --serve
```

另开终端，执行启动器打印的两条 curl 命令。端口每次不同。第一条只会看到一条名为 Alpha 的记录，第二条会返回版本号和 JavaScript 文本。只查看文本，切勿把产物粘进浏览器控制台。按回车退出，最长运行 10 分钟。正常退出会回退迁移、停止临时库并删除本次临时文件。

| 合成入口 | 可以核实什么 |
| --- | --- |
| `GET /api/roadmap` | 进展只投影名称和状态，使用固定合成快照 |
| `GET /pilot/catalog` | 只读视图按 ID 分页，默认 24 条，最多 100 条。响应只含标识、标题和修订号 |
| `POST /pilot/preview/alpha` | 空请求体并携带演练标记。先核实权限和版本，再编译，交付前重新查询。已失效返回 404，队满 429，依赖不可用 503 |

这组接口只给合成客户端使用。正式站点仍由 [Node 服务](../prototype/server.mjs)处理，SQLite 保持唯一业务写入方。主程序 `go -C backend/apps/api run ./cmd/swan-api` 默认只在 `127.0.0.1:4288` 提供 `/livez` 和 `/readyz`。两者支持 GET 和 HEAD，与站点的 `/api/health` 分开。可通过 `SWAN_API_LISTEN` 选择数字回环地址和端口，以 `SWAN_API_PROBE_TIMEOUT` 和 `SWAN_API_DRAIN_TIMEOUT` 调整探针和关闭等待，默认分别为 500ms 和 8s。

## 看失败路径和性能

| 命令 | 判断依据 |
| --- | --- |
| [目录与 AI](../docs/backend/visibility.md) · `node backend/tools/fixture/run.mjs --check-site` | 跨入口下架、重新发布及文件版本变更，旧版本不能继续写入目标目录 |
| [收藏与项目板](../docs/backend/desk-handoff.md) · `node tools/pilot/postgres/desk-check.mjs` | 账号切换、修订、分享撤销及旧端回读 |
| [作者与消息](../docs/backend/social-handoff.md) · `node tools/pilot/postgres/social-check.mjs` | 比较作者资料、关注与消息可见性 |
| [创作与审核](../docs/backend/studio-handoff.md) · `node tools/pilot/postgres/studio-check.mjs` | 多文件工程、历史回退、二创、送审和撤回 |
| [生成作业](../docs/backend/generation-handoff.md) · `node tools/pilot/postgres/generation-check.mjs` | 模拟任务的授权、取消、超时和重试，不连接真实生成服务 |
| [预览隔离](../docs/backend/preview-gate.md) · `node tools/pilot/preview-gate/run.mjs` | 本地双源浏览器、队列与编译进程，受管预览域需另行验收 |
| [运营写入](../docs/backend/ops-gate.md) · `node tools/pilot/ops-gate/postgres.mjs` | 角色权限、并发领取、撤权、审计与失败回滚 |
| [运行与回退](../docs/backend/runtime-gate.md) · `node tools/pilot/runtime-gate/cleanup.mjs` | 临时数据清理与重启幂等，整站流量回退另见下方整站演练 |
| [变更和找回](../docs/backend/member-handoff.md) · `node tools/pilot/postgres/member-check.mjs` | 模拟投递、改密、找回、注销冷静期与撤销 |
| [恢复演练](../docs/backend/recovery-drill.md) · `node tools/pilot/postgres/recovery-drill.mjs` | 迁移批次、关联、任务停启与读请求写入的回退 |
| [普通会员会话](../docs/backend/session-handoff.md) · `node tools/pilot/postgres/session-check.mjs` | 在临时库验证新用户注册、迁入账号登录、并发邀请码、撤销和失败回滚。保持现站写入方 |
| `node backend/tools/fixture/run.mjs` | 三条合成数据，仅一条可见。编译已完成且即将交付时撤回授权，旧结果应为 404，再次请求不触发编译 |
| `node backend/tools/fixture/run.mjs --check-service` | 独立进程查询 10,003 条合成记录，8 个客户端逐页验证 160 份响应的成员、顺序与字段。下架后列表和详情同步变化 |
| `node tools/pilot/migration-map/check.mjs --path /api/account` | 从路径查到方法、动作、调用点、当前责任方和回退条件，核实查询有无副作用 |

只比较同一机器、同一数据和相同并发下的结果。保留各轮的 P50、P95、错误数、系统版本与未测项，别把回环耗时当作公网承诺。

## 代码与边界

- [数据库](apps/api/migrations/000001_catalog.sql)在单独的临时实例内运行。迁移者与只读角色分开。应用只能读获准发布且版本相符的视图。按 [SQL 审查规范](../docs/backend/sql-review.md)提交编号结构变更和参数化命名查询。现用 pgx 执行嵌入的 SQL，演练脚本运行迁移上下段。数据库权限模型可参阅 [PostgreSQL 文档](https://www.postgresql.org/docs/17/ddl-priv.html)。
- [编译服务](services/compiler/README.md)使用标准管道，不监听 HTTP。Go 调用方每次编译一个 Main.tsx，允许两项排队，队列和执行共享 5 秒预算。子进程不继承业务凭据。产物仍需[独立预览环境](../docs/backend/preview-isolation.md)，编译过程不执行作品。授权以交付前最后一次核实为准，已发送的内容无法追回。
- [必过检查](../.github/workflows/contributions.yml)在只读任务中执行，使用合成数据。默认发布包不会收录本目录。真实数据迁移、进程配额、网络出口、独立预览域与切换演练见[验收矩阵](../docs/backend/trust-boundaries.md)。退出合成进程即可恢复原工作方式，无需重启站点。
- 本目录适用[整站许可](../LICENSE)，允许阅读、本地开发、测试、Fork 与提交 PR。独立部署、另行分发或整站商用须另获授权。第三方依赖保留各自许可。
