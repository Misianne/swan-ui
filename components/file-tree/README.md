[天鹅 UI](../../README.md)　/　**简体中文** · [English](README.en.md)

# File Tree · 交互式文件树

在编辑器侧栏或项目说明页中浏览多级目录。搜索会展开匹配的路径，选中文件后可查看摘要与代码片段。组件由 Misianne 原创，采用 [MIT 许可](../LICENSE)，仅依赖 React。示例使用本地模拟数据，不读取设备文件，也不发起网络请求。

## 运行示例

在天鹅 UI 创作编辑器中导入 `src` 文件夹，选择 [index.tsx](src/index.tsx) 为入口。默认导出的 `Demo` 无需参数，样式从同目录的 [style.css](src/style.css) 引入。

也可以在仓库根目录运行以下命令生成本地预览：

```sh
node tools/community.mjs preview file-tree
```

打开生成的 `build/file-tree.html` 即可试用，或将 `build/file-tree.swan.json` 导入工作台。

## 接入自己的目录数据

保留 `src/` 中的三个文件，在与该文件夹同级的文件中导入 `FileTree`。入口同时导出 `FileTreeProps` 和 `FileNode` 类型。每个节点的 `id` 在整棵树中应保持唯一且稳定。

```tsx
import { FileTree, type FileNode } from './src/index'

const nodes: FileNode[] = [{
  id: 'src', name: 'src', kind: 'folder',
  children: [{
    id: 'state', name: 'calendar-range-state-manager.tsx',
    kind: 'file', language: 'TypeScript', snippet: 'export const days = 7',
  }],
}]

export default function ProjectFiles() {
  return <FileTree nodes={nodes} defaultExpandedIds={['src']} />
}
```

传入 `selectedId`、`expandedIds` 或 `query` 时，由调用方在相应回调中更新该值。省略时由组件自行管理。

当外部更新收起了当前聚焦的文件所在目录，焦点会回到最近仍可见的父目录，已选文件和预览路径保持不变。如果焦点已移到搜索框或树外控件，更新不会把它拉回文件树。

| 属性 | 说明 |
| --- | --- |
| `nodes` | 必填的 `readonly FileNode[]`。每项包含 `id`、`name` 和 `kind`（`file` 或 `folder`），可选 `children`、`size`、`language`、`summary` 和 `snippet` |
| `selectedId` / `defaultSelectedId` | 受控或初始选中的节点 ID，默认 `null` |
| `onSelect(id, node)` | 点击或用 Enter、空格选中节点时触发。即使正在筛选，回调也接收原始节点及其全部子项 |
| `expandedIds` / `defaultExpandedIds` | 受控或初始展开的目录 ID 数组，默认 `[]` |
| `onExpandedChange(ids)` | 目录展开/收起状态变化时触发 |
| `query` / `onQueryChange(query)` | 搜索词默认为空字符串。输入或清空筛选时回调接收新文本 |
| `showSearch` / `showPreview` | 是否显示顶部筛选框与右侧摘要预览面板，默认均为 `true` |
| `disabled` | 是否禁用全部交互，默认 `false` |
| `label` | 树形控件的无障碍标题，默认 `'交互式文件树'` |

## 操作与检查

1. 将上例放进 320px 宽的容器。用 Tab 进入文件树，按 End 聚焦文件，再把树面板横向滚到最右，确认可以查看文件名末尾。按 Home 后应看见首行的展开箭头和 `src`。按 ↓ 返回文件，名称开头应可见。树面板可独立横滚，页面宽度保持不变。
2. 在默认示例中搜索 `tokens`，聚焦 `docs` 后按 ← 折叠，按 → 展开，再按 → 进入首个子项。按 Enter 后预览应显示 `docs / theme-tokens.json`，点「全部折叠」后路径仍完整。点「清空」后焦点应回到搜索框。
3. 用 ↑ 和 ↓ 移动焦点，空格选中节点，`*` 展开同级非空目录。空目录 `assets` 不显示展开箭头，也不计入展开数。点「禁用文件树」后检查搜索、选择及展开操作是否停用。
4. 在浅色、深色和减少动态效果设置下复测。内容区宽度不超过 600px 时，预览移到文件树下方。节点行和工具按钮的触控区域至少为 44 × 44 CSS px。

查看[组件设计与验收](../../docs/design.md) · [组件清单](component.json) · [MIT 许可](../LICENSE)
