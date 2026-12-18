# 天鹅 UI 公网部署

> **使用范围**　这份手册供已获授权的部署人员使用。除另有许可的部分外，整站代码仅供本地协作开发、修改和测试。独立部署或商业使用整站须另获授权，详见[仓库许可](../LICENSE)。参与开发请使用完整仓库，按[本地开发指南](https://github.com/ithtelab/swan-ui/blob/main/docs/develop.md)安装依赖后运行 `node tools/dev.mjs`。
>
> **Scope**　This guide is for authorized deployments. Except where separately licensed, you may modify and run the site locally to develop and test contributions. Independent deployment or commercial use of the full site requires separate permission under the [repository license](../LICENSE). For local development, use the full repository, follow the [setup guide](https://github.com/ithtelab/swan-ui/blob/main/docs/develop.en.md), and run `node tools/dev.mjs`.

这套配置在 Linux 服务器上运行天鹅 UI。Caddy 负责 HTTPS，Node 负责前台、账户、预览和 AI 工具。网站域名只填一次，构建时的站点链接和运行时的 MCP 地址使用同一个域名。

站长日常值班、编辑收录、分享素材、数据口径和事故处理请看[运营手册](运营手册.md)。健康分层、完整备份、发布门禁、维护页、邀请制灰度与国内服务器运行检查请看[上线运行手册](上线运行手册.md)。

## 首次上线

1. 将域名解析到服务器的公网地址。若配置了 IPv6 记录，也要能通过该地址访问服务器。服务器需安装 Docker Engine 和 Compose v2，允许从公网访问 TCP 80 和 443。这两个端口由 Caddy 使用。已有宝塔、Nginx 或其他服务占用时，请先协调现有反向代理配置。
2. 从公开源码部署时，在包含 `compose.yaml` 的仓库根目录操作。也可以先在开发机运行 `python -X utf8 deploy/pack.py`，按[发布包检查](发布包检查.md)验证后，将 `swan-ui-deploy.zip` 和 `swan-ui-deploy.zip.sha256` 上传到服务器。执行 `sha256sum -c swan-ui-deploy.zip.sha256`，成功后解压到新的版本目录并进入该目录。两种方式都无需短片素材或预编译的客户端安装包。
3. 在项目根目录复制 `deploy/.env.example` 为 `.env`。填写 `SWAN_DOMAIN`，只写实际域名，省略协议、端口、路径和末尾斜杠。首次部署保持 `SWAN_PUBLIC_SOURCES` 和 `SWAN_AI_PUBLIC_SOURCES` 为空。
4. 在项目根目录运行以下命令。首次构建需要能访问 Docker 镜像、Debian 软件源及 npm 仓库。构建和运行服务使用 Node.js 24。更换域名需重新构建。

```sh
docker compose config --quiet
docker compose build app
docker compose run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose run --rm --no-deps -T --entrypoint caddy -v "$PWD/deploy/Caddyfile.maintenance:/etc/caddy/Caddyfile.maintenance:ro" caddy validate --config /etc/caddy/Caddyfile.maintenance --adapter caddyfile
docker compose up -d --wait --wait-timeout 180
docker compose ps
docker compose logs --tail=60 caddy app
```

服务健康后，Caddy 会为配置的域名申请并续期 HTTPS 证书。Node 端口 4186 仅供容器间通信，勿对外开放。参见 [Caddy 自动 HTTPS 说明](https://caddyserver.com/docs/automatic-https)和 [Compose 环境变量说明](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)。

## 上线前验收

构建时会检查前端类型，并在最终镜像里用运行服务的用户执行 `node src/launch-check.mjs`。该脚本只在本机回环地址启动临时站点，使用独立的内存数据库。它逐页检查站点地图、规范网址、分享链接、五种语言，测试默认资源范围、AI 查询与 MCP 工具。重新检查已构建的镜像可运行以下命令。

```sh
docker compose run --rm --no-deps -T app node src/launch-check.mjs
```

如使用 GitHub Actions，可手动运行 `Swan UI production rehearsal`。该流程在 Linux 上重新打包并验证 Compose、Caddy 配置、应用镜像和临时数据卷。它只启动应用容器，不会发布网站、绑定公网端口或申请证书。

发布前核对正式运营主体、联系入口、隐私说明、资源分发范围和服务商要求。若选用中国大陆节点，先与接入商核实备案及域名接入状态。不要在配置中使用演练域名或开发机地址。

## 从外网验收

用连接其他网络的设备打开实际域名的 `/docs/ai`。页面显示的接入地址应为该域名下的 `/mcp`。从终端可以检查以下响应，将第一行替换为实际域名。

```sh
domain='你的域名'
curl -fsS "https://$domain/api/health"
curl -fsS "https://$domain/robots.txt"
curl -fsS "https://$domain/api/ai/overview"
curl -fsS "https://$domain/api/ai/search?source=glass&q=button"
curl -fsS "https://$domain/mcp" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"swan-check","version":"1"}}}'
```

确认概览中的 `mcp`、`index` 和搜索结果中的 `preview` 都使用公网 HTTPS 域名，MCP 握手返回 `swan-ui`。浏览器直接打开 `/mcp` 使用 GET，服务返回 405。AI 客户端使用 POST。

`/api/health` 正常时返回 HTTP 200 和 `{"ok":true}`。如果返回 503，先核对打包和运行时使用的域名，再检查站点文件、工作台文件和账户数据库是否可读。确认 `robots.txt` 的 Sitemap 地址与实际 HTTPS 域名一致。用测试账号完成注册、收藏、退出、重新登录和取消收藏，并用手机检查首页、网站案例和文档导航。

## 运营后台

在真实站点完成注册，确认注册的用户名与本人账号相符。拥有服务器管理权限的人员在项目目录执行以下命令，将示例用户名换成该账号的用户名。命令只接受已有用户名，不能重复设置站长。不会给第一个注册用户自动赋权。

```sh
docker compose exec -T app node src/operations.mjs bootstrap '已确认的本站用户名'
```

设置成功后原登录失效。重新登录并打开 `/admin`，或从页脚与个人工作台进入。普通用户无法读取管理数据。后台使用中文，操作时间按北京时间显示。页面不列入站点地图。真实服务不提供默认站长、密码或演示数据。

| 权限 | 可操作范围 |
| --- | --- |
| 站长 | 拥有全部权限，另可查看会员到期、账户恢复、分配团队角色、停用与恢复账号、管理站点/邮件/隐私，以及执行受保护的上线与财务设置。站长身份不能再被指派或降级 |
| 内容编辑 | 管理资源、来源、精选、专题与推荐，处理投稿、认证、合规和反馈。不能修改团队权限或站点设置 |
| 审核员 | 查看总览与统计，处理投稿、认证、版权申诉、内容质量队列与非敏感推荐解释，不改推荐规则、财务或站点配置 |
| 财务 | 查看演示订单、退款、结算与对账，配置定价/分成并复核演示款项；不能审批本人订单或本人提现、分配角色或修改站点配置 |
| 客服 | 处理反馈与质量备注，不改变审核结论、推荐规则、角色或财务状态 |
| 只读审计 | 查看运营、审核、质量、推荐、反馈、财务和名册证据，不能执行任何内容或财务写入 |
| 用户 | 收藏、回看、发布原创或二创、推荐外部设计、维护主页和作品集、关注、评论互动、创建项目板、查看消息和导出数据、申请认证或申诉 |

- 变更权限或停用账号后，该账号需要重新登录。不能在后台修改自己或站长的权限。历史账号缺少的注册时间留空。
- 团队角色在 `/admin#manage/roles` 分配，可组合最小职责。每次变更都会写审计并撤销目标账号现有会话；旧版 `editor` 首次显式授权时自动迁移。权限边界见 [运营权限与质量](运营权限与质量.md)。
- 内容质量队列位于 `/admin#manage/quality`，汇总重复候选、元数据缺口、预览异常与元数据级可访问性问题，仅作人工线索，不会自动合并或下架。
- 演示商业在 `/admin#manage/business` 管理优惠码、活动、部分/全额退款、创作者提现复核、对账与 CSV。仅合成演示站允许交易写入，真实支付保持关闭；流程见 [演示商业化](演示商业化.md)。
- 在 `/admin#manage/recommend` 控制相关性和新作时限。新内容通过审核后自动进入候选，运营可按详情页置顶、排除、看打分和汇总点击率。参考 [组件性能与推荐](组件性能与推荐.md)。
- 分享给 AI 助手前确认可用许可、授权和目标工具。工作流与条件见 [AI 交付](AI交付.md)。演示和本机地址只有本机能访问，发布后应由自己的公网域名提供可分享的公开资源。
- 下架保留源文件与个人收藏记录，从前台资源目录、对应资源详情、站点地图和 AI 检索中移除。重新上架即可恢复。独立开源文档、组件安装注册表和已有本地副本不随目录切换，下架不能用来限制源码分发。外部内容的授权边界由部署配置控制。
- 网站配置支持开放、邀请或暂停注册，支持暂停匿名访问统计、发布或撤下纯文本公告。发布前可切换桌面和手机预览，关闭预览内的公告只会模拟访客操作。公告内容统一展示，适用于所有前台语言。删除公告文字并保存即可撤下。
- 小范围试用建议先在私有环境初始化站长，再从 `/admin#settings` 同时打开「开放新用户注册」和「仅凭邀请码注册」，一次保存后再开放外部访问。站长点击「管理邀请码」生成限额、限期的共享码。更换注册模式或使用恢复命令恢复运营库会撤回剩余名额，操作后请重新检查注册设置。试用指南见[运营手册](运营手册.md)。
- 总览默认显示近 30 天。访问统计可以选择 7、30 或 90 天，切换折线与柱状图。前两档在有上期记录时提供等长周期对照。点击热门页面名称可查看该页面的入口次数、浏览量与设备分布，清除页面筛选可返回全站数据。CSV 跟随所选时间和页面。
- 访问统计默认开启，按北京时间汇总最近 90 天的前台页面浏览、访问起点、页面和屏幕宽度类别。访问起点按单标签页 30 分钟间隔估计，不代表独立人数。统计不保存 IP、访客标识、搜索词和账号信息。后台、个人工作台、禁止跟踪和无脚本浏览不计入。另有内容使用分区，按栏目统计搜索命中、未命中、点击及成功复制等次数。CSV 只包含汇总。用户可在 `/privacy` 按浏览器关闭，站点遵循 DNT 和 GPC。代理日志需另行管理。
- 账户文件为 `.data/swan.db`，运营文件为 `.data/ops.db`。运营文件还保存作品、封面、当前展示版本、审核与举报记录。请成对备份和恢复，避免出现账号、作品和管理记录不一致。

## 配置邮件与隐私

1. 站长打开 `/admin#manage/delivery`。填写运营主体和公开联系邮箱，保存后从退出登录的窗口核对 `/privacy` 和 `/copyright`。确认联系方式能收件并指定工单负责人。上线前应按实际运营主体、服务商、数据用途与保存安排复核这两份说明。
2. 准备发信服务商的 SMTP 域名、用户名、发件邮箱和专用授权码。支持 465 隐式 TLS 或 587 STARTTLS。服务端校验证书和连接域名，只连接解析到的公网 IPv4。若云服务限制发件端口，请先验证出口。邮件服务默认关闭。站长保存时需要输入当前站点密码。已保存的授权码不会回显，更换主机、端口或账号时需重新填写。详见 [Nodemailer SMTP 配置](https://nodemailer.com/smtp)。
3. 在后台「用户管理 → 安全」中，站长可协助邮件找回、批准恢复码核验，或在独立核实普通成员身份后签发短期一次性密码。签发会立即撤销所有旧登录和恢复凭据。用户必须自行改密并用新密码重新登录。演练步骤见 [会员与账户](会员与账户.md)。
4. 在 `/dashboard#security` 从自己的测试账号绑定邮箱，再用新会话从登录框「忘记密码」申请验证码、重置并确认旧会话失效。站长绑定后也能从发件配置发送测试。验证码有效 10 分钟，同一用途 60 秒后可重发，最多尝试 5 次，成功后失效。重启会清除内存中的验证码。找回入口对未知地址返回同样的提示，排查投递时看操作记录及服务商日志。可参考 [OWASP 密码找回指南](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)。
4. 投递验证通过后按需启用「投稿前验证邮箱」。关闭邮件前要先关闭该开关。用户可从账号与安全修改密码、导出数据和注销。注销会移除身份、作品、关注、消息及收藏等个人数据，已绑定邮箱还需验证。站长身份受保护，不能自行注销。已发布在第三方的副本需要单独处理。
5. 登录、注册、敏感操作与验证码各有频率限制。Compose 内的 Caddy 通过 [header_up](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 将客户端地址覆盖为 [直接连接的地址](https://caddyserver.com/docs/caddyfile/concepts#placeholders)。仅当应用只能经此代理访问时使用 `SWAN_TRUST_CADDY=1`。直接运行时保持默认关闭。更换代理或添加 CDN 后，应先核对可信链和转发地址，避免所有访客共用一份限额。限流在单进程内生效。

## 平台运营

站长首次进入 `/admin#manage/readiness` 核查 13 项系统状态和 6 项人工验收，可下载检查单。公开 `/api/health` 只回答服务是否可用。运行时间、服务端错误计数、两个数据库及日志的文件体积、最小卷剩余空间仅对站长展示。错误计数仅含当前进程最近 60 个自然分钟已完成的 5xx 响应，进程重启后清零。两个卷最小余量低于 1 GiB 或双库体积的两倍时提示核对。该提示无法覆盖异地备份盘和云配额，请在运行环境单独设置外部监控。

`prototype/src/health-center.mjs` 已接入 `/api/admin/health`，提供更细的 liveness、readiness、依赖状态、备份新鲜度、留存证据、上游版本和预览失败率检查。它不会自动外发告警，详细结果只对站长开放，响应不包含数据库路径或密钥。阈值、无泄漏说明和运维检查见[上线运行手册](上线运行手册.md)。

| 入口 | 使用方法 |
| --- | --- |
| `/admin#manage/today` | 查看超时、待审、来源故障、新增反馈与我的任务。默认按建议处理时间排序。 |
| `/admin#manage/feedback` | 接手、回复、关闭用户反馈，或把符合来源范围的推荐转为候选。普通用户在 `/dashboard#feedback` 查看私密记录。 |
| `/admin#manage/features` | 从编辑精选中选取 3 至 9 件，安排时间、排序和专题色。展示中的专题可下载五种语言标签的分享图与文案。服务通过本地字体渲染 JPEG，容器内提供 DejaVu 与 Noto CJK。 |
| `/admin#manage/curate` 批量添加 | 一次粘贴 1 至 100 行，按 HTTPS 链接、标题、备注三列粘贴或每行单个链接。检查后仅将选中行放入候选池，需另行整理送审。 |
| `/admin#manage/channels` | 管理来源。内置 shadcn/ui、Animate UI、React Bits 支持手动刷新与每日更新。每日更新默认关闭，启用后主服务每小时检查上次更新时间，满 24 小时再抓取公开目录。失败保留原候选。自定义来源由编辑手动添加同域链接。 |
| `/admin#manage/curate` | 筛选候选，核对作者、来源、许可和封面使用权，再送至投稿审核。初始 390 个候选仅包含公开目录元数据。去重会规范化网址、删除跟踪参数和片段，标题相似或不同链接的同一作品仍需人工判断。 |
| `/admin#manage/picks` | 给已上线的作品填写推荐语并加入精选，前台在 `/community?tab=picks` 展示，最多 36 件。下架内容自动隐藏。 |
| `/admin#manage/badges` | 人工核对公开主页、代表作品与证明。作者在 `/dashboard#profile` 申请。 |
| `/admin#manage/cases` | 按工单核对版权证据、申诉及隐私请求，提交处理意见。作者可从 `/dashboard#rights` 查看处理结果或对下架提出申诉。未登录用户可从公开政策页面联系运营方。 |
| `/admin#manage/business` | 站长保存会员价、组件价格范围和创作者分成。生产包关闭模拟交易，配置价格不会开启真实收款。 |

演示环境的 30 天会员、365 天会员初始价格分别为 29 元和 249 元。单件组件允许 1 至 999 元，默认分成 80%。会员仅解锁标明「会员可用」的组件，到期自动结束。单件销售按整数分记账，退款审核会冻结对应分成，已结算后退款形成待抵扣余额。没有接入真实支付、提现或自动续费。演示数据和快捷身份切换由开发机独立进程提供，部署包不包含演示站入口。

## 开放投稿之前

1. 把注册和投稿范围限定在已能及时处理审核、举报的用户规模内。准备署名与授权规则、内容下架和申诉联系方式、用户数据与账号处理流程。需要独立复核时由另一名运营处理，首位站长拥有最高权限。
2. 通过 `/dashboard#new` 分别试投原创、二创和站外推荐，在 `/admin#review` 核对声明、来源、可用许可、二创说明及实际预览。站外推荐只存链接、介绍和封面。上传者需有权使用其封面。站内二创保留署名和原许可。新版本通过前保留上一个已发布版本。
3. 纯 HTML 预览继续禁用脚本和网络。多文件交互工程支持 React、TSX、JSX、TypeScript、HTML 和 CSS，在隔离页面中按需运行。目录和卡片只加载封面，编辑、二创、审核及支持交互的作品详情会自动载入实时预览，也可明确暂停以停止后续编译请求。暂不支持编译 Vue 单文件组件和任意 npm 依赖。详见 [创作编辑器](创作编辑器.md)。客户端将封面缩放到 960 × 600 以内，服务端验证后重编码。若另外配置代理，允许 `/api/studio`、`/api/network` 和 `/api/admin/curate` 的 JSON 请求体达到 4 MB，应用本身限制为 3,900,000 字节。不要对上传、工作台和审核接口启用共享缓存。
4. 每个账号最多保存 50 件作品，同时待审上限 6 件，每 24 小时最多送审 18 次。首页和目录展示公开版本。作品分享页及五种语言的站点地图随发布更新。下架同步移除公开详情、封面、预览、榜单与 AI 返回内容。外部服务已经留存的缓存需要分别处理。
5. 创作者需要主动允许 AI 读取且选择可复用许可。站外推荐不进入 AI。调用者应将外部投稿作为用户提供的数据处理。正式站点初始没有用户稿件和榜单数据，内置 21 个 Liquid Glass UI 组件、9 个社区示例和 6 个设计流程可供浏览。
6. 近 7 天、30 天按北京时间划分。总榜也包含缺少日期的旧收藏。每件作品至少有 3 个不同的有效收藏账号才上榜，作者、停用账号和个人历史不计入。个人足迹最多保存 50 项，用户可以单条删除、清空或暂停记录。

## 数据和更新

- `swan_data` 保存生产账户、资源数据库和预览素材。首次启动是空数据卷，内置玻璃组件、社区精选和设计流程可用。购买的个人资源和开发机账号不会随镜像上线。
- `SWAN_PUBLIC_SOURCES` 限定网页、详情和素材可以提供的导入来源。为空时，服务不会打开两份导入数据库，网站案例展示社区的三个交互示例。生产环境关闭开发机的自动导入。
- `SWAN_AI_PUBLIC_SOURCES` 单独控制 AI 接口和 MCP。它只能填写网页已开放的来源。两个配置都接受 `21st`、`motionsites`，多项用英文逗号分隔。配置拼写错误或 AI 超出网页范围会阻止启动。修改后运行 `docker compose up -d --wait`。这些开关作用于整个来源，并不区分单个条目。只向生产卷导入已确认可公开分发的内容。
- Compose 默认 `TZ=Asia/Shanghai`、`SWAN_UPLOAD_LIMIT=4MiB`，后者对应应用 3,900,000 字节的接口上限。`SWAN_DB`、`SWAN_OPS`、`SWAN_LIBRARY`、`SWAN_MOTION` 可配置数据路径；若移出 `/app/prototype/.data`，必须在 `compose.override.yaml` 另挂持久卷并确认容器用户权限。真正的上传与工作站自身上限仍由服务端验证，不依赖代理单独保护。
- `caddy_data` 存放证书和密钥。更新前先备份账户、其他持久数据和当前部署配置，保留上一版本目录。请勿清除数据卷。

## 版本更新与回退

使用固定项目名 `swan-ui`。升级时在新目录沿用相同的 `.env` 和已有的 `compose.override.yaml`，先执行首次上线的配置校验及构建步骤，成功后再启动。若切换失败，返回旧目录，使用旧版本配置执行 `docker compose up -d --build --wait`。若新版本已修改数据库结构，请先按版本兼容性检查结果决定是否需要恢复备份。回退应用和恢复数据应分别确认，避免丢失新产生的账户记录。

## 完整备份、健康与发布门禁

`deploy/backup-center.mjs` 与 `deploy/backup-restore.ps1` 在下方成对备份的基础上，同时一致性快照 `library.db`、`motion.db` 和安全白名单配置，并支持 SHA-256、结构校验、隔离恢复演练、默认 dry-run 的旧批次轮转。生产环境还应通过 `SWAN_BACKUP_HMAC_KEY` 或独立 `keyFile` 对清单做 HMAC-SHA256 签名。缺少密钥时只进入有明确警告的 `compatibility_only` 模式，严格模式会阻断旧清单、缺密钥和签名错误。密钥可用 `-Action keygen -KeyFile` 生成，必须离线保管且绝不进入备份或发布包。它明确排除 `.env`、SMTP 授权码、私钥、证书和媒体生成物，这些内容仍须独立加密保管。

`deploy/release-gate.ps1 -PublicOrigin https://正式域名 -DryRun` 可执行不构建的配置预检。完整模式先构建前端以生成路由，再执行类型检查、离线构建、测试、静态 origin 检查、打包、无秘密/数据库归档扫描、内存数据库启动探活和可选备份深度校验，输出机器可读 JSON 并以非零退出码报告失败。正式发布使用 `-BackupDir`、`-BackupKeyFile` 与 `-Strict`，严格校验签名并拒绝兼容模式。

`deploy/Caddyfile.maintenance` 提供独立的 503 维护页，同时保留 `/api/health` 探活。邀请制灰度、维护切换、紧急写熔断、严格门禁和国内服务器镜像/证书/磁盘检查见[上线运行手册](上线运行手册.md)。请在部署机或 Linux CI 中验证 Compose 镜像，并在目标主机核对公网连接。

## 成对备份与恢复

**有发件配置时，另备份加密密钥。** SMTP 授权码以 AES-256-GCM 加密后写入运营库。可以在首次配置前用密钥管理工具生成 32 字节随机值并以 Base64 填到 `SWAN_MAIL_KEY`。保持该值为空时，首次保存授权码会在运营库同目录创建 `smtp.key`，默认路径是 `/app/prototype/.data/smtp.key`，文件权限为 0600。成对备份和单库备份均不含这个文件。将对应密钥在受控位置单独加密保存，记录备份时间和版本，勿提交到仓库、网页或普通日志。恢复时同时恢复原密钥和同批次的两份数据库，保持应用用户可读并验证邮件投递。若密钥不可恢复，请重新录入发件授权码。

### 建立一组可核验的副本

在 Linux 服务器的项目目录执行。先在项目和网站目录之外准备受控的备份目录。容器用户需要读写权限，备份和恢复目标所在文件系统都需支持硬链接和目录同步。以下命令按默认路径和标准 Docker 用户映射编写。若使用过覆盖配置，先把源路径替换成实际运行的两份库。

```sh
uid=$(docker compose run --rm --no-deps -T app id -u)
sudo install -d -m 0700 -o "$uid" /var/backups/swan
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose run --rm --no-deps -T -v /var/backups/swan:/backup \
  -v /etc/swan-secrets/backup-hmac.key:/run/secrets/swan-backup-hmac:ro app \
  node src/paired-backup.mjs backup .data/swan.db .data/ops.db "/backup/$stamp" \
    --key-file /run/secrets/swan-backup-hmac --strict &&
docker compose run --rm --no-deps -T -v /var/backups/swan:/backup:ro \
  -v /etc/swan-secrets/backup-hmac.key:/run/secrets/swan-backup-hmac:ro app \
  node src/paired-backup.mjs verify "/backup/$stamp" \
    --key-file /run/secrets/swan-backup-hmac --strict
```

只在两条命令均成功后登记本批次。备份包含已提交的 WAL 数据，主动排除登录会话。工具同时锁住两份库的写入并在两份快照完成后释放，复制期间可能阻塞登录、统计或投稿。优先选择低峰或暂停写入后操作。锁忙、文件不匹配、磁盘不足、目标已存在时使用新目录重试。没有清单的目录视为未完成。

副本目录内含 `accounts.snapshot`、`operations.snapshot`、`manifest.json`。清单记录 UTC 时间、批次和两份 SHA-256，校验还检查 SQLite 完整性、文件类型、空会话与跨库账号关联。普通 SHA-256 只能识别意外损坏与单文件替换。配置外置 HMAC 密钥后，清单字段与签名会被一并验证，同长度篡改、错误密钥和跨批次搬运均会失败；旧版无签名清单只能以 `compatibility_only` 警告模式读取。备份文件本身未加密，包含密码校验数据、作品、运营记录和用户私密内容。请限制访问、加密异地保存，将签名密钥放在备份目录和发布包之外，并按数据保留安排清理旧批次。资源库、预览素材、发件密钥、证书和部署配置需要另外保管。

### 恢复、核对与回退

先用隔离数据卷演练。正式恢复前，确认所选批次、可能丢失的增量、维护时间和回退负责人。备份当前数据，暂停应用，保留原卷及其 WAL。将下例中的批次改为备份目录名。目标 `.data/recovered-01` 必须是全新目录。

```sh
stamp='已核对的批次目录名'
docker compose stop app
docker compose run --rm --no-deps -T -v /var/backups/swan:/backup:ro \
  -v /etc/swan-secrets/backup-hmac.key:/run/secrets/swan-backup-hmac:ro app \
  node src/paired-backup.mjs restore "/backup/$stamp" .data/recovered-01 \
    --key-file /run/secrets/swan-backup-hmac --strict
```

恢复会再次校验，拒绝覆盖任何已有目录。若失败且尚未改配置，可用 `docker compose start app` 重新启动原服务。成功后，若此前使用文件密钥，将单独保管的对应密钥安全放在新运营库同目录的 `smtp.key`，限制为应用用户读取。原有密钥不要删除。使用环境变量时保持密钥值与该批次一致。核准后再把下面两项合并到项目目录已有的 `compose.override.yaml`。另行管理的资源库如需继续沿用原路径，同时明确设置 `SWAN_LIBRARY` 和 `SWAN_MOTION`，保持原有授权范围。

```yaml
services:
  app:
    environment:
      SWAN_DB: /app/prototype/.data/recovered-01/swan.db
      SWAN_OPS: /app/prototype/.data/recovered-01/ops.db
```

执行 `docker compose config --quiet && docker compose up -d --wait`，用 `docker compose ps` 和站长检查单确认状态。所有用户需重新登录。抽查账号权限、收藏、作品、反馈、上架状态、邮件和政策版本。核对备份后发生的注销与撤稿，防止重新公开需要删除的内容。保留本轮记录，今后从新路径备份。如果验收失败，暂停写入并把两个路径和邮件密钥一同还原至先前配置，再执行启动检查。

旧版本的单库副本仍可用 `node src/account-backup.mjs restore <账户副本> <新账户库>` 和 `node src/operations.mjs restore <运营副本> <新运营库>` 恢复。必须先核实两者确为同批次，再在隔离环境演练。单库工具无法替代成对校验。
