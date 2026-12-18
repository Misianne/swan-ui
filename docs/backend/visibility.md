[迁移清单](migration-map.md) · [整站联调](site.md) · [#344](https://github.com/ithtelab/swan-ui/issues/344) · **简体中文** · [English](visibility.en.md)

# 公开目录与文件交付验收

**公开站默认关闭两个外部归档。** [站点入口](../../prototype/server.mjs)设置 `SWAN_PUBLIC_ORIGIN` 后，未列在 `SWAN_PUBLIC_SOURCES` 的 `21st` 和 `motionsites` 使用空内存库。即使网页已获准展示，[AI 接口](../../prototype/src/ai-api.mjs)仍要求 `SWAN_AI_PUBLIC_SOURCES` 单独授权，且只接受网页已开放的来源。权限不明确时两个清单都留空。无公开域名的开发模式会读取配置的本地库，不能用它判断公开站默认值。

## 复跑

使用 Node.js 24.16 或更新的 24.x。按[整站联调指南](site.md)准备锁定依赖、Go 1.26 和前端构建。在仓库根目录运行以下命令。无需提供账号、数据库、归档、服务地址或 CLI 配置。

```sh
node --test "tools/pilot/visibility/*.test.mjs" "prototype/tests/ai-*.test.mjs" "integrations/swan-ai-cli/test/*.test.mjs" tools/pilot/site/actions.test.mjs
node backend/tools/fixture/run.mjs --check-site
```

1. [归档测试](../../tools/pilot/visibility/archives.test.mjs)复用[合成样本](../../prototype/tests/ai-publication-fixture.mjs)，用回环连接模拟公开域名，分别验证关闭、仅网页、网页和 AI 都授权。两个归档都预置了合成内容。针对 21st 原始索引和搜索网格，当前 ETag 命中时返回 304 空正文。下架和恢复后带上一次的 ETag 必须返回 200 和新集合。恢复相同内容后 ETag 回到初值。
2. [整站演练](../../tools/pilot/visibility/site.mjs)在同一临时站连续检查下表十二个状态。Node 与 SQLite 保持唯一业务写入方。Go 从同一份 PostgreSQL 公开摘要读取目录和热榜。网页、投稿、相关推荐及 AI 交付继续走 Node。三名独立读者收藏同一件合成作品，编辑加入精选并置顶相关推荐。

| 操作 | 网页、检索、详情、精选、相关推荐和热榜 | AI 检索、CLI、MCP 和附件 |
| --- | --- | --- |
| A 待审 | 不可见 | 拒绝 |
| A 通过 | A | A |
| B 待审 | A | A |
| B 通过，保留文件名、字节数和标题 | B 的内容、A 的标题 | B，旧摘要下载返回 412 |
| 仅更新标题 | B | B，旧清单导出失败 |
| 原样重新审核发布 | B | B，旧版本导出失败 |
| 更换样式文件名 | B | B，旧文件名返回 404 |
| 管理员下架 | 不可见 | 拒绝 |
| 管理员恢复 | B | B |
| 审核通过撤销 AI 授权的版本 | B | 拒绝 |
| 作者撤下 | 不可见 | 拒绝 |
| 重新授权、提交并通过审核 | B | B |

网页检查包括实际详情页的 HTTP 状态和标题、[前端检索函数](../../liquid-glass/src/site/collection/search-catalog.ts)、公开详情中的项目文件，以及目录的精选、热门和最新排序。每次读取目录均对照发布修订号。隐藏后直接访问作品与关联推荐应返回 404，其他资源的推荐和热榜应移除该 ID。

[交付检查](../../tools/pilot/visibility/delivery.mjs)用同一份合成文件清单，按 UTF-8 字节数和 SHA-256 比对 HTTP 分段拼接、MCP 结构化结果与 JSON 文本、附件和 CLI 实际写出的文件。CLI 在专用临时目录重复执行 `search`、`info` 和 `apply --write`。附件必须为 `private, no-store`。被拒绝时，检索为零条，分段读取和附件返回 404，MCP 返回工具错误且没有结构化正文，CLI 返回 `NOT_FOUND` 且不写文件。

## 防止 CLI 导出混入其他版本

1. [CLI](../../integrations/swan-ai-cli/src/cli.mjs)仅在 `apply` 请求详情时发送 `Accept: application/json; profile="urn:swan-ui:source-manifest:1"`。[目录](../../prototype/src/ai-catalog.mjs)先核权，再按 `files` 顺序给出 `fileSha256`。整份 `manifestSha256` 还包含公开元信息、作者作品的发布时间和文件名。普通网页、MCP、`info` 的响应字段和 Motion HTML 按需读取不变。
2. [附件接口](../../prototype/src/ai-api.mjs)先核权再比对 `If-Match` 中带双引号的文件摘要。已失去授权或文件不存在返回 404，摘要过期返回 412。[客户端](../../integrations/swan-ai-cli/src/core.mjs)还会对收到的原始字节重算摘要，保留 UTF-8 BOM。全部下载完成后，[导出代码](../../integrations/swan-ai-cli/src/apply.mjs)再次读取详情，核对清单、版本与署名后才写文件。
3. 演练在 CLI 拿到清单和开始下载之间依次插入四种变更。等长同名覆盖让两个附件都返回 412。仅改标题、原样重新发布时附件仍为 200，最后复核拒绝旧清单。撤权后两个附件都为 404。前三次 CLI 报 `SOURCE_CHANGED`，最后一次报 `NOT_FOUND`，四次目标目录均保持为空。

旧服务完全不提供摘要时，CLI 沿用原下载方式，无法保证跨请求的版本一致性。部分缺失或格式错误的摘要会阻止导出。生产环境需确保代理保留 `Accept` 和 `If-Match`。核权只覆盖最后一次检查，已经交付的副本和离线元数据无法远程收回。

## 重建与回退

1. 任一端出现已下架条目、摘要不符或交付旧文件时，暂停候选读取、来源同步和缓存预热。先撤销相关 AI 公开授权，必要时同时关闭网页来源。保留最后获批版本、下架状态、来源许可和收藏记录。禁止用旧缓存补读。
2. 在新目录从当前获批版和授权清单重建。先筛除隐藏、作者停用和未授权条目，再生成网页目录、检索、精选、推荐、排名和 AI 文件清单。重算摘要与 ETag，清理旧附件和索引缓存。由[发布器](../../backend/tools/fixture/publisher.mjs)生成新的合成快照。重跑上述两条命令，核对授权、拒绝和恢复路径。
3. 联调站失败即退出，启动器停止临时服务、回退迁移并清理本轮数据库。再次执行 `--check-site` 会从空库重建。若准备切换读侧，回退时将目录、热榜和所有交付入口一起交还原 Node 路径，继续执行最新下架和撤权决定。保持单一写入方，逐项复核后才恢复同步。

本机通过时可见 `Visibility passed. 12 publication states` 和最终的 `Fixture passed`。对外只记录版本、检查计数、失败阶段和退出码。此演练未切换生产流量，未验证真实归档、浏览器渲染、CDN 或持久化快照的灾难恢复。
