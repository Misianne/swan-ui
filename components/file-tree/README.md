[天鹅 UI](../../README.md)　/　**简体中文**

# File Tree · 交互式文件树

按 WAI-ARIA TreeView 规范实现多级目录文件树，支持关键词即时筛选（自动展开匹配目录）、一键全部展开/折叠、方向键跨级导航及右侧文件摘要与代码片段预览。示例采用纯本地目录数据，0 外部网络请求。

## 运行示例

在天鹅 UI 创作编辑器中导入 `src` 文件夹，选择 [index.tsx](src/index.tsx) 为入口。默认导出的 `Demo` 无需参数，样式从同目录的 [style.css](src/style.css) 引入。

也可以在仓库根目录运行以下命令生成本地预览：

```sh
node tools/community.mjs preview file-tree
```

打开生成的 `build/file-tree.html` 即可试用，或将 `build/file-tree.swan.json` 导入工作台。

## 接入自己的目录数据

从 `index.tsx` 具名导入 `FileTree` 和类型 `FileTreeProps`、`FileNode`。

| 属性 | 说明 |
| --- | --- |
| `nodes` | 树形节点数组（`FileNode[]`，含 `id`、`name`、`kind: 'file' \| 'folder'`、`children` 等） |
| `selectedId` / `defaultSelectedId` | 受控或默认选中的节点 `id` |
| `onSelect(id, node)` | 选中文件或目录时触发 |
| `expandedIds` / `defaultExpandedIds` | 受控或默认展开的目录 `id` 数组 |
| `onExpandedChange(ids)` | 目录展开/收起状态变化时触发 |
| `query` / `onQueryChange(query)` | 受控搜索词与变更回调 |
| `showSearch` / `showPreview` | 是否显示顶部筛选框与右侧摘要预览面板，默认均为 `true` |
| `disabled` | 是否禁用全部交互，默认 `false` |
| `label` | 树形控件的无障碍标题，默认 `'交互式文件树'` |

## 操作与检查

- **键盘树形导航**：支持 `ArrowDown` / `ArrowUp` 在可见节点间移动、`ArrowRight` 展开折叠目录或进入首个子节点、`ArrowLeft` 折叠已展开目录或跳回父目录、`Home` / `End` 跳至首尾节点、`*` 展开同级目录、`Enter` / `Space` 选中与切换展开。
- **筛选与边界**：搜索框输入文件名、语言或说明关键词可自动展开匹配路径并实时播报数量；无匹配时提供「重置筛选」按钮。
- **触控与多端适配**：每个节点行、工具按钮及演示按钮热区均不小于 `44 × 44` CSS px；`<= 600px` 宽容器自动切换为上下堆叠布局，代码片段区域内部横向滚动，不引发页面溢出；支持浅色/深色模式、减少动态效果与强制高对比度。

查看[组件设计与验收](../../docs/design.md) · [组件清单](component.json) · [MIT 许可](../LICENSE)
