[天鹅 UI](../../README.md) / [后端](../../backend/README.md) / **简体中文** · [English](site.en.md)

# 在浏览器复查 Go 联调站

在仓库根目录操作。运行一次会创建一个新站点，使用本机随机端口、临时账号、临时 SQLite 和 PostgreSQL。无需配置域名、数据库、账号或 API Key。不要填写真实资料。请用新的浏览器访客窗口，关闭窗口即可清除这次浏览器状态。

## 启动

先完成[后端首次运行](../../backend/README.md#第一次运行)。另需 pnpm 10.8.1。Windows PowerShell 使用 `npm.cmd` 和 `pnpm.cmd`。复用已装好的锁定依赖时可以跳过安装。前端源码变更后请重新构建。

```sh
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
npm --prefix prototype ci --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass build
node backend/tools/fixture/run.mjs --check-site
node backend/tools/fixture/run.mjs --site
```

第四条完成检查后退出。最后一条会打印 `SWAN_SITE_URL`，复制等号后的本机地址，在同一窗口打开。出现任何错误先核对版本、构建结果和 [GitHub 检查记录](https://github.com/ithtelab/swan-ui/actions/workflows/contributions.yml)。启动器不接受外部服务地址，`NODE_ENV=production` 下拒绝这两种模式。

1. 打开开发者工具的网络面板。在组件库翻页，查看 `GET /api/gallery`。再搜索 `button` 并切换到「热门」，查看 `GET /api/popular`。两次响应的 `X-Swan-Handler` 都应为 `go`。热门列表只返回 ID 字符串数组，空榜为 `[]`。Go 还直接处理 `GET /api/roadmap`，进展文件在启动时加载。
2. 在 `/dashboard` 选择「体验创作者工作台」，收藏组件后刷新，再取消收藏。写请求只到演示 Node 一次，处理标记为 `node`。退出后旧会话失效。
3. 在独立访客上下文访问 `/admin`，选择「以演示站长身份体验」。在资源管理下架「开关」。刷新访客目录，核对 AI 检索，直接打开 `/components/switch` 应显示当前语言的 404。重新上架后，刷新同一链接应恢复。
4. 在另一个终端执行启动器打印的两条命令。`/pilot/catalog` 只显示临时 PostgreSQL 内的审核样本。`/pilot/preview/alpha` 用独立 Node 子进程编译，交付前由 Go 复核版本。仅查看输出，不执行产物。
5. 按回车停止，正常退出会清理临时数据。单次演练最长十分钟。重新启动将生成新地址和账号，常规开发命令不变。没有改动任何已运行站点的路由。

## 知道自己测到了什么

| 测试 | 实际验证 | 仍需单独证明 |
| --- | --- | --- |
| [接口](../../tools/pilot/site/routes.mjs) | 82 个模板，119 个路径与方法组合。81 个 GET/HEAD、36 个无身份空请求的拒绝、MCP 只读调用和合成会话注销。另核对 82 个 OPTIONS、CLI 搜索与文件读取 | 动作另计。回放生产流量和业务写入切换均未纳入 |
| [业务动作](../../tools/pilot/site/actions.mjs) | 23 条路径的 148 个动作逐项核对成功和拒绝。结果按路径和动作去重，缺失即失败 | 角色和状态的全部组合、每个失败分支、跨库故障、真实外部交付 |
| [页面](../../tools/pilot/site/pages.mjs) | 4 类入口，14 个样本逐一对照 GET 和 HEAD，覆盖预渲染、机器文档、分享元数据和文件跳转 | 所有内容、所有实际浏览器和真实 CDN |
| [分发](../../backend/apps/api/internal/sitebridge/bridge_test.go) | 限定请求头、演示身份、字节范围、重定向、并发和连接失败不重放写入 | 生产流量、TLS、真实身份和外部代理 |
| [目录](../../backend/apps/api/internal/sitegallery/handler_test.go) | 已审核公开字段、排序、并发版本冲突、压缩、交付前撤权 | 生产目录导入、规模与服务目标 |
| [热门列表](../../backend/tools/fixture/site.mjs) | 逐项比对 Go 和 Node 返回的 ID 及顺序。查询参数不改变列表，响应不设置 Cookie 或启用 gzip。POST 仍由 Node 返回 405 | 上榜规则和计票仍由 Node 执行 |
| [后台任务](../../tools/pilot/migration-map/inventory.mjs) | 交互站有 7 项归 Node、5 项关闭、8 项离线。自动演练单独启用本地模拟生成任务过期计时器。检查遗漏和重复 | 未重放外部发送、导入、恢复和全部定时任务 |

运行 `node tools/pilot/migration-map/check.mjs --path /api/popular`，核对默认站点的处理模块和联调站的 `site` 字段。联调站的 GET 应由 `go` 处理。`--json` 中的 `site.tasks` 是任务归属清单。切换条件见[迁移表](migration-map.md)。

## 动作验收

`--site` 只供交互体验。`--check-site` 独立创建一次性演练站并自行退出，不接受地址或个人资料。清单的 `site.tasks` 对应前者，`site.checkTasks` 对应后者。

1. [请求清单](../../tools/pilot/site/actions.mjs)依据路径、写入方法及动作名计数。142 个会员与后台动作在没有会话时返回 401，5 个找回或恢复动作在缺少必需参数时返回 400，临时改密缺少有效授权时返回 410。拒绝检查发生在业务执行之前，单独的成功测试会补齐所需身份和参数。
2. [投稿](../../tools/pilot/site/publication-actions.mjs)检查从草稿到公开与撤下的过程，对照 Go 目录、作者页和访客详情。[项目板](../../tools/pilot/site/board-actions.mjs)核对越权、过期修改和分享撤销。[工单](../../tools/pilot/site/feedback-actions.mjs)检查跨账号隔离和通知。[账号](../../tools/pilot/site/account-actions.mjs)核对复原、密码变更和旧会话失效。
3. [交易演练](../../tools/pilot/site/commerce-actions.mjs)只用新建的模拟订单、优惠、退款和结算记录。[生成](../../tools/pilot/site/generation-actions.mjs)用固定本地转换。[站点操作](../../tools/pilot/site/operations-actions.mjs)使用模拟邮件、停用的 SMTP 和固定的目录样本。不向外部发信、抓取目录、调用模型或付费。两种联调站都不向外同步目录。
4. 每个动作至少一次成功和一次拒绝。成功检查只说明该组样本通过。全站写入仍由 Node 与 SQLite 独占，没有向两套写入服务重发请求。退出后丢弃临时账号和作品，不接触本机其他站点。

## 浏览器复查

**临时密码与找回**。在隔离演示站打开 `/admin#users`，选一位普通合成成员，进入「安全 → 直接重置密码」。确认后用另一个访客窗口打开首页，输入该成员的用户名和本次显示的临时密码。必须先保存新密码，然后重新登录。这个流程会撤销之前的登录、验证码和恢复凭据。请勿记录任何密码。仅本机独立演示使用约定值，非演示环境要求复核站长密码并每次随机签发。有效期 15 分钟，最多尝试 5 次，兑换后改密时间最多 5 分钟且不超过原截止时间。重启后未用凭据失效。详见[维护步骤](../../deploy/会员与账户.md)。

另需 Python 和 Playwright 的 Chromium。依赖装好后可离线运行，脚本会单独启动临时站点并在结束后关闭。它不连接手动打开的地址。

```sh
python -B -X utf8 -u tools/pilot/site/verify-browser.py
python -B -X utf8 -u tools/pilot/site/verify-studio.py
python -B -X utf8 -u tools/pilot/site/verify-commerce.py
python -B -X utf8 -u tools/pilot/site/verify-wallet.py
python -B -X utf8 -u tools/pilot/site/verify-catalog-start.py
python -B -X utf8 -u tools/pilot/site/verify-hover.py --browser chromium
python -B -X utf8 -u tools/pilot/site/verify-session.py --browser chromium
python -B -X utf8 -u tools/pilot/site/verify-recovery.py
python -B -X utf8 -u tools/pilot/site/verify-temporary.py
```

**组件库首屏**　`verify-catalog-start.py` 会在 390px 暗色和 1440px 亮色窗口暂缓首轮空闲回调。在此期间拖动排序、移出按钮再松手、打开菜单，随后恢复绘制，检查文字持续可读、Esc 返回焦点和搜索。脚本还会分两次模拟目录响应头和正文停滞，分别等待 20 秒。两次都应出现重试按钮，第三次恢复正常列表。

**玻璃卡片**　`verify-hover.py` 检查首次悬停、快速划过、弹层边界、键盘焦点、搜索内容和减少动态效果。详情页的手机预览仍需手动操作。站内只对明确列出的内置示例自动演示，用户作品和外部收录继续走各自的隔离预览。

**浏览器兼容性**　用 Playwright 安装所需浏览器后，可将最后两行的 `chromium` 换为 `firefox` 或 `webkit`。每次会启动一次性演练站，用不同窗口检查注册、登录、收藏、工作台、后台配置、横屏菜单和退出。不会访问已有站点或保存请求内容。WebKit 测试仅代表该浏览器引擎。

页面继续使用 `Referrer-Policy: no-referrer`。对本站的写请求限定同源、禁止重定向，显式设置来源为本站根路径。这样浏览器能发送正确的 Origin，Referer 至多包含本站根地址，不能携带具体页面、查询词或片段。页面和预览的隐私设置、匿名统计的无凭据模式和服务端来源核对保持不变。可查 [Fetch 关于写请求来源的处理](https://fetch.spec.whatwg.org/#append-a-request-origin-header)。

钱包演练会在同一页模拟首次开通和续费，先后送回两份购买前的旧账单。核对实付合计、订单行和有效期，再切换合成账号。旧页带原账号标识的读取应返回 409，新账号只显示自己的账单。未带账号标识的旧版读取仍按当前登录态返回。

交易演练单独创建买家、作者和运营人员三个浏览器会话。连续点击两次确认只应产生一笔模拟支付。随后模拟一次刷新失败和一次过期订单回包，检查收据、焦点与已支付状态，再对照三端的退款、冻结、结算金额和本地日期。脚本不接入收款渠道。

中文使用浅色桌面窗口，英、韩、日、土四语使用深色移动窗口。包括登录退出、两页目录、收藏、AI 请求中断后重试、下架和恢复。选项 `--screenshots` 在脚本旁另存六张**未登录**的画面。不要将临时目录或含账号的截图提交到仓库。

## 同机目录性能对照

完成上方依赖和前端构建后，在仓库根目录运行。

```sh
node --test backend/tools/fixture/benchmark.test.mjs
node backend/tools/fixture/run.mjs --benchmark-site
```

第二条命令自行创建一份临时合成目录，在同次运行的原演示 Node 和 Go 联调路径间对照。只发送无账号的 `GET /api/gallery`，不接受地址、筛选文本或配置参数，不输出服务端口、控制信息或条目正文。生产环境拒绝运行。结束后回退迁移并清理临时库。它复用演示初始化，启动耗时不计入测量。

先深比较 `all`、`glass`、`community`、`creator`、`21st` 的 `latest`、`popular` 首页和末页，核对总数、顺序、分页及完整公开字段。两种排序的 `refreshIn` 必须为 `null`。Go 返回 `X-Swan-Handler: go`，Node 直连不带该头，双方均不得返回 `Set-Cookie`。空来源或单页来源仍保留两个位置，重复 URL 始终对照首次响应。

每个位置预热两次，再按 1 和 4 并发分别运行两轮，每轮每个位置各取三个样本，共 480 个计时请求。每轮交换服务先后顺序，末尾再核对目录未变。只有 `--check-site` 开启模拟写入。按 Ctrl+C 或达到 150 秒的基准时限，会取消进行中的请求、停止取样并清理环境。

输出一行 `swan-gallery-benchmark-v1` JSON，记录系统、CPU、Node、Go、提交和清单摘要，以及每轮样本量、错误数、压缩和解压体积、最近秩 P50/P95。`networkMs` 包含服务工作及回环响应体传输，`decodeMs` 包含解压、UTF-8 和 JSON 解析，`totalMs` 覆盖二者。这里没有浏览器布局、绘制、账号写入或 PostgreSQL 深分页测量。不能据此推算公网延迟或大规模目录表现。计时请求失败会保留错误计数，并让命令失败。性能数字没有跨机器通过阈值。

[本次复查记录](gallery-benchmark.md)包含输入、实测值、未测项和一个可后续验证的索引复用方案。

## PostgreSQL 目录演练

`GET /api/gallery` 和 `GET /api/popular` 读取同一份 PostgreSQL 公开快照。[Node](../../prototype/src/desk.mjs) 判断上榜资格、统计有效收藏票数并排序。请求热门列表时，Go 按快照中 `rank` 的原顺序返回 ID 数组，不附带票数、账号或作品详情。`GET /api/charts` 仍由 Node 处理。

[收藏门槛测试](../../tools/pilot/site/popular-actions.mjs)用三个不同的演示账号收藏同一网站。两人收藏和重复点击都不上榜，第三人收藏后只出现一次，撤回一票后退出。目录版本全程保持不变。浏览器脚本也核对五种语言下搜索卡片与公开排名的顺序。

发布方把允许展示的作品字段、隐藏集合、精选、榜单和版本整理为一份公开记录。内置组件仍来自仓库清单。发布方只在内容变化后写入 PostgreSQL，同版重新发布也要比较内容。倒计时单独传递，不触发重写。数据库只保留一份当前目录，合成作品最多 4,096 件，每件 64 KiB，整份包含倒计时最多 2 MiB。这里只验证发布一致性，不能用它推算大规模检索性能。

1. [迁移脚本](../../backend/apps/api/migrations/000002_gallery_release.sql)只建结构和读取视图。启动器负责应用、回退及临时角色。发布者只读序号与版本等控制列，不能取回正文或摘要，不能接触编译样本。它通过[有条件的更新](../../backend/apps/api/internal/galleryread/queries/publish.sql)写入允许的列，限制范围可对照 [PostgreSQL INSERT 权限说明](https://www.postgresql.org/docs/17/sql-insert.html)。
2. [Go 读取端](../../backend/apps/api/internal/galleryread/store.go)通过父进程的本机通道取得发布序号、版本、摘要和倒计时，按前三项从只读视图精确读取，重新计算摘要并复查版本。交付前再读取一次。字段、权限或版本对不上就拒绝本次响应。请求期间发生变化的内容不会被陈旧副本替代。
3. `--check-site` 在临时库里[演练四种故障](../../backend/tools/fixture/gallery.mjs)。依次撤销视图读取权、模拟发布序号错位、模拟摘要不符，最后禁止发布方更新并由站长下架 `card`。每种故障下，目录和热门列表都应返回 503，响应头包含 `Cache-Control: no-store`，正文只有 `error` 字段。恢复权限后，`card` 应从两处消失。重新上架后，两处都能看到它，热门列表恢复原顺序。内容不变时并发刷新不会增加发布序号。

退出后丢弃整份临时公开目录。这里没有持久游标、导入资料或业务写入切换。正式接管需要验证可重放的发布序号、故障重建、逐行索引和真实规模下的开销。不要把该脚本当成生产迁移工具。

## 数据边界和回退

- 在联调站的 119 个路径与方法组合中，Go 直接处理目录、热门列表和进展这 3 个 GET。其余 116 个交给同一次启动的演示 Node 服务，每个请求只转发一次。所有业务写入仍由 Node 与 SQLite 独占。停止联调站即可回退，默认站点无需改路由或重启。
- Go 交付目录或热门列表前再次核对发布版本与内容摘要。期间权限改变或快照不可读时，拒绝交付，不返回旧数据，也不转发给 Node 补读。恢复后重新请求。
- 演练中的 PostgreSQL 提供合成公开目录和独立审核样本。工作台的多文件代码预览经[专用 Node 子进程](../../backend/services/compiler/README.md#用实际多文件编辑器复查)编译，账号、权限和缓存留在原服务。第二个浏览器脚本在临时工作台导入三个内存文件，验证交互、语法修复、迟到响应和小屏。被动 HTML 不进编译器。合成站不开启真实邮件、支付、自动采集或私有素材库。
- 遇到异常先停止演练，记录提交、复现步骤、状态码和脱敏后的行为差异。通过[复查指南](review.md)提交。不要附 Cookie、授权头、控制管道、原始日志、源码或业务数据。
