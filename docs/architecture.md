[天鹅 UI](../README.md)　/　**简体中文** · [English](architecture.en.md)

# 改一个功能，会影响哪些地方？

[第三阶段任务](https://github.com/ithtelab/swan-ui/milestone/2)　·　[空闲任务](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Aready+no%3Aassignee)　·　[本地开发](develop.md)　·　[自动认领与检查](actions.md)

先看一个例子。把网页的「登录」搜索扩展到拼音时，前端可以搜到，MCP 却可能找不到。两条路径分别经过浏览器词典和服务端 AI 目录。修复时可以共用词典，但必须各自遵守来源可见范围，网页本地搜索也不应因此新增数据上报。

## 新后端迁移

[全站清单](backend/migration-map.md)按入口列出当前服务方、写入副作用和回退条件。[Go 与 PostgreSQL 试用](../backend/README.md)只用临时库。按[审查指南](backend/review.md)复验，记录合成样例与差异。

## 站点怎样运行

以下是公开仓库在 [848782f](https://github.com/ithtelab/swan-ui/commit/848782fde47fdaa5ded48e371983af5873862221) 的主要调用关系。箭头表示调用或读取方向，静态页面加载后按需要访问服务。

```mermaid
flowchart TB
  R["React 页面和五语路由"] --> S["静态 HTML 与浏览器交互"]
  S --> H["Node 服务入口 · server.mjs"]
  A["CLI / 编辑器 / MCP 客户端"] --> H
  H --> P["账号、社区和运营 · platform"]
  H --> C["可见资源与目录查询"]
  H --> T["创作工作台 · studio"]
  H --> I["AI HTTP / MCP"]
  I --> C
  P --> D["SQLite 账号库与运营库"]
  T --> D
  C --> L["内置目录和获准使用的资源"]
  T --> F["预览编译 · compile-service"]
  F --> B["浏览器沙盒 iframe"]
```

[前端构建](../liquid-glass/vite.config.ts)预渲染 HTML，浏览器接管交互。[Node 入口](../prototype/server.mjs)提供站点运行时服务。[接口清单](pilot/53.md)在本次核对时覆盖 **79 个 API 模板、3 个其他入口、148 个 action**。改动分发规则时可用下文命令重算。

## 按改动找入口

| 现象 | 建议阅读顺序 | 需要保持的行为 |
| --- | --- | --- |
| 新组件不见了 | [投稿工具](../tools/community.mjs) → [公开目录](../liquid-glass/src/site/collection/community.ts) → [展示与源码](../liquid-glass/src/site/collection/community-preview.tsx) | `components/` 里的投稿可单独预览，进入公开目录另行审核。保留上游许可和作者。 |
| 列表数量与详情不一致 | [组件库](../liquid-glass/src/site/collection/gallery.tsx) → [分页查询](../prototype/src/gallery-query.mjs) → [发布范围](../prototype/src/publication.mjs) → [推荐](../prototype/src/recommendations.mjs) | 先核对筛选范围和可见性。加载失败、没有匹配项和未获授权是不同状态。 |
| 收藏或账号切换异常 | [账号状态](../liquid-glass/src/site/account.tsx) → [服务入口](../prototype/server.mjs) → [账号生命周期](../prototype/src/member-life.mjs) | 旧响应不能更新新账号。收藏与浏览记录可能乱序完成。只用演示账号复现。 |
| 草稿丢失或版本冲突 | [编辑器](../liquid-glass/src/site/space/editor.tsx) → [临时副本](../liquid-glass/src/site/space/lab-draft.ts) → [持久化](../prototype/src/studio.mjs) | 区分本地编辑修订号和工作台保存版本。恢复副本前先核对所属账号、作品与基准版本。 |
| 编辑器能保存但无预览 | [编译调度](../prototype/src/compile-service.mjs) → [运行时](../prototype/src/studio-runtime.mjs) → [预览框](../liquid-glass/src/site/space/lab-frame.tsx) | 排队、编译和浏览器渲染分开验证。不能把投稿放进主站上下文执行。 |
| 社区、项目板或后台动作不对 | [平台组装](../prototype/src/platform.mjs) → [角色规则](../prototype/src/ops-roles.mjs) → [项目板](../prototype/src/project-boards.mjs) / [收件箱](../prototype/src/support.mjs) / [今日待办](../prototype/src/operations-center.mjs) | 界面负责解释可操作范围，服务端负责授权。切换角色、筛选或条目后核对迟到的请求。 |
| AI 客户端结果不一致 | [HTTP](../prototype/src/ai-api.mjs) / [MCP](../prototype/src/ai-mcp.mjs) → [目录](../prototype/src/ai-catalog.mjs) → [交付面板](../liquid-glass/src/site/ai-handoff/panel.tsx) → [客户端](../integrations/README.md) | 比较声明的参数、实际返回和本机库往返。网页公开来源与 AI 公开来源分开配置，后者必须是前者的子集。 |

> [!IMPORTANT]
> 贡献者使用 [本地演示](develop.md) 或内存数据库。主站的账号库、运营库与可选导入库用途不同。不要提交数据库、真实账号信息、外部素材或构建产物。演示交易只验证流程。

## 第三阶段分工

每个编号都链接到复现和验收步骤。表内是建议的首改位置，当前负责人以 Issue 的 **Assignees** 为准。请在空闲任务下单独评论 `/claim` 或 `认领`。看到自己后再开始，提交时写 `Closes #任务编号`。

| 方向 | 可并行的独立任务 | 协作边界 |
| --- | --- | --- |
| 保护用户输入 | [#136 旧草稿](https://github.com/ithtelab/swan-ui/issues/136) · [#137 收藏失效](https://github.com/ithtelab/swan-ui/issues/137) · [#139 标签与网址](https://github.com/ithtelab/swan-ui/issues/139) | 分别处理编辑器、账号组件和服务端作品字段。项目板已有独立任务。 |
| 服务端生命周期 | [#141 清理计时器](https://github.com/ithtelab/swan-ui/issues/141) · [#142 角色查询](https://github.com/ithtelab/swan-ui/issues/142) | 一个负责平台关闭，另一个负责响应组装。保留现有角色判定和接口。 |
| 跨端数据 | [#143 搜索来源](https://github.com/ithtelab/swan-ui/issues/143) · [#144 整页案例](https://github.com/ithtelab/swan-ui/issues/144) · [#147 个人库备份](https://github.com/ithtelab/swan-ui/issues/147) · [#148 检索词](https://github.com/ithtelab/swan-ui/issues/148) | 分别处理接口声明、面板字段、本地序列化和目录匹配。使用独立测试文件。 |
| 第一次贡献 | [#138 语言链接](https://github.com/ithtelab/swan-ui/issues/138) · [#145 前端测试发现](https://github.com/ithtelab/swan-ui/issues/145) · [#146 构建预览链接](https://github.com/ithtelab/swan-ui/issues/146) | 从工作台链接、PowerShell 检查或本地演示入口中任选一项。 |

如要同时修改相邻模块，先在原任务里说明文件和分工，尤其注意[第二阶段](https://github.com/ithtelab/swan-ui/milestone/1)还在审的 PR。新增测试优先单独建文件，避免共同编辑一个长测试文件。

## 已有试点能复用什么

- [Go 进展查询](pilot/53.md)和[目录对照](pilot/55.md)用于比较结果。[PostgreSQL 演练](pilot/56.md)使用合成数据。常规服务仍由 Node 与 SQLite 提供。
- [预览编译](pilot/54.md)默认在 Node 进程内，Worker 是可选模式。[权限对照](pilot/58.md)用于核对读取行为。改动前先看启用条件和回退步骤。
- [编辑器](pilot/59.md)有冲突恢复样例。[本地样式建议](pilot/60.md)用模拟器验证差异。[模拟分账](pilot/61.md)用于评审规则，没有启用真实支付。

## 开一个小 PR

按[开发指南](develop.md)安装依赖。在仓库根目录使用 Node.js 24，先运行改动对应的测试，再挑选下列检查。新增文件需先暂存，便于跟踪文件检查发现它们。

```sh
node tools/pilot/roadmap/routes.mjs
node --test tools/pilot/roadmap/*.test.mjs tools/pilot/gallery/*.test.mjs
node tools/repo-check.mjs
node tools/community.mjs check
```

说明哪个输入能复现、预期什么、改后观察到什么，并写出未测环境。前端改动参照[组件规范](design.md)，内容与来源参照[收录指南](content.md)，合并前由维护者复核。
