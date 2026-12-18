[English](README.en.md)

# 代码差异对比器 · CodeDiff

逐行对比修改前后的文本，标出新增、删除行与新旧行号，支持并排与统一两种视图、在差异块之间跳转、折叠未修改的长段上下文，以及一键复制修改后的完整代码。适合代码评审、配置变更核对与文档版本对比。

## 试一下

在天鹅 UI 创作编辑器里**只导入 [src](src) 文件夹**，入口选 [index.tsx](src/index.tsx)。也可按[本地开发指南](../../docs/develop.md)安装锁定依赖，在仓库根目录运行 `node tools/community.mjs preview code-diff`，打开 `build/code-diff.html`。

1. 初始为「并排」视图，展示 `site.config.ts` 的本地示例：多处新增/删除行高亮，状态区显示「共 N 处差异」与 `+新增 / −删除` 统计；未修改的长段上下文折叠成一条「展开 N 行未修改内容」按钮。
2. 点「统一」切为单列视图（旧行号、新行号、标记、内容），再点「并排」切回；点「折叠未修改内容」演示开关可切换折叠与全部展开。
3. 点「下一处」「上一处」在所有差异块间循环跳转：目标块左侧出现紫色竖条高亮，状态区通过 `aria-live="polite"` 播报「第 2 / N 处差异」并滚动到视野内。聚焦组件（或组件内任意按钮）后按 `N` / `P` 同样跳转。
4. 点击折叠条「展开 N 行未修改内容」显示被折叠的原文行，按钮变为「收起 N 行未修改内容」，可再次收起；用 Tab 能分别聚焦每个差异块（`tbody`）与折叠按钮。
5. 点「复制改后代码」复制完整的修改后文本（含被折叠的行）；浏览器限制剪贴板时提示「无法自动复制，请手动选择修改后代码」。
6. 把组件切换为统一视图或折叠状态后再点工作台「重新运行」，应回到初始并排视图、折叠开启、无当前差异块。

### 边界复查

- 无差异文本：状态显示「没有差异」，上一处/下一处禁用，仍可查看全部行。
- 空文本：两侧都为空时显示空态提示；修改前（`before`）为空时为全新增，修改后（`after`）为空时为全删除。
- 混合换行：`\r\n`、`\r` 与 `\n` 都会按行拆分并输出为一致换行；文本末尾的单个换行不生成额外空行。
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
      defaultMode="split"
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
| `mode` / `defaultMode` | 视图模式：`'split'` 并排或 `'unified'` 统一。省略 `defaultMode` 时宽屏默认 `'split'`、视口窄于 640px 默认 `'unified'`（只在首次挂载时判断；显式传入的 `defaultMode` 始终生效）。传入 `mode` 时为受控，点击模式按钮只触发 `onModeChange`，显示以 `mode` 为准，窄屏默认值不会覆盖它。 |
| `onModeChange` | `(mode: CodeDiffMode) => void`，用户切换并排/统一视图时发出目标模式。 |
| `collapseUnchanged` | 是否折叠较长的未修改段，默认 `true`。为 `false` 时显示全部行，不出现折叠按钮。 |
| `contextLines` | 折叠时每处差异前后保留的未修改行数，默认 3，范围 0–20，非有限值按 3、越界取最近边界。 |
| `label` | 可选标题与区域无障碍名称，默认「代码差异对比」。同页多实例请使用不同标题。 |

差异算法先去掉相同前缀与后缀，再对中间部分做 LCS（最长公共子序列）得到删除/新增/相等行；为避免卡住主线程，LCS 表规模限制为 1,500,000 个单元格（`MAX_LCS_CELLS`），超过时中间部分改为「整段删除 + 整段新增」并在状态区提示结果为近似。折叠规则：首段未修改只保留靠近第一处差异的 `contextLines` 行，尾段只保留靠近最后一处差异的 `contextLines` 行，中间未修改段在差异两侧各保留 `contextLines` 行；其余整段折叠为一个可展开的按钮。被折叠行不计入当前可见差异行，但始终参与复制与差异块计算。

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
