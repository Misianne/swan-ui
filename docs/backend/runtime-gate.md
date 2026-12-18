[联调站](site.md) · [迁移表](migration-map.md) · [恢复演练](recovery-drill.md) · [静态发布](static-release.md) · [English](runtime-gate.en.md)

# 运行时装配、清理和逐批回退

**现站仍由 Node 处理，业务写入仍由 Node 与 SQLite 独占。** [#349](https://github.com/ithtelab/swan-ui/issues/349) 在临时站验证读取和恢复。联调入口的 119 个路径与方法组合中，只有 `GET /api/roadmap`、`GET /api/gallery` 和 `GET /api/popular` 由 Go 直读，其余 116 个交给同一 Node 进程。探针、页面和离线导入另计。独立 Go 包的测试通过不改变入口归属。

## 从仓库根目录复查

按[联调站说明](site.md)准备 Go、Node.js 24.16 或更新的 24.x、锁定依赖和五语构建，并按 [#343](recovery-drill.md) 安装 PostgreSQL 演练依赖。使用普通账号，最后两条与其他数据库演练共用回环端口 4556，逐条执行。命令不接受个人数据库或服务地址。

```sh
node tools/pilot/migration-map/check.mjs --json
node --test tools/pilot/runtime-gate/check.test.mjs tools/pilot/migration-map/check.test.mjs tools/pilot/postgres/recovery-drill.test.mjs "tools/pilot/static-release/*.test.mjs"
go -C backend/apps/api test -mod=readonly -count=1 ./internal/platform ./internal/sitebridge ./cmd/swan-pilot
node backend/tools/fixture/run.mjs --check-site
node tools/pilot/postgres/recovery-drill.mjs
node tools/pilot/runtime-gate/cleanup.mjs
```

- [联调检查](../../tools/pilot/runtime-gate/site.mjs)由 `--check-site` 调用。每轮对 `/livez`、`/readyz`、`/api/health` 检查 GET 和 HEAD、处理方、200、禁止缓存、无 Cookie，GET 仅含 `ok: true`，HEAD 无正文。前两项是 Go 存活和就绪，联调就绪探测 PostgreSQL 连接，预算 500 ms，排空等待 2 s。独立 `swan-api` 的就绪只覆盖外壳。最后一项由 Node 检查站点文件和双库。空站副本即使双库正常也返回 503。Go 另测超时、重叠探测和排空。
- [静态仓库](../../tools/pilot/static-release/release-store.mjs)在独立回环服务发布微型 A、B、C，再显式退到 B 和 A。每轮核对当前 HTML、缓存策略及所有已发布版本的 CSS、入口和懒加载脚本摘要。核心 API 直连同一联调实例，未使用静态服务的模拟核心响应。另对五种语言的组件页和缺失作品页逐轮检查 GET、HEAD、200 / 404、`lang`、CSP 和 HTML 摘要。这里没有替换真实前端产物或检查浏览器绘制。
- 仅验收客户端分批选择读取地址。A 直读 Node，B 只把进展送给 Go，C 再加入共用目录快照的图库和热门列表。回退先撤后两项，再撤进展。逐次核对 `X-Swan-Handler` 和完整 JSON，直接访问 Node 时该头应缺失。图库固定用热门排序，精选倒计时由原联调单独对照。故障时由原联调验证 503，未自动补读、重放写入或改动服务路由。
- [清理检查](../../tools/pilot/runtime-gate/cleanup.mjs)复用 [#343 的合成双库、验签恢复和冻结](../../tools/pilot/postgres/source.mjs)。每次先核对 62 表，再在新目录安装 SQLite 触发器计数。分别让过期计时器先运行、政策读先运行，以及在有效计时器到期前后并发读。每组再并发读取政策与模拟市场，停服重开同一副本后重复。检查注销请求删除和修订号只变一次，旧页面、互动、作品统计各删一行，订单取消、优惠释放、过期流水各一次。保留新统计、原已付订单及已使用优惠，复核两库完整性和暂存摘要。计数只覆盖已提交的行变化。

2026-12-18 在 Windows x64、Node 24.16.0、Go 1.26.5 上以 `c507152` 加本次检查复跑。119 个方法组合、146 个动作的成功和拒绝、目录故障和恢复均通过。五轮 Go 直读数依次为 0、1、3、1、0。#343 核对 62 表、69 行、42 项关联，孤立项为零，重试未重复导入，注入中断后原事务回滚。三组清理各观察到七项单次变化，重启后均无新增。

再用 `39bf738` 的联调代码复跑，和[可见性检查 #344](https://github.com/ithtelab/swan-ui/issues/344)共用同一临时站，通过 12 种发布状态下的目录、热门、网页、CLI、MCP 和摘要核对。临时副本故意把一次订单状态变化记两次，计数检查拒绝该结果。仅记录脱敏阶段、计数和退出码，勿上传原始响应、临时目录、凭证或日志。

## 任务停止和恢复责任

对照[分配表](../../tools/pilot/migration-map/inventory.mjs)的 `site.tasks` 与 `site.checkTasks`。两列缩写合并为交互站 / 自动演练。`disabled` 表示停用该调度或外联能力，模拟验证码和固定来源样本仍可用。`offline` 表示独立命令。时间为当前默认值，周期、业务期限、锁等待与运行超时分别标明。无总时限的任务须核实实际结束。超时或状态不明时保持对应入口关闭，责任人对账后才允许重试。

| 任务 | 当前执行方 | 交互 / 自动 | 停止点 | 超时或期限 | 责任人 | 恢复条件 |
| --- | --- | --- | --- | --- | --- | --- |
| `development upstream poll` | Node 开发进程 | disabled / disabled | 停轮询并取消请求 | 每 24 h，单次 12 s | 开发值守 | 仅开发环境启动一个轮询器 |
| `pending deletion sweep` | Node 计时器和读取 | node / node | 停计时器，封政策、账号及间接读取 | 冷静期 24 h，清扫无总时限 | 账号维护者 | 核对到期、撤销和未结事项，仅留一处清扫 |
| `verification delivery` | Node 邮件服务 | disabled / disabled | 停验证码、重置和测试投递，查在途结果 | SMTP DNS 8 s、连接及问候各 10 s、套接字 15 s，预解析无独立时限 | 账号维护者 | 废弃旧码，核销投递后最后开放 |
| `due source sync` | Node 内容服务 | disabled / disabled | 停手动和定时同步，等候选事务结束 | 每 1 h 检查，单次抓取 18 s | 内容运营 | 核对授权、进度和去重后恢复一个调度器 |
| `local archive watcher` | Node 本地进程 | disabled / disabled | 停目录轮询，等导入子进程结束 | 每 5 s 检查，子进程 600 s | 资料库维护者 | 核对归档签名和导入记录后再监视 |
| `21st import` | Node 命令及 Python 解压 | offline / offline | 停导入，单独保留 library | 解压 300 s，锁等待 5 s，无总时限 | 资料库维护者 | 核对许可、组件签名和负载摘要 |
| `MotionSites import` | Node 启动 Python | offline / offline | 停导入，单独保留 motion | Python 子进程 600 s | 资料库维护者 | 核对授权及站点和 HTML 对应关系 |
| `tile rendering` | Python 浏览器及 Node 编译 | offline / offline | 停切图，隔离半成品 | 单次捕获 27 s | 资源维护者 | 核对来源版本后补缺图 |
| `media cache warmup` | Node 命令 | offline / offline | 停预热和缺失下载 | 单次下载 45 s，无整批时限 | 资源维护者 | 复核授权，清理旧缓存后按需预热 |
| `compile queue` | Node 调度，联调工作台用子进程 | node / node | 停提交，取消或排空，丢弃迟到结果 | 默认 30 s，联调工作台 15 s，含排队 | 工作台维护者 | 复核身份和草稿版本，再开队列 |
| `site preview queue` | Node 预览队列 | node / node | 拦预览，等排队和运行数归零 | 排队 1.5 s，执行 30 s | 预览维护者 | 等底层编译结束，清版本缓存并复核可见性 |
| `mock job expiry` | Node 模拟生成器 | disabled / node | 停模拟任务和计时器 | 运行 15 s，审阅 300 s | 工作台维护者 | 核对已写草稿和额度，默认关闭 |
| `page retention` | Node 启动和读写 | node / node | 停采集、后台查询和重启 | 保留 90 天，无清理总时限 | 统计维护者 | 对齐日期后先允许启动清理，再开放采集 |
| `creator retention` | Node 启动和读写 | node / node | 停作品事件、洞察和重启 | 保留 90 天，无清理总时限 | 统计维护者 | 核对作品与日期窗口后恢复计数 |
| `order expiry` | Node 演示账务 | node / node | 拦订单与后台业务读写 | 待付 15 min 到期，清理无总时限 | 演示账务维护者 | 逐单核销优惠、流水和状态 |
| `static site build` | Node 构建命令 | offline / offline | 停构建和入口替换，留旧包 | 无整批时限 | 发布值守 | 核对 HTML 及哈希资源后切入口 |
| `machine-readable files` | Node 构建脚本 | offline / offline | 停索引生成与发布 | 无独立时限 | 发布值守 | 同一公开版本重建并复核下架项 |
| `share metadata` | Node 页面请求 | node / node | 停分享渲染及缓存发布 | 无独立时限 | 发布值守 | 核实版本和作者可见性后更新缓存 |
| `paired backup` | Node 备份命令 | offline / offline | 暂停备份和清理，等复制结束 | 锁等待 5 s，无整批时限 | 数据维护者 | 双库停写时单次签名备份，确认唯一写端后恢复调度 |
| `signed restore` | Node 恢复命令 | offline / offline | 禁并发恢复及目标复用 | 部分库锁等待 5 s，无整批时限 | 数据维护者 | 离线验签恢复到新目录，核对后交接 |

若新写入已发生，停止读请求切换不能恢复数据。按[恢复步骤](recovery-drill.md)封闭写入及有副作用的读取，排空任务，保全两侧快照和有序增量，验签恢复到新目录并逐事务重放。缺少增量、对账失败或写入方不明时继续停写。上述演练未验证跨进程互斥、断电、外联投递、真实规模的恢复时间或线上切换。
