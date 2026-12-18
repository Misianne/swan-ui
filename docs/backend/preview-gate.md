[预览隔离](preview-isolation.md) · [编译器](../../backend/services/compiler/README.md) · [#347](https://github.com/ithtelab/swan-ui/issues/347) · **简体中文** · [English](preview-gate.en.md)

# 预览交付的离线验收

**受控环境尚未验收，外部编译、产物交付和脚本预览入口须保持禁用。** 本机测试只使用固定合成样例。[运行脚本](../../tools/pilot/preview-gate/run.mjs)不会读取线上状态、切换站点配置或部署服务。报告中的 `externalPreview` 表示放行决定，不能证明现有站点实际关闭了入口。

## 复跑

本机需有 Node.js 24、Go 1.26 及已缓存的 API 模块、按锁文件安装的 `backend/services/compiler` 和 `prototype` 依赖，以及 `python` 命令、Playwright 和配套的沙盒 Chromium。在仓库根目录运行。

```sh
node tools/pilot/preview-gate/run.mjs
```

脚本不接收参数，不安装依赖。Go 使用本地工具链，关闭模块代理、校验和服务及版本库下载。测试只使用内存库、临时文件、标准管道和回环临时端口。编译结果只作为文本检查。浏览器单独加载[两个固定页面](preview-isolation.md)，不会运行编译产物。

本机在 Windows、Node.js 24.16.0、Go 1.26.5、Python 3.12.10 和 Playwright 1.60.0 下得到以下结果。Go 只统计顶层测试。

```json
{"local":"passed","controlledEnvironment":"unverified","externalPreview":"blocked","goTests":15,"nodeTests":34,"chromium":"148.0.7778.96"}
```

退出码 0 只表示本机检查全部通过。额外参数、缺少编译器依赖、测试失败、跳过或缺少浏览器成功标记都会返回非零退出码，并在 `failedStage` 指出阶段。普通 Go 单测默认跳过需要 Node 编译依赖的联调项。专用脚本在测试子进程设置 `SWAN_PREVIEW_GATE_TEST=1`，逐项核对 Go 通过记录。此变量仅供测试使用。

## 验收范围

| 环节 | 本机核对内容 |
| --- | --- |
| 默认 Go 服务 | [平台默认路由](../../backend/apps/api/internal/pilot/preview_gate_test.go)的健康检查返回 200。试点预览、工作台预览和社区预览请求均返回 404。只有显式注册试点路由的内存处理器可接收此次编译请求。 |
| 排队与取消 | [Go 客户端](../../backend/apps/api/internal/compiler/client_test.go)允许一项执行、两项等待，5 秒预算包含等待时间。试点路由在读取源码前限制三项，超额返回 429。取消、超时、关闭后检查直接子进程退出，等待者得到明确结果。 |
| v1 编译 | [协议回归](../../backend/services/compiler/compiler.test.mjs)检查 1 MiB 源码、128 个文件、2 MiB 输入和 4 MiB 输出上限，以及外部模块和 CSS 资源拒绝。[调度测试](../../tools/pilot/preview-gate/queue.test.mjs)用可控任务和模拟时钟核对两个执行槽、等待超时和 30 秒上限。取消后须等原任务结束才能复用执行槽，迟到结果不交付。 |
| Go 交付 | [联调](../../backend/apps/api/internal/pilot/preview_gate_test.go)用真实 Node 编译器和内存授权表。编译成功后替换为同源码的新修订或撤权，旧请求均返回 404。撤权后重试不编译。复核不可用返回 503，恢复后只交付当前修订。错误正文仅含失败标记，响应禁止缓存。 |
| 多文件工作台 | [进程回归](../../backend/tools/fixture/studio-process.test.mjs)核对两个子进程、两个等待位、共用 15 秒预算、关闭和重启。独立[项目协议](../../backend/services/compiler/studio-protocol.test.mjs)限制输入 384 KiB、输出 8 MiB。两个协议的帧上限均不含换行。 |
| 共用编译与缓存 | [交付测试](../../tools/pilot/preview-gate/delivery.test.mjs)复用工作台、内存 SQLite 和真实编译子进程。三个草稿请求共用一次编译，只有有效会话收到结果。取消只结束该调用方的等待。公开作品逐个复核读者授权，缓存命中后重新发布相同源码或撤下作品都会阻止旧结果。 |
| 独立来源 | [浏览器演练](../../tools/pilot/preview-isolation/run.py)在两个回环地址检查主站合成 Cookie、预览请求无凭证、审核员点击前无帧、沙盒和 CSP、旧窗口消息、重试及卸载清理。 |

## 对外开放前仍需的证据

在拟使用的真实受控环境以固定合成任务逐项复验。记录构建版本、策略版本、配额、观察值、清理耗时和复核结论。只保留脱敏证据，排除源码、产物、标识令牌和会话。

1. **执行身份和出口**　核对独立低权限身份、只读任务输入、临时目录配额及无业务库凭证、宿主目录和控制套接字。确认系统网络策略默认拒绝外联、内网和元数据访问，只有受控渠道可提供登记资源。模块过滤和页面 CSP 只能覆盖各自层面。
2. **资源和回收**　记录整棵进程树的 CPU、内存、进程数和临时存储硬限制，以及外部截止时间。对正常结束、超限、取消、崩溃和服务关闭分别核对进程、监听、临时文件和配额回到基线，再验证新任务可用。进程内堆参数无法证明系统级约束。
3. **授权与站点隔离**　通过实际网关核对执行前和交付前的身份、授权与精确修订，覆盖排队、缓存、撤权及同内容重新发布。验证预览站在主站 Cookie 作用域外，代理不转发会话，未审作品必须明确启动，关闭后不保留帧和任务。

任一项缺失或失败时，保持相应外部入口关闭，停止新任务，回收在途任务并复核清理结果。禁止以旧缓存或主进程执行作为回退。完成整改后重跑本机和受控环境检查，分别记录结果。本机演练结束后无需更改站点配置。
