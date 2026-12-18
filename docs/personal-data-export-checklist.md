# 个人数据导出目录与隐私说明核对清单

> **范围与免责声明**：本清单基于天鹅 UI 开源代码实现与一次性隔离演示站点实测整理，用于帮助用户与运营方核对导出文件结构、界面告知与隐私说明的一致性，**不构成法律意见，亦不代替站点实际运营方履行适用地区的合规审查或法务结论**。

## 一、核对入口与复现步骤

- **界面入口**：工作台「账号与安全」→ **「导出个人数据」**（英文界面为 **Export personal data**），触发 `POST /api/account`（`{ action: "export", password }`），对应服务端 `prototype/src/member-life.mjs`（`dataExport`）与前端 `liquid-glass/src/site/space/security.tsx`。
- **一次性站点复现步骤（全合成数据，未提交任何导出物）**：
  1. 启动隔离临时数据库，注册临时站长与一次性演示作者账号（并另建一个无工作台操作的全新空账号作对照）。
  2. 演示作者提交 1 件合成 HTML 作品，由临时站长审核通过并公开。
  3. 演示作者在工作台执行：收藏 1 个内置组件（`saved`）；创建 1 个私有项目板（`projectBoards`）；在「作品集与主题合集」分别创建 1 个公开个人作品集与 1 个隐藏个人作品集（各收录上述本人已公开合成作品，`publicCollections` 及 `items`）；提交 1 条一般反馈（`feedback` 及首条 `notes`）。
  4. 调用「导出个人数据」接口，仅记录键名、类型、时间格式与数量，测试结束后销毁临时库。
- **本次合成样本实测数量**：
  - `saved`：`1`
  - `publicCollections`：`2`（公开 1 个 + 隐藏 1 个，各含 `items`：`1`，条目合计 `2`）
  - `projectBoards`：`1`
  - `feedback`：`1`（含 `notes`：`1`）
  - `works`：`1`
- **文件格式与编码**：
  - 默认下载文件名：`swan-ui-data.json`
  - MIME 类型与编码：`application/json`（浏览器 `Blob` 默认 UTF-8，无 BOM，2 空格缩进 JSON）
  - 时间格式：`exported` 为 ISO-8601 UTC 字符串格式（`YYYY-MM-DDTHH:mm:ss.sssZ`）；子记录中的 `created`、`updated`、`sent`、`opened`、`since`、`closed`、`paid`、`ends`、`returned`、`decided`、`published` 为 Unix 毫秒时间戳。

## 二、服务端导出顶层目录核对

> 说明：本次含工作台记录的样本导出共 **32 个顶层键**（仅适用于本次样本）；未发生收藏夹/足迹等工作台写入的全新空账号导出为 **31 个顶层键**（不包含 `_desk`）。

| 分类 | 导出键名 | 类型 / 形态 | 用户可理解含义 | 是否含敏感凭据 |
| --- | --- | --- | --- | --- |
| 账号与同意 | `name`、`exported`、`address`、`verified`、`policy`、`consent`、`sessions` | 字符串 / 对象 / 数值 / `null` | 用户名、导出时间（ISO-8601 UTC）、绑定邮箱及验证时间、当前站点隐私政策摘要、用户最近同意记录、当前有效会话数 | 否（不含密码哈希、盐值、会话令牌或恢复码原文） |
| 收藏与工作台状态 | `saved`、`recent`、`resources`、`preferences`、`_desk`（按需出现） | 数组 / 对象 | 已收藏条目 ID、最近浏览足迹（最多 50 条）、工作台资源列表、显示偏好；新账号可能没有 `_desk`，有写入时 `_desk` 包含收藏夹（`folders`）、收藏与浏览时间记录（`savedAt`、`recentAt`）及足迹暂停标记（`paused`） | 否（注：`_desk` 为内部字段名，建议在用户文档中说明） |
| 个人主页与合集 | `profile`、`profileGrowth`、`albums`、`publicCollections` | 对象或 `null` / 数组 | 公开昵称、简介、主页链接、主题、头像（WebP Data URL）、主页排版/置顶/技能/外链、个人画册与「作品集与主题合集」（每项含 `visibility`、`state`、`items` 等） | 否 |
| 项目板 | `projectBoards` | 数组（含 `sections`、`items`） | 用户创建的项目板、分区及挂载的资源与备注 | 否 |
| 社区互动与活动 | `comments`、`likes`、`commentReports`、`challenges`、`challengeEntries`、`following`、`followers` | 数组 | 评论、点赞、评论举报、发起或参与的挑战、关注与粉丝列表 | 否 |
| 创作与消息 | `works`、`messages`、`badge` | 数组 / 对象或 `null` | 投稿作品（含摘要、代码、状态与审核理由）、站内通知消息、设计师认证申请状态 | 否 |
| 申诉与反馈 | `tickets`、`feedback` | 数组（`tickets` 含 `timeline`；`feedback` 含 `notes`） | 版权/隐私/申诉工单及完整时间线、一般反馈与双方对话记录 | 否 |
| 演示交易与结算 | `orders`、`sales`、`settlements` | 数组 | 演示环境买家订单、卖家记录与结算申请（真实交易未启用） | 否 |

### 作品与合集状态区分（待审 / 隐藏 / 公开）

- **公开（`published` + `visibility: "public"`）**：作品已通过审核且未下架，公开合集对所有访客可见，并可作为公开作品被收录进「作品集与主题合集」。
- **隐藏（`visibility: "hidden"` 或作品被下架）**：作者设为隐藏的合集或被运营下架的内容不再对公众展示，但本人导出个人数据时仍完整包含在 `publicCollections` / `works` 中并带有对应 `visibility` / 状态字段。
- **待审（`status: "pending"`）**：尚未通过审核的投稿或待核验状态不会对外公开，也不可被收录进公开作品集，但会保留在作者本人的 `works` 导出记录中。

## 三、界面告知、取消与错误处理核对

| 场景 | 公开说明与代码实现 | 实测结果 |
| --- | --- | --- |
| 导出前身份确认 | 点击「导出个人数据 / Export personal data」打开对话框，要求输入当前密码并经服务端 `prove()` 校验 | 通过；未输入密码无法提交 |
| 提交前取消 | 在弹窗中点击取消或关闭按钮直接关闭对话框，不发起 `/api/account` 请求，不触发下载 | 通过 |
| 接口失败（密码错误 / 网络或服务异常） | `useTask` 捕获 `ApiIssue` 或网络异常，在弹窗内以 `role="alert"` 展示错误且不触发下载：中文页优先显示服务端错误（如 `当前密码不正确。`）；英文页统一回退显示 `words('en').failed`（页面文案为 `"Something went wrong. Try again."`） | 通过（实测密码错误返回 HTTP `403`） |
| 浏览器或磁盘下载失败 | 前端通过临时 `Blob` URL 与 `a.click()` 触发浏览器原生下载，无法捕获浏览器拦截下载、权限拒绝或磁盘满等系统级写入失败，**当前无站内提示** | 已核对（当前无站内提示） |
| 隐私政策与本地存储边界 | `legal.tsx` 与 `deploy/P0上线保障.md` 说明了会话 Cookie、浏览器本地存储、90 天匿名统计、24 小时注销冷静期、去标识化财务保留与个人数据请求渠道；主题、语言、推荐偏好与 AI 本机库仅存在浏览器 `localStorage`，**不包含在服务端 `swan-ui-data.json` 中** | 一致 |

## 四、未测类别与限制说明

本次已端到端实测全新空账号对比、收藏（`saved`）、项目板（`projectBoards`）、含本人已公开合成作品的公开与隐藏合集（`publicCollections` 及 `items`）、作品（`works`）、反馈（`feedback` 及 `notes`）及错误密码分支；以下类别仅核对源码字段，未在本次一次性站点中造全流程前置数据：

1. 已绑定并验证邮箱后的 `address` / `verified` 实值导出（需启用 SMTP 或模拟投递）。
2. 带自定义头像与通栏封面的 `profile` / `profileGrowth`（WebP 编码体积与大文件下载体验）。
3. 社区评论/点赞/举报（`comments`、`likes`、`commentReports`）与挑战（`challenges`、`challengeEntries`）。
4. 已裁定版权/隐私工单 `tickets`、设计师认证 `badge` 与演示订单/结算（`orders`、`sales`、`settlements`）。
5. 浏览器拦截下载或磁盘满时的真实客户端表现（当前 `a.click()` 无站内错误捕获）。
