[天鹅 UI](README.md)　/　**简体中文** · [English](CONTRIBUTING.en.md)

# 和我们一起做天鹅 UI

首页、库与搜索、社区、工作台、后台、API、文案、翻译、案例和开发工具都欢迎贡献。你可以从一次实际使用中的不便开始。

## 先认领，再动工

查看[自动认领和 PR 检查说明](docs/actions.md)，了解抢到同一任务、机器人未回复或 CI 失败时该怎么做。

**每次改动都要先认领本仓库的 Issue。** 改错字、修链接、补译文和调整已有组件也一样。维护者遵守同一流程。

1. **查重。** 搜索[开放的 Issue](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen) 和[进行中的 PR](https://github.com/ithtelab/swan-ui/pulls)。有人在做时，先在原任务下协调分工。
2. **选任务。** 优先选 [`ready` 任务](https://github.com/ithtelab/swan-ui/issues?q=is%3Aissue+is%3Aopen+label%3Aready)。没有对应任务就[新建 Issue](https://github.com/ithtelab/swan-ui/issues/new/choose)，写清范围和验收步骤。自己新建的任务即使没有标签也能认领。
3. **评论认领。** 在开放的 Issue 下单独评论 `/claim` 或 `认领`。GitHub Actions 会把无人负责的任务自动指派给最先认领的人，并标为 `claimed`。已有指派保持不变。**在 Assignees 里看到自己即可动工或开草稿 PR。** 自动指派失败时，请在原任务下联系维护者。

> **指令格式**　整条评论只写一条指令，首尾可留空白。负责范围、第一步等说明请另发评论。

要退出，单独评论 `/unclaim` 或 `释放`。这只会移除你自己的指派，最后一人退出后才恢复 `ready`。

连续 7 天没有进展时，维护者会先询问。确认让出或再过 3 天没有回应后，维护者会移除该指派，保留原讨论和已完成的工作。

## 新建 Issue 时选用哪个模板

- [站点与内容](https://github.com/ithtelab/swan-ui/issues/new?template=site.yml)　适用于小修、功能、文档、翻译和工具。写明页面、目标用户和预期变化。页脚「改进本页」可定位源码。涉及 API、数据库、付费权限或审核流程时，说明兼容和回退办法。
- [问题报告](https://github.com/ithtelab/swan-ui/issues/new?template=bug.yml)　列出复现步骤、实际与预期结果。含个人信息的反馈走站内私密渠道。不要公开账号、日志原件或密钥。
- [新组件提案](https://github.com/ithtelab/swan-ui/issues/new?template=component.yml)　阅读[组件设计与验收](docs/design.md)，说明现有实现的不足，填写与目录名一致的 `slug`。

推荐外部作品请按[内容指南](docs/content.md)提交一条公开来源记录，附作者、自写说明和原始网址。

## 检索已有实现

用 Node.js 24.16 或更新的 24.x 版本即可检索公开目录、检查元数据，无需账号。

```sh
node tools/community.mjs find "登录"
node tools/community.mjs find "slider"
node tools/community.mjs find "https://www.w3.org/WAI/ARIA/apg/patterns/slider/"
node tools/community.mjs check
```

| 遇到的情况 | 推荐做法 |
| --- | --- |
| 只有布局、颜色、尺寸或文案不同 | 给原实现补用法、参数或变体 |
| 相同用户任务，交互状态缺了一步 | 改进原页面及测试，保留原地址、组件 ID 和旧接口 |
| 同一外部资源的不同推广链接 | 纠正已有记录，保留一个公开原址 |
| 已有人在做 | 到原 Issue 说明能否分担移动布局、翻译、用例或复测 |
| 交互模型或用户目标确实不同 | 列出最接近的实现、缺口和独立验收条件，提出新方案 |

## 开发与提交

1. [Fork 仓库](https://github.com/ithtelab/swan-ui/fork)，克隆自己的 Fork。按[本地开发说明](docs/develop.md)安装锁定依赖并启动模拟站点。前端在 `liquid-glass` 用 pnpm，现站服务在 `prototype` 用 npm。新后端单独按[启动指南](backend/README.md)安装。
2. 在根目录的 `main` 上运行 `npm run sync`，成功后新建分支。继续已有 PR 时，在原分支运行同一命令。见[旧克隆更新与冲突处理](docs/develop.md)。一个 PR 解决一个用户问题，避免夹带格式化、依赖更新或无关页面。
3. 公共页面支持中、英、日、韩、土耳其语。改已有译文可只改正确的语言文件，新增界面文案须补齐五种语言。运营后台使用中文。沿用站内主题、控件、焦点和滚动条。不要直接覆盖上游玻璃引擎，参见[上游更新](deploy/上游更新.md)。
4. 交互改动用 320、390、768、1440 像素宽度复核。检查浅色、暗色、键盘、触屏、减少动态效果、加载失败和空结果。用合成数据附上前后截图。纯文字修改可只附路径和改前改后对照。
5. 用 `git add` 选择本次文件。运行下方适用的检查，写清哪些未测。通过 Fork 向 `ithtelab/swan-ui:main` 提交 PR，由维护者审核后合并。提交说明以简体中文为主，也欢迎用英文说明，维护者会在合并时整理为中文。

**每个 PR 都必须在[描述](.github/pull_request_template.md)中关联本仓库仍开放且指派给 PR 作者的 Issue。** 用 `Closes #123` 在合并时关闭任务，或用 `Refs #123` 保持开放。请换成实际编号。协作检查最多核对前 12 个不同的关联编号。

每个新增组件都要关联对应的开放提案，提案中的 `slug` 应与组件目录名一致。一次新增多个组件时，建议分开提 PR，或逐一关联提案。

### 复查后端与全站迁移

先查[当前服务方和回退条件](docs/backend/migration-map.md)，按[审查指南](docs/backend/review.md)留下可复现的证据。改动 `backend/` 时从根目录运行 `node backend/tools/check.mjs`。只允许提交[受审的结构迁移和命名查询](docs/backend/sql-review.md)。生产配置、数据库、私稿与运行日志请留在仓库之外。

### 在仓库根目录检查改动

```sh
node tools/repo-check.mjs
node tools/community.mjs check
node tools/community.mjs compile
node --test tools/*.test.mjs
node --test "liquid-glass/tests/*.test.mjs"
pnpm --dir liquid-glass build
pnpm --dir liquid-glass exec tsc --noEmit
pnpm --dir liquid-glass exec tsc --noEmit -p ../tools/components.tsconfig.json
node liquid-glass/scripts/file-build.mjs
npm --prefix prototype test
```

`repo-check` 检查 Git 暂存内容与手册相对链接。请另用 `git diff --cached` 人工检查正文。不要上传环境文件、运行库、真实数据、私人截图、未获许可的素材或构建包。

## 贡献组件时

复制[章节进度条的目录结构](components/step-scrubber)，给新工程使用独立的短横线英文目录名。每个目录包含 `README.md`、`component.json` 和 `src/`，可另附 `README.en.md`。请用 [manifest 实例](components/step-scrubber/component.json)为起点，分类使用[站内分类键](liquid-glass/src/site/collection/classify.ts)，作者填公开署名。确认已阅读 [MIT](components/LICENSE) 和[设计规范](docs/design.md)。

```sh
node tools/community.mjs preview step-scrubber
```

打开生成的 `build/step-scrubber.html` 复查，或向工作台导入 `build/step-scrubber.swan.json`。预览由工作台编译器在受限 iframe 中运行，先阅读未知代码。只提交源文件。

仓库示例与公开目录分开审核。要在站点组件库上线，需在 PR 中明确提出，并一并补上五语标题、预览、来源、搜索词和相关组件。参考 [community.ts](liquid-glass/src/site/collection/community.ts)、[community-preview.tsx](liquid-glass/src/site/collection/community-preview.tsx) 和 [AI 目录](prototype/src/ai-catalog.mjs)。只有兼容、授权和审核确认后才接入站内，不自动执行所有投稿。

## 合并前由谁确认

- **自动检查**。[工作流](.github/workflows/contributions.yml)核对文件、组件与来源元数据、编译、类型、上游一致性、构建及测试。[公开目录工具](tools/community.mjs)会拒绝归一化后相同的标识、名称或标题、相同的规范化来源网址，以及处理换行和首尾空白后完全相同的组件入口代码。相似条目只提示人工复核。工具不访问投稿网址，也不读取线上私有数据。
- **跨 PR 冲突**。[协作检查](tools/pull-request.mjs)分页核对所有开放 PR，包含草稿。发现相同任务会提示对照改动，读取不完整或超时时需要人工补查。若两个 PR 都新增同一 `components/<slug>/` 目录或同一路径的 `content/sources/*.json`，后开的 PR 检查失败，先开的收到提醒。普通文件交叉修改只提醒。请联系对方协调分工，保留一份新增记录。仍需人工核对同义需求、未比对的分支以及不同地址指向同一项目的情况。
- **谁审 PR**　[ithtelab](https://github.com/ithtelab) 是[全站维护者](.github/CODEOWNERS)。维护者使用 Codex 复查改动、核对来源与许可、运行测试、处理冲突并整合 PR。审核意见和合并操作由维护者账号发出。更新代码请推送到原 PR，维护者会复核新版本。
- **合并条件**　伙伴提交的 PR 需要维护者批准，检查全部通过、讨论解决后再合并。维护者自己的 PR 同样要通过检查。涉及授权范围、真实资金、用户数据处理或正式上线的变更，由站点负责人单独确认。合并不会自动部署。
- **授权边界** 投稿请阅读[仓库许可](LICENSE)和[第三方声明](THIRD_PARTY_NOTICES.md)。贡献者保留著作权。原创组件按 MIT 投稿，已有许可的目录沿用对应许可。其他改动授权天鹅 UI 在本项目及公开仓库中使用、修改、托管和分发。第三方内容要有明确来源及可分发依据。

如果只想提供设计意见，欢迎留一条带页面路径和期望结果的建议。无需提交代码，也无需接触站点管理权限。
