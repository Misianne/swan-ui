[English](README.en.md)

# 代码差异对比器 · CodeDiff

逐行对比修改前后的文本，标出新增、删除行与新旧行号，支持并排与统一两种视图、在差异块之间跳转、折叠未修改的长段上下文，以及一键复制修改后的完整代码。适合代码评审、配置变更核对与文档版本对比。

## 试一下

在天鹅 UI 创作编辑器里**只导入 [src](src) 文件夹**，入口选 [index.tsx](src/index.tsx)。也可按[本地开发指南](../../docs/develop.md)安装锁定依赖，在仓库根目录运行 `node tools/community.mjs preview code-diff`，打开 `build/code-diff.html`。

1. 打开本地 `site.config.ts` 示例。视口宽度不超过 640 CSS px 时默认使用「统一」视图，更宽时默认使用「并排」视图。状态区显示差异块数和新增、删除行数，连续的未修改行可折叠。
2. 点「统一」查看单列内容和新旧行号，点「并排」左右对照。用「折叠未修改内容」开关切换折叠与全部展开。
3. 点「下一处」「上一处」在所有差异块间循环跳转：目标块左侧出现紫色竖条高亮，状态区通过 `aria-live="polite"` 播报「第 2 / N 处差异」并滚动到视野内。聚焦组件（或组件内任意按钮）后按 `N` / `P` 同样跳转。
4. 点击折叠条「展开 N 行未修改内容」显示被折叠的原文行，按钮变为「收起 N 行未修改内容」，可再次收起；用 Tab 能分别聚焦每个差异块（`tbody`）与折叠按钮。
5. 点「复制改后代码」复制完整的修改后文本（含被折叠的行）；浏览器限制剪贴板时提示「无法自动复制，请手动选择修改后代码」。
6. 切换视图或展开折叠段后，点工作台「重新运行」。示例会按当前视口宽度重新选择默认视图，开启折叠并清除当前差异块的选中状态。

### 边界复查

- 无差异文本：状态显示「没有差异」，上一处/下一处禁用，仍可查看全部行。
- 空文本：两侧都为空时显示空态提示；修改前（`before`）为空时为全新增，修改后（`after`）为空时为全删除。
- 混合换行：`\r\n`、`\r` 与 `\n` 都会按行拆分并输出为一致换行；文本末尾的单个换行不生成额外空行。
- 比较两份各 2,000 行的相同文本。只改中间一行时，应显示新增、删除各一行。只改首尾两行时，应出现近似提示，统计为新增、删除各 2,000 行。
- 超长单行：代码区内部横向滚动（`.swcd-scroll` 只横向滚动，自身是定位上下文），页面不出现横向滚动条；窄屏下并排视图可在代码区内横向查看两列，横滚后按 `N` / `P` 跳到短行会露出行号与内容。
- 同页双实例：各自维护视图模式、折叠状态、当前跳转位置与复制提示，按 `N` / `P` 只影响获得焦点的那个实例。

## 在页面中使用

保留 [src](src) 里三个文件的相对路径。只依赖 React，入口会引入 [style.css](src/style.css)。组件和演示不请求外部资源。

```tsx
import { CodeDiff } from './src'

export function Review() {
  return (
    <CodeDiff
      before={oldText}
      after={newText}
      beforeLabel="main"
      afterLabel="feat/diff"
      collapseUnchanged
      contextLines={3}
    />
  )
}
```

具名导出 `CodeDiff`、`CodeDiffProps`、`CodeDiffMode`、`DiffLine`、`DiffBlock`、`MAX_LCS_CELLS`；默认导出无参 `Demo`，自带本地示例文本、折叠开关和演示布局。

| 属性 | 类型和约定 |
| --- | --- |
| `before` / `after` | 修改前 / 修改后的文本，缺省为空字符串。按 `\r\n`、`\r`、`\n` 拆行，末尾单个换行不产生额外空行。 |
| `beforeLabel` / `afterLabel` | 左右两侧标题或统一视图的列名，默认「修改前」「修改后」。 |
| `mode` | 受控视图，可选 `'split'`（并排）或 `'unified'`（统一）。点击另一种模式只触发 `onModeChange`，父组件更新 `mode` 后视图才改变。 |
| `defaultMode` | 非受控视图的初始值，可选 `'split'` 或 `'unified'`。显式指定后，各种屏宽都使用该初始值，用户仍可切换。 |
| `onModeChange` | `(mode: CodeDiffMode) => void`，用户切换并排/统一视图时发出目标模式。 |
| `collapseUnchanged` | 是否折叠较长的未修改段，默认 `true`。为 `false` 时显示全部行，不出现折叠按钮。 |
| `contextLines` | 折叠时每处差异前后保留的未修改行数，默认 3，范围 0–20，非有限值按 3、越界取最近边界。 |
| `label` | 可选标题与区域无障碍名称，默认「代码差异对比」。同页多实例请使用不同标题。 |

同时省略 `mode` 和 `defaultMode` 时，服务端和客户端首次渲染都使用并排视图。挂载后，组件只检查一次视口宽度。若宽度不超过 640 CSS px 且用户尚未切换视图，组件会切到统一视图。之后调整窗口大小会保留当前视图。

### 精确比对与近似结果

组件先保留两端连续相同的行。设剩余部分分别有 `n` 和 `m` 行。若一侧为空，另一侧的行全部记为新增或删除，结果仍然精确。

- 当 `0 < n × m ≤ 1,500,000` 时，组件用最长公共子序列（LCS）匹配中间的行。`MAX_LCS_CELLS` 限制填表时比较的行对数。计入边界行和边界列，实际分配的表有 `(n + 1) × (m + 1)` 个单元格。
- 当 `n × m > 1,500,000` 时，状态区提示结果为近似。中间的旧行全部计为删除，新行全部计为新增，其间相同的行也会计入统计。复制功能仍会复制完整的修改后文本。

这个上限只约束 LCS 填表的工作量。比较很长的行或渲染大量行仍可能耗时。

### 折叠与重置

每处差异的前后各保留最多 `contextLines` 行未修改内容。其余连续的未修改行折叠成一个可展开的按钮。折叠不会改变差异块统计或复制内容。

当 `before` / `after` 改变时，展开状态、当前差异块与复制提示恢复初始；`collapseUnchanged` 或 `contextLines` 改变时也会清空展开状态。

## 操作与复查

- 根容器为可聚焦 `region`，内部 `table` 带 `caption` 与列标题；新增/删除行的标记列通过 `aria-hidden` 隐藏符号并附带读屏文字（「新增」「删除」），每个差异块 `tbody` 可聚焦且有 `aria-label`（第几处差异、删除/新增行数）。
- 状态区 `role="status" aria-live="polite" aria-atomic="true"` 播报「共 N 处差异」「第 2 / N 处差异」「没有差异」「没有可对比的内容」；复制结果使用另一个 `role="status"`。
- 触屏（`pointer: coarse`）下所有按钮、折叠条与模式切换至少 44 × 44 CSS px；桌面常规按钮高 40px；焦点环 2px 完整可见。`prefers-reduced-motion: reduce` 下关闭过渡与按压缩放，差异跳转改为瞬时滚动。
- 样式全部限定在 `.swan-code-diff` 下并带 `--swcd-*` 变量；浅色/深色分别提供新增/删除底色与文字，正文对比度满足 4.5:1。
- 复制通过临时只读 `textarea` 与 `document.execCommand('copy')` 完成，不访问 `navigator.clipboard`；失败时保留提示并恢复原焦点。
- 代码块横向滚动限定在 `.swcd-scroll` 内部，页面不出现横向溢出；320px 宽度下工具条自动换行。

在仓库根目录运行：

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview code-diff
pnpm --dir liquid-glass exec tsc --noEmit -p ../tools/components.tsconfig.json
```

按 320 / 378 / 390 / 768 / 1440 CSS px 及 200% 缩放检查浅色与深色模式，再在工作台导入 `src/` 并点「重新运行」确认初始状态。

## 来源和许可

lmy-0311 原创组件、差异算法与界面，采用 MIT 许可。不包含第三方图片、字体或外部接口。
