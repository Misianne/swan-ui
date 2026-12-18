[天鹅 UI](../../README.md) / [信任边界](trust-boundaries.md) / [复查指南](review.md) / **简体中文** · [English](migration-map.en.md)

# 全站后端迁移清单

本表衔接[迁移任务 #167](https://github.com/ithtelab/swan-ui/issues/167)和[源码公开与审查 #190](https://github.com/ithtelab/swan-ui/issues/190)。**当前所有对外请求仍由 [Node](../../prototype/server.mjs) 处理，业务写入仍由原服务独占。** 下面按现有行为划分任务。目标、切换条件和回退步骤均待演练，没有切换流量或写入方。

在[整站合成演练](site.md)中，Go 直接处理 `GET /api/gallery`、`GET /api/popular` 和 `GET /api/roadmap`。目录和热门列表共用一份 PostgreSQL 公开快照。Node 仍负责上榜资格、票数和排序，并承接其余 116 个路径与方法组合。可在 `--path` 的 `site` 字段核对演练中的实际处理者。`--json` 的 `site.tasks` 列出原站负责、演练禁用和单独离线执行的任务。停止联调站即可退出演练，生产归属保持不变。

## 先核对范围

[HTTP 索引](../../packages/contracts/http/index.v1.json) 有 79 个 API 模板，其中 22 个属于后台。另有 `/mcp` 和两类预览素材。共 82 条路径、119 个路径与方法组合、148 个按路径计数的 `body.action`。[分配表](../../tools/pilot/migration-map/inventory.mjs) 逐条列出所属域、方法、action、代表调用点，以及另计的 4 组页面入口和 20 项后台、构建与恢复任务。查询参数、[非 action 分支](../pilot/53.md)和 MCP 方法单独验收。例如 `/api/state` 按请求字段处理，`/api/rights` 还按 `kind` 提交，`/api/admin/quality` 的 batch 还要核对 `op`。

在仓库根目录用 Node.js 24.16 或更新的 24.x 运行。前四条只用 Node 内置模块，读取公开代码、清单与本文，不启动服务、不打开数据库、不写文件。`--path` 按索引中的完整路径模板查询处理模块、调用点、同域任务和验收要求，`--json` 导出整个清单。最后一条按[契约说明](../../packages/contracts/http/README.md)安装锁定依赖后运行，核对 Node 分发和索引。

```sh
node tools/pilot/migration-map/check.mjs
node --test tools/pilot/migration-map/check.test.mjs
node tools/pilot/migration-map/check.mjs --path /api/popular
node tools/pilot/migration-map/check.mjs --json
node tools/pilot/roadmap/contract.mjs --check
```

[校验器](../../tools/pilot/migration-map/check.mjs)对照两份独立清单。漏项、重复、方法或 action 移到别的路径时返回非零。改接口须同步审阅分发、[母表](../pilot/53.md)、索引、分配表和两种语言的域表。调用点、页面和 Go 注册检查只识别现有写法。页面检查覆盖固定路径、语言列表和方法，动态条目按模板登记。改路由框架、动态拼接、构建配置或任务调度时需复核提取逻辑。[变异测试](../../tools/pilot/migration-map/check.test.mjs)用内存副本验证失败路径。检查通过只说明清单一致，不能证明响应等价。

## 入口和依赖

- **公开服务与试点**　[Go 服务](../../backend/apps/api/cmd/swan-api/main.go)仅有 [GET、HEAD 内部探针](../../backend/apps/api/internal/platform/server.go) `/livez` 和 `/readyz`，就绪只覆盖当前服务外壳。对外的 `/api/health` 仍由 Node 检查站点文件和核心库。[独立试点](../../backend/apps/api/cmd/swan-pilot/main.go)额外挂载[合成路由](../../backend/apps/api/internal/pilot/pilot.go)。GET `/api/roadmap` 使用固定样例，原站读取 [roadmap.json](../../prototype/roadmap.json)。GET `/pilot/catalog` 和 POST `/pilot/preview/:id` 只用于[隔离演练](../../backend/tools/fixture/service.mjs)。它们不能替代图库和工作台预览。原站进展与后台健康报告目前以测试为调用证据。
- **Web 与后台**　从[会话](../../liquid-glass/src/site/account.tsx)、[工作台](../../liquid-glass/src/site/space/model.ts)、[后台请求](../../liquid-glass/src/site/ops/api.ts)和[动态后台路径](../../liquid-glass/src/site/ops/management.tsx)追到 [Node 分发](../../prototype/src/platform.mjs)。先验证 Host、Origin、Cookie、账号头、对象归属与撤权，再检查按方法和 action 的角色例外。`/api/admin/health` 的 PATCH 仍只出报告，探测可写临时文件。
- **AI 客户端**　[网页](../../liquid-glass/src/site/ai-handoff/index.tsx)单独读取 access。[CLI](../../integrations/swan-ai-cli/src/core.mjs) 和 [VS Code](../../integrations/swan-ai-vscode/lib/api.cjs) 都读 overview、search、item。CLI 另取 file 附件，扩展按 item 偏移量拼接。[MCP](../../prototype/src/ai-mcp.mjs) 通过 POST 处理 initialize、server/discover、ping、tools/list 和 tools/call。swan_overview、swan_search、swan_get 共用 [HTTP 目录](../../prototype/src/ai-api.mjs)的过滤规则。单独验证通知 202、HTTP 200 中的工具错误、撤权后的文件与分段读取。
- **静态与 SEO**　[构建清单](../../liquid-glass/vite.config.ts)覆盖中文无前缀及 en、ja、ko、tr。检查文档、案例、社区、404、`/admin`、`/dashboard`、带查询串的 302 和公开站拒绝 `/legacy.html`。[机器可读文件](../../liquid-glass/scripts/ai-files.ts)包括 robots、llms、Markdown、注册表。Node 按可见性改写 sitemap 和[作品、作者、专题分享头](../../prototype/src/community-share.mjs)。保留公开资源白名单、哈希缓存、影片 Range、HEAD、隐藏条目 404 和 noindex。不能整站直接改成静态透传。
- **数据和后台任务**　[账号与运营库](../../prototype/src/paired-backup.mjs)是相互关联的 SQLite 数据，导入库 library、motion 单列。构建文件、预览缓存、内存中的待办任务和凭证分别处理。迁移顺序建议先验证恢复，再比较无副作用的读取，然后按共享事务确定唯一写入方，最后切换任务调度与入口。清理、发信、外联、缓存填充和订单过期都要检查触发时点。禁止并行回放真实请求。

## 各域切换条件

域名与分配表一致。Node 表示原服务及其配套离线工具。R 表示读取，RW 表示含写入，加号提醒读取、计算或后台作业也可能产生副作用。目标中的 Go 指候选核心服务，业务主库目标是 PostgreSQL。每一行还须通过下文的通用验收。最后一列是现有测试或合成演练入口。

| 域 | 当前服务与读写 | 数据来源及副作用 | 目标和切换前要验证的行为 | 回退时的专项处理 | 复查 |
| --- | --- | --- | --- | --- | --- |
| `status` | Node · R+ | 进展文件、构建文件、核心库。开发环境定时查询上游并缓存状态 | Go 保持进展顺序、错误正文和站点就绪语义。访客不可触发上游查询 | 恢复 Node 探测和原进展文件，停候选轮询 | [HTTP](../../tools/pilot/roadmap/contract-http.test.mjs) |
| `pages` | Node · R+ | 构建产物、公开版本、来源设置。构建写文件，请求改写链接和分享头 | 静态发布与 Go 分工。验证五种语言、路由、旧标签页及下架传播 | 切回上一入口并保留两批哈希资源，恢复 Node 动态渲染 | [发布](../../tools/pilot/static-release/static-release.test.mjs) |
| `catalog` | Node · R+ | 内置目录、公开版、收藏、library、motion。离线导入和切图会写库或缓存 | Go 逐来源比对可见性、排序、ETag、分页、缩略图与原文，导入须可重放 | 停新导入，恢复原索引、版本与来源开关 | [图库](../../prototype/tests/gallery.test.mjs) |
| `preview` | Node · R+ | 授权文件、预览素材、编译队列与缓存。缺失素材可能外取并落盘 | Go 授权和交付，Node 编译，隔离源执行。验证超时、限流、范围请求和交付前撤权 | 停接新任务，丢弃迟到产物，清理候选缓存，切回原编译路径 | [编译](../../prototype/tests/compile-studio.test.mjs) |
| `ai` | Node · R | 公开目录、授权来源、作品许可和组件文件。返回附件或工具结果 | Go 对照 Web、CLI、扩展、MCP 的可见集合、文件字节、分页和拒绝结果 | 整组切回 Node，失效目录与附件缓存 | [MCP](../../prototype/tests/ai-mcp.test.mjs) |
| `session` | Node · RW | 账号、会话、邀请、角色。注册占用名额，登录发 Cookie，改权撤销会话并审计 | Go 原子处理邀请、会话与角色。验证竞争注册、越权、停用和登出 | 核对名额和权限，撤销不确定会话并重新登录 | [角色](../../prototype/tests/security-role-matrix.test.mjs) |
| `account` | Node · RW+ | 账号、政策、邮件、恢复码和注销队列。读取政策或账号可触发到期清扫 | Go 统一账号事务、投递和清扫。验证一次性凭证、导出范围、撤销注销和未结事项 | 暂停清扫和投递，对账已发消息与待注销记录，废止旧凭证 | [生命周期](../../prototype/tests/p0-account-lifecycle.test.mjs) |
| `desk` | Node · RW+ | 账号 state、收藏夹、历史和偏好。更新影响榜单，完整工作台读取间接访问政策 | Go 合并新旧客户端字段。验证账号切换、匿名摘要和收藏同步 | 恢复账号状态版本，重建榜单缓存 | [状态](../../prototype/tests/server.test.mjs) |
| `boards` | Node · RW | 运营库项目板、分区、条目、分享凭证和审计。导出需筛选字段 | Go 验证所有权、修订冲突、令牌撤销与公开导出 | 核对分区和封面关联，保留已撤销分享状态 | [项目板](../../prototype/tests/project-boards.test.mjs) |
| `social` | Node · RW | 主页、图片、关注、评论、合集、挑战、认证和收件箱。写入产生通知和限流记录 | Go 验证匿名视图、回避自审、图片权限与通知去重 | 恢复可见状态和已读位置，去重待投通知 | [社区](../../prototype/tests/community-growth.test.mjs) |
| `studio` | Node · RW+ | 作品、历史、稿件、已审版、封面、举报。公开详情也可触发编译 | Go 区分草稿和发布版，验证保存冲突、审核、撤稿、权益与预览复查 | 恢复最后获批版及草稿版本，清理公开缓存 | [投稿](../../prototype/tests/studio.test.mjs) |
| `generation` | Node · RW+ | 合成任务、内存事件、用量表、草稿。确认才应用变更 | 保留默认关闭。仅在模拟模式验证 Go 配额、取消、过期和版本冲突 | 关模拟开关，取消任务，核对已确认稿件与配额 | [模拟](../../prototype/tests/generation-http.test.mjs) |
| `metrics` | Node · RW+ | 访问、转化、作品日汇总和账号统计。读取可触发保留期清理 | Go 验证 DNT、GPC、站点开关、时间窗口、匿名化和单次计数 | 停新采集，按日期和事件核对总数，避免重复计入 | [统计](../../prototype/tests/traffic.test.mjs) |
| `operations` | Node · RW+ | 设置、审计、待办、质量与上线确认。健康探测写临时文件，就绪检查读取政策 | Go 验证权限例外、签名版本、过期提交、批处理和探测失败 | 恢复设置版本与待办位置，保存追加审计 | [运营](../../prototype/tests/operations-integration.test.mjs) |
| `publishing` | Node · RW+ | 来源、候选、发布开关、专题、推荐、举报。定时同步会外联并更新候选 | Go 统一审核和同步。验证去重、回避、撤回以及网页与 AI 同时下架 | 停新同步，核对候选进度和公开版本，更新各端缓存 | [发布](../../prototype/tests/platform.test.mjs) |
| `support` | Node · RW | 反馈、权利请求、处理记录和通知。采纳可新增候选，下架改变可见性 | Go 验证归属、抢单、回避、隐私与状态迁移 | 对齐处理人、事件顺序和下架结果，避免重复通知 | [申诉](../../prototype/tests/platform.test.mjs) |
| `commerce` | Node · RW+ | 演示订单、优惠、权益和模拟账本。读取也会处理过期订单 | 保留演示边界。Go 候选逐单验证退款、分账、幂等和权益撤销，不接真实支付 | 冻结模拟结算，逐笔核对余额及权益后恢复 | [演示](../../prototype/tests/demo-commerce.test.mjs) |
| `recovery` | Node · RW+ | 成对库、可选导入库、签名清单与离线副本。恢复写全新目录 | PostgreSQL 逐表核对摘要、关联、增量顺序、触发器效果及恢复耗时 | 停写保全两侧，验签恢复原库并复核增量 | [回放](../../tools/pilot/postgres/replay.test.mjs) |

<a id="evidence"></a>
## 复跑伙伴提交的检查

按[整站指南](site.md)安装依赖。从仓库根目录用普通账号依次执行。三项独立数据库演练共用回环端口 4556，开始前请确认端口空闲。Go 竞态检测需要 C 编译器。

```sh
npm --prefix tools/pilot/postgres ci --ignore-scripts --no-audit --no-fund
node --test tools/pilot/access/*.test.mjs
go -C tools/pilot/gallery test -race -count=1 ./...
node tools/pilot/postgres/board-check.mjs
node tools/pilot/postgres/drill.mjs
node --test tools/pilot/postgres/role-replay.test.mjs
node tools/pilot/postgres/role-check.mjs
```

[角色写入与回退](role-handoff.md)在冻结的合成副本验证两人四次变更、并发冲突、会话失效、中断及重放后重新登录。现站的写入归属未变。

[角色表](../../tools/pilot/access/role-table.test.mjs)与[身份样本](../../tools/pilot/access/identity-cases.test.mjs)检查动作权限，比较两套 Node 读法生成的 16 条合成响应。[项目板导入](../../tools/pilot/postgres/board-check.mjs)验证六种错误关联全部回滚。[恢复演练](../../tools/pilot/postgres/drill.mjs)核对签名恢复、增量回放与重新登录。写入切换需另行确认。

### 单独复查身份读取

按[联调指南](site.md)装好依赖后，执行 `node --test tools/pilot/access/identity-go.test.mjs`。[Go 命令](../../backend/apps/api/cmd/swan-identity/main.go)独立构造内存数据，通过 HTTP 记录器调用[读取实现](../../backend/apps/api/internal/identityread/reader.go)，不开端口，不读样本文件。[对照测试](../../tools/pilot/access/identity-go.test.mjs)随后用临时库运行两套 Node 读法，按原顺序逐一核对 16 条观察结果。状态改变、字段缺失或增加、列表换序和头像版本过期都应报错。失败信息仅指出类别和样本位置。

4 次本人资料与 12 次作者主页读取覆盖访客、会员、站长、停用、隐藏和重新公开。Go 单测另验关注关系、读取途中切换账号或版本。样本假定可信来源已核实有效角色，范围限于初始工作台和空作品集。真实会话、权限计算、非空作品集和 PostgreSQL 账号数据仍需分别验收。联调站这两个入口继续由 Node 处理。

## 全站验收记录

[CI 配置](../../.github/workflows/contributions.yml)与[运行记录](https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml)是复查入口。按[复查指南](review.md)准备依赖后，在根目录执行 `node backend/tools/check.mjs`。[后端检查](../../backend/tools/check.mjs)会运行清单测试、Go 与编译器检查，并启动临时的合成演练。另有[数据库演练](../pilot/56.md)、[权限对照](../pilot/58.md)、[预览隔离](preview-isolation.md)和[静态发布](static-release.md)，各有独立范围。后续演练按域追加下表，同步更新英文版，附固定提交、脱敏报告和具体 CI 运行链接。

| 版本与范围 | 合成输入、命令和运行链接 | 对照结果及缺口 | 回退结果和裁决 |
| --- | --- | --- | --- |
| [#197 联调](https://github.com/ithtelab/swan-ui/commit/a1b72796625dbb17d21687fd1aa57fa7fce25f90) | [合成演练步骤](site.md) · [CI 记录](https://github.com/ithtelab/swan-ui/actions/runs/49979668970) | 2 个 Go 直读，117 个 Node 承接，119 项核路由和拒绝路径。4 类页面另测。20 项任务核归属 | 停止临时入口，原站保持 Node。全量写入、生产依赖和任务交接另验 |
| [目录 #220 · 0c9290a](https://github.com/ithtelab/swan-ui/commit/0c9290aa84c93f39e540cf5a841ff39b47387499) | `--check-site` · [CI](https://github.com/ithtelab/swan-ui/actions/runs/49981570804) | 临时公开摘要视图验证下架和恢复。撤销授权、缺少发布记录及版本错误均返回 503。 | 恢复临时视图或停用入口。未改账号和业务写入。 |
| [工作台 #225 · ced8d90](https://github.com/ithtelab/swan-ui/commit/ced8d9082e14e1739609bc5c9a4a785564596c97) | `--check-site` · [CI](https://github.com/ithtelab/swan-ui/actions/runs/49986033071) | 独立编译、缓存范围、诊断、编辑与退出。交互和迟到响应需单跑 [Chromium 检查](site.md)。 | 停止联调回收子进程。生产隔离与切流需另验。 |
| [身份样本 #229 · 7f91538](https://github.com/ithtelab/swan-ui/commit/7f915380acf4cf5690aaa085cf57b74fcf8981b4) | `identity-go.test.mjs` · [CI](https://github.com/ithtelab/swan-ui/actions/runs/49988522354) | Go 独立生成 16 条身份读取结果，与 Node 对照。 | 只使用合成快照。会话仍由原站管理。 |
| [业务动作 #234 · 7739459](https://github.com/ithtelab/swan-ui/commit/7739459cc1504fc39a54568bce7dd87cd19fd504) | `--check-site` · [CI](https://github.com/ithtelab/swan-ui/actions/runs/49991439892) | 23 条路径中的 146 个动作逐一核对成功与拒绝。 | 停止联调入口。权限组合与业务写入切换仍需单独复查。 |

每次记录允许、拒绝、故障与恢复四类样本的状态码、头、正文、权限、持久化差异、任务次数和耗时。只用合成数据，禁止附请求、凭证、源码或真实运营数据。读侧异常立即撤回候选读取。若已产生新写入，先停写并排空任务，保全增量，验签恢复到新目录，按序重放并核对关联、权益、通知、旧会话失效与重新登录。核对不通过则保持停写。恢复后每组数据仍只有一个写入方。
