[天鹅 UI](../README.md)　/　**简体中文** · [English](develop.en.md)

# 在本机开发天鹅 UI

开发服务会同时启动前端和带模拟数据的 API。可以直接试用创作者工作台与管理后台，无需注册、配置邮件或导入数据库。

## 每次动工前

在仓库根目录使用 Node.js 24 和 Git 2.38 或更新版本。先确认 [Issue 已指派给你](actions.md)，再从最新主线新建任务分支。

```sh
git switch main
npm run sync
git switch -c feat/123-example
```

用实际任务编号和名称替换示例。继续已有任务时，直接在原分支运行 `npm run sync`。第一次推送使用 `git push -u origin HEAD`，以便下次同时检查同名远端分支。只有在确认 origin 指向自己的 Fork 或可写仓库后才推送。

| 命令 | 实际行为 |
| --- | --- |
| `npm run sync:check` | 只读查询官方 main。本地已有相关历史时显示落后提交数，历史不足时提示同步。 |
| `npm run sync` | 获取官方 main。本地 main 只做快进，功能分支先检查同名跟踪分支并预检冲突，必要时生成本地合并提交。锁文件变化时提示安装命令。不自动安装、推送、暂存或强制重置。 |
| `npm run dev` | 与 `node tools/dev.mjs` 相同。开发启动时异步检查，超时或离线可继续开发。 |

**旧克隆没有这些命令**　先保存工作，用 `git status` 确认干净，再运行以下一次性更新。该方式也适用于只有 Fork 的克隆。

```sh
git switch main
git fetch https://github.com/ithtelab/swan-ui.git main
git merge --ff-only FETCH_HEAD
```

**同步停下时**　检查 `git status` 和 `git branch -vv`。先提交或备份本地改动，包括未跟踪文件。浅克隆需先补齐历史。若本地 main 已分叉，请先保留自己的提交并人工核对差异。

功能分支与云端分叉时，先确认跟踪关系，运行 `git fetch` 和 `git merge '@{upstream}'`。与主线冲突时，在干净的功能分支执行上面的 fetch 命令，再执行 `git merge FETCH_HEAD`。逐项处理冲突并测试后用 `git add` 和 `git merge --continue` 完成，也可用 `git merge --abort` 取消正在进行的合并。最后重新执行 `npm run sync`，检查结果后再推送。已合并的旧分支无需继续同步。

## 首次启动

准备 Git、Node.js 24.16 或同系列更新版本、npm 和 pnpm 10.8.1。准备提交改动时，请先 [Fork 仓库](https://github.com/ithtelab/swan-ui/fork)，将下面的克隆地址换成自己的 Fork。

```sh
git clone https://github.com/ithtelab/swan-ui.git
cd swan-ui
npm ci --prefix prototype --ignore-scripts --no-audit --no-fund
pnpm --dir liquid-glass install --frozen-lockfile --ignore-scripts
node tools/dev.mjs
```

打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)，保留地址中的 `127.0.0.1`。开发代理会检查请求地址。如果端口 4173 已被占用，服务会停止启动，请先确认占用端口的程序。

以后在仓库根目录运行 `node tools/dev.mjs` 即可。前端支持热更新。修改[服务端](../prototype/src/)或[模拟数据](../prototype/demo/)后，按 `Ctrl+C` 停止服务，再重新运行这条命令。依赖锁文件变化后，重新执行对应的安装命令。

### 确认开发服务就绪

运行 `curl -i http://127.0.0.1:4173/api/health`。Windows PowerShell 也可用 `curl.exe`。返回 200 和 `{"ok":true}` 表示 Vite 正在监听、主要路由入口文件存在且非空、两个演示库可读。返回 503 时先检查启动日志、源码入口和临时目录。这个探针不会编译每个页面，修改后仍需实际打开对应路由。构建预览与生产服务继续核对静态页面、工作台和站点地图。

## 从一个页面开始

| 页面 | 修改位置 | 验证方法 |
| --- | --- | --- |
| [首页](http://127.0.0.1:4173/) | [路由](../liquid-glass/src/routes/) · [文案](../liquid-glass/src/site/home-copy.ts) · [样式](../liquid-glass/src/site/home.css) | 修改一处文案或样式，保存后看浏览器更新 |
| [组件库](http://127.0.0.1:4173/components) | [组件列表和详情](../liquid-glass/src/site/collection/) · [基础组件](../liquid-glass/src/components/liquid-glass/) | 试用筛选，打开详情，在预览中操作组件 |
| [社区](http://127.0.0.1:4173/community) | [社区和工作台](../liquid-glass/src/site/space/) | 打开模拟作品，查看作者主页和收藏夹 |
| [创作者工作台](http://127.0.0.1:4173/dashboard) | [工作台入口](../liquid-glass/src/site/space/workspace.tsx) | 点「体验创作者工作台」，查看收藏、投稿和模拟订单 |
| [管理后台](http://127.0.0.1:4173/admin) | [运营模块](../liquid-glass/src/site/ops/) | 点「以演示站长身份体验」，查看待审作品或调整公告 |

同一浏览器的普通标签页共用登录状态。要同时对照两个身份，可用普通窗口登录创作者，用隐私窗口登录站长。

## 数据与构建预览

前端和临时 API 都只监听本机。每次启动都会在独立的系统临时目录中生成模拟账号、订单、作品和统计，正常停止后清理。重启会重置数据。请勿输入真实资料。演示服务不读取已有账号或私有资源库，第三方资源列表为空属于正常现象。

开发时 Vite 按需渲染页面，默认只显示预置统计。要检查静态页面、访问统计或构建后的交互，先停止开发服务，再从仓库根目录运行以下命令。

```sh
pnpm --dir liquid-glass build:demo
node prototype/demo/admin.mjs
```

`build:demo` 仅在本次构建子进程中把公开来源指向 `http://127.0.0.1:4196`，不会修改当前终端环境变量，也不影响普通 `pnpm --dir liquid-glass build` 的默认值（`http://127.0.0.1:4186`）或显式 `SWAN_PUBLIC_ORIGIN`。

打开[构建预览](http://127.0.0.1:4196/)。两个模式使用各自的临时数据库，切换后请重新点击演示登录按钮。构建预览读取已有文件，修改前端后要重新构建并重启预览。两种演示模式都需要在未设置 `NODE_ENV=production` 的终端启动。

准备提交时，按[贡献指南](../CONTRIBUTING.md)选择相关测试，记录复查步骤和未验证项。
