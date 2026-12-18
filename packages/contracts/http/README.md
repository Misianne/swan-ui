# HTTP 接口基线

[English](README.en.md) · [路由母清单](../../../docs/pilot/53.md) · [JSON 索引](index.v1.json) · [OpenAPI 3.1](openapi.v1.json)

在仓库根目录使用 Node.js 24.16 或更新的 24.x 版本，按[贡献说明](../../../CONTRIBUTING.md)安装 `prototype` 和 `liquid-glass` 的锁定依赖。

```sh
node tools/pilot/roadmap/routes.mjs
node tools/pilot/roadmap/contract.mjs --print
node tools/pilot/roadmap/contract.mjs --check
node --test "tools/pilot/roadmap/*.test.mjs"
```

`--print` 向标准输出写 JSON。默认的 `--check` 对照已审索引字节及 OpenAPI 的路径、方法、权限和响应状态。有差异时退出码非零。可用 `--check <文件>` 检查另一份索引。以上命令不改仓库文件。检查本身无需启动服务。

## 索引 v1

[生成器](../../../tools/pilot/roadmap/contract.mjs) 读取 [routes 和 checkRoutes()](../../../tools/pilot/roadmap/routes.mjs)。当前 `counts` 由母清单计算，含 79 个 API 路径模板、3 个其他入口、148 个按路径计数的 action。路径、方法和 action 按字符排序，状态码按数值升序，UTF-8 编码，行尾为 LF。版本号标识索引格式。

- `auth` 保留原权限栏。后台的 `permissions` 按方法列出[权限函数](../../../prototype/src/ops-roles.mjs)的默认结果，`actionPermissions` 只列 PATCH 例外。会话、归属、额外角色检查及演示开关等条件见母清单。
- `statuses` 只含表中已记录的状态，可能包含不支持的方法返回值。通用错误、按方法区分的正文和业务条件需另行验证。`module` 沿用清单的模块名。
- `/mcp` 保留 JSON-RPC 入口。MCP 和预览素材只在索引内列出。

## 已验证的范围

[HTTP 测试](../../../tools/pilot/roadmap/contract-http.test.mjs) 在随机回环端口启动[原 Node 服务](../../../prototype/server.mjs)，使用内存数据库、临时文件和合成请求。逐个检查规范中的状态、媒体类型、缓存头和响应正文，使用锁定的 Zod 依赖检查 JSON Schema 和示例。

| 操作 | 已验证行为 |
| --- | --- |
| GET `/api/roadmap` | 保留顺序和名称，仅返回 name、status。JSON 解析失败为 500，缺文件或内容无效为 503。其他方法返回 404。 |
| GET、HEAD `/api/health` | GET 返回 200 与 ok 为真，或 503 与 ok 为假。HEAD 状态相同，无正文。 |
| GET `/api/gallery` | 分页及边界、无效参数 400、来源限制 403。关键词搜索留在浏览器。 |

三个入口都核验 Host 拒绝时的 403。OpenAPI 的 `x-unverified` 标出未通过合成请求核验的导入条目、创作者条目详情与非空刷新间隔。示例不保存请求、真实标识或账号数据。这里未验证线上配置、压缩、外部资源或其余入口的响应正文。

## 审阅变更

先核对分发代码和母清单，检查报告中的路径与字段。涉及上述操作时手动复核 OpenAPI 及样例。确认差异后显式执行以下命令，仅重写索引，再复跑上面的检查和测试。

```sh
node tools/pilot/roadmap/contract.mjs --update
```

[差异测试](../../../tools/pilot/roadmap/contract.test.mjs) 使用临时副本模拟缺项和新增接口。回退时一并还原对应的清单、索引、规范和测试。本工具未接入请求分发。
